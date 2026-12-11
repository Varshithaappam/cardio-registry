import React, { useState, useEffect, useMemo } from 'react';
import {
  ShieldCheck,
  Plus,
  ArrowLeft,
  Search,
  Edit2,
  Trash2,
  Lock,
  RefreshCw,
  Users,
  Info,
  X
} from 'lucide-react';
import { getRoles, createRole, updateRole, deleteRole } from '../../api/rbacApi';
import { SYSTEM_MODULE_CAPABILITIES } from '../../utils/rbacCapabilities';
import { useAlert } from '../../context/AlertContext';
import { usePermissions } from '../../context/PermissionContext';

export default function RoleMaster() {
  const { showAlert, showConfirm } = useAlert();
  const { can, refreshPermissions } = usePermissions();

  const canCreateRole = can('ROLE_MASTER', 'create');
  const canEditRole = can('ROLE_MASTER', 'edit');
  const canDeleteRole = can('ROLE_MASTER', 'delete');

  const [roles, setRoles] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  // View mode: 'list' (Roles table) | 'create' (New Role + Permission Matrix) | 'edit' (Edit Role + Permission Matrix)
  const [viewMode, setViewMode] = useState('list');
  const [selectedRoleId, setSelectedRoleId] = useState(null);

  // List filters
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState('All');

  // Shared Create/Edit Role & Permissions form state
  const [roleName, setRoleName] = useState('');
  const [roleCode, setRoleCode] = useState('');
  const [description, setDescription] = useState('');
  const [status, setStatus] = useState('Active');
  const [isSystemRole, setIsSystemRole] = useState(false);
  const [codeManuallyEdited, setCodeManuallyEdited] = useState(false);
  const [permissionsMatrix, setPermissionsMatrix] = useState({});

  const fetchRolesData = async () => {
    try {
      setLoading(true);
      const res = await getRoles();
      if (res.success && res.roles) {
        setRoles(res.roles);
        return res.roles;
      }
      return [];
    } catch (err) {
      console.error('Failed to load roles:', err);
      showAlert({
        type: 'danger',
        title: 'Loading Error',
        message: err.response?.data?.message || 'Could not fetch roles from server.'
      });
      return [];
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchRolesData();
  }, []);

  // Filtered roles for the table view
  const filteredRoles = useMemo(() => {
    return roles.filter((role) => {
      const target = `${role.role_name || ''} ${role.role_code || ''} ${role.description || ''}`.toLowerCase();
      if (searchTerm && !target.includes(searchTerm.toLowerCase().trim())) {
        return false;
      }
      if (statusFilter !== 'All' && (role.status || 'Active') !== statusFilter) {
        return false;
      }
      return true;
    });
  }, [roles, searchTerm, statusFilter]);

  // Open Create Role view with Role Details + Permission Matrix
  const handleStartCreateRole = () => {
    setSelectedRoleId(null);
    setRoleName('');
    setRoleCode('');
    setDescription('');
    setStatus('Active');
    setIsSystemRole(false);
    setCodeManuallyEdited(false);

    const matrix = {};
    SYSTEM_MODULE_CAPABILITIES.forEach((mod) => {
      matrix[mod.key] = {
        can_view: false,
        can_create: false,
        can_edit: false,
        can_delete: false,
        can_approve: false
      };
    });
    setPermissionsMatrix(matrix);
    setViewMode('create');
  };

  // Open Edit Role & Permissions view
  const handleEditRole = (role) => {
    setSelectedRoleId(role.role_id);
    setRoleName(role.role_name || '');
    setRoleCode(role.role_code || '');
    setDescription(role.description || '');
    setStatus(role.status || 'Active');
    setIsSystemRole(Boolean(role.is_system_role));
    setCodeManuallyEdited(true);

    const matrix = {};
    SYSTEM_MODULE_CAPABILITIES.forEach((mod) => {
      const existing = (role.permissions || []).find((p) => p.module_key === mod.key);
      matrix[mod.key] = {
        can_view: existing ? Boolean(existing.can_view) : false,
        can_create: existing ? Boolean(existing.can_create) : false,
        can_edit: existing ? Boolean(existing.can_edit) : false,
        can_delete: existing ? Boolean(existing.can_delete) : false,
        can_approve: existing ? Boolean(existing.can_approve) : false
      };
    });
    setPermissionsMatrix(matrix);
    setViewMode('edit');
  };

  // Auto-format role code in Create mode unless manually edited
  const handleRoleNameChange = (value) => {
    setRoleName(value);
    if (viewMode === 'create' && !codeManuallyEdited) {
      const formatted = value
        .trim()
        .toUpperCase()
        .replace(/[^A-Z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '');
      setRoleCode(formatted ? (formatted.startsWith('ROLE_') ? formatted : `ROLE_${formatted}`) : '');
    }
  };

  // Toggle individual cell permission
  const handleTogglePermission = (moduleKey, action) => {
    setPermissionsMatrix((prev) => {
      const currentMod = prev[moduleKey] || {
        can_view: false,
        can_create: false,
        can_edit: false,
        can_delete: false,
        can_approve: false
      };
      const nextVal = !currentMod[action];

      let updatedMod = { ...currentMod, [action]: nextVal };
      if (action !== 'can_view' && nextVal === true) {
        updatedMod.can_view = true;
      }
      if (action === 'can_view' && nextVal === false) {
        updatedMod.can_create = false;
        updatedMod.can_edit = false;
        updatedMod.can_delete = false;
        updatedMod.can_approve = false;
      }

      return {
        ...prev,
        [moduleKey]: updatedMod
      };
    });
  };

  // Bulk toggle column
  const handleToggleColumn = (action) => {
    const capKey = action.replace('can_', '');
    const allChecked = SYSTEM_MODULE_CAPABILITIES
      .filter((m) => m.capabilities[capKey])
      .every((m) => permissionsMatrix[m.key]?.[action]);

    setPermissionsMatrix((prev) => {
      const next = { ...prev };
      SYSTEM_MODULE_CAPABILITIES.forEach((m) => {
        if (m.capabilities[capKey]) {
          next[m.key] = {
            ...(next[m.key] || {}),
            [action]: !allChecked
          };
          if (action !== 'can_view' && !allChecked) {
            next[m.key].can_view = true;
          }
          if (action === 'can_view' && allChecked) {
            next[m.key].can_create = false;
            next[m.key].can_edit = false;
            next[m.key].can_delete = false;
            next[m.key].can_approve = false;
          }
        }
      });
      return next;
    });
  };

  // Save Role (handles both Create and Edit)
  const handleSaveRole = async (e) => {
    if (e) e.preventDefault();

    if (!roleName.trim() || !roleCode.trim()) {
      showAlert({
        type: 'warning',
        title: 'Validation Error',
        message: 'Role Name and Role Code are required.'
      });
      return;
    }

    const permissionsPayload = SYSTEM_MODULE_CAPABILITIES.map((mod) => {
      const perms = permissionsMatrix[mod.key] || {};
      return {
        module_key: mod.key,
        module_name: mod.name,
        can_view: mod.capabilities.view ? Boolean(perms.can_view) : false,
        can_create: mod.capabilities.create ? Boolean(perms.can_create) : false,
        can_edit: mod.capabilities.edit ? Boolean(perms.can_edit) : false,
        can_delete: mod.capabilities.delete ? Boolean(perms.can_delete) : false,
        can_approve: mod.capabilities.approve ? Boolean(perms.can_approve) : false
      };
    });

    const payload = {
      role_name: roleName.trim(),
      role_code: roleCode.trim().toUpperCase(),
      description: description.trim(),
      status,
      permissions: permissionsPayload
    };

    try {
      setSaving(true);
      if (viewMode === 'create') {
        const res = await createRole(payload);
        if (res.success) {
          await showAlert({
            type: 'success',
            title: 'Role Created',
            message: res.message || `Role "${roleName}" and its permissions created successfully.`
          });
          await fetchRolesData();
          setViewMode('list');
        }
      } else {
        const res = await updateRole(selectedRoleId, payload);
        if (res.success) {
          await refreshPermissions();
          await showAlert({
            type: 'success',
            title: 'Role Updated',
            message: res.message || `Permissions and details for "${roleName}" saved successfully.`
          });
          await fetchRolesData();
          setViewMode('list');
        }
      }
    } catch (err) {
      console.error('Failed to save role:', err);
      showAlert({
        type: 'danger',
        title: 'Save Failed',
        message: err.response?.data?.message || 'Could not save role changes.'
      });
    } finally {
      setSaving(false);
    }
  };

  // Delete custom role
  const handleDeleteRole = async (role) => {
    if (!role || role.is_system_role) return;

    const confirmed = await showConfirm({
      type: 'delete',
      title: `Delete Role "${role.role_name}"?`,
      message: 'Are you sure you want to delete this custom role and all its configured permissions? This action cannot be undone.',
      confirmText: 'Delete Role',
      cancelText: 'Cancel'
    });

    if (!confirmed) return;

    try {
      const res = await deleteRole(role.role_id);
      if (res.success) {
        await showAlert({
          type: 'success',
          title: 'Role Deleted',
          message: res.message || 'Role deleted successfully.'
        });
        await fetchRolesData();
        if (viewMode === 'edit' && selectedRoleId === role.role_id) {
          setViewMode('list');
        }
      }
    } catch (err) {
      console.error('Failed to delete role:', err);
      showAlert({
        type: 'danger',
        title: 'Delete Failed',
        message: err.response?.data?.message || 'Could not delete role.'
      });
    }
  };

  const countEnabledModules = (role) => {
    if (!Array.isArray(role.permissions)) return 0;
    return role.permissions.filter((p) => p.can_view).length;
  };

  // ============================================================================
  // VIEW 1: ROLES TABLE LIST (Matching Users & Access UI)
  // ============================================================================
  if (viewMode === 'list') {
    return (
      <div className="w-full max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
        {/* Page Header matching Users & Access */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-slate-200">
          <div>
            <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2">
              <ShieldCheck className="w-6 h-6 text-teal-600" />
              <span>Role Master</span>
            </h1>
            <p className="text-xs text-slate-500 mt-1">
              Manage system roles, scope of responsibility, and module-level permission matrices.
            </p>
          </div>

          <div className="flex items-center gap-3">
            <button
              disabled={!canCreateRole}
              onClick={canCreateRole ? handleStartCreateRole : undefined}
              className={`px-4 py-2.5 font-bold text-xs rounded-xl transition flex items-center gap-2 ${
                !canCreateRole
                  ? 'bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed opacity-60'
                  : 'bg-blue-600 hover:bg-blue-700 text-white shadow-xs cursor-pointer'
              }`}
              title={!canCreateRole ? 'Disabled: requires Role Master (Create) permission' : 'Create Role'}
            >
              <Plus className="w-4 h-4" />
              <span>Create Role</span>
            </button>

            <button
              onClick={fetchRolesData}
              className="p-2.5 bg-white hover:bg-slate-100 text-slate-600 border border-slate-300 rounded-xl transition cursor-pointer"
              title="Refresh Roles"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {/* Search & Filter Bar matching Users & Access */}
        <div className="bg-white rounded-2xl border border-slate-200/90 p-4 shadow-2xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            <div className="relative lg:col-span-2">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search role name, code, or scope of responsibility"
                className="w-full pl-9 pr-8 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-600 transition"
              />
              {searchTerm && (
                <button
                  onClick={() => setSearchTerm('')}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="w-full px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium text-slate-700 focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-600 transition cursor-pointer"
              >
                <option value="All">Status: All</option>
                <option value="Active">Status: Active</option>
                <option value="Inactive">Status: Inactive</option>
              </select>
            </div>
          </div>
        </div>

        {/* Roles Table matching Users & Access */}
        <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="bg-slate-50/80 border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-600">
                  <th className="py-3.5 px-5">Role Name</th>
                  <th className="py-3.5 px-5">Role Code</th>
                  <th className="py-3.5 px-5">Scope of Responsibility</th>
                  <th className="py-3.5 px-5">Access Scope</th>
                  <th className="py-3.5 px-5">Users</th>
                  <th className="py-3.5 px-5">Status</th>
                  <th className="py-3.5 px-5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-slate-800 bg-white">
                {loading && roles.length === 0 ? (
                  <tr>
                    <td colSpan="7" className="py-12 text-center text-slate-400">
                      <div className="w-6 h-6 border-2 border-teal-600 border-t-transparent rounded-full animate-spin mx-auto mb-2"></div>
                      <span className="text-xs font-medium">Loading roles...</span>
                    </td>
                  </tr>
                ) : filteredRoles.length === 0 ? (
                  <tr>
                    <td colSpan="7" className="py-12 text-center text-slate-400">
                      <ShieldCheck className="w-8 h-8 text-slate-300 mx-auto mb-2" />
                      <p className="text-sm font-semibold text-slate-600">No roles match your filters</p>
                      <p className="text-xs text-slate-400 mt-1">Try clearing search terms or create a new role.</p>
                    </td>
                  </tr>
                ) : (
                  filteredRoles.map((role) => {
                    const enabledModules = countEnabledModules(role);
                    const isActive = (role.status || 'Active') === 'Active';

                    return (
                      <tr key={role.role_id} className="hover:bg-slate-50/70 transition-colors">
                        <td className="py-3.5 px-5">
                          <div className="flex items-center gap-2">
                            <span className="font-semibold text-slate-900">{role.role_name}</span>
                            {role.is_system_role && (
                              <span
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-200"
                                title="Core System Role"
                              >
                                <Lock className="w-2.5 h-2.5" /> System
                              </span>
                            )}
                          </div>
                        </td>

                        <td className="py-3.5 px-5">
                          <span className="inline-flex items-center px-2.5 py-0.5 rounded-lg font-mono text-xs font-semibold bg-slate-100 text-slate-700 border border-slate-200">
                            {role.role_code}
                          </span>
                        </td>

                        <td className="py-3.5 px-5 text-xs text-slate-600 max-w-md">
                          {role.description || <span className="text-slate-300 select-none">—</span>}
                        </td>

                        <td className="py-3.5 px-5 text-xs">
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg text-xs font-semibold bg-blue-50 text-blue-700 border border-blue-100">
                            {enabledModules} / {SYSTEM_MODULE_CAPABILITIES.length} modules
                          </span>
                        </td>

                        <td className="py-3.5 px-5 text-xs text-slate-600">
                          <div className="inline-flex items-center gap-1.5 font-semibold text-slate-700">
                            <Users className="w-3.5 h-3.5 text-slate-400" />
                            <span>{role.user_count || 0}</span>
                          </div>
                        </td>

                        <td className="py-3.5 px-5">
                          {isActive ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold text-teal-700 bg-teal-50 border border-teal-200/80">
                              <span className="w-1.5 h-1.5 rounded-full bg-teal-500"></span>
                              Active
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold text-slate-500 bg-slate-100 border border-slate-200">
                              <span className="w-1.5 h-1.5 rounded-full bg-slate-400"></span>
                              Inactive
                            </span>
                          )}
                        </td>

                        <td className="py-3.5 px-5 text-right">
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              disabled={!canEditRole}
                              onClick={canEditRole ? () => handleEditRole(role) : undefined}
                              className={`inline-flex items-center gap-1.5 px-3 py-1.5 border rounded-lg text-xs font-semibold transition ${
                                !canEditRole
                                  ? 'bg-slate-100 text-slate-400 border-slate-200 cursor-not-allowed opacity-60'
                                  : 'bg-slate-100 hover:bg-teal-50 text-slate-700 hover:text-teal-700 border-slate-200 hover:border-teal-200 cursor-pointer'
                              }`}
                              title={!canEditRole ? 'Disabled: requires Role Master (Edit) permission' : 'Edit Role & Permissions'}
                            >
                              <Edit2 className="w-3.5 h-3.5" />
                              <span>Edit Role</span>
                            </button>

                            {!role.is_system_role && (
                              <button
                                disabled={!canDeleteRole}
                                onClick={canDeleteRole ? () => handleDeleteRole(role) : undefined}
                                className={`p-1.5 rounded-lg transition ${
                                  !canDeleteRole
                                    ? 'text-slate-300 cursor-not-allowed opacity-50'
                                    : 'hover:bg-red-50 text-slate-400 hover:text-red-600 cursor-pointer'
                                }`}
                                title={!canDeleteRole ? 'Disabled: requires Role Master (Delete) permission' : 'Delete Custom Role'}
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    );
  }

  // ============================================================================
  // VIEW 2: CREATE / EDIT ROLE & PERMISSION MATRIX
  // ============================================================================
  const isCreate = viewMode === 'create';

  return (
    <div className="w-full max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
      {/* Top Breadcrumb & Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-slate-200">
        <div className="flex items-center gap-3">
          <button
            onClick={() => setViewMode('list')}
            className="p-2 bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 rounded-xl transition cursor-pointer"
            title="Back to Role Master Table"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <div>
            <div className="flex items-center gap-2">
              <button
                onClick={() => setViewMode('list')}
                className="text-xs font-semibold text-slate-500 hover:text-slate-800 cursor-pointer"
              >
                Role Master
              </button>
              <span className="text-slate-400">/</span>
              <span className="text-xs font-bold text-teal-700">
                {isCreate ? 'Create Role' : 'Edit Role & Permissions'}
              </span>
            </div>
            <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2 mt-1">
              <ShieldCheck className="w-6 h-6 text-teal-600" />
              <span>{isCreate ? 'New Role' : roleName}</span>
              {!isCreate && isSystemRole && (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 text-amber-800 border border-amber-200">
                  <Lock className="w-3 h-3" /> System Role
                </span>
              )}
            </h1>
          </div>
        </div>

        <button
          onClick={() => setViewMode('list')}
          className="px-4 py-2 bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 rounded-xl text-xs font-bold transition flex items-center gap-2 cursor-pointer self-start sm:self-auto"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Back to All Roles</span>
        </button>
      </div>

      {/* Main Role Details & Permission Matrix Form */}
      <form onSubmit={handleSaveRole} className="bg-white rounded-2xl border border-slate-200/90 shadow-xs p-6 md:p-8 space-y-8">
        {/* Role Details Section */}
        <div className="space-y-4">
          <div className="border-b border-slate-100 pb-3 flex items-center justify-between">
            <h2 className="text-sm font-bold uppercase tracking-wider text-slate-700">Role Details</h2>
            <div className="flex items-center gap-2 text-xs text-slate-500">
              <Info className="w-3.5 h-3.5 text-slate-400" />
              <span>
                {isCreate
                  ? 'Enter role identity, operational scope, and configure its module permissions below.'
                  : 'Update role identity, scope, and module access permissions below.'}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1.5">
                Role name <span className="text-red-500">*</span>
              </label>
              <input
                type="text"
                value={roleName}
                onChange={(e) => handleRoleNameChange(e.target.value)}
                placeholder="e.g. Cardiology Nurse"
                className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-sm font-medium text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-600 transition"
                required
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1.5">
                Role code <span className="text-red-500">*</span>
                {!isCreate && isSystemRole && (
                  <span className="ml-2 text-[10px] font-normal text-slate-400">(Locked)</span>
                )}
              </label>
              <input
                type="text"
                value={roleCode}
                onChange={(e) => {
                  setCodeManuallyEdited(true);
                  setRoleCode(e.target.value.toUpperCase().replace(/\s+/g, '_'));
                }}
                disabled={!isCreate && isSystemRole}
                placeholder="e.g. ROLE_CARDIOLOGY_NURSE"
                className={`w-full px-3.5 py-2.5 border rounded-xl text-sm font-mono font-medium transition ${
                  !isCreate && isSystemRole
                    ? 'bg-slate-100 text-slate-500 border-slate-200 cursor-not-allowed'
                    : 'bg-slate-50 border-slate-300 text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-600'
                }`}
                required
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1.5">Status</label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value)}
                disabled={!isCreate && isSystemRole && roleCode === 'ROLE_ADMIN'}
                className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-sm font-medium text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-600 transition cursor-pointer"
              >
                <option value="Active">Active</option>
                <option value="Inactive">Inactive</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">Scope of Responsibility</label>
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="What this role is for / Authorized departmental scope"
              className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-sm font-medium text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-600 transition"
            />
          </div>
        </div>

        {/* Permission Matrix Grid Section */}
        <div className="space-y-4 pt-2">
          <div className="border-b border-slate-100 pb-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-bold text-slate-900">Permission matrix</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Configure module-level permissions for this role. Click column headers to toggle all, or — indicates non-applicable.
              </p>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => handleToggleColumn('can_view')}
                className="px-3 py-1.5 text-[11px] font-bold bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg transition cursor-pointer"
              >
                Toggle All View
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 px-4 py-2.5 bg-slate-50 border border-slate-200/80 rounded-xl text-[11px] text-slate-600">
            <span><strong className="text-slate-800">View:</strong> Read dashboards, records & history</span>
            <span><strong className="text-slate-800">Create:</strong> Add records, drafts, uploads & outreach</span>
            <span><strong className="text-slate-800">Edit:</strong> Update forms, profiles & thresholds</span>
            <span><strong className="text-slate-800">Delete:</strong> Soft-delete / archive records</span>
            <span><strong className="text-slate-800">Dashboard:</strong> Access registry-specific analytics dashboard (HF / STEMI / NSTEMI / CABG)</span>
          </div>

          <div className="overflow-x-auto border border-slate-200 rounded-xl shadow-2xs">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="bg-slate-50/80 border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-600">
                  <th className="py-3.5 px-4 font-bold text-slate-700 w-2/5">Module</th>
                  <th
                    className="py-3.5 px-4 text-center cursor-pointer hover:bg-slate-100 transition"
                    onClick={() => handleToggleColumn('can_view')}
                    title="Click to toggle View for all modules"
                  >
                    View
                  </th>
                  <th
                    className="py-3.5 px-4 text-center cursor-pointer hover:bg-slate-100 transition"
                    onClick={() => handleToggleColumn('can_create')}
                    title="Click to toggle Create for all applicable modules"
                  >
                    Create
                  </th>
                  <th
                    className="py-3.5 px-4 text-center cursor-pointer hover:bg-slate-100 transition"
                    onClick={() => handleToggleColumn('can_edit')}
                    title="Click to toggle Edit for all applicable modules"
                  >
                    Edit
                  </th>
                  <th
                    className="py-3.5 px-4 text-center cursor-pointer hover:bg-slate-100 transition"
                    onClick={() => handleToggleColumn('can_delete')}
                    title="Click to toggle Delete for all applicable modules"
                  >
                    Delete
                  </th>
                  <th
                    className="py-3.5 px-4 text-center cursor-pointer hover:bg-slate-100 transition"
                    onClick={() => handleToggleColumn('can_approve')}
                    title="Click to toggle Dashboard for all applicable modules"
                  >
                    Dashboard
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-slate-800 bg-white">
                {SYSTEM_MODULE_CAPABILITIES.map((mod) => {
                  const mPerms = permissionsMatrix[mod.key] || {};
                  return (
                    <tr key={mod.key} className="hover:bg-slate-50/80 transition-colors">
                      <td className="py-3.5 px-4">
                        <div className="font-semibold text-slate-900">{mod.name}</div>
                        <div className="text-[11px] text-slate-400 font-normal">{mod.description}</div>
                      </td>

                      <td className="py-3.5 px-4 text-center">
                        {mod.capabilities.view ? (
                          <input
                            type="checkbox"
                            checked={Boolean(mPerms.can_view)}
                            onChange={() => handleTogglePermission(mod.key, 'can_view')}
                            className="w-4 h-4 text-teal-600 rounded border-slate-300 focus:ring-teal-500 cursor-pointer accent-teal-600"
                          />
                        ) : (
                          <span className="text-slate-300 font-medium select-none">—</span>
                        )}
                      </td>

                      <td className="py-3.5 px-4 text-center">
                        {mod.capabilities.create ? (
                          <input
                            type="checkbox"
                            checked={Boolean(mPerms.can_create)}
                            onChange={() => handleTogglePermission(mod.key, 'can_create')}
                            className="w-4 h-4 text-teal-600 rounded border-slate-300 focus:ring-teal-500 cursor-pointer accent-teal-600"
                          />
                        ) : (
                          <span className="text-slate-300 font-medium select-none">—</span>
                        )}
                      </td>

                      <td className="py-3.5 px-4 text-center">
                        {mod.capabilities.edit ? (
                          <input
                            type="checkbox"
                            checked={Boolean(mPerms.can_edit)}
                            onChange={() => handleTogglePermission(mod.key, 'can_edit')}
                            className="w-4 h-4 text-teal-600 rounded border-slate-300 focus:ring-teal-500 cursor-pointer accent-teal-600"
                          />
                        ) : (
                          <span className="text-slate-300 font-medium select-none">—</span>
                        )}
                      </td>

                      <td className="py-3.5 px-4 text-center">
                        {mod.capabilities.delete ? (
                          <input
                            type="checkbox"
                            checked={Boolean(mPerms.can_delete)}
                            onChange={() => handleTogglePermission(mod.key, 'can_delete')}
                            className="w-4 h-4 text-teal-600 rounded border-slate-300 focus:ring-teal-500 cursor-pointer accent-teal-600"
                          />
                        ) : (
                          <span className="text-slate-300 font-medium select-none">—</span>
                        )}
                      </td>

                      <td className="py-3.5 px-4 text-center">
                        {mod.capabilities.approve ? (
                          <input
                            type="checkbox"
                            checked={Boolean(mPerms.can_approve)}
                            onChange={() => handleTogglePermission(mod.key, 'can_approve')}
                            className="w-4 h-4 text-teal-600 rounded border-slate-300 focus:ring-teal-500 cursor-pointer accent-teal-600"
                          />
                        ) : (
                          <span className="text-slate-300 font-medium select-none">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* Bottom Action Buttons */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-4 border-t border-slate-100">
          <div className="flex items-center gap-3">
            <button
              type="submit"
              disabled={saving || (isCreate ? !canCreateRole : !canEditRole)}
              className="px-6 py-2.5 bg-blue-600 hover:bg-blue-700 disabled:bg-slate-200 disabled:text-slate-400 disabled:cursor-not-allowed text-white font-bold text-sm rounded-xl shadow-xs transition flex items-center gap-2 cursor-pointer"
            >
              {saving ? (
                <>
                  <RefreshCw className="w-4 h-4 animate-spin" />
                  <span>{isCreate ? 'Creating Role...' : 'Saving...'}</span>
                </>
              ) : (
                <span>{isCreate ? 'Save Role' : 'Update Role'}</span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setViewMode('list')}
              className="px-5 py-2.5 bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 font-semibold text-sm rounded-xl transition cursor-pointer"
            >
              Cancel
            </button>
          </div>

          {!isCreate && !isSystemRole && (
            <button
              type="button"
              disabled={!canDeleteRole}
              onClick={canDeleteRole ? () => {
                const curr = roles.find((r) => r.role_id === selectedRoleId);
                if (curr) handleDeleteRole(curr);
              } : undefined}
              className={`px-4 py-2 border text-xs font-bold rounded-xl transition flex items-center gap-1.5 ${
                !canDeleteRole
                  ? 'bg-slate-100 text-slate-400 border-slate-200 cursor-not-allowed opacity-60'
                  : 'bg-red-50 hover:bg-red-100 text-red-700 border-red-200 cursor-pointer'
              }`}
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Delete Custom Role</span>
            </button>
          )}
        </div>
      </form>
    </div>
  );
}
