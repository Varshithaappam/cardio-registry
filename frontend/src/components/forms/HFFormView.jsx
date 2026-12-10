import React, { useEffect, useState } from 'react';
import { useParams, useNavigate, useLocation, useSearchParams } from 'react-router-dom';
import { ArrowLeft, Printer, Loader2, FileText } from 'lucide-react';
import api from '../../../api/axios';
import { mapPatientRecord } from '../../utils/patientMapper';
import hf from './hf';
import NSTEMIForm from './NSTEMIForm';
import STEMIForm from './STEMIForm';
import { usePermissions } from '../../context/PermissionContext';

export default function HFFormView() {
  const { recordId } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const formType = String(searchParams.get('formType') || 'HF').trim().toUpperCase();
  const isSupportedFormType = formType === 'HF' || formType === 'STEMI' || formType === 'NSTEMI';
  const { can } = usePermissions();
  const canPrintClinicalReport = can('CLINICAL_REPORT_EXPORT', 'approve');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [assessmentData, setAssessmentData] = useState(null);
  const [patientRecord, setPatientRecord] = useState(null);

  const handleGoBack = () => {
    // 1. Check state passed via navigate
    if (location.state && location.state.from) {
      navigate(location.state.from);
      return;
    }

    // 2. Resolve patient ID and navigate to Master Patient Clinical Portfolio
    const regPatientId = patientRecord?.patient?.id || 
                      patientRecord?.patient?.reg_patient_id || 
                      assessmentData?.regPatientId || 
                      assessmentData?.reg_patient_id;

    if (regPatientId) {
      navigate(`/patient/${regPatientId}`);
    } else if (window.history.length > 1) {
      navigate(-1);
    } else {
      navigate('/patients');
    }
  };

  useEffect(() => {
    async function fetchData() {
      try {
        setLoading(true);
        if (!isSupportedFormType) {
          throw new Error(`Unsupported clinical form type: "${formType}".`);
        }
        // 1. Fetch Assessment details (without '/api' prefix)
        const endpoint = formType === 'NSTEMI' ? `/nstemi/${recordId}` : (formType === 'STEMI' ? `/stemi/${recordId}` : `/hf-assessment/${recordId}`);
        const resAssessment = await api.get(endpoint);
        if (!resAssessment.data || !resAssessment.data.success) {
          throw new Error(resAssessment.data?.message || 'Failed to load assessment data.');
        }
        const assessment = resAssessment.data.data;
        setAssessmentData(assessment);

        // 2. Fetch Patient details (without '/api' prefix)
        const regPatientId = assessment.regPatientId || assessment.reg_patient_id;
        const resPatient = await api.get(`/patients/${regPatientId}`);
        if (!resPatient.data || !resPatient.data.success) {
          throw new Error(resPatient.data?.message || 'Failed to load patient data.');
        }
        const normalized = mapPatientRecord(resPatient.data.data);
        setPatientRecord(normalized);
      } catch (err) {
        console.error(`Error fetching ${formType} Form View data:`, err);
        setError(err.message || 'An error occurred while loading the record.');
      } finally {
        setLoading(false);
      }
    }

    if (recordId) {
      fetchData();
    } else {
      setError('No record ID specified for this view.');
      setLoading(false);
    }
  }, [recordId, formType]);

  const handlePrint = () => {
    window.print();
  };

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-screen bg-slate-50 text-slate-900">
        <Loader2 className="w-10 h-10 animate-spin text-teal-600 mb-4" />
        <p className="text-slate-600 text-sm font-medium">Retrieving registry records across 13 tables...</p>
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex flex-col items-center justify-center min-h-screen bg-slate-50 text-slate-900 p-6">
        <div className="max-w-md w-full bg-white border border-slate-200 p-6 rounded-2xl shadow-sm text-center">
          <p className="text-rose-600 font-bold mb-3">Error Loading Assessment</p>
          <p className="text-slate-600 text-sm mb-6">{error}</p>
          <button
            onClick={handleGoBack}
            className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl transition-all inline-flex items-center gap-2 cursor-pointer text-xs font-bold"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Return to Patient Portfolio
          </button>
        </div>
      </div>
    );
  }

  const HFForm = hf;

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col font-sans print:bg-white print:text-black">
      {/* Print-specific style block */}
      <style dangerouslySetInnerHTML={{ __html: `
        /* General High Contrast styles for disabled fields */
        input:disabled, select:disabled, textarea:disabled,
        input[disabled], select[disabled], textarea[disabled] {
          color: #0f172a !important; /* text-slate-900 */
          -webkit-text-fill-color: #0f172a !important;
          opacity: 1 !important;
          background-color: #f8fafc !important; /* bg-slate-50 */
        }
        input[type="radio"], input[type="checkbox"] {
          accent-color: #000000 !important;
        }
        input[type="radio"]:disabled, input[type="checkbox"]:disabled {
          opacity: 1 !important;
          accent-color: #000000 !important;
        }
        input[type="radio"]:disabled:checked {
          background-image: url("data:image/svg+xml,%3csvg xmlns='http://www.w3.org/2000/svg' viewBox='-4 -4 8 8'%3e%3ccircle r='2.5' fill='%23fff'/%3e%3c/svg%3e") !important;
          background-color: #000000 !important;
          border-color: #000000 !important;
          opacity: 1 !important;
        }
        input[type="checkbox"]:disabled:checked {
          background-image: url("data:image/svg+xml,%3csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 20 20'%3e%3cpath fill='none' stroke='%23fff' stroke-linecap='round' stroke-linejoin='round' stroke-width='3' d='m6 10 3 3 6-6'/%3e%3c/svg%3e") !important;
          background-color: #000000 !important;
          border-color: #000000 !important;
          opacity: 1 !important;
        }
        .text-slate-400 {
          color: #000000 !important;
        }
        label, .option-card-active {
          border-color: #e2e8f0 !important;
          box-shadow: none !important;
          --tw-ring-color: transparent !important;
          --tw-ring-shadow: none !important;
        }
        
        @media print {
          header, footer, aside, .no-print, button {
            display: none !important;
          }
          body, .print-container {
            background: white !important;
            color: black !important;
            padding: 0 !important;
            margin: 0 !important;
            max-width: 100% !important;
            width: 100% !important;
            box-shadow: none !important;
          }
          .bg-slate-800, .bg-slate-950, .bg-teal-950 {
            background-color: transparent !important;
            color: black !important;
            border-color: #000000 !important;
          }
          .border-slate-800, .border-teal-900 {
            border-color: #000000 !important;
          }
          fieldset {
            border: none !important;
            padding: 0 !important;
            margin: 0 !important;
          }
          label, .border-slate-200, .border-slate-300 {
            border-color: #cbd5e1 !important;
            box-shadow: none !important;
          }
          * {
            --tw-ring-color: transparent !important;
            --tw-ring-shadow: none !important;
          }
          @page {
            size: A4;
            margin: 1.5cm;
          }
        }
      `}} />

      {/* Top bar (Hidden when printing) */}
      <header className={`no-print ${formType === 'STEMI' ? 'bg-red-950 border-red-900' : (formType === 'NSTEMI' ? 'bg-orange-950 border-orange-900' : 'bg-teal-950 border-teal-900')} text-white border-b shrink-0 shadow-sm relative z-20 px-4 py-3.5 sm:px-6 lg:px-8`}>
        <div className="max-w-7xl mx-auto flex items-center justify-between flex-wrap gap-4">
          <div className="flex items-center gap-3">
            <button
              onClick={handleGoBack}
              className="p-1.5 bg-slate-950/40 hover:bg-slate-950/60 text-white rounded-lg transition-colors cursor-pointer flex items-center justify-center mr-1"
              title="Go Back to Master Patient Portfolio"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <div className={`p-2 ${formType === 'STEMI' ? 'bg-red-500/20 text-red-400' : (formType === 'NSTEMI' ? 'bg-orange-500/20 text-orange-400' : 'bg-teal-500/20 text-teal-400')} rounded-lg`}>
              <FileText className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-white tracking-tight flex items-center gap-1.5">
                <span>View Existing Entry: {formType === 'STEMI' ? 'STEMI Emergency Event Form' : (formType === 'NSTEMI' ? 'NSTEMI Clinical Event Form' : 'Heart Failure (HF) Clinical Form')}</span>
              </h1>
              <p className="text-[10px] text-slate-300 mt-0.5">
                Patient Reference: {patientRecord?.patient?.name} ({patientRecord?.patient?.mrNo}) • {formType === 'STEMI' ? 'STEMI Registry' : (formType === 'NSTEMI' ? 'NSTEMI Registry' : 'CARE CHF Assessment & Cohort Tracking')}
              </p>
            </div>
          </div>

          <button
            disabled={!canPrintClinicalReport}
            onClick={canPrintClinicalReport ? handlePrint : undefined}
            className={`px-4 py-2 border rounded-xl transition-all flex items-center gap-2 shadow-sm animate-fadeIn ${
              !canPrintClinicalReport
                ? 'bg-slate-800/60 text-slate-400 border-slate-700 cursor-not-allowed opacity-60'
                : 'bg-blue-600 hover:bg-blue-700 active:scale-95 text-white border-blue-500 cursor-pointer'
            }`}
            title={!canPrintClinicalReport ? 'Disabled: requires Clinical Reports Export & Print (View) permission' : 'Print / Export to PDF'}
          >
            <Printer className="w-4 h-4" /> Print / Export to PDF
          </button>
        </div>
      </header>

      {/* Main Form Content Container */}
      <div className="print-container max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 flex-1 w-full">
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden p-6 text-black">
          {patientRecord && assessmentData && (
            formType === 'STEMI' ? (
              <div className="pointer-events-none select-none opacity-95">
                <STEMIForm
                  patientRecord={patientRecord}
                  patient={patientRecord.patient}
                  editingRecord={assessmentData}
                  readOnly={true}
                />
              </div>
            ) : formType === 'NSTEMI' ? (
              <div className="pointer-events-none select-none opacity-95">
                <NSTEMIForm
                  patientRecord={patientRecord}
                  patient={patientRecord.patient}
                  editingRecord={assessmentData}
                  readOnly={true}
                />
              </div>
            ) : (
              <HFForm
                patientRecord={patientRecord}
                editingRecord={assessmentData}
                onCompletionChange={() => {}}
                readOnly={true}
                viewMode="detailed"
              />
            )
          )}
        </div>
      </div>
    </div>
  );
}
