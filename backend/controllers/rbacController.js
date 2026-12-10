const db = require('../config/db');
const bcrypt = require('bcryptjs');
const {
  SYSTEM_MODULES,
  buildMergedPermissions,
  getPermissionsMapForUser,
  invalidateRolePermissionCache,
  invalidateUserIdentityCache,
  revokeUserTokens,
  resolveUserRoleIdentity
} = require('../services/rbacPermissionService');
const { validatePasswordStrength } = require('../utils/passwordValidator');

const VALID_MODULE_MAP = new Map(SYSTEM_MODULES.map((mod) => [mod.module_key, mod]));

function parsePositiveInt(val) {
  const num = Number(val);
  return Number.isInteger(num) && num > 0 ? num : null;
}

async function isCallerAdmin(req) {
  const identity = await resolveUserRoleIdentity(req.user);
  const roleCode = identity?.role_code || req.user?.role_code;
  return String(roleCode || '').toUpperCase() === 'ROLE_ADMIN';
}

async function assertCallerCanManageRole(req, targetRoleId, targetRoleCode) {
  if (await isCallerAdmin(req)) return { allowed: true };
  const upperCode = String(targetRoleCode || '').toUpperCase();
  if (upperCode === 'ROLE_ADMIN') {
    return { allowed: false, message: 'Only administrators can assign or manage the Administrator role.' };
  }
  const callerPerms = await getPermissionsMapForUser(req.user);
  const permsRes = await db.query(
    `SELECT module_key, can_view, can_create, can_edit, can_delete, can_approve
     FROM dbo.role_permissions WHERE role_id = @roleId;`,
    { roleId: targetRoleId }
  );
  const targetMerged = buildMergedPermissions(upperCode, permsRes.recordset || []);
  for (const mod of targetMerged) {
    const callerMod = callerPerms?.[mod.module_key] || {};
    if (
      (mod.can_view && !callerMod.can_view) ||
      (mod.can_create && !callerMod.can_create) ||
      (mod.can_edit && !callerMod.can_edit) ||
      (mod.can_delete && !callerMod.can_delete) ||
      (mod.can_approve && !callerMod.can_approve)
    ) {
      return {
        allowed: false,
        message: `Cannot assign or manage a role with "${mod.module_key}" permissions exceeding your own capabilities.`
      };
    }
  }
  return { allowed: true };
}

async function runInTransaction(work) {
  const pool = await db.getPool();
  const transaction = new db.sql.Transaction(pool);
  await transaction.begin();
  let committed = false;
  const txQuery = async (text, params = {}) => {
    const request = new db.sql.Request(transaction);
    for (const [k, v] of Object.entries(params)) {
      request.input(k, v);
    }
    return request.query(text);
  };
  try {
    const result = await work(txQuery);
    await transaction.commit();
    committed = true;
    return result;
  } catch (err) {
    if (!committed) {
      try {
        await transaction.rollback();
      } catch {
        // ignore rollback error if transaction already aborted
      }
    }
    throw err;
  }
}

/**
 * Get all roles with their assigned permissions and user count
 */
const getRoles = async (req, res) => {
  try {
    const rolesResult = await db.query(`
      SELECT 
        r.role_id, 
        r.role_name, 
        r.description, 
        r.role_code, 
        r.status, 
        r.is_system_role,
        COUNT(u.user_id) AS user_count
      FROM dbo.roles r
      LEFT JOIN dbo.users u ON u.role_id = r.role_id
      GROUP BY r.role_id, r.role_name, r.description, r.role_code, r.status, r.is_system_role
      ORDER BY r.role_id ASC;
    `);

    const permsResult = await db.query(`
      SELECT 
        permission_id, 
        role_id, 
        module_key, 
        module_name, 
        can_view, 
        can_create, 
        can_edit, 
        can_delete, 
        can_approve
      FROM dbo.role_permissions
      ORDER BY role_id, module_key;
    `);

    // Group permissions by role_id
    const permsByRole = {};
    (permsResult.recordset || []).forEach((p) => {
      if (!permsByRole[p.role_id]) permsByRole[p.role_id] = [];
      permsByRole[p.role_id].push(p);
    });

    const roles = (rolesResult.recordset || []).map((r) => ({
      ...r,
      is_system_role: Boolean(r.is_system_role),
      permissions: buildMergedPermissions(r.role_code, permsByRole[r.role_id] || [])
    }));

    return res.json({ success: true, roles });
  } catch (error) {
    console.error('Error fetching roles:', error);
    return res.status(500).json({ success: false, message: 'Failed to fetch roles.' });
  }
};

