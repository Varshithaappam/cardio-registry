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

/**
 * Generate deterministic + Qwen 1.5B dashboard briefing
 */
export async function fetchDashboardBriefing({ dashboardType = 'Clinical Intelligence Dashboard', filters = {} } = {}) {
  const res = await api.post('/executive-dashboard/briefing', { dashboardType, filters });
  if (res.data && res.data.success) {
    return res.data;
  }
  throw new Error(res.data?.message || 'Failed to generate dashboard briefing.');
}

/**
 * Fetch offline Qwen 2.5 ONNX Executive AI Summary (strictly aggregate & PII-redacted)
 */
export async function fetchExecutiveAiSummary(forceRefresh = false) {
  try {
    const res = await api.get('/ai/executive-summary', {
      params: forceRefresh ? { refresh: 'true' } : undefined,
      timeout: 180000
    });
    if (res.data && res.data.success) {
      return res.data;
    }
    throw new Error(res.data?.message || 'Failed to generate AI executive summary.');
  } catch (err) {
    if (err?.code === 'ECONNABORTED') {
      throw new Error('Local Qwen 2.5 inference timed out on CPU. Click Retry to generate again.');
    }
    const rawMsg = err?.response?.data?.message || err?.message || '';
    const isGenericSaveError = /unable to save changes/i.test(rawMsg);
    const status = err?.response?.status;
    if (isGenericSaveError || !rawMsg) {
      throw new Error(
        status && status >= 500
          ? 'Offline AI summary service is temporarily unavailable. Please verify backend connectivity and click Retry.'
          : 'Unable to reach the offline AI summary service. Please check your connection and click Retry.'
      );
    }
    throw new Error(rawMsg);
  }
}
