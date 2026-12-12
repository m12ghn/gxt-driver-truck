const express = require("express");
const router = express.Router();

const notificationController = require("../controllers/notificationController");
const attachUser = require("../middlewares/attachUser");
const {
  requireDriverPortalAuth,
  requireRole,
  driverSelfOnly,
} = require("../middlewares/auth");

const superAdminOnly = requireRole("SUPER_ADMIN");

router.use(requireDriverPortalAuth, attachUser);

// App tài xế
router.get("/mine/:msnv", driverSelfOnly, notificationController.getMine);
router.put("/read", notificationController.markRead);

// Web admin - thông báo chung (chỉ SUPER_ADMIN)
router.get("/broadcasts", superAdminOnly, notificationController.listBroadcasts);
router.post("/broadcasts", superAdminOnly, notificationController.createBroadcast);
router.delete("/broadcasts/:id", superAdminOnly, notificationController.deleteBroadcast);

module.exports = router;