/**
 * Get single role by ID
 */
const getRoleById = async (req, res) => {
  const roleId = parsePositiveInt(req.params.id);
  if (!roleId) {
    return res.status(400).json({ success: false, message: 'Invalid role ID.' });
  }
  try {
    const roleResult = await db.query(
      `SELECT role_id, role_name, description, role_code, status, is_system_role 
       FROM dbo.roles WHERE role_id = @id;`,
      { id: roleId }
    );

    if (!roleResult.recordset || roleResult.recordset.length === 0) {
      return res.status(404).json({ success: false, message: 'Role not found.' });
    }

    const permsResult = await db.query(
      `SELECT permission_id, role_id, module_key, module_name, can_view, can_create, can_edit, can_delete, can_approve
       FROM dbo.role_permissions WHERE role_id = @id ORDER BY module_key;`,
      { id: roleId }
    );

    const roleRow = roleResult.recordset[0];
    const role = {
      ...roleRow,
      is_system_role: Boolean(roleRow.is_system_role),
      permissions: buildMergedPermissions(roleRow.role_code, permsResult.recordset || [])
    };

    return res.json({ success: true, role });
  } catch (error) {
    console.error('Error fetching role by id:', error);
    return res.status(500).json({ success: false, message: 'Failed to fetch role details.' });
  }
};

/**
 * Create a new role with permissions matrix
 */
const createRole = async (req, res) => {
  const { role_name, role_code, description, status, permissions } = req.body;

  if (!role_name || !role_code) {
    return res.status(400).json({ success: false, message: 'Role Name and Role Code are required.' });
  }

  const cleanRoleName = String(role_name).trim();
  const cleanRoleCode = String(role_code).trim().toUpperCase();
  const cleanDesc = description ? String(description).trim() : '';
  const cleanStatus = status === 'Inactive' ? 'Inactive' : 'Active';

  const incomingPerms = Array.isArray(permissions) ? permissions : [];
  const incomingMap = {};
  for (const p of incomingPerms) {
    if (!p?.module_key || !VALID_MODULE_MAP.has(p.module_key)) {
      return res.status(400).json({
        success: false,
        message: `Unknown permission module_key: "${p?.module_key || ''}".`
      });
    }
    incomingMap[p.module_key] = p;
  }

  try {
    const callerAdmin = await isCallerAdmin(req);
    if (cleanRoleCode === 'ROLE_ADMIN' && !callerAdmin) {
      return res.status(403).json({
        success: false,
        error: 'FORBIDDEN',
        message: 'Only administrators can create an Administrator role.'
      });
    }

    if (!callerAdmin && incomingPerms.length > 0) {
      const callerPermsMap = await getPermissionsMapForUser(req.user);
      for (const p of incomingPerms) {
        const callerMod = callerPermsMap[p.module_key] || {};
        const exceedsPrivilege =
          (p.can_view && !callerMod.can_view) ||
          (p.can_create && !callerMod.can_create) ||
          (p.can_edit && !callerMod.can_edit) ||
          (p.can_delete && !callerMod.can_delete) ||
          (p.can_approve && !callerMod.can_approve);
        if (exceedsPrivilege) {
          return res.status(403).json({
            success: false,
            error: 'FORBIDDEN',
            message: `Cannot grant permissions for "${p.module_key}" beyond your own assigned capabilities.`
          });
        }
      }
    }

    // Check uniqueness
    const checkExists = await db.query(
      `SELECT 1 FROM dbo.roles WHERE role_code = @cleanRoleCode OR role_name = @cleanRoleName;`,
      { cleanRoleCode, cleanRoleName }
    );

    if (checkExists.recordset && checkExists.recordset.length > 0) {
      return res.status(409).json({ success: false, message: 'A role with this name or code already exists.' });
    }

    const newRoleId = await runInTransaction(async (txQuery) => {
      const insertRoleResult = await txQuery(
        `INSERT INTO dbo.roles (role_name, description, role_code, status, is_system_role)
         OUTPUT INSERTED.role_id
         VALUES (@cleanRoleName, @cleanDesc, @cleanRoleCode, @cleanStatus, 0);`,
        { cleanRoleName, cleanDesc, cleanRoleCode, cleanStatus }
      );

      const insertedId = insertRoleResult.recordset[0].role_id;

      for (const mod of SYSTEM_MODULES) {
        const p = incomingMap[mod.module_key] || {};
        await txQuery(
          `INSERT INTO dbo.role_permissions 
           (role_id, module_key, module_name, can_view, can_create, can_edit, can_delete, can_approve)
           VALUES (@newRoleId, @module_key, @module_name, @can_view, @can_create, @can_edit, @can_delete, @can_approve);`,
          {
            newRoleId: insertedId,
            module_key: mod.module_key,
            module_name: mod.module_name,
            can_view: p.can_view ? 1 : 0,
            can_create: p.can_create ? 1 : 0,
            can_edit: p.can_edit ? 1 : 0,
            can_delete: p.can_delete ? 1 : 0,
            can_approve: p.can_approve ? 1 : 0
          }
        );
      }

      return insertedId;
    });

    return res.status(201).json({
      success: true,
      role_id: newRoleId,
      message: `Role "${cleanRoleName}" created successfully.`
    });
  } catch (error) {
    console.error('Error creating role:', error);
    return res.status(500).json({ success: false, message: 'Failed to create role.' });
  }
};

