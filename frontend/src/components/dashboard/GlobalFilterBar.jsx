import React, { useState, useMemo } from 'react';
import { Calendar, Users, Filter, X } from 'lucide-react';

export const DEFAULT_GLOBAL_FILTER = {
  datePreset: 'All Time',
  startDate: '',
  endDate: '',
  agePreset: 'All',
  minAge: '',
  maxAge: '',
  gender: 'All',
  vitalStatus: 'All Records',
  paymentMode: 'All',
  consultant: 'All'
};

export default function GlobalFilterBar({
  filters,
  onChange,
  cohort = [],
  totalCount = 0,
  filteredCount = 0,
  onExport = null,
  isExporting = false
}) {
  const [activePopover, setActivePopover] = useState(null);
  const [customStart, setCustomStart] = useState(filters.startDate || '');
  const [customEnd, setCustomEnd] = useState(filters.endDate || '');
  const [customMinAge, setCustomMinAge] = useState(filters.minAge || '');
  const [customMaxAge, setCustomMaxAge] = useState(filters.maxAge || '');

  const consultantOptions = useMemo(() => {
    const set = new Set();
    (cohort || []).forEach((p) => {
      const c = String(p.primaryConsultant || p.consultant || p.treatingCardiologist || '').trim();
      if (c) set.add(c);
    });
    return ['All', ...Array.from(set).sort()];
  }, [cohort]);

  const isFilterActive = Boolean(
    filters.startDate ||
    filters.endDate ||
    filters.minAge !== '' ||
    filters.maxAge !== '' ||
    filters.gender !== 'All' ||
    filters.vitalStatus !== 'All Records' ||
    filters.paymentMode !== 'All' ||
    filters.consultant !== 'All'
  );

  const fmt = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

  const handleDatePreset = (preset) => {
    const now = new Date();
    if (preset === 'All Time') {
      onChange({ ...filters, datePreset: 'All Time', startDate: '', endDate: '' });
    } else if (preset === 'YTD') {
      onChange({ ...filters, datePreset: 'YTD', startDate: `${now.getFullYear()}-01-01`, endDate: fmt(now) });
    } else {
      const days = preset === 'Last 30 Days' ? 30 : preset === 'Last 3 Months' ? 90 : 180;
      const past = new Date(now.getTime() - days * 24 * 3600 * 1000);
      onChange({ ...filters, datePreset: preset, startDate: fmt(past), endDate: fmt(now) });
    }
    setActivePopover(null);
  };

  const handleAgePreset = (preset) => {
    const ranges = {
      'All': { minAge: '', maxAge: '' },
      '< 50 yrs': { minAge: '', maxAge: '49' },
      '50 - 60 yrs': { minAge: '50', maxAge: '60' },
      '61 - 70 yrs': { minAge: '61', maxAge: '70' },
      '> 70 yrs': { minAge: '71', maxAge: '' }
    };
    onChange({ ...filters, agePreset: preset === 'All' ? 'All' : preset, ...(ranges[preset] || ranges['All']) });
    setActivePopover(null);
  };

  return (
    <div className="bg-white border border-slate-200/90 rounded-2xl px-4 py-3 shadow-2xs flex flex-wrap items-center justify-between gap-3 relative z-20">
      <div className="flex flex-wrap items-center gap-2">
        <span className="inline-flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider text-slate-500 mr-1">
          <Filter className="w-3.5 h-3.5 text-slate-400" />
          GLOBAL FILTERS:
        </span>

        {/* 1. Date Range */}
        <div className="relative">
          <button
            type="button"
            onClick={() => setActivePopover(activePopover === 'date' ? null : 'date')}
            className={`px-3 py-1.5 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer ${
              filters.startDate || filters.endDate
                ? 'bg-blue-50 border-blue-300 text-blue-700'
                : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
            }`}
          >
            <Calendar className="w-3.5 h-3.5" />
            <span>Date range: {filters.startDate && filters.endDate ? `${filters.startDate} to ${filters.endDate}` : filters.datePreset}</span>
          </button>
          {activePopover === 'date' && (
            <div className="absolute left-0 mt-2 w-72 bg-white border border-slate-200 rounded-2xl shadow-xl p-4 z-50">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-bold text-slate-800">Filter by Admission Date</span>
                <button type="button" onClick={() => setActivePopover(null)} className="text-slate-400 hover:text-slate-600 cursor-pointer"><X className="w-3.5 h-3.5" /></button>
              </div>
              <div className="grid grid-cols-2 gap-1.5 mb-3">
                {['All Time', 'Last 30 Days', 'Last 3 Months', 'Last 6 Months', 'YTD'].map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => handleDatePreset(p)}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold text-left cursor-pointer ${
                      filters.datePreset === p ? 'bg-blue-600 text-white' : 'bg-slate-50 hover:bg-slate-100 text-slate-700'
                    }`}
                  >
                    {p}
                  </button>
                ))}
              </div>
              <div className="space-y-2 border-t border-slate-100 pt-2.5">
                <label className="block text-[10px] font-bold text-slate-500">Start Admission Date</label>
                <input type="date" value={customStart} onChange={(e) => setCustomStart(e.target.value)} className="w-full px-2.5 py-1 text-xs border border-slate-200 rounded-lg" />
                <label className="block text-[10px] font-bold text-slate-500">End Admission Date</label>
                <input type="date" value={customEnd} onChange={(e) => setCustomEnd(e.target.value)} className="w-full px-2.5 py-1 text-xs border border-slate-200 rounded-lg" />
                <div className="flex justify-between pt-1">
                  <button type="button" onClick={() => handleDatePreset('All Time')} className="text-xs text-slate-500 hover:text-slate-800 cursor-pointer">Reset Date</button>
                  <button
                    type="button"
                    onClick={() => {
                      onChange({ ...filters, datePreset: 'Custom', startDate: customStart, endDate: customEnd });
                      setActivePopover(null);
                    }}
                    className="px-3 py-1 bg-blue-600 text-white rounded-lg text-xs font-bold cursor-pointer"
                  >
                    Apply
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* 2. Age */}
        <div className="relative">
          <button
            type="button"
            onClick={() => setActivePopover(activePopover === 'age' ? null : 'age')}
            className={`px-3 py-1.5 rounded-xl border text-xs font-semibold cursor-pointer ${
              filters.minAge !== '' || filters.maxAge !== ''
                ? 'bg-blue-50 border-blue-300 text-blue-700'
                : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
            }`}
          >
            Age: {filters.agePreset}
          </button>
          {activePopover === 'age' && (
            <div className="absolute left-0 mt-2 w-64 bg-white border border-slate-200 rounded-2xl shadow-xl p-4 z-50">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-bold text-slate-800">Filter by Age Brackets</span>
                <button type="button" onClick={() => setActivePopover(null)} className="text-slate-400 hover:text-slate-600 cursor-pointer"><X className="w-3.5 h-3.5" /></button>
              </div>
              <div className="grid grid-cols-2 gap-1.5 mb-3">
                {['All', '< 50 yrs', '50 - 60 yrs', '61 - 70 yrs', '> 70 yrs'].map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => handleAgePreset(p)}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold text-left cursor-pointer ${
                      filters.agePreset === p ? 'bg-blue-600 text-white' : 'bg-slate-50 hover:bg-slate-100 text-slate-700'
                    }`}
                  >
                    {p === 'All' ? 'All Ages' : p}
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-2 gap-2 border-t border-slate-100 pt-2.5">
                <input type="number" placeholder="Min Age" value={customMinAge} onChange={(e) => setCustomMinAge(e.target.value)} className="px-2 py-1 text-xs border border-slate-200 rounded-lg" />
                <input type="number" placeholder="Max Age" value={customMaxAge} onChange={(e) => setCustomMaxAge(e.target.value)} className="px-2 py-1 text-xs border border-slate-200 rounded-lg" />
              </div>
              <div className="flex justify-between pt-2">
                <button type="button" onClick={() => handleAgePreset('All')} className="text-xs text-slate-500 hover:text-slate-800 cursor-pointer">Reset Age</button>
                <button
                  type="button"
                  onClick={() => {
                    onChange({ ...filters, agePreset: `${customMinAge || 0}-${customMaxAge || '∞'}`, minAge: customMinAge, maxAge: customMaxAge });
                    setActivePopover(null);
                  }}
                  className="px-3 py-1 bg-blue-600 text-white rounded-lg text-xs font-bold cursor-pointer"
                >
                  Apply
                </button>
              </div>
            </div>
          )}
        </div>

        {/* 3. Vital Status */}
        <div className="relative">
          <button
            type="button"
            onClick={() => setActivePopover(activePopover === 'status' ? null : 'status')}
            className={`px-3 py-1.5 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer ${
              filters.vitalStatus !== 'All Records'
                ? 'bg-rose-50 border-rose-300 text-rose-700'
                : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
            }`}
          >
            <Users className="w-3.5 h-3.5" />
            <span>Status: {filters.vitalStatus}</span>
          </button>
          {activePopover === 'status' && (
            <div className="absolute left-0 mt-2 w-60 bg-white border border-slate-200 rounded-2xl shadow-xl p-2 z-50">
              {['All Records', 'Exclude Death Records', 'Deceased Only'].map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => {
                    onChange({ ...filters, vitalStatus: st });
                    setActivePopover(null);
                  }}
                  className={`w-full text-left px-3 py-2 rounded-xl text-xs font-semibold cursor-pointer ${
                    filters.vitalStatus === st ? 'bg-blue-50 text-blue-700' : 'hover:bg-slate-50 text-slate-700'
                  }`}
                >
                  {st}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* 4. Gender */}
        <div className="relative">
          <button
            type="button"
            onClick={() => setActivePopover(activePopover === 'gender' ? null : 'gender')}
            className={`px-3 py-1.5 rounded-xl border text-xs font-semibold cursor-pointer ${
              filters.gender !== 'All'
                ? 'bg-blue-50 border-blue-300 text-blue-700'
                : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
            }`}
          >
            Gender: {filters.gender}
          </button>
          {activePopover === 'gender' && (
            <div className="absolute left-0 mt-2 w-40 bg-white border border-slate-200 rounded-2xl shadow-xl p-2 z-50">
              {['All', 'Male', 'Female'].map((g) => (
                <button
                  key={g}
                  type="button"
                  onClick={() => {
                    onChange({ ...filters, gender: g });
                    setActivePopover(null);
                  }}
                  className={`w-full text-left px-3 py-1.5 rounded-xl text-xs font-semibold cursor-pointer ${
                    filters.gender === g ? 'bg-blue-600 text-white' : 'hover:bg-slate-50 text-slate-700'
                  }`}
                >
                  {g === 'All' ? 'All Genders' : g}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* 5. Payment Mode */}
        <div className="relative">
          <button
            type="button"
            onClick={() => setActivePopover(activePopover === 'payment' ? null : 'payment')}
            className={`px-3 py-1.5 rounded-xl border text-xs font-semibold cursor-pointer ${
              filters.paymentMode !== 'All'
                ? 'bg-blue-50 border-blue-300 text-blue-700'
                : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
            }`}
          >
            Payment mode: {filters.paymentMode}
          </button>
          {activePopover === 'payment' && (
            <div className="absolute left-0 mt-2 w-56 bg-white border border-slate-200 rounded-2xl shadow-xl p-2 z-50">
              {['All', 'Private Insurance', 'Arogyasree', 'Govt', 'Cash'].map((pm) => (
                <button
                  key={pm}
                  type="button"
                  onClick={() => {
                    onChange({ ...filters, paymentMode: pm });
                    setActivePopover(null);
                  }}
                  className={`w-full text-left px-3 py-1.5 rounded-xl text-xs font-semibold cursor-pointer ${
                    filters.paymentMode === pm ? 'bg-blue-600 text-white' : 'hover:bg-slate-50 text-slate-700'
                  }`}
                >
                  {pm}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* 6. Consultant */}
        <div className="relative">
          <button
            type="button"
            onClick={() => setActivePopover(activePopover === 'consultant' ? null : 'consultant')}
            className={`px-3 py-1.5 rounded-xl border text-xs font-semibold cursor-pointer ${
              filters.consultant !== 'All'
                ? 'bg-blue-50 border-blue-300 text-blue-700'
                : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
            }`}
          >
            Consultant: {filters.consultant}
          </button>
          {activePopover === 'consultant' && (
            <div className="absolute left-0 mt-2 w-60 max-h-64 overflow-y-auto bg-white border border-slate-200 rounded-2xl shadow-xl p-2 z-50">
              {consultantOptions.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => {
                    onChange({ ...filters, consultant: c });
                    setActivePopover(null);
                  }}
                  className={`w-full text-left px-3 py-1.5 rounded-xl text-xs font-semibold cursor-pointer ${
                    filters.consultant === c ? 'bg-blue-600 text-white' : 'hover:bg-slate-50 text-slate-700'
                  }`}
                >
                  {c === 'All' ? 'All Consultants' : c}
                </button>
              ))}
            </div>
          )}
        </div>

        {isFilterActive && (
          <button
            type="button"
            onClick={() => {
              onChange({ ...DEFAULT_GLOBAL_FILTER });
              setActivePopover(null);
            }}
            className="px-3 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-bold cursor-pointer"
          >
            Reset All
          </button>
        )}
      </div>

      <div className="flex items-center gap-2">
        {isFilterActive && (
          <div className="text-[11px] font-bold text-blue-700 bg-blue-50 px-2.5 py-1 rounded-lg border border-blue-200">
            Showing {filteredCount} of {totalCount} records
          </div>
        )}
        {onExport && (
          <button
            type="button"
            onClick={onExport}
            disabled={isExporting || filteredCount === 0}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold shadow-xs transition cursor-pointer"
          >
            <span>{isExporting ? 'Exporting...' : 'Export .xlsx'}</span>
          </button>
        )}
      </div>
    </div>
  );
}
