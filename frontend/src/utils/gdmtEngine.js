/**
 * Pure Deterministic Clinical Intelligence & GDMT Adherence Engine
 * Evaluates the 4 guideline-directed HF drug pillars against clinical guidelines and contraindications:
 *   1. Beta Blocker
 *   2. RAASi (ACE Inhibitor / ARB / ARNI)
 *   3. MRA (Mineralocorticoid Receptor Antagonist)
 *   4. SGLT2 Inhibitor
 */

export const GDMT_PILLARS = [
  { key: 'betaBlocker', name: 'Beta Blocker', agents: 'Bisoprolol, Metoprolol succinate, Carvedilol' },
  { key: 'raasi', name: 'RAASi (ACEi / ARB / ARNI)', agents: 'Ramipril, Enalapril, Telmisartan, Losartan, Sacubitril/Valsartan' },
  { key: 'mra', name: 'MRA', agents: 'Spironolactone, Eplerenone' },
  { key: 'sglt2Inhibitor', name: 'SGLT2 Inhibitor', agents: 'Dapagliflozin, Empagliflozin' }
];

export const CONTRAINDICATION_THRESHOLDS = [
  {
    pillar: 'Beta Blocker',
    rules: [
      'Heart Rate < 50 bpm (Severe Symptomatic Bradycardia)',
      'Systolic Blood Pressure < 90 mmHg (Severe Hypotension)',
      'Cardiogenic Shock / Inotrope support (Dobutamine, Noradrenaline)',
      'Severe Active Bronchospastic Disease / Refractory Asthma or COPD',
      'High-grade AV Block / Complete Heart Block (CHB) / Sick Sinus Syndrome'
    ]
  },
  {
    pillar: 'ACE Inhibitor / ARB',
    rules: [
      'Systolic Blood Pressure < 90 mmHg (Severe Hypotension)',
      'Serum Potassium (K⁺) > 5.5 mEq/L (Hyperkalemia keyword / lab test)',
      'Serum Creatinine > 2.5 mg/dL (Renal Impairment safety threshold)',
      'Documented History of Angioedema / Cough (ACEi-specific intolerance)'
    ]
  },
  {
    pillar: 'ARNI (Sacubitril/Valsartan)',
    rules: [
      'Systolic Blood Pressure < 100 mmHg (Stricter hemodynamics required for initiation)',
      'Serum Potassium (K⁺) > 5.5 mEq/L (Hyperkalemia)',
      'Serum Creatinine > 2.5 mg/dL (Renal Impairment threshold)',
      'History of Angioedema related to previous ACEi/ARB therapy'
    ]
  },
  {
    pillar: 'MRA (Mineralocorticoid Receptor Antagonist)',
    rules: [
      'Serum Potassium (K⁺) > 5.0 mEq/L (Lower safety boundary due to hyperkalemic arrhythmia risk)',
      'Serum Creatinine > 2.5 mg/dL (Renal Impairment safety threshold)',
      'Severe Hyponatremia or documented aldosterone antagonist intolerance'
    ]
  },
  {
    pillar: 'SGLT2 Inhibitor',
    rules: [
      'Severe Renal Impairment (Serum Creatinine > 3.0 mg/dL)',
      'History or active risk of Diabetic Ketoacidosis (DKA / Ketoacidosis)',
      'Active Recurrent Urinary Tract Infection / Urosepsis'
    ]
  }
];

/**
 * Evaluates a single patient record
 */