/**
 * Update an existing role and its permissions matrix
 */
const updateRole = async (req, res) => {
  const roleId = parsePositiveInt(req.params.id);
  if (!roleId) {
    return res.status(400).json({ success: false, message: 'Invalid role ID.' });
  }
  const { role_name, role_code, description, status, permissions } = req.body;

  if (Array.isArray(permissions)) {
    for (const p of permissions) {
      if (!p?.module_key || !VALID_MODULE_MAP.has(p.module_key)) {
        return res.status(400).json({
          success: false,
          message: `Unknown permission module_key: "${p?.module_key || ''}".`
        });
      }
    }
  }

  try {
    const existing = await db.query(
      `SELECT role_id, role_name, role_code, description, status, is_system_role FROM dbo.roles WHERE role_id = @id;`,
      { id: roleId }
    );

    if (!existing.recordset || existing.recordset.length === 0) {
      return res.status(404).json({ success: false, message: 'Role not found.' });
    }

    const currentRole = existing.recordset[0];
    const isSystemRole = Boolean(currentRole.is_system_role);
    const callerAdmin = await isCallerAdmin(req);

    if (String(currentRole.role_code || '').toUpperCase() === 'ROLE_ADMIN' && !callerAdmin) {
      return res.status(403).json({
        success: false,
        error: 'FORBIDDEN',
        message: 'Only administrators can modify the Administrator role.'
      });
    }

    if (!callerAdmin && Number(req.user?.role_id) === roleId) {
      return res.status(403).json({
        success: false,
        error: 'FORBIDDEN',
        message: 'You cannot modify your own assigned role permissions.'
      });
    }

    if (!callerAdmin && Array.isArray(permissions)) {
      const callerPermsMap = await getPermissionsMapForUser(req.user);
      for (const p of permissions) {
        const callerMod = callerPermsMap[p.module_key] || {};
        const exceedsPrivilege =
          (p.can_view && !callerMod.can_view) ||
          (p.can_create && !callerMod.can_create) ||
          (p.can_edit && !callerMod.can_edit) ||
          (p.can_delete && !callerMod.can_delete) ||
          (p.can_approve && !callerMod.can_approve);
        if (exceedsPrivilege) {
          return res.status(403).json({
            success: false,
            error: 'FORBIDDEN',
            message: `Cannot grant permissions for "${p.module_key}" beyond your own assigned capabilities.`
          });
        }
      }
    }

    // Validate if renaming code is allowed (disallowed on system roles)
    const finalRoleCode = isSystemRole ? currentRole.role_code : (role_code ? String(role_code).trim().toUpperCase() : currentRole.role_code);
    const finalRoleName = role_name ? String(role_name).trim() : currentRole.role_name;
    const finalStatus = isSystemRole
      ? 'Active'
      : (status !== undefined ? (status === 'Inactive' ? 'Inactive' : 'Active') : (currentRole.status || 'Active'));
    if (isSystemRole && status !== undefined && String(status).toLowerCase() === 'inactive') {
      return res.status(400).json({ success: false, message: 'Built-in system roles cannot be deactivated.' });
    }
    const finalDesc = description !== undefined ? String(description).trim() : (currentRole.description || '');

    // Check code & name uniqueness against other roles
    if (!isSystemRole && finalRoleCode !== currentRole.role_code) {
      const codeCheck = await db.query(
        `SELECT 1 FROM dbo.roles WHERE role_code = @finalRoleCode AND role_id != @id;`,
        { finalRoleCode, id: roleId }
      );
      if (codeCheck.recordset && codeCheck.recordset.length > 0) {
        return res.status(409).json({ success: false, message: 'Another role already uses this role code.' });
      }
    }
    if (finalRoleName.toLowerCase() !== String(currentRole.role_name || '').trim().toLowerCase()) {
      const nameCheck = await db.query(
        `SELECT 1 FROM dbo.roles WHERE LOWER(role_name) = LOWER(@finalRoleName) AND role_id != @id;`,
        { finalRoleName, id: roleId }
      );
      if (nameCheck.recordset && nameCheck.recordset.length > 0) {
        return res.status(409).json({ success: false, message: 'Another role already uses this role name.' });
      }
    }

    await runInTransaction(async (txQuery) => {
      await txQuery(
        `UPDATE dbo.roles 
         SET role_name = @finalRoleName, 
             role_code = @finalRoleCode, 
             description = @finalDesc, 
             status = @finalStatus
         WHERE role_id = @id;`,
        { finalRoleName, finalRoleCode, finalDesc, finalStatus, id: roleId }
      );

      if (Array.isArray(permissions)) {
        for (const p of permissions) {
          const validMod = VALID_MODULE_MAP.get(p.module_key);
          const modKey = validMod.module_key;
          const modName = validMod.module_name;
          const canView = p.can_view ? 1 : 0;
          const canCreate = p.can_create ? 1 : 0;
          const canEdit = p.can_edit ? 1 : 0;
          const canDelete = p.can_delete ? 1 : 0;
          const canApprove = p.can_approve ? 1 : 0;

          await txQuery(
            `IF EXISTS (SELECT 1 FROM dbo.role_permissions WHERE role_id = @id AND module_key = @modKey)
               UPDATE dbo.role_permissions
               SET can_view = @canView,
                   can_create = @canCreate,
                   can_edit = @canEdit,
                   can_delete = @canDelete,
                   can_approve = @canApprove,
                   module_name = @modName
               WHERE role_id = @id AND module_key = @modKey;
             ELSE
               INSERT INTO dbo.role_permissions (role_id, module_key, module_name, can_view, can_create, can_edit, can_delete, can_approve)
               VALUES (@id, @modKey, @modName, @canView, @canCreate, @canEdit, @canDelete, @canApprove);`,
            { id: roleId, modKey, modName, canView, canCreate, canEdit, canDelete, canApprove }
          );
        }
      }
    });

    invalidateRolePermissionCache(roleId);
    invalidateUserIdentityCache();
    if (finalStatus === 'Inactive') {
      const roleUsers = await db.query(`SELECT user_id FROM dbo.users WHERE role_id = @id;`, { id: roleId });
      (roleUsers.recordset || []).forEach((u) => revokeUserTokens(u.user_id));
    }
    return res.json({ success: true, message: `Role "${finalRoleName}" updated successfully.` });
  } catch (error) {
    console.error('Error updating role:', error);
    return res.status(500).json({ success: false, message: 'Failed to update role.' });
  }
};

