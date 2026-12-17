const { Op } = require("sequelize");
const XLSX = require("xlsx");

const Assignment = require("../models/Assignment");
const Vehicle = require("../models/Vehicle");
const Driver = require("../models/Driver");
const IncidentReport = require("../models/IncidentReport");

const {
  vietnamToday,
  formatVietnamDate,
  formatVietnamDateTime,
  assignmentDateText,
  parseNgay,
  assignmentDays,
  findDriversByMsnv,
  markOverdueAssignments,
  findUnfinishedAssignment,
} = require("../utils/assignmentHelpers");
const {
  normalizeCots,
  ktcCots,
  isLichConfirmed,
  isTripInProgress,
} = require("../utils/scheduleHelpers");
const { hasApprovedLeave } = require("./leaveRequestController");
const { notifyDrivers, isUpcoming, formatDay } = require("../utils/notify");
const { attachOdoWarnings } = require("../utils/odoAudit");
const { readOdoFromPhoto, compareOdo, isEnabled: odoAiEnabled } = require("../utils/odoAi");

// Cảnh báo ODO chỉ để admin tham khảo: lỗi khi tính thì vẫn trả danh sách.
async function withOdoWarnings(assignments) {
  try {
    return await attachOdoWarnings(assignments);
  } catch (err) {
    console.error("attachOdoWarnings:", err.message);
    return assignments;
  }
}

const {
  applyWarehouseScope,
  assertWarehouseAccess,
  assertWarehouseKhoChoice,
  isLocationScoped,
} = require("../utils/scopeHelpers");
const { syncVehicleKmFromOdo } = require("../utils/syncVehicleKm");
const {
  parseOdo,
  findPreviousOdo,
  validateCheckInOdo,
  validateCheckOutOdo,
} = require("../utils/odoHelpers");
const { getShiftPayroll } = require("../utils/shiftHelpers");
const {
  normalizeKhoName,
  attachLocationToAssignment,
} = require("../utils/ensureWarehouses");
const { parseDuAn, isVungHcm, duAnWhere } = require("../constants/projects");
const { ensureAssignmentColumns } = require("../utils/ensureAssignmentColumns");
const {
  withReadablePhotos,
} = require("../utils/uploadToSupabase");

async function plateOf(vehicleId) {
  if (!vehicleId) return "";
  const vehicle = await Vehicle.findByPk(vehicleId, { attributes: ["bienSo"] });
  return vehicle?.bienSo || "";
}

function newScheduleNotice({ driverId, ngay, kho, ca, bienSo, by, duAn }) {
  return {
    driverId,
    loai: "LICH",
    link: "/schedule",
    tieuDe: `Bạn có lịch mới ngày ${formatDay(ngay)}`,
    noiDung: `${isVungHcm(duAn) ? "Bưu cục" : "Kho"}: ${kho} · Xe: ${bienSo || "--"} · ${ca}. Vào mục Lịch để xác nhận.`,
    createdBy: by,
  };
}

// Tài xế đã được duyệt nghỉ ngày đó -> trả câu báo chặn, ngược lại null.
async function leaveBlockMessage(driverId, ngay) {
  if (!driverId || !ngay) return null;
  if (!(await hasApprovedLeave(driverId, ngay))) return null;
  const driver = await Driver.findByPk(driverId, { attributes: ["msnv", "hoTen"] });
  const [y, m, d] = assignmentDateText(ngay).split("-");
  const who = driver ? `${driver.msnv} - ${driver.hoTen}` : "này";
  return `Tài xế ${who} đã được duyệt nghỉ phép ngày ${d}/${m}/${y}. Không thể phân công.`;
}

function denyIfOutOfScope(req, res, assignment) {
  try {
    assertWarehouseAccess(req, assignment.kho);
    return false;
  } catch (scopeErr) {
    res.status(scopeErr.status || 403).json({
      success: false,
      message: scopeErr.message,
    });
    return true;
  }
}

const LIST_VEHICLE_ATTRS = ["id", "bienSo", "loaiXe", "trangThai"];
const LIST_DRIVER_ATTRS = ["id", "msnv", "hoTen", "soDienThoai", "trangThai"];

function assignmentListIncludes() {
  return [
    { model: Vehicle, attributes: LIST_VEHICLE_ATTRS },
    { model: Driver, attributes: LIST_DRIVER_ATTRS },
  ];
}

function kickOverdueMark() {
  markOverdueAssignments().catch((err) =>
    console.error("markOverdueAssignments:", err.message)
  );
}

