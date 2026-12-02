const express = require('express');
const router = express.Router();
const hfRegistryController = require('../controllers/hfRegistryController');
const { authenticateToken, requirePermission } = require('../middleware/authMiddleware');

// Create Record (POST /api/hf-registry)
router.post(
  '/',
  authenticateToken,
  requirePermission('HF_REGISTRY', 'create'),
  hfRegistryController.createRecord
);

// Update Record (PUT /api/hf-registry/:id)
router.put(
  '/:id',
  authenticateToken,
  requirePermission('HF_REGISTRY', 'edit'),
  hfRegistryController.updateRecord
);

// Delete Record (DELETE /api/hf-registry/:id)
router.delete(
  '/:id',
  authenticateToken,
  requirePermission('HF_REGISTRY', 'delete'),
  hfRegistryController.deleteRecord
);

// Undelete / Restore Record
router.patch(
  '/:id/undelete',
  authenticateToken,
  requirePermission('HF_REGISTRY', 'delete'),
  hfRegistryController.undeleteRecord
);
router.put(
  '/:id/undelete',
  authenticateToken,
  requirePermission('HF_REGISTRY', 'delete'),
  hfRegistryController.undeleteRecord
);

// Patient Audit Log Route
router.get(
  '/patient/:regPatientId/audit',
  authenticateToken,
  requirePermission('AUDIT_LOGS', 'view'),
  hfRegistryController.getPatientAuditLog
);

// Export Patient Audit Log to Excel
router.post(
  '/export-audit-excel',
  authenticateToken,
  requirePermission('AUDIT_LOGS', 'view'),
  requirePermission('CLINICAL_REPORT_EXPORT', 'approve'),
  hfRegistryController.exportPatientAuditExcel
);
router.get(
  '/patient/:regPatientId/audit/export-excel',
  authenticateToken,
  requirePermission('AUDIT_LOGS', 'view'),
  requirePermission('CLINICAL_REPORT_EXPORT', 'approve'),
  hfRegistryController.exportPatientAuditExcel
);

// Audit Log Viewer Route
router.get(
  '/:id/audit',
  authenticateToken,
  requirePermission('AUDIT_LOGS', 'view'),
  hfRegistryController.getAuditLog
);

module.exports = router;
