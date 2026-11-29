/**
 * Pure clinical, financial, and filter helpers shared between
 * AdminExecutiveDashboard and executiveExcelGenerator.
 */

export function getAcsBilledCost(p) {
  if (!p) return 0;
  const direct = p.totalCost ?? p.total_cost ?? p.totalHospitalCost ?? p.cost;
  if (direct !== null && direct !== undefined && !isNaN(Number(direct)) && Number(direct) > 0) {
    return Number(direct);
  }
  const comp = (
    Number(p.bed_charges || 0) +
    Number(p.drugs_disposables_cost || 0) +
    Number(p.package_cost || 0) +
    Number(p.laboratory_cost || 0) +
    Number(p.non_invasive_lab_cost || 0) +
    Number(p.consultation_cost || 0) +
    Number(p.radiology_cost || 0) +
    Number(p.miscellaneous_cost || 0)
  );
  return comp > 0 ? comp : 0;
}

export function isRegistryDeceased(r, registry) {
  if (!r) return false;
  if (registry === 'HF') {
    return Boolean(
      r.is_death === 1 || r.is_death === '1' || r.is_death === true || r.isDeath === true || r.isDeath === 1 ||
      r.death === 1 || r.death === '1' || r.death === 'Yes' || r.death === 'yes' || r.death === true ||
      r.death_any === 'Yes' || r.death_any === '1' ||
      r.deathHospital === true || r.deathHospital === 1 ||
      r.death_hospital === 1 || r.death_hospital === '1' || String(r.death_hospital).toLowerCase() === 'yes' ||
      r.death_home === 1 || r.death_home === '1' || String(r.death_home).toLowerCase() === 'yes' ||
      r.deathLocation === 'Hospital' || r.deathLocation === 'Home' ||
      r.in_hospital_death === 1 || r.in_hospital_death === '1'
    );
  }
  return Boolean(
    r.death === 'Yes' || r.death === 'yes' || r.death === '1' || r.death === 1 || r.death === true ||
    r.in_hospital_death === 1 || r.in_hospital_death === '1'
  );
}

export function isRegistryInHospitalDeceased(r, registry) {
  if (!r) return false;
  if (registry === 'HF') {
    return Boolean(
      r.deathHospital === true || r.deathHospital === 1 ||
      r.death_hospital === true || r.death_hospital === 1 || r.death_hospital === '1' ||
      String(r.death_hospital).toLowerCase() === 'yes' ||
      r.deathLocation === 'Hospital' ||
      r.in_hospital_death === 1 || r.in_hospital_death === '1'
    );
  }
  return isRegistryDeceased(r, registry);
}

export function filterExecutiveRecord(r, registry, filters = {}) {
  const isDead = isRegistryDeceased(r, registry);

  if (filters.vitalStatus === 'Exclude Death Records' && isDead) return false;
  if (filters.vitalStatus === 'Deceased Only' && !isDead) return false;

  if (filters.gender && filters.gender !== 'All') {
    const g = String(r.gender || '').trim().toLowerCase();
    const targetG = String(filters.gender).trim().toLowerCase();
    if (targetG === 'male' && g !== 'male' && g !== 'm') return false;
    if (targetG === 'female' && g !== 'female' && g !== 'f') return false;
    if (targetG !== 'male' && targetG !== 'female' && g !== targetG) return false;
  }

  const rawDate = r.admissionDate || r.admission_date || r.date_of_admission || r.visitDate || r.visit_date || r.presentationDate || r.presentation_date || r.created_at || r.createdAt || r.assessmentDate || r.assessment_date;
  if (rawDate) {
    let dateStr = '';
    if (typeof rawDate === 'string') {
      dateStr = rawDate.slice(0, 10);
    } else if (rawDate instanceof Date && !isNaN(rawDate.getTime())) {
      dateStr = rawDate.toISOString().slice(0, 10);
    } else {
      const d = new Date(rawDate);
      if (!isNaN(d.getTime())) dateStr = d.toISOString().slice(0, 10);
    }

    if (dateStr && /^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
      if (filters.startDate && dateStr < filters.startDate) return false;
      if (filters.endDate && dateStr > filters.endDate) return false;
    } else if (filters.startDate || filters.endDate) {
      return false;
    }
  } else if (filters.startDate || filters.endDate) {
    return false;
  }

  let age = r.age !== undefined && r.age !== null && r.age !== '' && !isNaN(Number(r.age)) ? Number(r.age) : null;
  if (age === null && r.date_of_birth) {
    const dob = new Date(r.date_of_birth);
    if (!isNaN(dob.getTime())) {
      const refDate = rawDate ? new Date(rawDate) : new Date();
      age = Math.floor((refDate - dob) / (365.25 * 24 * 3600 * 1000));
    }
  }

  if (age !== null) {
    if (filters.minAge !== '' && filters.minAge !== undefined && !isNaN(Number(filters.minAge)) && age < Number(filters.minAge)) return false;
    if (filters.maxAge !== '' && filters.maxAge !== undefined && !isNaN(Number(filters.maxAge)) && age > Number(filters.maxAge)) return false;
  } else if ((filters.minAge !== '' && filters.minAge !== undefined) || (filters.maxAge !== '' && filters.maxAge !== undefined)) {
    return false;
  }

  if (filters.consultant && filters.consultant !== 'All') {
    const c = String(r.primaryConsultant || r.primary_consultant || r.consultant_name || r.treating_cardiologist || '').trim().toLowerCase();
    if (!c.includes(String(filters.consultant).toLowerCase())) return false;
  }

  if (filters.paymentMode && filters.paymentMode !== 'All') {
    const pMode = String(r.insurance_mode || r.insuranceMode || r.payment_mode || r.paymentMode || '').trim().toLowerCase();
    const target = String(filters.paymentMode).toLowerCase();
    if (target.includes('insurance') && !(pMode.includes('private') || pMode.includes('insurance') || pMode.includes('tpa'))) return false;
    if (target.includes('arogya') && !pMode.includes('arogya')) return false;
    if (target.includes('gov') && !(pMode.includes('gov') || pMode.includes('cghs') || pMode.includes('echs'))) return false;
    if (target.includes('self') && !(pMode.includes('self') || pMode.includes('cash') || pMode.includes('direct'))) return false;
  }

  return true;
}

