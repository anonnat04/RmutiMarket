const express = require("express");
const router = express.Router();
const reportController = require("../controllers/reportController");
const { requireUserAuth } = require("../middleware/userAuth");
const { requireAdmin, blockUntilPasswordChanged } = require("../middleware/adminAuth");

// ผู้ใช้รายงานสินค้าหรือโพสต์
router.post("/", requireUserAuth, reportController.createReport);

// แอดมินดึงรายการรายงาน
router.get("/", requireAdmin, blockUntilPasswordChanged, reportController.getReports);

// แอดมินอัปเดตสถานะรายงาน (แก้ไขแล้ว / เพิกเฉย) รองรับทั้ง PATCH และ POST
router.patch("/:id/resolve", requireAdmin, blockUntilPasswordChanged, reportController.resolveReport);
router.post("/:id/resolve", requireAdmin, blockUntilPasswordChanged, reportController.resolveReport);

// แอดมินสั่งปลดและลบสินค้า/โพสต์
router.post("/:id/take-down", requireAdmin, blockUntilPasswordChanged, reportController.takeDownReportedItem);

module.exports = router;
