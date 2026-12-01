const db = require('../config/db');
const bcrypt = require('bcryptjs');

// Standard modules definition aligned to the 15 clinical & governance modules
const SYSTEM_MODULES = [
  { module_key: 'EXECUTIVE_DASHBOARD', module_name: 'Executive Dashboard', caps: { v: true, c: false, e: false, d: false, a: false }, fallback: 'DASHBOARD' },
  { module_key: 'FINANCIAL_DASHBOARD', module_name: 'Financial Dashboard', caps: { v: true, c: false, e: false, d: false, a: false }, fallback: 'DASHBOARD' },
  { module_key: 'PATIENT_REGISTRATION', module_name: 'Patient Registration & Deduplication', caps: { v: true, c: true, e: true, d: true, a: true }, fallback: 'PATIENTS' },
  { module_key: 'LONGITUDINAL_PROFILE', module_name: 'Longitudinal Patient Profile', caps: { v: true, c: false, e: false, d: false, a: false }, fallback: 'PATIENTS' },
  { module_key: 'HF_REGISTRY', module_name: 'Heart Failure (HF) Registry', caps: { v: true, c: true, e: true, d: true, a: true } },
  { module_key: 'STEMI_REGISTRY', module_name: 'STEMI Registry', caps: { v: true, c: true, e: true, d: true, a: true } },
  { module_key: 'NSTEMI_REGISTRY', module_name: 'NSTEMI Registry', caps: { v: true, c: true, e: true, d: true, a: true } },
  { module_key: 'CABG_REGISTRY', module_name: 'CABG Registry', caps: { v: true, c: true, e: true, d: true, a: true } },
  { module_key: 'FOLLOWUP_MODULE', module_name: 'Follow-Up Whole Module', caps: { v: true, c: true, e: true, d: false, a: true }, fallback: 'NURSE_FOLLOWUP' },
  { module_key: 'DECEASED_RECTIFY', module_name: 'Deceased Rectification', caps: { v: true, c: false, e: false, d: false, a: true } },
  { module_key: 'CLINICAL_REPORT_EXPORT', module_name: 'Clinical Reports Export & Print', caps: { v: true, c: false, e: false, d: false, a: true } },
  { module_key: 'DASHBOARD_EXPORT', module_name: 'Dashboard Export', caps: { v: true, c: false, e: false, d: false, a: true } },
  { module_key: 'AUDIT_LOGS', module_name: 'Audit Trail Logs', caps: { v: true, c: false, e: false, d: false, a: false } },
  { module_key: 'USERS_ACCESS', module_name: 'Users & Access', caps: { v: true, c: true, e: true, d: true, a: false } },
  { module_key: 'ROLE_MASTER', module_name: 'Role Master', caps: { v: true, c: true, e: true, d: true, a: false } }
];

