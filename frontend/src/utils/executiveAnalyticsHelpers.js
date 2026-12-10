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

const isYesFlag = (v) => v === 'Yes' || v === '1' || v === 1 || v === true;

/**
 * Pure aggregator computing the 4 Heart Failure (HF) Financial Intelligence datasets
 * from filtered HF cohort records (mirrors backendMetrics.hfFinancial in filtered mode).
 */
export function buildHfFinancialAnalytics(hfRows = [], monthlyTrends = []) {
  const rows = (hfRows || []).filter(r => getAcsBilledCost(r) > 0);
  const billedCount = rows.length;
  const totalSpend = rows.reduce((s, r) => s + getAcsBilledCost(r), 0);
  const avgCost = billedCount > 0 ? Math.round(totalSpend / billedCount) : 0;

  let drugsSum = 0, bedsSum = 0, labsSum = 0, pkgSum = 0, otherSum = 0;
  let ipSum = 0, ipCount = 0, ipDaysSum = 0, ipDaysCount = 0;
  let opSum = 0, opCount = 0;

  const nyhaMap = {
    'NYHA I': { hfrefSum: 0, hfrefCount: 0, hfpefSum: 0, hfpefCount: 0, sum: 0, count: 0 },
    'NYHA II': { hfrefSum: 0, hfrefCount: 0, hfpefSum: 0, hfpefCount: 0, sum: 0, count: 0 },
    'NYHA III': { hfrefSum: 0, hfrefCount: 0, hfpefSum: 0, hfpefCount: 0, sum: 0, count: 0 },
    'NYHA IV': { hfrefSum: 0, hfrefCount: 0, hfpefSum: 0, hfpefCount: 0, sum: 0, count: 0 }
  };

  const deviceBuckets = {
    'Medical Therapy Only': { sum: 0, count: 0, color: '#0d9488' },
    'Pacemaker (Single/Dual)': { sum: 0, count: 0, color: '#0284c7' },
    'ICD (Single/Dual)': { sum: 0, count: 0, color: '#4f46e5' },
    'CRT-P / CRT-D': { sum: 0, count: 0, color: '#6366f1' },
    'MACE Complicated Stay': { sum: 0, count: 0, color: '#e11d48' }
  };
  let anyDeviceSum = 0, anyDeviceCount = 0, nonMaceSum = 0, nonMaceCount = 0;

  const gdmtBrackets = [
    { bracket: '0.0%', color: '#e11d48' },
    { bracket: '25.0%', color: '#ea580c' },
    { bracket: '50.0%', color: '#d97706' },
    { bracket: '75.0%', color: '#0d9488' },
    { bracket: '100.0%', color: '#059669' }
  ];
  const gdmtMap = Object.fromEntries(gdmtBrackets.map(b => [b.bracket, { sum: 0, count: 0, color: b.color }]));

  rows.forEach(r => {
    const cost = getAcsBilledCost(r);
    const dCost = Number(r.drugs_disposables_cost || 0);
    const bCost = Number(r.bed_charges || 0);
    const lCost = Number(r.laboratory_cost || 0) + Number(r.non_invasive_lab_cost || 0);
    const pCost = Number(r.package_cost || 0);
    const oCost = Number(r.consultation_cost || 0) + Number(r.radiology_cost || 0) + Number(r.miscellaneous_cost || 0);
    const itemSum = dCost + bCost + lCost + pCost + oCost;
    drugsSum += dCost;
    bedsSum += bCost;
    labsSum += lCost;
    pkgSum += pCost;
    otherSum += itemSum > 0 ? oCost : cost;

    const vt = String(r.visitType || r.visit_type || '').trim().toUpperCase();
    if (vt === 'OP' || vt === 'OUTPATIENT') {
      opSum += cost;
      opCount++;
    } else {
      ipSum += cost;
      ipCount++;
      let stay = r.hospitalizationDays ?? r.hospitalization_days;
      stay = stay != null ? Number(stay) : null;
      if ((stay === null || isNaN(stay) || stay <= 0) && (r.visitDate || r.admissionDate) && r.dischargeDate) {
        const diff = (new Date(r.dischargeDate) - new Date(r.visitDate || r.admissionDate)) / (1000 * 60 * 60 * 24);
        if (diff >= 0 && Number.isFinite(diff)) stay = Math.max(1, Math.round(diff));
      }
      if (stay !== null && !isNaN(stay) && stay > 0) {
        ipDaysSum += stay;
        ipDaysCount++;
      }
    }

    let nyhaKey = null;
    if (isYesFlag(r.nyha_class_4)) nyhaKey = 'NYHA IV';
    else if (isYesFlag(r.nyha_class_3)) nyhaKey = 'NYHA III';
    else if (isYesFlag(r.nyha_class_2)) nyhaKey = 'NYHA II';
    else if (isYesFlag(r.nyha_class_1)) nyhaKey = 'NYHA I';
    else if (r.functionalStatus || r.nyhaClass || r.nyha_class) {
      const nc = String(r.functionalStatus || r.nyhaClass || r.nyha_class).toUpperCase();
      if (nc.includes('IV') || nc.includes('4')) nyhaKey = 'NYHA IV';
      else if (nc.includes('III') || nc.includes('3')) nyhaKey = 'NYHA III';
      else if (nc.includes('II') || nc.includes('2')) nyhaKey = 'NYHA II';
      else if (nc.includes('I') || nc.includes('1')) nyhaKey = 'NYHA I';
    }
    if (nyhaKey && nyhaMap[nyhaKey]) {
      const nB = nyhaMap[nyhaKey];
      nB.sum += cost;
      nB.count++;
      const ef = r.efPercent ?? r.ef_percent;
      const isHfref = isYesFlag(r.hfref) || r.hfType === 'HFrEF' || (ef != null && Number(ef) < 40);
      const isHfpef = !isHfref && (isYesFlag(r.hfpef) || r.hfType === 'HFpEF' || (ef != null && Number(ef) >= 50));
      if (isHfref) {
        nB.hfrefSum += cost;
        nB.hfrefCount++;
      } else if (isHfpef) {
        nB.hfpefSum += cost;
        nB.hfpefCount++;
      }
    }

    const devCat = r.deviceCategory || 'Medical Therapy Only';
    if (deviceBuckets[devCat]) {
      deviceBuckets[devCat].sum += cost;
      deviceBuckets[devCat].count++;
      if (devCat !== 'Medical Therapy Only') {
        anyDeviceSum += cost;
        anyDeviceCount++;
      }
    }

    if (r.hasMace) {
      deviceBuckets['MACE Complicated Stay'].sum += cost;
      deviceBuckets['MACE Complicated Stay'].count++;
    } else {
      nonMaceSum += cost;
      nonMaceCount++;
    }

    let gKey = String(r.adherenceBracket || '').trim();
    if (!gdmtMap[gKey] && gKey) {
      const pct = parseFloat(gKey);
      if (Number.isFinite(pct)) {
        const nearest = [0, 25, 50, 75, 100].reduce((a, b) => Math.abs(b - pct) < Math.abs(a - pct) ? b : a, 0);
        gKey = `${nearest.toFixed(1)}%`;
      }
    }
    if (gdmtMap[gKey]) {
      gdmtMap[gKey].sum += cost;
      gdmtMap[gKey].count++;
    }
  });

  const compTotal = (drugsSum + bedsSum + labsSum + pkgSum + otherSum) || 1;
  return {
    summary: {
      billedCount,
      totalSpend,
      avgCost,
      ipCount,
      ipAvgCost: ipCount > 0 ? Math.round(ipSum / ipCount) : 0,
      ipAvgStayDays: ipDaysCount > 0 ? Number((ipDaysSum / ipDaysCount).toFixed(1)) : 0,
      opCount,
      opAvgCost: opCount > 0 ? Math.round(opSum / opCount) : 0
    },
    costBreakdown: [
      { name: 'Drugs & Disposables', amount: drugsSum, percent: Number(((drugsSum / compTotal) * 100).toFixed(1)), color: '#2563eb' },
      { name: 'Bed Charges', amount: bedsSum, percent: Number(((bedsSum / compTotal) * 100).toFixed(1)), color: '#0d9488' },
      { name: 'Labs & Non-Invasive Echo', amount: labsSum, percent: Number(((labsSum / compTotal) * 100).toFixed(1)), color: '#7c3aed' },
      { name: 'Packages / Device Prep', amount: pkgSum, percent: Number(((pkgSum / compTotal) * 100).toFixed(1)), color: '#d97706' },
      { name: 'Consults / Radiology / Misc', amount: otherSum, percent: Number(((otherSum / compTotal) * 100).toFixed(1)), color: '#64748b' }
    ],
    costByNyhaAndPhenotype: Object.entries(nyhaMap).map(([tier, b]) => ({
      tier,
      count: b.count,
      avgCost: b.count > 0 ? Math.round(b.sum / b.count) : 0,
      hfrefAvgCost: b.hfrefCount > 0 ? Math.round(b.hfrefSum / b.hfrefCount) : 0,
      hfrefCount: b.hfrefCount,
      hfpefAvgCost: b.hfpefCount > 0 ? Math.round(b.hfpefSum / b.hfpefCount) : 0,
      hfpefCount: b.hfpefCount,
      totalCost: b.sum
    })),
    costByDeviceAndMace: {
      bars: Object.entries(deviceBuckets).map(([category, b]) => ({
        category,
        avgCost: b.count > 0 ? Math.round(b.sum / b.count) : 0,
        count: b.count,
        totalCost: b.sum,
        color: b.color
      })),
      deviceCohortAvg: anyDeviceCount > 0 ? Math.round(anyDeviceSum / anyDeviceCount) : 0,
      deviceCohortCount: anyDeviceCount,
      nonDeviceAvg: deviceBuckets['Medical Therapy Only'].count > 0
        ? Math.round(deviceBuckets['Medical Therapy Only'].sum / deviceBuckets['Medical Therapy Only'].count)
        : 0,
      nonDeviceCount: deviceBuckets['Medical Therapy Only'].count,
      maceAvgCost: deviceBuckets['MACE Complicated Stay'].count > 0
        ? Math.round(deviceBuckets['MACE Complicated Stay'].sum / deviceBuckets['MACE Complicated Stay'].count)
        : 0,
      maceMultiplier: (nonMaceCount > 0 && deviceBuckets['MACE Complicated Stay'].count > 0 && (nonMaceSum / nonMaceCount) > 0)
        ? Number(((deviceBuckets['MACE Complicated Stay'].sum / deviceBuckets['MACE Complicated Stay'].count) / (nonMaceSum / nonMaceCount)).toFixed(1))
        : 0
    },
    costByGdmtAdherence: gdmtBrackets.map(b => {
      const item = gdmtMap[b.bracket];
      return {
        bracket: b.bracket,
        avgCost: item.count > 0 ? Math.round(item.sum / item.count) : 0,
        count: item.count,
        totalCost: item.sum,
        color: b.color
      };
    }),
    monthlyCostTrend: (monthlyTrends || []).map(m => ({ month: m.month, CostHF: m.CostHF ?? null }))
  };
}