/**
 * Delete a role (cannot delete system roles or roles currently assigned to users)
 */
const deleteRole = async (req, res) => {
  const roleId = parsePositiveInt(req.params.id);
  if (!roleId) {
    return res.status(400).json({ success: false, message: 'Invalid role ID.' });
  }

  try {
    const roleCheck = await db.query(
      `SELECT role_id, role_name, is_system_role FROM dbo.roles WHERE role_id = @id;`,
      { id: roleId }
    );

    if (!roleCheck.recordset || roleCheck.recordset.length === 0) {
      return res.status(404).json({ success: false, message: 'Role not found.' });
    }

    const role = roleCheck.recordset[0];
    if (role.is_system_role) {
      return res.status(400).json({ success: false, message: 'System core roles cannot be deleted.' });
    }

    // Check if any users have this role
    const userCountResult = await db.query(
      `SELECT COUNT(*) AS count FROM dbo.users WHERE role_id = @id;`,
      { id: roleId }
    );

    const userCount = userCountResult.recordset[0].count;
    if (userCount > 0) {
      return res.status(400).json({
        success: false,
        message: `Cannot delete role "${role.role_name}" because it is currently assigned to ${userCount} user(s). Reassign those users first.`
      });
    }

    await runInTransaction(async (txQuery) => {
      await txQuery(`DELETE FROM dbo.role_permissions WHERE role_id = @id;`, { id: roleId });
      await txQuery(`DELETE FROM dbo.roles WHERE role_id = @id;`, { id: roleId });
    });

    invalidateRolePermissionCache(roleId);
    invalidateUserIdentityCache();
    return res.json({ success: true, message: `Role "${role.role_name}" deleted successfully.` });
  } catch (error) {
    console.error('Error deleting role:', error);
    return res.status(500).json({ success: false, message: 'Failed to delete role.' });
  }
};

