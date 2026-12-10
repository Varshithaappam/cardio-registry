import React, { useState, forwardRef, useImperativeHandle, useMemo, useEffect } from 'react';
import { Sparkles, AlertCircle, Loader2 } from 'lucide-react';
import SectionCard from './common/SectionCard';
import { LABEL_STYLES, INPUT_DISABLED_STYLES } from './common/formStyles';
import { useAlert } from '../../context/AlertContext';
import ClinicalMetricBadge from './common/ClinicalMetricBadge';
import NoteInput from './common/NoteInput';
import { sanitizeDecimal, sanitizePercentage, sanitizeACSNo, handlePrefixedKeyDown, handlePrefixedFocus } from '../../utils/formSanitizers';
import { getLocalDateString } from '../../utils/dateUtils';
import useUniqueCheck from '../../hooks/useUniqueCheck';
import usePrimaryConsultants from '../../hooks/usePrimaryConsultants';

const proceduresList = [
  { label: 'Indication for ICCU admission', key: 'appr_iccu_admission' },
  { label: 'ICCU transfer-out', key: 'appr_iccu_transfer_out' },
  { label: 'Indication for TLT', key: 'appr_thrombolysis_indication' },
  { label: 'Indication for PTCA', key: 'appr_ptca_indication' },
  { label: 'Indication for Invasive monitoring', key: 'appr_invasive_monitoring' },
  { label: 'Indication for IABP', key: 'appr_iabp_indication' },
  { label: 'Indication for Invasive Ventilation', key: 'appr_invasive_ventilation' },
  { label: 'Indication for dialysis', key: 'appr_dialysis_indication' },
  { label: 'Any other procedure', key: 'appr_other_procedure_appropriateness', specifyKey: 'appr_other_procedure_name' }
];

const investigationsList = [
  { label: 'Cardiac enzymes', key: 'appr_cardiac_enzymes' },
  { label: 'BNP', key: 'appr_bnp' },
  { label: 'CRP', key: 'appr_crp' },
  { label: 'Lipid Profile', key: 'appr_lipid_profile' },
  { label: 'Bed-side Echo', key: 'appr_bedside_echo' },
  { label: 'CXR', key: 'appr_chest_xray' }
];

const drugsList = [
  { label: 'Beta-blockers', key: 'appr_beta_blockers' },
  { label: 'Aspirin', key: 'appr_aspirin' },
  { label: 'Clopidigrel', key: 'appr_clopidogrel' },
  { label: 'ACE-inhibitor', key: 'appr_ace_inhibitor' },
  { label: 'ARB', key: 'appr_arb' },
  { label: 'Statin', key: 'appr_statin' },
  { label: 'Diuretic', key: 'appr_diuretic' },
  { label: 'Lanoxin', key: 'appr_lanoxin' },
  { label: 'Anticoagulant', key: 'appr_anticoagulant' },
  { label: 'Amiodarone', key: 'appr_amiodarone' },
  { label: 'Any other', key: 'appr_other_drug_appropriateness', specifyKey: 'appr_other_drug_name' }
];

/**
 * Calculates the expected follow-up date by adding months to a base date.
 * If the resulting date falls on a Sunday (day 0), it shifts it forward to Monday (+1 day).
 */
