const express = require('express');
const router = express.Router();
const executiveDashboardController = require('../controllers/executiveDashboardController');
const { authenticateToken, requireAnyPermission } = require('../middleware/authMiddleware');

// GET /api/executive-dashboard/metrics
router.get(
  '/metrics',
  authenticateToken,
  requireAnyPermission([['EXECUTIVE_DASHBOARD', 'view'], ['FINANCIAL_DASHBOARD', 'view']]),
  executiveDashboardController.getExecutiveMetrics
);

module.exports = router;
