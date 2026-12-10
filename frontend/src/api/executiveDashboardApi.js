import api from './axiosInstance';

/**
 * Fetch dedicated executive dashboard metrics computed directly from database
 */
export async function fetchExecutiveDashboardMetrics() {
  try {
    const res = await api.get('/executive-dashboard/metrics');
    if (res.data && res.data.success) {
      return res.data;
    }
  } catch (err) {
    console.error('Could not fetch executive dashboard metrics from backend API:', err.message);
  }
  return null;
}

/**
 * Fetch patient-centric follow-up outreach tasks (including full visit_schedule) for Section 7 analytics
 */
export async function fetchExecutiveFollowupTasks() {
  try {
    const res = await api.get('/nurse-dashboard/tasks');
    if (res.data && res.data.success && Array.isArray(res.data.data)) {
      return res.data.data;
    }
  } catch (err) {
    console.warn('Could not fetch follow-up tasks for executive dashboard:', err?.response?.status || err.message);
  }
  return [];
}
