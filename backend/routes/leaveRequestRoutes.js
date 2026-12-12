const express = require("express");
const router = express.Router();

const leaveRequestController = require("../controllers/leaveRequestController");
const attachUser = require("../middlewares/attachUser");
const {
  requireDriverPortalAuth,
  requireRole,
  driverSelfOnly,
} = require("../middlewares/auth");

const adminSide = requireRole("SUPER_ADMIN", "ADMIN");

router.use(requireDriverPortalAuth, attachUser);

router.get(
  "/mine/:msnv",
  driverSelfOnly,
  leaveRequestController.getMyLeaveRequests
);

router.post("/", leaveRequestController.createLeaveRequest);

router.get("/", adminSide, leaveRequestController.getLeaveRequests);

// Form phân công (cả tài khoản Kho) cần biết tài nào đã được duyệt nghỉ
router.get(
  "/approved",
  requireRole("SUPER_ADMIN", "ADMIN", "WAREHOUSE"),
  leaveRequestController.getApprovedLeaves
);

router.put(
  "/:id/review",
  adminSide,
  leaveRequestController.reviewLeaveRequest
);

module.exports = router;
