// Kiểm tra ODO miễn phí (không AI): gắn cảnh báo cho chuyến có số ODO
// không "nối" được với các chuyến khác của cùng xe, để admin rà lại ảnh ODO.
//
// 1. Hở ODO: ODO Check In lệch nhiều so với ODO Check Out chuyến trước của
//    cùng xe (xe đậu giữa 2 chuyến thì gần như không chạy).
// 2. Km bất thường: số km chuyến này lệch xa mức thường chạy của xe
//    (trung vị các chuyến gần đây).
// 3. Cờ của AI đọc ảnh ODO (khi có bật AI).

const { Op } = require("sequelize");
const Assignment = require("../models/Assignment");
const { assignmentDateText, addDays } = require("./assignmentHelpers");

const GAP_KM = 5; // hở quá 5 km giữa 2 chuyến liên tiếp
const HISTORY_DAYS = 60; // lấy lịch sử 60 ngày để tính mức km thường chạy
const MIN_TRIPS = 5; // cần ít nhất 5 chuyến mới tính mức thường chạy
const OUTLIER_RATIO = 1.5; // cao hơn 1,5 lần mức thường...
const OUTLIER_MIN_KM = 15; // ...và hơn ít nhất 15 km

function num(value) {
  if (value == null || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function formatDay(ngay) {
  const [y, m, d] = assignmentDateText(ngay).split("-");
  return d ? `${d}/${m}/${y}` : "";
}

function median(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function tripKmOf(row) {
  const start = num(row.odoCheckIn);
  const end = num(row.odoCheckOut);
  if (start == null || end == null || end <= start) return null;
  return end - start;
}

function sortKey(row) {
  const time = row.checkInTime ? new Date(row.checkInTime).getTime() : 0;
  return [assignmentDateText(row.ngay), time, Number(row.id) || 0];
}

function compareRows(a, b) {
  const ka = sortKey(a);
  const kb = sortKey(b);
  for (let i = 0; i < ka.length; i += 1) {
    if (ka[i] < kb[i]) return -1;
    if (ka[i] > kb[i]) return 1;
  }
  return 0;
}

// Tính cảnh báo cho từng chuyến, dựa trên lịch sử ODO các xe liên quan.
// historyRows: mọi chuyến có ODO của các xe đó (gồm cả chính các chuyến cần xét).
function computeOdoWarnings(items, historyRows) {
  const byVehicle = new Map();
  for (const row of historyRows) {
    if (!row.vehicleId) continue;
    if (!byVehicle.has(row.vehicleId)) byVehicle.set(row.vehicleId, []);
    byVehicle.get(row.vehicleId).push(row);
  }
  for (const rows of byVehicle.values()) rows.sort(compareRows);

  const result = new Map();

  for (const item of items) {
    const warnings = [];
    const rows = byVehicle.get(item.vehicleId) || [];
    const index = rows.findIndex((row) => Number(row.id) === Number(item.id));

    // 1. Hở ODO so với chuyến trước của cùng xe
    const odoIn = num(item.odoCheckIn);
    if (index > 0 && odoIn != null) {
      const prev = rows[index - 1];
      const prevOut = num(prev.odoCheckOut);
      if (prevOut != null) {
        const gap = odoIn - prevOut;
        if (gap > GAP_KM) {
          warnings.push(
            `ODO Check In (${odoIn}) cao hơn ODO Check Out chuyến trước ngày ${formatDay(prev.ngay)} (${prevOut}) ${gap} km: chuyến trước có thể khai thiếu, hoặc chuyến này khai sai.`
          );
        } else if (gap < 0) {
          warnings.push(
            `ODO Check In (${odoIn}) thấp hơn ODO Check Out chuyến trước ngày ${formatDay(prev.ngay)} (${prevOut}) ${-gap} km.`
          );
        }
      }
    }

    // 2. Km bất thường so với mức thường chạy của xe
    const km = tripKmOf(item);
    if (km != null) {
      const others = rows
        .filter((row) => Number(row.id) !== Number(item.id))
        .map(tripKmOf)
        .filter((value) => value != null);
      if (others.length >= MIN_TRIPS) {
        const usual = Math.round(median(others));
        if (km > usual * OUTLIER_RATIO && km - usual >= OUTLIER_MIN_KM) {
          warnings.push(
            `Chuyến chạy ${km} km, cao bất thường so với mức thường của xe (khoảng ${usual} km/chuyến).`
          );
        } else if (km < usual / OUTLIER_RATIO && usual - km >= OUTLIER_MIN_KM) {
          warnings.push(
            `Chuyến chạy ${km} km, thấp bất thường so với mức thường của xe (khoảng ${usual} km/chuyến).`
          );
        }
      }
    }

    // 3. Cờ AI đọc ảnh ODO
    for (const [label, flag, ai, typed] of [
      ["Check In", item.odoCheckInMismatch, item.odoCheckInAi, item.odoCheckIn],
      ["Check Out", item.odoCheckOutMismatch, item.odoCheckOutAi, item.odoCheckOut],
    ]) {
      if (!flag) continue;
      warnings.push(
        ai != null
          ? `AI đọc ảnh ODO ${label} được ${ai}, khác số tài xế nhập (${typed}).`
          : `AI không đọc được ảnh ODO ${label}, tài xế xác nhận ảnh đã rõ và vẫn gửi.`
      );
    }

    result.set(Number(item.id), warnings);
  }

  return result;
}

// Lấy lịch sử ODO của các xe trong danh sách rồi gắn `odoCanhBao` (mảng câu
// cảnh báo) vào từng chuyến. Trả về mảng object thường (toJSON).
async function attachOdoWarnings(assignments) {
  const items = assignments.map((item) => (item.toJSON ? item.toJSON() : { ...item }));
  const withOdo = items.filter(
    (item) => item.vehicleId && (item.odoCheckIn != null || item.odoCheckOut != null)
  );
  if (!withOdo.length) {
    return items.map((item) => ({ ...item, odoCanhBao: [] }));
  }

  const days = withOdo.map((item) => assignmentDateText(item.ngay)).sort();
  const from = addDays(days[0], -HISTORY_DAYS);
  const to = addDays(days[days.length - 1], 1);

  const historyRows = await Assignment.findAll({
    where: {
      vehicleId: { [Op.in]: [...new Set(withOdo.map((item) => item.vehicleId))] },
      ngay: { [Op.between]: [from, to] },
      [Op.or]: [{ odoCheckIn: { [Op.ne]: null } }, { odoCheckOut: { [Op.ne]: null } }],
    },
    attributes: ["id", "vehicleId", "ngay", "checkInTime", "odoCheckIn", "odoCheckOut"],
    raw: true,
  });

  const warnings = computeOdoWarnings(items, historyRows);
  return items.map((item) => ({
    ...item,
    odoCanhBao: warnings.get(Number(item.id)) || [],
  }));
}

module.exports = { attachOdoWarnings, computeOdoWarnings, GAP_KM };
