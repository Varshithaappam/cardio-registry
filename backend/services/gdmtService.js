const db = require('../config/db');

/**
 * Pure deterministic function to evaluate GDMT adherence and deviations
 * for a single PatientRecord across the 4 guideline-directed pillars:
 *   1. Beta Blocker
 *   2. RAASi (ACE Inhibitor / ARB / ARNI)
 *   3. MRA (Mineralocorticoid Receptor Antagonist)
 *   4. SGLT2 Inhibitor
 */
function processPatientAdherence(patient) {
  const comorbStr = (patient.comorbidities || []).join(' ').toLowerCase();
  const hasRenalFlag = Boolean(
    (patient.creatinine !== null && patient.creatinine !== undefined && Number(patient.creatinine) > 2.5) ||
    patient.renalFailure ||
    comorbStr.includes('renal') ||
    comorbStr.includes('ckd') ||
    /renal|ckd/i.test(patient.presentDiagnosis || '') ||
    /renal|ckd/i.test(patient.admissionReason || '') ||
    /renal|ckd/i.test(patient.otherAdmissionReason || '') ||
    /renal|ckd/i.test(patient.previousDiagnosis || '')
  );
  const contraRenal = hasRenalFlag ? 1 : 0;

  const rxBb = Number(patient.betaBlocker) ? 1 : 0;
  const ciBb = Number(patient.contraBetaBlocker) ? 1 : 0;

  const rxAce = Number(patient.aceInhibitor) ? 1 : 0;
  const rxArb = Number(patient.arb) ? 1 : 0;
  const rxArni = Number(patient.arni) ? 1 : 0;
  const ciAce = (Number(patient.contraAceInhibitor) || contraRenal) ? 1 : 0;
  const ciArb = (Number(patient.contraArb) || contraRenal) ? 1 : 0;
  const ciArni = (Number(patient.contraArni) || contraRenal) ? 1 : 0;

  const rxRaasi = (rxAce || rxArb || rxArni) ? 1 : 0;
  // For composite RAASi CI: if any RAASi agent was given, flag CI only if a given agent had a CI;
  // if withheld, count CI only if all three RAASi sub-classes were contraindicated.
  const ciRaasi = (
    (rxAce && ciAce) ||
    (rxArb && ciArb) ||
    (rxArni && ciArni) ||
    (!rxRaasi && ciAce && ciArb && ciArni)
  ) ? 1 : 0;

  const rxMra = Number(patient.mra) ? 1 : 0;
  const ciMra = (Number(patient.contraMra) || contraRenal) ? 1 : 0;

  const rxSglt2 = Number(patient.sglt2Inhibitor) ? 1 : 0;
  const ciSglt2 = Number(patient.contraSglt2Inhibitor) ? 1 : 0;

  const pillars = [
    { key: 'betaBlocker', name: 'Beta Blocker', agents: 'Bisoprolol, Metoprolol succinate, Carvedilol', prescribed: rxBb, contraindication: ciBb },
    { key: 'raasi', name: 'RAASi (ACEi / ARB / ARNI)', agents: 'Ramipril, Enalapril, Telmisartan, Losartan, Sacubitril/Valsartan', prescribed: rxRaasi, contraindication: ciRaasi },
    { key: 'mra', name: 'MRA', agents: 'Spironolactone, Eplerenone', prescribed: rxMra, contraindication: ciMra },
    { key: 'sglt2Inhibitor', name: 'SGLT2 Inhibitor', agents: 'Dapagliflozin, Empagliflozin', prescribed: rxSglt2, contraindication: ciSglt2 }
  ];

  let deviationsCount = 0;
  const pillarEvaluations = {};

  pillars.forEach(p => {
    let status = '';
    let isDeviation = false;
    let justification = '';

    if (p.prescribed === 1 && p.contraindication === 1) {
      status = 'Given with Contraindication';
      isDeviation = true;
      justification = `Prescribed despite active clinical contraindication/intolerance flag for ${p.name}.`;
    } else if (p.prescribed === 0 && p.contraindication === 0) {
      status = 'Withheld without Contraindication';
      isDeviation = true;
      justification = `Pillar omitted without documented clinical barrier or physiological contraindication.`;
    } else if (p.prescribed === 1 && p.contraindication === 0) {
      status = 'Appropriate Care (Prescribed)';
      isDeviation = false;
      justification = `Prescribed concordant with class I guideline recommendations.`;
    } else {
      status = 'Appropriate Care (Withheld with CI)';
      isDeviation = false;
      justification = `Withheld appropriately due to documented contraindication or safety threshold.`;
    }

    if (isDeviation) deviationsCount++;

    pillarEvaluations[p.key] = {
      name: p.name,
      agents: p.agents,
      prescribed: p.prescribed,
      contraindication: p.contraindication,
      status,
      isDeviation,
      justification
    };
  });

  const appropriateCareCount = 4 - deviationsCount;
  const adherencePercent = Math.round((appropriateCareCount / 4) * 1000) / 10; // e.g. 100.0, 75.0, 50.0, 25.0, 0.0

  // Determine 4-pillar adherence bracket
  let bracket = '0.0%';
  if (deviationsCount === 0) bracket = '100.0%';
  else if (deviationsCount === 1) bracket = '75.0%';
  else if (deviationsCount === 2) bracket = '50.0%';
  else if (deviationsCount === 3) bracket = '25.0%';
  else bracket = '0.0%';

  const prescribedCount = pillars.reduce((acc, p) => acc + p.prescribed, 0);

  return {
    ...patient,
    deviationsCount,
    appropriateCareCount,
    adherencePercent,
    adherenceBracket: bracket,
    prescribedDrugsCount: prescribedCount,
    pillarEvaluations
  };
}

function extractHfFinancialFields(row) {
  const isYes = (v) => v === 'Yes' || v === '1' || v === 1 || v === true;
  let deviceCategory = 'Medical Therapy Only';
  if (isYes(row.current_crt_d) || isYes(row.current_crt_p)) deviceCategory = 'CRT-P / CRT-D';
  else if (isYes(row.current_icd_dc) || isYes(row.current_icd_sc)) deviceCategory = 'ICD (Single/Dual)';
  else if (isYes(row.current_dual_chamber_pacemaker) || isYes(row.current_single_chamber_pacemaker)) deviceCategory = 'Pacemaker (Single/Dual)';

  const hasMace = isYes(row.mace_hospitalization) || isYes(row.mace_stroke) || isYes(row.mace_major_bleed) ||
    isYes(row.mace_severe_arrhythmia) || isYes(row.mace_major_procedure) || isYes(row.mace_death);

  return {
    visitType: row.visit_type || null,
    visit_type: row.visit_type || null,
    hospitalizationDays: row.hospitalization_days != null ? Number(row.hospitalization_days) : null,
    hospitalization_days: row.hospitalization_days != null ? Number(row.hospitalization_days) : null,
    hfref: row.hfref || null,
    hfpef: row.hfpef || null,
    nyha_class_1: row.nyha_class_1 || null,
    nyha_class_2: row.nyha_class_2 || null,
    nyha_class_3: row.nyha_class_3 || null,
    nyha_class_4: row.nyha_class_4 || null,
    deviceCategory,
    hasMace,
    bed_charges: row.bed_charges ?? null,
    drugs_disposables_cost: row.drugs_disposables_cost ?? null,
    package_cost: row.package_cost ?? null,
    laboratory_cost: row.laboratory_cost ?? null,
    non_invasive_lab_cost: row.non_invasive_lab_cost ?? null,
    consultation_cost: row.consultation_cost ?? null,
    radiology_cost: row.radiology_cost ?? null,
    miscellaneous_cost: row.miscellaneous_cost ?? null,
    total_cost: row.total_cost ?? null,
    totalCost: row.total_cost ?? null
  };
}

