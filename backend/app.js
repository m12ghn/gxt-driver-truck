require("dotenv").config();

const express = require("express");
const cors = require("cors");

const sequelize = require("./database/database");
const { isSuperAdminCredentials } = require("./utils/password");
const { ensureWarehouses } = require("./utils/ensureWarehouses");
const { ensureAssignmentColumns } = require("./utils/ensureAssignmentColumns");
const { ensureUserKhoColumn } = require("./utils/ensureUserKhoColumn");
const { ensureWarehouseColumns } = require("./utils/ensureWarehouseColumns");
const { ensureLeaveRequestsTable } = require("./utils/ensureLeaveRequestsTable");
const { ensureNotificationTables } = require("./utils/notify");

// ==============================
// Models
// ==============================
require("./models/User");
require("./models/Vehicle");
require("./models/Driver");
require("./models/Assignment");
require("./models/CheckIn");
require("./models/Warehouse");
require("./models/IncidentReport");
require("./models/LeaveRequest");
require("./models/Notification");

// ==============================
// Routes
// ==============================
const authRoutes = require("./routes/authRoutes");
const userRoutes = require("./routes/userRoutes");
const vehicleRoutes = require("./routes/vehicleRoutes");
const driverRoutes = require("./routes/driverRoutes");
const assignmentRoutes = require("./routes/assignmentRoutes");
const uploadRoutes = require("./routes/uploadRoutes");
const statsRoutes = require("./routes/statsRoutes");
const warehouseRoutes = require("./routes/warehouseRoutes");
const leaveRequestRoutes = require("./routes/leaveRequestRoutes");
const notificationRoutes = require("./routes/notificationRoutes");

const app = express();

// ==============================
// Middleware
// ==============================
// CORS_ORIGINS="https://a.vercel.app,https://b.vercel.app" để giới hạn domain.
// Chưa cấu hình thì giữ hành vi cũ (cho phép tất cả) để không làm gián đoạn.
const corsOrigins = String(process.env.CORS_ORIGINS || "")
  .split(",")
  .map((item) => item.trim())
  .filter(Boolean);

app.use(
  cors(
    corsOrigins.length
      ? {
          origin: (origin, cb) =>
            cb(null, !origin || corsOrigins.includes(origin)),
        }
      : undefined
  )
);
app.use(express.json());

function skipDatabase(req) {
  const path = req.path || "";
  const url = req.originalUrl || "";
  return (
    path === "/" ||
    /\/upload\/(signed|driver-photo|test)/.test(path) ||
    /\/upload\/(signed|driver-photo|test)/.test(url)
  );
}

function isAuthRoute(req) {
  const url = req.originalUrl || req.path || "";
  return /\/api\/auth\//.test(url) || /\/auth\//.test(url);
}

function isSuperAdminLogin(req) {
  if (!isAuthRoute(req) || !/admin-login/.test(req.originalUrl || req.path || "")) {
    return false;
  }

  return isSuperAdminCredentials(req.body?.taiKhoan, req.body?.matKhau);
}

function publicDbError(err) {
  const msg = err?.message || "";
  if (/EMAXCONNSESSION|max clients reached|too many clients/i.test(msg)) {
    return "Hệ thống đang bận, vui lòng đợi 5 giây rồi gửi lại.";
  }
  if (/nxdomain|ENOTFOUND|getaddrinfo|timeout|ECONNREFUSED|ECONNRESET/i.test(msg)) {
    return "Không kết nối được database. Kiểm tra Supabase còn chạy (không bị Pause) rồi tải lại trang.";
  }
  return "Database connection error";
}

let connected = false;
let warmupStarted = false;

async function ensureConnected() {
  if (connected) return;

  if (!process.env.VERCEL) {
    await sequelize.sync();
  }

  connected = true;
}

function kickWarmup() {
  if (warmupStarted) return;
  warmupStarted = true;

  Promise.resolve()
    .then(() => ensureConnected())
    .then(() => ensureWarehouses())
    .then(() => ensureAssignmentColumns())
    .then(() => ensureUserKhoColumn())
    .then(() => ensureWarehouseColumns())
    .then(() => ensureLeaveRequestsTable())
    .then(() => ensureNotificationTables())
    .catch((err) => {
      warmupStarted = false;
      console.error("⚠️  Warmup failed:", err.message);
    });
}

function scheduleWarmup(res) {
  res.once("finish", () => {
    setImmediate(kickWarmup);
  });
}

app.use(async (req, res, next) => {
  if (skipDatabase(req) || isSuperAdminLogin(req)) {
    scheduleWarmup(res);
    return next();
  }

  try {
    await ensureConnected();
    await ensureAssignmentColumns();
    scheduleWarmup(res);
    next();
  } catch (err) {
    console.error("❌ Database Error:", err);

    res.status(503).json({
      success: false,
      message: publicDbError(err),
    });
  }
});

// ==============================
// API
// ==============================
app.use("/api/auth", authRoutes);
app.use("/api/users", userRoutes);
app.use("/api/vehicles", vehicleRoutes);
app.use("/api/drivers", driverRoutes);
app.use("/api/assignments", assignmentRoutes);
app.use("/api/upload", uploadRoutes);
app.use("/api/stats", statsRoutes);
app.use("/api/warehouses", warehouseRoutes);
app.use("/api/leave-requests", leaveRequestRoutes);
app.use("/api/notifications", notificationRoutes);

// ==============================
// HOME
// ==============================
app.get("/", (req, res) => {
  res.send("GXT Driver Truck API Running");
});

module.exports = app;
