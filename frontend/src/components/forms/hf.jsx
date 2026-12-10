import React, { useState, forwardRef, useImperativeHandle, useMemo, useEffect } from 'react';
import { AlertCircle, ChevronLeft, ChevronRight, Check, Sparkles, Loader2 } from 'lucide-react';
import api from '../../../api/axios';
import useUniqueCheck from '../../hooks/useUniqueCheck';
import usePrimaryConsultants from '../../hooks/usePrimaryConsultants';
import { useAlert } from '../../context/AlertContext';
import { calculateAge } from '../../utils/calculateAge';
import SectionCard from './common/SectionCard';
import TextInput from './common/TextInput';
import NumberInput from './common/NumberInput';
import DateInput from './common/DateInput';
import TextArea from './common/TextArea';
import Select from './common/Select';
import RadioGroup from './common/RadioGroup';
import CheckboxGroup from './common/CheckboxGroup';
import FormField from './common/FormField';
import DrugTable from './common/DrugTable';
import FollowupAssessmentForm from './FollowupAssessmentForm';
import { validateField, getVitalsWarning } from '../../utils/validation';
import { formatIndianCurrency, sanitizeDecimal, sanitizePercentage, sanitizePositiveInteger } from '../../utils/formSanitizers';
import { formatDateForDisplay, formatDateTimeForDisplay, formatDateForDatabase, getLocalDateString } from '../../utils/dateUtils';
import {
  FORM_STYLES,
  INPUT_NORMAL_STYLES,
  INPUT_ERROR_STYLES,
  INPUT_DISABLED_STYLES,
  CHECKBOX_STYLES,
  RADIO_STYLES,
  LABEL_STYLES,
  SUBSECTION_HEADER_STYLES
} from './common/formStyles';

// Fallback top-level constant definitions inside hf.jsx to prevent any HMR or missing import ReferenceErrors permanently
export {
  FORM_STYLES,
  INPUT_NORMAL_STYLES,
  INPUT_ERROR_STYLES,
  INPUT_DISABLED_STYLES,
  CHECKBOX_STYLES,
  RADIO_STYLES,
  LABEL_STYLES,
  SUBSECTION_HEADER_STYLES
};

const ADMISSION_REASON_PRIMARY_OPTIONS = [
  { value: 'Heart Failure Exacerbation', label: 'Heart Failure Exacerbation / Volume Overload' },
  { value: 'Recurrent Angina / Ischemia', label: 'Recurrent Angina / Ischemia' },
  { value: 'Arrhythmia', label: 'Arrhythmia (VT/VF/AF)' },
  { value: 'Bleeding Complication', label: 'Bleeding Complication' },
  { value: 'Stent Thrombosis', label: 'Stent Thrombosis / Target Lesion Failure' },
  { value: 'Infection', label: 'Infection / Sepsis' },
  { value: 'Medication Non-adherence', label: 'Medication Non-adherence / Adverse Drug Reaction' },
  { value: 'Non-cardiovascular / Other', label: 'Non-cardiovascular / Other Medical Reason' }
];

const ADMISSION_REASON_OTHER_OPTIONS = [
  { value: 'Acute Coronary Syndrome', label: 'Acute Coronary Syndrome' },
  { value: 'Acute Decompensated Heart Failure', label: 'Acute Decompensated Heart Failure' },
  { value: 'Cardiogenic Shock', label: 'Cardiogenic Shock' },
  { value: 'Elective Procedure', label: 'Elective Procedure' },
  { value: 'Syncope / Bradyarrhythmia', label: 'Syncope / Bradyarrhythmia' },
  { value: 'Uncontrolled Hypertension', label: 'Uncontrolled Hypertension' }
];

const ALL_ADMISSION_REASON_VALUES = new Set([
  ...ADMISSION_REASON_PRIMARY_OPTIONS.map(o => o.value),
  ...ADMISSION_REASON_OTHER_OPTIONS.map(o => o.value)
]);

const parseAdmissionReasons = (val) => {
  if (!val) return [];
  const items = Array.isArray(val)
    ? val.map(v => String(v || '').trim())
    : String(val).split(',').map(v => v.trim());
  const seen = new Set();
  const out = [];
  for (const item of items) {
    if (item && !seen.has(item)) {
      seen.add(item);
      out.push(item);
    }
  }
  return out;
};

const normalizeSingleInputDate = (val) => {
  if (!val) return '';
  const s = String(val).trim();
  if (!s) return '';
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  if (/^\d{2}[-/]\d{2}[-/]\d{4}$/.test(s)) return formatDateForDatabase(s);
  return '';
};

function SecureDocThumbnail({ doc, onOpen }) {
  const [thumbUrl, setThumbUrl] = useState(null);

  useEffect(() => {
    let active = true;
    let objectUrl = null;
    if (!doc?.id) return undefined;

    api.get(`/documents/download/${doc.id}`, { responseType: 'blob' })
      .then((res) => {
        if (!active) return;
        objectUrl = URL.createObjectURL(res.data);
        setThumbUrl(objectUrl);
      })
      .catch(() => {
        if (active) setThumbUrl(null);
      });

    return () => {
      active = false;
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
    };
  }, [doc?.id]);

  if (!thumbUrl) {
    return (
      <span className="text-[10px] text-slate-400 italic">Loading preview...</span>
    );
  }

  return (
    <img
      src={thumbUrl}
      alt={doc.original_file_name}
      className="max-h-24 rounded border border-slate-200 object-contain hover:scale-105 transition-transform duration-200 cursor-pointer"
      onClick={() => onOpen(doc)}
    />
  );
}

function HFFormWizard({ activeSection, onSectionChange, sectionErrors, viewMode, children }) {
  const sections = React.Children.toArray(children).filter(React.isValidElement);
  const totalSteps = sections.length;
  const activeStep = Math.min(Math.max(activeSection, 0), Math.max(totalSteps - 1, 0));
  const isTabularView = viewMode === 'tabular';
  const scrollRef = React.useRef(null);

  const goToSection = (sectionIndex) => {
    onSectionChange(sectionIndex);
    requestAnimationFrame(() => {
      document.getElementById('hf-wizard-top')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  };

  const scrollStepper = (direction) => {
    if (scrollRef.current) {
      const scrollAmount = direction === 'left' ? -260 : 260;
      scrollRef.current.scrollBy({ left: scrollAmount, behavior: 'smooth' });
    }
  };

  useEffect(() => {
    if (scrollRef.current && isTabularView) {
      const activeEl = scrollRef.current.children[activeStep];
      if (activeEl) {
        activeEl.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
      }
    }
  }, [activeStep, isTabularView]);

  return (
    <div className="space-y-6">
      {isTabularView && (
        <div id="hf-wizard-top" className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 md:p-5 shadow-xs">
          {/* Header Summary */}
          <div className="mb-4 flex items-center justify-between gap-3">
            <div>
              <p className="text-xs font-bold uppercase tracking-wide text-slate-800">Heart Failure Assessment</p>
              <p className="mt-0.5 text-[11px] text-slate-500 font-medium">Step {activeStep + 1} of {totalSteps} • {sections[activeStep]?.props?.title?.replace(/^\d+\.\s*/, '') || ''}</p>
            </div>
            <span className="rounded-full bg-teal-50 px-3 py-1 text-[11px] font-bold text-teal-700 ring-1 ring-inset ring-teal-200 shadow-2xs">
              Step {activeStep + 1} of {totalSteps}
            </span>
          </div>

          {/* Stepper Flow Track */}
          <div className="relative flex items-center">
            {/* Scroll Left Button */}
            <button
              type="button"
              onClick={() => scrollStepper('left')}
              className="absolute left-0 z-10 p-1.5 rounded-full bg-white/90 border border-slate-200 text-slate-600 hover:text-teal-700 shadow-sm hover:bg-slate-50 transition-all focus:outline-none"
              title="Scroll Left"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>

            {/* Stepper Track Container (Hidden Native Scrollbars) */}
            <div
              ref={scrollRef}
              className="flex items-start w-full overflow-x-auto px-6 py-2 [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden scroll-smooth"
            >
              {sections.map((section, index) => {
                const hasError = sectionErrors.includes(index);
                const isActive = index === activeStep;
                const title = String(section.props.title || '').replace(/^\d+\.\s*/, '');

                return (
                  <div className="flex flex-col items-center flex-1 min-w-[7.5rem] md:min-w-[8.5rem] shrink-0" key={section.key ?? title}>
                    {/* Top Row: Left Line + Circle + Right Line */}
                    <div className="flex items-center w-full">
                      {/* Left Line */}
                      <div className={`h-0.5 flex-1 transition-colors ${index === 0 ? 'invisible' : (index <= activeStep ? 'bg-teal-600' : 'bg-slate-200')
                        }`} />

                      {/* Circle Indicator (No Checkmarks) */}
                      <button
                        type="button"
                        onClick={() => goToSection(index)}
                        aria-current={isActive ? 'step' : undefined}
                        className="relative z-10 shrink-0 focus:outline-none rounded-full transition-transform"
                      >
                        <span className={`flex h-8 w-8 items-center justify-center rounded-full border-2 text-xs transition-all ${hasError
                          ? 'border-red-500 bg-red-50 text-red-600 font-bold shadow-xs'
                          : isActive
                            ? 'border-teal-600 bg-teal-600 text-white font-black ring-4 ring-teal-100/80 scale-105 shadow-xs'
                            : 'border-slate-300 bg-white text-slate-500 font-medium hover:border-slate-400 hover:text-slate-700'
                          }`}>
                          {hasError ? '!' : index + 1}
                        </span>
                      </button>

                      {/* Right Line */}
                      <div className={`h-0.5 flex-1 transition-colors ${index === totalSteps - 1 ? 'invisible' : (index < activeStep ? 'bg-teal-600' : 'bg-slate-200')
                        }`} />
                    </div>

                    {/* Bottom Row: Text Label Centered */}
                    <button
                      type="button"
                      onClick={() => goToSection(index)}
                      className="mt-2 w-full text-center px-1 focus:outline-none"
                    >
                      <span className={`text-[11px] leading-tight block font-medium transition-colors ${hasError
                        ? 'text-red-600 font-bold'
                        : isActive
                          ? 'text-teal-800 font-extrabold'
                          : 'text-slate-500 hover:text-slate-700'
                        }`}>
                        {title}
                      </span>
                    </button>
                  </div>
                );
              })}
            </div>

            {/* Scroll Right Button */}
            <button
              type="button"
              onClick={() => scrollStepper('right')}
              className="absolute right-0 z-10 p-1.5 rounded-full bg-white/90 border border-slate-200 text-slate-600 hover:text-teal-700 shadow-sm hover:bg-slate-50 transition-all focus:outline-none"
              title="Scroll Right"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {sections.map((section, index) => (
        <div
          key={section.key ?? index}
          data-hf-step-index={index}
          hidden={isTabularView && index !== activeStep}
          className={!isTabularView && index > 1 ? 'section-card-optimized' : ''}
        >
          {section}
        </div>
      ))}

      {isTabularView && (
        <div className="flex items-center justify-between gap-3 border-t border-slate-200 pt-5">
          <button
            type="button"
            onClick={() => goToSection(activeStep - 1)}
            disabled={activeStep === 0}
            className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-700 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-45"
          >
            Previous
          </button>
          {activeStep < totalSteps - 1 ? (
            <button
              type="button"
              onClick={() => goToSection(activeStep + 1)}
              className="rounded-lg bg-teal-600 px-4 py-2 text-xs font-bold text-white shadow-sm transition-colors hover:bg-teal-700"
            >
              Next
            </button>
          ) : (
            <span className="text-[11px] font-semibold text-teal-700">Final step — use Verify &amp; Submit Registry below.</span>
          )}
        </div>
      )}
    </div>
  );
}

const REFERRING_DOCTORS = [
  'Dr. Ananth Rao',
  'Dr. Lalitha S.',
  'Dr. Priya Menon',
  'Dr. Rajesh Iyer',
  'Self / Direct',
  'Emergency Department',
  'General Medicine Clinic'
];

const HIGHEST_EDUCATION_OPTIONS = [
  'Primary',
  'Secondary',
  'Graduate',
  'Post Graduate',
  'None'
];

const INSURANCE_OPTIONS = [
  'Private Insurance',
  'Government Reimbursement',
  'Arogyasree',
  'Direct'
];

const PRECIPITATING_FACTORS_OPTIONS = [
  'Myocardial ischemia',
  'Atrial fibrillation',
  'Bradyarrhythmia',
  'Ventricular tachycardia',
  'Uncontrolled hypertension',
  'Infection',
  'Renal failure',
  'Anaemia',
  'Medication non adherence',
  'Excessive salt intake',
  'Excessive water ingestion',
  'Progressive worsening'
];

const HF_ETIOLOGY_CV = [
  'Ischemic',
  'Toxic (Alcohol, Cocaine, Chemotherapeutic)',
  'Idiopathic (Dilated)',
  'Hypertrophic',
  'Restrictive (Amyloid, Sarcoid)',
  'Valvular/ Rheumatic heart disease',
  'Hypertensive',
  'Tachycardia Induced',
  'Metabolic Diseases/Hemochromatosis/Wilson’s Disease',
  'HIV and Viral Cardiomyopathy',
  'Inflammatory cardiomyopathy',
  'Reduced EF with/wo previous MI'
];

const HF_ETIOLOGY_NON_CV = [
  'Pregnancy',
  'Thyroid Disease',
  'Pheochromocytoma',
  'Chronic Renal Disease'
];

const HF_ETIOLOGY_PULM = [
  'Cor Pulmonale secondary to COPD',
  'Pulmonary Hypertension'
];

const INVESTIGATION_OPTIONS = [
  'ECG',
  'Echocardiogram',
  'Chest X-Ray',
  'BNP / NT-proBNP',
  'Serum Creatinine',
  'Serum Potassium',
  'Hemoglobin',
  'TSH',
  'HbA1c',
  'Coronary Angiography'
];

const MACE_OPTIONS = [
  'Death',
  'Non-fatal MI',
  'Stroke',
  'HF Hospitalization',
  'Urgent Revascularization'
];

const COMORBIDITIES_OPTIONS = [
  'Associated CAD', 'Anemia',
  'Renal Failure', 'CVA',
  'Diabetes Mellitus', 'Severe musculoskeletal disease',
  'Hypertension', 'Cancer',
  'Valvular Disease', 'APD',
  'Asthma', 'Bleeding diathesis',
  'COPD', 'PVD',
  'OSA'
];

const RISK_FACTOR_OPTIONS = [
  'Smoking',
  'Alcohol'
];

const EDUCATION_OPTIONS = [
  'Diet / Salt restriction',
  'Daily weight monitoring',
  'Medication compliance',
  'Symptom recognition & action plan',
  'Fluid restriction counseling',
  'Exercise / activity guidance',
  'Smoking cessation',
  'Alcohol moderation',
  'Device therapy education',
  'Follow-up adherence'
];

const CONTRAINDICATION_OPTIONS = [
  'ACE-I intolerance',
  'ARB intolerance',
  'Beta-blocker intolerance',
  'MRA intolerance',
  'SGLT2i intolerance',
  'Diuretic resistance',
  'Renal dysfunction limiting therapy',
  'Hyperkalemia limiting MRA'
];

const DEVICE_TYPES = [
  'CRT-P',
  'CRT-D',
  'ICD-SC',
  'ICD-DC',
  'Dual Chamber Pacemaker',
  'Single Chamber Pacemaker',
  'Other'
];

function normalizeInsuranceModeForForm(val) {
  if (!val) return '';
  const trimmed = String(val).trim();
  const lower = trimmed.toLowerCase();
  if (lower === 'direct' || lower === 'direct cash / self-pay' || lower === 'self-pay / direct' || lower.startsWith('direct')) {
    return 'Direct';
  }
  if (lower === 'arogyasree' || lower === 'arogyasree scheme' || lower === 'aarogyasri' || lower.startsWith('arogyasree')) {
    return 'Arogyasree';
  }
  if (lower === 'government reimbursement' || lower.startsWith('government') || lower.startsWith('govt')) {
    return 'Government Reimbursement';
  }
  if (lower === 'private insurance' || lower.startsWith('private')) {
    return 'Private Insurance';
  }
  return trimmed;
}

const toNullableYesNo = (val) => (val === 'Yes' ? 'Yes' : (val === 'No' ? 'No' : null));

const hf = forwardRef(function hf(
  { patientRecord, editingRecord, onCompletionChange, readOnly: propsReadOnly = false, viewMode = 'detailed' },
  ref
) {
  const patient = patientRecord?.patient || {};
  const isDeleted = editingRecord?.is_deleted === 1 ||
    editingRecord?.is_deleted === true ||
    editingRecord?.is_deleted === '1' ||
    patientRecord?.is_deleted === 1 ||
    patientRecord?.is_deleted === true;
  const readOnly = propsReadOnly || isDeleted;
  const { showAlert } = useAlert();

  const handleOpenDocument = async (doc) => {
    if (!doc?.id) return;
    try {
      const response = await api.get(`/documents/download/${doc.id}`, {
        responseType: 'blob'
      });
      const blob = new Blob([response.data], {
        type: doc.mime_type || response.headers?.['content-type'] || 'application/octet-stream'
      });
      const blobUrl = URL.createObjectURL(blob);
      const win = window.open(blobUrl, '_blank', 'noopener,noreferrer');
      if (!win) {
        const link = document.createElement('a');
        link.href = blobUrl;
        link.download = doc.original_file_name || `document_${doc.id}`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
      }
      setTimeout(() => URL.revokeObjectURL(blobUrl), 60000);
    } catch (err) {
      console.error('Failed to open document:', err);
      showAlert({
        type: 'danger',
        title: 'Download Failed',
        message: err.response?.data?.message || 'Unable to load the selected document.'
      });
    }
  };

  const getClassification = (fieldName, valStr) => {
    if (valStr === undefined || valStr === null || String(valStr).trim() === '') {
      return { status: '', classNames: '', message: '' };
    }
    const val = parseFloat(valStr);
    if (isNaN(val)) {
      return { status: '', classNames: '', message: '' };
    }

    const isMale = !patient?.gender || patient?.gender?.toLowerCase().startsWith('m');

    if (fieldName === 'qrs') {
      if (val >= 120 || val < 80) return { status: 'abnormal', classNames: 'border-slate-300 bg-white text-rose-700', message: 'Abnormal' };
      if (val >= 110 && val < 120) return { status: 'borderline', classNames: 'border-slate-300 bg-white text-amber-700 font-semibold', message: 'Borderline' };
      return { status: 'normal', classNames: 'border-slate-300 bg-white text-emerald-700', message: 'Normal' };
    }

    if (fieldName === 'qt') {
      if (val < 350 || val > 460) return { status: 'abnormal', classNames: 'border-slate-300 bg-white text-rose-700', message: 'Abnormal' };
      if (val >= 441 && val <= 460) return { status: 'borderline', classNames: 'border-slate-300 bg-white text-amber-700 font-semibold', message: 'Borderline' };
      return { status: 'normal', classNames: 'border-slate-300 bg-white text-emerald-700', message: 'Normal' };
    }

    if (fieldName === 'qtc') {
      if (isMale) {
        if (val < 350 || val >= 451) return { status: 'abnormal', classNames: 'border-slate-300 bg-white text-rose-700', message: 'Abnormal (Men)' };
        if (val >= 431 && val <= 450) return { status: 'borderline', classNames: 'border-slate-300 bg-white text-amber-700 font-semibold', message: 'Borderline (Men)' };
        return { status: 'normal', classNames: 'border-slate-300 bg-white text-emerald-700', message: 'Normal (Men)' };
      } else {
        if (val < 350 || val >= 471) return { status: 'abnormal', classNames: 'border-slate-300 bg-white text-rose-700', message: 'Abnormal (Women)' };
        if (val >= 451 && val <= 470) return { status: 'borderline', classNames: 'border-slate-300 bg-white text-amber-700 font-semibold', message: 'Borderline (Women)' };
        return { status: 'normal', classNames: 'border-slate-300 bg-white text-emerald-700', message: 'Normal (Women)' };
      }
    }

    if (fieldName === 'ctRatio') {
      if (val < 0.35 || val > 0.55) return { status: 'abnormal', classNames: 'border-slate-300 bg-white text-rose-700', message: 'Abnormal (>0.55)' };
      if (val >= 0.51 && val <= 0.55) return { status: 'borderline', classNames: 'border-slate-300 bg-white text-amber-700 font-semibold', message: 'Borderline (0.51-0.55)' };
      return { status: 'normal', classNames: 'border-slate-300 bg-white text-emerald-700', message: 'Normal (<=0.50)' };
    }

    if (fieldName === 'ef') {
      if (val < 10 || val <= 40) return { status: 'abnormal', classNames: 'border-slate-300 bg-white text-rose-700', message: 'Abnormal (<=40%)' };
      if (val >= 41 && val <= 49) return { status: 'borderline', classNames: 'border-slate-300 bg-white text-amber-700 font-semibold', message: 'Borderline (41-49%)' };
      return { status: 'normal', classNames: 'border-slate-300 bg-white text-emerald-700', message: 'Normal (>=50%)' };
    }

    if (fieldName === 'eaRatio') {
      if (val < 0.7 || val > 2.0) return { status: 'abnormal', classNames: 'border-slate-300 bg-white text-rose-700', message: 'Abnormal' };
      if (val >= 0.7 && val < 0.8) return { status: 'borderline', classNames: 'border-slate-300 bg-white text-amber-700 font-semibold', message: 'Borderline (0.7-0.8)' };
      return { status: 'normal', classNames: 'border-slate-300 bg-white text-emerald-700', message: 'Normal (0.8-2.0)' };
    }

    if (fieldName === 'tapse') {
      if (val < 15 || val > 40) return { status: 'abnormal', classNames: 'border-slate-300 bg-white text-rose-700', message: 'Abnormal (<15 mm or >40 mm)' };
      if (val >= 15 && val <= 16) return { status: 'borderline', classNames: 'border-slate-300 bg-white text-amber-700 font-semibold', message: 'Borderline (15-16 mm)' };
      return { status: 'normal', classNames: 'border-slate-300 bg-white text-emerald-700', message: 'Normal (>=17 mm)' };
    }

    if (fieldName === 'eePrime') {
      if (val > 14) return { status: 'abnormal', classNames: 'border-slate-300 bg-white text-rose-700', message: 'Abnormal (>14)' };
      if (val >= 8 && val <= 14) return { status: 'borderline', classNames: 'border-slate-300 bg-white text-amber-700 font-semibold', message: 'Borderline (8-14)' };
      return { status: 'normal', classNames: 'border-slate-300 bg-white text-emerald-700', message: 'Normal (<8)' };
    }

    if (fieldName === 'eDecel') {
      if (val < 160 || val > 240) return { status: 'abnormal', classNames: 'border-slate-300 bg-white text-rose-700', message: 'Abnormal (<160 or >240)' };
      if (val >= 201 && val <= 240) return { status: 'borderline', classNames: 'border-slate-300 bg-white text-amber-700 font-semibold', message: 'Borderline (201-240 ms)' };
      return { status: 'normal', classNames: 'border-slate-300 bg-white text-emerald-700', message: 'Normal (160-200 ms)' };
    }

    if (fieldName === 'rvsp') {
      if (val > 40 || val < 15) return { status: 'abnormal', classNames: 'border-slate-300 bg-white text-rose-700', message: 'Abnormal (>40 or <15)' };
      if (val >= 36 && val <= 40) return { status: 'borderline', classNames: 'border-slate-300 bg-white text-amber-700 font-semibold', message: 'Borderline (36-40 mmHg)' };
      return { status: 'normal', classNames: 'border-slate-300 bg-white text-emerald-700', message: 'Normal (<=35 mmHg)' };
    }

    if (fieldName === 'potassium') {
      if (val < 3.2 || val > 5.3) return { status: 'abnormal', classNames: 'border-slate-300 bg-white text-rose-700', message: 'Abnormal' };
      if ((val >= 3.2 && val <= 3.4) || (val >= 5.1 && val <= 5.3)) return { status: 'borderline', classNames: 'border-slate-300 bg-white text-amber-700 font-semibold', message: 'Borderline' };
      return { status: 'normal', classNames: 'border-slate-300 bg-white text-emerald-700', message: 'Normal' };
    }

    if (fieldName === 'creatinine') {
      if (val > 1.4 || val < 0.6) return { status: 'abnormal', classNames: 'border-slate-300 bg-white text-rose-700', message: 'Abnormal (>1.4 or <0.6)' };
      if (val >= 1.3 && val <= 1.4) return { status: 'borderline', classNames: 'border-slate-300 bg-white text-amber-700 font-semibold', message: 'Borderline (1.3-1.4)' };
      return { status: 'normal', classNames: 'border-slate-300 bg-white text-emerald-700', message: 'Normal' };
    }

    if (fieldName === 'hb') {
      if (val < 10.0) return { status: 'abnormal', classNames: 'border-slate-300 bg-white text-rose-700', message: 'Abnormal (<10.0)' };
      if (val >= 10.0 && val <= 11.9) return { status: 'borderline', classNames: 'border-slate-300 bg-white text-amber-700 font-semibold', message: 'Borderline (10.0-11.9)' };

      if (isMale) {
        if (val >= 13.5 && val <= 17.5) return { status: 'normal', classNames: 'border-slate-300 bg-white text-emerald-700', message: 'Normal (Men)' };
      } else {
        if (val >= 12.0 && val <= 16.0) return { status: 'normal', classNames: 'border-slate-300 bg-white text-emerald-700', message: 'Normal (Women)' };
      }
      return { status: '', classNames: '', message: '' };
    }

    if (fieldName === 'calcium') {
      if (val < 8.0 || val > 10.5) return { status: 'abnormal', classNames: 'border-slate-300 bg-white text-rose-700', message: 'Abnormal' };
      if ((val >= 8.0 && val <= 8.3) || (val >= 10.3 && val <= 10.5)) return { status: 'borderline', classNames: 'border-slate-300 bg-white text-amber-700 font-semibold', message: 'Borderline' };
      return { status: 'normal', classNames: 'border-slate-300 bg-white text-emerald-700', message: 'Normal' };
    }

    if (fieldName === 'bun') {
      if (val > 25 || val < 3) return { status: 'abnormal', classNames: 'border-slate-300 bg-white text-rose-700', message: 'Abnormal (>25)' };
      if (val >= 19 && val <= 25) return { status: 'borderline', classNames: 'border-slate-300 bg-white text-amber-700 font-semibold', message: 'Borderline (19-25)' };
      return { status: 'normal', classNames: 'border-slate-300 bg-white text-emerald-700', message: 'Normal' };
    }

    if (fieldName === 'glucose') {
      if (val < 70 || val >= 126) return { status: 'abnormal', classNames: 'border-slate-300 bg-white text-rose-700', message: 'Abnormal' };
      if (val >= 101 && val <= 125) return { status: 'borderline', classNames: 'border-slate-300 bg-white text-amber-700 font-semibold', message: 'Borderline (101-125)' };
      return { status: 'normal', classNames: 'border-slate-300 bg-white text-emerald-700', message: 'Normal' };
    }

    if (fieldName === 'hba1c') {
      if (val < 4.0 || val >= 6.5) return { status: 'abnormal', classNames: 'border-slate-300 bg-white text-rose-700', message: 'Abnormal (>=6.5%)' };
      if (val >= 5.7 && val <= 6.4) return { status: 'borderline', classNames: 'border-slate-300 bg-white text-amber-700 font-semibold', message: 'Borderline (5.7-6.4%)' };
      return { status: 'normal', classNames: 'border-slate-300 bg-white text-emerald-700', message: 'Normal (<5.7%)' };
    }

    if (fieldName === 'magnesium') {
      if (val < 1.3 || val > 2.1) return { status: 'abnormal', classNames: 'border-slate-300 bg-white text-rose-700', message: 'Abnormal' };
      if (val >= 1.3 && val <= 1.4) return { status: 'borderline', classNames: 'border-slate-300 bg-white text-amber-700 font-semibold', message: 'Borderline' };
      return { status: 'normal', classNames: 'border-slate-300 bg-white text-emerald-700', message: 'Normal' };
    }

    if (fieldName === 'sodium') {
      if (val < 130 || val > 146) return { status: 'abnormal', classNames: 'border-slate-300 bg-white text-rose-700', message: 'Abnormal' };
      if (val >= 130 && val <= 135) return { status: 'borderline', classNames: 'border-slate-300 bg-white text-amber-700 font-semibold', message: 'Borderline' };
      return { status: 'normal', classNames: 'border-slate-300 bg-white text-emerald-700', message: 'Normal' };
    }

    if (fieldName === 'tsh') {
      if (val < 0.4 || val > 5.5) return { status: 'abnormal', classNames: 'border-slate-300 bg-white text-rose-700', message: 'Abnormal' };
      if (val >= 4.1 && val <= 5.5) return { status: 'borderline', classNames: 'border-slate-300 bg-white text-amber-700 font-semibold', message: 'Borderline' };
      return { status: 'normal', classNames: 'border-slate-300 bg-white text-emerald-700', message: 'Normal' };
    }

    if (fieldName === 't3') {
      if (val < 80 || val > 200) return { status: 'abnormal', classNames: 'border-slate-300 bg-white text-rose-700', message: 'Abnormal' };
      if (val >= 80 && val <= 99) return { status: 'borderline', classNames: 'border-slate-300 bg-white text-amber-700 font-semibold', message: 'Borderline' };
      return { status: 'normal', classNames: 'border-slate-300 bg-white text-emerald-700', message: 'Normal' };
    }

    if (fieldName === 't4') {
      if (val < 3.8 || val > 12.0) return { status: 'abnormal', classNames: 'border-slate-300 bg-white text-rose-700', message: 'Abnormal' };
      if (val >= 3.8 && val <= 4.4) return { status: 'borderline', classNames: 'border-slate-300 bg-white text-amber-700 font-semibold', message: 'Borderline' };
      return { status: 'normal', classNames: 'border-slate-300 bg-white text-emerald-700', message: 'Normal' };
    }

    if (fieldName === 'bnp') {
      if (val > 400) return { status: 'abnormal', classNames: 'border-slate-300 bg-white text-rose-700', message: 'Abnormal' };
      if (val >= 100 && val <= 400) return { status: 'borderline', classNames: 'border-slate-300 bg-white text-amber-700 font-semibold', message: 'Borderline' };
      return { status: 'normal', classNames: 'border-slate-300 bg-white text-emerald-700', message: 'Normal' };
    }

    if (fieldName === 'ntProBnp') {
      if (val > 900) return { status: 'abnormal', classNames: 'border-slate-300 bg-white text-rose-700', message: 'Abnormal' };
      if (val >= 300 && val <= 900) return { status: 'borderline', classNames: 'border-slate-300 bg-white text-amber-700 font-semibold', message: 'Borderline' };
      return { status: 'normal', classNames: 'border-slate-300 bg-white text-emerald-700', message: 'Normal' };
    }

    if (fieldName === 'ldl') {
      if (val >= 130) return { status: 'abnormal', classNames: 'border-slate-300 bg-white text-rose-700', message: 'Abnormal' };
      if (val >= 100 && val <= 129) return { status: 'borderline', classNames: 'border-slate-300 bg-white text-amber-700 font-semibold', message: 'Borderline' };
      return { status: 'normal', classNames: 'border-slate-300 bg-white text-emerald-700', message: 'Normal' };
    }

    if (fieldName === 'inr') {
      if (val >= 2.0 && val <= 3.0) return { status: 'abnormal', classNames: 'border-slate-300 bg-white text-rose-700', message: 'Abnormal' };
      if (val >= 1.5 && val <= 1.9) return { status: 'borderline', classNames: 'border-slate-300 bg-white text-amber-700 font-semibold', message: 'Borderline (1.5-1.9)' };
      return { status: 'normal', classNames: 'border-slate-300 bg-white text-emerald-700', message: 'Normal' };
    }

    if (fieldName === 'st2') {
      if (val > 50) return { status: 'abnormal', classNames: 'border-slate-300 bg-white text-rose-700', message: 'Abnormal (>50)' };
      if (val >= 35 && val <= 50) return { status: 'borderline', classNames: 'border-slate-300 bg-white text-amber-700 font-semibold', message: 'Borderline (35-50)' };
      return { status: 'normal', classNames: 'border-slate-300 bg-white text-emerald-700', message: 'Normal' };
    }

    if (fieldName === 'carvedilol') {
      const outOfBounds = val < 3.125 || val > 50;
      if (val < 3.125 || val > 50) return { status: 'abnormal', classNames: 'border-red-500 bg-red-50 text-red-700', message: 'Prolonged/Abnormal' };
      if (val >= 6.25 && val <= 12.5) return { status: 'borderline', classNames: 'border-amber-500 bg-amber-50 text-amber-700 font-semibold', message: 'Borderline' };
      return { status: 'normal', classNames: 'border-emerald-500 bg-emerald-50 text-emerald-700', message: 'Normal' };
    }

    if (fieldName === 'bisoprolol') {
      const outOfBounds = val < 1.25 || val > 10;
      if (outOfBounds) return { status: 'abnormal', classNames: 'border-red-500 bg-red-50 text-red-700', message: 'Prolonged/Abnormal' };
      if (val >= 2.5 && val <= 5) return { status: 'borderline', classNames: 'border-amber-500 bg-amber-50 text-amber-700 font-semibold', message: 'Borderline' };
      return { status: 'normal', classNames: 'border-emerald-500 bg-emerald-50 text-emerald-700', message: 'Normal' };
    }

    if (fieldName === 'metoprolol') {
      const outOfBounds = val < 12.5 || val > 200;
      if (outOfBounds) return { status: 'abnormal', classNames: 'border-red-500 bg-red-50 text-red-700', message: 'Prolonged/Abnormal' };
      if (val >= 25 && val <= 100) return { status: 'borderline', classNames: 'border-amber-500 bg-amber-50 text-amber-700 font-semibold', message: 'Borderline' };
      return { status: 'normal', classNames: 'border-emerald-500 bg-emerald-50 text-emerald-700', message: 'Normal' };
    }

    if (fieldName === 'nebivolol') {
      const outOfBounds = val < 1.25 || val > 10;
      if (outOfBounds) return { status: 'abnormal', classNames: 'border-red-500 bg-red-50 text-red-700', message: 'Prolonged/Abnormal' };
      if (val >= 2.5 && val <= 5) return { status: 'borderline', classNames: 'border-amber-500 bg-amber-50 text-amber-700 font-semibold', message: 'Borderline' };
      return { status: 'normal', classNames: 'border-emerald-500 bg-emerald-50 text-emerald-700', message: 'Normal' };
    }

    if (fieldName === 'enalapril') {
      const outOfBounds = val < 2.5 || val > 40;
      if (outOfBounds) return { status: 'abnormal', classNames: 'border-red-500 bg-red-50 text-red-700', message: 'Prolonged/Abnormal' };
      if (val >= 5 && val <= 10) return { status: 'borderline', classNames: 'border-amber-500 bg-amber-50 text-amber-700 font-semibold', message: 'Borderline' };
      return { status: 'normal', classNames: 'border-emerald-500 bg-emerald-50 text-emerald-700', message: 'Normal' };
    }

    if (fieldName === 'ramipril') {
      const outOfBounds = val < 1.25 || val > 20;
      if (outOfBounds) return { status: 'abnormal', classNames: 'border-red-500 bg-red-50 text-red-700', message: 'Prolonged/Abnormal' };
      if (val >= 2.5 && val <= 5) return { status: 'borderline', classNames: 'border-amber-500 bg-amber-50 text-amber-700 font-semibold', message: 'Borderline' };
      return { status: 'normal', classNames: 'border-emerald-500 bg-emerald-50 text-emerald-700', message: 'Normal' };
    }

    if (fieldName === 'lisinopril') {
      const outOfBounds = val < 2.5 || val > 40;
      if (outOfBounds) return { status: 'abnormal', classNames: 'border-red-500 bg-red-50 text-red-700', message: 'Prolonged/Abnormal' };
      if (val >= 5 && val <= 10) return { status: 'borderline', classNames: 'border-amber-500 bg-amber-50 text-amber-700 font-semibold', message: 'Borderline' };
      return { status: 'normal', classNames: 'border-emerald-500 bg-emerald-50 text-emerald-700', message: 'Normal' };
    }

    if (fieldName === 'perindopril') {
      const outOfBounds = val < 2 || val > 16;
      if (outOfBounds) return { status: 'abnormal', classNames: 'border-red-500 bg-red-50 text-red-700', message: 'Prolonged/Abnormal' };
      if (val >= 2 && val <= 4) return { status: 'borderline', classNames: 'border-amber-500 bg-amber-50 text-amber-700 font-semibold', message: 'Borderline' };
      return { status: 'normal', classNames: 'border-emerald-500 bg-emerald-50 text-emerald-700', message: 'Normal' };
    }

    if (fieldName === 'valsartan') {
      const outOfBounds = val < 40 || val > 320;
      if (outOfBounds) return { status: 'abnormal', classNames: 'border-red-500 bg-red-50 text-red-700', message: 'Prolonged/Abnormal' };
      if (val >= 80 && val <= 160) return { status: 'borderline', classNames: 'border-amber-500 bg-amber-50 text-amber-700 font-semibold', message: 'Borderline' };
      return { status: 'normal', classNames: 'border-emerald-500 bg-emerald-50 text-emerald-700', message: 'Normal' };
    }

    if (fieldName === 'losartan') {
      const outOfBounds = val < 25 || val > 150;
      if (outOfBounds) return { status: 'abnormal', classNames: 'border-red-500 bg-red-50 text-red-700', message: 'Prolonged/Abnormal' };
      if (val >= 50 && val <= 100) return { status: 'borderline', classNames: 'border-amber-500 bg-amber-50 text-amber-700 font-semibold', message: 'Borderline' };
      return { status: 'normal', classNames: 'border-emerald-500 bg-emerald-50 text-emerald-700', message: 'Normal' };
    }

    if (fieldName === 'telmisartan') {
      const outOfBounds = val < 20 || val > 80;
      if (outOfBounds) return { status: 'abnormal', classNames: 'border-red-500 bg-red-50 text-red-700', message: 'Prolonged/Abnormal' };
      if (val >= 20 && val <= 40) return { status: 'borderline', classNames: 'border-amber-500 bg-amber-50 text-amber-700 font-semibold', message: 'Borderline' };
      return { status: 'normal', classNames: 'border-emerald-500 bg-emerald-50 text-emerald-700', message: 'Normal' };
    }

    if (fieldName === 'olmesartan') {
      const outOfBounds = val < 10 || val > 40;
      if (outOfBounds) return { status: 'abnormal', classNames: 'border-red-500 bg-red-50 text-red-700', message: 'Prolonged/Abnormal' };
      if (val >= 10 && val <= 20) return { status: 'borderline', classNames: 'border-amber-500 bg-amber-50 text-amber-700 font-semibold', message: 'Borderline' };
      return { status: 'normal', classNames: 'border-emerald-500 bg-emerald-50 text-emerald-700', message: 'Normal' };
    }

    if (fieldName === 'spironolactone') {
      const outOfBounds = val < 12.5 || val > 50;
      if (outOfBounds) return { status: 'abnormal', classNames: 'border-red-500 bg-red-50 text-red-700', message: 'Prolonged/Abnormal' };
      if (val === 12.5) return { status: 'borderline', classNames: 'border-amber-500 bg-amber-50 text-amber-700 font-semibold', message: 'Borderline' };
      return { status: 'normal', classNames: 'border-emerald-500 bg-emerald-50 text-emerald-700', message: 'Normal' };
    }

    if (fieldName === 'eplerenone') {
      const outOfBounds = val < 25 || val > 50;
      if (outOfBounds) return { status: 'abnormal', classNames: 'border-red-500 bg-red-50 text-red-700', message: 'Prolonged/Abnormal' };
      if (val === 25) return { status: 'borderline', classNames: 'border-amber-500 bg-amber-50 text-amber-700 font-semibold', message: 'Borderline' };
      return { status: 'normal', classNames: 'border-emerald-500 bg-emerald-50 text-emerald-700', message: 'Normal' };
    }

    if (fieldName === 'warfarin') {
      const outOfBounds = val < 1 || val > 15;
      if (outOfBounds) return { status: 'abnormal', classNames: 'border-red-500 bg-red-50 text-red-700', message: 'Prolonged/Abnormal' };
      if (val >= 1 && val <= 2) return { status: 'borderline', classNames: 'border-amber-500 bg-amber-50 text-amber-700 font-semibold', message: 'Borderline' };
      return { status: 'normal', classNames: 'border-emerald-500 bg-emerald-50 text-emerald-700', message: 'Normal' };
    }

    if (fieldName === 'acitrom') {
      const outOfBounds = val < 1 || val > 8;
      if (outOfBounds) return { status: 'abnormal', classNames: 'border-red-500 bg-red-50 text-red-700', message: 'Prolonged/Abnormal' };
      if (val === 1) return { status: 'borderline', classNames: 'border-amber-500 bg-amber-50 text-amber-700 font-semibold', message: 'Borderline' };
      return { status: 'normal', classNames: 'border-emerald-500 bg-emerald-50 text-emerald-700', message: 'Normal' };
    }

    if (fieldName === 'ufh') {
      const outOfBounds = val < 200 || val > 25000;
      if (outOfBounds) return { status: 'abnormal', classNames: 'border-red-500 bg-red-50 text-red-700', message: 'Prolonged/Abnormal' };
      if (val < 15000) return { status: 'borderline', classNames: 'border-amber-500 bg-amber-50 text-amber-700 font-semibold', message: 'Borderline' };
      return { status: 'normal', classNames: 'border-emerald-500 bg-emerald-50 text-emerald-700', message: 'Normal' };
    }

    if (fieldName === 'lmwh') {
      const outOfBounds = val < 20 || val > 180;
      if (outOfBounds) return { status: 'abnormal', classNames: 'border-red-500 bg-red-50 text-red-700', message: 'Prolonged/Abnormal' };
      if (val >= 20 && val < 40) return { status: 'borderline', classNames: 'border-amber-500 bg-amber-50 text-amber-700 font-semibold', message: 'Borderline' };
      return { status: 'normal', classNames: 'border-emerald-500 bg-emerald-50 text-emerald-700', message: 'Normal' };
    }

    if (fieldName === 'aspirin') {
      const outOfBounds = val < 75 || val > 325;
      if (outOfBounds) return { status: 'abnormal', classNames: 'border-red-500 bg-red-50 text-red-700', message: 'Prolonged/Abnormal' };
      if (val >= 150 && val <= 162) return { status: 'borderline', classNames: 'border-amber-500 bg-amber-50 text-amber-700 font-semibold', message: 'Borderline' };
      return { status: 'normal', classNames: 'border-emerald-500 bg-emerald-50 text-emerald-700', message: 'Normal' };
    }

    if (fieldName === 'clopidogrel') {
      const outOfBounds = val < 75 || val > 150;
      if (outOfBounds) return { status: 'abnormal', classNames: 'border-red-500 bg-red-50 text-red-700', message: 'Prolonged/Abnormal' };
      if (val >= 300 && val <= 600) return { status: 'borderline', classNames: 'border-amber-500 bg-amber-50 text-amber-700 font-semibold', message: 'Borderline' };
      return { status: 'normal', classNames: 'border-emerald-500 bg-emerald-50 text-emerald-700', message: 'Normal' };
    }

    if (fieldName === 'prasugrel') {
      const outOfBounds = val < 5 || val > 10;
      if (outOfBounds) return { status: 'abnormal', classNames: 'border-red-500 bg-red-50 text-red-700', message: 'Prolonged/Abnormal' };
      if (val === 5) return { status: 'borderline', classNames: 'border-amber-500 bg-amber-50 text-amber-700 font-semibold', message: 'Borderline' };
      return { status: 'normal', classNames: 'border-emerald-500 bg-emerald-50 text-emerald-700', message: 'Normal' };
    }

    if (fieldName === 'ticagrelor') {
      const outOfBounds = val < 90 || val > 180;
      if (outOfBounds) return { status: 'abnormal', classNames: 'border-red-500 bg-red-50 text-red-700', message: 'Prolonged/Abnormal' };
      if (val === 120 || val === 60) return { status: 'borderline', classNames: 'border-amber-500 bg-amber-50 text-amber-700 font-semibold', message: 'Borderline' };
      return { status: 'normal', classNames: 'border-emerald-500 bg-emerald-50 text-emerald-700', message: 'Normal' };
    }

    if (fieldName === 'amiodarone') {
      const outOfBounds = val < 100 || val > 400;
      if (outOfBounds) return { status: 'abnormal', classNames: 'border-red-500 bg-red-50 text-red-700', message: 'Prolonged/Abnormal' };
      if (val === 400) return { status: 'borderline', classNames: 'border-amber-500 bg-amber-50 text-amber-700 font-semibold', message: 'Borderline' };
      return { status: 'normal', classNames: 'border-emerald-500 bg-emerald-50 text-emerald-700', message: 'Normal' };
    }

    if (fieldName === 'furosemide') {
      const outOfBounds = val < 20 || val > 600;
      if (outOfBounds) return { status: 'abnormal', classNames: 'border-red-500 bg-red-50 text-red-700', message: 'Prolonged/Abnormal' };
      if (val >= 120 && val <= 240) return { status: 'borderline', classNames: 'border-amber-500 bg-amber-50 text-amber-700 font-semibold', message: 'Borderline' };
      return { status: 'normal', classNames: 'border-emerald-500 bg-emerald-50 text-emerald-700', message: 'Normal' };
    }

    if (fieldName === 'torsemide') {
      const outOfBounds = val < 5 || val > 200;
      if (outOfBounds) return { status: 'abnormal', classNames: 'border-red-500 bg-red-50 text-red-700', message: 'Prolonged/Abnormal' };
      if (val >= 40 && val <= 100) return { status: 'borderline', classNames: 'border-amber-500 bg-amber-50 text-amber-700 font-semibold', message: 'Borderline' };
      return { status: 'normal', classNames: 'border-emerald-500 bg-emerald-50 text-emerald-700', message: 'Normal' };
    }

    if (fieldName === 'metolazone') {
      const outOfBounds = val < 2.5 || val > 20;
      if (outOfBounds) return { status: 'abnormal', classNames: 'border-red-500 bg-red-50 text-red-700', message: 'Prolonged/Abnormal' };
      if (val === 10) return { status: 'borderline', classNames: 'border-amber-500 bg-amber-50 text-amber-700 font-semibold', message: 'Borderline' };
      return { status: 'normal', classNames: 'border-emerald-500 bg-emerald-50 text-emerald-700', message: 'Normal' };
    }

    if (fieldName === 'digoxin') {
      const outOfBounds = val < 0.0625 || val > 0.25;
      if (outOfBounds) return { status: 'abnormal', classNames: 'border-red-500 bg-red-50 text-red-700', message: 'Prolonged/Abnormal' };
      if (val === 0.0625) return { status: 'borderline', classNames: 'border-amber-500 bg-amber-50 text-amber-700 font-semibold', message: 'Borderline' };
      return { status: 'normal', classNames: 'border-emerald-500 bg-emerald-50 text-emerald-700', message: 'Normal' };
    }

    if (fieldName === 'ivabradine') {
      const outOfBounds = val < 5 || val > 15;
      if (outOfBounds) return { status: 'abnormal', classNames: 'border-red-500 bg-red-50 text-red-700', message: 'Prolonged/Abnormal' };
      if (val === 5) return { status: 'borderline', classNames: 'border-amber-500 bg-amber-50 text-amber-700 font-semibold', message: 'Borderline' };
      return { status: 'normal', classNames: 'border-emerald-500 bg-emerald-50 text-emerald-700', message: 'Normal' };
    }

    if (fieldName === 'atorvastatin') {
      const outOfBounds = val < 10 || val > 80;
      if (outOfBounds) return { status: 'abnormal', classNames: 'border-red-500 bg-red-50 text-red-700', message: 'Prolonged/Abnormal' };
      if (val >= 10 && val <= 20) return { status: 'borderline', classNames: 'border-amber-500 bg-amber-50 text-amber-700 font-semibold', message: 'Borderline' };
      return { status: 'normal', classNames: 'border-emerald-500 bg-emerald-50 text-emerald-700', message: 'Normal' };
    }

    if (fieldName === 'simvastatin') {
      const outOfBounds = val < 10 || val > 40;
      if (outOfBounds) return { status: 'abnormal', classNames: 'border-red-500 bg-red-50 text-red-700', message: 'Prolonged/Abnormal' };
      if (val === 10) return { status: 'borderline', classNames: 'border-amber-500 bg-amber-50 text-amber-700 font-semibold', message: 'Borderline' };
      return { status: 'normal', classNames: 'border-emerald-500 bg-emerald-50 text-emerald-700', message: 'Normal' };
    }

    if (fieldName === 'rosuvastatin') {
      const outOfBounds = val < 5 || val > 40;
      if (outOfBounds) return { status: 'abnormal', classNames: 'border-red-500 bg-red-50 text-red-700', message: 'Prolonged/Abnormal' };
      if (val === 5) return { status: 'borderline', classNames: 'border-amber-500 bg-amber-50 text-amber-700 font-semibold', message: 'Borderline' };
      return { status: 'normal', classNames: 'border-emerald-500 bg-emerald-50 text-emerald-700', message: 'Normal' };
    }

    if (fieldName === 'sulfonylureas') {
      const outOfBounds = val < 1 || val > 500;
      if (outOfBounds) return { status: 'abnormal', classNames: 'border-red-500 bg-red-50 text-red-700', message: 'Prolonged/Abnormal' };
      if (val < 30) return { status: 'borderline', classNames: 'border-amber-500 bg-amber-50 text-amber-700 font-semibold', message: 'Borderline' };
      return { status: 'normal', classNames: 'border-emerald-500 bg-emerald-50 text-emerald-700', message: 'Normal' };
    }

    if (fieldName === 'metformin') {
      const outOfBounds = val < 500 || val > 2550;
      if (outOfBounds) return { status: 'abnormal', classNames: 'border-red-500 bg-red-50 text-red-700', message: 'Prolonged/Abnormal' };
      if (val === 500) return { status: 'borderline', classNames: 'border-amber-500 bg-amber-50 text-amber-700 font-semibold', message: 'Borderline' };
      return { status: 'normal', classNames: 'border-emerald-500 bg-emerald-50 text-emerald-700', message: 'Normal' };
    }

    if (fieldName === 'glitazone') {
      const outOfBounds = val < 15 || val > 45;
      if (outOfBounds) return { status: 'abnormal', classNames: 'border-red-500 bg-red-50 text-red-700', message: 'Prolonged/Abnormal' };
      if (val === 15) return { status: 'borderline', classNames: 'border-amber-500 bg-amber-50 text-amber-700 font-semibold', message: 'Borderline' };
      return { status: 'normal', classNames: 'border-emerald-500 bg-emerald-50 text-emerald-700', message: 'Normal' };
    }

    if (fieldName === 'gliptin') {
      const outOfBounds = val < 5 || val > 100;
      if (outOfBounds) return { status: 'abnormal', classNames: 'border-red-500 bg-red-50 text-red-700', message: 'Prolonged/Abnormal' };
      if (val < 25) return { status: 'borderline', classNames: 'border-amber-500 bg-amber-50 text-amber-700 font-semibold', message: 'Borderline' };
      return { status: 'normal', classNames: 'border-emerald-500 bg-emerald-50 text-emerald-700', message: 'Normal' };
    }

    if (fieldName === 'acarbose') {
      const outOfBounds = val < 50 || val > 300;
      if (outOfBounds) return { status: 'abnormal', classNames: 'border-red-500 bg-red-50 text-red-700', message: 'Prolonged/Abnormal' };
      if (val >= 25 && val < 150) return { status: 'borderline', classNames: 'border-amber-500 bg-amber-50 text-amber-700 font-semibold', message: 'Borderline' };
      return { status: 'normal', classNames: 'border-emerald-500 bg-emerald-50 text-emerald-700', message: 'Normal' };
    }

    if (fieldName === 'insulin') {
      const outOfBounds = val < 5 || val > 100;
      if (outOfBounds) return { status: 'abnormal', classNames: 'border-red-500 bg-red-50 text-red-700', message: 'Prolonged/Abnormal' };
      if (val >= 5 && val <= 9) return { status: 'borderline', classNames: 'border-amber-500 bg-amber-50 text-amber-700 font-semibold', message: 'Borderline' };
      return { status: 'normal', classNames: 'border-emerald-500 bg-emerald-50 text-emerald-700', message: 'Normal' };
    }

    if (fieldName === 'antihypertensive') {
      const outOfBounds = val < 1 || val > 200;
      if (outOfBounds) return { status: 'abnormal', classNames: 'border-red-500 bg-red-50 text-red-700', message: 'Prolonged/Abnormal' };
      if (val >= 1 && val <= 9) return { status: 'borderline', classNames: 'border-amber-500 bg-amber-50 text-amber-700 font-semibold', message: 'Borderline' };
      return { status: 'normal', classNames: 'border-emerald-500 bg-emerald-50 text-emerald-700', message: 'Normal' };
    }

    if (fieldName === 'thyroxine') {
      const outOfBounds = val < 25 || val > 150;
      if (outOfBounds) return { status: 'abnormal', classNames: 'border-red-500 bg-red-50 text-red-700', message: 'Prolonged/Abnormal' };
      if (val >= 25 && val <= 49) return { status: 'borderline', classNames: 'border-amber-500 bg-amber-50 text-amber-700 font-semibold', message: 'Borderline' };
      return { status: 'normal', classNames: 'border-emerald-500 bg-emerald-50 text-emerald-700', message: 'Normal' };
    }

    if (fieldName === 'numberOfShocks') {
      if (val < 0) return { status: 'invalid', classNames: 'border-red-500 bg-red-50 text-red-700 font-semibold', message: 'Invalid (<0)' };
      if (val === 0) return { status: 'normal', classNames: 'border-emerald-500 bg-emerald-50 text-emerald-700', message: 'None (0)' };
      if (val >= 1 && val <= 3) return { status: 'borderline', classNames: 'border-amber-500 bg-amber-50 text-amber-700 font-semibold', message: 'Moderate (1-3)' };
      return { status: 'borderline', classNames: 'border-amber-500 bg-amber-50 text-amber-700 font-semibold', message: 'Elevated (>3)' };
    }

    if (fieldName === 'appropriateShocks') {
      if (val < 0) return { status: 'invalid', classNames: 'border-red-500 bg-red-50 text-red-700 font-semibold', message: 'Invalid (<0)' };
      if (val === 0) return { status: 'normal', classNames: 'border-emerald-500 bg-emerald-50 text-emerald-700', message: 'None (0)' };
      const totalNum = parseFloat(numberOfShocks) || 0;
      if (val > totalNum && totalNum > 0) return { status: 'invalid', classNames: 'border-red-500 bg-red-50 text-red-700 font-semibold', message: 'Exceeds Total Shocks' };
      return { status: 'borderline', classNames: 'border-amber-500 bg-amber-50 text-amber-700 font-semibold', message: 'Shocks Recorded' };
    }

    if (fieldName === 'inappropriateShocks') {
      if (val < 0) return { status: 'invalid', classNames: 'border-red-500 bg-red-50 text-red-700 font-semibold', message: 'Invalid (<0)' };
      if (val === 0) return { status: 'normal', classNames: 'border-emerald-500 bg-emerald-50 text-emerald-700', message: 'None (0)' };
      const totalNum = parseFloat(numberOfShocks) || 0;
      const appNum = parseFloat(appropriateShocks) || 0;
      if ((val + appNum) > totalNum && totalNum > 0) return { status: 'invalid', classNames: 'border-red-500 bg-red-50 text-red-700 font-semibold', message: 'Exceeds Total Shocks' };
      return { status: 'borderline', classNames: 'border-amber-500 bg-amber-50 text-amber-700 font-semibold', message: 'Inappropriate Shock Recorded' };
    }

    if (fieldName === 'bivPacingPercent') {
      if (val < 0 || val > 100) return { status: 'invalid', classNames: 'border-red-500 bg-red-50 text-red-700 font-semibold', message: val < 0 ? 'Invalid (<0%)' : 'Invalid (>100%)' };
      if (val >= 95 && val <= 100) return { status: 'normal', classNames: 'border-emerald-500 bg-emerald-50 text-emerald-700', message: 'Optimal (≥95%)' };
      return { status: 'borderline', classNames: 'border-amber-500 bg-amber-50 text-amber-700 font-semibold', message: 'Suboptimal Pacing (<95%)' };
    }

    if (fieldName === 'afibBurden') {
      if (val < 0 || val > 100) return { status: 'invalid', classNames: 'border-red-500 bg-red-50 text-red-700 font-semibold', message: val < 0 ? 'Invalid (<0%)' : 'Invalid (>100%)' };
      if (val === 0) return { status: 'normal', classNames: 'border-emerald-500 bg-emerald-50 text-emerald-700', message: 'None (0%)' };
      return { status: 'borderline', classNames: 'border-amber-500 bg-amber-50 text-amber-700 font-semibold', message: 'AF Burden Present' };
    }

    if (fieldName === 'nsvtEpisodes') {
      if (val < 0) return { status: 'invalid', classNames: 'border-red-500 bg-red-50 text-red-700 font-semibold', message: 'Invalid (<0)' };
      if (val === 0) return { status: 'normal', classNames: 'border-emerald-500 bg-emerald-50 text-emerald-700', message: 'None (0)' };
      return { status: 'borderline', classNames: 'border-amber-500 bg-amber-50 text-amber-700 font-semibold', message: 'NSVT Episodes Recorded' };
    }

    if (fieldName === 'svtEpisodes') {
      if (val < 0) return { status: 'invalid', classNames: 'border-red-500 bg-red-50 text-red-700 font-semibold', message: 'Invalid (<0)' };
      if (val === 0) return { status: 'normal', classNames: 'border-emerald-500 bg-emerald-50 text-emerald-700', message: 'None (0)' };
      return { status: 'borderline', classNames: 'border-amber-500 bg-amber-50 text-amber-700 font-semibold', message: 'SVT Episodes Recorded' };
    }

    return { status: '', classNames: '', message: '' };
  };
  const renderDrugRow = (drug, errorKey) => {
    const cls = drug.clsKey ? getClassification(drug.clsKey, drug.dose) : { status: '', classNames: '', message: '' };
    const displayErr = (errorKey ? formErrors[errorKey] : null) || (errorKey ? doseErrors[errorKey] : doseErrors[drug.label]);
    const unit = drug.unit || 'mg/day';

    return (
      <div key={drug.label} className={`flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 py-1.5 border-b border-slate-100/80 last:border-0 px-2 rounded-md hover:bg-slate-50/50 transition-colors ${drug.isOther ? 'col-span-1 md:col-span-2 bg-slate-50/30' : ''}`} id={errorKey || undefined}>
        <label className="flex items-center gap-1.5 cursor-pointer whitespace-nowrap min-w-[120px] flex-shrink-0">
          <input disabled={readOnly || (!drug.isOther)}
            type="checkbox"
            checked={drug.isOther ? drug.val === 'Yes' : true}
            onChange={(e) => drug.isOther && drug.set(e.target.checked ? 'Yes' : 'No')}
            className={`rounded border-slate-300 text-teal-600 focus:ring-teal-500 w-3.5 h-3.5 accent-teal-600 ${drug.isOther ? 'cursor-pointer' : 'invisible'}`}
          />
          <span className="font-semibold text-slate-700 text-xs">{drug.label}</span>
        </label>
        <div className="flex flex-col items-end justify-center flex-1 ml-auto">
          <div className="flex items-center gap-1.5 w-full justify-end">
            {drug.name !== undefined ? (
              <input disabled={readOnly || (drug.isOther && drug.val !== 'Yes')}
                type="text"
                value={drug.name ?? ''}
                onChange={(e) => drug.setName(e.target.value)}
                className="border border-slate-300 rounded p-1 text-xs flex-1 min-w-[90px] focus:border-teal-600 focus:ring-teal-600 focus:outline-none disabled:bg-slate-100 disabled:text-slate-400"
                placeholder="Details"
              />
            ) : null}
            <div className="flex items-center gap-1 flex-shrink-0 ml-auto">
              <input disabled={readOnly || (drug.isOther && drug.val !== 'Yes')}
                type="text"
                value={drug.dose ?? ''}
                onChange={(e) => handleDoseChange(e.target.value, drug.setDose, errorKey || drug.label)}
                className={`border rounded p-1 text-xs w-24 focus:ring-teal-600 focus:border-teal-600 focus:outline-none text-right bg-white disabled:bg-slate-100 disabled:text-slate-400 ${displayErr
                  ? 'border-red-500 bg-red-50 text-red-800 font-bold'
                  : 'border-slate-300 text-slate-900'
                  }`}
                placeholder="Dose"
              />
              <span className="text-[10px] text-slate-400 whitespace-nowrap flex-shrink-0 w-12 text-left">{unit}</span>
            </div>
          </div>
          {drug.clsKey && cls.status && (
            <span className={`text-[8px] px-1 py-0.2 rounded font-bold mt-0.5 whitespace-nowrap leading-none ${cls.status === 'normal' ? 'bg-emerald-100 text-emerald-800' :
              cls.status === 'borderline' ? 'bg-amber-100 text-amber-800' :
                'bg-rose-100 text-rose-800'
              }`}>{cls.message}</span>
          )}
          {displayErr && (
            <span className="text-red-500 text-[9px] block font-bold text-right w-full mt-0.5">{displayErr}</span>
          )}
        </div>
      </div>
    );
  };

  const renderDeviceMetric = (label, value, setValue, fieldName, unit, errorKey, required = false, disabled = false, type = 'text') => {
    const isPercentMetric = unit === '%' || (label && label.includes('%')) || (fieldName && (fieldName.toLowerCase().includes('percent') || fieldName.toLowerCase().includes('burden')));
    const cls = getClassification(fieldName, value);
    const displayErr = formErrors[errorKey];
    return (
      <div className="flex flex-col">
        <label className="form-field-label">
          {label}
        </label>
        <div className="flex items-center gap-1.5 w-full">
          <input disabled={readOnly || disabled}
            type={type}
            min={type === 'number' || unit === 'Count' ? '0' : undefined}
            onKeyDown={(e) => {
              if (e.key === '-' || e.key === 'e' || e.key === 'E') {
                e.preventDefault();
              }
            }}
            value={value ?? ''}
            onChange={(e) => {
              let val = e.target.value;
              if (typeof val === 'string' && val.includes('-')) {
                val = val.replace(/-/g, '');
              }
              if (isPercentMetric) {
                if (val !== '' && !/^[0-9]*\.?[0-9]*$/.test(val)) return;
                val = sanitizePercentage(val, 3);
              } else if (type === 'number' || unit === 'Count') {
                if (val !== '' && !/^[0-9]*\.?[0-9]*$/.test(val)) return;
                val = sanitizePositiveInteger(val);
              }
              setValue(val);
            }}
            className={`border px-2 py-1 text-xs w-full focus:ring-teal-600 focus:border-teal-600 focus:outline-none rounded text-right font-mono bg-white ${formErrors[errorKey] || cls.status === 'invalid'
              ? 'bg-red-50 text-red-900 border-red-500 focus:ring-red-500 font-bold'
              : 'border-slate-300 text-slate-900'
              }`}
          />
          {unit && <span className="text-[10px] text-slate-400 font-medium whitespace-nowrap">{unit}</span>}
        </div>
        {cls.status && (
          <span className={`text-[9px] font-bold mt-0.5 ${cls.status === 'invalid' ? 'text-red-600' :
            cls.status === 'normal' ? 'text-emerald-600' :
              cls.status === 'borderline' ? 'text-amber-600' :
                'text-rose-600'
            }`}>{cls.message}</span>
        )}
        {displayErr && (
          <span className="text-red-500 text-[9px] block font-bold mt-0.5 leading-tight">{displayErr}</span>
        )}
      </div>
    );
  };


  // State Management
  // 1. Patient Profile Fields

  const [address, setAddress] = useState(editingRecord?.patient?.address || editingRecord?.address || patient.address || '');
  const [highestEducation, setHighestEducation] = useState(() => {
    return editingRecord?.patient?.highestEducation ||
      editingRecord?.patient?.higherEducation ||
      editingRecord?.patient?.higher_education ||
      editingRecord?.highestEducation ||
      patient.highestEducation ||
      patient.higherEducation ||
      patient.higher_education ||
      '';
  });
  const [monthlyIncome, setMonthlyIncome] = useState(
    formatIndianCurrency(editingRecord?.patient?.monthlyIncome || patient.monthlyIncome || '')
  );
  const [monthlyIncomeError, setMonthlyIncomeError] = useState(null);
  const [occupation, setOccupation] = useState(editingRecord?.patient?.occupation || patient.occupation || '');
  const [caregiverName, setCaregiverName] = useState(editingRecord?.patient?.caregiverName || patient.caregiverName || '');
  const [caregiverNameError, setCaregiverNameError] = useState(null);
  const [caregiverPhoneError, setCaregiverPhoneError] = useState(null);
  const [vWeightError, setVWeightError] = useState(null);
  const [vHeightError, setVHeightError] = useState(null);
  const [vHrError, setVHrError] = useState(null);
  const [vBpSittingSystolicError, setVBpSittingSystolicError] = useState(null);
  const [vBpSittingDiastolicError, setVBpSittingDiastolicError] = useState(null);
  const [vO2Error, setVO2Error] = useState(null);
  const [echoEfPercentError, setEchoEfPercentError] = useState(null);
  const [potassiumError, setPotassiumError] = useState(null);
  const [creatinineError, setCreatinineError] = useState(null);
  const [doseErrors, setDoseErrors] = useState({});
  const [labErrors, setLabErrors] = useState({});
  const [caregiverRelationship, setCaregiverRelationship] = useState(editingRecord?.patient?.caregiverRelationship || patient.caregiverRelationship || '');
  const [caregiverPhone, setCaregiverPhone] = useState(editingRecord?.patient?.caregiverPhone || patient.caregiverPhone || '');
  const [insuranceMode, setInsuranceMode] = useState(() => {
    const rawMode = editingRecord?.patient?.insuranceMode ||
      editingRecord?.patient?.insurance_mode ||
      editingRecord?.insuranceMode ||
      '';
    return normalizeInsuranceModeForForm(rawMode);
  });
  const [referredFrom, setReferredFrom] = useState(patient.referredFrom || editingRecord?.patient?.referredFrom || editingRecord?.referredFrom || editingRecord?.inpatientDetails?.referredFrom || '');
  const [presentDiagnosis, setPresentDiagnosis] = useState(editingRecord?.patient?.presentDiagnosis ?? '');

  // 2. Inpatient Course Metrics
  const [precipitatingFactors, setPrecipitatingFactors] = useState(editingRecord?.inpatientDetails?.precipitatingFactors ?? []);
  const [otherPrecipitatingFactor, setOtherPrecipitatingFactor] = useState(editingRecord?.inpatientDetails?.otherPrecipitatingFactor ?? '');
  const [admissionType, setAdmissionType] = useState(
    editingRecord?.inpatientDetails?.admission_type ?? editingRecord?.inpatientDetails?.admissionType ?? editingRecord?.admission_type ?? editingRecord?.admissionType ?? ''
  );
  const [admissionReason, setAdmissionReason] = useState(() =>
    parseAdmissionReasons(
      editingRecord?.inpatientDetails?.admission_reason ?? editingRecord?.inpatientDetails?.admissionReason ?? editingRecord?.admission_reason ?? editingRecord?.admissionReason ?? editingRecord?.inpatientDetails?.nonHfAdmissionReason ?? ''
    ).join(', ')
  );
  const [admissionReasonMenuOpen, setAdmissionReasonMenuOpen] = useState(false);
  const admissionReasonDropdownRef = React.useRef(null);
  const [nonHfAdmissionReason, setNonHfAdmissionReason] = useState(editingRecord?.inpatientDetails?.nonHfAdmissionReason ?? '');

  useEffect(() => {
    if (!admissionReasonMenuOpen) return undefined;
    const handleOutsideClick = (e) => {
      if (admissionReasonDropdownRef.current && !admissionReasonDropdownRef.current.contains(e.target)) {
        setAdmissionReasonMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, [admissionReasonMenuOpen]);

  const selectedAdmissionReasons = useMemo(() => parseAdmissionReasons(admissionReason), [admissionReason]);

  const toggleAdmissionReason = (val) => {
    const next = selectedAdmissionReasons.includes(val)
      ? selectedAdmissionReasons.filter(r => r !== val)
      : [...selectedAdmissionReasons, val];
    setAdmissionReason(next.join(', '));
  };

  const handleAdmissionTypeChange = (newType) => {
    setAdmissionType(newType);
    setAdmissionReason('');
    setAdmissionReasonMenuOpen(false);
    if (formErrors.admissionType || formErrors.admission_type) {
      setFormErrors((prev) => {
        const next = { ...prev };
        delete next.admissionType;
        delete next.admission_type;
        return next;
      });
    }
  };
  const [daysHospitalized, setDaysHospitalized] = useState(editingRecord?.inpatientDetails?.daysHospitalized ?? '');

  // Visit Info Context
  const [assessmentDate, setAssessmentDate] = useState(editingRecord?.assessmentDate ?? getLocalDateString());
  const [visitType, setVisitType] = useState(editingRecord?.visitType ?? null);
  const [treatingCardiologist, setTreatingCardiologist] = useState(
    editingRecord?.inpatientDetails?.treatingCardiologist ?? patient.primaryConsultant ?? null
  );
  const { consultants: cardiologistOptions } = usePrimaryConsultants(treatingCardiologist);
  const [referringDoctor, setReferringDoctor] = useState(
    editingRecord?.inpatientDetails?.referringDoctor ?? patient.referringDoctor ?? null
  );
  const [dischargeDate, setDischargeDate] = useState(editingRecord?.inpatientDetails?.dischargeDate ?? '');
  const [encounterId, setEncounterId] = useState(editingRecord?.inpatientDetails?.encounterId ?? editingRecord?.encounterId ?? '');
  const [visitId, setVisitId] = useState(() => {
    const rawVal = editingRecord?.visitId ?? editingRecord?.visit_id ?? '';
    const activeMr = patient.mrNo || patient.mr_no || editingRecord?.care_mr_no || '';
    if (rawVal && activeMr && String(rawVal).trim().toLowerCase() === String(activeMr).trim().toLowerCase()) {
      return '';
    }
    return rawVal;
  });

  const currentHfId = editingRecord?.hf_id || editingRecord?.id || null;

  const {
    errors: uniqueErrors,
    loading: uniqueLoading,
    isChecking: isUniqueChecking,
    hasUniquenessErrors,
    verifyFieldUnique,
    showDuplicateModal,
    clearFieldError: clearUniqueError
  } = useUniqueCheck();

  // 3. Initial Clinical Assessment States
  const [previousDiagnosis, setPreviousDiagnosis] = useState(editingRecord?.previous_diagnosis ?? editingRecord?.previousDiagnosis ?? '');

  // Medical History Enums/Flags
  const [historyCabg, setHistoryCabg] = useState(editingRecord?.history_cabg ?? null);
  const [historyPtca, setHistoryPtca] = useState(editingRecord?.history_ptca ?? null);
  const [historyStroke, setHistoryStroke] = useState(editingRecord?.history_stroke ?? null);
  const [historyMajorBleed, setHistoryMajorBleed] = useState(editingRecord?.history_major_bleed ?? null);
  const [historyThrombolysis, setHistoryThrombolysis] = useState(editingRecord?.history_thrombolysis ?? null);
  const [historyPastMi, setHistoryPastMi] = useState(editingRecord?.history_past_mi ?? null);
  const [pastMiYearsAgo, setPastMiYearsAgo] = useState(editingRecord?.past_mi_years_ago ?? '');
  const [pastMiLocation, setPastMiLocation] = useState(editingRecord?.past_mi_location ?? '');
  const [historyOther, setHistoryOther] = useState(editingRecord?.history_other ?? '');

  // Recent Hospitalization Details
  const [previousHfHospitalization, setPreviousHfHospitalization] = useState(editingRecord?.previous_hf_hospitalization ?? null);
  const [recentHospitalizationDates, setRecentHospitalizationDates] = useState(() =>
    normalizeSingleInputDate(editingRecord?.recent_hospitalization_dates)
  );
  const [recentHospitalizationReasons, setRecentHospitalizationReasons] = useState(editingRecord?.recent_hospitalization_reasons ?? '');

  // VT/VF Risk Assessment Details
  const [documentedVtVf, setDocumentedVtVf] = useState(editingRecord?.documented_vt_vf ?? null);
  const [complaintsSyncope, setComplaintsSyncope] = useState(() => {
    const sFreq = editingRecord?.syncope_frequency ?? editingRecord?.syncopeFrequency ?? editingRecord?.vtvfRiskAssessment?.syncopeFrequency ?? editingRecord?.vtvfRiskAssessment?.syncope_frequency ?? '';
    if (sFreq && String(sFreq).trim() !== '') return 'Yes';
    if (editingRecord?.complaints_syncope === 'Yes' || editingRecord?.complaints_syncope_presyncope === 'Yes' || editingRecord?.vtvfRiskAssessment?.syncopeComplaints === true || editingRecord?.vtvfRiskAssessment?.complaintsSyncope === 'Yes') return 'Yes';
    if (editingRecord?.complaints_syncope === 'No' || editingRecord?.complaints_syncope_presyncope === 'No') return 'No';
    return null;
  });
  const [syncopeFrequency, setSyncopeFrequency] = useState(() => {
    const sFreq = editingRecord?.syncope_frequency ?? editingRecord?.syncopeFrequency ?? editingRecord?.vtvfRiskAssessment?.syncopeFrequency ?? editingRecord?.vtvfRiskAssessment?.syncope_frequency ?? '';
    return sFreq || '';
  });
  const [documentedPvcs, setDocumentedPvcs] = useState(editingRecord?.documented_pvcs ?? null);
  const [pvcCount, setPvcCount] = useState(editingRecord?.pvc_count ?? '');
  const [pvcFrequency, setPvcFrequency] = useState(editingRecord?.pvc_frequency ?? '');
  const [documentedNsvt, setDocumentedNsvt] = useState(editingRecord?.documented_nsvt ?? null);
  const [nsvtFrequency, setNsvtFrequency] = useState(editingRecord?.nsvt_frequency ?? '');

  // Vitals & Metrics
  const [vWeight, setVWeight] = useState(editingRecord?.weight ?? '');
  const [vUnableToWeigh, setVUnableToWeigh] = useState(editingRecord?.unable_to_weigh ?? null);
  const [vUnableToWeighReason, setVUnableToWeighReason] = useState(editingRecord?.unable_to_weigh_reason ?? '');
  const [vHeight, setVHeight] = useState(editingRecord?.height ?? '');
  const [vHr, setVHr] = useState(editingRecord?.heart_rate ?? '');
  const [vHrRegular, setVHrRegular] = useState(editingRecord?.heart_rate_regular ?? null);
  const [vHrIrregular, setVHrIrregular] = useState(editingRecord?.heart_rate_irregular ?? null);
  const [vRr, setVRr] = useState(editingRecord?.respiratory_rate ?? '');
  const [vO2, setVO2] = useState(editingRecord?.oxygen_saturation ?? '');
  const [vBpSittingSystolic, setVBpSittingSystolic] = useState(editingRecord?.systolic_bp_sitting ?? '');
  const [vBpSittingDiastolic, setVBpSittingDiastolic] = useState(editingRecord?.diastolic_bp_sitting ?? '');
  const [vBpStandingSystolic, setVBpStandingSystolic] = useState(editingRecord?.systolic_bp_standing ?? '');
  const [vBpStandingDiastolic, setVBpStandingDiastolic] = useState(editingRecord?.diastolic_bp_standing ?? '');

  const [vMentalAlert, setVMentalAlert] = useState(editingRecord?.mental_status_alert ?? null);
  const [vMentalConfused, setVMentalConfused] = useState(editingRecord?.mental_status_confused ?? null);
  const [vMentalDrowsy, setVMentalDrowsy] = useState(editingRecord?.mental_status_drowsy ?? null);

  // Symptoms Checklist Variables (Enum 'Yes'/'No')
  const [symptomDyspneaAtRest, setSymptomDyspneaAtRest] = useState(editingRecord?.dyspnea_at_rest ?? null);
  const [symptomDyspneaWithExertion, setSymptomDyspneaWithExertion] = useState(editingRecord?.dyspnea_with_exertion ?? null);
  const [symptomFatigue, setSymptomFatigue] = useState(editingRecord?.fatigue ?? null);
  const [symptomOrthopnea, setSymptomOrthopnea] = useState(editingRecord?.orthopnea ?? null);
  const [symptomLossOfAppetite, setSymptomLossOfAppetite] = useState(editingRecord?.loss_of_appetite_bloating ?? null);
  const [symptomDecreasedExercise, setSymptomDecreasedExercise] = useState(editingRecord?.decreased_exercise_tolerance ?? null);
  const [symptomWeightGain, setSymptomWeightGain] = useState(editingRecord?.weight_gain ?? null);
  const [symptomWeightLoss, setSymptomWeightLoss] = useState(editingRecord?.weight_loss ?? null);
  const [symptomSyncope, setSymptomSyncope] = useState(editingRecord?.syncope ?? null);
  const [symptomPnd, setSymptomPnd] = useState(editingRecord?.pnd ?? null);
  const [symptomMuscleCramps, setSymptomMuscleCramps] = useState(editingRecord?.muscle_cramps ?? null);
  const [symptomWheeze, setSymptomWheeze] = useState(editingRecord?.wheeze ?? null);
  const [symptomGiddiness, setSymptomGiddiness] = useState(editingRecord?.giddiness ?? null);
  const [symptomOther, setSymptomOther] = useState(editingRecord?.symptom_other ?? null);
  const [symptomOtherDetails, setSymptomOtherDetails] = useState(editingRecord?.symptom_other_details ?? '');

  // Volume Overload Signs Checklist Variables (Enum 'Yes'/'No')
  const [signPeripheralEdema, setSignPeripheralEdema] = useState(editingRecord?.peripheral_edema ?? null);
  const [signRales, setSignRales] = useState(editingRecord?.rales ?? null);
  const [signHepatomegaly, setSignHepatomegaly] = useState(editingRecord?.hepatomegaly ?? null);
  const [signAscites, setSignAscites] = useState(editingRecord?.ascites ?? null);
  const [signJvp, setSignJvp] = useState(editingRecord?.jugular_venous_pressure ?? null);
  const [signClinicalOther, setSignClinicalOther] = useState(editingRecord?.clinical_sign_other ?? null);
  const [signClinicalOtherDetails, setSignClinicalOtherDetails] = useState(editingRecord?.clinical_sign_other_details ?? '');

  // Global Context Parameters
  const [hfType, setHfType] = useState(() => {
    const raw = editingRecord?.typeOfHF || editingRecord?.finalAssessment?.finalTypeOfHF;
    if (raw && (raw.includes('HFpEF') || raw.includes('preserved'))) return 'HFpEF (HF with preserved EF)';
    if (raw && (raw.includes('HFrEF') || raw.includes('reduced'))) return 'HFrEF (HF with reduced EF)';
    if (editingRecord?.finalClinicalAssessment?.hfpef === 'Yes') return 'HFpEF (HF with preserved EF)';
    if (editingRecord?.finalClinicalAssessment?.hfref === 'Yes') return 'HFrEF (HF with reduced EF)';
    return null;
  });
  const [hfStage, setHfStage] = useState(() => {
    const raw = editingRecord?.stageOfHF || editingRecord?.finalAssessment?.finalStage;
    if (raw) return raw;
    if (editingRecord?.finalClinicalAssessment?.stage_a === 'Yes') return 'Stage A';
    if (editingRecord?.finalClinicalAssessment?.stage_b === 'Yes') return 'Stage B';
    if (editingRecord?.finalClinicalAssessment?.stage_c === 'Yes') return 'Stage C';
    if (editingRecord?.finalClinicalAssessment?.stage_d === 'Yes') return 'Stage D';
    return null;
  });
  const [hfNyha, setHfNyha] = useState(() => {
    const raw = editingRecord?.nyhaClass || editingRecord?.finalAssessment?.finalNyhaClass;
    if (raw) return raw;
    if (editingRecord?.finalClinicalAssessment?.nyha_class_1 === 'Yes') return 'NYHA Class I';
    if (editingRecord?.finalClinicalAssessment?.nyha_class_2 === 'Yes') return 'NYHA Class II';
    if (editingRecord?.finalClinicalAssessment?.nyha_class_3 === 'Yes') return 'NYHA Class III';
    if (editingRecord?.finalClinicalAssessment?.nyha_class_4 === 'Yes') return 'NYHA Class IV';
    return null;
  });
  const [hfAf, setHfAf] = useState(editingRecord?.afStatus ?? null);
  const [hfEtiologyCv, setHfEtiologyCv] = useState(editingRecord?.hfEtiology?.cardiovascular ?? []);
  const [hfEtiologyNonCv, setHfEtiologyNonCv] = useState(editingRecord?.hfEtiology?.nonCardiac ?? []);
  const [hfEtiologyPulm, setHfEtiologyPulm] = useState(editingRecord?.hfEtiology?.pulmonary ?? []);

  // 4. Final Clinical Assessment States
  const [finalNyha, setFinalNyha] = useState(editingRecord?.finalAssessment?.finalNyhaClass ?? editingRecord?.nyhaClass ?? null);
  const [finalStage, setFinalStage] = useState(editingRecord?.finalAssessment?.finalStage ?? editingRecord?.stageOfHF ?? null);
  const [finalHfType, setFinalHfType] = useState(editingRecord?.finalAssessment?.finalTypeOfHF ?? editingRecord?.typeOfHF ?? null);
  const [maceEvents, setMaceEvents] = useState(editingRecord?.finalAssessment?.mace ?? []);
  const [finalClinicalNotes, setFinalClinicalNotes] = useState(editingRecord?.finalAssessment?.clinicalNotes ?? '');

  // New Comorbidities & Risk Factors states
  const [etiologyOther, setEtiologyOther] = useState(editingRecord?.finalAssessment?.etiologyOther ?? null);
  const [etiologyOtherDetails, setEtiologyOtherDetails] = useState(editingRecord?.finalAssessment?.etiologyOtherDetails ?? '');
  const [comorbidities, setComorbidities] = useState(editingRecord?.finalAssessment?.comorbidities ?? []);
  const [otherComorbidity, setOtherComorbidity] = useState(editingRecord?.finalAssessment?.otherComorbidity ?? '');
  const [hasOtherComorbidity, setHasOtherComorbidity] = useState(() => {
    const val = editingRecord?.finalAssessment?.otherComorbidity ?? '';
    return val !== '' && val !== 'None';
  });
  const [riskFactors, setRiskFactors] = useState(editingRecord?.finalAssessment?.riskFactors ?? []);
  const [otherRiskFactor, setOtherRiskFactor] = useState(editingRecord?.finalAssessment?.otherRiskFactor ?? '');
  const [hasOtherRiskFactor, setHasOtherRiskFactor] = useState(() => {
    const val = editingRecord?.finalAssessment?.otherRiskFactor ?? '';
    return val !== '' && val !== 'None';
  });

  // Expanded MACE States matching the image fields exactly
  const [maceHospitalization, setMaceHospitalization] = useState(editingRecord?.finalAssessment?.maceHospitalization ?? null);
  const [maceStroke, setMaceStroke] = useState(editingRecord?.finalAssessment?.maceStroke ?? null);
  const [maceProcedures, setMaceProcedures] = useState(editingRecord?.finalAssessment?.maceProcedures ?? null);
  const [maceMajorBleed, setMaceMajorBleed] = useState(editingRecord?.finalAssessment?.maceMajorBleed ?? null);
  const [maceSevereArrhythmia, setMaceSevereArrhythmia] = useState(editingRecord?.finalAssessment?.maceSevereArrhythmia ?? null);
  const [maceOther, setMaceOther] = useState(editingRecord?.finalAssessment?.maceOther ?? null);
  const [maceOtherDetails, setMaceOtherDetails] = useState(editingRecord?.finalAssessment?.maceOtherDetails ?? '');

  // Death fields inside MACE
  const [maceDeath, setMaceDeath] = useState(editingRecord?.finalAssessment?.maceDeath ?? null);
  const [maceDeathDate, setMaceDeathDate] = useState(editingRecord?.finalAssessment?.maceDeathDate ?? '');
  const [maceDeathLocation, setMaceDeathLocation] = useState(editingRecord?.finalAssessment?.maceDeathLocation ?? '');
  const [maceDeathReason, setMaceDeathReason] = useState(editingRecord?.finalAssessment?.maceDeathReason ?? '');
  const [maceNone, setMaceNone] = useState(editingRecord?.finalAssessment?.maceNone ?? null);
  const [hospNote, setHospNote] = useState(editingRecord?.finalAssessment?.hospNote || editingRecord?.hosp_note || editingRecord?.finalClinicalAssessment?.hosp_note || '');
  const [strokeNote, setStrokeNote] = useState(editingRecord?.finalAssessment?.strokeNote || editingRecord?.stroke_note || editingRecord?.finalClinicalAssessment?.stroke_note || '');
  const [bleedNote, setBleedNote] = useState(editingRecord?.finalAssessment?.bleedNote || editingRecord?.bleed_note || editingRecord?.finalClinicalAssessment?.bleed_note || '');
  const [arrhythmiaNote, setArrhythmiaNote] = useState(editingRecord?.finalAssessment?.arrhythmiaNote || editingRecord?.arrhythmia_note || editingRecord?.finalClinicalAssessment?.arrhythmia_note || '');
  const [procedureNote, setProcedureNote] = useState(editingRecord?.finalAssessment?.procedureNote || editingRecord?.procedure_note || editingRecord?.finalClinicalAssessment?.procedure_note || '');
  const [otherNote, setOtherNote] = useState(editingRecord?.finalAssessment?.otherNote || editingRecord?.other_note || editingRecord?.finalClinicalAssessment?.other_note || '');
  const [deathNote, setDeathNote] = useState(editingRecord?.finalAssessment?.deathNote || editingRecord?.death_note || editingRecord?.finalClinicalAssessment?.death_note || '');

  // 5. Investigations
  const [selectedInvestigations, setSelectedInvestigations] = useState(editingRecord?.investigations?.selected ?? []);

  // --- Vaccinations & Blood Group States ---
  const [vacPneumococcal, setVacPneumococcal] = useState(editingRecord?.investigations?.vacPneumococcal === 'Yes' || editingRecord?.investigations?.vacPneumococcal === true);
  const [vacPneumococcalDate, setVacPneumococcalDate] = useState(editingRecord?.investigations?.vacPneumococcalDate ?? '');
  const [vacInfluenza, setVacInfluenza] = useState(editingRecord?.investigations?.vacInfluenza === 'Yes' || editingRecord?.investigations?.vacInfluenza === true);
  const [vacInfluenzaDate, setVacInfluenzaDate] = useState(editingRecord?.investigations?.vacInfluenzaDate ?? '');
  const [bloodGroup, setBloodGroup] = useState(editingRecord?.investigations?.bloodGroup ?? '');

  // Section 11: Follow-up Assessment State
  const followupAssessmentRef = React.useRef(null);
  const [followupAssessment, setFollowupAssessment] = useState(
    editingRecord?.followupAssessment || editingRecord?.followup_assessment || null
  );

  // --- Lab Test State Structure ---

  const formatDateToView = (val) => {
    return formatDateForDisplay(val);
  };

  const renderInlineDate = (val, onChange, customClass = null, error = null, max = null) => {
    if (readOnly) {
      return <span className="text-slate-900 font-bold text-xs px-1">{formatDateToView(val) || '—'}</span>;
    }
    const displayVal = formatDateForDisplay(val);
    const isoVal = val ? String(val).split('T')[0] : '';
    const baseClass = (!customClass || customClass.includes('border-b') || customClass.includes('bg-transparent')) ? INPUT_NORMAL_STYLES : customClass;

    return (
      <div className="relative inline-flex items-center">
        <input
          type="text"
          placeholder="dd-mm-yyyy"
          value={displayVal ?? ''}
          onChange={(e) => {
            const raw = e.target.value;
            if (!raw.trim()) onChange('');
            else if (/^\d{2}[-/]\d{2}[-/]\d{4}$/.test(raw.trim())) onChange(formatDateForDatabase(raw.trim()));
            else onChange(raw);
          }}
          className={`${error ? INPUT_ERROR_STYLES : baseClass} pr-7`}
        />
        <input
          type="date"
          max={max || undefined}
          value={isoVal && /^\d{4}-\d{2}-\d{2}$/.test(isoVal) ? isoVal : ''}
          onChange={(e) => onChange(e.target.value)}
          className="absolute right-1 text-slate-400 cursor-pointer w-4 h-4 opacity-70 hover:opacity-100"
        />
      </div>
    );
  };

  const renderLabDateInput = (val, onChange, error = null) => {
    if (readOnly) {
      return <span className="text-slate-900 font-bold text-xs text-right w-full block">{formatDateToView(val) || '—'}</span>;
    }
    const displayVal = formatDateForDisplay(val);
    const isoVal = val ? String(val).split('T')[0] : '';

    return (
      <div className="relative flex items-center w-full">
        <input
          type="text"
          placeholder="dd-mm-yyyy"
          value={displayVal ?? ''}
          onChange={(e) => {
            const raw = e.target.value;
            if (!raw.trim()) onChange('');
            else if (/^\d{2}[-/]\d{2}[-/]\d{4}$/.test(raw.trim())) onChange(formatDateForDatabase(raw.trim()));
            else onChange(raw);
          }}
          className={`${error ? INPUT_ERROR_STYLES : INPUT_NORMAL_STYLES} text-right pr-7`}
        />
        <input
          type="date"
          value={isoVal && /^\d{4}-\d{2}-\d{2}$/.test(isoVal) ? isoVal : ''}
          onChange={(e) => onChange(e.target.value)}
          className="absolute right-1 text-slate-400 cursor-pointer w-4 h-4 opacity-70 hover:opacity-100"
        />
      </div>
    );
  };

  const [labTests, setLabTests] = useState(editingRecord?.investigations?.labTests ?? {
    potassium: { checked: false, result: '', date: '' },
    creatinine: { checked: false, result: '', date: '' },
    hb: { checked: false, result: '', date: '' },
    calcium: { checked: false, result: '', date: '' },
    bun: { checked: false, result: '', date: '' },
    glucose: { checked: false, result: '', date: '' },
    hba1c: { checked: false, result: '', date: '' },
    magnesium: { checked: false, result: '', date: '' },
    sodium: { checked: false, result: '', date: '' },
    tsh: { checked: false, result: '', date: '' },
    t3: { checked: false, result: '', date: '' },
    t4: { checked: false, result: '', date: '' },
    bnp: { checked: false, result: '', date: '' },
    ntProBnp: { checked: false, result: '', date: '' },
    ldl: { checked: false, result: '', date: '' },
    inr: { checked: false, result: '', date: '' },
    st2: { checked: false, result: '', date: '' },
    other: { checked: false, name: '', result: '', date: '' }
  });

  const handleFieldChange = (fieldName, value, setter, setErrorState) => {
    if (fieldName === 'monthlyIncome') {
      const formatted = formatIndianCurrency(value);
      setter(formatted);
      const res = validateField(fieldName, formatted);
      if (!res.isValid) {
        setErrorState(res.error);
      } else if (res.warning) {
        setErrorState(res.warning);
      } else {
        setErrorState(null);
      }
      return;
    }
    const percentageFields = [
      'echoEfPercent', 'bivPacingPercent', 'afibBurden', 'o2Saturation', 'mriLvef', 'hba1c'
    ];
    const numericalFields = [
      'weight', 'height', 'heartRate', 'respiratoryRate',
      'systolicBp', 'diastolicBp', 'echoEaRatio', 'echoRvTapsv',
      'echoEePrimeRatio', 'echoEDecelTime', 'echoLaDimension', 'echoLvSystole',
      'echoLvDiastole', 'echoRvSystolicPressure', 'ecgQrsDuration', 'ecgQt',
      'ecgQtc', 'cxrCtRatio', 'pvcCount', 'nsvtEpisodes', 'svtEpisodes',
      'numberOfShocks', 'appropriateShocks', 'inappropriateShocks',
      'atpTimes', 'sixMwtDistance', 'sixMwtHrRecovery', 'holterHrv',
      'daysHospitalized'
    ];
    if (percentageFields.includes(fieldName)) {
      if (value !== '' && !/^[0-9]*\.?[0-9]*$/.test(value)) {
        return;
      }
      value = sanitizePercentage(value, 3);
    } else if (numericalFields.includes(fieldName)) {
      if (value !== '' && !/^[0-9]*\.?[0-9]*$/.test(value)) {
        return;
      }
      value = sanitizeDecimal(value, 3);
    }
    const res = validateField(fieldName, value);
    if (!res.isValid) {
      setErrorState(res.error);
    } else if (res.warning) {
      setErrorState(res.warning);
    } else {
      setErrorState(null);
    }
    setter(value);
  };

  const handleNumericChange = (setter, val, isPercent = false) => {
    if (val === '' || /^[0-9]*\.?[0-9]*$/.test(val)) {
      setter(isPercent ? sanitizePercentage(val, 3) : sanitizeDecimal(val, 3));
    }
  };

  const handlePastMiYearsAgoChange = (val) => {
    setPastMiYearsAgo(val);
    if (val === '' || val === null || val === undefined) {
      setFormErrors((prev) => {
        const next = { ...prev };
        delete next.pastMiYearsAgo;
        return next;
      });
      return;
    }
    const num = Number(val);
    if (isNaN(num) || num >= 125 || num < 0) {
      setFormErrors((prev) => ({
        ...prev,
        pastMiYearsAgo: 'Must be less than 125 years.'
      }));
    } else {
      setFormErrors((prev) => {
        const next = { ...prev };
        delete next.pastMiYearsAgo;
        return next;
      });
    }
  };

  const handleDoseChange = (val, setDose, label) => {
    if (val !== '' && !/^[0-9]*\.?[0-9]*$/.test(val)) {
      return;
    }
    const cleanVal = sanitizeDecimal(val, 3);
    const res = validateField('dose', cleanVal);
    setDose(cleanVal);
    setDoseErrors(prev => ({
      ...prev,
      [label]: res.isValid ? (res.warning || null) : res.error
    }));
  };

  const handleLabChange = (key, field, value) => {
    if (field === 'result') {
      if (value !== '' && !/^[0-9]*\.?[0-9]*$/.test(value)) {
        return;
      }
      if (key === 'hba1c') {
        value = sanitizePercentage(value, 3);
      } else {
        value = sanitizeDecimal(value, 3);
      }
    }
    setLabTests(prev => ({
      ...prev,
      [key]: { ...prev[key], [field]: value }
    }));
  };

  // --- Diagnostic Modality States ---
  // ECG
  const [ecgDate, setEcgDate] = useState(editingRecord?.investigations?.ecgDate ?? '');
  const [ecgQrsDuration, setEcgQrsDuration] = useState(editingRecord?.investigations?.ecgQrsDuration ?? '');
  const [ecgRhythm, setEcgRhythm] = useState(editingRecord?.investigations?.ecgRhythm ?? '');
  const [ecgRhythmOther, setEcgRhythmOther] = useState(editingRecord?.investigations?.ecgRhythmOther ?? '');
  const [ecgAvConduction, setEcgAvConduction] = useState(editingRecord?.investigations?.ecgAvConduction ?? '');
  const [ecgQWaves, setEcgQWaves] = useState(editingRecord?.investigations?.ecgQWaves ?? '');
  const [ecgQWavesLeads, setEcgQWavesLeads] = useState(editingRecord?.investigations?.ecgQWavesLeads ?? '');
  const [ecgBlockages, setEcgBlockages] = useState(() => {
    if (editingRecord?.investigations?.ecgBlockages) return editingRecord.investigations.ecgBlockages;
    if (editingRecord?.investigations?.ecg_lbbb === 'Yes' || editingRecord?.investigations?.lbbb === true || editingRecord?.investigations?.lbbb === 'Yes' || editingRecord?.cardiacInvestigations?.ecg_lbbb === 'Yes') return 'LBBB';
    if (editingRecord?.investigations?.ecg_rbbb === 'Yes' || editingRecord?.investigations?.rbbb === true || editingRecord?.investigations?.rbbb === 'Yes' || editingRecord?.cardiacInvestigations?.ecg_rbbb === 'Yes') return 'RBBB';
    if (editingRecord?.investigations?.ecg_block_other === 'Yes' || editingRecord?.investigations?.blockOther === true || editingRecord?.investigations?.blockOther === 'Yes' || editingRecord?.cardiacInvestigations?.ecg_block_other === 'Yes') return 'Other';
    return editingRecord?.investigations?.ecgBlockages ?? '';
  });
  const [ecgBlockagesOther, setEcgBlockagesOther] = useState(() => {
    return editingRecord?.investigations?.ecgBlockagesOther ||
      editingRecord?.investigations?.blockOtherDetails ||
      editingRecord?.investigations?.ecg_block_other_details ||
      editingRecord?.cardiacInvestigations?.ecg_block_other_details ||
      '';
  });
  const [ecgExtraBeats, setEcgExtraBeats] = useState(() => {
    const raw = editingRecord?.investigations?.ecgExtraBeats;
    if (raw) {
      if (raw.includes('APC')) return 'APC';
      if (raw.includes('VPC')) return 'VPC';
      if (raw.includes('None')) return 'None';
      return raw;
    }
    if (editingRecord?.cardiacInvestigations?.ecg_apc === 'Yes') return 'APC';
    if (editingRecord?.cardiacInvestigations?.ecg_vpc === 'Yes') return 'VPC';
    if (editingRecord?.cardiacInvestigations?.ecg_extra_beats_none === 'Yes') return 'None';
    return '';
  });
  const [ecgQt, setEcgQt] = useState(editingRecord?.investigations?.ecgQt ?? '');
  const [ecgQtc, setEcgQtc] = useState(editingRecord?.investigations?.ecgQtc ?? '');

  // Chest X-ray
  const [cxrDate, setCxrDate] = useState(editingRecord?.investigations?.cxrDate ?? '');
  const [cxrCtRatio, setCxrCtRatio] = useState(editingRecord?.investigations?.cxrCtRatio ?? '');
  const [cxrPvh, setCxrPvh] = useState(editingRecord?.investigations?.cxrPvh ?? false);
  const [cxrPulmonaryEdema, setCxrPulmonaryEdema] = useState(editingRecord?.investigations?.cxrPulmonaryEdema ?? false);
  const [cxrPleuralEffusion, setCxrPleuralEffusion] = useState(editingRecord?.investigations?.cxrPleuralEffusion ?? false);
  const [cxrOthers, setCxrOthers] = useState(editingRecord?.investigations?.cxrOthers ?? '');
  const [hasCxrOthers, setHasCxrOthers] = useState(() => {
    const val = editingRecord?.investigations?.cxrOthers ?? '';
    return val !== '';
  });

  // ECHO
  const [echoDate, setEchoDate] = useState(editingRecord?.investigations?.echoDate ?? '');
  const [chkEchoEfPercent, setChkEchoEfPercent] = useState(Boolean(editingRecord?.investigations?.echoEfPercent));
  const [echoEfPercent, setEchoEfPercent] = useState(editingRecord?.investigations?.echoEfPercent ?? '');
  const [chkEchoEaRatio, setChkEchoEaRatio] = useState(Boolean(editingRecord?.investigations?.echoEaRatio));
  const [echoEaRatio, setEchoEaRatio] = useState(editingRecord?.investigations?.echoEaRatio ?? '');
  const [chkEchoRvTapsv, setChkEchoRvTapsv] = useState(Boolean(editingRecord?.investigations?.echoRvTapsv));
  const [echoRvTapsv, setEchoRvTapsv] = useState(editingRecord?.investigations?.echoRvTapsv ?? '');
  const [chkEchoEePrimeRatio, setChkEchoEePrimeRatio] = useState(Boolean(editingRecord?.investigations?.echoEePrimeRatio));
  const [echoEePrimeRatio, setEchoEePrimeRatio] = useState(editingRecord?.investigations?.echoEePrimeRatio ?? '');
  const [chkEchoEDecelTime, setChkEchoEDecelTime] = useState(Boolean(editingRecord?.investigations?.echoEDecelTime));
  const [echoEDecelTime, setEchoEDecelTime] = useState(editingRecord?.investigations?.echoEDecelTime ?? '');
  const [echoLaDimension, setEchoLaDimension] = useState(editingRecord?.investigations?.echoLaDimension ?? false);
  const [echoLvSystole, setEchoLvSystole] = useState(editingRecord?.investigations?.echoLvSystole ?? false);
  const [echoLvDiastole, setEchoLvDiastole] = useState(editingRecord?.investigations?.echoLvDiastole ?? false);
  const [echoMrMitralRegurg, setEchoMrMitralRegurg] = useState(() => {
    const raw = editingRecord?.investigations?.echoMrMitralRegurg;
    if (raw) {
      if (raw.includes('4plus') || raw.includes('4+')) return '4plus';
      if (raw.includes('3plus') || raw.includes('3+')) return '3plus';
      if (raw.includes('2plus') || raw.includes('2+')) return '2plus';
      if (raw.includes('1plus') || raw.includes('1+')) return '1plus';
      if (raw.includes('None')) return 'None';
      return raw;
    }
    if (editingRecord?.cardiacInvestigations?.mitral_regurgitation_4plus === 'Yes') return '4plus';
    if (editingRecord?.cardiacInvestigations?.mitral_regurgitation_3plus === 'Yes') return '3plus';
    if (editingRecord?.cardiacInvestigations?.mitral_regurgitation_2plus === 'Yes') return '2plus';
    if (editingRecord?.cardiacInvestigations?.mitral_regurgitation_1plus === 'Yes') return '1plus';
    if (editingRecord?.cardiacInvestigations?.mitral_regurgitation_none === 'Yes') return 'None';
    return '';
  });
  const [echoOtherValves, setEchoOtherValves] = useState(editingRecord?.investigations?.echoOtherValves ?? '');
  const [echoRvSystolicPressure, setEchoRvSystolicPressure] = useState(editingRecord?.investigations?.echoRvSystolicPressure ?? '');
  const [echoRvFunction, setEchoRvFunction] = useState(editingRecord?.investigations?.echoRvFunction ?? '');
  const [echoRwmi, setEchoRwmi] = useState(() => {
    const raw = editingRecord?.investigations?.echoRwmi;
    if (raw) {
      if (raw.includes('None') || raw.includes('No RWMI')) return 'None';
      if (raw.includes('Global')) return 'Global';
      if (raw.includes('Anterior')) return 'Anterior';
      if (raw.includes('Lateral')) return 'Lateral';
      if (raw.includes('Inferior')) return 'Inferior';
      return raw;
    }
    if (editingRecord?.cardiacInvestigations?.rwmi_none === 'Yes') return 'None';
    if (editingRecord?.cardiacInvestigations?.rwmi_global === 'Yes') return 'Global';
    if (editingRecord?.cardiacInvestigations?.rwmi_anterior === 'Yes') return 'Anterior';
    if (editingRecord?.cardiacInvestigations?.rwmi_lateral === 'Yes') return 'Lateral';
    if (editingRecord?.cardiacInvestigations?.rwmi_inferior === 'Yes') return 'Inferior';
    return '';
  });

  // Holter
  const [holterDate, setHolterDate] = useState(editingRecord?.investigations?.holterDate ?? '');
  const [holterVpcChecked, setHolterVpcChecked] = useState(editingRecord?.investigations?.holterVpcChecked ?? false);
  const [holterVentricularArrhythmia, setHolterVentricularArrhythmia] = useState(editingRecord?.investigations?.holterVentricularArrhythmia ?? '');
  const [holterAtrialArrhythmias, setHolterAtrialArrhythmias] = useState(editingRecord?.investigations?.holterAtrialArrhythmias ?? '');
  const [holterHrv, setHolterHrv] = useState(editingRecord?.investigations?.holterHrv ?? '');

  // Stress Test
  const [stressStatus, setStressStatus] = useState(editingRecord?.investigations?.stressStatus ?? '');
  const [stressDate, setStressDate] = useState(editingRecord?.investigations?.stressDate ?? '');
  const [stressMets, setStressMets] = useState(editingRecord?.investigations?.stressMets ?? '');
  const [stressTargetHr, setStressTargetHr] = useState(editingRecord?.investigations?.stressTargetHr ?? '');
  const [stressIschemicChanges, setStressIschemicChanges] = useState(editingRecord?.investigations?.stressIschemicChanges ?? '');
  const [stressArrhythmias, setStressArrhythmias] = useState(editingRecord?.investigations?.stressArrhythmias ?? '');

  // Cardiac MRI / PET / 6MWT / Anaerobic / Angiogram / Biopsy
  const [chkMriLvef, setChkMriLvef] = useState(Boolean(editingRecord?.investigations?.mriLvef));
  const [mriLvef, setMriLvef] = useState(editingRecord?.investigations?.mriLvef ?? '');
  const [mriScar, setMriScar] = useState(editingRecord?.investigations?.mriScar ?? '');
  const [mriDate, setMriDate] = useState(editingRecord?.investigations?.mriDate ?? '');
  const [petDate, setPetDate] = useState(editingRecord?.investigations?.petDate ?? '');
  const [sixMwtStatus, setSixMwtStatus] = useState(editingRecord?.investigations?.sixMwtStatus ?? '');
  const [sixMwtDate, setSixMwtDate] = useState(editingRecord?.investigations?.sixMwtDate ?? '');
  const [sixMwtDistance, setSixMwtDistance] = useState(editingRecord?.investigations?.sixMwtDistance ?? '');
  const [sixMwtHrRecovery, setSixMwtHrRecovery] = useState(editingRecord?.investigations?.sixMwtHrRecovery ?? '');
  const [sixMwtNotDoneReason, setSixMwtNotDoneReason] = useState(editingRecord?.investigations?.sixMwtNotDoneReason ?? '');
  const [anaerobicDate, setAnaerobicDate] = useState(editingRecord?.investigations?.anaerobicDate ?? '');
  const [angioStatus, setAngioStatus] = useState(editingRecord?.investigations?.angioStatus ?? '');
  const [angioDate, setAngioDate] = useState(editingRecord?.investigations?.angioDate ?? '');
  const [angioFinding, setAngioFinding] = useState(editingRecord?.investigations?.angioFinding ?? '');
  const [biopsyStatus, setBiopsyStatus] = useState(editingRecord?.investigations?.biopsyStatus ?? '');
  const [biopsyDate, setBiopsyDate] = useState(editingRecord?.investigations?.biopsyDate ?? '');

  // 6. Medical Therapy
  // Part 1: Beta Blockers, ACE Inhibitors, ARBs, Aldosterone Antagonists
  const [carvedilol, setCarvedilol] = useState(editingRecord?.medicalTherapy?.carvedilol ?? null);
  const [carvedilolDose, setCarvedilolDose] = useState(editingRecord?.medicalTherapy?.carvedilol_dose ?? editingRecord?.medicalTherapy?.carvedilolDose ?? '');
  const [bisoprolol, setBisoprolol] = useState(editingRecord?.medicalTherapy?.bisoprolol ?? null);
  const [bisoprololDose, setBisoprololDose] = useState(editingRecord?.medicalTherapy?.bisoprolol_dose ?? editingRecord?.medicalTherapy?.bisoprololDose ?? '');
  const [metoprololSuccinate, setMetoprololSuccinate] = useState(editingRecord?.medicalTherapy?.metoprolol_succinate ?? editingRecord?.medicalTherapy?.metoprololSuccinate ?? null);
  const [metoprololSuccinateDose, setMetoprololSuccinateDose] = useState(editingRecord?.medicalTherapy?.metoprolol_succinate_dose ?? editingRecord?.medicalTherapy?.metoprololSuccinateDose ?? '');
  const [nebivolol, setNebivolol] = useState(editingRecord?.medicalTherapy?.nebivolol ?? null);
  const [nebivololDose, setNebivololDose] = useState(editingRecord?.medicalTherapy?.nebivolol_dose ?? editingRecord?.medicalTherapy?.nebivololDose ?? '');
  const [betaBlockerOther, setBetaBlockerOther] = useState(editingRecord?.medicalTherapy?.beta_blocker_other ?? editingRecord?.medicalTherapy?.betaBlockerOther ?? null);
  const [betaBlockerOtherName, setBetaBlockerOtherName] = useState(editingRecord?.medicalTherapy?.beta_blocker_other_name ?? editingRecord?.medicalTherapy?.betaBlockerOtherName ?? '');
  const [betaBlockerOtherDose, setBetaBlockerOtherDose] = useState(editingRecord?.medicalTherapy?.beta_blocker_other_dose ?? editingRecord?.medicalTherapy?.betaBlockerOtherDose ?? '');
  const [betaNotUsedBradycardia, setBetaNotUsedBradycardia] = useState(editingRecord?.medicalTherapy?.beta_not_used_bradycardia ?? editingRecord?.medicalTherapy?.betaNotUsedBradycardia ?? null);
  const [betaNotUsedHeartBlocks, setBetaNotUsedHeartBlocks] = useState(editingRecord?.medicalTherapy?.beta_not_used_heart_blocks ?? editingRecord?.medicalTherapy?.betaNotUsedHeartBlocks ?? null);
  const [betaNotUsedCopdAsthma, setBetaNotUsedCopdAsthma] = useState(editingRecord?.medicalTherapy?.beta_not_used_copd_asthma ?? editingRecord?.medicalTherapy?.betaNotUsedCopdAsthma ?? null);
  const [betaNotUsedHypotension, setBetaNotUsedHypotension] = useState(editingRecord?.medicalTherapy?.beta_not_used_hypotension ?? editingRecord?.medicalTherapy?.betaNotUsedHypotension ?? null);
  const [betaNotUsedOther, setBetaNotUsedOther] = useState(editingRecord?.medicalTherapy?.beta_not_used_other ?? editingRecord?.medicalTherapy?.betaNotUsedOther ?? null);
  const [betaNotUsedOtherReason, setBetaNotUsedOtherReason] = useState(editingRecord?.medicalTherapy?.beta_not_used_other_reason ?? editingRecord?.medicalTherapy?.betaNotUsedOtherReason ?? '');

  const [enalapril, setEnalapril] = useState(editingRecord?.medicalTherapy?.enalapril ?? null);
  const [enalaprilDose, setEnalaprilDose] = useState(editingRecord?.medicalTherapy?.enalapril_dose ?? editingRecord?.medicalTherapy?.enalaprilDose ?? '');
  const [ramipril, setRamipril] = useState(editingRecord?.medicalTherapy?.ramipril ?? null);
  const [ramiprilDose, setRamiprilDose] = useState(editingRecord?.medicalTherapy?.ramipril_dose ?? editingRecord?.medicalTherapy?.ramiprilDose ?? '');
  const [lisinopril, setLisinopril] = useState(editingRecord?.medicalTherapy?.lisinopril ?? null);
  const [lisinoprilDose, setLisinoprilDose] = useState(editingRecord?.medicalTherapy?.lisinopril_dose ?? editingRecord?.medicalTherapy?.lisinoprilDose ?? '');
  const [perindopril, setPerindopril] = useState(editingRecord?.medicalTherapy?.perindopril ?? null);
  const [perindoprilDose, setPerindoprilDose] = useState(editingRecord?.medicalTherapy?.perindopril_dose ?? editingRecord?.medicalTherapy?.perindoprilDose ?? '');
  const [aceOther, setAceOther] = useState(editingRecord?.medicalTherapy?.ace_other ?? editingRecord?.medicalTherapy?.aceOther ?? null);
  const [aceOtherName, setAceOtherName] = useState(editingRecord?.medicalTherapy?.ace_other_name ?? editingRecord?.medicalTherapy?.aceOtherName ?? '');
  const [aceOtherDose, setAceOtherDose] = useState(editingRecord?.medicalTherapy?.ace_other_dose ?? editingRecord?.medicalTherapy?.aceOtherDose ?? '');
  const [aceNotUsedElevatedCreatinine, setAceNotUsedElevatedCreatinine] = useState(editingRecord?.medicalTherapy?.ace_not_used_elevated_creatinine ?? editingRecord?.medicalTherapy?.aceNotUsedElevatedCreatinine ?? null);
  const [aceNotUsedHyperkalemia, setAceNotUsedHyperkalemia] = useState(editingRecord?.medicalTherapy?.ace_not_used_hyperkalemia ?? editingRecord?.medicalTherapy?.aceNotUsedHyperkalemia ?? null);
  const [aceNotUsedCough, setAceNotUsedCough] = useState(editingRecord?.medicalTherapy?.ace_not_used_cough ?? editingRecord?.medicalTherapy?.aceNotUsedCough ?? null);
  const [aceNotUsedHypotension, setAceNotUsedHypotension] = useState(editingRecord?.medicalTherapy?.ace_not_used_hypotension ?? editingRecord?.medicalTherapy?.aceNotUsedHypotension ?? null);
  const [aceNotUsedOther, setAceNotUsedOther] = useState(editingRecord?.medicalTherapy?.ace_not_used_other ?? editingRecord?.medicalTherapy?.aceNotUsedOther ?? null);
  const [aceNotUsedOtherReason, setAceNotUsedOtherReason] = useState(editingRecord?.medicalTherapy?.ace_not_used_other_reason ?? editingRecord?.medicalTherapy?.aceNotUsedOtherReason ?? '');

  const [valsartan, setValsartan] = useState(editingRecord?.medicalTherapy?.valsartan ?? null);
  const [valsartanDose, setValsartanDose] = useState(editingRecord?.medicalTherapy?.valsartan_dose ?? editingRecord?.medicalTherapy?.valsartanDose ?? '');
  const [losartan, setLosartan] = useState(editingRecord?.medicalTherapy?.losartan ?? null);
  const [losartanDose, setLosartanDose] = useState(editingRecord?.medicalTherapy?.losartan_dose ?? editingRecord?.medicalTherapy?.losartanDose ?? '');
  const [telmisartan, setTelmisartan] = useState(editingRecord?.medicalTherapy?.telmisartan ?? null);
  const [telmisartanDose, setTelmisartanDose] = useState(editingRecord?.medicalTherapy?.telmisartan_dose ?? editingRecord?.medicalTherapy?.telmisartanDose ?? '');
  const [olmesartan, setOlmesartan] = useState(editingRecord?.medicalTherapy?.olmesartan ?? null);
  const [olmesartanDose, setOlmesartanDose] = useState(editingRecord?.medicalTherapy?.olmesartan_dose ?? editingRecord?.medicalTherapy?.olmesartanDose ?? '');
  const [arbOther, setArbOther] = useState(editingRecord?.medicalTherapy?.arb_other ?? editingRecord?.medicalTherapy?.arbOther ?? null);
  const [arbOtherName, setArbOtherName] = useState(editingRecord?.medicalTherapy?.arb_other_name ?? editingRecord?.medicalTherapy?.arbOtherName ?? '');
  const [arbOtherDose, setArbOtherDose] = useState(editingRecord?.medicalTherapy?.arb_other_dose ?? editingRecord?.medicalTherapy?.arbOtherDose ?? '');
  const [arbNotUsedElevatedCreatinine, setArbNotUsedElevatedCreatinine] = useState(editingRecord?.medicalTherapy?.arb_not_used_elevated_creatinine ?? editingRecord?.medicalTherapy?.arbNotUsedElevatedCreatinine ?? null);
  const [arbNotUsedHyperkalemia, setArbNotUsedHyperkalemia] = useState(editingRecord?.medicalTherapy?.arb_not_used_hyperkalemia ?? editingRecord?.medicalTherapy?.arbNotUsedHyperkalemia ?? null);
  const [arbNotUsedHypotension, setArbNotUsedHypotension] = useState(editingRecord?.medicalTherapy?.arb_not_used_hypotension ?? editingRecord?.medicalTherapy?.arbNotUsedHypotension ?? null);
  const [arbNotUsedOther, setArbNotUsedOther] = useState(editingRecord?.medicalTherapy?.arb_not_used_other ?? editingRecord?.medicalTherapy?.arbNotUsedOther ?? null);
  const [arbNotUsedOtherReason, setArbNotUsedOtherReason] = useState(editingRecord?.medicalTherapy?.arb_not_used_other_reason ?? editingRecord?.medicalTherapy?.arbNotUsedOtherReason ?? '');

  const [spironolactone, setSpironolactone] = useState(editingRecord?.medicalTherapy?.spironolactone ?? null);
  const [spironolactoneDose, setSpironolactoneDose] = useState(editingRecord?.medicalTherapy?.spironolactone_dose ?? editingRecord?.medicalTherapy?.spironolactoneDose ?? '');
  const [eplerenone, setEplerenone] = useState(editingRecord?.medicalTherapy?.eplerenone ?? null);
  const [eplerenoneDose, setEplerenoneDose] = useState(editingRecord?.medicalTherapy?.eplerenone_dose ?? editingRecord?.medicalTherapy?.eplerenoneDose ?? '');
  const [aldosteroneNotUsedHyperkalemia, setAldosteroneNotUsedHyperkalemia] = useState(editingRecord?.medicalTherapy?.aldosterone_not_used_hyperkalemia ?? editingRecord?.medicalTherapy?.aldosteroneNotUsedHyperkalemia ?? null);
  const [aldosteroneNotUsedHyponatremia, setAldosteroneNotUsedHyponatremia] = useState(editingRecord?.medicalTherapy?.aldosterone_not_used_hyponatremia ?? editingRecord?.medicalTherapy?.aldosteroneNotUsedHyponatremia ?? null);
  const [aldosteroneNotUsedElevatedCreatinine, setAldosteroneNotUsedElevatedCreatinine] = useState(editingRecord?.medicalTherapy?.aldosterone_not_used_elevated_creatinine ?? editingRecord?.medicalTherapy?.aldosteroneNotUsedElevatedCreatinine ?? null);
  const [aldosteroneNotUsedOther, setAldosteroneNotUsedOther] = useState(editingRecord?.medicalTherapy?.aldosterone_not_used_other ?? editingRecord?.medicalTherapy?.aldosteroneNotUsedOther ?? null);
  const [aldosteroneNotUsedOtherReason, setAldosteroneNotUsedOtherReason] = useState(editingRecord?.medicalTherapy?.aldosterone_not_used_other_reason ?? editingRecord?.medicalTherapy?.aldosteroneNotUsedOtherReason ?? '');

  // Part 2: Vasodilators, Anticoagulation, Antiplatelets, Antiarrhythmics, Diuretics
  const [hydralazine, setHydralazine] = useState(editingRecord?.medicalTherapy?.hydralazine ?? null);
  const [hydralazineName, setHydralazineName] = useState(editingRecord?.medicalTherapy?.hydralazine_name ?? editingRecord?.medicalTherapy?.hydralazineName ?? '');
  const [hydralazineDose, setHydralazineDose] = useState(editingRecord?.medicalTherapy?.hydralazine_dose ?? editingRecord?.medicalTherapy?.hydralazineDose ?? '');
  const [nitrate1, setNitrate1] = useState(editingRecord?.medicalTherapy?.nitrate_1 ?? editingRecord?.medicalTherapy?.nitrate1 ?? null);
  const [nitrate1Name, setNitrate1Name] = useState(editingRecord?.medicalTherapy?.nitrate_1_name ?? editingRecord?.medicalTherapy?.nitrate1Name ?? '');
  const [nitrate1Dose, setNitrate1Dose] = useState(editingRecord?.medicalTherapy?.nitrate_1_dose ?? editingRecord?.medicalTherapy?.nitrate1Dose ?? '');
  const [nitrate2, setNitrate2] = useState(editingRecord?.medicalTherapy?.nitrate_2 ?? editingRecord?.medicalTherapy?.nitrate2 ?? null);
  const [nitrate2Name, setNitrate2Name] = useState(editingRecord?.medicalTherapy?.nitrate_2_name ?? editingRecord?.medicalTherapy?.nitrate2Name ?? '');
  const [nitrate2Dose, setNitrate2Dose] = useState(editingRecord?.medicalTherapy?.nitrate_2_dose ?? editingRecord?.medicalTherapy?.nitrate2Dose ?? '');

  const [warfarin, setWarfarin] = useState(editingRecord?.medicalTherapy?.warfarin ?? null);
  const [warfarinInr, setWarfarinInr] = useState(editingRecord?.medicalTherapy?.warfarin_inr ?? editingRecord?.medicalTherapy?.warfarinInr ?? '');
  const [warfarinTargetInr, setWarfarinTargetInr] = useState(editingRecord?.medicalTherapy?.warfarin_target_inr ?? editingRecord?.medicalTherapy?.warfarinTargetInr ?? '');
  const [vitaminKInhibitor, setVitaminKInhibitor] = useState(editingRecord?.medicalTherapy?.vitamin_k_inhibitor ?? editingRecord?.medicalTherapy?.vitaminKInhibitor ?? null);
  const [vitaminKInhibitorName, setVitaminKInhibitorName] = useState(editingRecord?.medicalTherapy?.vitamin_k_inhibitor_name ?? editingRecord?.medicalTherapy?.vitaminKInhibitorName ?? '');
  const [vitaminKInhibitorDose, setVitaminKInhibitorDose] = useState(editingRecord?.medicalTherapy?.vitamin_k_inhibitor_dose ?? editingRecord?.medicalTherapy?.vitaminKInhibitorDose ?? '');
  const [noac, setNoac] = useState(editingRecord?.medicalTherapy?.noac ?? null);
  const [noacName, setNoacName] = useState(editingRecord?.medicalTherapy?.noac_name ?? editingRecord?.medicalTherapy?.noacName ?? '');
  const [noacDose, setNoacDose] = useState(editingRecord?.medicalTherapy?.noac_dose ?? editingRecord?.medicalTherapy?.noacDose ?? '');
  const [acitrom, setAcitrom] = useState(editingRecord?.medicalTherapy?.acitrom ?? null);
  const [acitromDose, setAcitromDose] = useState(editingRecord?.medicalTherapy?.acitrom_dose ?? editingRecord?.medicalTherapy?.acitromDose ?? '');
  const [ufh, setUfh] = useState(editingRecord?.medicalTherapy?.ufh ?? null);
  const [ufhDose, setUfhDose] = useState(editingRecord?.medicalTherapy?.ufh_dose ?? editingRecord?.medicalTherapy?.ufhDose ?? '');
  const [lmwh, setLmwh] = useState(editingRecord?.medicalTherapy?.lmwh ?? null);
  const [lmwhDose, setLmwhDose] = useState(editingRecord?.medicalTherapy?.lmwh_dose ?? editingRecord?.medicalTherapy?.lmwhDose ?? '');

  const [aspirin, setAspirin] = useState(editingRecord?.medicalTherapy?.aspirin ?? null);
  const [aspirinDose, setAspirinDose] = useState(editingRecord?.medicalTherapy?.aspirin_dose ?? editingRecord?.medicalTherapy?.aspirinDose ?? '');
  const [clopidogrel, setClopidogrel] = useState(editingRecord?.medicalTherapy?.clopidogrel ?? null);
  const [clopidogrelDose, setClopidogrelDose] = useState(editingRecord?.medicalTherapy?.clopidogrel_dose ?? editingRecord?.medicalTherapy?.clopidogrelDose ?? '');
  const [prasugrel, setPrasugrel] = useState(editingRecord?.medicalTherapy?.prasugrel ?? null);
  const [prasugrelDose, setPrasugrelDose] = useState(editingRecord?.medicalTherapy?.prasugrel_dose ?? editingRecord?.medicalTherapy?.prasugrelDose ?? '');
  const [ticagrelor, setTicagrelor] = useState(editingRecord?.medicalTherapy?.ticagrelor ?? null);
  const [ticagrelorDose, setTicagrelorDose] = useState(editingRecord?.medicalTherapy?.ticagrelor_dose ?? editingRecord?.medicalTherapy?.ticagrelorDose ?? '');

  const [amiodarone, setAmiodarone] = useState(editingRecord?.medicalTherapy?.amiodarone ?? null);
  const [amiodaroneDose, setAmiodaroneDose] = useState(editingRecord?.medicalTherapy?.amiodarone_dose ?? editingRecord?.medicalTherapy?.amiodaroneDose ?? '');
  const [antiarrhythmicOther, setAntiarrhythmicOther] = useState(editingRecord?.medicalTherapy?.antiarrhythmic_other ?? editingRecord?.medicalTherapy?.antiarrhythmicOther ?? null);
  const [antiarrhythmicOtherName, setAntiarrhythmicOtherName] = useState(editingRecord?.medicalTherapy?.antiarrhythmic_other_name ?? editingRecord?.medicalTherapy?.antiarrhythmicOtherName ?? '');
  const [antiarrhythmicOtherDose, setAntiarrhythmicOtherDose] = useState(editingRecord?.medicalTherapy?.antiarrhythmic_other_dose ?? editingRecord?.medicalTherapy?.antiarrhythmicOtherDose ?? '');

  const [furosemide, setFurosemide] = useState(editingRecord?.medicalTherapy?.furosemide ?? null);
  const [furosemideDose, setFurosemideDose] = useState(editingRecord?.medicalTherapy?.furosemide_dose ?? editingRecord?.medicalTherapy?.furosemideDose ?? '');
  const [torsemide, setTorsemide] = useState(editingRecord?.medicalTherapy?.torsemide ?? null);
  const [torsemideDose, setTorsemideDose] = useState(editingRecord?.medicalTherapy?.torsemide_dose ?? editingRecord?.medicalTherapy?.torsemideDose ?? '');
  const [metolazone, setMetolazone] = useState(editingRecord?.medicalTherapy?.metolazone ?? null);
  const [metolazoneDose, setMetolazoneDose] = useState(editingRecord?.medicalTherapy?.metolazone_dose ?? editingRecord?.medicalTherapy?.metolazoneDose ?? '');
  const [diureticOther, setDiureticOther] = useState(editingRecord?.medicalTherapy?.diuretic_other ?? editingRecord?.medicalTherapy?.diureticOther ?? null);
  const [diureticOtherName, setDiureticOtherName] = useState(editingRecord?.medicalTherapy?.diuretic_other_name ?? editingRecord?.medicalTherapy?.diureticOtherName ?? '');
  const [diureticOtherDose, setDiureticOtherDose] = useState(editingRecord?.medicalTherapy?.diuretic_other_dose ?? editingRecord?.medicalTherapy?.diureticOtherDose ?? '');
  const [diureticNotUsedHyponatremia, setDiureticNotUsedHyponatremia] = useState(editingRecord?.medicalTherapy?.diuretic_not_used_hyponatremia ?? editingRecord?.medicalTherapy?.diureticNotUsedHyponatremia ?? null);
  const [diureticNotUsedHypokalemia, setDiureticNotUsedHypokalemia] = useState(editingRecord?.medicalTherapy?.diuretic_not_used_hypokalemia ?? editingRecord?.medicalTherapy?.diureticNotUsedHypokalemia ?? null);
  const [diureticNotUsedWorseningRenalFailure, setDiureticNotUsedWorseningRenalFailure] = useState(editingRecord?.medicalTherapy?.diuretic_not_used_worsening_renal_failure ?? editingRecord?.medicalTherapy?.diureticNotUsedWorseningRenalFailure ?? null);
  const [diureticNotUsedHypotension, setDiureticNotUsedHypotension] = useState(editingRecord?.medicalTherapy?.diuretic_not_used_hypotension ?? editingRecord?.medicalTherapy?.diureticNotUsedHypotension ?? null);
  const [diureticNotUsedOther, setDiureticNotUsedOther] = useState(editingRecord?.medicalTherapy?.diuretic_not_used_other ?? editingRecord?.medicalTherapy?.diureticNotUsedOther ?? null);
  const [diureticNotUsedOtherReason, setDiureticNotUsedOtherReason] = useState(editingRecord?.medicalTherapy?.diuretic_not_used_other_reason ?? editingRecord?.medicalTherapy?.diureticNotUsedOtherReason ?? '');

  // Part 3: Digoxin, Ivabradine, Statins, Diabetes, Antihypertensive, Thyroxine, Others
  const [digoxin, setDigoxin] = useState(editingRecord?.medicalTherapy?.digoxin ?? null);
  const [digoxinName, setDigoxinName] = useState(editingRecord?.medicalTherapy?.digoxin_name ?? editingRecord?.medicalTherapy?.digoxinName ?? '');
  const [digoxinDose, setDigoxinDose] = useState(editingRecord?.medicalTherapy?.digoxin_dose ?? editingRecord?.medicalTherapy?.digoxinDose ?? '');
  const [ivabradine, setIvabradine] = useState(editingRecord?.medicalTherapy?.ivabradine ?? null);
  const [ivabradineDose, setIvabradineDose] = useState(editingRecord?.medicalTherapy?.ivabradine_dose ?? editingRecord?.medicalTherapy?.ivabradineDose ?? '');
  const [atorvastatin, setAtorvastatin] = useState(editingRecord?.medicalTherapy?.atorvastatin ?? null);
  const [atorvastatinDose, setAtorvastatinDose] = useState(editingRecord?.medicalTherapy?.atorvastatin_dose ?? editingRecord?.medicalTherapy?.atorvastatinDose ?? '');
  const [simvastatin, setSimvastatin] = useState(editingRecord?.medicalTherapy?.simvastatin ?? null);
  const [simvastatinDose, setSimvastatinDose] = useState(editingRecord?.medicalTherapy?.simvastatin_dose ?? editingRecord?.medicalTherapy?.simvastatinDose ?? '');
  const [rosuvastatin, setRosuvastatin] = useState(editingRecord?.medicalTherapy?.rosuvastatin ?? null);
  const [rosuvastatinDose, setRosuvastatinDose] = useState(editingRecord?.medicalTherapy?.rosuvastatin_dose ?? editingRecord?.medicalTherapy?.rosuvastatinDose ?? '');
  const [sulfonylureas, setSulfonylureas] = useState(editingRecord?.medicalTherapy?.sulfonylureas ?? null);
  const [sulfonylureasDose, setSulfonylureasDose] = useState(editingRecord?.medicalTherapy?.sulfonylureas_dose ?? editingRecord?.medicalTherapy?.sulfonylureasDose ?? '');
  const [metformin, setMetformin] = useState(editingRecord?.medicalTherapy?.metformin ?? null);
  const [metforminDose, setMetforminDose] = useState(editingRecord?.medicalTherapy?.metformin_dose ?? editingRecord?.medicalTherapy?.metforminDose ?? '');
  const [glitazone, setGlitazone] = useState(editingRecord?.medicalTherapy?.glitazone ?? null);
  const [glitazoneDose, setGlitazoneDose] = useState(editingRecord?.medicalTherapy?.glitazone_dose ?? editingRecord?.medicalTherapy?.glitazoneDose ?? '');
  const [gliptin, setGliptin] = useState(editingRecord?.medicalTherapy?.gliptin ?? null);
  const [gliptinDose, setGliptinDose] = useState(editingRecord?.medicalTherapy?.gliptin_dose ?? editingRecord?.medicalTherapy?.gliptinDose ?? '');
  const [acarboseDerivative, setAcarboseDerivative] = useState(editingRecord?.medicalTherapy?.acarbose_derivative ?? editingRecord?.medicalTherapy?.acarboseDerivative ?? null);
  const [acarboseDerivativeDose, setAcarboseDerivativeDose] = useState(editingRecord?.medicalTherapy?.acarbose_derivative_dose ?? editingRecord?.medicalTherapy?.acarboseDerivativeDose ?? '');
  const [humanInsulin, setHumanInsulin] = useState(editingRecord?.medicalTherapy?.human_insulin ?? editingRecord?.medicalTherapy?.humanInsulin ?? null);
  const [humanInsulinDose, setHumanInsulinDose] = useState(editingRecord?.medicalTherapy?.human_insulin_dose ?? editingRecord?.medicalTherapy?.humanInsulinDose ?? '');
  const [syntheticInsulin, setSyntheticInsulin] = useState(editingRecord?.medicalTherapy?.synthetic_insulin ?? editingRecord?.medicalTherapy?.syntheticInsulin ?? null);
  const [syntheticInsulinDose, setSyntheticInsulinDose] = useState(editingRecord?.medicalTherapy?.synthetic_insulin_dose ?? editingRecord?.medicalTherapy?.syntheticInsulinDose ?? '');
  const [antihypertensive, setAntihypertensive] = useState(editingRecord?.medicalTherapy?.antihypertensive ?? null);
  const [antihypertensiveName, setAntihypertensiveName] = useState(editingRecord?.medicalTherapy?.antihypertensive_name ?? editingRecord?.medicalTherapy?.antihypertensiveName ?? '');
  const [antihypertensiveDose, setAntihypertensiveDose] = useState(editingRecord?.medicalTherapy?.antihypertensive_dose ?? editingRecord?.medicalTherapy?.antihypertensiveDose ?? '');
  const [thyroxine, setThyroxine] = useState(editingRecord?.medicalTherapy?.thyroxine ?? null);
  const [thyroxineName, setThyroxineName] = useState(editingRecord?.medicalTherapy?.thyroxine_name ?? editingRecord?.medicalTherapy?.thyroxineName ?? '');
  const [thyroxineDose, setThyroxineDose] = useState(editingRecord?.medicalTherapy?.thyroxine_dose ?? editingRecord?.medicalTherapy?.thyroxineDose ?? '');

  const [otherMedication1, setOtherMedication1] = useState(editingRecord?.medicalTherapy?.other_medication_1 ?? editingRecord?.medicalTherapy?.otherMedication1 ?? null);
  const [otherMedication1Name, setOtherMedication1Name] = useState(editingRecord?.medicalTherapy?.other_medication_1_name ?? editingRecord?.medicalTherapy?.otherMedication1Name ?? '');
  const [otherMedication1Dose, setOtherMedication1Dose] = useState(editingRecord?.medicalTherapy?.other_medication_1_dose ?? editingRecord?.medicalTherapy?.otherMedication1Dose ?? '');
  const [otherMedication2, setOtherMedication2] = useState(editingRecord?.medicalTherapy?.other_medication_2 ?? editingRecord?.medicalTherapy?.otherMedication2 ?? null);
  const [otherMedication2Name, setOtherMedication2Name] = useState(editingRecord?.medicalTherapy?.other_medication_2_name ?? editingRecord?.medicalTherapy?.otherMedication2Name ?? '');
  const [otherMedication2Dose, setOtherMedication2Dose] = useState(editingRecord?.medicalTherapy?.other_medication_2_dose ?? editingRecord?.medicalTherapy?.otherMedication2Dose ?? '');
  const [otherMedication3, setOtherMedication3] = useState(editingRecord?.medicalTherapy?.other_medication_3 ?? editingRecord?.medicalTherapy?.otherMedication3 ?? null);
  const [otherMedication3Name, setOtherMedication3Name] = useState(editingRecord?.medicalTherapy?.other_medication_3_name ?? editingRecord?.medicalTherapy?.otherMedication3Name ?? '');
  const [otherMedication3Dose, setOtherMedication3Dose] = useState(editingRecord?.medicalTherapy?.other_medication_3_dose ?? editingRecord?.medicalTherapy?.otherMedication3Dose ?? '');
  const [otherMedication4, setOtherMedication4] = useState(editingRecord?.medicalTherapy?.other_medication_4 ?? editingRecord?.medicalTherapy?.otherMedication4 ?? null);
  const [otherMedication4Name, setOtherMedication4Name] = useState(editingRecord?.medicalTherapy?.other_medication_4_name ?? editingRecord?.medicalTherapy?.otherMedication4Name ?? '');
  const [otherMedication4Dose, setOtherMedication4Dose] = useState(editingRecord?.medicalTherapy?.other_medication_4_dose ?? editingRecord?.medicalTherapy?.otherMedication4Dose ?? '');

  const [recommendedConsults, setRecommendedConsults] = useState(editingRecord?.medicalTherapy?.recommended_consults ?? editingRecord?.medicalTherapy?.recommendedConsults ?? '');
  const [drugIntoleranceContraindications, setDrugIntoleranceContraindications] = useState(editingRecord?.medicalTherapy?.drug_intolerance_contraindications ?? editingRecord?.medicalTherapy?.drugIntoleranceContraindications ?? '');

  // 7. Device Therapy States
  const [currentDeviceNone, setCurrentDeviceNone] = useState(() => {
    if (editingRecord?.deviceTherapy?.current_device_none) return editingRecord.deviceTherapy.current_device_none;
    const hasDev = editingRecord?.currentDeviceTherapy?.hasDevice ?? editingRecord?.currentDeviceTherapy?.has_device;
    if (hasDev === 'No') return 'Yes';
    if (hasDev === 'Yes') return 'No';
    return null;
  });

  const [currentDeviceYes, setCurrentDeviceYes] = useState(() => {
    if (editingRecord?.deviceTherapy?.current_device_yes) return editingRecord.deviceTherapy.current_device_yes;
    const hasDev = editingRecord?.currentDeviceTherapy?.hasDevice ?? editingRecord?.currentDeviceTherapy?.has_device;
    if (hasDev === 'Yes') return 'Yes';
    if (hasDev === 'No') return 'No';
    return null;
  });

  const [currentCrtP, setCurrentCrtP] = useState(() => {
    if (editingRecord?.deviceTherapy?.current_crt_p) return editingRecord.deviceTherapy.current_crt_p;
    const devType = editingRecord?.currentDeviceTherapy?.deviceType ?? editingRecord?.currentDeviceTherapy?.device_type;
    if (!devType) return null;
    return devType === 'CRT-P' ? 'Yes' : 'No';
  });

  const [currentCrtD, setCurrentCrtD] = useState(() => {
    if (editingRecord?.deviceTherapy?.current_crt_d) return editingRecord.deviceTherapy.current_crt_d;
    const devType = editingRecord?.currentDeviceTherapy?.deviceType ?? editingRecord?.currentDeviceTherapy?.device_type;
    if (!devType) return null;
    return devType === 'CRT-D' ? 'Yes' : 'No';
  });

  const [currentIcdSc, setCurrentIcdSc] = useState(() => {
    if (editingRecord?.deviceTherapy?.current_icd_sc) return editingRecord.deviceTherapy.current_icd_sc;
    const devType = editingRecord?.currentDeviceTherapy?.deviceType ?? editingRecord?.currentDeviceTherapy?.device_type;
    if (!devType) return null;
    return devType === 'ICD-SC' ? 'Yes' : 'No';
  });

  const [currentIcdDc, setCurrentIcdDc] = useState(() => {
    if (editingRecord?.deviceTherapy?.current_icd_dc) return editingRecord.deviceTherapy.current_icd_dc;
    const devType = editingRecord?.currentDeviceTherapy?.deviceType ?? editingRecord?.currentDeviceTherapy?.device_type;
    if (!devType) return null;
    return devType === 'ICD-DC' ? 'Yes' : 'No';
  });

  const [currentDualChamberPacemaker, setCurrentDualChamberPacemaker] = useState(() => {
    if (editingRecord?.deviceTherapy?.current_dual_chamber_pacemaker) return editingRecord.deviceTherapy.current_dual_chamber_pacemaker;
    const devType = editingRecord?.currentDeviceTherapy?.deviceType ?? editingRecord?.currentDeviceTherapy?.device_type;
    if (!devType) return null;
    return devType === 'Dual Chamber Pacer Mode' || devType === 'Dual Chamber Pacemaker' ? 'Yes' : 'No';
  });

  const [currentSingleChamberPacemaker, setCurrentSingleChamberPacemaker] = useState(() => {
    if (editingRecord?.deviceTherapy?.current_single_chamber_pacemaker) return editingRecord.deviceTherapy.current_single_chamber_pacemaker;
    const devType = editingRecord?.currentDeviceTherapy?.deviceType ?? editingRecord?.currentDeviceTherapy?.device_type;
    if (!devType) return null;
    return devType === 'Single Chamber Pacer Mode' || devType === 'Single Chamber Pacemaker' ? 'Yes' : 'No';
  });

  const [currentDeviceOther, setCurrentDeviceOther] = useState(() => {
    if (editingRecord?.deviceTherapy?.current_device_other) return editingRecord.deviceTherapy.current_device_other;
    const devType = editingRecord?.currentDeviceTherapy?.deviceType ?? editingRecord?.currentDeviceTherapy?.device_type;
    if (!devType) return null;
    return devType === 'Other' ? 'Yes' : 'No';
  });

  const [currentDeviceOtherName, setCurrentDeviceOtherName] = useState(() => {
    if (editingRecord?.deviceTherapy?.current_device_other_name) return editingRecord.deviceTherapy.current_device_other_name;
    const devType = editingRecord?.currentDeviceTherapy?.deviceType ?? editingRecord?.currentDeviceTherapy?.device_type;
    return devType === 'Other' ? (editingRecord?.currentDeviceTherapy?.otherName ?? editingRecord?.currentDeviceTherapy?.other_name ?? '') : '';
  });

  const [currentDeviceBrand, setCurrentDeviceBrand] = useState(() => {
    return editingRecord?.deviceTherapy?.current_device_brand ?? editingRecord?.currentDeviceTherapy?.brand ?? editingRecord?.currentDeviceTherapy?.device_brand ?? '';
  });

  // Eligibility
  const [eligibleNo, setEligibleNo] = useState(() => {
    if (editingRecord?.deviceTherapy?.eligible_no) return editingRecord.deviceTherapy.eligible_no;
    const elig = editingRecord?.deviceEligibility?.eligible;
    if (elig === 'No') return 'Yes';
    if (elig === 'Yes') return 'No';
    return null;
  });

  const [eligibleYes, setEligibleYes] = useState(() => {
    if (editingRecord?.deviceTherapy?.eligible_yes) return editingRecord.deviceTherapy.eligible_yes;
    const elig = editingRecord?.deviceEligibility?.eligible;
    if (elig === 'Yes') return 'Yes';
    if (elig === 'No') return 'No';
    return null;
  });

  const [eligibleCrtP, setEligibleCrtP] = useState(() => {
    if (editingRecord?.deviceTherapy?.eligible_crt_p) return editingRecord.deviceTherapy.eligible_crt_p;
    const eligType = editingRecord?.deviceEligibility?.deviceType ?? editingRecord?.deviceEligibility?.device_type;
    if (!eligType) return null;
    return eligType === 'CRT-P' ? 'Yes' : 'No';
  });

  const [eligibleCrtD, setEligibleCrtD] = useState(() => {
    if (editingRecord?.deviceTherapy?.eligible_crt_d) return editingRecord.deviceTherapy.eligible_crt_d;
    const eligType = editingRecord?.deviceEligibility?.deviceType ?? editingRecord?.deviceEligibility?.device_type;
    if (!eligType) return null;
    return eligType === 'CRT-D' ? 'Yes' : 'No';
  });

  const [eligibleIcdSc, setEligibleIcdSc] = useState(() => {
    if (editingRecord?.deviceTherapy?.eligible_icd_sc) return editingRecord.deviceTherapy.eligible_icd_sc;
    const eligType = editingRecord?.deviceEligibility?.deviceType ?? editingRecord?.deviceEligibility?.device_type;
    if (!eligType) return null;
    return eligType === 'ICD-SC' ? 'Yes' : 'No';
  });

  const [eligibleIcdDc, setEligibleIcdDc] = useState(() => {
    if (editingRecord?.deviceTherapy?.eligible_icd_dc) return editingRecord.deviceTherapy.eligible_icd_dc;
    const eligType = editingRecord?.deviceEligibility?.deviceType ?? editingRecord?.deviceEligibility?.device_type;
    if (!eligType) return null;
    return eligType === 'ICD-DC' ? 'Yes' : 'No';
  });

  const [eligibleDualChamberPacemaker, setEligibleDualChamberPacemaker] = useState(() => {
    if (editingRecord?.deviceTherapy?.eligible_dual_chamber_pacemaker) return editingRecord.deviceTherapy.eligible_dual_chamber_pacemaker;
    const eligType = editingRecord?.deviceEligibility?.deviceType ?? editingRecord?.deviceEligibility?.device_type;
    if (!eligType) return null;
    return eligType === 'Dual Chamber Pacer Mode' || eligType === 'Dual Chamber Pacemaker' ? 'Yes' : 'No';
  });

  const [eligibleSingleChamberPacemaker, setEligibleSingleChamberPacemaker] = useState(() => {
    if (editingRecord?.deviceTherapy?.eligible_single_chamber_pacemaker) return editingRecord.deviceTherapy.eligible_single_chamber_pacemaker;
    const eligType = editingRecord?.deviceEligibility?.deviceType ?? editingRecord?.deviceEligibility?.device_type;
    if (!eligType) return null;
    return eligType === 'Single Chamber Pacer Mode' || eligType === 'Single Chamber Pacemaker' ? 'Yes' : 'No';
  });

  const [eligibleOther, setEligibleOther] = useState(() => {
    if (editingRecord?.deviceTherapy?.eligible_other) return editingRecord.deviceTherapy.eligible_other;
    const eligType = editingRecord?.deviceEligibility?.deviceType ?? editingRecord?.deviceEligibility?.device_type;
    if (!eligType) return null;
    return eligType === 'Other' ? 'Yes' : 'No';
  });

  const [eligibleOtherName, setEligibleOtherName] = useState(() => {
    if (editingRecord?.deviceTherapy?.eligible_other_name) return editingRecord.deviceTherapy.eligible_other_name;
    const eligType = editingRecord?.deviceEligibility?.deviceType ?? editingRecord?.deviceEligibility?.device_type;
    return eligType === 'Other' ? (editingRecord?.deviceEligibility?.otherName ?? editingRecord?.deviceEligibility?.other_name ?? '') : '';
  });

  const [eligibleDeviceBrand, setEligibleDeviceBrand] = useState(() => {
    return editingRecord?.deviceTherapy?.eligible_device_brand ?? editingRecord?.deviceEligibility?.brand ?? editingRecord?.deviceEligibility?.device_brand ?? '';
  });

  const [patientAcceptanceYes, setPatientAcceptanceYes] = useState(() => {
    if (editingRecord?.deviceTherapy?.patient_acceptance_yes) return editingRecord.deviceTherapy.patient_acceptance_yes;
    const acc = editingRecord?.deviceEligibility?.patientAcceptance ?? editingRecord?.deviceEligibility?.patient_acceptance;
    if (acc === 'Yes') return 'Yes';
    if (acc === 'No') return 'No';
    return null;
  });

  const [patientAcceptanceNo, setPatientAcceptanceNo] = useState(() => {
    if (editingRecord?.deviceTherapy?.patient_acceptance_no) return editingRecord.deviceTherapy.patient_acceptance_no;
    const acc = editingRecord?.deviceEligibility?.patientAcceptance ?? editingRecord?.deviceEligibility?.patient_acceptance;
    if (acc === 'No') return 'Yes';
    if (acc === 'Yes') return 'No';
    return null;
  });

  const [patientAcceptanceReason, setPatientAcceptanceReason] = useState(() => {
    return editingRecord?.deviceTherapy?.patient_acceptance_reason ?? editingRecord?.deviceEligibility?.reason ?? editingRecord?.deviceEligibility?.patient_acceptance_reason ?? '';
  });

  // Implant Date, ICD Shock, ATP, etc.
  const [implantDate, setImplantDate] = useState(() => {
    if (editingRecord?.deviceTherapy?.implant_date) {
      return editingRecord.deviceTherapy.implant_date.substring(0, 10);
    }
    return '';
  });
  const [icdShock, setIcdShock] = useState(editingRecord?.deviceTherapy?.icd_shock ?? null);
  const [numberOfShocks, setNumberOfShocks] = useState(() => sanitizePositiveInteger(editingRecord?.deviceTherapy?.number_of_shocks ?? ''));
  const [appropriateShocks, setAppropriateShocks] = useState(() => sanitizePositiveInteger(editingRecord?.deviceTherapy?.appropriate_shocks ?? ''));
  const [inappropriateShocks, setInappropriateShocks] = useState(() => sanitizePositiveInteger(editingRecord?.deviceTherapy?.inappropriate_shocks ?? ''));
  const [causeOfShocks, setCauseOfShocks] = useState(editingRecord?.deviceTherapy?.cause_of_shocks ?? '');
  const [atp, setAtp] = useState(editingRecord?.deviceTherapy?.atp ?? null);
  const [atpTimes, setAtpTimes] = useState(() => sanitizePositiveInteger(editingRecord?.deviceTherapy?.atp_times ?? ''));
  const [atpSuccessAlways, setAtpSuccessAlways] = useState(editingRecord?.deviceTherapy?.atp_success_always ?? null);
  const [atpSuccessMostTimes, setAtpSuccessMostTimes] = useState(editingRecord?.deviceTherapy?.atp_success_most_times ?? null);
  const [atpSuccessSometimes, setAtpSuccessSometimes] = useState(editingRecord?.deviceTherapy?.atp_success_sometimes ?? null);
  const [atpSuccessNotSuccessful, setAtpSuccessNotSuccessful] = useState(editingRecord?.deviceTherapy?.atp_success_not_successful ?? null);

  const [bivPacingPercent, setBivPacingPercent] = useState(() => sanitizePercentage(editingRecord?.deviceTherapy?.biv_pacing_percent ?? '', 3));
  const [afibBurden, setAfibBurden] = useState(() => sanitizePercentage(editingRecord?.deviceTherapy?.afib_burden ?? '', 3));
  const [nsvtEpisodes, setNsvtEpisodes] = useState(() => sanitizePositiveInteger(editingRecord?.deviceTherapy?.nsvt_episodes ?? ''));
  const [svtEpisodes, setSvtEpisodes] = useState(() => sanitizePositiveInteger(editingRecord?.deviceTherapy?.svt_episodes ?? ''));
  const [deviceVolumeAlert, setDeviceVolumeAlert] = useState(editingRecord?.deviceTherapy?.device_volume_alert ?? '');
  const [deviceNotes, setDeviceNotes] = useState(editingRecord?.deviceTherapy?.notes ?? '');

  // 8. Cost of Care States
  const HF_COST_FIELDS = [
    { key: 'bed_charges', label: 'Bed charges' },
    { key: 'drugs_disposables_cost', label: 'Drugs & Disposables' },
    { key: 'package_cost', label: 'Packages' },
    { key: 'laboratory_cost', label: 'Lab Investigations' },
    { key: 'non_invasive_lab_cost', label: 'Non-invasive labs' },
    { key: 'consultation_cost', label: 'Consults' },
    { key: 'radiology_cost', label: 'Radiology' },
    { key: 'miscellaneous_cost', label: 'Miscellaneous' }
  ];

  const [costOfCare, setCostOfCare] = useState(() => {
    const src = editingRecord?.hospitalization || editingRecord || {};
    const initial = {};
    HF_COST_FIELDS.forEach(({ key }) => {
      const val = src[key];
      initial[key] = (val !== undefined && val !== null && val !== '') ? String(val) : '';
    });
    return initial;
  });

  const handleCostFieldChange = (key, rawVal) => {
    setCostOfCare(prev => ({ ...prev, [key]: rawVal }));
  };

  const autoSumCost = useMemo(() => {
    return HF_COST_FIELDS.reduce((sum, { key }) => {
      const num = parseFloat(costOfCare[key]);
      return sum + (Number.isFinite(num) && num >= 0 ? num : 0);
    }, 0);
  }, [costOfCare]);

  // 9. Patient Education States
  const [eduDiet, setEduDiet] = useState(() => {
    if (editingRecord?.patientEducation?.diet_2000mg_salt_restriction) return editingRecord.patientEducation.diet_2000mg_salt_restriction;
    if (editingRecord?.educationRecommended) return editingRecord.educationRecommended.includes('Diet: 2000-mg salt restriction') ? 'Yes' : 'No';
    return null;
  });
  const [eduExercise, setEduExercise] = useState(() => {
    if (editingRecord?.patientEducation?.exercise_activity_promoted) return editingRecord.patientEducation.exercise_activity_promoted;
    if (editingRecord?.educationRecommended) return editingRecord.educationRecommended.includes('Exercise/activity promoted') ? 'Yes' : 'No';
    return null;
  });
  const [eduWeight, setEduWeight] = useState(() => {
    if (editingRecord?.patientEducation?.daily_weight_monitoring) return editingRecord.patientEducation.daily_weight_monitoring;
    if (editingRecord?.educationRecommended) return editingRecord.educationRecommended.includes('Daily weight monitoring') ? 'Yes' : 'No';
    return null;
  });
  const [eduDisease, setEduDisease] = useState(() => {
    if (editingRecord?.patientEducation?.disease_process_explained) return editingRecord.patientEducation.disease_process_explained;
    if (editingRecord?.educationRecommended) return editingRecord.educationRecommended.includes('Disease process') ? 'Yes' : 'No';
    return null;
  });
  const [eduSmoking, setEduSmoking] = useState(() => {
    if (editingRecord?.patientEducation?.smoking_cessation) return editingRecord.patientEducation.smoking_cessation;
    if (editingRecord?.educationRecommended) return editingRecord.educationRecommended.includes('Smoking cessation') ? 'Yes' : 'No';
    return null;
  });
  const [eduAlcohol, setEduAlcohol] = useState(() => {
    if (editingRecord?.patientEducation?.alcohol_cessation) return editingRecord.patientEducation.alcohol_cessation;
    if (editingRecord?.educationRecommended) return editingRecord.educationRecommended.includes('Alcohol cessation') ? 'Yes' : 'No';
    return null;
  });
  const [eduCompliance, setEduCompliance] = useState(() => {
    if (editingRecord?.patientEducation?.medication_compliance) return editingRecord.patientEducation.medication_compliance;
    if (editingRecord?.educationRecommended) return editingRecord.educationRecommended.includes('Medication compliance') ? 'Yes' : 'No';
    return null;
  });
  const [eduWorsened, setEduWorsened] = useState(() => {
    if (editingRecord?.patientEducation?.worsened_symptoms_education) return editingRecord.patientEducation.worsened_symptoms_education;
    if (editingRecord?.educationRecommended) return editingRecord.educationRecommended.includes('What to do for worsened symptoms') ? 'Yes' : 'No';
    return null;
  });
  const [eduDevice, setEduDevice] = useState(() => {
    if (editingRecord?.patientEducation?.device_therapy_education) return editingRecord.patientEducation.device_therapy_education;
    if (editingRecord?.educationRecommended) return editingRecord.educationRecommended.includes('Device therapy') ? 'Yes' : 'No';
    return null;
  });
  const [eduOther, setEduOther] = useState(() => {
    if (editingRecord?.patientEducation?.education_other) return editingRecord.patientEducation.education_other;
    if (editingRecord?.educationRecommended) return editingRecord.educationRecommended.some(x => x.startsWith('Other:')) ? 'Yes' : 'No';
    return null;
  });
  const [eduOtherDetails, setEduOtherDetails] = useState(() => {
    if (editingRecord?.patientEducation?.education_other_details) return editingRecord.patientEducation.education_other_details;
    const otherItem = editingRecord?.educationRecommended?.find(x => x.startsWith('Other:'));
    return otherItem ? otherItem.substring(6).trim() : '';
  });

  // 10. Recommendations States
  const [recFluidDietDetails, setRecFluidDietDetails] = useState(() => {
    const recs = editingRecord?.recommendations;
    const details = recs?.fluid_and_diet_details ?? recs?.fluidAndDiet ?? editingRecord?.fluid_and_diet_details ?? editingRecord?.fluidAndDiet ?? '';
    return (details !== null && details !== undefined) ? String(details) : '';
  });
  const [recFluidDiet, setRecFluidDiet] = useState(() => {
    const recs = editingRecord?.recommendations;
    if (recs?.fluid_and_diet === 'Yes' || editingRecord?.fluid_and_diet === 'Yes') return 'Yes';
    if (recs?.fluid_and_diet === 'No' || editingRecord?.fluid_and_diet === 'No') return 'No';
    const details = recs?.fluid_and_diet_details ?? recs?.fluidAndDiet ?? editingRecord?.fluid_and_diet_details ?? editingRecord?.fluidAndDiet;
    return (details && String(details).trim() !== '') ? 'Yes' : null;
  });

  const [recExerciseDetails, setRecExerciseDetails] = useState(() => {
    const recs = editingRecord?.recommendations;
    const details = recs?.exercise_details ?? recs?.exerciseDetails ?? editingRecord?.exercise_details ?? editingRecord?.exerciseDetails ?? '';
    return (details !== null && details !== undefined) ? String(details) : '';
  });
  const [recExercise, setRecExercise] = useState(() => {
    const recs = editingRecord?.recommendations;
    if (recs?.exercise === 'Yes' || editingRecord?.exercise === 'Yes') return 'Yes';
    if (recs?.exercise === 'No' || editingRecord?.exercise === 'No') return 'No';
    const details = recs?.exercise_details ?? recs?.exerciseDetails ?? editingRecord?.exercise_details ?? editingRecord?.exerciseDetails;
    return (details && String(details).trim() !== '') ? 'Yes' : null;
  });

  const [recYogaDetails, setRecYogaDetails] = useState(() => {
    const recs = editingRecord?.recommendations;
    const details = recs?.yoga_details ?? recs?.yogaDetails ?? editingRecord?.yoga_details ?? editingRecord?.yogaDetails ?? '';
    return (details !== null && details !== undefined) ? String(details) : '';
  });
  const [recYoga, setRecYoga] = useState(() => {
    const recs = editingRecord?.recommendations;
    if (recs?.yoga === 'Yes' || editingRecord?.yoga === 'Yes') return 'Yes';
    if (recs?.yoga === 'No' || editingRecord?.yoga === 'No') return 'No';
    const details = recs?.yoga_details ?? recs?.yogaDetails ?? editingRecord?.yoga_details ?? editingRecord?.yogaDetails;
    return (details && String(details).trim() !== '') ? 'Yes' : null;
  });

  const [recSmokingCessationDetails, setRecSmokingCessationDetails] = useState(() => {
    const recs = editingRecord?.recommendations;
    const details = recs?.smoking_cessation_details ?? recs?.smokingCessationDetails ?? editingRecord?.smoking_cessation_details ?? editingRecord?.smokingCessationDetails ?? '';
    return (details !== null && details !== undefined) ? String(details) : '';
  });
  const [recSmokingCessation, setRecSmokingCessation] = useState(() => {
    const recs = editingRecord?.recommendations;
    if (recs?.smoking_cessation === 'Yes' || editingRecord?.smoking_cessation === 'Yes') return 'Yes';
    if (recs?.smoking_cessation === 'No' || editingRecord?.smoking_cessation === 'No') return 'No';
    const details = recs?.smoking_cessation_details ?? recs?.smokingCessationDetails ?? editingRecord?.smoking_cessation_details ?? editingRecord?.smokingCessationDetails;
    return (details && String(details).trim() !== '') ? 'Yes' : null;
  });

  const [recStressManagementDetails, setRecStressManagementDetails] = useState(() => {
    const recs = editingRecord?.recommendations;
    const details = recs?.stress_management_details ?? recs?.stressManagementDetails ?? editingRecord?.stress_management_details ?? editingRecord?.stressManagementDetails ?? '';
    return (details !== null && details !== undefined) ? String(details) : '';
  });
  const [recStressManagement, setRecStressManagement] = useState(() => {
    const recs = editingRecord?.recommendations;
    if (recs?.stress_management === 'Yes' || editingRecord?.stress_management === 'Yes') return 'Yes';
    if (recs?.stress_management === 'No' || editingRecord?.stress_management === 'No') return 'No';
    const details = recs?.stress_management_details ?? recs?.stressManagementDetails ?? editingRecord?.stress_management_details ?? editingRecord?.stressManagementDetails;
    return (details && String(details).trim() !== '') ? 'Yes' : null;
  });

  const [recDrugsDetails, setRecDrugsDetails] = useState(() => {
    const recs = editingRecord?.recommendations;
    const details = recs?.drugs_details ?? recs?.drugsDetails ?? editingRecord?.drugs_details ?? editingRecord?.drugsDetails ?? '';
    return (details !== null && details !== undefined) ? String(details) : '';
  });
  const [recDrugs, setRecDrugs] = useState(() => {
    const recs = editingRecord?.recommendations;
    if (recs?.drugs === 'Yes' || editingRecord?.drugs === 'Yes') return 'Yes';
    if (recs?.drugs === 'No' || editingRecord?.drugs === 'No') return 'No';
    const details = recs?.drugs_details ?? recs?.drugsDetails ?? editingRecord?.drugs_details ?? editingRecord?.drugsDetails;
    return (details && String(details).trim() !== '') ? 'Yes' : null;
  });

  const [recInvestigationsDetails, setRecInvestigationsDetails] = useState(() => {
    const recs = editingRecord?.recommendations;
    const details = recs?.investigations_details ?? recs?.investigationsDetails ?? editingRecord?.investigations_details ?? editingRecord?.investigationsDetails ?? '';
    return (details !== null && details !== undefined) ? String(details) : '';
  });
  const [recInvestigations, setRecInvestigations] = useState(() => {
    const recs = editingRecord?.recommendations;
    if (recs?.investigations === 'Yes' || editingRecord?.investigations === 'Yes') return 'Yes';
    if (recs?.investigations === 'No' || editingRecord?.investigations === 'No') return 'No';
    const details = recs?.investigations_details ?? recs?.investigationsDetails ?? editingRecord?.investigations_details ?? editingRecord?.investigationsDetails;
    return (details && String(details).trim() !== '') ? 'Yes' : null;
  });

  const [recProceduresDetails, setRecProceduresDetails] = useState(() => {
    const recs = editingRecord?.recommendations;
    const details = recs?.procedures_details ?? recs?.proceduresDetails ?? editingRecord?.procedures_details ?? editingRecord?.proceduresDetails ?? '';
    return (details !== null && details !== undefined) ? String(details) : '';
  });
  const [recProcedures, setRecProcedures] = useState(() => {
    const recs = editingRecord?.recommendations;
    if (recs?.procedures === 'Yes' || editingRecord?.procedures === 'Yes') return 'Yes';
    if (recs?.procedures === 'No' || editingRecord?.procedures === 'No') return 'No';
    const details = recs?.procedures_details ?? recs?.proceduresDetails ?? editingRecord?.procedures_details ?? editingRecord?.proceduresDetails;
    return (details && String(details).trim() !== '') ? 'Yes' : null;
  });

  const [recOtherDetails, setRecOtherDetails] = useState(() => {
    const recs = editingRecord?.recommendations;
    const details = recs?.other_recommendation_details ?? recs?.otherRecommendationDetails ?? editingRecord?.other_recommendation_details ?? editingRecord?.otherRecommendationDetails ?? '';
    return (details !== null && details !== undefined) ? String(details) : '';
  });
  const [recOther, setRecOther] = useState(() => {
    const recs = editingRecord?.recommendations;
    if (recs?.other_recommendation === 'Yes' || editingRecord?.other_recommendation === 'Yes') return 'Yes';
    if (recs?.other_recommendation === 'No' || editingRecord?.other_recommendation === 'No') return 'No';
    const details = recs?.other_recommendation_details ?? recs?.otherRecommendationDetails ?? editingRecord?.other_recommendation_details ?? editingRecord?.otherRecommendationDetails;
    return (details && String(details).trim() !== '') ? 'Yes' : null;
  });

  // 10. Imaging & Document Upload States
  const [tempHfId] = useState(() => 'temp-' + Date.now() + '-' + Math.round(Math.random() * 1000));
  const [uploadedDocs, setUploadedDocs] = useState([]);
  const [selectedFiles, setSelectedFiles] = useState([]);
  const [fileMetadata, setFileMetadata] = useState({});
  const [uploading, setUploading] = useState(false);

  // Central validation errors dictionary state
  const [formErrors, setFormErrors] = useState({});
  const [activeSection, setActiveSection] = useState(0);
  const [visitedSteps, setVisitedSteps] = useState(() => new Set([0]));

  const handleSectionChange = (newIndex) => {
    setActiveSection(newIndex);
    setVisitedSteps((prev) => {
      const next = new Set(prev);
      next.add(newIndex);
      return next;
    });
  };
  const [sectionErrors, setSectionErrors] = useState([]);

  const findValidationElement = (errorKey) => {
    if (typeof document === 'undefined') return null;

    return [
      document.getElementById(`hf-${errorKey}`),
      document.getElementById(errorKey),
      document.getElementById(`${errorKey}Block`),
      document.getElementsByName(errorKey)[0],
      document.getElementById(errorKey === 'labTests' ? 'labTestsBlock' : ''),
      document.getElementById(errorKey === 'symptoms' ? 'symptomsBlock' : ''),
      document.getElementById(errorKey === 'clinicalSigns' ? 'clinicalSignsBlock' : ''),
      document.getElementById(errorKey === 'medicalHistory' ? 'medicalHistoryBlock' : ''),
      document.getElementById(errorKey === 'mentalStatus' ? 'mentalStatusBlock' : ''),
      document.getElementById(errorKey === 'mace' ? 'maceBlock' : ''),
      document.getElementById(errorKey === 'recommendations' ? 'recommendationsBlock' : '')
    ].find(Boolean) || null;
  };

  const getErrorSectionIndex = (errorKey) => {
    const section = findValidationElement(errorKey)?.closest('[data-hf-step-index]');
    return section ? Number(section.dataset.hfStepIndex) : null;
  };

  useEffect(() => {
    const indexes = [...new Set(
      Object.keys(formErrors)
        .map(getErrorSectionIndex)
        .filter((index) => Number.isInteger(index))
    )];
    setSectionErrors(indexes);
  }, [formErrors]);

  // Calculators
  const vBmi = useMemo(() => {
    const w = parseFloat(vWeight);
    const h = parseFloat(vHeight);
    if (vUnableToWeigh !== 'Yes' && !isNaN(w) && w > 0 && !isNaN(h) && h > 0) {
      return Number((w / Math.pow(h / 100, 2)).toFixed(1));
    }
    return undefined;
  }, [vWeight, vHeight, vUnableToWeigh]);

  const patientAge = calculateAge(patient.dob);

  const completionPercent = useMemo(() => {
    let filled = 0;
    const total = 8;
    if (assessmentDate) filled++;
    if (visitType) filled++;
    if ((vWeight > 0 && vUnableToWeigh === 'No') || vUnableToWeigh === 'Yes') filled++;
    if (hfNyha) filled++;
    if (hfStage) filled++;
    if (hfType && hfType !== 'Unknown') filled++;
    if (treatingCardiologist) filled++;
    if (finalNyha) filled++;
    return Math.round((filled / total) * 100);
  }, [assessmentDate, visitType, vWeight, vUnableToWeigh, hfNyha, hfStage, hfType, treatingCardiologist, finalNyha]);

  useEffect(() => {
    onCompletionChange?.(completionPercent);
  }, [completionPercent, onCompletionChange]);

  useEffect(() => {
    if (editingRecord) {
      const recAdmType = editingRecord.inpatientDetails?.admission_type ?? editingRecord.inpatientDetails?.admissionType ?? editingRecord.admission_type ?? editingRecord.admissionType;
      if (recAdmType) {
        setAdmissionType(recAdmType);
      }
      const recAdmReason = editingRecord.inpatientDetails?.admission_reason ?? editingRecord.inpatientDetails?.admissionReason ?? editingRecord.admission_reason ?? editingRecord.admissionReason ?? editingRecord.inpatientDetails?.nonHfAdmissionReason;
      if (recAdmReason) {
        setAdmissionReason(parseAdmissionReasons(recAdmReason).join(', '));
      }
      if (editingRecord.recent_hospitalization_dates) {
        setRecentHospitalizationDates(normalizeSingleInputDate(editingRecord.recent_hospitalization_dates));
      }

      const fa = editingRecord.followupAssessment || editingRecord.followup_assessment || editingRecord.followupReport || editingRecord.followup;
      if (fa) {
        setFollowupAssessment(fa);
      }

      // 1. HF Type, Stage, NYHA
      const rawType = editingRecord.typeOfHF || editingRecord.finalAssessment?.finalTypeOfHF;
      if (rawType && (rawType.includes('HFpEF') || rawType.includes('preserved'))) setHfType('HFpEF (HF with preserved EF)');
      else if (rawType && (rawType.includes('HFrEF') || rawType.includes('reduced'))) setHfType('HFrEF (HF with reduced EF)');
      else if (editingRecord.finalClinicalAssessment?.hfpef === 'Yes') setHfType('HFpEF (HF with preserved EF)');
      else if (editingRecord.finalClinicalAssessment?.hfref === 'Yes') setHfType('HFrEF (HF with reduced EF)');
      else setHfType(null);

      const rawStage = editingRecord.stageOfHF || editingRecord.finalAssessment?.finalStage;
      if (rawStage) setHfStage(rawStage);
      else if (editingRecord.finalClinicalAssessment?.stage_a === 'Yes') setHfStage('Stage A');
      else if (editingRecord.finalClinicalAssessment?.stage_b === 'Yes') setHfStage('Stage B');
      else if (editingRecord.finalClinicalAssessment?.stage_c === 'Yes') setHfStage('Stage C');
      else if (editingRecord.finalClinicalAssessment?.stage_d === 'Yes') setHfStage('Stage D');

      const rawNyha = editingRecord.nyhaClass || editingRecord.finalAssessment?.finalNyhaClass;
      if (rawNyha) setHfNyha(rawNyha);
      else if (editingRecord.finalClinicalAssessment?.nyha_class_1 === 'Yes') setHfNyha('NYHA Class I');
      else if (editingRecord.finalClinicalAssessment?.nyha_class_2 === 'Yes') setHfNyha('NYHA Class II');
      else if (editingRecord.finalClinicalAssessment?.nyha_class_3 === 'Yes') setHfNyha('NYHA Class III');
      else if (editingRecord.finalClinicalAssessment?.nyha_class_4 === 'Yes') setHfNyha('NYHA Class IV');

      // 2. Extra Beats
      const rawEb = editingRecord.investigations?.ecgExtraBeats;
      if (rawEb) {
        if (rawEb.includes('APC')) setEcgExtraBeats('APC');
        else if (rawEb.includes('VPC')) setEcgExtraBeats('VPC');
        else if (rawEb.includes('None')) setEcgExtraBeats('None');
      } else if (editingRecord.cardiacInvestigations?.ecg_apc === 'Yes') setEcgExtraBeats('APC');
      else if (editingRecord.cardiacInvestigations?.ecg_vpc === 'Yes') setEcgExtraBeats('VPC');
      else if (editingRecord.cardiacInvestigations?.ecg_extra_beats_none === 'Yes') setEcgExtraBeats('None');

      // 3. MR Mitral Regurgitation
      const rawMr = editingRecord.investigations?.echoMrMitralRegurg;
      if (rawMr) {
        if (rawMr.includes('4plus') || rawMr.includes('4+')) setEchoMrMitralRegurg('4plus');
        else if (rawMr.includes('3plus') || rawMr.includes('3+')) setEchoMrMitralRegurg('3plus');
        else if (rawMr.includes('2plus') || rawMr.includes('2+')) setEchoMrMitralRegurg('2plus');
        else if (rawMr.includes('1plus') || rawMr.includes('1+')) setEchoMrMitralRegurg('1plus');
        else if (rawMr.includes('None')) setEchoMrMitralRegurg('None');
      } else if (editingRecord.cardiacInvestigations?.mitral_regurgitation_4plus === 'Yes') setEchoMrMitralRegurg('4plus');
      else if (editingRecord.cardiacInvestigations?.mitral_regurgitation_3plus === 'Yes') setEchoMrMitralRegurg('3plus');
      else if (editingRecord.cardiacInvestigations?.mitral_regurgitation_2plus === 'Yes') setEchoMrMitralRegurg('2plus');
      else if (editingRecord.cardiacInvestigations?.mitral_regurgitation_1plus === 'Yes') setEchoMrMitralRegurg('1plus');
      else if (editingRecord.cardiacInvestigations?.mitral_regurgitation_none === 'Yes') setEchoMrMitralRegurg('None');

      // 4. RWMI
      const rawRwmi = editingRecord.investigations?.echoRwmi;
      if (rawRwmi) {
        if (rawRwmi.includes('None') || rawRwmi.includes('No RWMI')) setEchoRwmi('None');
        else if (rawRwmi.includes('Global')) setEchoRwmi('Global');
        else if (rawRwmi.includes('Anterior')) setEchoRwmi('Anterior');
        else if (rawRwmi.includes('Lateral')) setEchoRwmi('Lateral');
        else if (rawRwmi.includes('Inferior')) setEchoRwmi('Inferior');
      } else if (editingRecord.cardiacInvestigations?.rwmi_none === 'Yes') setEchoRwmi('None');
      else if (editingRecord.cardiacInvestigations?.rwmi_global === 'Yes') setEchoRwmi('Global');
      else if (editingRecord.cardiacInvestigations?.rwmi_anterior === 'Yes') setEchoRwmi('Anterior');
      else if (editingRecord.cardiacInvestigations?.rwmi_lateral === 'Yes') setEchoRwmi('Lateral');
      else if (editingRecord.cardiacInvestigations?.rwmi_inferior === 'Yes') setEchoRwmi('Inferior');

      // 5. Lab Tests
      if (editingRecord.investigations?.labTests) {
        setLabTests(editingRecord.investigations.labTests);
      }

      // 6. Recommendations Sync
      const recs = editingRecord.recommendations || editingRecord;
      if (recs) {
        const fDetails = recs.fluid_and_diet_details ?? recs.fluidAndDiet ?? editingRecord.fluid_and_diet_details ?? editingRecord.fluidAndDiet;
        if (fDetails !== undefined) {
          setRecFluidDietDetails(fDetails !== null ? String(fDetails) : '');
          const val = recs.fluid_and_diet ?? editingRecord.fluid_and_diet;
          setRecFluidDiet(val === 'Yes' || (fDetails && String(fDetails).trim() !== '') ? 'Yes' : (val === 'No' ? 'No' : ''));
        }
        const exDetails = recs.exercise_details ?? recs.exerciseDetails ?? editingRecord.exercise_details ?? editingRecord.exerciseDetails;
        if (exDetails !== undefined) {
          setRecExerciseDetails(exDetails !== null ? String(exDetails) : '');
          const val = recs.exercise ?? editingRecord.exercise;
          setRecExercise(val === 'Yes' || (exDetails && String(exDetails).trim() !== '') ? 'Yes' : (val === 'No' ? 'No' : ''));
        }
        const yDetails = recs.yoga_details ?? recs.yogaDetails ?? editingRecord.yoga_details ?? editingRecord.yogaDetails;
        if (yDetails !== undefined) {
          setRecYogaDetails(yDetails !== null ? String(yDetails) : '');
          const val = recs.yoga ?? editingRecord.yoga;
          setRecYoga(val === 'Yes' || (yDetails && String(yDetails).trim() !== '') ? 'Yes' : (val === 'No' ? 'No' : ''));
        }
        const sDetails = recs.smoking_cessation_details ?? recs.smokingCessationDetails ?? editingRecord.smoking_cessation_details ?? editingRecord.smokingCessationDetails;
        if (sDetails !== undefined) {
          setRecSmokingCessationDetails(sDetails !== null ? String(sDetails) : '');
          const val = recs.smoking_cessation ?? editingRecord.smoking_cessation;
          setRecSmokingCessation(val === 'Yes' || (sDetails && String(sDetails).trim() !== '') ? 'Yes' : (val === 'No' ? 'No' : ''));
        }
        const stDetails = recs.stress_management_details ?? recs.stressManagementDetails ?? editingRecord.stress_management_details ?? editingRecord.stressManagementDetails;
        if (stDetails !== undefined) {
          setRecStressManagementDetails(stDetails !== null ? String(stDetails) : '');
          const val = recs.stress_management ?? editingRecord.stress_management;
          setRecStressManagement(val === 'Yes' || (stDetails && String(stDetails).trim() !== '') ? 'Yes' : (val === 'No' ? 'No' : ''));
        }
        const dDetails = recs.drugs_details ?? recs.drugsDetails ?? editingRecord.drugs_details ?? editingRecord.drugsDetails;
        if (dDetails !== undefined) {
          setRecDrugsDetails(dDetails !== null ? String(dDetails) : '');
          const val = recs.drugs ?? editingRecord.drugs;
          setRecDrugs(val === 'Yes' || (dDetails && String(dDetails).trim() !== '') ? 'Yes' : (val === 'No' ? 'No' : ''));
        }
        const iDetails = recs.investigations_details ?? recs.investigationsDetails ?? editingRecord.investigations_details ?? editingRecord.investigationsDetails;
        if (iDetails !== undefined) {
          setRecInvestigationsDetails(iDetails !== null ? String(iDetails) : '');
          const val = recs.investigations ?? editingRecord.investigations;
          setRecInvestigations(val === 'Yes' || (iDetails && String(iDetails).trim() !== '') ? 'Yes' : (val === 'No' ? 'No' : ''));
        }
        const pDetails = recs.procedures_details ?? recs.proceduresDetails ?? editingRecord.procedures_details ?? editingRecord.proceduresDetails;
        if (pDetails !== undefined) {
          setRecProceduresDetails(pDetails !== null ? String(pDetails) : '');
          const val = recs.procedures ?? editingRecord.procedures;
          setRecProcedures(val === 'Yes' || (pDetails && String(pDetails).trim() !== '') ? 'Yes' : (val === 'No' ? 'No' : ''));
        }
        const oDetails = recs.other_recommendation_details ?? recs.otherRecommendationDetails ?? editingRecord.other_recommendation_details ?? editingRecord.otherRecommendationDetails;
        if (oDetails !== undefined) {
          setRecOtherDetails(oDetails !== null ? String(oDetails) : '');
          const val = recs.other_recommendation ?? editingRecord.other_recommendation;
          setRecOther(val === 'Yes' || (oDetails && String(oDetails).trim() !== '') ? 'Yes' : (val === 'No' ? 'No' : ''));
        }
      }

      // 7. Previous Diagnosis & Syncope Sync
      const pDiag = editingRecord.previous_diagnosis ?? editingRecord.previousDiagnosis;
      if (pDiag !== undefined) setPreviousDiagnosis(pDiag || '');

      const sFreq = editingRecord.syncope_frequency ?? editingRecord.syncopeFrequency ?? editingRecord.vtvfRiskAssessment?.syncopeFrequency ?? editingRecord.vtvfRiskAssessment?.syncope_frequency;
      if (sFreq !== undefined && sFreq !== null) {
        setSyncopeFrequency(String(sFreq) || '');
        if (String(sFreq).trim() !== '') {
          setComplaintsSyncope('Yes');
        }
      }
      const cSyncope = editingRecord.complaints_syncope ?? editingRecord.complaints_syncope_presyncope ?? editingRecord.vtvfRiskAssessment?.complaintsSyncope ?? editingRecord.vtvfRiskAssessment?.syncopeComplaints;
      if (cSyncope !== undefined && cSyncope !== null) {
        setComplaintsSyncope(cSyncope === 'Yes' || cSyncope === true ? 'Yes' : ((sFreq && String(sFreq).trim() !== '') ? 'Yes' : (cSyncope === 'No' ? 'No' : '')));
      }
    }
  }, [editingRecord]);

  const fetchUploadedDocuments = async () => {
    const activeHfId = editingRecord?.id || tempHfId;
    if (!activeHfId) return;
    try {
      const response = await api.get(`/documents/${activeHfId}`);
      if (response.data && response.data.success) {
        setUploadedDocs(response.data.data);
      }
    } catch (err) {
      console.error("Error loading uploaded documents:", err);
    }
  };

  const handleFileSelection = (e) => {
    const files = Array.from(e.target.files);

    // 1. Limit check
    if (uploadedDocs.length + selectedFiles.length + files.length > 5) {
      showAlert({ type: 'warning', title: 'Upload Limit', message: `Upload blocked. A maximum of 5 files can be uploaded per Heart Failure form. Currently has ${uploadedDocs.length} uploaded and ${selectedFiles.length} pending.` });
      return;
    }

    // 2. Allowed file types (PDF, JPEG, JPG, PNG)
    const allowedMimeTypes = ["application/pdf", "image/jpeg", "image/jpg", "image/png"];
    const invalidFile = files.find(f => !allowedMimeTypes.includes(f.type));
    if (invalidFile) {
      showAlert({ type: 'danger', title: 'Invalid File Type', message: `Invalid file type: ${invalidFile.name}. Only PDFs and Images (JPEG, JPG, PNG) are allowed.` });
      return;
    }

    // 3. File size limit (5MB)
    const largeFile = files.find(f => f.size > 5 * 1024 * 1024);
    if (largeFile) {
      showAlert({ type: 'danger', title: 'File Too Large', message: `File size too large: ${largeFile.name}. There is a strict file size limit of 5 MB per file.` });
      return;
    }

    // Add to selected files & initialize metadata
    setSelectedFiles(prev => [...prev, ...files]);
    const initialMeta = {};
    files.forEach(f => {
      initialMeta[f.name] = { type: 'Other', notes: '' };
    });
    setFileMetadata(prev => ({ ...prev, ...initialMeta }));
  };

  const handleRemoveSelectedFile = (fileName) => {
    setSelectedFiles(prev => prev.filter(f => f.name !== fileName));
    setFileMetadata(prev => {
      const copy = { ...prev };
      delete copy[fileName];
      return copy;
    });
  };

  const handleMetadataChange = (fileName, key, value) => {
    setFileMetadata(prev => ({
      ...prev,
      [fileName]: {
        ...prev[fileName],
        [key]: value
      }
    }));
  };

  const handleUploadDocuments = async () => {
    if (selectedFiles.length === 0) {
      await showAlert({ type: 'warning', title: 'No Files Selected', message: "Please select at least one document to upload." });
      return;
    }

    setUploading(true);
    const formData = new FormData();
    selectedFiles.forEach(file => {
      formData.append("files", file);
      formData.append("document_types", fileMetadata[file.name]?.type || "Other");
      formData.append("notes", fileMetadata[file.name]?.notes || "");
    });
    formData.append("hf_id", editingRecord?.id || tempHfId);
    formData.append("care_mr_no", patient.mrNo || "Unknown");

    try {
      const response = await api.post("/documents/upload", formData, {
        headers: {
          "Content-Type": "multipart/form-data"
        }
      });
      if (response.data && response.data.success) {
        await showAlert({ type: 'success', title: 'Upload Complete', message: "Documents uploaded successfully." });
        setSelectedFiles([]);
        setFileMetadata({});
        fetchUploadedDocuments();
      } else {
        await showAlert({ type: 'danger', title: 'Upload Failed', message: response.data?.message || "Failed to upload documents." });
      }
    } catch (error) {
      console.error("Error uploading documents:", error);
      await showAlert({ type: 'danger', title: 'Upload Error', message: error.response?.data?.message || "Failed to upload documents." });
    } finally {
      setUploading(false);
    }
  };

  const handleDeleteDocument = async (docId) => {
    if (!window.confirm("Are you sure you want to delete this document? This action cannot be undone.")) {
      return;
    }
    try {
      const response = await api.delete(`/documents/${docId}`);
      if (response.data && response.data.success) {
        await showAlert({ type: 'success', title: 'Deleted', message: "Document deleted successfully." });
        fetchUploadedDocuments();
      } else {
        await showAlert({ type: 'danger', title: 'Delete Failed', message: response.data?.message || "Failed to delete document." });
      }
    } catch (error) {
      console.error("Error deleting document:", error);
      await showAlert({ type: 'danger', title: 'Delete Error', message: error.response?.data?.message || "Failed to delete document." });
    }
  };

  useEffect(() => {
    fetchUploadedDocuments();
  }, [editingRecord, tempHfId]);

  useEffect(() => {
    if (patientRecord?.patient) {
      const p = patientRecord.patient;
      const edu = p.highestEducation || p.higherEducation || p.higher_education;
      const hasSavedEdu = Boolean(
        editingRecord?.patient?.highestEducation ||
        editingRecord?.highestEducation ||
        editingRecord?.higherEducation ||
        editingRecord?.higher_education
      );
      if (edu && !hasSavedEdu && (!highestEducation || highestEducation === 'None')) {
        setHighestEducation(edu);
      }
      if (p.address && (!address || address === '')) {
        setAddress(p.address);
      }
      if (p.occupation && (!occupation || occupation === '')) {
        setOccupation(p.occupation);
      }
    }
  }, [patientRecord, editingRecord]);

  const getSubmissionData = () => {
    // Map lab tests checked property based on results presence
    const finalLabTests = {};
    Object.keys(labTests).forEach(key => {
      if (key === 'other') {
        finalLabTests.other = labTests.other;
      } else {
        const hasResult = labTests[key].result !== undefined && labTests[key].result !== null && String(labTests[key].result).trim() !== '';
        finalLabTests[key] = {
          ...labTests[key],
          checked: hasResult
        };
      }
    });

    let activeUserId = undefined;
    try {
      const userStr = sessionStorage.getItem('user');
      if (userStr) {
        const uObj = JSON.parse(userStr);
        activeUserId = uObj?.user_id || uObj?.id || uObj?.userId;
      }
    } catch (e) {
      console.error('Error getting user_id from sessionStorage:', e);
    }

    const activeMrNo = patient.mrNo || patient.mr_no || editingRecord?.care_mr_no || editingRecord?.encounterId || undefined;

    return {
      id: editingRecord?.id ?? `hfa-${Date.now()}`,
      tempHfId: !editingRecord?.id ? tempHfId : undefined,
      regPatientId: patient.id || patient.reg_patient_id,
      visitId: visitId || undefined,
      visit_id: visitId || undefined,
      encounterId: encounterId || undefined,
      care_mr_no: activeMrNo,
      mr_no: activeMrNo,
      assessed_by: activeUserId,
      assessmentDate,
      visitType,
      admission_type: admissionType || undefined,
      admissionType: admissionType || undefined,
      admission_reason: admissionReason || undefined,
      admissionReason: admissionReason || undefined,
      referredFrom: referredFrom || undefined,
      referred_from: referredFrom || undefined,
      patient: {
        mrNo: activeMrNo,
        mr_no: activeMrNo,
        highestEducation,
        monthlyIncome,
        occupation,
        caregiverName,
        caregiverRelationship,
        caregiverPhone,
        insuranceMode,
        referredFrom: referredFrom || undefined,
        referred_from: referredFrom || undefined,
        presentDiagnosis,
        address
      },
      inpatientDetails: {
        treatingCardiologist,
        referringDoctor,
        referredFrom: referredFrom || undefined,
        referred_from: referredFrom || undefined,
        dischargeDate: dischargeDate || undefined,
        encounterId: encounterId || undefined,
        precipitatingFactors,
        otherPrecipitatingFactor: otherPrecipitatingFactor || undefined,
        admission_type: admissionType || undefined,
        admissionType: admissionType || undefined,
        admission_reason: admissionReason || undefined,
        admissionReason: admissionReason || undefined,
        nonHfAdmissionReason: admissionReason || nonHfAdmissionReason || undefined,
        daysHospitalized: daysHospitalized !== '' ? Number(daysHospitalized) : undefined
      },

      previous_diagnosis: previousDiagnosis || null,
      previousDiagnosis: previousDiagnosis || null,
      history_cabg: toNullableYesNo(historyCabg),
      history_ptca: toNullableYesNo(historyPtca),
      history_stroke: toNullableYesNo(historyStroke),
      history_major_bleed: toNullableYesNo(historyMajorBleed),
      history_thrombolysis: toNullableYesNo(historyThrombolysis),
      history_past_mi: toNullableYesNo(historyPastMi),
      past_mi_years_ago: historyPastMi === 'Yes' && pastMiYearsAgo !== '' ? Number(pastMiYearsAgo) : null,
      past_mi_location: historyPastMi === 'Yes' ? pastMiLocation : null,
      history_other: historyOther || null,
      previous_hf_hospitalization: toNullableYesNo(previousHfHospitalization),
      recent_hospitalization_dates: previousHfHospitalization === 'Yes' ? (normalizeSingleInputDate(recentHospitalizationDates) || null) : null,
      recent_hospitalization_reasons: previousHfHospitalization === 'Yes' ? (recentHospitalizationReasons || null) : null,
      documented_vt_vf: toNullableYesNo(documentedVtVf),
      complaints_syncope: (complaintsSyncope === 'Yes' || (syncopeFrequency && String(syncopeFrequency).trim() !== '')) ? 'Yes' : (complaintsSyncope === 'No' ? 'No' : null),
      complaints_syncope_presyncope: (complaintsSyncope === 'Yes' || (syncopeFrequency && String(syncopeFrequency).trim() !== '')) ? 'Yes' : (complaintsSyncope === 'No' ? 'No' : null),
      syncope_frequency: syncopeFrequency || null,
      syncopeFrequency: syncopeFrequency || null,
      documented_pvcs: toNullableYesNo(documentedPvcs),
      pvc_count: documentedPvcs === 'Yes' && pvcCount !== '' ? Number(pvcCount) : null,
      pvc_frequency: documentedPvcs === 'Yes' ? pvcFrequency : null,
      documented_nsvt: toNullableYesNo(documentedNsvt),
      nsvt_frequency: documentedNsvt === 'Yes' ? nsvtFrequency : null,

      weight: vUnableToWeigh === 'Yes' ? null : (vWeight ? Number(vWeight) : null),
      unable_to_weigh: toNullableYesNo(vUnableToWeigh),
      unable_to_weigh_reason: vUnableToWeigh === 'Yes' ? vUnableToWeighReason : null,
      height: vHeight ? Number(vHeight) : null,
      bmi: vBmi ? Number(vBmi) : null,
      heart_rate: vHr ? Number(vHr) : null,
      heart_rate_regular: toNullableYesNo(vHrRegular),
      heart_rate_irregular: toNullableYesNo(vHrIrregular),
      respiratory_rate: vRr ? Number(vRr) : null,
      oxygen_saturation: vO2 ? Number(vO2) : null,
      systolic_bp_sitting: vBpSittingSystolic ? Number(vBpSittingSystolic) : null,
      diastolic_bp_sitting: vBpSittingDiastolic ? Number(vBpSittingDiastolic) : null,
      systolic_bp_standing: vBpStandingSystolic ? Number(vBpStandingSystolic) : null,
      diastolic_bp_standing: vBpStandingDiastolic ? Number(vBpStandingDiastolic) : null,
      mental_status_alert: toNullableYesNo(vMentalAlert),
      mental_status_confused: toNullableYesNo(vMentalConfused),
      mental_status_drowsy: toNullableYesNo(vMentalDrowsy),

      dyspnea_at_rest: toNullableYesNo(symptomDyspneaAtRest),
      dyspnea_with_exertion: toNullableYesNo(symptomDyspneaWithExertion),
      fatigue: toNullableYesNo(symptomFatigue),
      orthopnea: toNullableYesNo(symptomOrthopnea),
      loss_of_appetite_bloating: toNullableYesNo(symptomLossOfAppetite),
      decreased_exercise_tolerance: toNullableYesNo(symptomDecreasedExercise),
      weight_gain: toNullableYesNo(symptomWeightGain),
      weight_loss: toNullableYesNo(symptomWeightLoss),
      syncope: toNullableYesNo(symptomSyncope),
      pnd: toNullableYesNo(symptomPnd),
      muscle_cramps: toNullableYesNo(symptomMuscleCramps),
      wheeze: toNullableYesNo(symptomWheeze),
      giddiness: toNullableYesNo(symptomGiddiness),
      symptom_other: toNullableYesNo(symptomOther),
      symptom_other_details: symptomOther === 'Yes' ? symptomOtherDetails : null,

      peripheral_edema: toNullableYesNo(signPeripheralEdema),
      rales: toNullableYesNo(signRales),
      hepatomegaly: toNullableYesNo(signHepatomegaly),
      ascites: toNullableYesNo(signAscites),
      jugular_venous_pressure: toNullableYesNo(signJvp),
      clinical_sign_other: toNullableYesNo(signClinicalOther),
      clinical_sign_other_details: signClinicalOther === 'Yes' ? signClinicalOtherDetails : null,

      typeOfHF: hfType || finalHfType,
      hfEtiology: {
        cardiovascular: hfEtiologyCv,
        nonCardiac: hfEtiologyNonCv,
        pulmonary: hfEtiologyPulm
      },
      stageOfHF: hfStage || finalStage,
      nyhaClass: hfNyha || finalNyha,
      afStatus: hfAf,
      finalAssessment: {
        finalNyhaClass: hfNyha,
        finalStage: hfStage,
        finalTypeOfHF: hfType,
        comorbidities,
        otherComorbidity,
        riskFactors,
        otherRiskFactor,
        etiologyOther,
        etiologyOtherDetails,
        maceNone,
        maceHospitalization,
        maceStroke,
        maceProcedures,
        maceMajorBleed,
        maceSevereArrhythmia,
        maceOther,
        maceOtherDetails,
        maceDeath,
        maceDeathDate: maceDeath === 'Yes' ? maceDeathDate : undefined,
        maceDeathLocation: maceDeath === 'Yes' ? maceDeathLocation : undefined,
        maceDeathReason: maceDeath === 'Yes' ? maceDeathReason : undefined,
        hospNote: maceHospitalization === 'Yes' ? hospNote : undefined,
        strokeNote: maceStroke === 'Yes' ? strokeNote : undefined,
        bleedNote: maceMajorBleed === 'Yes' ? bleedNote : undefined,
        arrhythmiaNote: maceSevereArrhythmia === 'Yes' ? arrhythmiaNote : undefined,
        procedureNote: maceProcedures === 'Yes' ? procedureNote : undefined,
        otherNote: maceOther === 'Yes' ? otherNote : undefined,
        deathNote: maceDeath === 'Yes' ? deathNote : undefined,
        clinicalNotes: finalClinicalNotes
      },
      investigations: {
        vacPneumococcal: (vacPneumococcal || vacPneumococcalDate) ? 'Yes' : null,
        vacPneumococcalDate: vacPneumococcalDate || null,
        vacInfluenza: (vacInfluenza || vacInfluenzaDate) ? 'Yes' : null,
        vacInfluenzaDate: vacInfluenzaDate || null,
        bloodGroup: bloodGroup || null,
        labTests: finalLabTests,
        ecgDate,
        ecgQrsDuration,
        ecgRhythm,
        ecgRhythmOther,
        ecgAvConduction,
        ecgQWaves,
        ecgQWavesLeads,
        ecgBlockages,
        ecgBlockagesOther,
        lbbb: ecgBlockages === 'LBBB',
        rbbb: ecgBlockages === 'RBBB',
        blockOther: ecgBlockages === 'Other',
        blockOtherDetails: ecgBlockages === 'Other' ? ecgBlockagesOther : null,
        ecg_lbbb: ecgBlockages ? (ecgBlockages === 'LBBB' ? 'Yes' : 'No') : null,
        ecg_rbbb: ecgBlockages ? (ecgBlockages === 'RBBB' ? 'Yes' : 'No') : null,
        ecg_block_other: ecgBlockages ? (ecgBlockages === 'Other' ? 'Yes' : 'No') : null,
        ecg_block_other_details: ecgBlockages === 'Other' ? ecgBlockagesOther : null,
        ecgExtraBeats,
        ecgQt,
        ecgQtc,
        cxrDate,
        cxrCtRatio,
        cxrPvh,
        cxrPulmonaryEdema,
        cxrPleuralEffusion,
        cxrOthers,
        echoDate,
        echoEfPercent,
        echoEaRatio,
        echoRvTapsv,
        echoEePrimeRatio,
        echoEDecelTime,
        echoLaDimension,
        echoLvSystole,
        echoLvDiastole,
        echoMrMitralRegurg,
        echoOtherValves,
        echoRvSystolicPressure,
        echoRvFunction,
        echoRwmi,
        holterDate,
        holterVpcChecked,
        holterVentricularArrhythmia,
        holterAtrialArrhythmias,
        holterHrv,
        stressStatus,
        stressDate,
        stressMets,
        stressTargetHr,
        stressIschemicChanges,
        stressArrhythmias,
        mriLvef,
        mriScar,
        mriDate,
        petDate,
        sixMwtStatus,
        sixMwtDate,
        sixMwtDistance,
        sixMwtHrRecovery,
        sixMwtNotDoneReason,
        anaerobicDate,
        angioStatus,
        angioDate,
        angioFinding,
        biopsyStatus,
        biopsyDate
      },
      medicalTherapy: {
        recommended_consults: recommendedConsults || null,
        drug_intolerance_contraindications: drugIntoleranceContraindications || null,
        carvedilol: (carvedilol === 'Yes' || carvedilolDose) ? 'Yes' : (carvedilol === 'No' ? 'No' : null),
        carvedilol_dose: carvedilolDose || null,
        bisoprolol: (bisoprolol === 'Yes' || bisoprololDose) ? 'Yes' : (bisoprolol === 'No' ? 'No' : null),
        bisoprolol_dose: bisoprololDose || null,
        metoprolol_succinate: (metoprololSuccinate === 'Yes' || metoprololSuccinateDose) ? 'Yes' : (metoprololSuccinate === 'No' ? 'No' : null),
        metoprolol_succinate_dose: metoprololSuccinateDose || null,
        nebivolol: (nebivolol === 'Yes' || nebivololDose) ? 'Yes' : (nebivolol === 'No' ? 'No' : null),
        nebivolol_dose: nebivololDose || null,
        beta_blocker_other: (betaBlockerOther === 'Yes' || betaBlockerOtherDose || betaBlockerOtherName) ? 'Yes' : (betaBlockerOther === 'No' ? 'No' : null),
        beta_blocker_other_name: betaBlockerOtherName || null,
        beta_blocker_other_dose: betaBlockerOtherDose || null,
        beta_not_used_bradycardia: toNullableYesNo(betaNotUsedBradycardia),
        beta_not_used_heart_blocks: toNullableYesNo(betaNotUsedHeartBlocks),
        beta_not_used_copd_asthma: toNullableYesNo(betaNotUsedCopdAsthma),
        beta_not_used_hypotension: toNullableYesNo(betaNotUsedHypotension),
        beta_not_used_other: toNullableYesNo(betaNotUsedOther),
        beta_not_used_other_reason: betaNotUsedOther === 'Yes' ? (betaNotUsedOtherReason || null) : null,
        enalapril: (enalapril === 'Yes' || enalaprilDose) ? 'Yes' : (enalapril === 'No' ? 'No' : null),
        enalapril_dose: enalaprilDose || null,
        ramipril: (ramipril === 'Yes' || ramiprilDose) ? 'Yes' : (ramipril === 'No' ? 'No' : null),
        ramipril_dose: ramiprilDose || null,
        lisinopril: (lisinopril === 'Yes' || lisinoprilDose) ? 'Yes' : (lisinopril === 'No' ? 'No' : null),
        lisinopril_dose: lisinoprilDose || null,
        perindopril: (perindopril === 'Yes' || perindoprilDose) ? 'Yes' : (perindopril === 'No' ? 'No' : null),
        perindopril_dose: perindoprilDose || null,
        ace_other: (aceOther === 'Yes' || aceOtherDose || aceOtherName) ? 'Yes' : (aceOther === 'No' ? 'No' : null),
        ace_other_name: aceOtherName || null,
        ace_other_dose: aceOtherDose || null,
        ace_not_used_elevated_creatinine: toNullableYesNo(aceNotUsedElevatedCreatinine),
        ace_not_used_hyperkalemia: toNullableYesNo(aceNotUsedHyperkalemia),
        ace_not_used_cough: toNullableYesNo(aceNotUsedCough),
        ace_not_used_hypotension: toNullableYesNo(aceNotUsedHypotension),
        ace_not_used_other: toNullableYesNo(aceNotUsedOther),
        ace_not_used_other_reason: aceNotUsedOther === 'Yes' ? (aceNotUsedOtherReason || null) : null,
        valsartan: (valsartan === 'Yes' || valsartanDose) ? 'Yes' : (valsartan === 'No' ? 'No' : null),
        valsartan_dose: valsartanDose || null,
        losartan: (losartan === 'Yes' || losartanDose) ? 'Yes' : (losartan === 'No' ? 'No' : null),
        losartan_dose: losartanDose || null,
        telmisartan: (telmisartan === 'Yes' || telmisartanDose) ? 'Yes' : (telmisartan === 'No' ? 'No' : null),
        telmisartan_dose: telmisartanDose || null,
        olmesartan: (olmesartan === 'Yes' || olmesartanDose) ? 'Yes' : (olmesartan === 'No' ? 'No' : null),
        olmesartan_dose: olmesartanDose || null,
        arb_other: (arbOther === 'Yes' || arbOtherDose || arbOtherName) ? 'Yes' : (arbOther === 'No' ? 'No' : null),
        arb_other_name: arbOtherName || null,
        arb_other_dose: arbOtherDose || null,
        arb_not_used_elevated_creatinine: toNullableYesNo(arbNotUsedElevatedCreatinine),
        arb_not_used_hyperkalemia: toNullableYesNo(arbNotUsedHyperkalemia),
        arb_not_used_hypotension: toNullableYesNo(arbNotUsedHypotension),
        arb_not_used_other: toNullableYesNo(arbNotUsedOther),
        arb_not_used_other_reason: arbNotUsedOther === 'Yes' ? (arbNotUsedOtherReason || null) : null,
        spironolactone: (spironolactone === 'Yes' || spironolactoneDose) ? 'Yes' : (spironolactone === 'No' ? 'No' : null),
        spironolactone_dose: spironolactoneDose || null,
        eplerenone: (eplerenone === 'Yes' || eplerenoneDose) ? 'Yes' : (eplerenone === 'No' ? 'No' : null),
        eplerenone_dose: eplerenoneDose || null,
        aldosterone_not_used_hyperkalemia: toNullableYesNo(aldosteroneNotUsedHyperkalemia),
        aldosterone_not_used_hyponatremia: toNullableYesNo(aldosteroneNotUsedHyponatremia),
        aldosterone_not_used_elevated_creatinine: toNullableYesNo(aldosteroneNotUsedElevatedCreatinine),
        aldosterone_not_used_other: toNullableYesNo(aldosteroneNotUsedOther),
        aldosterone_not_used_other_reason: aldosteroneNotUsedOther === 'Yes' ? (aldosteroneNotUsedOtherReason || null) : null,
        hydralazine: (hydralazine === 'Yes' || hydralazineDose || hydralazineName) ? 'Yes' : (hydralazine === 'No' ? 'No' : null),
        hydralazine_name: hydralazineName || null,
        hydralazine_dose: hydralazineDose || null,
        nitrate_1: (nitrate1 === 'Yes' || nitrate1Dose || nitrate1Name) ? 'Yes' : (nitrate1 === 'No' ? 'No' : null),
        nitrate_1_name: nitrate1Name || null,
        nitrate_1_dose: nitrate1Dose || null,
        nitrate_2: (nitrate2 === 'Yes' || nitrate2Dose || nitrate2Name) ? 'Yes' : (nitrate2 === 'No' ? 'No' : null),
        nitrate_2_name: nitrate2Name || null,
        nitrate_2_dose: nitrate2Dose || null,
        warfarin: (warfarin === 'Yes' || warfarinInr || warfarinTargetInr) ? 'Yes' : (warfarin === 'No' ? 'No' : null),
        warfarin_inr: warfarinInr || null,
        warfarin_target_inr: warfarinTargetInr || null,
        vitamin_k_inhibitor: (vitaminKInhibitor === 'Yes' || vitaminKInhibitorDose || vitaminKInhibitorName) ? 'Yes' : (vitaminKInhibitor === 'No' ? 'No' : null),
        vitamin_k_inhibitor_name: vitaminKInhibitorName || null,
        vitamin_k_inhibitor_dose: vitaminKInhibitorDose || null,
        noac: (noac === 'Yes' || noacDose || noacName) ? 'Yes' : (noac === 'No' ? 'No' : null),
        noac_name: noacName || null,
        noac_dose: noacDose || null,
        acitrom: (acitrom === 'Yes' || acitromDose) ? 'Yes' : (acitrom === 'No' ? 'No' : null),
        acitrom_dose: acitromDose || null,
        ufh: (ufh === 'Yes' || ufhDose) ? 'Yes' : (ufh === 'No' ? 'No' : null),
        ufh_dose: ufhDose || null,
        lmwh: (lmwh === 'Yes' || lmwhDose) ? 'Yes' : (lmwh === 'No' ? 'No' : null),
        lmwh_dose: lmwhDose || null,
        aspirin: (aspirin === 'Yes' || aspirinDose) ? 'Yes' : (aspirin === 'No' ? 'No' : null),
        aspirin_dose: aspirinDose || null,
        clopidogrel: (clopidogrel === 'Yes' || clopidogrelDose) ? 'Yes' : (clopidogrel === 'No' ? 'No' : null),
        clopidogrel_dose: clopidogrelDose || null,
        prasugrel: (prasugrel === 'Yes' || prasugrelDose) ? 'Yes' : (prasugrel === 'No' ? 'No' : null),
        prasugrel_dose: prasugrelDose || null,
        ticagrelor: (ticagrelor === 'Yes' || ticagrelorDose) ? 'Yes' : (ticagrelor === 'No' ? 'No' : null),
        ticagrelor_dose: ticagrelorDose || null,
        amiodarone: (amiodarone === 'Yes' || amiodaroneDose) ? 'Yes' : (amiodarone === 'No' ? 'No' : null),
        amiodarone_dose: amiodaroneDose || null,
        antiarrhythmic_other: (antiarrhythmicOther === 'Yes' || antiarrhythmicOtherDose || antiarrhythmicOtherName) ? 'Yes' : (antiarrhythmicOther === 'No' ? 'No' : null),
        antiarrhythmic_other_name: antiarrhythmicOtherName || null,
        antiarrhythmic_other_dose: antiarrhythmicOtherDose || null,
        furosemide: (furosemide === 'Yes' || furosemideDose) ? 'Yes' : (furosemide === 'No' ? 'No' : null),
        furosemide_dose: furosemideDose || null,
        torsemide: (torsemide === 'Yes' || torsemideDose) ? 'Yes' : (torsemide === 'No' ? 'No' : null),
        torsemide_dose: torsemideDose || null,
        metolazone: (metolazone === 'Yes' || metolazoneDose) ? 'Yes' : (metolazone === 'No' ? 'No' : null),
        metolazone_dose: metolazoneDose || null,
        diuretic_other: (diureticOther === 'Yes' || diureticOtherDose || diureticOtherName) ? 'Yes' : (diureticOther === 'No' ? 'No' : null),
        diuretic_other_name: diureticOtherName || null,
        diuretic_other_dose: diureticOtherDose || null,
        diuretic_not_used_hyponatremia: toNullableYesNo(diureticNotUsedHyponatremia),
        diuretic_not_used_hypokalemia: toNullableYesNo(diureticNotUsedHypokalemia),
        diuretic_not_used_worsening_renal_failure: toNullableYesNo(diureticNotUsedWorseningRenalFailure),
        diuretic_not_used_hypotension: toNullableYesNo(diureticNotUsedHypotension),
        diuretic_not_used_other: toNullableYesNo(diureticNotUsedOther),
        diuretic_not_used_other_reason: diureticNotUsedOther === 'Yes' ? (diureticNotUsedOtherReason || null) : null,
        digoxin: (digoxin === 'Yes' || digoxinDose || digoxinName) ? 'Yes' : (digoxin === 'No' ? 'No' : null),
        digoxin_name: digoxinName || null,
        digoxin_dose: digoxinDose || null,
        ivabradine: (ivabradine === 'Yes' || ivabradineDose) ? 'Yes' : (ivabradine === 'No' ? 'No' : null),
        ivabradine_dose: ivabradineDose || null,
        atorvastatin: (atorvastatin === 'Yes' || atorvastatinDose) ? 'Yes' : (atorvastatin === 'No' ? 'No' : null),
        atorvastatin_dose: atorvastatinDose || null,
        simvastatin: (simvastatin === 'Yes' || simvastatinDose) ? 'Yes' : (simvastatin === 'No' ? 'No' : null),
        simvastatin_dose: simvastatinDose || null,
        rosuvastatin: (rosuvastatin === 'Yes' || rosuvastatinDose) ? 'Yes' : (rosuvastatin === 'No' ? 'No' : null),
        rosuvastatin_dose: rosuvastatinDose || null,
        sulfonylureas: (sulfonylureas === 'Yes' || sulfonylureasDose) ? 'Yes' : (sulfonylureas === 'No' ? 'No' : null),
        sulfonylureas_dose: sulfonylureasDose || null,
        metformin: (metformin === 'Yes' || metforminDose) ? 'Yes' : (metformin === 'No' ? 'No' : null),
        metformin_dose: metforminDose || null,
        glitazone: (glitazone === 'Yes' || glitazoneDose) ? 'Yes' : (glitazone === 'No' ? 'No' : null),
        glitazone_dose: glitazoneDose || null,
        gliptin: (gliptin === 'Yes' || gliptinDose) ? 'Yes' : (gliptin === 'No' ? 'No' : null),
        gliptin_dose: gliptinDose || null,
        acarbose_derivative: (acarboseDerivative === 'Yes' || acarboseDerivativeDose) ? 'Yes' : (acarboseDerivative === 'No' ? 'No' : null),
        acarbose_derivative_dose: acarboseDerivativeDose || null,
        human_insulin: (humanInsulin === 'Yes' || humanInsulinDose) ? 'Yes' : (humanInsulin === 'No' ? 'No' : null),
        human_insulin_dose: humanInsulinDose || null,
        synthetic_insulin: (syntheticInsulin === 'Yes' || syntheticInsulinDose) ? 'Yes' : (syntheticInsulin === 'No' ? 'No' : null),
        synthetic_insulin_dose: syntheticInsulinDose || null,
        antihypertensive: (antihypertensive === 'Yes' || antihypertensiveDose || antihypertensiveName) ? 'Yes' : (antihypertensive === 'No' ? 'No' : null),
        antihypertensive_name: antihypertensiveName || null,
        antihypertensive_dose: antihypertensiveDose || null,
        thyroxine: (thyroxine === 'Yes' || thyroxineDose || thyroxineName) ? 'Yes' : (thyroxine === 'No' ? 'No' : null),
        thyroxine_name: thyroxineName || null,
        thyroxine_dose: thyroxineDose || null,
        other_medication_1: (otherMedication1 === 'Yes' || otherMedication1Dose || otherMedication1Name) ? 'Yes' : (otherMedication1 === 'No' ? 'No' : null),
        other_medication_1_name: otherMedication1Name || null,
        other_medication_1_dose: otherMedication1Dose || null,
        other_medication_2: (otherMedication2 === 'Yes' || otherMedication2Dose || otherMedication2Name) ? 'Yes' : (otherMedication2 === 'No' ? 'No' : null),
        other_medication_2_name: otherMedication2Name || null,
        other_medication_2_dose: otherMedication2Dose || null,
        other_medication_3: (otherMedication3 === 'Yes' || otherMedication3Dose || otherMedication3Name) ? 'Yes' : (otherMedication3 === 'No' ? 'No' : null),
        other_medication_3_name: otherMedication3Name || null,
        other_medication_3_dose: otherMedication3Dose || null,
        other_medication_4: (otherMedication4 === 'Yes' || otherMedication4Dose || otherMedication4Name) ? 'Yes' : (otherMedication4 === 'No' ? 'No' : null),
        other_medication_4_name: otherMedication4Name || null,
        other_medication_4_dose: otherMedication4Dose || null
      },
      deviceTherapy: {
        current_device_none: toNullableYesNo(currentDeviceNone),
        current_device_yes: toNullableYesNo(currentDeviceYes),
        current_crt_p: toNullableYesNo(currentCrtP),
        current_crt_d: toNullableYesNo(currentCrtD),
        current_icd_sc: toNullableYesNo(currentIcdSc),
        current_icd_dc: toNullableYesNo(currentIcdDc),
        current_dual_chamber_pacemaker: toNullableYesNo(currentDualChamberPacemaker),
        current_single_chamber_pacemaker: toNullableYesNo(currentSingleChamberPacemaker),
        current_device_other: toNullableYesNo(currentDeviceOther),
        current_device_other_name: currentDeviceOther === 'Yes' ? (currentDeviceOtherName || null) : null,
        current_device_brand: currentDeviceBrand || null,
        eligible_no: toNullableYesNo(eligibleNo),
        eligible_yes: toNullableYesNo(eligibleYes),
        eligible_crt_p: toNullableYesNo(eligibleCrtP),
        eligible_crt_d: toNullableYesNo(eligibleCrtD),
        eligible_icd_sc: toNullableYesNo(eligibleIcdSc),
        eligible_icd_dc: toNullableYesNo(eligibleIcdDc),
        eligible_dual_chamber_pacemaker: toNullableYesNo(eligibleDualChamberPacemaker),
        eligible_single_chamber_pacemaker: toNullableYesNo(eligibleSingleChamberPacemaker),
        eligible_other: toNullableYesNo(eligibleOther),
        eligible_other_name: eligibleOther === 'Yes' ? (eligibleOtherName || null) : null,
        eligible_device_brand: eligibleDeviceBrand || null,
        patient_acceptance_yes: toNullableYesNo(patientAcceptanceYes),
        patient_acceptance_no: toNullableYesNo(patientAcceptanceNo),
        patient_acceptance_reason: patientAcceptanceNo === 'Yes' ? (patientAcceptanceReason || null) : null,
        implant_date: implantDate || null,
        icd_shock: (icdShock === 'Yes' || numberOfShocks !== '' || appropriateShocks !== '' || inappropriateShocks !== '' || causeOfShocks !== '') ? 'Yes' : (icdShock === 'No' ? 'No' : null),
        number_of_shocks: numberOfShocks !== '' ? Number(numberOfShocks) : null,
        appropriate_shocks: appropriateShocks !== '' ? Number(appropriateShocks) : null,
        inappropriate_shocks: inappropriateShocks !== '' ? Number(inappropriateShocks) : null,
        cause_of_shocks: causeOfShocks || null,
        atp: (atp === 'Yes' || atpTimes !== '' || atpSuccessAlways === 'Yes' || atpSuccessMostTimes === 'Yes' || atpSuccessSometimes === 'Yes' || atpSuccessNotSuccessful === 'Yes') ? 'Yes' : (atp === 'No' ? 'No' : null),
        atp_times: atpTimes !== '' ? Number(atpTimes) : null,
        atp_success_always: toNullableYesNo(atpSuccessAlways),
        atp_success_most_times: toNullableYesNo(atpSuccessMostTimes),
        atp_success_sometimes: toNullableYesNo(atpSuccessSometimes),
        atp_success_not_successful: toNullableYesNo(atpSuccessNotSuccessful),
        biv_pacing_percent: bivPacingPercent !== '' ? Number(bivPacingPercent) : null,
        afib_burden: afibBurden || null,
        nsvt_episodes: nsvtEpisodes !== '' ? Number(nsvtEpisodes) : null,
        svt_episodes: svtEpisodes !== '' ? Number(svtEpisodes) : null,
        device_volume_alert: deviceVolumeAlert || null,
        notes: deviceNotes || null
      },
      hospitalization: (() => {
        const vals = Object.entries(costOfCare).reduce((acc, [k, v]) => {
          const parsed = v !== '' && v !== null && v !== undefined && !isNaN(parseFloat(v)) ? Number(parseFloat(v).toFixed(2)) : null;
          acc[k] = parsed;
          return acc;
        }, {});
        const hasAny = Object.values(vals).some(v => v !== null);
        const total = hasAny
          ? Number(Object.values(vals).reduce((sum, v) => sum + (v || 0), 0).toFixed(2))
          : null;
        return { ...vals, total_cost: total };
      })(),
      patientEducation: {
        diet_2000mg_salt_restriction: toNullableYesNo(eduDiet),
        exercise_activity_promoted: toNullableYesNo(eduExercise),
        daily_weight_monitoring: toNullableYesNo(eduWeight),
        disease_process_explained: toNullableYesNo(eduDisease),
        smoking_cessation: toNullableYesNo(eduSmoking),
        alcohol_cessation: toNullableYesNo(eduAlcohol),
        medication_compliance: toNullableYesNo(eduCompliance),
        worsened_symptoms_education: toNullableYesNo(eduWorsened),
        device_therapy_education: toNullableYesNo(eduDevice),
        education_other: toNullableYesNo(eduOther),
        education_other_details: eduOther === 'Yes' ? (eduOtherDetails || null) : null
      },
      recommendations: {
        fluid_and_diet: (recFluidDiet === 'Yes' || (recFluidDietDetails && String(recFluidDietDetails).trim() !== '')) ? 'Yes' : (recFluidDiet === 'No' ? 'No' : null),
        fluid_and_diet_details: recFluidDietDetails || null,
        fluidAndDiet: recFluidDietDetails || null,
        exercise: (recExercise === 'Yes' || (recExerciseDetails && String(recExerciseDetails).trim() !== '')) ? 'Yes' : (recExercise === 'No' ? 'No' : null),
        exercise_details: recExerciseDetails || null,
        yoga: (recYoga === 'Yes' || (recYogaDetails && String(recYogaDetails).trim() !== '')) ? 'Yes' : (recYoga === 'No' ? 'No' : null),
        yoga_details: recYogaDetails || null,
        smoking_cessation: (recSmokingCessation === 'Yes' || (recSmokingCessationDetails && String(recSmokingCessationDetails).trim() !== '')) ? 'Yes' : (recSmokingCessation === 'No' ? 'No' : null),
        smoking_cessation_details: recSmokingCessationDetails || null,
        stress_management: (recStressManagement === 'Yes' || (recStressManagementDetails && String(recStressManagementDetails).trim() !== '')) ? 'Yes' : (recStressManagement === 'No' ? 'No' : null),
        stress_management_details: recStressManagementDetails || null,
        drugs: (recDrugs === 'Yes' || (recDrugsDetails && String(recDrugsDetails).trim() !== '')) ? 'Yes' : (recDrugs === 'No' ? 'No' : null),
        drugs_details: recDrugsDetails || null,
        investigations: (recInvestigations === 'Yes' || (recInvestigationsDetails && String(recInvestigationsDetails).trim() !== '')) ? 'Yes' : (recInvestigations === 'No' ? 'No' : null),
        investigations_details: recInvestigationsDetails || null,
        procedures: (recProcedures === 'Yes' || (recProceduresDetails && String(recProceduresDetails).trim() !== '')) ? 'Yes' : (recProcedures === 'No' ? 'No' : null),
        procedures_details: recProceduresDetails || null,
        other_recommendation: (recOther === 'Yes' || (recOtherDetails && String(recOtherDetails).trim() !== '')) ? 'Yes' : (recOther === 'No' ? 'No' : null),
        other_recommendation_details: recOtherDetails || null
      },
      followupAssessment: followupAssessmentRef.current?.getAssessmentPayload() || followupAssessment || null
    };
  };

  const isFormCompletelyEmpty = () => {
    const isValFilled = (val) => {
      if (val === null || val === undefined) return false;
      if (typeof val === 'string') return val.trim() !== '' && val.trim() !== 'No' && val.trim() !== 'Unknown';
      if (typeof val === 'number') return !isNaN(val) && val !== 0;
      if (typeof val === 'boolean') return val;
      if (Array.isArray(val)) return val.some(isValFilled);
      if (typeof val === 'object') return Object.values(val).some(isValFilled);
      return false;
    };

    try {
      const userStateValues = [
        visitId, caregiverName, caregiverRelationship, caregiverPhone, highestEducation,
        monthlyIncome, occupation, address, insuranceMode, referredFrom,
        presentDiagnosis, precipitatingFactors, otherPrecipitatingFactor,
        nonHfAdmissionReason, daysHospitalized, dischargeDate, encounterId,
        previousDiagnosis, pastMiYearsAgo, pastMiLocation, historyOther,
        recentHospitalizationDates, recentHospitalizationReasons, syncopeFrequency,
        pvcCount, pvcFrequency, nsvtFrequency, vWeight, vHeight, vHr, vRr, vO2,
        vBpSittingSystolic, vBpSittingDiastolic, vBpStandingSystolic, vBpStandingDiastolic,
        vUnableToWeighReason,
        symptomDyspneaAtRest, symptomDyspneaWithExertion, symptomFatigue, symptomOrthopnea, symptomLossOfAppetite, symptomDecreasedExercise, symptomWeightGain, symptomWeightLoss, symptomSyncope, symptomPnd, symptomMuscleCramps, symptomWheeze, symptomGiddiness, symptomOther, symptomOtherDetails,
        signPeripheralEdema, signRales, signHepatomegaly, signAscites, signJvp, signClinicalOther, signClinicalOtherDetails,
        riskFactors, comorbidities,
        historyCabg, historyPtca, historyStroke, historyMajorBleed, historyThrombolysis, historyPastMi,
        hfEtiologyCv, hfEtiologyNonCv, hfEtiologyPulm,
        maceEvents, finalClinicalNotes, selectedInvestigations,
        eligibleDeviceBrand,
        echoOtherValves, echoRvSystolicPressure, echoRwmi, ecgRhythm, ecgQrsDuration,
        labTests,
        costOfCare
      ];
      return !userStateValues.some(isValFilled);
    } catch (e) {
      console.warn("isFormCompletelyEmpty evaluation error:", e);
      return false;
    }
  };

  const validateForm = async (isDraft = false) => {
    setFormErrors({});
    if (isUniqueChecking) {
      if (showAlert) {
        showAlert({
          type: 'info',
          title: 'Verifying Identifier',
          message: 'Please wait while identifier uniqueness is being verified.',
          confirmText: 'OK',
          targetField: 'visit_id'
        });
      }
      return false;
    }
    if (hasUniquenessErrors) {
      showDuplicateModal('visit_id', 'Visit ID / IP No');
      return false;
    }
    // Proactively re-check Visit ID uniqueness before allowing submit
    if (visitId && String(visitId).trim()) {
      const isUnique = await verifyFieldUnique('visit_id', {
        table: 'hf_administrative',
        column: 'visit_id',
        value: visitId,
        excludeId: currentHfId,
        label: 'Visit ID',
        showModal: true
      });
      if (!isUnique) {
        return false;
      }
    }
    if (assessmentDate && dischargeDate && new Date(dischargeDate) < new Date(assessmentDate)) {
      await showAlert({
        type: 'danger',
        title: 'Invalid Date Range',
        message: 'Date of Discharge cannot be earlier than Date of Visit / Admission.',
        confirmText: 'OK'
      });
      setFormErrors(prev => ({ ...prev, dischargeDate: 'Discharge date cannot be earlier than admission date.' }));
      return false;
    }
    if (previousHfHospitalization === 'Yes' && recentHospitalizationDates) {
      const normalizedRecent = normalizeSingleInputDate(recentHospitalizationDates);
      const todayStr = getLocalDateString();
      if (!normalizedRecent || normalizedRecent > todayStr) {
        const msg = !normalizedRecent
          ? 'Please enter a valid recent hospitalization date (DD-MM-YYYY).'
          : 'Recent hospitalization date cannot be in the future.';
        await showAlert({ type: 'danger', title: 'Invalid Date', message: msg, confirmText: 'OK' });
        setFormErrors(prev => ({ ...prev, recentHospitalizationDates: msg }));
        return false;
      }
    }
    if (historyPastMi === 'Yes' && pastMiYearsAgo !== '' && pastMiYearsAgo !== null && pastMiYearsAgo !== undefined) {
      const years = Number(pastMiYearsAgo);
      if (isNaN(years) || years >= 125 || years < 0) {
        await showAlert({ type: 'danger', title: 'Invalid Value', message: 'No. of years ago for Past MI must be less than 125 years.', confirmText: 'OK' });
        setFormErrors(prev => ({ ...prev, pastMiYearsAgo: 'Must be less than 125 years.' }));
        return false;
      }
    }
    if (maceDeath === 'Yes' && maceDeathDate) {
      const todayStr = getLocalDateString();
      const parsedDeathDate = String(maceDeathDate).split('T')[0];
      if (parsedDeathDate > todayStr) {
        await showAlert({ type: 'danger', title: 'Invalid Date', message: 'Date of death cannot be in the future.', confirmText: 'OK' });
        setFormErrors(prev => ({ ...prev, maceDeathDate: 'Date of death cannot be in the future.' }));
        return false;
      }
    }
    if (!isDraft && isFormCompletelyEmpty()) {
      await showAlert({ type: 'warning', title: 'Empty Form', message: 'Please fill out at least one field to submit.', confirmText: 'OK' });
      return false;
    }
    return true;
  };

  const fillDummyData = () => {
    setFormErrors({});
    setSectionErrors([]);
    // Section 1
    setVisitType('Inpatient');
    if (!visitId || visitId.trim() === '') {
      setVisitId('Auto-generated upon save');
    }
    setPresentDiagnosis('Heart Failure');
    setDaysHospitalized('5');
    setNonHfAdmissionReason('');

    // Section 2
    setHighestEducation('Secondary');
    setMonthlyIncome('15000');
    setOccupation('Service');
    setCaregiverName('John Doe');
    setCaregiverRelationship('Spouse');
    setCaregiverPhone('9876543210');
    setAddress('123 Green Street');
    setInsuranceMode('Government Reimbursement');
    setReferredFrom('OPD');

    // Section 3
    setVUnableToWeigh('No');
    setVWeight('70');
    setVHeight('170');
    setVHr('72');
    setVHrRegular('Yes');
    setVHrIrregular('No');
    setVRr('18');
    setVO2('98');
    setVBpSittingSystolic('120');
    setVBpSittingDiastolic('80');
    setVBpStandingSystolic('115');
    setVBpStandingDiastolic('76');
    setVMentalAlert('Yes');
    setVMentalConfused('No');
    setVMentalDrowsy('No');
    setSymptomDyspneaAtRest('No');
    setSymptomDyspneaWithExertion('Yes');
    setSymptomFatigue('Yes');
    setSymptomOrthopnea('No');
    setSymptomLossOfAppetite('No');
    setSymptomDecreasedExercise('Yes');
    setSymptomWeightGain('No');
    setSymptomWeightLoss('No');
    setSymptomSyncope('No');
    setSymptomPnd('No');
    setSymptomMuscleCramps('No');
    setSymptomWheeze('No');
    setSymptomGiddiness('No');
    setHfNyha('NYHA Class II');

    // Section 4
    setPreviousHfHospitalization('Yes');
    setRecentHospitalizationDates('2026-05-10');
    setRecentHospitalizationReasons('Decompensated HF');
    setDocumentedVtVf('No');
    setComplaintsSyncope('No');
    setDocumentedPvcs('Yes');
    setPvcCount('250');
    setPvcFrequency('Frequent');
    setDocumentedNsvt('Yes');
    setNsvtFrequency('Occasional');

    setComorbidities(['Diabetes Mellitus', 'Hypertension', 'Associated CAD']);
    setOtherComorbidity('');
    setHasOtherComorbidity(false);

    setRiskFactors(['Smoking', 'Alcohol']);
    setOtherRiskFactor('');
    setHasOtherRiskFactor(false);

    setMaceHospitalization('Yes');
    setHospNote('Routine checkup');
    setMaceStroke('No');
    setMaceMajorBleed('No');
    setMaceSevereArrhythmia('No');
    setMaceProcedures('No');
    setMaceOther('No');
    setMaceNone('No');
    setMaceDeath('No');

    // Section 5
    setEcgDate('2026-07-01');
    setEcgQrsDuration('100');
    setEcgRhythm('Sinus');
    setEcgAvConduction('Normal');
    setEcgQWaves('No');
    setEcgBlockages('None');
    setEcgExtraBeats('None');
    setEcgQt('400');
    setEcgQtc('420');

    setCxrDate('2026-07-01');
    setCxrCtRatio('0.45');
    setCxrPvh(false);
    setCxrPulmonaryEdema(false);
    setCxrPleuralEffusion(false);

    setEchoDate('2026-07-02');
    setChkEchoEfPercent(true);
    setEchoEfPercent('45');
    setChkEchoEaRatio(true);
    setEchoEaRatio('1.2');
    setChkEchoRvTapsv(true);
    setEchoRvTapsv('18');
    setChkEchoEePrimeRatio(true);
    setEchoEePrimeRatio('12');
    setChkEchoEDecelTime(true);
    setEchoEDecelTime('200');
    setEchoLaDimension(false);
    setEchoLvSystole(false);
    setEchoLvDiastole(false);
    setEchoMrMitralRegurg('None');
    setEchoOtherValves('Normal');
    setEchoRvSystolicPressure('30');
    setEchoRvFunction('Normal');
    setEchoRwmi('None');

    setHolterDate('2026-07-03');
    setHolterVpcChecked(true);
    setHolterVentricularArrhythmia('Yes');
    setHolterAtrialArrhythmias('None');
    setHolterHrv('120');

    setChkMriLvef(true);
    setMriLvef('45');
    setMriScar('Absent');
    setMriDate('2026-07-04');

    setPetDate('2026-07-04');

    setSixMwtStatus('Done');
    setSixMwtDate('2026-07-04');
    setSixMwtDistance('350');
    setSixMwtHrRecovery('15');

    setAnaerobicDate('2026-07-04');
    setAngioStatus('Not Done');
    setBiopsyStatus('Not Done');

    setVacPneumococcal(true);
    setVacPneumococcalDate('2026-07-05');
    setVacInfluenza(true);
    setVacInfluenzaDate('2026-07-05');

    setLabTests({
      potassium: { checked: true, result: '4.2', date: '2026-07-05' },
      creatinine: { checked: true, result: '0.9', date: '2026-07-05' },
      hb: { checked: true, result: '14.0', date: '2026-07-05' },
      calcium: { checked: false, result: '', date: '' },
      bun: { checked: false, result: '', date: '' },
      glucose: { checked: false, result: '', date: '' },
      hba1c: { checked: false, result: '', date: '' },
      magnesium: { checked: false, result: '', date: '' },
      sodium: { checked: true, result: '138', date: '2026-07-05' },
      tsh: { checked: false, result: '', date: '' },
      t3: { checked: false, result: '', date: '' },
      t4: { checked: false, result: '', date: '' },
      bnp: { checked: true, result: '150', date: '2026-07-05' },
      ntProBnp: { checked: true, result: '300', date: '2026-07-05' },
      ldl: { checked: true, result: '90', date: '2026-07-05' },
      inr: { checked: true, result: '1.1', date: '2026-07-05' },
      st2: { checked: true, result: '25', date: '2026-07-05' },
      other: { checked: false, name: '', result: '', date: '' }
    });

    // Section 6
    setCarvedilol('Yes');
    setCarvedilolDose('12.5');
    setBisoprolol('No');
    setMetoprololSuccinate('No');
    setNebivolol('No');
    setBetaBlockerOther('No');

    setEnalapril('Yes');
    setEnalaprilDose('10');
    setRamipril('No');
    setLisinopril('No');
    setPerindopril('No');
    setAceOther('No');

    setValsartan('No');
    setLosartan('No');
    setTelmisartan('No');
    setOlmesartan('No');
    setArbOther('No');

    setSpironolactone('Yes');
    setSpironolactoneDose('25');
    setEplerenone('No');

    setWarfarin('No');
    setVitaminKInhibitor('No');
    setNoac('No');
    setAcitrom('Yes');
    setAcitromDose('4');
    setUfh('No');
    setLmwh('No');

    setNitrate1('Yes');
    setNitrate1Name('Isosorbide Dinitrate');
    setNitrate1Dose('30');
    setNitrate2('No');
    setNitrate2Name('');
    setNitrate2Dose('');

    setAspirin('Yes');
    setAspirinDose('75');
    setClopidogrel('No');
    setPrasugrel('No');
    setTicagrelor('No');

    setAmiodarone('No');
    setAntiarrhythmicOther('No');

    setFurosemide('Yes');
    setFurosemideDose('40');
    setTorsemide('No');
    setMetolazone('No');
    setDiureticOther('No');

    setDigoxin('No');
    setIvabradine('No');

    setAtorvastatin('Yes');
    setAtorvastatinDose('40');
    setSimvastatin('No');
    setRosuvastatin('No');

    setSulfonylureas('No');
    setMetformin('No');
    setGlitazone('No');
    setGliptin('No');
    setAcarboseDerivative('No');
    setHumanInsulin('No');
    setSyntheticInsulin('No');

    setOtherMedication1('No');
    setOtherMedication2('No');
    setOtherMedication3('No');
    setOtherMedication4('No');

    setRecommendedConsults('Cardiology follow-up');

    // Section 7
    setCurrentDeviceNone('Yes');
    setCurrentDeviceYes('No');
    setCurrentCrtP('No');
    setCurrentCrtD('No');
    setCurrentIcdSc('No');
    setCurrentIcdDc('No');
    setCurrentDualChamberPacemaker('No');
    setCurrentSingleChamberPacemaker('No');
    setCurrentDeviceOther('No');

    setEligibleNo('Yes');
    setEligibleYes('No');
    setEligibleCrtP('No');
    setEligibleCrtD('No');
    setEligibleIcdSc('No');
    setEligibleIcdDc('No');
    setEligibleDualChamberPacemaker('No');
    setEligibleSingleChamberPacemaker('No');
    setEligibleOther('No');

    setIcdShock('No');
    setAtp('No');

    // Section 8: Cost of Care
    setCostOfCare({
      bed_charges: '15000',
      drugs_disposables_cost: '8500',
      package_cost: '0',
      laboratory_cost: '4200',
      non_invasive_lab_cost: '3500',
      consultation_cost: '2500',
      radiology_cost: '1800',
      miscellaneous_cost: '500'
    });

    // Section 9
    setEduDiet('Yes');
    setEduExercise('Yes');
    setEduWeight('Yes');
    setEduDisease('Yes');
    setEduSmoking('Yes');
    setEduAlcohol('Yes');
    setEduCompliance('Yes');
    setEduWorsened('Yes');
    setEduDevice('No');
    setEduOther('No');

    // Section 10
    setRecFluidDiet('Yes');
    setRecFluidDietDetails('Low salt, 1.5L fluid limit per day');
    setRecExercise('Yes');
    setRecExerciseDetails('30 mins walking daily');
    setRecYoga('Yes');
    setRecYogaDetails('Pranayama 15 mins daily');
    setRecSmokingCessation('Yes');
    setRecSmokingCessationDetails('Quit smoking counseling provided');
    setRecStressManagement('Yes');
    setRecStressManagementDetails('Mindfulness/meditation');
    setRecDrugs('Yes');
    setRecDrugsDetails('Take medications regularly as prescribed');
    setRecInvestigations('Yes');
    setRecInvestigationsDetails('Repeat Echo in 3 months');
    setRecProcedures('No');
    setRecProceduresDetails('');
    setRecOther('No');
    setRecOtherDetails('');

    // Section 12: Follow-up Assessment
    setFollowupAssessment({
      is_followup_required: 1,
      isFollowupRequired: 'Yes',
      followup_interval: '1-Month',
      followupInterval: '1-Month',
      scheduled_followup_date: '2026-09-05',
      scheduledFollowupDate: '2026-09-05',
      visit_mode: 'In-Person HF Clinic',
      visitMode: 'In-Person HF Clinic',
      primary_followup_reason: 'GDMT Titration & Renal Function Review',
      primaryFollowupReason: 'GDMT Titration & Renal Function Review',
      investigation_serum_lytes: 1,
      investigation_ecg: 1,
      investigation_echo: 0,
      investigation_bnp_ntprobnp: 0,
      investigation_6mw_test: 0,
      special_instructions: 'Repeat Renal Function Test prior to visit. Monitor weight daily.',
      specialInstructions: 'Repeat Renal Function Test prior to visit. Monitor weight daily.'
    });
  };
  const isSectionComplete = (sectionIndex, customFormData, customVisitedSteps, currentStepIndex) => {
    // Standardize to 1-indexed step ID (Step 1 to Step 12)
    const stepId = typeof sectionIndex === 'number' ? (sectionIndex < 12 ? sectionIndex + 1 : sectionIndex) : 1;
    const currentStep = currentStepIndex !== undefined ? (currentStepIndex < 12 ? currentStepIndex + 1 : currentStepIndex) : (activeSection + 1);
    const stepsVisited = customVisitedSteps || visitedSteps;

    const isVisited = Array.isArray(stepsVisited)
      ? stepsVisited.includes(stepId) || stepsVisited.includes(stepId - 1)
      : (stepsVisited && (stepsVisited.has(stepId) || stepsVisited.has(stepId - 1)));

    const isNavigatedAway = currentStep !== stepId;

    switch (stepId) {
      case 1: { // Section 1: Return true ONLY IF present_diagnosis is entered
        const diag = customFormData?.present_diagnosis || customFormData?.presentDiagnosis || presentDiagnosis;
        return !!(diag && String(diag).trim() !== '');
      }

      case 2: { // Section 2 (No Mandatory Fields): Return true ONLY IF visited AND navigated away
        return isVisited && isNavigatedAway;
      }

      case 3: { // Section 3: Return true ONLY IF medical_history has at least 1 option selected
        const medHistory = customFormData?.medical_history || customFormData?.medicalHistory;
        if (Array.isArray(medHistory)) return medHistory.length > 0;
        if (typeof medHistory === 'object' && medHistory !== null) {
          return Object.values(medHistory).some(v => v === true || v === 'Yes');
        }
        return [historyCabg, historyPtca, historyStroke, historyMajorBleed, historyThrombolysis, historyPastMi].some(h => h === 'Yes');
      }

      case 4: { // Section 4: Return true ONLY IF medical_history / hf_etiology has at least 1 option selected
        const etiology = customFormData?.hf_etiology || customFormData?.hfEtiology || customFormData?.medical_history || customFormData?.medicalHistory;
        if (Array.isArray(etiology)) return etiology.length > 0;
        if (typeof etiology === 'object' && etiology !== null) {
          return Object.values(etiology).some(v => v === true || v === 'Yes' || (Array.isArray(v) && v.length > 0));
        }
        return hfEtiologyCv.length > 0 || hfEtiologyNonCv.length > 0 || hfEtiologyPulm.length > 0 || (etiologyOther === 'Yes' && etiologyOtherDetails.trim() !== '');
      }

      case 5: { // Section 5: Return true ONLY IF ef_percentage is entered
        const ef = customFormData?.ef_percentage ?? customFormData?.efPercentage ?? customFormData?.echo_ef_percent ?? customFormData?.echoEfPercent ?? labTests?.echo?.result;
        return ef !== undefined && ef !== null && String(ef).trim() !== '';
      }

      case 6: { // Section 6: Return true ONLY IF recommended_consults / medical therapy is entered
        const consults = customFormData?.recommended_consults || customFormData?.recommendedConsults || customFormData?.medicalTherapy;
        if (consults) return true;
        return [carvedilol, bisoprolol, metoprololSuccinate, nebivolol, enalapril, ramipril, lisinopril, perindopril, valsartan, losartan, telmisartan, olmesartan, spironolactone, eplerenone, furosemide].some(d => d === 'Yes');
      }

      case 7: { // Section 7: Return true ONLY IF current_device_therapy is explicitly selected as Yes or No
        const device = customFormData?.current_device_therapy ?? customFormData?.currentDeviceTherapy ?? currentDeviceNone;
        return device !== undefined && device !== null && String(device).trim() !== '';
      }

      case 8: { // Section 8: Cost of Care - Return true if any cost entered OR visited and navigated away
        const hosp = customFormData?.hospitalization || costOfCare;
        const hasCost = hosp && Object.values(hosp).some(v => v !== '' && v !== null && v !== undefined);
        return hasCost || (isVisited && isNavigatedAway);
      }

      case 9: { // Section 9: Patient Education - Return true ONLY IF at least one topic is checked Yes
        const eduObj = customFormData?.patientEducation || customFormData;
        if (typeof eduObj === 'object' && eduObj !== null) {
          const hasChecked = Object.values(eduObj).some(v => v === 'Yes' || v === true || v === '1');
          if (hasChecked) return true;
        }
        return [eduDiet, eduExercise, eduWeight, eduDisease, eduSmoking, eduAlcohol, eduCompliance, eduWorsened, eduDevice, eduOther].some(e => e === 'Yes');
      }

      case 10: { // Section 10: Recommendations - Return true ONLY IF at least one recommendation is selected or detailed
        const recObj = customFormData?.recommendations || customFormData;
        if (typeof recObj === 'object' && recObj !== null) {
          const hasRec = Object.values(recObj).some(v => (v === 'Yes' || v === true || v === '1') || (typeof v === 'string' && v.trim() !== '' && v !== 'No'));
          if (hasRec) return true;
        }
        return [recFluidDiet, recExercise, recYoga, recSmokingCessation, recStressManagement, recDrugs, recInvestigations, recProcedures, recOther].some(r => r === 'Yes') ||
          !!(recFluidDietDetails || recExerciseDetails || recYogaDetails || recSmokingCessationDetails || recStressManagementDetails || recDrugsDetails || recInvestigationsDetails || recProceduresDetails || recOtherDetails);
      }

      case 11: { // Section 11: Imaging & Document Upload - Return true ONLY IF files are uploaded
        const docs = customFormData?.uploadedDocs || uploadedDocs;
        return Array.isArray(docs) && docs.length > 0;
      }

      case 12: { // Section 12: Follow-up Assessment - Return true ONLY IF mandatory branch fields filled
        const fa = customFormData?.followupAssessment || followupAssessment;
        if (!fa) return false;
        const req = fa.is_followup_required === 1 || fa.is_followup_required === true || fa.isFollowupRequired === 'Yes' || fa.is_followup_required === '1';
        const noReq = fa.is_followup_required === 0 || fa.is_followup_required === false || fa.isFollowupRequired === 'No' || fa.is_followup_required === '0';
        if (req) {
          return !!(
            (fa.followup_interval || fa.followupInterval) &&
            (fa.scheduled_followup_date || fa.scheduledFollowupDate) &&
            (fa.visit_mode || fa.visitMode) &&
            (fa.primary_followup_reason || fa.primaryFollowupReason)
          );
        }
        if (noReq) {
          return !!(
            (fa.primary_no_followup_reason || fa.primaryNoFollowupReason) &&
            (fa.pcp_transition_summary || fa.pcpTransitionSummary)
          );
        }
        return false;
      }

      default:
        return false;
    }
  };

  useImperativeHandle(ref, () => ({
    getSubmissionData,
    validateForm,
    fillDummyData
  }));

  const isDraftRecord = !isDeleted && (
    editingRecord?.status === 'draft' ||
    editingRecord?.status === 'DRAFT' ||
    editingRecord?.isDraft === true
  ) && editingRecord?.status !== 'final' && editingRecord?.status !== 'COMPLETED';

  return (
    <div className="space-y-4 theme-hf" data-registry="hf" id="hfFormBlock">
      {isDraftRecord && (
        <div className="p-3 bg-amber-50 border border-amber-300 text-amber-900 rounded-xl shadow-xs flex items-center justify-between animate-fadeIn">
          <div className="flex items-center gap-2">
            <span className="w-2.5 h-2.5 bg-amber-500 rounded-full animate-pulse"></span>
            <span className="text-xs font-bold uppercase tracking-wider text-amber-900">
              🟡 Draft Mode (Registry No: {editingRecord?.hf_registry_no || 'HF Draft'})
            </span>
          </div>
          <span className="text-[11px] text-amber-800 font-medium">
            Draft entry — Completeness rules will be verified on final submission.
          </span>
        </div>
      )}
      {isDeleted && (
        <div className="p-4 bg-red-100 border-2 border-red-500 text-red-900 rounded-xl shadow-md flex items-start gap-3 animate-fadeIn">
          <AlertCircle className="w-6 h-6 text-red-600 shrink-0 mt-0.5" />
          <div>
            <h4 className="uppercase tracking-wide text-red-900">
              ⚠️ THIS HF REGISTRY RECORD HAS BEEN DELETED
            </h4>
            <p className="text-xs font-semibold mt-1">
              Archived on {editingRecord?.deleted_at ? formatDateTimeForDisplay(editingRecord.deleted_at) : 'N/A'} by {editingRecord?.deleted_by_user || editingRecord?.deleted_by || 'Admin/User'}. THIS RECORD IS READ-ONLY AND CANNOT BE EDITED.
            </p>
          </div>
        </div>
      )}
      <fieldset disabled={readOnly} className={`contents border-none p-0 m-0 ${isDeleted ? 'opacity-60 pointer-events-none select-none filter grayscale-[30%]' : ''}`}>
        <HFFormWizard
          activeSection={activeSection}
          onSectionChange={handleSectionChange}
          sectionErrors={sectionErrors}
          isSectionComplete={isSectionComplete}
          viewMode={viewMode}
        >
          {/* 1. Patient Profile */}
          <SectionCard title="1. Patient Profile">
            <div className="flex items-center justify-between pb-2 mb-3 border-b border-slate-100">
              <span className="text-xs font-bold text-slate-500 uppercase tracking-wide">Registry Demographics</span>
            </div>

            {/* Top Demographics Grid (4-Column Layout) */}
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3.5 mb-4">

              {/* HF ID */}
              <div>
                <label className={LABEL_STYLES}>HF Registry ID</label>
                <input
                  type="text"
                  readOnly
                  disabled
                  value={editingRecord?.hf_registry_no || editingRecord?.hfRegistryNo || 'New'}
                  className={INPUT_DISABLED_STYLES}
                />
              </div>

              {/* CARE MR No. */}
              <div>
                <label className={LABEL_STYLES}>CARE MR No.</label>
                <input
                  type="text"
                  readOnly
                  disabled
                  value={patient.mrNo || '—'}
                  className={INPUT_DISABLED_STYLES}
                />
              </div>

              {/* Visit Type */}
              <div className="sm:col-span-2 md:col-span-2">
                <RadioGroup theme="hf" readOnly={readOnly}
                  id="visitType"
                  label="Visit Type"
                  name="hf-visit-type"
                  value={visitType}
                  onChange={setVisitType}
                  options={['Inpatient', 'Outpatient', 'Home']}
                  columns={3}
                  error={formErrors.visitType}
                />
              </div>

              {/* Visit ID */}
              <div>
                <div className="flex justify-between items-center mb-1">
                  <label className={LABEL_STYLES}>Visit ID / IP No</label>
                  {!readOnly && (
                    <span className={`text-[10px] select-none ${Math.max(0, 10 - (visitId || '').length) <= 3
                      ? 'text-rose-500 font-bold animate-pulse'
                      : 'text-slate-400 font-medium'
                      }`}>
                      {Math.max(0, 10 - (visitId || '').length)} left
                    </span>
                  )}
                </div>
                <div className="relative">
                  <input
                    id="visit_id"
                    name="visit_id"
                    data-field="visit_id"
                    type="text"
                    readOnly={readOnly}
                    value={visitId || ''}
                    maxLength={10}
                    onChange={(e) => {
                      setVisitId(e.target.value.slice(0, 10));
                      clearUniqueError('visit_id');
                    }}
                    onBlur={() => {
                      if (visitId && String(visitId).trim()) {
                        verifyFieldUnique('visit_id', {
                          table: 'hf_administrative',
                          column: 'visit_id',
                          value: visitId,
                          excludeId: currentHfId,
                          label: 'Visit ID'
                        });
                      }
                    }}
                    placeholder="E.g. 1"
                    className={`w-full p-2 border rounded-md text-xs font-medium text-slate-900 font-mono pr-8 ${uniqueErrors.visit_id
                      ? 'border-red-500 bg-red-50/50 focus:ring-red-500 focus:border-red-500'
                      : 'border-slate-300 focus:border-teal-600 focus:ring-teal-600 focus:outline-none'
                      }`}
                  />
                  {uniqueLoading.visit_id && (
                    <Loader2 className="w-4 h-4 text-teal-600 animate-spin absolute right-2.5 top-2.5" />
                  )}
                </div>
                {uniqueErrors.visit_id && (
                  <span className="text-red-500 text-[10px] block mt-1 font-bold flex items-center gap-1">
                    <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                    {uniqueErrors.visit_id}
                  </span>
                )}
              </div>

              {/* Patient Name */}
              <div className="sm:col-span-2 md:col-span-2">
                <label className={LABEL_STYLES}>Patient Name</label>
                <input
                  type="text"
                  readOnly
                  disabled
                  value={patient.name || '—'}
                  className={INPUT_DISABLED_STYLES}
                />
              </div>

              {/* Gender */}
              <div>
                <label className={LABEL_STYLES}>Gender</label>
                <input
                  type="text"
                  readOnly
                  disabled
                  value={patient.gender || '—'}
                  className={INPUT_DISABLED_STYLES}
                />
              </div>

              {/* Age & Date of Birth */}
              <div>
                <label className={LABEL_STYLES}>Age & Date of Birth</label>
                <input
                  type="text"
                  readOnly
                  disabled
                  value={`${patientAge ?? '—'} yrs / ${patient.dob ? formatDateForDisplay(patient.dob) : '—'}`}
                  className={INPUT_DISABLED_STYLES}
                />
              </div>

              {/* Phone No */}
              <div>
                <label className={LABEL_STYLES}>Phone No.</label>
                <input
                  type="text"
                  readOnly
                  disabled
                  value={patient.phone || '—'}
                  className={INPUT_DISABLED_STYLES}
                />
              </div>

              {/* Education Level */}
              <div>
                <label className={LABEL_STYLES}>Highest Education</label>
                <input
                  type="text"
                  readOnly
                  disabled
                  value={patient.higherEducation || highestEducation || '—'}
                  className={INPUT_DISABLED_STYLES}
                />
              </div>

              {/* Occupation */}
              <div>
                <label className={LABEL_STYLES}>Occupation</label>
                <input
                  type="text"
                  readOnly
                  disabled
                  value={patient.occupation || occupation || '—'}
                  className={INPUT_DISABLED_STYLES}
                />
              </div>

              {/* Monthly Income */}
              <div>
                <TextInput readOnly={readOnly}
                  id="monthlyIncome"
                  label="Monthly Income"
                  value={monthlyIncome}
                  maxLength={15}
                  onChange={(val) => handleFieldChange('monthlyIncome', val, setMonthlyIncome, setMonthlyIncomeError)}
                  placeholder="E.g. 10,000"
                  validateAlphabetical={false}
                  error={monthlyIncomeError}
                />
              </div>

              {/* Address */}
              <div className="sm:col-span-2 md:col-span-4">
                <label className={LABEL_STYLES}>Address</label>
                <input
                  type="text"
                  readOnly
                  disabled
                  value={patient.address || address || editingRecord?.address || editingRecord?.patient?.address || '—'}
                  className={INPUT_DISABLED_STYLES}
                />
              </div>

              {/* Caregiver Details */}
              <div>
                <TextInput readOnly={readOnly}
                  id="caregiverName"
                  label="Caregiver Name"
                  value={caregiverName}
                  maxLength={50}
                  onChange={(val) => handleFieldChange('caregiverName', val, setCaregiverName, setCaregiverNameError)}
                  placeholder="Caregiver Name"
                  error={formErrors.caregiverName || caregiverNameError}
                />
              </div>

              <div>
                <TextInput readOnly={readOnly}
                  id="caregiverRelationship"
                  label="Relationship to Patient"
                  value={caregiverRelationship}
                  maxLength={30}
                  onChange={setCaregiverRelationship}
                  placeholder=""
                  error={formErrors.caregiverRelationship}
                />
              </div>

              <div>
                <TextInput readOnly={readOnly}
                  id="caregiverPhone"
                  label="Caregiver Phone No."
                  value={caregiverPhone}
                  onChange={(val) => handleFieldChange('caregiverPhone', val, setCaregiverPhone, setCaregiverPhoneError)}
                  placeholder="Caregiver Phone number"
                  error={formErrors.caregiverPhone || caregiverPhoneError}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 mb-4">
              <RadioGroup theme="hf" readOnly={readOnly}
                id="insuranceMode"
                label="Insurance / Payment Mode"
                name="hf-insurance"
                value={insuranceMode}
                onChange={setInsuranceMode}
                options={INSURANCE_OPTIONS}
                columns={5}
                error={formErrors.insuranceMode}
              />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-4">
              <DateInput readOnly={readOnly}
                id="assessmentDate"
                label="Date of Visit / Hospitalization"
                value={assessmentDate}
                onChange={(val) => {
                  setAssessmentDate(val);
                  if (dischargeDate && val && new Date(dischargeDate) < new Date(val)) {
                    setFormErrors(prev => ({ ...prev, dischargeDate: 'Discharge date cannot be earlier than admission date.' }));
                  } else {
                    setFormErrors(prev => ({ ...prev, dischargeDate: undefined }));
                  }
                }}
                error={formErrors.assessmentDate}
              />
              <DateInput readOnly={readOnly}
                id="dischargeDate"
                label="Date of Discharge"
                value={dischargeDate}
                min={assessmentDate || undefined}
                onChange={(val) => {
                  setDischargeDate(val);
                  if (assessmentDate && val && new Date(val) < new Date(assessmentDate)) {
                    setFormErrors(prev => ({ ...prev, dischargeDate: 'Discharge date cannot be earlier than admission date.' }));
                  } else {
                    setFormErrors(prev => ({ ...prev, dischargeDate: undefined }));
                  }
                }}
                error={formErrors.dischargeDate}
              />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-4">
              <Select readOnly={readOnly}
                id="treatingCardiologist"
                label="Treating Cardiologist"
                value={treatingCardiologist}
                onChange={setTreatingCardiologist}
                options={cardiologistOptions}
                error={formErrors.treatingCardiologist}
              />
              {/* Referring Doctor - Temporarily hidden
          <Select readOnly={readOnly}
            id="hf-referring-doctor"
            label="Referring Doctor"
            value={referringDoctor}
            onChange={setReferringDoctor}
            options={REFERRING_DOCTORS}
          />
          */}
            </div>

            {/* Referred From – Temporarily hidden
        <div className="grid grid-cols-1 gap-4 mb-4">
          <TextInput readOnly={readOnly}
            id="hf-referred-from"
            label="Referred From (Department / Practice)"
            value={referredFrom}
            onChange={setReferredFrom}
            placeholder=""
          />
        </div>
        */}

            <div className="grid grid-cols-1 gap-4 mb-4">
              <TextArea readOnly={readOnly}
                id="presentDiagnosis"
                label="Present Diagnosis"
                value={presentDiagnosis}
                onChange={setPresentDiagnosis}
                placeholder="Enter active diagnoses, comorbidities, and main reasons for admission/consultation..."
                rows={4}
                error={formErrors.presentDiagnosis}
              />
            </div>
          </SectionCard>

          {/* 2. Inpatient Details Section */}
          <SectionCard
            title="2. Inpatient & Visit Details"
            disabled={visitType !== 'Inpatient'}
          >
            <fieldset disabled={readOnly || visitType !== 'Inpatient'} className="space-y-4">
              <CheckboxGroup theme="hf" readOnly={readOnly || visitType !== 'Inpatient'}
                label="If admission for heart failure, please select precipitating factors for admission:"
                options={PRECIPITATING_FACTORS_OPTIONS}
                values={precipitatingFactors}
                onChange={setPrecipitatingFactors}
                columns={3}
                error={formErrors.precipitatingFactors}
              />

              <div className="grid grid-cols-1 gap-4">
                <TextInput readOnly={readOnly || visitType !== 'Inpatient'}
                  id="hf-precipitating-other"
                  label="Other Precipitating Factor"
                  value={otherPrecipitatingFactor}
                  onChange={setOtherPrecipitatingFactor}
                  placeholder="Specify other precipitating factors if any"
                />
              </div>

              <hr className="border-slate-200 my-2" />

              {/* Admission Type & Reason for Admission/Readmission */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="form-field-label flex items-center gap-1 font-semibold text-slate-700">
                    <span>Admission Type</span>
                    <span className="text-red-500 font-bold text-[11px]">(Required)</span>
                  </label>
                  <div className="flex items-center gap-6 p-2 bg-slate-50 border border-slate-200 rounded-md min-h-[42px] mt-1">
                    <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                      <input
                        type="radio"
                        name="hf_admission_type"
                        value="Admission"
                        disabled={readOnly || visitType !== 'Inpatient'}
                        checked={admissionType === 'Admission'}
                        onChange={() => handleAdmissionTypeChange('Admission')}
                        className="w-4 h-4 text-teal-600 border-slate-300 focus:ring-teal-500 cursor-pointer pointer-events-none"
                      />
                      <span className="text-xs md:text-sm font-medium text-slate-800">Admission</span>
                    </label>
                    <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                      <input
                        type="radio"
                        name="hf_admission_type"
                        value="Readmission"
                        disabled={readOnly || visitType !== 'Inpatient'}
                        checked={admissionType === 'Readmission'}
                        onChange={() => handleAdmissionTypeChange('Readmission')}
                        className="w-4 h-4 text-teal-600 border-slate-300 focus:ring-teal-500 cursor-pointer pointer-events-none"
                      />
                      <span className="text-xs md:text-sm font-medium text-slate-800">Readmission</span>
                    </label>
                  </div>
                  {formErrors.admissionType && (
                    <span className="text-[10px] font-bold text-red-600 mt-1 block">
                      ⚠️ {formErrors.admissionType}
                    </span>
                  )}
                </div>

                <div className="relative" ref={admissionReasonDropdownRef}>
                  <label className="form-field-label font-semibold text-slate-700 block">
                    Reason(s) for Admission/Readmission
                  </label>
                  <button
                    type="button"
                    id="hf_admission_reason"
                    disabled={readOnly || visitType !== 'Inpatient' || !admissionType}
                    onClick={() => setAdmissionReasonMenuOpen(prev => !prev)}
                    className={`w-full min-h-[40px] px-3 py-2 border rounded-md text-left text-xs md:text-sm font-medium transition-all mt-1 flex items-center justify-between gap-2 ${!admissionType || visitType !== 'Inpatient'
                      ? 'bg-slate-100 border-slate-200 text-slate-400 cursor-not-allowed'
                      : readOnly
                        ? 'bg-slate-50 border-slate-200 text-slate-900 cursor-default opacity-100'
                        : 'bg-white border-slate-300 text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-500 focus:border-teal-500 cursor-pointer'
                      }`}
                  >
                    <div className="flex flex-wrap gap-1.5 flex-1">
                      {selectedAdmissionReasons.length === 0 ? (
                        <span className="text-slate-400">
                          {admissionType ? '-- Select Reason(s) --' : (readOnly ? '— None Selected —' : '-- Select Admission Type First --')}
                        </span>
                      ) : (
                        selectedAdmissionReasons.map((reasonVal) => {
                          const match = [...ADMISSION_REASON_PRIMARY_OPTIONS, ...ADMISSION_REASON_OTHER_OPTIONS].find(o => o.value === reasonVal);
                          return (
                            <span
                              key={reasonVal}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-teal-50 text-teal-800 border border-teal-200"
                            >
                              <span>{match ? match.label : reasonVal}</span>
                              {!readOnly && admissionType && visitType === 'Inpatient' && (
                                <span
                                  role="button"
                                  tabIndex={0}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    toggleAdmissionReason(reasonVal);
                                  }}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter' || e.key === ' ') {
                                      e.preventDefault();
                                      e.stopPropagation();
                                      toggleAdmissionReason(reasonVal);
                                    }
                                  }}
                                  className="ml-0.5 text-teal-600 hover:text-rose-600 font-bold cursor-pointer"
                                  aria-label={`Remove ${reasonVal}`}
                                >
                                  ×
                                </span>
                              )}
                            </span>
                          );
                        })
                      )}
                    </div>
                    <span className="text-slate-400 text-xs shrink-0">{admissionReasonMenuOpen ? '▲' : '▼'}</span>
                  </button>

                  {admissionReasonMenuOpen && !readOnly && visitType === 'Inpatient' && admissionType && (
                    <div className="absolute left-0 right-0 mt-1 z-30 bg-white border border-slate-300 rounded-lg shadow-xl max-h-72 overflow-y-auto p-2 space-y-2">
                      {selectedAdmissionReasons.some(v => !ALL_ADMISSION_REASON_VALUES.has(v)) && (
                        <div className="border-b border-slate-100 pb-1.5">
                          <div className="px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">Saved Custom Reason(s)</div>
                          {selectedAdmissionReasons.filter(v => !ALL_ADMISSION_REASON_VALUES.has(v)).map(customVal => (
                            <label key={customVal} className="flex items-center gap-2 px-2 py-1.5 rounded hover:bg-teal-50/70 cursor-pointer text-xs text-slate-800">
                              <input
                                type="checkbox"
                                checked
                                onChange={() => toggleAdmissionReason(customVal)}
                                className="rounded border-slate-300 text-teal-600 focus:ring-teal-500"
                              />
                              <span>{customVal}</span>
                            </label>
                          ))}
                        </div>
                      )}

                      <div>
                        <div className="px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">Primary Reasons</div>
                        {ADMISSION_REASON_PRIMARY_OPTIONS.map(opt => (
                          <label key={opt.value} className="flex items-center gap-2 px-2 py-1.5 rounded hover:bg-teal-50/70 cursor-pointer text-xs text-slate-800">
                            <input
                              type="checkbox"
                              checked={selectedAdmissionReasons.includes(opt.value)}
                              onChange={() => toggleAdmissionReason(opt.value)}
                              className="rounded border-slate-300 text-teal-600 focus:ring-teal-500"
                            />
                            <span>{opt.label}</span>
                          </label>
                        ))}
                      </div>

                      <div className="border-t border-slate-100 pt-1.5">
                        <div className="px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">Other Clinical Indications</div>
                        {ADMISSION_REASON_OTHER_OPTIONS.map(opt => (
                          <label key={opt.value} className="flex items-center gap-2 px-2 py-1.5 rounded hover:bg-teal-50/70 cursor-pointer text-xs text-slate-800">
                            <input
                              type="checkbox"
                              checked={selectedAdmissionReasons.includes(opt.value)}
                              onChange={() => toggleAdmissionReason(opt.value)}
                              className="rounded border-slate-300 text-teal-600 focus:ring-teal-500"
                            />
                            <span>{opt.label}</span>
                          </label>
                        ))}
                      </div>

                      <div className="border-t border-slate-100 pt-1.5 px-2 flex items-center justify-between">
                        <button
                          type="button"
                          onClick={() => setAdmissionReason('')}
                          className="text-[11px] font-semibold text-slate-500 hover:text-rose-600 cursor-pointer"
                        >
                          Clear All
                        </button>
                        <button
                          type="button"
                          onClick={() => setAdmissionReasonMenuOpen(false)}
                          className="px-2.5 py-1 rounded bg-teal-600 text-white text-[11px] font-semibold hover:bg-teal-700 cursor-pointer"
                        >
                          Done
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mt-2">
                <div>
                  <NumberInput readOnly={readOnly || visitType !== 'Inpatient'}
                    id="daysHospitalized"
                    label="No. of days hospitalized"
                    value={daysHospitalized}
                    onChange={setDaysHospitalized}
                    placeholder="Number of days"
                    error={formErrors.daysHospitalized}
                  />
                  <span className="text-[10px] text-slate-400 block mt-1">
                    Note: Update LOS & date of discharge upon receiving info.
                  </span>
                </div>
              </div>
            </fieldset>
          </SectionCard>

          {/* 3. Initial Clinical Assessment Dashboard */}
          <SectionCard title="3. Initial Clinical Assessment">
            <div className="space-y-5">

              {/* Subsection: Previous Diagnosis */}
              <div className="bg-white p-4 border border-slate-200 rounded-xl">
                <TextInput readOnly={readOnly}
                  id="previousDiagnosis"
                  label="Previous Diagnosis"
                  value={previousDiagnosis}
                  onChange={setPreviousDiagnosis}
                  placeholder="Specify historical diagnostic parameters..."
                  error={formErrors.previousDiagnosis}
                />
              </div>

              {/* Subsection: Medical History Layout Panel */}
              <div className={`bg-white p-4 border rounded-xl space-y-3 ${formErrors.medicalHistory ? 'border-red-500 bg-red-50/20' : 'border-slate-200'}`} id="medicalHistoryBlock">
                <span className="form-subsection-heading">Medical History</span>
                {formErrors.medicalHistory && (
                  <span className="text-red-500 text-[10px] font-bold block mt-1">{formErrors.medicalHistory}</span>
                )}
                <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3 text-xs">
                  <label className="flex items-center gap-2 p-2 bg-white rounded-lg border border-slate-200 cursor-pointer">
                    <input disabled={readOnly} type="checkbox" checked={historyCabg === 'Yes'} onChange={(e) => setHistoryCabg(e.target.checked ? 'Yes' : 'No')} />
                    <span className="font-medium text-slate-700">CABG</span>
                  </label>
                  <label className="flex items-center gap-2 p-2 bg-white rounded-lg border border-slate-200 cursor-pointer">
                    <input disabled={readOnly} type="checkbox" checked={historyPtca === 'Yes'} onChange={(e) => setHistoryPtca(e.target.checked ? 'Yes' : 'No')} />
                    <span className="font-medium text-slate-700">PTCA</span>
                  </label>
                  <label className="flex items-center gap-2 p-2 bg-white rounded-lg border border-slate-200 cursor-pointer">
                    <input disabled={readOnly} type="checkbox" checked={historyStroke === 'Yes'} onChange={(e) => setHistoryStroke(e.target.checked ? 'Yes' : 'No')} />
                    <span className="font-medium text-slate-700">Stroke</span>
                  </label>
                  <label className="flex items-center gap-2 p-2 bg-white rounded-lg border border-slate-200 cursor-pointer">
                    <input disabled={readOnly} type="checkbox" checked={historyMajorBleed === 'Yes'} onChange={(e) => setHistoryMajorBleed(e.target.checked ? 'Yes' : 'No')} />
                    <span className="font-medium text-slate-700">Major Bleed</span>
                  </label>
                  <label className="flex items-center gap-2 p-2 bg-white rounded-lg border border-slate-200 cursor-pointer">
                    <input disabled={readOnly} type="checkbox" checked={historyThrombolysis === 'Yes'} onChange={(e) => setHistoryThrombolysis(e.target.checked ? 'Yes' : 'No')} />
                    <span className="font-medium text-slate-700">Thrombolysis</span>
                  </label>
                </div>

                <div className="p-3 bg-white rounded-lg border border-slate-200 grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div className="flex items-center h-full">
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        disabled={readOnly}
                        type="checkbox"
                        checked={historyPastMi === 'Yes'}
                        onChange={(e) => {
                          const isChecked = e.target.checked;
                          setHistoryPastMi(isChecked ? 'Yes' : 'No');
                          if (!isChecked) {
                            setPastMiYearsAgo('');
                            setPastMiLocation('');
                            setFormErrors((prev) => {
                              const next = { ...prev };
                              delete next.pastMiYearsAgo;
                              delete next.pastMiLocation;
                              return next;
                            });
                          }
                        }}
                      />
                      <span>Past MI</span>
                    </label>
                  </div>
                  <div className={`contents ${historyPastMi === 'Yes' ? '' : 'opacity-60'}`}>
                    <NumberInput
                      readOnly={readOnly}
                      disabled={historyPastMi !== 'Yes'}
                      id="pastMiYearsAgo"
                      label="No. of years ago"
                      value={pastMiYearsAgo}
                      onChange={handlePastMiYearsAgoChange}
                      placeholder="Years (< 125)"
                      maxLength={3}
                      error={formErrors.pastMiYearsAgo}
                    />
                    <TextInput readOnly={readOnly} disabled={historyPastMi !== 'Yes'} id="pastMiLocation" label="Location of MI" value={pastMiLocation} onChange={setPastMiLocation} placeholder="Anterior / Inferior etc." error={formErrors.pastMiLocation} />
                  </div>
                </div>
                <TextInput readOnly={readOnly} id="hf-history-other" label="Others (Specify separate medical histories)" value={historyOther} onChange={setHistoryOther} placeholder="E.g. Dyslipidemia, PVD" />
              </div>

              {/* Subsection: Recent Hospitalization logs */}
              <div className="bg-white p-4 border border-slate-200 rounded-xl space-y-3">
                <span className="form-subsection-heading">Recent Hospitalization(s)</span>
                <RadioGroup theme="hf" readOnly={readOnly}
                  id="previousHfHospitalization"
                  label="History of hospitalization for heart failure:"
                  name="hf-history-hosp"
                  value={previousHfHospitalization}
                  onChange={setPreviousHfHospitalization}
                  options={['Yes', 'No']}
                  columns={2}
                  error={formErrors.previousHfHospitalization}
                />
                <div className={`grid grid-cols-1 md:grid-cols-2 gap-4 ${previousHfHospitalization === 'Yes' ? '' : 'opacity-60'}`}>
                  <DateInput
                    readOnly={readOnly}
                    disabled={previousHfHospitalization !== 'Yes'}
                    id="recentHospitalizationDates"
                    label="Date"
                    value={recentHospitalizationDates}
                    onChange={(val) => {
                      setRecentHospitalizationDates(val);
                      if (formErrors.recentHospitalizationDates) {
                        setFormErrors(prev => {
                          const next = { ...prev };
                          delete next.recentHospitalizationDates;
                          return next;
                        });
                      }
                    }}
                    max={getLocalDateString()}
                    error={formErrors.recentHospitalizationDates}
                  />
                  <TextInput readOnly={readOnly} disabled={previousHfHospitalization !== 'Yes'} id="recentHospitalizationReasons" label="Reason(s)" value={recentHospitalizationReasons} onChange={setRecentHospitalizationReasons} placeholder="" error={formErrors.recentHospitalizationReasons} />
                </div>
              </div>

              {/* Subsection: VT/VF Risk Panel */}
              <div className="bg-white p-4 border border-slate-200 rounded-xl space-y-4">
                <span className="form-subsection-heading">VT/VF Risk Assessment</span>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">

                  <div className="space-y-3 bg-white p-3 rounded-lg border border-slate-200">
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input disabled={readOnly} type="checkbox" checked={documentedVtVf === 'Yes'} onChange={(e) => setDocumentedVtVf(e.target.checked ? 'Yes' : 'No')} />
                      <span>Documented episode of VT/VF</span>
                    </label>

                    <hr className="border-slate-100" />

                    <div className="space-y-2">
                      <label className="flex items-center gap-2 cursor-pointer">
                        <input disabled={readOnly} type="checkbox" checked={complaintsSyncope === 'Yes'} onChange={(e) => setComplaintsSyncope(e.target.checked ? 'Yes' : 'No')} />
                        <span>Complaints of Syncope / Pre-syncope</span>
                      </label>
                      <div className={`${complaintsSyncope === 'Yes' ? '' : 'opacity-60'}`}>
                        <TextInput readOnly={readOnly} disabled={complaintsSyncope !== 'Yes'} id="syncopeFrequency" label="Frequency of episodes" value={syncopeFrequency} onChange={setSyncopeFrequency} placeholder="" error={formErrors.syncopeFrequency} />
                      </div>
                    </div>
                  </div>

                  <div className="space-y-3 bg-white p-3 rounded-lg border border-slate-200">
                    <div className="space-y-2">
                      <label className="flex items-center gap-2 cursor-pointer">
                        <input disabled={readOnly} type="checkbox" checked={documentedPvcs === 'Yes'} onChange={(e) => setDocumentedPvcs(e.target.checked ? 'Yes' : 'No')} />
                        <span>Documented PVCs</span>
                      </label>
                      <div className={`${documentedPvcs === 'Yes' ? '' : 'opacity-60'}`}>
                        <div className="grid grid-cols-2 gap-2">
                          <NumberInput readOnly={readOnly} disabled={documentedPvcs !== 'Yes'} id="pvcCount" label="Number of PVCs" value={pvcCount} onChange={setPvcCount} error={formErrors.pvcCount} />
                          <TextInput readOnly={readOnly} disabled={documentedPvcs !== 'Yes'} id="pvcFrequency" label="Frequency / Pattern" value={pvcFrequency} onChange={setPvcFrequency} placeholder="E.g. Bigeminy" error={formErrors.pvcFrequency} />
                        </div>
                      </div>
                    </div>

                    <hr className="border-slate-100" />

                    <div className="space-y-2">
                      <label className="flex items-center gap-2 cursor-pointer">
                        <input disabled={readOnly} type="checkbox" checked={documentedNsvt === 'Yes'} onChange={(e) => setDocumentedNsvt(e.target.checked ? 'Yes' : 'No')} />
                        <span>Documented NSVT</span>
                      </label>
                      <div className={`${documentedNsvt === 'Yes' ? '' : 'opacity-60'}`}>
                        <TextInput readOnly={readOnly} disabled={documentedNsvt !== 'Yes'} id="nsvtFrequency" label="Frequency of episodes" value={nsvtFrequency} onChange={setNsvtFrequency} placeholder="Runs / duration" error={formErrors.nsvtFrequency} />
                      </div>
                    </div>
                  </div>

                </div>
              </div>

              {/* Subsection: Physical Vitals Panels */}
              <div className="bg-white p-4 border border-slate-200 rounded-xl space-y-4">
                <span className="form-subsection-heading">Vitals Metrics</span>

                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  <div>
                    <NumberInput readOnly={readOnly} id="vWeight" label="Weight (kg)" disabled={vUnableToWeigh === 'Yes'} value={vWeight} onChange={(val) => handleFieldChange('weight', val, setVWeight, setVWeightError)} error={formErrors.vWeight || vWeightError} warning={getVitalsWarning('weight', vWeight)} />
                    <label className="flex items-center gap-1.5 mt-1.5 cursor-pointer">
                      <input disabled={readOnly} type="checkbox" checked={vUnableToWeigh === 'Yes'} onChange={(e) => setVUnableToWeigh(e.target.checked ? 'Yes' : 'No')} />
                      <span>Unable to weigh (Measure at earliest opportunity)</span>
                    </label>
                    <div className={`mt-2 ${vUnableToWeigh === 'Yes' ? '' : 'opacity-60'}`}>
                      <TextInput readOnly={readOnly} disabled={vUnableToWeigh !== 'Yes'} id="vUnableToWeighReason" label="Specify Reason" value={vUnableToWeighReason} onChange={setVUnableToWeighReason} error={formErrors.vUnableToWeighReason} />
                    </div>
                  </div>
                  <div>
                    <NumberInput readOnly={readOnly} id="vHeight" label="Height (Cm)" value={vHeight} onChange={(val) => handleFieldChange('height', val, setVHeight, setVHeightError)} error={formErrors.vHeight || vHeightError} warning={getVitalsWarning('height', vHeight)} />
                  </div>
                  <div className="p-3 bg-white rounded-lg border border-slate-200 flex flex-col justify-center">
                    <span className="text-slate-400 font-semibold text-[10px] uppercase block">Calculated BMI</span>
                    <span className="text-slate-800 font-bold text-sm block mt-0.5">{vBmi ?? '—'}</span>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div>
                    <NumberInput readOnly={readOnly} id="vHr" label="Heart Rate (resting) (Bpm)" value={vHr} onChange={(val) => handleFieldChange('heartRate', val, setVHr, setVHrError)} error={formErrors.vHr || vHrError} warning={getVitalsWarning('heartRate', vHr)} />
                  </div>
                  <div className="md:col-span-2">
                    <label className="form-field-label mb-2">Regularity</label>
                    <div className="grid grid-cols-2 gap-4">
                      <label className={`flex items-center gap-2 cursor-pointer p-2 bg-white rounded-lg border ${formErrors.vHrRegular ? 'border-red-500' : 'border-slate-200'}`}>
                        <input disabled={readOnly} type="checkbox" checked={vHrRegular === 'Yes'} onChange={(e) => {
                          setVHrRegular(e.target.checked ? 'Yes' : 'No');
                          if (e.target.checked) setVHrIrregular('No');
                        }} />
                        <span>Regular</span>
                      </label>
                      <label className={`flex items-center gap-2 cursor-pointer p-2 bg-white rounded-lg border ${formErrors.vHrRegular ? 'border-red-500' : 'border-slate-200'}`}>
                        <input disabled={readOnly} type="checkbox" checked={vHrIrregular === 'Yes'} onChange={(e) => {
                          setVHrIrregular(e.target.checked ? 'Yes' : 'No');
                          if (e.target.checked) setVHrRegular('No');
                        }} />
                        <span>Irregular</span>
                      </label>
                    </div>
                    {formErrors.vHrRegular && (
                      <span className="text-red-500 text-[10px] font-bold block mt-1">{formErrors.vHrRegular}</span>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <NumberInput readOnly={readOnly} id="vRr" label="Respiratory Rate" value={vRr} onChange={setVRr} error={formErrors.vRr} warning={getVitalsWarning('rr', vRr)} />
                  <NumberInput readOnly={readOnly} id="vO2" label="O₂ Saturation (%)" value={vO2} onChange={(val) => handleFieldChange('o2Saturation', val, setVO2, setVO2Error)} error={formErrors.vO2 || vO2Error} warning={getVitalsWarning('o2', vO2)} />
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="p-3 bg-white rounded-lg border border-slate-200">
                    <label className="form-field-label mb-1">Blood Pressure: Sitting / Supine (mmHg)</label>
                    <div className="flex gap-2">
                      <NumberInput readOnly={readOnly} id="vBpSittingSystolic" value={vBpSittingSystolic} onChange={(val) => handleFieldChange('systolicBp', val, setVBpSittingSystolic, setVBpSittingSystolicError)} placeholder="Sys" error={formErrors.vBpSittingSystolic || vBpSittingSystolicError} warning={getVitalsWarning('sysBp', vBpSittingSystolic)} />
                      <span className="self-center text-slate-400">/</span>
                      <NumberInput readOnly={readOnly} id="vBpSittingDiastolic" value={vBpSittingDiastolic} onChange={(val) => handleFieldChange('diastolicBp', val, setVBpSittingDiastolic, setVBpSittingDiastolicError)} placeholder="Dia" error={formErrors.vBpSittingDiastolic || vBpSittingDiastolicError} warning={getVitalsWarning('diaBp', vBpSittingDiastolic)} />
                    </div>
                  </div>
                  <div className="p-3 bg-white rounded-lg border border-slate-200">
                    <label className="form-field-label mb-1">Blood Pressure: Standing (mmHg)</label>
                    <div className="flex gap-2">
                      <NumberInput readOnly={readOnly} id="vBpStandingSystolic" value={vBpStandingSystolic} onChange={setVBpStandingSystolic} placeholder="Sys" error={formErrors.vBpStandingSystolic} warning={getVitalsWarning('sysBp', vBpStandingSystolic)} />
                      <span className="self-center text-slate-400">/</span>
                      <NumberInput readOnly={readOnly} id="vBpStandingDiastolic" value={vBpStandingDiastolic} onChange={setVBpStandingDiastolic} placeholder="Dia" error={formErrors.vBpStandingDiastolic} warning={getVitalsWarning('diaBp', vBpStandingDiastolic)} />
                    </div>
                  </div>
                </div>

                <div className="space-y-2" id="mentalStatusBlock">
                  <label className="form-field-label">Mental Status</label>
                  <div className={`grid grid-cols-3 gap-3 text-xs p-1 rounded ${formErrors.mentalStatus ? 'border border-red-500 bg-red-50/20' : ''}`}>
                    <label className="flex items-center gap-2 p-2 bg-white rounded-lg border border-slate-200 cursor-pointer">
                      <input disabled={readOnly} type="checkbox" checked={vMentalAlert === 'Yes'} onChange={(e) => {
                        setVMentalAlert(e.target.checked ? 'Yes' : 'No');
                        if (e.target.checked) { setVMentalConfused('No'); setVMentalDrowsy('No'); }
                      }} />
                      <span>Alert / Oriented</span>
                    </label>
                    <label className="flex items-center gap-2 p-2 bg-white rounded-lg border border-slate-200 cursor-pointer">
                      <input disabled={readOnly} type="checkbox" checked={vMentalConfused === 'Yes'} onChange={(e) => {
                        setVMentalConfused(e.target.checked ? 'Yes' : 'No');
                        if (e.target.checked) { setVMentalAlert('No'); setVMentalDrowsy('No'); }
                      }} />
                      <span>Confused</span>
                    </label>
                    <label className="flex items-center gap-2 p-2 bg-white rounded-lg border border-slate-200 cursor-pointer">
                      <input disabled={readOnly} type="checkbox" checked={vMentalDrowsy === 'Yes'} onChange={(e) => {
                        setVMentalDrowsy(e.target.checked ? 'Yes' : 'No');
                        if (e.target.checked) { setVMentalAlert('No'); setVMentalConfused('No'); }
                      }} />
                      <span>Drowsy</span>
                    </label>
                  </div>
                  {formErrors.mentalStatus && (
                    <span className="text-red-500 text-[10px] font-bold block mt-1">{formErrors.mentalStatus}</span>
                  )}
                </div>
              </div>

              {/* Subsection: Present Symptoms Matrix */}
              <div className={`bg-white p-4 border rounded-xl space-y-3 ${formErrors.symptoms ? 'border-red-500 bg-red-50/20' : 'border-slate-200'}`} id="symptomsBlock">
                <span className="form-subsection-heading">Symptoms</span>
                {formErrors.symptoms && (
                  <span className="text-red-500 text-[10px] font-bold block mt-1">{formErrors.symptoms}</span>
                )}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-2 text-xs bg-white p-3 rounded-lg border border-slate-200">

                  <div className="flex items-center justify-between py-1 border-b border-slate-100">
                    <span className="form-field-label">Dyspnea at rest:</span>
                    <RadioGroup theme="hf" readOnly={readOnly} name="s-dar" value={symptomDyspneaAtRest} onChange={setSymptomDyspneaAtRest} options={['Yes', 'No']} columns={2} hideLabel />
                  </div>
                  <div className="flex items-center justify-between py-1 border-b border-slate-100">
                    <span className="form-field-label">Weight Loss:</span>
                    <RadioGroup theme="hf" readOnly={readOnly} name="s-wl" value={symptomWeightLoss} onChange={setSymptomWeightLoss} options={['Yes', 'No']} columns={2} hideLabel />
                  </div>

                  <div className="flex items-center justify-between py-1 border-b border-slate-100">
                    <span className="form-field-label">Dyspnea with exertion:</span>
                    <RadioGroup theme="hf" readOnly={readOnly} name="s-dwe" value={symptomDyspneaWithExertion} onChange={setSymptomDyspneaWithExertion} options={['Yes', 'No']} columns={2} hideLabel />
                  </div>
                  <div className="flex items-center justify-between py-1 border-b border-slate-100">
                    <span className="form-field-label">Syncopy:</span>
                    <RadioGroup theme="hf" readOnly={readOnly} name="s-sync" value={symptomSyncope} onChange={setSymptomSyncope} options={['Yes', 'No']} columns={2} hideLabel />
                  </div>

                  <div className="flex items-center justify-between py-1 border-b border-slate-100">
                    <span className="form-field-label">Fatigue:</span>
                    <RadioGroup theme="hf" readOnly={readOnly} name="s-fat" value={symptomFatigue} onChange={setSymptomFatigue} options={['Yes', 'No']} columns={2} hideLabel />
                  </div>
                  <div className="flex items-center justify-between py-1 border-b border-slate-100">
                    <span className="form-field-label">PND:</span>
                    <RadioGroup theme="hf" readOnly={readOnly} name="s-pnd" value={symptomPnd} onChange={setSymptomPnd} options={['Yes', 'No']} columns={2} hideLabel />
                  </div>

                  <div className="flex items-center justify-between py-1 border-b border-slate-100">
                    <span className="form-field-label">Orthopnea:</span>
                    <RadioGroup theme="hf" readOnly={readOnly} name="s-orth" value={symptomOrthopnea} onChange={setSymptomOrthopnea} options={['Yes', 'No']} columns={2} hideLabel />
                  </div>
                  <div className="flex items-center justify-between py-1 border-b border-slate-100">
                    <span className="form-field-label">Muscle Cramps:</span>
                    <RadioGroup theme="hf" readOnly={readOnly} name="s-mc" value={symptomMuscleCramps} onChange={setSymptomMuscleCramps} options={['Yes', 'No']} columns={2} hideLabel />
                  </div>

                  <div className="flex items-center justify-between py-1 border-b border-slate-100">
                    <span className="form-field-label">Loss of appetite/Bloating:</span>
                    <RadioGroup theme="hf" readOnly={readOnly} name="s-loa" value={symptomLossOfAppetite} onChange={setSymptomLossOfAppetite} options={['Yes', 'No']} columns={2} hideLabel />
                  </div>
                  <div className="flex items-center justify-between py-1 border-b border-slate-100">
                    <span className="form-field-label">Wheeze:</span>
                    <RadioGroup theme="hf" readOnly={readOnly} name="s-whz" value={symptomWheeze} onChange={setSymptomWheeze} options={['Yes', 'No']} columns={2} hideLabel />
                  </div>

                  <div className="flex items-center justify-between py-1 border-b border-slate-100">
                    <span className="form-field-label">Decreased exercise tolerance:</span>
                    <RadioGroup theme="hf" readOnly={readOnly} name="s-det" value={symptomDecreasedExercise} onChange={setSymptomDecreasedExercise} options={['Yes', 'No']} columns={2} hideLabel />
                  </div>
                  <div className="flex items-center justify-between py-1 border-b border-slate-100">
                    <span className="form-field-label">Giddiness:</span>
                    <RadioGroup theme="hf" readOnly={readOnly} name="s-gid" value={symptomGiddiness} onChange={setSymptomGiddiness} options={['Yes', 'No']} columns={2} hideLabel />
                  </div>

                  <div className="flex items-center justify-between py-1">
                    <span className="form-field-label">Weight Gain:</span>
                    <RadioGroup theme="hf" readOnly={readOnly} name="s-wg" value={symptomWeightGain} onChange={setSymptomWeightGain} options={['Yes', 'No']} columns={2} hideLabel />
                  </div>
                  <div className="flex flex-col justify-center py-1">
                    <div className="flex items-center justify-between">
                      <span className="form-field-label">Other:</span>
                      <RadioGroup theme="hf" readOnly={readOnly} name="s-oth" value={symptomOther} onChange={setSymptomOther} options={['Yes', 'No']} columns={2} hideLabel />
                    </div>
                    <div className={`mt-1 ${symptomOther === 'Yes' ? '' : 'opacity-60'}`}>
                      <TextInput readOnly={readOnly} disabled={symptomOther !== 'Yes'} id="hf-sym-oth-det" value={symptomOtherDetails} onChange={setSymptomOtherDetails} placeholder="Specify other symptom details" />
                    </div>
                  </div>

                </div>
              </div>

              {/* Subsection: Clinical Signs of Volume Overload */}
              <div className={`bg-white p-4 border rounded-xl space-y-3 ${formErrors.clinicalSigns ? 'border-red-500 bg-red-50/20' : 'border-slate-200'}`} id="clinicalSignsBlock">
                <span className="form-subsection-heading">Clinical Signs of Volume Overload</span>
                {formErrors.clinicalSigns && (
                  <span className="text-red-500 text-[10px] font-bold block mt-1">{formErrors.clinicalSigns}</span>
                )}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-2 text-xs bg-white p-3 rounded-lg border border-slate-200">

                  <div className="flex items-center justify-between py-1 border-b border-slate-100">
                    <span className="form-field-label">Peripheral edema:</span>
                    <RadioGroup theme="hf" readOnly={readOnly} name="sg-pe" value={signPeripheralEdema} onChange={setSignPeripheralEdema} options={['Yes', 'No']} columns={2} hideLabel />
                  </div>
                  <div className="flex items-center justify-between py-1 border-b border-slate-100">
                    <span className="form-field-label">Ascites:</span>
                    <RadioGroup theme="hf" readOnly={readOnly} name="sg-asc" value={signAscites} onChange={setSignAscites} options={['Yes', 'No']} columns={2} hideLabel />
                  </div>

                  <div className="flex items-center justify-between py-1 border-b border-slate-100">
                    <span className="form-field-label">Rales:</span>
                    <RadioGroup theme="hf" readOnly={readOnly} name="sg-ral" value={signRales} onChange={setSignRales} options={['Yes', 'No']} columns={2} hideLabel />
                  </div>
                  <div className="flex items-center justify-between py-1 border-b border-slate-100">
                    <span className="form-field-label">Jugular venous pressure:</span>
                    <RadioGroup theme="hf" readOnly={readOnly} name="sg-jvp" value={signJvp} onChange={setSignJvp} options={['Yes', 'No']} columns={2} hideLabel />
                  </div>

                  <div className="flex items-center justify-between py-1">
                    <span className="form-field-label">Hepatomegaly:</span>
                    <RadioGroup theme="hf" readOnly={readOnly} name="sg-hep" value={signHepatomegaly} onChange={setSignHepatomegaly} options={['Yes', 'No']} columns={2} hideLabel />
                  </div>
                  <div className="flex flex-col justify-center py-1">
                    <div className="flex items-center justify-between">
                      <span className="form-field-label">Other:</span>
                      <RadioGroup theme="hf" readOnly={readOnly} name="sg-oth" value={signClinicalOther} onChange={setSignClinicalOther} options={['Yes', 'No']} columns={2} hideLabel />
                    </div>
                    <div className={`mt-1 ${signClinicalOther === 'Yes' ? '' : 'opacity-60'}`}>
                      <TextInput readOnly={readOnly} disabled={signClinicalOther !== 'Yes'} id="hf-sign-oth-det" value={signClinicalOtherDetails} onChange={setSignClinicalOtherDetails} placeholder="Specify other signs" error={formErrors.signClinicalOther} />
                    </div>
                  </div>

                </div>
              </div>
            </div>
          </SectionCard>

          {/* 4. Final Clinical Assessment */}
          <SectionCard title="4. Final Clinical Assessment">
            <div className="space-y-4 border border-slate-200 rounded-lg overflow-hidden bg-white text-xs">

              {/* Type of Heart Failure Row */}
              <div className="p-3 bg-slate-50 border-b border-slate-200">
                <RadioGroup theme="hf" readOnly={readOnly}
                  id="hfType"
                  label="Type of Heart Failure"
                  name="hf-type"
                  value={hfType}
                  onChange={setHfType}
                  columns={2}
                  options={['HFrEF (HF with reduced EF)', 'HFpEF (HF with preserved EF)']}
                  error={formErrors.hfType}
                />
              </div>

              {/* HF Etiology Full Width Section */}
              <div className={`border-b border-slate-200 bg-white ${formErrors.hfEtiology ? 'border border-red-500 bg-red-50/20' : ''}`} id="hfEtiologyBlock">
                <div className="px-3 py-1.5 bg-slate-100 font-bold text-slate-700 text-xs border-b border-slate-200 uppercase tracking-wider flex justify-between items-center">
                  <span>HF Etiology</span>
                  {formErrors.hfEtiology && (
                    <span className="text-red-500 text-[10px] font-bold normal-case">{formErrors.hfEtiology}</span>
                  )}
                </div>
                <div className="p-3 space-y-3">
                  <div>
                    <CheckboxGroup theme="hf" readOnly={readOnly} id="hfEtiologyCv" label="Cardiovascular" options={HF_ETIOLOGY_CV} values={hfEtiologyCv} onChange={setHfEtiologyCv} columns={3} />
                  </div>
                  <div className="space-y-3 pt-3">
                    {/* Non-cardiac Row */}
                    <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-center py-2.5 border-t border-slate-100">
                      <div className="lg:col-span-3 font-bold text-slate-700 uppercase tracking-wider text-[11px]">
                        Non-cardiac
                      </div>
                      <div className="lg:col-span-9 flex flex-wrap gap-x-6 gap-y-2">
                        {HF_ETIOLOGY_NON_CV.map((opt) => (
                          <label key={opt} className="flex items-center gap-1.5 cursor-pointer">
                            <input
                              disabled={readOnly}
                              type="checkbox"
                              checked={hfEtiologyNonCv.includes(opt)}
                              onChange={() => {
                                const updated = hfEtiologyNonCv.includes(opt)
                                  ? hfEtiologyNonCv.filter(x => x !== opt)
                                  : [...hfEtiologyNonCv, opt];
                                setHfEtiologyNonCv(updated);
                              }}
                              className="w-4 h-4 text-teal-600 bg-white border-slate-300 focus:ring-2 focus:ring-teal-600 cursor-pointer accent-teal-600"
                            />
                            <span>{opt}</span>
                          </label>
                        ))}
                      </div>
                    </div>

                    <hr className="border-slate-100" />

                    {/* Pulmonary Row */}
                    <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-center py-2.5">
                      <div className="lg:col-span-3 font-bold text-slate-700 uppercase tracking-wider text-[11px]">
                        Pulmonary
                      </div>
                      <div className="lg:col-span-9 flex flex-wrap gap-x-6 gap-y-2">
                        {HF_ETIOLOGY_PULM.map((opt) => (
                          <label key={opt} className="flex items-center gap-1.5 cursor-pointer">
                            <input
                              disabled={readOnly}
                              type="checkbox"
                              checked={hfEtiologyPulm.includes(opt)}
                              onChange={() => {
                                const updated = hfEtiologyPulm.includes(opt)
                                  ? hfEtiologyPulm.filter(x => x !== opt)
                                  : [...hfEtiologyPulm, opt];
                                setHfEtiologyPulm(updated);
                              }}
                              className="w-4 h-4 text-teal-600 bg-white border-slate-300 focus:ring-2 focus:ring-teal-600 cursor-pointer accent-teal-600"
                            />
                            <span>{opt}</span>
                          </label>
                        ))}
                      </div>
                    </div>
                  </div>

                  <hr className="border-slate-100" />

                  {/* Others Row */}
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-start py-2.5">
                    <div className="lg:col-span-3 font-bold text-slate-700 uppercase tracking-wider text-[11px]">Others</div>
                    <div className="lg:col-span-9 space-y-1.5">
                      <label className="flex items-center gap-1.5 cursor-pointer">
                        <input
                          disabled={readOnly}
                          type="checkbox"
                          checked={etiologyOther === 'Yes'}
                          onChange={(e) => {
                            const checked = e.target.checked;
                            setEtiologyOther(checked ? 'Yes' : 'No');
                            if (!checked) setEtiologyOtherDetails('');
                          }}
                          className="rounded border-slate-300 text-teal-600 focus:ring-teal-500 w-3.5 h-3.5 cursor-pointer accent-teal-600"
                        />
                        <span>Others</span>
                      </label>
                      {etiologyOther === 'Yes' && (
                        <>
                          <input
                            disabled={readOnly}
                            type="text"
                            value={etiologyOtherDetails ?? ''}
                            onChange={(e) => setEtiologyOtherDetails(e.target.value)}
                            className={`w-full border rounded p-1.5 text-xs bg-white text-slate-800 font-medium focus:border-teal-600 focus:ring-teal-600 focus:outline-none max-w-md block ${formErrors.etiologyOther ? 'border-red-500 bg-red-50' : 'border-slate-300'
                              }`}
                            placeholder="Specify other etiology..."
                          />
                          {formErrors.etiologyOther && (
                            <span className="text-red-500 text-[10px] font-bold block mt-1">{formErrors.etiologyOther}</span>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Comorbidities & Risk Factors Full Width Section */}
            <div className="border-b border-slate-200 bg-white">
              <div className="px-3 py-1.5 bg-slate-100 font-bold text-slate-700 text-xs border-b border-slate-200 uppercase tracking-wider">
                Comorbidities & Risk Factors
              </div>
              <div className="p-3 space-y-3">
                <div>
                  <FormField label="Comorbidities" id="comorbidities" error={formErrors.comorbidities}>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                      {COMORBIDITIES_OPTIONS.map((opt) => (
                        <label key={opt} className={`flex items-center gap-2 p-2.5 bg-white border ${formErrors.comorbidities ? 'border-red-500' : 'border-slate-200'} rounded-lg ${readOnly ? 'pointer-events-none' : 'cursor-pointer hover:border-slate-300'} form-option-label transition-colors`}>
                          <input
                            type="checkbox"
                            checked={comorbidities.includes(opt)}
                            onChange={() => {
                              const updated = comorbidities.includes(opt) ? comorbidities.filter(x => x !== opt) : [...comorbidities, opt];
                              setComorbidities(updated);
                            }}
                            className="shrink-0 accent-teal-600"
                            disabled={readOnly}
                          />
                          <span className="text-xs text-slate-800 font-medium">{opt}</span>
                        </label>
                      ))}
                      <div className="flex flex-col gap-1.5">
                        <label className={`flex items-center gap-2 p-2.5 bg-white border border-slate-200 rounded-lg ${readOnly ? 'pointer-events-none' : 'cursor-pointer hover:border-slate-300'} form-option-label transition-colors`}>
                          <input
                            disabled={readOnly}
                            type="checkbox"
                            checked={hasOtherComorbidity}
                            onChange={(e) => {
                              const checked = e.target.checked;
                              setHasOtherComorbidity(checked);
                              if (!checked) setOtherComorbidity('');
                            }}
                            className="shrink-0 w-4 h-4 text-teal-600 bg-white border-slate-300 focus:ring-2 focus:ring-teal-600 cursor-pointer accent-teal-600"
                          />
                          <span className="text-xs text-slate-800 font-medium">Others</span>
                        </label>
                        {hasOtherComorbidity && (
                          <input
                            disabled={readOnly}
                            type="text"
                            placeholder="Specify other comorbidity..."
                            value={otherComorbidity ?? ''}
                            onChange={(e) => setOtherComorbidity(e.target.value)}
                            className="w-full border border-slate-300 rounded p-1.5 text-xs bg-white text-slate-800 focus:border-teal-600 focus:ring-teal-600 focus:outline-none"
                          />
                        )}
                      </div>
                    </div>
                  </FormField>
                </div>

                <div className="pt-3 border-t border-slate-100">
                  <FormField label="Risk Factors">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {RISK_FACTOR_OPTIONS.map((opt) => (
                        <label key={opt} className={`flex items-center gap-2 p-2.5 bg-white border border-slate-200 rounded-lg ${readOnly ? 'pointer-events-none' : 'cursor-pointer hover:border-slate-300'} form-option-label transition-colors`}>
                          <input
                            type="checkbox"
                            checked={riskFactors.includes(opt)}
                            onChange={() => {
                              const updated = riskFactors.includes(opt) ? riskFactors.filter(x => x !== opt) : [...riskFactors, opt];
                              setRiskFactors(updated);
                            }}
                            className="shrink-0 accent-teal-600"
                            disabled={readOnly}
                          />
                          <span className="text-xs text-slate-800 font-medium">{opt}</span>
                        </label>
                      ))}
                      <div className="flex flex-col gap-1.5">
                        <label className={`flex items-center gap-2 p-2.5 bg-white border border-slate-200 rounded-lg ${readOnly ? 'pointer-events-none' : 'cursor-pointer hover:border-slate-300'} form-option-label transition-colors`}>
                          <input
                            disabled={readOnly}
                            type="checkbox"
                            checked={hasOtherRiskFactor}
                            onChange={(e) => {
                              const checked = e.target.checked;
                              setHasOtherRiskFactor(checked);
                              if (!checked) setOtherRiskFactor('');
                            }}
                            className="shrink-0 w-4 h-4 text-teal-600 bg-white border-slate-300 focus:ring-2 focus:ring-teal-600 cursor-pointer accent-teal-600"
                          />
                          <span className="text-xs text-slate-800 font-medium">Others</span>
                        </label>
                        {hasOtherRiskFactor && (
                          <input
                            disabled={readOnly}
                            type="text"
                            placeholder="Specify other risk factor..."
                            value={otherRiskFactor ?? ''}
                            onChange={(e) => setOtherRiskFactor(e.target.value)}
                            className="w-full border border-slate-300 rounded p-1.5 text-xs bg-white text-slate-800 focus:border-teal-600 focus:ring-teal-600 focus:outline-none"
                          />
                        )}
                      </div>
                    </div>
                  </FormField>
                </div>
              </div>
            </div>

            {/* Stage, Functional Status, and AF Rows */}
            <div className="p-3 border-b border-slate-200 grid grid-cols-1 gap-3">
              <RadioGroup theme="hf" readOnly={readOnly} id="hfStage" label="Stage of HF" name="hf-stage" value={hfStage} onChange={setHfStage} columns={4} options={['Stage A', 'Stage B', 'Stage C', 'Stage D']} error={formErrors.hfStage} />
              <hr className="border-slate-100" />
              <RadioGroup theme="hf" readOnly={readOnly} id="hfNyha" label="Functional Status" name="hf-nyha" value={hfNyha} onChange={setHfNyha} columns={4} options={['NYHA Class I', 'NYHA Class II', 'NYHA Class III', 'NYHA Class IV']} />
              <hr className="border-slate-100" />
              <RadioGroup theme="hf" readOnly={readOnly} label="AF Status" name="hf-af" value={hfAf} onChange={setHfAf} columns={4} options={['Permanent', 'Paroxysmal', 'Persistent', 'NSR']} />
            </div>

            {/* Major Adverse Cardiac Events (MACE) Full Width Layout */}
            <div className={`border rounded-lg overflow-hidden bg-white ${formErrors.mace ? 'border-red-500 bg-red-50/20' : 'border-slate-200'}`} id="maceBlock">
              <div className="px-3 py-1.5 bg-slate-100 font-bold text-slate-700 text-xs border-b border-slate-200 uppercase tracking-wider">
                Major Adverse Cardiac Events (MACE)
              </div>
              {formErrors.mace && (
                <div className="p-2.5 bg-red-50 text-red-700 font-bold text-xs border-b border-red-200">
                  {formErrors.mace}
                </div>
              )}
              <div className="p-3 grid grid-cols-1 sm:grid-cols-3 gap-3">
                {/* Col 1 */}
                <div className="space-y-3">
                  <div className="space-y-1">
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <input disabled={readOnly} type="checkbox" checked={maceHospitalization === 'Yes'} onChange={(e) => {
                        const val = e.target.checked ? 'Yes' : 'No';
                        setMaceHospitalization(val);
                        if (val === 'No') setHospNote('');
                        if (val === 'Yes') setMaceNone('No');
                      }} className="w-4 h-4 text-teal-600 bg-white border-slate-300 focus:ring-2 focus:ring-teal-600 cursor-pointer accent-teal-600" />
                      <span className="text-xs font-semibold text-slate-700">Hospitalization</span>
                    </label>
                    <input disabled={readOnly || maceHospitalization !== 'Yes'} type="text" value={hospNote ?? ''} onChange={(e) => setHospNote(e.target.value)} placeholder="Hospitalization note..." className="w-full border border-slate-300 rounded p-1 text-[11px] disabled:bg-slate-100 disabled:text-slate-400" />
                  </div>

                  <div className="space-y-1">
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <input disabled={readOnly} type="checkbox" checked={maceStroke === 'Yes'} onChange={(e) => {
                        const val = e.target.checked ? 'Yes' : 'No';
                        setMaceStroke(val);
                        if (val === 'No') setStrokeNote('');
                        if (val === 'Yes') setMaceNone('No');
                      }} className="w-4 h-4 text-teal-600 bg-white border-slate-300 focus:ring-2 focus:ring-teal-600 cursor-pointer accent-teal-600" />
                      <span className="text-xs font-semibold text-slate-700">Stroke</span>
                    </label>
                    <input disabled={readOnly || maceStroke !== 'Yes'} type="text" value={strokeNote ?? ''} onChange={(e) => setStrokeNote(e.target.value)} placeholder="Stroke note..." className="w-full border border-slate-300 rounded p-1 text-[11px] disabled:bg-slate-100 disabled:text-slate-400" />
                  </div>

                  <div className="space-y-1">
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <input disabled={readOnly} type="checkbox" checked={maceMajorBleed === 'Yes'} onChange={(e) => {
                        const val = e.target.checked ? 'Yes' : 'No';
                        setMaceMajorBleed(val);
                        if (val === 'No') setBleedNote('');
                        if (val === 'Yes') setMaceNone('No');
                      }} className="w-4 h-4 text-teal-600 bg-white border-slate-300 focus:ring-2 focus:ring-teal-600 cursor-pointer accent-teal-600" />
                      <span className="text-xs font-semibold text-slate-700">Major Bleed</span>
                    </label>
                    <input disabled={readOnly || maceMajorBleed !== 'Yes'} type="text" value={bleedNote ?? ''} onChange={(e) => setBleedNote(e.target.value)} placeholder="Bleed note..." className="w-full border border-slate-300 rounded p-1 text-[11px] disabled:bg-slate-100 disabled:text-slate-400" />
                  </div>

                  <div className="space-y-1">
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <input disabled={readOnly} type="checkbox" checked={maceSevereArrhythmia === 'Yes'} onChange={(e) => {
                        const val = e.target.checked ? 'Yes' : 'No';
                        setMaceSevereArrhythmia(val);
                        if (val === 'No') setArrhythmiaNote('');
                        if (val === 'Yes') setMaceNone('No');
                      }} className="w-4 h-4 text-teal-600 bg-white border-slate-300 focus:ring-2 focus:ring-teal-600 cursor-pointer accent-teal-600" />
                      <span className="text-xs font-semibold text-slate-700">Severe Arrhythmia</span>
                    </label>
                    <input disabled={readOnly || maceSevereArrhythmia !== 'Yes'} type="text" value={arrhythmiaNote ?? ''} onChange={(e) => setArrhythmiaNote(e.target.value)} placeholder="Arrhythmia note..." className="w-full border border-slate-300 rounded p-1 text-[11px] disabled:bg-slate-100 disabled:text-slate-400" />
                  </div>
                </div>

                {/* Col 2 */}
                <div className="space-y-3">
                  <div className="space-y-1">
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <input disabled={readOnly} type="checkbox" checked={maceProcedures === 'Yes'} onChange={(e) => {
                        const val = e.target.checked ? 'Yes' : 'No';
                        setMaceProcedures(val);
                        if (val === 'No') setProcedureNote('');
                        if (val === 'Yes') setMaceNone('No');
                      }} className="w-4 h-4 text-teal-600 bg-white border-slate-300 focus:ring-2 focus:ring-teal-600 cursor-pointer accent-teal-600" />
                      <span className="text-xs font-semibold text-slate-700">Major Procedures</span>
                    </label>
                    <input disabled={readOnly || maceProcedures !== 'Yes'} type="text" value={procedureNote ?? ''} onChange={(e) => setProcedureNote(e.target.value)} placeholder="Procedure note..." className="w-full border border-slate-300 rounded p-1 text-[11px] disabled:bg-slate-100 disabled:text-slate-400" />
                  </div>

                  <div className="space-y-1.5">
                    <label className="flex items-center gap-1.5 cursor-pointer text-teal-600">
                      <input disabled={readOnly} type="checkbox" checked={maceOther === 'Yes'} onChange={(e) => {
                        const val = e.target.checked ? 'Yes' : 'No';
                        setMaceOther(val);
                        if (val === 'No') { setOtherNote(''); setMaceOtherDetails(''); }
                        if (val === 'Yes') setMaceNone('No');
                      }} className="w-4 h-4 text-teal-600 bg-white border-slate-300 focus:ring-2 focus:ring-teal-600 cursor-pointer accent-teal-600" />
                      <span className="text-xs font-bold">Other</span>
                    </label>
                    <div>
                      <span className="text-[10px] text-slate-500 block font-medium">Details :</span>
                      <input disabled={readOnly || maceOther !== 'Yes'} type="text" value={maceOtherDetails ?? ''} onChange={(e) => setMaceOtherDetails(e.target.value)} placeholder="Specify details..." className="w-full border border-slate-300 rounded p-1 text-[11px] disabled:bg-slate-100 disabled:text-slate-400" />
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-500 block font-medium">Notes :</span>
                      <input disabled={readOnly || maceOther !== 'Yes'} type="text" value={otherNote ?? ''} onChange={(e) => setOtherNote(e.target.value)} placeholder="Other note..." className="w-full border border-slate-300 rounded p-1 text-[11px] disabled:bg-slate-100 disabled:text-slate-400" />
                    </div>
                  </div>

                  <div className="space-y-1.5 pt-2 border-t border-slate-100">
                    <label className="flex items-center gap-1.5 cursor-pointer text-teal-700">
                      <input disabled={readOnly} type="checkbox" checked={maceNone === 'Yes'} onChange={(e) => {
                        const val = e.target.checked ? 'Yes' : 'No';
                        setMaceNone(val);
                        if (val === 'Yes') {
                          setMaceHospitalization('No');
                          setMaceStroke('No');
                          setMaceProcedures('No');
                          setMaceMajorBleed('No');
                          setMaceSevereArrhythmia('No');
                          setMaceOther('No');
                          setMaceDeath('No');
                          setHospNote('');
                          setStrokeNote('');
                          setProcedureNote('');
                          setBleedNote('');
                          setArrhythmiaNote('');
                          setOtherNote('');
                          setMaceOtherDetails('');
                          setMaceDeathDate('');
                          setMaceDeathLocation('');
                          setMaceDeathReason('');
                          setDeathNote('');
                        }
                      }} className="w-4 h-4 text-teal-600 bg-white border-slate-300 focus:ring-2 focus:ring-teal-600 cursor-pointer accent-teal-600" />
                      <span className="text-xs font-bold uppercase text-teal-700">No MACE Events</span>
                    </label>
                  </div>
                </div>

                {/* Col 3: Death Context */}
                <div className="space-y-2 bg-white p-2.5 rounded-lg border border-slate-200">
                  <label className="flex items-center gap-1.5 cursor-pointer text-red-700">
                    <input disabled={readOnly} type="checkbox" checked={maceDeath === 'Yes'} onChange={(e) => {
                      const val = e.target.checked ? 'Yes' : 'No';
                      setMaceDeath(val);
                      if (val === 'No') { setDeathNote(''); setMaceDeathReason(''); setMaceDeathDate(''); setMaceDeathLocation(''); }
                      if (val === 'Yes') setMaceNone('No');
                    }} className="accent-red-600 cursor-pointer" />
                    <span>Death</span>
                  </label>
                  <div className={`space-y-1.5 mt-1 ${maceDeath === 'Yes' ? '' : 'opacity-60'}`}>
                    <div>
                      <span className="text-[10px] text-slate-500 block">Date:</span>
                      {renderInlineDate(maceDeathDate, setMaceDeathDate, "w-full border border-slate-300 rounded p-0.5 text-xs bg-white", formErrors.maceDeathDate, getLocalDateString())}
                      {formErrors.maceDeathDate && (
                        <p className="text-rose-600 text-[11px] mt-0.5 font-medium">{formErrors.maceDeathDate}</p>
                      )}
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-500 block">Location:</span>
                      <div className="flex gap-2">
                        {['Home', 'Hospital'].map(loc => (
                          <label
                            key={loc}
                            onClick={(e) => {
                              if (readOnly) return;
                              e.preventDefault();
                              setMaceDeathLocation(maceDeathLocation === loc ? '' : loc);
                            }}
                            className="flex items-center gap-1 cursor-pointer"
                          >
                            <input
                              disabled={readOnly}
                              readOnly
                              type="radio"
                              name="d-loc"
                              checked={maceDeathLocation === loc}
                              className="pointer-events-none"
                            />
                            {loc}
                          </label>
                        ))}
                      </div>
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-500 block font-medium">Reason :</span>
                      <input disabled={readOnly || maceDeath !== 'Yes'} type="text" value={maceDeathReason ?? ''} onChange={(e) => setMaceDeathReason(e.target.value)} className="border border-slate-300 rounded-md px-3 py-1.5 text-xs focus:ring-2 focus:ring-teal-600 focus:border-teal-600' outline-none bg-white text-slate-800 placeholder:text-slate-400 w-full p-0.5 disabled:bg-slate-100 disabled:text-slate-400" placeholder="Cause of death" />
                    </div>
                    <div>
                      <span className="text-[10px] text-slate-500 block font-medium">Note :</span>
                      <input disabled={readOnly || maceDeath !== 'Yes'} type="text" value={deathNote ?? ''} onChange={(e) => setDeathNote(e.target.value)} className="border border-slate-300 rounded-md px-3 py-1.5 text-xs focus:ring-2 focus:ring-teal-600 focus:border-teal-600' outline-none bg-white text-slate-800 placeholder:text-slate-400 w-full p-0.5 disabled:bg-slate-100 disabled:text-slate-400" placeholder="Death note / observations" />
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <div className="mt-4">
              <TextArea readOnly={readOnly} id="hf-final-notes" label="Final Clinical Notes / Summary" value={finalClinicalNotes} onChange={setFinalClinicalNotes} placeholder="Document final assessment, response to therapy and discharge summary." rows={3} />
            </div>
          </SectionCard>

          {/* 5. Investigations */}
          <SectionCard title="5. Investigations">
            <div className="border border-slate-300 rounded-lg overflow-hidden text-xs bg-white space-y-0.5">



              {/* ECG Block */}
              <div className="border-b border-slate-300 bg-white" id="ecgBlock">
                <div className="px-3 py-1.5 bg-slate-100 font-bold border-b border-slate-300 text-slate-700 text-xs uppercase tracking-wider">
                  ECG (Electrocardiogram)
                </div>
                <div className="p-3 space-y-3">
                  <div className="flex flex-wrap gap-4 border-b border-slate-100 pb-2">
                    <div className="flex items-center gap-1">
                      <span className="font-semibold text-slate-600">Date of test:</span>
                      {renderInlineDate(ecgDate, setEcgDate, "border-b border-slate-300 p-0 focus:ring-0 text-xs bg-transparent", formErrors.ecgDate)}
                    </div>
                    {(() => {
                      const qrsCls = getClassification('qrs', ecgQrsDuration);
                      return (
                        <div className="flex flex-col gap-1" id="ecgQrsDurationBlock">
                          <div className="flex items-center gap-1.5">
                            <span className="font-semibold text-slate-600">QRS duration:</span>
                            <input disabled={readOnly}
                              type="text"
                              value={ecgQrsDuration ?? ''}
                              onChange={(e) => handleNumericChange(setEcgQrsDuration, e.target.value)}
                              className={`border rounded-md px-3 py-1.5 text-xs focus:ring-teal-600 focus:border-teal-600 focus:outline-none bg-white text-slate-800 placeholder:text-slate-400 w-24 ${formErrors.ecgQrsDuration ? 'bg-red-50 text-red-900 border-red-500 focus:ring-red-500 font-bold' : 'border-slate-300'}`}
                            />
                            <span className="text-slate-500 text-xs ml-1 font-medium">ms</span>
                            {qrsCls.status && (
                              <span className={`text-[10px] px-1.5 py-0.5 rounded font-bold ${qrsCls.status === 'normal' ? 'bg-emerald-100 text-emerald-800' :
                                qrsCls.status === 'borderline' ? 'bg-amber-100 text-amber-800' :
                                  'bg-rose-100 text-rose-800'
                                }`}>{qrsCls.message}</span>
                            )}
                          </div>
                          {formErrors.ecgQrsDuration && (
                            <span className="text-red-500 text-[10px] font-bold mt-0.5 block">{formErrors.ecgQrsDuration}</span>
                          )}
                        </div>
                      );
                    })()}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className={`border rounded p-2 bg-white ${formErrors.ecgRhythm ? 'border-red-500' : 'border-slate-200'}`} id="ecgRhythm">
                      <span className="block font-bold mb-1 text-slate-700">Rhythm</span>
                      {['Sinus', 'AF'].map(r => (
                        <label
                          key={r}
                          onClick={(e) => {
                            if (readOnly) return;
                            e.preventDefault();
                            if (ecgRhythm === r) {
                              setEcgRhythm('');
                            } else {
                              setEcgRhythm(r);
                              setEcgRhythmOther('');
                            }
                          }}
                          className="flex items-center gap-1.5 mt-0.5 cursor-pointer"
                        >
                          <input
                            disabled={readOnly}
                            readOnly
                            type="radio"
                            name="ecg_rhy"
                            checked={ecgRhythm === r}
                            className="pointer-events-none"
                          />
                          {r}
                        </label>
                      ))}
                      <label
                        onClick={(e) => {
                          if (readOnly) return;
                          e.preventDefault();
                          if (ecgRhythm === 'Other') {
                            setEcgRhythm('');
                            setEcgRhythmOther('');
                          } else {
                            setEcgRhythm('Other');
                          }
                        }}
                        className="mt-1 flex items-center gap-1.5 cursor-pointer"
                      >
                        <input
                          disabled={readOnly}
                          readOnly
                          type="radio"
                          name="ecg_rhy"
                          checked={ecgRhythm === 'Other'}
                          className="rounded-full border-slate-300 text-teal-600 focus:ring-teal-500 cursor-pointer pointer-events-none"
                        />
                        <span className="text-slate-700">Other</span>
                      </label>
                      {ecgRhythm === 'Other' && (
                        <input
                          disabled={readOnly}
                          type="text"
                          value={ecgRhythmOther ?? ''}
                          onChange={(e) => setEcgRhythmOther(e.target.value)}
                          placeholder="Specify other rhythm..."
                          className={`border rounded p-1 text-xs w-full focus:border-teal-600 focus:ring-teal-600 focus:outline-none mt-1 ${formErrors.ecgRhythmOther ? 'border-red-500 text-red-700 bg-red-50' : 'border-slate-300'}`}
                        />
                      )}
                      {formErrors.ecgRhythm && (
                        <span className="text-red-500 text-[10px] font-bold block mt-1">{formErrors.ecgRhythm}</span>
                      )}
                    </div>

                    <div className="border border-slate-200 rounded p-2 bg-white">
                      <span className="block font-bold mb-1 text-slate-700">AV Conduction</span>
                      {['Normal', '1st degree AV block', '2nd degree AV block', '3rd degree AV block'].map(av => (
                        <label
                          key={av}
                          onClick={(e) => {
                            if (readOnly) return;
                            e.preventDefault();
                            setEcgAvConduction(ecgAvConduction === av ? '' : av);
                          }}
                          className="flex items-center gap-1.5 mt-0.5 cursor-pointer"
                        >
                          <input
                            disabled={readOnly}
                            readOnly
                            type="radio"
                            name="ecg_av"
                            checked={ecgAvConduction === av}
                            className="pointer-events-none"
                          />
                          {av}
                        </label>
                      ))}
                    </div>

                    <div className="border border-slate-200 rounded p-2 bg-white">
                      <span className="block font-bold mb-1 text-slate-700">Q Waves</span>
                      <label
                        onClick={(e) => {
                          if (readOnly) return;
                          e.preventDefault();
                          setEcgQWaves(ecgQWaves === 'Yes' ? '' : 'Yes');
                        }}
                        className="flex items-center gap-1.5 cursor-pointer"
                      >
                        <input
                          disabled={readOnly}
                          readOnly
                          type="radio"
                          name="ecg_qw"
                          checked={ecgQWaves === 'Yes'}
                          className="pointer-events-none"
                        />
                        Yes
                      </label>
                      {ecgQWaves === 'Yes' && (
                        <div className="pl-4 flex items-center gap-1 mt-0.5">
                          <span className="text-[10px] text-slate-500">• Leads:</span>
                          <input disabled={readOnly} type="text" value={ecgQWavesLeads ?? ''} onChange={(e) => setEcgQWavesLeads(e.target.value)} className="border border-slate-300 rounded-md px-3 py-1.5 text-xs focus:ring-2 focus:ring-teal-600 focus:border-teal-600' outline-none bg-white text-slate-800 placeholder:text-slate-400 w-full" />
                        </div>
                      )}
                      <label
                        onClick={(e) => {
                          if (readOnly) return;
                          e.preventDefault();
                          setEcgQWaves(ecgQWaves === 'None' ? '' : 'None');
                        }}
                        className="flex items-center gap-1.5 mt-0.5 cursor-pointer"
                      >
                        <input
                          disabled={readOnly}
                          readOnly
                          type="radio"
                          name="ecg_qw"
                          checked={ecgQWaves === 'None'}
                          className="pointer-events-none"
                        />
                        None
                      </label>
                    </div>

                    <div className={`border rounded p-2 bg-white ${formErrors.ecgBlockages ? 'border-red-500' : 'border-slate-200'}`} id="ecgBlockages">
                      <span className="block font-bold mb-1 text-slate-700">Blockages</span>
                      {['LBBB', 'RBBB'].map(bl => (
                        <label
                          key={bl}
                          onClick={(e) => {
                            if (readOnly) return;
                            e.preventDefault();
                            if (ecgBlockages === bl) {
                              setEcgBlockages('');
                            } else {
                              setEcgBlockages(bl);
                              setEcgBlockagesOther('');
                            }
                          }}
                          className="flex items-center gap-1.5 mt-0.5 cursor-pointer"
                        >
                          <input
                            disabled={readOnly}
                            readOnly
                            type="radio"
                            name="ecg_bl"
                            checked={ecgBlockages === bl}
                            className="pointer-events-none"
                          />
                          {bl}
                        </label>
                      ))}
                      <label
                        onClick={(e) => {
                          if (readOnly) return;
                          e.preventDefault();
                          if (ecgBlockages === 'Other') {
                            setEcgBlockages('');
                            setEcgBlockagesOther('');
                          } else {
                            setEcgBlockages('Other');
                          }
                        }}
                        className="mt-1 flex items-center gap-1.5 cursor-pointer"
                      >
                        <input
                          disabled={readOnly}
                          readOnly
                          type="radio"
                          name="ecg_bl"
                          checked={ecgBlockages === 'Other'}
                          className="rounded-full border-slate-300 text-teal-600 focus:ring-teal-500 cursor-pointer pointer-events-none"
                        />
                        <span className="text-slate-700">Other</span>
                      </label>
                      {ecgBlockages === 'Other' && (
                        <input
                          disabled={readOnly}
                          type="text"
                          value={ecgBlockagesOther ?? ''}
                          onChange={(e) => setEcgBlockagesOther(e.target.value)}
                          placeholder="Specify other blockage..."
                          className={`border rounded p-1 text-xs w-full focus:border-teal-600 focus:ring-teal-600 focus:outline-none mt-1 ${formErrors.ecgBlockagesOther ? 'border-red-500 text-red-700 bg-red-50' : 'border-slate-300'}`}
                        />
                      )}
                      {formErrors.ecgBlockages && (
                        <span className="text-red-500 text-[10px] font-bold block mt-1">{formErrors.ecgBlockages}</span>
                      )}
                    </div>

                    <div className="border border-slate-200 rounded p-2 bg-white">
                      <span className="block font-bold mb-1 text-slate-700">Extra Beats</span>
                      {['APC', 'VPC', 'None'].map(eb => (
                        <label
                          key={eb}
                          onClick={(e) => {
                            if (readOnly) return;
                            e.preventDefault();
                            setEcgExtraBeats(ecgExtraBeats === eb ? '' : eb);
                          }}
                          className="flex items-center gap-1.5 mt-0.5 cursor-pointer"
                        >
                          <input
                            disabled={readOnly}
                            readOnly
                            type="radio"
                            name="ecg_ex"
                            checked={ecgExtraBeats === eb}
                            className="pointer-events-none"
                          />
                          {eb}
                        </label>
                      ))}
                    </div>

                    {(() => {
                      const qtCls = getClassification('qt', ecgQt);
                      const qtcCls = getClassification('qtc', ecgQtc);
                      return (
                        <div className="border border-slate-200 rounded p-2 bg-white space-y-2" id="ecgQtBlock">
                          <span className="block font-bold text-slate-700 text-xs">QT & QTc Intervals</span>

                          <div className="flex flex-col gap-0.5">
                            <div className="flex items-center gap-1.5">
                              <span className="w-8 font-medium text-xs">QT:</span>
                              <input disabled={readOnly}
                                type="text"
                                value={ecgQt ?? ''}
                                onChange={(e) => handleNumericChange(setEcgQt, e.target.value)}
                                className={`border rounded-md px-3 py-1.5 text-xs focus:ring-teal-600 focus:border-teal-600 focus:outline-none bg-white text-slate-800 placeholder:text-slate-400 w-full ${formErrors.ecgQt ? 'bg-red-50 text-red-900 border-red-500 focus:ring-red-500 font-bold' : 'border-slate-300'}`}
                              />
                              <span className="text-slate-500 text-xs ml-1 font-medium">ms</span>
                              {qtCls.status && (
                                <span className={`text-[9px] px-1 py-0.2 rounded font-bold whitespace-nowrap ${qtCls.status === 'normal' ? 'bg-emerald-100 text-emerald-800' :
                                  qtCls.status === 'borderline' ? 'bg-amber-100 text-amber-800' :
                                    'bg-rose-100 text-rose-800'
                                  }`}>{qtCls.message}</span>
                              )}
                            </div>
                            {formErrors.ecgQt && (
                              <span className="text-red-500 text-[10px] font-bold block pl-8 mt-0.5">{formErrors.ecgQt}</span>
                            )}
                          </div>

                          <div className="flex flex-col gap-0.5">
                            <div className="flex items-center gap-1.5">
                              <span className="w-8 font-medium text-xs">QTC:</span>
                              <input disabled={readOnly}
                                type="text"
                                value={ecgQtc ?? ''}
                                onChange={(e) => handleNumericChange(setEcgQtc, e.target.value)}
                                className={`border rounded-md px-3 py-1.5 text-xs focus:ring-teal-600 focus:border-teal-600 focus:outline-none bg-white text-slate-800 placeholder:text-slate-400 w-full ${formErrors.ecgQtc ? 'bg-red-50 text-red-900 border-red-500 focus:ring-red-500 font-bold' : 'border-slate-300'}`}
                              />
                              <span className="text-slate-500 text-xs ml-1 font-medium">ms</span>
                              {qtcCls.status && (
                                <span className={`text-[9px] px-1 py-0.2 rounded font-bold whitespace-nowrap ${qtcCls.status === 'normal' ? 'bg-emerald-100 text-emerald-800' :
                                  qtcCls.status === 'borderline' ? 'bg-amber-100 text-amber-800' :
                                    'bg-rose-100 text-rose-800'
                                  }`}>{qtcCls.message}</span>
                              )}
                            </div>
                            {formErrors.ecgQtc && (
                              <span className="text-red-500 text-[10px] font-bold block pl-8 mt-0.5">{formErrors.ecgQtc}</span>
                            )}
                          </div>
                        </div>
                      );
                    })()}
                  </div>
                </div>
              </div>

              {/* Chest X-ray Block - Temporarily hidden */}
              {/*
          <div className="border-b border-slate-300 bg-white" id="cxrBlock">
            <div className="px-3 py-1.5 bg-slate-100 font-bold border-b border-slate-300 text-slate-700 text-xs uppercase tracking-wider">
              Chest X-ray
            </div>
            <div className="p-3 space-y-2">
              <div className="flex items-center gap-1 border-b border-slate-100 pb-1.5">
                <span className="font-semibold text-slate-600">Date of test:</span>
                {renderInlineDate(cxrDate, setCxrDate, "border-b border-slate-300 p-0 focus:ring-0 text-xs bg-transparent", formErrors.cxrDate)}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1.5">
                {(() => {
                  const ctRatioCls = getClassification('ctRatio', cxrCtRatio);
                  return (
                    <div className="flex flex-col gap-1 w-full" id="cxrCtRatioBlock">
                      <div className="flex items-center gap-1.5 w-full">
                        <span className="font-semibold text-slate-600 text-xs whitespace-nowrap">CT ratio:</span>
                        <input disabled={readOnly} 
                          type="text" 
                          value={cxrCtRatio ?? ''} 
                          onChange={(e) => handleNumericChange(setCxrCtRatio, e.target.value)} 
                          className={`border rounded-md px-3 py-1.5 text-xs focus:ring-teal-600 focus:border-teal-600 focus:outline-none bg-white text-slate-800 placeholder:text-slate-400 w-full ${formErrors.cxrCtRatio ? 'bg-red-50 text-red-900 border-red-500 focus:ring-red-500 font-bold' : 'border-slate-300'}`} 
                        />
                        {ctRatioCls.status && (
                          <span className={`text-[10px] px-1.5 py-0.5 rounded font-bold whitespace-nowrap ${
                            ctRatioCls.status === 'normal' ? 'bg-emerald-100 text-emerald-800' :
                            ctRatioCls.status === 'borderline' ? 'bg-amber-100 text-amber-800' :
                            'bg-rose-100 text-rose-800'
                          }`}>{ctRatioCls.message}</span>
                        )}
                      </div>
                      {formErrors.cxrCtRatio && (
                        <span className="text-red-500 text-[10px] font-bold mt-0.5 block">{formErrors.cxrCtRatio}</span>
                      )}
                    </div>
                  );
                })()}
                <label className="flex items-center gap-1.5"><input disabled={readOnly} type="checkbox" checked={cxrPleuralEffusion} onChange={(e) => setCxrPleuralEffusion(e.target.checked)} /> Pleural effusion</label>
                <label className="flex items-center gap-1.5"><input disabled={readOnly} type="checkbox" checked={cxrPvh} onChange={(e) => setCxrPvh(e.target.checked)} /> PVH</label>
                <div className="space-y-1.5">
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input 
                      disabled={readOnly} 
                      type="checkbox" 
                      checked={hasCxrOthers} 
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setHasCxrOthers(checked);
                        if (!checked) setCxrOthers('');
                      }}
                      className="rounded border-slate-300 text-teal-600 focus:ring-teal-500 w-3.5 h-3.5 cursor-pointer accent-teal-600"
                    /> 
                    <span>Others</span>
                  </label>
                  {hasCxrOthers && (
                    <input 
                      disabled={readOnly} 
                      type="text" 
                      placeholder="Specify other details..." 
                      value={cxrOthers ?? ''} 
                      onChange={(e) => setCxrOthers(e.target.value)} 
                      className="w-full border border-slate-300 rounded p-1 text-xs focus:border-teal-600 focus:ring-teal-600 focus:outline-none max-w-xs block" 
                    />
                  )}
                </div>
                <label className="flex items-center gap-1.5"><input disabled={readOnly} type="checkbox" checked={cxrPulmonaryEdema} onChange={(e) => setCxrPulmonaryEdema(e.target.checked)} /> Pulmonary edema</label>
              </div>
            </div>
          </div>
          */}

              {/* ECHO Block */}
              <div className="border-b border-slate-300 bg-white" id="echoBlock">
                <div className="px-3 py-1.5 bg-slate-100 font-bold border-b border-slate-300 text-slate-700 text-xs uppercase tracking-wider">
                  ECHO (Echocardiogram)
                </div>
                <div className="p-3 space-y-3">
                  <div className="flex items-center gap-1 border-b border-slate-100 pb-1.5">
                    <span className="font-semibold text-slate-600">Date of test:</span>
                    {renderInlineDate(echoDate, setEchoDate, "border-b border-slate-300 p-0 focus:ring-0 text-xs bg-transparent", formErrors.echoDate)}
                  </div>

                  {/* Metric inputs section */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2 border-b border-slate-100 pb-2">
                    <div className="space-y-1.5">
                      {(() => {
                        const efCls = getClassification('ef', echoEfPercent);
                        return (
                          <div className="flex flex-col gap-0.5" id="echoEfPercentBlock">
                            <div className="flex items-center gap-1.5">
                              <span className="w-24 font-medium flex items-center gap-0.5">
                                EF%:
                              </span>
                              <input
                                disabled={readOnly}
                                type="text"
                                value={echoEfPercent ?? ''}
                                onChange={(e) => handleFieldChange('echoEfPercent', e.target.value, setEchoEfPercent, setEchoEfPercentError)}
                                placeholder=""
                                className={`border rounded-md px-3 py-1.5 text-xs focus:ring-teal-600 focus:border-teal-600 focus:outline-none bg-white text-slate-800 placeholder:text-slate-400 w-full disabled:bg-slate-100 disabled:text-slate-400 ${(formErrors.echoEfPercent || echoEfPercentError) ? 'bg-red-50 text-red-900 border-red-500 focus:ring-red-500 font-bold' : 'border-slate-300'}`}
                              />
                              {efCls.status && (
                                <span className={`text-[10px] px-1.5 py-0.5 rounded font-bold whitespace-nowrap ${efCls.status === 'normal' ? 'bg-emerald-100 text-emerald-800' :
                                  efCls.status === 'borderline' ? 'bg-amber-100 text-amber-800' :
                                    'bg-rose-100 text-rose-800'
                                  }`}>{efCls.message}</span>
                              )}
                            </div>
                            {(formErrors.echoEfPercent || echoEfPercentError) && (
                              <span className="text-red-500 text-[10px] font-bold block pl-24 mt-0.5">{formErrors.echoEfPercent || echoEfPercentError}</span>
                            )}
                          </div>
                        );
                      })()}

                      {(() => {
                        const eaCls = getClassification('eaRatio', echoEaRatio);
                        return (
                          <div className="flex flex-col gap-0.5" id="echoEaRatioBlock">
                            <div className="flex items-center gap-1.5">
                              <span className="w-24 font-medium">E/A ratio:</span>
                              <input
                                disabled={readOnly}
                                type="text"
                                value={echoEaRatio ?? ''}
                                onChange={(e) => handleNumericChange(setEchoEaRatio, e.target.value)}
                                className={`border rounded-md px-3 py-1.5 text-xs focus:ring-teal-600 focus:border-teal-600 focus:outline-none bg-white text-slate-800 placeholder:text-slate-400 w-full disabled:bg-slate-100 disabled:text-slate-400 ${formErrors.echoEaRatio ? 'bg-red-50 text-red-900 border-red-500 focus:ring-red-500 font-bold' : 'border-slate-300'}`}
                              />
                              {eaCls.status && (
                                <span className={`text-[10px] px-1.5 py-0.5 rounded font-bold whitespace-nowrap ${eaCls.status === 'normal' ? 'bg-emerald-100 text-emerald-800' :
                                  eaCls.status === 'borderline' ? 'bg-amber-100 text-amber-800' :
                                    'bg-rose-100 text-rose-800'
                                  }`}>{eaCls.message}</span>
                              )}
                            </div>
                            {formErrors.echoEaRatio && (
                              <span className="text-red-500 text-[10px] font-bold block pl-24 mt-0.5">{formErrors.echoEaRatio}</span>
                            )}
                          </div>
                        );
                      })()}

                      {(() => {
                        const tapseCls = getClassification('tapse', echoRvTapsv);
                        return (
                          <div className="flex flex-col gap-0.5" id="echoRvTapsvBlock">
                            <div className="flex items-center gap-1.5">
                              <span className="w-24 font-medium">RV TAPSV:</span>
                              <input
                                disabled={readOnly}
                                type="text"
                                value={echoRvTapsv ?? ''}
                                onChange={(e) => handleNumericChange(setEchoRvTapsv, e.target.value)}
                                className={`border rounded-md px-3 py-1.5 text-xs focus:ring-teal-600 focus:border-teal-600 focus:outline-none bg-white text-slate-800 placeholder:text-slate-400 w-full disabled:bg-slate-100 disabled:text-slate-400 ${formErrors.echoRvTapsv ? 'bg-red-50 text-red-900 border-red-500 focus:ring-red-500 font-bold' : 'border-slate-300'}`}
                              />
                              {tapseCls.status && (
                                <span className={`text-[10px] px-1.5 py-0.5 rounded font-bold whitespace-nowrap ${tapseCls.status === 'normal' ? 'bg-emerald-100 text-emerald-800' :
                                  tapseCls.status === 'borderline' ? 'bg-amber-100 text-amber-800' :
                                    'bg-rose-100 text-rose-800'
                                  }`}>{tapseCls.message}</span>
                              )}
                            </div>
                            {formErrors.echoRvTapsv && (
                              <span className="text-red-500 text-[10px] font-bold block pl-24 mt-0.5">{formErrors.echoRvTapsv}</span>
                            )}
                          </div>
                        );
                      })()}
                    </div>

                    <div className="space-y-2">
                      {(() => {
                        const eePrimeCls = getClassification('eePrime', echoEePrimeRatio);
                        return (
                          <div className="flex flex-col gap-0.5" id="echoEePrimeRatioBlock">
                            <div className="flex items-center gap-1.5">
                              <span className="w-32 font-medium text-xs">E/E' ratio:</span>
                              <input
                                disabled={readOnly}
                                type="text"
                                value={echoEePrimeRatio ?? ''}
                                onChange={(e) => handleNumericChange(setEchoEePrimeRatio, e.target.value)}
                                className={`border rounded-md px-3 py-1.5 text-xs focus:ring-teal-600 focus:border-teal-600 focus:outline-none bg-white text-slate-800 placeholder:text-slate-400 w-full disabled:bg-slate-100 disabled:text-slate-400 ${formErrors.echoEePrimeRatio ? 'bg-red-50 text-red-900 border-red-500 focus:ring-red-500 font-bold' : 'border-slate-300'}`}
                              />
                              <span className="text-slate-500 text-xs ml-1 font-medium">ratio</span>
                              {eePrimeCls.status && (
                                <span className={`text-[10px] px-1.5 py-0.5 rounded font-bold whitespace-nowrap ${eePrimeCls.status === 'normal' ? 'bg-emerald-100 text-emerald-800' :
                                  eePrimeCls.status === 'borderline' ? 'bg-amber-100 text-amber-800' :
                                    'bg-rose-100 text-rose-800'
                                  }`}>{eePrimeCls.message}</span>
                              )}
                            </div>
                            {formErrors.echoEePrimeRatio && (
                              <span className="text-red-500 text-[10px] font-bold block pl-32 mt-0.5">{formErrors.echoEePrimeRatio}</span>
                            )}
                          </div>
                        );
                      })()}

                      {(() => {
                        const eDecelCls = getClassification('eDecel', echoEDecelTime);
                        return (
                          <div className="flex flex-col gap-0.5" id="echoEDecelTimeBlock">
                            <div className="flex items-center gap-1.5">
                              <span className="w-32 font-medium text-xs">E deceleration time:</span>
                              <input
                                disabled={readOnly}
                                type="text"
                                value={echoEDecelTime ?? ''}
                                onChange={(e) => handleNumericChange(setEchoEDecelTime, e.target.value)}
                                className={`border rounded-md px-3 py-1.5 text-xs focus:ring-teal-600 focus:border-teal-600 focus:outline-none bg-white text-slate-800 placeholder:text-slate-400 w-full disabled:bg-slate-100 disabled:text-slate-400 ${formErrors.echoEDecelTime ? 'bg-red-50 text-red-900 border-red-500 focus:ring-red-500 font-bold' : 'border-slate-300'}`}
                              />
                              <span className="text-slate-500 text-xs ml-1 font-medium">ms</span>
                              {eDecelCls.status && (
                                <span className={`text-[10px] px-1.5 py-0.5 rounded font-bold whitespace-nowrap ${eDecelCls.status === 'normal' ? 'bg-emerald-100 text-emerald-800' :
                                  eDecelCls.status === 'borderline' ? 'bg-amber-100 text-amber-800' :
                                    'bg-rose-100 text-rose-800'
                                  }`}>{eDecelCls.message}</span>
                              )}
                            </div>
                            {formErrors.echoEDecelTime && (
                              <span className="text-red-500 text-[10px] font-bold block pl-32 mt-0.5">{formErrors.echoEDecelTime}</span>
                            )}
                          </div>
                        );
                      })()}
                    </div>
                  </div>

                  {/* Binary evaluation blocks */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-1">
                      <label className="flex items-center gap-1.5"><input disabled={readOnly} type="checkbox" checked={echoLaDimension} onChange={(e) => setEchoLaDimension(e.target.checked)} /> Left Atrium Dimension</label>
                      <label className="flex items-center gap-1.5"><input disabled={readOnly} type="checkbox" checked={echoLvSystole} onChange={(e) => setEchoLvSystole(e.target.checked)} /> Left Ventricle Systole</label>
                      <label className="flex items-center gap-1.5"><input disabled={readOnly} type="checkbox" checked={echoLvDiastole} onChange={(e) => setEchoLvDiastole(e.target.checked)} /> Left Ventricle Diastole</label>

                      <div className={`pt-1.5 border-t border-slate-100 mt-1 ${formErrors.echoMrMitralRegurg ? 'border-red-500 bg-red-50/20' : ''}`} id="echoMrMitralRegurgBlock">
                        <span className="block font-semibold text-slate-600 mb-0.5">MR mitral regurgitation:</span>
                        <div className="grid grid-cols-3 gap-1">
                          {['None', '1plus', '2plus', '3plus', '4plus'].map(lvl => (
                            <label
                              key={lvl}
                              onClick={(e) => {
                                if (readOnly) return;
                                e.preventDefault();
                                setEchoMrMitralRegurg(echoMrMitralRegurg === lvl ? '' : lvl);
                              }}
                              className="flex items-center gap-1 cursor-pointer"
                            >
                              <input
                                disabled={readOnly}
                                readOnly
                                type="radio"
                                name="echo_mr"
                                checked={echoMrMitralRegurg === lvl}
                                className="pointer-events-none"
                              />
                              {lvl}
                            </label>
                          ))}
                        </div>
                      </div>
                    </div>

                    <div className="space-y-2 bg-white p-2 rounded border border-slate-200">
                      <div className="flex items-center gap-1" id="echoOtherValvesBlock"><span className="font-semibold text-slate-600">Other Valves:</span><input disabled={readOnly} type="text" value={echoOtherValves ?? ''} onChange={(e) => setEchoOtherValves(e.target.value)} className={`border border-slate-300 rounded-md px-3 py-1.5 text-xs focus:ring-2 focus:ring-teal-600 focus:border-teal-600' outline-none bg-white text-slate-800 placeholder:text-slate-400 w-full ${formErrors.echoOtherValves ? 'border-red-500 bg-red-50 text-red-700 font-bold' : 'border-slate-300'}`} /></div>
                      {(() => {
                        const rvspCls = getClassification('rvsp', echoRvSystolicPressure);
                        return (
                          <div className="flex flex-col gap-0.5 w-full" id="echoRvSystolicPressureBlock">
                            <div className="flex items-center gap-1.5 w-full">
                              <span className="font-semibold text-slate-600 text-xs whitespace-nowrap">RV Systolic Pressure:</span>
                              <input
                                disabled={readOnly}
                                type="text"
                                value={echoRvSystolicPressure ?? ''}
                                onChange={(e) => handleNumericChange(setEchoRvSystolicPressure, e.target.value)}
                                className={`border rounded-md px-3 py-1.5 text-xs focus:ring-teal-600 focus:border-teal-600 focus:outline-none bg-white text-slate-800 placeholder:text-slate-400 w-full disabled:bg-slate-100 disabled:text-slate-400 ${formErrors.echoRvSystolicPressure ? 'bg-red-50 text-red-900 border-red-500 focus:ring-red-500 font-bold' : 'border-slate-300'}`}
                              />
                              <span className="text-slate-500 text-xs ml-1 font-medium">mmHg</span>
                              {rvspCls.status && (
                                <span className={`text-[10px] px-1.5 py-0.5 rounded font-bold whitespace-nowrap ${rvspCls.status === 'normal' ? 'bg-emerald-100 text-emerald-800' :
                                  rvspCls.status === 'borderline' ? 'bg-amber-100 text-amber-800' :
                                    'bg-rose-100 text-rose-800'
                                  }`}>{rvspCls.message}</span>
                              )}
                            </div>
                            {formErrors.echoRvSystolicPressure && (
                              <span className="text-red-500 text-[10px] font-bold block mt-0.5">{formErrors.echoRvSystolicPressure}</span>
                            )}
                          </div>
                        );
                      })()}

                      <div className={`flex items-center gap-4 py-0.5 ${formErrors.echoRvFunction ? 'border border-red-500 bg-red-50/20 p-1 rounded' : ''}`} id="echoRvFunctionBlock">
                        <span className="font-semibold text-slate-600">RV Function:</span>
                        {['Normal', 'Impaired'].map(rv => (
                          <label
                            key={rv}
                            onClick={(e) => {
                              if (readOnly) return;
                              e.preventDefault();
                              setEchoRvFunction(echoRvFunction === rv ? '' : rv);
                            }}
                            className="flex items-center gap-1 cursor-pointer"
                          >
                            <input
                              disabled={readOnly}
                              readOnly
                              type="radio"
                              name="echo_rvf"
                              checked={echoRvFunction === rv}
                              className="pointer-events-none"
                            />
                            {rv}
                          </label>
                        ))}
                      </div>

                      <div className={`border-t border-slate-200 pt-1 ${formErrors.echoRwmi ? 'border border-red-500 bg-red-50/20 p-1 rounded' : ''}`} id="echoRwmiBlock">
                        <span className="block font-semibold text-slate-600 mb-0.5">RWMI:</span>
                        <div className="flex flex-wrap gap-x-3 gap-y-1">
                          {['None', 'Global', 'Inferior', 'Anterior', 'Lateral'].map(r => (
                            <label
                              key={r}
                              onClick={(e) => {
                                if (readOnly) return;
                                e.preventDefault();
                                setEchoRwmi(echoRwmi === r ? '' : r);
                              }}
                              className="flex items-center gap-1 cursor-pointer"
                            >
                              <input
                                disabled={readOnly}
                                readOnly
                                type="radio"
                                name="echo_rwmi"
                                checked={echoRwmi === r}
                                className="pointer-events-none"
                              />
                              {r}
                            </label>
                          ))}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
              {/* Holter / Event Recorder Block */}
              <div className="border-b border-slate-300 bg-white" id="holterBlock">
                <div className="px-3 py-1.5 bg-slate-100 font-bold border-b border-slate-300 text-slate-700 text-xs uppercase tracking-wider">
                  Holter / Event Recorder
                </div>
                <div className="p-3 space-y-2">
                  <div className="flex items-center gap-1 border-b border-slate-100 pb-1.5">
                    <span className="font-semibold text-slate-600">Date of test:</span>
                    {renderInlineDate(holterDate, setHolterDate, "border-b border-slate-300 p-0 focus:ring-0 text-xs bg-transparent", formErrors.holterDate)}
                  </div>
                  <div className="space-y-1.5">
                    <div id="holterVpcCheckedBlock">
                      <span className="block font-semibold text-slate-700 mb-1">VPC:</span>
                      <div className={`pl-5 flex flex-wrap gap-4 items-center mt-1 bg-white p-1.5 rounded border ${formErrors.holterVentricularArrhythmia ? 'border-red-500 bg-red-50/20' : 'border-slate-200'}`} id="holterVentricularArrhythmiaBlock">
                        <span className="font-medium text-slate-600">Ventricular Arrhythmia:</span>
                        {['No', 'Yes', 'Complex VPC', 'NSVT', 'VT'].map(opt => (
                          <label
                            key={opt}
                            onClick={(e) => {
                              if (readOnly) return;
                              e.preventDefault();
                              setHolterVentricularArrhythmia(holterVentricularArrhythmia === opt ? '' : opt);
                            }}
                            className="flex items-center gap-1 cursor-pointer"
                          >
                            <input
                              disabled={readOnly}
                              readOnly
                              type="radio"
                              name="holter_va"
                              checked={holterVentricularArrhythmia === opt}
                              className="pointer-events-none"
                            />
                            {opt}
                          </label>
                        ))}
                      </div>
                    </div>

                    <div className={`flex flex-wrap gap-4 items-center pt-1 p-1 rounded ${formErrors.holterAtrialArrhythmias ? 'border border-red-500 bg-red-50/20' : ''}`} id="holterAtrialArrhythmiasBlock">
                      <span className="font-semibold text-slate-700">Atrial Arrhythmias:</span>
                      {['None', 'APCs', 'AF'].map(opt => (
                        <label
                          key={opt}
                          onClick={(e) => {
                            if (readOnly) return;
                            e.preventDefault();
                            setHolterAtrialArrhythmias(holterAtrialArrhythmias === opt ? '' : opt);
                          }}
                          className="flex items-center gap-1 cursor-pointer"
                        >
                          <input
                            disabled={readOnly}
                            readOnly
                            type="radio"
                            name="holter_aa"
                            checked={holterAtrialArrhythmias === opt}
                            className="pointer-events-none"
                          />
                          {opt}
                        </label>
                      ))}
                    </div>

                    <div className="flex items-center gap-1 pt-1" id="holterHrvBlock">
                      <span className="font-semibold text-slate-700">Heart rate variability:</span>
                      <input disabled={readOnly} type="text" value={holterHrv ?? ''} onChange={(e) => handleNumericChange(setHolterHrv, e.target.value)} className={`border border-slate-300 rounded-md px-3 py-1.5 text-xs focus:ring-2 focus:ring-teal-600 focus:border-teal-600' outline-none bg-white text-slate-800 placeholder:text-slate-400 w-full ${formErrors.holterHrv ? 'border-red-500 bg-red-50 text-red-700 font-bold' : 'border-slate-300'}`} />
                    </div>
                  </div>
                </div>
              </div>

              {/* Stress Test Block */}
              <div className="border-b border-slate-300 bg-white">
                <div className="px-3 py-1.5 bg-slate-100 font-bold border-b border-slate-300 text-slate-700 text-xs uppercase tracking-wider">
                  Stress Test
                </div>
                <div className="p-3 space-y-2">
                  <div className="space-y-1.5">
                    <div>
                      <div className="flex flex-wrap items-center gap-3">
                        <label
                          onClick={(e) => {
                            if (readOnly) return;
                            e.preventDefault();
                            setStressStatus(stressStatus === 'Done' ? '' : 'Done');
                          }}
                          className="flex items-center gap-1.5 cursor-pointer"
                        >
                          <input
                            disabled={readOnly}
                            readOnly
                            type="radio"
                            name="stress_status"
                            checked={stressStatus === 'Done'}
                            className="pointer-events-none"
                          />
                          Done
                        </label>
                        {stressStatus === 'Done' && (
                          <div className="flex items-center gap-1">
                            <span className="font-semibold text-slate-600">Date of test:</span>
                            {renderInlineDate(stressDate, setStressDate)}
                          </div>
                        )}
                      </div>
                      {stressStatus === 'Done' && (
                        <div className="mt-1.5 grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2 pl-5 bg-white p-2 rounded border border-slate-200">
                          <div className="flex items-center gap-1"><span>▪ METS achieved:</span><input disabled={readOnly} type="text" value={stressMets ?? ''} onChange={(e) => setStressMets(e.target.value)} className="border border-slate-300 rounded-md px-3 py-1.5 text-xs focus:ring-2 focus:ring-teal-600 focus:border-teal-600' outline-none bg-white text-slate-800 placeholder:text-slate-400 w-full" /></div>
                          <div className="flex items-center gap-3">
                            <span>▪ Ischemic changes:</span>
                            {['Yes', 'No'].map(val => (
                              <label
                                key={val}
                                onClick={(e) => {
                                  if (readOnly) return;
                                  e.preventDefault();
                                  setStressIschemicChanges(stressIschemicChanges === val ? '' : val);
                                }}
                                className="flex items-center gap-1 cursor-pointer"
                              >
                                <input
                                  disabled={readOnly}
                                  readOnly
                                  type="radio"
                                  name="stress_isc"
                                  checked={stressIschemicChanges === val}
                                  className="pointer-events-none"
                                />
                                {val}
                              </label>
                            ))}
                          </div>
                          <div className="flex items-center gap-1"><span>▪ Target heart rate achieved:</span><input disabled={readOnly} type="text" value={stressTargetHr ?? ''} onChange={(e) => setStressTargetHr(e.target.value)} className="border border-slate-300 rounded-md px-3 py-1.5 text-xs focus:ring-2 focus:ring-teal-600 focus:border-teal-600' outline-none bg-white text-slate-800 placeholder:text-slate-400 w-full" /></div>
                          <div className="flex items-center gap-3">
                            <span>▪ Arrhythmias:</span>
                            {['Yes', 'No'].map(val => (
                              <label
                                key={val}
                                onClick={(e) => {
                                  if (readOnly) return;
                                  e.preventDefault();
                                  setStressArrhythmias(stressArrhythmias === val ? '' : val);
                                }}
                                className="flex items-center gap-1 cursor-pointer"
                              >
                                <input
                                  disabled={readOnly}
                                  readOnly
                                  type="radio"
                                  name="stress_arr"
                                  checked={stressArrhythmias === val}
                                  className="pointer-events-none"
                                />
                                {val}
                              </label>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                    <label
                      onClick={(e) => {
                        if (readOnly) return;
                        e.preventDefault();
                        if (stressStatus === 'Not Done') {
                          setStressStatus('');
                        } else {
                          setStressStatus('Not Done');
                          setStressDate('');
                        }
                      }}
                      className="flex items-center gap-1.5 cursor-pointer"
                    >
                      <input
                        disabled={readOnly}
                        readOnly
                        type="radio"
                        name="stress_status"
                        checked={stressStatus === 'Not Done'}
                        className="pointer-events-none"
                      />
                      Not Done
                    </label>
                  </div>
                </div>
              </div>

              {/* MRI Block - Temporarily hidden */}
              {/*
          <div className="border-b border-slate-300 bg-white">
            <div className="px-3 py-1.5 bg-slate-100 font-bold border-b border-slate-300 text-slate-700 text-xs uppercase tracking-wider">
              MRI
            </div>
            <div className="p-3 flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-1.5">
                <span className="font-semibold text-slate-700">LVEF:</span>
                <input
                  disabled={readOnly}
                  type="text"
                  value={mriLvef ?? ''}
                  onChange={(e) => handleNumericChange(setMriLvef, e.target.value)}
                  className="border border-slate-300 rounded-md px-3 py-1.5 text-xs focus:ring-2 focus:ring-teal-600 focus:border-teal-600 outline-none bg-white text-slate-800 placeholder:text-slate-400 w-28 disabled:bg-slate-100 disabled:text-slate-400"
                />
              </div>
              <div className="flex items-center gap-4">
                {['Present', 'Absent'].map(st => (
                  <label
                    key={st}
                    onClick={(e) => {
                      if (readOnly) return;
                      e.preventDefault();
                      setMriScar(mriScar === st ? '' : st);
                    }}
                    className="flex items-center gap-1.5 cursor-pointer"
                  >
                    <input
                      disabled={readOnly}
                      readOnly
                      type="radio"
                      name="mri_scar"
                      checked={mriScar === st}
                      className="pointer-events-none"
                    />
                    Scar {st}
                  </label>
                ))}
              </div>
              <div className="flex items-center gap-1">
                <span className="text-slate-500 font-medium">Date of test:</span>
                {renderInlineDate(mriDate, setMriDate, "border border-slate-300 rounded-lg px-2 py-0.5 text-xs focus:ring-1 focus:ring-teal-600 focus:border-teal-600' outline-none bg-white text-slate-800 placeholder:text-slate-400")}
              </div>
            </div>
          </div>
          */}

              {/* PET Block - Temporarily hidden */}
              {/*
          <div className="border-b border-slate-300 bg-white">
            <div className="px-3 py-1.5 bg-slate-100 font-bold border-b border-slate-300 text-slate-700 text-xs uppercase tracking-wider">
              PET
            </div>
            <div className="p-3 flex items-center justify-end gap-1">
              <span className="text-slate-500 font-medium">Date of test:</span>
              {renderInlineDate(petDate, setPetDate, "border-b border-slate-300 p-0 text-xs focus:ring-0")}
            </div>
          </div>
          */}

              {/* 6-Minute Walk Test Block */}
              <div className="border-b border-slate-300 bg-white" id="sixMwtBlock">
                <div className="px-3 py-1.5 bg-slate-100 font-bold border-b border-slate-300 text-slate-700 text-xs uppercase tracking-wider">
                  6-Minute Walk Test
                </div>
                <div className="p-3 space-y-2">
                  <div className={`space-y-2 p-2 rounded ${formErrors.sixMwtStatus ? 'border border-red-500 bg-red-50/30' : ''}`}>
                    <div>
                      <div className="flex flex-wrap items-center gap-3">
                        <label
                          onClick={(e) => {
                            if (readOnly) return;
                            e.preventDefault();
                            setSixMwtStatus(sixMwtStatus === 'Done' ? '' : 'Done');
                          }}
                          className="flex items-center gap-1.5 cursor-pointer"
                        >
                          <input
                            disabled={readOnly}
                            readOnly
                            type="radio"
                            name="six_mwt"
                            checked={sixMwtStatus === 'Done'}
                            className="pointer-events-none"
                          />
                          Done:
                        </label>
                        {sixMwtStatus === 'Done' && (
                          <div className="flex items-center gap-1">
                            <span className="font-semibold text-slate-600">Date of test:</span>
                            {renderInlineDate(sixMwtDate, setSixMwtDate, "border-b border-slate-300 p-0 focus:ring-0 text-xs bg-transparent", formErrors.sixMwtDate)}
                          </div>
                        )}
                      </div>
                      {sixMwtStatus === 'Done' && (
                        <div className="mt-1 grid grid-cols-1 sm:grid-cols-2 gap-4 pl-5 bg-white p-2 rounded border border-slate-200">
                          <div className="flex items-center gap-1">
                            <span>▪ Distance walked in m:</span>
                            <input disabled={readOnly} type="text" value={sixMwtDistance ?? ''} onChange={(e) => handleNumericChange(setSixMwtDistance, e.target.value)} className={`border border-slate-300 rounded-md px-3 py-1.5 text-xs focus:ring-2 focus:ring-teal-600 focus:border-teal-600' outline-none bg-white text-slate-800 placeholder:text-slate-400 w-full ${formErrors.sixMwtDistance ? 'border-red-500 text-red-700' : 'border-slate-300'}`} />
                          </div>
                          <div className="flex items-center gap-1">
                            <span>▪ Heart rate recovery in first 1 minute:</span>
                            <input disabled={readOnly} type="text" value={sixMwtHrRecovery ?? ''} onChange={(e) => handleNumericChange(setSixMwtHrRecovery, e.target.value)} className={`border border-slate-300 rounded-md px-3 py-1.5 text-xs focus:ring-2 focus:ring-teal-600 focus:border-teal-600' outline-none bg-white text-slate-800 placeholder:text-slate-400 w-full ${formErrors.sixMwtHrRecovery ? 'border-red-500 text-red-700' : 'border-slate-300'}`} />
                          </div>
                        </div>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <label
                        onClick={(e) => {
                          if (readOnly) return;
                          e.preventDefault();
                          if (sixMwtStatus === 'Not Done') {
                            setSixMwtStatus('');
                          } else {
                            setSixMwtStatus('Not Done');
                            setSixMwtDate('');
                          }
                        }}
                        className="flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                      >
                        <input
                          disabled={readOnly}
                          readOnly
                          type="radio"
                          name="six_mwt"
                          checked={sixMwtStatus === 'Not Done'}
                          className="pointer-events-none"
                        />
                        Not Done, Reasons:
                      </label>
                      {sixMwtStatus === 'Not Done' && (
                        <input disabled={readOnly} type="text" value={sixMwtNotDoneReason ?? ''} onChange={(e) => setSixMwtNotDoneReason(e.target.value)} className={`border border-slate-300 rounded-md px-3 py-1.5 text-xs focus:ring-2 focus:ring-teal-600 focus:border-teal-600' outline-none bg-white text-slate-800 placeholder:text-slate-400 w-full ${formErrors.sixMwtNotDoneReason ? 'border-red-500 text-red-700' : 'border-slate-300'}`} placeholder="Specify clinical barriers..." />
                      )}
                    </div>
                    {formErrors.sixMwtStatus && (
                      <span className="text-red-500 text-[10px] font-bold block mt-1">{formErrors.sixMwtStatus}</span>
                    )}
                  </div>
                </div>
              </div>

              {/* Anaerobic Threshold Block - Temporarily hidden */}
              {/*
          <div className="border-b border-slate-300 bg-white" id="anaerobicBlock">
            <div className="px-3 py-1.5 bg-slate-100 font-bold border-b border-slate-300 text-slate-700 text-xs uppercase tracking-wider">
              Anaerobic Threshold
            </div>
            <div className="p-3 flex items-center justify-end gap-1">
              <span className="text-slate-500 font-medium">Date of test:</span>
              {renderInlineDate(anaerobicDate, setAnaerobicDate, "border-b border-slate-300 p-0 text-xs focus:ring-0 bg-transparent", formErrors.anaerobicDate)}
            </div>
          </div>
          */}

              {/* Angiogram Block */}
              <div className="border-b border-slate-300 bg-white" id="angioBlock">
                <div className="px-3 py-1.5 bg-slate-100 font-bold border-b border-slate-300 text-slate-700 text-xs uppercase tracking-wider">
                  Angiogram
                </div>
                <div className="p-3 space-y-2">
                  <div className={`space-y-1.5 p-2 rounded ${formErrors.angioStatus ? 'border border-red-500 bg-red-50/30' : ''}`}>
                    <div>
                      <div className="flex flex-wrap items-center gap-3">
                        <label
                          onClick={(e) => {
                            if (readOnly) return;
                            e.preventDefault();
                            setAngioStatus(angioStatus === 'Done' ? '' : 'Done');
                          }}
                          className="flex items-center gap-1.5 cursor-pointer"
                        >
                          <input
                            disabled={readOnly}
                            readOnly
                            type="radio"
                            name="angio_st"
                            checked={angioStatus === 'Done'}
                            className="pointer-events-none"
                          />
                          Done:
                        </label>
                        {angioStatus === 'Done' && (
                          <div className="flex items-center gap-1">
                            <span className="font-semibold text-slate-600">Date of test:</span>
                            {renderInlineDate(angioDate, setAngioDate, "border-b border-slate-300 p-0 focus:ring-0 text-xs bg-transparent", formErrors.angioDate)}
                          </div>
                        )}
                      </div>
                      {angioStatus === 'Done' && (
                        <div className={`mt-1 flex flex-wrap gap-4 pl-5 bg-white p-2 rounded border ${formErrors.angioFinding ? 'border-red-500' : 'border-slate-200'}`}>
                          {['Normal', '1 vessel disease', '2 vessel disease', '3 vessel disease', 'LMCA'].map(f => (
                            <label
                              key={f}
                              onClick={(e) => {
                                if (readOnly) return;
                                e.preventDefault();
                                setAngioFinding(angioFinding === f ? '' : f);
                              }}
                              className="flex items-center gap-1 cursor-pointer"
                            >
                              <input
                                disabled={readOnly}
                                readOnly
                                type="radio"
                                name="angio_find"
                                checked={angioFinding === f}
                                className="pointer-events-none"
                              />
                              {f}
                            </label>
                          ))}
                          {formErrors.angioFinding && (
                            <span className="text-red-500 text-[10px] font-bold block w-full mt-1">{formErrors.angioFinding}</span>
                          )}
                        </div>
                      )}
                    </div>
                    <label
                      onClick={(e) => {
                        if (readOnly) return;
                        e.preventDefault();
                        if (angioStatus === 'Not Done') {
                          setAngioStatus('');
                        } else {
                          setAngioStatus('Not Done');
                          setAngioDate('');
                        }
                      }}
                      className="flex items-center gap-1.5 cursor-pointer"
                    >
                      <input
                        disabled={readOnly}
                        readOnly
                        type="radio"
                        name="angio_st"
                        checked={angioStatus === 'Not Done'}
                        className="pointer-events-none"
                      />
                      Not Done
                    </label>
                    {formErrors.angioStatus && (
                      <span className="text-red-500 text-[10px] font-bold block mt-1">{formErrors.angioStatus}</span>
                    )}
                  </div>
                </div>
              </div>

              {/* Endomyocardial biopsy Block - Temporarily hidden */}
              {/*
          <div className="bg-white">
            <div className="px-3 py-1.5 bg-slate-100 font-bold border-b border-slate-300 text-slate-700 text-xs uppercase tracking-wider">
              Endomyocardial Biopsy
            </div>
            <div className="p-3 flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-4">
                {['Done', 'Not Done'].map(st => (
                  <label
                    key={st}
                    onClick={(e) => {
                      if (readOnly) return;
                      e.preventDefault();
                      if (biopsyStatus === st) {
                        setBiopsyStatus('');
                      } else {
                        setBiopsyStatus(st);
                        if (st === 'Not Done') setBiopsyDate('');
                      }
                    }}
                    className="flex items-center gap-1.5 cursor-pointer"
                  >
                    <input
                      disabled={readOnly}
                      readOnly
                      type="radio"
                      name="biopsy_st"
                      checked={biopsyStatus === st}
                      className="pointer-events-none"
                    />
                    {st}
                  </label>
                ))}
              </div>
              {biopsyStatus === 'Done' && (
                <div className="flex items-center gap-1">
                  <span className="font-semibold text-slate-700">Date of test:</span>
                  {renderInlineDate(biopsyDate, setBiopsyDate)}
                </div>
              )}
            </div>
          </div>
          */}

              {/* Vaccinations Row */}
              <div className={`border-b border-slate-300 bg-white ${formErrors.vacPneumococcalDate || formErrors.vacInfluenzaDate ? 'border-red-500 bg-red-50/20' : ''}`} id="vaccinationsBlock">
                <div className="px-3 py-1.5 bg-slate-100 font-bold border-b border-slate-300 text-slate-700 text-xs uppercase tracking-wider flex items-center justify-between">
                  <div>
                    Vaccinations
                  </div>
                  {(formErrors.vacPneumococcalDate || formErrors.vacInfluenzaDate) && (
                    <span className="text-red-500 text-[10px] font-bold">Vaccination dates are mandatory</span>
                  )}
                </div>
                <div className="p-3.5 grid grid-cols-1 md:grid-cols-2 gap-4 items-center">
                  <div className="flex flex-col gap-1.5" id="vacPneumococcalBlock">
                    <label className={LABEL_STYLES + ' mb-0'}>
                      Pneumococcal - Date of test:
                    </label>
                    {renderInlineDate(
                      vacPneumococcalDate,
                      (val) => {
                        setVacPneumococcalDate(val);
                        setVacPneumococcal(val !== '');
                      },
                      INPUT_NORMAL_STYLES,
                      formErrors.vacPneumococcalDate
                    )}
                  </div>

                  <div className="flex flex-col gap-1.5" id="vacInfluenzaBlock">
                    <label className={LABEL_STYLES + ' mb-0'}>
                      Influenza - Date of test:
                    </label>
                    {renderInlineDate(
                      vacInfluenzaDate,
                      (val) => {
                        setVacInfluenzaDate(val);
                        setVacInfluenza(val !== '');
                      },
                      INPUT_NORMAL_STYLES,
                      formErrors.vacInfluenzaDate
                    )}
                  </div>
                </div>
              </div>
              {/* Lab Tests Composite Header */}
              <div className={`px-3 py-1.5 bg-slate-100 font-bold border-b border-slate-300 text-slate-700 text-xs uppercase tracking-wider flex items-center justify-between flex-wrap gap-2 ${formErrors.labTests ? 'border-red-500 bg-red-50/20 text-red-950' : ''}`}>
                <div>
                  Lab Tests
                  {formErrors.labTests && (
                    <span className="text-red-500 text-[10px] font-bold block normal-case mt-0.5">{formErrors.labTests}</span>
                  )}
                </div>
                <div className="text-[10px] text-slate-500 font-normal italic">(*Potassium and Creatinine tests are required for all follow-up visits)</div>
              </div>

              <div className={`p-3.5 grid grid-cols-1 lg:grid-cols-2 gap-6 border-b border-slate-300 ${formErrors.labTests ? 'border-red-500 bg-red-50/20' : ''}`} id="labTestsBlock">

                {/* Left Column Labs */}
                <div className="space-y-2">
                  <div className="grid grid-cols-12 text-[10px] uppercase tracking-wider font-bold text-slate-500 pb-1.5 border-b border-slate-200">
                    <span className="col-span-5">Laboratory Metric</span>
                    <span className="col-span-4 text-center">Result Value</span>
                    <span className="col-span-3 text-right">Test Date</span>
                  </div>
                  {[
                    { key: 'potassium', label: 'Potassium', unit: 'mmol/L', clsKey: 'potassium', placeholder: '' },
                    { key: 'creatinine', label: 'Creatinine', unit: 'mg/dL', clsKey: 'creatinine', placeholder: '' },
                    { key: 'hb', label: 'Hb', unit: 'g/dL', clsKey: 'hb', placeholder: '' },
                    { key: 'calcium', label: 'Calcium', unit: 'mg/dL', clsKey: 'calcium', placeholder: '' },
                    { key: 'bun', label: 'BUN', unit: 'mg/dL', clsKey: 'bun', placeholder: '' },
                    { key: 'glucose', label: 'Glucose', unit: 'mg/dL', clsKey: 'glucose', placeholder: '' },
                    { key: 'hba1c', label: 'HBa1c', unit: '%', clsKey: 'hba1c', placeholder: '' },
                    { key: 'magnesium', label: 'Magnesium', unit: 'mg/dL', clsKey: 'magnesium', placeholder: '' },
                    { key: 'sodium', label: 'Sodium', unit: 'mEq/L', clsKey: 'sodium', placeholder: '' },
                    { key: 'tsh', label: 'TSH', unit: 'µIU/mL', clsKey: 'tsh', placeholder: '' },
                    { key: 't3', label: 'T3', unit: 'ng/dL', clsKey: 't3', placeholder: '' },
                    { key: 't4', label: 'T4', unit: 'µg/dL', clsKey: 't4', placeholder: '' }
                  ].map((item) => {
                    const valStr = labTests[item.key].result;
                    const cls = item.clsKey ? getClassification(item.clsKey, valStr) : { status: '', classNames: '', message: '' };
                    const displayErr = formErrors[item.key] || labErrors[item.key];

                    return (
                      <div key={item.key} className="grid grid-cols-12 items-center gap-2 py-1 border-b border-slate-100 last:border-0" id={`lab-${item.key}`}>
                        <label className="col-span-5 flex items-center gap-1.5 truncate">
                          <span className="text-xs font-semibold text-slate-700 truncate">{item.label}</span>
                        </label>
                        <div className="col-span-4 flex flex-col items-center justify-center w-full">
                          <div className="flex items-center gap-1.5 justify-center w-full">
                            <input disabled={readOnly}
                              type="text"
                              value={valStr ?? ''}
                              placeholder={item.placeholder}
                              onChange={(e) => {
                                const val = e.target.value;
                                const res = validateField(item.key, val);
                                setLabErrors(prev => ({
                                  ...prev,
                                  [item.key]: res.isValid ? null : res.error
                                }));
                                handleLabChange(item.key, 'result', val);
                              }}
                              className={`w-24 sm:w-28 text-center py-1.5 border rounded-md px-2 text-xs bg-white text-slate-900 focus:ring-teal-600 focus:border-teal-600 focus:outline-none ${formErrors[item.key] || labErrors[item.key]
                                ? 'border-red-500 bg-red-50 text-red-900 font-bold'
                                : 'border-slate-300'
                                }`}
                            />
                            {item.unit ? (
                              <span className="text-[10px] text-slate-500 font-medium whitespace-nowrap shrink-0 w-12 text-left">{item.unit}</span>
                            ) : (
                              <span className="shrink-0 w-12"></span>
                            )}
                          </div>
                          {item.clsKey && cls.status && (
                            <span className={`text-[8px] px-1.5 py-0.5 rounded-full font-bold mt-0.5 whitespace-nowrap leading-none ${cls.status === 'normal' ? 'bg-emerald-100 text-emerald-800' :
                              cls.status === 'borderline' ? 'bg-amber-100 text-amber-800' :
                                'bg-rose-100 text-rose-800'
                              }`}>{cls.message}</span>
                          )}
                          {displayErr && (
                            <span className="text-red-500 text-[8px] block font-bold mt-0.5 text-center leading-tight">{displayErr}</span>
                          )}
                        </div>
                        <div className="col-span-3">
                          {renderLabDateInput(labTests[item.key].date, (val) => handleLabChange(item.key, 'date', val))}
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Right Column Labs */}
                <div className="space-y-2">
                  <div className="grid grid-cols-12 text-[10px] uppercase tracking-wider font-bold text-slate-500 pb-1.5 border-b border-slate-200">
                    <span className="col-span-5">When Required</span>
                    <span className="col-span-4 text-center">Result Value</span>
                    <span className="col-span-3 text-right">Test Date</span>
                  </div>
                  {[
                    { key: 'bnp', label: 'BNP', unit: 'pg/mL', clsKey: 'bnp', placeholder: '' },
                    { key: 'ntProBnp', label: 'NT-pro BNP', unit: 'pg/mL', clsKey: 'ntProBnp', placeholder: '' },
                    { key: 'ldl', label: 'LDL', unit: 'mg/dL', clsKey: 'ldl', placeholder: '' },
                    { key: 'inr', label: 'INR', unit: 'ratio', clsKey: 'inr', placeholder: '' },
                    { key: 'st2', label: 'ST2', unit: 'ng/mL', clsKey: 'st2', placeholder: '' }
                  ].map((item) => {
                    const valStr = labTests[item.key].result;
                    const cls = item.clsKey ? getClassification(item.clsKey, valStr) : { status: '', classNames: '', message: '' };
                    const displayErr = formErrors[item.key] || labErrors[item.key];

                    return (
                      <div key={item.key} className="grid grid-cols-12 items-center gap-2 py-1 border-b border-slate-100 last:border-0" id={`lab-${item.key}`}>
                        <label className="col-span-5 flex items-center gap-1.5 truncate">
                          <span className="text-xs font-semibold text-slate-700 truncate">{item.label}</span>
                        </label>
                        <div className="col-span-4 flex flex-col items-center justify-center w-full">
                          <div className="flex items-center gap-1.5 justify-center w-full">
                            <input disabled={readOnly}
                              type="text"
                              value={valStr ?? ''}
                              placeholder={item.placeholder}
                              onChange={(e) => {
                                const val = e.target.value;
                                const res = validateField(item.key, val);
                                setLabErrors(prev => ({
                                  ...prev,
                                  [item.key]: res.isValid ? null : res.error
                                }));
                                handleLabChange(item.key, 'result', val);
                              }}
                              className={`w-24 sm:w-28 text-center py-1.5 border rounded-md px-2 text-xs bg-white text-slate-900 focus:ring-teal-600 focus:border-teal-600 focus:outline-none ${formErrors[item.key] || labErrors[item.key]
                                ? 'border-red-500 bg-red-50 text-red-900 font-bold'
                                : 'border-slate-300'
                                }`}
                            />
                            {item.unit ? (
                              <span className="text-[10px] text-slate-500 font-medium whitespace-nowrap shrink-0 w-12 text-left">{item.unit}</span>
                            ) : (
                              <span className="shrink-0 w-12"></span>
                            )}
                          </div>
                          {item.clsKey && cls.status && (
                            <span className={`text-[8px] px-1.5 py-0.5 rounded-full font-bold mt-0.5 whitespace-nowrap leading-none ${cls.status === 'normal' ? 'bg-emerald-100 text-emerald-800' :
                              cls.status === 'borderline' ? 'bg-amber-100 text-amber-800' :
                                'bg-rose-100 text-rose-800'
                              }`}>{cls.message}</span>
                          )}
                          {displayErr && (
                            <span className="text-red-500 text-[8px] block font-bold mt-0.5 text-center leading-tight">{displayErr}</span>
                          )}
                        </div>
                        <div className="col-span-3">
                          {renderLabDateInput(labTests[item.key].date, (val) => handleLabChange(item.key, 'date', val))}
                        </div>
                      </div>
                    );
                  })}

                  {/* Custom Lab Field */}
                  <div className="grid grid-cols-12 items-center gap-2 py-1">
                    <div className="col-span-5 flex items-center gap-1.5">
                      <input disabled={readOnly} type="checkbox" checked={labTests.other.checked} onChange={(e) => handleLabChange('other', 'checked', e.target.checked)} className={CHECKBOX_STYLES} />
                      <input disabled={readOnly} type="text" placeholder="Other Lab Name..." value={labTests.other.name || ''} onChange={(e) => handleLabChange('other', 'name', e.target.value)} className={INPUT_NORMAL_STYLES + ' py-1 text-xs'} />
                    </div>
                    <div className="col-span-4 flex items-center justify-center">
                      <input disabled={readOnly} type="text" placeholder="Result..." value={labTests.other.result ?? ''} onChange={(e) => handleLabChange('other', 'result', e.target.value)} className={INPUT_NORMAL_STYLES + ' w-24 sm:w-28 py-1 text-xs text-center'} />
                      <span className="shrink-0 w-12"></span>
                    </div>
                    <div className="col-span-3">
                      {renderLabDateInput(labTests.other.date, (val) => handleLabChange('other', 'date', val))}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </SectionCard>

          {/* 6. Medical Therapy (Dose & Frequency) */}
          <SectionCard title="6. Medical Therapy (Dose & Frequency)">
            <div className="w-full">
              <div className="border border-slate-300 rounded-xl overflow-hidden text-xs bg-white divide-y divide-slate-300">

                {/* Recommended Consults & Intolerances */}
                <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-slate-300">
                  <div className="p-3.5 space-y-1.5">
                    <label className={LABEL_STYLES}>Recommended Consults</label>
                    <textarea disabled={readOnly}
                      rows={2}
                      value={recommendedConsults ?? ''}
                      onChange={(e) => setRecommendedConsults(e.target.value)}
                      className={INPUT_NORMAL_STYLES + ' min-h-[44px] resize-y'}
                      placeholder="Specify consults (e.g. Electrophysiology, Nephrology)..."
                    />
                  </div>

                  <div className="p-3.5 space-y-1.5">
                    <label className={LABEL_STYLES}>Drug Intolerance(s) / Contraindications</label>
                    <textarea disabled={readOnly}
                      rows={2}
                      value={drugIntoleranceContraindications ?? ''}
                      onChange={(e) => setDrugIntoleranceContraindications(e.target.value)}
                      className={INPUT_NORMAL_STYLES + ' min-h-[44px] resize-y'}
                      placeholder="Specify drug intolerance / contraindications..."
                    />
                  </div>
                </div>

                {/* Beta Blockers Row */}
                <div className="bg-white p-3.5 space-y-3" id="drugBetaBlocker">
                  <div className="flex justify-between items-center border-b border-slate-200 pb-2">
                    <span className={SUBSECTION_HEADER_STYLES + ' border-0 pb-0 mb-0'}>Beta-Blocker Therapy</span>
                    {formErrors.betaBlocker && (
                      <span className="text-red-500 text-xs font-bold">{formErrors.betaBlocker}</span>
                    )}
                  </div>
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                    <div className="lg:col-span-8 grid grid-cols-1 md:grid-cols-2 gap-x-4 gap-y-2">
                      {[
                        { val: carvedilol, set: setCarvedilol, dose: carvedilolDose, setDose: setCarvedilolDose, label: 'Carvedilol', clsKey: 'carvedilol' },
                        { val: bisoprolol, set: setBisoprolol, dose: bisoprololDose, setDose: setBisoprololDose, label: 'Bisoprolol', clsKey: 'bisoprolol' },
                        { val: metoprololSuccinate, set: setMetoprololSuccinate, dose: metoprololSuccinateDose, setDose: setMetoprololSuccinateDose, label: 'Metoprolol Succinate', clsKey: 'metoprolol' },
                        { val: nebivolol, set: setNebivolol, dose: nebivololDose, setDose: setNebivololDose, label: 'Nebivolol', clsKey: 'nebivolol' },
                        { val: betaBlockerOther, set: setBetaBlockerOther, dose: betaBlockerOtherDose, setDose: setBetaBlockerOtherDose, label: 'Other:', name: betaBlockerOtherName, setName: setBetaBlockerOtherName, isOther: true }
                      ].map((drug) => {
                        const errorKey = drug.label === 'Metoprolol Succinate' ? 'metoprololSuccinateDose' : (drug.label === 'Carvedilol' ? 'carvedilolDose' : (drug.label === 'Bisoprolol' ? 'bisoprololDose' : (drug.label === 'Nebivolol' ? 'nebivololDose' : '')));
                        return renderDrugRow(drug, errorKey);
                      })}
                    </div>
                    <div className="lg:col-span-4 p-3 bg-white border border-slate-200 rounded-lg space-y-2">
                      <span className="block font-bold text-slate-700 uppercase text-[10px] tracking-wider mb-1">Contraindication / Reason Not Prescribed:</span>
                      <div className="grid grid-cols-2 gap-2">
                        {[
                          { val: betaNotUsedBradycardia, set: setBetaNotUsedBradycardia, label: 'Bradycardia' },
                          { val: betaNotUsedHeartBlocks, set: setBetaNotUsedHeartBlocks, label: 'Heart blocks' },
                          { val: betaNotUsedCopdAsthma, set: setBetaNotUsedCopdAsthma, label: 'COPD/Asthma' },
                          { val: betaNotUsedHypotension, set: setBetaNotUsedHypotension, label: 'Hypotension' },
                          { val: betaNotUsedOther, set: setBetaNotUsedOther, label: 'Other' }
                        ].map((item) => (
                          <label key={item.label} className="flex items-center gap-1.5 cursor-pointer text-slate-700">
                            <input disabled={readOnly}
                              type="checkbox"
                              checked={item.val === 'Yes'}
                              onChange={(e) => item.set(e.target.checked ? 'Yes' : 'No')}
                              className={CHECKBOX_STYLES}
                            />
                            <span>{item.label}</span>
                          </label>
                        ))}
                      </div>
                      {betaNotUsedOther === 'Yes' && (
                        <div className="mt-2">
                          <input disabled={readOnly}
                            type="text"
                            value={betaNotUsedOtherReason ?? ''}
                            onChange={(e) => setBetaNotUsedOtherReason(e.target.value)}
                            className={INPUT_NORMAL_STYLES}
                            placeholder="Specify reason..."
                          />
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {/* ACE Inhibitors Row */}
                <div className="bg-white p-3.5 space-y-3" id="drugAceInhibitor">
                  <div className="flex justify-between items-center border-b border-slate-200 pb-2">
                    <span className={SUBSECTION_HEADER_STYLES + ' border-0 pb-0 mb-0'}>ACE Inhibitor Therapy</span>
                    {formErrors.aceInhibitor && (
                      <span className="text-red-500 text-xs font-bold">{formErrors.aceInhibitor}</span>
                    )}
                  </div>
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                    <div className="lg:col-span-8 grid grid-cols-1 md:grid-cols-2 gap-x-4 gap-y-2">
                      {[
                        { val: enalapril, set: setEnalapril, dose: enalaprilDose, setDose: setEnalaprilDose, label: 'Enalapril', clsKey: 'enalapril' },
                        { val: ramipril, set: setRamipril, dose: ramiprilDose, setDose: setRamiprilDose, label: 'Ramipril', clsKey: 'ramipril' },
                        { val: lisinopril, set: setLisinopril, dose: lisinoprilDose, setDose: setLisinoprilDose, label: 'Lisinopril', clsKey: 'lisinopril' },
                        { val: perindopril, set: setPerindopril, dose: perindoprilDose, setDose: setPerindoprilDose, label: 'Perindopril', clsKey: 'perindopril' },
                        { val: aceOther, set: setAceOther, dose: aceOtherDose, setDose: setAceOtherDose, label: 'Other:', name: aceOtherName, setName: setAceOtherName, isOther: true }
                      ].map((drug) => {
                        const errorKey = drug.label === 'Enalapril' ? 'enalaprilDose' : (drug.label === 'Ramipril' ? 'ramiprilDose' : (drug.label === 'Lisinopril' ? 'lisinoprilDose' : (drug.label === 'Perindopril' ? 'perindoprilDose' : (drug.isOther ? 'aceOtherDose' : ''))));
                        return renderDrugRow(drug, errorKey);
                      })}
                    </div>
                    <div className="lg:col-span-4 p-3 bg-white border border-slate-200 rounded-lg space-y-2">
                      <span className="block font-bold text-slate-700 uppercase text-[10px] tracking-wider mb-1">Contraindication / Reason Not Prescribed:</span>
                      <div className="grid grid-cols-2 gap-2">
                        {[
                          { val: aceNotUsedElevatedCreatinine, set: setAceNotUsedElevatedCreatinine, label: 'Renal Failure (Elevated Cr)' },
                          { val: aceNotUsedHyperkalemia, set: setAceNotUsedHyperkalemia, label: 'Hyperkalemia' },
                          { val: aceNotUsedCough, set: setAceNotUsedCough, label: 'Intolerable Cough' },
                          { val: aceNotUsedHypotension, set: setAceNotUsedHypotension, label: 'Hypotension' },
                          { val: aceNotUsedOther, set: setAceNotUsedOther, label: 'Other' }
                        ].map((item) => (
                          <label key={item.label} className="flex items-center gap-1.5 cursor-pointer text-slate-700">
                            <input disabled={readOnly}
                              type="checkbox"
                              checked={item.val === 'Yes'}
                              onChange={(e) => item.set(e.target.checked ? 'Yes' : 'No')}
                              className={CHECKBOX_STYLES}
                            />
                            <span>{item.label}</span>
                          </label>
                        ))}
                      </div>
                      {aceNotUsedOther === 'Yes' && (
                        <div className="mt-2">
                          <input disabled={readOnly}
                            type="text"
                            value={aceNotUsedOtherReason ?? ''}
                            onChange={(e) => setAceNotUsedOtherReason(e.target.value)}
                            className={INPUT_NORMAL_STYLES}
                            placeholder="Specify reason..."
                          />
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {/* ARBs Row */}
                <div className="bg-white p-3.5 space-y-3" id="drugArb">
                  <div className="flex justify-between items-center border-b border-slate-200 pb-2">
                    <span className={SUBSECTION_HEADER_STYLES + ' border-0 pb-0 mb-0'}>Angiotensin Receptor Blocker (ARB)</span>
                    {formErrors.arb && (
                      <span className="text-red-500 text-xs font-bold">{formErrors.arb}</span>
                    )}
                  </div>
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                    <div className="lg:col-span-8 grid grid-cols-1 md:grid-cols-2 gap-x-4 gap-y-2">
                      {[
                        { val: valsartan, set: setValsartan, dose: valsartanDose, setDose: setValsartanDose, label: 'Valsartan', clsKey: 'valsartan' },
                        { val: losartan, set: setLosartan, dose: losartanDose, setDose: setLosartanDose, label: 'Losartan', clsKey: 'losartan' },
                        { val: telmisartan, set: setTelmisartan, dose: telmisartanDose, setDose: setTelmisartanDose, label: 'Telmisartan', clsKey: 'telmisartan' },
                        { val: olmesartan, set: setOlmesartan, dose: olmesartanDose, setDose: setOlmesartanDose, label: 'Olmesartan', clsKey: 'olmesartan' },
                        { val: arbOther, set: setArbOther, dose: arbOtherDose, setDose: setArbOtherDose, label: 'Other:', name: arbOtherName, setName: setArbOtherName, isOther: true }
                      ].map((drug) => {
                        const errorKey = drug.label === 'Valsartan' ? 'valsartanDose' : (drug.label === 'Losartan' ? 'losartanDose' : (drug.label === 'Telmisartan' ? 'telmisartanDose' : (drug.label === 'Olmesartan' ? 'olmesartanDose' : (drug.isOther ? 'arbOtherDose' : ''))));
                        return renderDrugRow(drug, errorKey);
                      })}
                    </div>
                    <div className="lg:col-span-4 p-3 bg-white border border-slate-200 rounded-lg space-y-2">
                      <span className="block font-bold text-slate-700 uppercase text-[10px] tracking-wider mb-1">Contraindication / Reason Not Prescribed:</span>
                      <div className="grid grid-cols-2 gap-2">
                        {[
                          { val: arbNotUsedElevatedCreatinine, set: setArbNotUsedElevatedCreatinine, label: 'Renal Failure (Elevated Cr)' },
                          { val: arbNotUsedHyperkalemia, set: setArbNotUsedHyperkalemia, label: 'Hyperkalemia' },
                          { val: arbNotUsedHypotension, set: setArbNotUsedHypotension, label: 'Hypotension' },
                          { val: arbNotUsedOther, set: setArbNotUsedOther, label: 'Others' }
                        ].map((item) => (
                          <label key={item.label} className="flex items-center gap-1.5 cursor-pointer text-slate-700">
                            <input disabled={readOnly}
                              type="checkbox"
                              checked={item.val === 'Yes'}
                              onChange={(e) => item.set(e.target.checked ? 'Yes' : 'No')}
                              className={CHECKBOX_STYLES}
                            />
                            <span>{item.label}</span>
                          </label>
                        ))}
                      </div>
                      {arbNotUsedOther === 'Yes' && (
                        <div className="mt-2">
                          <input disabled={readOnly}
                            type="text"
                            value={arbNotUsedOtherReason ?? ''}
                            onChange={(e) => setArbNotUsedOtherReason(e.target.value)}
                            className={INPUT_NORMAL_STYLES}
                            placeholder="Specify reason..."
                          />
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {/* Aldosterone Antagonists Row */}
                <div className="bg-white" id="drugAldosterone">
                  <div className="bg-slate-100 px-3 py-1.5 flex justify-between items-center border-b border-slate-200">
                    <span className="font-bold text-slate-800 text-[11px] uppercase">Aldosterone Antagonist</span>
                    {formErrors.aldosterone && (
                      <span className="text-red-500 text-[10px] font-bold block">{formErrors.aldosterone}</span>
                    )}
                  </div>
                  <div className={`grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-slate-200 ${formErrors.aldosterone ? 'bg-red-50/20' : ''}`}>
                    <div className="lg:col-span-8 p-3 grid grid-cols-1 md:grid-cols-2 gap-x-4 gap-y-2">
                      {[
                        { val: spironolactone, set: setSpironolactone, dose: spironolactoneDose, setDose: setSpironolactoneDose, label: 'Spironolactone', clsKey: 'spironolactone' },
                        { val: eplerenone, set: setEplerenone, dose: eplerenoneDose, setDose: setEplerenoneDose, label: 'Eplerenone', clsKey: 'eplerenone' }
                      ].map((drug) => {
                        const errorKey = drug.label === 'Spironolactone' ? 'spironolactoneDose' : (drug.label === 'Eplerenone' ? 'eplerenoneDose' : '');
                        return renderDrugRow(drug, errorKey);
                      })}
                    </div>
                    <div className="lg:col-span-4 p-3 bg-white space-y-2">
                      <span className="block font-semibold text-slate-500 uppercase text-[9px] mb-1">Contraindication/reason not used:</span>
                      <div className="grid grid-cols-2 gap-1.5">
                        {[
                          { val: aldosteroneNotUsedHyperkalemia, set: setAldosteroneNotUsedHyperkalemia, label: 'Hyperkalemia' },
                          { val: aldosteroneNotUsedHyponatremia, set: setAldosteroneNotUsedHyponatremia, label: 'Hyponatremia' },
                          { val: aldosteroneNotUsedElevatedCreatinine, set: setAldosteroneNotUsedElevatedCreatinine, label: 'Elevated creatinine (Renal failure)' },
                          { val: aldosteroneNotUsedOther, set: setAldosteroneNotUsedOther, label: 'Other' }
                        ].map((item) => (
                          <label key={item.label} className="flex items-start gap-1.5 cursor-pointer text-slate-700">
                            <input disabled={readOnly}
                              type="checkbox"
                              checked={item.val === 'Yes'}
                              onChange={(e) => item.set(e.target.checked ? 'Yes' : 'No')}
                              className="rounded border-slate-300 text-teal-600 focus:ring-teal-500 w-3.5 h-3.5 mt-0.5"
                            />
                            <span>{item.label}</span>
                          </label>
                        ))}
                      </div>
                      <div className="mt-1.5">
                        <input disabled={readOnly || aldosteroneNotUsedOther !== 'Yes'}
                          type="text"
                          value={aldosteroneNotUsedOtherReason ?? ''}
                          onChange={(e) => setAldosteroneNotUsedOtherReason(e.target.value)}
                          className="border border-slate-300 rounded p-1 text-xs w-full focus:border-teal-600 focus:ring-teal-600 focus:outline-none disabled:bg-slate-100 disabled:text-slate-400"
                          placeholder="Specify other reason..."
                        />
                      </div>
                    </div>
                  </div>
                </div>

                {/* Hydralazine Row */}
                <div className="bg-white" id="drugHydralazine">
                  <div className="bg-slate-100 px-3 py-1.5 flex justify-between items-center border-b border-slate-200">
                    <span className="font-bold text-slate-800 text-[11px] uppercase">Hydralazine</span>
                    {formErrors.hydralazine && (
                      <span className="text-red-500 text-[10px] font-bold block">{formErrors.hydralazine}</span>
                    )}
                  </div>
                  <div className={`p-3 flex flex-col items-end justify-center ${formErrors.hydralazine ? 'bg-red-50/20' : ''}`}>
                    <div className="flex items-center gap-2 w-full justify-end">
                      <input disabled={readOnly}
                        type="text"
                        value={hydralazineName ?? ''}
                        onChange={(e) => setHydralazineName(e.target.value)}
                        className="border border-slate-300 rounded p-1 text-xs flex-1 min-w-[120px] focus:border-teal-600 focus:ring-teal-600 focus:outline-none disabled:bg-slate-100 disabled:text-slate-400"
                        placeholder="Details"
                      />
                      <div className="flex items-center gap-1.5 flex-shrink-0">
                        <input disabled={readOnly}
                          type="text"
                          value={hydralazineDose ?? ''}
                          onChange={(e) => handleDoseChange(e.target.value, setHydralazineDose, 'Hydralazine')}
                          className={`border border-slate-300 rounded p-1 text-xs w-24 focus:ring-0 outline-none text-right disabled:bg-slate-100 disabled:text-slate-400 ${doseErrors['Hydralazine'] ? 'border-red-500 bg-red-50 text-red-800 font-bold' : ''
                            }`}
                          placeholder="Dose"
                        />
                        <span className="text-[10px] text-slate-400 whitespace-nowrap flex-shrink-0 w-12 text-left">/per day</span>
                      </div>
                    </div>
                    {doseErrors['Hydralazine'] && (
                      <span className="text-red-500 text-[9px] block font-bold text-right w-full mt-0.5">{doseErrors['Hydralazine']}</span>
                    )}
                  </div>
                </div>

                {/* Nitrate Row */}
                <div className="bg-white" id="drugNitrate">
                  <div className="bg-slate-100 px-3 py-1.5 flex justify-between items-center border-b border-slate-200">
                    <span className="font-bold text-slate-800 text-[11px] uppercase">Nitrate</span>
                    {formErrors.nitrate && (
                      <span className="text-red-500 text-[10px] font-bold block">{formErrors.nitrate}</span>
                    )}
                  </div>
                  <div className={`p-3 space-y-3 ${formErrors.nitrate ? 'bg-red-50/20' : ''}`}>
                    {[
                      { val: nitrate1, set: setNitrate1, name: nitrate1Name, setName: setNitrate1Name, dose: nitrate1Dose, setDose: setNitrate1Dose, label: 'Nitrate 1' },
                      { val: nitrate2, set: setNitrate2, name: nitrate2Name, setName: setNitrate2Name, dose: nitrate2Dose, setDose: setNitrate2Dose, label: 'Nitrate 2' }
                    ].map((nitrate, idx) => (
                      <div key={idx} className="flex flex-wrap sm:flex-nowrap items-center gap-3 border-b border-slate-100 last:border-0 pb-2 last:pb-0 px-2">
                        <label className="flex items-center gap-1.5 cursor-pointer whitespace-nowrap min-w-[80px] flex-shrink-0">
                          <input disabled={readOnly}
                            type="checkbox"
                            checked={nitrate.val === 'Yes'}
                            onChange={(e) => {
                              const checked = e.target.checked;
                              nitrate.set(checked ? 'Yes' : 'No');
                              if (!checked) {
                                nitrate.setName('');
                                nitrate.setDose('');
                              }
                            }}
                            className="rounded border-slate-300 text-teal-600 focus:ring-teal-500 w-3.5 h-3.5 cursor-pointer accent-teal-600"
                          />
                          <span className="font-semibold text-slate-700">{nitrate.label}</span>
                        </label>

                        <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 w-full sm:flex-1 justify-end">
                          <input disabled={readOnly || nitrate.val !== 'Yes'}
                            type="text"
                            value={nitrate.name ?? ''}
                            onChange={(e) => nitrate.setName(e.target.value)}
                            className="border border-slate-300 rounded p-1 text-xs w-full sm:flex-1 sm:max-w-md focus:border-teal-600 focus:ring-teal-600 focus:outline-none disabled:bg-slate-100 disabled:text-slate-400"
                            placeholder={`${nitrate.label} Details`}
                          />
                          <div className="flex items-center gap-1 flex-shrink-0">
                            <input disabled={readOnly || nitrate.val !== 'Yes'}
                              type="text"
                              value={nitrate.dose ?? ''}
                              onChange={(e) => handleDoseChange(e.target.value, nitrate.setDose, `${nitrate.label.replace(' ', '')}Dose`)}
                              className="border border-slate-300 rounded p-1 text-xs w-24 focus:border-teal-600 focus:ring-teal-600 focus:outline-none text-right disabled:bg-slate-100 disabled:text-slate-400"
                              placeholder="Dose"
                            />
                            <span className="text-[10px] text-slate-400 whitespace-nowrap flex-shrink-0 w-12 text-left">/per day</span>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Anticoagulation Row */}
                <div className="bg-white" id="drugAnticoagulation">
                  <div className="bg-slate-100 px-3 py-1.5 flex justify-between items-center border-b border-slate-200">
                    <span className="font-bold text-slate-800 text-[11px] uppercase">Anticoagulation</span>
                    {formErrors.anticoagulation && (
                      <span className="text-red-500 text-[10px] font-bold block">{formErrors.anticoagulation}</span>
                    )}
                  </div>
                  <div className={`p-3 space-y-3 ${formErrors.anticoagulation ? 'bg-red-50/20' : ''}`}>
                    {/* Warfarin */}
                    <div className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 py-1 border-b border-slate-100/50 px-2">
                      <label className="flex items-center gap-1.5 cursor-pointer whitespace-nowrap min-w-fit flex-shrink-0">
                        <span className="font-semibold text-slate-700">Warfarin</span>
                      </label>
                      <div className="flex flex-col items-end justify-center flex-1 ml-auto">
                        <div className="flex items-center gap-2 w-full justify-end">
                          <div className="flex items-center gap-1 flex-1 min-w-[120px] justify-end">
                            <span className="text-xs text-slate-600 whitespace-nowrap">INR:</span>
                            <input disabled={readOnly}
                              type="text"
                              value={warfarinInr ?? ''}
                              onChange={(e) => handleFieldChange('inr', e.target.value, setWarfarinInr, (err) => { })}
                              className="border border-slate-300 rounded p-1 text-xs w-24 focus:border-teal-600 focus:ring-teal-600 focus:outline-none text-right disabled:bg-slate-100 disabled:text-slate-400"
                              placeholder="INR"
                            />
                          </div>
                          <div className="flex items-center gap-1 flex-shrink-0">
                            <span className="text-xs text-slate-600 whitespace-nowrap">Target INR:</span>
                            <input disabled={readOnly}
                              type="text"
                              value={warfarinTargetInr ?? ''}
                              onChange={(e) => setWarfarinTargetInr(e.target.value)}
                              className="border border-slate-300 rounded p-1 text-xs w-24 focus:border-teal-600 focus:ring-teal-600 focus:outline-none text-right disabled:bg-slate-100 disabled:text-slate-400"
                              placeholder="Target INR"
                            />
                            <span className="text-[10px] text-slate-400 whitespace-nowrap flex-shrink-0 w-12 text-left"></span>
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Vitamin K Inhibitor */}
                    <div className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 py-1 border-b border-slate-100/50 px-2">
                      <label className="flex items-center gap-1.5 cursor-pointer whitespace-nowrap min-w-fit flex-shrink-0">
                        <span className="font-semibold text-slate-700">Vitamin K Inhibitor</span>
                      </label>
                      <div className="flex flex-col items-end justify-center flex-1 ml-auto">
                        <div className="flex items-center gap-2 w-full justify-end">
                          <input disabled={readOnly}
                            type="text"
                            value={vitaminKInhibitorName ?? ''}
                            onChange={(e) => setVitaminKInhibitorName(e.target.value)}
                            className="border border-slate-300 rounded p-1 text-xs flex-1 min-w-[120px] focus:border-teal-600 focus:ring-teal-600 focus:outline-none disabled:bg-slate-100 disabled:text-slate-400"
                            placeholder="Name"
                          />
                          <div className="flex items-center gap-1 flex-shrink-0">
                            <input disabled={readOnly}
                              type="text"
                              value={vitaminKInhibitorDose ?? ''}
                              onChange={(e) => setVitaminKInhibitorDose(e.target.value)}
                              className="border border-slate-300 rounded p-1 text-xs w-24 focus:border-teal-600 focus:ring-teal-600 focus:outline-none text-right disabled:bg-slate-100 disabled:text-slate-400"
                              placeholder="Dose"
                            />
                            <span className="text-[10px] text-slate-400 whitespace-nowrap flex-shrink-0 w-12 text-left">/per day</span>
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* NOAC */}
                    <div className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 py-1 border-b border-slate-100/50 last:border-0 px-2">
                      <label className="flex items-center gap-1.5 cursor-pointer whitespace-nowrap min-w-fit flex-shrink-0">
                        <span className="font-semibold text-slate-700">NOAC</span>
                      </label>
                      <div className="flex flex-col items-end justify-center flex-1 ml-auto">
                        <div className="flex items-center gap-2 w-full justify-end">
                          <input disabled={readOnly}
                            type="text"
                            value={noacName ?? ''}
                            onChange={(e) => setNoacName(e.target.value)}
                            className="border border-slate-300 rounded p-1 text-xs flex-1 min-w-[120px] focus:border-teal-600 focus:ring-teal-600 focus:outline-none disabled:bg-slate-100 disabled:text-slate-400"
                            placeholder="Name"
                          />
                          <div className="flex items-center gap-1 flex-shrink-0">
                            <input disabled={readOnly}
                              type="text"
                              value={noacDose ?? ''}
                              onChange={(e) => setNoacDose(e.target.value)}
                              className="border border-slate-300 rounded p-1 text-xs w-24 focus:border-teal-600 focus:ring-teal-600 focus:outline-none text-right disabled:bg-slate-100 disabled:text-slate-400"
                              placeholder="Dose"
                            />
                            <span className="text-[10px] text-slate-400 whitespace-nowrap flex-shrink-0 w-12 text-left">/per day</span>
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Acitrom, UFH, LMWH */}
                    <div className="space-y-2">
                      {[
                        { val: acitrom, set: setAcitrom, dose: acitromDose, setDose: setAcitromDose, label: 'Acitrom', clsKey: 'acitrom' },
                        { val: ufh, set: setUfh, dose: ufhDose, setDose: setUfhDose, label: 'UFH', clsKey: 'ufh', unit: 'units/day' },
                        { val: lmwh, set: setLmwh, dose: lmwhDose, setDose: setLmwhDose, label: 'LMWH', clsKey: 'lmwh' }
                      ].map((drug) => {
                        const errorKey = drug.label === 'Acitrom' ? 'acitromDose' : (drug.label === 'UFH' ? 'ufhDose' : (drug.label === 'LMWH' ? 'lmwhDose' : ''));
                        return renderDrugRow(drug, errorKey);
                      })}
                    </div>
                  </div>
                </div>

                {/* Antiplatelets Row */}
                <div className="bg-white" id="drugAntiplatelet">
                  <div className="bg-slate-100 px-3 py-1.5 flex justify-between items-center border-b border-slate-200">
                    <span className="font-bold text-slate-800 text-[11px] uppercase">Anti-platelet</span>
                    {formErrors.antiplatelet && (
                      <span className="text-red-500 text-[10px] font-bold block">{formErrors.antiplatelet}</span>
                    )}
                  </div>
                  <div className={`p-3.5 grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-2 ${formErrors.antiplatelet ? 'bg-red-50/20' : ''}`}>
                    {[
                      { val: aspirin, set: setAspirin, dose: aspirinDose, setDose: setAspirinDose, label: 'Aspirin', clsKey: 'aspirin' },
                      { val: clopidogrel, set: setClopidogrel, dose: clopidogrelDose, setDose: setClopidogrelDose, label: 'Clopidogrel', clsKey: 'clopidogrel' },
                      { val: prasugrel, set: setPrasugrel, dose: prasugrelDose, setDose: setPrasugrelDose, label: 'Prasugrel', clsKey: 'prasugrel' },
                      { val: ticagrelor, set: setTicagrelor, dose: ticagrelorDose, setDose: setTicagrelorDose, label: 'Ticagrelor', clsKey: 'ticagrelor' }
                    ].map((drug) => {
                      const errorKey = drug.label === 'Aspirin' ? 'aspirinDose' : (drug.label === 'Clopidogrel' ? 'clopidogrelDose' : (drug.label === 'Prasugrel' ? 'prasugrelDose' : (drug.label === 'Ticagrelor' ? 'ticagrelorDose' : '')));
                      return renderDrugRow(drug, errorKey);
                    })}
                  </div>
                </div>

                {/* Antiarrhythmics Row */}
                <div className="bg-white" id="drugAntiarrhythmic">
                  <div className="bg-slate-100 px-3 py-1.5 flex justify-between items-center border-b border-slate-200">
                    <span className="font-bold text-slate-800 text-[11px] uppercase">Antiarrhythmic</span>
                    {formErrors.antiarrhythmic && (
                      <span className="text-red-500 text-[10px] font-bold block">{formErrors.antiarrhythmic}</span>
                    )}
                  </div>
                  <div className={`p-3.5 grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-2 ${formErrors.antiarrhythmic ? 'bg-red-50/20' : ''}`}>
                    {[
                      { val: amiodarone, set: setAmiodarone, dose: amiodaroneDose, setDose: setAmiodaroneDose, label: 'Amiodarone', clsKey: 'amiodarone' },
                      { val: antiarrhythmicOther, set: setAntiarrhythmicOther, dose: antiarrhythmicOtherDose, setDose: setAntiarrhythmicOtherDose, label: 'Other:', name: antiarrhythmicOtherName, setName: setAntiarrhythmicOtherName, isOther: true }
                    ].map((drug) => {
                      const errorKey = drug.label === 'Amiodarone' ? 'amiodaroneDose' : (drug.isOther ? 'antiarrhythmicOtherDose' : '');
                      return renderDrugRow(drug, errorKey);
                    })}
                  </div>
                </div>

                {/* Diuretics Row */}
                <div className="bg-white" id="drugDiuretic">
                  <div className="bg-slate-100 px-3 py-1.5 flex justify-between items-center border-b border-slate-200">
                    <span className="font-bold text-slate-800 text-[11px] uppercase">Diuretic</span>
                    {formErrors.diuretic && (
                      <span className="text-red-500 text-[10px] font-bold block">{formErrors.diuretic}</span>
                    )}
                  </div>
                  <div className={`grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-slate-200 ${formErrors.diuretic ? 'bg-red-50/20' : ''}`}>
                    <div className="lg:col-span-8 p-3.5 grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-2">
                      {[
                        { val: furosemide, set: setFurosemide, dose: furosemideDose, setDose: setFurosemideDose, label: 'Furosemide', clsKey: 'furosemide' },
                        { val: torsemide, set: setTorsemide, dose: torsemideDose, setDose: setTorsemideDose, label: 'Torsemide', clsKey: 'torsemide' },
                        { val: metolazone, set: setMetolazone, dose: metolazoneDose, setDose: setMetolazoneDose, label: 'Metolazone', clsKey: 'metolazone' },
                        { val: diureticOther, set: setDiureticOther, dose: diureticOtherDose, setDose: setDiureticOtherDose, label: 'Other:', name: diureticOtherName, setName: setDiureticOtherName, isOther: true }
                      ].map((drug) => {
                        const errorKey = drug.label === 'Furosemide' ? 'furosemideDose' : (drug.label === 'Torsemide' ? 'torsemideDose' : (drug.label === 'Metolazone' ? 'metolazoneDose' : (drug.isOther ? 'diureticOtherDose' : '')));
                        return renderDrugRow(drug, errorKey);
                      })}
                    </div>
                    <div className="lg:col-span-4 p-3 bg-white space-y-2">
                      <span className="block font-semibold text-slate-500 uppercase text-[9px] mb-1">Contraindication/reason not used:</span>
                      <div className="grid grid-cols-2 gap-1.5">
                        {[
                          { val: diureticNotUsedHyponatremia, set: setDiureticNotUsedHyponatremia, label: 'Hyponatremia' },
                          { val: diureticNotUsedHypokalemia, set: setDiureticNotUsedHypokalemia, label: 'Hypokalemia' },
                          { val: diureticNotUsedWorseningRenalFailure, set: setDiureticNotUsedWorseningRenalFailure, label: 'Worsening renal failure' },
                          { val: diureticNotUsedHypotension, set: setDiureticNotUsedHypotension, label: 'Hypotension' },
                          { val: diureticNotUsedOther, set: setDiureticNotUsedOther, label: 'Other' }
                        ].map((item) => (
                          <label key={item.label} className="flex items-start gap-1.5 cursor-pointer text-slate-700">
                            <input disabled={readOnly}
                              type="checkbox"
                              checked={item.val === 'Yes'}
                              onChange={(e) => item.set(e.target.checked ? 'Yes' : 'No')}
                              className="rounded border-slate-300 text-teal-600 focus:ring-teal-500 w-3.5 h-3.5 mt-0.5"
                            />
                            <span>{item.label}</span>
                          </label>
                        ))}
                      </div>
                      <div className="mt-1.5">
                        <input disabled={readOnly || diureticNotUsedOther !== 'Yes'}
                          type="text"
                          value={diureticNotUsedOtherReason ?? ''}
                          onChange={(e) => setDiureticNotUsedOtherReason(e.target.value)}
                          className="border border-slate-300 rounded p-1 text-xs w-full focus:border-teal-600 focus:ring-teal-600 focus:outline-none disabled:bg-slate-100 disabled:text-slate-400"
                          placeholder="Specify other reason..."
                        />
                      </div>
                    </div>
                  </div>
                </div>

                {/* Digoxin Row */}
                <div className="bg-white" id="drugDigoxin">
                  <div className="bg-slate-100 px-3 py-1.5 flex justify-between items-center border-b border-slate-200">
                    <span className="font-bold text-slate-800 text-[11px] uppercase">Digoxin</span>
                    {formErrors.digoxin && (
                      <span className="text-red-500 text-[10px] font-bold block">{formErrors.digoxin}</span>
                    )}
                  </div>
                  <div className={`p-3 ${formErrors.digoxin ? 'bg-red-50/20' : ''}`}>
                    {renderDrugRow({ val: digoxin, set: setDigoxin, dose: digoxinDose, setDose: setDigoxinDose, label: 'Digoxin', name: digoxinName, setName: setDigoxinName, clsKey: 'digoxin' }, 'digoxinDose')}
                  </div>
                </div>

                {/* Ivabradine Row */}
                <div className="bg-white" id="drugIvabradine">
                  <div className="bg-slate-100 px-3 py-1.5 flex justify-between items-center border-b border-slate-200">
                    <span className="font-bold text-slate-800 text-[11px] uppercase">Ivabradine</span>
                    {formErrors.ivabradine && (
                      <span className="text-red-500 text-[10px] font-bold block">{formErrors.ivabradine}</span>
                    )}
                  </div>
                  <div className={`p-3 ${formErrors.ivabradine ? 'bg-red-50/20' : ''}`}>
                    {renderDrugRow({ val: ivabradine, set: setIvabradine, dose: ivabradineDose, setDose: setIvabradineDose, label: 'Ivabradine', isOther: true, clsKey: 'ivabradine' }, 'ivabradineDose')}
                  </div>
                </div>

                {/* Statins Row */}
                <div className="bg-white" id="drugStatins">
                  <div className="bg-slate-100 px-3 py-1.5 flex justify-between items-center border-b border-slate-200">
                    <span className="font-bold text-slate-800 text-[11px] uppercase">Statins</span>
                    {formErrors.statins && (
                      <span className="text-red-500 text-[10px] font-bold block">{formErrors.statins}</span>
                    )}
                  </div>
                  <div className={`p-3.5 grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-2 ${formErrors.statins ? 'bg-red-50/20' : ''}`}>
                    {[
                      { val: atorvastatin, set: setAtorvastatin, dose: atorvastatinDose, setDose: setAtorvastatinDose, label: 'Atorvastatin', clsKey: 'atorvastatin' },
                      { val: simvastatin, set: setSimvastatin, dose: simvastatinDose, setDose: setSimvastatinDose, label: 'Simvastatin', clsKey: 'simvastatin' },
                      { val: rosuvastatin, set: setRosuvastatin, dose: rosuvastatinDose, setDose: setRosuvastatinDose, label: 'Rosuvastatin', clsKey: 'rosuvastatin' }
                    ].map((drug) => {
                      const errorKey = drug.label === 'Atorvastatin' ? 'atorvastatinDose' : (drug.label === 'Simvastatin' ? 'simvastatinDose' : (drug.label === 'Rosuvastatin' ? 'rosuvastatinDose' : ''));
                      return renderDrugRow(drug, errorKey);
                    })}
                  </div>
                </div>

                {/* Antidiabetics Row */}
                <div className="bg-white" id="drugAntidiabetics">
                  <div className="bg-slate-100 px-3 py-1.5 flex justify-between items-center border-b border-slate-200">
                    <span className="font-bold text-slate-800 text-[11px] uppercase">Antidiabetics</span>
                    {formErrors.antidiabetics && (
                      <span className="text-red-500 text-[10px] font-bold block">{formErrors.antidiabetics}</span>
                    )}
                  </div>
                  <div className={`p-3.5 grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-2 ${formErrors.antidiabetics ? 'bg-red-50/20' : ''}`}>
                    {[
                      { val: sulfonylureas, set: setSulfonylureas, dose: sulfonylureasDose, setDose: setSulfonylureasDose, label: 'Sulfonylureas', clsKey: 'sulfonylureas' },
                      { val: metformin, set: setMetformin, dose: metforminDose, setDose: setMetforminDose, label: 'Metformin', clsKey: 'metformin' },
                      { val: glitazone, set: setGlitazone, dose: glitazoneDose, setDose: setGlitazoneDose, label: 'Glitazone', clsKey: 'glitazone' },
                      { val: gliptin, set: setGliptin, dose: gliptinDose, setDose: setGliptinDose, label: 'Gliptin', clsKey: 'gliptin' },
                      { val: acarboseDerivative, set: setAcarboseDerivative, dose: acarboseDerivativeDose, setDose: setAcarboseDerivativeDose, label: 'Acarbose Derivative', clsKey: 'acarbose' },
                      { val: humanInsulin, set: setHumanInsulin, dose: humanInsulinDose, setDose: setHumanInsulinDose, label: 'Human Insulin', unit: 'units/day', clsKey: 'insulin' },
                      { val: syntheticInsulin, set: setSyntheticInsulin, dose: syntheticInsulinDose, setDose: setSyntheticInsulinDose, label: 'Synthetic Insulin', unit: 'units/day', clsKey: 'insulin' }
                    ].map((drug) => {
                      const errorKey = drug.label === 'Sulfonylureas' ? 'sulfonylureasDose' : (drug.label === 'Metformin' ? 'metforminDose' : (drug.label === 'Glitazone' ? 'glitazoneDose' : (drug.label === 'Gliptin' ? 'gliptinDose' : (drug.label === 'Acarbose Derivative' ? 'acarboseDerivativeDose' : (drug.label === 'Human Insulin' ? 'humanInsulinDose' : (drug.label === 'Synthetic Insulin' ? 'syntheticInsulinDose' : ''))))));
                      return renderDrugRow(drug, errorKey);
                    })}
                  </div>
                </div>

                {/* Other Row */}
                <div className="bg-white" id="drugOther">
                  <div className="bg-slate-100 px-3 py-1.5 flex justify-between items-center border-b border-slate-200">
                    <span className="font-bold text-slate-800 text-[11px] uppercase">Other</span>
                  </div>
                  <div className="p-3 space-y-3">
                    {renderDrugRow({
                      val: antihypertensiveName || antihypertensiveDose ? 'Yes' : 'No',
                      set: () => { },
                      dose: antihypertensiveDose,
                      setDose: setAntihypertensiveDose,
                      label: 'Anti-hypertensive',
                      name: antihypertensiveName,
                      setName: setAntihypertensiveName,
                      clsKey: 'antihypertensive',
                      unit: 'mg/day'
                    }, 'antihypertensiveDose')}

                    {renderDrugRow({
                      val: (thyroxineName || thyroxineDose) ? 'Yes' : 'No',
                      set: () => { },
                      dose: thyroxineDose,
                      setDose: setThyroxineDose,
                      label: 'Thyroxine',
                      name: thyroxineName,
                      setName: setThyroxineName,
                      clsKey: 'thyroxine',
                      unit: 'mcg/day'
                    }, 'thyroxineDose')}

                    {/* Custom Other Medications 1 - 4 */}
                    {[
                      { val: otherMedication1, set: setOtherMedication1, name: otherMedication1Name, setName: setOtherMedication1Name, dose: otherMedication1Dose, setDose: setOtherMedication1Dose, label: 'Other Medication 1', isOther: true },
                      { val: otherMedication2, set: setOtherMedication2, name: otherMedication2Name, setName: setOtherMedication2Name, dose: otherMedication2Dose, setDose: setOtherMedication2Dose, label: 'Other Medication 2', isOther: true },
                      { val: otherMedication3, set: setOtherMedication3, name: otherMedication3Name, setName: setOtherMedication3Name, dose: otherMedication3Dose, setDose: setOtherMedication3Dose, label: 'Other Medication 3', isOther: true },
                      { val: otherMedication4, set: setOtherMedication4, name: otherMedication4Name, setName: setOtherMedication4Name, dose: otherMedication4Dose, setDose: setOtherMedication4Dose, label: 'Other Medication 4', isOther: true }
                    ].map((drug, idx) => (
                      <div key={idx} className="flex flex-wrap sm:flex-nowrap items-center gap-3 pt-2 border-t border-slate-100 last:border-0 px-2">
                        <label className="flex items-center gap-1.5 cursor-pointer whitespace-nowrap flex-shrink-0">
                          <input disabled={readOnly}
                            type="checkbox"
                            checked={drug.val === 'Yes'}
                            onChange={(e) => {
                              const checked = e.target.checked;
                              drug.set(checked ? 'Yes' : 'No');
                              if (!checked) {
                                drug.setName('');
                                drug.setDose('');
                              }
                            }}
                            className="rounded border-slate-300 text-teal-600 focus:ring-teal-500 w-3.5 h-3.5 cursor-pointer accent-teal-600"
                          />
                          <span className="font-semibold text-slate-700">{drug.label}</span>
                        </label>
                        <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 w-full sm:flex-1 justify-end">
                          <input disabled={readOnly || drug.val !== 'Yes'}
                            type="text"
                            value={drug.name ?? ''}
                            onChange={(e) => drug.setName(e.target.value)}
                            className="border border-slate-300 rounded p-1 text-xs w-full sm:flex-1 sm:max-w-md focus:border-teal-600 focus:ring-teal-600 focus:outline-none disabled:bg-slate-100 disabled:text-slate-400"
                            placeholder={`Other Medication ${idx + 1} Name`}
                          />
                          <div className="flex items-center gap-1 flex-shrink-0">
                            <input disabled={readOnly || drug.val !== 'Yes'}
                              type="text"
                              value={drug.dose ?? ''}
                              onChange={(e) => handleDoseChange(e.target.value, drug.setDose, drug.label)}
                              className="border border-slate-300 rounded p-1 text-xs w-24 focus:border-teal-600 focus:ring-teal-600 focus:outline-none text-right disabled:bg-slate-100 disabled:text-slate-400"
                              placeholder="Dose"
                            />
                            <span className="text-[10px] text-slate-400 whitespace-nowrap flex-shrink-0 w-12 text-left">/per day</span>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

              </div>
            </div>
          </SectionCard>   {/* 7. Device Therapy */}
          <SectionCard title="7. Device Therapy">
            <div className="border border-slate-300 rounded-lg overflow-hidden text-xs bg-white divide-y divide-slate-300">

              {/* Current Device Therapy */}
              <div className={`grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-slate-200 ${formErrors.currentDevice ? 'border border-red-500 bg-red-50/20' : ''}`} id="currentDeviceBlock">
                <div className="lg:col-span-3 bg-slate-50/70 p-3 flex flex-col justify-center">
                  <span className="font-bold text-slate-800 text-[11px] uppercase">Current Device Therapy</span>
                  {formErrors.currentDevice && (
                    <span className="text-red-500 text-[10px] font-bold block mt-1">{formErrors.currentDevice}</span>
                  )}
                </div>
                <div className="lg:col-span-9 p-3 space-y-3">
                  <div className="flex items-center gap-6 pb-2 border-b border-slate-100">
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <input disabled={readOnly}
                        type="checkbox"
                        checked={currentDeviceNone === 'Yes'}
                        onChange={(e) => {
                          const val = e.target.checked ? 'Yes' : 'No';
                          setCurrentDeviceNone(val);
                          if (val === 'Yes') {
                            setCurrentDeviceYes('No');
                            setCurrentCrtP('No');
                            setCurrentCrtD('No');
                            setCurrentIcdSc('No');
                            setCurrentIcdDc('No');
                            setCurrentDualChamberPacemaker('No');
                            setCurrentSingleChamberPacemaker('No');
                            setCurrentDeviceOther('No');
                            setCurrentDeviceOtherName('');
                            setCurrentDeviceBrand('');
                          }
                        }}
                        className="rounded border-slate-300 text-teal-600 focus:ring-teal-500 w-3.5 h-3.5"
                      />
                      <span className="font-medium text-slate-700">No Device</span>
                    </label>
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <input disabled={readOnly}
                        type="checkbox"
                        checked={currentDeviceYes === 'Yes'}
                        onChange={(e) => {
                          const val = e.target.checked ? 'Yes' : 'No';
                          setCurrentDeviceYes(val);
                          if (val === 'Yes') {
                            setCurrentDeviceNone('No');
                          }
                        }}
                        className="rounded border-slate-300 text-teal-600 focus:ring-teal-500 w-3.5 h-3.5"
                      />
                      <span className="font-medium text-slate-700">Yes, Has Device</span>
                    </label>
                  </div>

                  <div className="space-y-3">
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                      {[
                        { val: currentCrtP, set: setCurrentCrtP, label: 'CRT-P' },
                        { val: currentCrtD, set: setCurrentCrtD, label: 'CRT-D' },
                        { val: currentIcdSc, set: setCurrentIcdSc, label: 'ICD-SC' },
                        { val: currentIcdDc, set: setCurrentIcdDc, label: 'ICD-DC' },
                        { val: currentDualChamberPacemaker, set: setCurrentDualChamberPacemaker, label: 'Dual Chamber Pacer Mode' },
                        { val: currentSingleChamberPacemaker, set: setCurrentSingleChamberPacemaker, label: 'Single Chamber Pacer Mode' },
                        { val: currentDeviceOther, set: setCurrentDeviceOther, label: 'Other', isOther: true }
                      ].map((device) => (
                        <div key={device.label} className="flex items-center gap-2 py-0.5 col-span-1 sm:col-span-2">
                          <label className="flex items-center gap-1.5 cursor-pointer whitespace-nowrap">
                            <input disabled={readOnly || currentDeviceYes !== 'Yes'}
                              type="checkbox"
                              checked={device.val === 'Yes'}
                              onChange={(e) => {
                                const checked = e.target.checked;
                                device.set(checked ? 'Yes' : 'No');
                                if (!checked && device.isOther) {
                                  setCurrentDeviceOtherName('');
                                }
                              }}
                              className="rounded border-slate-300 text-teal-600 focus:ring-teal-500 w-3.5 h-3.5"
                            />
                            <span className="text-slate-700">{device.label}</span>
                          </label>
                          {device.isOther && (
                            <input disabled={readOnly || device.val !== 'Yes'}
                              type="text"
                              value={currentDeviceOtherName ?? ''}
                              onChange={(e) => setCurrentDeviceOtherName(e.target.value)}
                              className="border border-slate-300 rounded p-1 text-xs flex-1 max-w-md focus:border-teal-600 focus:ring-teal-600 focus:outline-none disabled:bg-slate-100 disabled:text-slate-400"
                              placeholder="Specify device..."
                            />
                          )}
                        </div>
                      ))}
                    </div>
                    <div>
                      <label className="form-field-label">Device Brand / Model</label>
                      <input type="text"
                        disabled={readOnly || currentDeviceYes !== 'Yes'}
                        value={currentDeviceBrand ?? ''}
                        onChange={(e) => setCurrentDeviceBrand(e.target.value)}
                        className="border border-slate-300 rounded p-1.5 text-xs w-full max-w-md focus:border-teal-600 focus:ring-teal-600 focus:outline-none"
                        placeholder="E.g. Medtronic, Boston Scientific"
                      />
                    </div>
                  </div>
                </div>
              </div>

              {/* Eligibility for device therapy */}
              <div className={`grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-slate-200 ${formErrors.eligibleDevice ? 'border border-red-500 bg-red-50/20' : ''}`} id="eligibleDeviceBlock">
                <div className="lg:col-span-3 bg-slate-50/70 p-3 flex flex-col justify-center">
                  <span className="font-bold text-slate-800 text-[11px] uppercase">Eligibility for Device Therapy</span>
                  {formErrors.eligibleDevice && (
                    <span className="text-red-500 text-[10px] font-bold block mt-1">{formErrors.eligibleDevice}</span>
                  )}
                </div>
                <div className="lg:col-span-9 p-3 space-y-3">
                  <div className="flex items-center gap-6 pb-2 border-b border-slate-100">
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <input disabled={readOnly}
                        type="checkbox"
                        checked={eligibleNo === 'Yes'}
                        onChange={(e) => {
                          const val = e.target.checked ? 'Yes' : 'No';
                          setEligibleNo(val);
                          if (val === 'Yes') {
                            setEligibleYes('No');
                            setEligibleCrtP('No');
                            setEligibleCrtD('No');
                            setEligibleIcdSc('No');
                            setEligibleIcdDc('No');
                            setEligibleDualChamberPacemaker('No');
                            setEligibleSingleChamberPacemaker('No');
                            setEligibleOther('No');
                            setEligibleOtherName('');
                            setEligibleDeviceBrand('');
                            setPatientAcceptanceYes('No');
                            setPatientAcceptanceNo('No');
                            setPatientAcceptanceReason('');
                          }
                        }}
                        className="rounded border-slate-300 text-teal-600 focus:ring-teal-500 w-3.5 h-3.5"
                      />
                      <span className="font-medium text-slate-700">Not Eligible</span>
                    </label>
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <input disabled={readOnly}
                        type="checkbox"
                        checked={eligibleYes === 'Yes'}
                        onChange={(e) => {
                          const val = e.target.checked ? 'Yes' : 'No';
                          setEligibleYes(val);
                          if (val === 'Yes') {
                            setEligibleNo('No');
                          }
                        }}
                        className="rounded border-slate-300 text-teal-600 focus:ring-teal-500 w-3.5 h-3.5"
                      />
                      <span className="font-medium text-slate-700">Eligible</span>
                    </label>
                  </div>

                  <div className="space-y-4">
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                      {[
                        { val: eligibleCrtP, set: setEligibleCrtP, label: 'CRT-P' },
                        { val: eligibleCrtD, set: setEligibleCrtD, label: 'CRT-D' },
                        { val: eligibleIcdSc, set: setEligibleIcdSc, label: 'ICD-SC' },
                        { val: eligibleIcdDc, set: setEligibleIcdDc, label: 'ICD-DC' },
                        { val: eligibleDualChamberPacemaker, set: setEligibleDualChamberPacemaker, label: 'Dual Chamber Pacer Mode' },
                        { val: eligibleSingleChamberPacemaker, set: setEligibleSingleChamberPacemaker, label: 'Single Chamber Pacer Mode' },
                        { val: eligibleOther, set: setEligibleOther, label: 'Other', isOther: true }
                      ].map((device) => (
                        <div key={device.label} className="flex items-center gap-2 py-0.5 col-span-1 sm:col-span-2">
                          <label className="flex items-center gap-1.5 cursor-pointer whitespace-nowrap">
                            <input disabled={readOnly || eligibleYes !== 'Yes'}
                              type="checkbox"
                              checked={device.val === 'Yes'}
                              onChange={(e) => {
                                const checked = e.target.checked;
                                device.set(checked ? 'Yes' : 'No');
                                if (!checked && device.isOther) {
                                  setEligibleOtherName('');
                                }
                              }}
                              className="rounded border-slate-300 text-teal-600 focus:ring-teal-500 w-3.5 h-3.5"
                            />
                            <span className="text-slate-700">{device.label}</span>
                          </label>
                          {device.isOther && (
                            <input disabled={readOnly || device.val !== 'Yes'}
                              type="text"
                              value={eligibleOtherName ?? ''}
                              onChange={(e) => setEligibleOtherName(e.target.value)}
                              className="border border-slate-300 rounded p-1 text-xs flex-1 max-w-md focus:border-teal-600 focus:ring-teal-600 focus:outline-none disabled:bg-slate-100 disabled:text-slate-400"
                              placeholder="Specify device..."
                            />
                          )}
                        </div>
                      ))}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label className="form-field-label">Recommended Brand / Model</label>
                        <input type="text"
                          disabled={readOnly || eligibleYes !== 'Yes'}
                          value={eligibleDeviceBrand ?? ''}
                          onChange={(e) => setEligibleDeviceBrand(e.target.value)}
                          className={`border rounded p-1.5 text-xs w-full focus:border-teal-600 focus:ring-teal-600 focus:outline-none ${formErrors.eligibleDeviceBrand ? 'border-red-500 bg-red-50 text-red-700' : 'border-slate-300'}`}
                          placeholder="E.g. Medtronic, Boston Scientific"
                        />
                      </div>
                      <div>
                        <label className="form-field-label">Patient Acceptance</label>
                        <div className={`flex items-center gap-4 mt-2 p-1 rounded ${formErrors.patientAcceptance ? 'border border-red-500 bg-red-50/20' : ''}`}>
                          <label className="flex items-center gap-1.5 cursor-pointer">
                            <input disabled={readOnly}
                              type="checkbox"
                              checked={patientAcceptanceYes === 'Yes'}
                              onChange={(e) => {
                                const val = e.target.checked ? 'Yes' : 'No';
                                setPatientAcceptanceYes(val);
                                if (val === 'Yes') {
                                  setPatientAcceptanceNo('No');
                                  setPatientAcceptanceReason('');
                                }
                              }}
                              className="rounded border-slate-300 text-teal-600 focus:ring-teal-500 w-3.5 h-3.5"
                            />
                            <span className="text-slate-700">Yes</span>
                          </label>
                          <label className="flex items-center gap-1.5 cursor-pointer">
                            <input disabled={readOnly}
                              type="checkbox"
                              checked={patientAcceptanceNo === 'Yes'}
                              onChange={(e) => {
                                const val = e.target.checked ? 'Yes' : 'No';
                                setPatientAcceptanceNo(val);
                                if (val === 'Yes') {
                                  setPatientAcceptanceYes('No');
                                }
                              }}
                              className="rounded border-slate-300 text-teal-600 focus:ring-teal-500 w-3.5 h-3.5"
                            />
                            <span className="text-slate-700">No</span>
                          </label>
                        </div>
                        {formErrors.patientAcceptance && (
                          <span className="text-red-500 text-[10px] font-bold block mt-1">{formErrors.patientAcceptance}</span>
                        )}
                      </div>
                    </div>

                    <div>
                      <label className="form-field-label">If No, reasons:</label>
                      <textarea disabled={readOnly || patientAcceptanceNo !== 'Yes'}
                        value={patientAcceptanceReason ?? ''}
                        onChange={(e) => setPatientAcceptanceReason(e.target.value)}
                        className="border border-slate-300 rounded p-1.5 text-xs w-full focus:border-teal-600 focus:ring-teal-600 focus:outline-none disabled:bg-slate-100 disabled:text-slate-400"
                        placeholder="Describe patient refusal or clinical reasons..."
                        rows={2}
                      />
                    </div>
                  </div>
                </div>
              </div>

              {/* Date of Implant */}
              <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
                <div className="lg:col-span-3 bg-slate-50/70 p-3 flex flex-col justify-center">
                  <span className="font-bold text-slate-800 text-[11px] uppercase">Date of Implant</span>
                </div>
                <div className="lg:col-span-9 p-3">
                  <input disabled={readOnly}
                    type="date"
                    value={implantDate ?? ''}
                    onChange={(e) => setImplantDate(e.target.value)}
                    className="border border-slate-300 rounded p-1.5 text-xs focus:border-teal-600 focus:ring-teal-600 focus:outline-none w-full max-w-xs"
                  />
                </div>
              </div>

              {/* ICD Therapy Administered */}
              <div className={`grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-slate-200 ${formErrors.icdShock || formErrors.atp ? 'border border-red-500 bg-red-50/20' : ''}`} id="icdTherapyBlock">
                <div className="lg:col-span-3 bg-slate-50/70 p-3 flex flex-col justify-center">
                  <span className="font-bold text-slate-800 text-[11px] uppercase">ICD Therapy Administered</span>
                  {(formErrors.icdShock || formErrors.atp) && (
                    <span className="text-red-500 text-[10px] font-bold block mt-1">{formErrors.icdShock || formErrors.atp}</span>
                  )}
                </div>
                <div className="lg:col-span-9 p-3 space-y-4">
                  {/* ICD Shock */}
                  <div className="space-y-3 pb-3 border-b border-slate-100">
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <input disabled={readOnly}
                        type="checkbox"
                        checked={icdShock === 'Yes'}
                        onChange={(e) => setIcdShock(e.target.checked ? 'Yes' : 'No')}
                        className="rounded border-slate-300 text-teal-600 focus:ring-teal-500 w-3.5 h-3.5"
                      />
                      <span className="font-semibold text-slate-700">ICD Shock</span>
                    </label>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pl-5">
                      {renderDeviceMetric('# of shocks', numberOfShocks, setNumberOfShocks, 'numberOfShocks', 'Count', 'numberOfShocks', true, icdShock !== 'Yes', 'number')}
                      {renderDeviceMetric('# of appropriate shocks', appropriateShocks, setAppropriateShocks, 'appropriateShocks', 'Count', 'appropriateShocks', true, icdShock !== 'Yes', 'number')}
                      {renderDeviceMetric('# of inappropriate shocks', inappropriateShocks, setInappropriateShocks, 'inappropriateShocks', 'Count', 'inappropriateShocks', true, icdShock !== 'Yes', 'number')}
                      <div className="md:col-span-3">
                        <label className="form-field-label">Cause of Shocks</label>
                        <input disabled={readOnly || icdShock !== 'Yes'}
                          type="text"
                          value={causeOfShocks ?? ''}
                          onChange={(e) => setCauseOfShocks(e.target.value)}
                          className="border border-slate-300 rounded p-1 text-xs w-full focus:border-teal-600 focus:ring-teal-600 focus:outline-none disabled:bg-slate-100 disabled:text-slate-400"
                          placeholder="E.g. VT, VF, noise, SVT"
                        />
                      </div>
                    </div>
                  </div>

                  {/* ATP */}
                  <div className="space-y-3">
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <input disabled={readOnly}
                        type="checkbox"
                        checked={atp === 'Yes'}
                        onChange={(e) => setAtp(e.target.checked ? 'Yes' : 'No')}
                        className="rounded border-slate-300 text-teal-600 focus:ring-teal-500 w-3.5 h-3.5"
                      />
                      <span className="font-semibold text-slate-700">ATP</span>
                    </label>
                    {atp === 'Yes' && (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pl-5 animate-fadeIn">
                        <div>
                          <label className="form-field-label"># of times</label>
                          <input disabled={readOnly}
                            type="number"
                            value={atpTimes ?? ''}
                            onChange={(e) => handleNumericChange(setAtpTimes, e.target.value)}
                            className={`border rounded p-1 text-xs w-28 focus:border-teal-600 focus:ring-teal-600 focus:outline-none text-right ${formErrors.atpTimes ? 'border-red-500 bg-red-50 text-red-700' : 'border-slate-300'}`}
                          />
                        </div>
                        <div>
                          <label className="form-field-label">ATP successful?</label>
                          <div className="flex flex-wrap items-center gap-3 mt-1.5">
                            {[
                              { val: atpSuccessAlways, set: setAtpSuccessAlways, label: 'Always' },
                              { val: atpSuccessMostTimes, set: setAtpSuccessMostTimes, label: 'Most times' },
                              { val: atpSuccessSometimes, set: setAtpSuccessSometimes, label: 'Sometimes' },
                              { val: atpSuccessNotSuccessful, set: setAtpSuccessNotSuccessful, label: 'Not successful' }
                            ].map((choice) => (
                              <label key={choice.label} className="flex items-center gap-1 cursor-pointer text-slate-700">
                                <input disabled={readOnly}
                                  type="checkbox"
                                  checked={choice.val === 'Yes'}
                                  onChange={(e) => {
                                    const checked = e.target.checked ? 'Yes' : 'No';
                                    choice.set(checked);
                                    if (checked === 'Yes') {
                                      if (choice.label !== 'Always') setAtpSuccessAlways('No');
                                      if (choice.label !== 'Most times') setAtpSuccessMostTimes('No');
                                      if (choice.label !== 'Sometimes') setAtpSuccessSometimes('No');
                                      if (choice.label !== 'Not successful') setAtpSuccessNotSuccessful('No');
                                    }
                                  }}
                                  className="rounded-full border-slate-300 text-teal-600 focus:ring-teal-500 w-3 h-3"
                                />
                                <span className="text-[10px]">{choice.label}</span>
                              </label>
                            ))}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* Technical Log Parameters */}
              <div className={`grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-slate-200 ${formErrors.bivPacingPercent || formErrors.afibBurden || formErrors.nsvtEpisodes ? 'border border-red-500 bg-red-50/20' : ''}`} id="technicalLogBlock">
                <div className="lg:col-span-3 bg-slate-50/70 p-3 flex flex-col justify-center">
                  <span className="font-bold text-slate-800 text-[11px] uppercase">Technical Log Parameters</span>
                  {(formErrors.bivPacingPercent || formErrors.afibBurden || formErrors.nsvtEpisodes) && (
                    <span className="text-red-500 text-[10px] font-bold block mt-1">Please fill mandatory parameters</span>
                  )}
                </div>
                <div className="lg:col-span-9 p-3 grid grid-cols-2 md:grid-cols-3 gap-3">
                  {renderDeviceMetric('BiV pacing (%)', bivPacingPercent, setBivPacingPercent, 'bivPacingPercent', '%', 'bivPacingPercent', true)}
                  {renderDeviceMetric('AFib burden', afibBurden, setAfibBurden, 'afibBurden', '%', 'afibBurden', true)}
                  {renderDeviceMetric('NSVT episodes (#)', nsvtEpisodes, setNsvtEpisodes, 'nsvtEpisodes', 'Count', 'nsvtEpisodes', true, false, 'number')}
                  {renderDeviceMetric('SVT episodes (#)', svtEpisodes, setSvtEpisodes, 'svtEpisodes', 'Count', 'svtEpisodes', false, false, 'number')}
                  <div className="col-span-2">
                    <label className="form-field-label">Device Volume alert</label>
                    <input disabled={readOnly}
                      type="text"
                      value={deviceVolumeAlert ?? ''}
                      onChange={(e) => setDeviceVolumeAlert(e.target.value)}
                      className="border border-slate-300 rounded p-1 text-xs w-full focus:border-teal-600 focus:ring-teal-600 focus:outline-none"
                      placeholder="Details of any volume/fluid alerts"
                    />
                  </div>
                </div>
              </div>

              {/* Notes */}
              <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
                <div className="lg:col-span-3 bg-slate-50/70 p-3 flex flex-col justify-center">
                  <span className="font-bold text-slate-800 text-[11px] uppercase">Notes</span>
                </div>
                <div className="lg:col-span-9 p-3">
                  <textarea disabled={readOnly}
                    value={deviceNotes ?? ''}
                    onChange={(e) => setDeviceNotes(e.target.value)}
                    className="w-full border border-slate-300 rounded p-1.5 text-xs focus:border-teal-600 focus:ring-teal-600 focus:outline-none"
                    placeholder="Additional device notes..."
                    rows={3}
                  />
                </div>
              </div>

            </div>
          </SectionCard>

          {/* 8. Cost of Care */}
          <SectionCard title="8. Cost of Care">
            <div className="space-y-3 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end">
                {HF_COST_FIELDS.map(({ key, label }) => (
                  <div key={key} className="space-y-1">
                    <label htmlFor={`hf-${key}`} className="block text-[11px] font-semibold text-slate-700">
                      {label}
                    </label>
                    <input
                      id={`hf-${key}`}
                      disabled={readOnly}
                      type="number"
                      step="0.01"
                      min="0"
                      value={costOfCare[key] ?? ''}
                      onChange={(e) => handleCostFieldChange(key, e.target.value)}
                      placeholder=""
                      className="w-full px-2.5 py-2 border border-slate-300 rounded-md text-xs text-slate-900 bg-white focus:border-teal-600 focus:ring-1 focus:ring-teal-600 focus:outline-none disabled:bg-slate-50 disabled:text-slate-900"
                    />
                  </div>
                ))}
                <div className="sm:col-span-2 lg:col-span-2 bg-teal-50/70 border border-teal-200 rounded-lg px-4 py-2 flex flex-col items-center justify-center min-h-[54px]">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-teal-800">TOTAL:</span>
                  <span className="text-base font-extrabold text-teal-700">₹ {autoSumCost.toFixed(2)}</span>
                </div>
              </div>
            </div>
          </SectionCard>

          {/* 9. Patient Education */}
          <SectionCard title="9. Patient Education">
            <div className={`border rounded-lg overflow-hidden text-xs bg-white ${formErrors.patientEducation ? 'border-red-500 bg-red-50/20' : 'border-slate-300'}`} id="patientEducationBlock">
              <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
                <div className="lg:col-span-3 bg-slate-50/70 p-3 flex flex-col justify-center">
                  <span className="font-bold text-slate-800 text-[11px] uppercase">Recommend Patient Education</span>
                  {formErrors.patientEducation && (
                    <span className="text-red-500 text-[10px] font-bold block mt-1">{formErrors.patientEducation}</span>
                  )}
                </div>
                <div className="lg:col-span-9 p-3">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {[
                      { val: eduDiet, set: setEduDiet, label: 'Diet: 2000-mg salt restriction' },
                      { val: eduExercise, set: setEduExercise, label: 'Exercise/activity promoted' },
                      { val: eduWeight, set: setEduWeight, label: 'Daily weight monitoring' },
                      { val: eduDisease, set: setEduDisease, label: 'Disease process explained' },
                      { val: eduSmoking, set: setEduSmoking, label: 'Smoking cessation' },
                      { val: eduAlcohol, set: setEduAlcohol, label: 'Alcohol cessation' },
                      { val: eduCompliance, set: setEduCompliance, label: 'Medication compliance' },
                      { val: eduWorsened, set: setEduWorsened, label: 'What to do for worsened symptoms' },
                      { val: eduDevice, set: setEduDevice, label: 'Device therapy education' },
                      { val: eduOther, set: setEduOther, label: 'Other', isOther: true }
                    ].map((item) => (
                      <div key={item.label} className="flex items-center gap-2 py-0.5">
                        <label className="flex items-center gap-1.5 cursor-pointer whitespace-nowrap">
                          <input disabled={readOnly}
                            type="checkbox"
                            checked={item.val === 'Yes'}
                            onChange={(e) => {
                              const checked = e.target.checked;
                              item.set(checked ? 'Yes' : 'No');
                              if (!checked && item.isOther) {
                                setEduOtherDetails('');
                              }
                            }}
                            className="rounded border-slate-300 text-teal-600 focus:ring-teal-500 w-3.5 h-3.5"
                          />
                          <span className="text-slate-700">{item.label}</span>
                        </label>
                        {item.isOther && (
                          <input disabled={readOnly || item.val !== 'Yes'}
                            type="text"
                            value={eduOtherDetails ?? ''}
                            onChange={(e) => setEduOtherDetails(e.target.value)}
                            className="border border-slate-300 rounded p-1.5 text-xs flex-1 max-w-md focus:border-teal-600 focus:ring-teal-600 focus:outline-none disabled:bg-slate-100 disabled:text-slate-400"
                            placeholder="Specify other counseling topic..."
                          />
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </SectionCard>

          {/* 10. Recommendations */}
          <SectionCard title="10. Recommendations">
            <div className={`border rounded-lg overflow-hidden text-xs bg-white divide-y divide-slate-300 ${formErrors.recommendations ? 'border-red-500 bg-red-50/20' : 'border-slate-300'}`} id="recommendationsBlock">
              {formErrors.recommendations && (
                <div className="p-2.5 bg-red-50 text-red-700 font-bold text-xs border-b border-red-200">
                  {formErrors.recommendations}
                </div>
              )}
              {[
                { val: recFluidDiet, set: setRecFluidDiet, details: recFluidDietDetails, setDetails: setRecFluidDietDetails, label: 'Fluid and Diet' },
                { val: recExercise, set: setRecExercise, details: recExerciseDetails, setDetails: setRecExerciseDetails, label: 'Exercise' },
                { val: recYoga, set: setRecYoga, details: recYogaDetails, setDetails: setRecYogaDetails, label: 'Yoga' },
                { val: recSmokingCessation, set: setRecSmokingCessation, details: recSmokingCessationDetails, setDetails: setRecSmokingCessationDetails, label: 'Smoking Cessation' },
                { val: recStressManagement, set: setRecStressManagement, details: recStressManagementDetails, setDetails: setRecStressManagementDetails, label: 'Stress Management' },
                { val: recDrugs, set: setRecDrugs, details: recDrugsDetails, setDetails: setRecDrugsDetails, label: 'Drugs' },
                { val: recInvestigations, set: setRecInvestigations, details: recInvestigationsDetails, setDetails: setRecInvestigationsDetails, label: 'Investigations' },
                { val: recProcedures, set: setRecProcedures, details: recProceduresDetails, setDetails: setRecProceduresDetails, label: 'Procedures' },
                { val: recOther, set: setRecOther, details: recOtherDetails, setDetails: setRecOtherDetails, label: 'Others' }
              ].map((rec) => (
                <div key={rec.label} className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
                  <div className="lg:col-span-3 bg-slate-50/70 p-3 flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold text-slate-800 text-[11px] uppercase">
                      {rec.label}
                    </span>
                    <div className="flex items-center gap-2">
                      {['Yes', 'No'].map((opt) => (
                        <label key={opt} className="inline-flex items-center gap-1 cursor-pointer text-[11px] font-medium text-slate-700">
                          <input
                            type="radio"
                            name={`rec_${rec.label}`}
                            value={opt}
                            checked={rec.val === opt}
                            disabled={readOnly}
                            onChange={() => {
                              rec.set(opt);
                              if (opt === 'No') rec.setDetails('');
                            }}
                            className="accent-teal-600"
                          />
                          <span>{opt}</span>
                        </label>
                      ))}
                    </div>
                  </div>
                  <div className="lg:col-span-9 p-3">
                    <textarea disabled={readOnly}
                      value={rec.details ?? ''}
                      onChange={(e) => {
                        const nextVal = e.target.value;
                        rec.setDetails(nextVal);
                        if (nextVal && nextVal.trim() !== '') {
                          rec.set('Yes');
                        }
                      }}
                      className={`w-full border rounded p-1.5 text-xs focus:border-teal-600 focus:ring-teal-600 focus:outline-none disabled:bg-slate-100 disabled:text-slate-400 disabled:cursor-not-allowed ${formErrors.recommendations ? 'border-red-500 bg-red-50 text-red-700 font-bold' : 'border-slate-300'}`}
                      placeholder={`Details for ${rec.label}...`}
                      rows={2}
                    />
                  </div>
                </div>
              ))}
            </div>
          </SectionCard>
          {/* 11. Imaging & Document Upload */}
          <SectionCard title="11. Imaging & Document Upload">
            <div className="space-y-4">
              {uploadedDocs.length > 0 ? (
                <div className="space-y-2">
                  <label className="form-field-label">Uploaded Documents ({uploadedDocs.length}/5):</label>
                  <div className="border border-slate-200 rounded-lg overflow-hidden bg-white text-xs divide-y divide-slate-100">
                    {uploadedDocs.map(doc => (
                      <div key={doc.id} className="p-3 flex items-center justify-between flex-wrap gap-2 hover:bg-slate-50 transition-colors">
                        <div className="flex-1 min-w-[200px]">
                          <span className="font-bold text-slate-800 uppercase text-[10px] bg-slate-100 px-1.5 py-0.5 rounded mr-2">{doc.document_type}</span>
                          <button
                            type="button"
                            onClick={() => handleOpenDocument(doc)}
                            className="text-teal-600 hover:text-teal-700 hover:underline font-semibold break-all text-left cursor-pointer"
                          >
                            {doc.original_file_name}
                          </button>
                          <span className="text-slate-400 text-[10px] ml-2">({doc.file_size_kb} KB)</span>
                          {doc.notes && <p className="text-slate-500 text-[10px] mt-1 font-medium italic">Notes: {doc.notes}</p>}
                          {doc.mime_type && doc.mime_type.startsWith('image/') && (
                            <div className="mt-2">
                              <SecureDocThumbnail doc={doc} onOpen={handleOpenDocument} />
                            </div>
                          )}
                        </div>
                        {!readOnly && (
                          <button type="button" onClick={() => handleDeleteDocument(doc.id)} className="px-2.5 py-1 text-[11px] font-bold text-red-600 hover:bg-red-50 rounded border border-red-200 transition-colors">
                            Delete
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <p className="text-xs text-slate-500 italic mb-2">No documents uploaded yet for this entry.</p>
              )}

              {!readOnly && uploadedDocs.length < 5 && (
                <div className="space-y-4 border-t border-slate-100 pt-4">
                  <div>
                    <label className="form-field-label mb-1">Select Files to Upload:</label>
                    <input
                      type="file"
                      multiple
                      onChange={handleFileSelection}
                      className="w-full text-xs text-slate-500 file:mr-4 file:py-2 file:px-4 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-teal-50 file:text-teal-700 hover:file:bg-teal-100 cursor-pointer"
                      accept=".pdf,.jpeg,.jpg,.png"
                    />
                  </div>

                  {selectedFiles.length > 0 && (
                    <div className="space-y-3 bg-white p-3 rounded-lg border border-slate-200">
                      <label className="form-field-label">Configure Upload Details:</label>
                      {selectedFiles.map(file => (
                        <div key={file.name} className="p-3 bg-white border border-slate-200 rounded-lg space-y-2">
                          <div className="flex items-center justify-between">
                            <span className="font-semibold text-slate-800 text-xs truncate max-w-[70%]">{file.name}</span>
                            <button type="button" onClick={() => handleRemoveSelectedFile(file.name)} className="text-xs text-red-500 hover:underline font-bold">Remove</button>
                          </div>
                          <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                            <div className="md:col-span-1">
                              <label className="form-field-label">Document Type</label>
                              <select
                                value={fileMetadata[file.name]?.type || 'Other'}
                                onChange={(e) => handleMetadataChange(file.name, 'type', e.target.value)}
                                className="w-full p-1.5 border border-slate-200 rounded text-xs bg-white text-slate-800"
                              >
                                <option value="ECG">ECG</option>
                                <option value="ECHO">ECHO</option>
                                <option value="Lab Report">Lab Report</option>
                                <option value="X-Ray">X-Ray</option>
                                <option value="Other">Other</option>
                              </select>
                            </div>
                            <div className="md:col-span-2">
                              <label className="form-field-label">Notes</label>
                              <input
                                type="text"
                                placeholder="E.g. Admission ECG, post-procedure echo"
                                value={fileMetadata[file.name]?.notes || ''}
                                onChange={(e) => handleMetadataChange(file.name, 'notes', e.target.value)}
                                className="w-full p-1.5 border border-slate-200 rounded text-xs bg-white text-slate-800"
                              />
                            </div>
                          </div>
                        </div>
                      ))}

                      <button
                        type="button"
                        disabled={uploading}
                        onClick={handleUploadDocuments}
                        className="w-full py-2 bg-teal-600 hover:bg-teal-700 text-white rounded-lg shadow-sm disabled:opacity-50 transition-colors"
                      >
                        {uploading ? "Uploading..." : `Upload ${selectedFiles.length} Document(s)`}
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          </SectionCard>

          {/* 12. Follow-up Assessment Section */}
          <FollowupAssessmentForm
            title="12. Follow-up Assessment"
            ref={followupAssessmentRef}
            initialData={followupAssessment}
            onChange={(data) => setFollowupAssessment(data)}
            readOnly={readOnly}
          />

        </HFFormWizard>
      </fieldset>
    </div>
  );
});

export default hf;