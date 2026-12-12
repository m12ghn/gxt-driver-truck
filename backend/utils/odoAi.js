// AI đọc số ODO trên ảnh "Màn hình ODO" tài xế chụp lúc Check In / Check Out,
// rồi so với số tài xế tự nhập.
//
// Bật khi có ANTHROPIC_API_KEY. Tắt hẳn: ODO_AI_CHECK=off.
// AI không chạy được (thiếu key, mạng, quá tải...) thì KHÔNG chặn tài xế:
// chuyến vẫn ghi nhận bình thường, chỉ không có số AI đọc.

const AnthropicModule = require("@anthropic-ai/sdk");

const Anthropic = AnthropicModule.default || AnthropicModule;

const MODEL = process.env.ODO_AI_MODEL || "claude-opus-5-5";
const TOLERANCE_KM = 1; // lệch ≤ 1 km (số lẻ đang nhảy) vẫn coi là khớp
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

const PROMPT = `Đây là ảnh chụp đồng hồ trên táp-lô xe tải, tài xế chụp để báo số ODO (tổng số km xe đã chạy).

Đọc số ODO tổng (ODO / TOTAL / km tổng). Không lấy số TRIP A / TRIP B, đồng hồ giờ, nhiệt độ, tốc độ hay mức nhiên liệu.
Chỉ lấy phần km nguyên: bỏ chữ số thập phân (chữ số cuối thường khác màu, đứng sau dấu chấm hoặc nằm trong ô riêng).

Nếu ảnh không phải đồng hồ ODO, quá mờ, lóa, bị che, bị cắt, hoặc có chữ số không chắc chắn thì trả readable = false và odo = null, ghi lý do ngắn trong note. Không đoán số.`;

const OUTPUT_SCHEMA = {
  type: "object",
  properties: {
    readable: { type: "boolean" },
    odo: { type: ["integer", "null"] },
    note: { type: "string" },
  },
  required: ["readable", "odo", "note"],
  additionalProperties: false,
};

let client = null;

function isEnabled() {
  if (String(process.env.ODO_AI_CHECK || "").toLowerCase() === "off") return false;
  return Boolean(process.env.ANTHROPIC_API_KEY);
}

function getClient() {
  if (!client) {
    client = new Anthropic({ timeout: 25 * 1000, maxRetries: 1 });
  }
  return client;
}

// Chỉ tải ảnh từ kho ảnh Supabase của hệ thống, không tải link lạ.
function isOwnStorageUrl(url) {
  try {
    const target = new URL(url);
    const storage = new URL(process.env.SUPABASE_URL || "");
    return target.protocol === "https:" && target.host === storage.host;
  } catch {
    return false;
  }
}

async function loadImage(url) {
  if (!isOwnStorageUrl(url)) {
    throw new Error("Ảnh ODO không nằm trong kho ảnh của hệ thống.");
  }

  const res = await fetch(url, { signal: AbortSignal.timeout(10 * 1000) });
  if (!res.ok) throw new Error(`Tải ảnh ODO lỗi ${res.status}`);

  const buffer = Buffer.from(await res.arrayBuffer());
  if (!buffer.length || buffer.length > MAX_IMAGE_BYTES) {
    throw new Error("Ảnh ODO rỗng hoặc quá lớn.");
  }

  const type = String(res.headers.get("content-type") || "").split(";")[0].trim();
  const mediaType = ["image/jpeg", "image/png", "image/webp", "image/gif"].includes(type)
    ? type
    : "image/jpeg";

  return { data: buffer.toString("base64"), mediaType };
}

// -> { status: "read", odo } | { status: "unreadable", note } | { status: "skipped", reason }
async function readOdoFromPhoto(url) {
  if (!isEnabled()) return { status: "skipped", reason: "disabled" };
  if (!url) return { status: "skipped", reason: "no-photo" };

  try {
    const image = await loadImage(url);

    const response = await getClient().beta.messages.create({
      model: MODEL,
      max_tokens: 2000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: {
        effort: "low",
        format: { type: "json_schema", schema: OUTPUT_SCHEMA },
      },
      messages: [
        {
          role: "user",
          content: [
            {
              type: "image",
              source: { type: "base64", media_type: image.mediaType, data: image.data },
            },
            { type: "text", text: PROMPT },
          ],
        },
      ],
    });

    if (response.stop_reason !== "end_turn") {
      return { status: "skipped", reason: `stop_reason ${response.stop_reason}` };
    }

    const text = response.content.find((block) => block.type === "text")?.text;
    const result = JSON.parse(text || "{}");
    const odo = Number(result.odo);

    if (result.readable && Number.isInteger(odo) && odo >= 0) {
      return { status: "read", odo };
    }
    return { status: "unreadable", note: String(result.note || "") };
  } catch (err) {
    if (err instanceof Anthropic.AuthenticationError) {
      console.error("odoAi: ANTHROPIC_API_KEY không hợp lệ.");
    } else if (err instanceof Anthropic.RateLimitError) {
      console.error("odoAi: vượt giới hạn gọi AI.");
    } else if (err instanceof Anthropic.APIConnectionTimeoutError) {
      console.error("odoAi: AI trả lời quá lâu.");
    } else if (err instanceof Anthropic.APIError) {
      console.error("odoAi: lỗi AI", err.status, err.message);
    } else {
      console.error("odoAi:", err.message);
    }
    return { status: "skipped", reason: "error" };
  }
}

// So số tài nhập với số AI đọc trên ảnh.
// -> { ok: true, odoAi, mismatch } hoặc { ok: false, status, body } để trả về app tài xế.
async function checkOdoPhoto({ odo, photoUrl, confirmUnreadable, label }) {
  const result = await readOdoFromPhoto(photoUrl);

  if (result.status === "skipped") {
    return { ok: true, odoAi: null, mismatch: false };
  }

  if (result.status === "unreadable") {
    if (confirmUnreadable === true || confirmUnreadable === "true") {
      // Tài xác nhận ảnh đã rõ -> cho qua nhưng gắn cờ để admin kiểm tra.
      return { ok: true, odoAi: null, mismatch: true };
    }
    return {
      ok: false,
      status: 400,
      body: {
        success: false,
        odoUnreadable: true,
        message:
          "Hệ thống không đọc được số trên ảnh ODO. Vui lòng chụp lại ảnh Màn hình ODO rõ nét, thấy đủ các chữ số, không bị lóa.",
      },
    };
  }

  const typed = Number(odo);
  if (Math.abs(result.odo - typed) <= TOLERANCE_KM) {
    return { ok: true, odoAi: result.odo, mismatch: false };
  }

  return {
    ok: false,
    status: 400,
    body: {
      success: false,
      odoAiMismatch: true,
      odoAi: result.odo,
      odoNhap: typed,
      message: `Số ${label || "ODO"} bạn nhập (${typed}) không khớp với số trên ảnh (${result.odo}). Vui lòng nhập đúng số trên đồng hồ, hoặc chụp lại ảnh ODO nếu ảnh chưa rõ.`,
    },
  };
}

module.exports = { checkOdoPhoto, readOdoFromPhoto, isEnabled, TOLERANCE_KM };
