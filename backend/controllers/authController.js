const db = require('../config/db');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { buildMergedPermissions, revokeUserTokens } = require('../services/rbacPermissionService');
const { validatePasswordStrength } = require('../utils/passwordValidator');

const login = async (req, res) => {
  const { username, password } = req.body;

  if (!username || !password) {
    return res.status(400).json({ message: 'Username and password are required.' });
  }

  try {
    const usernameClean = String(username || '').trim().toLowerCase();
    const { recordset: initialRows } = await db.query(
      `SELECT
          u.user_id,
          u.username,
          u.email,
          u.password_hash,
          u.is_active,
          u.full_name,
          u.facility,
          u.role_id,
          r.role_name,
          r.role_code
     FROM [users] u
     JOIN [roles] r ON u.role_id = r.role_id
     WHERE (LOWER(RTRIM(LTRIM(u.username))) = @usernameClean OR LOWER(RTRIM(LTRIM(u.email))) = @usernameClean)
       AND u.is_active = 1
       AND (r.status IS NULL OR LOWER(r.status) != 'inactive');`,
      { usernameClean }
    );

    const rows = initialRows || [];

    if (rows.length === 0) {
      return res.status(401).json({
        message: 'Invalid clinical credentials or inactive account.'
      });
    }

    const user = rows[0];

    const isMatch = await bcrypt.compare(
      password,
      String(user.password_hash || '').trim()
    );

    if (!isMatch) {
      return res.status(401).json({
        message: 'Invalid clinical credentials or inactive account.'
      });
    }

    const secret = process.env.JWT_SECRET;
    if (!secret) {
      console.error('FATAL SECURITY ERROR: JWT_SECRET environment variable is missing.');
      return res.status(500).json({ message: 'Authentication service configuration error.' });
    }

    // Fetch permissions for the user's role
    let permissions = {};
    try {
      const { recordset: permsRows } = await db.query(
        `SELECT module_key, module_name, can_view, can_create, can_edit, can_delete, can_approve
       FROM dbo.role_permissions WHERE role_id = @roleId;`,
        { roleId: user.role_id }
      );
      const mergedList = buildMergedPermissions(user.role_code, permsRows || []);
      mergedList.forEach(p => {
        permissions[p.module_key] = {
          can_view: Boolean(p.can_view),
          can_create: Boolean(p.can_create),
          can_edit: Boolean(p.can_edit),
          can_delete: Boolean(p.can_delete),
          can_approve: Boolean(p.can_approve)
        };
      });
    } catch (permErr) {
      console.warn('Could not load role permissions for user:', permErr.message);
    }

    const token = jwt.sign(
      {
        id: user.user_id,
        userId: user.user_id,
        username: user.username,
        role: user.role_name,
        role_id: user.role_id,
        role_code: user.role_code,
        facility: user.facility,
        full_name: user.full_name
      },
      secret,
      { expiresIn: '8h', algorithm: 'HS256' }
    );

    console.log('LOGIN SUCCESS:', user.username);

    return res.json({
      message: 'Login successful',
      token,
      user: {
        id: user.user_id,
        username: user.username,
        email: user.email,
        full_name: user.full_name || user.username,
        facility: user.facility,
        role: user.role_name,
        role_id: user.role_id,
        role_code: user.role_code,
        permissions
      }
    });
  } catch (error) {
    console.error('Login error:', error);

    return res.status(500).json({
      message: 'Internal server error.'
    });
  }
};

const changePassword = async (req, res) => {
  const userId = Number(req.user?.userId || req.user?.user_id || req.user?.id);
  if (!Number.isInteger(userId) || userId <= 0) {
    return res.status(401).json({ message: 'Authenticated user session required.' });
  }

  const { currentPassword, newPassword } = req.body || {};
  if (!currentPassword || !newPassword) {
    return res.status(400).json({ message: 'Current password and new password are required.' });
  }

  if (String(currentPassword) === String(newPassword)) {
    return res.status(400).json({ message: 'New password must be different from your current password.' });
  }

  const strength = validatePasswordStrength(String(newPassword));
  if (!strength.isValid) {
    return res.status(400).json({
      message: strength.message,
      missing: strength.missing
    });
  }

  try {
    const { recordset } = await db.query(
      `SELECT user_id, username, password_hash, is_active
       FROM [users]
       WHERE user_id = @userId AND is_active = 1;`,
      { userId }
    );

    if (!recordset || recordset.length === 0) {
      return res.status(401).json({ message: 'User account not found or inactive.' });
    }

    const user = recordset[0];
    const isMatch = await bcrypt.compare(
      String(currentPassword),
      String(user.password_hash || '').trim()
    );

    if (!isMatch) {
      return res.status(401).json({ message: 'Current password is incorrect.' });
    }

    const newHash = await bcrypt.hash(String(newPassword), 10);
    await db.query(
      `UPDATE [users] SET password_hash = @newHash WHERE user_id = @userId;`,
      { newHash, userId }
    );
    revokeUserTokens(userId);

    return res.json({
      success: true,
      message: 'Password changed successfully.'
    });
  } catch (error) {
    console.error('Change password error:', error);
    return res.status(500).json({ message: 'Failed to update password.' });
  }
};

const logout = async (req, res) => {
  const userId = Number(req.user?.userId || req.user?.id);
  if (Number.isInteger(userId) && userId > 0) {
    revokeUserTokens(userId);
  }
  return res.json({ success: true, message: 'Signed out successfully.' });
};

module.exports = { login, changePassword, logout };