export function evaluatePatientAdherence(patient) {
  let deviationsCount = 0;
  const pillarEvaluations = {};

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
  const rxAce = Number(patient.aceInhibitor) ? 1 : 0;
  const rxArb = Number(patient.arb) ? 1 : 0;
  const rxArni = Number(patient.arni) ? 1 : 0;
  const contraAce = (Number(patient.contraAceInhibitor) || contraRenal) ? 1 : 0;
  const contraArb = (Number(patient.contraArb) || contraRenal) ? 1 : 0;
  const contraArni = (Number(patient.contraArni) || contraRenal) ? 1 : 0;
  const rxRaasi = (rxAce || rxArb || rxArni) ? 1 : 0;
  const contraRaasi = (
    (rxAce && contraAce) ||
    (rxArb && contraArb) ||
    (rxArni && contraArni) ||
    (!rxRaasi && contraAce && contraArb && contraArni)
  ) ? 1 : 0;
  const contraMra = (Number(patient.contraMra) || contraRenal) ? 1 : 0;

  const drugFlags = {
    betaBlocker: { prescribed: Number(patient.betaBlocker) ? 1 : 0, contra: Number(patient.contraBetaBlocker) ? 1 : 0 },
    raasi: { prescribed: rxRaasi, contra: contraRaasi },
    mra: { prescribed: Number(patient.mra) ? 1 : 0, contra: contraMra },
    sglt2Inhibitor: { prescribed: Number(patient.sglt2Inhibitor) ? 1 : 0, contra: Number(patient.contraSglt2Inhibitor) ? 1 : 0 }
  };

  GDMT_PILLARS.forEach(p => {
    const flags = drugFlags[p.key];
    const prescribed = flags.prescribed;
    const contraindication = flags.contra;

    let status = '';
    let isDeviation = false;
    let deviationType = 'None';
    let justification = '';

    if (prescribed === 1 && contraindication === 1) {
      status = 'Given with Contraindication';
      isDeviation = true;
      deviationType = 'Given with CI';
      justification = `Pillar prescribed despite active lab/hemodynamic contraindication flag.`;
    } else if (prescribed === 0 && contraindication === 0) {
      status = 'Withheld without Contraindication';
      isDeviation = true;
      deviationType = 'Withheld without CI';
      justification = `Guideline therapy omitted in eligible patient without documented contraindication.`;
    } else if (prescribed === 1 && contraindication === 0) {
      status = 'Appropriate Care (Prescribed)';
      isDeviation = false;
      deviationType = 'None';
      justification = `Prescribed appropriately in concordance with Class I guideline directives.`;
    } else {
      status = 'Appropriate Care (Withheld with CI)';
      isDeviation = false;
      deviationType = 'None';
      justification = `Withheld appropriately due to documented contraindication or safety threshold.`;
    }

    if (isDeviation) deviationsCount++;

    pillarEvaluations[p.key] = {
      name: p.name,
      agents: p.agents,
      prescribed,
      contraindication,
      status,
      isDeviation,
      deviationType,
      justification
    };
  });

  const appropriateCareCount = 4 - deviationsCount;
  const adherencePercent = Math.round((appropriateCareCount / 4) * 1000) / 10;

  let adherenceBracket = '0.0%';
  if (deviationsCount === 0) adherenceBracket = '100.0%';
  else if (deviationsCount === 1) adherenceBracket = '75.0%';
  else if (deviationsCount === 2) adherenceBracket = '50.0%';
  else if (deviationsCount === 3) adherenceBracket = '25.0%';
  else adherenceBracket = '0.0%';

  const prescribedDrugsCount = Object.values(drugFlags).reduce((sum, d) => sum + d.prescribed, 0);

  return {
    ...patient,
    deviationsCount,
    appropriateCareCount,
    adherencePercent,
    adherenceBracket,
    prescribedDrugsCount,
    pillarEvaluations
  };
}

/**
 * Filter cohort based on universal filter bar
 */