/**
 * Maps live MSSQL row to PatientRecord contract with deterministic clinical derivation
 */
function mapDbRowToPatient(row) {
  const uhid = String(row.uhid || row.mr_no || `UHID-${String(row.reg_patient_id).padStart(5, '0')}`).trim();
  const ipNo = String(row.ip_no || row.hf_registry_no || `IP-${row.hf_id}`).trim();
  const name = String(row.patient_name || `Patient ${uhid}`).trim();

  // Age calculation from date_of_birth (never fabricate synthetic age)
  let age = null;
  if (row.date_of_birth) {
    const dob = new Date(row.date_of_birth);
    if (!isNaN(dob.getTime())) {
      const ref = row.visit_date || row.assessment_date || row.created_at;
      const refDate = ref && !isNaN(new Date(ref).getTime()) ? new Date(ref) : new Date();
      let calculatedAge = refDate.getFullYear() - dob.getFullYear();
      const mDiff = refDate.getMonth() - dob.getMonth();
      if (mDiff < 0 || (mDiff === 0 && refDate.getDate() < dob.getDate())) {
        calculatedAge -= 1;
      }
      if (calculatedAge > 0 && calculatedAge < 115) {
        age = calculatedAge;
      }
    }
  }

  const rawGender = String(row.gender || '').trim().toLowerCase();
  const gender = rawGender === 'female' || rawGender === 'f'
    ? 'Female'
    : (rawGender === 'male' || rawGender === 'm' ? 'Male' : (rawGender === 'other' ? 'Other' : 'Unknown'));

  // Phenotype calculation: directly from hfref and hfpef columns in hf_final_clinical_assessment
  let rawEf = row.echo_ef !== null && row.echo_ef !== undefined && row.echo_ef !== '' ? Number(row.echo_ef) : null;
  const isHFrEFRaw = String(row.hfref || '').trim().toLowerCase() === 'yes';
  const isHFpEFRaw = String(row.hfpef || '').trim().toLowerCase() === 'yes';
  let hfType = 'Unspecified';
  if (isHFrEFRaw) {
    hfType = 'HFrEF';
  } else if (isHFpEFRaw) {
    hfType = 'HFpEF';
  }
  const ef = rawEf !== null && !isNaN(rawEf) ? rawEf : null;

  // Functional Status (NYHA Class): directly from nyha_class_1..4 columns in hf_final_clinical_assessment
  let functionalStatus = 'Unspecified';
  if (String(row.nyha_class_4).toLowerCase() === 'yes') functionalStatus = 'NYHA class IV';
  else if (String(row.nyha_class_3).toLowerCase() === 'yes') functionalStatus = 'NYHA class III';
  else if (String(row.nyha_class_2).toLowerCase() === 'yes') functionalStatus = 'NYHA class II';
  else if (String(row.nyha_class_1).toLowerCase() === 'yes') functionalStatus = 'NYHA class I';

  // In-Hospital Mortality & Location
  const death = String(row.mace_death).toLowerCase() === 'yes' || !!row.death_date;
  const deathHome = String(row.death_home).toLowerCase() === 'yes';
  const deathHospital = String(row.death_hospital).toLowerCase() === 'yes';
  const deathLocation = deathHome ? 'Home' : (deathHospital ? 'Hospital' : null);

  // Comorbidities compilation (strictly from hf_final_clinical_assessment & patient_demographics)
  const comorbidities = [];
  const hasDM = String(row.diabetes_mellitus).toLowerCase() === 'yes' || String(row.p_dm).toLowerCase() === 'yes';
  const hasHTN = String(row.fa_htn).toLowerCase() === 'yes' || String(row.p_htn).toLowerCase() === 'yes';
  const hasRF = String(row.fa_rf).toLowerCase() === 'yes' || String(row.p_rf).toLowerCase() === 'yes';
  const hasCAD = String(row.cad).toLowerCase() === 'yes';
  const hasSmoking = String(row.fa_smoking).toLowerCase() === 'yes' || String(row.p_smoking).toLowerCase() === 'yes';
  const hasCopd = String(row.fa_copd).toLowerCase() === 'yes';
  const hasCva = String(row.fa_cva).toLowerCase() === 'yes' || String(row.history_stroke).toLowerCase() === 'yes';

  if (hasDM) comorbidities.push('Diabetes mellitus');
  if (hasHTN) comorbidities.push('Hypertension');
  if (hasRF) comorbidities.push('Renal failure / CKD');
  if (hasCAD) comorbidities.push('Coronary Artery Disease (CAD)');
  if (String(row.atrial_fibrillation).toLowerCase() === 'yes') comorbidities.push('Atrial Fibrillation');
  if (String(row.anaemia).toLowerCase() === 'yes') comorbidities.push('Anaemia');
  if (row.present_diagnosis && row.present_diagnosis.trim().length > 1) {
    comorbidities.push(row.present_diagnosis.trim());
  }

  // Vitals & Labs (null when undocumented — no synthetic clinical values)
  const sbp = (row.systolic_bp_sitting !== null && row.systolic_bp_sitting !== undefined && row.systolic_bp_sitting !== '' && !isNaN(Number(row.systolic_bp_sitting))) ? Number(row.systolic_bp_sitting) : null;
  const dbp = (row.diastolic_bp_sitting !== null && row.diastolic_bp_sitting !== undefined && row.diastolic_bp_sitting !== '' && !isNaN(Number(row.diastolic_bp_sitting))) ? Number(row.diastolic_bp_sitting) : null;
  const hr = (row.heart_rate !== null && row.heart_rate !== undefined && row.heart_rate !== '' && !isNaN(Number(row.heart_rate))) ? Number(row.heart_rate) : null;

  // Potassium & Creatinine
  let k = (row.potassium_result !== null && row.potassium_result !== undefined && row.potassium_result !== '' && !isNaN(Number(row.potassium_result))) ? Number(row.potassium_result) : null;
  let creat = (row.creatinine_result !== null && row.creatinine_result !== undefined && row.creatinine_result !== '' && !isNaN(Number(row.creatinine_result))) ? Number(row.creatinine_result) : null;
  let hb = (row.hb_result !== null && row.hb_result !== undefined && row.hb_result !== '' && !isNaN(Number(row.hb_result))) ? Number(row.hb_result) : null;

  // 6 GDMT Pillars Prescribed Evaluation from Database tables
  const bbPrescribed = (
    String(row.carvedilol).toLowerCase() === 'yes' ||
    String(row.bisoprolol).toLowerCase() === 'yes' ||
    String(row.metoprolol_succinate).toLowerCase() === 'yes' ||
    String(row.nebivolol).toLowerCase() === 'yes' ||
    String(row.beta_blocker_other).toLowerCase() === 'yes'
  ) ? 1 : 0;

  const acePrescribed = (
    String(row.enalapril).toLowerCase() === 'yes' ||
    String(row.ramipril).toLowerCase() === 'yes' ||
    String(row.lisinopril).toLowerCase() === 'yes' ||
    String(row.perindopril).toLowerCase() === 'yes' ||
    String(row.ace_other).toLowerCase() === 'yes'
  ) ? 1 : 0;

  const arbOtherNameLower = String(row.arb_other_name || '').toLowerCase();
  const isArniInArbOther = /sacubitril|entresto|cidmus|vymada|arney|sacurise/.test(arbOtherNameLower);
  const arbPrescribed = (
    String(row.valsartan).toLowerCase() === 'yes' ||
    String(row.losartan).toLowerCase() === 'yes' ||
    String(row.telmisartan).toLowerCase() === 'yes' ||
    String(row.olmesartan).toLowerCase() === 'yes' ||
    (String(row.arb_other).toLowerCase() === 'yes' && !isArniInArbOther)
  ) ? 1 : 0;

  const mraPrescribed = (
    String(row.spironolactone).toLowerCase() === 'yes' ||
    String(row.eplerenone).toLowerCase() === 'yes'
  ) ? 1 : 0;

  // ARNI and SGLT2 inhibitor prescription mapping (strictly matches Export Sheet & Registry definition)
  const otherMedsText = [
    row.arb_other_name,
    row.other_medication_1_name,
    row.other_medication_2_name,
    row.other_medication_3_name,
    row.other_medication_4_name
  ].filter(Boolean).join(' ').toLowerCase();

  const arniPrescribed = (
    otherMedsText.includes('sacubitril') ||
    otherMedsText.includes('entresto') ||
    otherMedsText.includes('cidmus') ||
    otherMedsText.includes('vymada') ||
    otherMedsText.includes('arney') ||
    otherMedsText.includes('sacurise')
  ) ? 1 : 0;

  const sglt2Prescribed = (
    otherMedsText.includes('dapa') ||
    otherMedsText.includes('forxiga') ||
    otherMedsText.includes('oxra') ||
    otherMedsText.includes('empagli') ||
    otherMedsText.includes('jardiance') ||
    otherMedsText.includes('cana') ||
    otherMedsText.includes('invokana')
  ) ? 1 : 0;

  // Clinical text (matching Export Sheet Column F)
  const reasonsForAdmissions = [];
  if (String(row.myocardial_ischemia).toLowerCase() === 'yes') reasonsForAdmissions.push('myocardial ischemia');
  if (String(row.atrial_fibrillation).toLowerCase() === 'yes') reasonsForAdmissions.push('atrial fibrillation');
  if (String(row.bradyarrhythmia).toLowerCase() === 'yes') reasonsForAdmissions.push('bradyarrhythmia');
  if (String(row.ventricular_tachycardia).toLowerCase() === 'yes') reasonsForAdmissions.push('ventricular tachycardia');
  if (String(row.uncontrolled_hypertension).toLowerCase() === 'yes') reasonsForAdmissions.push('uncontrolled hypertension');
  if (String(row.infection).toLowerCase() === 'yes') reasonsForAdmissions.push('infection');
  if (String(row.ha_rf || row.renal_failure).toLowerCase() === 'yes') reasonsForAdmissions.push('renal failure');
  if (String(row.anaemia).toLowerCase() === 'yes') reasonsForAdmissions.push('anaemia');
  if (String(row.medication_non_adherence).toLowerCase() === 'yes') reasonsForAdmissions.push('medication non adherence');
  if (String(row.excessive_salt_intake).toLowerCase() === 'yes') reasonsForAdmissions.push('excessive salt intake');
  if (String(row.excessive_water_ingestion).toLowerCase() === 'yes') reasonsForAdmissions.push('excessive water ingestion');
  if (String(row.progressive_worsening).toLowerCase() === 'yes') reasonsForAdmissions.push('progressive worsening');
  if (row.precipitating_other && String(row.precipitating_other).trim().length > 0) reasonsForAdmissions.push(String(row.precipitating_other).trim());

  const diagText = String(
    `${row.present_diagnosis || ''} ${reasonsForAdmissions.join(' ')} ${row.previous_diagnosis || ''} ${hasDM ? 'diabetes mellitus' : ''} ${hasHTN ? 'hypertension' : ''} ${hasRF ? 'renal failure ckd' : ''} ${hasCAD ? 'cad coronary artery disease' : ''}`
  ).toLowerCase();

  const medsText = String(
    `${row.other_medication_1_name || ''} ${row.other_medication_2_name || ''} ${row.other_medication_3_name || ''} ${row.other_medication_4_name || ''} ${row.beta_blocker_other_name || ''} ${row.ace_other_name || ''} ${row.arb_other_name || ''}`
  ).toLowerCase();

  // Vitals & Labs for CI evaluation
  const hrVal = (row.heart_rate !== null && row.heart_rate !== undefined && !isNaN(Number(row.heart_rate))) ? Number(row.heart_rate) : null;
  const sbpVal = (row.systolic_bp_sitting !== null && row.systolic_bp_sitting !== undefined && !isNaN(Number(row.systolic_bp_sitting))) ? Number(row.systolic_bp_sitting) : null;
  const kVal = (row.potassium_result !== null && row.potassium_result !== undefined && !isNaN(Number(row.potassium_result))) ? Number(row.potassium_result) : null;
  const creatVal = (row.creatinine_result !== null && row.creatinine_result !== undefined && !isNaN(Number(row.creatinine_result))) ? Number(row.creatinine_result) : null;

  // Exact 12 CI Flags matching Export Sheet
  const flagH = hrVal !== null && hrVal < 50;
  const flagI = sbpVal !== null && sbpVal < 90;
  const flagJ = sbpVal !== null && sbpVal < 100;
  const flagK = diagText.includes('shock') || medsText.includes('dobutamine') || medsText.includes('dobu') || medsText.includes('norad');
  const flagL = diagText.includes('asthma') || diagText.includes('copd') || diagText.includes('bronch');
  const flagM = (kVal !== null && kVal > 5.5) || diagText.includes('hyperkal');
  const flagN = (kVal !== null && kVal > 5.0) || diagText.includes('hyperkal');
  const flagO = (creatVal !== null && creatVal > 2.5) || diagText.includes('renal') || diagText.includes('ckd');
  const flagP = diagText.includes('av block') || diagText.includes('heart block') || diagText.includes('chb') || diagText.includes('sick sinus') || diagText.includes('brady');
  const flagQ = diagText.includes('dka') || diagText.includes('ketoacid');
  const flagR = diagText.includes('uti') || diagText.includes('urosepsis');
  const flagS = creatVal !== null && creatVal > 3.0;

  // 6 Contraindication flags (objective thresholds + form CI checkboxes)
  const isYesStr = (v) => ['yes', '1', 'true'].includes(String(v || '').trim().toLowerCase());
  const bbFormCi = [row.beta_not_used_bradycardia, row.beta_not_used_heart_blocks, row.beta_not_used_copd_asthma, row.beta_not_used_hypotension, row.beta_not_used_other].some(isYesStr);
  const aceFormCi = [row.ace_not_used_elevated_creatinine, row.ace_not_used_hyperkalemia, row.ace_not_used_cough, row.ace_not_used_hypotension, row.ace_not_used_other].some(isYesStr);
  const arbFormCi = [row.arb_not_used_elevated_creatinine, row.arb_not_used_hyperkalemia, row.arb_not_used_hypotension, row.arb_not_used_other].some(isYesStr);
  const mraFormCi = [row.aldosterone_not_used_hyperkalemia, row.aldosterone_not_used_hyponatremia, row.aldosterone_not_used_elevated_creatinine, row.aldosterone_not_used_other].some(isYesStr);

  const contraBB = (flagH || flagI || flagK || flagL || flagP || bbFormCi) ? 1 : 0;
  const contraAce = (flagI || flagM || flagO || aceFormCi) ? 1 : 0;
  const contraArb = (flagI || flagM || flagO || arbFormCi) ? 1 : 0;
  const contraArni = (flagJ || flagM || flagO || arbFormCi) ? 1 : 0;
  const contraMra = (flagN || flagO || mraFormCi) ? 1 : 0;
  const contraSglt2 = (flagQ || flagR || flagS) ? 1 : 0;

  // Active prescribed drugs list
  const activeDrugs = [];
  if (bbPrescribed) activeDrugs.push('Beta Blocker (Bisoprolol/Carvedilol)');
  if (acePrescribed) activeDrugs.push('ACEi (Ramipril/Enalapril)');
  if (arbPrescribed) activeDrugs.push('ARB (Telmisartan)');
  if (arniPrescribed) activeDrugs.push('ARNI (Sacubitril/Valsartan)');
  if (mraPrescribed) activeDrugs.push('MRA (Spironolactone/Eplerenone)');
  if (sglt2Prescribed) activeDrugs.push('SGLT2i (Dapagliflozin/Empagliflozin)');

  // Admission Date
  const rawDate = row.visit_date || row.assessment_date || row.created_at || new Date();
  const admissionDate = new Date(rawDate).toISOString().split('T')[0];

  return {
    hfId: row.hf_id,
    regPatientId: row.reg_patient_id,
    uhid,
    ipNo,
    name,
    age,
    gender,
    hfType,
    registry: 'Heart Failure (HF)',
    admissionDate,
    efPercent: ef,
    functionalStatus,
    comorbidities,
    consultantName: row.consultant_name || row.treating_cardiologist || null,
    hasHtn: hasHTN,
    hasDm: hasDM,
    hasCad: hasCAD,
    hasCkd: hasRF,
    hypertension: hasHTN,
    diabetes: hasDM,
    cad: hasCAD,
    smoking: hasSmoking,
    copd: hasCopd,
    cva: hasCva,
    renalFailure: hasRF,
    death,
    deathDate: row.death_date,
    deathHome,
    deathHospital,
    deathLocation,
    deathReason: row.death_reason || '',
    deathNote: row.death_note || '',
    dischargeDate: row.discharge_date,
    visitDate: row.visit_date,
    insuranceMode: row.insurance_mode || 'Direct',
    insurance_mode: row.insurance_mode || 'Direct',
    rawInsuranceMode: row.insurance_mode || null,
    paymentMode: row.insurance_mode || 'Direct',
    payment_mode: row.insurance_mode || 'Direct',
    ...extractHfFinancialFields(row),
    bloodPressureSitting: sbp !== null ? (dbp !== null ? `${sbp}/${dbp}` : String(sbp)) : null,
    systolicBp: sbp,
    heartRate: hr,
    potassium: k,
    creatinine: creat,
    hemoglobin: hb,
    bnp: row.bnp_result ? Number(row.bnp_result) : undefined,
    ntProBnp: row.nt_pro_bnp_result ? Number(row.nt_pro_bnp_result) : undefined,
    prescribedDrugsSummary: activeDrugs.join(', ') || 'No GDMT Recorded on Ingest',

    // 6 Drug Prescribed flags (1 or 0)
    betaBlocker: bbPrescribed,
    aceInhibitor: acePrescribed,
    arb: arbPrescribed,
    arni: arniPrescribed,
    mra: mraPrescribed,
    sglt2Inhibitor: sglt2Prescribed,

    // 6 Contraindication flags (1 or 0)
    contraBetaBlocker: contraBB,
    contraAceInhibitor: contraAce,
    contraArb: contraArb,
    contraArni: contraArni,
    contraMra: contraMra,
    contraSglt2Inhibitor: contraSglt2
  };
}

