const { DataTypes } = require("sequelize");
const { Notification, NotificationRead } = require("../models/Notification");
const { vietnamToday, assignmentDateText } = require("./assignmentHelpers");

let ensured = false;

async function ensureNotificationTables() {
  if (ensured) return;
  await Notification.sync();
  await NotificationRead.sync();

  // Bảng tạo trước khi có cột ảnh -> thêm cột.
  const qi = Notification.sequelize.getQueryInterface();
  const table = await qi.describeTable(Notification.getTableName());
  if (!table.hinhAnh) {
    await qi.addColumn(Notification.getTableName(), "hinhAnh", {
      type: DataTypes.TEXT,
      allowNull: true,
    });
  }
  if (!table.ghim) {
    await qi.addColumn(Notification.getTableName(), "ghim", {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: false,
    });
  }
  if (!table.ghimAt) {
    await qi.addColumn(Notification.getTableName(), "ghimAt", {
      type: DataTypes.DATE,
      allowNull: true,
    });
  }

  ensured = true;
}

function formatDay(ngay) {
  const [y, m, d] = assignmentDateText(ngay).split("-");
  return d ? `${d}/${m}/${y}` : String(ngay || "");
}

// Gửi thông báo cho 1 hoặc nhiều tài xế. Không bao giờ làm hỏng thao tác
// chính: lỗi chỉ ghi log.
async function notifyDrivers(items) {
  const rows = (items || []).filter((item) => item && item.driverId && item.tieuDe);
  if (!rows.length) return;
  try {
    await ensureNotificationTables();
    await Notification.bulkCreate(
      rows.map((item) => ({
        driverId: item.driverId,
        loai: item.loai || "CHUNG",
        tieuDe: String(item.tieuDe).slice(0, 250),
        noiDung: item.noiDung || null,
        link: item.link || null,
        createdBy: item.createdBy || null,
      }))
    );
  } catch (err) {
    console.error("notifyDrivers:", err.message);
  }
}

function notifyDriver(driverId, item) {
  return notifyDrivers([{ ...item, driverId }]);
}

// Chỉ báo lịch của hôm nay trở đi (sửa lịch ngày đã qua thì tài không cần biết).
function isUpcoming(ngay) {
  const day = assignmentDateText(ngay);
  return Boolean(day) && day >= vietnamToday();
}

module.exports = {
  ensureNotificationTables,
  notifyDrivers,
  notifyDriver,
  isUpcoming,
  formatDay,
};
