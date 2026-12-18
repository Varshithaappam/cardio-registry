import React, { useState, useEffect } from 'react';
import { Sliders, X, Plus, Trash2, CheckCircle2, AlertCircle, Heart, Flame, Save, Loader2 } from 'lucide-react';
import api from '../../api/axios';

export default function FollowupRulesModal({ isOpen, onClose, canEdit = false, onSaved }) {
  const [activeScope, setActiveScope] = useState('ACS');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const [successMsg, setSuccessMsg] = useState(null);

  const [acsRule, setAcsRule] = useState({
    grace_months: 1,
    max_not_answered_attempts: 3,
    min_days_between_attempts: 1,
    ltfu_days: 180,
    milestones: [
      { visit_no: 1, visit_label: '30 days', days_after_discharge: 30 },
      { visit_no: 2, visit_label: '3 months', days_after_discharge: 90 },
      { visit_no: 3, visit_label: '6 months', days_after_discharge: 180 },
      { visit_no: 4, visit_label: '12 months', days_after_discharge: 365 }
    ]
  });

  const [hfRule, setHfRule] = useState({
    frequency_months: 1,
    grace_months: 0,
    max_not_answered_attempts: 3,
    min_days_between_attempts: 1,
    ltfu_days: 180
  });

  useEffect(() => {
    if (!isOpen) return;
    let mounted = true;
    setLoading(true);
    setError(null);
    setSuccessMsg(null);

    api.get('/nurse-followup-report/rules')
      .then((res) => {
        if (!mounted) return;
        const data = res.data?.data;
        if (data?.ACS) {
          setAcsRule({
            grace_months: data.ACS.grace_months ?? 1,
            max_not_answered_attempts: data.ACS.max_not_answered_attempts ?? 3,
            min_days_between_attempts: data.ACS.min_days_between_attempts ?? 1,
            ltfu_days: data.ACS.ltfu_days ?? 180,
            milestones: (data.ACS.milestones || []).map((m, idx) => ({
              visit_no: m.visit_no || idx + 1,
              visit_label: m.visit_label || `Visit ${idx + 1}`,
              days_after_discharge: m.days_after_discharge ?? 30
            }))
          });
        }
        if (data?.HF) {
          setHfRule({
            frequency_months: data.HF.frequency_months ?? 1,
            grace_months: data.HF.grace_months ?? 0,
            max_not_answered_attempts: data.HF.max_not_answered_attempts ?? 3,
            min_days_between_attempts: data.HF.min_days_between_attempts ?? 1,
            ltfu_days: data.HF.ltfu_days ?? 180
          });
        }
      })
      .catch((err) => {
        if (mounted) {
          setError(err.response?.data?.message || err.message || 'Failed to load follow-up rules.');
        }
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });

    return () => {
      mounted = false;
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const handleMilestoneChange = (idx, field, value) => {
    setAcsRule((prev) => {
      const next = [...prev.milestones];
      next[idx] = {
        ...next[idx],
        [field]: field === 'days_after_discharge' ? (value === '' ? '' : parseInt(value, 10)) : value
      };
      return { ...prev, milestones: next };
    });
  };

  const handleAddMilestone = () => {
    setAcsRule((prev) => {
      const lastDays = prev.milestones[prev.milestones.length - 1]?.days_after_discharge || 365;
      const nextNo = prev.milestones.length + 1;
      return {
        ...prev,
        milestones: [
          ...prev.milestones,
          { visit_no: nextNo, visit_label: `Visit ${nextNo}`, days_after_discharge: Number(lastDays) + 180 }
        ]
      };
    });
  };

  const handleRemoveMilestone = (idx) => {
    setAcsRule((prev) => {
      if (prev.milestones.length <= 1) return prev;
      const next = prev.milestones
        .filter((_, i) => i !== idx)
        .map((m, i) => ({ ...m, visit_no: i + 1 }));
      return { ...prev, milestones: next };
    });
  };

  const handleSave = async () => {
    if (!canEdit) return;
    setError(null);
    setSuccessMsg(null);

    const payload = activeScope === 'ACS' ? acsRule : hfRule;
    const isBoundedInt = (v, min, max) => Number.isInteger(Number(v)) && Number(v) >= min && Number(v) <= max;

    if (!isBoundedInt(payload.grace_months, 0, 12)) {
      setError('Grace months must be a whole number between 0 and 12.');
      return;
    }
    if (!isBoundedInt(payload.max_not_answered_attempts, 1, 20)) {
      setError('Max not-answered attempts must be between 1 and 20.');
      return;
    }
    if (!isBoundedInt(payload.min_days_between_attempts, 0, 30)) {
      setError('Minimum days between attempts must be between 0 and 30.');
      return;
    }
    if (!isBoundedInt(payload.ltfu_days, 1, 3650)) {
      setError('Lost to Follow-Up cutoff must be between 1 and 3650 days.');
      return;
    }

    if (activeScope === 'ACS') {
      if (!Array.isArray(payload.milestones) || payload.milestones.length === 0) {
        setError('At least one ACS follow-up milestone is required.');
        return;
      }
      for (let i = 0; i < payload.milestones.length; i++) {
        const m = payload.milestones[i];
        if (!m.visit_label || !String(m.visit_label).trim()) {
          setError(`Visit #${i + 1} label is required.`);
          return;
        }
        if (!isBoundedInt(m.days_after_discharge, 1, 3650)) {
          setError(`Visit #${i + 1} days after discharge must be between 1 and 3650.`);
          return;
        }
      }
    } else if (!isBoundedInt(payload.frequency_months, 1, 24)) {
      setError('HF follow-up frequency must be between 1 and 24 months.');
      return;
    }

    setSaving(true);
    try {
      const res = await api.put(`/nurse-followup-report/rules/${activeScope}`, payload);
      if (res.data?.success) {
        setSuccessMsg(`${activeScope === 'ACS' ? 'ACS (STEMI/NSTEMI)' : 'Heart Failure (HF)'} rules saved successfully.`);
        if (typeof onSaved === 'function') onSaved(res.data.data);
      } else {
        throw new Error(res.data?.message || 'Save failed');
      }
    } catch (err) {
      setError(err.response?.data?.message || err.message || 'Failed to save follow-up rules.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/75 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto animate-fadeIn">
      <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-3xl overflow-hidden my-auto">
        {/* Header */}
        <div className="bg-slate-900 text-white px-6 py-4 flex items-center justify-between border-b border-slate-800">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-teal-600/25 border border-teal-500/40 rounded-xl text-teal-400">
              <Sliders className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-extrabold tracking-tight text-white">
                Follow-Up Schedule & Outreach Rule Engine
              </h3>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Customize visit intervals, calendar windows, call attempt caps, and Lost to Follow-Up cutoff
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Registry Scope Tabs */}
        <div className="px-6 pt-4 border-b border-slate-200 bg-slate-50/70 flex items-center gap-2">
          <button
            type="button"
            onClick={() => { setActiveScope('GENERAL'); setError(null); setSuccessMsg(null); }}
            className={`px-4 py-2.5 text-xs font-bold border-b-2 transition flex items-center gap-2 cursor-pointer ${
              activeScope === 'GENERAL'
                ? 'border-slate-800 text-slate-900 bg-white rounded-t-lg'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <Sliders className="w-4 h-4" />
            <span>General & Status Rules</span>
          </button>
          <button
            type="button"
            onClick={() => { setActiveScope('ACS'); setError(null); setSuccessMsg(null); }}
            className={`px-4 py-2.5 text-xs font-bold border-b-2 transition flex items-center gap-2 cursor-pointer ${
              activeScope === 'ACS'
                ? 'border-rose-600 text-rose-700 bg-white rounded-t-lg'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <Flame className="w-4 h-4" />
            <span>ACS Rules (STEMI & NSTEMI)</span>
          </button>
          <button
            type="button"
            onClick={() => { setActiveScope('HF'); setError(null); setSuccessMsg(null); }}
            className={`px-4 py-2.5 text-xs font-bold border-b-2 transition flex items-center gap-2 cursor-pointer ${
              activeScope === 'HF'
                ? 'border-teal-600 text-teal-700 bg-white rounded-t-lg'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <Heart className="w-4 h-4" />
            <span>Heart Failure (HF) Rules</span>
          </button>
        </div>

        <div className="p-6 space-y-5 max-h-[70vh] overflow-y-auto">
          {error && (
            <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs font-semibold text-rose-700 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}
          {successMsg && (
            <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-xs font-semibold text-emerald-700 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{successMsg}</span>
            </div>
          )}

          {loading ? (
            <div className="py-10 text-center text-xs font-semibold text-slate-500 flex flex-col items-center gap-2">
              <Loader2 className="w-5 h-5 animate-spin text-teal-600" />
              <span>Loading rule configuration...</span>
            </div>
          ) : activeScope === 'GENERAL' ? (
            <div className="space-y-5">
              <div>
                <h4 className="text-xs font-black uppercase tracking-wider text-slate-700">
                  Status Definitions (Prevalent Across All Registries)
                </h4>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  How follow-up tasks are classified across Heart Failure, STEMI, and NSTEMI.
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                <div className="p-4 rounded-xl border border-amber-200 bg-amber-50/60 space-y-1.5">
                  <span className="inline-block px-2 py-0.5 rounded-md text-[10px] font-black uppercase bg-amber-100 text-amber-800">
                    Pending
                  </span>
                  <p className="text-xs font-semibold text-slate-800">
                    Open visit where <code className="px-1 py-0.5 bg-white/80 rounded border border-amber-200 text-[11px]">Target Date + Grace Window &gt;= Today</code>.
                  </p>
                  <p className="text-[11px] text-slate-500">
                    Excludes Completed, Deceased, LTFU, Missed/Overdue, and Unable to Contact.
                  </p>
                </div>

                <div className="p-4 rounded-xl border border-rose-200 bg-rose-50/60 space-y-1.5">
                  <span className="inline-block px-2 py-0.5 rounded-md text-[10px] font-black uppercase bg-rose-100 text-rose-800">
                    Overdue
                  </span>
                  <p className="text-xs font-semibold text-slate-800">
                    Open visit where <code className="px-1 py-0.5 bg-white/80 rounded border border-rose-200 text-[11px]">Target Date + Grace Window &lt; Today</code>, or marked <strong>Missed / Unable to Contact</strong>.
                  </p>
                  <p className="text-[11px] text-slate-500">
                    Moves to Completed immediately if a subsequent call attempt succeeds.
                  </p>
                </div>

                <div className="p-4 rounded-xl border border-emerald-200 bg-emerald-50/60 space-y-1.5">
                  <span className="inline-block px-2 py-0.5 rounded-md text-[10px] font-black uppercase bg-emerald-100 text-emerald-800">
                    Completed
                  </span>
                  <p className="text-xs font-semibold text-slate-800">
                    Visit logged with outcome <strong>Completed</strong> (or <strong>Protocol Completed</strong> after the final ACS milestone).
                  </p>
                  <p className="text-[11px] text-slate-500">
                    Checked first—overrides any prior Unable to Contact attempts on that visit.
                  </p>
                </div>

                <div className="p-4 rounded-xl border border-slate-200 bg-slate-50 space-y-1.5">
                  <span className="inline-block px-2 py-0.5 rounded-md text-[10px] font-black uppercase bg-slate-200 text-slate-700">
                    Lost to Follow-Up (LTFU)
                  </span>
                  <p className="text-xs font-semibold text-slate-800">
                    Closed after <strong>{acsRule.ltfu_days ?? 180} days</strong> with no response or after reaching max failed call attempts.
                  </p>
                  <p className="text-[11px] text-slate-500">
                    Tracked separately from Overdue in dashboards and nurse queues.
                  </p>
                </div>
              </div>

              <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/70">
                <h5 className="text-[10px] font-black uppercase tracking-wider text-slate-500 mb-2.5">
                  Active Cross-Registry Parameters (Edit in ACS / HF Tabs)
                </h5>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                  <div className="bg-white p-2.5 rounded-lg border border-slate-200">
                    <div className="text-[10px] text-slate-400 font-bold uppercase">ACS Grace</div>
                    <div className="font-black text-slate-800 mt-0.5">{acsRule.grace_months ?? 1} mo</div>
                  </div>
                  <div className="bg-white p-2.5 rounded-lg border border-slate-200">
                    <div className="text-[10px] text-slate-400 font-bold uppercase">HF Grace</div>
                    <div className="font-black text-slate-800 mt-0.5">{hfRule.grace_months ?? 0} mo</div>
                  </div>
                  <div className="bg-white p-2.5 rounded-lg border border-slate-200">
                    <div className="text-[10px] text-slate-400 font-bold uppercase">Max Attempts</div>
                    <div className="font-black text-slate-800 mt-0.5">{acsRule.max_not_answered_attempts ?? 3} calls</div>
                  </div>
                  <div className="bg-white p-2.5 rounded-lg border border-slate-200">
                    <div className="text-[10px] text-slate-400 font-bold uppercase">LTFU Cutoff</div>
                    <div className="font-black text-slate-800 mt-0.5">{acsRule.ltfu_days ?? 180} days</div>
                  </div>
                </div>
              </div>
            </div>
          ) : activeScope === 'ACS' ? (
            <div className="space-y-5">
              {/* ACS Milestones Table */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <div>
                    <h4 className="text-xs font-black uppercase tracking-wider text-slate-700">
                      ACS Visit Milestones (Anchored to Index / Latest Discharge)
                    </h4>
                    <p className="text-[11px] text-slate-500">
                      Protocol completes after the last milestone (only restarts if a new ACS admission occurs).
                    </p>
                  </div>
                  {canEdit && (
                    <button
                      type="button"
                      onClick={handleAddMilestone}
                      className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-white rounded-lg text-xs font-bold flex items-center gap-1 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Add Visit</span>
                    </button>
                  )}
                </div>

                <div className="border border-slate-200 rounded-xl overflow-hidden">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-slate-50 border-b border-slate-200 text-[10px] font-semibold uppercase text-slate-500">
                      <tr>
                        <th className="py-2.5 px-3">Visit No</th>
                        <th className="py-2.5 px-3">Visit Label</th>
                        <th className="py-2.5 px-3">Days After Discharge</th>
                        {canEdit && <th className="py-2.5 px-3 text-right">Action</th>}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {acsRule.milestones.map((m, idx) => (
                        <tr key={idx} className="bg-white">
                          <td className="py-2 px-3 font-mono font-bold text-slate-700">#{m.visit_no}</td>
                          <td className="py-2 px-3">
                            <input
                              type="text"
                              disabled={!canEdit}
                              value={m.visit_label}
                              onChange={(e) => handleMilestoneChange(idx, 'visit_label', e.target.value)}
                              className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs font-semibold text-slate-800 disabled:bg-slate-100"
                            />
                          </td>
                          <td className="py-2 px-3">
                            <input
                              type="number"
                              min={1}
                              disabled={!canEdit}
                              value={m.days_after_discharge}
                              onChange={(e) => handleMilestoneChange(idx, 'days_after_discharge', e.target.value)}
                              className="w-28 px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs font-mono font-bold text-blue-700 disabled:bg-slate-100"
                            />
                          </td>
                          {canEdit && (
                            <td className="py-2 px-3 text-right">
                              <button
                                type="button"
                                disabled={acsRule.milestones.length <= 1}
                                onClick={() => handleRemoveMilestone(idx)}
                                className="p-1.5 text-slate-400 hover:text-rose-600 disabled:opacity-30 cursor-pointer"
                                title="Remove visit"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* ACS Call Window, Attempts & LTFU */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-slate-50 p-4 rounded-xl border border-slate-200">
                <div>
                  <label className="block text-[10px] font-semibold uppercase text-slate-500 mb-1">
                    Max 'Not Answered'
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={20}
                    disabled={!canEdit}
                    value={acsRule.max_not_answered_attempts}
                    onChange={(e) => setAcsRule({ ...acsRule, max_not_answered_attempts: e.target.value === '' ? '' : parseInt(e.target.value, 10) })}
                    className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-bold text-blue-700 disabled:bg-slate-100"
                  />
                  <span className="text-[10px] text-slate-400 mt-1 block">Attempts per visit</span>
                </div>
                <div>
                  <label className="block text-[10px] font-semibold uppercase text-slate-500 mb-1">
                    Min Days Between Calls
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={30}
                    disabled={!canEdit}
                    value={acsRule.min_days_between_attempts}
                    onChange={(e) => setAcsRule({ ...acsRule, min_days_between_attempts: e.target.value === '' ? '' : parseInt(e.target.value, 10) })}
                    className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-bold text-blue-700 disabled:bg-slate-100"
                  />
                  <span className="text-[10px] text-slate-400 mt-1 block">Separate-day retry gap</span>
                </div>
                <div>
                  <label className="block text-[10px] font-semibold uppercase text-slate-500 mb-1">
                    Lost to Follow-Up (Days)
                  </label>
                  <input
                    type="number"
                    min={7}
                    max={1825}
                    disabled={!canEdit}
                    value={acsRule.ltfu_days}
                    onChange={(e) => setAcsRule({ ...acsRule, ltfu_days: e.target.value === '' ? '' : parseInt(e.target.value, 10) })}
                    className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-bold text-rose-700 disabled:bg-slate-100"
                  />
                  <span className="text-[10px] text-slate-400 mt-1 block">No response cutoff</span>
                </div>
                <div>
                  <label className="block text-[10px] font-semibold uppercase text-slate-500 mb-1">
                    Grace Window (Months)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={12}
                    disabled={!canEdit}
                    value={acsRule.grace_months ?? 1}
                    onChange={(e) => setAcsRule({ ...acsRule, grace_months: e.target.value === '' ? '' : parseInt(e.target.value, 10) })}
                    className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-bold text-slate-800 disabled:bg-slate-100"
                  />
                  <span className="text-[10px] text-slate-400 mt-1 block">Before marking Overdue</span>
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-5">
              <div className="p-4 bg-teal-50/70 border border-teal-200 rounded-xl text-xs text-teal-900 space-y-1">
                <p className="font-bold">Continuous Calendar-Month Schedule (HF)</p>
                <p className="text-[11px] text-teal-800">
                  First call starts in the calendar month immediately following the latest discharge (e.g., Jan 1 or Jan 30 discharge both start in Feb). Continues automatically until <strong>Death</strong> or <strong>Lost to Follow-Up ({hfRule.ltfu_days} days)</strong>.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 bg-slate-50 p-4 rounded-xl border border-slate-200">
                <div>
                  <label className="block text-[10px] font-semibold uppercase text-slate-500 mb-1">
                    Frequency (Months Between Calls)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={24}
                    disabled={!canEdit}
                    value={hfRule.frequency_months}
                    onChange={(e) => setHfRule({ ...hfRule, frequency_months: e.target.value === '' ? '' : parseInt(e.target.value, 10) })}
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-bold text-blue-700 disabled:bg-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-semibold uppercase text-slate-500 mb-1">
                    Max 'Not Answered' Attempts
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={20}
                    disabled={!canEdit}
                    value={hfRule.max_not_answered_attempts}
                    onChange={(e) => setHfRule({ ...hfRule, max_not_answered_attempts: e.target.value === '' ? '' : parseInt(e.target.value, 10) })}
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-bold text-blue-700 disabled:bg-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-semibold uppercase text-slate-500 mb-1">
                    Min Days Between Attempts
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={30}
                    disabled={!canEdit}
                    value={hfRule.min_days_between_attempts}
                    onChange={(e) => setHfRule({ ...hfRule, min_days_between_attempts: e.target.value === '' ? '' : parseInt(e.target.value, 10) })}
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-bold text-blue-700 disabled:bg-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-semibold uppercase text-slate-500 mb-1">
                    Lost to Follow-Up Cutoff (Days)
                  </label>
                  <input
                    type="number"
                    min={7}
                    max={1825}
                    disabled={!canEdit}
                    value={hfRule.ltfu_days}
                    onChange={(e) => setHfRule({ ...hfRule, ltfu_days: e.target.value === '' ? '' : parseInt(e.target.value, 10) })}
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-bold text-rose-700 disabled:bg-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-semibold uppercase text-slate-500 mb-1.5">
                    Grace Window (Months)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={12}
                    disabled={!canEdit}
                    value={hfRule.grace_months ?? 0}
                    onChange={(e) => setHfRule({ ...hfRule, grace_months: e.target.value === '' ? '' : parseInt(e.target.value, 10) })}
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-bold text-slate-800 disabled:bg-slate-100"
                  />
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-3">
          <span className="text-[11px] text-slate-500 font-medium">
            {canEdit
              ? 'Updates apply to newly scheduled cycles & outreach validations.'
              : 'Read-only preview (requires Follow-Up Module Edit/Approve permission).'}
          </span>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 rounded-xl text-xs font-bold cursor-pointer"
            >
              Close
            </button>
            {canEdit && (
              <button
                type="button"
                disabled={saving || loading}
                onClick={handleSave}
                className="px-4 py-2 bg-teal-600 hover:bg-teal-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-sm cursor-pointer disabled:opacity-50"
              >
                {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                <span>{saving ? 'Saving...' : `Save ${activeScope} Rules`}</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
