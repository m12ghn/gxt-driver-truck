const { Op } = require("sequelize");

const sequelize = require("../database/database");
const { Notification, NotificationRead } = require("../models/Notification");
const { findDriversByMsnv } = require("../utils/assignmentHelpers");
const { ensureNotificationTables } = require("../utils/notify");
const { uploadBufferToSupabase } = require("../utils/uploadToSupabase");

const MAX_IMAGES = 6;

// Chỉ nhận ảnh nằm trong kho ảnh Supabase của hệ thống.
function ownImageUrls(value) {
  const list = Array.isArray(value) ? value : [];
  let storageHost = "";
  try {
    storageHost = new URL(process.env.SUPABASE_URL || "").host;
  } catch {
    storageHost = "";
  }
  return list
    .map((url) => String(url || "").trim())
    .filter((url) => {
      try {
        const parsed = new URL(url);
        return parsed.protocol === "https:" && parsed.host === storageHost;
      } catch {
        return false;
      }
    })
    .slice(0, MAX_IMAGES);
}

const KEEP_DAYS = 30;

function sinceDate() {
  return new Date(Date.now() - KEEP_DAYS * 24 * 60 * 60 * 1000);
}

// MSNV của tài xế đang thao tác: lấy từ token nếu có, không tin MSNV client gửi.
function requestMsnv(req) {
  const identity = req.identity;
  if (identity?.quyen === "DRIVER" && !identity.anonymous) {
    return String(identity.msnv || "").trim();
  }
  return String(req.body?.msnv || req.params?.msnv || "").trim();
}

// Thông báo tài xế thấy: 30 ngày gần nhất + mọi thông báo chung đang ghim.
async function visibleNotifications(driverIds) {
  const [recent, pinned] = await Promise.all([
    Notification.findAll({
      where: {
        createdAt: { [Op.gte]: sinceDate() },
        [Op.or]: [{ driverId: { [Op.in]: driverIds } }, { driverId: null }],
      },
      order: [
        ["createdAt", "DESC"],
        ["id", "DESC"],
      ],
      limit: 50,
    }),
    Notification.findAll({
      where: { driverId: null, ghim: true },
      order: [["ghimAt", "DESC"]],
      limit: 20,
    }),
  ]);

  const seen = new Set(recent.map((item) => item.id));
  return [...recent, ...pinned.filter((item) => !seen.has(item.id))];
}

// ==============================
// Tài xế - Thông báo của mình (30 ngày gần nhất)
// ==============================
exports.getMine = async (req, res) => {
  try {
    await ensureNotificationTables();

    const drivers = await findDriversByMsnv(req.params.msnv);
    if (!drivers.length) {
      return res.json({ success: true, data: [], unread: 0 });
    }
    const driverIds = drivers.map((item) => item.id);

    const items = await visibleNotifications(driverIds);
    const reads = items.length
      ? await NotificationRead.findAll({
          where: {
            notificationId: { [Op.in]: items.map((item) => item.id) },
            driverId: { [Op.in]: driverIds },
          },
          attributes: ["notificationId"],
        })
      : [];
    const readIds = new Set(reads.map((item) => item.notificationId));

    const data = items.map((item) => ({
      id: item.id,
      loai: item.loai,
      tieuDe: item.tieuDe,
      noiDung: item.noiDung,
      hinhAnh: item.hinhAnh,
      ghim: Boolean(item.ghim),
      ghimAt: item.ghimAt,
      link: item.link,
      chung: item.driverId == null,
      createdAt: item.createdAt,
      daDoc: readIds.has(item.id),
    }));

    res.json({
      success: true,
      data,
      unread: data.filter((item) => !item.daDoc).length,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, message: err.message });
  }
};

// ==============================
// Tài xế - Đánh dấu đã đọc (ids rỗng = đọc hết)
// ==============================
exports.markRead = async (req, res) => {
  try {
    await ensureNotificationTables();

    const drivers = await findDriversByMsnv(requestMsnv(req));
    if (!drivers.length) {
      return res.status(404).json({ success: false, message: "Không tìm thấy tài xế." });
    }
    const driverIds = drivers.map((item) => item.id);

    const wanted = Array.isArray(req.body?.ids)
      ? new Set(req.body.ids.map(Number).filter(Boolean))
      : null;

    // Chỉ đánh dấu những thông báo tài xế này được thấy.
    const visible = await visibleNotifications(driverIds);
    const ids = visible
      .map((item) => item.id)
      .filter((id) => !wanted || wanted.has(id));

    if (ids.length) {
      await NotificationRead.bulkCreate(
        ids.map((notificationId) => ({ notificationId, driverId: driverIds[0] })),
        { ignoreDuplicates: true }
      );
    }

    res.json({ success: true, marked: ids.length });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, message: err.message });
  }
};