/**
 * Get all users with roles, facilities, and active status
 */
const getUsers = async (req, res) => {
  try {
    const usersResult = await db.query(`
      SELECT 
        u.user_id,
        u.username,
        u.email,
        u.full_name,
        u.facility,
        u.role_id,
        u.is_active,
        u.created_at,
        r.role_name,
        r.role_code,
        r.description AS role_description
      FROM dbo.users u
      LEFT JOIN dbo.roles r ON u.role_id = r.role_id
      ORDER BY u.user_id ASC;
    `);

    const users = (usersResult.recordset || []).map(u => ({
      ...u,
      is_active: Boolean(u.is_active),
      name: u.full_name || u.username,
      display_role: u.role_name || 'Unassigned'
    }));

    return res.json({ success: true, users });
  } catch (error) {
    console.error('Error fetching users:', error);
    return res.status(500).json({ success: false, message: 'Failed to fetch users.' });
  }
};

/**
 * Get active users with PRIMARY_CONSULTANT role for clinical form dropdowns
 */
const getPrimaryConsultants = async (req, res) => {
  try {
    const result = await db.query(`
      SELECT
        u.user_id,
        u.username,
        COALESCE(NULLIF(LTRIM(RTRIM(u.full_name)), ''), u.username) AS full_name
      FROM dbo.users u
      JOIN dbo.roles r ON u.role_id = r.role_id
      WHERE (r.role_code = 'ROLE_PRIMARY_CONSULTANT' OR r.role_name = 'PRIMARY_CONSULTANT')
        AND ISNULL(u.is_active, 1) = 1
        AND r.status = 'Active'
      ORDER BY u.user_id ASC;
    `);

    const consultants = (result.recordset || []).map((u) => ({
      user_id: u.user_id,
      username: u.username,
      full_name: u.full_name || u.username,
      name: u.full_name || u.username
    }));

    return res.json({ success: true, consultants });
  } catch (error) {
    console.error('Error fetching primary consultants:', error);
    return res.status(500).json({ success: false, message: 'Failed to fetch primary consultants.' });
  }
};

/**
 * Create a new user account
 */
