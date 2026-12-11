const express = require("express");
const router = express.Router();
const { authenticateToken } = require("../middleware/authMiddleware");
const { getExecutiveDashboardSummary } = require("../controllers/aiSummaryController");

router.get("/executive-summary", authenticateToken, getExecutiveDashboardSummary);

module.exports = router;