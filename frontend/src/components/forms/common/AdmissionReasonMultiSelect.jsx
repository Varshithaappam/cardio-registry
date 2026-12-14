import React, { useState, useRef, useEffect } from 'react';
import { ChevronDown, Check } from 'lucide-react';

const PRIMARY_REASONS = [
  { value: 'Heart Failure Exacerbation', label: 'Heart Failure Exacerbation / Volume Overload' },
  { value: 'Recurrent Angina / Ischemia', label: 'Recurrent Angina / Ischemia' },
  { value: 'Arrhythmia', label: 'Arrhythmia (VT/VF/AF)' },
  { value: 'Bleeding Complication', label: 'Bleeding Complication' },
  { value: 'Stent Thrombosis', label: 'Stent Thrombosis / Target Lesion Failure' },
  { value: 'Infection', label: 'Infection / Sepsis' },
  { value: 'Medication Non-adherence', label: 'Medication Non-adherence / Adverse Drug Reaction' },
  { value: 'Non-cardiovascular / Other', label: 'Non-cardiovascular / Other Medical Reason' }
];

const OTHER_INDICATIONS = [
  { value: 'Acute Coronary Syndrome', label: 'Acute Coronary Syndrome' },
  { value: 'Acute Decompensated Heart Failure', label: 'Acute Decompensated Heart Failure' },
  { value: 'Cardiogenic Shock', label: 'Cardiogenic Shock' },
  { value: 'Elective Procedure', label: 'Elective Procedure' },
  { value: 'Syncope / Bradyarrhythmia', label: 'Syncope / Bradyarrhythmia' },
  { value: 'Uncontrolled Hypertension', label: 'Uncontrolled Hypertension' }
];

const THEME_CLASSES = {
  red: {
    ring: 'focus:ring-2 focus:ring-red-500 border-red-400',
    activeItem: 'bg-red-50/80 text-red-900',
    checkboxActive: 'bg-red-600 border-red-600 text-white',
    badge: 'bg-red-50 text-red-700 border-red-200'
  },
  amber: {
    ring: 'focus:ring-2 focus:ring-amber-500 border-amber-400',
    activeItem: 'bg-amber-50/80 text-amber-900',
    checkboxActive: 'bg-amber-600 border-amber-600 text-white',
    badge: 'bg-amber-50 text-amber-700 border-amber-200'
  }
};

export default function AdmissionReasonMultiSelect({
  id,
  value = '',
  disabled = false,
  readOnly = false,
  hasAdmissionType = true,
  theme = 'red',
  onChange
}) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef(null);
  const t = THEME_CLASSES[theme] || THEME_CLASSES.red;

  const selectedList = String(value || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  useEffect(() => {
    const handleClickOutside = (e) => {
      if (containerRef.current && !containerRef.current.contains(e.target)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const toggleReason = (val) => {
    if (disabled || readOnly) return;
    const exists = selectedList.includes(val);
    const next = exists ? selectedList.filter((x) => x !== val) : [...selectedList, val];
    onChange(next.join(', '));
  };

  const placeholder = !hasAdmissionType
    ? (readOnly ? '— None Selected —' : '-- Select Admission Type First --')
    : '-- Select Reason(s) --';

  return (
    <div ref={containerRef} className="relative mt-1">
      <button
        id={id}
        type="button"
        disabled={disabled}
        onClick={() => !disabled && !readOnly && setOpen((prev) => !prev)}
        className={`w-full p-2 border rounded-md text-xs md:text-sm font-medium transition-all flex items-center justify-between gap-2 text-left ${
          !hasAdmissionType
            ? 'bg-slate-100 border-slate-200 text-slate-400 cursor-not-allowed'
            : readOnly
              ? 'bg-slate-50 border-slate-200 text-slate-900 cursor-default'
              : `bg-white border-slate-300 text-slate-900 cursor-pointer ${open ? t.ring : ''}`
        }`}
      >
        <span className="truncate">
          {selectedList.length > 0 ? selectedList.join(', ') : placeholder}
        </span>
        <ChevronDown className={`w-4 h-4 text-slate-400 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && !disabled && !readOnly && (
        <div className="absolute z-50 mt-1 w-full bg-white border border-slate-200 rounded-lg shadow-lg max-h-64 overflow-y-auto py-1.5">
          <div className="px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
            Primary Reasons
          </div>
          {PRIMARY_REASONS.map((opt) => {
            const checked = selectedList.includes(opt.value);
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => toggleReason(opt.value)}
                className={`w-full px-3 py-1.5 text-left text-xs flex items-center gap-2.5 transition-colors cursor-pointer ${
                  checked ? t.activeItem : 'text-slate-700 hover:bg-slate-50'
                }`}
              >
                <span className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                  checked ? t.checkboxActive : 'border-slate-300 bg-white'
                }`}>
                  {checked && <Check className="w-3 h-3" />}
                </span>
                <span>{opt.label}</span>
              </button>
            );
          })}

          <div className="px-3 pt-2 pb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400 border-t border-slate-100 mt-1">
            Other Clinical Indications
          </div>
          {OTHER_INDICATIONS.map((opt) => {
            const checked = selectedList.includes(opt.value);
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => toggleReason(opt.value)}
                className={`w-full px-3 py-1.5 text-left text-xs flex items-center gap-2.5 transition-colors cursor-pointer ${
                  checked ? t.activeItem : 'text-slate-700 hover:bg-slate-50'
                }`}
              >
                <span className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                  checked ? t.checkboxActive : 'border-slate-300 bg-white'
                }`}>
                  {checked && <Check className="w-3 h-3" />}
                </span>
                <span>{opt.label}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
