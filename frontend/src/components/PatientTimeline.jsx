import React, { useState, useEffect } from 'react';
import {
  ArrowLeft, Plus, Activity, Heart, Stethoscope, Scissors, FileText,
  Clock, ShieldAlert, CheckCircle, Calendar,
  MapPin, AlertCircle, Edit, Trash2, Eye, Shield,
  RotateCcw, User
} from 'lucide-react';
import { calculateDataQualityScore } from '../data/mockPatients';
import HFHistoryList from './HFHistoryList';
import STEMIHistoryList from './STEMIHistoryList';
import NSTEMIHistoryList from './NSTEMIHistoryList';
import RegisterNewPatient from './RegisterNewPatient';
import LongitudinalCaseSummary from './LongitudinalCaseSummary';
import AuditTimeline from './AuditTimeline';
import DeceasedPatientNoticeModal from './modals/DeceasedPatientNoticeModal';
import api from '../../api/axios';
import { formatDateForDisplay, formatDateTimeForDisplay } from '../utils/dateUtils';
import { usePermissions } from '../context/PermissionContext';

// Age calculator helper
function calculateAge(dobString) {
  if (!dobString) return null;
  const dob = new Date(dobString);
  if (isNaN(dob.getTime())) return null;
  const today = new Date();
  if (dob > today) return null;
  let age = today.getFullYear() - dob.getFullYear();
  const m = today.getMonth() - dob.getMonth();
  if (m < 0 || (m === 0 && today.getDate() < dob.getDate())) {
    age--;
  }
  return age >= 0 ? age : null;
}

// Module Icon Map
const MODULE_ICONS = {
  HF: <Activity className="w-5 h-5 text-teal-600" />,
  STEMI: <Heart className="w-5 h-5 text-rose-600" />,
  NSTEMI: <Stethoscope className="w-5 h-5 text-amber-600" />,
  CABG: <Scissors className="w-5 h-5 text-indigo-600" />,
  HOSP: <FileText className="w-5 h-5 text-blue-600" />,
  FOLLOWUP: <Clock className="w-5 h-5 text-purple-600" />,
};

// Module Color Badges
const MODULE_BADGES = {
  HF: 'bg-teal-50 border-teal-200 text-teal-700',
  STEMI: 'bg-rose-50 border-rose-200 text-rose-700',
  NSTEMI: 'bg-amber-50 border-amber-200 text-amber-700',
  CABG: 'bg-indigo-50 border-indigo-200 text-indigo-700',
  HOSP: 'bg-blue-50 border-blue-200 text-blue-700',
  FOLLOWUP: 'bg-purple-50 border-purple-200 text-purple-700',
};