const createUser = async (req, res) => {
  const { full_name, email, role_id, facility, password, username } = req.body;

  if (!full_name || !email || !username || !role_id || !password) {
    return res.status(400).json({
      success: false,
      message: 'Full Name, Login ID/Email, Username, Role, and Password are required.'
    });
  }

  const passwordCheck = validatePasswordStrength(password);
  if (!passwordCheck.isValid) {
    return res.status(400).json({
      success: false,
      message: passwordCheck.message
    });
  }

  const parsedRoleId = parsePositiveInt(role_id);
  if (!parsedRoleId) {
    return res.status(400).json({ success: false, message: 'Invalid role ID.' });
  }

  const cleanEmail = String(email).trim().toLowerCase();
  const cleanName = String(full_name).trim();
  const cleanUsername = String(username).trim().toLowerCase();
  const cleanFacility = facility ? String(facility).trim() : null;

  try {
    // Verify target role exists, is Active, and caller is permitted to assign its capabilities
    const roleCheck = await db.query(
      `SELECT role_id, role_code, status FROM dbo.roles WHERE role_id = @role_id;`,
      { role_id: parsedRoleId }
    );
    if (!roleCheck.recordset || roleCheck.recordset.length === 0) {
      return res.status(404).json({ success: false, message: 'Selected role does not exist.' });
    }
    const targetRoleRow = roleCheck.recordset[0];
    if (String(targetRoleRow.status || 'Active').toLowerCase() !== 'active') {
      return res.status(400).json({ success: false, message: 'Cannot assign an inactive role to a user.' });
    }
    const targetRoleCode = String(targetRoleRow.role_code || '').toUpperCase();
    const roleAccess = await assertCallerCanManageRole(req, parsedRoleId, targetRoleCode);
    if (!roleAccess.allowed) {
      return res.status(403).json({
        success: false,
        error: 'FORBIDDEN',
        message: roleAccess.message
      });
    }

    // Check if email or username already exists
    const checkUser = await db.query(
      `SELECT 1 FROM dbo.users WHERE LOWER(email) = @cleanEmail OR LOWER(username) = @cleanUsername;`,
      { cleanEmail, cleanUsername }
    );

    if (checkUser.recordset && checkUser.recordset.length > 0) {
      return res.status(409).json({ success: false, message: 'A user with this email or username already exists.' });
    }

    // Hash password
    const passwordHash = await bcrypt.hash(password, 10);

    const insertResult = await db.query(
      `INSERT INTO dbo.users 
        (username, email, password_hash, role_id, is_active, full_name, facility, created_at)
       OUTPUT INSERTED.user_id
       VALUES 
        (@cleanUsername, @cleanEmail, @passwordHash, @role_id, 1, @cleanName, @cleanFacility, GETDATE());`,
      {
        cleanUsername,
        cleanEmail,
        passwordHash,
        role_id: parsedRoleId,
        cleanName,
        cleanFacility
      }
    );

    const newUserId = insertResult.recordset[0].user_id;

    return res.status(201).json({
      success: true,
      user_id: newUserId,
      message: `User account "${cleanName}" created successfully.`
    });
  } catch (error) {
    console.error('Error creating user:', error);
    return res.status(500).json({ success: false, message: 'Failed to create user.' });
  }
};

/**
 * Update an existing user account
 */
