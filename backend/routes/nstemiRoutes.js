const express = require('express');
const router = express.Router();
const {
  createNstemiRecord,
  getNstemiHistory,
  getNstemiRecord,
  updateNstemiRecord,
  deleteNstemiRecord,
  undeleteNstemiRecord
} = require('../controllers/nstemiController');
const { authenticateToken, requirePermission, requireAnyPermission } = require('../middleware/authMiddleware');
const { getNstemiCohortFromDb } = require('../services/acsService');

// GET /api/nstemi/cohort - Retrieve full NSTEMI cohort analytics records
router.get(
  '/cohort',
  authenticateToken,
  requireAnyPermission([['NSTEMI_REGISTRY', 'view'], ['EXECUTIVE_DASHBOARD', 'view'], ['FINANCIAL_DASHBOARD', 'view']]),
  async (req, res) => {
    try {
      const data = await getNstemiCohortFromDb();
      res.json({ success: true, count: data.length, activeCount: data.length, data });
    } catch (err) {
      console.error('Error fetching NSTEMI cohort:', err);
      res.status(500).json({ success: false, message: 'Failed to load NSTEMI cohort data.' });
    }
  }
);

// POST /api/nstemi - Submit new NSTEMI registry record
router.post('/', authenticateToken, requirePermission('NSTEMI_REGISTRY', 'create'), createNstemiRecord);

// GET /api/nstemi/history/:regPatientId - Retrieve NSTEMI history list for patient
router.get('/history/:regPatientId', authenticateToken, requirePermission('NSTEMI_REGISTRY', 'view'), getNstemiHistory);

// GET /api/nstemi/:id - Retrieve single full NSTEMI record
router.get('/:id', authenticateToken, requirePermission('NSTEMI_REGISTRY', 'view'), getNstemiRecord);

// PUT /api/nstemi/:id - Update existing NSTEMI record
router.put('/:id', authenticateToken, requirePermission('NSTEMI_REGISTRY', 'edit'), updateNstemiRecord);

// DELETE /api/nstemi/:id - Soft delete NSTEMI record
router.delete('/:id', authenticateToken, requirePermission('NSTEMI_REGISTRY', 'delete'), deleteNstemiRecord);

// PATCH / PUT /api/nstemi/:id/undelete - Restore / Undelete NSTEMI record
router.patch('/:id/undelete', authenticateToken, requirePermission('NSTEMI_REGISTRY', 'delete'), undeleteNstemiRecord);
router.put('/:id/undelete', authenticateToken, requirePermission('NSTEMI_REGISTRY', 'delete'), undeleteNstemiRecord);

module.exports = router;
