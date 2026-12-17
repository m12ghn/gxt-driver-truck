// Chạy: DATABASE_URL=postgres://... DATABASE_SSL=false npm test
// Cần một Postgres trống để test (bảng được tạo bằng sequelize.sync()).
process.env.JWT_SECRET = "test-secret";
process.env.SUPER_ADMIN_USER = "root";
process.env.SUPER_ADMIN_PASS = "rootpass";
process.env.CORS_ORIGINS = "https://ok.example";
process.env.SUPABASE_URL = process.env.SUPABASE_URL || "http://localhost:1";
process.env.SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "x";
delete process.env.AUTH_LEGACY;

const test = require("node:test");
const assert = require("node:assert/strict");
const jwt = require("jsonwebtoken");

const app = require("../app");
const sequelize = require("../database/database");
const User = require("../models/User");
const Driver = require("../models/Driver");
const Assignment = require("../models/Assignment");
const { verifyPassword } = require("../utils/password");

let server;
let base;

async function call(method, path, { token, headers = {}, body } = {}) {
  const res = await fetch(base + path, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  let json = null;
  try {
    json = await res.json();
  } catch {
    /* không phải JSON */
  }
  return { status: res.status, json, headers: res.headers };
}

async function login(msnv, matKhau) {
  const r = await call("POST", "/api/auth/admin-login", {
    body: { taiKhoan: msnv, matKhau },
  });
  return r;
}

test.before(async () => {
  await sequelize.sync({ force: true });
  await User.bulkCreate([
    { msnv: "AD1", hoTen: "Admin", soDienThoai: "0900000001", matKhau: "adminpw", quyen: "ADMIN" },
    { msnv: "WH1", hoTen: "Kho", soDienThoai: "0900000002", matKhau: "whpw", quyen: "WAREHOUSE", kho: "[\"Kho A\"]" },
  ]);
  await Driver.create({ msnv: "DR1", hoTen: "Tai xe", soDienThoai: "0912345678", kho: "Kho A" });
  await Driver.create({ msnv: "DR2", hoTen: "Tai xe 2", soDienThoai: "0912345679", kho: "Kho A" });

  await new Promise((resolve) => {
    server = app.listen(0, resolve);
  });
  base = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => {
  server?.close();
  await sequelize.close();
});

test("API quản trị không còn mở cho người chưa đăng nhập", async () => {
  for (const path of ["/api/vehicles", "/api/drivers", "/api/users", "/api/warehouses", "/api/stats/dashboard"]) {
    const r = await call("GET", path);
    assert.equal(r.status, 401, path);
  }
  // route phân công cho phép "tài xế ẩn danh" khi còn chế độ chuyển tiếp nhưng vẫn chặn phần quản trị
  assert.equal((await call("GET", "/api/assignments")).status, 403);
  const del = await call("DELETE", "/api/vehicles/1");
  assert.equal(del.status, 401);
});

test("chế độ chuyển tiếp: header cũ vẫn dùng được khi AUTH_LEGACY chưa tắt", async () => {
  const r = await call("GET", "/api/vehicles", { headers: { "x-user-quyen": "ADMIN", "x-user-msnv": "AD1" } });
  assert.equal(r.status, 200);
});

test("đăng nhập trả token, không lộ mật khẩu, tự băm mật khẩu cũ", async () => {
  const r = await login("AD1", "adminpw");
  assert.equal(r.status, 200);
  assert.ok(r.json.data.token);
  assert.equal(r.json.data.matKhau, undefined);

  await new Promise((resolve) => setTimeout(resolve, 300));
  const row = await User.findOne({ where: { msnv: "AD1" } });
  assert.match(row.matKhau, /^\$2[aby]\$/);
  assert.equal(verifyPassword("adminpw", row.matKhau).ok, true);

  const again = await login("AD1", "adminpw");
  assert.equal(again.status, 200);
  const bad = await login("AD1", "sai");
  assert.equal(bad.status, 401);
});

test("super admin đăng nhập và đọc danh sách user không có matKhau", async () => {
  const r = await login("root", "rootpass");
  assert.equal(r.status, 200);
  const list = await call("GET", "/api/users", { token: r.json.data.token });
  assert.equal(list.status, 200);
  assert.ok(list.json.data.length >= 2);
  for (const u of list.json.data) assert.equal("matKhau" in u, false);
});

test("phân quyền theo vai trò", async () => {
  const admin = (await login("AD1", "adminpw")).json.data.token;
  const wh = (await login("WH1", "whpw")).json.data.token;

  assert.equal((await call("GET", "/api/users", { token: admin })).status, 403);
  assert.equal((await call("GET", "/api/vehicles", { token: admin })).status, 200);
  assert.equal((await call("GET", "/api/vehicles", { token: wh })).status, 200);
  assert.equal((await call("POST", "/api/vehicles", { token: wh, body: { bienSo: "51A-1" } })).status, 403);
  assert.equal((await call("POST", "/api/vehicles", { token: admin, body: { bienSo: "51A-1" } })).status, 201);
  assert.equal((await call("DELETE", "/api/vehicles/1", { token: wh })).status, 403);
});

test("không thể nâng quyền bằng header khi đã có token", async () => {
  const wh = (await login("WH1", "whpw")).json.data.token;
  const r = await call("GET", "/api/users", {
    token: wh,
    headers: { "x-user-quyen": "SUPER_ADMIN", "x-user-msnv": "WH1" },
  });
  assert.equal(r.status, 403);
});

test("token sai hoặc hết hạn bị từ chối", async () => {
  assert.equal((await call("GET", "/api/vehicles", { token: "abc.def.ghi" })).status, 401);
  const expired = jwt.sign({ msnv: "AD1", quyen: "ADMIN" }, "test-secret", { expiresIn: -10 });
  assert.equal((await call("GET", "/api/vehicles", { token: expired })).status, 401);
  const forged = jwt.sign({ msnv: "AD1", quyen: "SUPER_ADMIN" }, "other-secret");
  assert.equal((await call("GET", "/api/users", { token: forged })).status, 401);
});

test("tài xế: chỉ xem dữ liệu của mình, không vào được API quản trị", async () => {
  const r = await call("POST", "/api/auth/driver-login", { body: { msnv: "DR1", matKhau: "0912345678" } });
  assert.equal(r.status, 200);
  const token = r.json.data.token;
  assert.ok(token);
  assert.equal(r.json.data.matKhau, undefined);

  // 404 = hợp lệ nhưng hôm nay chưa có phân công (không bị chặn quyền)
  assert.equal((await call("GET", "/api/assignments/today/DR1", { token })).status, 404);
  assert.equal((await call("GET", "/api/assignments/today/DR2", { token })).status, 403);
  assert.equal((await call("GET", "/api/assignments", { token })).status, 403);
  assert.equal((await call("GET", "/api/vehicles", { token })).status, 403);
  assert.equal((await call("GET", "/api/stats/dashboard", { token })).status, 403);
});

test("tài xế có token không Check In / báo sự cố được chuyến của tài xế khác", async () => {
  const dr1 = await Driver.findOne({ where: { msnv: "DR1" } });
  const a = await Assignment.create({ ngay: "2030-01-01", ca: "Ca 1", kho: "Kho A", driverId: dr1.id });

  const r = await call("POST", "/api/auth/driver-login", { body: { msnv: "DR2", matKhau: "0912345679" } });
  const token = r.json.data.token;
  const body = { msnv: "DR1", odoCheckIn: 100, checkInLatitude: 10, checkInLongitude: 106 };

  assert.equal((await call("PUT", `/api/assignments/${a.id}/driver-checkin`, { token, body })).status, 403);
  assert.equal((await call("PUT", `/api/assignments/${a.id}/driver-checkout`, { token, body })).status, 403);
  assert.equal(
    (await call("POST", `/api/assignments/${a.id}/incidents`, { token, body: { msnv: "DR1", loai: "Sự cố", moTa: "x" } })).status,
    403
  );
  assert.equal((await call("GET", `/api/assignments/${a.id}/incidents`, { token })).status, 403);
});

test("Super Admin không đăng nhập được khi SUPER_ADMIN_PASS để trống", async () => {
  const saved = process.env.SUPER_ADMIN_PASS;
  process.env.SUPER_ADMIN_PASS = "";
  try {
    assert.equal((await login("root", "")).status, 401);
  } finally {
    process.env.SUPER_ADMIN_PASS = saved;
  }
});

test("chuyển tiếp: app tài xế cũ (chưa gửi token) vẫn dùng được route tài xế, không dùng được route quản trị", async () => {
  assert.equal((await call("GET", "/api/assignments/today/DR1")).status, 404);
  assert.equal((await call("GET", "/api/assignments")).status, 403);
});

test("giới hạn đăng nhập sai liên tiếp", async () => {
  let last;
  for (let i = 0; i < 11; i += 1) last = await login("WH1", "sai-" + i);
  assert.equal(last.status, 429);
});

test("CORS chỉ cho domain trong CORS_ORIGINS", async () => {
  const ok = await call("GET", "/api/auth/x", { headers: { Origin: "https://ok.example" } });
  assert.equal(ok.headers.get("access-control-allow-origin"), "https://ok.example");
  const bad = await call("GET", "/api/auth/x", { headers: { Origin: "https://evil.example" } });
  assert.equal(bad.headers.get("access-control-allow-origin"), null);
});

test("AUTH_LEGACY=off: header cũ và app tài xế không token bị từ chối", async () => {
  process.env.AUTH_LEGACY = "off";
  try {
    const hdr = await call("GET", "/api/vehicles", { headers: { "x-user-quyen": "SUPER_ADMIN" } });
    assert.equal(hdr.status, 401);
    assert.equal((await call("GET", "/api/assignments/today/DR1")).status, 401);
    const admin = (await login("AD1", "adminpw")).json.data.token;
    assert.equal((await call("GET", "/api/vehicles", { token: admin })).status, 200);
  } finally {
    delete process.env.AUTH_LEGACY;
  }
});

test("quét lại ODO bằng AI: chỉ Super Admin, điền số AI đọc cho chuyến cũ", async (t) => {
  const drv = await Driver.findOne({ where: { msnv: "DR1" } });
  const photo = "https://abc.supabase.co/storage/odo.jpg";
  const drv2 = await Driver.findOne({ where: { msnv: "DR2" } });
  const mk = (driverId, extra) =>
    Assignment.create({ driverId, ngay: "2026-12-16", ca: "Ca 1", kho: "Kho A", ...extra });
  const ok = await mk(drv.id, { odoCheckIn: 1000, checkInPhotos: { manOdo: photo } });
  const bad = await mk(drv2.id, { odoCheckIn: 2000, checkInPhotos: { manOdo: photo } });

  const adminToken = (await login("AD1", "adminpw")).json.data.token;
  const root = await login("root", "rootpass");
  const saToken = root.json.data.token;

  const body = { from: "2026-12-10", to: "2026-12-17" };
  assert.equal((await call("POST", "/api/assignments/odo-ai-backfill", { body })).status, 403);
  assert.equal((await call("POST", "/api/assignments/odo-ai-backfill", { token: adminToken, body })).status, 403);

  // chưa có key AI -> báo rõ
  delete process.env.GEMINI_API_KEY;
  delete process.env.ANTHROPIC_API_KEY;
  assert.equal((await call("POST", "/api/assignments/odo-ai-backfill", { token: saToken, body })).status, 400);

  process.env.GEMINI_API_KEY = "test";
  const realFetch = global.fetch;
  global.fetch = async (url, opts) => {
    if (String(url).includes("generativelanguage")) {
      return { ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: "1000" }] } }] }) };
    }
    if (String(url).startsWith("https://abc.supabase.co/")) {
      return { ok: true, headers: { get: () => "image/jpeg" }, arrayBuffer: async () => new Uint8Array([1]).buffer };
    }
    return realFetch(url, opts);
  };
  process.env.SUPABASE_URL = "https://abc.supabase.co";
  t.after(() => {
    global.fetch = realFetch;
    delete process.env.GEMINI_API_KEY;
  });

  const r = await call("POST", "/api/assignments/odo-ai-backfill", { token: saToken, body });
  assert.equal(r.status, 200);
  assert.equal(r.json.scanned, 2);
  assert.equal(r.json.remaining, 0);

  await ok.reload();
  await bad.reload();
  assert.equal(ok.odoCheckInAi, 1000);
  assert.equal(ok.odoCheckInMismatch, false);
  assert.equal(bad.odoCheckInAi, 1000);
  assert.equal(bad.odoCheckInMismatch, true);
  assert.equal(bad.odoCheckIn, 2000); // số tài xế nhập không bị đổi

  // chạy lại: không còn chuyến nào cần quét
  const again = await call("POST", "/api/assignments/odo-ai-backfill", { token: saToken, body });
  assert.equal(again.json.scanned, 0);
});

