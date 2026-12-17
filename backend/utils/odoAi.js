// AI đọc số ODO trên ảnh "Màn hình ODO" tài xế chụp lúc Check In / Check Out,
// rồi so với số tài xế tự nhập.
//
// Chỉ để cảnh báo admin, không chặn tài xế.
// Nhà cung cấp: Gemini (GEMINI_API_KEY, mặc định gemini-2.5-flash, đổi bằng
// GEMINI_MODEL) là chính; Claude (ANTHROPIC_API_KEY) là dự phòng khi Gemini lỗi
// hoặc không đọc được. ODO_AI_PROVIDER=claude để dùng Claude trước.
// Tắt hẳn: ODO_AI_CHECK=off. Đổi model Claude: ODO_AI_MODEL=claude-haiku-5-5.
// AI không chạy được (thiếu key, mạng, quá tải...) thì chuyến vẫn ghi nhận
// bình thường, chỉ không có số AI đọc.

const AnthropicModule = require("@anthropic-ai/sdk");

const Anthropic = AnthropicModule.default || AnthropicModule;

const MODEL = process.env.ODO_AI_MODEL || "claude-opus-5-5";
const MAX_ODO = 999999; // ODO xe tải không có quá 6 chữ số; số dài hơn là AI ghép nhầm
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

const GEMINI_MODEL = process.env.GEMINI_MODEL || "gemini-2.5-flash";

const GEMINI_PROMPT = `Bạn đang xem ảnh đồng hồ taplo xe ô tô. Hãy đọc chính xác số **ODO** (tổng quãng đường xe đã chạy).

- ODO là TỔNG số km xe đã chạy từ khi sản xuất, thường nằm ở dòng DƯỚI CÙNG của màn hình LCD, kèm "km" hoặc nhãn ODO/Total. Xe mới có thể chỉ 1 đến 3 chữ số, vẫn là số hợp lệ.
- KHÔNG lấy các số sau: quãng đường còn chạy được (số kèm biểu tượng cây xăng/mũi tên, nhãn DTE/Range), quãng đường hành trình TRIP A/B, giờ, điện áp (V), nhiệt độ, mức nhiên liệu, tốc độ. Số to ở giữa màn hình chưa chắc là ODO.

Quy tắc quan trọng:
- ODO là một dãy số LIỀN nhau (thường 4 đến 6 chữ số) nằm trong một ô riêng. Không ghép các chữ số rời rạc từ nhiều vị trí khác nhau (giờ, điện áp, tốc độ, vòng tua) thành một số.
- Nếu nhìn rõ số ODO, trả về đúng số đó (chỉ số, không thêm chữ km).
- Nếu ảnh tối, mờ, có phản chiếu mạnh, hoặc không đọc rõ từng chữ số → trả về đúng cụm từ: "Không đọc được"
- Không được đoán số khi không chắc chắn.

Trả lời **chỉ 1 dòng duy nhất**.`;

let client = null;

function geminiEnabled() {
  return Boolean(process.env.GEMINI_API_KEY);
}

function claudeEnabled() {
  return Boolean(process.env.ANTHROPIC_API_KEY);
}

function isEnabled() {
  if (String(process.env.ODO_AI_CHECK || "").toLowerCase() === "off") return false;
  return geminiEnabled() || claudeEnabled();
}

// Chuẩn hoá câu trả lời của Gemini thành số km nguyên, hoặc null nếu không đọc được.
// "51075" -> 51075 | "51.075" / "51,075" -> 51075 | "51075.3" -> 51075
function parseGeminiOdo(raw) {
  const text = String(raw || "").trim();
  if (!text || /không đọc được/i.test(text)) return null;
  if (text.split(/\r?\n/).filter(Boolean).length > 1) return null;

  let num = text.replace(/km/gi, "").replace(/[\s_]/g, "");
  if (!/^[0-9.,]+$/.test(num)) return null;

  // Dấu cuối cùng + 1-2 chữ số phía sau => phần thập phân, bỏ đi.
  num = num.replace(/[.,]\d{1,2}$/, "");
  // Còn lại là dấu phân cách hàng nghìn.
  num = num.replace(/[.,]/g, "");

  if (!/^\d{1,6}$/.test(num)) return null;
  return Number(num);
}

