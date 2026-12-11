const db = require('../config/db');

// Standard 15 modules aligned to clinical pathways & governance workflows
const SYSTEM_MODULES = [
  { module_key: 'EXECUTIVE_DASHBOARD', module_name: 'Executive Dashboard', caps: { v: true, c: false, e: false, d: false, a: false }, fallback: 'DASHBOARD' },
  { module_key: 'FINANCIAL_DASHBOARD', module_name: 'Financial Dashboard', caps: { v: true, c: false, e: false, d: false, a: false }, fallback: 'DASHBOARD' },
  { module_key: 'PATIENT_REGISTRATION', module_name: 'Patient Registration & Deduplication', caps: { v: true, c: true, e: true, d: true, a: false }, fallback: 'PATIENTS' },
  { module_key: 'LONGITUDINAL_PROFILE', module_name: 'Longitudinal Patient Profile', caps: { v: true, c: false, e: false, d: false, a: false }, fallback: 'PATIENTS' },
  { module_key: 'HF_REGISTRY', module_name: 'Heart Failure (HF) Registry', caps: { v: true, c: true, e: true, d: true, a: true } },
  { module_key: 'STEMI_REGISTRY', module_name: 'STEMI Registry', caps: { v: true, c: true, e: true, d: true, a: true } },
  { module_key: 'NSTEMI_REGISTRY', module_name: 'NSTEMI Registry', caps: { v: true, c: true, e: true, d: true, a: true } },
  { module_key: 'CABG_REGISTRY', module_name: 'CABG Registry', caps: { v: true, c: true, e: true, d: true, a: true } },
  { module_key: 'FOLLOWUP_MODULE', module_name: 'Follow-Up Whole Module', caps: { v: true, c: true, e: true, d: false, a: false }, fallback: 'NURSE_FOLLOWUP' },
  { module_key: 'DECEASED_RECTIFY', module_name: 'Deceased Rectification', caps: { v: true, c: false, e: true, d: false, a: false } },
  { module_key: 'CLINICAL_REPORT_EXPORT', module_name: 'Clinical Reports Export & Print', caps: { v: true, c: false, e: false, d: false, a: false } },
  { module_key: 'DASHBOARD_EXPORT', module_name: 'Dashboard Export', caps: { v: true, c: false, e: false, d: false, a: false } },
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

const fs = require('fs');
const path = require('path');

// Short TTL caches (configurable via RBAC_CACHE_TTL_MS, 0 to disable) + persisted revocation store
const rolePermCache = new Map();
const userIdentityCache = new Map();
const REVOCATION_FILE = path.join(__dirname, '..', '.rbac-revocations.json');
const revokedBeforeByUser = new Map();
const CACHE_TTL_MS = Number.isFinite(Number(process.env.RBAC_CACHE_TTL_MS))
  ? Math.max(0, Number(process.env.RBAC_CACHE_TTL_MS))
  : 15000;

try {
  if (fs.existsSync(REVOCATION_FILE)) {
    const parsed = JSON.parse(fs.readFileSync(REVOCATION_FILE, 'utf8'));
    if (parsed && typeof parsed === 'object') {
      const nowSec = Math.floor(Date.now() / 1000);
      for (const [uid, ts] of Object.entries(parsed)) {
        const numUid = Number(uid);
        const numTs = Number(ts);
        if (Number.isInteger(numUid) && numUid > 0 && Number.isFinite(numTs) && nowSec - numTs < 86400 * 7) {
          revokedBeforeByUser.set(numUid, numTs);
        }
      }
    }
  }
} catch (_) {
  // Ignore malformed/missing revocation store on boot
}

function persistRevocations() {
  try {
    const obj = {};
    for (const [uid, ts] of revokedBeforeByUser.entries()) {
      obj[String(uid)] = ts;
    }
    fs.writeFileSync(REVOCATION_FILE, JSON.stringify(obj), 'utf8');
  } catch (_) {
    // Non-fatal in read-only test environments
  }
}

function revokeUserTokens(userId) {
  const uid = Number(userId);
  if (Number.isInteger(uid) && uid > 0) {
    revokedBeforeByUser.set(uid, Math.floor(Date.now() / 1000));
    userIdentityCache.delete(uid);
    persistRevocations();
  }
}

function isTokenRevokedForUser(userId, tokenIatSeconds) {
  const uid = Number(userId);
  const cutoff = revokedBeforeByUser.get(uid);
  if (!cutoff) return false;
  const iat = Number(tokenIatSeconds || 0);
  return !iat || iat < cutoff;
}

function invalidateRolePermissionCache(roleId = null) {
  if (roleId !== null && roleId !== undefined) {
    rolePermCache.delete(Number(roleId));
  } else {
    rolePermCache.clear();
  }
}

function invalidateUserIdentityCache(userId = null) {
  if (userId !== null && userId !== undefined) {
    userIdentityCache.delete(Number(userId));
  } else {
    userIdentityCache.clear();
  }
}

async function resolveUserRoleIdentity(user) {
  const userId = Number(user?.userId || user?.id);
  if (Number.isInteger(userId) && userId > 0) {
    const now = Date.now();
    const cached = userIdentityCache.get(userId);
    if (cached && now - cached.fetchedAt < CACHE_TTL_MS) {
      return cached.identity;
    }

    const res = await db.query(
      `SELECT u.role_id, u.username, u.full_name, u.facility, r.role_code, r.role_name, r.status, u.is_active
       FROM dbo.users u
       JOIN dbo.roles r ON u.role_id = r.role_id
       WHERE u.user_id = @userId AND u.is_active = 1
         AND (r.status IS NULL OR LOWER(r.status) != 'inactive');`,
      { userId }
    );
    const identity = res.recordset && res.recordset.length > 0 ? res.recordset[0] : null;
    userIdentityCache.set(userId, { fetchedAt: now, identity });
    return identity;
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
  invalidateUserIdentityCache,
  revokeUserTokens,
  isTokenRevokedForUser,
  resolveUserRoleIdentity,
  getPermissionsMapForUser,
  checkPermissionInMap
};
