const { Op } = require("sequelize");
const XLSX = require("xlsx");

const Assignment = require("../models/Assignment");
const Vehicle = require("../models/Vehicle");
const Driver = require("../models/Driver");

const {
  markOverdueAssignments,
  vietnamToday,
  addDays,
} = require("../utils/assignmentHelpers");
const {
  applyWarehouseScope,
  getScopedKho,
  warehouseKhoFilter,
  assertWarehouseAccess,
  parseKhoList,
  userKhoValue,
  isLocationScoped,
} = require("../utils/scopeHelpers");
const {
  getCheckInStatus,
  getCheckOutStatus,
  getMissingCheckInAlert,
} = require("../utils/shiftHelpers");
const { parseDuAn, isVungHcm, duAnWhere } = require("../constants/projects");

const ASSIGNMENT_STATS_ATTRS = [
  "id",
  "ngay",
  "ca",
  "kho",
  "trangThai",
  "vehicleId",
  "driverId",
  "checkInTime",
  "checkOutTime",
  "checkInGpsValid",
  "checkOutGpsValid",
  "warehouseStatus",
];

const DRIVER_MIN_ATTRS = ["id", "msnv", "hoTen"];
const VEHICLE_MIN_ATTRS = ["id", "bienSo"];

function assignmentDateKey(value) {
  if (!value) return "";
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toLocaleDateString("en-CA", { timeZone: "Asia/Ho_Chi_Minh" });
  }
  return String(value).slice(0, 10);
}

function kickOverdueMark() {
  markOverdueAssignments().catch((err) =>
    console.error("markOverdueAssignments:", err.message)
  );
}

function vnDateStr(date = new Date()) {
  return date.toLocaleDateString("en-CA", {
    timeZone: "Asia/Ho_Chi_Minh",
  });
}

function parseQueryKhoList(raw) {
  const chunks = Array.isArray(raw) ? raw : [raw];
  const names = [];
  for (const chunk of chunks) {
    const text = String(chunk || "").trim();
    if (!text) continue;
    names.push(...parseKhoList(text.replace(/,/g, "|")));
  }
  return [...new Set(names)];
}

function parseQueryNameList(raw) {
  const chunks = Array.isArray(raw) ? raw : [raw];
  const names = [];
  for (const chunk of chunks) {
    const text = String(chunk || "").trim();
    if (!text) continue;
    names.push(
      ...text
        .split("|")
        .map((item) => item.trim())
        .filter(Boolean)
    );
  }
  return [...new Set(names)];
}

function loaiXeMatchWhere(selected) {
  if (!selected.length) return null;
  return {
    [Op.or]: selected.map((name) => ({
      loaiXe: { [Op.iLike]: String(name).trim() },
    })),
  };
}

async function resolveLoaiXeVehicleIds(loaiXeQuery) {
  const selected = parseQueryNameList(loaiXeQuery);
  if (!selected.length) return { selected, vehicleIds: null };
  const rows = await Vehicle.findAll({
    where: loaiXeMatchWhere(selected),
    attributes: ["id"],
    raw: true,
  });
  return {
    selected,
    vehicleIds: rows.map((row) => row.id),
  };
}

function applyVehicleTypeFilter(where, vehicleIds) {
  if (!vehicleIds) return;
  where.vehicleId = {
    [Op.in]: vehicleIds.length ? vehicleIds : [-1],
  };
}

function resolveDashboardRange(query = {}) {
  const todayStr = vietnamToday();
  let from = assignmentDateKey(query.from) || todayStr;
  let to = assignmentDateKey(query.to) || todayStr;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from)) from = todayStr;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(to)) to = todayStr;
  if (from > to) [from, to] = [to, from];

  const start = new Date(`${from}T12:00:00+07:00`);
  const end = new Date(`${to}T12:00:00+07:00`);
  const span = Math.round((end - start) / 86400000) + 1;
  if (span > 366) {
    const err = new Error("Khoảng ngày tối đa 366 ngày.");
    err.status = 400;
    throw err;
  }

  return { from, to, todayStr, span };
}

function listDays(from, to) {
  const days = [];
  let cur = from;
  while (cur <= to) {
    days.push(cur);
    cur = addDays(cur, 1);
  }
  return days;
}