// ==============================
// Driver - Lấy phân công hôm nay theo MSNV
// ==============================
exports.getTodayAssignment = async (req, res) => {
  try {

    await markOverdueAssignments();

    const { msnv } = req.params;
    const today = vietnamToday();
    const days = assignmentDays();

    const drivers = await findDriversByMsnv(msnv);

    if (!drivers.length) {
      return res.status(404).json({
        success: false,
        message: "Không tìm thấy tài xế.",
      });
    }

    const driverIds = drivers.map((item) => item.id);

    const rows = await Assignment.findAll({
      where: {
        ngay: { [Op.in]: days },
        driverId: { [Op.in]: driverIds },
      },
      include: [
        Vehicle,
        Driver,
        { model: IncidentReport, as: "incidents" },
      ],
      order: [
        ["ngay", "DESC"],
        ["ca", "ASC"],
      ],
    });

    const dateOf = (item) => assignmentDateText(item.ngay);
    const utcToday = new Date().toISOString().split("T")[0];
    const canOperate = (item) =>
      item && (isTripInProgress(item) || isLichConfirmed(item));

    let assignment =
      rows.find((item) => dateOf(item) === today && canOperate(item)) ||
      rows.find((item) => dateOf(item) === utcToday && canOperate(item)) ||
      rows.find((item) => isTripInProgress(item)) ||
      null;

    if (!assignment) {
      assignment = await Assignment.findOne({
        where: {
          driverId: { [Op.in]: driverIds },
          trangThai: { [Op.in]: ["Đã Check In", "Chưa hoàn thành"] },
        },
        include: [
          Vehicle,
          Driver,
          { model: IncidentReport, as: "incidents" },
        ],
        order: [
          ["ngay", "DESC"],
          ["ca", "ASC"],
        ],
      });
    }

    if (!assignment) {
      const todayRow = rows.find((item) => dateOf(item) === today);
      return res.status(404).json({
        success: false,
        message: todayRow
          ? "Chưa xác nhận lịch cho hôm nay. Vào mục Lịch để xác nhận."
          : "Hôm nay chưa có phân công.",
      });
    }

    const data = await withReadablePhotos(assignment);
    await attachLocationToAssignment(data, assignment);
    data.cots = normalizeCots(data.cots);
    data.ktcCots = ktcCots(data.cots);

    res.json({
      success: true,
      data,
    });

  } catch (err) {

    res.status(500).json({
      success: false,
      message: err.message,
    });

  }
};

// ==============================
// Admin - Danh sách phân công hôm nay
// ==============================
exports.getTodayAssignments = async (req, res) => {
  try {

    const today = vietnamToday();

    const where = applyWarehouseScope(req, { ngay: today });

    const assignments = await Assignment.findAll({
      where,
      include: assignmentListIncludes(),
      order: [
        ["ca", "ASC"],
        ["kho", "ASC"],
      ],
    });

    res.json({
      success: true,
      data: assignments,
    });

    kickOverdueMark();

  } catch (err) {

    res.status(500).json({
      success: false,
      message: err.message,
    });

  }
};

// ==============================
// Danh sách phân công
// Hỗ trợ xem theo 1 ngày (ngay) hoặc khoảng ngày (from - to)
// Mặc định (không truyền gì) = hôm nay
// ==============================
exports.getAssignments = async (req, res) => {
  try {
    await ensureAssignmentColumns();

    const today = vietnamToday();

    let { ngay, from, to } = req.query;

    if (ngay) {
      from = ngay;
      to = ngay;
    }

    if (!from) from = today;
    if (!to) to = from;

    const where = applyWarehouseScope(req, {
      ngay: {
        [Op.between]: [from, to],
      },
      duAn: duAnWhere(req.query.duAn),
    });

    const assignments = await Assignment.findAll({
      where,
      include: assignmentListIncludes(),
      order: [
        ["ngay", "ASC"],
        ["ca", "ASC"],
        ["kho", "ASC"],
      ],
    });

    res.json({
      success: true,
      data: await withOdoWarnings(assignments),
    });

    kickOverdueMark();

  } catch (err) {

    res.status(500).json({
      success: false,
      message: /nxdomain|ENOTFOUND|timeout|ECONNREFUSED/i.test(err.message || "")
        ? "Không kết nối được database. Kiểm tra Supabase còn chạy (không bị Pause) rồi tải lại trang."
        : err.message,
    });

  }
};

// ==============================
// Xuất Excel danh sách phân công theo khoảng ngày
// ==============================
exports.exportExcel = async (req, res) => {
  try {

    await markOverdueAssignments();

    const today = vietnamToday();

    let { from, to } = req.query;

    if (!from) from = today;
    if (!to) to = from;

    const where = applyWarehouseScope(req, {
      ngay: {
        [Op.between]: [from, to],
      },
      duAn: duAnWhere(req.query.duAn),
    });

    const assignments = await Assignment.findAll({
      where,
      include: [Vehicle, Driver],
      order: [
        ["ngay", "ASC"],
        ["ca", "ASC"],
        ["kho", "ASC"],
      ],
    });

    const warned = await withOdoWarnings(assignments);
    const warningsById = new Map(
      warned.map((item) => [Number(item.id), item.odoCanhBao || []])
    );

    const rows = assignments.map((item) => {
      const payroll = getShiftPayroll(item.ca);

      return {
      "Ngày": formatVietnamDate(item.ngay),
      "Ca": item.ca,
      "Thời gian check in": payroll.checkIn,
      "Thời gian check out": payroll.checkOut,
      "Ca làm việc": payroll.caLamViec,
      "Loại": payroll.loai,
      "Lương": payroll.luong,
      [isVungHcm(req.query.duAn) ? "Bưu cục" : "Kho"]: item.kho,
      "Biển số": item.Vehicle?.bienSo || "",
      "Loại xe": item.Vehicle?.loaiXe || "",
      "MSNV": item.Driver?.msnv || "",
      "Họ tên": item.Driver?.hoTen || "",
      "SĐT": item.Driver?.soDienThoai || "",
      "Check In - Thời gian": formatVietnamDateTime(item.checkInTime),
      "Check In - ODO": item.odoCheckIn ?? "",
      "Check In - AI đọc ODO": item.odoCheckInAi ?? "",
      "Check Out - Thời gian": formatVietnamDateTime(item.checkOutTime),
      "Check Out - ODO": item.odoCheckOut ?? "",
      "Check Out - AI đọc ODO": item.odoCheckOutAi ?? "",
      "Cảnh báo ODO": (warningsById.get(Number(item.id)) || []).join("\n"),
      "User xác nhận": item.warehouseConfirmBy || "",
      ...(isVungHcm(req.query.duAn)
        ? {
            "Mã chuyến": item.maChuyenDi || "",
            "Số NVPTTT đi theo xe": item.soNvpTtt ?? "",
            "Số đơn gán giao": item.soDonGanGiao ?? "",
            "Số đơn gán lấy": item.soDonGanLay ?? "",
          }
        : {
            "Mã chuyến đi": item.maChuyenDi || "",
          }),
      };
    });

    const worksheet = XLSX.utils.json_to_sheet(rows);
    const range = worksheet["!ref"]
      ? XLSX.utils.decode_range(worksheet["!ref"])
      : null;
    if (range) {
      const dateAndTimeHeaders = new Set([
        "Ngày",
        "Thời gian check in",
        "Thời gian check out",
        "Ca làm việc",
        "Check In - Thời gian",
        "Check Out - Thời gian",
      ]);
      const textCols = [];
      for (let col = range.s.c; col <= range.e.c; col += 1) {
        const header = worksheet[XLSX.utils.encode_cell({ r: 0, c: col })];
        if (header && dateAndTimeHeaders.has(String(header.v))) textCols.push(col);
      }
      for (const col of textCols) {
        for (let row = 1; row <= range.e.r; row += 1) {
          const addr = XLSX.utils.encode_cell({ r: row, c: col });
          const cell = worksheet[addr];
          if (!cell || cell.v === "" || cell.v == null) continue;
          cell.t = "s";
          cell.v = String(cell.v);
          cell.z = "@";
        }
      }
    }
    const workbook = XLSX.utils.book_new();

    XLSX.utils.book_append_sheet(
      workbook,
      worksheet,
      "PhanCong"
    );

    const buffer = XLSX.write(workbook, {
      type: "buffer",
      bookType: "xlsx",
    });

    res.setHeader(
      "Content-Disposition",
      `attachment; filename="phan-cong-${from}_${to}.xlsx"`
    );

    res.setHeader(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    );

    res.send(buffer);

  } catch (err) {

    res.status(500).json({
      success: false,
      message: err.message,
    });

  }
};

