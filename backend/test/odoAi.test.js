const test = require("node:test");
const assert = require("node:assert/strict");

const { parseGeminiOdo, checkOdoPhoto } = require("../utils/odoAi");

test("parseGeminiOdo: số thường và có phân cách", () => {
  assert.equal(parseGeminiOdo("51075"), 51075);
  assert.equal(parseGeminiOdo(" 51075 km "), 51075);
  assert.equal(parseGeminiOdo("51.075"), 51075);
  assert.equal(parseGeminiOdo("51,075"), 51075);
  assert.equal(parseGeminiOdo("51075.3"), 51075);
  assert.equal(parseGeminiOdo("7"), 7);
});

test("parseGeminiOdo: không đọc được / rác", () => {
  assert.equal(parseGeminiOdo("Không đọc được"), null);
  assert.equal(parseGeminiOdo(""), null);
  assert.equal(parseGeminiOdo(null), null);
  assert.equal(parseGeminiOdo("ODO là 51075"), null);
  assert.equal(parseGeminiOdo("51075\n120"), null);
  assert.equal(parseGeminiOdo("123456789"), null);
  assert.equal(parseGeminiOdo("6741172"), null); // 7 chữ số: AI ghép nhầm
  assert.equal(parseGeminiOdo("999999"), 999999);
});

test("checkOdoPhoto: không có key thì bỏ qua, không báo lệch", async () => {
  delete process.env.GEMINI_API_KEY;
  delete process.env.ANTHROPIC_API_KEY;
  assert.deepEqual(await checkOdoPhoto({ odo: 100, photoUrl: "https://x/y.jpg" }), {
    odoAi: null,
    mismatch: false,
  });
});

test("checkOdoPhoto: Gemini đọc khớp / lệch / không đọc được", async (t) => {
  process.env.GEMINI_API_KEY = "test";
  delete process.env.ANTHROPIC_API_KEY;
  process.env.SUPABASE_URL = "https://abc.supabase.co";
  const realFetch = global.fetch;
  t.after(() => {
    global.fetch = realFetch;
    delete process.env.GEMINI_API_KEY;
  });

  let answer = "51075";
  global.fetch = async (url) => {
    if (String(url).includes("generativelanguage")) {
      return { ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: answer }] } }] }) };
    }
    return {
      ok: true,
      headers: { get: () => "image/jpeg" },
      arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer,
    };
  };
  const photoUrl = "https://abc.supabase.co/storage/v1/object/public/x.jpg";

  assert.deepEqual(await checkOdoPhoto({ odo: 51075, photoUrl }), { odoAi: 51075, mismatch: false });
  assert.deepEqual(await checkOdoPhoto({ odo: 51076, photoUrl }), { odoAi: 51075, mismatch: false });
  assert.deepEqual(await checkOdoPhoto({ odo: 51175, photoUrl }), { odoAi: 51075, mismatch: true });
  answer = "Không đọc được";
  assert.deepEqual(await checkOdoPhoto({ odo: 51075, photoUrl }), { odoAi: null, mismatch: true });
});
