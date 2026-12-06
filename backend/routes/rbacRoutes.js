const express = require('express');
const router = express.Router();
const rbacController = require('../controllers/rbacController');
const { authenticateToken, requirePermission, requireAnyPermission } = require('../middleware/authMiddleware');

// Authenticated user's active permissions (available to all signed-in users)
router.get('/my-permissions', authenticateToken, rbacController.getMyPermissions);

// Active Primary Consultants list (available to all signed-in clinical users for form dropdowns)
router.get('/primary-consultants', authenticateToken, rbacController.getPrimaryConsultants);

// Roles management
router.get(
  '/roles',
  authenticateToken,
  requireAnyPermission([
    ['ROLE_MASTER', 'view'],
    ['USERS_ACCESS', 'view'],
    ['USERS_ACCESS', 'create'],
    ['USERS_ACCESS', 'edit']
  ]),
  rbacController.getRoles
);
router.get('/roles/:id', authenticateToken, requirePermission('ROLE_MASTER', 'view'), rbacController.getRoleById);
router.post('/roles', authenticateToken, requirePermission('ROLE_MASTER', 'create'), rbacController.createRole);
router.put('/roles/:id', authenticateToken, requirePermission('ROLE_MASTER', 'edit'), rbacController.updateRole);
router.delete('/roles/:id', authenticateToken, requirePermission('ROLE_MASTER', 'delete'), rbacController.deleteRole);

// Users management
router.get('/users', authenticateToken, requirePermission('USERS_ACCESS', 'view'), rbacController.getUsers);
router.post('/users', authenticateToken, requirePermission('USERS_ACCESS', 'create'), rbacController.createUser);
router.put('/users/:id', authenticateToken, requirePermission('USERS_ACCESS', 'edit'), rbacController.updateUser);
router.put('/users/:id/reset-password', authenticateToken, requirePermission('USERS_ACCESS', 'edit'), rbacController.resetPassword);
router.patch(
  '/users/:id/status',
  authenticateToken,
  requireAnyPermission([['USERS_ACCESS', 'delete'], ['USERS_ACCESS', 'edit']]),
  rbacController.toggleUserStatus
);

module.exports = router;