test("đọc lại chuyến lệch: chỉ khi bật retryMismatch, và xoá cờ lệch khi AI đọc khớp", async (t) => {
  const drv = await Driver.create({ msnv: "DR3", hoTen: "Tai xe 3", soDienThoai: "0912345680", kho: "Kho A" });
  const photo = "https://abc.supabase.co/storage/odo3.jpg";
  const a = await Assignment.create({
    driverId: drv.id, ngay: "2026-12-15", ca: "Ca 1", kho: "Kho A",
    odoCheckIn: 2863, checkInPhotos: { manOdo: photo },
    odoCheckInAi: 6741172, odoCheckInMismatch: true,
  });
  const saToken = (await login("root", "rootpass")).json.data.token;
  const body = { from: "2026-12-10", to: "2026-12-17" };

  process.env.GEMINI_API_KEY = "test";
  process.env.SUPABASE_URL = "https://abc.supabase.co";
  const realFetch = global.fetch;
  global.fetch = async (url, opts) => {
    if (String(url).includes("generativelanguage")) {
      return { ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: "2863" }] } }] }) };
    }
    if (String(url).startsWith("https://abc.supabase.co/")) {
      return { ok: true, headers: { get: () => "image/jpeg" }, arrayBuffer: async () => new Uint8Array([1]).buffer };
    }
    return realFetch(url, opts);
  };
  t.after(() => {
    global.fetch = realFetch;
    delete process.env.GEMINI_API_KEY;
  });

  // quét thường: bỏ qua chuyến đã có cờ lệch
  const normal = await call("POST", "/api/assignments/odo-ai-backfill", { token: saToken, body });
  assert.equal(normal.json.photos, 0);

  const retry = await call("POST", "/api/assignments/odo-ai-backfill", {
    token: saToken,
    body: { ...body, retryMismatch: true },
  });
  assert.ok(retry.json.photos >= 1); // gồm cả chuyến lệch của test trước
  await a.reload();
  assert.equal(a.odoCheckInAi, 2863);
  assert.equal(a.odoCheckInMismatch, false);
});
