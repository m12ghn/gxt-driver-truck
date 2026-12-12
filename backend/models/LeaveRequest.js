const { DataTypes } = require("sequelize");
const sequelize = require("../database/database");
const Driver = require("./Driver");

const LeaveRequest = sequelize.define("LeaveRequest", {
  ngay: {
    type: DataTypes.DATEONLY,
    allowNull: false,
  },

  lyDoXin: {
    type: DataTypes.TEXT,
    allowNull: true,
  },

  trangThai: {
    type: DataTypes.STRING,
    allowNull: false,
    defaultValue: "Chờ duyệt",
  },

  lyDoAdmin: {
    type: DataTypes.TEXT,
    allowNull: true,
  },

  reviewedBy: {
    type: DataTypes.STRING,
    allowNull: true,
  },

  reviewedAt: {
    type: DataTypes.DATE,
    allowNull: true,
  },
});

Driver.hasMany(LeaveRequest, {
  foreignKey: "driverId",
});

LeaveRequest.belongsTo(Driver, {
  foreignKey: "driverId",
});

module.exports = LeaveRequest;
