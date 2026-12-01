import api from './axiosInstance';

export const getRoles = async () => {
  const response = await api.get('/rbac/roles');
  return response.data;
};

export const getRoleById = async (id) => {
  const response = await api.get(`/rbac/roles/${id}`);
  return response.data;
};

export const createRole = async (roleData) => {
  const response = await api.post('/rbac/roles', roleData);
  return response.data;
};

export const updateRole = async (id, roleData) => {
  const response = await api.put(`/rbac/roles/${id}`, roleData);
  return response.data;
};

export const deleteRole = async (id) => {
  const response = await api.delete(`/rbac/roles/${id}`);
  return response.data;
};

export const getUsers = async () => {
  const response = await api.get('/rbac/users');
  return response.data;
};

export const createUser = async (userData) => {
  const response = await api.post('/rbac/users', userData);
  return response.data;
};

export const updateUser = async (id, userData) => {
  const response = await api.put(`/rbac/users/${id}`, userData);
  return response.data;
};

export const resetUserPassword = async (id, new_password) => {
  const response = await api.put(`/rbac/users/${id}/reset-password`, { new_password });
  return response.data;
};

export const toggleUserStatus = async (id, is_active) => {
  const response = await api.patch(`/rbac/users/${id}/status`, { is_active });
  return response.data;
};

export const getMyPermissions = async () => {
  const response = await api.get('/rbac/my-permissions');
  return response.data;
};