export function filterCohort(cohort, filters = {}) {
  const {
    registry = 'All Registries',
    phenotype = 'All Phenotypes',
    gender = 'All Genders',
    minAge = '',
    maxAge = '',
    startDate = '',
    endDate = '',
    search = ''
  } = filters;

  const searchNorm = search.trim().toLowerCase();
  const parsedMinAge = minAge !== '' && !isNaN(Number(minAge)) ? Number(minAge) : null;
  const parsedMaxAge = maxAge !== '' && !isNaN(Number(maxAge)) ? Number(maxAge) : null;

  return cohort.filter(p => {
    // Registry filter
    if (registry !== 'All Registries') {
      const pReg = String(p.registry || '').toLowerCase();
      const targetReg = registry.toLowerCase();
      if (!pReg.includes(targetReg) && !(targetReg.includes('heart failure') && pReg.includes('hf'))) {
        return false;
      }
    }

    // Phenotype filter
    if (phenotype !== 'All Phenotypes') {
      if (String(p.hfType).toLowerCase() !== phenotype.toLowerCase()) {
        return false;
      }
    }

    // Gender filter
    if (gender !== 'All Genders') {
      if (String(p.gender).toLowerCase() !== gender.toLowerCase()) {
        return false;
      }
    }

    // Age range filter
    if (parsedMinAge !== null) {
      const patientAge = p.age != null && p.age !== '' ? Number(p.age) : NaN;
      if (isNaN(patientAge) || patientAge < parsedMinAge) return false;
    }
    if (parsedMaxAge !== null) {
      const patientAge = p.age != null && p.age !== '' ? Number(p.age) : NaN;
      if (isNaN(patientAge) || patientAge > parsedMaxAge) return false;
    }

    // Date range filter
    if (startDate && p.admissionDate) {
      if (p.admissionDate < startDate) return false;
    }
    if (endDate && p.admissionDate) {
      if (p.admissionDate > endDate) return false;
    }

    // Search filter: UHID, Name, or Prescribed Drug Names
    if (searchNorm) {
      const uhidMatch = String(p.uhid || '').toLowerCase().includes(searchNorm);
      const nameMatch = String(p.name || '').toLowerCase().includes(searchNorm);
      const ipMatch = String(p.ipNo || '').toLowerCase().includes(searchNorm);
      const drugsMatch = String(p.prescribedDrugsSummary || '').toLowerCase().includes(searchNorm);
      if (!uhidMatch && !nameMatch && !ipMatch && !drugsMatch) {
        return false;
      }
    }

    // Vital Status Filter: 'All Records' vs 'Exclude Death Records' vs 'Deceased Only'
    if (filters.vitalStatus && filters.vitalStatus !== 'All Records') {
      const isDead = Boolean(
        p.death === true || p.death === 'Yes' || p.death === 'yes' || p.death === 1 || p.death === '1' ||
        p.isDeath === true || p.isDeath === 1 || p.is_death === 1 || p.is_death === true ||
        p.deathHospital === true || p.deathHospital === 1 || p.death_hospital === 1 || p.death_hospital === 'yes' ||
        p.in_hospital_death === 1 || p.in_hospital_death === '1'
      );
      if ((filters.vitalStatus === 'Exclude Death Records' || filters.vitalStatus === 'Living Only') && isDead) {
        return false;
      }
      if (filters.vitalStatus === 'Deceased Only' && !isDead) {
        return false;
      }
    }

    return true;
  });
}

/**
 * Re-compute all analytics dynamically for a filtered cohort
 */