function resolveDashboardKhoFilter(req, khoQuery) {
  const requested = parseQueryKhoList(khoQuery);

  if (isLocationScoped(req.user)) {
    const chosen = requested.length
      ? requested.filter((name) => {
          try {
            assertWarehouseAccess(req, name);
            return true;
          } catch {
            return false;
          }
        })
      : parseKhoList(userKhoValue(req.user));
    if (!chosen.length) return warehouseKhoFilter(userKhoValue(req.user));
    return warehouseKhoFilter(chosen.join("|"));
  }

  if (!requested.length) return null;
  return warehouseKhoFilter(requested.join("|"));
}

function hasGpsViolation(item) {
  return (
    item.checkInGpsValid === false || item.checkOutGpsValid === false
  );
}

function toCount(value) {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

function countTripCodes(raw) {
  return String(raw || "")
    .split(/[,;|/]+/)
    .map((item) => item.trim())
    .filter(Boolean).length;
}

function vanKm(item) {
  const start = Number(item.odoCheckIn);
  const end = Number(item.odoCheckOut);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return 0;
  return Math.round(end - start);
}

function emptyAmStats() {
  return {
    soMaChuyen: 0,
    soNvpTtt: 0,
    soDonGanGiao: 0,
    soDonGanLay: 0,
    kmVan: 0,
  };
}

function addAmStats(stat, item) {
  stat.soMaChuyen += countTripCodes(item.maChuyenDi);
  stat.kmVan += vanKm(item);
  if (item.warehouseStatus !== "Đã xác nhận") return;
  stat.soNvpTtt += toCount(item.soNvpTtt);
  stat.soDonGanGiao += toCount(item.soDonGanGiao);
  stat.soDonGanLay += toCount(item.soDonGanLay);
}

// Tính các chỉ số tổng hợp cho 1 danh sách Assignment (dùng chung cho
// Dashboard hôm nay, biểu đồ xu hướng, và Report theo khoảng ngày).
function summarize(assignments) {
  const summary = {
    total: assignments.length,
    chuaThucHien: 0,
    daCheckIn: 0,
    hoanThanh: 0,
    chuaHoanThanh: 0,
    late: 0,
    lateCheckIn: 0,
    lateCheckOut: 0,
    gpsViolation: 0,
    gpsCheckIn: 0,
    gpsCheckOut: 0,
    choXacNhan: 0,
    daXacNhan: 0,
    khongXacNhan: 0,
  };

  for (const item of assignments) {
    if (item.trangThai === "Chưa thực hiện") summary.chuaThucHien++;
    if (item.trangThai === "Đã Check In") summary.daCheckIn++;
    if (item.trangThai === "Hoàn thành") summary.hoanThanh++;
    if (item.trangThai === "Chưa hoàn thành") summary.chuaHoanThanh++;

    const checkInStatus = getCheckInStatus(
      item.checkInTime,
      item.ngay,
      item.ca
    );
    const checkOutStatus = getCheckOutStatus(
      item.checkOutTime,
      item.ngay,
      item.ca
    );

    if (checkInStatus?.late) {
      summary.late++;
      summary.lateCheckIn++;
    }
    if (checkOutStatus?.late) summary.lateCheckOut++;
    if (item.checkInGpsValid === false) summary.gpsCheckIn++;
    if (item.checkOutGpsValid === false) summary.gpsCheckOut++;
    if (hasGpsViolation(item)) summary.gpsViolation++;

    if (item.warehouseStatus === "Chờ xác nhận") summary.choXacNhan++;
    if (item.warehouseStatus === "Đã xác nhận") summary.daXacNhan++;
    if (item.warehouseStatus === "Không xác nhận") summary.khongXacNhan++;
  }

  return summary;
}

// ==============================
// GET /api/stats/dashboard?from=&to=&kho=
// Số liệu theo khoảng ngày + kho (nhiều kho). Mặc định hôm nay / tất cả kho.
// ==============================
exports.getDashboardStats = async (req, res) => {
  try {
    const { from, to } = resolveDashboardRange(req.query);
    const khoFilter = resolveDashboardKhoFilter(req, req.query.kho);
    const scopedKho = getScopedKho(req);
    const selectedKho = parseQueryKhoList(req.query.kho);
    const { selected: selectedLoaiXe, vehicleIds } =
      await resolveLoaiXeVehicleIds(req.query.loaiXe);

    const where = applyWarehouseScope(req, {
      ngay: { [Op.between]: [from, to] },
    });
    if (khoFilter) where.kho = khoFilter;
    applyVehicleTypeFilter(where, vehicleIds);

    const resourceWhere = khoFilter
      ? { kho: khoFilter }
      : scopedKho
        ? { kho: warehouseKhoFilter(scopedKho) }
        : {};
    const vehicleWhere = { ...resourceWhere };
    const loaiXeWhere = loaiXeMatchWhere(selectedLoaiXe);
    if (loaiXeWhere) Object.assign(vehicleWhere, loaiXeWhere);

    const assignments = await Assignment.findAll({
      where,
      attributes: ASSIGNMENT_STATS_ATTRS,
      raw: true,
    });
    const vehicles = await Vehicle.findAll({
      where: vehicleWhere,
      attributes: ["trangThai"],
    });
    const drivers = await Driver.findAll({
      where: resourceWhere,
      attributes: ["trangThai"],
    });

    const periodSummary = summarize(assignments);
    const trend = listDays(from, to).map((dStr) => {
      const daySummary = summarize(
        assignments.filter((item) => assignmentDateKey(item.ngay) === dStr)
      );
      return {
        ngay: dStr,
        total: daySummary.total,
        hoanThanh: daySummary.hoanThanh,
        late: daySummary.late,
        gpsViolation: daySummary.gpsViolation,
      };
    });

    const totalVehicles = vehicles.length;
    const activeVehicles = vehicles.filter(
      (item) => item.trangThai === "Hoạt động"
    ).length;
    const totalDrivers = drivers.length;
    const activeDrivers = drivers.filter(
      (item) => item.trangThai === "Đang làm"
    ).length;

    res.json({
      success: true,
      data: {
        from,
        to,
        today: periodSummary,
        vehicles: { total: totalVehicles, active: activeVehicles },
        drivers: { total: totalDrivers, active: activeDrivers },
        trend,
        kho: scopedKho,
        khoList: parseKhoList(scopedKho),
        selectedKho,
        selectedLoaiXe,
      },
    });
    kickOverdueMark();
  } catch (err) {
    console.error(err);

    res.status(err.status || 500).json({
      success: false,
      message: err.message,
    });
  }
};

// ==============================
// GET /api/stats/alerts
// Cảnh báo cần xử lý: trễ giờ / GPS / quá hạn (hôm nay)
// + chờ kho xác nhận (còn pending)
// ==============================
exports.getAlerts = async (req, res) => {
  try {
    const { from, to } = resolveDashboardRange(req.query);
    const khoFilter = resolveDashboardKhoFilter(req, req.query.kho);
    const { vehicleIds } = await resolveLoaiXeVehicleIds(req.query.loaiXe);

    const includeMin = [
      { model: Vehicle, attributes: VEHICLE_MIN_ATTRS },
      { model: Driver, attributes: DRIVER_MIN_ATTRS },
    ];

    const rangeWhere = applyWarehouseScope(req, {
      ngay: { [Op.between]: [from, to] },
    });
    if (khoFilter) rangeWhere.kho = khoFilter;
    applyVehicleTypeFilter(rangeWhere, vehicleIds);

    const todayAssignments = await Assignment.findAll({
      where: rangeWhere,
      attributes: ASSIGNMENT_STATS_ATTRS,
      include: includeMin,
      order: [["updatedAt", "DESC"]],
    });
    const pendingWhere = applyWarehouseScope(req, {
      warehouseStatus: "Chờ xác nhận",
      ngay: { [Op.between]: [from, to] },
    });
    if (khoFilter) pendingWhere.kho = khoFilter;
    applyVehicleTypeFilter(pendingWhere, vehicleIds);
    const pendingWarehouse = await Assignment.findAll({
      where: pendingWhere,
      attributes: ASSIGNMENT_STATS_ATTRS,
      include: includeMin,
      order: [["checkOutTime", "DESC"]],
    });

    const items = [];

    function pushItem(item, type, label, detail, extra = {}) {
      items.push({
        id: item.id,
        type,
        label,
        detail,
        ngay: item.ngay,
        ca: item.ca,
        kho: item.kho,
        trangThai: item.trangThai,
        driverName: item.Driver?.hoTen || "—",
        driverMsnv: item.Driver?.msnv || "",
        bienSo: item.Vehicle?.bienSo || "—",
        checkInTime: item.checkInTime,
        ...extra,
      });
    }

    const now = new Date();

    for (const item of todayAssignments) {
      if (item.trangThai === "Chưa hoàn thành") {
        pushItem(
          item,
          "chuaHoanThanh",
          "Chưa hoàn thành (quá hạn)",
          "Chưa Check Out đúng giờ ca"
        );
      }

      const missingCheckIn = getMissingCheckInAlert(
        item.ngay,
        item.ca,
        item.checkInTime,
        now
      );

      if (missingCheckIn) {
        pushItem(
          item,
          "chuaCheckIn",
          "Chưa Check In",
          `Quá giờ vào ca ${missingCheckIn.shiftStartLabel} — đã ${missingCheckIn.minutes} phút`,
          { minutes: missingCheckIn.minutes }
        );
      }

      const checkInStatus = getCheckInStatus(
        item.checkInTime,
        item.ngay,
        item.ca
      );

      if (checkInStatus?.late) {
        pushItem(
          item,
          "late",
          "Trễ giờ Check In",
          `Trễ ${checkInStatus.minutes} phút so với 7:30`,
          { minutes: checkInStatus.minutes }
        );
      }

      if (hasGpsViolation(item)) {
        const parts = [];
        if (item.checkInGpsValid === false) parts.push("Check In");
        if (item.checkOutGpsValid === false) parts.push("Check Out");
        pushItem(
          item,
          "gps",
          "Vi phạm GPS",
          `${parts.join(" & ")} ngoài bán kính kho`
        );
      }
    }

    for (const item of pendingWarehouse) {
      pushItem(
        item,
        "choXacNhan",
        "Chờ kho xác nhận",
        "Đã Check Out — cần kho xử lý"
      );
    }

    const typeOrder = {
      chuaCheckIn: 0,
      choXacNhan: 1,
      chuaHoanThanh: 2,
      late: 3,
      gps: 4,
    };

    const groupMap = new Map();
    for (const item of items) {
      const key = `${item.type}||${item.kho || ""}`;
      if (!groupMap.has(key)) {
        groupMap.set(key, {
          type: item.type,
          kho: item.kho || "Không rõ kho",
          label: item.label,
          count: 0,
          trips: [],
        });
      }
      const group = groupMap.get(key);
      group.count += 1;
      group.trips.push({
        id: item.id,
        driverName: item.driverName,
        bienSo: item.bienSo,
        ca: item.ca,
        ngay: item.ngay,
        checkInTime: item.checkInTime,
        minutes: item.minutes || 0,
        detail: item.detail,
      });
    }

    const groups = [...groupMap.values()]
      .map((group) => {
        if (group.type === "late" || group.type === "chuaCheckIn") {
          group.trips.sort((a, b) => (b.minutes || 0) - (a.minutes || 0));
        }
        return group;
      })
      .sort(
        (a, b) =>
          (typeOrder[a.type] ?? 9) - (typeOrder[b.type] ?? 9) ||
          b.count - a.count
      );

    items.sort(
      (a, b) => (typeOrder[a.type] ?? 9) - (typeOrder[b.type] ?? 9)
    );

    const counts = {
      chuaCheckIn: items.filter((i) => i.type === "chuaCheckIn").length,
      late: items.filter((i) => i.type === "late").length,
      gpsViolation: items.filter((i) => i.type === "gps").length,
      chuaHoanThanh: items.filter((i) => i.type === "chuaHoanThanh").length,
      choXacNhan: pendingWarehouse.length,
    };

    counts.total =
      counts.chuaCheckIn +
      counts.late +
      counts.gpsViolation +
      counts.chuaHoanThanh +
      counts.choXacNhan;

    res.json({
      success: true,
      data: {
        counts,
        groups,
        items: items.slice(0, 20),
        refreshedAt: new Date().toISOString(),
      },
    });
    kickOverdueMark();
  } catch (err) {
    console.error(err);

    res.status(500).json({
      success: false,
      message: err.message,
    });
  }
};

// ==============================
// Tính toán Report theo khoảng ngày (dùng chung cho JSON + Excel)
// ==============================
async function buildReportData({ from, to, kho, duAn }) {
  const where = {
    ngay: { [Op.between]: [from, to] },
    duAn: duAnWhere(duAn),
  };

  if (kho) where.kho = warehouseKhoFilter(kho);

  const assignments = await Assignment.findAll({
    where,
    include: [Vehicle, Driver],
    order: [["ngay", "ASC"]],
  });

  const summary = summarize(assignments);

  // ==============================
  // Theo tài xế
  // ==============================
  const driverMap = new Map();

  for (const item of assignments) {
    const driver = item.Driver;
    if (!driver) continue;

    const key = driver.msnv;

    if (!driverMap.has(key)) {
      driverMap.set(key, {
        msnv: driver.msnv,
        hoTen: driver.hoTen,
        total: 0,
        hoanThanh: 0,
        checkInCount: 0,
        checkOutCount: 0,
        late: 0,
        lateCheckIn: 0,
        lateCheckOut: 0,
        gpsViolation: 0,
        gpsCheckIn: 0,
        gpsCheckOut: 0,
        ...emptyAmStats(),
      });
    }

    const stat = driverMap.get(key);
    stat.total++;

    if (item.trangThai === "Hoàn thành") stat.hoanThanh++;

    const checkInStatus = getCheckInStatus(
      item.checkInTime,
      item.ngay,
      item.ca
    );
    const checkOutStatus = getCheckOutStatus(
      item.checkOutTime,
      item.ngay,
      item.ca
    );

    if (item.checkInTime) stat.checkInCount++;
    if (item.checkOutTime) stat.checkOutCount++;
    if (checkInStatus?.late) {
      stat.late++;
      stat.lateCheckIn++;
    }
    if (checkOutStatus?.late) stat.lateCheckOut++;
    if (item.checkInGpsValid === false) stat.gpsCheckIn++;
    if (item.checkOutGpsValid === false) stat.gpsCheckOut++;
    if (hasGpsViolation(item)) stat.gpsViolation++;
    addAmStats(stat, item);
  }

  const byDriver = Array.from(driverMap.values())
    .map((stat) => ({
      ...stat,
      onTimeRate:
        stat.checkInCount > 0
          ? Math.round(
              ((stat.checkInCount - stat.lateCheckIn) / stat.checkInCount) * 100
            )
          : 0,
      onTimeCheckInRate:
        stat.checkInCount > 0
          ? Math.round(
              ((stat.checkInCount - stat.lateCheckIn) / stat.checkInCount) * 100
            )
          : 0,
      onTimeCheckOutRate:
        stat.checkOutCount > 0
          ? Math.round(
              ((stat.checkOutCount - stat.lateCheckOut) / stat.checkOutCount) *
                100
            )
          : 0,
    }))
    .sort((a, b) => b.total - a.total);

  // ==============================
  // Theo kho
  // ==============================
  const warehouseMap = new Map();

  for (const item of assignments) {
    const key = item.kho || "Không rõ";

    if (!warehouseMap.has(key)) {
      warehouseMap.set(key, {
        kho: key,
        total: 0,
        choXacNhan: 0,
        daXacNhan: 0,
        khongXacNhan: 0,
        ...emptyAmStats(),
      });
    }

    const stat = warehouseMap.get(key);
    stat.total++;

    if (item.warehouseStatus === "Chờ xác nhận") stat.choXacNhan++;
    if (item.warehouseStatus === "Đã xác nhận") stat.daXacNhan++;
    if (item.warehouseStatus === "Không xác nhận") stat.khongXacNhan++;
    addAmStats(stat, item);
  }

  const byWarehouse = Array.from(warehouseMap.values())
    .map((stat) => ({
      ...stat,
      confirmRate:
        stat.total > 0
          ? Math.round((stat.daXacNhan / stat.total) * 100)
          : 0,
    }))
    .sort((a, b) => b.total - a.total);

  const hcm = isVungHcm(duAn);
  const amTotals = emptyAmStats();
  for (const item of assignments) addAmStats(amTotals, item);

  const hcmOverview = hcm
    ? {
        ...amTotals,
        soPhanCong: assignments.length,
        daXacNhan: summary.daXacNhan,
        choXacNhan: summary.choXacNhan,
      }
    : null;

  const hcmDetails = hcm
    ? assignments.map((item) => ({
        ngay: item.ngay,
        ca: item.ca,
        kho: item.kho,
        bienSo: item.Vehicle?.bienSo || "",
        msnv: item.Driver?.msnv || "",
        hoTen: item.Driver?.hoTen || "",
        maChuyenDi: item.maChuyenDi || "",
        soMaChuyen: countTripCodes(item.maChuyenDi),
        soNvpTtt: item.warehouseStatus === "Đã xác nhận" ? toCount(item.soNvpTtt) : 0,
        soDonGanGiao:
          item.warehouseStatus === "Đã xác nhận" ? toCount(item.soDonGanGiao) : 0,
        soDonGanLay:
          item.warehouseStatus === "Đã xác nhận" ? toCount(item.soDonGanLay) : 0,
        kmVan: vanKm(item),
        warehouseStatus: item.warehouseStatus || "",
      }))
    : [];

  return { summary, byDriver, byWarehouse, hcmOverview, hcmDetails };
}

// ==============================
// GET /api/stats/report?from=&to=&kho=
// ==============================
exports.getReportStats = async (req, res) => {
  try {
    await markOverdueAssignments();

    const today = new Date().toISOString().split("T")[0];

    let { from, to, kho, duAn } = req.query;

    if (!from) from = today;
    if (!to) to = from;
    duAn = parseDuAn(duAn);

    if (isLocationScoped(req.user)) {
      if (kho) {
        try {
          assertWarehouseAccess(req, kho);
        } catch (scopeErr) {
          return res.status(scopeErr.status || 403).json({
            success: false,
            message: scopeErr.message,
          });
        }
      } else {
        kho = getScopedKho(req);
      }
    }

    const data = await buildReportData({ from, to, kho, duAn });
    const { hcmDetails: _hcmDetails, ...payload } = data;

    res.json({
      success: true,
      data: payload,
    });
  } catch (err) {
    console.error(err);

    res.status(500).json({
      success: false,
      message: err.message,
    });
  }
};

// ==============================
// GET /api/stats/report/export?from=&to=&kho=
// ==============================
exports.exportReportExcel = async (req, res) => {
  try {
    const today = new Date().toISOString().split("T")[0];

    let { from, to, kho, duAn } = req.query;

    if (!from) from = today;
    if (!to) to = from;
    duAn = parseDuAn(duAn);
    const hcm = isVungHcm(duAn);

    if (isLocationScoped(req.user)) {
      if (kho) {
        try {
          assertWarehouseAccess(req, kho);
        } catch (scopeErr) {
          return res.status(scopeErr.status || 403).json({
            success: false,
            message: scopeErr.message,
          });
        }
      } else {
        kho = getScopedKho(req);
      }
    }

    const { summary, byDriver, byWarehouse, hcmOverview, hcmDetails } =
      await buildReportData({
        from,
        to,
        kho,
        duAn,
      });

    const summaryRows = [
      { "Chỉ số": "Tổng phân công", "Giá trị": summary.total },
      { "Chỉ số": "Hoàn thành", "Giá trị": summary.hoanThanh },
      { "Chỉ số": "Chưa hoàn thành", "Giá trị": summary.chuaHoanThanh },
      { "Chỉ số": "Trễ giờ Check In", "Giá trị": summary.lateCheckIn },
      { "Chỉ số": "Trễ giờ Check Out", "Giá trị": summary.lateCheckOut },
      { "Chỉ số": "Vi phạm GPS Check In", "Giá trị": summary.gpsCheckIn },
      { "Chỉ số": "Vi phạm GPS Check Out", "Giá trị": summary.gpsCheckOut },
      {
        "Chỉ số": hcm ? "Chờ AM xác nhận" : "Chờ kho xác nhận",
        "Giá trị": summary.choXacNhan,
      },
      {
        "Chỉ số": hcm ? "AM đã xác nhận" : "Kho đã xác nhận",
        "Giá trị": summary.daXacNhan,
      },
      {
        "Chỉ số": hcm ? "AM không xác nhận" : "Kho không xác nhận",
        "Giá trị": summary.khongXacNhan,
      },
      ...(hcm && hcmOverview
        ? [
            { "Chỉ số": "Số mã chuyến", "Giá trị": hcmOverview.soMaChuyen },
            { "Chỉ số": "Số NVPTTT đi theo xe", "Giá trị": hcmOverview.soNvpTtt },
            { "Chỉ số": "Số đơn gán giao", "Giá trị": hcmOverview.soDonGanGiao },
            { "Chỉ số": "Số đơn gán lấy", "Giá trị": hcmOverview.soDonGanLay },
            { "Chỉ số": "Số km chạy xe Van", "Giá trị": hcmOverview.kmVan },
          ]
        : []),
    ];

    const driverRows = byDriver.map((d) => ({
      "MSNV": d.msnv,
      "Họ tên": d.hoTen,
      "Tổng phân công": d.total,
      "Hoàn thành": d.hoanThanh,
      "Trễ Check In": d.lateCheckIn,
      "Trễ Check Out": d.lateCheckOut,
      "Vi phạm GPS Check In": d.gpsCheckIn,
      "Vi phạm GPS Check Out": d.gpsCheckOut,
      "Tỷ lệ đúng giờ Check In (%)": d.onTimeCheckInRate,
      "Tỷ lệ đúng giờ Check Out (%)": d.onTimeCheckOutRate,
      ...(hcm
        ? {
            "Số mã chuyến": d.soMaChuyen,
            "Số NVPTTT": d.soNvpTtt,
            "Đơn gán giao": d.soDonGanGiao,
            "Đơn gán lấy": d.soDonGanLay,
            "Km Van": d.kmVan,
          }
        : {}),
    }));

    const warehouseRows = byWarehouse.map((w) => ({
      [hcm ? "Bưu cục" : "Kho"]: w.kho,
      "Tổng phân công": w.total,
      "Chờ xác nhận": w.choXacNhan,
      "Đã xác nhận": w.daXacNhan,
      "Không xác nhận": w.khongXacNhan,
      "Tỷ lệ xác nhận (%)": w.confirmRate,
      ...(hcm
        ? {
            "Số mã chuyến": w.soMaChuyen,
            "Số NVPTTT": w.soNvpTtt,
            "Đơn gán giao": w.soDonGanGiao,
            "Đơn gán lấy": w.soDonGanLay,
            "Km Van": w.kmVan,
          }
        : {}),
    }));

    const workbook = XLSX.utils.book_new();

    XLSX.utils.book_append_sheet(
      workbook,
      XLSX.utils.json_to_sheet(summaryRows),
      "TongQuan"
    );

    XLSX.utils.book_append_sheet(
      workbook,
      XLSX.utils.json_to_sheet(driverRows),
      "TheoTaiXe"
    );

    XLSX.utils.book_append_sheet(
      workbook,
      XLSX.utils.json_to_sheet(warehouseRows),
      hcm ? "TheoBuuCuc" : "TheoKho"
    );

    if (hcm) {
      XLSX.utils.book_append_sheet(
        workbook,
        XLSX.utils.json_to_sheet(
          (hcmDetails || []).map((row) => ({
            "Ngày": row.ngay,
            "Ca": row.ca,
            "Bưu cục": row.kho,
            "Biển số": row.bienSo,
            "MSNV": row.msnv,
            "Tài xế": row.hoTen,
            "AM xác nhận": row.warehouseStatus,
            "Mã chuyến": row.maChuyenDi,
            "Số mã chuyến": row.soMaChuyen,
            "Số NVPTTT đi theo xe": row.soNvpTtt,
            "Số đơn gán giao": row.soDonGanGiao,
            "Số đơn gán lấy": row.soDonGanLay,
            "Số km chạy xe Van": row.kmVan,
          }))
        ),
        "ChiTietVung"
      );
    }

    const buffer = XLSX.write(workbook, {
      type: "buffer",
      bookType: "xlsx",
    });

    res.setHeader(
      "Content-Disposition",
      `attachment; filename="bao-cao-${from}_${to}.xlsx"`
    );

    res.setHeader(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    );

    res.send(buffer);
  } catch (err) {
    console.error(err);

    res.status(500).json({
      success: false,
      message: err.message,
    });
  }
};
