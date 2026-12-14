const { getPool, sql } = require('../config/db');
const { logAuditTrail } = require('../utils/logAuditTrail');
const patientService = require('../services/patientService');
const { initializeScheduleForDischarge, ensureScheduleForRecordIfEmpty, supersedeOpenTasksForRegistry, closeTasksOnPatientDeceased, restoreTasksOnUndelete, supersedeRecordTasksOnRevertToDraft } = require('../services/followupRuleService');
const { getPermissionsMapForUser } = require('../services/rbacPermissionService');

function parsePositiveInt(rawVal) {
  if (rawVal === undefined || rawVal === null || !/^\d+$/.test(String(rawVal).trim())) {
    return null;
  }
  const parsed = Number.parseInt(String(rawVal).trim(), 10);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

function parseNullableFloat(rawVal) {
  if (rawVal === undefined || rawVal === null) return null;
  if (typeof rawVal === 'string' && rawVal.trim() === '') return null;
  const n = parseFloat(rawVal);
  return Number.isFinite(n) ? n : null;
}

function parseSqlDate(rawVal) {
  if (rawVal === undefined || rawVal === null || rawVal === '') return null;
  const d = new Date(rawVal);
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * Controller to handle full STEMI Registry CRUD across all 9 modular tables
 * using atomic SQL Transactions matching script.sql database schemas.
 * 
 * Modular Tables:
 * 1. stemi_registry (Parent)
 * 2. stemi_administrative
 * 3. stemi_clinical_assessment
 * 4. stemi_treatment_strategy
 * 5. stemi_diagnostics
 * 6. stemi_outcomes
 * 7. stemi_hospitalization
 * 8. stemi_followup
 * 9. stemi_appropriateness
 */

// Helper to sanitize payload fields (empty string/undefined -> null)
const val = (payload, key, defaultVal = null) => {
  const v = payload[key];
  if (v === undefined || v === null || v === '') return defaultVal;
  return v;
};

// Helper to guarantee string for VarChar parameters
const toStr = (v) => (v !== undefined && v !== null && v !== '' ? String(v) : null);

// Helper to convert to 'Yes', 'No', 'Unknown' string
const strVal = (payload, key, defaultVal = null) => {
  const v = payload[key];
  if (v === true || v === 1 || v === '1' || v === 'Yes' || v === 'yes' || v === 'True' || v === 'Done') return 'Yes';
  if (v === false || v === 0 || v === '0' || v === 'No' || v === 'no' || v === 'False' || v === 'Not done') return 'No';
  if (v === 'Unknown' || v === 'unknown') return 'Unknown';
  if (typeof v === 'string' && v.trim().length > 0) return v.trim();
  return defaultVal;
};

const monthMap = {
  '1-Month': 1, '1-month': 1, '1m': 1,
  '3-Month': 3, '3-month': 3, '3m': 3,
  '6-Month': 6, '6-month': 6, '6m': 6,
  '12-Month': 12, '12-month': 12, '12m': 12
};

const calculateBackendExpectedDate = (baseDateStr, months) => {
  if (!baseDateStr || !months) return null;
  try {
    const d = new Date(baseDateStr);
    if (isNaN(d.getTime())) return null;
    d.setMonth(d.getMonth() + months);
    return d.toISOString().split('T')[0];
  } catch (err) {
    return null;
  }
};

async function saveAppropriatenessHelper(transaction, tableName, idField, idVal, isUpdate, getVal) {
  const colRes = await new sql.Request(transaction)
    .input('tblName', sql.VarChar(128), tableName)
    .query(
      `SELECT COLUMN_NAME, CHARACTER_MAXIMUM_LENGTH 
       FROM INFORMATION_SCHEMA.COLUMNS 
       WHERE TABLE_SCHEMA = 'dbo' AND TABLE_NAME = @tblName`
    );
  const colLimits = {};
  const existingCols = new Set();
  if (colRes.recordset) {
    colRes.recordset.forEach(r => {
      if (r.COLUMN_NAME) {
        const cName = r.COLUMN_NAME.toLowerCase();
        colLimits[cName] = r.CHARACTER_MAXIMUM_LENGTH;
        existingCols.add(cName);
      }
    });
  }

  const fieldMappings = [
    ['iccu_admission', 'appr_iccu_admission', sql.NVarChar(50)],
    ['iccu_transfer_out', 'appr_iccu_transfer_out', sql.NVarChar(50)],
    ['thrombolysis_indication', 'appr_thrombolysis_indication', sql.NVarChar(50)],
    ['ptca_indication', 'appr_ptca_indication', sql.NVarChar(50)],
    ['invasive_monitoring', 'appr_invasive_monitoring', sql.NVarChar(50)],
    ['iabp_indication', 'appr_iabp_indication', sql.NVarChar(50)],
    ['invasive_ventilation', 'appr_invasive_ventilation', sql.NVarChar(50)],
    ['dialysis_indication', 'appr_dialysis_indication', sql.NVarChar(50)],
    ['other_procedure_name', 'appr_other_procedure_name', sql.VarChar(255)],
    ['other_procedure_appropriateness', 'appr_other_procedure_appropriateness', sql.NVarChar(50)],
    ['cardiac_enzymes', 'appr_cardiac_enzymes', sql.NVarChar(50)],
    ['bnp', 'appr_bnp', sql.NVarChar(50)],
    ['crp', 'appr_crp', sql.NVarChar(50)],
    ['lipid_profile', 'appr_lipid_profile', sql.NVarChar(50)],
    ['bedside_echo', 'appr_bedside_echo', sql.NVarChar(50)],
    ['chest_xray', 'appr_chest_xray', sql.NVarChar(50)],
    ['beta_blockers', 'appr_beta_blockers', sql.NVarChar(50)],
    ['aspirin', 'appr_aspirin', sql.NVarChar(50)],
    ['clopidogrel', 'appr_clopidogrel', sql.NVarChar(50)],
    ['ace_inhibitor', 'appr_ace_inhibitor', sql.NVarChar(50)],
    ['arb', 'appr_arb', sql.NVarChar(50)],
    ['statin', 'appr_statin', sql.NVarChar(50)],
    ['diuretic', 'appr_diuretic', sql.NVarChar(50)],
    ['lanoxin', 'appr_lanoxin', sql.NVarChar(50)],
    ['anticoagulant', 'appr_anticoagulant', sql.NVarChar(50)],
    ['amiodarone', 'appr_amiodarone', sql.NVarChar(50)],
    ['other_drug_name', 'appr_other_drug_name', sql.VarChar(255)],
    ['other_drug_appropriateness', 'appr_other_drug_appropriateness', sql.NVarChar(50)],
    ['iccu_admission_note', 'appr_iccu_admission_note', sql.NVarChar(255)],
    ['iccu_transfer_out_note', 'appr_iccu_transfer_out_note', sql.NVarChar(255)],
    ['tlt_note', 'appr_thrombolysis_indication_note', sql.NVarChar(255)],
    ['ptca_note', 'appr_ptca_indication_note', sql.NVarChar(255)],
    ['invasive_monitoring_note', 'appr_invasive_monitoring_note', sql.NVarChar(255)],
    ['iabp_note', 'appr_iabp_indication_note', sql.NVarChar(255)],
    ['invasive_ventilation_note', 'appr_invasive_ventilation_note', sql.NVarChar(255)],
    ['dialysis_note', 'appr_dialysis_indication_note', sql.NVarChar(255)],
    ['any_other_procedure_note', ['appr_other_procedure_appropriateness_note', 'appr_other_procedure_note'], sql.NVarChar(255)],
    ['cardiac_enzymes_note', 'appr_cardiac_enzymes_note', sql.NVarChar(255)],
    ['bnp_note', 'appr_bnp_note', sql.NVarChar(255)],
    ['crp_note', 'appr_crp_note', sql.NVarChar(255)],
    ['lipid_profile_note', 'appr_lipid_profile_note', sql.NVarChar(255)],
    ['bed_side_echo_note', ['appr_bedside_echo_note', 'appr_bed_side_echo_note'], sql.NVarChar(255)],
    ['cxr_note', ['appr_chest_xray_note', 'appr_cxr_note'], sql.NVarChar(255)],
    ['beta_blockers_note', 'appr_beta_blockers_note', sql.NVarChar(255)],
    ['aspirin_note', 'appr_aspirin_note', sql.NVarChar(255)],
    ['clopidogrel_note', 'appr_clopidogrel_note', sql.NVarChar(255)],
    ['ace_inhibitor_note', 'appr_ace_inhibitor_note', sql.NVarChar(255)],
    ['arb_note', 'appr_arb_note', sql.NVarChar(255)],
    ['statin_note', 'appr_statin_note', sql.NVarChar(255)],
    ['diuretic_note', 'appr_diuretic_note', sql.NVarChar(255)],
    ['lanoxin_note', 'appr_lanoxin_note', sql.NVarChar(255)],
    ['anticoagulant_note', 'appr_anticoagulant_note', sql.NVarChar(255)],
    ['amiodarone_note', 'appr_amiodarone_note', sql.NVarChar(255)],
    ['any_other_drug_note', ['appr_other_drug_appropriateness_note', 'appr_other_drug_note'], sql.NVarChar(255)]
  ];

  const reqAppr = new sql.Request(transaction);
  reqAppr.input(idField, sql.Int, idVal);

  const activeCols = [];
  for (const [unprefixed, formKeys, sqlType] of fieldMappings) {
    const keys = Array.isArray(formKeys) ? formKeys : [formKeys];
    let resolvedVal = null;
    for (const fk of keys) {
      const candidate = getVal(fk);
      if (candidate !== undefined && candidate !== null && candidate !== '') {
        resolvedVal = candidate;
        break;
      }
    }
    if (resolvedVal === null) {
      resolvedVal = getVal(unprefixed);
    }

    const candidates = [unprefixed, ...keys];
    for (const dbCol of candidates) {
      const keyLower = dbCol.toLowerCase();
      if (keyLower in colLimits && !activeCols.includes(dbCol)) {
        activeCols.push(dbCol);
        let rawVal = resolvedVal !== undefined && resolvedVal !== null ? String(resolvedVal) : null;
        const maxLen = colLimits[keyLower];
        if (typeof rawVal === 'string' && maxLen && maxLen > 0 && rawVal.length > maxLen) {
          rawVal = rawVal.substring(0, maxLen);
        }
        reqAppr.input(dbCol, sqlType, rawVal);
      }
    }
  }

  if (activeCols.length === 0) return;
  const setClause = activeCols.map(c => `[${c}] = @${c}`).join(', ');
  const colList = [`[${idField}]`, ...activeCols.map(c => `[${c}]`)].join(', ');
  const valList = [`@${idField}`, ...activeCols.map(c => `@${c}`)].join(', ');

  await reqAppr.query(`
    IF EXISTS (SELECT 1 FROM [${tableName}] WHERE [${idField}] = @${idField})
      UPDATE [${tableName}]
      SET ${setClause}${existingCols.has('updated_at') ? ', [updated_at] = GETDATE()' : ''}
      WHERE [${idField}] = @${idField};
    ELSE
      INSERT INTO [${tableName}] (
        ${colList}${existingCols.has('created_at') ? ', [created_at], [updated_at]' : ''}
      ) VALUES (
        ${valList}${existingCols.has('created_at') ? ', GETDATE(), GETDATE()' : ''}
      );
  `);
}

/**
 * POST /api/stemi - Submit new STEMI registry record
 */
async function createStemiRecord(req, res) {
  let transaction;
  try {
    const payload = req.body || {};
    const getVal = (k, def = null) => val(payload, k, def);
    const getStr = (k, def = null) => strVal(payload, k, def);

    const reg_patient_id = getVal('reg_patient_id') || getVal('patient_id') || getVal('patientId');
    if (reg_patient_id) {
      const vital = await patientService.getPatientVitalStatus(reg_patient_id);
      if (vital && vital.isDeceased) {
        return res.status(422).json({
          success: false,
          error: 'PATIENT_MARKED_DECEASED',
          message: `Patient is recorded as DECEASED in ${vital.sourceRegistry || 'clinical records'}. Creating new STEMI admissions is restricted.`,
          deceasedContext: vital
        });
      }
    }

    const isDraft = payload.status === 'draft' || payload.isDraft === true;
    if (!isDraft) {
      const perms = await getPermissionsMapForUser(req.user);
      if (!perms?.STEMI_REGISTRY?.can_approve) {
        return res.status(403).json({
          success: false,
          error: 'FORBIDDEN',
          message: 'Approval permission (STEMI_REGISTRY:approve) is required to finalize a STEMI record.'
        });
      }
    }
    const admission_date = getVal('admission_date');
    const discharge_date = getVal('discharge_date');
    if (admission_date && !parseSqlDate(admission_date)) {
      return res.status(400).json({ success: false, message: 'Invalid Admission date provided.' });
    }
    if (discharge_date && !parseSqlDate(discharge_date)) {
      return res.status(400).json({ success: false, message: 'Invalid Discharge date provided.' });
    }
    if (admission_date && discharge_date && new Date(discharge_date) < new Date(admission_date)) {
      return res.status(400).json({
        success: false,
        message: 'Discharge date cannot be earlier than Admission date.'
      });
    }

    const death = getStr('death');
    const rawDeathDate = getVal('death_date');
    let deathDate = null;
    if (death === 'Yes') {
      if (rawDeathDate) {
        const dDate = new Date(rawDeathDate);
        if (isNaN(dDate.getTime())) {
          return res.status(400).json({ success: false, message: 'Invalid Date of Death provided.' });
        }
        const today = new Date();
        today.setHours(23, 59, 59, 999);
        if (dDate > today) {
          return res.status(400).json({ success: false, message: 'Date of Death cannot be in the future.' });
        }
        deathDate = rawDeathDate;
      }
    }

    const pool = await getPool();
    transaction = new sql.Transaction(pool);
    await transaction.begin(sql.ISOLATION_LEVEL.READ_COMMITTED);

    // Generate next ip_no if not provided (with UPDLOCK, HOLDLOCK to prevent race conditions)
    let finalIpNo = getVal('ip_no');
    if (!finalIpNo) {
      const { recordset: maxIpRows } = await transaction.request().query(
        `SELECT MAX(TRY_CAST(ip_no AS INT)) AS max_ip FROM [stemi_registry] WITH (UPDLOCK, HOLDLOCK);`
      );
      let nextNum = 1;
      if (maxIpRows.length > 0 && maxIpRows[0].max_ip != null) {
        nextNum = maxIpRows[0].max_ip + 1;
      }
      finalIpNo = String(nextNum);
    }

    // Generate next acs_no numerically (with UPDLOCK, HOLDLOCK)
    let candidateAcsNo = getVal('acs_no');
    if (!candidateAcsNo) {
      const { recordset: maxAcsRows } = await transaction.request().query(
        `SELECT MAX(TRY_CAST(SUBSTRING([acs_no], 5, 20) AS INT)) AS max_acs
         FROM [stemi_registry] WITH (UPDLOCK, HOLDLOCK)
         WHERE [acs_no] LIKE 'ACS.%';`
      );
      const nextAcs = (maxAcsRows.length > 0 && maxAcsRows[0].max_acs != null)
        ? Number(maxAcsRows[0].max_acs) + 1
        : 1;
      candidateAcsNo = `ACS.${String(nextAcs).padStart(4, '0')}`;
    }

    // Verify uniqueness of ACS No (re-check in loop if auto-generated)
    for (let attempt = 0; attempt < 25; attempt++) {
      const dupCheck = await transaction.request()
        .input('candidate_acs', sql.VarChar(50), candidateAcsNo)
        .query(`SELECT 1 FROM [dbo].[stemi_registry] WHERE [acs_no] = @candidate_acs`);
      if (dupCheck.recordset.length === 0) break;
      if (getVal('acs_no')) {
        const dupErr = new Error(`A STEMI record with ACS No "${candidateAcsNo}" already exists.`);
        dupErr.statusCode = 409;
        throw dupErr;
      }
      const nextAcsNum = (parseInt(candidateAcsNo.replace(/\D/g, ''), 10) || 1) + 1;
      candidateAcsNo = `ACS.${String(nextAcsNum).padStart(4, '0')}`;
    }
    const finalAcsNo = candidateAcsNo;

    const createRegPid = parseInt(getVal('reg_patient_id'), 10);
    if (!Number.isInteger(createRegPid) || createRegPid <= 0) {
      const badPtErr = new Error('Valid numeric reg_patient_id is required.');
      badPtErr.statusCode = 400;
      throw badPtErr;
    }

    // Check if status column exists in stemi_registry at runtime via Node.js
    const hasStatusColRes = await transaction.request().query(
      `SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID('dbo.stemi_registry') AND name = 'status'`
    );
    const hasStatusCol = hasStatusColRes.recordset.length > 0;

    // ==========================================
    // TABLE 1: stemi_registry (Parent Table)
    // ==========================================
    const reqRegistry = new sql.Request(transaction);
    reqRegistry.input('reg_patient_id', sql.Int, createRegPid);
    reqRegistry.input('acs_no', sql.VarChar(50), finalAcsNo);
    reqRegistry.input('ip_no', sql.VarChar(30), finalIpNo);
    reqRegistry.input('admission_date', sql.Date, admission_date ? new Date(admission_date) : new Date());
    reqRegistry.input('discharge_date', sql.Date, discharge_date ? new Date(discharge_date) : null);
    reqRegistry.input('primary_consultant', sql.VarChar(150), getVal('primary_consultant', null));
    reqRegistry.input('admission_type', sql.VarChar(50), getVal('admission_type', null));
    reqRegistry.input('admission_reason', sql.NVarChar(sql.MAX), getVal('admission_reason', null));
    if (hasStatusCol) {
      reqRegistry.input('status', sql.Int, payload.status === 'draft' || payload.isDraft ? 2 : 0);
    }

    const registryResult = await reqRegistry.query(`
      INSERT INTO [stemi_registry] (
        [reg_patient_id], [acs_no], [ip_no], [admission_date], [discharge_date], [primary_consultant], [admission_type], [admission_reason]
        ${hasStatusCol ? ', [status]' : ''}, [created_at], [updated_at]
      )
      OUTPUT INSERTED.[stemi_id]
      VALUES (
        @reg_patient_id, @acs_no, @ip_no, @admission_date, @discharge_date, @primary_consultant, @admission_type, @admission_reason
        ${hasStatusCol ? ', @status' : ''}, GETDATE(), GETDATE()
      );
    `);

    const stemi_id = registryResult.recordset[0].stemi_id;

    // ==========================================
    // TABLE 2: stemi_administrative
    // ==========================================
    const reqAdmin = new sql.Request(transaction);
    reqAdmin.input('stemi_id', sql.Int, stemi_id);
    reqAdmin.input('hypertension', sql.NVarChar(7), getStr('hypertension'));
    reqAdmin.input('diabetes', sql.NVarChar(7), getStr('diabetes'));
    reqAdmin.input('smoking', sql.NVarChar(7), getStr('smoking'));
    reqAdmin.input('renal_failure', sql.NVarChar(7), getStr('renal_failure'));
    reqAdmin.input('copd', sql.NVarChar(7), getStr('copd'));
    reqAdmin.input('cva', sql.NVarChar(7), getStr('cva'));
    reqAdmin.input('prior_acs', sql.NVarChar(7), getStr('prior_acs'));
    reqAdmin.input('prior_ptca', sql.NVarChar(7), getStr('prior_ptca'));
    reqAdmin.input('prior_cabg', sql.NVarChar(7), getStr('prior_cabg'));
    reqAdmin.input('other_background', sql.VarChar(255), getVal('other_background'));
    reqAdmin.input('insurance_mode', sql.NVarChar(50), getVal('insurance_mode'));

    await reqAdmin.query(`
      INSERT INTO [stemi_administrative] (
        [stemi_id], [hypertension], [diabetes], [smoking], [renal_failure], [copd], [cva],
        [prior_acs], [prior_ptca], [prior_cabg], [other_background], [insurance_mode], [created_at], [updated_at]
      ) VALUES (
        @stemi_id, @hypertension, @diabetes, @smoking, @renal_failure, @copd, @cva,
        @prior_acs, @prior_ptca, @prior_cabg, @other_background, @insurance_mode, GETDATE(), GETDATE()
      );
    `);

    // ==========================================
    // TABLE 3: stemi_clinical_assessment
    // ==========================================
    const reqClinical = new sql.Request(transaction);
    reqClinical.input('stemi_id', sql.Int, stemi_id);
    reqClinical.input('typical_angina', sql.NVarChar(3), getStr('typical_angina'));
    reqClinical.input('atypical_chest_pain', sql.NVarChar(3), getStr('atypical_chest_pain'));
    reqClinical.input('breathlessness', sql.NVarChar(3), getStr('breathlessness'));
    reqClinical.input('syncope_presyncope', sql.NVarChar(3), getStr('syncope_presyncope'));
    reqClinical.input('pulse_rate', sql.Int, getVal('pulse_rate') ? parseInt(getVal('pulse_rate'), 10) : null);
    reqClinical.input('systolic_bp', sql.Int, getVal('systolic_bp') ? parseInt(getVal('systolic_bp'), 10) : null);
    reqClinical.input('diastolic_bp', sql.Int, getVal('diastolic_bp') ? parseInt(getVal('diastolic_bp'), 10) : null);
    reqClinical.input('age_gt_75', sql.NVarChar(3), getStr('age_gt_75'));
    reqClinical.input('age_65_to_74', sql.NVarChar(3), getStr('age_65_to_74'));
    reqClinical.input('history_dm_htn_angina', sql.NVarChar(3), getStr('history_dm_htn_angina'));
    reqClinical.input('sbp_lt_100', sql.NVarChar(3), getStr('sbp_lt_100'));
    reqClinical.input('heart_rate_gt_100', sql.NVarChar(3), getStr('heart_rate_gt_100'));
    reqClinical.input('killip_class_ii_to_iv', sql.NVarChar(3), getStr('killip_class_ii_to_iv'));
    reqClinical.input('anterior_mi_or_lbbb', sql.NVarChar(3), getStr('anterior_mi_or_lbbb'));
    reqClinical.input('weight_lt_67kg', sql.NVarChar(3), getStr('weight_lt_67kg'));
    reqClinical.input('reperfusion_gt_4hrs', sql.NVarChar(3), getStr('reperfusion_gt_4hrs'));
    reqClinical.input('st_deviation_at_admission', sql.NVarChar(10), getStr('st_deviation_at_admission'));
    reqClinical.input('lvf', sql.NVarChar(3), getStr('lvf'));
    reqClinical.input('vt_vf', sql.NVarChar(3), getStr('vt_vf'));
    reqClinical.input('bbb_chb', sql.NVarChar(3), getStr('bbb_chb'));
    reqClinical.input('elevated_bnp', sql.NVarChar(3), getStr('elevated_bnp'));
    reqClinical.input('elevated_crp', sql.NVarChar(3), getStr('elevated_crp'));
    reqClinical.input('timi_total_score', sql.Int, getVal('timi_total_score') !== null ? parseInt(getVal('timi_total_score'), 10) : 0);

    await reqClinical.query(`
      INSERT INTO [stemi_clinical_assessment] (
        [stemi_id], [typical_angina], [atypical_chest_pain], [breathlessness], [syncope_presyncope],
        [pulse_rate], [systolic_bp], [diastolic_bp], [age_gt_75], [age_65_to_74], [history_dm_htn_angina],
        [sbp_lt_100], [heart_rate_gt_100], [killip_class_ii_to_iv], [anterior_mi_or_lbbb], [weight_lt_67kg],
        [reperfusion_gt_4hrs], [st_deviation_at_admission], [lvf], [vt_vf], [bbb_chb], [elevated_bnp], [elevated_crp], [timi_total_score],
        [created_at], [updated_at]
      ) VALUES (
        @stemi_id, @typical_angina, @atypical_chest_pain, @breathlessness, @syncope_presyncope,
        @pulse_rate, @systolic_bp, @diastolic_bp, @age_gt_75, @age_65_to_74, @history_dm_htn_angina,
        @sbp_lt_100, @heart_rate_gt_100, @killip_class_ii_to_iv, @anterior_mi_or_lbbb, @weight_lt_67kg,
        @reperfusion_gt_4hrs, @st_deviation_at_admission, @lvf, @vt_vf, @bbb_chb, @elevated_bnp, @elevated_crp, @timi_total_score,
        GETDATE(), GETDATE()
      );
    `);

    // ==========================================
    // TABLE 4: stemi_treatment_strategy
    // ==========================================
    const reqTx = new sql.Request(transaction);
    reqTx.input('stemi_id', sql.Int, stemi_id);
    reqTx.input('pami', sql.NVarChar(3), getStr('pami'));
    reqTx.input('thrombolysis', sql.NVarChar(3), getStr('thrombolysis'));
    reqTx.input('conservative', sql.NVarChar(3), getStr('conservative'));
    reqTx.input('none', sql.NVarChar(10), getStr('none'));
    reqTx.input('door_to_balloon_time', sql.Int, getVal('door_to_balloon_time') ? parseInt(getVal('door_to_balloon_time'), 10) : null);
    reqTx.input('vessel_lmca', sql.NVarChar(3), getStr('vessel_lmca'));
    reqTx.input('vessel_lad', sql.NVarChar(3), getStr('vessel_lad'));
    reqTx.input('vessel_diagonal', sql.NVarChar(3), getStr('vessel_diagonal'));
    reqTx.input('vessel_lcx', sql.NVarChar(3), getStr('vessel_lcx'));
    reqTx.input('vessel_ramus', sql.NVarChar(3), getStr('vessel_ramus'));
    reqTx.input('vessel_om', sql.NVarChar(3), getStr('vessel_om'));
    reqTx.input('vessel_rca', sql.NVarChar(3), getStr('vessel_rca'));
    reqTx.input('vessel_pda', sql.NVarChar(3), getStr('vessel_pda'));
    reqTx.input('vessel_segment', sql.VarChar(100), getVal('vessel_segment'));
    reqTx.input('thrombosuction_done', sql.NVarChar(3), getStr('thrombosuction_done'));
    reqTx.input('thrombosuction_not_done', sql.NVarChar(3), getStr('thrombosuction_not_done'));
    reqTx.input('stent_bms', sql.NVarChar(3), getStr('stent_bms'));
    reqTx.input('stent_des', sql.NVarChar(3), getStr('stent_des'));
    reqTx.input('stent_diameter', sql.Decimal(5, 2), getVal('stent_diameter') ? parseFloat(getVal('stent_diameter')) : null);
    reqTx.input('stent_length', sql.Decimal(5, 2), getVal('stent_length') ? parseFloat(getVal('stent_length')) : null);
    reqTx.input('procedural_success', sql.NVarChar(3), getStr('procedural_success'));
    reqTx.input('timi_flow', sql.TinyInt, getVal('timi_flow') !== null && getVal('timi_flow') !== undefined ? parseInt(getVal('timi_flow'), 10) : null);
    reqTx.input('complication_none', sql.NVarChar(3), getStr('complication_none'));
    reqTx.input('complication_tamponade', sql.NVarChar(3), getStr('complication_tamponade'));
    reqTx.input('complication_major_bleed', sql.NVarChar(3), getStr('complication_major_bleed'));
    reqTx.input('complication_stroke', sql.NVarChar(3), getStr('complication_stroke'));
    reqTx.input('complication_stent_thrombosis', sql.NVarChar(3), getStr('complication_stent_thrombosis'));
    reqTx.input('complication_mi', sql.NVarChar(3), getStr('complication_mi'));
    reqTx.input('complication_death', sql.NVarChar(3), getStr('complication_death'));
    reqTx.input('complication_emergency_cabg', sql.NVarChar(3), getStr('complication_emergency_cabg'));
    reqTx.input('door_to_needle_time', sql.Int, getVal('door_to_needle_time') ? parseInt(getVal('door_to_needle_time'), 10) : null);
    reqTx.input('drug_stk', sql.NVarChar(3), getStr('drug_stk'));
    reqTx.input('drug_uk', sql.NVarChar(3), getStr('drug_uk'));
    reqTx.input('drug_reteplase', sql.NVarChar(3), getStr('drug_reteplase'));
    reqTx.input('drug_tenecteplase', sql.NVarChar(3), getStr('drug_tenecteplase'));
    reqTx.input('thrombolysis_dose', sql.VarChar(100), getVal('thrombolysis_dose'));
    reqTx.input('heparin_ufh_iv', sql.NVarChar(3), getStr('heparin_ufh_iv'));
    reqTx.input('heparin_ufh_sc', sql.NVarChar(3), getStr('heparin_ufh_sc'));
    reqTx.input('heparin_lmwh', sql.NVarChar(3), getStr('heparin_lmwh'));
    reqTx.input('heparin_ufh_iv_sc', sql.NVarChar(3), getStr('heparin_ufh_iv_sc'));
    reqTx.input('heparin_ufh_iv_lmwh', sql.NVarChar(3), getStr('heparin_ufh_iv_lmwh'));
    reqTx.input('statin', sql.NVarChar(3), getStr('statin'));
    reqTx.input('statin_10mg', sql.NVarChar(3), getStr('statin_10mg'));
    reqTx.input('statin_20mg', sql.NVarChar(3), getStr('statin_20mg'));
    reqTx.input('statin_40mg', sql.NVarChar(3), getStr('statin_40mg'));
    reqTx.input('statin_80mg', sql.NVarChar(3), getStr('statin_80mg'));
    reqTx.input('other_drugs', sql.VarChar(255), getVal('other_drugs'));
    reqTx.input('cag', sql.NVarChar(3), getStr('cag'));
    reqTx.input('iabp', sql.NVarChar(3), getStr('iabp'));
    reqTx.input('invasive_ventilation', sql.NVarChar(3), getStr('invasive_ventilation'));
    reqTx.input('ptca', sql.NVarChar(3), getStr('ptca'));
    reqTx.input('cabg', sql.NVarChar(3), getStr('cabg'));
    reqTx.input('other_procedure', sql.VarChar(255), getVal('other_procedure'));

    await reqTx.query(`
      INSERT INTO [stemi_treatment_strategy] (
        [stemi_id], [pami], [thrombolysis], [conservative], [none], [door_to_balloon_time],
        [vessel_lmca], [vessel_lad], [vessel_diagonal], [vessel_lcx], [vessel_ramus], [vessel_om],
        [vessel_rca], [vessel_pda], [vessel_segment], [thrombosuction_done], [thrombosuction_not_done],
        [stent_bms], [stent_des], [stent_diameter], [stent_length], [procedural_success], [timi_flow],
        [complication_none], [complication_tamponade], [complication_major_bleed], [complication_stroke],
        [complication_stent_thrombosis], [complication_mi], [complication_death], [complication_emergency_cabg],
        [door_to_needle_time], [drug_stk], [drug_uk], [drug_reteplase], [drug_tenecteplase], [thrombolysis_dose],
        [heparin_ufh_iv], [heparin_ufh_sc], [heparin_lmwh], [heparin_ufh_iv_sc], [heparin_ufh_iv_lmwh],
        [statin], [statin_10mg], [statin_20mg], [statin_40mg], [statin_80mg], [other_drugs],
        [cag], [iabp], [invasive_ventilation], [ptca], [cabg], [other_procedure], [created_at], [updated_at]
      ) VALUES (
        @stemi_id, @pami, @thrombolysis, @conservative, @none, @door_to_balloon_time,
        @vessel_lmca, @vessel_lad, @vessel_diagonal, @vessel_lcx, @vessel_ramus, @vessel_om,
        @vessel_rca, @vessel_pda, @vessel_segment, @thrombosuction_done, @thrombosuction_not_done,
        @stent_bms, @stent_des, @stent_diameter, @stent_length, @procedural_success, @timi_flow,
        @complication_none, @complication_tamponade, @complication_major_bleed, @complication_stroke,
        @complication_stent_thrombosis, @complication_mi, @complication_death, @complication_emergency_cabg,
        @door_to_needle_time, @drug_stk, @drug_uk, @drug_reteplase, @drug_tenecteplase, @thrombolysis_dose,
        @heparin_ufh_iv, @heparin_ufh_sc, @heparin_lmwh, @heparin_ufh_iv_sc, @heparin_ufh_iv_lmwh,
        @statin, @statin_10mg, @statin_20mg, @statin_40mg, @statin_80mg, @other_drugs,
        @cag, @iabp, @invasive_ventilation, @ptca, @cabg, @other_procedure, GETDATE(), GETDATE()
      );
    `);

    // ==========================================
    // TABLE 5: stemi_diagnostics
    // ==========================================
    const reqDiag = new sql.Request(transaction);
    reqDiag.input('stemi_id', sql.Int, stemi_id);
    reqDiag.input('bedside_echo', sql.NVarChar(3), getStr('bedside_echo'));
    reqDiag.input('departmental_echo', sql.NVarChar(3), getStr('departmental_echo'));
    reqDiag.input('stress_testing', sql.NVarChar(3), getStr('stress_testing'));
    reqDiag.input('lipid_profile', sql.NVarChar(3), getStr('lipid_profile'));
    reqDiag.input('bnp', sql.NVarChar(3), getStr('bnp'));
    reqDiag.input('crp', sql.NVarChar(3), getStr('crp'));
    reqDiag.input('troponin_test', sql.NVarChar(3), getStr('troponin_test'));
    reqDiag.input('cpk_ckmb', sql.NVarChar(3), getStr('cpk_ckmb'));
    reqDiag.input('rft', sql.NVarChar(3), getStr('rft'));
    reqDiag.input('lft', sql.NVarChar(3), getStr('lft'));
    reqDiag.input('electrolytes', sql.NVarChar(3), getStr('electrolytes'));
    reqDiag.input('hemogram', sql.NVarChar(3), getStr('hemogram'));
    reqDiag.input('cxr', sql.NVarChar(3), getStr('cxr'));
    reqDiag.input('diagnostic_other', sql.VarChar(255), getVal('diagnostic_other'));
    reqDiag.input('ecg_heart_rate', sql.Int, getVal('ecg_heart_rate') ? parseInt(getVal('ecg_heart_rate'), 10) : null);
    reqDiag.input('av_block_none', sql.NVarChar(3), getStr('av_block_none'));
    reqDiag.input('av_block_first_degree', sql.NVarChar(3), getStr('av_block_first_degree'));
    reqDiag.input('av_block_second_degree', sql.NVarChar(3), getStr('av_block_second_degree'));
    reqDiag.input('av_block_chb', sql.NVarChar(3), getStr('av_block_chb'));
    reqDiag.input('bbb_none', sql.NVarChar(3), getStr('bbb_none'));
    reqDiag.input('bbb_rbbb', sql.NVarChar(3), getStr('bbb_rbbb'));
    reqDiag.input('bbb_lbbb', sql.NVarChar(3), getStr('bbb_lbbb'));
    reqDiag.input('bbb_indeterminate', sql.NVarChar(3), getStr('bbb_indeterminate'));
    reqDiag.input('qwaves_none', sql.NVarChar(3), getStr('qwaves_none'));
    reqDiag.input('qwaves_inferior', sql.NVarChar(3), getStr('qwaves_inferior'));
    reqDiag.input('qwaves_anteroseptal', sql.NVarChar(3), getStr('qwaves_anteroseptal'));
    reqDiag.input('qwaves_anterior', sql.NVarChar(3), getStr('qwaves_anterior'));
    reqDiag.input('qwaves_anterolateral', sql.NVarChar(3), getStr('qwaves_anterolateral'));
    reqDiag.input('qwaves_lateral', sql.NVarChar(3), getStr('qwaves_lateral'));
    reqDiag.input('st_depression_none', sql.NVarChar(3), getStr('st_depression_none'));
    reqDiag.input('st_depression_inferior', sql.NVarChar(3), getStr('st_depression_inferior'));
    reqDiag.input('st_depression_anteroseptal', sql.NVarChar(3), getStr('st_depression_anteroseptal'));
    reqDiag.input('st_depression_anterior', sql.NVarChar(3), getStr('st_depression_anterior'));
    reqDiag.input('st_depression_anterolateral', sql.NVarChar(3), getStr('st_depression_anterolateral'));
    reqDiag.input('st_depression_lateral', sql.NVarChar(3), getStr('st_depression_lateral'));
    reqDiag.input('t_inversion_none', sql.NVarChar(3), getStr('t_inversion_none'));
    reqDiag.input('t_inversion_inferior', sql.NVarChar(3), getStr('t_inversion_inferior'));
    reqDiag.input('t_inversion_anteroseptal', sql.NVarChar(3), getStr('t_inversion_anteroseptal'));
    reqDiag.input('t_inversion_anterior', sql.NVarChar(3), getStr('t_inversion_anterior'));
    reqDiag.input('t_inversion_anterolateral', sql.NVarChar(3), getStr('t_inversion_anterolateral'));
    reqDiag.input('t_inversion_lateral', sql.NVarChar(3), getStr('t_inversion_lateral'));
    reqDiag.input('rhythm_nsr', sql.NVarChar(3), getStr('rhythm_nsr'));
    reqDiag.input('rhythm_af', sql.NVarChar(3), getStr('rhythm_af'));
    reqDiag.input('rhythm_svt', sql.NVarChar(3), getStr('rhythm_svt'));
    reqDiag.input('rhythm_vt', sql.NVarChar(3), getStr('rhythm_vt'));
    reqDiag.input('rhythm_vf', sql.NVarChar(3), getStr('rhythm_vf'));
    reqDiag.input('ecg_other', sql.NVarChar(sql.MAX), getVal('ecg_other'));
    reqDiag.input('echo_ef', sql.Decimal(5, 2), getVal('echo_ef') ? parseFloat(getVal('echo_ef')) : null);
    reqDiag.input('lv_function_normal', sql.NVarChar(3), getStr('lv_function_normal'));
    reqDiag.input('lv_function_mild_lvd', sql.NVarChar(3), getStr('lv_function_mild_lvd'));
    reqDiag.input('lv_function_moderate_lvd', sql.NVarChar(3), getStr('lv_function_moderate_lvd'));
    reqDiag.input('lv_function_severe_lvd', sql.NVarChar(3), getStr('lv_function_severe_lvd'));
    reqDiag.input('rwma_lad', sql.NVarChar(3), getStr('rwma_lad'));
    reqDiag.input('rwma_rca', sql.NVarChar(3), getStr('rwma_rca'));
    reqDiag.input('rwma_lcx', sql.NVarChar(3), getStr('rwma_lcx'));
    reqDiag.input('mr_none', sql.NVarChar(3), getStr('mr_none'));
    reqDiag.input('mr_mild', sql.NVarChar(3), getStr('mr_mild'));
    reqDiag.input('mr_moderate', sql.NVarChar(3), getStr('mr_moderate'));
    reqDiag.input('mr_severe', sql.NVarChar(3), getStr('mr_severe'));
    reqDiag.input('echo_e', sql.Decimal(6, 2), getVal('echo_e') ? parseFloat(getVal('echo_e')) : null);
    reqDiag.input('echo_a', sql.Decimal(6, 2), getVal('echo_a') ? parseFloat(getVal('echo_a')) : null);
    reqDiag.input('echo_dt', sql.Decimal(6, 2), getVal('echo_dt') ? parseFloat(getVal('echo_dt')) : null);
    reqDiag.input('echo_e_prime', sql.Decimal(6, 2), getVal('echo_e_prime') ? parseFloat(getVal('echo_e_prime')) : null);
    reqDiag.input('echo_tapsv', sql.Decimal(6, 2), getVal('echo_tapsv') ? parseFloat(getVal('echo_tapsv')) : null);
    reqDiag.input('echo_other', sql.NVarChar(sql.MAX), getVal('echo_other'));
    reqDiag.input('hemoglobin', sql.Decimal(5, 2), getVal('hemoglobin') ? parseFloat(getVal('hemoglobin')) : null);
    reqDiag.input('creatinine', sql.Decimal(6, 2), getVal('creatinine') ? parseFloat(getVal('creatinine')) : null);
    reqDiag.input('troponin_i', sql.VarChar(50), toStr(getVal('troponin_i')));
    reqDiag.input('cpk', sql.VarChar(50), toStr(getVal('cpk')));
    reqDiag.input('ck_mb', sql.VarChar(50), toStr(getVal('ck_mb')));
    reqDiag.input('sodium', sql.Decimal(5, 2), getVal('sodium') ? parseFloat(getVal('sodium')) : null);
    reqDiag.input('potassium', sql.Decimal(5, 2), getVal('potassium') ? parseFloat(getVal('potassium')) : null);
    reqDiag.input('rbs_admission', sql.Decimal(6, 2), getVal('rbs_admission') ? parseFloat(getVal('rbs_admission')) : null);
    reqDiag.input('angiogram_done', sql.NVarChar(3), getStr('angiogram_done'));
    reqDiag.input('angiogram_normal', sql.NVarChar(3), getStr('angiogram_normal'));
    reqDiag.input('angiogram_1vd', sql.NVarChar(3), getStr('angiogram_1vd'));
    reqDiag.input('angiogram_2vd', sql.NVarChar(3), getStr('angiogram_2vd'));
    reqDiag.input('angiogram_3vd', sql.NVarChar(3), getStr('angiogram_3vd'));
    reqDiag.input('angiogram_lmca', sql.NVarChar(3), getStr('angiogram_lmca'));

    await reqDiag.query(`
      INSERT INTO [stemi_diagnostics] (
        [stemi_id], [bedside_echo], [departmental_echo], [stress_testing], [lipid_profile],
        [bnp], [crp], [troponin_test], [cpk_ckmb], [rft], [lft], [electrolytes], [hemogram], [cxr],
        [diagnostic_other], [ecg_heart_rate], [av_block_none], [av_block_first_degree], [av_block_second_degree],
        [av_block_chb], [bbb_none], [bbb_rbbb], [bbb_lbbb], [bbb_indeterminate], [qwaves_none],
        [qwaves_inferior], [qwaves_anteroseptal], [qwaves_anterior], [qwaves_anterolateral], [qwaves_lateral],
        [st_depression_none], [st_depression_inferior], [st_depression_anteroseptal], [st_depression_anterior],
        [st_depression_anterolateral], [st_depression_lateral], [t_inversion_none], [t_inversion_inferior],
        [t_inversion_anteroseptal], [t_inversion_anterior], [t_inversion_anterolateral], [t_inversion_lateral],
        [rhythm_nsr], [rhythm_af], [rhythm_svt], [rhythm_vt], [rhythm_vf], [ecg_other], [echo_ef],
        [lv_function_normal], [lv_function_mild_lvd], [lv_function_moderate_lvd], [lv_function_severe_lvd],
        [rwma_lad], [rwma_rca], [rwma_lcx], [mr_none], [mr_mild], [mr_moderate], [mr_severe],
        [echo_e], [echo_a], [echo_dt], [echo_e_prime], [echo_tapsv], [echo_other], [hemoglobin],
        [creatinine], [troponin_i], [cpk], [ck_mb], [sodium], [potassium], [rbs_admission],
        [angiogram_done], [angiogram_normal], [angiogram_1vd], [angiogram_2vd], [angiogram_3vd], [angiogram_lmca],
        [created_at], [updated_at]
      ) VALUES (
        @stemi_id, @bedside_echo, @departmental_echo, @stress_testing, @lipid_profile,
        @bnp, @crp, @troponin_test, @cpk_ckmb, @rft, @lft, @electrolytes, @hemogram, @cxr,
        @diagnostic_other, @ecg_heart_rate, @av_block_none, @av_block_first_degree, @av_block_second_degree,
        @av_block_chb, @bbb_none, @bbb_rbbb, @bbb_lbbb, @bbb_indeterminate, @qwaves_none,
        @qwaves_inferior, @qwaves_anteroseptal, @qwaves_anterior, @qwaves_anterolateral, @qwaves_lateral,
        @st_depression_none, @st_depression_inferior, @st_depression_anteroseptal, @st_depression_anterior,
        @st_depression_anterolateral, @st_depression_lateral, @t_inversion_none, @t_inversion_inferior,
        @t_inversion_anteroseptal, @t_inversion_anterior, @t_inversion_anterolateral, @t_inversion_lateral,
        @rhythm_nsr, @rhythm_af, @rhythm_svt, @rhythm_vt, @rhythm_vf, @ecg_other, @echo_ef,
        @lv_function_normal, @lv_function_mild_lvd, @lv_function_moderate_lvd, @lv_function_severe_lvd,
        @rwma_lad, @rwma_rca, @rwma_lcx, @mr_none, @mr_mild, @mr_moderate, @mr_severe,
        @echo_e, @echo_a, @echo_dt, @echo_e_prime, @echo_tapsv, @echo_other, @hemoglobin,
        @creatinine, @troponin_i, @cpk, @ck_mb, @sodium, @potassium, @rbs_admission,
        @angiogram_done, @angiogram_normal, @angiogram_1vd, @angiogram_2vd, @angiogram_3vd, @angiogram_lmca,
        GETDATE(), GETDATE()
      );
    `);

    // ==========================================
    // TABLE 6: stemi_outcomes
    // ==========================================
    const reqOutcomes = new sql.Request(transaction);
    reqOutcomes.input('stemi_id', sql.Int, stemi_id);
    reqOutcomes.input('death', sql.NVarChar(3), death);
    reqOutcomes.input('death_date', sql.Date, deathDate ? new Date(deathDate) : null);
    reqOutcomes.input('stemi_for_nonstemi', sql.NVarChar(3), getStr('stemi_for_nonstemi'));
    reqOutcomes.input('remi_for_stemi', sql.NVarChar(3), getStr('remi_for_stemi'));
    reqOutcomes.input('revascularization_recurrent_ischemia', sql.NVarChar(3), getStr('revascularization_recurrent_ischemia'));
    reqOutcomes.input('cva_thrombotic', sql.NVarChar(3), getStr('cva_thrombotic'));
    reqOutcomes.input('cva_hemorrhagic', sql.NVarChar(3), getStr('cva_hemorrhagic'));
    reqOutcomes.input('major_bleeding', sql.NVarChar(3), getStr('major_bleeding'));
    reqOutcomes.input('outcome_none', sql.NVarChar(10), getStr('outcome_none'));
    reqOutcomes.input('outcome_other', sql.VarChar(255), getVal('outcome_other'));
    reqOutcomes.input('beta_blocker', sql.NVarChar(3), getStr('discharge_beta_blocker'));
    reqOutcomes.input('calcium_channel_blocker', sql.NVarChar(3), getStr('discharge_calcium_channel_blocker'));
    reqOutcomes.input('nitrate', sql.NVarChar(3), getStr('discharge_nitrate'));
    reqOutcomes.input('nicorandil', sql.NVarChar(3), getStr('discharge_nicorandil'));
    reqOutcomes.input('ivabradine', sql.NVarChar(3), getStr('discharge_ivabradine'));
    reqOutcomes.input('ranolazine', sql.NVarChar(3), getStr('discharge_ranolazine'));
    reqOutcomes.input('trimetazidine', sql.NVarChar(3), getStr('discharge_trimetazidine'));
    reqOutcomes.input('aspirin', sql.NVarChar(3), getStr('discharge_aspirin'));
    reqOutcomes.input('clopidogrel', sql.NVarChar(3), getStr('discharge_clopidogrel'));
    reqOutcomes.input('prasugrel', sql.NVarChar(3), getStr('discharge_prasugrel'));
    reqOutcomes.input('ticagrelor', sql.NVarChar(3), getStr('discharge_ticagrelor'));
    reqOutcomes.input('statin', sql.NVarChar(3), getStr('discharge_statin'));
    reqOutcomes.input('statin_10mg', sql.NVarChar(3), getStr('discharge_statin_10mg'));
    reqOutcomes.input('statin_20mg', sql.NVarChar(3), getStr('discharge_statin_20mg'));
    reqOutcomes.input('statin_40mg', sql.NVarChar(3), getStr('discharge_statin_40mg'));
    reqOutcomes.input('statin_80mg', sql.NVarChar(3), getStr('discharge_statin_80mg'));
    reqOutcomes.input('discharge_other_medication', sql.VarChar(255), getVal('discharge_other_medication'));

    await reqOutcomes.query(`
      INSERT INTO [stemi_outcomes] (
        [stemi_id], [death], [death_date], [stemi_for_nonstemi], [remi_for_stemi],
        [revascularization_recurrent_ischemia], [cva_thrombotic], [cva_hemorrhagic], [major_bleeding], [outcome_none],
        [outcome_other], [beta_blocker], [calcium_channel_blocker], [nitrate], [nicorandil], [ivabradine],
        [ranolazine], [trimetazidine], [aspirin], [clopidogrel], [prasugrel], [ticagrelor], [statin],
        [statin_10mg], [statin_20mg], [statin_40mg], [statin_80mg], [discharge_other_medication],
        [created_at], [updated_at]
      ) VALUES (
        @stemi_id, @death, @death_date, @stemi_for_nonstemi, @remi_for_stemi,
        @revascularization_recurrent_ischemia, @cva_thrombotic, @cva_hemorrhagic, @major_bleeding, @outcome_none,
        @outcome_other, @beta_blocker, @calcium_channel_blocker, @nitrate, @nicorandil, @ivabradine,
        @ranolazine, @trimetazidine, @aspirin, @clopidogrel, @prasugrel, @ticagrelor, @statin,
        @statin_10mg, @statin_20mg, @statin_40mg, @statin_80mg, @discharge_other_medication,
        GETDATE(), GETDATE()
      );
    `);

    // ==========================================
    // TABLE 7: stemi_hospitalization
    // ==========================================
    const reqHosp = new sql.Request(transaction);
    reqHosp.input('stemi_id', sql.Int, stemi_id);
    reqHosp.input('iccu_hours', sql.Decimal(6, 2), parseNullableFloat(getVal('iccu_hours')));
    reqHosp.input('stepdown_icu_hours', sql.Decimal(6, 2), parseNullableFloat(getVal('stepdown_icu_hours')));
    reqHosp.input('floor_days', sql.Decimal(6, 2), parseNullableFloat(getVal('floor_days')));
    reqHosp.input('total_hospital_stay_days', sql.Decimal(6, 2), parseNullableFloat(getVal('total_hospital_stay_days')));
    reqHosp.input('bed_charges', sql.Decimal(12, 2), parseNullableFloat(getVal('bed_charges')));
    reqHosp.input('drugs_disposables_cost', sql.Decimal(12, 2), parseNullableFloat(getVal('drugs_disposables_cost')));
    reqHosp.input('package_cost', sql.Decimal(12, 2), parseNullableFloat(getVal('package_cost')));
    reqHosp.input('laboratory_cost', sql.Decimal(12, 2), parseNullableFloat(getVal('laboratory_cost')));
    reqHosp.input('non_invasive_lab_cost', sql.Decimal(12, 2), parseNullableFloat(getVal('non_invasive_lab_cost')));
    reqHosp.input('consultation_cost', sql.Decimal(12, 2), parseNullableFloat(getVal('consultation_cost')));
    reqHosp.input('radiology_cost', sql.Decimal(12, 2), parseNullableFloat(getVal('radiology_cost')));
    reqHosp.input('miscellaneous_cost', sql.Decimal(12, 2), parseNullableFloat(getVal('miscellaneous_cost')));
    reqHosp.input('total_cost', sql.Decimal(12, 2), parseNullableFloat(getVal('total_cost')));

    await reqHosp.query(`
      INSERT INTO [stemi_hospitalization] (
        [stemi_id], [iccu_hours], [stepdown_icu_hours], [floor_days], [total_hospital_stay_days],
        [bed_charges], [drugs_disposables_cost], [package_cost], [laboratory_cost],
        [non_invasive_lab_cost], [consultation_cost], [radiology_cost], [miscellaneous_cost], [total_cost],
        [created_at], [updated_at]
      ) VALUES (
        @stemi_id, @iccu_hours, @stepdown_icu_hours, @floor_days, @total_hospital_stay_days,
        @bed_charges, @drugs_disposables_cost, @package_cost, @laboratory_cost,
        @non_invasive_lab_cost, @consultation_cost, @radiology_cost, @miscellaneous_cost, @total_cost,
        GETDATE(), GETDATE()
      );
    `);

    // ==========================================
    // TABLE 8: stemi_appropriateness
    // ==========================================
    await saveAppropriatenessHelper(transaction, 'stemi_appropriateness', 'stemi_id', stemi_id, false, getVal);

    // ==========================================
    // TABLE 9: stemi_followup (Only Selected Intervals)
    // ==========================================
    const rawFollowupRows = Array.isArray(payload.followup)
      ? payload.followup
      : typeof payload.followup === 'object' && payload.followup !== null
        ? Object.values(payload.followup)
        : [];

    const monthMap = {
      '1-Month': 1, '1-month': 1, '1m': 1,
      '3-Month': 3, '3-month': 3, '3m': 3,
      '6-Month': 6, '6-month': 6, '6m': 6,
      '12-Month': 12, '12-month': 12, '12m': 12
    };

    const calculateBackendExpectedDate = (baseDateStr, months) => {
      if (!baseDateStr || !months) return null;
      try {
        const d = new Date(baseDateStr);
        if (isNaN(d.getTime())) return null;
        d.setMonth(d.getMonth() + months);
        if (d.getDay() === 0) d.setDate(d.getDate() + 1);
        const year = d.getFullYear();
        const month = String(d.getMonth() + 1).padStart(2, '0');
        const day = String(d.getDate()).padStart(2, '0');
        return `${year}-${month}-${day}`;
      } catch (e) {
        return null;
      }
    };

    const regPid = createRegPid;
    const baseFollowupDate = discharge_date || admission_date;

    const hasVisitModeRes = await transaction.request().query(
      `SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID('dbo.stemi_followup') AND name = 'visit_mode'`
    );
    const hasVisitMode = hasVisitModeRes.recordset.length > 0;

    const hasSpecialInstructionsRes = await transaction.request().query(
      `SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID('dbo.stemi_followup') AND name = 'special_instructions'`
    );
    const hasSpecialInstructions = hasSpecialInstructionsRes.recordset.length > 0;

    for (const row of rawFollowupRows) {
      if (!row || !row.followup_month) continue;
      const followupMonth = row.followup_month;
      const monthsToAdd = monthMap[followupMonth] || 1;

      const reqFollowup = new sql.Request(transaction);
      reqFollowup.input('stemi_id', sql.Int, stemi_id);
      reqFollowup.input('reg_patient_id', sql.Int, regPid);
      reqFollowup.input('followup_month', sql.VarChar(20), String(followupMonth).slice(0, 20));
      reqFollowup.input('angina', sql.VarChar(100), row.angina || null);
      reqFollowup.input('functional_class', sql.VarChar(50), row.functional_class || null);
      reqFollowup.input('number_of_antianginals', sql.Int, row.number_of_antianginals !== undefined && row.number_of_antianginals !== null && row.number_of_antianginals !== '' ? parseInt(row.number_of_antianginals, 10) : null);
      reqFollowup.input('dual_antiplatelets', sql.NVarChar(3), row.dual_antiplatelets || null);
      reqFollowup.input('statins', sql.NVarChar(3), row.statins || null);
      reqFollowup.input('beta_blocker', sql.NVarChar(3), row.beta_blocker || null);
      reqFollowup.input('acei_arb', sql.NVarChar(3), row.acei_arb || null);
      reqFollowup.input('aldosterone_antagonist', sql.NVarChar(3), row.aldosterone_antagonist || null);
      reqFollowup.input('acs_hospitalization', sql.NVarChar(3), row.acs_hospitalization || null);
      reqFollowup.input('ptca', sql.NVarChar(3), row.ptca || null);
      reqFollowup.input('cabg', sql.NVarChar(3), row.cabg || null);
      reqFollowup.input('death', sql.NVarChar(3), row.death || null);
      reqFollowup.input('other_event', sql.NVarChar(255), row.other_event ? String(row.other_event).slice(0, 255) : '');
      reqFollowup.input('visit_mode', sql.VarChar(50), row.visit_mode || getVal('visit_mode', 'In-Person'));
      reqFollowup.input('special_instructions', sql.NVarChar(500), row.special_instructions !== undefined && row.special_instructions !== null && row.special_instructions !== '' ? row.special_instructions : (getVal('special_instructions') || 'Follow-up in cardiology OPD with repeat lipid profile and ECG.'));

      let finalFollowupDate = row.followup_date;
      if (!finalFollowupDate && baseFollowupDate) {
        finalFollowupDate = calculateBackendExpectedDate(baseFollowupDate, monthsToAdd);
      }
      if (typeof finalFollowupDate === 'string') {
        finalFollowupDate = finalFollowupDate.trim();
        if (finalFollowupDate.includes('T')) finalFollowupDate = finalFollowupDate.split('T')[0];
        if (finalFollowupDate === '' || finalFollowupDate === 'null' || finalFollowupDate === 'undefined') {
          finalFollowupDate = null;
        }
      }
      reqFollowup.input('followup_date', sql.Date, finalFollowupDate ? new Date(finalFollowupDate) : null);

      await reqFollowup.query(`
        INSERT INTO [stemi_followup] (
          [stemi_id], [followup_month], [followup_date], [angina], [functional_class], [number_of_antianginals],
          [dual_antiplatelets], [statins], [beta_blocker], [acei_arb], [aldosterone_antagonist],
          [acs_hospitalization], [ptca], [cabg], [death], [other_event]
          ${hasVisitMode ? ', [visit_mode]' : ''}
          ${hasSpecialInstructions ? ', [special_instructions]' : ''},
          [created_at], [updated_at]
        ) VALUES (
          @stemi_id, @followup_month, @followup_date, @angina, @functional_class, @number_of_antianginals,
          @dual_antiplatelets, @statins, @beta_blocker, @acei_arb, @aldosterone_antagonist,
          @acs_hospitalization, @ptca, @cabg, @death, @other_event
          ${hasVisitMode ? ', @visit_mode' : ''}
          ${hasSpecialInstructions ? ', @special_instructions' : ''},
          GETDATE(), GETDATE()
        );
      `);
    }

    // Generate fixed ACS milestone schedule (30d, 3m, 6m, 12m + grace window) for finalized records only
    if (!isDraft && baseFollowupDate && death !== 'Yes') {
      const firstRow = rawFollowupRows[0] || {};
      await initializeScheduleForDischarge({
        transaction,
        regPatientId: regPid,
        sourceRegistry: 'STEMI Registry',
        sourceRecordId: stemi_id,
        dischargeDate: discharge_date,
        admissionDate: admission_date,
        visitMode: firstRow.visit_mode || getVal('visit_mode', 'In-Person / Telephonic'),
        specialInstructions: firstRow.special_instructions || getVal('special_instructions') || 'Follow-up in cardiology OPD with repeat lipid profile and ECG.'
      });
    }

    if (death === 'Yes') {
      await transaction.request()
        .input('pid', sql.Int, regPid)
        .input('dod', sql.Date, deathDate ? new Date(deathDate) : null)
        .query(`
          UPDATE [dbo].[patient_demographics]
          SET [patient_status] = 'DECEASED',
              [date_of_death] = COALESCE(@dod, [date_of_death]),
              [updated_at] = GETDATE()
          WHERE [reg_patient_id] = @pid;
        `);
      await closeTasksOnPatientDeceased(transaction, regPid, 'Deceased');
    }

    await transaction.commit();

    try {
      await logAuditTrail(
        req,
        'CREATE',
        'STEMI',
        finalIpNo || finalAcsNo || stemi_id,
        regPid,
        null,
        payload
      );
    } catch (err) {
      console.error('[STEMI Audit] Create error:', err);
    }

    return res.status(201).json({
      success: true,
      message: 'STEMI Registry record successfully created across all 9 modular tables.',
      data: {
        stemi_id,
        reg_patient_id: regPid,
        acs_no: finalAcsNo
      }
    });

  } catch (error) {
    console.error('❌ Error inserting STEMI Record:', error);
    if (transaction) {
      try {
        await transaction.rollback();
      } catch (rollbackErr) {
        console.error('⚠️ Transaction Rollback Error:', rollbackErr);
      }
    }

    const statusCode = error.statusCode || 500;
    return res.status(statusCode).json({
      success: false,
      message: statusCode < 500 ? error.message : 'Internal server error while creating STEMI record.'
    });
  }
}

/**
 * GET /api/stemi/history/:regPatientId - Retrieve STEMI history list for a patient
 */
async function getStemiHistory(req, res) {
  try {
    const regPatientId = parsePositiveInt(req.params.regPatientId);
    if (!regPatientId) {
      return res.status(400).json({ success: false, message: 'Invalid patient ID.' });
    }
    const pool = await getPool();

    const hasStatusColRes = await pool.request().query(
      `SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID('dbo.stemi_registry') AND name = 'status'`
    );
    const hasStatusCol = hasStatusColRes.recordset.length > 0;

    const hasIsDeletedRes = await pool.request().query(
      `SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID('dbo.stemi_registry') AND name = 'is_deleted'`
    );
    const hasIsDeleted = hasIsDeletedRes.recordset.length > 0;

    const result = await pool.request()
      .input('reg_patient_id', sql.Int, regPatientId)
      .query(`
        SELECT
          [stemi_id],
          [reg_patient_id],
          [acs_no],
          [ip_no],
          [admission_date],
          [discharge_date],
          [primary_consultant],
          [admission_type],
          [admission_reason],
          ${hasStatusCol ? 'ISNULL([status], 0)' : '0'} AS [status],
          ${hasIsDeleted ? '[is_deleted]' : '0'} AS [is_deleted],
          [created_at],
          [updated_at]
        FROM [stemi_registry]
        WHERE [reg_patient_id] = @reg_patient_id
        ORDER BY COALESCE([created_at], [admission_date]) DESC, [stemi_id] DESC;
      `);

    const formatDate = (val) => {
      if (!val) return null;
      if (val instanceof Date) {
        const year = val.getUTCFullYear();
        const month = String(val.getUTCMonth() + 1).padStart(2, '0');
        const day = String(val.getUTCDate()).padStart(2, '0');
        return `${year}-${month}-${day}`;
      }
      if (typeof val === 'string') {
        if (val.includes('T')) return val.split('T')[0];
        const match = val.match(/^(\d{4}-\d{2}-\d{2})/);
        if (match) return match[1];
      }
      return val;
    };

    const historyData = result.recordset.map(row => {
      const isDel = row.is_deleted === true || row.is_deleted === 1 || row.status === 1;
      let statusStr = 'final';
      if (isDel) statusStr = 'deleted';
      else if (row.status === 2) statusStr = 'draft';

      return {
        stemi_id: row.stemi_id,
        reg_patient_id: row.reg_patient_id,
        acs_no: row.acs_no,
        ip_no: row.ip_no,
        admission_date: formatDate(row.admission_date),
        discharge_date: formatDate(row.discharge_date),
        primary_consultant: row.primary_consultant,
        admission_type: row.admission_type,
        admission_reason: row.admission_reason,
        status: statusStr,
        is_deleted: isDel,
        created_at: row.created_at,
        updated_at: row.updated_at
      };
    });

    return res.status(200).json({
      success: true,
      data: historyData
    });
  } catch (error) {
    console.error('Error fetching STEMI history:', error);
    return res.status(500).json({
      success: false,
      message: 'Internal server error while fetching STEMI history.'
    });
  }
}

/**
 * GET /api/stemi/:id - Retrieve single full STEMI record for view / edit
 */
async function getStemiRecord(req, res) {
  try {
    const stemi_id = parsePositiveInt(req.params.id);
    if (!stemi_id) {
      return res.status(400).json({ success: false, message: 'Invalid STEMI record ID.' });
    }
    const pool = await getPool();

    const tables = [
      'stemi_registry',
      'stemi_administrative',
      'stemi_clinical_assessment',
      'stemi_diagnostics',
      'stemi_treatment_strategy',
      'stemi_hospitalization',
      'stemi_outcomes',
      'stemi_appropriateness'
    ];

    let merged = {};
    for (const table of tables) {
      const result = await pool.request()
        .input('stemi_id', sql.Int, stemi_id)
        .query(`SELECT * FROM [${table}] WHERE [stemi_id] = @stemi_id`);

      if (result.recordset.length > 0) {
        const row = result.recordset[0];
        if (table === 'stemi_outcomes') {
          if (row.death_date) {
            row.death_date = row.death_date instanceof Date ? row.death_date.toISOString().split('T')[0] : String(row.death_date).split('T')[0];
          }
          // Prefix discharge medications to avoid clashing with treatment strategy
          const clashingOutcomes = [
            'beta_blocker', 'calcium_channel_blocker', 'nitrate', 'nicorandil', 'ivabradine', 'ranolazine',
            'trimetazidine', 'aspirin', 'clopidogrel', 'prasugrel', 'ticagrelor', 'statin',
            'statin_10mg', 'statin_20mg', 'statin_40mg', 'statin_80mg', 'gp2b3a', 'bivaluridin'
          ];
          for (const k in row) {
            if (clashingOutcomes.includes(k)) {
              merged[`discharge_${k}`] = row[k];
            } else {
              merged[k] = row[k];
            }
          }
        } else if (table === 'stemi_appropriateness') {
          merged.appropriateness = { ...row };
          merged.stemi_appropriateness = { ...row };
          for (const k in row) {
            if (k !== 'stemi_id' && k !== 'appropriateness_id' && k !== 'created_at' && k !== 'updated_at') {
              merged[`appr_${k}`] = row[k];
            } else {
              merged[k] = row[k];
            }
          }
          const noteAliases = {
            appr_iccu_admission_note: row.iccu_admission_note,
            appr_iccu_transfer_out_note: row.iccu_transfer_out_note,
            appr_thrombolysis_indication_note: row.tlt_note || row.thrombolysis_indication_note,
            appr_ptca_indication_note: row.ptca_note || row.ptca_indication_note,
            appr_invasive_monitoring_note: row.invasive_monitoring_note,
            appr_iabp_indication_note: row.iabp_note || row.iabp_indication_note,
            appr_invasive_ventilation_note: row.invasive_ventilation_note,
            appr_dialysis_indication_note: row.dialysis_note || row.dialysis_indication_note,
            appr_other_procedure_appropriateness_note: row.any_other_procedure_note || row.other_procedure_note,
            appr_cardiac_enzymes_note: row.cardiac_enzymes_note,
            appr_bnp_note: row.bnp_note,
            appr_crp_note: row.crp_note,
            appr_lipid_profile_note: row.lipid_profile_note,
            appr_bedside_echo_note: row.bed_side_echo_note || row.bedside_echo_note,
            appr_chest_xray_note: row.cxr_note || row.chest_xray_note,
            appr_beta_blockers_note: row.beta_blockers_note,
            appr_aspirin_note: row.aspirin_note,
            appr_clopidogrel_note: row.clopidogrel_note,
            appr_ace_inhibitor_note: row.ace_inhibitor_note,
            appr_arb_note: row.arb_note,
            appr_statin_note: row.statin_note,
            appr_diuretic_note: row.diuretic_note,
            appr_lanoxin_note: row.lanoxin_note,
            appr_anticoagulant_note: row.anticoagulant_note,
            appr_amiodarone_note: row.amiodarone_note,
            appr_other_drug_appropriateness_note: row.any_other_drug_note || row.other_drug_note
          };
          Object.assign(merged, noteAliases);
          Object.assign(merged.appropriateness, noteAliases);
        } else if (table === 'stemi_registry') {
          const formatDate = (val) => {
            if (!val) return null;
            if (val instanceof Date) {
              const year = val.getUTCFullYear();
              const month = String(val.getUTCMonth() + 1).padStart(2, '0');
              const day = String(val.getUTCDate()).padStart(2, '0');
              return `${year}-${month}-${day}`;
            }
            if (typeof val === 'string') {
              if (val.includes('T')) return val.split('T')[0];
              const match = val.match(/^(\d{4}-\d{2}-\d{2})/);
              if (match) return match[1];
            }
            return null;
          };
          row.admission_date = formatDate(row.admission_date);
          row.discharge_date = formatDate(row.discharge_date);
          merged = { ...merged, ...row };
        } else {
          merged = { ...merged, ...row };
        }
      }
    }

    if (Object.keys(merged).length === 0) {
      return res.status(404).json({
        success: false,
        message: 'STEMI record not found.'
      });
    }

    // Query follow-up matrix rows
    const resultFollowup = await pool.request()
      .input('stemi_id', sql.Int, stemi_id)
      .query(`SELECT * FROM [stemi_followup] WHERE [stemi_id] = @stemi_id ORDER BY [followup_id] ASC`);

    merged.followup = (resultFollowup.recordset || []).map(r => {
      const formatDate = (val) => {
        if (!val) return null;
        if (val instanceof Date) {
          const year = val.getUTCFullYear();
          const month = String(val.getUTCMonth() + 1).padStart(2, '0');
          const day = String(val.getUTCDate()).padStart(2, '0');
          return `${year}-${month}-${day}`;
        }
        if (typeof val === 'string') {
          if (val.includes('T')) return val.split('T')[0];
          const match = val.match(/^(\d{4}-\d{2}-\d{2})/);
          if (match) return match[1];
        }
        return val;
      };
      return {
        ...r,
        followup_date: formatDate(r.followup_date)
      };
    });

    if (merged.followup && merged.followup.length > 0) {
      const rowWithVisitMode = merged.followup.find(r => r.visit_mode) || merged.followup[0];
      const rowWithInstructions = merged.followup.find(r => r.special_instructions) || merged.followup[0];
      merged.visit_mode = rowWithVisitMode?.visit_mode || 'In-Person';
      merged.special_instructions = rowWithInstructions?.special_instructions || '';
    }

    return res.status(200).json({
      success: true,
      data: merged
    });
  } catch (error) {
    console.error('Error fetching STEMI record:', error);
    return res.status(500).json({
      success: false,
      message: 'Internal server error while fetching STEMI record.'
    });
  }
}

async function fetchStemiFullData(stemi_id) {
  const pool = await getPool();
  const tables = [
    'stemi_registry', 'stemi_administrative', 'stemi_clinical_assessment',
    'stemi_diagnostics', 'stemi_treatment_strategy', 'stemi_hospitalization',
    'stemi_outcomes', 'stemi_appropriateness'
  ];
  let merged = {};
  for (const table of tables) {
    try {
      const res = await pool.request()
        .input('stemi_id', sql.Int, stemi_id)
        .query(`SELECT * FROM [${table}] WHERE [stemi_id] = @stemi_id`);
      if (res.recordset && res.recordset.length > 0) {
        const row = res.recordset[0];
        if (table === 'stemi_outcomes') {
          if (row.death_date) {
            row.death_date = row.death_date instanceof Date ? row.death_date.toISOString().split('T')[0] : String(row.death_date).split('T')[0];
          }
          const clashingOutcomes = [
            'beta_blocker', 'calcium_channel_blocker', 'nitrate', 'nicorandil', 'ivabradine', 'ranolazine',
            'trimetazidine', 'aspirin', 'clopidogrel', 'prasugrel', 'ticagrelor', 'statin',
            'statin_10mg', 'statin_20mg', 'statin_40mg', 'statin_80mg', 'gp2b3a', 'bivaluridin'
          ];
          for (const k in row) {
            if (clashingOutcomes.includes(k)) {
              merged[`discharge_${k}`] = row[k];
            } else {
              merged[k] = row[k];
            }
          }
        } else if (table === 'stemi_appropriateness') {
          for (const k in row) {
            if (k !== 'stemi_id' && k !== 'appropriateness_id' && k !== 'created_at' && k !== 'updated_at') {
              merged[`appr_${k}`] = row[k];
            } else {
              merged[k] = row[k];
            }
          }
          const noteAliases = {
            appr_iccu_admission_note: row.iccu_admission_note,
            appr_iccu_transfer_out_note: row.iccu_transfer_out_note,
            appr_thrombolysis_indication_note: row.tlt_note || row.thrombolysis_indication_note,
            appr_ptca_indication_note: row.ptca_note || row.ptca_indication_note,
            appr_invasive_monitoring_note: row.invasive_monitoring_note,
            appr_iabp_indication_note: row.iabp_note || row.iabp_indication_note,
            appr_invasive_ventilation_note: row.invasive_ventilation_note,
            appr_dialysis_indication_note: row.dialysis_note || row.dialysis_indication_note,
            appr_other_procedure_appropriateness_note: row.any_other_procedure_note || row.other_procedure_note,
            appr_cardiac_enzymes_note: row.cardiac_enzymes_note,
            appr_bnp_note: row.bnp_note,
            appr_crp_note: row.crp_note,
            appr_lipid_profile_note: row.lipid_profile_note,
            appr_bedside_echo_note: row.bed_side_echo_note || row.bedside_echo_note,
            appr_chest_xray_note: row.cxr_note || row.chest_xray_note,
            appr_beta_blockers_note: row.beta_blockers_note,
            appr_aspirin_note: row.aspirin_note,
            appr_clopidogrel_note: row.clopidogrel_note,
            appr_ace_inhibitor_note: row.ace_inhibitor_note,
            appr_arb_note: row.arb_note,
            appr_statin_note: row.statin_note,
            appr_diuretic_note: row.diuretic_note,
            appr_lanoxin_note: row.lanoxin_note,
            appr_anticoagulant_note: row.anticoagulant_note,
            appr_amiodarone_note: row.amiodarone_note,
            appr_other_drug_appropriateness_note: row.any_other_drug_note || row.other_drug_note
          };
          Object.assign(merged, noteAliases);
        } else {
          merged = { ...merged, ...row };
        }
      }
    } catch (tblErr) {
      console.warn(`[fetchStemiFullData] Notice reading table ${table}:`, tblErr.message);
    }
  }
  return merged.stemi_id ? merged : null;
}

/**
 * PUT /api/stemi/:id - Update existing STEMI record
 */
async function updateStemiRecord(req, res) {
  let transaction;
  try {
    const stemi_id = parsePositiveInt(req.params.id);
    if (!stemi_id) {
      return res.status(400).json({ success: false, message: 'Invalid STEMI record ID.' });
    }
    const payload = req.body || {};
    const isDraft = payload.status === 'draft' || payload.isDraft === true;
    if (!isDraft) {
      const perms = await getPermissionsMapForUser(req.user);
      if (!perms?.STEMI_REGISTRY?.can_approve) {
        return res.status(403).json({
          success: false,
          error: 'FORBIDDEN',
          message: 'Approval permission (STEMI_REGISTRY:approve) is required to finalize a STEMI record.'
        });
      }
    }
    const oldRecord = await fetchStemiFullData(stemi_id);
    if (!oldRecord || !oldRecord.stemi_id) {
      return res.status(404).json({ success: false, message: `STEMI record #${stemi_id} not found.` });
    }
    if (oldRecord.is_deleted === 1 || oldRecord.is_deleted === true || oldRecord.status === 1) {
      return res.status(409).json({ success: false, message: `STEMI record #${stemi_id} is deleted and cannot be edited until restored.` });
    }

    const getVal = (k, def = null) => {
      if (k in payload && payload[k] !== undefined) {
        return val(payload, k, def);
      }
      return oldRecord?.[k] !== undefined ? oldRecord[k] : def;
    };

    const getStr = (k, def = null, alias = null) => {
      if (k in payload && payload[k] !== undefined) {
        return strVal(payload, k, def);
      }
      if (alias && alias in payload && payload[alias] !== undefined) {
        return strVal(payload, alias, def);
      }
      if (oldRecord?.[k] !== undefined && oldRecord?.[k] !== null) {
        return String(oldRecord[k]).trim();
      }
      if (alias && oldRecord?.[alias] !== undefined && oldRecord?.[alias] !== null) {
        return String(oldRecord[alias]).trim();
      }
      return def;
    };

    const admission_date = getVal('admission_date');
    const discharge_date = getVal('discharge_date');
    if (admission_date && !parseSqlDate(admission_date)) {
      return res.status(400).json({ success: false, message: 'Invalid Admission date provided.' });
    }
    if (discharge_date && !parseSqlDate(discharge_date)) {
      return res.status(400).json({ success: false, message: 'Invalid Discharge date provided.' });
    }
    if (admission_date && discharge_date && new Date(discharge_date) < new Date(admission_date)) {
      return res.status(400).json({
        success: false,
        message: 'Discharge date cannot be earlier than Admission date.'
      });
    }

    const death = getStr('death');
    const rawDeathDate = getVal('death_date');
    let deathDate = null;
    if (death === 'Yes') {
      if (rawDeathDate) {
        const dDate = new Date(rawDeathDate);
        if (isNaN(dDate.getTime())) {
          return res.status(400).json({ success: false, message: 'Invalid Date of Death provided.' });
        }
        const today = new Date();
        today.setHours(23, 59, 59, 999);
        if (dDate > today) {
          return res.status(400).json({ success: false, message: 'Date of Death cannot be in the future.' });
        }
        deathDate = rawDeathDate;
      }
    }

    const pool = await getPool();
    transaction = new sql.Transaction(pool);
    await transaction.begin(sql.ISOLATION_LEVEL.READ_COMMITTED);

    const hasStatusColRes = await transaction.request().query(
      `SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID('dbo.stemi_registry') AND name = 'status'`
    );
    const hasStatusCol = hasStatusColRes.recordset.length > 0;

    let updateAcsNo = getVal('acs_no') || oldRecord?.acs_no;
    if (getVal('acs_no')) {
      const dupCheck = await transaction.request()
        .input('candidate_acs', sql.VarChar(50), updateAcsNo)
        .input('current_stemi_id', sql.Int, stemi_id)
        .query(`SELECT 1 FROM [dbo].[stemi_registry] WHERE [acs_no] = @candidate_acs AND [stemi_id] <> @current_stemi_id`);
      if (dupCheck.recordset.length > 0) {
        await transaction.rollback();
        return res.status(409).json({
          success: false,
          message: `A STEMI record with ACS No "${updateAcsNo}" already exists.`
        });
      }
    }

    // 1. UPDATE stemi_registry
    const reqReg = new sql.Request(transaction);
    reqReg.input('stemi_id', sql.Int, stemi_id);
    reqReg.input('acs_no', sql.VarChar(50), updateAcsNo || null);
    reqReg.input('ip_no', sql.VarChar(30), getVal('ip_no') || oldRecord?.ip_no || null);
    reqReg.input('admission_date', sql.Date, parseSqlDate(admission_date) || parseSqlDate(oldRecord?.admission_date));
    reqReg.input(
      'discharge_date',
      sql.Date,
      'discharge_date' in payload ? parseSqlDate(payload.discharge_date) : parseSqlDate(oldRecord?.discharge_date)
    );
    reqReg.input('primary_consultant', sql.VarChar(150), getVal('primary_consultant') || oldRecord?.primary_consultant || null);
    reqReg.input('admission_type', sql.VarChar(50), getVal('admission_type', oldRecord?.admission_type || null));
    reqReg.input('admission_reason', sql.NVarChar(sql.MAX), getVal('admission_reason', oldRecord?.admission_reason || null));
    if (hasStatusCol) {
      reqReg.input('status', sql.Int, payload.status === 'draft' || payload.isDraft ? 2 : 0);
    }

    await reqReg.query(`
      UPDATE [stemi_registry]
      SET [acs_no] = COALESCE(@acs_no, [acs_no]), [ip_no] = COALESCE(@ip_no, [ip_no]), [admission_date] = COALESCE(@admission_date, [admission_date]),
          [discharge_date] = @discharge_date, [primary_consultant] = COALESCE(@primary_consultant, [primary_consultant]), [admission_type] = @admission_type, [admission_reason] = @admission_reason,
          ${hasStatusCol ? '[status] = @status,' : ''} [updated_at] = GETDATE()
      WHERE [stemi_id] = @stemi_id;
    `);

    // 2. UPDATE stemi_administrative
    const reqAdmin = new sql.Request(transaction);
    reqAdmin.input('stemi_id', sql.Int, stemi_id);
    reqAdmin.input('hypertension', sql.NVarChar(7), getStr('hypertension'));
    reqAdmin.input('diabetes', sql.NVarChar(7), getStr('diabetes'));
    reqAdmin.input('smoking', sql.NVarChar(7), getStr('smoking'));
    reqAdmin.input('renal_failure', sql.NVarChar(7), getStr('renal_failure'));
    reqAdmin.input('copd', sql.NVarChar(7), getStr('copd'));
    reqAdmin.input('cva', sql.NVarChar(7), getStr('cva'));
    reqAdmin.input('prior_acs', sql.NVarChar(7), getStr('prior_acs'));
    reqAdmin.input('prior_ptca', sql.NVarChar(7), getStr('prior_ptca'));
    reqAdmin.input('prior_cabg', sql.NVarChar(7), getStr('prior_cabg'));
    reqAdmin.input('other_background', sql.VarChar(255), getVal('other_background'));
    reqAdmin.input('insurance_mode', sql.NVarChar(50), getVal('insurance_mode'));

    await reqAdmin.query(`
      UPDATE [stemi_administrative]
      SET [hypertension] = @hypertension, [diabetes] = @diabetes, [smoking] = @smoking,
          [renal_failure] = @renal_failure, [copd] = @copd, [cva] = @cva,
          [prior_acs] = @prior_acs, [prior_ptca] = @prior_ptca, [prior_cabg] = @prior_cabg,
          [other_background] = @other_background, [insurance_mode] = @insurance_mode, [updated_at] = GETDATE()
      WHERE [stemi_id] = @stemi_id;
    `);

    // 3. UPDATE stemi_clinical_assessment
    const reqClinical = new sql.Request(transaction);
    reqClinical.input('stemi_id', sql.Int, stemi_id);
    reqClinical.input('typical_angina', sql.NVarChar(3), getStr('typical_angina'));
    reqClinical.input('atypical_chest_pain', sql.NVarChar(3), getStr('atypical_chest_pain'));
    reqClinical.input('breathlessness', sql.NVarChar(3), getStr('breathlessness'));
    reqClinical.input('syncope_presyncope', sql.NVarChar(3), getStr('syncope_presyncope'));
    reqClinical.input('pulse_rate', sql.Int, getVal('pulse_rate') ? parseInt(getVal('pulse_rate'), 10) : null);
    reqClinical.input('systolic_bp', sql.Int, getVal('systolic_bp') ? parseInt(getVal('systolic_bp'), 10) : null);
    reqClinical.input('diastolic_bp', sql.Int, getVal('diastolic_bp') ? parseInt(getVal('diastolic_bp'), 10) : null);
    reqClinical.input('age_gt_75', sql.NVarChar(3), getStr('age_gt_75'));
    reqClinical.input('age_65_to_74', sql.NVarChar(3), getStr('age_65_to_74'));
    reqClinical.input('history_dm_htn_angina', sql.NVarChar(3), getStr('history_dm_htn_angina'));
    reqClinical.input('sbp_lt_100', sql.NVarChar(3), getStr('sbp_lt_100'));
    reqClinical.input('heart_rate_gt_100', sql.NVarChar(3), getStr('heart_rate_gt_100'));
    reqClinical.input('killip_class_ii_to_iv', sql.NVarChar(3), getStr('killip_class_ii_to_iv'));
    reqClinical.input('anterior_mi_or_lbbb', sql.NVarChar(3), getStr('anterior_mi_or_lbbb'));
    reqClinical.input('weight_lt_67kg', sql.NVarChar(3), getStr('weight_lt_67kg'));
    reqClinical.input('reperfusion_gt_4hrs', sql.NVarChar(3), getStr('reperfusion_gt_4hrs'));
    reqClinical.input('st_deviation_at_admission', sql.NVarChar(10), getStr('st_deviation_at_admission'));
    reqClinical.input('lvf', sql.NVarChar(3), getStr('lvf'));
    reqClinical.input('vt_vf', sql.NVarChar(3), getStr('vt_vf'));
    reqClinical.input('bbb_chb', sql.NVarChar(3), getStr('bbb_chb'));
    reqClinical.input('elevated_bnp', sql.NVarChar(3), getStr('elevated_bnp'));
    reqClinical.input('elevated_crp', sql.NVarChar(3), getStr('elevated_crp'));
    reqClinical.input('timi_total_score', sql.Int, getVal('timi_total_score') !== null ? parseInt(getVal('timi_total_score'), 10) : 0);

    await reqClinical.query(`
      UPDATE [stemi_clinical_assessment]
      SET [typical_angina] = @typical_angina, [atypical_chest_pain] = @atypical_chest_pain,
          [breathlessness] = @breathlessness, [syncope_presyncope] = @syncope_presyncope,
          [pulse_rate] = @pulse_rate, [systolic_bp] = @systolic_bp, [diastolic_bp] = @diastolic_bp,
          [age_gt_75] = @age_gt_75, [age_65_to_74] = @age_65_to_74, [history_dm_htn_angina] = @history_dm_htn_angina,
          [sbp_lt_100] = @sbp_lt_100, [heart_rate_gt_100] = @heart_rate_gt_100,
          [killip_class_ii_to_iv] = @killip_class_ii_to_iv, [anterior_mi_or_lbbb] = @anterior_mi_or_lbbb,
          [weight_lt_67kg] = @weight_lt_67kg, [reperfusion_gt_4hrs] = @reperfusion_gt_4hrs,
          [st_deviation_at_admission] = @st_deviation_at_admission,
          [lvf] = @lvf, [vt_vf] = @vt_vf, [bbb_chb] = @bbb_chb, [elevated_bnp] = @elevated_bnp,
          [elevated_crp] = @elevated_crp, [timi_total_score] = @timi_total_score, [updated_at] = GETDATE()
      WHERE [stemi_id] = @stemi_id;
    `);

    // 4. UPDATE stemi_treatment_strategy
    const reqTx = new sql.Request(transaction);
    reqTx.input('stemi_id', sql.Int, stemi_id);
    reqTx.input('pami', sql.NVarChar(3), getStr('pami'));
    reqTx.input('thrombolysis', sql.NVarChar(3), getStr('thrombolysis'));
    reqTx.input('conservative', sql.NVarChar(3), getStr('conservative'));
    reqTx.input('none', sql.NVarChar(10), getStr('none'));
    reqTx.input('door_to_balloon_time', sql.Int, getVal('door_to_balloon_time') ? parseInt(getVal('door_to_balloon_time'), 10) : null);
    reqTx.input('vessel_lmca', sql.NVarChar(3), getStr('vessel_lmca'));
    reqTx.input('vessel_lad', sql.NVarChar(3), getStr('vessel_lad'));
    reqTx.input('vessel_diagonal', sql.NVarChar(3), getStr('vessel_diagonal'));
    reqTx.input('vessel_lcx', sql.NVarChar(3), getStr('vessel_lcx'));
    reqTx.input('vessel_ramus', sql.NVarChar(3), getStr('vessel_ramus'));
    reqTx.input('vessel_om', sql.NVarChar(3), getStr('vessel_om'));
    reqTx.input('vessel_rca', sql.NVarChar(3), getStr('vessel_rca'));
    reqTx.input('vessel_pda', sql.NVarChar(3), getStr('vessel_pda'));
    reqTx.input('vessel_segment', sql.VarChar(100), getVal('vessel_segment'));
    reqTx.input('thrombosuction_done', sql.NVarChar(3), getStr('thrombosuction_done'));
    reqTx.input('thrombosuction_not_done', sql.NVarChar(3), getStr('thrombosuction_not_done'));
    reqTx.input('stent_bms', sql.NVarChar(3), getStr('stent_bms'));
    reqTx.input('stent_des', sql.NVarChar(3), getStr('stent_des'));
    reqTx.input('stent_diameter', sql.Decimal(5, 2), getVal('stent_diameter') ? parseFloat(getVal('stent_diameter')) : null);
    reqTx.input('stent_length', sql.Decimal(5, 2), getVal('stent_length') ? parseFloat(getVal('stent_length')) : null);
    reqTx.input('procedural_success', sql.NVarChar(3), getStr('procedural_success'));
    reqTx.input('timi_flow', sql.TinyInt, getVal('timi_flow') !== null && getVal('timi_flow') !== undefined ? parseInt(getVal('timi_flow'), 10) : null);
    reqTx.input('complication_none', sql.NVarChar(3), getStr('complication_none'));
    reqTx.input('complication_tamponade', sql.NVarChar(3), getStr('complication_tamponade'));
    reqTx.input('complication_major_bleed', sql.NVarChar(3), getStr('complication_major_bleed'));
    reqTx.input('complication_stroke', sql.NVarChar(3), getStr('complication_stroke'));
    reqTx.input('complication_stent_thrombosis', sql.NVarChar(3), getStr('complication_stent_thrombosis'));
    reqTx.input('complication_mi', sql.NVarChar(3), getStr('complication_mi'));
    reqTx.input('complication_death', sql.NVarChar(3), getStr('complication_death'));
    reqTx.input('complication_emergency_cabg', sql.NVarChar(3), getStr('complication_emergency_cabg'));
    reqTx.input('door_to_needle_time', sql.Int, getVal('door_to_needle_time') ? parseInt(getVal('door_to_needle_time'), 10) : null);
    reqTx.input('drug_stk', sql.NVarChar(3), getStr('drug_stk'));
    reqTx.input('drug_uk', sql.NVarChar(3), getStr('drug_uk'));
    reqTx.input('drug_reteplase', sql.NVarChar(3), getStr('drug_reteplase'));
    reqTx.input('drug_tenecteplase', sql.NVarChar(3), getStr('drug_tenecteplase'));
    reqTx.input('thrombolysis_dose', sql.VarChar(100), getVal('thrombolysis_dose'));
    reqTx.input('heparin_ufh_iv', sql.NVarChar(3), getStr('heparin_ufh_iv'));
    reqTx.input('heparin_ufh_sc', sql.NVarChar(3), getStr('heparin_ufh_sc'));
    reqTx.input('heparin_lmwh', sql.NVarChar(3), getStr('heparin_lmwh'));
    reqTx.input('heparin_ufh_iv_sc', sql.NVarChar(3), getStr('heparin_ufh_iv_sc'));
    reqTx.input('heparin_ufh_iv_lmwh', sql.NVarChar(3), getStr('heparin_ufh_iv_lmwh'));
    reqTx.input('statin', sql.NVarChar(3), getStr('statin'));
    reqTx.input('statin_10mg', sql.NVarChar(3), getStr('statin_10mg'));
    reqTx.input('statin_20mg', sql.NVarChar(3), getStr('statin_20mg'));
    reqTx.input('statin_40mg', sql.NVarChar(3), getStr('statin_40mg'));
    reqTx.input('statin_80mg', sql.NVarChar(3), getStr('statin_80mg'));
    reqTx.input('other_drugs', sql.VarChar(255), getVal('other_drugs'));
    reqTx.input('cag', sql.NVarChar(3), getStr('cag'));
    reqTx.input('iabp', sql.NVarChar(3), getStr('iabp'));
    reqTx.input('invasive_ventilation', sql.NVarChar(3), getStr('invasive_ventilation'));
    reqTx.input('ptca', sql.NVarChar(3), getStr('ptca'));
    reqTx.input('cabg', sql.NVarChar(3), getStr('cabg'));
    reqTx.input('other_procedure', sql.VarChar(255), getVal('other_procedure'));

    await reqTx.query(`
      UPDATE [stemi_treatment_strategy]
      SET [pami] = @pami, [thrombolysis] = @thrombolysis, [conservative] = @conservative, [none] = @none,
          [door_to_balloon_time] = @door_to_balloon_time, [vessel_lmca] = @vessel_lmca,
          [vessel_lad] = @vessel_lad, [vessel_diagonal] = @vessel_diagonal, [vessel_lcx] = @vessel_lcx,
          [vessel_ramus] = @vessel_ramus, [vessel_om] = @vessel_om, [vessel_rca] = @vessel_rca,
          [vessel_pda] = @vessel_pda, [vessel_segment] = @vessel_segment,
          [thrombosuction_done] = @thrombosuction_done, [thrombosuction_not_done] = @thrombosuction_not_done,
          [stent_bms] = @stent_bms, [stent_des] = @stent_des, [stent_diameter] = @stent_diameter,
          [stent_length] = @stent_length, [procedural_success] = @procedural_success, [timi_flow] = @timi_flow,
          [complication_none] = @complication_none, [complication_tamponade] = @complication_tamponade,
          [complication_major_bleed] = @complication_major_bleed, [complication_stroke] = @complication_stroke,
          [complication_stent_thrombosis] = @complication_stent_thrombosis, [complication_mi] = @complication_mi,
          [complication_death] = @complication_death, [complication_emergency_cabg] = @complication_emergency_cabg,
          [door_to_needle_time] = @door_to_needle_time, [drug_stk] = @drug_stk, [drug_uk] = @drug_uk,
          [drug_reteplase] = @drug_reteplase, [drug_tenecteplase] = @drug_tenecteplase,
          [thrombolysis_dose] = @thrombolysis_dose,
          [heparin_ufh_iv] = @heparin_ufh_iv, [heparin_ufh_sc] = @heparin_ufh_sc, [heparin_lmwh] = @heparin_lmwh,
          [heparin_ufh_iv_sc] = @heparin_ufh_iv_sc, [heparin_ufh_iv_lmwh] = @heparin_ufh_iv_lmwh,
          [statin] = @statin, [statin_10mg] = @statin_10mg,
          [statin_20mg] = @statin_20mg, [statin_40mg] = @statin_40mg, [statin_80mg] = @statin_80mg,
          [other_drugs] = @other_drugs, [cag] = @cag, [iabp] = @iabp, [invasive_ventilation] = @invasive_ventilation,
          [ptca] = @ptca, [cabg] = @cabg, [other_procedure] = @other_procedure, [updated_at] = GETDATE()
      WHERE [stemi_id] = @stemi_id;
    `);

    // 5. UPDATE stemi_diagnostics
    const reqDiag = new sql.Request(transaction);
    reqDiag.input('stemi_id', sql.Int, stemi_id);
    reqDiag.input('bedside_echo', sql.NVarChar(3), getStr('bedside_echo'));
    reqDiag.input('departmental_echo', sql.NVarChar(3), getStr('departmental_echo'));
    reqDiag.input('stress_testing', sql.NVarChar(3), getStr('stress_testing'));
    reqDiag.input('lipid_profile', sql.NVarChar(3), getStr('lipid_profile'));
    reqDiag.input('bnp', sql.NVarChar(3), getStr('bnp'));
    reqDiag.input('crp', sql.NVarChar(3), getStr('crp'));
    reqDiag.input('troponin_test', sql.NVarChar(3), getStr('troponin_test'));
    reqDiag.input('cpk_ckmb', sql.NVarChar(3), getStr('cpk_ckmb'));
    reqDiag.input('rft', sql.NVarChar(3), getStr('rft'));
    reqDiag.input('lft', sql.NVarChar(3), getStr('lft'));
    reqDiag.input('electrolytes', sql.NVarChar(3), getStr('electrolytes'));
    reqDiag.input('hemogram', sql.NVarChar(3), getStr('hemogram'));
    reqDiag.input('cxr', sql.NVarChar(3), getStr('cxr'));
    reqDiag.input('diagnostic_other', sql.VarChar(255), getVal('diagnostic_other'));
    reqDiag.input('ecg_heart_rate', sql.Int, getVal('ecg_heart_rate') ? parseInt(getVal('ecg_heart_rate'), 10) : null);
    reqDiag.input('av_block_none', sql.NVarChar(3), getStr('av_block_none'));
    reqDiag.input('av_block_first_degree', sql.NVarChar(3), getStr('av_block_first_degree'));
    reqDiag.input('av_block_second_degree', sql.NVarChar(3), getStr('av_block_second_degree'));
    reqDiag.input('av_block_chb', sql.NVarChar(3), getStr('av_block_chb'));
    reqDiag.input('bbb_none', sql.NVarChar(3), getStr('bbb_none'));
    reqDiag.input('bbb_rbbb', sql.NVarChar(3), getStr('bbb_rbbb'));
    reqDiag.input('bbb_lbbb', sql.NVarChar(3), getStr('bbb_lbbb'));
    reqDiag.input('bbb_indeterminate', sql.NVarChar(3), getStr('bbb_indeterminate'));
    reqDiag.input('qwaves_none', sql.NVarChar(3), getStr('qwaves_none'));
    reqDiag.input('qwaves_inferior', sql.NVarChar(3), getStr('qwaves_inferior'));
    reqDiag.input('qwaves_anteroseptal', sql.NVarChar(3), getStr('qwaves_anteroseptal'));
    reqDiag.input('qwaves_anterior', sql.NVarChar(3), getStr('qwaves_anterior'));
    reqDiag.input('qwaves_anterolateral', sql.NVarChar(3), getStr('qwaves_anterolateral'));
    reqDiag.input('qwaves_lateral', sql.NVarChar(3), getStr('qwaves_lateral'));
    reqDiag.input('st_depression_none', sql.NVarChar(3), getStr('st_depression_none'));
    reqDiag.input('st_depression_inferior', sql.NVarChar(3), getStr('st_depression_inferior'));
    reqDiag.input('st_depression_anteroseptal', sql.NVarChar(3), getStr('st_depression_anteroseptal'));
    reqDiag.input('st_depression_anterior', sql.NVarChar(3), getStr('st_depression_anterior'));
    reqDiag.input('st_depression_anterolateral', sql.NVarChar(3), getStr('st_depression_anterolateral'));
    reqDiag.input('st_depression_lateral', sql.NVarChar(3), getStr('st_depression_lateral'));
    reqDiag.input('t_inversion_none', sql.NVarChar(3), getStr('t_inversion_none'));
    reqDiag.input('t_inversion_inferior', sql.NVarChar(3), getStr('t_inversion_inferior'));
    reqDiag.input('t_inversion_anteroseptal', sql.NVarChar(3), getStr('t_inversion_anteroseptal'));
    reqDiag.input('t_inversion_anterior', sql.NVarChar(3), getStr('t_inversion_anterior'));
    reqDiag.input('t_inversion_anterolateral', sql.NVarChar(3), getStr('t_inversion_anterolateral'));
    reqDiag.input('t_inversion_lateral', sql.NVarChar(3), getStr('t_inversion_lateral'));
    reqDiag.input('rhythm_nsr', sql.NVarChar(3), getStr('rhythm_nsr'));
    reqDiag.input('rhythm_af', sql.NVarChar(3), getStr('rhythm_af'));
    reqDiag.input('rhythm_svt', sql.NVarChar(3), getStr('rhythm_svt'));
    reqDiag.input('rhythm_vt', sql.NVarChar(3), getStr('rhythm_vt'));
    reqDiag.input('rhythm_vf', sql.NVarChar(3), getStr('rhythm_vf'));
    reqDiag.input('ecg_other', sql.NVarChar(sql.MAX), getVal('ecg_other'));
    reqDiag.input('echo_ef', sql.Decimal(5, 2), getVal('echo_ef') ? parseFloat(getVal('echo_ef')) : null);
    reqDiag.input('lv_function_normal', sql.NVarChar(3), getStr('lv_function_normal'));
    reqDiag.input('lv_function_mild_lvd', sql.NVarChar(3), getStr('lv_function_mild_lvd'));
    reqDiag.input('lv_function_moderate_lvd', sql.NVarChar(3), getStr('lv_function_moderate_lvd'));
    reqDiag.input('lv_function_severe_lvd', sql.NVarChar(3), getStr('lv_function_severe_lvd'));
    reqDiag.input('rwma_lad', sql.NVarChar(3), getStr('rwma_lad'));
    reqDiag.input('rwma_rca', sql.NVarChar(3), getStr('rwma_rca'));
    reqDiag.input('rwma_lcx', sql.NVarChar(3), getStr('rwma_lcx'));
    reqDiag.input('mr_none', sql.NVarChar(3), getStr('mr_none'));
    reqDiag.input('mr_mild', sql.NVarChar(3), getStr('mr_mild'));
    reqDiag.input('mr_moderate', sql.NVarChar(3), getStr('mr_moderate'));
    reqDiag.input('mr_severe', sql.NVarChar(3), getStr('mr_severe'));
    reqDiag.input('echo_e', sql.Decimal(6, 2), getVal('echo_e') ? parseFloat(getVal('echo_e')) : null);
    reqDiag.input('echo_a', sql.Decimal(6, 2), getVal('echo_a') ? parseFloat(getVal('echo_a')) : null);
    reqDiag.input('echo_dt', sql.Decimal(6, 2), getVal('echo_dt') ? parseFloat(getVal('echo_dt')) : null);
    reqDiag.input('echo_e_prime', sql.Decimal(6, 2), getVal('echo_e_prime') ? parseFloat(getVal('echo_e_prime')) : null);
    reqDiag.input('echo_tapsv', sql.Decimal(6, 2), getVal('echo_tapsv') ? parseFloat(getVal('echo_tapsv')) : null);
    reqDiag.input('echo_other', sql.NVarChar(sql.MAX), getVal('echo_other'));
    reqDiag.input('hemoglobin', sql.Decimal(5, 2), getVal('hemoglobin') ? parseFloat(getVal('hemoglobin')) : null);
    reqDiag.input('creatinine', sql.Decimal(6, 2), getVal('creatinine') ? parseFloat(getVal('creatinine')) : null);
    reqDiag.input('troponin_i', sql.VarChar(50), toStr(getVal('troponin_i')));
    reqDiag.input('cpk', sql.VarChar(50), toStr(getVal('cpk')));
    reqDiag.input('ck_mb', sql.VarChar(50), toStr(getVal('ck_mb')));
    reqDiag.input('sodium', sql.Decimal(5, 2), getVal('sodium') ? parseFloat(getVal('sodium')) : null);
    reqDiag.input('potassium', sql.Decimal(5, 2), getVal('potassium') ? parseFloat(getVal('potassium')) : null);
    reqDiag.input('rbs_admission', sql.Decimal(6, 2), getVal('rbs_admission') ? parseFloat(getVal('rbs_admission')) : null);
    reqDiag.input('angiogram_done', sql.NVarChar(3), getStr('angiogram_done'));
    reqDiag.input('angiogram_normal', sql.NVarChar(3), getStr('angiogram_normal'));
    reqDiag.input('angiogram_1vd', sql.NVarChar(3), getStr('angiogram_1vd'));
    reqDiag.input('angiogram_2vd', sql.NVarChar(3), getStr('angiogram_2vd'));
    reqDiag.input('angiogram_3vd', sql.NVarChar(3), getStr('angiogram_3vd'));
    reqDiag.input('angiogram_lmca', sql.NVarChar(3), getStr('angiogram_lmca'));

    await reqDiag.query(`
      UPDATE [stemi_diagnostics]
      SET [bedside_echo] = @bedside_echo, [departmental_echo] = @departmental_echo,
          [stress_testing] = @stress_testing, [lipid_profile] = @lipid_profile,
          [bnp] = @bnp, [crp] = @crp, [troponin_test] = @troponin_test, [cpk_ckmb] = @cpk_ckmb,
          [rft] = @rft, [lft] = @lft, [electrolytes] = @electrolytes, [hemogram] = @hemogram,
          [cxr] = @cxr, [diagnostic_other] = @diagnostic_other, [ecg_heart_rate] = @ecg_heart_rate,
          [av_block_none] = @av_block_none, [av_block_first_degree] = @av_block_first_degree,
          [av_block_second_degree] = @av_block_second_degree, [av_block_chb] = @av_block_chb,
          [bbb_none] = @bbb_none, [bbb_rbbb] = @bbb_rbbb, [bbb_lbbb] = @bbb_lbbb, [bbb_indeterminate] = @bbb_indeterminate,
          [qwaves_none] = @qwaves_none, [qwaves_inferior] = @qwaves_inferior, [qwaves_anteroseptal] = @qwaves_anteroseptal,
          [qwaves_anterior] = @qwaves_anterior, [qwaves_anterolateral] = @qwaves_anterolateral, [qwaves_lateral] = @qwaves_lateral,
          [st_depression_none] = @st_depression_none, [st_depression_inferior] = @st_depression_inferior,
          [st_depression_anteroseptal] = @st_depression_anteroseptal, [st_depression_anterior] = @st_depression_anterior,
          [st_depression_anterolateral] = @st_depression_anterolateral, [st_depression_lateral] = @st_depression_lateral,
          [t_inversion_none] = @t_inversion_none, [t_inversion_inferior] = @t_inversion_inferior,
          [t_inversion_anteroseptal] = @t_inversion_anteroseptal, [t_inversion_anterior] = @t_inversion_anterior,
          [t_inversion_anterolateral] = @t_inversion_anterolateral, [t_inversion_lateral] = @t_inversion_lateral,
          [rhythm_nsr] = @rhythm_nsr, [rhythm_af] = @rhythm_af, [rhythm_svt] = @rhythm_svt,
          [rhythm_vt] = @rhythm_vt, [rhythm_vf] = @rhythm_vf, [ecg_other] = @ecg_other,
          [echo_ef] = @echo_ef, [lv_function_normal] = @lv_function_normal, [lv_function_mild_lvd] = @lv_function_mild_lvd,
          [lv_function_moderate_lvd] = @lv_function_moderate_lvd, [lv_function_severe_lvd] = @lv_function_severe_lvd,
          [rwma_lad] = @rwma_lad, [rwma_rca] = @rwma_rca, [rwma_lcx] = @rwma_lcx,
          [mr_none] = @mr_none, [mr_mild] = @mr_mild, [mr_moderate] = @mr_moderate, [mr_severe] = @mr_severe,
          [echo_e] = @echo_e, [echo_a] = @echo_a, [echo_dt] = @echo_dt, [echo_e_prime] = @echo_e_prime,
          [echo_tapsv] = @echo_tapsv, [echo_other] = @echo_other, [hemoglobin] = @hemoglobin,
          [creatinine] = @creatinine, [troponin_i] = @troponin_i, [cpk] = @cpk, [ck_mb] = @ck_mb,
          [sodium] = @sodium, [potassium] = @potassium, [rbs_admission] = @rbs_admission,
          [angiogram_done] = @angiogram_done, [angiogram_normal] = @angiogram_normal,
          [angiogram_1vd] = @angiogram_1vd, [angiogram_2vd] = @angiogram_2vd,
          [angiogram_3vd] = @angiogram_3vd, [angiogram_lmca] = @angiogram_lmca, [updated_at] = GETDATE()
      WHERE [stemi_id] = @stemi_id;
    `);

    // 6. UPDATE stemi_outcomes
    const reqOutcomes = new sql.Request(transaction);
    reqOutcomes.input('stemi_id', sql.Int, stemi_id);
    reqOutcomes.input('death', sql.NVarChar(3), death);
    reqOutcomes.input('death_date', sql.Date, deathDate ? new Date(deathDate) : null);
    reqOutcomes.input('stemi_for_nonstemi', sql.NVarChar(3), getStr('stemi_for_nonstemi'));
    reqOutcomes.input('remi_for_stemi', sql.NVarChar(3), getStr('remi_for_stemi'));
    reqOutcomes.input('revascularization_recurrent_ischemia', sql.NVarChar(3), getStr('revascularization_recurrent_ischemia'));
    reqOutcomes.input('cva_thrombotic', sql.NVarChar(3), getStr('cva_thrombotic'));
    reqOutcomes.input('cva_hemorrhagic', sql.NVarChar(3), getStr('cva_hemorrhagic'));
    reqOutcomes.input('major_bleeding', sql.NVarChar(3), getStr('major_bleeding'));
    reqOutcomes.input('outcome_none', sql.NVarChar(10), getStr('outcome_none'));
    reqOutcomes.input('outcome_other', sql.VarChar(255), getVal('outcome_other'));
    reqOutcomes.input('beta_blocker', sql.NVarChar(3), getStr('discharge_beta_blocker'));
    reqOutcomes.input('calcium_channel_blocker', sql.NVarChar(3), getStr('discharge_calcium_channel_blocker'));
    reqOutcomes.input('nitrate', sql.NVarChar(3), getStr('discharge_nitrate'));
    reqOutcomes.input('nicorandil', sql.NVarChar(3), getStr('discharge_nicorandil'));
    reqOutcomes.input('ivabradine', sql.NVarChar(3), getStr('discharge_ivabradine'));
    reqOutcomes.input('ranolazine', sql.NVarChar(3), getStr('discharge_ranolazine'));
    reqOutcomes.input('trimetazidine', sql.NVarChar(3), getStr('discharge_trimetazidine'));
    reqOutcomes.input('aspirin', sql.NVarChar(3), getStr('discharge_aspirin'));
    reqOutcomes.input('clopidogrel', sql.NVarChar(3), getStr('discharge_clopidogrel'));
    reqOutcomes.input('prasugrel', sql.NVarChar(3), getStr('discharge_prasugrel'));
    reqOutcomes.input('ticagrelor', sql.NVarChar(3), getStr('discharge_ticagrelor'));
    reqOutcomes.input('statin', sql.NVarChar(3), getStr('discharge_statin'));
    reqOutcomes.input('statin_10mg', sql.NVarChar(3), getStr('discharge_statin_10mg'));
    reqOutcomes.input('statin_20mg', sql.NVarChar(3), getStr('discharge_statin_20mg'));
    reqOutcomes.input('statin_40mg', sql.NVarChar(3), getStr('discharge_statin_40mg'));
    reqOutcomes.input('statin_80mg', sql.NVarChar(3), getStr('discharge_statin_80mg'));
    reqOutcomes.input('discharge_other_medication', sql.VarChar(255), getVal('discharge_other_medication'));

    await reqOutcomes.query(`
      UPDATE [stemi_outcomes]
      SET [death] = @death, [death_date] = @death_date, [stemi_for_nonstemi] = @stemi_for_nonstemi, [remi_for_stemi] = @remi_for_stemi,
          [revascularization_recurrent_ischemia] = @revascularization_recurrent_ischemia,
          [cva_thrombotic] = @cva_thrombotic, [cva_hemorrhagic] = @cva_hemorrhagic, [major_bleeding] = @major_bleeding,
          [outcome_none] = @outcome_none,
          [outcome_other] = @outcome_other, [beta_blocker] = @beta_blocker,
          [calcium_channel_blocker] = @calcium_channel_blocker, [nitrate] = @nitrate, [nicorandil] = @nicorandil,
          [ivabradine] = @ivabradine, [ranolazine] = @ranolazine, [trimetazidine] = @trimetazidine,
          [aspirin] = @aspirin, [clopidogrel] = @clopidogrel, [prasugrel] = @prasugrel, [ticagrelor] = @ticagrelor,
          [statin] = @statin, [statin_10mg] = @statin_10mg, [statin_20mg] = @statin_20mg,
          [statin_40mg] = @statin_40mg, [statin_80mg] = @statin_80mg,
          [discharge_other_medication] = @discharge_other_medication, [updated_at] = GETDATE()
      WHERE [stemi_id] = @stemi_id;
    `);

    // 7. UPDATE stemi_hospitalization
    const reqHosp = new sql.Request(transaction);
    reqHosp.input('stemi_id', sql.Int, stemi_id);
    reqHosp.input('iccu_hours', sql.Decimal(6, 2), parseNullableFloat(getVal('iccu_hours')));
    reqHosp.input('stepdown_icu_hours', sql.Decimal(6, 2), parseNullableFloat(getVal('stepdown_icu_hours')));
    reqHosp.input('floor_days', sql.Decimal(6, 2), parseNullableFloat(getVal('floor_days')));
    reqHosp.input('total_hospital_stay_days', sql.Decimal(6, 2), parseNullableFloat(getVal('total_hospital_stay_days')));
    reqHosp.input('bed_charges', sql.Decimal(12, 2), parseNullableFloat(getVal('bed_charges')));
    reqHosp.input('drugs_disposables_cost', sql.Decimal(12, 2), parseNullableFloat(getVal('drugs_disposables_cost')));
    reqHosp.input('package_cost', sql.Decimal(12, 2), parseNullableFloat(getVal('package_cost')));
    reqHosp.input('laboratory_cost', sql.Decimal(12, 2), parseNullableFloat(getVal('laboratory_cost')));
    reqHosp.input('non_invasive_lab_cost', sql.Decimal(12, 2), parseNullableFloat(getVal('non_invasive_lab_cost')));
    reqHosp.input('consultation_cost', sql.Decimal(12, 2), parseNullableFloat(getVal('consultation_cost')));
    reqHosp.input('radiology_cost', sql.Decimal(12, 2), parseNullableFloat(getVal('radiology_cost')));
    reqHosp.input('miscellaneous_cost', sql.Decimal(12, 2), parseNullableFloat(getVal('miscellaneous_cost')));
    reqHosp.input('total_cost', sql.Decimal(12, 2), parseNullableFloat(getVal('total_cost')));

    await reqHosp.query(`
      UPDATE [stemi_hospitalization]
      SET [iccu_hours] = @iccu_hours, [stepdown_icu_hours] = @stepdown_icu_hours, [floor_days] = @floor_days,
          [total_hospital_stay_days] = @total_hospital_stay_days, [bed_charges] = @bed_charges,
          [drugs_disposables_cost] = @drugs_disposables_cost, [package_cost] = @package_cost,
          [laboratory_cost] = @laboratory_cost, [non_invasive_lab_cost] = @non_invasive_lab_cost,
          [consultation_cost] = @consultation_cost, [radiology_cost] = @radiology_cost,
          [miscellaneous_cost] = @miscellaneous_cost, [total_cost] = @total_cost, [updated_at] = GETDATE()
      WHERE [stemi_id] = @stemi_id;
    `);

    // 8. UPDATE stemi_appropriateness (only if appropriateness fields provided)
    if (Object.keys(payload).some(k => k.startsWith('appr_'))) {
      await saveAppropriatenessHelper(transaction, 'stemi_appropriateness', 'stemi_id', stemi_id, true, getVal);
    }

    // 9. UPDATE stemi_followup & Ensure ACS Milestone Schedule Exists
    const updateRegPid = parsePositiveInt(getVal('reg_patient_id')) || parsePositiveInt(oldRecord.reg_patient_id);
    if (payload.followup !== undefined) {
      const rawFollowupRows = Array.isArray(payload.followup)
        ? payload.followup
        : typeof payload.followup === 'object' && payload.followup !== null
          ? Object.values(payload.followup)
          : [];

      const regPid = updateRegPid;
      const baseFollowupDate = discharge_date || admission_date;

      const submittedMonths = rawFollowupRows
        .map(r => r?.followup_month)
        .filter(Boolean);
      if (submittedMonths.length === 0) {
        await transaction.request()
          .input('stemi_id', sql.Int, stemi_id)
          .query(`DELETE FROM [stemi_followup] WHERE [stemi_id] = @stemi_id;`);
      } else {
        const pruneReq = transaction.request().input('stemi_id', sql.Int, stemi_id);
        const monthPlaceholders = submittedMonths.map((m, idx) => {
          const pName = `m_${idx}`;
          pruneReq.input(pName, sql.NVarChar(9), m);
          return `@${pName}`;
        });
        await pruneReq.query(
          `DELETE FROM [stemi_followup] WHERE [stemi_id] = @stemi_id AND [followup_month] NOT IN (${monthPlaceholders.join(', ')});`
        );
      }

      const hasVisitModeRes = await transaction.request().query(
        `SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID('dbo.stemi_followup') AND name = 'visit_mode'`
      );
      const hasVisitMode = hasVisitModeRes.recordset.length > 0;

      const hasSpecialInstructionsRes = await transaction.request().query(
        `SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID('dbo.stemi_followup') AND name = 'special_instructions'`
      );
      const hasSpecialInstructions = hasSpecialInstructionsRes.recordset.length > 0;

      // Upsert each selected interval into clinical stemi_followup without deleting rule-generated tasks
      for (const row of rawFollowupRows) {
        if (!row || !row.followup_month) continue;
        const followupMonth = row.followup_month;
        const monthsToAdd = monthMap[followupMonth] || 1;

        const reqFollowup = new sql.Request(transaction);
        reqFollowup.input('stemi_id', sql.Int, stemi_id);
        reqFollowup.input('reg_patient_id', sql.Int, regPid);
        reqFollowup.input('followup_month', sql.VarChar(20), String(followupMonth).slice(0, 20));
        reqFollowup.input('angina', sql.VarChar(100), row.angina || null);
        reqFollowup.input('functional_class', sql.VarChar(50), row.functional_class || null);
        reqFollowup.input('number_of_antianginals', sql.Int, row.number_of_antianginals !== undefined && row.number_of_antianginals !== null && row.number_of_antianginals !== '' ? parseInt(row.number_of_antianginals, 10) : null);
        reqFollowup.input('dual_antiplatelets', sql.NVarChar(3), row.dual_antiplatelets || null);
        reqFollowup.input('statins', sql.NVarChar(3), row.statins || null);
        reqFollowup.input('beta_blocker', sql.NVarChar(3), row.beta_blocker || null);
        reqFollowup.input('acei_arb', sql.NVarChar(3), row.acei_arb || null);
        reqFollowup.input('aldosterone_antagonist', sql.NVarChar(3), row.aldosterone_antagonist || null);
        reqFollowup.input('acs_hospitalization', sql.NVarChar(3), row.acs_hospitalization || null);
        reqFollowup.input('ptca', sql.NVarChar(3), row.ptca || null);
        reqFollowup.input('cabg', sql.NVarChar(3), row.cabg || null);
        reqFollowup.input('death', sql.NVarChar(3), row.death || null);
        reqFollowup.input('other_event', sql.NVarChar(255), row.other_event ? String(row.other_event).slice(0, 255) : '');
        reqFollowup.input('visit_mode', sql.VarChar(50), row.visit_mode || getVal('visit_mode', 'In-Person'));
        reqFollowup.input('special_instructions', sql.NVarChar(500), row.special_instructions !== undefined && row.special_instructions !== null && row.special_instructions !== '' ? row.special_instructions : (getVal('special_instructions') || 'Follow-up in cardiology OPD with repeat lipid profile and ECG.'));

        let finalFollowupDate = row.followup_date;
        if (!finalFollowupDate && baseFollowupDate) {
          finalFollowupDate = calculateBackendExpectedDate(baseFollowupDate, monthsToAdd);
        }
        if (typeof finalFollowupDate === 'string') {
          finalFollowupDate = finalFollowupDate.trim();
          if (finalFollowupDate.includes('T')) finalFollowupDate = finalFollowupDate.split('T')[0];
          if (finalFollowupDate === '' || finalFollowupDate === 'null' || finalFollowupDate === 'undefined') {
            finalFollowupDate = null;
          }
        }
        reqFollowup.input('followup_date', sql.Date, finalFollowupDate ? new Date(finalFollowupDate) : null);

        await reqFollowup.query(`
        IF EXISTS (
          SELECT 1 FROM [stemi_followup] 
          WHERE [stemi_id] = @stemi_id AND [followup_month] = @followup_month
        )
        BEGIN
          UPDATE [stemi_followup]
          SET
            [followup_date] = @followup_date,
            [angina] = @angina,
            [functional_class] = @functional_class,
            [number_of_antianginals] = @number_of_antianginals,
            [dual_antiplatelets] = @dual_antiplatelets,
            [statins] = @statins,
            [beta_blocker] = @beta_blocker,
            [acei_arb] = @acei_arb,
            [aldosterone_antagonist] = @aldosterone_antagonist,
            [acs_hospitalization] = @acs_hospitalization,
            [ptca] = @ptca,
            [cabg] = @cabg,
            [death] = @death,
            [other_event] = @other_event
            ${hasVisitMode ? ', [visit_mode] = @visit_mode' : ''}
            ${hasSpecialInstructions ? ', [special_instructions] = @special_instructions' : ''},
            [updated_at] = GETDATE()
          WHERE [stemi_id] = @stemi_id AND [followup_month] = @followup_month;
        END
        ELSE
        BEGIN
          INSERT INTO [stemi_followup] (
            [stemi_id], [followup_month], [followup_date], [angina], [functional_class], [number_of_antianginals],
            [dual_antiplatelets], [statins], [beta_blocker], [acei_arb], [aldosterone_antagonist],
            [acs_hospitalization], [ptca], [cabg], [death], [other_event]
            ${hasVisitMode ? ', [visit_mode]' : ''}
            ${hasSpecialInstructions ? ', [special_instructions]' : ''},
            [created_at], [updated_at]
          ) VALUES (
            @stemi_id, @followup_month, @followup_date, @angina, @functional_class, @number_of_antianginals,
            @dual_antiplatelets, @statins, @beta_blocker, @acei_arb, @aldosterone_antagonist,
            @acs_hospitalization, @ptca, @cabg, @death, @other_event
            ${hasVisitMode ? ', @visit_mode' : ''}
            ${hasSpecialInstructions ? ', @special_instructions' : ''},
            GETDATE(), GETDATE()
          );
        END
      `);
      }
    }

    if (!isDraft && death !== 'Yes' && (discharge_date || admission_date)) {
      await ensureScheduleForRecordIfEmpty({
        transaction,
        regPatientId: updateRegPid,
        sourceRegistry: 'STEMI Registry',
        sourceRecordId: stemi_id,
        dischargeDate: discharge_date,
        admissionDate: admission_date,
        visitMode: getVal('visit_mode', 'In-Person / Telephonic'),
        specialInstructions: getVal('special_instructions') || 'Follow-up in cardiology OPD with repeat lipid profile and ECG.'
      });
    }

    if (death === 'Yes') {
      await transaction.request()
        .input('pid', sql.Int, updateRegPid)
        .input('dod', sql.Date, deathDate ? new Date(deathDate) : null)
        .query(`
          UPDATE [dbo].[patient_demographics]
          SET [patient_status] = 'DECEASED',
              [date_of_death] = COALESCE(@dod, [date_of_death]),
              [updated_at] = GETDATE()
          WHERE [reg_patient_id] = @pid;
        `);
      await closeTasksOnPatientDeceased(transaction, updateRegPid, 'Deceased');
    } else if (updateRegPid) {
      await patientService.syncPatientVitalStatusFromRegistries(transaction, updateRegPid);
    }
    if (isDraft && updateRegPid) {
      await supersedeRecordTasksOnRevertToDraft(transaction, updateRegPid, 'STEMI Registry', stemi_id);
    }

    await transaction.commit();

    try {
      await logAuditTrail(
        req,
        'UPDATE',
        'STEMI',
        updateAcsNo || getVal('ip_no') || oldRecord.ip_no || stemi_id,
        updateRegPid,
        oldRecord,
        payload
      );
    } catch (err) {
      console.error('[STEMI Audit] Update error:', err);
    }

    return res.status(200).json({
      success: true,
      message: 'STEMI Registry record successfully updated.'
    });

  } catch (error) {
    console.error('❌ Error updating STEMI Record:', error);
    if (transaction) {
      try {
        await transaction.rollback();
      } catch (rollbackErr) {
        console.error('⚠️ Transaction Rollback Error:', rollbackErr);
      }
    }

    return res.status(500).json({
      success: false,
      message: 'Internal server error while updating STEMI record.'
    });
  }
}

/**
 * DELETE /api/stemi/:id - Soft delete STEMI record
 */
async function deleteStemiRecord(req, res) {
  let transaction;
  try {
    const stemi_id = parsePositiveInt(req.params.id);
    if (!stemi_id) {
      return res.status(400).json({ success: false, message: 'Invalid STEMI record ID.' });
    }
    const userId = req.user?.id || req.user?.userId;
    if (!userId) {
      return res.status(401).json({ success: false, message: 'Authenticated user required.' });
    }
    const pool = await getPool();
    transaction = new sql.Transaction(pool);
    await transaction.begin(sql.ISOLATION_LEVEL.READ_COMMITTED);

    const { recordset: existingRows } = await transaction.request()
      .input('stemi_id', sql.Int, stemi_id)
      .query(`SELECT [stemi_id], [reg_patient_id], [ip_no], [acs_no] FROM [stemi_registry] WHERE [stemi_id] = @stemi_id`);
    if (!existingRows || existingRows.length === 0) {
      await transaction.rollback();
      return res.status(404).json({ success: false, message: `STEMI record #${stemi_id} not found.` });
    }
    const oldRecord = existingRows[0];

    const hasIsDeletedRes = await transaction.request().query(
      `SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID('dbo.stemi_registry') AND name = 'is_deleted'`
    );
    const hasIsDeleted = hasIsDeletedRes.recordset.length > 0;

    const hasStatusRes = await transaction.request().query(
      `SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID('dbo.stemi_registry') AND name = 'status'`
    );
    const hasStatus = hasStatusRes.recordset.length > 0;

    const reqDel = transaction.request().input('stemi_id', sql.Int, stemi_id);
    reqDel.input('user_id', sql.Int, userId);

    await reqDel.query(`
      UPDATE [stemi_registry]
      SET ${hasIsDeleted ? '[is_deleted] = 1, [deleted_at] = GETDATE(), [deleted_by] = @user_id,' : ''}
          ${hasStatus && !hasIsDeleted ? '[status] = 1,' : ''}
          [updated_at] = GETDATE()
      WHERE [stemi_id] = @stemi_id;
    `);
    if (oldRecord.reg_patient_id) {
      await supersedeOpenTasksForRegistry(transaction, oldRecord.reg_patient_id, 'STEMI Registry', 'Superseded by soft-deletion of STEMI record');
      await patientService.syncPatientVitalStatusFromRegistries(transaction, oldRecord.reg_patient_id);
    }

    await transaction.commit();

    try {
      await logAuditTrail(
        req,
        'DELETE',
        'STEMI',
        oldRecord.ip_no || oldRecord.acs_no || stemi_id,
        oldRecord.reg_patient_id,
        oldRecord,
        { ...oldRecord, is_deleted: 1 }
      );
    } catch (err) {
      console.error('[STEMI Audit] Delete error:', err);
    }

    return res.status(200).json({
      success: true,
      message: 'STEMI record soft-deleted successfully.'
    });
  } catch (error) {
    if (transaction) { try { await transaction.rollback(); } catch { } }
    console.error('Error deleting STEMI record:', error);
    return res.status(500).json({
      success: false,
      message: 'Internal server error while deleting STEMI record.'
    });
  }
}

/**
 * PATCH/PUT /api/stemi/:id/undelete - Restore / Undelete STEMI record
 */
async function undeleteStemiRecord(req, res) {
  let transaction;
  try {
    const stemi_id = parsePositiveInt(req.params.id);
    if (!stemi_id) {
      return res.status(400).json({ success: false, message: 'Invalid STEMI record ID.' });
    }
    const pool = await getPool();
    transaction = new sql.Transaction(pool);
    await transaction.begin(sql.ISOLATION_LEVEL.READ_COMMITTED);

    const { recordset: existingRows } = await transaction.request()
      .input('stemi_id', sql.Int, stemi_id)
      .query(`SELECT [stemi_id], [reg_patient_id], [ip_no], [acs_no] FROM [stemi_registry] WHERE [stemi_id] = @stemi_id`);
    if (!existingRows || existingRows.length === 0) {
      await transaction.rollback();
      return res.status(404).json({ success: false, message: `STEMI record #${stemi_id} not found.` });
    }
    const oldRecord = existingRows[0];

    const hasIsDeletedRes = await transaction.request().query(
      `SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID('dbo.stemi_registry') AND name = 'is_deleted'`
    );
    const hasIsDeleted = hasIsDeletedRes.recordset.length > 0;

    const hasStatusRes = await transaction.request().query(
      `SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID('dbo.stemi_registry') AND name = 'status'`
    );
    const hasStatus = hasStatusRes.recordset.length > 0;

    await transaction.request()
      .input('stemi_id', sql.Int, stemi_id)
      .query(`
        UPDATE [stemi_registry]
        SET ${hasIsDeleted ? '[is_deleted] = 0, [deleted_at] = NULL, [deleted_by] = NULL,' : ''}
            ${hasStatus ? '[status] = CASE WHEN [status] = 1 THEN 0 ELSE COALESCE([status], 0) END,' : ''}
            [updated_at] = GETDATE()
        WHERE [stemi_id] = @stemi_id;
      `);
    if (oldRecord.reg_patient_id) {
      await restoreTasksOnUndelete(transaction, oldRecord.reg_patient_id, 'STEMI Registry', stemi_id);
      await patientService.syncPatientVitalStatusFromRegistries(transaction, oldRecord.reg_patient_id);
    }

    await transaction.commit();

    try {
      await logAuditTrail(
        req,
        'RESTORE',
        'STEMI',
        oldRecord.ip_no || oldRecord.acs_no || stemi_id,
        oldRecord.reg_patient_id,
        oldRecord,
        { ...oldRecord, is_deleted: 0 }
      );
    } catch (err) {
      console.error('[STEMI Audit] Restore error:', err);
    }

    return res.status(200).json({
      success: true,
      message: 'STEMI record restored successfully.'
    });
  } catch (error) {
    if (transaction) { try { await transaction.rollback(); } catch { } }
    console.error('Error undeleting STEMI record:', error);
    return res.status(500).json({
      success: false,
      message: 'Internal server error while restoring STEMI record.'
    });
  }
}

module.exports = {
  createStemiRecord,
  getStemiHistory,
  getStemiRecord,
  updateStemiRecord,
  deleteStemiRecord,
  undeleteStemiRecord
};
