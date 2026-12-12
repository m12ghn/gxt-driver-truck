const { Op } = require("sequelize");

const LeaveRequest = require("../models/LeaveRequest");
const Driver = require("../models/Driver");
const Assignment = require("../models/Assignment");
const {
  vietnamToday,
  parseNgay,
  assignmentDateText,
  findDriversByMsnv,
} = require("../utils/assignmentHelpers");
const { ensureLeaveRequestsTable } = require("../utils/ensureLeaveRequestsTable");

async function resolveDriver(msnv) {
  const drivers = await findDriversByMsnv(msnv);
  return drivers[0] || null;
}

exports.createLeaveRequest = async (req, res) => {
  try {
    await ensureLeaveRequestsTable();

    const msnv = String(req.body.msnv || req.identity?.msnv || "").trim();
    const ngay = parseNgay(req.body.ngay);
    const lyDoXin = String(req.body.lyDoXin || "").trim();

    if (
      req.identity?.quyen === "DRIVER" &&
      !req.identity.anonymous &&
      msnv !== String(req.identity.msnv || "").trim()
    ) {
      return res.status(403).json({
        success: false,
        message: "Bạn không thể xin phép giúp tài xế khác.",
      });
    }

    if (!/^\d{4}-\d{2}-\d{2}$/.test(ngay)) {
      return res.status(400).json({
        success: false,
        message: "Ngày nghỉ không hợp lệ.",
      });
    }

    if (ngay < vietnamToday()) {
      return res.status(400).json({
        success: false,
        message: "Không xin nghỉ ngày đã qua.",
      });
    }

    const driver = await resolveDriver(msnv);
    if (!driver) {
      return res.status(404).json({
        success: false,
        message: "Không tìm thấy tài xế.",
      });
    }

    const existed = await LeaveRequest.findOne({
      where: {
        driverId: driver.id,
        ngay,
        trangThai: { [Op.in]: ["Chờ duyệt", "Đã duyệt"] },
      },
    });

    if (existed) {
      return res.status(400).json({
        success: false,
        message:
          existed.trangThai === "Đã duyệt"
            ? "Ngày này đã được duyệt nghỉ."
            : "Ngày này đang chờ admin duyệt.",
      });
    }

    const item = await LeaveRequest.create({
      driverId: driver.id,
      ngay,
      lyDoXin,
      trangThai: "Chờ duyệt",
    });

    res.json({ success: true, data: item });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

exports.getMyLeaveRequests = async (req, res) => {
  try {
    await ensureLeaveRequestsTable();

    const driver = await resolveDriver(req.params.msnv);
    if (!driver) {
      return res.status(404).json({
        success: false,
        message: "Không tìm thấy tài xế.",
      });
    }

    const items = await LeaveRequest.findAll({
      where: { driverId: driver.id },
      order: [
        ["ngay", "DESC"],
        ["createdAt", "DESC"],
      ],
    });

    res.json({ success: true, data: items });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

exports.getLeaveRequests = async (req, res) => {
  try {
    await ensureLeaveRequestsTable();

    const where = {};
    if (req.query.trangThai) where.trangThai = req.query.trangThai;

    const items = await LeaveRequest.findAll({
      where,
      include: [{ model: Driver, attributes: ["id", "msnv", "hoTen", "soDienThoai", "kho"] }],
      order: [
        ["trangThai", "ASC"],
        ["ngay", "ASC"],
        ["createdAt", "DESC"],
      ],
    });

    // Báo cho admin biết tài xế đã có phân công trong ngày xin nghỉ chưa.
    const driverIds = [...new Set(items.map((item) => item.driverId))];
    const days = [...new Set(items.map((item) => assignmentDateText(item.ngay)))];
    const assignments = driverIds.length
      ? await Assignment.findAll({
          where: {
            driverId: { [Op.in]: driverIds },
            ngay: { [Op.in]: days },
          },
          attributes: ["id", "driverId", "ngay", "trangThai"],
        })
      : [];
    const assigned = new Map(
      assignments.map((item) => [
        `${item.driverId}|${assignmentDateText(item.ngay)}`,
        item,
      ])
    );

    const data = items.map((item) => {
      const plain = item.toJSON();
      const hit = assigned.get(`${item.driverId}|${assignmentDateText(item.ngay)}`);
      plain.phanCong = hit ? { id: hit.id, trangThai: hit.trangThai } : null;
      return plain;
    });

    res.json({ success: true, data });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

exports.reviewLeaveRequest = async (req, res) => {
  try {
    await ensureLeaveRequestsTable();

    const item = await LeaveRequest.findByPk(req.params.id, {
      include: [{ model: Driver, attributes: ["id", "msnv", "hoTen"] }],
    });

    if (!item) {
      return res.status(404).json({
        success: false,
        message: "Không tìm thấy yêu cầu nghỉ phép.",
      });
    }

    if (item.trangThai !== "Chờ duyệt") {
      return res.status(400).json({
        success: false,
        message: "Yêu cầu này đã được xử lý.",
      });
    }

    const approve = req.body.duyet === true || req.body.trangThai === "Đã duyệt";
    const lyDoAdmin = String(req.body.lyDoAdmin || "").trim();

    if (!approve && !lyDoAdmin) {
      return res.status(400).json({
        success: false,
        message: "Nhập lý do khi không duyệt.",
      });
    }

    item.trangThai = approve ? "Đã duyệt" : "Không duyệt";
    item.lyDoAdmin = lyDoAdmin || (approve ? "Đồng ý nghỉ phép." : "");
    item.reviewedBy = req.identity?.msnv || req.user?.msnv || "";
    item.reviewedAt = new Date();
    await item.save();

    res.json({
      success: true,
      data: item,
      message: approve ? "Đã duyệt nghỉ phép." : "Đã từ chối nghỉ phép.",
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// Danh sách tài xế đã được duyệt nghỉ trong 1 ngày (để form phân công cảnh báo).
exports.getApprovedLeaves = async (req, res) => {
  try {
    await ensureLeaveRequestsTable();

    const ngay = parseNgay(req.query.ngay);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(ngay)) {
      return res.status(400).json({ success: false, message: "Ngày không hợp lệ." });
    }

    const items = await LeaveRequest.findAll({
      where: { ngay, trangThai: "Đã duyệt" },
      attributes: ["id", "driverId", "ngay", "lyDoXin"],
    });

    res.json({ success: true, data: items });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

exports.hasApprovedLeave = async (driverId, ngay) => {
  const day = assignmentDateText(ngay);
  if (!day) return false;
  await ensureLeaveRequestsTable();
  const item = await LeaveRequest.findOne({
    where: {
      driverId,
      ngay: day,
      trangThai: "Đã duyệt",
    },
  });
  return Boolean(item);
};