const updateUser = async (req, res) => {
  const userId = parsePositiveInt(req.params.id);
  if (!userId) {
    return res.status(400).json({ success: false, message: 'Invalid user ID.' });
  }
  const { full_name, email, username, role_id, facility, is_active } = req.body;

  try {
    const existing = await db.query(
      `SELECT u.user_id, u.email, u.username, u.facility, u.role_id, u.is_active, r.role_code
       FROM dbo.users u
       LEFT JOIN dbo.roles r ON u.role_id = r.role_id
       WHERE u.user_id = @id;`,
      { id: userId }
    );

    if (!existing.recordset || existing.recordset.length === 0) {
      return res.status(404).json({ success: false, message: 'User not found.' });
    }

    const currentUser = existing.recordset[0];
    const callerId = Number(req.user?.id || req.user?.userId);
    const callerAdmin = await isCallerAdmin(req);

    const currentRoleAccess = await assertCallerCanManageRole(req, currentUser.role_id, currentUser.role_code);
    if (!currentRoleAccess.allowed) {
      return res.status(403).json({
        success: false,
        error: 'FORBIDDEN',
        message: currentRoleAccess.message
      });
    }

    let parsedRoleId = null;
    if (role_id !== undefined && role_id !== null && role_id !== '') {
      parsedRoleId = parsePositiveInt(role_id);
      if (!parsedRoleId) {
        return res.status(400).json({ success: false, message: 'Invalid role ID.' });
      }
      const nextRoleRes = await db.query(
        `SELECT role_id, role_code, status FROM dbo.roles WHERE role_id = @role_id;`,
        { role_id: parsedRoleId }
      );
      if (!nextRoleRes.recordset || nextRoleRes.recordset.length === 0) {
        return res.status(404).json({ success: false, message: 'Target role not found.' });
      }
      if (String(nextRoleRes.recordset[0].status || 'Active').toLowerCase() !== 'active') {
        return res.status(400).json({ success: false, message: 'Cannot assign an inactive role to a user.' });
      }
      const nextRoleAccess = await assertCallerCanManageRole(req, parsedRoleId, nextRoleRes.recordset[0].role_code);
      if (!nextRoleAccess.allowed) {
        return res.status(403).json({
          success: false,
          error: 'FORBIDDEN',
          message: nextRoleAccess.message
        });
      }
    }

    if (callerId === userId) {
      if (is_active !== undefined && !is_active) {
        return res.status(400).json({
          success: false,
          message: 'You cannot deactivate your own administrative account.'
        });
      }
      if (parsedRoleId && parsedRoleId !== Number(currentUser.role_id)) {
        return res.status(400).json({
          success: false,
          message: 'You cannot change your own role assignment.'
        });
      }
    }

    const cleanEmail = email ? String(email).trim().toLowerCase() : currentUser.email;
    const cleanUsername = username ? String(username).trim().toLowerCase() : currentUser.username;
    const cleanName = full_name ? String(full_name).trim() : null;
    const cleanFacility = facility !== undefined ? (facility ? String(facility).trim() : null) : currentUser.facility;
    const activeBit = is_active !== undefined ? (is_active ? 1 : 0) : (currentUser.is_active ? 1 : 0);

    // Check duplicate email
    if (cleanEmail && cleanEmail !== currentUser.email) {
      const emailCheck = await db.query(
        `SELECT 1 FROM dbo.users WHERE LOWER(email) = @cleanEmail AND user_id != @id;`,
        { cleanEmail, id: userId }
      );
      if (emailCheck.recordset && emailCheck.recordset.length > 0) {
        return res.status(409).json({ success: false, message: 'Another user already uses this email address.' });
      }
    }

    // Check duplicate username
    if (cleanUsername && cleanUsername !== String(currentUser.username || '').toLowerCase()) {
      const usernameCheck = await db.query(
        `SELECT 1 FROM dbo.users WHERE LOWER(username) = @cleanUsername AND user_id != @id;`,
        { cleanUsername, id: userId }
      );
      if (usernameCheck.recordset && usernameCheck.recordset.length > 0) {
        return res.status(409).json({ success: false, message: 'Another user already uses this username.' });
      }
    }

    await db.query(
      `UPDATE dbo.users 
       SET full_name = COALESCE(@cleanName, full_name),
           email = @cleanEmail,
           username = @cleanUsername,
           role_id = COALESCE(@role_id, role_id),
           facility = @cleanFacility,
           is_active = @activeBit
       WHERE user_id = @id;`,
      {
        cleanName,
        cleanEmail,
        cleanUsername,
        role_id: parsedRoleId,
        cleanFacility,
        activeBit,
        id: userId
      }
    );

    invalidateUserIdentityCache(userId);
    if (parsedRoleId !== null || activeBit === 0) {
      revokeUserTokens(userId);
    }
    return res.json({ success: true, message: 'User updated successfully.' });
  } catch (error) {
    console.error('Error updating user:', error);
    return res.status(500).json({ success: false, message: 'Failed to update user.' });
  }
};

/**
 * Reset user password
 */
const resetPassword = async (req, res) => {
  const userId = parsePositiveInt(req.params.id);
  if (!userId) {
    return res.status(400).json({ success: false, message: 'Invalid user ID.' });
  }
  const { new_password } = req.body;

  const passwordCheck = validatePasswordStrength(new_password);
  if (!new_password || !passwordCheck.isValid) {
    return res.status(400).json({
      success: false,
      message: passwordCheck.message
    });
  }

  try {
    const existing = await db.query(
      `SELECT u.user_id, u.role_id, r.role_code FROM dbo.users u LEFT JOIN dbo.roles r ON u.role_id = r.role_id WHERE u.user_id = @id;`,
      { id: userId }
    );
    if (!existing.recordset || existing.recordset.length === 0) {
      return res.status(404).json({ success: false, message: 'User not found.' });
    }
    const roleAccess = await assertCallerCanManageRole(req, existing.recordset[0].role_id, existing.recordset[0].role_code);
    if (!roleAccess.allowed) {
      return res.status(403).json({
        success: false,
        error: 'FORBIDDEN',
        message: roleAccess.message
      });
    }

    const passwordHash = await bcrypt.hash(new_password, 10);
    const updateRes = await db.query(
      `UPDATE dbo.users SET password_hash = @passwordHash WHERE user_id = @id;`,
      { passwordHash, id: userId }
    );

    if (!updateRes.rowsAffected || updateRes.rowsAffected[0] === 0) {
      return res.status(404).json({ success: false, message: 'User not found.' });
    }

    invalidateUserIdentityCache(userId);
    revokeUserTokens(userId);
    return res.json({ success: true, message: 'User password has been reset successfully.' });
  } catch (error) {
    console.error('Error resetting password:', error);
    return res.status(500).json({ success: false, message: 'Failed to reset password.' });
  }
};

