const express = require("express");
const router = express.Router();
const { authenticateToken } = require("../middleware/authMiddleware");
const { getExecutiveDashboardSummary, getContextSummary } = require("../controllers/aiSummaryController");
const { chatWithRegistry } = require("../controllers/aiChatController");

router.get("/executive-summary", authenticateToken, getExecutiveDashboardSummary);
router.post("/context-summary", authenticateToken, getContextSummary);
router.post("/chat", authenticateToken, chatWithRegistry);

module.exports = router;