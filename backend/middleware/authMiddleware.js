const jwt = require('jsonwebtoken');
const {
  getPermissionsMapForUser,
  checkPermissionInMap
} = require('../services/rbacPermissionService');

const authenticateToken = (req, res, next) => {
  const authHeader = req.headers['authorization'] || req.headers['Authorization'];
  let token = authHeader && authHeader.startsWith('Bearer ') ? authHeader.split(' ')[1] : authHeader;

  // Support token passed via query parameter (essential for authenticated direct media/document viewing)
  if (!token && req.query && req.query.token) {
    token = req.query.token;
  }

  if (!token) {
    return res.status(401).json({ 
      success: false, 
      message: 'Access token missing or unauthorized.' 
    });
  }

  const secret = process.env.JWT_SECRET;
  if (!secret) {
    console.error('FATAL SECURITY ERROR: JWT_SECRET environment variable is missing.');
    return res.status(500).json({ success: false, message: 'Server security configuration error.' });
  }

  jwt.verify(token, secret, (err, decoded) => {
    if (err) {
      return res.status(401).json({ 
        success: false, 
        message: 'Invalid or expired token.' 
      });
    }

    req.user = {
      id: decoded.userId || decoded.id,
      userId: decoded.userId || decoded.id,
      role: decoded.role,
      role_id: decoded.role_id,
      role_code: decoded.role_code,
      username: decoded.username,
      facility: decoded.facility,
      full_name: decoded.full_name
    };

    next();
  });
};

const requireRole = (...allowedRoles) => {
  return (req, res, next) => {
    if (!req.user || !req.user.role) {
      return res.status(401).json({ 
        success: false, 
        message: 'Unauthorized access.' 
      });
    }

    if (!allowedRoles.includes(req.user.role)) {
      return res.status(403).json({ 
        success: false, 
        message: `Forbidden: This action requires one of the following roles: ${allowedRoles.join(', ')}` 
      });
    }

    next();
  };
};

/**
 * Dynamic RBAC Permission Enforcement Middleware (single module/action check)
 */
const requirePermission = (moduleKey, action = 'view') => {
  return async (req, res, next) => {
    try {
      if (!req.user) {
        return res.status(401).json({ success: false, message: 'Unauthorized access.' });
      }

      const permsMap = req.userPermissions || await getPermissionsMapForUser(req.user);
      req.userPermissions = permsMap;

      if (!checkPermissionInMap(permsMap, moduleKey, action)) {
        return res.status(403).json({
          success: false,
          error: 'FORBIDDEN',
          message: `Permission denied: your role (${req.user.role || 'Unknown'}) does not have '${action}' permission for '${moduleKey}'.`
        });
      }

      next();
    } catch (error) {
      console.error('RBAC permission check failed:', error);
      return res.status(500).json({ success: false, message: 'Permission verification failed.' });
    }
  };
};

/**
 * Dynamic RBAC Permission Enforcement Middleware (passes if ANY [moduleKey, action] pair is allowed)
 */
const requireAnyPermission = (checks = []) => {
  return async (req, res, next) => {
    try {
      if (!req.user) {
        return res.status(401).json({ success: false, message: 'Unauthorized access.' });
      }

      const permsMap = req.userPermissions || await getPermissionsMapForUser(req.user);
      req.userPermissions = permsMap;

      const allowed = checks.some(([moduleKey, action = 'view']) =>
        checkPermissionInMap(permsMap, moduleKey, action)
      );

      if (!allowed) {
        return res.status(403).json({
          success: false,
          error: 'FORBIDDEN',
          message: `Permission denied: your role (${req.user.role || 'Unknown'}) lacks permission for this operation.`
        });
      }

      next();
    } catch (error) {
      console.error('RBAC any-permission check failed:', error);
      return res.status(500).json({ success: false, message: 'Permission verification failed.' });
    }
  };
};

module.exports = {
  authenticateToken,
  requireRole,
  requirePermission,
  requireAnyPermission
};