export default function PatientTimeline({ record, onBack, onAddEventClick, onEditEventClick, onViewEventDetails, onDeleteEvent, onRefreshPatient }) {
  const { can, canAny } = usePermissions();
  const canEditPatient = can('PATIENT_REGISTRATION', 'edit');
  const canViewPortfolioSummary = can('LONGITUDINAL_PROFILE', 'view');
  const canViewHf = can('HF_REGISTRY', 'view');
  const canViewStemi = can('STEMI_REGISTRY', 'view');
  const canViewNstemi = can('NSTEMI_REGISTRY', 'view');
  const canCreateHf = can('HF_REGISTRY', 'create');
  const canCreateStemi = can('STEMI_REGISTRY', 'create');
  const canCreateNstemi = can('NSTEMI_REGISTRY', 'create');
  const canAddAnyEvent = canCreateHf || canCreateStemi || canCreateNstemi;
  const canViewDeceasedNotice = can('DECEASED_RECTIFY', 'view');
  const canApproveDeceasedRectify = can('DECEASED_RECTIFY', 'approve');
  const isAuthorizedForAudit = can('AUDIT_LOGS', 'view');

  const [activeTab, setActiveTab] = useState(() => {
    if (canViewPortfolioSummary) return 'timeline';
    if (canViewHf) return 'hf';
    if (canViewStemi) return 'stemi';
    if (canViewNstemi) return 'nstemi';
    if (isAuthorizedForAudit) return 'audit';
    return 'timeline';
  });
  const [isEditingPatient, setIsEditingPatient] = useState(false);
  const [counts, setCounts] = useState({ hfCount: 0, stemiCount: 0, nstemiCount: 0 });
  const [isDeceasedNoticeModalOpen, setIsDeceasedNoticeModalOpen] = useState(false);

  const patientId = record?.patient?.id;
  useEffect(() => {
    setIsEditingPatient(false);
    setIsDeceasedNoticeModalOpen(false);
    setCounts({ hfCount: 0, stemiCount: 0, nstemiCount: 0 });
  }, [patientId]);

  const fetchCounts = () => {
    if (!patientId) return;
    api.get(`/patients/counts/${patientId}`)
      .then(res => {
        if (res.data && res.data.success) {
          setCounts({
            hfCount: res.data.data.hfCount || 0,
            stemiCount: res.data.data.stemiCount || 0,
            nstemiCount: res.data.data.nstemiCount || 0
          });
        }
      })
      .catch(err => console.error("Error fetching timeline counts:", err));
  };

  useEffect(() => {
    fetchCounts();
  }, [patientId]);

  const handleHistoryChanged = () => {
    fetchCounts();
    if (onRefreshPatient) {
      onRefreshPatient();
    }
  };

  const [auditLogs, setAuditLogs] = useState([]);
  const [loadingAudit, setLoadingAudit] = useState(false);

  const targetPatientId = record?.patient?.id || record?.patient?.reg_patient_id || record?.patient?.regPatientId || record?.reg_patient_id;

  useEffect(() => {
    const tabMap = {
      timeline: canViewPortfolioSummary,
      hf: canViewHf,
      stemi: canViewStemi,
      nstemi: canViewNstemi,
      audit: isAuthorizedForAudit
    };
    if (!tabMap[activeTab]) {
      if (canViewPortfolioSummary) setActiveTab('timeline');
      else if (canViewHf) setActiveTab('hf');
      else if (canViewStemi) setActiveTab('stemi');
      else if (canViewNstemi) setActiveTab('nstemi');
      else if (isAuthorizedForAudit) setActiveTab('audit');
    }
  }, [activeTab, canViewPortfolioSummary, canViewHf, canViewStemi, canViewNstemi, isAuthorizedForAudit]);

  const fetchAuditLogs = () => {
    if (!targetPatientId) return;
    setLoadingAudit(true);
    api.get(`/hf-registry/patient/${targetPatientId}/audit`)
      .then(res => {
        if (res.data && res.data.success) {
          setAuditLogs(res.data.data || []);
        }
      })
      .catch(err => console.error("Error fetching patient audit logs:", err))
      .finally(() => setLoadingAudit(false));
  };

  useEffect(() => {
    if (activeTab === 'audit' && targetPatientId && isAuthorizedForAudit) {
      fetchAuditLogs();
    }
  }, [activeTab, targetPatientId, record, isAuthorizedForAudit]);

  const targetHfId = record?.hf_id ||
    record?.patient?.hf_id ||
    (record?.hfAssessments && record.hfAssessments.length > 0 ? (record.hfAssessments[0].hf_id || record.hfAssessments[0].id) : null) ||
    record?.patient?.id;

  const [vitalStatusInfo, setVitalStatusInfo] = useState(null);

  const fetchVitalStatus = () => {
    if (!targetPatientId) return;
    api.get(`/patients/${targetPatientId}/vital-status`)
      .then(res => {
        if (res.data && res.data.success) {
          setVitalStatusInfo(res.data.data);
        }
      })
      .catch(err => console.error("Error fetching patient vital status:", err));
  };

  useEffect(() => {
    fetchVitalStatus();
  }, [targetPatientId, record]);

  const isDeceased = Boolean(
    vitalStatusInfo?.isDeceased ||
    record?.patient?.is_deceased ||
    (record?.patient?.patient_status || '').toUpperCase() === 'DECEASED' ||
    (record?.patient?.status || '').toUpperCase() === 'DECEASED'
  );

  const deceasedRegistry = vitalStatusInfo?.sourceRegistry || record?.patient?.deceased_registry || 'Heart Failure Registry';
  const deceasedRecordId = vitalStatusInfo?.recordId || record?.patient?.deceased_record_id;
  const deceasedDate = vitalStatusInfo?.dateOfDeath || record?.patient?.date_of_death || record?.patient?.dateOfDeath;

  const patientStatus = isDeceased ? 'DECEASED' : (record?.patient?.patient_status || record?.patient?.status || 'ACTIVE').toUpperCase();
  const isInactiveOrDeceased = ['INACTIVE', 'DECEASED'].includes(patientStatus) || isDeceased;

  if (!record || !record.patient) {
    return (
      <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-8 text-center">
        <AlertCircle className="w-12 h-12 text-amber-500 mx-auto mb-3" />
        <h3>Patient Record Not Found</h3>
        <p className="text-xs text-slate-500 mt-1 mb-4">The requested patient record could not be loaded or was deleted.</p>
        <button
          onClick={onBack}
          className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors"
        >
          Return to Master Patient List
        </button>
      </div>
    );
  }

  // Flatten timeline events chronologically
  const timelineEvents = [
    ...(record.hfAssessments || []).map(a => {
      const baseHf = a.hf_registry_no ? String(a.hf_registry_no).trim() : `hf${String(a.hf_id || a.id).padStart(5, '0')}`;
      const formattedRecordId = /^HF-/i.test(baseHf) ? baseHf : `HF-${baseHf}`;
      const admDate = a.date_of_admission || a.date_of_visit_hospitalization || a.assessment_date || a.createdAt;
      return {
        type: 'HF',
        title: `Heart Failure Assessment (${a.status === 'draft' ? 'Draft' : 'Final'}) · ${formattedRecordId}`,
        recordId: formattedRecordId,
        formattedRecordId,
        registryNo: a.hf_registry_no,
        date: a.assessment_date || a.createdAt,
        admissionDate: admDate,
        status: a.status || 'final',
        details: `NYHA Class: ${a.nyhaClass || a.initial_nyha_class || 'N/A'} • LVEF: ${a.lvef || 'N/A'}% • Weight: ${a.weight || 'N/A'} kg`,
        raw: a,
        id: a.hf_id || a.id
      };
    }),
    ...(record.acsEvents || []).map(e => {
      const type = e.type || 'STEMI';
      const baseAcs = e.acs_no ? String(e.acs_no).trim() : `ACS.${String(e.id).padStart(4, '0')}`;
      const formattedRecordId = type === 'STEMI'
        ? (/^STEMI-/i.test(baseAcs) ? baseAcs : `STEMI-${baseAcs}`)
        : (/^NSTEMI-/i.test(baseAcs) ? baseAcs : `NSTEMI-${baseAcs}`);
      const admDate = e.admission_date || e.event_date || e.createdAt;
      return {
        type,
        title: `${type} Event (${e.status || 'final'}) · ${formattedRecordId}`,
        recordId: formattedRecordId,
        formattedRecordId,
        registryNo: e.acs_no,
        date: e.event_date || e.admission_date || e.createdAt,
        admissionDate: admDate,
        status: e.status || 'final',
        details: `Killip Class: ${e.killipClass || 'N/A'} • Door to Balloon: ${e.doorToBalloonTime || 'N/A'} mins`,
        raw: e,
        id: e.id
      };
    }),
    ...(record.cabgProcedures || []).map(c => ({
      type: 'CABG',
      title: 'CABG Surgical Intervention',
      date: c.surgery_date || c.createdAt,
      status: 'final',
      details: `Grafts: ${c.graftCount || 'N/A'} • CPB Time: ${c.cpbTime || 'N/A'} mins`,
      raw: c,
      id: c.id
    })),
    ...(record.hospitalizations || []).map(h => ({
      type: 'HOSP',
      title: 'Acute Hospitalization Encounter',
      date: h.admissionDate || h.createdAt,
      status: 'final',
      details: `Reason: ${h.reasonForAdmission || 'Unspecified'} • LOS: ${h.lengthOfStayDays || 'N/A'} days`,
      raw: h,
      id: h.id
    })),
    ...(record.followUps || []).map(f => ({
      type: 'FOLLOWUP',
      title: 'Post-Discharge Follow-Up Assessment',
      date: f.followUpDate || f.createdAt,
      status: 'final',
      details: `Clinical Status: ${f.status || 'Stable'} • NYHA: ${f.nyhaClass || 'N/A'}`,
      raw: f,
      id: f.id
    }))
  ].sort((a, b) => new Date(b.date || 0) - new Date(a.date || 0));

  const totalEncounterCount = (counts.hfCount || 0) + (counts.stemiCount || 0) + (counts.nstemiCount || 0) || timelineEvents.length || 0;

  const dq = calculateDataQualityScore(record);

  const handleEditPatientSuccess = (updatedPatientData) => {
    setIsEditingPatient(false);
    if (onRefreshPatient) {
      onRefreshPatient();
    }
  };

  return (
    <div className="space-y-6">

      {/* Top Header & Actions Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white p-4 rounded-xl shadow-sm border border-slate-200">
        <div className="flex items-center gap-3">
          <button
            onClick={onBack}
            className="p-2 text-slate-500 hover:text-slate-800 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer"
            title="Back to Master List"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div>
            <h1 className="text-lg font-bold text-slate-800">Master Patient Clinical Portfolio</h1>
            <p className="text-xs text-slate-500">Longitudinal registry timeline and baseline clinical profile.</p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            disabled={!canEditPatient}
            onClick={canEditPatient ? () => setIsEditingPatient(true) : undefined}
            className={`px-3.5 py-2 rounded-lg text-xs font-bold transition-all border flex items-center gap-1.5 ${!canEditPatient
                ? 'bg-slate-100 text-slate-400 border-slate-200 cursor-not-allowed opacity-60'
                : 'bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-300 cursor-pointer'
              }`}
            title={!canEditPatient ? 'Disabled: requires Patient Registration (Edit) permission' : 'Edit Patient Info'}
          >
            <Edit className={`w-3.5 h-3.5 ${!canEditPatient ? 'text-slate-400' : 'text-blue-600'}`} />
            <span>Edit Patient Info</span>
          </button>
          <button
            disabled={(!canAddAnyEvent && !isInactiveOrDeceased) || (isInactiveOrDeceased && patientStatus !== 'DECEASED')}
            onClick={
              isInactiveOrDeceased
                ? (patientStatus === 'DECEASED' && canViewDeceasedNotice ? () => setIsDeceasedNoticeModalOpen(true) : undefined)
                : (canAddAnyEvent ? () => onAddEventClick(canCreateHf ? 'HF' : canCreateStemi ? 'STEMI' : 'NSTEMI') : undefined)
            }
            className={`px-4 py-2 rounded-lg text-xs font-bold transition-all flex items-center gap-2 ${isInactiveOrDeceased
                ? (patientStatus === 'DECEASED' && canViewDeceasedNotice
                  ? 'bg-rose-50 hover:bg-rose-100 text-rose-800 border border-rose-300 shadow-sm cursor-pointer'
                  : 'bg-slate-100 text-slate-400 border border-slate-300 cursor-not-allowed opacity-60')
                : (!canAddAnyEvent
                  ? 'bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed opacity-60'
                  : 'bg-blue-600 hover:bg-blue-700 text-white shadow-sm cursor-pointer')
              }`}
            title={
              isInactiveOrDeceased
                ? `Patient is ${patientStatus}.`
                : !canAddAnyEvent
                  ? 'Disabled: requires Create permission on a clinical registry'
                  : 'Add Clinical Event'
            }
          >
            <Plus className="w-4 h-4" />
            <span>ADD CLINICAL EVENT</span>
          </button>
        </div>
      </div>

      {/* Edit Patient Modal Overlay */}
      {isEditingPatient && (
        <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="w-full max-w-7xl max-h-[90vh] my-auto flex flex-col">
            <RegisterNewPatient
              initialData={record}
              isEditMode={true}
              onSuccess={handleEditPatientSuccess}
              onCancel={() => setIsEditingPatient(false)}
            />
          </div>
        </div>
      )}

      {/* Patient Master Demographics Card */}
      <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-6 space-y-6 relative overflow-hidden">
        <div className="absolute top-0 left-0 right-0 h-1 bg-gradient-to-r from-blue-500 via-teal-500 to-purple-500"></div>

        {/* Core Title Details */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="p-3 bg-blue-50 text-blue-600 rounded-xl">
              <User className="w-6 h-6" />
            </div>
            <div>
              <span className="text-[10px] font-bold text-blue-600 uppercase tracking-wider block">Longitudinal Clinical Portfolio</span>
              <div className="flex items-center gap-2 mt-0.5 flex-wrap">
                <h2 className="text-xl font-bold text-slate-800">{record.patient.name}</h2>
                <span className={`px-2 py-0.5 text-[10px] font-extrabold rounded-md uppercase tracking-wider ${patientStatus === 'ACTIVE' ? 'bg-emerald-100 text-emerald-800 border border-emerald-300' :
                  patientStatus === 'DECEASED' ? 'bg-rose-100 text-rose-800 border border-rose-300' :
                    'bg-slate-100 text-slate-700 border border-slate-300'
                  }`}>
                  {patientStatus}
                </span>
                {patientStatus === 'DECEASED' && (deceasedDate) && (
                  <span className="px-2 py-0.5 text-[10px] font-bold rounded-md bg-rose-50 text-rose-700 border border-rose-200">
                    Date of Death: {formatDateForDisplay(deceasedDate)}
                  </span>
                )}
              </div>
              <span className="text-xs text-slate-400 font-mono">ID: {record.patient.id} • Registered {formatDateForDisplay(record.patient.createdAt)}</span>
            </div>
          </div>

          <div className="flex gap-4 shrink-0">
            <div className="text-center bg-slate-50 border border-slate-100 px-3.5 py-2 rounded-xl">
              <span className="block text-slate-400 text-[10px] font-bold uppercase">Overall Quality</span>
              <span className={`block text-lg font-black ${dq.score >= 85 ? 'text-emerald-600' : 'text-amber-600'}`}>
                {dq.score}%
              </span>
            </div>
            <div className="text-center bg-slate-50 border border-slate-100 px-3.5 py-2 rounded-xl">
              <span className="block text-slate-400 text-[10px] font-bold uppercase">Timeline Records</span>
              <span className="block text-lg font-black text-slate-800">{totalEncounterCount}</span>
            </div>
          </div>
        </div>

        {/* Detailed Demographics Subgrid */}
        <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-8 gap-4 py-4 border-y border-slate-100 text-xs">
          <div>
            <span className="text-slate-400 font-semibold block uppercase">Age / Gender</span>
            <span className="text-slate-700 font-bold block mt-1">{calculateAge(record.patient.dob) ?? '—'} yrs / {record.patient.gender}</span>
          </div>
          <div>
            <span className="text-slate-400 font-semibold block uppercase">MR Number</span>
            <span className="text-slate-700 font-bold block mt-1">{record.patient.mrNo}</span>
          </div>
          <div>
            <span className="text-slate-400 font-semibold block uppercase">UHID</span>
            <span className="text-slate-700 font-bold block mt-1">{record.patient.uhid || '—'}</span>
          </div>
          <div>
            <span className="text-slate-400 font-semibold block uppercase">
              {record.patient.nationalIdType === 'Aadhaar' ? 'National ID (Aadhaar)' : 'National ID (ABHA)'}
            </span>
            <span className="text-slate-700 font-bold block mt-1">
              {record.patient.nationalIdType === 'Aadhaar'
                ? (record.patient.aadhaarNumber || record.patient.aadhaar_number || '—')
                : (record.patient.abhaNumber || record.patient.abha_number || '—')}
              {record.patient.nationalIdType === 'ABHA' && (record.patient.abhaAddress || record.patient.abha_address) && (
                <span className="block text-[11px] text-slate-500 font-normal">
                  {record.patient.abhaAddress || record.patient.abha_address}
                </span>
              )}
            </span>
          </div>
          <div>
            <span className="text-slate-400 font-semibold block uppercase">Contact Phone</span>
            <span className="text-slate-700 font-bold block mt-1">{record.patient.phone || 'N/A'}</span>
          </div>
          <div>
            <span className="text-slate-400 font-semibold block uppercase">Higher Education</span>
            <span className="text-slate-700 font-bold block mt-1">{record.patient.higherEducation || 'None'}</span>
          </div>
          <div>
            <span className="text-slate-400 font-semibold block uppercase">Occupation</span>
            <span className="text-slate-700 font-bold block mt-1">{record.patient.occupation || 'N/A'}</span>
          </div>
          <div>
            <span className="text-slate-400 font-semibold block uppercase">Insurance Mode</span>
            <span className="text-slate-700 font-bold block mt-1 truncate">{record.patient.insuranceMode || 'Self-Pay'}</span>
          </div>
        </div>

        {/* Address Banner */}
        {record.patient.address && (
          <div className="bg-slate-50 p-3 rounded-lg border border-slate-200/60 flex items-start gap-2 text-xs">
            <MapPin className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
            <div>
              <span className="font-bold text-slate-700">Address: </span>
              <span className="text-slate-600">{record.patient.address}</span>
            </div>
          </div>
        )}

        {/* Baseline Comorbidities & Alerts */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="bg-slate-50 p-4 rounded-xl border border-slate-100 space-y-2 text-xs">
            <span className="text-slate-500 font-bold uppercase tracking-wider block">Master Comorbidity Profile</span>
            <div className="flex flex-wrap gap-1.5 pt-1">
              <span className={`px-2 py-0.5 rounded font-semibold ${record.comorbidities.hypertension === 'Yes' ? 'bg-orange-100 text-orange-800' : 'bg-slate-100 text-slate-400'}`}>Hypertension: {record.comorbidities.hypertension}</span>
              <span className={`px-2 py-0.5 rounded font-semibold ${record.comorbidities.diabetes === 'Yes' ? 'bg-indigo-100 text-indigo-800' : 'bg-slate-100 text-slate-400'}`}>Diabetes: {record.comorbidities.diabetes} {record.comorbidities.diabetesControl ? `(${record.comorbidities.diabetesControl})` : ''}</span>
              <span className={`px-2 py-0.5 rounded font-semibold ${record.comorbidities.renalFailure === 'Yes' ? 'bg-pink-100 text-pink-800' : 'bg-slate-100 text-slate-400'}`}>Renal Failure: {record.comorbidities.renalFailure} {record.comorbidities.dialysisStatus === 'Yes' ? '(Dialysis)' : ''}</span>
              <span className={`px-2 py-0.5 rounded font-semibold ${record.comorbidities.smoking === 'Yes' ? 'bg-slate-200 text-slate-800' : 'bg-slate-100 text-slate-400'}`}>Smoking: {record.comorbidities.smoking}</span>
            </div>
          </div>

          <div className="bg-slate-50 p-4 rounded-xl border border-slate-100 space-y-2 text-xs">
            <span className="text-slate-500 font-bold uppercase tracking-wider block">Portfolio Consistency Audits</span>
            <div className="space-y-1 overflow-y-auto max-h-16 pr-1">
              {dq.alerts.map((alert, idx) => (
                <div key={idx} className="text-amber-700 flex items-center gap-1">
                  <ShieldAlert className="w-3.5 h-3.5 shrink-0 text-amber-500" />
                  <span className="truncate">{alert}</span>
                </div>
              ))}
              {dq.alerts.length === 0 && (
                <span className="text-emerald-600 block font-medium">✔ Record completely consistent. No clinical audits pending.</span>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Notice Banner directly above Longitudinal Case Summary tab options */}
      {isDeceased && canViewDeceasedNotice && (
        <div className="mb-4 p-4 rounded-2xl border-2 border-rose-300 bg-rose-50/95 text-rose-950 flex flex-col md:flex-row items-start md:items-center justify-between gap-4 shadow-xs animate-fadeIn">
          <div className="flex items-start gap-3.5">
            <div className="p-2.5 bg-rose-600 text-white rounded-xl shadow-xs shrink-0 mt-0.5">
              <ShieldAlert className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-black text-xs text-rose-900 tracking-wide uppercase bg-rose-200/80 px-2 py-0.5 rounded-md border border-rose-300">
                  Notice: Patient Marked as Deceased
                </span>
                <span className="font-bold text-xs text-rose-900">
                  Recorded in {deceasedRegistry}
                  {deceasedRecordId ? ` (Record #${deceasedRecordId})` : ''}
                </span>
                {deceasedDate && (
                  <span className="text-[11px] font-semibold text-rose-700 bg-white/80 px-2 py-0.5 rounded border border-rose-200">
                    Date of Death: {formatDateForDisplay(deceasedDate)}
                  </span>
                )}
              </div>
              <p className="text-xs text-rose-800 mt-1.5 leading-relaxed">
                Death is marked as <strong>"Yes"</strong> in <strong>{deceasedRegistry}</strong> {deceasedRecordId ? <span>(Record <strong>#{deceasedRecordId}</strong>)</span> : null}.
                Creating further acute registry encounters (<strong>+ HF</strong>, <strong>+ STEMI</strong>, <strong>+ NSTEMI</strong>) is restricted and greyed out.
              </p>
              <p className="text-[11px] text-rose-600 mt-1 font-medium">
                Was this marked deceased by mistake during record entry? You can change the record death field back to <strong>No</strong> and restore the patient to Active.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={!canApproveDeceasedRectify}
            onClick={canApproveDeceasedRectify ? () => setIsDeceasedNoticeModalOpen(true) : undefined}
            className={`px-4 py-2.5 font-black rounded-xl text-xs flex items-center gap-2 shrink-0 transition-all whitespace-nowrap ${!canApproveDeceasedRectify
                ? 'bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed opacity-60'
                : 'bg-rose-600 hover:bg-rose-700 active:bg-rose-800 text-white shadow-sm cursor-pointer'
              }`}
            title={
              !canApproveDeceasedRectify
                ? 'Disabled: requires Deceased Rectification (Approve) permission'
                : 'Marked as deceased by mistake? Click to change record death field to No'
            }
          >
            <RotateCcw className="w-4 h-4" />
            <span>Marked Deceased by Mistake? Change to No</span>
          </button>
        </div>
      )}

      {/* Inactive Notice Banner (if inactive but NOT deceased) */}
      {!isDeceased && isInactiveOrDeceased && (
        <div className="mb-4 p-3.5 rounded-xl border border-slate-300 bg-slate-100 text-slate-700 flex items-center gap-3 text-xs shadow-2xs">
          <ShieldAlert className="w-5 h-5 text-slate-600 shrink-0" />
          <div>
            <span className="font-bold block">Patient Record is {patientStatus} (Read-Only)</span>
            <span className="text-[11px] opacity-90">Adding new clinical forms (HF, STEMI, NSTEMI, CABG) is disabled.</span>
          </div>
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="border-b border-slate-200 flex items-center gap-4 text-xs font-bold overflow-x-auto">
        {canViewPortfolioSummary && (
          <button
            onClick={() => setActiveTab('timeline')}
            className={`py-3 px-1 border-b-2 transition-colors flex items-center gap-1.5 cursor-pointer shrink-0 ${activeTab === 'timeline'
              ? 'border-indigo-600 text-indigo-600'
              : 'border-transparent text-slate-500 hover:text-slate-700'
              }`}
          >
            <FileText className="w-4 h-4" />
            <span>Longitudinal Case Summary ({totalEncounterCount})</span>
          </button>
        )}
        {canViewHf && (
          <button
            onClick={() => setActiveTab('hf')}
            className={`py-3 px-1 border-b-2 transition-colors flex items-center gap-1.5 cursor-pointer shrink-0 ${activeTab === 'hf'
              ? 'border-teal-600 text-teal-600'
              : 'border-transparent text-slate-500 hover:text-slate-700'
              }`}
          >
            <Activity className="w-4 h-4" />
            <span>Heart Failure Registry ({counts.hfCount || record.hfAssessments?.length || 0})</span>
          </button>
        )}
        {canViewStemi && (
          <button
            onClick={() => setActiveTab('stemi')}
            className={`py-3 px-1 border-b-2 transition-colors flex items-center gap-1.5 cursor-pointer shrink-0 ${activeTab === 'stemi'
              ? 'border-red-600 text-red-600'
              : 'border-transparent text-slate-500 hover:text-slate-700'
              }`}
          >
            <Heart className="w-4 h-4" />
            <span>STEMI Registry ({counts.stemiCount || 0})</span>
          </button>
        )}
        {canViewNstemi && (
          <button
            onClick={() => setActiveTab('nstemi')}
            className={`py-3 px-1 border-b-2 transition-colors flex items-center gap-1.5 cursor-pointer shrink-0 ${activeTab === 'nstemi'
              ? 'border-orange-600 text-orange-600'
              : 'border-transparent text-slate-500 hover:text-slate-700'
              }`}
          >
            <Stethoscope className="w-4 h-4" />
            <span>NSTEMI Registry ({counts.nstemiCount || 0})</span>
          </button>
        )}
        {isAuthorizedForAudit && (
          <button
            onClick={() => setActiveTab('audit')}
            className={`py-3 px-1 border-b-2 transition-colors flex items-center gap-1.5 cursor-pointer shrink-0 ${activeTab === 'audit'
              ? 'border-purple-600 text-purple-600'
              : 'border-transparent text-slate-500 hover:text-slate-700'
              }`}
          >
            <Shield className="w-4 h-4" />
            <span>Audit & Verification Trail</span>
          </button>
        )}
      </div>

      {/* Main Tab Panels Container */}
      <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-6 min-h-[400px]">
        {/* Tab Content 1: Main Longitudinal Case Summary */}
        {canViewPortfolioSummary && (
          <div className={activeTab === 'timeline' ? 'block' : 'hidden'}>
            <LongitudinalCaseSummary
              record={record}
              timelineEvents={timelineEvents}
              counts={counts}
              onViewEventDetails={onViewEventDetails}
              onAddEventClick={onAddEventClick}
              isInactiveOrDeceased={isInactiveOrDeceased}
            />
          </div>
        )}

        {/* Tab Content 2: HF Registry Assessment List */}
        {canViewHf && (
          <div className={activeTab === 'hf' ? 'block space-y-6' : 'hidden'}>
            <HFHistoryList regPatientId={record.patient.id} patientName={record.patient.name} onEditEventClick={isInactiveOrDeceased ? null : onEditEventClick} onRefreshPatient={handleHistoryChanged} isReadOnly={isInactiveOrDeceased} />
          </div>
        )}

        {/* Tab Content: STEMI Registry History List */}
        {canViewStemi && (
          <div className={activeTab === 'stemi' ? 'block space-y-6' : 'hidden'}>
            <STEMIHistoryList regPatientId={record.patient.id} patientName={record.patient.name} onEditEventClick={isInactiveOrDeceased ? null : onEditEventClick} onRefreshPatient={handleHistoryChanged} isReadOnly={isInactiveOrDeceased} />
          </div>
        )}

        {/* Tab Content: NSTEMI Registry History List */}
        {canViewNstemi && (
          <div className={activeTab === 'nstemi' ? 'block space-y-6' : 'hidden'}>
            <NSTEMIHistoryList regPatientId={record.patient.id} patientName={record.patient.name} onEditEventClick={isInactiveOrDeceased ? null : onEditEventClick} onRefreshPatient={handleHistoryChanged} isReadOnly={isInactiveOrDeceased} />
          </div>
        )}

        {/* Tab Content 3: Audit Log Tab */}
        {isAuthorizedForAudit && (
          <div className={activeTab === 'audit' ? 'block space-y-6' : 'hidden'}>
            <AuditTimeline
              logs={auditLogs}
              patientMr={record.patient.mr_no || record.patient.mrNo || `MR${record.patient.id}`}
              patientName={record.patient.name || record.patient.patient_name}
              onRefresh={fetchAuditLogs}
            />
          </div>
        )}
      </div>

      {/* Deceased Patient Notice & Rectification Modal */}
      <DeceasedPatientNoticeModal
        isOpen={isDeceasedNoticeModalOpen}
        onClose={() => setIsDeceasedNoticeModalOpen(false)}
        patient={record?.patient || record}
        deceasedContext={{
          sourceRegistry: deceasedRegistry,
          recordId: deceasedRecordId,
          dateOfDeath: deceasedDate
        }}
        defaultShowRectify={true}
        onRectified={() => {
          setVitalStatusInfo({ isDeceased: false, patientStatus: 'ACTIVE' });
          if (onRefreshPatient) {
            onRefreshPatient();
          }
          fetchVitalStatus();
          setIsDeceasedNoticeModalOpen(false);
        }}
      />
    </div>
  );
}