export const calculateExpectedDate = (baseDate, monthsToAdd) => {
  if (!baseDate) return null;
  const d = new Date(baseDate);
  if (isNaN(d.getTime())) return null;

  d.setMonth(d.getMonth() + monthsToAdd);

  // If Sunday (0), shift to Monday (+1 day)
  if (d.getDay() === 0) {
    d.setDate(d.getDate() + 1);
  }

  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

/**
 * Formats an ISO date string (YYYY-MM-DD) into user-friendly 'DD-MM-YYYY' format.
 */
export const formatDisplayDate = (dateStr) => {
  if (!dateStr) return '';
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return '';
  const day = String(d.getDate()).padStart(2, '0');
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const year = d.getFullYear();
  return `${day}-${month}-${year}`;
};

const getFollowupInitialState = (followupArray, baseDate) => {
  const state = {
    enabled_1m: false, enabled_3m: false, enabled_6m: false, enabled_12m: false,
    date_1m: calculateExpectedDate(baseDate, 1) || '',
    date_3m: calculateExpectedDate(baseDate, 3) || '',
    date_6m: calculateExpectedDate(baseDate, 6) || '',
    date_12m: calculateExpectedDate(baseDate, 12) || '',
    custom_date_1m: false, custom_date_3m: false, custom_date_6m: false, custom_date_12m: false,
    angina_1m: null, angina_3m: null, angina_6m: null, angina_12m: null,
    func_1m: null, func_3m: null, func_6m: null, func_12m: null,
    antiang_1m: '', antiang_3m: '', antiang_6m: '', antiang_12m: '',
    dapt_1m: null, dapt_3m: null, dapt_6m: null, dapt_12m: null,
    statin_1m: null, statin_3m: null, statin_6m: null, statin_12m: null,
    beta_1m: null, beta_3m: null, beta_6m: null, beta_12m: null,
    ace_1m: null, ace_3m: null, ace_6m: null, ace_12m: null,
    aldo_1m: null, aldo_3m: null, aldo_6m: null, aldo_12m: null,
    acs_1m: null, acs_3m: null, acs_6m: null, acs_12m: null,
    ptca_1m: null, ptca_3m: null, ptca_6m: null, ptca_12m: null,
    cabg_1m: null, cabg_3m: null, cabg_6m: null, cabg_12m: null,
    death_1m: null, death_3m: null, death_6m: null, death_12m: null,
    other_1m: '', other_3m: '', other_6m: '', other_12m: '',
    visit_mode: null,
    special_instructions: ''
  };

  if (!followupArray || !Array.isArray(followupArray)) return state;

  const mapping = {
    '1-Month': '1m', '1-month': '1m', '1m': '1m', '1st Follow-Up': '1m', '1st follow-up': '1m',
    '3-Month': '3m', '3-month': '3m', '3m': '3m', '2nd Follow-Up': '3m', '2nd follow-up': '3m',
    '6-Month': '6m', '6-month': '6m', '6m': '6m', '3rd Follow-Up': '6m', '3rd follow-up': '6m',
    '12-Month': '12m', '12-month': '12m', '12m': '12m', '4th Follow-Up': '12m', '4th follow-up': '12m'
  };

  followupArray.forEach(row => {
    const key = mapping[row.followup_month];
    if (key) {
      state[`enabled_${key}`] = true;
      if (row.followup_date) {
        state[`date_${key}`] = String(row.followup_date).split('T')[0];
        state[`custom_date_${key}`] = true;
      }
      state[`angina_${key}`] = row.angina ?? null;
      state[`func_${key}`] = row.functional_class ?? null;
      state[`antiang_${key}`] = row.number_of_antianginals !== null && row.number_of_antianginals !== undefined ? String(row.number_of_antianginals) : '';
      state[`dapt_${key}`] = row.dual_antiplatelets ?? null;
      state[`statin_${key}`] = row.statins ?? null;
      state[`beta_${key}`] = row.beta_blocker ?? null;
      state[`ace_${key}`] = row.acei_arb ?? null;
      state[`aldo_${key}`] = row.aldosterone_antagonist ?? null;
      state[`acs_${key}`] = row.acs_hospitalization ?? null;
      state[`ptca_${key}`] = row.ptca ?? null;
      state[`cabg_${key}`] = row.cabg ?? null;
      state[`death_${key}`] = row.death ?? null;
      state[`other_${key}`] = row.other_event || '';
    }
    if (row.visit_mode && !state.visit_mode) {
      state.visit_mode = row.visit_mode;
    }
    if (row.special_instructions && !state.special_instructions) {
      state.special_instructions = row.special_instructions;
    }
  });

  return state;
};

const NSTEMIForm = forwardRef(function NSTEMIForm(
  { patientRecord, patient: directPatient, editingRecord, readOnly = false },
  ref
) {
  const { showAlert, showConfirm } = useAlert();
  const patient = patientRecord?.patient || directPatient || patientRecord || {};
  const currentNstemiId = editingRecord?.nstemi_id || editingRecord?.id || null;

  const {
    errors: uniqueErrors,
    loading: uniqueLoading,
    isChecking: isUniqueChecking,
    hasUniquenessErrors,
    verifyFieldUnique,
    showDuplicateModal,
    clearFieldError: clearUniqueError
  } = useUniqueCheck();

  const patientAge = useMemo(() => {
    const dobVal = patient.dob || patient.date_of_birth;
    if (!dobVal) return patient.age || 0;
    const birthDate = new Date(dobVal);
    if (isNaN(birthDate.getTime())) return patient.age || 0;
    const today = new Date();
    let age = today.getFullYear() - birthDate.getFullYear();
    const m = today.getMonth() - birthDate.getMonth();
    if (m < 0 || (m === 0 && today.getDate() < birthDate.getDate())) {
      age--;
    }
    return isNaN(age) ? (patient.age || 0) : age;
  }, [patient.dob, patient.date_of_birth, patient.age]);

  // Initial State mapping precisely to database schemas and UI form elements
  const [formData, setFormData] = useState({
    // Demographic Information
    reg_patient_id: patient.id || patient.reg_patient_id || '',
    acs_no: editingRecord?.acs_no ? sanitizeACSNo(editingRecord.acs_no) : 'ACS.',
    ip_no: editingRecord?.ip_no || '',
    admission_date: editingRecord?.admission_date || '',
    discharge_date: editingRecord?.discharge_date || '',
    primary_consultant: editingRecord?.primary_consultant || patient.primaryConsultant || '',
    admission_type: editingRecord?.admission_type ?? editingRecord?.admissionType ?? '',
    admission_reason: editingRecord?.admission_reason ?? editingRecord?.admissionReason ?? '',
    insurance_mode: editingRecord?.insurance_mode ?? editingRecord?.insuranceMode ?? '',

    // Background: Yes/No/Unknown (using 'Yes' / 'No' / 'Unknown' strings)
    hypertension: editingRecord?.hypertension ?? editingRecord?.administrative?.hypertension ?? null,
    diabetes: editingRecord?.diabetes ?? editingRecord?.administrative?.diabetes ?? null,
    smoking: editingRecord?.smoking ?? editingRecord?.administrative?.smoking ?? null,
    renal_failure: editingRecord?.renal_failure ?? editingRecord?.administrative?.renal_failure ?? null,
    copd: editingRecord?.copd ?? editingRecord?.administrative?.copd ?? null,
    cva: editingRecord?.cva ?? editingRecord?.administrative?.cva ?? null,
    prior_acs: editingRecord?.prior_acs ?? editingRecord?.administrative?.prior_acs ?? null,
    prior_ptca: editingRecord?.prior_ptca ?? editingRecord?.administrative?.prior_ptca ?? null,
    prior_cabg: editingRecord?.prior_cabg ?? editingRecord?.administrative?.prior_cabg ?? null,
    other_background: editingRecord?.other_background ?? editingRecord?.administrative?.other_background ?? '',

    // Presentation: Yes/No
    typical_angina: editingRecord?.typical_angina || null,
    atypical_chest_pain: editingRecord?.atypical_chest_pain || null,
    breathlessness: editingRecord?.breathlessness || null,
    syncope_presyncope: editingRecord?.syncope_presyncope || null,
    pulse_rate: editingRecord?.pulse_rate || '',
    systolic_bp: editingRecord?.systolic_bp || '',
    diastolic_bp: editingRecord?.diastolic_bp || '',

    // Risk Stratification- TIMI Risk score: Points
    age_gt_75: editingRecord?.age_gt_75 || null,
    age_65_to_74: editingRecord?.age_65_to_74 || null,
    history_dm_htn_angina: editingRecord?.history_dm_htn_angina || null,
    sbp_lt_100: editingRecord?.sbp_lt_100 || null,
    heart_rate_gt_100: editingRecord?.heart_rate_gt_100 || null,
    killip_class_ii_to_iv: editingRecord?.killip_class_ii_to_iv || null,
    anterior_mi_or_lbbb: editingRecord?.anterior_mi_or_lbbb || null,
    weight_lt_67kg: editingRecord?.weight_lt_67kg || null,
    reperfusion_gt_4hrs: editingRecord?.reperfusion_gt_4hrs || null,
    chd_risk_factors_ge_3: editingRecord?.chd_risk_factors_ge_3 || null,
    prior_coronary_stenosis_gt_50: editingRecord?.prior_coronary_stenosis_gt_50 || null,
    st_deviation_at_admission: editingRecord?.st_deviation_at_admission || null,
    anginal_episodes_ge_2_last_24hrs: editingRecord?.anginal_episodes_ge_2_last_24hrs || null,
    elevated_serum_cardiac_markers: editingRecord?.elevated_serum_cardiac_markers || null,
    timi_total_score: editingRecord?.timi_total_score !== undefined && editingRecord?.timi_total_score !== null ? editingRecord.timi_total_score : '',

    // Other Risk Factors: Yes/No
    lvf: editingRecord?.lvf || null,
    vt_vf: editingRecord?.vt_vf || null,
    bbb_chb: editingRecord?.bbb_chb || null,
    elevated_bnp: editingRecord?.elevated_bnp || null,
    elevated_crp: editingRecord?.elevated_crp || null,

    // Treatment Strategy: PAMI / Thrombolysis / Conservative / None
    treatment_strategy: editingRecord?.pami === 'Yes' ? 'PAMI' : (editingRecord?.thrombolysis === 'Yes' ? 'Thrombolysis' : (editingRecord?.conservative === 'Yes' ? 'Conservative' : (editingRecord?.none === 'Yes' ? 'None' : (editingRecord?.treatment_strategy ?? null)))),
    pami: editingRecord?.pami || null,
    thrombolysis: editingRecord?.thrombolysis || null,
    conservative: editingRecord?.conservative || null,
    none: editingRecord?.none || null,

    // PAMI details, if done:
    door_to_balloon_time: editingRecord?.door_to_balloon_time || '',
    vessel_lmca: editingRecord?.vessel_lmca === 'Yes' || editingRecord?.vessel_lmca === true,
    vessel_lad: editingRecord?.vessel_lad === 'Yes' || editingRecord?.vessel_lad === true,
    vessel_diagonal: editingRecord?.vessel_diagonal === 'Yes' || editingRecord?.vessel_diagonal === true,
    vessel_lcx: editingRecord?.vessel_lcx === 'Yes' || editingRecord?.vessel_lcx === true,
    vessel_ramus: editingRecord?.vessel_ramus === 'Yes' || editingRecord?.vessel_ramus === true,
    vessel_om: editingRecord?.vessel_om === 'Yes' || editingRecord?.vessel_om === true,
    vessel_rca: editingRecord?.vessel_rca === 'Yes' || editingRecord?.vessel_rca === true,
    vessel_pda: editingRecord?.vessel_pda === 'Yes' || editingRecord?.vessel_pda === true,
    vessel_segment: editingRecord?.vessel_segment || '',
    thrombosuction_done: editingRecord?.thrombosuction_done === 'Yes' ? 'Done' : (editingRecord?.thrombosuction_not_done === 'Yes' ? 'Not done' : (editingRecord?.thrombosuction_done ?? null)),
    stent_type: editingRecord?.stent_des === 'Yes' ? 'DES' : (editingRecord?.stent_bms === 'Yes' ? 'BMS' : (editingRecord?.stent_type ?? null)),
    stent_diameter: editingRecord?.stent_diameter || '',
    stent_length: editingRecord?.stent_length || '',
    procedural_success: editingRecord?.procedural_success || null,
    timi_flow: editingRecord?.timi_flow !== undefined && editingRecord?.timi_flow !== null ? editingRecord?.timi_flow : '',
    complication_none: editingRecord ? (editingRecord.complication_none === 'Yes' || editingRecord.complication_none === true) : false,
    complication_tamponade: editingRecord?.complication_tamponade === 'Yes' || editingRecord?.complication_tamponade === true,
    complication_major_bleed: editingRecord?.complication_major_bleed === 'Yes' || editingRecord?.complication_major_bleed === true,
    complication_stroke: editingRecord?.complication_stroke === 'Yes' || editingRecord?.complication_stroke === true,
    complication_stent_thrombosis: editingRecord?.complication_stent_thrombosis === 'Yes' || editingRecord?.complication_stent_thrombosis === true,
    complication_mi: editingRecord?.complication_mi === 'Yes' || editingRecord?.complication_mi === true,
    complication_death: editingRecord?.complication_death === 'Yes' || editingRecord?.complication_death === true,
    complication_emergency_cabg: editingRecord?.complication_emergency_cabg === 'Yes' || editingRecord?.complication_emergency_cabg === true,

    // Thrombolysis details
    door_to_needle_time: editingRecord?.door_to_needle_time || '',
    drug_stk: editingRecord?.drug_stk === 'Yes' || editingRecord?.drug_stk === true,
    drug_uk: editingRecord?.drug_uk === 'Yes' || editingRecord?.drug_uk === true,
    drug_reteplase: editingRecord?.drug_reteplase === 'Yes' || editingRecord?.drug_reteplase === true,
    drug_tenecteplase: editingRecord?.drug_tenecteplase === 'Yes' || editingRecord?.drug_tenecteplase === true,
    thrombolysis_dose: editingRecord?.thrombolysis_dose || '',

    // Drugs (Yes/No)
    heparin_strategy: editingRecord?.heparin_ufh_iv === 'Yes' ? 'UFH i.v alone' : (editingRecord?.heparin_ufh_sc === 'Yes' ? 'UFH s.c alone' : (editingRecord?.heparin_lmwh === 'Yes' ? 'LMWH alone' : (editingRecord?.heparin_ufh_iv_sc === 'Yes' ? 'UFH i.v+UFHs.c' : (editingRecord?.heparin_ufh_iv_lmwh === 'Yes' ? 'UFH i.v + LMWH' : (editingRecord?.heparin_strategy ?? null))))),
    statin: editingRecord?.statin || null,
    statin_dose: editingRecord?.statin_10mg === 'Yes' ? '10 mg' : (editingRecord?.statin_20mg === 'Yes' ? '20 mg' : (editingRecord?.statin_40mg === 'Yes' ? '40 mg' : (editingRecord?.statin_80mg === 'Yes' ? '80 mg' : (editingRecord?.statin_dose ?? null)))),
    other_drugs: editingRecord?.other_drugs || '',

    // Diagnostic Procedures: Yes/No
    bedside_echo: editingRecord?.bedside_echo || null,
    departmental_echo: editingRecord?.departmental_echo || null,
    stress_testing: editingRecord?.stress_testing || null,
    lipid_profile: editingRecord?.lipid_profile || null,
    bnp: editingRecord?.bnp || null,
    crp: editingRecord?.crp || null,
    troponin_test: editingRecord?.troponin_test || null,
    cpk_ckmb: editingRecord?.cpk_ckmb || null,
    rft: editingRecord?.rft || null,
    lft: editingRecord?.lft || null,
    electrolytes: editingRecord?.electrolytes || null,
    hemogram: editingRecord?.hemogram || null,
    cxr: editingRecord?.cxr || null,
    diagnostic_other: editingRecord?.diagnostic_other || '',

    // Reports -> ECG:
    ecg_heart_rate: editingRecord?.ecg_heart_rate || '',
    av_block: editingRecord?.av_block_first_degree === 'Yes' ? '1-degree' : (editingRecord?.av_block_second_degree === 'Yes' ? '2-degree' : (editingRecord?.av_block_chb === 'Yes' ? 'CHB' : (editingRecord?.av_block ?? null))),
    bbb: editingRecord?.bbb_rbbb === 'Yes' ? 'RBBB' : (editingRecord?.bbb_lbbb === 'Yes' ? 'LBBB' : (editingRecord?.bbb_indeterminate === 'Yes' ? 'Indeterminate' : (editingRecord?.bbb ?? null))),
    qwaves_none: editingRecord ? (editingRecord.qwaves_none === 'Yes' || editingRecord.qwaves_none === true) : false,
    qwaves_inferior: editingRecord?.qwaves_inferior === 'Yes' || editingRecord?.qwaves_inferior === true,
    qwaves_anteroseptal: editingRecord?.qwaves_anteroseptal === 'Yes' || editingRecord?.qwaves_anteroseptal === true,
    qwaves_anterior: editingRecord?.qwaves_anterior === 'Yes' || editingRecord?.qwaves_anterior === true,
    qwaves_anterolateral: editingRecord?.qwaves_anterolateral === 'Yes' || editingRecord?.qwaves_anterolateral === true,
    qwaves_lateral: editingRecord?.qwaves_lateral === 'Yes' || editingRecord?.qwaves_lateral === true,
    st_depression_none: editingRecord ? (editingRecord.st_depression_none === 'Yes' || editingRecord.st_depression_none === true) : false,
    st_depression_inferior: editingRecord?.st_depression_inferior === 'Yes' || editingRecord?.st_depression_inferior === true,
    st_depression_anteroseptal: editingRecord?.st_depression_anteroseptal === 'Yes' || editingRecord?.st_depression_anteroseptal === true,
    st_depression_anterior: editingRecord?.st_depression_anterior === 'Yes' || editingRecord?.st_depression_anterior === true,
    st_depression_anterolateral: editingRecord?.st_depression_anterolateral === 'Yes' || editingRecord?.st_depression_anterolateral === true,
    st_depression_lateral: editingRecord?.st_depression_lateral === 'Yes' || editingRecord?.st_depression_lateral === true,
    t_inversion_none: editingRecord ? (editingRecord.t_inversion_none === 'Yes' || editingRecord.t_inversion_none === true) : false,
    t_inversion_inferior: editingRecord?.t_inversion_inferior === 'Yes' || editingRecord?.t_inversion_inferior === true,
    t_inversion_anteroseptal: editingRecord?.t_inversion_anteroseptal === 'Yes' || editingRecord?.t_inversion_anteroseptal === true,
    t_inversion_anterior: editingRecord?.t_inversion_anterior === 'Yes' || editingRecord?.t_inversion_anterior === true,
    t_inversion_anterolateral: editingRecord?.t_inversion_anterolateral === 'Yes' || editingRecord?.t_inversion_anterolateral === true,
    t_inversion_lateral: editingRecord?.t_inversion_lateral === 'Yes' || editingRecord?.t_inversion_lateral === true,
    ecg_rhythm: editingRecord?.rhythm_nsr === 'Yes' ? 'NSR' : (editingRecord?.rhythm_af === 'Yes' ? 'AF' : (editingRecord?.rhythm_svt === 'Yes' ? 'SVT' : (editingRecord?.rhythm_vt === 'Yes' ? 'VT' : (editingRecord?.rhythm_vf === 'Yes' ? 'VF' : (editingRecord?.ecg_rhythm ?? null))))),
    ecg_other: editingRecord?.ecg_other || '',

    // Reports -> Echo:
    echo_ef: editingRecord?.echo_ef || '',
    lv_function: editingRecord?.lv_function_normal === 'Yes' ? 'Normal' : (editingRecord?.lv_function_mild_lvd === 'Yes' ? 'Mild LVD' : (editingRecord?.lv_function_moderate_lvd === 'Yes' ? 'Mod. LVD' : (editingRecord?.lv_function_severe_lvd === 'Yes' ? 'Sev.LVD' : (editingRecord?.lv_function ?? null)))),
    rwma_lad: editingRecord?.rwma_lad === 'Yes' || editingRecord?.rwma_lad === true,
    rwma_rca: editingRecord?.rwma_rca === 'Yes' || editingRecord?.rwma_rca === true,
    rwma_lcx: editingRecord?.rwma_lcx === 'Yes' || editingRecord?.rwma_lcx === true,
    mr: editingRecord?.mr_none === 'Yes' ? 'None' : (editingRecord?.mr_mild === 'Yes' ? 'Mild' : (editingRecord?.mr_moderate === 'Yes' ? 'Mod' : (editingRecord?.mr_severe === 'Yes' ? 'Severe' : (editingRecord?.mr ?? null)))),
    echo_e: editingRecord?.echo_e || '',
    echo_a: editingRecord?.echo_a || '',
    echo_dt: editingRecord?.echo_dt || '',
    echo_e_prime: editingRecord?.echo_e_prime || '',
    echo_tapsv: editingRecord?.echo_tapsv || '',
    echo_other: editingRecord?.echo_other || '',

    // Reports -> Blood Investigations:
    hemoglobin: editingRecord?.hemoglobin || '',
    creatinine: editingRecord?.creatinine || '',
    troponin_i: editingRecord?.troponin_i || '',
    cpk: editingRecord?.cpk || '',
    ck_mb: editingRecord?.ck_mb || '',
    sodium: editingRecord?.sodium || '',
    potassium: editingRecord?.potassium || '',
    rbs_admission: editingRecord?.rbs_admission || '',

    // Reports -> Coronary Angiogram:
    angiogram_done: editingRecord?.angiogram_done || null,
    angiogram_normal: editingRecord?.angiogram_normal === 'Yes' || editingRecord?.angiogram_normal === true,
    angiogram_1vd: editingRecord?.angiogram_1vd === 'Yes' || editingRecord?.angiogram_1vd === true,
    angiogram_2vd: editingRecord?.angiogram_2vd === 'Yes' || editingRecord?.angiogram_2vd === true,
    angiogram_3vd: editingRecord?.angiogram_3vd === 'Yes' || editingRecord?.angiogram_3vd === true,
    angiogram_lmca: editingRecord?.angiogram_lmca === 'Yes' || editingRecord?.angiogram_lmca === true,

    // Reports -> Invasive Procedures: Yes/No
    cag: editingRecord?.cag || null,
    iabp: editingRecord?.iabp || null,
    invasive_ventilation: editingRecord?.invasive_ventilation || null,
    ptca: editingRecord?.ptca || null,
    cabg: editingRecord?.cabg || null,
    other_procedure: editingRecord?.other_procedure || '',

    // Out-comes -> Clinical: Yes/No
    death: editingRecord?.death || null,
    death_date: (editingRecord?.death_date || editingRecord?.outcomes?.death_date) ? String(editingRecord?.death_date || editingRecord?.outcomes?.death_date).split('T')[0] : '',
    stemi_for_nonstemi: editingRecord?.stemi_for_nonstemi || null,
    remi_for_nstemi: editingRecord?.remi_for_nstemi || null,
    revascularization_recurrent_ischemia: editingRecord?.revascularization_recurrent_ischemia || null,
    cva_thrombotic: editingRecord?.cva_thrombotic || null,
    cva_hemorrhagic: editingRecord?.cva_hemorrhagic || null,
    major_bleeding: editingRecord?.major_bleeding || null,
    outcome_none: editingRecord?.outcome_none || null,
    outcome_other: editingRecord?.outcome_other || '',

    // Out-comes -> Discharge Medications: Yes/No
    discharge_beta_blocker: editingRecord?.discharge_beta_blocker || null,
    discharge_calcium_channel_blocker: editingRecord?.discharge_calcium_channel_blocker || null,
    discharge_nitrate: editingRecord?.discharge_nitrate || null,
    discharge_nicorandil: editingRecord?.discharge_nicorandil || null,
    discharge_ivabradine: editingRecord?.discharge_ivabradine || null,
    discharge_ranolazine: editingRecord?.discharge_ranolazine || null,
    discharge_trimetazidine: editingRecord?.discharge_trimetazidine || null,
    discharge_aspirin: editingRecord?.discharge_aspirin || null,
    discharge_clopidogrel: editingRecord?.discharge_clopidogrel || null,
    discharge_prasugrel: editingRecord?.discharge_prasugrel || null,
    discharge_ticagrelor: editingRecord?.discharge_ticagrelor || null,
    discharge_statin: editingRecord?.discharge_statin || null,
    discharge_statin_dose: editingRecord?.discharge_statin_10mg === 'Yes' ? '10 mg' : (editingRecord?.discharge_statin_20mg === 'Yes' ? '20 mg' : (editingRecord?.discharge_statin_40mg === 'Yes' ? '40 mg' : (editingRecord?.discharge_statin_80mg === 'Yes' ? '80 mg' : (editingRecord?.discharge_statin_dose ?? null)))),
    discharge_other_medication: editingRecord?.discharge_other_medication || '',

    // Length of Stay:
    iccu_hours: editingRecord?.iccu_hours || '',
    stepdown_icu_hours: editingRecord?.stepdown_icu_hours || '',
    floor_days: editingRecord?.floor_days || '',
    total_hospital_stay_days: editingRecord?.total_hospital_stay_days || '',

    // Cost of care:
    bed_charges: editingRecord?.bed_charges || '',
    drugs_disposables_cost: editingRecord?.drugs_disposables_cost || '',
    package_cost: editingRecord?.package_cost || '',
    laboratory_cost: editingRecord?.laboratory_cost || '',
    non_invasive_lab_cost: editingRecord?.non_invasive_lab_cost || '',
    consultation_cost: editingRecord?.consultation_cost || '',
    radiology_cost: editingRecord?.radiology_cost || '',
    miscellaneous_cost: editingRecord?.miscellaneous_cost || '',
    total_cost: editingRecord?.total_cost || '',

    // Follow-up grid states from database followup array
    ...getFollowupInitialState(editingRecord?.followup, editingRecord?.discharge_date || editingRecord?.admission_date || getLocalDateString()),
    visit_mode: editingRecord?.visit_mode ?? editingRecord?.followup?.[0]?.visit_mode ?? null,
    special_instructions: editingRecord?.special_instructions || editingRecord?.followup?.[0]?.special_instructions || editingRecord?.special_clinical_instructions || '',

    // Appropriateness Assessment -> Procedures:
    appr_iccu_admission: editingRecord?.appr_iccu_admission || editingRecord?.appropriateness?.iccu_admission || editingRecord?.iccu_admission || null,
    appr_iccu_transfer_out: editingRecord?.appr_iccu_transfer_out || editingRecord?.appropriateness?.iccu_transfer_out || editingRecord?.iccu_transfer_out || null,
    appr_thrombolysis_indication: editingRecord?.appr_thrombolysis_indication || editingRecord?.appropriateness?.thrombolysis_indication || editingRecord?.thrombolysis_indication || null,
    appr_ptca_indication: editingRecord?.appr_ptca_indication || editingRecord?.appropriateness?.ptca_indication || editingRecord?.ptca_indication || null,
    appr_invasive_monitoring: editingRecord?.appr_invasive_monitoring || editingRecord?.appropriateness?.invasive_monitoring || editingRecord?.invasive_monitoring || null,
    appr_iabp_indication: editingRecord?.appr_iabp_indication || editingRecord?.appropriateness?.iabp_indication || editingRecord?.iabp_indication || null,
    appr_invasive_ventilation: editingRecord?.appr_invasive_ventilation || editingRecord?.appropriateness?.invasive_ventilation || null,
    appr_dialysis_indication: editingRecord?.appr_dialysis_indication || editingRecord?.appropriateness?.dialysis_indication || editingRecord?.dialysis_indication || null,
    appr_other_procedure_name: editingRecord?.appr_other_procedure_name || editingRecord?.appropriateness?.other_procedure_name || editingRecord?.other_procedure_name || '',
    appr_other_procedure_appropriateness: editingRecord?.appr_other_procedure_appropriateness || editingRecord?.appropriateness?.other_procedure_appropriateness || editingRecord?.other_procedure_appropriateness || null,

    // Appropriateness Assessment -> Investigations:
    appr_cardiac_enzymes: editingRecord?.appr_cardiac_enzymes || editingRecord?.appropriateness?.cardiac_enzymes || editingRecord?.cardiac_enzymes || null,
    appr_bnp: editingRecord?.appr_bnp || editingRecord?.appropriateness?.bnp || null,
    appr_crp: editingRecord?.appr_crp || editingRecord?.appropriateness?.crp || null,
    appr_lipid_profile: editingRecord?.appr_lipid_profile || editingRecord?.appropriateness?.lipid_profile || null,
    appr_bedside_echo: editingRecord?.appr_bedside_echo || editingRecord?.appropriateness?.bedside_echo || null,
    appr_chest_xray: editingRecord?.appr_chest_xray || editingRecord?.appropriateness?.chest_xray || editingRecord?.chest_xray || null,

    // Appropriateness Assessment -> Drugs:
    appr_beta_blockers: editingRecord?.appr_beta_blockers || editingRecord?.appropriateness?.beta_blockers || editingRecord?.beta_blockers || null,
    appr_aspirin: editingRecord?.appr_aspirin || editingRecord?.appropriateness?.aspirin || null,
    appr_clopidogrel: editingRecord?.appr_clopidogrel || editingRecord?.appropriateness?.clopidogrel || null,
    appr_ace_inhibitor: editingRecord?.appr_ace_inhibitor || editingRecord?.appropriateness?.ace_inhibitor || editingRecord?.ace_inhibitor || null,
    appr_arb: editingRecord?.appr_arb || editingRecord?.appropriateness?.arb || editingRecord?.arb || null,
    appr_statin: editingRecord?.appr_statin || editingRecord?.appropriateness?.statin || null,
    appr_diuretic: editingRecord?.appr_diuretic || editingRecord?.appropriateness?.diuretic || editingRecord?.diuretic || null,
    appr_lanoxin: editingRecord?.appr_lanoxin || editingRecord?.appropriateness?.lanoxin || editingRecord?.lanoxin || null,
    appr_anticoagulant: editingRecord?.appr_anticoagulant || editingRecord?.appropriateness?.anticoagulant || editingRecord?.anticoagulant || null,
    appr_amiodarone: editingRecord?.appr_amiodarone || editingRecord?.appropriateness?.amiodarone || editingRecord?.amiodarone || null,
    appr_other_drug_name: editingRecord?.appr_other_drug_name || editingRecord?.appropriateness?.other_drug_name || editingRecord?.other_drug_name || '',
    appr_other_drug_appropriateness: editingRecord?.appr_other_drug_appropriateness || editingRecord?.appropriateness?.other_drug_appropriateness || editingRecord?.other_drug_appropriateness || null,

    // Appropriateness Notes:
    appr_iccu_admission_note: editingRecord?.appr_iccu_admission_note ?? editingRecord?.appropriateness?.iccu_admission_note ?? editingRecord?.iccu_admission_note ?? '',
    appr_iccu_transfer_out_note: editingRecord?.appr_iccu_transfer_out_note ?? editingRecord?.appropriateness?.iccu_transfer_out_note ?? editingRecord?.iccu_transfer_out_note ?? '',
    appr_thrombolysis_indication_note: editingRecord?.appr_thrombolysis_indication_note ?? editingRecord?.appr_tlt_note ?? editingRecord?.appropriateness?.tlt_note ?? editingRecord?.tlt_note ?? '',
    appr_ptca_indication_note: editingRecord?.appr_ptca_indication_note ?? editingRecord?.appr_ptca_note ?? editingRecord?.appropriateness?.ptca_note ?? editingRecord?.ptca_note ?? '',
    appr_invasive_monitoring_note: editingRecord?.appr_invasive_monitoring_note ?? editingRecord?.appropriateness?.invasive_monitoring_note ?? editingRecord?.invasive_monitoring_note ?? '',
    appr_iabp_indication_note: editingRecord?.appr_iabp_indication_note ?? editingRecord?.appr_iabp_note ?? editingRecord?.appropriateness?.iabp_note ?? editingRecord?.iabp_note ?? '',
    appr_invasive_ventilation_note: editingRecord?.appr_invasive_ventilation_note ?? editingRecord?.appropriateness?.invasive_ventilation_note ?? editingRecord?.invasive_ventilation_note ?? '',
    appr_dialysis_indication_note: editingRecord?.appr_dialysis_indication_note ?? editingRecord?.appropriateness?.dialysis_note ?? editingRecord?.dialysis_note ?? '',
    appr_other_procedure_appropriateness_note: editingRecord?.appr_other_procedure_appropriateness_note ?? editingRecord?.appr_any_other_procedure_note ?? editingRecord?.appropriateness?.any_other_procedure_note ?? editingRecord?.any_other_procedure_note ?? '',

    appr_cardiac_enzymes_note: editingRecord?.appr_cardiac_enzymes_note ?? editingRecord?.appropriateness?.cardiac_enzymes_note ?? editingRecord?.cardiac_enzymes_note ?? '',
    appr_bnp_note: editingRecord?.appr_bnp_note ?? editingRecord?.appropriateness?.bnp_note ?? editingRecord?.bnp_note ?? '',
    appr_crp_note: editingRecord?.appr_crp_note ?? editingRecord?.appropriateness?.crp_note ?? editingRecord?.crp_note ?? '',
    appr_lipid_profile_note: editingRecord?.appr_lipid_profile_note ?? editingRecord?.appropriateness?.lipid_profile_note ?? editingRecord?.lipid_profile_note ?? '',
    appr_bedside_echo_note: editingRecord?.appr_bedside_echo_note ?? editingRecord?.appr_bed_side_echo_note ?? editingRecord?.appropriateness?.bed_side_echo_note ?? editingRecord?.bed_side_echo_note ?? '',
    appr_chest_xray_note: editingRecord?.appr_chest_xray_note ?? editingRecord?.appr_cxr_note ?? editingRecord?.appropriateness?.cxr_note ?? editingRecord?.cxr_note ?? '',

    appr_beta_blockers_note: editingRecord?.appr_beta_blockers_note ?? editingRecord?.appropriateness?.beta_blockers_note ?? editingRecord?.beta_blockers_note ?? '',
    appr_aspirin_note: editingRecord?.appr_aspirin_note ?? editingRecord?.appropriateness?.aspirin_note ?? editingRecord?.aspirin_note ?? '',
    appr_clopidogrel_note: editingRecord?.appr_clopidogrel_note ?? editingRecord?.appropriateness?.clopidogrel_note ?? editingRecord?.clopidogrel_note ?? '',
    appr_ace_inhibitor_note: editingRecord?.appr_ace_inhibitor_note ?? editingRecord?.appropriateness?.ace_inhibitor_note ?? editingRecord?.ace_inhibitor_note ?? '',
    appr_arb_note: editingRecord?.appr_arb_note ?? editingRecord?.appropriateness?.arb_note ?? editingRecord?.arb_note ?? '',
    appr_statin_note: editingRecord?.appr_statin_note ?? editingRecord?.appropriateness?.statin_note ?? editingRecord?.statin_note ?? '',
    appr_diuretic_note: editingRecord?.appr_diuretic_note ?? editingRecord?.appropriateness?.diuretic_note ?? editingRecord?.diuretic_note ?? '',
    appr_lanoxin_note: editingRecord?.appr_lanoxin_note ?? editingRecord?.appropriateness?.lanoxin_note ?? editingRecord?.lanoxin_note ?? '',
    appr_anticoagulant_note: editingRecord?.appr_anticoagulant_note ?? editingRecord?.appropriateness?.anticoagulant_note ?? editingRecord?.anticoagulant_note ?? '',
    appr_amiodarone_note: editingRecord?.appr_amiodarone_note ?? editingRecord?.appropriateness?.amiodarone_note ?? editingRecord?.amiodarone_note ?? '',
    appr_other_drug_appropriateness_note: editingRecord?.appr_other_drug_appropriateness_note ?? editingRecord?.appr_any_other_drug_note ?? editingRecord?.appropriateness?.any_other_drug_note ?? editingRecord?.any_other_drug_note ?? ''
  });

  const [formErrors, setFormErrors] = useState({});
  const { consultants: primaryConsultantOptions } = usePrimaryConsultants(formData.primary_consultant);

  // Calculate dynamic TIMI Score points exactly based on PDF Page 1 & 2
  const calculateTimiScore = (data) => {
    let score = 0;
    if (data.age_gt_75 === 'Yes') score += 3;
    if (data.age_65_to_74 === 'Yes') score += 2;
    if (data.history_dm_htn_angina === 'Yes') score += 1;
    if (data.sbp_lt_100 === 'Yes') score += 3;
    if (data.heart_rate_gt_100 === 'Yes') score += 2;
    if (['I', 'II', 'III', 'IV', 'Yes'].includes(data.killip_class_ii_to_iv)) score += 2;
    if (data.anterior_mi_or_lbbb === 'Yes') score += 1;
    if (data.weight_lt_67kg === 'Yes') score += 1;
    if (data.reperfusion_gt_4hrs === 'Yes') score += 1;
    if (data.chd_risk_factors_ge_3 === 'Yes') score += 1;
    if (data.prior_coronary_stenosis_gt_50 === 'Yes') score += 1;
    if (data.st_deviation_at_admission === 'Yes') score += 1;
    if (data.anginal_episodes_ge_2_last_24hrs === 'Yes') score += 1;
    if (data.elevated_serum_cardiac_markers === 'Yes') score += 1;
    return score;
  };

  const handleChange = (field, value) => {
    let sanitizedVal = value;
    const percentageFields = ['echo_ef'];
    const decimalFields = [
      'echo_e', 'echo_a', 'echo_dt', 'echo_e_prime', 'echo_tapsv',
      'hemoglobin', 'creatinine', 'sodium', 'potassium', 'rbs_admission',
      'stent_diameter', 'stent_length'
    ];
    if (percentageFields.includes(field)) {
      if (typeof sanitizedVal === 'string' && sanitizedVal.includes('-')) {
        sanitizedVal = sanitizedVal.replace(/-/g, '');
      }
      sanitizedVal = sanitizePercentage(sanitizedVal, 3);
    } else if (decimalFields.includes(field)) {
      if (typeof sanitizedVal === 'string' && sanitizedVal.includes('-')) {
        sanitizedVal = sanitizedVal.replace(/-/g, '');
      }
      sanitizedVal = sanitizeDecimal(sanitizedVal, 3);
    }

    setFormData((prev) => {
      const updated = { ...prev, [field]: sanitizedVal };

      if (field === 'admission_type') {
        updated.admission_reason = '';
      }

      if (field === 'treatment_strategy') {
        updated.pami = sanitizedVal ? (sanitizedVal === 'PAMI' ? 'Yes' : 'No') : null;
        updated.thrombolysis = sanitizedVal ? (sanitizedVal === 'Thrombolysis' ? 'Yes' : 'No') : null;
        updated.conservative = sanitizedVal ? (sanitizedVal === 'Conservative' ? 'Yes' : 'No') : null;
        updated.none = sanitizedVal ? (sanitizedVal === 'None' ? 'Yes' : 'No') : null;
      }

      if (field === 'death') {
        if (sanitizedVal === 'Yes') {
          if (!updated.death_date) {
            const todayStr = getLocalDateString();
            const defaultDate = updated.discharge_date || todayStr;
            updated.death_date = defaultDate > todayStr ? todayStr : defaultDate;
          }
        } else {
          updated.death_date = '';
        }
      }

      if (field === 'death_date') {
        const todayStr = getLocalDateString();
        if (sanitizedVal && sanitizedVal > todayStr) {
          showAlert?.({ type: 'danger', title: 'Invalid Date', message: 'Date of death cannot be in the future.', confirmText: 'OK' });
          updated.death_date = todayStr;
        }
      }

      // Recompute TIMI Risk Score dynamically
      updated.timi_total_score = calculateTimiScore(updated);

      // Safe date helper
      const isValidDateStr = (dStr) => {
        if (!dStr || typeof dStr !== 'string' || dStr.trim() === '') return false;
        const d = new Date(dStr);
        return !isNaN(d.getTime());
      };

      // Recompute stay duration & validate chronological order
      if (field === 'discharge_date' || field === 'admission_date') {
        const baseDate = field === 'discharge_date' ? (value || updated.admission_date) : (updated.discharge_date || value);
        if (baseDate && isValidDateStr(baseDate)) {
          if (!updated.custom_date_1m) updated.date_1m = calculateExpectedDate(baseDate, 1) || '';
          if (!updated.custom_date_3m) updated.date_3m = calculateExpectedDate(baseDate, 3) || '';
          if (!updated.custom_date_6m) updated.date_6m = calculateExpectedDate(baseDate, 6) || '';
          if (!updated.custom_date_12m) updated.date_12m = calculateExpectedDate(baseDate, 12) || '';
        }
      }

      if (['iccu_hours', 'stepdown_icu_hours', 'floor_days'].includes(field)) {
        const iccu = parseFloat(updated.iccu_hours) || 0;
        const stepdown = parseFloat(updated.stepdown_icu_hours) || 0;
        const floor = parseFloat(updated.floor_days) || 0;
        updated.total_hospital_stay_days = Math.round(((iccu + stepdown) / 24 + floor) * 10) / 10;
      }

      // Recompute cost summation
      if ([
        'bed_charges', 'drugs_disposables_cost', 'package_cost', 'laboratory_cost',
        'non_invasive_lab_cost', 'consultation_cost', 'radiology_cost', 'miscellaneous_cost'
      ].includes(field)) {
        const costKeys = [
          'bed_charges', 'drugs_disposables_cost', 'package_cost', 'laboratory_cost',
          'non_invasive_lab_cost', 'consultation_cost', 'radiology_cost', 'miscellaneous_cost'
        ];
        let total = 0;
        costKeys.forEach(k => {
          total += parseFloat(updated[k]) || 0;
        });
        updated.total_cost = total;
      }

      return updated;
    });

    if (formErrors[field]) {
      setFormErrors((prev) => {
        const next = { ...prev };
        delete next[field];
        return next;
      });
    }
  };

  // Sync editingRecord to admission_type and admission_reason
  useEffect(() => {
    if (editingRecord) {
      setFormData((prev) => {
        const nextType = editingRecord?.admission_type ?? editingRecord?.admissionType ?? prev.admission_type ?? '';
        const nextReason = editingRecord?.admission_reason ?? editingRecord?.admissionReason ?? prev.admission_reason ?? '';
        const nextInsuranceMode = editingRecord?.insurance_mode ?? editingRecord?.insuranceMode ?? prev.insurance_mode ?? '';

        const recDeath = editingRecord?.death ?? editingRecord?.outcomes?.death;
        const nextDeath = (recDeath === 'Yes' || recDeath === '1' || recDeath === 1 || recDeath === true)
          ? 'Yes'
          : (recDeath === 'No' || recDeath === '0' || recDeath === 0 || recDeath === false)
            ? 'No'
            : (recDeath ?? prev.death ?? null);

        const rawDeathDate = editingRecord?.death_date || editingRecord?.outcomes?.death_date || editingRecord?.date_of_death || editingRecord?.dateOfDeath;
        const nextDeathDate = rawDeathDate ? String(rawDeathDate).split('T')[0] : (prev.death_date || '');

        if (
          prev.admission_type === nextType &&
          prev.admission_reason === nextReason &&
          prev.insurance_mode === nextInsuranceMode &&
          prev.death === nextDeath &&
          prev.death_date === nextDeathDate
        ) {
          return prev;
        }

        return {
          ...prev,
          admission_type: nextType,
          admission_reason: nextReason,
          insurance_mode: nextInsuranceMode,
          death: nextDeath,
          death_date: nextDeathDate
        };
      });
    }
  }, [editingRecord]);

  const handleAdmissionTypeChange = (value) => {
    handleChange('admission_type', value);
  };

  const handleToggleRadio = (field, opt) => {
    if (readOnly) return;
    handleChange(field, formData[field] === opt ? '' : opt);
  };

  const getFlattenedData = () => {
    const payload = { ...formData };
    payload.admission_type = formData.admission_type || null;
    payload.admission_reason = formData.admission_reason || null;
    payload.insurance_mode = formData.insurance_mode || null;
    payload.death = formData.death || null;
    payload.death_date = formData.death === 'Yes' ? (formData.death_date || null) : null;
    if (!payload.acs_no || String(payload.acs_no).trim() === 'ACS.' || String(payload.acs_no).trim().length <= 4) {
      payload.acs_no = null;
    }

    // Map statin doses
    payload.statin_10mg = formData.statin_dose ? (formData.statin_dose === '10 mg' ? 'Yes' : 'No') : null;
    payload.statin_20mg = formData.statin_dose ? (formData.statin_dose === '20 mg' ? 'Yes' : 'No') : null;
    payload.statin_40mg = formData.statin_dose ? (formData.statin_dose === '40 mg' ? 'Yes' : 'No') : null;
    payload.statin_80mg = formData.statin_dose ? (formData.statin_dose === '80 mg' ? 'Yes' : 'No') : null;

    payload.discharge_statin_10mg = formData.discharge_statin_dose ? (formData.discharge_statin_dose === '10 mg' ? 'Yes' : 'No') : null;
    payload.discharge_statin_20mg = formData.discharge_statin_dose ? (formData.discharge_statin_dose === '20 mg' ? 'Yes' : 'No') : null;
    payload.discharge_statin_40mg = formData.discharge_statin_dose ? (formData.discharge_statin_dose === '40 mg' ? 'Yes' : 'No') : null;
    payload.discharge_statin_80mg = formData.discharge_statin_dose ? (formData.discharge_statin_dose === '80 mg' ? 'Yes' : 'No') : null;

    // Map treatment strategies
    payload.pami = formData.treatment_strategy ? (formData.treatment_strategy === 'PAMI' ? 'Yes' : 'No') : null;
    payload.thrombolysis = formData.treatment_strategy ? (formData.treatment_strategy === 'Thrombolysis' ? 'Yes' : 'No') : null;
    payload.conservative = formData.treatment_strategy ? (formData.treatment_strategy === 'Conservative' ? 'Yes' : 'No') : null;
    payload.none = formData.treatment_strategy ? (formData.treatment_strategy === 'None' ? 'Yes' : 'No') : null;

    // Map thrombosuction
    payload.thrombosuction_done = formData.thrombosuction_done ? (formData.thrombosuction_done === 'Done' ? 'Yes' : 'No') : null;
    payload.thrombosuction_not_done = formData.thrombosuction_done ? (formData.thrombosuction_done === 'Not done' ? 'Yes' : 'No') : null;

    // Map stent type
    payload.stent_des = formData.stent_type ? (formData.stent_type === 'DES' ? 'Yes' : 'No') : null;
    payload.stent_bms = formData.stent_type ? (formData.stent_type === 'BMS' ? 'Yes' : 'No') : null;

    // Map ECG parameters
    payload.av_block_none = formData.av_block ? (formData.av_block === 'None' ? 'Yes' : 'No') : null;
    payload.av_block_first_degree = formData.av_block ? (formData.av_block === '1-degree' ? 'Yes' : 'No') : null;
    payload.av_block_second_degree = formData.av_block ? (formData.av_block === '2-degree' ? 'Yes' : 'No') : null;
    payload.av_block_chb = formData.av_block ? (formData.av_block === 'CHB' ? 'Yes' : 'No') : null;

    payload.bbb_none = formData.bbb ? (formData.bbb === 'None' ? 'Yes' : 'No') : null;
    payload.bbb_rbbb = formData.bbb ? (formData.bbb === 'RBBB' ? 'Yes' : 'No') : null;
    payload.bbb_lbbb = formData.bbb ? (formData.bbb === 'LBBB' ? 'Yes' : 'No') : null;
    payload.bbb_indeterminate = formData.bbb ? (formData.bbb === 'Indeterminate' ? 'Yes' : 'No') : null;

    payload.rhythm_nsr = formData.ecg_rhythm ? (formData.ecg_rhythm === 'NSR' ? 'Yes' : 'No') : null;
    payload.rhythm_af = formData.ecg_rhythm ? (formData.ecg_rhythm === 'AF' ? 'Yes' : 'No') : null;
    payload.rhythm_svt = formData.ecg_rhythm ? (formData.ecg_rhythm === 'SVT' ? 'Yes' : 'No') : null;
    payload.rhythm_vt = formData.ecg_rhythm ? (formData.ecg_rhythm === 'VT' ? 'Yes' : 'No') : null;
    payload.rhythm_vf = formData.ecg_rhythm ? (formData.ecg_rhythm === 'VF' ? 'Yes' : 'No') : null;

    // Map Echo parameters
    payload.lv_function_normal = formData.lv_function ? (formData.lv_function === 'Normal' ? 'Yes' : 'No') : null;
    payload.lv_function_mild_lvd = formData.lv_function ? (formData.lv_function === 'Mild LVD' ? 'Yes' : 'No') : null;
    payload.lv_function_moderate_lvd = formData.lv_function ? ((formData.lv_function === 'Mod. LVD' || formData.lv_function === 'Moderate LVD') ? 'Yes' : 'No') : null;
    payload.lv_function_severe_lvd = formData.lv_function ? ((formData.lv_function === 'Sev.LVD' || formData.lv_function === 'Severe LVD') ? 'Yes' : 'No') : null;

    payload.mr_grade = formData.mr;
    payload.mr_none = formData.mr ? (formData.mr === 'None' ? 'Yes' : 'No') : null;
    payload.mr_mild = formData.mr ? (formData.mr === 'Mild' ? 'Yes' : 'No') : null;
    payload.mr_moderate = formData.mr ? ((formData.mr === 'Mod' || formData.mr === 'Moderate') ? 'Yes' : 'No') : null;
    payload.mr_severe = formData.mr ? (formData.mr === 'Severe' ? 'Yes' : 'No') : null;

    // Follow-up mapper to handle table columns with filtering of untouched intervals
    const timeframes = [
      { key: '1m', label: '1-Month', months: 1 },
      { key: '3m', label: '3-Month', months: 3 },
      { key: '6m', label: '6-Month', months: 6 },
      { key: '12m', label: '12-Month', months: 12 }
    ];

    const baseFollowupDate = formData.discharge_date || formData.admission_date;

    payload.followup = timeframes
      .filter(tf => formData[`enabled_${tf.key}`] === true)
      .map(tf => {
        const customDate = formData[`date_${tf.key}`];
        const finalDate = customDate || calculateExpectedDate(baseFollowupDate, tf.months);

        const angina = formData[`angina_${tf.key}`] || null;
        const funcClass = formData[`func_${tf.key}`] || null;
        const antiangRaw = formData[`antiang_${tf.key}`];
        const antianginals = antiangRaw !== '' && antiangRaw !== null && antiangRaw !== undefined ? parseInt(antiangRaw, 10) : null;
        const dapt = formData[`dapt_${tf.key}`] || null;
        const statin = formData[`statin_${tf.key}`] || null;
        const beta = formData[`beta_${tf.key}`] || null;
        const ace = formData[`ace_${tf.key}`] || null;
        const aldo = formData[`aldo_${tf.key}`] || null;
        const acs = formData[`acs_${tf.key}`] || null;
        const ptca = formData[`ptca_${tf.key}`] || null;
        const cabg = formData[`cabg_${tf.key}`] || null;
        const death = formData[`death_${tf.key}`] || null;
        const other = (formData[`other_${tf.key}`] || '').trim();

        return {
          followup_month: tf.label,
          followup_date: finalDate,
          angina,
          functional_class: funcClass,
          number_of_antianginals: antianginals,
          dual_antiplatelets: dapt,
          statins: statin,
          beta_blocker: beta,
          acei_arb: ace,
          aldosterone_antagonist: aldo,
          acs_hospitalization: acs,
          ptca,
          cabg,
          death,
          other_event: other,
          visit_mode: formData.visit_mode || null,
          special_instructions: formData.special_instructions || null
        };
      });


    // Map heparin strategy
    payload.heparin_ufh_iv = formData.heparin_strategy ? (formData.heparin_strategy === 'UFH i.v alone' ? 'Yes' : 'No') : null;
    payload.heparin_ufh_sc = formData.heparin_strategy ? (formData.heparin_strategy === 'UFH s.c alone' ? 'Yes' : 'No') : null;
    payload.heparin_lmwh = formData.heparin_strategy ? (formData.heparin_strategy === 'LMWH alone' ? 'Yes' : 'No') : null;
    payload.heparin_ufh_iv_sc = formData.heparin_strategy ? (formData.heparin_strategy === 'UFH i.v+UFHs.c' ? 'Yes' : 'No') : null;
    payload.heparin_ufh_iv_lmwh = formData.heparin_strategy ? (formData.heparin_strategy === 'UFH i.v + LMWH' ? 'Yes' : 'No') : null;

    // Map Appropriateness Assessment (prefixed to avoid naming collisions in backend):
    payload.appr_iccu_admission = formData.appr_iccu_admission;
    payload.appr_iccu_admission_note = (formData.appr_iccu_admission_note || '').slice(0, 150);
    payload.appr_iccu_transfer_out = formData.appr_iccu_transfer_out;
    payload.appr_iccu_transfer_out_note = (formData.appr_iccu_transfer_out_note || '').slice(0, 150);
    payload.appr_thrombolysis_indication = formData.appr_thrombolysis_indication;
    payload.appr_thrombolysis_indication_note = (formData.appr_thrombolysis_indication_note || '').slice(0, 150);
    payload.appr_ptca_indication = formData.appr_ptca_indication;
    payload.appr_ptca_indication_note = (formData.appr_ptca_indication_note || '').slice(0, 150);
    payload.appr_invasive_monitoring = formData.appr_invasive_monitoring;
    payload.appr_invasive_monitoring_note = (formData.appr_invasive_monitoring_note || '').slice(0, 150);
    payload.appr_iabp_indication = formData.appr_iabp_indication;
    payload.appr_iabp_indication_note = (formData.appr_iabp_indication_note || '').slice(0, 150);
    payload.appr_invasive_ventilation = formData.appr_invasive_ventilation;
    payload.appr_invasive_ventilation_note = (formData.appr_invasive_ventilation_note || '').slice(0, 150);
    payload.appr_dialysis_indication = formData.appr_dialysis_indication;
    payload.appr_dialysis_indication_note = (formData.appr_dialysis_indication_note || '').slice(0, 150);
    payload.appr_other_procedure_name = (formData.appr_other_procedure_name || '').slice(0, 150);
    payload.appr_other_procedure_appropriateness = formData.appr_other_procedure_appropriateness;
    payload.appr_other_procedure_appropriateness_note = (formData.appr_other_procedure_appropriateness_note || '').slice(0, 150);

    payload.appr_cardiac_enzymes = formData.appr_cardiac_enzymes;
    payload.appr_cardiac_enzymes_note = (formData.appr_cardiac_enzymes_note || '').slice(0, 150);
    payload.appr_bnp = formData.appr_bnp;
    payload.appr_bnp_note = (formData.appr_bnp_note || '').slice(0, 150);
    payload.appr_crp = formData.appr_crp;
    payload.appr_crp_note = (formData.appr_crp_note || '').slice(0, 150);
    payload.appr_lipid_profile = formData.appr_lipid_profile;
    payload.appr_lipid_profile_note = (formData.appr_lipid_profile_note || '').slice(0, 150);
    payload.appr_bedside_echo = formData.appr_bedside_echo;
    payload.appr_bedside_echo_note = (formData.appr_bedside_echo_note || '').slice(0, 150);
    payload.appr_chest_xray = formData.appr_chest_xray;
    payload.appr_chest_xray_note = (formData.appr_chest_xray_note || '').slice(0, 150);

    payload.appr_beta_blockers = formData.appr_beta_blockers;
    payload.appr_beta_blockers_note = (formData.appr_beta_blockers_note || '').slice(0, 150);
    payload.appr_aspirin = formData.appr_aspirin;
    payload.appr_aspirin_note = (formData.appr_aspirin_note || '').slice(0, 150);
    payload.appr_clopidogrel = formData.appr_clopidogrel;
    payload.appr_clopidogrel_note = (formData.appr_clopidogrel_note || '').slice(0, 150);
    payload.appr_ace_inhibitor = formData.appr_ace_inhibitor;
    payload.appr_ace_inhibitor_note = (formData.appr_ace_inhibitor_note || '').slice(0, 150);
    payload.appr_arb = formData.appr_arb;
    payload.appr_arb_note = (formData.appr_arb_note || '').slice(0, 150);
    payload.appr_statin = formData.appr_statin;
    payload.appr_statin_note = (formData.appr_statin_note || '').slice(0, 150);
    payload.appr_diuretic = formData.appr_diuretic;
    payload.appr_diuretic_note = (formData.appr_diuretic_note || '').slice(0, 150);
    payload.appr_lanoxin = formData.appr_lanoxin;
    payload.appr_lanoxin_note = (formData.appr_lanoxin_note || '').slice(0, 150);
    payload.appr_anticoagulant = formData.appr_anticoagulant;
    payload.appr_anticoagulant_note = (formData.appr_anticoagulant_note || '').slice(0, 150);
    payload.appr_amiodarone = formData.appr_amiodarone;
    payload.appr_amiodarone_note = (formData.appr_amiodarone_note || '').slice(0, 150);
    payload.appr_other_drug_name = (formData.appr_other_drug_name || '').slice(0, 150);
    payload.appr_other_drug_appropriateness = formData.appr_other_drug_appropriateness;
    payload.appr_other_drug_appropriateness_note = (formData.appr_other_drug_appropriateness_note || '').slice(0, 150);

    // Follow-up visit mode & special instructions
    payload.visit_mode = formData.visit_mode || null;
    payload.special_instructions = formData.special_instructions || '';

    return payload;
  };

  const fillDummyData = () => {
    const todayStr = getLocalDateString();
    const dummy = {
      reg_patient_id: patient.id || patient.reg_patient_id || '',
      acs_no: formData.acs_no,
      ip_no: formData.ip_no,
      admission_date: todayStr,
      discharge_date: todayStr,
      primary_consultant: primaryConsultantOptions[0] || '',
      admission_type: 'Admission',
      admission_reason: 'Acute Coronary Syndrome',
      insurance_mode: 'Private Insurance',

      hypertension: 'Yes',
      diabetes: 'Yes',
      smoking: 'No',
      renal_failure: 'No',
      copd: 'No',
      cva: 'No',
      prior_acs: 'No',
      prior_ptca: 'No',
      prior_cabg: 'No',
      other_background: 'None',

      typical_angina: 'Yes',
      atypical_chest_pain: 'No',
      breathlessness: 'Yes',
      syncope_presyncope: 'No',
      pulse_rate: 88,
      systolic_bp: 135,
      diastolic_bp: 85,

      age_gt_75: patientAge >= 75 ? 'Yes' : 'No',
      age_65_to_74: (patientAge >= 65 && patientAge < 75) ? 'Yes' : 'No',
      history_dm_htn_angina: 'Yes',
      sbp_lt_100: 'No',
      heart_rate_gt_100: 'No',
      killip_class_ii_to_iv: 'No',
      anterior_mi_or_lbbb: 'No',
      weight_lt_67kg: 'No',
      reperfusion_gt_4hrs: 'Yes',
      chd_risk_factors_ge_3: 'Yes',
      prior_coronary_stenosis_gt_50: 'Yes',
      st_deviation_at_admission: 'Yes',
      anginal_episodes_ge_2_last_24hrs: 'Yes',
      elevated_serum_cardiac_markers: 'Yes',
      timi_total_score: 5,

      lvf: 'No',
      vt_vf: 'No',
      bbb_chb: 'No',
      elevated_bnp: 'No',
      elevated_crp: 'No',

      treatment_strategy: 'PAMI',
      pami: 'Yes',
      thrombolysis: 'No',
      conservative: 'No',
      none: 'No',

      door_to_balloon_time: 45,
      vessel_lmca: false,
      vessel_lad: true,
      vessel_diagonal: false,
      vessel_lcx: false,
      vessel_ramus: false,
      vessel_om: false,
      vessel_rca: false,
      vessel_pda: false,
      vessel_segment: 'Proximal',
      thrombosuction_done: 'Not done',
      stent_type: 'DES',
      stent_diameter: 3.5,
      stent_length: 28,
      procedural_success: 'Yes',
      timi_flow: 3,
      complication_none: true,
      complication_tamponade: false,
      complication_major_bleed: false,
      complication_stroke: false,
      complication_stent_thrombosis: false,
      complication_mi: false,
      complication_death: false,
      complication_emergency_cabg: false,

      door_to_needle_time: 30,
      drug_stk: false,
      drug_uk: false,
      drug_reteplase: false,
      drug_tenecteplase: true,
      thrombolysis_dose: '40 mg',

      heparin_strategy: 'LMWH alone',
      statin: 'Yes',
      statin_dose: '40 mg',
      other_drugs: 'None',

      bedside_echo: 'Yes',
      departmental_echo: 'Yes',
      stress_testing: 'No',
      lipid_profile: 'Yes',
      bnp: 'No',
      crp: 'No',
      troponin_test: 'Yes',
      cpk_ckmb: 'Yes',
      rft: 'Yes',
      lft: 'Yes',
      electrolytes: 'Yes',
      hemogram: 'Yes',
      cxr: 'Yes',
      diagnostic_other: '',

      ecg_heart_rate: 88,
      av_block: 'None',
      bbb: 'None',
      qwaves_none: true,
      qwaves_inferior: false,
      qwaves_anteroseptal: false,
      qwaves_anterior: false,
      qwaves_anterolateral: false,
      qwaves_lateral: false,
      st_depression_none: false,
      st_depression_inferior: false,
      st_depression_anteroseptal: false,
      st_depression_anterior: true,
      st_depression_anterolateral: false,
      st_depression_lateral: false,
      t_inversion_none: false,
      t_inversion_inferior: false,
      t_inversion_anteroseptal: false,
      t_inversion_anterior: true,
      t_inversion_anterolateral: false,
      t_inversion_lateral: false,
      ecg_rhythm: 'NSR',
      ecg_other: '',

      echo_ef: 52,
      lv_function: 'Normal',
      rwma_lad: true,
      rwma_rca: false,
      rwma_lcx: false,
      mr: 'None',
      echo_e: 0.8,
      echo_a: 0.7,
      echo_dt: 190,
      echo_e_prime: 8.5,
      echo_tapsv: 18,
      echo_other: '',

      hemoglobin: 13.8,
      creatinine: 0.95,
      troponin_i: '1.24 ng/mL',
      cpk: '145 U/L',
      ck_mb: '28 U/L',
      sodium: 139,
      potassium: 4.1,
      rbs_admission: 118,

      angiogram_done: 'Yes',
      angiogram_normal: false,
      angiogram_1vd: true,
      angiogram_2vd: false,
      angiogram_3vd: false,
      angiogram_lmca: false,

      cag: 'Yes',
      iabp: 'No',
      invasive_ventilation: 'No',
      ptca: 'Yes',
      cabg: 'No',
      other_procedure: '',

      death: 'No',
      death_date: '',
      stemi_for_nonstemi: 'No',
      remi_for_nstemi: 'No',
      revascularization_recurrent_ischemia: 'No',
      cva_thrombotic: 'No',
      cva_hemorrhagic: 'No',
      major_bleeding: 'No',
      outcome_none: 'No',
      outcome_other: '',

      discharge_beta_blocker: 'Yes',
      discharge_calcium_channel_blocker: 'No',
      discharge_nitrate: 'Yes',
      discharge_nicorandil: 'No',
      discharge_ivabradine: 'No',
      discharge_ranolazine: 'Yes',
      discharge_trimetazidine: 'No',
      discharge_aspirin: 'Yes',
      discharge_clopidogrel: 'No',
      discharge_prasugrel: 'No',
      discharge_ticagrelor: 'Yes',
      discharge_statin: 'Yes',
      discharge_statin_dose: '40 mg',
      discharge_other_medication: 'Lansoprazole 30mg QD',

      iccu_hours: 36,
      stepdown_icu_hours: 12,
      floor_days: 3,
      total_hospital_stay_days: 5,

      bed_charges: 15000,
      drugs_disposables_cost: 35000,
      package_cost: 95000,
      laboratory_cost: 8500,
      non_invasive_lab_cost: 3200,
      consultation_cost: 7500,
      radiology_cost: 4500,
      miscellaneous_cost: 2500,
      total_cost: 171200,

      angina_1m: 'No', angina_3m: 'No', angina_6m: 'No', angina_12m: 'No',
      func_1m: 'Class I', func_3m: 'Class I', func_6m: 'Class I', func_12m: 'Class I',
      antiang_1m: '1', antiang_3m: '1', antiang_6m: '1', antiang_12m: '1',
      dapt_1m: 'Yes', dapt_3m: 'Yes', dapt_6m: 'Yes', dapt_12m: 'Yes',
      statin_1m: 'Yes', statin_3m: 'Yes', statin_6m: 'Yes', statin_12m: 'Yes',
      beta_1m: 'Yes', beta_3m: 'Yes', beta_6m: 'Yes', beta_12m: 'Yes',
      ace_1m: 'No', ace_3m: 'No', ace_6m: 'No', ace_12m: 'No',
      aldo_1m: 'No', aldo_3m: 'No', aldo_6m: 'No', aldo_12m: 'No',
      acs_1m: 'No', acs_3m: 'No', acs_6m: 'No', acs_12m: 'No',
      ptca_1m: 'No', ptca_3m: 'No', ptca_6m: 'No', ptca_12m: 'No',
      cabg_1m: 'No', cabg_3m: 'No', cabg_6m: 'No', cabg_12m: 'No',
      death_1m: 'No', death_3m: 'No', death_6m: 'No', death_12m: 'No',
      other_1m: '', other_3m: '', other_6m: '', other_12m: '',

      visit_mode: 'In-Person',
      special_instructions: 'Follow-up in cardiology OPD with repeat lipid profile and ECG.',

      appr_iccu_admission: 'Appropriate',
      appr_iccu_transfer_out: 'Appropriate',
      appr_thrombolysis_indication: 'Inappropriate',
      appr_ptca_indication: 'Appropriate',
      appr_invasive_monitoring: 'Appropriate',
      appr_iabp_indication: 'Inappropriate',
      appr_invasive_ventilation: 'Inappropriate',
      appr_dialysis_indication: 'Inappropriate',
      appr_other_procedure_name: 'CABG',
      appr_other_procedure_appropriateness: 'Appropriate',

      appr_cardiac_enzymes: 'Appropriate',
      appr_bnp: 'Appropriate',
      appr_crp: 'Inappropriate',
      appr_lipid_profile: 'Appropriate',
      appr_bedside_echo: 'Appropriate',
      appr_chest_xray: 'Appropriate',

      appr_beta_blockers: 'Appropriate',
      appr_aspirin: 'Appropriate',
      appr_clopidogrel: 'Appropriate',
      appr_ace_inhibitor: 'Appropriate',
      appr_arb: 'Inappropriate',
      appr_statin: 'Appropriate',
      appr_diuretic: 'Inappropriate',
      appr_lanoxin: 'Inappropriate',
      appr_anticoagulant: 'Appropriate',
      appr_amiodarone: 'Inappropriate',
      appr_other_drug_name: 'Ivabradine',
      appr_other_drug_appropriateness: 'Appropriate'
    };

    dummy.timi_total_score = calculateTimiScore(dummy);
    setFormData(dummy);
  };

  useImperativeHandle(ref, () => ({
    fillDummyData,
    getSubmissionData: () => getFlattenedData(),
    validateForm: async (isDraft = false) => {
      if (isDraft) return true;
      if (!formData.admission_type) {
        setFormErrors(prev => ({
          ...prev,
          admission_type: 'Admission Type is required'
        }));
        if (showAlert) {
          showAlert({
            type: 'danger',
            title: 'Validation Error',
            message: 'Admission Type is required before finalizing submission.',
            confirmText: 'OK',
            targetField: 'nstemi_admission_type'
          });
        }
        return false;
      }
      if (isUniqueChecking) {
        if (showAlert) {
          showAlert({
            type: 'info',
            title: 'Verifying Identifier',
            message: 'Please wait while identifier uniqueness is being verified.',
            confirmText: 'OK',
            targetField: 'ip_no'
          });
        }
        return false;
      }
      if (hasUniquenessErrors) {
        const firstDupField = Object.keys(uniqueErrors).find(k => !!uniqueErrors[k]) || 'ip_no';
        showDuplicateModal(firstDupField, firstDupField === 'acs_no' ? 'ACS Number' : 'IP Number');
        return false;
      }
      // Proactively re-check IP number uniqueness before allowing submit
      if (formData.ip_no && String(formData.ip_no).trim()) {
        const isUnique = await verifyFieldUnique('ip_no', {
          table: 'nstemi_registry',
          column: 'ip_no',
          value: formData.ip_no,
          excludeId: currentNstemiId,
          label: 'IP Number',
          showModal: true
        });
        if (!isUnique) {
          return false;
        }
      }
      // Proactively re-check ACS number uniqueness before allowing submit
      if (formData.acs_no && String(formData.acs_no).trim() && String(formData.acs_no).trim() !== 'ACS.' && String(formData.acs_no).trim().length > 4) {
        const isUnique = await verifyFieldUnique('acs_no', {
          table: 'nstemi_registry',
          column: 'acs_no',
          value: formData.acs_no,
          excludeId: currentNstemiId,
          label: 'ACS Number',
          showModal: true
        });
        if (!isUnique) {
          return false;
        }
      }
      if (formData.admission_date && formData.discharge_date) {
        if (new Date(formData.discharge_date) < new Date(formData.admission_date)) {
          setFormErrors(prev => ({
            ...prev,
            discharge_date: 'Discharge date cannot be earlier than admission date'
          }));
          await showAlert?.({
            type: 'danger',
            title: 'Invalid Date Range',
            message: 'Date of Discharge cannot be earlier than Date of Admission.',
            confirmText: 'OK',
            targetField: 'discharge_date'
          });
          return false;
        }
      }
      if (formData.death === 'Yes' && formData.death_date) {
        const todayStr = getLocalDateString();
        const parsedDeathDate = String(formData.death_date).split('T')[0];
        if (parsedDeathDate > todayStr) {
          setFormErrors(prev => ({
            ...prev,
            death_date: 'Date of death cannot be in the future.'
          }));
          await showAlert?.({
            type: 'danger',
            title: 'Invalid Date',
            message: 'Date of death cannot be in the future.',
            confirmText: 'OK',
            targetField: 'death_date'
          });
          return false;
        }
      }
      return true;
    }
  }));

  // Reusable radio option mapper
  const renderRadio = (field, label, options = ['Yes', 'No']) => (
    <div className="flex items-center justify-between p-2 bg-white border border-slate-200 rounded-lg">
      <span className="text-[14px] font-normal text-slate-700">{label}</span>
      <div className="flex gap-2.5">
        {options.map((opt) => {
          const isSelected = formData[field] === opt;
          return (
            <label
              key={opt}
              onClick={(e) => {
                if (readOnly) return;
                e.preventDefault();
                handleChange(field, isSelected ? '' : opt);
              }}
              className="flex items-center gap-1.5 cursor-pointer select-none"
            >
              <input
                type="radio"
                disabled={readOnly}
                name={`${field}-${label}`}
                checked={isSelected}
                readOnly
                className="text-orange-600 focus:ring-0 focus:outline-none accent-orange-500 pointer-events-none"
              />
              <span className="text-[14px] font-normal text-slate-800">{opt}</span>
            </label>
          );
        })}
      </div>
    </div>
  );

  const handleAppropriatenessChange = async (fieldKey, newValue, noteKey = `${fieldKey}_note`) => {
    const currentValue = formData[fieldKey];
    const currentNote = formData[noteKey] ? String(formData[noteKey]).trim() : '';

    if (currentValue && currentValue !== newValue && currentNote.length > 0) {
      const keepNote = await showConfirm({
        type: 'warning',
        title: 'Change Status?',
        message: `You are changing the appropriateness status. Do you want to keep your existing note: '${currentNote}'?`,
        confirmText: 'Keep Note',
        cancelText: 'Clear Note'
      });

      if (keepNote) {
        handleChange(fieldKey, newValue);
      } else {
        setFormData((prev) => ({
          ...prev,
          [fieldKey]: newValue,
          [noteKey]: ''
        }));
      }
    } else {
      handleChange(fieldKey, newValue);
    }
  };

  const renderAppropriatenessRadio = (field, label, specifyKey = null) => {
    const noteKey = `${field}_note`;
    const specifyVal = formData[specifyKey] || '';
    const noteVal = formData[noteKey] || '';

    return (
      <div key={field} className="grid grid-cols-12 gap-2.5 items-center w-full min-w-0 p-2.5 bg-white border border-slate-200 rounded-lg text-xs min-h-[46px]">
        {/* Column 1: Label / Specify Area (4 Cols) */}
        <div className="col-span-12 md:col-span-4 min-w-0 pr-2">
          {specifyKey ? (
            <div className="flex flex-col sm:flex-row sm:items-center gap-2 min-w-0 w-full">
              <span className="text-[14px] font-normal text-slate-700 whitespace-nowrap flex-shrink-0">{label}:</span>
              <NoteInput
                value={specifyVal}
                onChange={(val) => handleChange(specifyKey, val)}
                maxLength={150}
                disabled={readOnly}
                readOnly={readOnly}
                placeholder="Specify name"
                className="w-full min-w-0 flex-1"
                theme="nstemi" focusRingClass="focus:border-orange-500 focus:ring-orange-500 focus:outline-none"
              />
            </div>
          ) : (
            <span className="text-[14px] font-normal text-slate-700 leading-tight block break-words whitespace-normal min-w-0">
              {label}
            </span>
          )}
        </div>

        {/* Column 2: Radio Buttons (3 Cols) */}
        <div className="col-span-12 md:col-span-3 min-w-0 flex items-center justify-start md:justify-center">
          <div className="flex gap-3 flex-shrink-0 min-w-0">
            {['Appropriate', 'Inappropriate'].map((opt) => {
              const isSelected = formData[field] === opt;
              return (
                <label
                  key={opt}
                  onClick={(e) => {
                    if (readOnly) return;
                    e.preventDefault();
                    handleAppropriatenessChange(field, isSelected ? '' : opt, noteKey);
                  }}
                  className="flex items-center gap-1.5 cursor-pointer select-none whitespace-nowrap"
                >
                  <input
                    type="radio"
                    disabled={readOnly}
                    name={`${field}-${label}`}
                    checked={isSelected}
                    readOnly
                    className="text-orange-600 focus:ring-0 focus:outline-none cursor-pointer flex-shrink-0 accent-orange-500 pointer-events-none"
                  />
                  <span className={`font-semibold ${opt === 'Appropriate' ? 'text-emerald-700' : 'text-slate-600'}`}>{opt}</span>
                </label>
              );
            })}
          </div>
        </div>

        {/* Column 3: Note Input Block (5 Cols) */}
        <div className="col-span-12 md:col-span-5 min-w-0">
          <NoteInput
            value={noteVal}
            onChange={(val) => handleChange(noteKey, val)}
            maxLength={150}
            disabled={readOnly}
            readOnly={readOnly}
            placeholder="Add note..."
            className="w-full min-w-0"
            theme="nstemi" focusRingClass="focus:border-orange-500 focus:ring-orange-500 focus:outline-none"
          />
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-4 text-slate-800 theme-nstemi" data-registry="nstemi" id="nstemiFormBlock">
      <fieldset disabled={readOnly} className="space-y-4 min-w-0 border-0 p-0 m-0">

      {/* Patient Profile & Administrative Details */}
      <SectionCard title="Patient Profile & Administrative Details">

        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-4 text-xs">
          <div>
            <label className={LABEL_STYLES}>Patient Name:</label>
            <input
              type="text"
              readOnly
              disabled
              value={patient.name || patient.patient_name || '—'}
              className={INPUT_DISABLED_STYLES}
            />
          </div>
          <div>
            <label className={LABEL_STYLES}>Age:</label>
            <input
              type="text"
              readOnly
              disabled
              value={patient.age ? `${patient.age} Yrs` : (patientAge ? `${patientAge} Yrs` : '—')}
              className={INPUT_DISABLED_STYLES}
            />
          </div>
          <div>
            <label className={LABEL_STYLES}>Gender:</label>
            <input
              type="text"
              readOnly
              disabled
              value={patient.gender || '—'}
              className={INPUT_DISABLED_STYLES}
            />
          </div>
          <div>
            <label className={LABEL_STYLES}>MR No:</label>
            <input
              type="text"
              readOnly
              disabled
              value={patient.mrNo || patient.mr_no || '—'}
              className={INPUT_DISABLED_STYLES}
            />
          </div>
          <div>
            <div className="flex justify-between items-center mb-1">
              <label className={LABEL_STYLES}>IP No:</label>
              {!readOnly && (
                <span className={`text-[10px] select-none ${Math.max(0, 10 - (formData.ip_no || '').length) <= 3
                  ? 'text-rose-500 font-bold animate-pulse'
                  : 'text-slate-400 font-medium'
                  }`}>
                  {Math.max(0, 10 - (formData.ip_no || '').length)} left
                </span>
              )}
            </div>
            <div className="relative">
              <input
                id="ip_no"
                name="ip_no"
                data-field="ip_no"
                type="text"
                disabled={readOnly}
                value={formData.ip_no || ''}
                maxLength={10}
                onChange={(e) => {
                  handleChange('ip_no', e.target.value.slice(0, 10));
                  clearUniqueError('ip_no');
                }}
                onBlur={() => {
                  if (formData.ip_no && String(formData.ip_no).trim()) {
                    verifyFieldUnique('ip_no', {
                      table: 'nstemi_registry',
                      column: 'ip_no',
                      value: formData.ip_no,
                      excludeId: currentNstemiId,
                      label: 'IP Number'
                    });
                  }
                }}
                placeholder="E.g. 1"
                className={`w-full p-2 border rounded-md font-medium text-slate-900 font-mono pr-8 ${uniqueErrors.ip_no
                  ? 'border-red-500 bg-red-50/50 focus:border-orange-500 focus:ring-orange-500 focus:outline-none'
                  : 'border-slate-300 focus:border-orange-500 focus:ring-orange-500 focus:outline-none'
                  }`}
              />
              {uniqueLoading.ip_no && (
                <Loader2 className="w-4 h-4 text-orange-500 animate-spin absolute right-2.5 top-2.5" />
              )}
            </div>
            {uniqueErrors.ip_no && (
              <span className="text-red-500 text-[10px] block mt-1 font-bold flex items-center gap-1">
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                {uniqueErrors.ip_no}
              </span>
            )}
          </div>
          <div>
            <div className="flex justify-between items-center mb-1">
              <label className={LABEL_STYLES}>ACS No / Registry No:</label>
              {!readOnly && (
                <span className={`text-[10px] select-none ${Math.max(0, 8 - (formData.acs_no || '').length) <= 2
                  ? 'text-rose-500 font-bold animate-pulse'
                  : 'text-slate-400 font-medium'
                  }`}>
                  {Math.max(0, 8 - (formData.acs_no || '').length)} left
                </span>
              )}
            </div>
            <div className="relative">
              <input
                id="acs_no"
                name="acs_no"
                data-field="acs_no"
                type="text"
                disabled={readOnly}
                value={formData.acs_no || 'ACS.'}
                maxLength={8}
                onChange={(e) => {
                  handleChange('acs_no', sanitizeACSNo(e.target.value));
                  clearUniqueError('acs_no');
                }}
                onKeyDown={(e) => handlePrefixedKeyDown(e, 'ACS.', 4)}
                onFocus={(e) => handlePrefixedFocus(e, 'ACS.')}
                onClick={(e) => handlePrefixedFocus(e, 'ACS.')}
                onBlur={() => {
                  if (formData.acs_no && String(formData.acs_no).trim() && String(formData.acs_no).trim() !== 'ACS.' && String(formData.acs_no).trim().length > 4) {
                    verifyFieldUnique('acs_no', {
                      table: 'nstemi_registry',
                      column: 'acs_no',
                      value: formData.acs_no,
                      excludeId: currentNstemiId,
                      label: 'ACS Number'
                    });
                  }
                }}
                placeholder="ACS.0001"
                className={`w-full p-2 border rounded-md font-medium text-slate-900 font-mono pr-8 ${uniqueErrors.acs_no
                  ? 'border-red-500 bg-red-50/50 focus:border-orange-500 focus:ring-orange-500 focus:outline-none'
                  : 'border-slate-300 focus:border-orange-500 focus:ring-orange-500 focus:outline-none'
                  }`}
              />
              {uniqueLoading.acs_no && (
                <Loader2 className="w-4 h-4 text-orange-500 animate-spin absolute right-2.5 top-2.5" />
              )}
            </div>
            {uniqueErrors.acs_no && (
              <span className="text-red-500 text-[10px] block mt-1 font-bold flex items-center gap-1">
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                {uniqueErrors.acs_no}
              </span>
            )}
          </div>
          <div>
            <label className="form-field-label">Date of Admission:</label>
            <input
              type="date"
              value={formData.admission_date || ''}
              onChange={(e) => handleChange('admission_date', e.target.value)}
              className="w-full p-2 border border-slate-300 rounded-md focus:border-orange-500 focus:ring-orange-500 focus:outline-none font-medium text-slate-900"
            />
          </div>
          <div>
            <label className="form-field-label">Date of Discharge:</label>
            <input
              type="date"
              value={formData.discharge_date || ''}
              min={formData.admission_date || undefined}
              onChange={(e) => handleChange('discharge_date', e.target.value)}
              className="w-full p-2 border border-slate-300 rounded-md focus:border-orange-500 focus:ring-orange-500 focus:outline-none font-medium text-slate-900"
            />
          </div>
          <div>
            <label className="form-field-label">Primary Consultant:</label>
            <select
              disabled={readOnly}
              value={formData.primary_consultant || ''}
              onChange={(e) => handleChange('primary_consultant', e.target.value)}
              className="w-full p-2 border border-slate-300 rounded-md focus:border-orange-500 focus:ring-orange-500 focus:outline-none bg-white font-medium text-slate-900"
            >
              <option value="">-- Select Primary Consultant --</option>
              {primaryConsultantOptions.map((doc) => (
                <option key={doc} value={doc}>{doc}</option>
              ))}
            </select>
          </div>
          <div>
            <label className={LABEL_STYLES}>Contact details: Phone:</label>
            <input
              type="text"
              readOnly
              disabled
              value={patient.phone || patient.phone_no || '—'}
              className={INPUT_DISABLED_STYLES}
            />
          </div>
          <div>
            <label className={LABEL_STYLES}>E-mail:</label>
            <input
              type="text"
              readOnly
              disabled
              value={patient.email || '—'}
              className={INPUT_DISABLED_STYLES}
            />
          </div>

          {/* Admission Type & Reason for Admission/Readmission */}
          <div className="col-span-full grid grid-cols-1 md:grid-cols-2 gap-4 pt-3 mt-1 border-t border-slate-100">
            <div>
              <label className="form-field-label flex items-center gap-1 font-semibold text-slate-700">
                <span>Admission Type</span>
                <span className="text-red-500 font-bold text-[11px]">(Required)</span>
              </label>
              <div className="flex items-center gap-6 p-2 bg-slate-50 border border-slate-200 rounded-md min-h-[42px] mt-1">
                <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                  <input
                    type="radio"
                    name="nstemi_admission_type"
                    value="Admission"
                    disabled={readOnly}
                    checked={formData.admission_type === 'Admission'}
                    onChange={() => handleAdmissionTypeChange('Admission')}
                    className="w-4 h-4 text-orange-600 border-slate-300 focus:ring-orange-500 cursor-pointer pointer-events-none"
                  />
                  <span className="text-xs md:text-sm font-medium text-slate-800">Admission</span>
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                  <input
                    type="radio"
                    name="nstemi_admission_type"
                    value="Readmission"
                    disabled={readOnly}
                    checked={formData.admission_type === 'Readmission'}
                    onChange={() => handleAdmissionTypeChange('Readmission')}
                    className="w-4 h-4 text-orange-600 border-slate-300 focus:ring-orange-500 cursor-pointer pointer-events-none"
                  />
                  <span className="text-xs md:text-sm font-medium text-slate-800">Readmission</span>
                </label>
              </div>
              {formErrors.admission_type && (
                <span className="text-[10px] font-bold text-red-600 mt-1 block">
                  ⚠️ {formErrors.admission_type}
                </span>
              )}
            </div>

            <div>
              <label className="form-field-label font-semibold text-slate-700 block">
                Reason for Admission/Readmission
              </label>
              <select
                id="nstemi_admission_reason"
                disabled={readOnly || !formData.admission_type}
                value={formData.admission_reason || ''}
                onChange={(e) => handleChange('admission_reason', e.target.value)}
                className={`w-full p-2 border rounded-md text-xs md:text-sm font-medium transition-all mt-1 ${!formData.admission_type
                  ? 'bg-slate-100 border-slate-200 text-slate-400 cursor-not-allowed'
                  : readOnly
                    ? 'bg-slate-50 border-slate-200 text-slate-900 cursor-default opacity-100'
                    : 'bg-white border-slate-300 text-slate-900 focus:outline-none focus:ring-2 focus:ring-orange-500 focus:border-orange-500'
                  }`}
              >
                <option value="">{formData.admission_type ? '-- Select Reason --' : (readOnly ? '— None Selected —' : '-- Select Admission Type First --')}</option>
                {formData.admission_reason && ![
                  'Heart Failure Exacerbation',
                  'Recurrent Angina / Ischemia',
                  'Arrhythmia',
                  'Bleeding Complication',
                  'Stent Thrombosis',
                  'Infection',
                  'Medication Non-adherence',
                  'Non-cardiovascular / Other',
                  'Acute Coronary Syndrome',
                  'Acute Decompensated Heart Failure',
                  'Cardiogenic Shock',
                  'Elective Procedure',
                  'Syncope / Bradyarrhythmia',
                  'Uncontrolled Hypertension'
                ].includes(formData.admission_reason) && (
                    <option value={formData.admission_reason}>{formData.admission_reason}</option>
                  )}
                <option value="Heart Failure Exacerbation">Heart Failure Exacerbation / Volume Overload</option>
                <option value="Recurrent Angina / Ischemia">Recurrent Angina / Ischemia</option>
                <option value="Arrhythmia">Arrhythmia (VT/VF/AF)</option>
                <option value="Bleeding Complication">Bleeding Complication</option>
                <option value="Stent Thrombosis">Stent Thrombosis / Target Lesion Failure</option>
                <option value="Infection">Infection / Sepsis</option>
                <option value="Medication Non-adherence">Medication Non-adherence / Adverse Drug Reaction</option>
                <option value="Non-cardiovascular / Other">Non-cardiovascular / Other Medical Reason</option>
                <optgroup label="Other Clinical Indications">
                  <option value="Acute Coronary Syndrome">Acute Coronary Syndrome</option>
                  <option value="Acute Decompensated Heart Failure">Acute Decompensated Heart Failure</option>
                  <option value="Cardiogenic Shock">Cardiogenic Shock</option>
                  <option value="Elective Procedure">Elective Procedure</option>
                  <option value="Syncope / Bradyarrhythmia">Syncope / Bradyarrhythmia</option>
                  <option value="Uncontrolled Hypertension">Uncontrolled Hypertension</option>
                </optgroup>
              </select>
            </div>
          </div>

          {/* Insurance / Payment Mode (Below Admission Type) */}
          <div className="col-span-full pt-3 mt-1 border-t border-slate-100">
            <label className="form-field-label mb-2 block">
              Insurance / Payment Mode
            </label>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              {['Private Insurance', 'Government Reimbursement', 'Arogyasree', 'Direct'].map((mode) => {
                const isSelected = formData.insurance_mode === mode;
                return (
                  <label
                    key={mode}
                    className={`flex items-center gap-2.5 px-3 py-2.5 rounded-lg border cursor-pointer text-xs md:text-sm font-medium transition-all ${isSelected
                      ? 'bg-orange-50/70 border-orange-500 text-slate-900 ring-1 ring-orange-500/20'
                      : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                      } ${readOnly ? 'cursor-default opacity-90' : ''}`}
                  >
                    <input
                      disabled={readOnly}
                      type="radio"
                      name="nstemi_insurance_mode"
                      value={mode}
                      checked={isSelected}
                      onChange={() => handleChange('insurance_mode', mode)}
                      className="text-orange-600 focus:ring-orange-500"
                    />
                    <span>{mode}</span>
                  </label>
                );
              })}
            </div>
          </div>
        </div>
      </SectionCard>

      {/* Clinical Information (Background, Presentation & Vitals) */}
      <SectionCard title="Clinical Information">
        <div className="space-y-6 text-xs">
          {/* Subsection 1: Background */}
          <div className="space-y-4">
            <div className="font-bold text-slate-800 border-b pb-1 text-sm">Background:</div>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
              {renderRadio('hypertension', 'Hypertension', ['Yes', 'No', 'Unknown'])}
              {renderRadio('diabetes', 'Diabetes', ['Yes', 'No', 'Unknown'])}
              {renderRadio('smoking', 'Smoking', ['Yes', 'No', 'Unknown'])}
              {renderRadio('renal_failure', 'Renal Failure', ['Yes', 'No', 'Unknown'])}
              {renderRadio('copd', 'COPD', ['Yes', 'No', 'Unknown'])}
              {renderRadio('cva', 'CVA', ['Yes', 'No', 'Unknown'])}
              {renderRadio('prior_acs', 'Prior ACS', ['Yes', 'No', 'Unknown'])}
              {renderRadio('prior_ptca', 'Prior PTCA', ['Yes', 'No', 'Unknown'])}
              {renderRadio('prior_cabg', 'Prior CABG', ['Yes', 'No', 'Unknown'])}
            </div>
            <div>
              <div className="flex justify-between items-center mb-1">
                <label className="form-field-label">Any other</label>
                {!readOnly && (
                  <span className={`text-[10px] select-none ${Math.max(0, 255 - (formData.other_background || '').length) <= 5
                    ? 'text-rose-500 font-bold animate-pulse'
                    : 'text-slate-400 font-medium'
                    }`}>
                    {Math.max(0, 255 - (formData.other_background || '').length)} left
                  </span>
                )}
              </div>
              <input
                type="text"
                disabled={readOnly}
                value={formData.other_background || ''}
                maxLength={255}
                onChange={(e) => handleChange('other_background', e.target.value)}
                className="w-full p-2 border border-slate-300 rounded-md focus:border-orange-500 focus:ring-orange-500 focus:outline-none"
                placeholder="Specify additional clinical history..."
              />
            </div>
          </div>

          {/* Subsection 2: Presentation & Vitals */}
          <div className="space-y-4 pt-3 border-t border-slate-200">
            <div className="font-bold text-slate-800 border-b pb-1 text-sm">Presentation:</div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {renderRadio('typical_angina', 'Typical angina', ['Yes', 'No'])}
              {renderRadio('atypical_chest_pain', 'Atypical chest pain', ['Yes', 'No'])}
              {renderRadio('breathlessness', 'Breathlessness', ['Yes', 'No'])}
              {renderRadio('syncope_presyncope', 'Syncope/ Pre-syncope', ['Yes', 'No'])}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2">
              <div>
                <label className="form-field-label">Pulse rate (bpm):</label>
                <input
                  type="number"
                  value={formData.pulse_rate}
                  onChange={(e) => handleChange('pulse_rate', e.target.value)}
                  className="w-full p-2 border border-slate-300 rounded-md focus:border-orange-500 focus:ring-orange-500 focus:outline-none"
                />
                <ClinicalMetricBadge metricId="pulse_rate" value={formData.pulse_rate} />
              </div>
              <div>
                <label className="form-field-label">SBP (mmHg):</label>
                <input
                  type="number"
                  value={formData.systolic_bp}
                  onChange={(e) => handleChange('systolic_bp', e.target.value)}
                  className="w-full p-2 border border-slate-300 rounded-md focus:border-orange-500 focus:ring-orange-500 focus:outline-none"
                />
                <ClinicalMetricBadge metricId="systolic_bp" value={formData.systolic_bp} />
              </div>
              <div>
                <label className="form-field-label">DBP (mmHg):</label>
                <input
                  type="number"
                  value={formData.diastolic_bp}
                  onChange={(e) => handleChange('diastolic_bp', e.target.value)}
                  className="w-full p-2 border border-slate-300 rounded-md focus:border-orange-500 focus:ring-orange-500 focus:outline-none"
                />
                <ClinicalMetricBadge metricId="diastolic_bp" value={formData.diastolic_bp} />
              </div>
            </div>
          </div>
        </div>
      </SectionCard>

      {/* Risk Stratification- TIMI Risk score */}
      <SectionCard title="Risk Stratification- TIMI Risk score: Points">
        <div className="space-y-4 text-xs">
          <div className="p-3 bg-orange-50 border border-orange-200 rounded-lg flex justify-between items-center mb-4">
            <div>
              <span className="font-bold text-orange-950 block text-xs uppercase tracking-wide">Total Calculated TIMI Score</span>
              <span className="text-[10px] text-orange-800">Dynamic score calculation matching point weights</span>
            </div>
            <span className="text-3xl font-black text-orange-600 pr-4">{formData.timi_total_score} Points</span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-2 border border-slate-100 p-3 rounded-xl bg-white shadow-sm">
            {renderRadio('age_gt_75', 'Age >75 years (+3)', ['Yes', 'No'])}
            {renderRadio('age_65_to_74', 'Age 65 to 74 years (+2)', ['Yes', 'No'])}
            {renderRadio('history_dm_htn_angina', 'H/o DM/ HTN/ Angina (+1)', ['Yes', 'No'])}
            {renderRadio('sbp_lt_100', 'SBP < 100 mmHg (+3)', ['Yes', 'No'])}
            {renderRadio('heart_rate_gt_100', 'Heart Rate > 100/ min (+2)', ['Yes', 'No'])}
            {renderRadio('killip_class_ii_to_iv', 'Killip Class (+2)', ['No', 'I', 'II', 'III', 'IV'])}
            {renderRadio('anterior_mi_or_lbbb', 'Ant MI/ LBBBB (+1)', ['Yes', 'No'])}
            {renderRadio('weight_lt_67kg', 'Weight < 67 kg (+1)', ['Yes', 'No'])}
            {renderRadio('reperfusion_gt_4hrs', 'Time to reperfusion > 4 hrs (+1)', ['Yes', 'No'])}
            {renderRadio('chd_risk_factors_ge_3', 'Presence of at least 3 CHD risk factors (+1)', ['Yes', 'No'])}
            {renderRadio('prior_coronary_stenosis_gt_50', 'Prior coronary stenosis of >50% (+1)', ['Yes', 'No'])}
            {renderRadio('st_deviation_at_admission', 'Presence of ST deviation at admission (+1)', ['Yes', 'No'])}
            {renderRadio('anginal_episodes_ge_2_last_24hrs', 'At least 2 anginal episodes < 24 hrs (+1)', ['Yes', 'No'])}
            {renderRadio('elevated_serum_cardiac_markers', 'Elevated serum cardiac markers (+1)', ['Yes', 'No'])}
          </div>

          <div className="font-bold text-slate-800 border-t border-slate-200 pt-3 text-sm">Other Risk Factors:</div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            {renderRadio('lvf', 'LVF', ['Yes', 'No'])}
            {renderRadio('vt_vf', 'VT/VF', ['Yes', 'No'])}
            {renderRadio('bbb_chb', 'BBB/CHB', ['Yes', 'No'])}
            {renderRadio('elevated_bnp', 'Elevated BNP', ['Yes', 'No'])}
            {renderRadio('elevated_crp', 'Elevated CRP', ['Yes', 'No'])}
          </div>
        </div>
      </SectionCard>

      {/* Treatment Strategy Section */}
      <SectionCard title="Treatment Strategy">
        <div className="space-y-3.5 text-xs">
          <div className="flex gap-6 p-2 bg-white border border-slate-200 rounded-lg">
            <span className="font-bold text-slate-700 pt-1">Strategy:</span>
            {[
              { key: 'PAMI', label: 'PAMI' },
              { key: 'Thrombolysis', label: 'Thrombolysis' },
              { key: 'Conservative', label: 'Conservative' },
              { key: 'None', label: 'None' }
            ].map(op => {
              const isSelected = formData.treatment_strategy === op.key;
              return (
                <label
                  key={op.key}
                  onClick={(e) => {
                    if (readOnly) return;
                    e.preventDefault();
                    handleToggleRadio('treatment_strategy', op.key);
                  }}
                  className="flex items-center gap-2 cursor-pointer select-none"
                >
                  <input
                    type="radio"
                    disabled={readOnly}
                    name="treatment_strategy"
                    checked={isSelected}
                    readOnly
                    className="text-orange-600 focus:ring-0 focus:outline-none accent-orange-500 pointer-events-none"
                  />
                  <span>{op.label}</span>
                </label>
              );
            })}
          </div>

          <div className="p-3.5 bg-white border border-slate-200 rounded-xl space-y-3">
            <div className="font-bold text-slate-800 text-sm">PAMI details, if done:</div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="form-field-label">Door to Balloon Time (min):</label>
                <input
                  type="number"
                  value={formData.door_to_balloon_time}
                  onChange={(e) => handleChange('door_to_balloon_time', e.target.value)}
                  className="w-full p-2 border border-slate-300 rounded-md focus:border-orange-500 focus:ring-orange-500 focus:outline-none"
                />
                <ClinicalMetricBadge metricId="door_to_balloon_time" value={formData.door_to_balloon_time} />
              </div>
              <div>
                <div className="flex justify-between items-center mb-1">
                  <label className="form-field-label">Segment:</label>
                  {!readOnly && (
                    <span className={`text-[10px] select-none ${Math.max(0, 100 - (formData.vessel_segment || '').length) <= 5
                      ? 'text-rose-500 font-bold animate-pulse'
                      : 'text-slate-400 font-medium'
                      }`}>
                      {Math.max(0, 100 - (formData.vessel_segment || '').length)} left
                    </span>
                  )}
                </div>
                <input
                  type="text"
                  disabled={readOnly}
                  value={formData.vessel_segment || ''}
                  maxLength={100}
                  onChange={(e) => handleChange('vessel_segment', e.target.value)}
                  className="w-full p-2 border border-slate-300 rounded-md focus:border-orange-500 focus:ring-orange-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="form-field-label">Thrombosuction:</label>
                <div className="flex gap-4 mt-2">
                  {['Done', 'Not done'].map(opt => {
                    const isSelected = formData.thrombosuction_done === opt;
                    return (
                      <label
                        key={opt}
                        onClick={(e) => {
                          if (readOnly) return;
                          e.preventDefault();
                          handleToggleRadio('thrombosuction_done', opt);
                        }}
                        className="flex items-center gap-2 cursor-pointer select-none"
                      >
                        <input
                          type="radio"
                          disabled={readOnly}
                          name="thrombosuction"
                          checked={isSelected}
                          readOnly
                          className="text-orange-600 focus:ring-0 focus:outline-none accent-orange-500 pointer-events-none"
                        />
                        <span>{opt}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            </div>

            <div>
              <label className="form-field-label">Vessel(s):</label>
              <div className="flex flex-wrap gap-2.5">
                {['LMCA', 'LAD', 'Diagonal', 'LCX', 'Ramus', 'OM', 'RCA', 'PDA'].map(vessel => {
                  const key = `vessel_${vessel.toLowerCase()}`;
                  return (
                    <label key={vessel} className="flex items-center gap-1.5 p-2 bg-white border rounded-lg cursor-pointer">
                      <input
                        type="checkbox"
                        checked={formData[key]}
                        onChange={(e) => handleChange(key, e.target.checked)}
                        className="rounded text-orange-600 focus:ring-orange-500 accent-orange-500"
                      />
                      <span>{vessel}</span>
                    </label>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="form-field-label">Stent(s):</label>
                <div className="flex items-center gap-6 p-2 bg-white border rounded-lg">
                  {['BMS', 'DES'].map(opt => {
                    const isSelected = formData.stent_type === opt;
                    return (
                      <label
                        key={opt}
                        onClick={(e) => {
                          if (readOnly) return;
                          e.preventDefault();
                          handleToggleRadio('stent_type', opt);
                        }}
                        className="flex items-center gap-2 cursor-pointer select-none"
                      >
                        <input
                          type="radio"
                          disabled={readOnly}
                          name="stent_type"
                          checked={isSelected}
                          readOnly
                          className="text-orange-600 focus:ring-0 focus:outline-none accent-orange-500 pointer-events-none"
                        />
                        <span>{opt}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="form-field-label">Diameter (mm):</label>
                  <input
                    type="number"
                    step="0.01"
                    value={formData.stent_diameter}
                    onChange={(e) => handleChange('stent_diameter', e.target.value)}
                    className="w-full p-2 border border-slate-300 rounded-md focus:border-orange-500 focus:ring-orange-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="form-field-label">Length (mm):</label>
                  <input
                    type="number"
                    value={formData.stent_length}
                    onChange={(e) => handleChange('stent_length', e.target.value)}
                    className="w-full p-2 border border-slate-300 rounded-md focus:border-orange-500 focus:ring-orange-500 focus:outline-none"
                  />
                </div>
              </div>
            </div>

            <div className="space-y-3 pt-2 border-t">
              <span className="font-bold text-slate-800 block text-xs">Result:</span>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {renderRadio('procedural_success', 'Procedural success:', ['Yes', 'No'])}
                <div>
                  <label className="form-field-label">Post-procedure TIMI flow:</label>
                  <div className="flex gap-4 mt-2">
                    {[0, 1, 2, 3].map(grade => {
                      const isSelected = formData.timi_flow === grade;
                      return (
                        <label
                          key={grade}
                          onClick={(e) => {
                            if (readOnly) return;
                            e.preventDefault();
                            handleToggleRadio('timi_flow', grade);
                          }}
                          className="flex items-center gap-2 cursor-pointer select-none"
                        >
                          <input
                            type="radio"
                            disabled={readOnly}
                            name="timi_flow"
                            checked={isSelected}
                            readOnly
                            className="text-orange-600 focus:ring-0 focus:outline-none accent-orange-500 pointer-events-none"
                          />
                          <span>{grade}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              </div>
              <div>
                <label className="form-field-label">Major Complications:</label>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {[
                    { key: 'complication_none', label: 'None' },
                    { key: 'complication_tamponade', label: 'Tamponade' },
                    { key: 'complication_major_bleed', label: 'Major bleed' },
                    { key: 'complication_stroke', label: 'Stroke' },
                    { key: 'complication_stent_thrombosis', label: 'Stent thrombosis' },
                    { key: 'complication_mi', label: 'MI' },
                    { key: 'complication_death', label: 'Death' },
                    { key: 'complication_emergency_cabg', label: 'Emergency CABG' }
                  ].map(op => (
                    <label key={op.key} className="flex items-center gap-1.5 p-2 bg-white border rounded-lg cursor-pointer">
                      <input
                        type="checkbox"
                        checked={formData[op.key]}
                        onChange={(e) => handleChange(op.key, e.target.checked)}
                        className="rounded"
                      />
                      <span>{op.label}</span>
                    </label>
                  ))}
                </div>
              </div>
            </div>
          </div>

          <div className="p-4 bg-white border border-slate-200 rounded-xl space-y-4">
            <div className="font-bold text-slate-800 text-sm">Thrombolysis details</div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="form-field-label">Door to Needle Time (min):</label>
                <input
                  type="number"
                  value={formData.door_to_needle_time}
                  onChange={(e) => handleChange('door_to_needle_time', e.target.value)}
                  className="w-full p-2 border border-slate-300 rounded-md focus:border-orange-500 focus:ring-orange-500 focus:outline-none"
                />
                <ClinicalMetricBadge metricId="door_to_needle_time" value={formData.door_to_needle_time} />
              </div>
              <div>
                <label className="form-field-label">Drug:</label>
                <div className="flex flex-wrap gap-3 mt-2">
                  {[
                    { key: 'drug_stk', label: 'STK' },
                    { key: 'drug_tenecteplase', label: 'Tenectaplase' },
                    { key: 'drug_uk', label: 'UK' },
                    { key: 'drug_reteplase', label: 'Reteplase' }
                  ].map(op => (
                    <label key={op.key} className="flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={formData[op.key] === 'Yes' || formData[op.key] === true}
                        onChange={(e) => handleChange(op.key, e.target.checked ? 'Yes' : 'No')}
                        className="rounded text-orange-600 focus:ring-orange-500 accent-orange-500"
                      />
                      <span>{op.label}</span>
                    </label>
                  ))}
                </div>
              </div>
              <div>
                <div className="flex justify-between items-center mb-1">
                  <label className="form-field-label">Dose:</label>
                  {!readOnly && (
                    <span className={`text-[10px] select-none ${Math.max(0, 100 - (formData.thrombolysis_dose || '').length) <= 5
                      ? 'text-rose-500 font-bold animate-pulse'
                      : 'text-slate-400 font-medium'
                      }`}>
                      {Math.max(0, 100 - (formData.thrombolysis_dose || '').length)} left
                    </span>
                  )}
                </div>
                <input
                  type="text"
                  disabled={readOnly}
                  value={formData.thrombolysis_dose || ''}
                  maxLength={100}
                  onChange={(e) => handleChange('thrombolysis_dose', e.target.value)}
                  className="w-full p-2 border border-slate-300 rounded-md focus:border-orange-500 focus:ring-orange-500 focus:outline-none"
                />
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t">
            <div>
              <label className="form-field-label">Heparin strategy:</label>
              <div className="space-y-1">
                {[
                  'UFH i.v alone',
                  'UFH s.c alone',
                  'LMWH alone',
                  'UFH i.v+UFHs.c',
                  'UFH i.v + LMWH'
                ].map(op => {
                  const isSelected = formData.heparin_strategy === op;
                  return (
                    <label
                      key={op}
                      onClick={(e) => {
                        if (readOnly) return;
                        e.preventDefault();
                        handleToggleRadio('heparin_strategy', op);
                      }}
                      className="flex items-center gap-2 cursor-pointer select-none"
                    >
                      <input
                        type="radio"
                        disabled={readOnly}
                        name="heparin_strategy"
                        checked={isSelected}
                        readOnly
                        className="text-orange-600 focus:ring-0 focus:outline-none accent-orange-500 pointer-events-none"
                      />
                      <span>{op}</span>
                    </label>
                  );
                })}
              </div>
            </div>
            <div>
              <label className="form-field-label">Statin:</label>
              {renderRadio('statin', 'Statin Prescribed')}
              {formData.statin === 'Yes' && (
                <div className="flex gap-3 mt-2 pl-2">
                  <span className="font-bold text-slate-500">Dose:</span>
                  {['10 mg', '20 mg', '40 mg', '80 mg'].map(dose => {
                    const isSelected = formData.statin_dose === dose;
                    return (
                      <label
                        key={dose}
                        onClick={(e) => {
                          if (readOnly) return;
                          e.preventDefault();
                          handleToggleRadio('statin_dose', dose);
                        }}
                        className="flex items-center gap-1 cursor-pointer select-none"
                      >
                        <input
                          type="radio"
                          disabled={readOnly}
                          name="statin_dose"
                          checked={isSelected}
                          readOnly
                          className="text-orange-600 focus:ring-0 focus:outline-none accent-orange-500 pointer-events-none"
                        />
                        <span>{dose}</span>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>
            <div>
              <div className="flex justify-between items-center mb-1">
                <label className="form-field-label">Any Other</label>
                {!readOnly && (
                  <span className={`text-[10px] select-none ${Math.max(0, 255 - (formData.other_drugs || '').length) <= 5
                    ? 'text-rose-500 font-bold animate-pulse'
                    : 'text-slate-400 font-medium'
                    }`}>
                    {Math.max(0, 255 - (formData.other_drugs || '').length)} left
                  </span>
                )}
              </div>
              <input
                type="text"
                disabled={readOnly}
                value={formData.other_drugs || ''}
                maxLength={255}
                onChange={(e) => handleChange('other_drugs', e.target.value)}
                className="w-full p-2 border border-slate-300 rounded-md focus:border-orange-500 focus:ring-orange-500 focus:outline-none"
              />
            </div>
          </div>
        </div>
      </SectionCard>

      {/* Diagnostic Procedures Section */}
      <SectionCard title="Diagnostic Procedures">
        <div className="space-y-4 text-xs">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {renderRadio('bedside_echo', 'Bed-side echo')}
            {renderRadio('departmental_echo', 'Departmental echo')}
            {renderRadio('stress_testing', 'Stress Testing')}
            {renderRadio('lipid_profile', 'Lipid profile')}
            {renderRadio('bnp', 'BNP')}
            {renderRadio('crp', 'CRP')}
            {renderRadio('troponin_test', 'Trop-T / I')}
            {renderRadio('cpk_ckmb', 'CPK/ CPK-MB')}
            {renderRadio('rft', 'RFT')}
            {renderRadio('lft', 'LFT')}
            {renderRadio('electrolytes', 'Electrolytes')}
            {renderRadio('hemogram', 'Hemogram')}
            {renderRadio('cxr', 'CXR')}
          </div>
          <div>
            <div className="flex justify-between items-center mb-1">
              <label className="form-field-label">Others</label>
              {!readOnly && (
                <span className={`text-[10px] select-none ${Math.max(0, 255 - (formData.diagnostic_other || '').length) <= 5
                  ? 'text-rose-500 font-bold animate-pulse'
                  : 'text-slate-400 font-medium'
                  }`}>
                  {Math.max(0, 255 - (formData.diagnostic_other || '').length)} left
                </span>
              )}
            </div>
            <input
              type="text"
              disabled={readOnly}
              value={formData.diagnostic_other || ''}
              maxLength={255}
              onChange={(e) => handleChange('diagnostic_other', e.target.value)}
              className="w-full p-2 border border-slate-300 rounded-md focus:border-orange-500 focus:ring-orange-500 focus:outline-none"
            />
          </div>

          <div className="font-bold text-slate-800 border-t border-slate-200 pt-3 text-sm">Reports:</div>
          <div className="p-3.5 bg-white border border-slate-200 rounded-xl space-y-3">
            <span className="font-bold text-slate-800 text-xs block border-b pb-1">ECG:</span>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="form-field-label">HR (bpm):</label>
                <input
                  type="number"
                  value={formData.ecg_heart_rate}
                  onChange={(e) => handleChange('ecg_heart_rate', e.target.value)}
                  className="w-full p-2 border border-slate-300 rounded-md focus:border-orange-500 focus:ring-orange-500 focus:outline-none"
                />
                <ClinicalMetricBadge metricId="ecg_heart_rate" value={formData.ecg_heart_rate} />
              </div>
              <div>
                <label className="form-field-label">AV Block:</label>
                <div className="flex flex-wrap gap-2.5 mt-1.5">
                  {['None', '1-degree', '2-degree', 'CHB'].map(opt => {
                    const isSelected = formData.av_block === opt;
                    return (
                      <label
                        key={opt}
                        onClick={(e) => {
                          if (readOnly) return;
                          e.preventDefault();
                          handleToggleRadio('av_block', opt);
                        }}
                        className="flex items-center gap-1.5 cursor-pointer select-none"
                      >
                        <input
                          type="radio"
                          disabled={readOnly}
                          name="av_block"
                          checked={isSelected}
                          readOnly
                          className="text-orange-600 focus:ring-0 focus:outline-none accent-orange-500 pointer-events-none"
                        />
                        <span>{opt}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
              <div>
                <label className="form-field-label">BBB:</label>
                <div className="flex flex-wrap gap-2.5 mt-1.5">
                  {['RBBB', 'LBBB', 'Indeterminate', 'None'].map(opt => {
                    const isSelected = formData.bbb === opt;
                    return (
                      <label
                        key={opt}
                        onClick={(e) => {
                          if (readOnly) return;
                          e.preventDefault();
                          handleToggleRadio('bbb', opt);
                        }}
                        className="flex items-center gap-1.5 cursor-pointer select-none"
                      >
                        <input
                          type="radio"
                          disabled={readOnly}
                          name="bbb"
                          checked={isSelected}
                          readOnly
                          className="text-orange-600 focus:ring-0 focus:outline-none accent-orange-500 pointer-events-none"
                        />
                        <span>{opt}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <div>
                <label className="form-field-label">Q waves:</label>
                <div className="grid grid-cols-2 gap-1.5 mt-1">
                  {['None', 'Inferior', 'Antero-septal', 'Anterior', 'Anterolateral', 'Lateral'].map(loc => {
                    const key = `qwaves_${loc.toLowerCase().replace('-', '')}`;
                    return (
                      <label key={loc} className="flex items-center gap-1">
                        <input
                          type="checkbox"
                          checked={formData[key]}
                          onChange={(e) => handleChange(key, e.target.checked)}
                          className="rounded"
                        />
                        <span className="text-[10px]">{loc}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
              <div>
                <label className="form-field-label">ST dep:</label>
                <div className="grid grid-cols-2 gap-1.5 mt-1">
                  {['None', 'Inferior', 'Antero-septal', 'Anterior', 'Anterolateral', 'Lateral'].map(loc => {
                    const key = `st_depression_${loc.toLowerCase().replace('-', '')}`;
                    return (
                      <label key={loc} className="flex items-center gap-1">
                        <input
                          type="checkbox"
                          checked={formData[key]}
                          onChange={(e) => handleChange(key, e.target.checked)}
                          className="rounded"
                        />
                        <span className="text-[10px]">{loc}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
              <div>
                <label className="form-field-label">T inv:</label>
                <div className="grid grid-cols-2 gap-1.5 mt-1">
                  {['None', 'Inferior', 'Antero-septal', 'Anterior', 'Anterolateral', 'Lateral'].map(loc => {
                    const key = `t_inversion_${loc.toLowerCase().replace('-', '')}`;
                    return (
                      <label key={loc} className="flex items-center gap-1">
                        <input
                          type="checkbox"
                          checked={formData[key]}
                          onChange={(e) => handleChange(key, e.target.checked)}
                          className="rounded"
                        />
                        <span className="text-[10px]">{loc}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
              <div>
                <label className="form-field-label">Rhythm:</label>
                <div className="flex flex-wrap gap-2 mt-1.5">
                  {['NSR', 'AF', 'SVT', 'VT', 'VF'].map(r => {
                    const isSelected = formData.ecg_rhythm === r;
                    return (
                      <label
                        key={r}
                        onClick={(e) => {
                          if (readOnly) return;
                          e.preventDefault();
                          handleToggleRadio('ecg_rhythm', r);
                        }}
                        className="flex items-center gap-1 cursor-pointer select-none"
                      >
                        <input
                          type="radio"
                          disabled={readOnly}
                          name="ecg_rhythm"
                          checked={isSelected}
                          readOnly
                          className="text-orange-600 focus:ring-0 focus:outline-none accent-orange-500 pointer-events-none"
                        />
                        <span>{r}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            </div>
            <div>
              <div className="flex justify-between items-center mb-1">
                <label className="form-field-label">Any other</label>
                {!readOnly && (
                  <span className={`text-[10px] select-none ${Math.max(0, 255 - (formData.ecg_other || '').length) <= 5
                    ? 'text-rose-500 font-bold animate-pulse'
                    : 'text-slate-400 font-medium'
                    }`}>
                    {Math.max(0, 255 - (formData.ecg_other || '').length)} left
                  </span>
                )}
              </div>
              <input
                type="text"
                disabled={readOnly}
                value={formData.ecg_other || ''}
                maxLength={255}
                onChange={(e) => handleChange('ecg_other', e.target.value)}
                className="w-full p-2 border border-slate-300 rounded-md focus:border-orange-500 focus:ring-orange-500 focus:outline-none"
              />
            </div>
          </div>

          <div className="p-3.5 bg-white border border-slate-200 rounded-xl space-y-3">
            <span className="font-bold text-slate-800 text-xs block border-b pb-1">Echo:</span>
            <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-4 gap-3">
              <div>
                <label className="form-field-label">EF (%):</label>
                <input
                  type="number"
                  value={formData.echo_ef}
                  onChange={(e) => handleChange('echo_ef', e.target.value)}
                  className="w-full p-2 border border-slate-300 rounded-md focus:border-orange-500 focus:ring-orange-500 focus:outline-none font-bold text-slate-900"
                />
                <ClinicalMetricBadge metricId="echo_ef" value={formData.echo_ef} />
              </div>
              <div>
                <label className="form-field-label">LV Function:</label>
                <div className="flex flex-wrap gap-2.5 mt-1.5">
                  {['Normal', 'Mild LVD', 'Mod. LVD', 'Sev.LVD'].map(opt => {
                    const isSelected = formData.lv_function === opt;
                    return (
                      <label
                        key={opt}
                        onClick={(e) => {
                          if (readOnly) return;
                          e.preventDefault();
                          handleToggleRadio('lv_function', opt);
                        }}
                        className="flex items-center gap-1 cursor-pointer select-none"
                      >
                        <input
                          type="radio"
                          disabled={readOnly}
                          name="lv_function"
                          checked={isSelected}
                          readOnly
                          className="text-orange-600 focus:ring-0 focus:outline-none accent-orange-500 pointer-events-none"
                        />
                        <span>{opt}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
              <div>
                <label className="form-field-label">RWMA:</label>
                <div className="flex flex-wrap gap-2.5 mt-1.5">
                  {['LAD', 'RCA', 'LCX'].map(opt => {
                    const key = `rwma_${opt.toLowerCase()}`;
                    return (
                      <label key={opt} className="flex items-center gap-1">
                        <input
                          type="checkbox"
                          checked={formData[key]}
                          onChange={(e) => handleChange(key, e.target.checked)}
                          className="rounded"
                        />
                        <span>{opt} territory</span>
                      </label>
                    );
                  })}
                </div>
              </div>
              <div>
                <label className="form-field-label">MR:</label>
                <div className="flex flex-wrap gap-2.5 mt-1.5">
                  {['None', 'Mild', 'Mod', 'Severe'].map(opt => {
                    const isSelected = formData.mr === opt;
                    return (
                      <label
                        key={opt}
                        onClick={(e) => {
                          if (readOnly) return;
                          e.preventDefault();
                          handleToggleRadio('mr', opt);
                        }}
                        className="flex items-center gap-1 cursor-pointer select-none"
                      >
                        <input
                          type="radio"
                          disabled={readOnly}
                          name="mr_grade"
                          checked={isSelected}
                          readOnly
                          className="text-orange-600 focus:ring-0 focus:outline-none accent-orange-500 pointer-events-none"
                        />
                        <span>{opt}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
              <div>
                <label className="form-field-label">E (m/s):</label>
                <input
                  type="number"
                  step="0.01"
                  value={formData.echo_e}
                  onChange={(e) => handleChange('echo_e', e.target.value)}
                  className="w-full p-2 border border-slate-300 rounded-md focus:border-orange-500 focus:ring-orange-500 focus:outline-none"
                />
                <ClinicalMetricBadge metricId="echo_e" value={formData.echo_e} />
              </div>
              <div>
                <label className="form-field-label">A (m/s):</label>
                <input
                  type="number"
                  step="0.01"
                  value={formData.echo_a}
                  onChange={(e) => handleChange('echo_a', e.target.value)}
                  className="w-full p-2 border border-slate-300 rounded-md focus:border-orange-500 focus:ring-orange-500 focus:outline-none"
                />
                <ClinicalMetricBadge metricId="echo_a" value={formData.echo_a} />
              </div>
              <div>
                <label className="form-field-label">DT (ms):</label>
                <input
                  type="number"
                  value={formData.echo_dt}
                  onChange={(e) => handleChange('echo_dt', e.target.value)}
                  className="w-full p-2 border border-slate-300 rounded-md focus:border-orange-500 focus:ring-orange-500 focus:outline-none"
                />
                <ClinicalMetricBadge metricId="echo_dt" value={formData.echo_dt} />
              </div>
              <div>
                <label className="form-field-label">E' (cm/s):</label>
                <input
                  type="number"
                  step="0.1"
                  value={formData.echo_e_prime}
                  onChange={(e) => handleChange('echo_e_prime', e.target.value)}
                  className="w-full p-2 border border-slate-300 rounded-md focus:border-orange-500 focus:ring-orange-500 focus:outline-none"
                />
                <ClinicalMetricBadge metricId="echo_e_prime" value={formData.echo_e_prime} />
              </div>
              <div>
                <label className="form-field-label">TAPSV (mm):</label>
                <input
                  type="number"
                  step="0.1"
                  value={formData.echo_tapsv}
                  onChange={(e) => handleChange('echo_tapsv', e.target.value)}
                  className="w-full p-2 border border-slate-300 rounded-md focus:border-orange-500 focus:ring-orange-500 focus:outline-none"
                />
                <ClinicalMetricBadge metricId="echo_tapsv" value={formData.echo_tapsv} />
              </div>
            </div>
            <div>
              <div className="flex justify-between items-center mb-1">
                <label className="form-field-label">Others:</label>
                {!readOnly && (
                  <span className={`text-[10px] select-none ${Math.max(0, 255 - (formData.echo_other || '').length) <= 5
                    ? 'text-rose-500 font-bold animate-pulse'
                    : 'text-slate-400 font-medium'
                    }`}>
                    {Math.max(0, 255 - (formData.echo_other || '').length)} left
                  </span>
                )}
              </div>
              <input
                type="text"
                disabled={readOnly}
                value={formData.echo_other || ''}
                maxLength={255}
                onChange={(e) => handleChange('echo_other', e.target.value)}
                className="w-full p-2 border border-slate-300 rounded-md focus:border-orange-500 focus:ring-orange-500 focus:outline-none"
              />
            </div>
          </div>

          <div className="p-4 bg-white border border-slate-200 rounded-xl space-y-4">
            <span className="font-bold text-slate-800 text-xs block border-b pb-1">Blood Investigations:</span>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
              <div>
                <label className="form-field-label">Hemoglobin (gm%):</label>
                <input
                  type="number"
                  step="0.1"
                  value={formData.hemoglobin}
                  onChange={(e) => handleChange('hemoglobin', e.target.value)}
                  className="w-full p-2 border border-slate-300 rounded-md focus:border-orange-500 focus:ring-orange-500 focus:outline-none"
                />
                <ClinicalMetricBadge metricId="hemoglobin" value={formData.hemoglobin} />
              </div>
              <div>
                <label className="form-field-label">Creat (mg/dl):</label>
                <input
                  type="number"
                  step="0.01"
                  value={formData.creatinine}
                  onChange={(e) => handleChange('creatinine', e.target.value)}
                  className="w-full p-2 border border-slate-300 rounded-md focus:border-orange-500 focus:ring-orange-500 focus:outline-none font-bold"
                />
                <ClinicalMetricBadge metricId="creatinine" value={formData.creatinine} />
              </div>
              <div>
                <div className="flex justify-between items-center mb-1">
                  <label className="form-field-label">Trop-I (ng/ml):</label>
                  {!readOnly && (
                    <span className={`text-[10px] select-none ${Math.max(0, 50 - (formData.troponin_i || '').length) <= 5
                      ? 'text-rose-500 font-bold animate-pulse'
                      : 'text-slate-400 font-medium'
                      }`}>
                      {Math.max(0, 50 - (formData.troponin_i || '').length)} left
                    </span>
                  )}
                </div>
                <input
                  type="text"
                  disabled={readOnly}
                  value={formData.troponin_i || ''}
                  maxLength={50}
                  onChange={(e) => handleChange('troponin_i', e.target.value)}
                  className="w-full p-2 border border-slate-300 rounded-md focus:border-orange-500 focus:ring-orange-500 focus:outline-none"
                />
                <ClinicalMetricBadge metricId="troponin_i" value={formData.troponin_i} />
              </div>
              <div>
                <div className="flex justify-between items-center mb-1">
                  <label className="form-field-label">CPK (U/L):</label>
                  {!readOnly && (
                    <span className={`text-[10px] select-none ${Math.max(0, 50 - (formData.cpk || '').length) <= 5
                      ? 'text-rose-500 font-bold animate-pulse'
                      : 'text-slate-400 font-medium'
                      }`}>
                      {Math.max(0, 50 - (formData.cpk || '').length)} left
                    </span>
                  )}
                </div>
                <input
                  type="text"
                  disabled={readOnly}
                  value={formData.cpk || ''}
                  maxLength={50}
                  onChange={(e) => handleChange('cpk', e.target.value)}
                  className="w-full p-2 border border-slate-300 rounded-md focus:border-orange-500 focus:ring-orange-500 focus:outline-none"
                />
                <ClinicalMetricBadge metricId="cpk" value={formData.cpk} />
              </div>
              <div>
                <div className="flex justify-between items-center mb-1">
                  <label className="form-field-label">CK-MB (U/L):</label>
                  {!readOnly && (
                    <span className={`text-[10px] select-none ${Math.max(0, 50 - (formData.ck_mb || '').length) <= 5
                      ? 'text-rose-500 font-bold animate-pulse'
                      : 'text-slate-400 font-medium'
                      }`}>
                      {Math.max(0, 50 - (formData.ck_mb || '').length)} left
                    </span>
                  )}
                </div>
                <input
                  type="text"
                  disabled={readOnly}
                  value={formData.ck_mb || ''}
                  maxLength={50}
                  onChange={(e) => handleChange('ck_mb', e.target.value)}
                  className="w-full p-2 border border-slate-300 rounded-md focus:border-orange-500 focus:ring-orange-500 focus:outline-none"
                />
                <ClinicalMetricBadge metricId="ck_mb" value={formData.ck_mb} />
              </div>
              <div>
                <label className="form-field-label">Na (mEq/L):</label>
                <input
                  type="number"
                  step="0.1"
                  value={formData.sodium}
                  onChange={(e) => handleChange('sodium', e.target.value)}
                  className="w-full p-2 border border-slate-300 rounded-md focus:border-orange-500 focus:ring-orange-500 focus:outline-none"
                />
                <ClinicalMetricBadge metricId="sodium" value={formData.sodium} />
              </div>
              <div>
                <label className="form-field-label">K (mEq/L):</label>
                <input
                  type="number"
                  step="0.1"
                  value={formData.potassium}
                  onChange={(e) => handleChange('potassium', e.target.value)}
                  className="w-full p-2 border border-slate-300 rounded-md focus:border-orange-500 focus:ring-orange-500 focus:outline-none"
                />
                <ClinicalMetricBadge metricId="potassium" value={formData.potassium} />
              </div>
              <div>
                <label className="form-field-label">RBS at admission (mg/dl):</label>
                <input
                  type="number"
                  value={formData.rbs_admission}
                  onChange={(e) => handleChange('rbs_admission', e.target.value)}
                  className="w-full p-2 border border-slate-300 rounded-md focus:border-orange-500 focus:ring-orange-500 focus:outline-none"
                />
                <ClinicalMetricBadge metricId="rbs_admission" value={formData.rbs_admission} />
              </div>
            </div>
          </div>

          <div className="p-3.5 bg-white border border-slate-200 rounded-xl space-y-3">
            <span className="font-bold text-slate-800 text-xs block border-b pb-1">Coronary Angiogram:</span>
            <div className="flex flex-wrap items-center gap-6">
              <div className="flex gap-4 p-2 bg-white border rounded-lg">
                {['Done', 'Not done'].map(opt => {
                  const val = opt === 'Done' ? 'Yes' : 'No';
                  const isSelected = formData.angiogram_done === val;
                  return (
                    <label
                      key={opt}
                      onClick={(e) => {
                        if (readOnly) return;
                        e.preventDefault();
                        handleToggleRadio('angiogram_done', val);
                      }}
                      className="flex items-center gap-2 cursor-pointer select-none"
                    >
                      <input
                        type="radio"
                        disabled={readOnly}
                        name="angiogram_perf"
                        checked={isSelected}
                        readOnly
                        className="text-orange-600 focus:ring-0 focus:outline-none accent-orange-500 pointer-events-none"
                      />
                      <span>{opt}</span>
                    </label>
                  );
                })}
              </div>

              {formData.angiogram_done === 'Yes' && (
                <div className="flex flex-wrap items-center gap-3 animate-fadeIn">
                  <span className="font-bold text-slate-500">If done:</span>
                  {['Normal', '1-VD', '2-VD', '3-VD', 'LMCA'].map(opt => {
                    const key = `angiogram_${opt.toLowerCase().replace('-', '')}`;
                    return (
                      <label key={opt} className={`flex items-center gap-1.5 p-2 bg-white border rounded-lg ${readOnly ? 'cursor-default opacity-80' : 'cursor-pointer'}`}>
                        <input
                          type="checkbox"
                          disabled={readOnly}
                          checked={formData[key]}
                          onChange={(e) => handleChange(key, e.target.checked)}
                          className="rounded"
                        />
                        <span>{opt}</span>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          <div className="font-bold text-slate-800 border-t border-slate-200 pt-3 text-sm">Invasive Procedures:</div>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
            {renderRadio('cag', 'CAG')}
            {renderRadio('iabp', 'IABP')}
            {renderRadio('invasive_ventilation', 'Invasive Ventilation')}
            {renderRadio('ptca', 'PTCA')}
            {renderRadio('cabg', 'CABG')}
          </div>
          <div>
            <div className="flex justify-between items-center mb-1">
              <label className="form-field-label">Other</label>
              {!readOnly && (
                <span className={`text-[10px] select-none ${Math.max(0, 255 - (formData.other_procedure || '').length) <= 5
                  ? 'text-rose-500 font-bold animate-pulse'
                  : 'text-slate-400 font-medium'
                  }`}>
                  {Math.max(0, 255 - (formData.other_procedure || '').length)} left
                </span>
              )}
            </div>
            <input
              type="text"
              disabled={readOnly}
              value={formData.other_procedure || ''}
              maxLength={255}
              onChange={(e) => handleChange('other_procedure', e.target.value)}
              className="w-full p-2 border border-slate-300 rounded-md focus:border-orange-500 focus:ring-orange-500 focus:outline-none"
            />
          </div>
        </div>
      </SectionCard>

      {/* Out-comes Section */}
      <SectionCard title="Out-comes">
        <div className="space-y-4 text-xs">
          <div className="font-bold text-slate-800 text-sm">Clinical:</div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 items-start border p-3 rounded-xl bg-white shadow-sm">
            <div className="flex flex-col gap-2">
              {renderRadio('death', 'Death')}
              {(formData.death === 'Yes' || formData.death === '1' || formData.death === 1 || formData.death === true) && (
                <div className="flex items-center justify-between p-2 bg-rose-50/80 border border-rose-200 rounded-lg animate-fadeIn">
                  <label className="text-[13px] font-medium text-rose-800 whitespace-nowrap mr-2">Date of Death:</label>
                  {readOnly ? (
                    <span className="font-semibold text-rose-900 text-xs px-2 py-1 bg-white border border-rose-200 rounded">
                      {formData.death_date ? String(formData.death_date).split('T')[0] : 'Recorded (Date not specified)'}
                    </span>
                  ) : (
                    <input
                      type="date"
                      disabled={readOnly}
                      value={formData.death_date ? String(formData.death_date).split('T')[0] : ''}
                      max={getLocalDateString()}
                      onChange={(e) => handleChange('death_date', e.target.value)}
                      className={`p-1 px-2 text-xs bg-white border rounded-md focus:outline-none w-full max-w-[150px] ${formErrors.death_date ? 'border-rose-500 ring-1 ring-rose-500' : 'border-slate-300 focus:border-orange-500 focus:ring-1 focus:ring-orange-500'
                        }`}
                    />
                  )}
                </div>
              )}
            </div>
            {renderRadio('stemi_for_nonstemi', 'STEMI for NONSTEMI subjects')}
            {renderRadio('remi_for_nstemi', 'Re-MI for STEMI subjects')}
            {renderRadio('revascularization_recurrent_ischemia', 'Revascularization for recurrent ischemia')}
            {renderRadio('cva_thrombotic', 'CVA-thrombotic')}
            {renderRadio('cva_hemorrhagic', 'CVA-hemorrhagic')}
            {renderRadio('major_bleeding', 'Major Bleeding')}
            {renderRadio('outcome_none', 'None')}
          </div>
          <div>
            <div className="flex justify-between items-center mb-1">
              <label className="form-field-label">Any other</label>
              {!readOnly && (
                <span className={`text-[10px] select-none ${Math.max(0, 255 - (formData.outcome_other || '').length) <= 5
                  ? 'text-rose-500 font-bold animate-pulse'
                  : 'text-slate-400 font-medium'
                  }`}>
                  {Math.max(0, 255 - (formData.outcome_other || '').length)} left
                </span>
              )}
            </div>
            <input
              type="text"
              disabled={readOnly}
              value={formData.outcome_other || ''}
              maxLength={255}
              onChange={(e) => handleChange('outcome_other', e.target.value)}
              className="w-full p-2 border border-slate-300 rounded-md focus:border-orange-500 focus:ring-orange-500 focus:outline-none"
            />
          </div>

          <div className="font-bold text-slate-800 border-t border-slate-200 pt-3 text-sm">Discharge Medications:</div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {renderRadio('discharge_beta_blocker', 'Beta-blocker')}
            {renderRadio('discharge_calcium_channel_blocker', 'Calcium-channel blocker')}
            {renderRadio('discharge_nitrate', 'Nitrate')}
            {renderRadio('discharge_nicorandil', 'Nicorandil')}
            {renderRadio('discharge_ivabradine', 'Ivabradine')}
            {renderRadio('discharge_ranolazine', 'Ranozolidine')}
            {renderRadio('discharge_trimetazidine', 'Trimetazidine')}
            {renderRadio('discharge_aspirin', 'Aspirin')}
            {renderRadio('discharge_clopidogrel', 'Clopidigrel')}
            {renderRadio('discharge_prasugrel', 'Prasugrel')}
            {renderRadio('discharge_ticagrelor', 'Ticagralor')}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 border-t pt-2">
            <div>
              <label className="form-field-label">Statin:</label>
              {renderRadio('discharge_statin', 'Statin Prescribed')}
              {formData.discharge_statin === 'Yes' && (
                <div className="flex gap-3 mt-2 pl-2">
                  <span className="font-bold text-slate-500">Dose:</span>
                  {['10 mg', '20 mg', '40 mg', '80 mg'].map(dose => {
                    const isSelected = formData.discharge_statin_dose === dose;
                    return (
                      <label
                        key={dose}
                        onClick={(e) => {
                          if (readOnly) return;
                          e.preventDefault();
                          handleToggleRadio('discharge_statin_dose', dose);
                        }}
                        className="flex items-center gap-1 cursor-pointer select-none"
                      >
                        <input
                          type="radio"
                          disabled={readOnly}
                          name="discharge_statin_dose"
                          checked={isSelected}
                          readOnly
                          className="text-orange-600 focus:ring-0 focus:outline-none accent-orange-500 pointer-events-none"
                        />
                        <span>{dose}</span>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>
            <div>
              <div className="flex justify-between items-center mb-1">
                <label className="form-field-label">Any Other</label>
                {!readOnly && (
                  <span className={`text-[10px] select-none ${Math.max(0, 255 - (formData.discharge_other_medication || '').length) <= 5
                    ? 'text-rose-500 font-bold animate-pulse'
                    : 'text-slate-400 font-medium'
                    }`}>
                    {Math.max(0, 255 - (formData.discharge_other_medication || '').length)} left
                  </span>
                )}
              </div>
              <input
                type="text"
                disabled={readOnly}
                value={formData.discharge_other_medication || ''}
                maxLength={255}
                onChange={(e) => handleChange('discharge_other_medication', e.target.value)}
                className="w-full p-2 border border-slate-300 rounded-md focus:border-orange-500 focus:ring-orange-500 focus:outline-none"
              />
            </div>
          </div>
        </div>
      </SectionCard>

      {/* Appropriateness Assessment */}
      <SectionCard title="Appropriateness Assessment">
        <div className="space-y-3.5 text-xs">
          <div>
            <div className="font-bold text-slate-800 text-xs mb-1.5 uppercase tracking-wide">Appropriateness for various procedures</div>
            <div className="grid grid-cols-1 gap-2 text-xs w-full">
              {proceduresList.map(item => renderAppropriatenessRadio(item.key, item.label, item.specifyKey))}
            </div>
          </div>

          <div className="pt-2.5 border-t border-slate-200">
            <div className="font-bold text-slate-800 text-xs mb-1.5 uppercase tracking-wide">Appropriateness for various investigations</div>
            <div className="grid grid-cols-1 gap-2 text-xs w-full">
              {investigationsList.map(item => renderAppropriatenessRadio(item.key, item.label, item.specifyKey))}
            </div>
          </div>

          <div className="pt-2.5 border-t border-slate-200">
            <div className="font-bold text-slate-800 text-xs mb-1.5 uppercase tracking-wide">Appropriateness for various drugs</div>
            <div className="grid grid-cols-1 gap-2 text-xs w-full">
              {drugsList.map(item => renderAppropriatenessRadio(item.key, item.label, item.specifyKey))}
            </div>
          </div>
        </div>
      </SectionCard>

      {/* Length of Stay & Cost breakdown */}
      <SectionCard title="Hospitalization Details">
        <div className="space-y-4 text-xs">
          <div className="font-bold text-slate-800">Length of Stay:</div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            <div>
              <label className="form-field-label">ICCU</label>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min="0"
                  max="720"
                  step="0.1"
                  value={formData.iccu_hours}
                  onChange={(e) => {
                    let val = e.target.value;
                    if (val.includes('.') && val.split('.')[1].length > 2) val = parseFloat(val).toFixed(2);
                    if (parseFloat(val) > 720) val = '720';
                    handleChange('iccu_hours', val);
                  }}
                  className="w-full p-2 border border-slate-300 rounded-md focus:border-orange-500 focus:ring-orange-500 focus:outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                />
                <span className="font-semibold text-slate-500">hours</span>
              </div>
            </div>
            <div>
              <label className="form-field-label">Step-down ICU</label>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min="0"
                  max="720"
                  step="0.1"
                  value={formData.stepdown_icu_hours}
                  onChange={(e) => {
                    let val = e.target.value;
                    if (val.includes('.') && val.split('.')[1].length > 2) val = parseFloat(val).toFixed(2);
                    if (parseFloat(val) > 720) val = '720';
                    handleChange('stepdown_icu_hours', val);
                  }}
                  className="w-full p-2 border border-slate-300 rounded-md focus:border-orange-500 focus:ring-orange-500 focus:outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                />
                <span className="font-semibold text-slate-500">hours</span>
              </div>
            </div>
            <div>
              <label className="form-field-label">Floors</label>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min="0"
                  max="180"
                  step="0.1"
                  value={formData.floor_days}
                  onChange={(e) => {
                    let val = e.target.value;
                    if (val.includes('.') && val.split('.')[1].length > 2) val = parseFloat(val).toFixed(2);
                    if (parseFloat(val) > 180) val = '180';
                    handleChange('floor_days', val);
                  }}
                  className="w-full p-2 border border-slate-300 rounded-md focus:border-orange-500 focus:ring-orange-500 focus:outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                />
                <span className="font-semibold text-slate-500">days</span>
              </div>
            </div>
            <div>
              <label className="form-field-label">Total Hospital stay</label>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  readOnly
                  disabled
                  value={formData.total_hospital_stay_days || '0'}
                  className={INPUT_DISABLED_STYLES + " font-bold text-slate-950"}
                />
                <span className="font-semibold text-slate-500">days</span>
              </div>
            </div>
          </div>

          <div className="font-bold text-slate-800 border-t pt-3">Cost of care:</div>
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-5 gap-3">
            {[
              { label: 'Bed charges', key: 'bed_charges' },
              { label: 'Drugs & Disposables', key: 'drugs_disposables_cost' },
              { label: 'Packages', key: 'package_cost' },
              { label: 'Lab Investigations', key: 'laboratory_cost' },
              { label: 'Non-invasive labs', key: 'non_invasive_lab_cost' },
              { label: 'Consults', key: 'consultation_cost' },
              { label: 'Radiology', key: 'radiology_cost' },
              { label: 'Miscellaneous', key: 'miscellaneous_cost' }
            ].map((c) => (
              <div key={c.key}>
                <label className="form-field-label">{c.label}</label>
                <input
                  type="number"
                  min="0"
                  max="999999999"
                  step="0.01"
                  value={formData[c.key]}
                  onChange={(e) => {
                    let val = e.target.value;
                    if (val.includes('.') && val.split('.')[1].length > 2) val = parseFloat(val).toFixed(2);
                    if (parseFloat(val) > 999999999) val = '999999999';
                    handleChange(c.key, val);
                  }}
                  className="w-full p-2 border border-slate-300 rounded-md focus:border-orange-500 focus:ring-orange-500 focus:outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none font-medium text-slate-900 bg-white"
                />
              </div>
            ))}
            <div className="col-span-2 p-3 bg-teal-50 border border-teal-200 rounded-lg flex flex-col justify-center items-center">
              <span className="font-bold text-teal-900 uppercase text-[10px] tracking-wider">Total:</span>
              <span className="text-xl font-extrabold text-teal-700">
                ₹ {(() => {
                  const costSum = [
                    formData.bed_charges,
                    formData.drugs_disposables_cost,
                    formData.package_cost,
                    formData.laboratory_cost,
                    formData.non_invasive_lab_cost,
                    formData.consultation_cost,
                    formData.radiology_cost,
                    formData.miscellaneous_cost
                  ].reduce((acc, val) => acc + (parseFloat(val) || 0), 0);

                  const valToUse = (formData.total_cost !== '' && formData.total_cost !== null && formData.total_cost !== undefined)
                    ? parseFloat(formData.total_cost) || 0
                    : costSum;

                  const roundedVal = Math.round(valToUse * 100) / 100;
                  return roundedVal > 0
                    ? roundedVal.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
                    : '0.00';
                })()}
              </span>
            </div>
          </div>
        </div>
      </SectionCard>

      {/* Follow-up Grid Section */}
      <SectionCard title="Follow-up Matrix">
        <div className="space-y-4 text-xs overflow-x-auto">
          <table className="w-full text-left border-collapse border border-slate-200 min-w-[700px]">
            <thead>
              <tr className="bg-slate-100 text-slate-900">
                <th className="p-2.5 border border-slate-200 font-bold w-[220px] text-slate-800">Parameter</th>
                {[
                  { key: '1m', label: '1st Follow-Up', months: 1 },
                  { key: '3m', label: '2nd Follow-Up', months: 3 },
                  { key: '6m', label: '3rd Follow-Up', months: 6 },
                  { key: '12m', label: '4th Follow-Up', months: 12 }
                ].map(({ key, label, months }) => {
                  const isEnabled = !!formData[`enabled_${key}`];
                  const baseDate = formData.discharge_date || formData.admission_date;
                  const defaultCalculatedDate = calculateExpectedDate(baseDate, months);
                  const currentDateVal = formData[`date_${key}`] || defaultCalculatedDate;

                  return (
                    <th
                      key={key}
                      className={`p-2.5 border border-slate-200 text-center transition-all ${isEnabled ? 'bg-orange-50/60 border-orange-200' : 'bg-slate-100/70 text-slate-400'
                        }`}
                    >
                      <div className="flex flex-col items-center gap-1.5">
                        <label className="flex items-center gap-1.5 cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={isEnabled}
                            onChange={(e) => {
                              const checked = e.target.checked;
                              setFormData(prev => ({
                                ...prev,
                                [`enabled_${key}`]: checked,
                                ...(!prev[`date_${key}`] ? { [`date_${key}`]: calculateExpectedDate(prev.discharge_date || prev.admission_date, months) } : {})
                              }));
                            }}
                            className="w-4 h-4 text-orange-600 rounded border-slate-300 focus:ring-orange-500 cursor-pointer"
                          />
                          <span className={`font-bold text-xs ${isEnabled ? 'text-slate-900' : 'text-slate-500'}`}>
                            {label}
                          </span>
                        </label>

                        {isEnabled ? (
                          <div className="w-full flex flex-col items-center gap-1 mt-0.5">
                            <input
                              type="date"
                              value={currentDateVal || ''}
                              onChange={(e) => {
                                const newDate = e.target.value;
                                setFormData(prev => ({
                                  ...prev,
                                  [`date_${key}`]: newDate,
                                  [`custom_date_${key}`]: true
                                }));
                              }}
                              className="w-full max-w-[130px] p-1 text-[11px] font-mono border border-orange-300 rounded bg-white text-slate-800 text-center focus:ring-1 focus:border-orange-500 focus:ring-orange-500 focus:outline-none"
                            />
                            {currentDateVal && (
                              <span className="text-[10px] font-mono text-orange-700 bg-orange-100/70 border border-orange-200 rounded px-1.5 py-0.5 whitespace-nowrap shadow-2xs">
                                📅 {formatDisplayDate(currentDateVal)}
                              </span>
                            )}
                          </div>
                        ) : (
                          <span className="text-[10px] font-medium text-slate-400 bg-slate-200/60 rounded px-2 py-0.5 mt-1 inline-block">
                            Not Scheduled
                          </span>
                        )}
                      </div>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {/* Angina */}
              <tr className="hover:bg-slate-50">
                <td className="p-2 border border-slate-200 font-semibold">Angina</td>
                {['1m', '3m', '6m', '12m'].map(t => (
                  <td
                    key={t}
                    className={`p-2 border border-slate-200 text-center transition-opacity ${!formData[`enabled_${t}`] ? 'bg-slate-50/70 opacity-30 pointer-events-none' : 'bg-white'
                      }`}
                  >
                    <select
                      value={formData[`angina_${t}`] || 'No'}
                      onChange={(e) => handleChange(`angina_${t}`, e.target.value)}
                      disabled={!formData[`enabled_${t}`]}
                      className="p-1 border rounded w-20 text-center bg-white"
                    >
                      <option value="Yes">Yes</option>
                      <option value="No">No</option>
                    </select>
                  </td>
                ))}
              </tr>

              {/* Func. Class */}
              <tr className="hover:bg-slate-50">
                <td className="p-2 border border-slate-200 font-semibold">Func. Class:</td>
                {['1m', '3m', '6m', '12m'].map(t => (
                  <td
                    key={t}
                    className={`p-2 border border-slate-200 text-center transition-opacity ${!formData[`enabled_${t}`] ? 'bg-slate-50/70 opacity-30 pointer-events-none' : 'bg-white'
                      }`}
                  >
                    <select
                      value={formData[`func_${t}`] || 'None'}
                      onChange={(e) => handleChange(`func_${t}`, e.target.value)}
                      disabled={!formData[`enabled_${t}`]}
                      className="p-1 border rounded w-20 text-center bg-white"
                    >
                      <option value="None">None</option>
                      <option value="I">Class I</option>
                      <option value="II">Class II</option>
                      <option value="III">Class III</option>
                      <option value="IV">Class IV</option>
                    </select>
                  </td>
                ))}
              </tr>

              {/* No. of antianginals */}
              <tr className="hover:bg-slate-50">
                <td className="p-2 border border-slate-200 font-semibold">No. of antianginals:</td>
                {['1m', '3m', '6m', '12m'].map(t => (
                  <td
                    key={t}
                    className={`p-2 border border-slate-200 text-center transition-opacity ${!formData[`enabled_${t}`] ? 'bg-slate-50/70 opacity-30 pointer-events-none' : 'bg-white'
                      }`}
                  >
                    <input
                      type="number"
                      value={formData[`antiang_${t}`] ?? ''}
                      onChange={(e) => handleChange(`antiang_${t}`, e.target.value)}
                      disabled={!formData[`enabled_${t}`]}
                      className="p-1 border rounded w-20 text-center"
                    />
                  </td>
                ))}
              </tr>

              {/* Dual Antiplatelets */}
              <tr className="hover:bg-slate-50">
                <td className="p-2 border border-slate-200 font-semibold">Dual Antiplatelets:</td>
                {['1m', '3m', '6m', '12m'].map(t => (
                  <td
                    key={t}
                    className={`p-2 border border-slate-200 text-center transition-opacity ${!formData[`enabled_${t}`] ? 'bg-slate-50/70 opacity-30 pointer-events-none' : 'bg-white'
                      }`}
                  >
                    <select
                      value={formData[`dapt_${t}`] || 'No'}
                      onChange={(e) => handleChange(`dapt_${t}`, e.target.value)}
                      disabled={!formData[`enabled_${t}`]}
                      className="p-1 border rounded w-20 text-center bg-white"
                    >
                      <option value="Yes">Yes</option>
                      <option value="No">No</option>
                    </select>
                  </td>
                ))}
              </tr>

              {/* Statins */}
              <tr className="hover:bg-slate-50">
                <td className="p-2 border border-slate-200 font-semibold">Statins:</td>
                {['1m', '3m', '6m', '12m'].map(t => (
                  <td
                    key={t}
                    className={`p-2 border border-slate-200 text-center transition-opacity ${!formData[`enabled_${t}`] ? 'bg-slate-50/70 opacity-30 pointer-events-none' : 'bg-white'
                      }`}
                  >
                    <select
                      value={formData[`statin_${t}`] || 'No'}
                      onChange={(e) => handleChange(`statin_${t}`, e.target.value)}
                      disabled={!formData[`enabled_${t}`]}
                      className="p-1 border rounded w-20 text-center bg-white"
                    >
                      <option value="Yes">Yes</option>
                      <option value="No">No</option>
                    </select>
                  </td>
                ))}
              </tr>

              {/* Remaining rows mapping to simple checkboxes/selectors */}
              {[
                { label: 'Beta-blocker:', key: 'beta' },
                { label: 'ACEI/ ARB:', key: 'ace' },
                { label: 'Aldosterone Anta:', key: 'aldo' },
                { label: 'ACS Hospitalization:', key: 'acs' },
                { label: 'PTCA', key: 'ptca' },
                { label: 'CABG', key: 'cabg' },
                { label: 'Death', key: 'death' }
              ].map(row => (
                <tr key={row.key} className="hover:bg-slate-50">
                  <td className="p-2 border border-slate-200 font-semibold">{row.label}</td>
                  {['1m', '3m', '6m', '12m'].map(t => (
                    <td
                      key={t}
                      className={`p-2 border border-slate-200 text-center transition-opacity ${!formData[`enabled_${t}`] ? 'bg-slate-50/70 opacity-30 pointer-events-none' : 'bg-white'
                        }`}
                    >
                      <select
                        value={formData[`${row.key}_${t}`] || 'No'}
                        onChange={(e) => handleChange(`${row.key}_${t}`, e.target.value)}
                        disabled={!formData[`enabled_${t}`]}
                        className="p-1 border rounded w-20 text-center bg-white"
                      >
                        <option value="Yes">Yes</option>
                        <option value="No">No</option>
                      </select>
                    </td>
                  ))}
                </tr>
              ))}

              {/* Any other */}
              <tr className="hover:bg-slate-50">
                <td className="p-2 border border-slate-200 font-semibold">Any other</td>
                {['1m', '3m', '6m', '12m'].map(t => (
                  <td
                    key={t}
                    className={`p-2 border border-slate-200 text-center transition-opacity ${!formData[`enabled_${t}`] ? 'bg-slate-50/70 opacity-30 pointer-events-none' : 'bg-white'
                      }`}
                  >
                    <input
                      type="text"
                      disabled={!formData[`enabled_${t}`] || readOnly}
                      value={formData[`other_${t}`] || ''}
                      maxLength={255}
                      onChange={(e) => handleChange(`other_${t}`, e.target.value)}
                      className="p-1 border rounded w-24 text-center"
                    />
                  </td>
                ))}
              </tr>
            </tbody>
          </table>

          {/* Follow-up Parameters & Instructions (Visit Mode & Special Instructions) */}
          <div className="mt-6 pt-4 border-t border-slate-200 space-y-4">
            <h4 className="uppercase tracking-wider">
              Follow-Up Parameters & Instructions
            </h4>

            {/* Visit Mode Radio Buttons */}
            <div>
              <label className="form-field-label mb-2">
                Visit Mode
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {['In-Person', 'Phone Check-in'].map((mode) => (
                  <label
                    key={mode}
                    onClick={(e) => {
                      if (readOnly) return;
                      e.preventDefault();
                      handleToggleRadio('visit_mode', mode);
                    }}
                    className={`flex items-center gap-2 px-3 py-2 rounded-lg border text-xs font-medium cursor-pointer transition-all ${formData.visit_mode === mode
                      ? 'bg-orange-50 border-orange-500 text-orange-950 font-semibold shadow-xs'
                      : 'bg-white border-slate-200 text-slate-700 hover:border-slate-300'
                      } ${readOnly ? 'cursor-not-allowed opacity-75' : ''}`}
                  >
                    <input
                      type="radio"
                      readOnly
                      disabled={readOnly}
                      name={`nstemi_visit_mode_${formData.record_id || 'new'}`}
                      value={mode}
                      checked={formData.visit_mode === mode}
                      className="text-orange-600 focus:ring-orange-500 w-3.5 h-3.5 pointer-events-none"
                    />
                    <span>{mode}</span>
                  </label>
                ))}
              </div>
            </div>

            {/* Special Clinical Instructions Textarea with Live Counter */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="form-field-label">
                  Special Clinical Instructions For Patient/Caregiver
                </label>
                {!readOnly && (
                  <span className={`text-[10px] font-mono select-none ${Math.max(0, 500 - (formData.special_instructions || '').length) <= 5
                    ? 'text-rose-500 font-bold animate-pulse'
                    : 'text-slate-400 font-medium'
                    }`}>
                    {(formData.special_instructions?.length || 0)}/500
                  </span>
                )}
              </div>
              <div className="relative">
                <textarea
                  rows={3}
                  disabled={readOnly}
                  maxLength={500}
                  value={formData.special_instructions || ''}
                  onChange={(e) => handleChange('special_instructions', e.target.value)}
                  placeholder="Specify instructions..."
                  className="w-full p-3 border border-slate-200 rounded-lg text-xs text-slate-800 focus:ring-2 focus:border-orange-500 focus:ring-orange-500 focus:outline-none transition-all placeholder:text-slate-400 resize-y"
                />
              </div>
            </div>
          </div>
        </div>
      </SectionCard>
      </fieldset>
    </div>
  );
});

export default NSTEMIForm;
