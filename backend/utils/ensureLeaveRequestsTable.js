const sequelize = require("../database/database");
const LeaveRequest = require("../models/LeaveRequest");

let ensured = false;

async function ensureLeaveRequestsTable() {
  if (ensured) return;
  await LeaveRequest.sync();
  try {
    await sequelize.getQueryInterface().addIndex("LeaveRequests", ["driverId", "ngay"], {
      name: "leave_requests_driver_ngay",
    });
  } catch (err) {
    if (!/already exists/i.test(err.message || "")) {
      console.warn("leave_requests_driver_ngay:", err.message);
    }
  }
  ensured = true;
}

module.exports = { ensureLeaveRequestsTable };
