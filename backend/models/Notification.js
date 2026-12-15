const { DataTypes } = require("sequelize");
const sequelize = require("../database/database");

// Thông báo cho tài xế.
// driverId = null -> thông báo chung gửi toàn bộ tài xế (admin soạn).
const Notification = sequelize.define(
  "Notification",
  {
    driverId: {
      type: DataTypes.INTEGER,
      allowNull: true,
    },

    // "NGHI_PHEP" | "LICH" | "CHUNG"
    loai: {
      type: DataTypes.STRING,
      allowNull: false,
      defaultValue: "CHUNG",
    },

    tieuDe: {
      type: DataTypes.STRING,
      allowNull: false,
    },

    noiDung: {
      type: DataTypes.TEXT,
      allowNull: true,
    },

    // Ảnh đính kèm: mảng URL (lưu dạng JSON)
    hinhAnh: {
      type: DataTypes.TEXT,
      allowNull: true,
      get() {
        const raw = this.getDataValue("hinhAnh");
        if (!raw) return [];
        try {
          const list = JSON.parse(raw);
          return Array.isArray(list) ? list : [];
        } catch {
          return [];
        }
      },
      set(value) {
        const list = Array.isArray(value) ? value.filter(Boolean) : [];
        this.setDataValue("hinhAnh", list.length ? JSON.stringify(list) : null);
      },
    },

    // Thông báo chung được ghim: luôn nằm ở mục "Đã ghim" của tài xế,
    // không tự ẩn sau 30 ngày.
    ghim: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: false,
    },

    ghimAt: {
      type: DataTypes.DATE,
      allowNull: true,
    },

    // Trang trong app tài xế mở khi bấm vào thông báo (vd "/leave", "/schedule")
    link: {
      type: DataTypes.STRING,
      allowNull: true,
    },

    createdBy: {
      type: DataTypes.STRING,
      allowNull: true,
    },
  },
  {
    indexes: [{ fields: ["driverId", "createdAt"] }],
  }
);

// Tài xế nào đã đọc thông báo nào (dùng chung cho thông báo riêng và chung).
const NotificationRead = sequelize.define(
  "NotificationRead",
  {
    notificationId: {
      type: DataTypes.INTEGER,
      allowNull: false,
    },

    driverId: {
      type: DataTypes.INTEGER,
      allowNull: false,
    },
  },
  {
    updatedAt: false,
    indexes: [{ unique: true, fields: ["notificationId", "driverId"] }],
  }
);

module.exports = { Notification, NotificationRead };