function buildMergedPermissions(roleCode, rawPerms = []) {
  const byKey = {};
  rawPerms.forEach((p) => {
    byKey[p.module_key] = p;
  });

  const isAdmin = String(roleCode || '').toUpperCase() === 'ROLE_ADMIN';

  return SYSTEM_MODULES.map((mod) => {
    const existing = byKey[mod.module_key];
    if (existing) {
      return {
        permission_id: existing.permission_id,
        module_key: mod.module_key,
        module_name: mod.module_name,
        can_view: Boolean(existing.can_view),
        can_create: Boolean(existing.can_create),
        can_edit: Boolean(existing.can_edit),
        can_delete: Boolean(existing.can_delete),
        can_approve: Boolean(existing.can_approve)
      };
    }

    if (isAdmin) {
      return {
        module_key: mod.module_key,
        module_name: mod.module_name,
        can_view: mod.caps.v,
        can_create: mod.caps.c,
        can_edit: mod.caps.e,
        can_delete: mod.caps.d,
        can_approve: mod.caps.a
      };
    }

    const fb = mod.fallback ? byKey[mod.fallback] : null;
    return {
      module_key: mod.module_key,
      module_name: mod.module_name,
      can_view: fb ? Boolean(fb.can_view) && mod.caps.v : false,
      can_create: fb ? Boolean(fb.can_create) && mod.caps.c : false,
      can_edit: fb ? Boolean(fb.can_edit) && mod.caps.e : false,
      can_delete: fb ? Boolean(fb.can_delete) && mod.caps.d : false,
      can_approve: fb ? Boolean(fb.can_approve) && mod.caps.a : false
    };
  });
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
  const { id } = req.params;
  try {
    const roleResult = await db.query(
      `SELECT role_id, role_name, description, role_code, status, is_system_role 
       FROM dbo.roles WHERE role_id = @id;`,
      { id: Number(id) }
    );

    if (!roleResult.recordset || roleResult.recordset.length === 0) {
      return res.status(404).json({ success: false, message: 'Role not found.' });
    }

    const permsResult = await db.query(
      `SELECT permission_id, role_id, module_key, module_name, can_view, can_create, can_edit, can_delete, can_approve
       FROM dbo.role_permissions WHERE role_id = @id ORDER BY module_key;`,
      { id: Number(id) }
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

  try {
    // Check uniqueness
    const checkExists = await db.query(
      `SELECT 1 FROM dbo.roles WHERE role_code = @cleanRoleCode OR role_name = @cleanRoleName;`,
      { cleanRoleCode, cleanRoleName }
    );

    if (checkExists.recordset && checkExists.recordset.length > 0) {
      return res.status(409).json({ success: false, message: 'A role with this name or code already exists.' });
    }

    // Insert Role
    const insertRoleResult = await db.query(
      `INSERT INTO dbo.roles (role_name, description, role_code, status, is_system_role)
       OUTPUT INSERTED.role_id
       VALUES (@cleanRoleName, @cleanDesc, @cleanRoleCode, @cleanStatus, 0);`,
      { cleanRoleName, cleanDesc, cleanRoleCode, cleanStatus }
    );

    const newRoleId = insertRoleResult.recordset[0].role_id;

    // Seed permissions for all modules
    const incomingPerms = Array.isArray(permissions) ? permissions : [];
    const incomingMap = {};
    incomingPerms.forEach(p => {
      incomingMap[p.module_key] = p;
    });

    for (const mod of SYSTEM_MODULES) {
      const p = incomingMap[mod.module_key] || {};
      await db.query(
        `INSERT INTO dbo.role_permissions 
         (role_id, module_key, module_name, can_view, can_create, can_edit, can_delete, can_approve)
         VALUES (@newRoleId, @module_key, @module_name, @can_view, @can_create, @can_edit, @can_delete, @can_approve);`,
        {
          newRoleId,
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
  const { id } = req.params;
  const { role_name, role_code, description, status, permissions } = req.body;

  try {
    const existing = await db.query(
      `SELECT role_id, role_name, role_code, is_system_role FROM dbo.roles WHERE role_id = @id;`,
      { id: Number(id) }
    );

    if (!existing.recordset || existing.recordset.length === 0) {
      return res.status(404).json({ success: false, message: 'Role not found.' });
    }

    const currentRole = existing.recordset[0];
    const isSystemRole = Boolean(currentRole.is_system_role);

    // Validate if renaming code is allowed (disallowed on system roles)
    const finalRoleCode = isSystemRole ? currentRole.role_code : (role_code ? String(role_code).trim().toUpperCase() : currentRole.role_code);
    const finalRoleName = role_name ? String(role_name).trim() : currentRole.role_name;
    const finalStatus = isSystemRole && currentRole.role_code === 'ROLE_ADMIN' ? 'Active' : (status === 'Inactive' ? 'Inactive' : 'Active');
    const finalDesc = description !== undefined ? String(description).trim() : '';

    // Check code uniqueness against other roles
    if (!isSystemRole && finalRoleCode !== currentRole.role_code) {
      const codeCheck = await db.query(
        `SELECT 1 FROM dbo.roles WHERE role_code = @finalRoleCode AND role_id != @id;`,
        { finalRoleCode, id: Number(id) }
      );
      if (codeCheck.recordset && codeCheck.recordset.length > 0) {
        return res.status(409).json({ success: false, message: 'Another role already uses this role code.' });
      }
    }

    // Update role master
    await db.query(
      `UPDATE dbo.roles 
       SET role_name = @finalRoleName, 
           role_code = @finalRoleCode, 
           description = @finalDesc, 
           status = @finalStatus
       WHERE role_id = @id;`,
      { finalRoleName, finalRoleCode, finalDesc, finalStatus, id: Number(id) }
    );

    // Update permissions matrix if provided
    if (Array.isArray(permissions)) {
      for (const p of permissions) {
        const modKey = p.module_key;
        const modName = p.module_name || modKey;
        const canView = p.can_view ? 1 : 0;
        const canCreate = p.can_create ? 1 : 0;
        const canEdit = p.can_edit ? 1 : 0;
        const canDelete = p.can_delete ? 1 : 0;
        const canApprove = p.can_approve ? 1 : 0;

        await db.query(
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
          { id: Number(id), modKey, modName, canView, canCreate, canEdit, canDelete, canApprove }
        );
      }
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
  const { id } = req.params;

  try {
    const roleCheck = await db.query(
      `SELECT role_id, role_name, is_system_role FROM dbo.roles WHERE role_id = @id;`,
      { id: Number(id) }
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
      { id: Number(id) }
    );

    const userCount = userCountResult.recordset[0].count;
    if (userCount > 0) {
      return res.status(400).json({
        success: false,
        message: `Cannot delete role "${role.role_name}" because it is currently assigned to ${userCount} user(s). Reassign those users first.`
      });
    }

    // Delete permissions and role
    await db.query(`DELETE FROM dbo.role_permissions WHERE role_id = @id;`, { id: Number(id) });
    await db.query(`DELETE FROM dbo.roles WHERE role_id = @id;`, { id: Number(id) });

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

  const cleanEmail = String(email).trim().toLowerCase();
  const cleanName = String(full_name).trim();
  const cleanUsername = String(username).trim().toLowerCase();
  const cleanFacility = facility ? String(facility).trim() : null;

  try {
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
        role_id: Number(role_id),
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
  const { id } = req.params;
  const { full_name, email, username, role_id, facility, is_active } = req.body;

  try {
    const existing = await db.query(`SELECT user_id, email, username, facility FROM dbo.users WHERE user_id = @id;`, {
      id: Number(id)
    });

    if (!existing.recordset || existing.recordset.length === 0) {
      return res.status(404).json({ success: false, message: 'User not found.' });
    }

    const cleanEmail = email ? String(email).trim().toLowerCase() : existing.recordset[0].email;
    const cleanUsername = username ? String(username).trim().toLowerCase() : existing.recordset[0].username;
    const cleanName = full_name ? String(full_name).trim() : null;
    const cleanFacility = facility !== undefined ? (facility ? String(facility).trim() : null) : existing.recordset[0].facility;
    const activeBit = is_active !== undefined ? (is_active ? 1 : 0) : 1;

    // Check duplicate email
    if (cleanEmail && cleanEmail !== existing.recordset[0].email) {
      const emailCheck = await db.query(
        `SELECT 1 FROM dbo.users WHERE LOWER(email) = @cleanEmail AND user_id != @id;`,
        { cleanEmail, id: Number(id) }
      );
      if (emailCheck.recordset && emailCheck.recordset.length > 0) {
        return res.status(409).json({ success: false, message: 'Another user already uses this email address.' });
      }
    }

    // Check duplicate username
    if (cleanUsername && cleanUsername !== String(existing.recordset[0].username || '').toLowerCase()) {
      const usernameCheck = await db.query(
        `SELECT 1 FROM dbo.users WHERE LOWER(username) = @cleanUsername AND user_id != @id;`,
        { cleanUsername, id: Number(id) }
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
        role_id: role_id ? Number(role_id) : null,
        cleanFacility,
        activeBit,
        id: Number(id)
      }
    );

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
  const { id } = req.params;
  const { new_password } = req.body;

  if (!new_password || String(new_password).length < 6) {
    return res.status(400).json({
      success: false,
      message: 'New password must be at least 6 characters long.'
    });
  }

  try {
    const passwordHash = await bcrypt.hash(new_password, 10);
    await db.query(
      `UPDATE dbo.users SET password_hash = @passwordHash WHERE user_id = @id;`,
      { passwordHash, id: Number(id) }
    );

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
  const { id } = req.params;
  const { is_active } = req.body;

  // Protect against deactivating current user
  if (req.user && (req.user.id === Number(id) || req.user.userId === Number(id)) && !is_active) {
    return res.status(400).json({
      success: false,
      message: 'You cannot deactivate your own administrative account.'
    });
  }

  try {
    await db.query(
      `UPDATE dbo.users SET is_active = @status WHERE user_id = @id;`,
      { status: is_active ? 1 : 0, id: Number(id) }
    );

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
       WHERE u.user_id = @userId;`,
      { userId }
    );

    if (!userResult.recordset || userResult.recordset.length === 0) {
      return res.status(404).json({ success: false, message: 'User not found.' });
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
  createUser,
  updateUser,
  resetPassword,
  toggleUserStatus,
  getMyPermissions
};