export function computeAnalytics(patients) {
  const total = patients.length;
  if (total === 0) {
    return {
      cohortSize: 0,
      kpi: {
        totalHfRecords: 0,
        uniquePatients: 0,
        totalPatients: 0,
        males: 0,
        females: 0,
        malePercent: 0,
        femalePercent: 0,
        meanAge: 0,
        sdAge: 0,
        meanEf: 0,
        hfrEFCount: 0,
        hfrEFPercent: 0,
        hfmrEFCount: 0,
        hfmrEFPercent: 0,
        hfpEFCount: 0,
        hfpEFPercent: 0,
        unspecifiedPhenotypeCount: 0,
        unspecifiedPhenotypePercent: 0,
        nyha1Count: 0,
        nyha1Percent: 0,
        nyha2Count: 0,
        nyha2Percent: 0,
        nyha3Count: 0,
        nyha3Percent: 0,
        nyha4Count: 0,
        nyha4Percent: 0,
        unspecifiedNyhaCount: 0,
        unspecifiedNyhaPercent: 0,
        severeNyhaCount: 0,
        severeNyhaPercent: 0,
        deathsRecorded: 0,
        mortalityPercent: 0,
        deathsHospital: 0,
        deathsHospitalPercent: 0,
        deathsHome: 0,
        deathsHomePercent: 0,
        deathsWithin30Days: 0,
        deathsWithin30DaysPercent: 0,
        meanGdmtDrugs: 0,
        meanAdherencePercent: 0,
        quadrupleTherapyCount: 0,
        quadrupleTherapyPercent: 0,
        tripleTherapyCount: 0,
        tripleTherapyPercent: 0,
        dualTherapyCount: 0,
        dualTherapyPercent: 0,
        monoTherapyCount: 0,
        monoTherapyPercent: 0,
        zeroDrugsCount: 0,
        zeroDrugsPercent: 0,
        primaryCiCount: 0,
        primaryCiPercent: 0,
        diabetesCount: 0,
        diabetesPercent: 0,
        hypertensionCount: 0,
        hypertensionPercent: 0,
        renalFailureCount: 0,
        renalFailurePercent: 0,
        cadCount: 0,
        cadPercent: 0
      },
      mortalityAnalytics: {
        totalDeaths: 0,
        mortalityRate: 0,
        inHospital: 0,
        inHospitalPercent: 0,
        atHome: 0,
        atHomePercent: 0,
        within30Days: 0,
        within30DaysPercent: 0,
        beyond30Days: 0,
        beyond30DaysPercent: 0,
        chartData: []
      },
      ageDistribution: [],
      adherenceDistribution: [],
      drugsTakenDistribution: [],
      performanceMatrix: []
    };
  }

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
    const g = String(p.gender || '').trim().toLowerCase();
    if (g === 'female' || g === 'f') females++;
    else if (g === 'male' || g === 'm') males++;

    const ageVal = p.age !== null && p.age !== undefined && p.age !== '' ? Number(p.age) : NaN;
    if (!isNaN(ageVal) && ageVal > 0) {
      sumAge += ageVal;
      agedCount++;
      if (ageVal < 50) ageUnder50++;
      else if (ageVal <= 60) age50to60++;
      else if (ageVal <= 70) age61to70++;
      else ageOver70++;
    }
  });

  const meanAge = agedCount > 0 ? (sumAge / agedCount) : 0;
  const varianceAge = agedCount > 0
    ? uniquePatientsList
      .filter(p => p.age !== null && p.age !== undefined && p.age !== '' && !isNaN(Number(p.age)) && Number(p.age) > 0)
      .reduce((acc, p) => acc + Math.pow(Number(p.age) - meanAge, 2), 0) / agedCount
    : 0;
  const sdAge = Math.sqrt(varianceAge);

  // 2. Admission-level clinical metrics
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
      const isHosp = p.deathHospital === true || p.deathHospital === 1 || String(p.deathHospital).toLowerCase() === 'yes' || p.deathLocation === 'Hospital';
      const isHome = p.deathHome === true || p.deathHome === 1 || String(p.deathHome).toLowerCase() === 'yes' || p.deathLocation === 'Home';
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

    GDMT_PILLARS.forEach(pillar => {
      const evalStat = p.pillarEvaluations[pillar.key];
      const stats = pillarStats[pillar.key];
      if (evalStat.prescribed) stats.onDrug++;
      if (evalStat.contraindication) stats.withCI++;
      if (evalStat.status === 'Given with Contraindication') stats.givenWithCI++;
      else if (evalStat.status === 'Withheld without Contraindication') stats.withheldWithoutCI++;
      else stats.appropCare++;

      if (evalStat.isDeviation) stats.deviations++;
    });
  });

  const meanEf = countEf > 0 ? (sumEf / countEf) : 0;

  const performanceMatrix = GDMT_PILLARS.map(pillar => {
    const s = pillarStats[pillar.key];
    const devRate = Math.round((s.deviations / total) * 1000) / 10;
    const appropRate = Math.round((100 - devRate) * 10) / 10;
    return {
      pillarKey: pillar.key,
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
      meanAge: Math.round(meanAge * 10) / 10,
      sdAge: Math.round(sdAge * 10) / 10,
      meanEf: Math.round(meanEf * 10) / 10,
      hfrEFCount: countHFrEF,
      hfrEFPercent: Math.round((countHFrEF / total) * 1000) / 10,
      hfpEFCount: countHFpEF,
      hfpEFPercent: Math.round((countHFpEF / total) * 1000) / 10,
      unspecifiedPhenotypeCount: countUnspecifiedPhenotype,
      unspecifiedPhenotypePercent: total > 0 ? Math.round((countUnspecifiedPhenotype / total) * 1000) / 10 : 0,
      nyha1Count: countNYHA1,
      nyha1Percent: total > 0 ? Math.round((countNYHA1 / total) * 1000) / 10 : 0,
      nyha2Count: countNYHA2,
      nyha2Percent: total > 0 ? Math.round((countNYHA2 / total) * 1000) / 10 : 0,
      nyha3Count: countNYHA3,
      nyha3Percent: Math.round((countNYHA3 / total) * 1000) / 10,
      nyha4Count: countNYHA4,
      nyha4Percent: Math.round((countNYHA4 / total) * 1000) / 10,
      unspecifiedNyhaCount: countUnspecifiedNYHA,
      unspecifiedNyhaPercent: total > 0 ? Math.round((countUnspecifiedNYHA / total) * 1000) / 10 : 0,
      severeNyhaCount: countNYHA3 + countNYHA4,
      severeNyhaPercent: Math.round(((countNYHA3 + countNYHA4) / total) * 1000) / 10,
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
      { drugs: '1 Drug', count: countMono, percent: Math.round((countMono / total) * 1000) / 10, label: 'Monotherapy (Dominant)' },
      { drugs: '2 Drugs', count: countDual, percent: Math.round((countDual / total) * 1000) / 10, label: 'Dual Therapy' },
      { drugs: '3 Drugs', count: countTriple, percent: Math.round((countTriple / total) * 1000) / 10, label: 'Triple Therapy' },
      { drugs: '4 Pillars', count: countQuadruple, percent: Math.round((countQuadruple / total) * 1000) / 10, label: 'Quadruple Guideline Target' }
    ],
    performanceMatrix
  };
}