/**
 * Fetch patient records directly from MSSQL database.
 * Approach 3: Reads from materialized dbo.hf_gdmt_evaluation table with fallback.
 */
async function getPatientsCohort(options = {}) {
  try {
    // 1. Approach 3: Fast read from pre-evaluated dbo.hf_gdmt_evaluation (< 20ms)
    try {
      const matQuery = `
        SELECT 
          e.*,
          hr.hf_registry_no,
          p.mr_no,
          p.ip_no,
          p.phone_no,
          p.secondary_contact_phone,
          p.pincode,
          fa.death_reason,
          fa.death_note,
          fa.hypertension AS fa_hypertension,
          fa.diabetes_mellitus AS fa_diabetes,
          fa.smoking AS fa_smoking,
          fa.copd AS fa_copd,
          fa.cva AS fa_cva,
          p.hypertension AS p_hypertension,
          p.diabetes AS p_diabetes,
          p.smoking AS p_smoking,
          p.renal_failure AS p_renal_failure,
          ia.history_stroke,
          ha.visit_id,
          ha.visit_date,
          ha.discharge_date,
          ha.visit_type,
          ha.hospitalization_days,
          COALESCE(
            NULLIF(NULLIF(LTRIM(RTRIM(ha.insurance_mode)), ''), 'Unknown'),
            NULLIF(NULLIF(LTRIM(RTRIM(p.insurance_mode)), ''), 'Unknown')
          ) AS insurance_mode,
          ha.treating_cardiologist,
          COALESCE(NULLIF(LTRIM(RTRIM(ha.treating_cardiologist)), ''), 'Unassigned') AS consultant_name,
          ha.present_diagnosis,
          ha.admission_reason,
          ha.other_admission_reason,
          ha.renal_failure AS admin_renal_failure,
          fa.renal_failure AS clinical_renal_failure,
          fa.hfref, fa.hfpef, fa.nyha_class_1, fa.nyha_class_2, fa.nyha_class_3, fa.nyha_class_4,
          fa.mace_hospitalization, fa.mace_stroke, fa.mace_major_bleed, fa.mace_severe_arrhythmia, fa.mace_major_procedure, fa.mace_death,
          dt.current_device_none, dt.current_crt_p, dt.current_crt_d, dt.current_icd_sc, dt.current_icd_dc,
          dt.current_dual_chamber_pacemaker, dt.current_single_chamber_pacemaker, dt.current_device_other,
          ia.previous_diagnosis,
          ia.systolic_bp_sitting,
          ia.diastolic_bp_sitting,
          ia.heart_rate,
          lt.potassium_result,
          lt.creatinine_result,
          lt.hb_result,
          hh.bed_charges,
          hh.drugs_disposables_cost,
          hh.package_cost,
          hh.laboratory_cost,
          hh.non_invasive_lab_cost,
          hh.consultation_cost,
          hh.radiology_cost,
          hh.miscellaneous_cost,
          hh.total_cost
        FROM dbo.hf_gdmt_evaluation e
        LEFT JOIN dbo.hf_registry hr ON hr.hf_id = e.hf_id
        LEFT JOIN dbo.patient_demographics p ON p.reg_patient_id = e.reg_patient_id
        LEFT JOIN dbo.hf_final_clinical_assessment fa ON fa.hf_id = e.hf_id
        LEFT JOIN dbo.hf_administrative ha ON ha.hf_id = e.hf_id
        LEFT JOIN dbo.hf_initial_assessment ia ON ia.hf_id = e.hf_id
        LEFT JOIN dbo.hf_lab_tests lt ON lt.hf_id = e.hf_id
        LEFT JOIN dbo.hf_device_therapy dt ON dt.hf_id = e.hf_id
        LEFT JOIN dbo.hf_hospitalization hh ON hh.hf_id = e.hf_id
        WHERE e.is_deleted = 0
          AND (hr.is_deleted = 0 OR hr.is_deleted IS NULL)
          AND (hr.status IS NULL OR LOWER(hr.status) <> 'draft')
        ORDER BY e.hf_id ASC
      `;
      const matRes = await db.query(matQuery);
      if (matRes.recordset && matRes.recordset.length > 0) {
        return matRes.recordset.map(row => {
          const uhid = String(row.uhid || row.mr_no || `UHID-${String(row.reg_patient_id).padStart(5, '0')}`).trim();
          const ipNo = String(row.ip_no || '').trim();
          const visitId = String(row.visit_id || '').trim();
          const name = String(row.patient_name || `Patient ${uhid}`).trim();

          const creatVal = (row.creatinine_result !== null && row.creatinine_result !== undefined && !isNaN(Number(row.creatinine_result))) ? Number(row.creatinine_result) : null;
          const diagCombined = [
            row.present_diagnosis,
            row.admission_reason,
            row.other_admission_reason,
            row.previous_diagnosis
          ].filter(Boolean).join(' ').toLowerCase();

          const hasRenal = Boolean(
            (creatVal !== null && creatVal > 2.5) ||
            row.has_ckd === 1 ||
            String(row.admin_renal_failure || '').trim().toLowerCase() === 'yes' ||
            String(row.clinical_renal_failure || '').trim().toLowerCase() === 'yes' ||
            diagCombined.includes('renal') ||
            diagCombined.includes('ckd')
          );

          const hasHtn = Boolean(
            row.has_htn ||
            String(row.fa_hypertension || '').trim().toLowerCase() === 'yes' ||
            String(row.p_hypertension || '').trim().toLowerCase() === 'yes'
          );
          const hasDm = Boolean(
            row.has_dm ||
            String(row.fa_diabetes || '').trim().toLowerCase() === 'yes' ||
            String(row.p_diabetes || '').trim().toLowerCase() === 'yes'
          );
          const hasSmoking = Boolean(
            String(row.fa_smoking || '').trim().toLowerCase() === 'yes' ||
            String(row.p_smoking || '').trim().toLowerCase() === 'yes'
          );
          const hasCopd = Boolean(String(row.fa_copd || '').trim().toLowerCase() === 'yes');
          const hasCva = Boolean(
            String(row.fa_cva || '').trim().toLowerCase() === 'yes' ||
            String(row.history_stroke || '').trim().toLowerCase() === 'yes'
          );
          const hasRenalFull = Boolean(hasRenal);

          const comorbidities = [];
          if (hasDm) comorbidities.push('Diabetes mellitus');
          if (hasHtn) comorbidities.push('Hypertension');
          if (hasRenalFull) comorbidities.push('Renal failure / CKD');
          if (row.has_cad) comorbidities.push('Coronary Artery Disease (CAD)');
          if (hasSmoking) comorbidities.push('Smoking');
          if (hasCopd) comorbidities.push('COPD');
          if (hasCva) comorbidities.push('CVA / Stroke');

          const activeDrugs = [];
          if (row.rx_beta_blocker) activeDrugs.push('Beta Blocker (Bisoprolol/Carvedilol)');
          if (row.rx_ace_inhibitor) activeDrugs.push('ACEi (Ramipril/Enalapril)');
          if (row.rx_arb) activeDrugs.push('ARB (Telmisartan)');
          if (row.rx_arni) activeDrugs.push('ARNI (Sacubitril/Valsartan)');
          if (row.rx_mra) activeDrugs.push('MRA (Spironolactone/Eplerenone)');
          if (row.rx_sglt2_inhibitor) activeDrugs.push('SGLT2i (Dapagliflozin/Empagliflozin)');

          const rawDate = row.visit_date || row.last_evaluated_at || new Date();
          const admissionDate = new Date(rawDate).toISOString().split('T')[0];

          const parseBool = (val) => {
            if (Array.isArray(val)) return val.some(v => v === true || v === 1 || String(v).toLowerCase() === 'yes');
            return val === true || val === 1 || String(val).toLowerCase() === 'yes';
          };
          const parseDate = (val) => {
            if (Array.isArray(val)) return val.find(v => v !== null && v !== undefined) || null;
            return val || null;
          };

          const isDeathHome = parseBool(row.death_home);
          const isDeathHospital = parseBool(row.death_hospital);
          const deathDate = parseDate(row.death_date);
          const dischargeDate = parseDate(row.discharge_date);

          const sbpVal = (row.systolic_bp_sitting !== null && row.systolic_bp_sitting !== undefined && row.systolic_bp_sitting !== '' && !isNaN(Number(row.systolic_bp_sitting))) ? Number(row.systolic_bp_sitting) : null;
          const dbpVal = (row.diastolic_bp_sitting !== null && row.diastolic_bp_sitting !== undefined && row.diastolic_bp_sitting !== '' && !isNaN(Number(row.diastolic_bp_sitting))) ? Number(row.diastolic_bp_sitting) : null;
          const bpDisplay = sbpVal !== null ? (dbpVal !== null ? `${sbpVal}/${dbpVal}` : String(sbpVal)) : null;

          const patientObj = {
            hfId: row.hf_id,
            hfRegistryNo: row.hf_registry_no || `HF${String(row.hf_id).padStart(5, '0')}`,
            regPatientId: row.reg_patient_id,
            uhid,
            ipNo,
            visitId,
            name,
            age: row.age,
            gender: row.gender,
            hfType: row.hf_type,
            registry: 'Heart Failure (HF)',
            admissionDate,
            efPercent: row.ef_percent,
            functionalStatus: row.nyha_class,
            comorbidities: comorbidities,
            hasHtn,
            hasDm,
            hasCad: Boolean(row.has_cad),
            hasCkd: Boolean(row.has_ckd || hasRenalFull),
            hypertension: hasHtn,
            diabetes: hasDm,
            cad: Boolean(row.has_cad),
            smoking: hasSmoking,
            copd: hasCopd,
            cva: hasCva,
            death: row.is_death === 1 || isDeathHome || isDeathHospital,
            deathDate,
            deathHome: isDeathHome,
            deathHospital: isDeathHospital,
            deathLocation: isDeathHome ? 'Home' : (isDeathHospital ? 'Hospital' : null),
            deathReason: row.death_reason || '',
            deathNote: row.death_note || '',
            dischargeDate,
            visitDate: row.visit_date,
            bloodPressureSitting: bpDisplay,
            systolicBp: sbpVal,
            heartRate: (row.heart_rate !== null && row.heart_rate !== undefined && row.heart_rate !== '' && !isNaN(Number(row.heart_rate))) ? Number(row.heart_rate) : null,
            potassium: (row.potassium_result !== null && row.potassium_result !== undefined && row.potassium_result !== '' && !isNaN(Number(row.potassium_result))) ? Number(row.potassium_result) : null,
            creatinine: creatVal,
            hemoglobin: (row.hb_result !== null && row.hb_result !== undefined && row.hb_result !== '' && !isNaN(Number(row.hb_result))) ? Number(row.hb_result) : null,
            consultantName: row.consultant_name || row.treating_cardiologist || null,
            treatingCardiologist: row.treating_cardiologist || '',
            presentDiagnosis: row.present_diagnosis || '',
            admissionReason: row.admission_reason || '',
            phoneNo: row.phone_no || '',
            secondaryContactPhone: row.secondary_contact_phone || '',
            secondary_contact_phone: row.secondary_contact_phone || '',
            pincode: row.pincode || '',
            insuranceMode: row.insurance_mode || 'Direct',
            insurance_mode: row.insurance_mode || 'Direct',
            rawInsuranceMode: row.insurance_mode || null,
            paymentMode: row.insurance_mode || 'Direct',
            payment_mode: row.insurance_mode || 'Direct',
            ...extractHfFinancialFields(row),
            prescribedDrugsSummary: activeDrugs.join(', ') || 'No GDMT Recorded on Ingest',

            // 6 Drug Prescribed flags (1 or 0)
            betaBlocker: row.rx_beta_blocker,
            aceInhibitor: row.rx_ace_inhibitor,
            arb: row.rx_arb,
            arni: row.rx_arni,
            mra: row.rx_mra,
            sglt2Inhibitor: row.rx_sglt2_inhibitor,

            renalFailure: hasRenalFull,
            otherAdmissionReason: row.other_admission_reason || '',
            previousDiagnosis: row.previous_diagnosis || '',

            // 6 Contraindication flags (1 or 0) - aligned strictly with materialized evaluation
            contraBetaBlocker: row.ci_beta_blocker,
            contraAceInhibitor: row.ci_ace_inhibitor,
            contraArb: row.ci_arb,
            contraArni: row.ci_arni,
            contraMra: row.ci_mra,
            contraSglt2Inhibitor: row.ci_sglt2_inhibitor
          };

          return processPatientAdherence(patientObj);
        });
      }
    } catch (matErr) {
      console.warn('Materialized table read failed, falling back to legacy multi-table query:', matErr.message);
    }

    // 2. Fallback: On-the-fly legacy multi-table join
    const q = `
      SELECT 
        hr.hf_id,
        hr.reg_patient_id,
        hr.hf_registry_no,
        hr.created_at,
        p.uhid,
        p.mr_no,
        p.ip_no,
        p.patient_name,
        p.date_of_birth,
        p.gender,
        p.hypertension as p_htn,
        p.diabetes as p_dm,
        p.smoking as p_smoking,
        p.renal_failure as p_rf,
        ha.visit_date,
        ha.discharge_date,
        ha.assessment_date,
        ha.present_diagnosis,
        ha.myocardial_ischemia,
        ha.atrial_fibrillation,
        ha.bradyarrhythmia,
        ha.uncontrolled_hypertension,
        ha.infection,
        ha.renal_failure as ha_rf,
        ha.anaemia,
        ia.systolic_bp_sitting,
        ia.diastolic_bp_sitting,
        ia.heart_rate,
        ia.history_cabg,
        ia.history_past_mi,
        ia.history_ptca,
        ia.history_stroke,
        ci.echo_ef,
        ci.ecg_qwaves_yes,
        ci.rwmi_global,
        ci.rwmi_anterior,
        lt.potassium_result,
        lt.creatinine_result,
        lt.hb_result,
        lt.bnp_result,
        lt.nt_pro_bnp_result,
        fa.hfref,
        fa.hfpef,
        fa.nyha_class_1, fa.nyha_class_2, fa.nyha_class_3, fa.nyha_class_4,
        fa.cad, fa.renal_failure as fa_rf, fa.diabetes_mellitus, fa.hypertension as fa_htn,
        fa.smoking as fa_smoking, fa.copd as fa_copd, fa.cva as fa_cva,
        fa.mace_death, fa.death_date, fa.death_home, fa.death_hospital, fa.death_reason, fa.death_note,
        t1.carvedilol, t1.bisoprolol, t1.metoprolol_succinate, t1.nebivolol, t1.beta_blocker_other, t1.beta_blocker_other_name,
        t1.beta_not_used_bradycardia, t1.beta_not_used_heart_blocks, t1.beta_not_used_copd_asthma, t1.beta_not_used_hypotension, t1.beta_not_used_other,
        t1.enalapril, t1.ramipril, t1.lisinopril, t1.perindopril, t1.ace_other, t1.ace_other_name,
        t1.ace_not_used_elevated_creatinine, t1.ace_not_used_hyperkalemia, t1.ace_not_used_cough, t1.ace_not_used_hypotension, t1.ace_not_used_other,
        t1.valsartan, t1.losartan, t1.telmisartan, t1.olmesartan, t1.arb_other, t1.arb_other_name,
        t1.arb_not_used_elevated_creatinine, t1.arb_not_used_hyperkalemia, t1.arb_not_used_hypotension, t1.arb_not_used_other,
        t1.spironolactone, t1.eplerenone,
        t1.aldosterone_not_used_hyperkalemia, t1.aldosterone_not_used_hyponatremia, t1.aldosterone_not_used_elevated_creatinine, t1.aldosterone_not_used_other,
        t3.other_medication_1_name, t3.other_medication_2_name, t3.other_medication_3_name, t3.other_medication_4_name,
        COALESCE(
          NULLIF(NULLIF(LTRIM(RTRIM(ha.insurance_mode)), ''), 'Unknown'),
          NULLIF(NULLIF(LTRIM(RTRIM(p.insurance_mode)), ''), 'Unknown')
        ) AS insurance_mode, ha.visit_type, ha.hospitalization_days,
        dt.current_device_none, dt.current_crt_p, dt.current_crt_d, dt.current_icd_sc, dt.current_icd_dc,
        dt.current_dual_chamber_pacemaker, dt.current_single_chamber_pacemaker, dt.current_device_other,
        hh.bed_charges, hh.drugs_disposables_cost, hh.package_cost, hh.laboratory_cost,
        hh.non_invasive_lab_cost, hh.consultation_cost, hh.radiology_cost, hh.miscellaneous_cost, hh.total_cost
      FROM hf_registry hr
      LEFT JOIN patient_demographics p ON p.reg_patient_id = hr.reg_patient_id
      LEFT JOIN hf_administrative ha ON ha.hf_id = hr.hf_id
      LEFT JOIN hf_initial_assessment ia ON ia.hf_id = hr.hf_id
      LEFT JOIN hf_cardiac_investigations ci ON ci.hf_id = hr.hf_id
      LEFT JOIN hf_lab_tests lt ON lt.hf_id = hr.hf_id
      LEFT JOIN hf_final_clinical_assessment fa ON fa.hf_id = hr.hf_id
      LEFT JOIN hf_medical_therapy_part1 t1 ON t1.hf_id = hr.hf_id
      LEFT JOIN hf_medical_therapy_part3 t3 ON t3.hf_id = hr.hf_id
      LEFT JOIN dbo.hf_device_therapy dt ON dt.hf_id = hr.hf_id
      LEFT JOIN dbo.hf_hospitalization hh ON hh.hf_id = hr.hf_id
      WHERE (hr.is_deleted = 0 OR hr.is_deleted IS NULL)
        AND (hr.status IS NULL OR LOWER(hr.status) <> 'draft')
      ORDER BY hr.hf_id ASC
    `;
    const res = await db.query(q);
    const dbPatients = (res.recordset || []).map(row => mapDbRowToPatient(row));
    return dbPatients.map(processPatientAdherence);
  } catch (err) {
    console.error('Database query error in getPatientsCohort:', err.message);
    throw err;
  }
}

