import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { getMyPermissions } from '../api/rbacApi';

const PermissionContext = createContext(null);

function readStoredUser() {
  try {
    const raw = sessionStorage.getItem('user') || localStorage.getItem('user');
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function PermissionProvider({ children }) {
  const [user, setUser] = useState(() => readStoredUser());
  const [permissions, setPermissions] = useState(() => readStoredUser()?.permissions || {});
  const [permissionsLoaded, setPermissionsLoaded] = useState(false);

  const refreshPermissions = useCallback(async (overrideUser = null) => {
    if (overrideUser) {
      setUser(overrideUser);
      if (overrideUser.permissions) {
        setPermissions(overrideUser.permissions);
      }
    }

    const token = sessionStorage.getItem('token') || localStorage.getItem('token');
    if (!token) {
      setUser(null);
      setPermissions({});
      setPermissionsLoaded(true);
      return {};
    }

    try {
      const res = await getMyPermissions();
      if (res?.success && res.user) {
        const nextUser = {
          ...(readStoredUser() || {}),
          ...res.user
        };
        setUser(nextUser);
        setPermissions(res.user.permissions || {});
        if (localStorage.getItem('token') && !sessionStorage.getItem('token')) {
          localStorage.setItem('user', JSON.stringify(nextUser));
        } else {
          sessionStorage.setItem('user', JSON.stringify(nextUser));
        }
        setPermissionsLoaded(true);
        return res.user.permissions || {};
      }
    } catch (err) {
      // Fallback safely to stored permissions if transient network error occurs
      const stored = readStoredUser();
      if (stored?.permissions) {
        setPermissions(stored.permissions);
      }
    } finally {
      setPermissionsLoaded(true);
    }
    return readStoredUser()?.permissions || {};
  }, []);

  useEffect(() => {
    refreshPermissions();
  }, [refreshPermissions]);

  const clearPermissions = useCallback(() => {
    setUser(null);
    setPermissions({});
    setPermissionsLoaded(false);
  }, []);

  const can = useCallback(
    (moduleKey, action = 'view') => {
      if (!moduleKey) return false;
      const modPerms = permissions?.[moduleKey];
      if (!modPerms) return false;
      const field = action.startsWith('can_') ? action : `can_${action}`;
      return Boolean(modPerms[field]);
    },
    [permissions]
  );

  const canAny = useCallback(
    (checks = []) => {
      return checks.some(([moduleKey, action = 'view']) => can(moduleKey, action));
    },
    [can]
  );

  const value = {
    user,
    permissions,
    permissionsLoaded,
    can,
    canAny,
    refreshPermissions,
    clearPermissions
  };

  return <PermissionContext.Provider value={value}>{children}</PermissionContext.Provider>;
}

export function usePermissions() {
  const ctx = useContext(PermissionContext);
  if (!ctx) {
    return {
      user: null,
      permissions: {},
      permissionsLoaded: false,
      can: () => false,
      canAny: () => false,
      refreshPermissions: async () => ({}),
      clearPermissions: () => {}
    };
  }
  return ctx;
}
