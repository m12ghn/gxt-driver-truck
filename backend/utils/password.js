const crypto = require("crypto");
const bcrypt = require("bcryptjs");

const isHashed = (value) => /^\$2[aby]\$/.test(String(value || ""));

function hashPassword(plain) {
  return bcrypt.hashSync(String(plain), 10);
}

// Hỗ trợ cả mật khẩu cũ (chữ thường) lẫn đã băm. needsUpgrade = true khi
// mật khẩu đúng nhưng vẫn đang lưu dạng chữ thường -> nên băm lại.
function verifyPassword(plain, stored) {
  const candidate = String(plain ?? "");
  const saved = String(stored ?? "");
  if (!saved) return { ok: false, needsUpgrade: false };

  if (isHashed(saved)) {
    return { ok: bcrypt.compareSync(candidate, saved), needsUpgrade: false };
  }

  return { ok: candidate === saved, needsUpgrade: candidate === saved };
}

function safeEqual(a, b) {
  const left = crypto.createHash("sha256").update(String(a)).digest();
  const right = crypto.createHash("sha256").update(String(b)).digest();
  return crypto.timingSafeEqual(left, right);
}

// Tài khoản Super Admin lấy từ biến môi trường. Bắt buộc cả 2 biến có giá
// trị: nếu SUPER_ADMIN_PASS để trống thì KHÔNG cho đăng nhập (tránh đăng nhập
// bằng mật khẩu rỗng). So sánh thời gian hằng để không lộ mật khẩu qua thời gian phản hồi.
function isSuperAdminCredentials(taiKhoan, matKhau) {
  const user = String(process.env.SUPER_ADMIN_USER || "");
  const pass = String(process.env.SUPER_ADMIN_PASS || "");
  if (!user || !pass) return false;

  const userOk = safeEqual(String(taiKhoan ?? "").trim(), user);
  const passOk = safeEqual(String(matKhau ?? ""), pass);
  return userOk && passOk;
}

module.exports = { hashPassword, verifyPassword, isHashed, isSuperAdminCredentials };
