import React, { useState, useEffect, useMemo } from 'react';
import { 
  Users, 
  UserPlus, 
  Search, 
  Edit2, 
  Key, 
  UserCheck, 
  UserX, 
  RefreshCw, 
  X,
  Eye,
  EyeOff,
  CheckCircle2,
  Circle
} from 'lucide-react';
import { 
  getUsers, 
  getRoles, 
  createUser, 
  updateUser, 
  resetUserPassword, 
  toggleUserStatus 
} from '../../api/rbacApi';
import { useAlert } from '../../context/AlertContext';
import { usePermissions } from '../../context/PermissionContext';
import { PASSWORD_RULES, validatePasswordStrength } from '../../utils/passwordValidator';

function PasswordRequirementsChecklist({ password }) {
  const { checks } = validatePasswordStrength(password || '');
  return (
    <div className="mt-2 p-2.5 bg-slate-50 border border-slate-200 rounded-xl space-y-1">
      <p className="text-[11px] font-bold text-slate-600 uppercase tracking-wide">Password Rules</p>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1">
        {PASSWORD_RULES.map((rule) => {
          const passed = Boolean(checks[rule.key]);
          return (
            <div
              key={rule.key}
              className={`flex items-center gap-1.5 text-[11px] font-medium ${
                passed ? 'text-teal-700' : 'text-slate-500'
              }`}
            >
              {passed ? (
                <CheckCircle2 className="w-3.5 h-3.5 text-teal-600 shrink-0" />
              ) : (
                <Circle className="w-3.5 h-3.5 text-slate-300 shrink-0" />
              )}
              <span>{rule.label}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export default function UsersAndAccess() {
  const { showAlert, showConfirm } = useAlert();
  const { can } = usePermissions();

  const canCreateUser = can('USERS_ACCESS', 'create');
  const canEditUser = can('USERS_ACCESS', 'edit');
  const canToggleUser = can('USERS_ACCESS', 'delete') || can('USERS_ACCESS', 'edit');

  const [users, setUsers] = useState([]);
  const [roles, setRoles] = useState([]);
  const [loading, setLoading] = useState(true);

  // Filters state
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState('All');
  const [roleFilter, setRoleFilter] = useState('All');

  // Modals state
  const [showAddModal, setShowAddModal] = useState(false);
  const [showEditModal, setShowEditModal] = useState(false);
  const [showResetModal, setShowResetModal] = useState(false);
  const [selectedUser, setSelectedUser] = useState(null);

  // Form states for modals
  const [addForm, setAddForm] = useState({
    full_name: '',
    email: '',
    username: '',
    role_id: '',
    password: ''
  });

  const [editForm, setEditForm] = useState({
    full_name: '',
    email: '',
    username: '',
    role_id: '',
    is_active: true
  });

  const [resetPasswordForm, setResetPasswordForm] = useState({
    new_password: '',
    confirm_password: ''
  });

  const [actionLoading, setActionLoading] = useState(false);
  const [autofillGuard, setAutofillGuard] = useState(false);
  const [showAddPassword, setShowAddPassword] = useState(false);
  const [showResetNewPassword, setShowResetNewPassword] = useState(false);
  const [showResetConfirmPassword, setShowResetConfirmPassword] = useState(false);

  useEffect(() => {
    if (showAddModal || showResetModal) {
      setAutofillGuard(true);
      const timer = setTimeout(() => setAutofillGuard(false), 180);
      return () => clearTimeout(timer);
    }
    setAutofillGuard(false);
  }, [showAddModal, showResetModal]);

  // Load users and roles from backend
  const loadData = async () => {
    try {
      setLoading(true);
      const [usersRes, rolesRes] = await Promise.all([getUsers(), getRoles()]);
      if (usersRes.success) {
        setUsers(usersRes.users || []);
      }
      if (rolesRes.success) {
        setRoles(rolesRes.roles || []);
      }
    } catch (err) {
      console.error('Failed to load Users & Access data:', err);
      showAlert({
        type: 'danger',
        title: 'Network Error',
        message: err.response?.data?.message || 'Could not load users and roles.'
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  // Filtered users
  const filteredUsers = useMemo(() => {
    return users.filter(user => {
      // Search matches name, username, email
      const searchTarget = `${user.full_name || ''} ${user.username || ''} ${user.email || ''}`.toLowerCase();
      if (searchTerm && !searchTarget.includes(searchTerm.toLowerCase().trim())) {
        return false;
      }

      // Status filter
      if (statusFilter === 'Active' && !user.is_active) return false;
      if (statusFilter === 'Inactive' && user.is_active) return false;

      // Role filter
      if (roleFilter !== 'All') {
        const roleIdNum = Number(roleFilter);
        if (user.role_id !== roleIdNum) return false;
      }

      return true;
    });
  }, [users, searchTerm, statusFilter, roleFilter]);

  // Open Edit User modal
  const handleOpenEdit = (user) => {
    setSelectedUser(user);
    setEditForm({
      full_name: user.full_name || user.username || '',
      email: user.email || '',
      username: user.username || '',
      role_id: user.role_id || (roles[0]?.role_id || ''),
      is_active: Boolean(user.is_active)
    });
    setShowEditModal(true);
  };

  // Open Reset Password modal
  const handleOpenReset = (user) => {
    setSelectedUser(user);
    setResetPasswordForm({ new_password: '', confirm_password: '' });
    setShowResetNewPassword(false);
    setShowResetConfirmPassword(false);
    setShowResetModal(true);
  };

  // Toggle user status (Active / Inactive)
  const handleToggleStatus = async (user) => {
    const nextStatus = !user.is_active;
    const actionText = nextStatus ? 'activate' : 'deactivate';

    const confirmed = await showConfirm({
      type: nextStatus ? 'info' : 'delete',
      title: `${nextStatus ? 'Activate' : 'Deactivate'} User?`,
      message: `Are you sure you want to ${actionText} "${user.full_name || user.username}"? ${
        !nextStatus ? 'They will no longer be able to log in to the registry.' : 'They will regain access to log in.'
      }`,
      confirmText: nextStatus ? 'Activate User' : 'Deactivate User',
      cancelText: 'Cancel'
    });

    if (!confirmed) return;

    try {
      const res = await toggleUserStatus(user.user_id, nextStatus);
      if (res.success) {
        showAlert({
          type: 'success',
          title: 'Status Updated',
          message: res.message || `User account ${actionText}d successfully.`
        });
        await loadData();
      }
    } catch (err) {
      console.error('Failed to update user status:', err);
      showAlert({
        type: 'danger',
        title: 'Action Failed',
        message: err.response?.data?.message || 'Could not update user status.'
      });
    }
  };

  // Submit Add User
  const handleSubmitAdd = async (e) => {
    e.preventDefault();
    if (!addForm.full_name.trim() || !addForm.email.trim() || !addForm.username.trim() || !addForm.role_id || !addForm.password) {
      showAlert({ type: 'warning', title: 'Missing Fields', message: 'Please fill in all required fields including Username.' });
      return;
    }

    const passwordCheck = validatePasswordStrength(addForm.password);
    if (!passwordCheck.isValid) {
      showAlert({ type: 'warning', title: 'Invalid Password', message: passwordCheck.message });
      return;
    }

    try {
      setActionLoading(true);
      const res = await createUser({
        full_name: addForm.full_name.trim(),
        email: addForm.email.trim(),
        username: addForm.username.trim(),
        role_id: Number(addForm.role_id),
        password: addForm.password
      });

      if (res.success) {
        await showAlert({
          type: 'success',
          title: 'User Created',
          message: res.message || `User "${addForm.full_name}" added successfully.`
        });
        setShowAddModal(false);
        setAddForm({
          full_name: '',
          email: '',
          username: '',
          role_id: '',
          password: ''
        });
        await loadData();
      }
    } catch (err) {
      console.error('Failed to create user:', err);
      showAlert({
        type: 'danger',
        title: 'Creation Failed',
        message: err.response?.data?.message || 'Failed to create user account.'
      });
    } finally {
      setActionLoading(false);
    }
  };

  // Submit Edit User
  const handleSubmitEdit = async (e) => {
    e.preventDefault();
    if (!selectedUser) return;
    if (!editForm.full_name.trim() || !editForm.email.trim() || !editForm.username.trim() || !editForm.role_id) {
      showAlert({ type: 'warning', title: 'Missing Fields', message: 'Full Name, Login ID (Email), Username, and Role are required.' });
      return;
    }

    try {
      setActionLoading(true);
      const res = await updateUser(selectedUser.user_id, {
        full_name: editForm.full_name.trim(),
        email: editForm.email.trim(),
        username: editForm.username.trim(),
        role_id: Number(editForm.role_id),
        is_active: editForm.is_active
      });

      if (res.success) {
        await showAlert({
          type: 'success',
          title: 'User Updated',
          message: res.message || 'User account updated successfully.'
        });
        setShowEditModal(false);
        await loadData();
      }
    } catch (err) {
      console.error('Failed to update user:', err);
      showAlert({
        type: 'danger',
        title: 'Update Failed',
        message: err.response?.data?.message || 'Failed to update user.'
      });
    } finally {
      setActionLoading(false);
    }
  };

  // Submit Password Reset
  const handleSubmitReset = async (e) => {
    e.preventDefault();
    if (!selectedUser) return;

    const passwordCheck = validatePasswordStrength(resetPasswordForm.new_password);
    if (!passwordCheck.isValid) {
      showAlert({ type: 'warning', title: 'Invalid Password', message: passwordCheck.message });
      return;
    }

    if (resetPasswordForm.new_password !== resetPasswordForm.confirm_password) {
      showAlert({ type: 'warning', title: 'Mismatch', message: 'Passwords do not match.' });
      return;
    }

    try {
      setActionLoading(true);
      const res = await resetUserPassword(selectedUser.user_id, resetPasswordForm.new_password);
      if (res.success) {
        await showAlert({
          type: 'success',
          title: 'Password Reset',
          message: res.message || 'Password has been reset successfully.'
        });
        setShowResetModal(false);
      }
    } catch (err) {
      console.error('Failed to reset password:', err);
      showAlert({
        type: 'danger',
        title: 'Reset Failed',
        message: err.response?.data?.message || 'Failed to reset password.'
      });
    } finally {
      setActionLoading(false);
    }
  };

  return (
    <div className="w-full max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
      
      {/* Page Header matching Reference Image 4 */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-slate-200">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2">
            <Users className="w-6 h-6 text-teal-600" />
            <span>Users & Access</span>
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Manage system user accounts, roles, and access levels.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <button
            disabled={!canCreateUser}
            onClick={canCreateUser ? () => {
              setAddForm({
                full_name: '',
                email: '',
                username: '',
                role_id: '',
                password: ''
              });
              setShowAddPassword(false);
              setShowAddModal(true);
            } : undefined}
            className={`px-4 py-2.5 font-bold text-xs rounded-xl transition flex items-center gap-2 ${
              !canCreateUser
                ? 'bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed opacity-60'
                : 'bg-blue-600 hover:bg-blue-700 text-white shadow-xs cursor-pointer'
            }`}
            title={!canCreateUser ? 'Disabled: requires Users & Access (Create) permission' : 'Add New User'}
          >
            <UserPlus className="w-4 h-4" />
            <span>+ Add User</span>
          </button>

          <button
            onClick={loadData}
            className="p-2.5 bg-white hover:bg-slate-100 text-slate-600 border border-slate-300 rounded-xl transition"
            title="Refresh Users"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Filter and Search Bar */}
      <div className="bg-white rounded-2xl border border-slate-200/90 p-4 shadow-2xs">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          
          {/* Search Input */}
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search name or email"
              className="w-full pl-9 pr-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-600 transition"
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

          {/* Status Dropdown */}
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

          {/* Role Dropdown */}
          <div>
            <select
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value)}
              className="w-full px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium text-slate-700 focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-600 transition cursor-pointer"
            >
              <option value="All">All roles</option>
              {roles.map(r => (
                <option key={r.role_id} value={r.role_id}>{r.role_name}</option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* Users Table */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="bg-slate-50/80 border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-600">
                <th className="py-3.5 px-5">Name</th>
                <th className="py-3.5 px-5">Login ID (Email)</th>
                <th className="py-3.5 px-5">Role</th>
                <th className="py-3.5 px-5">Status</th>
                <th className="py-3.5 px-5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-slate-800 bg-white">
              {loading && users.length === 0 ? (
                <tr>
                  <td colSpan="5" className="py-12 text-center text-slate-400">
                    <div className="w-6 h-6 border-2 border-teal-600 border-t-transparent rounded-full animate-spin mx-auto mb-2"></div>
                    <span className="text-xs font-medium">Loading user accounts...</span>
                  </td>
                </tr>
              ) : filteredUsers.length === 0 ? (
                <tr>
                  <td colSpan="5" className="py-12 text-center text-slate-400">
                    <Users className="w-8 h-8 text-slate-300 mx-auto mb-2" />
                    <p className="text-sm font-semibold text-slate-600">No users match your filters</p>
                    <p className="text-xs text-slate-400 mt-1">Try clearing filters or search queries.</p>
                  </td>
                </tr>
              ) : (
                filteredUsers.map((user) => (
                  <tr key={user.user_id} className="hover:bg-slate-50/70 transition-colors">
                    {/* Full Name */}
                    <td className="py-3.5 px-5">
                      <div className="font-semibold text-slate-900 flex items-center gap-2">
                        <span>{user.full_name || user.username}</span>
                      </div>
                    </td>

                    {/* Login ID / Email */}
                    <td className="py-3.5 px-5 font-mono text-xs text-slate-600">
                      {user.email || user.username}
                    </td>

                    {/* Role */}
                    <td className="py-3.5 px-5">
                      <span className="inline-flex items-center px-2.5 py-0.5 rounded-lg text-xs font-semibold bg-slate-100 text-slate-700 border border-slate-200">
                        {user.role_name || user.display_role || 'Unassigned'}
                      </span>
                    </td>

                    {/* Status */}
                    <td className="py-3.5 px-5">
                      {user.is_active ? (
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

                    {/* Actions: Edit, Password Reset, Status Toggle */}
                    <td className="py-3.5 px-5 text-right">
                      <div className="flex items-center justify-end gap-1.5">
                        {/* Edit Button */}
                        <button
                          disabled={!canEditUser}
                          onClick={canEditUser ? () => handleOpenEdit(user) : undefined}
                          className={`p-1.5 rounded-lg transition ${
                            !canEditUser
                              ? 'text-slate-300 cursor-not-allowed opacity-50'
                              : 'hover:bg-slate-100 text-slate-500 hover:text-slate-800 cursor-pointer'
                          }`}
                          title={!canEditUser ? 'Disabled: requires Users & Access (Edit) permission' : 'Edit User Details'}
                        >
                          <Edit2 className="w-4 h-4" />
                        </button>

                        {/* Reset Password Button */}
                        <button
                          disabled={!canEditUser}
                          onClick={canEditUser ? () => handleOpenReset(user) : undefined}
                          className={`p-1.5 rounded-lg transition ${
                            !canEditUser
                              ? 'text-slate-300 cursor-not-allowed opacity-50'
                              : 'hover:bg-amber-50 text-slate-500 hover:text-amber-600 cursor-pointer'
                          }`}
                          title={!canEditUser ? 'Disabled: requires Users & Access (Edit) permission' : 'Reset User Password'}
                        >
                          <Key className="w-4 h-4" />
                        </button>

                        {/* Status Toggle Button */}
                        <button
                          disabled={!canToggleUser}
                          onClick={canToggleUser ? () => handleToggleStatus(user) : undefined}
                          className={`p-1.5 rounded-lg transition ${
                            !canToggleUser
                              ? 'text-slate-300 cursor-not-allowed opacity-50'
                              : user.is_active
                              ? 'hover:bg-red-50 text-slate-500 hover:text-red-600 cursor-pointer'
                              : 'hover:bg-teal-50 text-slate-500 hover:text-teal-600 cursor-pointer'
                          }`}
                          title={!canToggleUser ? 'Disabled: requires Users & Access (Delete/Edit) permission' : user.is_active ? 'Deactivate User' : 'Activate User'}
                        >
                          {user.is_active ? <UserX className="w-4 h-4" /> : <UserCheck className="w-4 h-4" />}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Modal: Add User */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 shadow-xl border border-slate-200 space-y-5 animate-in fade-in duration-150">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <div className="p-2 bg-blue-50 text-blue-600 rounded-xl">
                  <UserPlus className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-bold text-slate-900 text-base">Add New User</h3>
                  <p className="text-xs text-slate-500">Create system credentials and assign operational role.</p>
                </div>
              </div>
              <button onClick={() => setShowAddModal(false)} className="p-1 text-slate-400 hover:text-slate-600 rounded-lg">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSubmitAdd} autoComplete="off" className="space-y-4 text-xs font-bold text-slate-700">
              <div>
                <label className="block mb-1.5">Full Name <span className="text-red-500">*</span></label>
                <input
                  type="text"
                  name="create_user_fullname"
                  autoComplete="off"
                  readOnly={autofillGuard}
                  onFocus={() => setAutofillGuard(false)}
                  required
                  value={addForm.full_name}
                  onChange={(e) => setAddForm({ ...addForm, full_name: e.target.value })}
                  placeholder="e.g. Dr. Rajesh Sharma"
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-sm font-medium focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-600"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block mb-1.5">Login ID / Email <span className="text-red-500">*</span></label>
                  <input
                    type="email"
                    name="create_user_email"
                    autoComplete="off"
                    readOnly={autofillGuard}
                    onFocus={() => setAutofillGuard(false)}
                    required
                    value={addForm.email}
                    onChange={(e) => setAddForm({ ...addForm, email: e.target.value })}
                    placeholder="doctor@hospital.com"
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-sm font-medium focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-600"
                  />
                </div>
                <div>
                  <label className="block mb-1.5">Username <span className="text-red-500">*</span></label>
                  <input
                    type="text"
                    name="create_user_handle"
                    autoComplete="off"
                    readOnly={autofillGuard}
                    onFocus={() => setAutofillGuard(false)}
                    required
                    value={addForm.username}
                    onChange={(e) => setAddForm({ ...addForm, username: e.target.value })}
                    placeholder="e.g. dr_rajesh"
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-sm font-medium focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-600"
                  />
                </div>
              </div>

              <div>
                <label className="block mb-1.5">Role <span className="text-red-500">*</span></label>
                <select
                  name="create_user_role"
                  required
                  value={addForm.role_id}
                  onChange={(e) => setAddForm({ ...addForm, role_id: e.target.value })}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-sm font-medium focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-600 cursor-pointer"
                >
                  <option value="">Select a role</option>
                  {roles.map(r => (
                    <option key={r.role_id} value={r.role_id}>{r.role_name}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block mb-1.5">Initial Password <span className="text-red-500">*</span></label>
                <div className="relative">
                  <input
                    type={showAddPassword ? 'text' : 'password'}
                    name="create_user_secret"
                    autoComplete="new-password"
                    readOnly={autofillGuard}
                    onFocus={() => setAutofillGuard(false)}
                    required
                    minLength={8}
                    value={addForm.password}
                    onChange={(e) => setAddForm({ ...addForm, password: e.target.value })}
                    placeholder="Min 8 chars, upper, lower, number & symbol"
                    className="w-full pl-3 pr-10 py-2 bg-slate-50 border border-slate-300 rounded-xl text-sm font-medium focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-600"
                  />
                  <button
                    type="button"
                    onClick={() => setShowAddPassword((prev) => !prev)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                    tabIndex={-1}
                    aria-label={showAddPassword ? 'Hide password' : 'Show password'}
                  >
                    {showAddPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                <PasswordRequirementsChecklist password={addForm.password} />
              </div>

              <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="px-4 py-2 bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 rounded-xl transition cursor-pointer font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={actionLoading}
                  className="px-5 py-2 bg-blue-600 hover:bg-blue-700 disabled:bg-blue-400 text-white rounded-xl font-bold transition cursor-pointer"
                >
                  {actionLoading ? 'Creating...' : 'Create User'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Edit User */}
      {showEditModal && selectedUser && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 shadow-xl border border-slate-200 space-y-5 animate-in fade-in duration-150">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <div className="p-2 bg-slate-100 text-slate-700 rounded-xl">
                  <Edit2 className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-bold text-slate-900 text-base">Edit User Account</h3>
                  <p className="text-xs text-slate-500">Update account details and role assignment.</p>
                </div>
              </div>
              <button onClick={() => setShowEditModal(false)} className="p-1 text-slate-400 hover:text-slate-600 rounded-lg">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSubmitEdit} className="space-y-4 text-xs font-bold text-slate-700">
              <div>
                <label className="block mb-1.5">Full Name <span className="text-red-500">*</span></label>
                <input
                  type="text"
                  required
                  value={editForm.full_name}
                  onChange={(e) => setEditForm({ ...editForm, full_name: e.target.value })}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-sm font-medium focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-600"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block mb-1.5">Login ID (Email) <span className="text-red-500">*</span></label>
                  <input
                    type="email"
                    required
                    value={editForm.email}
                    onChange={(e) => setEditForm({ ...editForm, email: e.target.value })}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-sm font-medium focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-600"
                  />
                </div>
                <div>
                  <label className="block mb-1.5">Username <span className="text-red-500">*</span></label>
                  <input
                    type="text"
                    required
                    value={editForm.username}
                    onChange={(e) => setEditForm({ ...editForm, username: e.target.value })}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-sm font-medium focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-600"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block mb-1.5">Role <span className="text-red-500">*</span></label>
                  <select
                    required
                    value={editForm.role_id}
                    onChange={(e) => setEditForm({ ...editForm, role_id: e.target.value })}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-sm font-medium focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-600 cursor-pointer"
                  >
                    {roles.map(r => (
                      <option key={r.role_id} value={r.role_id}>{r.role_name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block mb-1.5">Account Status</label>
                  <select
                    value={editForm.is_active ? 'Active' : 'Inactive'}
                    onChange={(e) => setEditForm({ ...editForm, is_active: e.target.value === 'Active' })}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-sm font-medium focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-600 cursor-pointer"
                  >
                    <option value="Active">Active</option>
                    <option value="Inactive">Inactive</option>
                  </select>
                </div>
              </div>

              <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowEditModal(false)}
                  className="px-4 py-2 bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 rounded-xl transition cursor-pointer font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={actionLoading}
                  className="px-5 py-2 bg-blue-600 hover:bg-blue-700 disabled:bg-blue-400 text-white rounded-xl font-bold transition cursor-pointer"
                >
                  {actionLoading ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Reset Password */}
      {showResetModal && selectedUser && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-xl border border-slate-200 space-y-5 animate-in fade-in duration-150">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <div className="p-2 bg-amber-50 text-amber-600 rounded-xl">
                  <Key className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-bold text-slate-900 text-base">Reset Password</h3>
                  <p className="text-xs text-slate-500">For {selectedUser.full_name || selectedUser.username}</p>
                </div>
              </div>
              <button onClick={() => setShowResetModal(false)} className="p-1 text-slate-400 hover:text-slate-600 rounded-lg">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSubmitReset} autoComplete="off" className="space-y-4 text-xs font-bold text-slate-700">
              <div>
                <label className="block mb-1.5">New Password <span className="text-red-500">*</span></label>
                <div className="relative">
                  <input
                    type={showResetNewPassword ? 'text' : 'password'}
                    name="reset_new_secret"
                    autoComplete="new-password"
                    readOnly={autofillGuard}
                    onFocus={() => setAutofillGuard(false)}
                    required
                    minLength={8}
                    value={resetPasswordForm.new_password}
                    onChange={(e) => setResetPasswordForm({ ...resetPasswordForm, new_password: e.target.value })}
                    placeholder="Min 8 chars, upper, lower, number & symbol"
                    className="w-full pl-3 pr-10 py-2 bg-slate-50 border border-slate-300 rounded-xl text-sm font-medium focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-600"
                  />
                  <button
                    type="button"
                    onClick={() => setShowResetNewPassword((prev) => !prev)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                    tabIndex={-1}
                    aria-label={showResetNewPassword ? 'Hide password' : 'Show password'}
                  >
                    {showResetNewPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                <PasswordRequirementsChecklist password={resetPasswordForm.new_password} />
              </div>

              <div>
                <label className="block mb-1.5">Confirm Password <span className="text-red-500">*</span></label>
                <div className="relative">
                  <input
                    type={showResetConfirmPassword ? 'text' : 'password'}
                    name="reset_confirm_secret"
                    autoComplete="new-password"
                    readOnly={autofillGuard}
                    onFocus={() => setAutofillGuard(false)}
                    required
                    value={resetPasswordForm.confirm_password}
                    onChange={(e) => setResetPasswordForm({ ...resetPasswordForm, confirm_password: e.target.value })}
                    placeholder="Confirm new password"
                    className="w-full pl-3 pr-10 py-2 bg-slate-50 border border-slate-300 rounded-xl text-sm font-medium focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-600"
                  />
                  <button
                    type="button"
                    onClick={() => setShowResetConfirmPassword((prev) => !prev)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                    tabIndex={-1}
                    aria-label={showResetConfirmPassword ? 'Hide confirm password' : 'Show confirm password'}
                  >
                    {showResetConfirmPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowResetModal(false)}
                  className="px-4 py-2 bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 rounded-xl transition cursor-pointer font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={actionLoading}
                  className="px-5 py-2 bg-amber-600 hover:bg-amber-700 disabled:bg-amber-400 text-white rounded-xl font-bold transition cursor-pointer"
                >
                  {actionLoading ? 'Resetting...' : 'Reset Password'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
