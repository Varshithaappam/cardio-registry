import React, { useState, useEffect } from 'react';
import { 
  AlertTriangle, 
  ShieldAlert, 
  RotateCcw, 
  CheckCircle2, 
  X, 
  Loader2, 
  Info, 
  FileText,
  UserX
} from 'lucide-react';
import api from '../../api/axios';

/**
 * DeceasedPatientNoticeModal
 * 
 * Displays a critical clinical safety notice whenever a user attempts to create
 * further acute admissions or follow-up assessments for a deceased patient.
 * Provides a formal, auditable workflow to rectify accidental death markings.
 */
export default function DeceasedPatientNoticeModal({
  isOpen,
  onClose,
  patient,
  deceasedContext,
  onRectified,
  defaultShowRectify = true
}) {
  const [showRectifySection, setShowRectifySection] = useState(defaultShowRectify);
  const [reason, setReason] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState(null);
  const [successMessage, setSuccessMessage] = useState(null);

  const modalPatientId = patient?.reg_patient_id || patient?.id || patient?.patient_id;
  useEffect(() => {
    if (isOpen) {
      setShowRectifySection(defaultShowRectify);
      setReason('');
      setIsSubmitting(false);
      setErrorMessage(null);
      setSuccessMessage(null);
    }
  }, [isOpen, modalPatientId, defaultShowRectify]);

  if (!isOpen || !patient) return null;

  const patientId = patient.reg_patient_id || patient.id || patient.patient_id;
  const patientName = patient.patient_name || patient.name || `${patient.first_name || ''} ${patient.last_name || ''}`.trim() || 'Patient';
  const mrNo = patient.mr_no || patient.mrNo || `DDH.${String(patientId).padStart(4, '0')}`;
  
  const sourceRegistry = deceasedContext?.sourceRegistry || patient?.deceased_registry || 'Heart Failure Registry';
  const recordId = deceasedContext?.recordId || patient?.deceased_record_id ? String(deceasedContext?.recordId || patient?.deceased_record_id) : null;
  const deathDate = deceasedContext?.dateOfDeath || patient.date_of_death || patient.dateOfDeath || null;

  const handleRectifySubmit = async (e) => {
    if (e) e.preventDefault();
    if (!reason || reason.trim().length < 5) {
      setErrorMessage('Please provide a clinical justification reason (minimum 5 characters).');
      return;
    }

    setIsSubmitting(true);
    setErrorMessage(null);

    try {
      const response = await api.post(`/patients/${patientId}/rectify-death-status`, {
        reason: reason.trim()
      });

      setSuccessMessage(response.data?.message || 'Patient death status successfully changed to NO (Restored to ACTIVE).');
      
      if (onRectified) {
        onRectified(response.data);
      }

      setTimeout(() => {
        setIsSubmitting(false);
        if (onClose) onClose();
      }, 1200);
    } catch (err) {
      console.error('Failed to rectify death status:', err);
      setErrorMessage(
        err.response?.data?.message || 
        err.message || 
        'Failed to rectify death status. Please ensure you have sufficient permissions.'
      );
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in duration-200">
      <div 
        className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-lg overflow-hidden flex flex-col"
        role="dialog"
        aria-modal="true"
        aria-labelledby="deceased-modal-title"
      >
        {/* Red Warning Header */}
        <div className="bg-rose-600 px-6 py-4 flex items-center justify-between text-white">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-white/15 flex items-center justify-center shrink-0">
              <ShieldAlert className="w-6 h-6 text-white" />
            </div>
            <div>
              <h3 id="deceased-modal-title" className="font-extrabold text-base tracking-tight leading-tight">
                Patient Marked as Deceased
              </h3>
              <p className="text-xs text-rose-100 font-medium">
                Clinical Registry Governance · Action Restricted
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1 rounded-lg hover:bg-white/20 transition-colors text-white/80 hover:text-white cursor-pointer"
            title="Close dialog"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-6 space-y-4 text-xs text-slate-700">
          {/* Patient Card Context */}
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-1.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <UserX className="w-4 h-4 text-rose-600" />
                <span className="font-bold text-slate-900 text-sm">{patientName}</span>
              </div>
              <span className="bg-slate-200 text-slate-800 font-mono text-[11px] font-bold px-2 py-0.5 rounded">
                MRN: {mrNo}
              </span>
            </div>
            <div className="text-[11px] text-slate-500 pt-1 border-t border-slate-200/70 flex flex-wrap items-center gap-x-4 gap-y-1">
              <span>Status: <strong className="text-rose-700">DECEASED</strong></span>
              {sourceRegistry && (
                <span>Recorded in: <strong>{sourceRegistry}</strong>{recordId ? ` (${recordId})` : ''}</span>
              )}
              {deathDate && (
                <span>Date of Death: <strong>{deathDate}</strong></span>
              )}
            </div>
          </div>

          {/* Clinical Restriction Notice */}
          <div className="bg-amber-50/70 border border-amber-200/80 rounded-xl p-3.5 text-amber-900 space-y-1">
            <div className="flex items-center gap-2 font-bold text-amber-950">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
              <span>New Record Creation Restricted</span>
            </div>
            <p className="text-[11px] leading-relaxed opacity-95">
              In accordance with national cardiovascular quality registries, patients recorded as deceased cannot have subsequent acute inpatient encounters (Heart Failure, STEMI, NSTEMI) or longitudinal follow-ups registered.
            </p>
          </div>

          {/* Success Notification */}
          {successMessage && (
            <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3 flex items-center gap-2.5 text-emerald-800 font-medium">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>{successMessage}</span>
            </div>
          )}

          {/* Error Notification */}
          {errorMessage && (
            <div className="bg-rose-50 border border-rose-200 rounded-xl p-3 flex items-center gap-2 text-rose-800 font-medium">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
              <span>{errorMessage}</span>
            </div>
          )}

          {/* Rectification Section (Collapsible / Toggleable) */}
          {showRectifySection ? (
            <form onSubmit={handleRectifySubmit} className="space-y-3 pt-2 border-t border-slate-100">
              <div className="bg-slate-100/70 rounded-xl p-3 border border-slate-200 space-y-2">
                <div className="flex items-center gap-1.5 text-slate-900 font-bold">
                  <RotateCcw className="w-3.5 h-3.5 text-blue-600" />
                  <span>Rectify Accidental Death Marking</span>
                </div>
                <p className="text-[11px] text-slate-500">
                  If this patient was marked as deceased by clerical mistake, you can restore their vital status to <strong>ACTIVE</strong>. All historical death flags on the triggering record will be reset to 'No'. This operation is permanently recorded in the clinical audit trail.
                </p>

                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    Clinical Justification Reason <span className="text-rose-600">*</span>
                  </label>
                  <textarea
                    rows={2}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    placeholder="e.g., Clerical mistake: clicked deceased instead of discharged alive; patient visited outpatient clinic."
                    className="w-full bg-white border border-slate-300 rounded-lg p-2 text-xs focus:ring-2 focus:ring-blue-500 focus:outline-none"
                    disabled={isSubmitting || !!successMessage}
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setShowRectifySection(false)}
                  className="px-3 py-2 rounded-lg text-slate-600 hover:bg-slate-100 font-semibold cursor-pointer text-xs"
                  disabled={isSubmitting}
                >
                  Back
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting || !reason.trim() || !!successMessage}
                  className="px-4 py-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-bold rounded-lg transition-colors flex items-center gap-1.5 cursor-pointer shadow-xs text-xs"
                >
                  {isSubmitting ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Rectifying Status...</span>
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>Confirm & Change Death to NO</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          ) : (
            <div className="pt-2 border-t border-slate-100 space-y-3">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-slate-500">Was this patient marked deceased by error?</span>
                <button
                  type="button"
                  onClick={() => setShowRectifySection(true)}
                  className="text-blue-600 hover:text-blue-800 font-bold hover:underline flex items-center gap-1 cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Rectify Mistake</span>
                </button>
              </div>

              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="w-full sm:w-auto px-5 py-2.5 bg-slate-900 hover:bg-slate-800 text-white font-bold rounded-xl text-xs transition-colors cursor-pointer shadow-xs text-center"
                >
                  Close & Choose Another Patient
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