/**
 * Aggregates analytical KPIs dynamically from patient records.
 */
function calculateCohortAnalytics(patients) {
  const total = patients.length;
  if (total === 0) return null;

  // 1. Demographics (Gender & Age) derived strictly from unique patients (patient_demographics)
  const uniquePatientsMap = new Map();
  patients.forEach(p => {
    const key = p.regPatientId || p.uhid;
    if (key && !uniquePatientsMap.has(key)) {
      uniquePatientsMap.set(key, p);
    }
  });
  const uniquePatientsList = Array.from(uniquePatientsMap.values());
  const uniqueTotal = uniquePatientsList.length || total;

  let males = 0;
  let females = 0;
  let sumAge = 0;
  let agedCount = 0;
  let ageUnder50 = 0;
  let age50to60 = 0;
  let age61to70 = 0;
  let ageOver70 = 0;

  uniquePatientsList.forEach(p => {
    if (p.gender === 'Female') females++;
    else if (p.gender === 'Male') males++;

    if (typeof p.age === 'number' && !isNaN(p.age) && p.age > 0) {
      sumAge += p.age;
      agedCount++;
      if (p.age < 50) ageUnder50++;
      else if (p.age <= 60) age50to60++;
      else if (p.age <= 70) age61to70++;
      else ageOver70++;
    }
  });

  const meanAge = agedCount > 0 ? (sumAge / agedCount) : null;
  const varianceAge = agedCount > 0
    ? uniquePatientsList
      .filter(p => typeof p.age === 'number' && !isNaN(p.age) && p.age > 0)
      .reduce((acc, p) => acc + Math.pow(p.age - meanAge, 2), 0) / agedCount
    : 0;
  const sdAge = Math.sqrt(varianceAge);

  // 2. Admission-level clinical metrics (Phenotype, NYHA, GDMT)
  let sumEf = 0;
  let countEf = 0;
  let countHFrEF = 0;
  let countHFpEF = 0;
  let countUnspecifiedPhenotype = 0;
  let countNYHA1 = 0;
  let countNYHA2 = 0;
  let countNYHA3 = 0;
  let countNYHA4 = 0;
  let countUnspecifiedNYHA = 0;
  let countDeath = 0;
  let countDeathHospital = 0;
  let countDeathHome = 0;
  let countDeathWithin30Days = 0;

  let countDM = 0;
  let countHTN = 0;
  let countRenal = 0;
  let countCAD = 0;

  let sumAdherence = 0;
  let sumDrugsTaken = 0;
  let countQuadruple = 0;
  let countTriple = 0;
  let countDual = 0;
  let countMono = 0;
  let countZero = 0;
  let countPrimaryCI = 0;

  const adherenceBrackets = {
    '0.0%': 0,
    '25.0%': 0,
    '50.0%': 0,
    '75.0%': 0,
    '100.0%': 0
  };

  const drugKeys = ['betaBlocker', 'raasi', 'mra', 'sglt2Inhibitor'];
  const pillarStats = {
    betaBlocker: { name: 'Beta Blocker', agents: 'Bisoprolol, Metoprolol, Carvedilol', onDrug: 0, withCI: 0, givenWithCI: 0, withheldWithoutCI: 0, appropCare: 0, deviations: 0 },
    raasi: { name: 'RAASi (ACEi / ARB / ARNI)', agents: 'Ramipril, Enalapril, Telmisartan, Losartan, Sacubitril/Valsartan', onDrug: 0, withCI: 0, givenWithCI: 0, withheldWithoutCI: 0, appropCare: 0, deviations: 0 },
    mra: { name: 'MRA', agents: 'Spironolactone, Eplerenone', onDrug: 0, withCI: 0, givenWithCI: 0, withheldWithoutCI: 0, appropCare: 0, deviations: 0 },
    sglt2Inhibitor: { name: 'SGLT2 Inhibitor', agents: 'Dapagliflozin, Empagliflozin', onDrug: 0, withCI: 0, givenWithCI: 0, withheldWithoutCI: 0, appropCare: 0, deviations: 0 }
  };

  patients.forEach(p => {
    if (typeof p.efPercent === 'number' && !isNaN(p.efPercent)) {
      sumEf += p.efPercent;
      countEf++;
    }
    // Phenotype: strictly from hfref and hfpef
    if (p.hfType === 'HFrEF') countHFrEF++;
    else if (p.hfType === 'HFpEF') countHFpEF++;
    else countUnspecifiedPhenotype++;

    // NYHA: strictly from nyha_class_1..4
    const nyha = String(p.functionalStatus || '').toLowerCase();
    if (/\bclass\s*(iv|4)\b/.test(nyha)) countNYHA4++;
    else if (/\bclass\s*(iii|3)\b/.test(nyha)) countNYHA3++;
    else if (/\bclass\s*(ii|2)\b/.test(nyha)) countNYHA2++;
    else if (/\bclass\s*(i|1)\b/.test(nyha)) countNYHA1++;
    else countUnspecifiedNYHA++;

    if (p.death) {
      countDeath++;
      const isHosp = p.deathHospital || p.deathLocation === 'Hospital';
      const isHome = p.deathHome || p.deathLocation === 'Home';
      if (isHosp) {
        countDeathHospital++;
      } else if (isHome) {
        countDeathHome++;
      }

      if (p.deathDate && p.dischargeDate) {
        const diffDays = Math.round((new Date(p.deathDate).getTime() - new Date(p.dischargeDate).getTime()) / (1000 * 3600 * 24));
        if (diffDays >= 0 && diffDays <= 30) {
          countDeathWithin30Days++;
        }
      }
    }

    const comorbStr = (p.comorbidities || []).join(' ').toLowerCase();
    if (comorbStr.includes('diabet') || comorbStr.includes('dm')) countDM++;
    if (comorbStr.includes('hyperten') || comorbStr.includes('htn')) countHTN++;

    const hasRenal = Boolean(
      (p.creatinine !== null && p.creatinine !== undefined && Number(p.creatinine) > 2.5) ||
      p.renalFailure ||
      comorbStr.includes('renal') ||
      comorbStr.includes('ckd') ||
      /renal|ckd/i.test(p.presentDiagnosis || '') ||
      /renal|ckd/i.test(p.admissionReason || '') ||
      /renal|ckd/i.test(p.otherAdmissionReason || '') ||
      /renal|ckd/i.test(p.previousDiagnosis || '')
    );
    if (hasRenal) countRenal++;
    if (comorbStr.includes('cad') || comorbStr.includes('cabg') || comorbStr.includes('ischemic')) countCAD++;

    sumAdherence += p.adherencePercent;
    sumDrugsTaken += p.prescribedDrugsCount;

    if (p.prescribedDrugsCount >= 4) countQuadruple++;
    else if (p.prescribedDrugsCount === 3) countTriple++;
    else if (p.prescribedDrugsCount === 2) countDual++;
    else if (p.prescribedDrugsCount === 1) countMono++;
    else countZero++;

    if (p.creatinine !== null && p.creatinine !== undefined && Number(p.creatinine) > 2.5) countPrimaryCI++;

    if (adherenceBrackets[p.adherenceBracket] !== undefined) {
      adherenceBrackets[p.adherenceBracket]++;
    }

    drugKeys.forEach(k => {
      const evalStat = p.pillarEvaluations[k];
      const stats = pillarStats[k];
      if (evalStat.prescribed) stats.onDrug++;
      if (evalStat.contraindication) stats.withCI++;
      if (evalStat.status === 'Given with Contraindication') stats.givenWithCI++;
      else if (evalStat.status === 'Withheld without Contraindication') stats.withheldWithoutCI++;
      else stats.appropCare++;

      if (evalStat.isDeviation) stats.deviations++;
    });
  });

  const meanEf = countEf > 0 ? (sumEf / countEf) : null;

  const performanceMatrix = drugKeys.map(k => {
    const s = pillarStats[k];
    const devRate = Math.round((s.deviations / total) * 1000) / 10;
    const appropRate = Math.round((100 - devRate) * 10) / 10;
    return {
      pillarKey: k,
      drugName: s.name,
      agents: s.agents,
      prescribedCount: s.onDrug,
      prescribedRate: Math.round((s.onDrug / total) * 1000) / 10,
      contraindicatedCount: s.withCI,
      contraindicatedRate: Math.round((s.withCI / total) * 1000) / 10,
      givenWithContraindication: s.givenWithCI,
      withheldWithoutContraindication: s.withheldWithoutCI,
      totalDeviations: s.deviations,
      deviationRate: devRate,
      appropriatenessScore: appropRate
    };
  });

  return {
    cohortSize: total,
    kpi: {
      totalHfRecords: total,
      uniquePatients: uniqueTotal,
      totalPatients: total,
      males,
      females,
      malePercent: Math.round((males / uniqueTotal) * 1000) / 10,
      femalePercent: Math.round((females / uniqueTotal) * 1000) / 10,
      meanAge: meanAge !== null ? Math.round(meanAge * 10) / 10 : null,
      sdAge: meanAge !== null ? Math.round(sdAge * 10) / 10 : null,
      meanEf: meanEf !== null ? Math.round(meanEf * 10) / 10 : null,
      hfrEFCount: countHFrEF,
      hfrEFPercent: total > 0 ? Math.round((countHFrEF / total) * 1000) / 10 : 0,
      hfpEFCount: countHFpEF,
      hfpEFPercent: total > 0 ? Math.round((countHFpEF / total) * 1000) / 10 : 0,
      unspecifiedPhenotypeCount: countUnspecifiedPhenotype,
      unspecifiedPhenotypePercent: total > 0 ? Math.round((countUnspecifiedPhenotype / total) * 1000) / 10 : 0,
      nyha1Count: countNYHA1,
      nyha1Percent: total > 0 ? Math.round((countNYHA1 / total) * 1000) / 10 : 0,
      nyha2Count: countNYHA2,
      nyha2Percent: total > 0 ? Math.round((countNYHA2 / total) * 1000) / 10 : 0,
      nyha3Count: countNYHA3,
      nyha3Percent: total > 0 ? Math.round((countNYHA3 / total) * 1000) / 10 : 0,
      nyha4Count: countNYHA4,
      nyha4Percent: total > 0 ? Math.round((countNYHA4 / total) * 1000) / 10 : 0,
      unspecifiedNyhaCount: countUnspecifiedNYHA,
      unspecifiedNyhaPercent: total > 0 ? Math.round((countUnspecifiedNYHA / total) * 1000) / 10 : 0,
      severeNyhaCount: countNYHA3 + countNYHA4,
      severeNyhaPercent: total > 0 ? Math.round(((countNYHA3 + countNYHA4) / total) * 1000) / 10 : 0,
      deathsRecorded: countDeath,
      mortalityPercent: total > 0 ? Math.round((countDeath / total) * 1000) / 10 : 0,
      deathsHospital: countDeathHospital,
      deathsHospitalPercent: countDeath > 0 ? Math.round((countDeathHospital / countDeath) * 1000) / 10 : 0,
      deathsHome: countDeathHome,
      deathsHomePercent: countDeath > 0 ? Math.round((countDeathHome / countDeath) * 1000) / 10 : 0,
      deathsWithin30Days: countDeathWithin30Days,
      deathsWithin30DaysPercent: countDeath > 0 ? Math.round((countDeathWithin30Days / countDeath) * 1000) / 10 : 0,
      meanGdmtDrugs: Math.round((sumDrugsTaken / total) * 100) / 100,
      meanAdherencePercent: Math.round((sumAdherence / total) * 10) / 10,
      quadrupleTherapyCount: countQuadruple,
      quadrupleTherapyPercent: Math.round((countQuadruple / total) * 1000) / 10,
      tripleTherapyCount: countTriple,
      tripleTherapyPercent: Math.round((countTriple / total) * 1000) / 10,
      dualTherapyCount: countDual,
      dualTherapyPercent: Math.round((countDual / total) * 1000) / 10,
      monoTherapyCount: countMono,
      monoTherapyPercent: Math.round((countMono / total) * 1000) / 10,
      zeroDrugsCount: countZero,
      zeroDrugsPercent: Math.round((countZero / total) * 1000) / 10,
      primaryCiCount: countPrimaryCI,
      primaryCiPercent: Math.round((countPrimaryCI / total) * 1000) / 10,
      diabetesCount: countDM,
      diabetesPercent: Math.round((countDM / total) * 1000) / 10,
      hypertensionCount: countHTN,
      hypertensionPercent: Math.round((countHTN / total) * 1000) / 10,
      renalFailureCount: countRenal,
      renalFailurePercent: Math.round((countRenal / total) * 1000) / 10,
      cadCount: countCAD,
      cadPercent: Math.round((countCAD / total) * 1000) / 10
    },
    mortalityAnalytics: {
      totalDeaths: countDeath,
      mortalityRate: total > 0 ? Math.round((countDeath / total) * 1000) / 10 : 0,
      inHospital: countDeathHospital,
      inHospitalPercent: countDeath > 0 ? Math.round((countDeathHospital / countDeath) * 1000) / 10 : 0,
      atHome: countDeathHome,
      atHomePercent: countDeath > 0 ? Math.round((countDeathHome / countDeath) * 1000) / 10 : 0,
      within30Days: countDeathWithin30Days,
      within30DaysPercent: countDeath > 0 ? Math.round((countDeathWithin30Days / countDeath) * 1000) / 10 : 0,
      beyond30Days: Math.max(0, countDeath - countDeathWithin30Days),
      beyond30DaysPercent: countDeath > 0 ? Math.round((Math.max(0, countDeath - countDeathWithin30Days) / countDeath) * 1000) / 10 : 0,
      chartData: [
        { name: 'Total Deaths', count: countDeath, rate: total > 0 ? Math.round((countDeath / total) * 1000) / 10 : 0, fill: '#e11d48', desc: 'All Recorded Deaths in Registry' },
        { name: 'In Hospital', count: countDeathHospital, rate: countDeath > 0 ? Math.round((countDeathHospital / countDeath) * 1000) / 10 : 0, fill: '#f59e0b', desc: 'In-Hospital Mortality' },
        { name: 'At Home', count: countDeathHome, rate: countDeath > 0 ? Math.round((countDeathHome / countDeath) * 1000) / 10 : 0, fill: '#8b5cf6', desc: 'Out-of-Hospital / Home Mortality' },
        { name: '≤30 Days Post-Discharge', count: countDeathWithin30Days, rate: countDeath > 0 ? Math.round((countDeathWithin30Days / countDeath) * 1000) / 10 : 0, fill: '#ef4444', desc: 'Mortality within 30 Days of Discharge' }
      ]
    },
    ageDistribution: [
      { bracket: '<50 yrs', count: ageUnder50, percent: agedCount > 0 ? Math.round((ageUnder50 / agedCount) * 1000) / 10 : 0 },
      { bracket: '50-60 yrs', count: age50to60, percent: agedCount > 0 ? Math.round((age50to60 / agedCount) * 1000) / 10 : 0 },
      { bracket: '61-70 yrs', count: age61to70, percent: agedCount > 0 ? Math.round((age61to70 / agedCount) * 1000) / 10 : 0 },
      { bracket: '>70 yrs', count: ageOver70, percent: agedCount > 0 ? Math.round((ageOver70 / agedCount) * 1000) / 10 : 0 }
    ],
    adherenceDistribution: Object.entries(adherenceBrackets).map(([bracket, count]) => {
      const devMap = { '0.0%': 4, '25.0%': 3, '50.0%': 2, '75.0%': 1, '100.0%': 0 };
      return {
        bracket,
        deviations: devMap[bracket] !== undefined ? devMap[bracket] : 0,
        count,
        percent: Math.round((count / total) * 1000) / 10
      };
    }),
    drugsTakenDistribution: [
      { drugs: '0 Drugs', count: countZero, percent: Math.round((countZero / total) * 1000) / 10, label: 'Untreated / Contraindicated' },
      { drugs: '1 Drug', count: countMono, percent: Math.round((countMono / total) * 1000) / 10, label: 'Monotherapy' },
      { drugs: '2 Drugs', count: countDual, percent: Math.round((countDual / total) * 1000) / 10, label: 'Dual Therapy' },
      { drugs: '3 Drugs', count: countTriple, percent: Math.round((countTriple / total) * 1000) / 10, label: 'Triple Therapy' },
      { drugs: '4 Pillars', count: countQuadruple, percent: Math.round((countQuadruple / total) * 1000) / 10, label: 'Quadruple Therapy' }
    ],
    performanceMatrix
  };
}

module.exports = {
  getPatientsCohort,
  processPatientAdherence,
  calculateCohortAnalytics
};
