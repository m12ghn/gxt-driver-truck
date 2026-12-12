// Cảnh báo ODO cho admin: chỉ khi số tài xế nhập khác với số AI đọc được
// trên ảnh "Màn hình ODO" (hoặc AI không đọc được ảnh). Không chặn tài xế.
//
// Không so km giữa các chuyến: tài chạy GXT xong còn chạy tiếp cột KTC,
// nên ODO giữa 2 chuyến GXT "hở" là bình thường.

function computeOdoWarnings(item) {
  const warnings = [];

  for (const [label, flag, ai, typed] of [
    ["Check In", item.odoCheckInMismatch, item.odoCheckInAi, item.odoCheckIn],
    ["Check Out", item.odoCheckOutMismatch, item.odoCheckOutAi, item.odoCheckOut],
  ]) {
    if (!flag) continue;
    warnings.push(
      ai != null
        ? `ODO ${label}: tài xế nhập ${typed}, AI đọc trên ảnh được ${ai}.`
        : `ODO ${label}: AI không đọc được số trên ảnh (ảnh mờ, lóa hoặc bị che).`
    );
  }

  return warnings;
}

// Gắn `odoCanhBao` (mảng câu cảnh báo) vào từng chuyến. Trả về object thường.
async function attachOdoWarnings(assignments) {
  return assignments.map((item) => {
    const data = item.toJSON ? item.toJSON() : { ...item };
    return { ...data, odoCanhBao: computeOdoWarnings(data) };
  });
}

module.exports = { attachOdoWarnings, computeOdoWarnings };