/**
 * Toggle user active/inactive status
 */
const toggleUserStatus = async (req, res) => {
  const userId = parsePositiveInt(req.params.id);
  if (!userId) {
    return res.status(400).json({ success: false, message: 'Invalid user ID.' });
  }
  const { is_active } = req.body;

  // Protect against deactivating current user
  if (req.user && (Number(req.user.id) === userId || Number(req.user.userId) === userId) && !is_active) {
    return res.status(400).json({
      success: false,
      message: 'You cannot deactivate your own administrative account.'
    });
  }

  try {
    const existing = await db.query(
      `SELECT u.user_id, u.role_id, r.role_code FROM dbo.users u LEFT JOIN dbo.roles r ON u.role_id = r.role_id WHERE u.user_id = @id;`,
      { id: userId }
    );
    if (!existing.recordset || existing.recordset.length === 0) {
      return res.status(404).json({ success: false, message: 'User not found.' });
    }
    const roleAccess = await assertCallerCanManageRole(req, existing.recordset[0].role_id, existing.recordset[0].role_code);
    if (!roleAccess.allowed) {
      return res.status(403).json({
        success: false,
        error: 'FORBIDDEN',
        message: roleAccess.message
      });
    }

    const updateRes = await db.query(
      `UPDATE dbo.users SET is_active = @status WHERE user_id = @id;`,
      { status: is_active ? 1 : 0, id: userId }
    );

    if (!updateRes.rowsAffected || updateRes.rowsAffected[0] === 0) {
      return res.status(404).json({ success: false, message: 'User not found.' });
    }

    invalidateUserIdentityCache(userId);
    revokeUserTokens(userId);
    return res.json({
      success: true,
      message: `User ${is_active ? 'activated' : 'deactivated'} successfully.`
    });
  } catch (error) {
    console.error('Error toggling user status:', error);
    return res.status(500).json({ success: false, message: 'Failed to update user status.' });
  }
};

/**
 * Get current authenticated user's permissions
 */
const getMyPermissions = async (req, res) => {
  try {
    const userId = req.user.id || req.user.userId;
    const userResult = await db.query(
      `SELECT 
        u.user_id, 
        u.username, 
        u.email, 
        u.full_name, 
        u.facility, 
        u.role_id, 
        r.role_name, 
        r.role_code
       FROM dbo.users u
       JOIN dbo.roles r ON u.role_id = r.role_id
       WHERE u.user_id = @userId
         AND u.is_active = 1
         AND (r.status IS NULL OR LOWER(r.status) != 'inactive');`,
      { userId }
    );

    if (!userResult.recordset || userResult.recordset.length === 0) {
      return res.status(401).json({ success: false, message: 'User account or role is inactive or not found.' });
    }

    const user = userResult.recordset[0];
    const permsResult = await db.query(
      `SELECT module_key, module_name, can_view, can_create, can_edit, can_delete, can_approve
       FROM dbo.role_permissions WHERE role_id = @role_id;`,
      { role_id: user.role_id }
    );

    const mergedList = buildMergedPermissions(user.role_code, permsResult.recordset || []);
    const permissions = {};
    mergedList.forEach(p => {
      permissions[p.module_key] = {
        can_view: Boolean(p.can_view),
        can_create: Boolean(p.can_create),
        can_edit: Boolean(p.can_edit),
        can_delete: Boolean(p.can_delete),
        can_approve: Boolean(p.can_approve)
      };
    });

    return res.json({
      success: true,
      user: {
        id: user.user_id,
        username: user.username,
        email: user.email,
        full_name: user.full_name,
        facility: user.facility,
        role: user.role_name,
        role_id: user.role_id,
        role_code: user.role_code,
        permissions
      }
    });
  } catch (error) {
    console.error('Error getting user permissions:', error);
    return res.status(500).json({ success: false, message: 'Failed to get permissions.' });
  }
};

module.exports = {
  SYSTEM_MODULES,
  buildMergedPermissions,
  getRoles,
  getRoleById,
  createRole,
  updateRole,
  deleteRole,
  getUsers,
  getPrimaryConsultants,
  createUser,
  updateUser,
  resetPassword,
  toggleUserStatus,
  getMyPermissions
};
