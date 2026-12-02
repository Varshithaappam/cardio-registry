import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Calendar, Loader2, ArrowUpRight, Trash2, Play, RotateCcw } from 'lucide-react';
import api from '../../api/axios';
import { formatDateForDisplay, formatDateTimeForDisplay } from '../utils/dateUtils';

import { useAlert } from '../context/AlertContext';
import { usePermissions } from '../context/PermissionContext';

export default function NSTEMIHistoryList({ regPatientId, patientName, onEditEventClick, isReadOnly = false }) {
  const navigate = useNavigate();
  const { showAlert, showConfirm } = useAlert();
  const { can } = usePermissions();
  const [history, setHistory] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const canEdit = can('NSTEMI_REGISTRY', 'edit') && !isReadOnly;
  const canDelete = can('NSTEMI_REGISTRY', 'delete') && !isReadOnly;

  const fetchHistory = async () => {
    if (!regPatientId) return;
    try {
      setLoading(true);
      const res = await api.get(`/nstemi/history/${regPatientId}`);
      if (res.data && res.data.success) {
        setHistory(res.data.data);
      } else {
        throw new Error(res.data?.message || 'Failed to retrieve NSTEMI history');
      }
    } catch (err) {
      console.error('Error fetching NSTEMI history list:', err);
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchHistory();
  }, [regPatientId]);

  const handleDeleteRecord = async (nstemiId, registryNo) => {
    const isConfirmed = await showConfirm({
      type: 'delete',
      title: 'Delete NSTEMI Record?',
      message: `Are you sure you want to soft-delete NSTEMI Registry Record ${registryNo || '#' + nstemiId}? This record will become read-only and archived.`,
      confirmText: 'Delete Record',
      cancelText: 'Cancel'
    });

    if (!isConfirmed) return;

    try {
      const res = await api.delete(`/nstemi/${nstemiId}`);
      if (res.data && res.data.success) {
        await showAlert({
          type: 'success',
          title: 'Record Deleted',
          message: 'NSTEMI Registry record soft-deleted successfully.'
        });
        fetchHistory();
      } else {
        showAlert({
          type: 'danger',
          title: 'Delete Failed',
          message: res.data?.message || 'Failed to soft-delete record.'
        });
      }
    } catch (err) {
      console.error('Soft delete error:', err);
      showAlert({
        type: 'danger',
        title: 'Error',
        message: err.response?.data?.message || 'Failed to soft-delete NSTEMI Registry record.'
      });
    }
  };

  const handleUndeleteRecord = async (nstemiId, registryNo) => {
    const isConfirmed = await showConfirm({
      type: 'info',
      title: 'Restore NSTEMI Record?',
      message: `Are you sure you want to restore NSTEMI Registry Record ${registryNo || '#' + nstemiId}? It will be reactivated for editing.`,
      confirmText: 'Restore Record',
      cancelText: 'Cancel'
    });

    if (!isConfirmed) return;

    try {
      const res = await api.patch(`/nstemi/${nstemiId}/undelete`);
      if (res.data && res.data.success) {
        await showAlert({
          type: 'success',
          title: 'Record Restored',
          message: 'NSTEMI Registry record restored successfully.'
        });
        fetchHistory();
      } else {
        showAlert({
          type: 'danger',
          title: 'Restore Failed',
          message: res.data?.message || 'Failed to restore record.'
        });
      }
    } catch (err) {
      console.error('Undelete error:', err);
      showAlert({
        type: 'danger',
        title: 'Error',
        message: err.response?.data?.message || 'Failed to restore NSTEMI Registry record.'
      });
    }
  };

  const processedHistory = React.useMemo(() => {
    if (!history || history.length === 0) return [];

    const getRecordTime = (rec) => {
      if (rec.admission_date) {
        const t = new Date(rec.admission_date).getTime();
        if (!isNaN(t) && t > 0) return t;
      }
      return rec.created_at ? new Date(rec.created_at).getTime() : 0;
    };

    // 1. Sort ascending by admission date / nstemi_id to establish clinical sequence (#1 = earliest admission)
    const sortedAsc = [...history].sort((a, b) => {
      const timeA = getRecordTime(a);
      const timeB = getRecordTime(b);
      if (timeA !== timeB && timeA !== 0 && timeB !== 0) return timeA - timeB;
      return (a.nstemi_id || 0) - (b.nstemi_id || 0);
    });

    // 2. Assign encounter numbers (#1, #2, #3, ...)
    const withEncounter = sortedAsc.map((record, idx) => ({
      ...record,
      encounterNum: idx + 1
    }));

    // 3. Return sorted descending by admission date for display (newest admission at top)
    return withEncounter.sort((a, b) => {
      const timeA = getRecordTime(a);
      const timeB = getRecordTime(b);
      if (timeA !== timeB && timeA !== 0 && timeB !== 0) return timeB - timeA;
      return (b.nstemi_id || 0) - (a.nstemi_id || 0);
    });
  }, [history]);

  if (loading) {
    return (
      <div className="bg-slate-900 border border-slate-800 rounded-xl p-6 flex flex-col items-center justify-center min-h-[200px]">
        <Loader2 className="w-6 h-6 animate-spin text-orange-500 mb-2" />
        <p className="text-xs text-slate-400">Loading NSTEMI assessment history...</p>
      </div>
    );
  }

  if (error) {
    return (
      <div className="bg-slate-900 border border-slate-800 rounded-xl p-6 text-center">
        <p className="text-red-400 text-xs font-bold mb-2">History Load Error</p>
        <p className="text-[11px] text-slate-400">{error}</p>
      </div>
    );
  }

  return (
    <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-5">
      <h3 className="text-xs font-bold text-slate-700 uppercase tracking-wider mb-4 flex items-center gap-1.5">
        <Calendar className="w-4 h-4 text-orange-600" /> NSTEMI Encounter History ({processedHistory.length})
      </h3>

      <div className="space-y-2 max-h-[300px] overflow-y-auto pr-1">
        {processedHistory.map((record) => {
          const encounterNum = record.encounterNum;
          const isDeletedRecord = record.status === 1 || record.status === 'deleted' || record.is_deleted === 1 || record.is_deleted === true;
          const isDraftRecord = (record.status === 2 || record.status === 'draft') && !isDeletedRecord;
          
          return (
            <div
              key={record.nstemi_id}
              className={`flex items-center justify-between p-3 ${isDraftRecord ? 'bg-amber-50/50 border-amber-200' : 'bg-slate-50 border-slate-100'} border rounded-lg hover:border-slate-300 transition-all animate-fadeIn`}
            >
              <div className="flex items-center gap-3">
                <div className={`w-8 h-8 rounded-lg ${isDraftRecord ? 'bg-amber-100 text-amber-800 border-amber-300' : 'bg-orange-50 text-orange-700 border-orange-100'} flex items-center justify-center text-xs font-bold border`}>
                  #{encounterNum}
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 font-mono uppercase block">
                    {record.admission_date ? `Admitted: ${formatDateForDisplay(record.admission_date)}` : (record.created_at ? `Admitted: ${formatDateForDisplay(record.created_at)}` : 'N/A')}
                  </span>
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold text-slate-800 font-mono">
                      {record.acs_no ? (/^NSTEMI-/i.test(record.acs_no) ? record.acs_no : `NSTEMI-${record.acs_no}`) : `NSTEMI-ACS.${String(record.nstemi_id).padStart(4, '0')}`}
                    </span>
                    {(record.patient_name || patientName) && (
                      <span className="text-xs font-semibold text-slate-600">
                        • {record.patient_name || patientName}
                      </span>
                    )}
                    {isDraftRecord && !isDeletedRecord && (
                      <span className="px-2 py-0.5 bg-amber-100 text-amber-900 border border-amber-300 text-[10px] font-extrabold rounded-md uppercase flex items-center gap-1 shadow-xs animate-pulse">
                        <span className="w-1.5 h-1.5 bg-amber-500 rounded-full"></span>
                        <span>Draft</span>
                      </span>
                    )}
                    {isDeletedRecord && (
                      <span className="px-2 py-0.5 bg-red-100 text-red-800 border border-red-200 text-[10px] font-extrabold rounded-md uppercase">
                        Deleted
                      </span>
                    )}
                  </div>
                </div>
              </div>
 
              <div className="flex items-center gap-2">
                <button
                  onClick={() => navigate(`/patient/${regPatientId}/view/${record.nstemi_id}?formType=NSTEMI`, { state: { from: `/patient/${regPatientId}` } })}
                  className="px-2.5 py-1.5 bg-white hover:bg-slate-100 text-slate-700 rounded-lg text-xs font-semibold flex items-center gap-1 transition-colors cursor-pointer border border-slate-200 shadow-xs"
                >
                  <span>View Form</span>
                  <ArrowUpRight className="w-3.5 h-3.5 text-slate-500" />
                </button>
 
                {isDeletedRecord ? (
                  <>
                    <button
                      disabled
                      className="px-2.5 py-1.5 bg-slate-100 text-slate-400 border border-slate-200 rounded-lg flex items-center gap-1 cursor-not-allowed opacity-60"
                      title="Cannot edit a deleted record. Restore it first."
                    >
                      <span>Edit Form</span>
                      <ArrowUpRight className="w-3.5 h-3.5 text-slate-400" />
                    </button>
                    <button
                      disabled={!canDelete}
                      onClick={canDelete ? () => handleUndeleteRecord(record.nstemi_id, record.acs_no || record.ip_no) : undefined}
                      className={`px-2.5 py-1.5 border rounded-lg text-xs font-bold flex items-center gap-1 transition-colors ${
                        !canDelete
                          ? 'bg-slate-100 text-slate-400 border-slate-200 cursor-not-allowed opacity-60'
                          : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border-emerald-300 cursor-pointer shadow-xs'
                      }`}
                      title={!canDelete ? 'Disabled: requires NSTEMI Registry (Delete) permission' : 'Restore / Undelete NSTEMI Record'}
                    >
                      <RotateCcw className={`w-3.5 h-3.5 ${!canDelete ? 'text-slate-400' : 'text-emerald-600'}`} />
                      <span>Undelete</span>
                    </button>
                  </>
                ) : (
                  <>
                    {isDraftRecord && (
                      <button
                        disabled={!canEdit}
                        onClick={!canEdit ? undefined : () => navigate(`/patient/${regPatientId}/edit/${record.nstemi_id}?formType=NSTEMI`)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-extrabold flex items-center gap-1.5 shadow-sm transition-all ${
                          !canEdit
                            ? 'bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed opacity-60'
                            : 'bg-amber-500 hover:bg-amber-600 text-white cursor-pointer border border-amber-600'
                        }`}
                        title={!canEdit ? (isReadOnly ? 'Editing is disabled for Inactive/Deceased patients.' : 'Disabled: requires NSTEMI Registry (Edit) permission') : 'Resume Form Filling'}
                      >
                        <Play className="w-3.5 h-3.5 fill-current" />
                        <span>Resume Form Filling</span>
                      </button>
                    )}
     
                    {!isDraftRecord && (
                      <button
                        disabled={!canEdit}
                        onClick={!canEdit ? undefined : () => navigate(`/patient/${regPatientId}/edit/${record.nstemi_id}?formType=NSTEMI`)}
                        className={`px-2.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1 transition-colors ${
                          !canEdit
                            ? 'bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed opacity-60'
                            : 'bg-orange-600 hover:bg-orange-700 text-white cursor-pointer'
                        }`}
                        title={!canEdit ? (isReadOnly ? 'Editing is disabled for Inactive/Deceased patients.' : 'Disabled: requires NSTEMI Registry (Edit) permission') : 'Edit Form'}
                      >
                        <span>Edit Form</span>
                        <ArrowUpRight className="w-3.5 h-3.5" />
                      </button>
                    )}
     
                    <button
                      disabled={!canDelete}
                      onClick={canDelete ? () => handleDeleteRecord(record.nstemi_id, record.acs_no) : undefined}
                      className={`px-2.5 py-1.5 border rounded-lg text-xs font-bold flex items-center gap-1 transition-colors ${
                        !canDelete
                          ? 'bg-slate-100 text-slate-400 border-slate-200 cursor-not-allowed opacity-60'
                          : 'bg-red-50 hover:bg-red-100 text-red-700 border-red-200 cursor-pointer'
                      }`}
                      title={!canDelete ? 'Disabled: requires NSTEMI Registry (Delete) permission' : 'Delete NSTEMI Record'}
                    >
                      <Trash2 className={`w-3.5 h-3.5 ${!canDelete ? 'text-slate-400' : 'text-red-600'}`} />
                      <span>Delete</span>
                    </button>
                  </>
                )}
              </div>
            </div>
          );
        })}

        {history.length === 0 && (
          <div className="text-center py-8 text-slate-400 text-xs italic">
            No historical NSTEMI encounters found for this patient.
          </div>
        )}
      </div>
    </div>
  );
}