/**
 * Generates and triggers download of CSV report for filtered cohort
 */
function safeCsvCell(value) {
  if (value === null || value === undefined) return '';
  const raw = String(value);
  const needsPrefix = /^[=+\-@\t\r]/.test(raw);
  const safe = needsPrefix ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function exportCohortCsv(patients) {
  if (!patients || patients.length === 0) return;

  const headers = [
    'UHID',
    'IP No',
    'Patient Name',
    'Age',
    'Gender',
    'HF Phenotype',
    'Registry',
    'Admission Date',
    'LVEF %',
    'NYHA Class',
    'In-Hospital Mortality',
    'Blood Pressure',
    'Heart Rate (bpm)',
    'Serum Creatinine (mg/dL)',
    'Serum Potassium (mEq/L)',
    'Hemoglobin (g/dL)',
    'Prescribed GDMT Pillars',
    'Total Deviations',
    'Adherence %',
    'Adherence Bracket',
    'Beta Blocker Prescribed',
    'Beta Blocker CI',
    'Beta Blocker Status',
    'RAASi (ACEi/ARB/ARNI) Prescribed',
    'RAASi CI',
    'RAASi Status',
    'MRA Prescribed',
    'MRA CI',
    'MRA Status',
    'SGLT2i Prescribed',
    'SGLT2i CI',
    'SGLT2i Status',
    'Prescribed Drugs Summary'
  ];

  const rows = patients.map(p => [
    safeCsvCell(p.uhid),
    safeCsvCell(p.ipNo),
    safeCsvCell(p.name),
    p.age ?? '',
    safeCsvCell(p.gender),
    safeCsvCell(p.hfType),
    safeCsvCell(p.registry),
    safeCsvCell(p.admissionDate),
    p.efPercent ?? '',
    safeCsvCell(p.functionalStatus),
    p.death ? 'YES' : 'NO',
    safeCsvCell(p.bloodPressureSitting),
    p.heartRate ?? '',
    p.creatinine ?? '',
    p.potassium ?? '',
    p.hemoglobin ?? '',
    p.prescribedDrugsCount ?? 0,
    p.deviationsCount ?? 0,
    `${p.adherencePercent ?? 0}%`,
    safeCsvCell(p.adherenceBracket),
    p.pillarEvaluations?.betaBlocker?.prescribed ?? 0,
    p.pillarEvaluations?.betaBlocker?.contraindication ?? 0,
    safeCsvCell(p.pillarEvaluations?.betaBlocker?.status),
    p.pillarEvaluations?.raasi?.prescribed ?? 0,
    p.pillarEvaluations?.raasi?.contraindication ?? 0,
    safeCsvCell(p.pillarEvaluations?.raasi?.status),
    p.pillarEvaluations?.mra?.prescribed ?? 0,
    p.pillarEvaluations?.mra?.contraindication ?? 0,
    safeCsvCell(p.pillarEvaluations?.mra?.status),
    p.pillarEvaluations?.sglt2Inhibitor?.prescribed ?? 0,
    p.pillarEvaluations?.sglt2Inhibitor?.contraindication ?? 0,
    safeCsvCell(p.pillarEvaluations?.sglt2Inhibitor?.status),
    safeCsvCell(p.prescribedDrugsSummary)
  ]);

  const now = new Date();
  const localDate = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const csvContent = [headers.join(','), ...rows.map(r => r.join(','))].join('\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.setAttribute('href', url);
  link.setAttribute('download', `GDMT_Clinical_Intelligence_Cohort_${localDate}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
