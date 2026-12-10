import React, { useRef } from 'react';
import { formatDateForDisplay } from '../../utils/dateUtils';
import {
  X,
  Printer,
  Heart,
  Activity,
  AlertTriangle,
  Clock,
  ShieldCheck,
  CheckCircle,
  Pill,
  Award,
  FileText,
  User,
  Calendar,
  Stethoscope,
  Zap,
  Flame,
  Droplets,
  TrendingUp,
  Building,
  Info
} from 'lucide-react';
import { formatDateForDisplay } from '../../utils/dateUtils';
import { calculateAge } from '../../utils/calculateAge';

export default function PatientCaseSummaryModal({ isOpen, onClose, record }) {
  const printRef = useRef(null);

  if (!isOpen || !record) return null;

  const patient = record.patient || {};
  const comorbidities = record.comorbidities || {};
  const hfAssessments = Array.isArray(record.hfAssessments) ? record.hfAssessments : [];
  const acsEvents = Array.isArray(record.acsEvents) ? record.acsEvents : [];
  const latestHf = hfAssessments[0] || {};
  const latestAcs = acsEvents[0] || {};

  // Patient Core Attributes
  const name = patient.name || 'Patient';
  const age = patient.age ?? (patient.dob ? calculateAge(patient.dob) : null);
  const gender = patient.gender || 'Not documented';
  const mrn = patient.mrNo || patient.mr_no || 'Not recorded';
  const uhid = patient.uhid || patient.uhi || 'Not recorded';
  const bloodGroup = patient.bloodGroup || patient.blood_group || 'Not recorded';
  const consultant = patient.primaryConsultant || patient.primary_consultant || 'Not recorded';
  const status = patient.status || patient.patient_status || 'ACTIVE';

  // Clinical Presentation Extraction / Synthesis
  const isStemi = acsEvents.some(e => e.eventType === 'STEMI' || e.registryType === 'STEMI') || (latestAcs.registryType === 'STEMI');
  const isNstemi = acsEvents.some(e => e.eventType === 'NSTEMI' || e.registryType === 'NSTEMI') || (latestAcs.registryType === 'NSTEMI');
  const hasHf = hfAssessments.length > 0;

  const primaryDiagnosis = isStemi
    ? 'ST-Elevation Myocardial Infarction (STEMI)'
    : isNstemi
      ? 'Non-ST-Elevation Myocardial Infarction (NSTEMI)'
      : hasHf
        ? 'Heart Failure Registry Pathway'
        : 'Cardiovascular Registry Case';

  // Vitals & Clinical Measurements (strictly from recorded fields, no synthetic defaults)
  const bpSys = latestHf.systolicBp ?? latestAcs.systolicBp ?? null;
  const bpDia = latestHf.diastolicBp ?? latestAcs.diastolicBp ?? null;
  const heartRate = latestHf.heartRate ?? latestAcs.heartRate ?? null;
  const respiratoryRate = latestHf.respiratoryRate ?? latestAcs.respiratoryRate ?? null;
  const spo2 = latestHf.spo2 ?? latestAcs.spo2 ?? null;
  const killipClass = latestAcs.killipClass || null;
  const nyhaClass = latestHf.nyhaClass || null;
  const lvef = latestHf.lvef ?? latestAcs.lvef ?? null;

  // Comorbidities Flags
  const hasHtn = comorbidities.hypertension === true || comorbidities.hypertension === 'Yes' || comorbidities.hypertension === 1 || patient.hypertension === true || patient.hypertension === 'Yes';
  const hasDm = comorbidities.diabetes === true || comorbidities.diabetes === 'Yes' || comorbidities.diabetes === 1 || patient.diabetes === true || patient.diabetes === 'Yes';
  const hasSmoking = comorbidities.smoking === true || comorbidities.smoking === 'Yes' || comorbidities.smoking === 1 || patient.smoking === true || patient.smoking === 'Yes';
  const hasRf = comorbidities.renalFailure === true || comorbidities.renalFailure === 'Yes' || comorbidities.renal_failure === true || patient.renalFailure === true || patient.renalFailure === 'Yes';
  const hasCopd = comorbidities.copd === true || comorbidities.copd === 'Yes';
  const hasCva = comorbidities.cva === true || comorbidities.cva === 'Yes';

  // Angiography / Interventions (strictly from recorded fields)
  const culpritVessel = latestAcs.culpritVessel || latestAcs.culpritArtery || null;
  const d2bTime = latestAcs.doorToBalloon ?? null;
  const d2nTime = latestAcs.doorToNeedle ?? null;
  const timiFlow = latestAcs.postProcTimiFlow || null;
  const stentDetails = latestAcs.stentDetails || null;
  const lesionSeverity = latestAcs.lesionSeverity || latestAcs.stenosisPercent || null;

  // Diagnostics & Narrative fields
  const chiefComplaint = latestAcs.chiefComplaint || latestHf.chiefComplaint || latestAcs.presentingSymptoms || null;
  const ecgFindings = latestAcs.ecgFindings || latestHf.ecgFindings || null;
  const troponinValue = latestAcs.troponin ?? latestAcs.troponinI ?? null;
  const bnpValue = latestHf.ntProBnp ?? latestHf.bnp ?? null;
  const creatinineValue = latestHf.creatinine ?? latestAcs.creatinine ?? null;

  // Outcomes & MACE flags
  const maceRecorded = acsEvents.length > 0 || hfAssessments.length > 0;
  const isDeceased = String(status).toUpperCase() === 'DECEASED' || latestAcs.death === 'Yes' || latestHf.maceDeath === 'Yes';
  const hasReinfarction = latestAcs.reinfarction === 'Yes' || latestHf.maceReinfarction === 'Yes';
  const hasStroke = latestAcs.stroke === 'Yes' || latestHf.maceStroke === 'Yes';
  const hasMajorBleeding = latestAcs.majorBleeding === 'Yes' || latestHf.maceBleeding === 'Yes';

  // Extract recorded discharge medications without fabricating defaults
  const rawMeds = []
    .concat(Array.isArray(latestHf.medications) ? latestHf.medications : [])
    .concat(Array.isArray(latestAcs.medications) ? latestAcs.medications : [])
    .filter(Boolean)
    .map((m) => (typeof m === 'string' ? m : (m.drugName || m.name || m.medication || [m.class, m.dose].filter(Boolean).join(' '))))
    .filter(Boolean);
  const recordedMeds = Array.from(new Set(rawMeds));

  // Isolated Iframe Print Handler (prevents printing background app shell)
  const handlePrint = () => {
    const contentEl = printRef.current;
    if (!contentEl) {
      window.print();
      return;
    }
    const iframe = document.createElement('iframe');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    document.body.appendChild(iframe);

    const doc = iframe.contentDocument || iframe.contentWindow?.document;
    if (!doc) {
      document.body.removeChild(iframe);
      window.print();
      return;
    }

    const styles = Array.from(document.querySelectorAll('style, link[rel="stylesheet"]'))
      .map((node) => node.outerHTML)
      .join('\n');

    doc.open();
    doc.write(`<!DOCTYPE html><html><head><title>Clinical Case Summary</title>${styles}</head><body class="bg-white p-4">${contentEl.outerHTML}</body></html>`);
    doc.close();

    const cleanup = () => {
      try { document.body.removeChild(iframe); } catch (_) {}
    };
    const win = iframe.contentWindow;
    if (win) {
      win.onafterprint = cleanup;
      setTimeout(() => {
        win.focus();
        win.print();
        setTimeout(cleanup, 1500);
      }, 250);
    } else {
      cleanup();
    }
  };

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/70 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5 print:p-0 print:bg-white print:static">
      <div 
        ref={printRef}
        className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-5xl overflow-hidden flex flex-col max-h-[92vh] print:max-h-none print:shadow-none print:border-none print:rounded-none"
      >
        {/* =========================================================================
            HEADER ACTIONS & HOSPITAL LETTERHEAD
           ========================================================================= */}
        <div className="bg-slate-900 text-white px-6 py-4 flex items-center justify-between border-b border-slate-800 print:bg-white print:text-slate-900 print:border-b-2 print:border-slate-800 print:px-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-teal-600 flex items-center justify-center text-white print:bg-slate-900">
              <Heart className="w-6 h-6 animate-pulse" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-xs font-black tracking-widest text-teal-400 uppercase print:text-teal-700">
                  CARE CARDIOVASCULAR REGISTRY SYSTEM
                </span>
                <span className="text-[10px] px-2 py-0.5 rounded bg-teal-900/60 text-teal-300 font-mono font-bold border border-teal-700/60 print:border-slate-400 print:text-slate-700">
                  CLINICAL CASE DOSSIER
                </span>
              </div>
              <h1 className="text-base sm:text-lg font-black text-white tracking-tight print:text-slate-900">
                Patient Case Presentation & Comprehensive Clinical Summary
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2.5 print:hidden">
            <button
              onClick={handlePrint}
              className="px-3.5 py-1.5 bg-slate-800 hover:bg-slate-700 text-teal-300 hover:text-white rounded-lg text-xs font-bold transition flex items-center gap-1.5 border border-slate-700 cursor-pointer shadow-xs"
              title="Print Case Presentation Document"
            >
              <Printer className="w-4 h-4" />
              <span>Print / Export PDF</span>
            </button>
            <button
              onClick={onClose}
              className="p-1.5 bg-slate-800 hover:bg-rose-950/60 text-slate-400 hover:text-rose-400 rounded-lg transition border border-slate-700 cursor-pointer"
              title="Close Case Summary"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Modal Scrollable Body */}
        <div className="overflow-y-auto p-6 space-y-6 text-slate-800 text-xs sm:text-sm print:overflow-visible print:p-0">
          
          {/* =========================================================================
              PATIENT IDENTITY & DEMOGRAPHICS BANNER
             ========================================================================= */}
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 sm:p-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 pb-3.5 mb-3.5">
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <h2 className="text-lg sm:text-xl font-black text-slate-900">{name}</h2>
                  <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-teal-100 text-teal-800 border border-teal-300">
                    {gender}, {age !== null && age !== undefined ? `${age} Years` : 'Age Not Recorded'}
                  </span>
                  <span className="px-2 py-0.5 rounded text-[11px] font-mono font-bold bg-rose-50 text-rose-700 border border-rose-200">
                    Blood: {bloodGroup}
                  </span>
                  <span className={`px-2 py-0.5 rounded text-[11px] font-bold border ${isDeceased ? 'bg-rose-50 text-rose-700 border-rose-200' : 'bg-emerald-50 text-emerald-700 border-emerald-200'}`}>
                    {isDeceased ? 'DECEASED' : status}
                  </span>
                </div>
                <p className="text-xs text-slate-500 mt-1 font-medium">
                  Primary Consultant: <strong className="text-slate-800">{consultant}</strong>
                </p>
              </div>

              <div className="flex items-center gap-4 text-xs font-mono">
                <div className="bg-white px-3 py-1.5 rounded-lg border border-slate-200 shadow-2xs">
                  <span className="text-[10px] text-slate-400 block font-bold">MRN</span>
                  <span className="text-slate-800 font-extrabold">{mrn}</span>
                </div>
                <div className="bg-white px-3 py-1.5 rounded-lg border border-slate-200 shadow-2xs">
                  <span className="text-[10px] text-slate-400 block font-bold">UHID</span>
                  <span className="text-slate-800 font-extrabold">{uhid}</span>
                </div>
              </div>
            </div>

            {/* Quick Registry Badges */}
            <div className="flex items-center gap-2 flex-wrap text-xs">
              <span className="font-bold text-slate-500 text-[11px] uppercase tracking-wider">Active Registries:</span>
              <span className={`px-2.5 py-1 rounded-md text-xs font-bold border ${isStemi ? 'bg-rose-50 text-rose-700 border-rose-200' : 'bg-slate-100 text-slate-400 border-slate-200'}`}>
                STEMI {isStemi ? '✓ Enrolled' : 'Inactive'}
              </span>
              <span className={`px-2.5 py-1 rounded-md text-xs font-bold border ${isNstemi ? 'bg-amber-50 text-amber-700 border-amber-200' : 'bg-slate-100 text-slate-400 border-slate-200'}`}>
                NSTEMI {isNstemi ? '✓ Enrolled' : 'Inactive'}
              </span>
              <span className={`px-2.5 py-1 rounded-md text-xs font-bold border ${hasHf ? 'bg-teal-50 text-teal-700 border-teal-200' : 'bg-slate-100 text-slate-400 border-slate-200'}`}>
                Heart Failure {hasHf ? `✓ Enrolled (${hfAssessments.length} Records)` : 'Inactive'}
              </span>
            </div>
          </div>

          {/* =========================================================================
              SECTION 1 & 2: CHIEF COMPLAINT (CC), HPI & PHYSICAL EXAMINATION (PE)
             ========================================================================= */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {/* Chief Complaint & HPI */}
            <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-2xs space-y-3">
              <div className="flex items-center gap-2 text-teal-800 font-black border-b border-slate-100 pb-2">
                <FileText className="w-4 h-4 text-teal-600" />
                <span className="uppercase text-xs tracking-wider">1. Chief Complaint (CC) & HPI</span>
              </div>
              <div className="space-y-2 text-xs leading-relaxed text-slate-700">
                <p>
                  <strong className="text-slate-900">Recorded Presentation / Diagnosis:</strong> {chiefComplaint || primaryDiagnosis}
                </p>
                <p>
                  <strong className="text-slate-900">Index Admission / Encounter:</strong>{' '}
                  {(latestAcs.admissionDate || latestHf.admissionDate || latestAcs.eventDate)
                    ? `Admitted / Recorded on ${formatDateForDisplay(latestAcs.admissionDate || latestHf.admissionDate || latestAcs.eventDate)}.`
                    : 'Admission date not recorded in structured summary.'}
                  {(latestAcs.dischargeDate || latestHf.dischargeDate)
                    ? ` Discharged on ${formatDateForDisplay(latestAcs.dischargeDate || latestHf.dischargeDate)}.`
                    : ''}
                </p>
                <div className="bg-slate-50 p-2.5 rounded-lg border border-slate-100 text-[11px] text-slate-600">
                  <span className="font-bold text-slate-800">Registry Records Available:</span>{' '}
                  {acsEvents.length} ACS event(s), {hfAssessments.length} Heart Failure assessment(s). Free-text HPI and ROS are not captured in structured registry tables.
                </div>
              </div>
            </div>

            {/* Physical Exam & Vitals */}
            <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-2xs space-y-3">
              <div className="flex items-center gap-2 text-teal-800 font-black border-b border-slate-100 pb-2">
                <Stethoscope className="w-4 h-4 text-teal-600" />
                <span className="uppercase text-xs tracking-wider">2. Recorded Vitals & Acuity</span>
              </div>
              <div className="grid grid-cols-3 gap-2 text-center text-xs">
                <div className="bg-slate-50 p-2 rounded-lg border border-slate-100">
                  <span className="text-[10px] text-slate-500 font-semibold block">Blood Pressure</span>
                  <span className="text-slate-900 font-black text-sm">{bpSys !== null && bpDia !== null ? `${bpSys}/${bpDia}` : 'Not recorded'}</span>
                  <span className="text-[9px] text-slate-400 block">mmHg</span>
                </div>
                <div className="bg-slate-50 p-2 rounded-lg border border-slate-100">
                  <span className="text-[10px] text-slate-500 font-semibold block">Heart Rate</span>
                  <span className="text-slate-900 font-black text-sm">{heartRate ?? 'Not recorded'}</span>
                  <span className="text-[9px] text-slate-400 block">bpm</span>
                </div>
                <div className="bg-slate-50 p-2 rounded-lg border border-slate-100">
                  <span className="text-[10px] text-slate-500 font-semibold block">Oxygen Sat (SpO2)</span>
                  <span className="text-slate-900 font-black text-sm">{spo2 !== null ? `${spo2}%` : 'Not recorded'}</span>
                  <span className="text-[9px] text-slate-400 block">documented</span>
                </div>
              </div>

              <div className="space-y-1.5 text-xs text-slate-700 pt-1">
                <p><strong className="text-slate-900">Respiratory Rate:</strong> {respiratoryRate !== null ? `${respiratoryRate}/min` : 'Not recorded'}</p>
                <p><strong className="text-slate-900">LVEF (Echocardiogram):</strong> {lvef !== null ? `${lvef}%` : 'Not recorded'}</p>
                <div className="flex items-center justify-between bg-teal-50/70 p-2 rounded-lg border border-teal-200/80 text-[11px] text-teal-900 font-bold">
                  <span>Acuity Stratification:</span>
                  <span>Killip {killipClass || 'N/A'} | NYHA {nyhaClass || 'N/A'}</span>
                </div>
              </div>
            </div>
          </div>

          {/* =========================================================================
              SECTION 3 & 4: PAST MEDICAL HISTORY (PMH) & DIAGNOSTIC WORKUP
             ========================================================================= */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {/* PMH & Risk Factors */}
            <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-2xs space-y-3">
              <div className="flex items-center gap-2 text-teal-800 font-black border-b border-slate-100 pb-2">
                <ShieldCheck className="w-4 h-4 text-teal-600" />
                <span className="uppercase text-xs tracking-wider">3. Past Medical History (PMH) & Risk Factors</span>
              </div>
              <div className="grid grid-cols-2 gap-2 text-xs">
                <div className="flex items-center gap-2 p-1.5 rounded bg-slate-50 border border-slate-100">
                  <span className={`w-2 h-2 rounded-full ${hasHtn ? 'bg-orange-500' : 'bg-slate-300'}`}></span>
                  <span className="font-semibold text-slate-700">Hypertension:</span>
                  <span className="font-bold ml-auto">{hasHtn ? 'Yes' : 'No'}</span>
                </div>
                <div className="flex items-center gap-2 p-1.5 rounded bg-slate-50 border border-slate-100">
                  <span className={`w-2 h-2 rounded-full ${hasDm ? 'bg-sky-500' : 'bg-slate-300'}`}></span>
                  <span className="font-semibold text-slate-700">Diabetes Mellitus:</span>
                  <span className="font-bold ml-auto">{hasDm ? 'Yes' : 'No'}</span>
                </div>
                <div className="flex items-center gap-2 p-1.5 rounded bg-slate-50 border border-slate-100">
                  <span className={`w-2 h-2 rounded-full ${hasSmoking ? 'bg-slate-600' : 'bg-slate-300'}`}></span>
                  <span className="font-semibold text-slate-700">Tobacco / Smoker:</span>
                  <span className="font-bold ml-auto">{hasSmoking ? 'Yes' : 'No'}</span>
                </div>
                <div className="flex items-center gap-2 p-1.5 rounded bg-slate-50 border border-slate-100">
                  <span className={`w-2 h-2 rounded-full ${hasRf ? 'bg-rose-500' : 'bg-slate-300'}`}></span>
                  <span className="font-semibold text-slate-700">Renal Failure:</span>
                  <span className="font-bold ml-auto">{hasRf ? 'Yes' : 'No'}</span>
                </div>
                <div className="flex items-center gap-2 p-1.5 rounded bg-slate-50 border border-slate-100">
                  <span className={`w-2 h-2 rounded-full ${hasCopd ? 'bg-teal-500' : 'bg-slate-300'}`}></span>
                  <span className="font-semibold text-slate-700">COPD / Asthma:</span>
                  <span className="font-bold ml-auto">{hasCopd ? 'Yes' : 'No'}</span>
                </div>
                <div className="flex items-center gap-2 p-1.5 rounded bg-slate-50 border border-slate-100">
                  <span className={`w-2 h-2 rounded-full ${hasCva ? 'bg-indigo-500' : 'bg-slate-300'}`}></span>
                  <span className="font-semibold text-slate-700">Prior Stroke / CVA:</span>
                  <span className="font-bold ml-auto">{hasCva ? 'Yes' : 'No'}</span>
                </div>
              </div>
              <div className="text-[11px] text-slate-600 bg-slate-50 p-2 rounded-lg border border-slate-100">
                <span className="font-bold text-slate-800">Allergies & ADRs:</span> Not systematically recorded in structured registry data; verify allergies in clinical chart prior to prescribing.
              </div>
            </div>

            {/* Diagnostic & Laboratory Profile */}
            <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-2xs space-y-3">
              <div className="flex items-center gap-2 text-teal-800 font-black border-b border-slate-100 pb-2">
                <Activity className="w-4 h-4 text-teal-600" />
                <span className="uppercase text-xs tracking-wider">4. Diagnostic & Laboratory Profile</span>
              </div>
              <div className="space-y-2 text-xs">
                <div className="flex items-center justify-between border-b border-slate-100 pb-1">
                  <span className="text-slate-600 font-medium">12-Lead Electrocardiogram (ECG):</span>
                  <span className="font-bold text-slate-900 text-right">{ecgFindings || 'Not recorded'}</span>
                </div>
                <div className="flex items-center justify-between border-b border-slate-100 pb-1">
                  <span className="text-slate-600 font-medium">High-Sensitivity Troponin-I:</span>
                  <span className="font-bold text-slate-900">{troponinValue !== null ? troponinValue : 'Not recorded'}</span>
                </div>
                <div className="flex items-center justify-between border-b border-slate-100 pb-1">
                  <span className="text-slate-600 font-medium">NT-proBNP / BNP Biomarker:</span>
                  <span className="font-bold text-slate-900">{bnpValue !== null ? `${bnpValue} pg/mL` : 'Not recorded'}</span>
                </div>
                <div className="flex items-center justify-between border-b border-slate-100 pb-1">
                  <span className="text-slate-600 font-medium">Serum Creatinine:</span>
                  <span className="font-bold text-slate-900">{creatinineValue !== null ? `${creatinineValue} mg/dL` : 'Not recorded'}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-600 font-medium">Transthoracic Echocardiogram (Echo):</span>
                  <span className="font-bold text-teal-700 font-mono">{lvef !== null ? `LVEF: ${lvef}%` : 'Not recorded'}</span>
                </div>
              </div>
            </div>
          </div>

          {/* =========================================================================
              SECTION 5: CLINICAL COURSE & PROCEDURAL INTERVENTIONS
             ========================================================================= */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 shadow-2xs space-y-3">
            <div className="flex items-center justify-between border-b border-slate-100 pb-2">
              <div className="flex items-center gap-2 text-teal-800 font-black">
                <Clock className="w-4 h-4 text-teal-600" />
                <span className="uppercase text-xs tracking-wider">5. Hospital Clinical Course & Procedural Interventions</span>
              </div>
              <span className={`text-[11px] font-bold px-2 py-0.5 rounded border ${
                d2bTime !== null && Number(d2bTime) <= 90
                  ? 'text-emerald-700 bg-emerald-50 border-emerald-200'
                  : 'text-slate-600 bg-slate-50 border-slate-200'
              }`}>
                {d2bTime !== null
                  ? (Number(d2bTime) <= 90 ? 'Primary PCI <= 90m Met' : 'Primary PCI > 90m')
                  : 'Structured Intervention Summary'}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <div className="bg-slate-50 p-3 rounded-lg border border-slate-100">
                <span className="text-[10px] text-slate-500 font-bold block uppercase">Reperfusion Strategy</span>
                <span className="text-sm font-black text-slate-900 mt-0.5 block">
                  {latestAcs.reperfusionStrategy || (isStemi ? 'STEMI Pathway' : isNstemi ? 'NSTEMI Pathway' : hasHf ? 'HF Medical Pathway' : 'Not recorded')}
                </span>
                <span className="text-[11px] text-slate-500 mt-1 block">
                  Door-to-Balloon: <strong>{d2bTime !== null ? `${d2bTime} mins` : 'Not recorded'}</strong>
                  {d2nTime !== null ? ` | D2N: ${d2nTime} mins` : ''}
                </span>
              </div>
              <div className="bg-slate-50 p-3 rounded-lg border border-slate-100">
                <span className="text-[10px] text-slate-500 font-bold block uppercase">Culprit Anatomy</span>
                <span className="text-sm font-black text-slate-900 mt-0.5 block">{culpritVessel || 'Not recorded'}</span>
                <span className="text-[11px] text-slate-500 mt-1 block">Lesion Severity: <strong>{lesionSeverity || 'Not recorded'}</strong></span>
              </div>
              <div className="bg-slate-50 p-3 rounded-lg border border-slate-100">
                <span className="text-[10px] text-slate-500 font-bold block uppercase">Flow Restoration</span>
                <span className="text-sm font-black text-slate-900 mt-0.5 block">{timiFlow || 'Not recorded'}</span>
                <span className="text-[11px] text-slate-500 mt-1 block">Stent / Device: <strong>{stentDetails || 'Not recorded'}</strong></span>
              </div>
            </div>

            <p className="text-xs text-slate-600 leading-relaxed pt-1">
              <strong>Recorded Procedural Summary:</strong>{' '}
              {acsEvents.length === 0
                ? 'No ACS procedural record is logged for this patient.'
                : `Pathway: ${primaryDiagnosis}. ${culpritVessel ? `Culprit vessel: ${culpritVessel}. ` : ''}${d2bTime !== null ? `Door-to-Balloon: ${d2bTime} mins. ` : ''}${timiFlow ? `Post-procedure TIMI flow: ${timiFlow}. ` : ''}${stentDetails ? `Implanted stent: ${stentDetails}.` : 'Procedural details limited to fields entered in the registry.'}`}
            </p>
          </div>

          {/* =========================================================================
              SECTION 6 & 7: ASSESSMENT & IN-HOSPITAL MACE SURVEILLANCE
             ========================================================================= */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {/* Assessment & Problem List */}
            <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-2xs space-y-3">
              <div className="flex items-center gap-2 text-teal-800 font-black border-b border-slate-100 pb-2">
                <Award className="w-4 h-4 text-teal-600" />
                <span className="uppercase text-xs tracking-wider">6. Assessment & Prioritized Problem List</span>
              </div>
              <ol className="list-decimal list-inside space-y-2 text-xs text-slate-700">
                <li>
                  <strong className="text-slate-900">Primary Diagnosis:</strong> {primaryDiagnosis}
                </li>
                <li>
                  <strong className="text-slate-900">Cardiovascular Acuity:</strong> Killip {killipClass || 'N/A'}, NYHA {nyhaClass || 'N/A'}, LVEF {lvef !== null ? `${lvef}%` : 'Not recorded'}.
                </li>
                <li>
                  <strong className="text-slate-900">Vascular Risk & Metabolic Status:</strong> Hypertension: {hasHtn ? 'Yes' : 'No'}, Diabetes: {hasDm ? 'Yes' : 'No'}, Smoking: {hasSmoking ? 'Yes' : 'No'}, Renal Failure: {hasRf ? 'Yes' : 'No'}.
                </li>
                <li>
                  <strong className="text-slate-900">Clinical Follow-Up Targets:</strong> Review outpatient BP control, lipid management, and guideline medication adherence during scheduled follow-up contacts.
                </li>
              </ol>
            </div>

            {/* In-Hospital Outcomes & MACE Surveillance */}
            <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-2xs space-y-3">
              <div className="flex items-center gap-2 text-teal-800 font-black border-b border-slate-100 pb-2">
                <ShieldCheck className="w-4 h-4 text-teal-600" />
                <span className="uppercase text-xs tracking-wider">7. In-Hospital MACE Endpoints Surveillance</span>
              </div>
              <div className="grid grid-cols-2 gap-2 text-xs">
                <div className={`p-2 rounded-lg border ${isDeceased ? 'bg-rose-50 border-rose-200' : maceRecorded ? 'bg-emerald-50 border-emerald-100' : 'bg-slate-50 border-slate-200'}`}>
                  <span className={`text-[10px] font-bold block uppercase ${isDeceased ? 'text-rose-800' : maceRecorded ? 'text-emerald-800' : 'text-slate-600'}`}>Mortality Endpoint</span>
                  <span className={`font-black text-sm ${isDeceased ? 'text-rose-900' : maceRecorded ? 'text-emerald-900' : 'text-slate-700'}`}>
                    {isDeceased ? 'Deceased' : maceRecorded ? 'Survived' : 'Not recorded'}
                  </span>
                  <span className={`text-[9px] block mt-0.5 ${isDeceased ? 'text-rose-700' : maceRecorded ? 'text-emerald-700' : 'text-slate-500'}`}>
                    {isDeceased ? 'Death flag / DECEASED status recorded' : maceRecorded ? 'No in-hospital death flagged' : 'No clinical event records'}
                  </span>
                </div>
                <div className={`p-2 rounded-lg border ${hasReinfarction ? 'bg-rose-50 border-rose-200' : maceRecorded ? 'bg-emerald-50 border-emerald-100' : 'bg-slate-50 border-slate-200'}`}>
                  <span className={`text-[10px] font-bold block uppercase ${hasReinfarction ? 'text-rose-800' : maceRecorded ? 'text-emerald-800' : 'text-slate-600'}`}>Target Vessel Re-MI</span>
                  <span className={`font-black text-sm ${hasReinfarction ? 'text-rose-900' : maceRecorded ? 'text-emerald-900' : 'text-slate-700'}`}>
                    {hasReinfarction ? 'Recorded (Yes)' : maceRecorded ? 'No' : 'Not recorded'}
                  </span>
                  <span className={`text-[9px] block mt-0.5 ${hasReinfarction ? 'text-rose-700' : maceRecorded ? 'text-emerald-700' : 'text-slate-500'}`}>
                    {hasReinfarction ? 'Reinfarction logged' : maceRecorded ? 'No recurrent MI logged' : 'Awaiting clinical event log'}
                  </span>
                </div>
                <div className={`p-2 rounded-lg border ${hasStroke ? 'bg-rose-50 border-rose-200' : maceRecorded ? 'bg-emerald-50 border-emerald-100' : 'bg-slate-50 border-slate-200'}`}>
                  <span className={`text-[10px] font-bold block uppercase ${hasStroke ? 'text-rose-800' : maceRecorded ? 'text-emerald-800' : 'text-slate-600'}`}>Cerebrovascular Event</span>
                  <span className={`font-black text-sm ${hasStroke ? 'text-rose-900' : maceRecorded ? 'text-emerald-900' : 'text-slate-700'}`}>
                    {hasStroke ? 'Recorded (Yes)' : maceRecorded ? 'No' : 'Not recorded'}
                  </span>
                  <span className={`text-[9px] block mt-0.5 ${hasStroke ? 'text-rose-700' : maceRecorded ? 'text-emerald-700' : 'text-slate-500'}`}>
                    {hasStroke ? 'Stroke / CVA logged' : maceRecorded ? 'No stroke / CVA logged' : 'Awaiting clinical event log'}
                  </span>
                </div>
                <div className={`p-2 rounded-lg border ${hasMajorBleeding ? 'bg-rose-50 border-rose-200' : maceRecorded ? 'bg-emerald-50 border-emerald-100' : 'bg-slate-50 border-slate-200'}`}>
                  <span className={`text-[10px] font-bold block uppercase ${hasMajorBleeding ? 'text-rose-800' : maceRecorded ? 'text-emerald-800' : 'text-slate-600'}`}>Major Bleeding</span>
                  <span className={`font-black text-sm ${hasMajorBleeding ? 'text-rose-900' : maceRecorded ? 'text-emerald-900' : 'text-slate-700'}`}>
                    {hasMajorBleeding ? 'Recorded (Yes)' : maceRecorded ? 'No' : 'Not recorded'}
                  </span>
                  <span className={`text-[9px] block mt-0.5 ${hasMajorBleeding ? 'text-rose-700' : maceRecorded ? 'text-emerald-700' : 'text-slate-500'}`}>
                    {hasMajorBleeding ? 'Bleeding event logged' : maceRecorded ? 'No major bleeding logged' : 'Awaiting clinical event log'}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* =========================================================================
              SECTION 8: DISCHARGE MEDICATION REGIMEN (GDMT)
             ========================================================================= */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 shadow-2xs space-y-3">
            <div className="flex items-center justify-between border-b border-slate-100 pb-2">
              <div className="flex items-center gap-2 text-teal-800 font-black">
                <Pill className="w-4 h-4 text-teal-600" />
                <span className="uppercase text-xs tracking-wider">8. Recorded Guideline / Discharge Medications</span>
              </div>
              <span className="text-[11px] font-bold text-purple-700 bg-purple-50 px-2 py-0.5 rounded border border-purple-200">
                Registry Medication Log
              </span>
            </div>

            {recordedMeds.length > 0 ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3 text-xs">
                {recordedMeds.map((med, idx) => (
                  <div key={`${med}-${idx}`} className="p-2.5 rounded-lg bg-slate-50 border border-slate-200/80">
                    <span className="text-[10px] font-bold text-teal-700 uppercase block">Documented Therapy</span>
                    <span className="font-extrabold text-slate-900 text-xs block mt-1">{med}</span>
                  </div>
                ))}
              </div>
            ) : (
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-600 italic">
                No structured discharge medication entries were attached to this summary record.
              </div>
            )}
          </div>

          {/* =========================================================================
              SECTION 9: EVIDENCE-BASED PLAN, EDUCATION & CLINICAL TAKEAWAY POINTS
             ========================================================================= */}
          <div className="bg-gradient-to-br from-slate-900 via-slate-800 to-slate-900 text-white rounded-xl p-5 shadow-md space-y-4 print:bg-slate-100 print:text-slate-900 print:border print:border-slate-300">
            <div className="flex items-center justify-between border-b border-slate-700 print:border-slate-400 pb-2">
              <div className="flex items-center gap-2 font-black text-teal-400 print:text-teal-800">
                <Award className="w-4 h-4" />
                <span className="uppercase text-xs tracking-wider">9. Case Summary Highlights & Follow-Up Plan</span>
              </div>
              <span className="text-[10px] font-mono text-slate-400 font-bold print:text-slate-600">
                Registry-Derived Record
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs leading-relaxed">
              <div className="bg-slate-800/80 print:bg-white p-3 rounded-lg border border-slate-700 print:border-slate-300">
                <span className="text-teal-300 print:text-teal-700 font-black block text-xs mb-1">
                  1. Pathway & Reperfusion
                </span>
                <p className="text-slate-300 print:text-slate-700 text-[11px]">
                  {primaryDiagnosis}. {d2bTime !== null ? `Door-to-Balloon recorded at ${d2bTime} mins.` : 'No Door-to-Balloon time recorded.'} {lvef !== null ? `Documented LVEF: ${lvef}%.` : 'LVEF not documented.'}
                </p>
              </div>
              <div className="bg-slate-800/80 print:bg-white p-3 rounded-lg border border-slate-700 print:border-slate-300">
                <span className="text-teal-300 print:text-teal-700 font-black block text-xs mb-1">
                  2. Medications & Outcome
                </span>
                <p className="text-slate-300 print:text-slate-700 text-[11px]">
                  {recordedMeds.length > 0 ? `${recordedMeds.length} medication item(s) recorded in summary.` : 'No medication items attached in summary.'}{' '}
                  Vital status: {isDeceased ? 'Deceased.' : status}.
                </p>
              </div>
              <div className="bg-slate-800/80 print:bg-white p-3 rounded-lg border border-slate-700 print:border-slate-300">
                <span className="text-teal-300 print:text-teal-700 font-black block text-xs mb-1">
                  3. Follow-Up Continuum
                </span>
                <p className="text-slate-300 print:text-slate-700 text-[11px]">
                  {isDeceased
                    ? 'Outpatient follow-up schedule closed due to recorded deceased status.'
                    : 'Track scheduled cardiology outpatient milestones, lab surveillance, and guideline medication adherence in the Follow-Up tab.'}
                </p>
              </div>
            </div>

            <div className="text-[11px] text-slate-400 print:text-slate-600 pt-1 border-t border-slate-700/60 print:border-slate-300 flex flex-wrap items-center justify-between gap-2">
              <span>Case Document Generated on: <strong>{formatDateForDisplay(new Date())}</strong></span>
              <span>Prepared for: <strong>Academic Clinical Case Conference & Hospital Quality Audit</strong></span>
            </div>
          </div>
        </div>

        {/* Modal Footer */}
        <div className="bg-slate-100 border-t border-slate-200 px-6 py-3 flex items-center justify-between text-xs text-slate-500 print:hidden">
          <span>CARE Clinical Registry Intelligence • Confidential Medical Record</span>
          <div className="flex items-center gap-2">
            <button
              onClick={handlePrint}
              className="px-3.5 py-1.5 bg-slate-800 hover:bg-slate-900 text-white rounded-lg text-xs font-bold transition flex items-center gap-1 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Print Summary</span>
            </button>
            <button
              onClick={onClose}
              className="px-3.5 py-1.5 bg-white hover:bg-slate-200 text-slate-700 rounded-lg text-xs font-bold border border-slate-300 transition cursor-pointer"
            >
              Close
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