function getClient() {
  if (!client) {
    client = new Anthropic({ timeout: 15 * 1000, maxRetries: 0 });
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

async function readWithGemini(image) {
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": process.env.GEMINI_API_KEY,
      },
      body: JSON.stringify({
        contents: [
          {
            parts: [
              { text: GEMINI_PROMPT },
              { inline_data: { mime_type: image.mediaType, data: image.data } },
            ],
          },
        ],
        generationConfig: { temperature: 0, thinkingConfig: { thinkingBudget: 1024 } },
      }),
      signal: AbortSignal.timeout(15 * 1000),
    }
  );
  if (!res.ok) throw new Error(`Gemini lỗi ${res.status}`);

  const data = await res.json();
  const text = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("");
  if (text == null || text === "") return { status: "skipped", reason: "empty" };

  const odo = parseGeminiOdo(text);
  return odo == null
    ? { status: "unreadable", note: String(text).slice(0, 200) }
    : { status: "read", odo };
}

async function readWithClaude(image) {
  try {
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

    if (result.readable && Number.isInteger(odo) && odo >= 0 && odo <= MAX_ODO) {
      return { status: "read", odo };
    }
    return { status: "unreadable", note: String(result.note || "") };
  } catch (err) {
    return logClaudeError(err);
  }
}

function logClaudeError(err) {
  {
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

// -> { status: "read", odo } | { status: "unreadable", note } | { status: "skipped", reason }
async function readOdoFromPhoto(url) {
  if (!isEnabled()) return { status: "skipped", reason: "disabled" };
  if (!url) return { status: "skipped", reason: "no-photo" };

  let image;
  try {
    image = await loadImage(url);
  } catch (err) {
    console.error("odoAi:", err.message);
    return { status: "skipped", reason: "error" };
  }

  const order = [];
  const claudeFirst = String(process.env.ODO_AI_PROVIDER || "").toLowerCase() === "claude";
  if (geminiEnabled()) order.push("gemini");
  if (claudeEnabled()) order.push("claude");
  if (claudeFirst) order.reverse();

  let last = { status: "skipped", reason: "error" };
  for (const provider of order) {
    try {
      const result =
        provider === "gemini" ? await readWithGemini(image) : await readWithClaude(image);
      if (result.status === "read") return result;
      // "unreadable" của nhà cung cấp đầu: thử nhà cung cấp còn lại trước khi kết luận.
      if (result.status === "unreadable" || last.status === "skipped") last = result;
    } catch (err) {
      console.error(`odoAi (${provider}):`, err.message);
    }
  }
  return last;
}

// So số tài nhập với số AI đọc trên ảnh. Không bao giờ chặn tài xế:
// chỉ trả số AI đọc và cờ lệch để admin thấy cảnh báo.
// -> { odoAi, mismatch }
async function checkOdoPhoto({ odo, photoUrl }) {
  const result = await readOdoFromPhoto(photoUrl);

  if (result.status === "skipped") {
    return { odoAi: null, mismatch: false };
  }

  if (result.status === "unreadable") {
    return { odoAi: null, mismatch: true };
  }

  return compareOdo(odo, result.odo);
}

// So số tài xế nhập với số AI đọc -> { odoAi, mismatch }
function compareOdo(typedOdo, aiOdo) {
  return {
    odoAi: aiOdo,
    mismatch: Math.abs(aiOdo - Number(typedOdo)) > TOLERANCE_KM,
  };
}

module.exports = { checkOdoPhoto, readOdoFromPhoto, compareOdo, isEnabled, parseGeminiOdo, TOLERANCE_KM };
