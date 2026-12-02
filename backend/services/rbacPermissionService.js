const db = require('../config/db');

// Standard 15 modules aligned to clinical pathways & governance workflows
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

// Short TTL cache (15 seconds) invalidated immediately on Role Master updates
const rolePermCache = new Map();
const CACHE_TTL_MS = 15000;

function invalidateRolePermissionCache(roleId = null) {
  if (roleId !== null && roleId !== undefined) {
    rolePermCache.delete(Number(roleId));
  } else {
    rolePermCache.clear();
  }
}

async function resolveUserRoleIdentity(user) {
  if (user?.role_id && user?.role_code) {
    return { role_id: Number(user.role_id), role_code: user.role_code };
  }

  const userId = user?.userId || user?.id;
  if (userId) {
    const res = await db.query(
      `SELECT u.role_id, r.role_code, r.status
       FROM dbo.users u
       JOIN dbo.roles r ON u.role_id = r.role_id
       WHERE u.user_id = @userId AND u.is_active = 1;`,
      { userId: Number(userId) }
    );
    if (res.recordset && res.recordset.length > 0) {
      return res.recordset[0];
    }
  }

  if (user?.role) {
    const res = await db.query(
      `SELECT role_id, role_code, status FROM dbo.roles WHERE role_name = @roleName;`,
      { roleName: String(user.role) }
    );
    if (res.recordset && res.recordset.length > 0) {
      return res.recordset[0];
    }
  }

  return null;
}

async function getPermissionsMapForUser(user) {
  const identity = await resolveUserRoleIdentity(user);
  if (!identity || !identity.role_id) {
    return {};
  }

  const roleId = Number(identity.role_id);
  const now = Date.now();
  const cached = rolePermCache.get(roleId);
  if (cached && now - cached.fetchedAt < CACHE_TTL_MS) {
    return cached.map;
  }

  // Verify role is Active
  const roleRes = await db.query(
    `SELECT role_id, role_code, status FROM dbo.roles WHERE role_id = @roleId;`,
    { roleId }
  );
  const roleRow = roleRes.recordset?.[0];
  if (!roleRow || String(roleRow.status || 'Active').toLowerCase() === 'inactive') {
    return {};
  }

  const permsRes = await db.query(
    `SELECT permission_id, module_key, module_name, can_view, can_create, can_edit, can_delete, can_approve
     FROM dbo.role_permissions WHERE role_id = @roleId;`,
    { roleId }
  );

  const merged = buildMergedPermissions(roleRow.role_code, permsRes.recordset || []);
  const map = {};
  merged.forEach((p) => {
    map[p.module_key] = {
      can_view: Boolean(p.can_view),
      can_create: Boolean(p.can_create),
      can_edit: Boolean(p.can_edit),
      can_delete: Boolean(p.can_delete),
      can_approve: Boolean(p.can_approve)
    };
  });

  rolePermCache.set(roleId, { fetchedAt: now, map });
  return map;
}

function checkPermissionInMap(permsMap, moduleKey, action = 'view') {
  if (!permsMap || !moduleKey) return false;
  const mod = permsMap[moduleKey];
  if (!mod) return false;
  const field = action.startsWith('can_') ? action : `can_${action}`;
  return Boolean(mod[field]);
}

module.exports = {
  SYSTEM_MODULES,
  buildMergedPermissions,
  invalidateRolePermissionCache,
  getPermissionsMapForUser,
  checkPermissionInMap
};