// ==============================
// Admin - Danh sách thông báo chung đã gửi
// ==============================
exports.listBroadcasts = async (req, res) => {
  try {
    await ensureNotificationTables();

    const items = await Notification.findAll({
      where: { driverId: null },
      order: [
        ["ghim", "DESC"],
        ["createdAt", "DESC"],
      ],
      limit: 100,
    });

    const counts = items.length
      ? await NotificationRead.findAll({
          where: { notificationId: { [Op.in]: items.map((item) => item.id) } },
          attributes: [
            "notificationId",
            [sequelize.fn("COUNT", sequelize.col("id")), "soDaDoc"],
          ],
          group: ["notificationId"],
          raw: true,
        })
      : [];
    const readCount = new Map(
      counts.map((row) => [Number(row.notificationId), Number(row.soDaDoc) || 0])
    );

    res.json({
      success: true,
      data: items.map((item) => ({
        ...item.toJSON(),
        soDaDoc: readCount.get(item.id) || 0,
      })),
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, message: err.message });
  }
};

// ==============================
// Admin - Gửi thông báo chung cho toàn bộ tài xế
// ==============================
exports.createBroadcast = async (req, res) => {
  try {
    await ensureNotificationTables();

    const tieuDe = String(req.body?.tieuDe || "").trim();
    const noiDung = String(req.body?.noiDung || "").trim();
    const hinhAnh = ownImageUrls(req.body?.hinhAnh);
    const ghim = req.body?.ghim === true;

    if (!tieuDe) {
      return res.status(400).json({ success: false, message: "Nhập tiêu đề thông báo." });
    }

    const item = await Notification.create({
      driverId: null,
      loai: "CHUNG",
      tieuDe: tieuDe.slice(0, 250),
      noiDung: noiDung || null,
      hinhAnh,
      ghim,
      ghimAt: ghim ? new Date() : null,
      createdBy: req.user?.hoTen || req.identity?.msnv || "",
    });

    res.status(201).json({ success: true, data: item, message: "Đã gửi thông báo." });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, message: err.message });
  }
};

// ==============================
// Admin - Ghim / bỏ ghim thông báo chung
// ==============================
exports.pinBroadcast = async (req, res) => {
  try {
    await ensureNotificationTables();

    const item = await Notification.findOne({
      where: { id: req.params.id, driverId: null },
    });
    if (!item) {
      return res.status(404).json({ success: false, message: "Không tìm thấy thông báo." });
    }

    const ghim = req.body?.ghim === true;
    await item.update({ ghim, ghimAt: ghim ? new Date() : null });

    res.json({
      success: true,
      data: item,
      message: ghim ? "Đã ghim thông báo." : "Đã bỏ ghim thông báo.",
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, message: err.message });
  }
};

// ==============================
// Admin - Upload 1 ảnh đính kèm thông báo -> trả URL
// ==============================
exports.uploadImage = async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ success: false, message: "Chưa chọn ảnh." });
    }
    if (!/^image\/(jpeg|png|webp|gif)$/.test(req.file.mimetype || "")) {
      return res.status(400).json({ success: false, message: "Chỉ nhận ảnh JPG, PNG, WEBP hoặc GIF." });
    }
    const url = await uploadBufferToSupabase(req.file, "notifications");
    res.json({ success: true, url });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, message: err.message });
  }
};

// ==============================
// Admin - Thu hồi thông báo chung
// ==============================
exports.deleteBroadcast = async (req, res) => {
  try {
    await ensureNotificationTables();

    const item = await Notification.findOne({
      where: { id: req.params.id, driverId: null },
    });
    if (!item) {
      return res.status(404).json({ success: false, message: "Không tìm thấy thông báo." });
    }

    await NotificationRead.destroy({ where: { notificationId: item.id } });
    await item.destroy();

    res.json({ success: true, message: "Đã thu hồi thông báo." });
  } catch (err) {
    console.error(err);
    res.status(500).json({ success: false, message: err.message });
  }
};
