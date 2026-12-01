const express = require('express');
const router = express.Router();
const rbacController = require('../controllers/rbacController');
const { authenticateToken, requireRole } = require('../middleware/authMiddleware');

// Get authenticated user's active permissions
router.get('/my-permissions', authenticateToken, rbacController.getMyPermissions);

// Roles management
router.get('/roles', authenticateToken, rbacController.getRoles);
router.get('/roles/:id', authenticateToken, rbacController.getRoleById);
router.post('/roles', authenticateToken, requireRole('ADMIN'), rbacController.createRole);
router.put('/roles/:id', authenticateToken, requireRole('ADMIN'), rbacController.updateRole);
router.delete('/roles/:id', authenticateToken, requireRole('ADMIN'), rbacController.deleteRole);

// Users management
router.get('/users', authenticateToken, rbacController.getUsers);
router.post('/users', authenticateToken, requireRole('ADMIN'), rbacController.createUser);
router.put('/users/:id', authenticateToken, requireRole('ADMIN'), rbacController.updateUser);
router.put('/users/:id/reset-password', authenticateToken, requireRole('ADMIN'), rbacController.resetPassword);
router.patch('/users/:id/status', authenticateToken, requireRole('ADMIN'), rbacController.toggleUserStatus);

module.exports = router;
