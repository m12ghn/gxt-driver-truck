const { Op } = require("sequelize");

const Assignment = require("../models/Assignment");
const Vehicle = require("../models/Vehicle");
const Driver = require("../models/Driver");
const IncidentReport = require("../models/IncidentReport");

const { getDistanceMeters } = require("../utils/geoHelpers");
const {
  markOverdueAssignments,
  findUnfinishedAssignment,
  findDriversByMsnv,
  vietnamToday,
  assignmentDateText,
} = require("../utils/assignmentHelpers");
const { normalizeCots, ktcCots } = require("../utils/scheduleHelpers");
const { ensureAssignmentColumns } = require("../utils/ensureAssignmentColumns");

const { PHOTO_FIELDS } = require("../middlewares/uploadDriverPhotos");
const { checkOdoPhoto } = require("../utils/odoAi");
const { uploadBufferToSupabase } = require("../utils/uploadToSupabase");
const {
  ensureWarehouses,
  resolveWarehouseForAssignment,
} = require("../utils/ensureWarehouses");
const { isVungHcm } = require("../constants/projects");
const { withReadablePhotosList } = require("../utils/uploadToSupabase");
const { syncVehicleKmFromOdo } = require("../utils/syncVehicleKm");
const {
  validateCheckInOdo,
  validateCheckOutOdo,
} = require("../utils/odoHelpers");

async function resolveLocationForAssignment(assignment) {
  await ensureWarehouses();
  return resolveWarehouseForAssignment(assignment);
}

function locationLabel(assignment) {
  return isVungHcm(assignment?.duAn) ? "bưu cục" : "kho";
}

function publicErrorMessage(err, fallback) {
  const msg = err?.message || "";
  if (/EMAXCONNSESSION|max clients reached|too many clients/i.test(msg)) {
    return "Hệ thống đang bận, vui lòng đợi 5 giây rồi gửi lại.";
  }
  return fallback || msg || "Có lỗi xảy ra.";
}

// MSNV của tài xế thực hiện thao tác. Khi tài xế đăng nhập bằng token thì
// lấy MSNV trong token (không tin MSNV client gửi lên); body gửi MSNV khác
// token -> trả null để bị chặn. Tài xế ẩn danh (chế độ chuyển tiếp) và phía
// quản trị vẫn dùng MSNV trong body như trước.
function resolveDriverMsnv(req) {
  const bodyMsnv = String(req.body?.msnv || "").trim();
  const identity = req.identity;

  if (identity?.quyen === "DRIVER" && !identity.anonymous) {
    const tokenMsnv = String(identity.msnv || "").trim();
    if (!tokenMsnv || (bodyMsnv && bodyMsnv !== tokenMsnv)) return null;
    return tokenMsnv;
  }

  return bodyMsnv || null;
}

function assignmentBelongsTo(assignment, msnv) {
  return Boolean(msnv) && String(assignment?.Driver?.msnv || "").trim() === msnv;
}

function isHttpUrl(value) {
  return typeof value === "string" && /^https?:\/\//i.test(value.trim());
}

function parseBodyPhotos(bodyPhotos) {
  if (!bodyPhotos) return null;

  if (typeof bodyPhotos === "string") {
    try {
      return JSON.parse(bodyPhotos);
    } catch {
      return null;
    }
  }

  if (typeof bodyPhotos === "object") {
    return bodyPhotos;
  }

  return null;
}

function getMissingPhotoUrls(photos) {
  return PHOTO_FIELDS.filter((field) => !isHttpUrl(photos?.[field]));
}

async function resolveCheckPhotos(req, folder) {
  const fromBody = parseBodyPhotos(req.body?.photos);

  if (fromBody) {
    return {
      photos: fromBody,
      missing: getMissingPhotoUrls(fromBody),
    };
  }

  const missing = getMissingFields(req.files);

  if (missing.length > 0) {
    return { photos: null, missing };
  }

  return {
    photos: await buildPhotosMap(req.files, folder),
    missing: [],
  };
}

