const express = require('express');
const router = express.Router();
const {
  createStemiRecord,
  getStemiHistory,
  getStemiRecord,
  updateStemiRecord,
  deleteStemiRecord,
  undeleteStemiRecord
} = require('../controllers/stemiController');
const { authenticateToken, requirePermission, requireAnyPermission } = require('../middleware/authMiddleware');
const { getStemiCohortFromDb } = require('../services/acsService');

// GET /api/stemi/cohort - Retrieve full STEMI cohort analytics records
router.get(
  '/cohort',
  authenticateToken,
  requireAnyPermission([['STEMI_REGISTRY', 'view'], ['EXECUTIVE_DASHBOARD', 'view'], ['FINANCIAL_DASHBOARD', 'view']]),
  async (req, res) => {
    try {
      const includeDeleted = req.query.includeDeleted !== 'false';
      const data = await getStemiCohortFromDb(includeDeleted);
      const activeCount = data.filter(p => !p.isDeleted).length;
      res.json({ success: true, count: data.length, activeCount, data });
    } catch (err) {
      console.error('Error fetching STEMI cohort:', err);
      res.status(500).json({ success: false, message: 'Failed to load STEMI cohort data.' });
    }
  }
);

// POST /api/stemi - Submit new STEMI registry record
router.post('/', authenticateToken, requirePermission('STEMI_REGISTRY', 'create'), createStemiRecord);

// GET /api/stemi/history/:regPatientId - Retrieve STEMI history list for patient
router.get('/history/:regPatientId', authenticateToken, requirePermission('STEMI_REGISTRY', 'view'), getStemiHistory);

// GET /api/stemi/:id - Retrieve single full STEMI record
router.get('/:id', authenticateToken, requirePermission('STEMI_REGISTRY', 'view'), getStemiRecord);

// PUT /api/stemi/:id - Update existing STEMI record
router.put('/:id', authenticateToken, requirePermission('STEMI_REGISTRY', 'edit'), updateStemiRecord);

// DELETE /api/stemi/:id - Soft delete STEMI record
router.delete('/:id', authenticateToken, requirePermission('STEMI_REGISTRY', 'delete'), deleteStemiRecord);

// PATCH / PUT /api/stemi/:id/undelete - Restore / Undelete STEMI record
router.patch('/:id/undelete', authenticateToken, requirePermission('STEMI_REGISTRY', 'delete'), undeleteStemiRecord);
router.put('/:id/undelete', authenticateToken, requirePermission('STEMI_REGISTRY', 'delete'), undeleteStemiRecord);

module.exports = router;
