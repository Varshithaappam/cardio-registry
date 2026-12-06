import { useState, useEffect, useMemo } from 'react';
import api from '../api/axiosInstance';

/**
 * Fetches active users assigned the PRIMARY_CONSULTANT role from backend RBAC.
 * Preserves currentValue if an existing record holds a historical consultant name.
 */
export function usePrimaryConsultants(currentValue = '') {
  const [consultants, setConsultants] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    const loadConsultants = async () => {
      try {
        const res = await api.get('/rbac/primary-consultants');
        if (!active) return;
        const list = Array.isArray(res.data?.consultants) ? res.data.consultants : [];
        const names = list
          .map((u) => String(u.full_name || u.name || u.username || '').trim())
          .filter(Boolean);
        setConsultants(Array.from(new Set(names)));
      } catch (err) {
        console.warn('Failed to fetch primary consultants:', err.message);
      } finally {
        if (active) setLoading(false);
      }
    };
    loadConsultants();
    return () => { active = false; };
  }, []);

  const options = useMemo(() => {
    const cur = currentValue ? String(currentValue).trim() : '';
    if (cur && !consultants.includes(cur)) {
      return [...consultants, cur];
    }
    return consultants;
  }, [consultants, currentValue]);

  return { consultants: options, loading };
}

export default usePrimaryConsultants;