exports.downloadTemplate = (req, res) => {
  const hcm = isVungHcm(req.query.duAn);

  // GXT và Vùng HCM dùng chung một dạng bảng kế hoạch (COT 1 = chuyến chính,
  // COT 2..5 = cột KTC chạy tiếp). Cột COT nào không dùng thì để trống.
  // Vùng HCM: cột địa điểm là BƯU CỤC (ghi tên hoặc ID bưu cục).
  const header = [
    "Ngày",
    hcm ? "BƯU CỤC" : "KHO",
    "COT 1", "TIME IN", "TIME OUT",
    "COT 2", "TIME IN", "TIME OUT",
    "COT 3", "TIME IN", "TIME OUT",
    "COT 4", "TIME IN", "TIME OUT",
    "COT 5", "TIME IN", "TIME OUT",
    "Biển số xe",
    "Loại Xe",
    "Tài xế (MSNV Họ tên)",
  ];
  const sampleRows = hcm
    ? [
        [
          "10/12/2026", "Bưu cục mẫu - Q.1",
          "HCM_Q1_01", "07:30", "18:30",
          "", "", "",
          "SG_LAYC_062_1", "18:00", "20:00",
          "", "", "",
          "", "", "",
          "50F-12345", "VAN", "3195987 Nguyễn Văn A",
        ],
        [
          "10/12/2026", "5001",
          "HCM_Q3_01", "07:30", "18:30",
          "", "", "",
          "", "", "",
          "", "", "",
          "", "", "",
          "50E-67890", "VAN", "3180640 Trần Văn B",
        ],
      ]
    : [
        [
          "10/12/2026", "Tân Bình",
          "GXT_TB_01", "07:30", "18:30",
          "", "", "",
          "SG_LAYC_062_1", "18:00", "20:00",
          "SG_LAY20_022", "20:00", "23:00",
          "", "", "",
          "50H-94453", "VAN", "3195987 Nguyễn Văn A",
        ],
        [
          "10/12/2026", "Tân Tạo",
          "GXT_TT_01", "07:30", "18:30",
          "", "", "",
          "SG_LAYC_054", "18:00", "20:00",
          "", "", "",
          "", "", "",
          "50E-18532", "VAN", "3180640 Trần Văn B",
        ],
      ];

  const worksheet = XLSX.utils.aoa_to_sheet([header, ...sampleRows]);
  worksheet["!cols"] = header.map((name, index) => ({
    wch: index === 1 && hcm ? 22 : name.startsWith("COT") ? 16 : name.startsWith("TIME") ? 9 : 14,
  }));
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, "PhanCong");

  const buffer = XLSX.write(workbook, {
    type: "buffer",
    bookType: "xlsx",
  });

  const filename = hcm
    ? "mau-phan-cong-vung-hcm.xlsx"
    : "mau-phan-cong-gxt.xlsx";

  res.setHeader(
    "Content-Disposition",
    `attachment; filename="${filename}"`
  );
  res.setHeader(
    "Content-Type",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
  );
  res.send(buffer);
};