export function buildRiskFactorDistribution(riskRegistry, cohort = []) {
  let defs = [];
  let subtitleDesc = '';
  let footerDesc = '';

  if (riskRegistry === 'STEMI') {
    subtitleDesc = 'Factors from the STEMI form: TIMI items and Other Risk Factors.';
    footerDesc = 'TIMI risk items and Other Risk Factors listed in the STEMI form';
    defs = [
      { name: 'ST deviation at admission', check: p => p.st_deviation_at_admission },
      { name: 'Hypertension', check: p => p.hypertension },
      { name: 'Anterior MI / LBBB', check: p => p.anterior_mi_or_lbbb },
      { name: 'Diabetes', check: p => p.diabetes },
      { name: 'Elevated CRP', check: p => p.elevated_crp },
      { name: 'Elevated BNP', check: p => p.elevated_bnp },
      { name: 'Reperfusion over 4 hrs', check: p => p.reperfusion_gt_4hrs },
      { name: 'Age 65 to 74', check: p => p.age_65_to_74 || (p.age >= 65 && p.age < 75) },
      { name: 'Weight below 67 kg', check: p => p.weight_lt_67kg },
      { name: 'Age 75 or older', check: p => p.age_gt_75 || p.age >= 75 },
      { name: 'Heart rate above 100', check: p => p.heart_rate_gt_100 || Number(p.pulseRate || p.pulse_rate || 0) > 100 },
      { name: 'Killip class II or higher', check: p => p.killip_class_ii_to_iv },
      { name: 'LVF', check: p => p.lvf },
      { name: 'VT / VF', check: p => p.vt_vf },
      { name: 'Systolic BP below 100', check: p => p.sbp_lt_100 || (p.sbp && Number(p.sbp) < 100) },
      { name: 'BBB / CHB', check: p => p.bbb_chb }
    ];
  } else if (riskRegistry === 'NSTEMI') {
    subtitleDesc = 'STEMI items plus the NSTEMI-only TIMI items.';
    footerDesc = 'STEMI form items plus 3 or more CHD risk factors, prior stenosis, angina episodes and cardiac markers (NSTEMI only)';
    defs = [
      { name: 'Elevated cardiac markers', check: p => p.elevated_serum_cardiac_markers },
      { name: 'ST deviation at admission', check: p => p.st_deviation_at_admission },
      { name: '2 or more angina episodes in 24 hrs', check: p => p.anginal_episodes_ge_2_last_24hrs },
      { name: '3 or more CHD risk factors', check: p => p.chd_risk_factors_ge_3 },
      { name: 'Hypertension', check: p => p.hypertension },
      { name: 'Diabetes', check: p => p.diabetes },
      { name: 'Elevated CRP', check: p => p.elevated_crp },
      { name: 'Elevated BNP', check: p => p.elevated_bnp },
      { name: 'Anterior MI / LBBB', check: p => p.anterior_mi_or_lbbb },
      { name: 'Age 65 to 74', check: p => p.age_65_to_74 || (p.age >= 65 && p.age < 75) },
      { name: 'Weight below 67 kg', check: p => p.weight_lt_67kg },
      { name: 'Reperfusion over 4 hrs', check: p => p.reperfusion_gt_4hrs },
      { name: 'Prior stenosis over 50%', check: p => p.prior_coronary_stenosis_gt_50 },
      { name: 'Heart rate above 100', check: p => p.heart_rate_gt_100 || Number(p.pulseRate || p.pulse_rate || 0) > 100 },
      { name: 'Killip class II or higher', check: p => p.killip_class_ii_to_iv },
      { name: 'LVF', check: p => p.lvf },
      { name: 'BBB / CHB', check: p => p.bbb_chb },
      { name: 'Age 75 or older', check: p => p.age_gt_75 || p.age >= 75 },
      { name: 'Systolic BP below 100', check: p => p.sbp_lt_100 || (p.sbp && Number(p.sbp) < 100) },
      { name: 'VT / VF', check: p => p.vt_vf }
    ];
  } else {
    subtitleDesc = 'Key clinical risk factors, hemodynamic markers, and comorbidities from Heart Failure records.';
    footerDesc = 'Key clinical risk factors, hemodynamic markers, and comorbidities listed in the HF form';
    defs = [
      { name: 'HFrEF (LVEF < 40%)', check: p => Number(p.efPercent || p.ef_percent || 50) < 40 },
      { name: 'Hypertension', check: p => Boolean(p.hypertension === true || p.hypertension === 'Yes' || p.hypertension === 1 || p.hasHtn || p.has_htn || (p.comorbidities && p.comorbidities.some(c => c.toLowerCase().includes('hypertension')))) },
      { name: 'Diabetes', check: p => Boolean(p.diabetes === true || p.diabetes === 'Yes' || p.diabetes === 1 || p.hasDm || p.has_dm || (p.comorbidities && p.comorbidities.some(c => c.toLowerCase().includes('diabetes')))) },
      { name: 'Renal dysfunction / CKD', check: p => Boolean(p.ckd || p.hasCkd || p.has_ckd || p.renal_failure || p.renalFailure || (p.comorbidities && p.comorbidities.some(c => c.toLowerCase().includes('renal'))) || (p.creatinine && Number(p.creatinine) > 2.0)) },
      { name: 'Prior CAD / MI', check: p => Boolean(p.cad || p.hasCad || p.has_cad || p.priorCad || p.priorMi || p.prior_acs || (p.comorbidities && p.comorbidities.some(c => c.toLowerCase().includes('cad') || c.toLowerCase().includes('coronary')))) },
      { name: 'NYHA Class III / IV', check: p => ['III', 'IV', 'Class III', 'Class IV', 'NYHA III', 'NYHA IV', '3', '4'].includes(String(p.nyha_class || p.nyhaClass || p.functionalStatus || '').trim()) },
      { name: 'Age 65 or older', check: p => Number(p.age || 0) >= 65 },
      { name: 'Anemia / Low Hb', check: p => Boolean(p.anemia || (p.hemoglobin && Number(p.hemoglobin) < 11)) },
      { name: 'Atrial Fibrillation (AF)', check: p => Boolean(p.af || p.atrialFibrillation || p.afib) },
      { name: 'Heart rate > 90 / min', check: p => Number(p.heartRate || p.pulse_rate || p.pulseRate || 0) > 90 },
      { name: 'Systolic BP below 100', check: p => Number(p.systolicBp || p.sbp || (p.bloodPressureSitting ? String(p.bloodPressureSitting).split('/')[0] : 120)) < 100 },
      { name: 'Elevated BNP / NT-proBNP', check: p => Boolean(p.bnp || p.ntProBnp || (p.bnpValue && Number(p.bnpValue) > 400)) },
      { name: 'Moderate to severe MR', check: p => Boolean(p.mr || p.mitralRegurgitation) },
      { name: 'Hyponatremia (Na < 135)', check: p => Boolean(p.hyponatremia || (p.sodium && Number(p.sodium) < 135)) }
    ];
  }

  const aliveCohort = cohort.filter(p => !isRegistryDeceased(p, riskRegistry));
  const deceasedCohort = cohort.filter(p => isRegistryDeceased(p, riskRegistry));

  const items = defs.map(d => {
    const aliveN = aliveCohort.filter(d.check).length;
    const deadN = deceasedCohort.filter(d.check).length;
    const alivePct = aliveCohort.length > 0 ? Math.round((aliveN / aliveCohort.length) * 1000) / 10 : 0;
    const deadPct = deceasedCohort.length > 0 ? Math.round((deadN / deceasedCohort.length) * 1000) / 10 : 0;
    return {
      name: d.name,
      aliveN,
      alivePct,
      deadN,
      deadPct
    };
  }).sort((a, b) => b.alivePct - a.alivePct);

  return {
    registry: riskRegistry,
    aliveCount: aliveCohort.length,
    deceasedCount: deceasedCohort.length,
    subtitleDesc,
    footerDesc,
    items
  };
}