async function buildPhotosMap(files, subFolder) {
  const photos = {};

  for (const field of PHOTO_FIELDS) {
    const file = files?.[field]?.[0];

    if (file) {
      photos[field] = await uploadBufferToSupabase(file, subFolder);
    }
  }

  return photos;
}

function getMissingFields(files) {
  return PHOTO_FIELDS.filter((field) => !files?.[field]?.[0]);
}

// ==============================
// DRIVER - CHECK IN
// (bắt buộc 6 ảnh real-time + đúng bán kính GPS kho)
// ==============================
exports.driverCheckIn = async (req, res) => {
  try {
    await markOverdueAssignments();

    const assignment = await Assignment.findOne({
      where: { id: req.params.id },
      include: [Vehicle, Driver],
    });

    if (!assignment) {
      return res.status(404).json({
        success: false,
        message: "Không tìm thấy phân công.",
      });
    }

    const msnv = resolveDriverMsnv(req);
    const {
      odoCheckIn,
      checkInLatitude,
      checkInLongitude,
      confirmOdoUnreadable,
    } = req.body;

    if (!assignmentBelongsTo(assignment, msnv)) {
      return res.status(403).json({
        success: false,
        message: "Phân công này không thuộc về tài xế đăng nhập.",
      });
    }

    if (assignment.checkInTime) {
      return res.status(400).json({
        success: false,
        message: "Chuyến này đã Check In.",
      });
    }

    const unfinished = await findUnfinishedAssignment({
      vehicleId: assignment.vehicleId,
      driverId: assignment.driverId,
    });

    if (unfinished) {
      return res.status(400).json({
        success: false,
        message:
          "Bạn chưa Check In được vì còn chuyến cũ chưa hoàn thành, cần Admin xác nhận hoàn thành chuyến trước.",
      });
    }

    if (!odoCheckIn || !checkInLatitude || !checkInLongitude) {
      return res.status(400).json({
        success: false,
        message: "Thiếu số ODO hoặc vị trí GPS.",
      });
    }

    const odoCheck = await validateCheckInOdo({
      vehicleId: assignment.vehicleId,
      ngay: assignment.ngay,
      odo: odoCheckIn,
    });
    if (!odoCheck.ok) {
      return res.status(odoCheck.status).json(odoCheck.body);
    }

    const resolved = await resolveCheckPhotos(req, "checkin");

    if (resolved.missing.length > 0) {
      return res.status(400).json({
        success: false,
        message: `Thiếu ảnh chụp: ${resolved.missing.join(", ")}`,
      });
    }

    const warehouse = await resolveLocationForAssignment(assignment);

    if (!warehouse) {
      return res.status(400).json({
        success: false,
        message: `Chưa có tọa độ GPS cho ${locationLabel(assignment)} "${assignment.kho}". Vui lòng liên hệ Admin.`,
      });
    }

    const distance = getDistanceMeters(
      Number(checkInLatitude),
      Number(checkInLongitude),
      warehouse.latitude,
      warehouse.longitude
    );

    const gpsValid = distance <= warehouse.banKinh;

    if (!gpsValid) {
      return res.status(400).json({
        success: false,
        gpsInvalid: true,
        message: `Bạn đang Check In sai tọa độ, cách kho "${warehouse.ten}" khoảng ${Math.round(
          distance
        )}m (cho phép ${warehouse.banKinh}m). Vui lòng di chuyển về khu vực kho rồi thử lại.`,
        distance: Math.round(distance),
        allowedRadius: warehouse.banKinh,
        khoTen: warehouse.ten,
      });
    }

    const checkInPhotos = resolved.photos;

    // AI đọc số trên ảnh ODO, lệch với số tài nhập thì không cho Check In.
    const odoAi = await checkOdoPhoto({
      odo: odoCheck.odo,
      photoUrl: checkInPhotos?.manOdo,
      confirmUnreadable: confirmOdoUnreadable,
      label: "ODO Check In",
    });
    if (!odoAi.ok) {
      return res.status(odoAi.status).json(odoAi.body);
    }

    await assignment.update({
      trangThai: "Đã Check In",
      checkInTime: new Date(),
      odoCheckIn: odoCheck.odo,
      checkInLatitude,
      checkInLongitude,
      checkInDistanceMeters: distance,
      checkInGpsValid: gpsValid,
      checkInPhotos,
      odoCheckInAi: odoAi.odoAi,
      odoCheckInMismatch: odoAi.mismatch,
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
    console.error(err);

    res.status(500).json({
      success: false,
      message: publicErrorMessage(err),
    });
  }
};

// ==============================
// DRIVER - CHECK OUT
// (bắt buộc 6 ảnh real-time + đúng bán kính GPS kho)
// ==============================
exports.driverCheckOut = async (req, res) => {
  try {
    await markOverdueAssignments();

    const assignment = await Assignment.findOne({
      where: { id: req.params.id },
      include: [Vehicle, Driver],
    });

    if (!assignment) {
      return res.status(404).json({
        success: false,
        message: "Không tìm thấy phân công.",
      });
    }

    const msnv = resolveDriverMsnv(req);
    const {
      odoCheckOut,
      checkOutLatitude,
      checkOutLongitude,
      confirmAbnormalOdo,
      confirmOdoUnreadable,
    } = req.body;

    if (!assignmentBelongsTo(assignment, msnv)) {
      return res.status(403).json({
        success: false,
        message: "Phân công này không thuộc về tài xế đăng nhập.",
      });
    }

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

    if (!odoCheckOut || !checkOutLatitude || !checkOutLongitude) {
      return res.status(400).json({
        success: false,
        message: "Thiếu số ODO hoặc vị trí GPS.",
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

    const resolved = await resolveCheckPhotos(req, "checkout");

    if (resolved.missing.length > 0) {
      return res.status(400).json({
        success: false,
        message: `Thiếu ảnh chụp: ${resolved.missing.join(", ")}`,
      });
    }

    const warehouse = await resolveLocationForAssignment(assignment);

    if (!warehouse) {
      return res.status(400).json({
        success: false,
        message: `Chưa có tọa độ GPS cho ${locationLabel(assignment)} "${assignment.kho}". Vui lòng liên hệ Admin.`,
      });
    }

    const distance = getDistanceMeters(
      Number(checkOutLatitude),
      Number(checkOutLongitude),
      warehouse.latitude,
      warehouse.longitude
    );

    const gpsValid = distance <= warehouse.banKinh;

    if (!gpsValid) {
      return res.status(400).json({
        success: false,
        gpsInvalid: true,
        message: `Bạn đang Check Out sai tọa độ, cách kho "${warehouse.ten}" khoảng ${Math.round(
          distance
        )}m (cho phép ${warehouse.banKinh}m). Vui lòng di chuyển về khu vực kho rồi thử lại.`,
        distance: Math.round(distance),
        allowedRadius: warehouse.banKinh,
        khoTen: warehouse.ten,
      });
    }

    const checkOutPhotos = resolved.photos;

    // AI đọc số trên ảnh ODO, lệch với số tài nhập thì không cho Check Out.
    const odoAi = await checkOdoPhoto({
      odo: odoCheck.odo,
      photoUrl: checkOutPhotos?.manOdo,
      confirmUnreadable: confirmOdoUnreadable,
      label: "ODO Check Out",
    });
    if (!odoAi.ok) {
      return res.status(odoAi.status).json(odoAi.body);
    }

    await assignment.update({
      trangThai: "Hoàn thành",
      checkOutTime: new Date(),
      odoCheckOut: odoCheck.odo,
      checkOutLatitude,
      checkOutLongitude,
      checkOutDistanceMeters: distance,
      checkOutGpsValid: gpsValid,
      checkOutPhotos,
      odoCheckOutAi: odoAi.odoAi,
      odoCheckOutMismatch: odoAi.mismatch,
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
    console.error(err);

    res.status(500).json({
      success: false,
      message: publicErrorMessage(err),
    });
  }
};

// ==============================
// DRIVER - LỊCH SỬ CHUYẾN
// ==============================
exports.getAssignmentHistory = async (req, res) => {
  try {
    await markOverdueAssignments();

    const { msnv } = req.params;
    const { from, to } = req.query;

    const drivers = await findDriversByMsnv(msnv);

    if (!drivers.length) {
      return res.status(404).json({
        success: false,
        message: "Không tìm thấy tài xế.",
      });
    }

    const where = { driverId: { [Op.in]: drivers.map((item) => item.id) } };

    if (from && to) {
      where.ngay = { [Op.between]: [from, to] };
    }

    const assignments = await Assignment.findAll({
      where,
      include: [Vehicle],
      order: [
        ["ngay", "DESC"],
        ["id", "DESC"],
      ],
      limit: 100,
    });

    res.json({
      success: true,
      data: await withReadablePhotosList(assignments),
    });

  } catch (err) {
    console.error(err);

    res.status(500).json({
      success: false,
      message: publicErrorMessage(err),
    });
  }
};

// ==============================
// DRIVER - Lịch chạy từ hôm nay trở đi (để xem và xác nhận lịch)
// ==============================
exports.getSchedule = async (req, res) => {
  try {
    await ensureAssignmentColumns();

    const drivers = await findDriversByMsnv(req.params.msnv);
    if (!drivers.length) {
      return res.status(404).json({
        success: false,
        message: "Không tìm thấy tài xế.",
      });
    }

    const today = vietnamToday();
    const assignments = await Assignment.findAll({
      where: {
        driverId: { [Op.in]: drivers.map((item) => item.id) },
        ngay: { [Op.gte]: today },
      },
      include: [{ model: Vehicle, attributes: ["id", "bienSo", "loaiXe"] }],
      order: [
        ["ngay", "ASC"],
        ["id", "ASC"],
      ],
      limit: 60,
    });

    const data = assignments.map((item) => {
      const cots = normalizeCots(item.cots);
      return {
        id: item.id,
        ngay: assignmentDateText(item.ngay),
        ca: item.ca,
        kho: item.kho,
        duAn: item.duAn,
        trangThai: item.trangThai,
        lichXacNhan: item.lichXacNhan !== false,
        lichXacNhanAt: item.lichXacNhanAt,
        Vehicle: item.Vehicle,
        cots,
        ktcCots: ktcCots(cots),
      };
    });

    res.json({ success: true, today, data });
  } catch (err) {
    console.error(err);
    res.status(500).json({
      success: false,
      message: publicErrorMessage(err),
    });
  }
};

// ==============================
// DRIVER - Xác nhận lịch của 1 phân công
// Đã xác nhận thì tới ngày chạy mới thấy chuyến để Check In.
// ==============================
exports.confirmLich = async (req, res) => {
  try {
    await ensureAssignmentColumns();

    const assignment = await Assignment.findOne({
      where: { id: req.params.id },
      include: [Driver],
    });

    if (!assignment) {
      return res.status(404).json({
        success: false,
        message: "Không tìm thấy phân công.",
      });
    }

    if (!assignmentBelongsTo(assignment, resolveDriverMsnv(req))) {
      return res.status(403).json({
        success: false,
        message: "Phân công này không thuộc về tài xế đăng nhập.",
      });
    }

    if (assignmentDateText(assignment.ngay) < vietnamToday()) {
      return res.status(400).json({
        success: false,
        message: "Lịch này đã qua ngày, không xác nhận được.",
      });
    }

    if (assignment.lichXacNhan !== true) {
      assignment.lichXacNhan = true;
      assignment.lichXacNhanAt = new Date();
      await assignment.save();
    }

    res.json({
      success: true,
      message: "Đã xác nhận lịch.",
      data: {
        id: assignment.id,
        lichXacNhan: true,
        lichXacNhanAt: assignment.lichXacNhanAt,
      },
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({
      success: false,
      message: publicErrorMessage(err),
    });
  }
};

// ==============================
// DRIVER - Báo cáo sự cố / sửa chữa dọc đường
// Chỉ khi đã Check In và chưa Check Out
// ==============================
exports.createIncident = async (req, res) => {
  try {
    const assignment = await Assignment.findOne({
      where: { id: req.params.id },
      include: [Driver],
    });

    if (!assignment) {
      return res.status(404).json({
        success: false,
        message: "Không tìm thấy phân công.",
      });
    }

    const msnv = resolveDriverMsnv(req);
    const { loai, moTa, latitude, longitude } = req.body;

    if (!assignmentBelongsTo(assignment, msnv)) {
      return res.status(403).json({
        success: false,
        message: "Phân công này không thuộc về tài xế đăng nhập.",
      });
    }

    if (assignment.trangThai !== "Đã Check In") {
      return res.status(400).json({
        success: false,
        message:
          "Chỉ báo cáo sự cố khi đang trong chuyến (đã Check In, chưa Check Out).",
      });
    }

    if (!loai || !["Sự cố", "Sửa chữa"].includes(loai)) {
      return res.status(400).json({
        success: false,
        message: "Vui lòng chọn loại: Sự cố hoặc Sửa chữa.",
      });
    }

    if (!moTa || !String(moTa).trim()) {
      return res.status(400).json({
        success: false,
        message: "Vui lòng nhập mô tả sự cố / hư hỏng.",
      });
    }

    let photos = [];
    const bodyUrls = req.body.photoUrls;
    const parsedUrls =
      typeof bodyUrls === "string"
        ? (() => {
            try {
              return JSON.parse(bodyUrls);
            } catch {
              return null;
            }
          })()
        : bodyUrls;

    if (Array.isArray(parsedUrls) && parsedUrls.length >= 1) {
      photos = parsedUrls.filter(isHttpUrl);
    } else {
      const files = req.files || [];

      if (files.length < 1) {
        return res.status(400).json({
          success: false,
          message: "Vui lòng chụp ít nhất 1 ảnh minh chứng.",
        });
      }

      photos = await Promise.all(
        files.map((file) => uploadBufferToSupabase(file, "incidents"))
      );
    }

    if (photos.length < 1) {
      return res.status(400).json({
        success: false,
        message: "Vui lòng chụp ít nhất 1 ảnh minh chứng.",
      });
    }

    const incident = await IncidentReport.create({
      assignmentId: assignment.id,
      loai,
      moTa: String(moTa).trim(),
      latitude: latitude != null && latitude !== "" ? Number(latitude) : null,
      longitude:
        longitude != null && longitude !== "" ? Number(longitude) : null,
      photos,
      reportedAt: new Date(),
    });

    res.status(201).json({
      success: true,
      message: "Đã gửi báo cáo sự cố.",
      data: incident,
    });
  } catch (err) {
    console.error(err);

    res.status(500).json({
      success: false,
      message: publicErrorMessage(err),
    });
  }
};

// ==============================
// Danh sách báo cáo sự cố theo phân công
// ==============================
exports.getIncidents = async (req, res) => {
  try {
    const assignment = await Assignment.findByPk(req.params.id, {
      include: [Driver],
    });

    if (!assignment) {
      return res.status(404).json({
        success: false,
        message: "Không tìm thấy phân công.",
      });
    }

    // Tài xế đăng nhập bằng token chỉ xem được sự cố của chuyến mình.
    if (
      req.identity?.quyen === "DRIVER" &&
      !req.identity.anonymous &&
      !assignmentBelongsTo(assignment, resolveDriverMsnv(req))
    ) {
      return res.status(403).json({
        success: false,
        message: "Phân công này không thuộc về tài xế đăng nhập.",
      });
    }

    const incidents = await IncidentReport.findAll({
      where: { assignmentId: assignment.id },
      order: [["reportedAt", "DESC"]],
    });

    res.json({
      success: true,
      data: incidents,
    });
  } catch (err) {
    console.error(err);

    res.status(500).json({
      success: false,
      message: publicErrorMessage(err),
    });
  }
};
