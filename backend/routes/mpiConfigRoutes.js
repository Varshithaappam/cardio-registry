const express = require('express');
const router = express.Router();
const mpiConfigController = require('../controllers/mpiConfigController');
const { authenticateToken, requirePermission } = require('../middleware/authMiddleware');

router.use(authenticateToken);

// GET /api/mpi-config - View active configuration and all rules
router.get('/', requirePermission('PATIENT_REGISTRATION', 'view'), mpiConfigController.getConfigs);

// PUT /api/mpi-config/:key - Update a scoring weight, penalty, or threshold
router.put('/:key', requirePermission('PATIENT_REGISTRATION', 'approve'), mpiConfigController.updateConfig);

// POST /api/mpi-config/refresh - Invalidate in-memory cache and reload
router.post('/refresh', requirePermission('PATIENT_REGISTRATION', 'approve'), mpiConfigController.refreshCache);

module.exports = router;
