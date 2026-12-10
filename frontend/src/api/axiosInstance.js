import axios from 'axios';
import { getFriendlyErrorMessage } from '../utils/errorMapper';

const api = axios.create({
  baseURL:
    import.meta.env.VITE_API_BASE_URL ||
    'http://localhost:5000/api',
  headers: {
    'Content-Type': 'application/json',
  },
  timeout: 30000,
});

// Attach token and authenticated user headers to outgoing requests
api.interceptors.request.use(
  (config) => {
    // Explicitly exclude authentication endpoints from carrying old/stale credentials or tokens
    const isAuthRequest = config.url && (config.url.includes('/auth/login') || config.url.includes('/auth/register'));
    if (isAuthRequest) {
      if (config.headers) {
        delete config.headers.Authorization;
        delete config.headers['Authorization'];
      }
      return config;
    }

    const token = sessionStorage.getItem('token') || localStorage.getItem('token');

    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }

    return config;
  },
  (error) => Promise.reject(error)
);

// Redirect to login when authentication is invalid & sanitize raw backend error messages
api.interceptors.response.use(
  (response) => response,
  (error) => {
    const status = error.response?.status;
    const isLoginRequest = Boolean(error.config?.url && error.config.url.includes('/auth/login'));
    const isRbacForbidden = status === 403 && error.response?.data?.error === 'FORBIDDEN';

    if (!isLoginRequest && !isRbacForbidden && (status === 401 || status === 403)) {
      sessionStorage.removeItem('token');
      sessionStorage.removeItem('user');
      sessionStorage.clear();
      localStorage.removeItem('token');
      localStorage.removeItem('user');

      if (window.location.pathname !== '/login') {
        window.location.href = '/login';
      }
    }

    // Attach user-friendly error mapping to error object and sanitize data.message (preserve raw login errors)
    if (!isLoginRequest) {
      const friendly = getFriendlyErrorMessage(error);
      error.friendlyError = friendly;
      if (error.response?.data) {
        error.response.data.message = friendly.message;
        error.response.data.title = friendly.title;
      }
    }

    return Promise.reject(error);
  }
);

export default api;