// ==============================
// Thêm phân công
// ==============================
exports.createAssignment = async (req, res) => {
  try {

    await markOverdueAssignments();

    let {
      ngay,
      ca,
      kho,
      vehicleId,
      driverId,
      duAn: duAnRaw,
      cots,
    } = req.body;

    ngay = parseNgay(ngay);
    const duAn = parseDuAn(duAnRaw);

    if (!ngay || !ca || !kho || !vehicleId || !driverId) {
      return res.status(400).json({
        success: false,
        message: isVungHcm(duAn)
          ? "Thiếu ngày, ca, bưu cục, xe hoặc tài xế."
          : "Thiếu ngày, ca, kho, xe hoặc tài xế.",
      });
    }

    try {
      if (isVungHcm(duAn)) {
        kho = String(kho || "").trim();
        if (isLocationScoped(req.user)) {
          assertWarehouseAccess(req, kho);
        }
      } else if (isLocationScoped(req.user)) {
        kho = assertWarehouseKhoChoice(req, kho);
      } else {
        kho = normalizeKhoName(kho);
      }
    } catch (scopeErr) {
      return res.status(scopeErr.status || 403).json({
        success: false,
        message: scopeErr.message,
      });
    }

    // ==============================
    // Chặn trùng xe
    // Trong cùng 1 ngày, 1 xe chỉ được phân công 1 lần
    // (không phân biệt Ca)
    // ==============================
    const vehicleExists = await Assignment.findOne({
      where: {
        ngay,
        vehicleId,
      },
    });

    console.log("Vehicle Exists:", vehicleExists);

    if (vehicleExists) {
      return res.status(400).json({
        success: false,
        message: "Xe đã được phân công trong ngày này.",
      });
    }

    // ==============================
    // Chặn trùng tài xế
    // Trong cùng 1 ngày, 1 tài xế chỉ được phân công 1 lần
    // (không phân biệt Ca)
    // ==============================
    const driverExists = await Assignment.findOne({
      where: {
        ngay,
        driverId,
      },
    });

    console.log("Driver Exists:", driverExists);

    if (driverExists) {
      return res.status(400).json({
        success: false,
        message: "Tài xế đã được phân công trong ngày này.",
      });
    }

    const leaveMsg = await leaveBlockMessage(driverId, ngay);
    if (leaveMsg) {
      return res.status(400).json({
        success: false,
        message: leaveMsg,
      });
    }

    const cotList = normalizeCots(cots);

    // GXT và Vùng HCM: tài xế phải vào mục Lịch bấm xác nhận thì mới thao tác chuyến.
    const assignment = await Assignment.create({
      ngay,
      ca,
      kho,
      duAn,
      vehicleId,
      driverId,
      trangThai: "Chưa thực hiện",
      cots: cotList.length ? cotList : null,
      lichXacNhan: false,
    });

    if (isUpcoming(ngay)) {
      await notifyDrivers([
        newScheduleNotice({
          driverId,
          ngay,
          kho,
          ca,
          bienSo: await plateOf(vehicleId),
          by: req.identity?.msnv,
          duAn,
        }),
      ]);
    }

    res.status(201).json({
      success: true,
      data: assignment,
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
// CHECK IN
// ==============================
exports.checkIn = async (req, res) => {
  try {

    await markOverdueAssignments();

    const assignment = await Assignment.findByPk(
      req.params.id
    );

    if (!assignment) {
      return res.status(404).json({
        success: false,
        message: "Không tìm thấy phân công.",
      });
    }

    if (denyIfOutOfScope(req, res, assignment)) return;

    if (assignment.checkInTime) {
      return res.status(400).json({
        success: false,
        message: "Chuyến này đã Check In.",
      });
    }

    // ==============================
    // Chặn Check In nếu xe/tài xế còn chuyến
    // "Chưa hoàn thành" (chuyến cũ đã Check In nhưng
    // qua ngày vẫn chưa Check Out) - cần Admin Check Out hộ
    // để hoàn thành chuyến cũ trước
    // ==============================
    const unfinished = await findUnfinishedAssignment({
      vehicleId: assignment.vehicleId,
      driverId: assignment.driverId,
      excludeId: assignment.id,
    });

    if (unfinished) {

      const label =
        unfinished.type === "vehicle" ? "Xe" : "Tài xế";

      return res.status(400).json({
        success: false,
        message: `Chưa Check In được vì ${label.toLowerCase()} còn chuyến ngày ${unfinished.assignment.ngay} chưa hoàn thành. Cần Admin xác nhận hoàn thành (Check Out hộ) chuyến cũ trước.`,
      });

    }

    const {
      odoCheckIn,
      checkInLatitude,
      checkInLongitude,
    } = req.body;

    const odoCheck = await validateCheckInOdo({
      vehicleId: assignment.vehicleId,
      ngay: assignment.ngay,
      odo: odoCheckIn,
    });
    if (!odoCheck.ok) {
      return res.status(odoCheck.status).json(odoCheck.body);
    }

    await assignment.update({
      trangThai: "Đã Check In",
      checkInTime: new Date(),
      odoCheckIn: odoCheck.odo,
      checkInLatitude,
      checkInLongitude,
    });

    await syncVehicleKmFromOdo(assignment.vehicleId, odoCheckIn).catch((err) =>
      console.error("syncVehicleKmFromOdo:", err.message)
    );

    res.json({
      success: true,
      message: "Check In thành công.",
      data: assignment,
    });

  } catch (err) {

    res.status(500).json({
      success: false,
      message: err.message,
    });

  }
};

// ==============================
// CHECK OUT
// ==============================
exports.checkOut = async (req, res) => {
  try {

    const assignment = await Assignment.findByPk(
      req.params.id
    );

    if (!assignment) {
      return res.status(404).json({
        success: false,
        message: "Không tìm thấy phân công.",
      });
    }

    if (denyIfOutOfScope(req, res, assignment)) return;

    if (!assignment.checkInTime) {
      return res.status(400).json({
        success: false,
        message: "Chuyến này chưa Check In.",
      });
    }

    if (assignment.checkOutTime) {
      return res.status(400).json({
        success: false,
        message: "Chuyến này đã Check Out.",
      });
    }

    const {
      odoCheckOut,
      checkOutLatitude,
      checkOutLongitude,
      confirmAbnormalOdo,
    } = req.body;

    const odoCheck = await validateCheckOutOdo({
      vehicleId: assignment.vehicleId,
      ngay: assignment.ngay,
      odoCheckIn: assignment.odoCheckIn,
      odoCheckOut,
      confirmAbnormal: confirmAbnormalOdo,
    });
    if (!odoCheck.ok) {
      return res.status(odoCheck.status).json(odoCheck.body);
    }

    await assignment.update({
      trangThai: "Hoàn thành",
      checkOutTime: new Date(),
      odoCheckOut: odoCheck.odo,
      checkOutLatitude,
      checkOutLongitude,
      warehouseStatus: "Chờ xác nhận",
    });

    await syncVehicleKmFromOdo(assignment.vehicleId, odoCheckOut).catch((err) =>
      console.error("syncVehicleKmFromOdo:", err.message)
    );

    res.json({
      success: true,
      message: "Check Out thành công.",
      data: assignment,
    });

  } catch (err) {

    res.status(500).json({
      success: false,
      message: err.message,
    });

  }
};

// ==============================
// ADMIN CHECK OUT HỘ
// Dùng khi tài xế quên Check Out
// ==============================
exports.adminCheckOut = async (req, res) => {
  try {

    const assignment = await Assignment.findByPk(
      req.params.id
    );

    if (!assignment) {
      return res.status(404).json({
        success: false,
        message: "Không tìm thấy phân công.",
      });
    }

    if (denyIfOutOfScope(req, res, assignment)) return;

    if (!assignment.checkInTime) {
      return res.status(400).json({
        success: false,
        message: "Chuyến này chưa Check In.",
      });
    }

    if (assignment.checkOutTime) {
      return res.status(400).json({
        success: false,
        message: "Chuyến này đã Check Out.",
      });
    }

    const {
      odoCheckOut,
      checkOutLatitude,
      checkOutLongitude,
      checkOutBy,
      adminCheckoutReason,
      confirmAbnormalOdo,
    } = req.body;

    if (!checkOutBy || !adminCheckoutReason) {
      return res.status(400).json({
        success: false,
        message: "Vui lòng nhập người thực hiện và lý do Check Out hộ.",
      });
    }

    const odoCheck = await validateCheckOutOdo({
      vehicleId: assignment.vehicleId,
      ngay: assignment.ngay,
      odoCheckIn: assignment.odoCheckIn,
      odoCheckOut,
      confirmAbnormal: confirmAbnormalOdo,
    });
    if (!odoCheck.ok) {
      return res.status(odoCheck.status).json(odoCheck.body);
    }

    await assignment.update({
      trangThai: "Hoàn thành",
      checkOutTime: new Date(),
      odoCheckOut: odoCheck.odo,
      checkOutLatitude,
      checkOutLongitude,
      checkOutBy,
      adminCheckoutReason,
      warehouseStatus: "Chờ xác nhận",
    });

    await syncVehicleKmFromOdo(assignment.vehicleId, odoCheckOut).catch((err) =>
      console.error("syncVehicleKmFromOdo:", err.message)
    );

    res.json({
      success: true,
      message: "Admin Check Out hộ thành công.",
      data: assignment,
    });

  } catch (err) {

    res.status(500).json({
      success: false,
      message: err.message,
    });

  }
};

// ==============================
// KHO XÁC NHẬN
// Chỉ được xác nhận sau khi đã Check Out
// ==============================
function parseCountField(value, label) {
  const raw = String(value ?? "").trim();
  if (raw === "") {
    return { error: `Vui lòng nhập ${label}.` };
  }
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0) {
    return { error: `${label} phải là số nguyên từ 0 trở lên.` };
  }
  return { value: n };
}

exports.confirmWarehouse = async (req, res) => {
  try {
    await ensureAssignmentColumns();

    const assignment = await Assignment.findByPk(
      req.params.id
    );

    if (!assignment) {
      return res.status(404).json({
        success: false,
        message: "Không tìm thấy phân công.",
      });
    }

    if (denyIfOutOfScope(req, res, assignment)) return;

    const hcm = isVungHcm(assignment.duAn);

    if (!assignment.checkOutTime) {
      return res.status(400).json({
        success: false,
        message: hcm
          ? "Chuyến này chưa Check Out, AM chưa thể xác nhận."
          : "Chuyến này chưa Check Out, kho chưa thể xác nhận.",
      });
    }

    const {
      action, // "confirm" | "reject"
      warehouseConfirmBy,
      warehouseReason,
      maChuyenDi,
      soNvpTtt,
      soDonGanGiao,
      soDonGanLay,
    } = req.body;

    if (!warehouseConfirmBy) {
      return res.status(400).json({
        success: false,
        message: "Vui lòng nhập người xác nhận.",
      });
    }

    if (action === "confirm") {

      const tripCode = String(maChuyenDi || "").trim();

      if (!tripCode) {
        return res.status(400).json({
          success: false,
          message: hcm
            ? "Vui lòng nhập mã chuyến trước khi xác nhận."
            : "Vui lòng nhập mã chuyến đi trước khi xác nhận.",
        });
      }

      const payload = {
        warehouseStatus: "Đã xác nhận",
        warehouseReason: null,
        warehouseConfirmBy,
        warehouseConfirmTime: new Date(),
        maChuyenDi: tripCode,
      };

      if (hcm) {
        const nvp = parseCountField(soNvpTtt, "số NVPTTT đi theo xe");
        if (nvp.error) {
          return res.status(400).json({ success: false, message: nvp.error });
        }
        const giao = parseCountField(soDonGanGiao, "số đơn gán giao");
        if (giao.error) {
          return res.status(400).json({ success: false, message: giao.error });
        }
        const lay = parseCountField(soDonGanLay, "số đơn gán lấy");
        if (lay.error) {
          return res.status(400).json({ success: false, message: lay.error });
        }

        payload.soNvpTtt = nvp.value;
        payload.soDonGanGiao = giao.value;
        payload.soDonGanLay = lay.value;
      }

      await assignment.update(payload);

      return res.json({
        success: true,
        message: hcm ? "AM xác nhận thành công." : "Kho xác nhận thành công.",
        data: assignment,
      });

    }

    if (action === "reject") {

      if (!warehouseReason) {
        return res.status(400).json({
          success: false,
          message: "Vui lòng nhập lý do không xác nhận.",
        });
      }

      // Chuyến vẫn giữ trangThai "Hoàn thành" vì đã Check In + Check Out,
      // chỉ kho không đồng ý về chất lượng/sai lệch, tách biệt qua warehouseStatus
      await assignment.update({
        warehouseStatus: "Không xác nhận",
        warehouseReason,
        warehouseConfirmBy,
        warehouseConfirmTime: new Date(),
      });

      return res.json({
        success: true,
        message: "Đã ghi nhận từ chối xác nhận.",
        data: assignment,
      });

    }

    return res.status(400).json({
      success: false,
      message: "Hành động không hợp lệ.",
    });

  } catch (err) {

    res.status(500).json({
      success: false,
      message: err.message,
    });

  }
};

// ==============================
// Cập nhật phân công
// ==============================
exports.updateAssignment = async (req, res) => {
  try {

    await markOverdueAssignments();

    const assignment = await Assignment.findByPk(
      req.params.id
    );

    if (!assignment) {
      return res.status(404).json({
        success: false,
        message: "Không tìm thấy phân công",
      });
    }

    if (denyIfOutOfScope(req, res, assignment)) return;

    if (
      Object.prototype.hasOwnProperty.call(req.body, "odoCheckIn") ||
      Object.prototype.hasOwnProperty.call(req.body, "odoCheckOut")
    ) {
      return res.status(403).json({
        success: false,
        message: "Chỉ Super Admin được sửa số ODO trong chi tiết phân công.",
      });
    }

    let ngay = parseNgay(req.body.ngay) || assignment.ngay;
    let kho = req.body.kho || assignment.kho;
    const ca = req.body.ca || assignment.ca;
    const vehicleId = req.body.vehicleId || assignment.vehicleId;
    const driverId = req.body.driverId || assignment.driverId;
    const duAn = parseDuAn(req.body.duAn || assignment.duAn);

    try {
      if (isVungHcm(duAn)) {
        kho = String(kho || "").trim();
        if (isLocationScoped(req.user)) {
          assertWarehouseAccess(req, kho);
        }
      } else if (isLocationScoped(req.user)) {
        kho = assertWarehouseKhoChoice(req, kho);
      } else {
        kho = normalizeKhoName(kho);
      }
    } catch (scopeErr) {
      return res.status(scopeErr.status || 403).json({
        success: false,
        message: scopeErr.message,
      });
    }

    // ==============================
    // Chặn trùng xe
    // Trong cùng 1 ngày, 1 xe chỉ được phân công 1 lần
    // (không phân biệt Ca, loại trừ chính bản ghi đang sửa)
    // ==============================
    const vehicleExists = await Assignment.findOne({
      where: {
        ngay,
        vehicleId,
        id: {
          [Op.ne]: assignment.id,
        },
      },
    });

    if (vehicleExists) {
      return res.status(400).json({
        success: false,
        message: "Xe đã được phân công trong ngày này.",
      });
    }

    // ==============================
    // Chặn trùng tài xế
    // Trong cùng 1 ngày, 1 tài xế chỉ được phân công 1 lần
    // (không phân biệt Ca, loại trừ chính bản ghi đang sửa)
    // ==============================
    const driverExists = await Assignment.findOne({
      where: {
        ngay,
        driverId,
        id: {
          [Op.ne]: assignment.id,
        },
      },
    });

    if (driverExists) {
      return res.status(400).json({
        success: false,
        message: "Tài xế đã được phân công trong ngày này.",
      });
    }

    // Đổi tài xế hoặc đổi ngày sang ngày tài đã được duyệt nghỉ -> chặn.
    const driverChanged = Number(driverId) !== Number(assignment.driverId);
    const dayChanged =
      assignmentDateText(ngay) !== assignmentDateText(assignment.ngay);
    if (driverChanged || dayChanged) {
      const leaveMsg = await leaveBlockMessage(driverId, ngay);
      if (leaveMsg) {
        return res.status(400).json({
          success: false,
          message: leaveMsg,
        });
      }
    }

    const before = {
      ngay: assignmentDateText(assignment.ngay),
      ca: assignment.ca,
      kho: assignment.kho,
      vehicleId: assignment.vehicleId,
      driverId: assignment.driverId,
    };

    await assignment.update({
      ngay,
      ca,
      kho,
      duAn,
      vehicleId,
      driverId,
    });

    await notifyScheduleUpdate(req, before, {
      ngay: assignmentDateText(ngay),
      ca,
      kho,
      vehicleId,
      driverId,
      duAn,
    });

    res.json({
      success: true,
      message: "Cập nhật phân công thành công.",
      data: assignment,
    });

  } catch (err) {

    res.status(500).json({
      success: false,
      message: err.message,
    });

  }
};

// ==============================
// Super Admin - Sửa ODO Check In / Check Out
// ==============================
// Báo tài xế khi lịch đổi: đổi tài (báo cả tài cũ và tài mới) hoặc đổi
// ngày / ca / kho / xe.
async function notifyScheduleUpdate(req, before, after) {
  const by = req.identity?.msnv;
  const notices = [];

  if (Number(before.driverId) !== Number(after.driverId)) {
    if (isUpcoming(before.ngay)) {
      notices.push({
        driverId: before.driverId,
        loai: "LICH",
        link: "/schedule",
        tieuDe: `Lịch ngày ${formatDay(before.ngay)} đã chuyển cho tài xế khác`,
        noiDung: "Bạn không còn chạy chuyến này.",
        createdBy: by,
      });
    }
    if (isUpcoming(after.ngay)) {
      notices.push(
        newScheduleNotice({
          driverId: after.driverId,
          ngay: after.ngay,
          kho: after.kho,
          ca: after.ca,
          bienSo: await plateOf(after.vehicleId),
          by,
          duAn: after.duAn,
        })
      );
    }
    return notifyDrivers(notices);
  }

  if (!isUpcoming(before.ngay) && !isUpcoming(after.ngay)) return;

  const lines = [];
  if (before.ngay !== after.ngay) {
    lines.push(`Ngày: ${formatDay(before.ngay)} → ${formatDay(after.ngay)}`);
  }
  if (before.ca !== after.ca) lines.push(`Ca: ${before.ca} → ${after.ca}`);
  if (before.kho !== after.kho) {
    lines.push(`${isVungHcm(after.duAn) ? "Bưu cục" : "Kho"}: ${before.kho} → ${after.kho}`);
  }
  if (Number(before.vehicleId) !== Number(after.vehicleId)) {
    const [oldPlate, newPlate] = await Promise.all([
      plateOf(before.vehicleId),
      plateOf(after.vehicleId),
    ]);
    lines.push(`Xe: ${oldPlate || "--"} → ${newPlate || "--"}`);
  }
  if (!lines.length) return;

  return notifyDrivers([
    {
      driverId: after.driverId,
      loai: "LICH",
      link: "/schedule",
      tieuDe: `Lịch ngày ${formatDay(before.ngay)} đã thay đổi`,
      noiDung: lines.join("\n"),
      createdBy: by,
    },
  ]);
}

exports.updateAssignmentOdo = async (req, res) => {
  try {
    if (req.user?.quyen !== "SUPER_ADMIN") {
      return res.status(403).json({
        success: false,
        message: "Chỉ Super Admin được sửa số ODO.",
      });
    }

    const assignment = await Assignment.findByPk(req.params.id);

    if (!assignment) {
      return res.status(404).json({
        success: false,
        message: "Không tìm thấy phân công",
      });
    }

    const patch = {};
    const hasCheckIn = Object.prototype.hasOwnProperty.call(
      req.body,
      "odoCheckIn"
    );
    const hasCheckOut = Object.prototype.hasOwnProperty.call(
      req.body,
      "odoCheckOut"
    );

    if (!hasCheckIn && !hasCheckOut) {
      return res.status(400).json({
        success: false,
        message: "Thiếu số ODO cần sửa.",
      });
    }

    if (hasCheckIn) {
      if (!assignment.checkInTime) {
        return res.status(400).json({
          success: false,
          message: "Chuyến này chưa Check In, không thể sửa ODO Check In.",
        });
      }
      const value = parseOdo(req.body.odoCheckIn);
      if (value == null) {
        return res.status(400).json({
          success: false,
          message: "Số ODO Check In không hợp lệ.",
        });
      }
      patch.odoCheckIn = value;

      const lastOdo = await findPreviousOdo(
        assignment.vehicleId,
        assignmentDateText(assignment.ngay)
      );
      if (lastOdo != null && value <= lastOdo) {
        return res.status(400).json({
          success: false,
          message: `ODO Check In phải lớn hơn ODO Check Out ngày hôm trước (${lastOdo}).`,
        });
      }
    }

    if (hasCheckOut) {
      if (!assignment.checkOutTime) {
        return res.status(400).json({
          success: false,
          message: "Chuyến này chưa Check Out, không thể sửa ODO Check Out.",
        });
      }
      const value = parseOdo(req.body.odoCheckOut);
      if (value == null) {
        return res.status(400).json({
          success: false,
          message: "Số ODO Check Out không hợp lệ.",
        });
      }
      patch.odoCheckOut = value;
    }

    const nextCheckIn =
      patch.odoCheckIn ?? parseOdo(assignment.odoCheckIn);
    const nextCheckOut = hasCheckOut
      ? patch.odoCheckOut
      : assignment.checkOutTime
        ? parseOdo(assignment.odoCheckOut)
        : null;

    const odoConflict =
      nextCheckIn != null &&
      nextCheckOut != null &&
      nextCheckOut <= nextCheckIn;

    // Super Admin sửa từng chiều (ví dụ chỉ Check In) thì vẫn cho lưu số đúng,
    // dù Check Out hiện tại chưa khớp. Chỉ chặn khi gửi cả hai số cùng lúc.
    if (odoConflict && hasCheckIn && hasCheckOut) {
      return res.status(400).json({
        success: false,
        message: `ODO Check Out phải lớn hơn ODO Check In (${nextCheckIn}).`,
      });
    }

    if (odoConflict && hasCheckOut && !hasCheckIn) {
      return res.status(400).json({
        success: false,
        message: `ODO Check Out phải lớn hơn ODO Check In (${nextCheckIn}).`,
      });
    }

    await assignment.update(patch);
    await syncVehicleKmFromOdo(assignment.vehicleId).catch((err) =>
      console.error("syncVehicleKmFromOdo:", err.message)
    );

    const warning = odoConflict
      ? `Đã lưu ODO Check In ${nextCheckIn}. Chuyến này đang có ODO Check Out ${nextCheckOut} — cần sửa Check Out lớn hơn Check In.`
      : null;

    res.json({
      success: true,
      message: warning || "Cập nhật ODO thành công.",
      warning,
      data: (await withOdoWarnings([assignment]))[0],
    });
  } catch (err) {
    res.status(500).json({
      success: false,
      message: err.message,
    });
  }
};

// ==============================
// Xóa phân công
// ==============================
exports.deleteAssignment = async (req, res) => {
  try {

    const assignment = await Assignment.findByPk(
      req.params.id
    );

    if (!assignment) {
      return res.status(404).json({
        success: false,
        message: "Không tìm thấy phân công",
      });
    }

    if (denyIfOutOfScope(req, res, assignment)) return;

    const removed = {
      driverId: assignment.driverId,
      ngay: assignment.ngay,
      trangThai: assignment.trangThai,
    };

    await assignment.destroy();

    if (removed.trangThai === "Chưa thực hiện" && isUpcoming(removed.ngay)) {
      await notifyDrivers([
        {
          driverId: removed.driverId,
          loai: "LICH",
          link: "/schedule",
          tieuDe: `Lịch ngày ${formatDay(removed.ngay)} đã bị hủy`,
          noiDung: "Admin đã hủy phân công này.",
          createdBy: req.identity?.msnv,
        },
      ]);
    }

    res.json({
      success: true,
      message: "Xóa phân công thành công",
    });

  } catch (err) {

    res.status(500).json({
      success: false,
      message: err.message,
    });

  }
};

// ==============================
// Super Admin - Quét lại ảnh ODO của chuyến cũ bằng AI
// Chỉ điền số AI đọc + cờ lệch; không đổi ODO tài xế đã nhập.
// Gọi lặp với afterId = nextAfterId cho tới khi remaining = 0.
// ==============================
exports.backfillOdoAi = async (req, res) => {
  try {
    if (!odoAiEnabled()) {
      return res.status(400).json({
        success: false,
        message: "AI đọc ODO chưa bật (thiếu GEMINI_API_KEY hoặc ODO_AI_CHECK=off).",
      });
    }

    const { from, to } = req.body || {};
    if (!from || !to) {
      return res.status(400).json({ success: false, message: "Thiếu from/to." });
    }
    const afterId = Number(req.body.afterId) || 0;
    // retryMismatch: đọc lại cả các ảnh đang bị cờ lệch / không đọc được
    const retryMismatch = Boolean(req.body.retryMismatch);
    const limit = Math.min(Math.max(Number(req.body.limit) || 6, 1), 10);

    const rows = await Assignment.findAll({
      where: {
        ngay: { [Op.between]: [from, to] },
        id: { [Op.gt]: afterId },
        [Op.or]: [
          { odoCheckInAi: null },
          { odoCheckOutAi: null },
          ...(retryMismatch
            ? [{ odoCheckInMismatch: true }, { odoCheckOutMismatch: true }]
            : []),
        ],
      },
      attributes: [
        "id",
        "checkInPhotos",
        "checkOutPhotos",
        "odoCheckIn",
        "odoCheckOut",
        "odoCheckInAi",
        "odoCheckOutAi",
        "odoCheckInMismatch",
        "odoCheckOutMismatch",
      ],
      order: [["id", "ASC"]],
    });

    const tasksOf = (item) => {
      const list = [];
      for (const [side, photos, odo, ai, flag] of [
        ["In", item.checkInPhotos, item.odoCheckIn, item.odoCheckInAi, item.odoCheckInMismatch],
        ["Out", item.checkOutPhotos, item.odoCheckOut, item.odoCheckOutAi, item.odoCheckOutMismatch],
      ]) {
        if (photos?.manOdo && odo != null && (retryMismatch ? ai == null || flag : ai == null && !flag)) {
          list.push({ item, side, url: photos.manOdo, odo });
        }
      }
      return list;
    };

    const candidates = rows.filter((item) => tasksOf(item).length);
    const batch = candidates.slice(0, limit);
    const tasks = batch.flatMap(tasksOf);

    const stats = { read: 0, unreadable: 0, failed: 0, mismatch: 0 };
    let cursor = 0;
    async function worker() {
      while (cursor < tasks.length) {
        const task = tasks[cursor++];
        const result = await readOdoFromPhoto(task.url);
        if (result.status === "skipped") {
          stats.failed += 1;
          continue;
        }
        const fields =
          result.status === "read"
            ? (() => {
                const c = compareOdo(task.odo, result.odo);
                return { ai: c.odoAi, mismatch: c.mismatch };
              })()
            : { ai: null, mismatch: true };
        if (result.status === "read") stats.read += 1;
        else stats.unreadable += 1;
        if (fields.mismatch) stats.mismatch += 1;
        await Assignment.update(
          {
            [`odoCheck${task.side}Ai`]: fields.ai,
            [`odoCheck${task.side}Mismatch`]: fields.mismatch,
          },
          { where: { id: task.item.id } }
        );
      }
    }
    await Promise.all(Array.from({ length: Math.min(5, tasks.length) }, worker));

    res.json({
      success: true,
      scanned: batch.length,
      photos: tasks.length,
      ...stats,
      remaining: candidates.length - batch.length,
      nextAfterId: batch.length ? batch[batch.length - 1].id : afterId,
    });
  } catch (err) {
    console.error("backfillOdoAi:", err.message);
    res.status(500).json({ success: false, message: err.message });
  }
};
