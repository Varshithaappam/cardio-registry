const db = require('../config/db');

class RuleValidationError extends Error {
  constructor(message, code = 'FOLLOWUP_RULE_VIOLATION') {
    super(message);
    this.name = 'RuleValidationError';
    this.statusCode = 400;
    this.code = code;
  }
}

const DEFAULT_RULES = {
  ACS: {
    registry_scope: 'ACS',
    schedule_mode: 'FIXED_MILESTONES',
    frequency_months: null,
    grace_months: 1,
    max_not_answered_attempts: 3,
    min_days_between_attempts: 1,
    ltfu_days: 180,
    milestones: [
      { visit_no: 1, visit_label: '30 days', days_after_discharge: 30, is_active: true },
      { visit_no: 2, visit_label: '3 months', days_after_discharge: 90, is_active: true },
      { visit_no: 3, visit_label: '6 months', days_after_discharge: 180, is_active: true },
      { visit_no: 4, visit_label: '12 months', days_after_discharge: 365, is_active: true }
    ]
  },
  HF: {
    registry_scope: 'HF',
    schedule_mode: 'CONTINUOUS_MONTHLY',
    frequency_months: 1,
    grace_months: 0,
    max_not_answered_attempts: 3,
    min_days_between_attempts: 1,
    ltfu_days: 180,
    milestones: []
  }
};

function toIsoDate(val) {
  if (!val) return null;
  if (val instanceof Date) {
    if (isNaN(val.getTime())) return null;
    const y = val.getUTCFullYear();
    const m = String(val.getUTCMonth() + 1).padStart(2, '0');
    const d = String(val.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  let s = String(val).trim();
  if (!s || s === 'null' || s === 'undefined' || s === 'N/A' || s === 'None') return null;
  if (s.includes('T')) s = s.split('T')[0];
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const parts = s.split(/[-/]/);
  if (parts.length === 3 && parts[2].length === 4) {
    return `${parts[2]}-${parts[1].padStart(2, '0')}-${parts[0].padStart(2, '0')}`;
  }
  return null;
}

function getTodayIso() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function parseUtcParts(isoDate) {
  const iso = toIsoDate(isoDate);
  if (!iso) return null;
  const [y, m, d] = iso.split('-').map(Number);
  return { y, m, d };
}

function addDaysIso(isoDate, days) {
  const p = parseUtcParts(isoDate);
  if (!p) return null;
  const dt = new Date(Date.UTC(p.y, p.m - 1, p.d + Number(days || 0)));
  return toIsoDate(dt);
}

function toYYYYMM(isoDateOrMonth) {
  if (!isoDateOrMonth) return null;
  const str = String(isoDateOrMonth).trim();
  if (/^\d{4}-\d{2}$/.test(str)) return str;
  const iso = toIsoDate(str);
  return iso ? iso.slice(0, 7) : null;
}

function addMonthsFirstDayIso(isoDateOrMonth, months) {
  let y, m;
  const str = String(isoDateOrMonth || '').trim();
  if (/^\d{4}-\d{2}$/.test(str)) {
    [y, m] = str.split('-').map(Number);
  } else {
    const p = parseUtcParts(str);
    if (!p) return null;
    y = p.y;
    m = p.m;
  }
  const dt = new Date(Date.UTC(y, m - 1 + Number(months || 0), 1));
  return toIsoDate(dt);
}

function addMonthsYYYYMM(isoDateOrMonth, months) {
  const firstIso = addMonthsFirstDayIso(isoDateOrMonth, months);
  return firstIso ? firstIso.slice(0, 7) : null;
}

function monthLabel(yyyyMm) {
  if (!yyyyMm || !/^\d{4}-\d{2}$/.test(yyyyMm)) return yyyyMm || '';
  const [y, m] = yyyyMm.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, 1));
  return dt.toLocaleString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' });
}

function diffDays(fromIso, toIso) {
  const p1 = parseUtcParts(fromIso);
  const p2 = parseUtcParts(toIso);
  if (!p1 || !p2) return null;
  const ms1 = Date.UTC(p1.y, p1.m - 1, p1.d);
  const ms2 = Date.UTC(p2.y, p2.m - 1, p2.d);
  return Math.floor((ms2 - ms1) / (1000 * 60 * 60 * 24));
}

function inferScope(sourceRegistry = '', registryType = '') {
  const combined = `${sourceRegistry || ''} ${registryType || ''}`.toUpperCase();
  if (combined.includes('HEART FAILURE') || combined === 'HF' || combined.startsWith('HF ')) {
    return 'HF';
  }
  return 'ACS';
}

function getRegistryLikePattern(sourceRegistry = '', scope = 'HF') {
  const upper = String(sourceRegistry || '').toUpperCase();
  if (upper.includes('NSTEMI')) return { pattern: '%NSTEMI%', excludePattern: null, canonical: 'NSTEMI Registry' };
  if (upper.includes('STEMI')) return { pattern: '%STEMI%', excludePattern: '%NSTEMI%', canonical: 'STEMI Registry' };
  if (scope === 'HF' || upper.includes('HEART FAILURE') || upper === 'HF') {
    return { pattern: '%Heart Failure%', excludePattern: null, canonical: 'Heart Failure Registry' };
  }
  return { pattern: '%STEMI%', excludePattern: '%NSTEMI%', canonical: 'STEMI Registry' };
}

async function runQuery(executor, statement, params = {}) {
  if (executor && typeof executor.request === 'function') {
    const req = executor.request();
    for (const [k, v] of Object.entries(params)) {
      req.input(k, v === undefined ? null : v);
    }
    return req.query(statement);
  }
  if (executor && typeof executor.query === 'function') {
    return executor.query(statement, params);
  }
  return db.query(statement, params);
}

async function ensureRulesTablesExist(executor) {
  const res = await runQuery(executor, `
    SELECT
      OBJECT_ID('dbo.followup_rules', 'U') AS rules_tbl,
      OBJECT_ID('dbo.followup_rule_milestones', 'U') AS milestones_tbl,
      COL_LENGTH('dbo.patient_followup_tasks', 'attempt_count') AS has_attempt_col
  `);
  const row = res.recordset?.[0] || {};
  return Boolean(row.rules_tbl && row.milestones_tbl && row.has_attempt_col);
}

async function getRulesConfig(connOrPool = null) {
  const pool = connOrPool || await db.getPool();
  const ready = await ensureRulesTablesExist(pool);
  if (!ready) {
    return {
      migrated: false,
      ACS: DEFAULT_RULES.ACS,
      HF: DEFAULT_RULES.HF
    };
  }

  const rulesRes = await pool.request().query(`
    SELECT * FROM dbo.followup_rules WITH (NOLOCK) WHERE is_active = 1;
  `);
  const msRes = await pool.request().query(`
    SELECT * FROM dbo.followup_rule_milestones WITH (NOLOCK)
    WHERE is_active = 1
    ORDER BY rule_id ASC, visit_no ASC;
  `);

  const byScope = {
    ACS: { ...DEFAULT_RULES.ACS, milestones: [...DEFAULT_RULES.ACS.milestones] },
    HF: { ...DEFAULT_RULES.HF, milestones: [] }
  };

  for (const r of rulesRes.recordset || []) {
    const scope = (r.registry_scope || '').toUpperCase();
    if (!byScope[scope]) continue;
    const msForRule = (msRes.recordset || [])
      .filter((m) => m.rule_id === r.rule_id)
      .map((m) => ({
        milestone_id: m.milestone_id,
        visit_no: m.visit_no,
        visit_label: m.visit_label,
        days_after_discharge: m.days_after_discharge,
        is_active: Boolean(m.is_active)
      }));

    byScope[scope] = {
      rule_id: r.rule_id,
      registry_scope: scope,
      schedule_mode: r.schedule_mode,
      frequency_months: r.frequency_months,
      grace_months: r.grace_months ?? 0,
      max_not_answered_attempts: r.max_not_answered_attempts ?? 3,
      min_days_between_attempts: r.min_days_between_attempts ?? 1,
      ltfu_days: r.ltfu_days ?? 180,
      is_active: Boolean(r.is_active),
      updated_by: r.updated_by,
      updated_at: r.updated_at,
      milestones: msForRule.length > 0 ? msForRule : byScope[scope].milestones
    };
  }

  return { migrated: true, ...byScope };
}

async function updateRulesConfig(scopeInput, payload, updatedBy = 'System Admin') {
  const scope = String(scopeInput || '').trim().toUpperCase();
  if (!['ACS', 'HF'].includes(scope)) {
    throw new RuleValidationError(`Invalid registry_scope '${scopeInput}'. Expected 'ACS' or 'HF'.`);
  }

  const pool = await db.getPool();
  const ready = await ensureRulesTablesExist(pool);
  if (!ready) {
    throw new RuleValidationError('Follow-up rules schema migration has not been executed yet.');
  }

  const graceMonths = Number(payload.grace_months ?? (scope === 'ACS' ? 1 : 0));
  const maxAttempts = Number(payload.max_not_answered_attempts ?? 3);
  const minDays = Number(payload.min_days_between_attempts ?? 1);
  const ltfuDays = Number(payload.ltfu_days ?? 180);
  const freqMonths = scope === 'HF' ? Number(payload.frequency_months ?? 1) : null;

  if (!Number.isInteger(graceMonths) || graceMonths < 0 || graceMonths > 12) {
    throw new RuleValidationError('Grace months must be a whole number between 0 and 12.');
  }
  if (!Number.isInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 20) {
    throw new RuleValidationError("Max 'Not Answered' attempts must be between 1 and 20.");
  }
  if (!Number.isInteger(minDays) || minDays < 0 || minDays > 30) {
    throw new RuleValidationError('Minimum days between attempts must be between 0 and 30.');
  }
  if (!Number.isInteger(ltfuDays) || ltfuDays < 7 || ltfuDays > 1825) {
    throw new RuleValidationError('Lost to Follow-Up threshold days must be between 7 and 1825.');
  }
  if (scope === 'HF' && (!Number.isInteger(freqMonths) || freqMonths < 1 || freqMonths > 24)) {
    throw new RuleValidationError('HF follow-up frequency (months) must be between 1 and 24.');
  }

  let validatedMilestones = [];
  if (scope === 'ACS' && Array.isArray(payload.milestones)) {
    if (payload.milestones.length === 0) {
      throw new RuleValidationError('ACS schedule must contain at least one visit milestone.');
    }
    validatedMilestones = payload.milestones
      .map((m, idx) => ({
        visit_no: Number(m.visit_no || idx + 1),
        visit_label: String(m.visit_label || `Visit ${idx + 1}`).trim(),
        days_after_discharge: Number(m.days_after_discharge)
      }))
      .sort((a, b) => a.visit_no - b.visit_no)
      .map((m, idx) => ({ ...m, visit_no: idx + 1 }));

    for (const m of validatedMilestones) {
      if (!m.visit_label) {
        throw new RuleValidationError(`Visit ${m.visit_no} requires a label.`);
      }
      if (!Number.isInteger(m.days_after_discharge) || m.days_after_discharge <= 0) {
        throw new RuleValidationError(`Visit ${m.visit_no} days after discharge must be greater than 0.`);
      }
    }
  }

  const transaction = pool.transaction();
  await transaction.begin();
  try {
    const ruleRes = await transaction.request()
      .input('scope', db.sql.NVarChar(20), scope)
      .input('freqMonths', db.sql.Int, freqMonths)
      .input('graceMonths', db.sql.Int, graceMonths)
      .input('maxAttempts', db.sql.Int, maxAttempts)
      .input('minDays', db.sql.Int, minDays)
      .input('ltfuDays', db.sql.Int, ltfuDays)
      .input('updatedBy', db.sql.NVarChar(100), String(updatedBy || 'Admin').slice(0, 100))
      .query(`
        UPDATE dbo.followup_rules
        SET
          frequency_months = @freqMonths,
          grace_months = @graceMonths,
          max_not_answered_attempts = @maxAttempts,
          min_days_between_attempts = @minDays,
          ltfu_days = @ltfuDays,
          updated_by = @updatedBy,
          updated_at = GETDATE()
        OUTPUT INSERTED.rule_id
        WHERE registry_scope = @scope;
      `);

    let ruleId = ruleRes.recordset?.[0]?.rule_id;
    if (!ruleId) {
      const insertRuleRes = await transaction.request()
        .input('scope', db.sql.NVarChar(20), scope)
        .input('freqMonths', db.sql.Int, freqMonths)
        .input('graceMonths', db.sql.Int, graceMonths)
        .input('maxAttempts', db.sql.Int, maxAttempts)
        .input('minDays', db.sql.Int, minDays)
        .input('ltfuDays', db.sql.Int, ltfuDays)
        .input('updatedBy', db.sql.NVarChar(100), String(updatedBy || 'Admin').slice(0, 100))
        .query(`
          INSERT INTO dbo.followup_rules (
            registry_scope, frequency_months, grace_months,
            max_not_answered_attempts, min_days_between_attempts, ltfu_days,
            updated_by, updated_at
          )
          OUTPUT INSERTED.rule_id
          VALUES (
            @scope, @freqMonths, @graceMonths,
            @maxAttempts, @minDays, @ltfuDays,
            @updatedBy, GETDATE()
          );
        `);
      ruleId = insertRuleRes.recordset?.[0]?.rule_id;
    }
    if (scope === 'ACS' && ruleId && validatedMilestones.length > 0) {
      await transaction.request()
        .input('ruleId', db.sql.Int, ruleId)
        .query(`DELETE FROM dbo.followup_rule_milestones WHERE rule_id = @ruleId;`);

      for (const m of validatedMilestones) {
        await transaction.request()
          .input('ruleId', db.sql.Int, ruleId)
          .input('visitNo', db.sql.Int, m.visit_no)
          .input('visitLabel', db.sql.NVarChar(50), m.visit_label.slice(0, 50))
          .input('daysAfter', db.sql.Int, m.days_after_discharge)
          .query(`
            INSERT INTO dbo.followup_rule_milestones (rule_id, visit_no, visit_label, days_after_discharge, is_active)
            VALUES (@ruleId, @visitNo, @visitLabel, @daysAfter, 1);
          `);
      }
    }

    await transaction.commit();
  } catch (err) {
    try { await transaction.rollback(); } catch (_) {}
    throw err;
  }

  return getRulesConfig(pool);
}

async function isPatientDeceasedInDb(executor, regPatientId) {
  const res = await runQuery(executor, `
    SELECT TOP 1 patient_status, date_of_death
    FROM dbo.patient_demographics WITH (NOLOCK)
    WHERE reg_patient_id = @pid;
  `, { pid: regPatientId });
  if (!res.recordset || res.recordset.length === 0) return false;
  const row = res.recordset[0];
  return Boolean(String(row.patient_status || '').toUpperCase() === 'DECEASED' || row.date_of_death);
}

async function supersedeOpenTasksForRegistry(executor, regPatientId, sourceRegistry, supersedeStatus = 'Superseded by new admission') {
  const { pattern, excludePattern } = getRegistryLikePattern(sourceRegistry);
  const params = { pid: regPatientId, pattern, supersedeStatus };
  let excludeClause = '';
  if (excludePattern) {
    params.excludePattern = excludePattern;
    excludeClause = ' AND source_registry NOT LIKE @excludePattern';
  }

  await runQuery(executor, `
    UPDATE dbo.patient_followup_tasks
    SET status = @supersedeStatus,
        updated_at = GETDATE()
    WHERE reg_patient_id = @pid
      AND source_registry LIKE @pattern
      ${excludeClause}
      AND status NOT IN (
        'Completed', 'Protocol Completed', 'Deceased',
        'Superseded by new encounter', 'Superseded by new assessment', 'Superseded by new admission',
        'No Follow-Up Needed', 'Lost to Follow-Up', 'Missed (Max Attempts)'
      );
  `, params);
}

/**
 * Close all open follow-up tasks across ALL registries (HF, STEMI, NSTEMI)
 * when a patient is marked deceased.
 */
async function closeTasksOnPatientDeceased(executor, regPatientId, statusLabel = 'Deceased') {
  const pid = parseInt(regPatientId, 10);
  if (!pid || isNaN(pid)) return;
  await runQuery(executor, `
    UPDATE dbo.patient_followup_tasks
    SET status = @statusLabel,
        updated_at = GETDATE()
    WHERE reg_patient_id = @pid
      AND status NOT IN (
        'Completed', 'Protocol Completed', 'Deceased',
        'Superseded by new encounter', 'Superseded by new assessment', 'Superseded by new admission',
        'No Follow-Up Needed', 'Lost to Follow-Up', 'Missed (Max Attempts)'
      );
  `, { pid, statusLabel });
}

async function restoreTasksOnUndelete(executor, regPatientId, sourceRegistry, sourceRecordId) {
  const pid = parseInt(regPatientId, 10);
  const srcRecId = parseInt(sourceRecordId, 10);
  if (!pid || isNaN(pid) || !srcRecId || isNaN(srcRecId)) return;
  const { pattern, excludePattern } = getRegistryLikePattern(sourceRegistry);
  const params = { pid, pattern, srcRecId };
  let excludeClause = '';
  if (excludePattern) {
    params.excludePattern = excludePattern;
    excludeClause = ' AND source_registry NOT LIKE @excludePattern';
  }
  await runQuery(executor, `
    UPDATE dbo.patient_followup_tasks
    SET status = CASE
          WHEN target_date IS NOT NULL AND target_date < CAST(GETDATE() AS DATE) THEN 'Missed / Overdue'
          WHEN visit_no IS NOT NULL AND visit_no > 1 THEN 'Scheduled'
          ELSE 'Required'
        END,
        updated_at = GETDATE()
    WHERE reg_patient_id = @pid
      AND source_registry LIKE @pattern
      ${excludeClause}
      AND source_record_id = @srcRecId
      AND status LIKE 'Superseded by soft-deletion%';
  `, params);
}

async function supersedeRecordTasksOnRevertToDraft(executor, regPatientId, sourceRegistry, sourceRecordId) {
  const pid = parseInt(regPatientId, 10);
  const srcRecId = parseInt(sourceRecordId, 10);
  if (!pid || isNaN(pid) || !srcRecId || isNaN(srcRecId)) return;
  const { pattern, excludePattern } = getRegistryLikePattern(sourceRegistry);
  const params = { pid, pattern, srcRecId };
  let excludeClause = '';
  if (excludePattern) {
    params.excludePattern = excludePattern;
    excludeClause = ' AND source_registry NOT LIKE @excludePattern';
  }
  await runQuery(executor, `
    UPDATE dbo.patient_followup_tasks
    SET status = 'Superseded by revert to draft',
        updated_at = GETDATE()
    WHERE reg_patient_id = @pid
      AND source_registry LIKE @pattern
      ${excludeClause}
      AND source_record_id = @srcRecId
      AND status NOT IN (
        'Completed', 'Protocol Completed', 'Deceased',
        'Superseded by new encounter', 'Superseded by new assessment', 'Superseded by new admission',
        'No Follow-Up Needed', 'Lost to Follow-Up', 'Missed (Max Attempts)'
      );
  `, params);
}

async function initializeScheduleForDischarge({
  transaction = null,
  regPatientId,
  sourceRegistry,
  sourceRecordId,
  dischargeDate,
  admissionDate = null,
  visitMode = 'Telephonic Follow-Up',
  specialInstructions = null
}) {
  const pid = parseInt(regPatientId, 10);
  if (!pid || isNaN(pid)) return [];

  const pool = await db.getPool();
  const executor = transaction || pool;
  const rulesReady = await ensureRulesTablesExist(executor);
  const scope = inferScope(sourceRegistry);
  const { canonical } = getRegistryLikePattern(sourceRegistry, scope);
  const anchorIso = toIsoDate(dischargeDate) || toIsoDate(admissionDate) || getTodayIso();

  const deceased = await isPatientDeceasedInDb(executor, pid);
  if (deceased) {
    await supersedeOpenTasksForRegistry(executor, pid, canonical, 'Deceased');
    return [];
  }

  await supersedeOpenTasksForRegistry(executor, pid, canonical, 'Superseded by new admission');

  const rulesCfg = await getRulesConfig(pool);
  const rule = rulesCfg[scope] || DEFAULT_RULES[scope];

  const createdTasks = [];

  if (scope === 'HF') {
    const freq = rule.frequency_months || 1;
    const targetIso = addMonthsFirstDayIso(anchorIso, freq);
    const dueMonth = targetIso.slice(0, 7);
    const windowEndMonth = (rule.grace_months || 0) > 0
      ? addMonthsYYYYMM(dueMonth, rule.grace_months)
      : dueMonth;
    const timeframe = `Month 1 (${monthLabel(dueMonth)})`;

    if (rulesReady) {
      const insRes = await runQuery(executor, `
        INSERT INTO dbo.patient_followup_tasks (
          reg_patient_id, source_registry, source_record_id, is_followup_required,
          timeframe, target_date, clinic_location, visit_mode, special_instructions,
          status, visit_no, due_month, window_end_month, schedule_anchor_date,
          attempt_count, last_attempt_date, last_answered_date, created_at, updated_at
        )
        OUTPUT INSERTED.task_id
        VALUES (
          @pid, @srcReg, @srcRecId, 'Yes',
          @timeframe, @targetDate, 'CARE Heart Institute', @visitMode, @instructions,
          'Required', @visitNo, @dueMonth, @windowEndMonth, @anchorDate,
          0, NULL, NULL, GETDATE(), GETDATE()
        );
      `, {
        pid,
        srcReg: canonical,
        srcRecId: sourceRecordId || null,
        timeframe,
        targetDate: targetIso,
        visitMode: visitMode || 'Telephonic Follow-Up',
        instructions: specialInstructions || 'Monthly HF follow-up check (symptoms, GDMT adherence & clinical events).',
        visitNo: 1,
        dueMonth,
        windowEndMonth,
        anchorDate: anchorIso
      });
      createdTasks.push({ task_id: insRes.recordset?.[0]?.task_id, visit_no: 1, due_month: dueMonth });
    } else {
      await runQuery(executor, `
        INSERT INTO dbo.patient_followup_tasks (
          reg_patient_id, source_registry, source_record_id, is_followup_required,
          timeframe, target_date, clinic_location, visit_mode, special_instructions,
          status, created_at, updated_at
        ) VALUES (
          @pid, @srcReg, @srcRecId, 'Yes',
          @timeframe, @targetDate, 'CARE Heart Institute', @visitMode, @instructions,
          'Required', GETDATE(), GETDATE()
        );
      `, {
        pid,
        srcReg: canonical,
        srcRecId: sourceRecordId || null,
        timeframe,
        targetDate: targetIso,
        visitMode: visitMode || 'Telephonic Follow-Up',
        instructions: specialInstructions || null
      });
    }
    return createdTasks;
  }

  // ACS (STEMI / NSTEMI): Fixed Milestones
  const milestones = (rule.milestones && rule.milestones.length > 0)
    ? rule.milestones
    : DEFAULT_RULES.ACS.milestones;

  for (let i = 0; i < milestones.length; i++) {
    const m = milestones[i];
    const targetIso = addDaysIso(anchorIso, m.days_after_discharge);
    const dueMonth = toYYYYMM(targetIso);
    const windowEndMonth = addMonthsYYYYMM(dueMonth, rule.grace_months ?? 1);
    const initialStatus = i === 0 ? 'Required' : 'Scheduled';
    const timeframe = `Visit ${m.visit_no} (${m.visit_label})`;

    if (rulesReady) {
      const insRes = await runQuery(executor, `
        INSERT INTO dbo.patient_followup_tasks (
          reg_patient_id, source_registry, source_record_id, is_followup_required,
          timeframe, target_date, clinic_location, visit_mode, special_instructions,
          status, visit_no, due_month, window_end_month, schedule_anchor_date,
          attempt_count, last_attempt_date, last_answered_date, created_at, updated_at
        )
        OUTPUT INSERTED.task_id
        VALUES (
          @pid, @srcReg, @srcRecId, 'Yes',
          @timeframe, @targetDate, 'CARE Heart Institute', @visitMode, @instructions,
          @status, @visitNo, @dueMonth, @windowEndMonth, @anchorDate,
          0, NULL, NULL, GETDATE(), GETDATE()
        );
      `, {
        pid,
        srcReg: canonical,
        srcRecId: sourceRecordId || null,
        timeframe,
        targetDate: targetIso,
        visitMode: visitMode || 'In-Person / Telephonic',
        instructions: specialInstructions || 'Follow-up in cardiology OPD with repeat lipid profile and ECG.',
        status: initialStatus,
        visitNo: m.visit_no,
        dueMonth,
        windowEndMonth,
        anchorDate: anchorIso
      });
      createdTasks.push({ task_id: insRes.recordset?.[0]?.task_id, visit_no: m.visit_no, due_month: dueMonth });
    }
  }

  return createdTasks;
}

async function ensureScheduleForRecordIfEmpty(opts) {
  const executor = opts.transaction || await db.getPool();
  const { canonical } = getRegistryLikePattern(opts.sourceRegistry);
  const existingRes = await runQuery(executor, `
    SELECT COUNT(*) AS cnt
    FROM dbo.patient_followup_tasks
    WHERE reg_patient_id = @pid
      AND source_registry = @canonical
      AND source_record_id = @recId
      AND status NOT LIKE '%Superseded%';
  `, { pid: parseInt(opts.regPatientId, 10), canonical, recId: parseInt(opts.sourceRecordId, 10) });

  if ((existingRes.recordset?.[0]?.cnt || 0) === 0) {
    return initializeScheduleForDischarge(opts);
  }
  return [];
}

async function evaluateLostToFollowUp(pool = null) {
  const dbPool = pool || await db.getPool();
  const ready = await ensureRulesTablesExist(dbPool);
  if (!ready) return;

  const rulesCfg = await getRulesConfig(dbPool);
  const hfLtfu = rulesCfg.HF?.ltfu_days ?? 180;
  const acsLtfu = rulesCfg.ACS?.ltfu_days ?? 180;
  const currentMonth = toYYYYMM(getTodayIso());

  try {
    // 1. Sync deceased patients so all open/scheduled tasks immediately close
    await dbPool.request().query(`
      UPDATE t
      SET t.status = 'Deceased', t.updated_at = GETDATE()
      FROM dbo.patient_followup_tasks t
      INNER JOIN dbo.patient_demographics p ON t.reg_patient_id = p.reg_patient_id
      WHERE (UPPER(ISNULL(p.patient_status, '')) = 'DECEASED' OR p.date_of_death IS NOT NULL)
        AND t.status NOT IN ('Completed', 'Protocol Completed', 'Deceased', 'No Follow-Up Needed')
        AND t.status NOT LIKE '%Superseded%';
    `);

    // 2. HF Lost to Follow-Up (> ltfu_days since last answered call or latest discharge anchor)
    await dbPool.request()
      .input('hfLtfu', db.sql.Int, hfLtfu)
      .query(`
        UPDATE dbo.patient_followup_tasks
        SET status = 'Lost to Follow-Up',
            updated_at = GETDATE()
        WHERE source_registry LIKE '%Heart Failure%'
          AND status IN ('Required', 'Pending Nurse Outreach', 'Pending', 'In Progress', 'Unable to Contact', 'Missed / Overdue')
          AND COALESCE(last_answered_date, schedule_anchor_date, target_date) IS NOT NULL
          AND DATEDIFF(DAY, COALESCE(last_answered_date, schedule_anchor_date, target_date), CAST(GETDATE() AS DATE)) > @hfLtfu;
      `);

    // 3. ACS Lost to Follow-Up: only once an active due month has already arrived/elapsed (avoid false LTFU during 6m -> 12m 185-day wait)
    await dbPool.request()
      .input('acsLtfu', db.sql.Int, acsLtfu)
      .input('currentMonth', db.sql.Char(7), currentMonth)
      .query(`
        UPDATE dbo.patient_followup_tasks
        SET status = 'Lost to Follow-Up',
            updated_at = GETDATE()
        WHERE (source_registry LIKE '%STEMI%' OR source_registry LIKE '%NSTEMI%')
          AND status IN ('Required', 'Pending Nurse Outreach', 'Pending', 'In Progress', 'Unable to Contact', 'Missed / Overdue')
          AND COALESCE(due_month, CONVERT(CHAR(7), target_date, 23)) <= @currentMonth
          AND COALESCE(last_answered_date, schedule_anchor_date, target_date) IS NOT NULL
          AND DATEDIFF(DAY, COALESCE(last_answered_date, schedule_anchor_date, target_date), CAST(GETDATE() AS DATE)) > @acsLtfu;

        -- Close trailing Scheduled ACS visits belonging to an episode just marked Lost to Follow-Up
        UPDATE sched
        SET sched.status = 'Lost to Follow-Up',
            sched.updated_at = GETDATE()
        FROM dbo.patient_followup_tasks sched
        WHERE sched.status = 'Scheduled'
          AND EXISTS (
            SELECT 1 FROM dbo.patient_followup_tasks ltfu
            WHERE ltfu.reg_patient_id = sched.reg_patient_id
              AND ltfu.source_registry = sched.source_registry
              AND ISNULL(ltfu.source_record_id, -1) = ISNULL(sched.source_record_id, -1)
              AND ltfu.status = 'Lost to Follow-Up'
          );
      `);
  } catch (err) {
    console.warn('[FollowUpRuleService] LTFU evaluation notice:', err.message);
  }
}

async function processOutreachAndAdvance({
  transaction,
  taskId,
  regPatientId,
  sourceRegistry,
  callDate = null,
  answeringStatus = 'Yes',
  isDeceased = 'No',
  rawFormStatus = null,
  assignedNurse = null,
  targetDateOverride = null,
  notes = '',
  attemptNumber = null
}) {
  const pool = await db.getPool();
  const ready = await ensureRulesTablesExist(transaction);
  const callIso = toIsoDate(callDate) || getTodayIso();
  const deceasedFlag = String(isDeceased || '').trim().toLowerCase() === 'yes' || String(rawFormStatus || '').trim().toLowerCase() === 'deceased';
  const isNoAnswer = String(answeringStatus || '').trim().toLowerCase() === 'no';

  let task = null;
  if (taskId) {
    const tRes = await transaction.request()
      .input('tid', db.sql.Int, taskId)
      .query(`SELECT TOP 1 * FROM dbo.patient_followup_tasks WHERE task_id = @tid;`);
    task = tRes.recordset?.[0] || null;
  }

  const effectiveRegistry = task?.source_registry || sourceRegistry || 'Heart Failure Registry';
  const scope = inferScope(effectiveRegistry);
  const rulesCfg = await getRulesConfig(pool);
  const rule = rulesCfg[scope] || DEFAULT_RULES[scope];

  // Deceased closes active & scheduled tasks for this patient immediately
  if (deceasedFlag) {
    if (taskId) {
      await transaction.request()
        .input('tid', db.sql.Int, taskId)
        .input('nurse', db.sql.VarChar(150), assignedNurse || null)
        .input('notes', db.sql.NVarChar(db.sql.MAX), notes || '')
        .input('callIso', db.sql.Date, callIso)
        .query(`
          UPDATE dbo.patient_followup_tasks
          SET status = 'Deceased',
              assigned_nurse = COALESCE(@nurse, assigned_nurse),
              nurse_notes = @notes,
              last_contact_date = @callIso,
              updated_at = GETDATE()
          WHERE task_id = @tid;
        `);
    }
    await transaction.request()
      .input('pid', db.sql.Int, regPatientId)
      .query(`
        UPDATE dbo.patient_followup_tasks
        SET status = 'Deceased', updated_at = GETDATE()
        WHERE reg_patient_id = @pid
          AND status NOT IN ('Completed', 'Protocol Completed', 'Deceased', 'No Follow-Up Needed')
          AND status NOT LIKE '%Superseded%';
      `);
    return { status: 'Deceased', advanced: false };
  }

  // Fallback for legacy unmigrated DB (should rarely trigger)
  if (!ready || !task) {
    const fallbackStatus = isNoAnswer ? 'Unable to Contact' : (rawFormStatus || 'Completed');
    if (taskId) {
      await transaction.request()
        .input('tid', db.sql.Int, taskId)
        .input('status', db.sql.VarChar(50), fallbackStatus)
        .input('nurse', db.sql.VarChar(150), assignedNurse || null)
        .input('targetDate', db.sql.Date, toIsoDate(targetDateOverride))
        .input('notes', db.sql.NVarChar(db.sql.MAX), notes || '')
        .query(`
          UPDATE dbo.patient_followup_tasks
          SET status = @status,
              assigned_nurse = COALESCE(@nurse, assigned_nurse),
              target_date = COALESCE(@targetDate, target_date),
              nurse_notes = @notes,
              last_contact_date = GETDATE(),
              updated_at = GETDATE()
          WHERE task_id = @tid;
        `);
    }
    return { status: fallbackStatus, advanced: false };
  }

  // Lock closed tasks from extra Not Answered retries
  if (task.status === 'Lost to Follow-Up' || task.status === 'Missed (Max Attempts)') {
    if (isNoAnswer) {
      throw new RuleValidationError(
        `This visit/month is already closed as '${task.status}'. No additional 'Not Answered' attempts can be logged.`
      );
    }
  }

  // -----------------------------------------------------------------
  // Branch A: NOT ANSWERED — Enforce Retry Spacing & Max Attempts
  // -----------------------------------------------------------------
  if (isNoAnswer) {
    const currentAttempts = Number(task.attempt_count || 0);
    const lastAttemptIso = toIsoDate(task.last_attempt_date);

    if (lastAttemptIso) {
      const gap = diffDays(lastAttemptIso, callIso);
      if (gap !== null && gap < rule.min_days_between_attempts) {
        const nextAllowed = addDaysIso(lastAttemptIso, rule.min_days_between_attempts);
        throw new RuleValidationError(
          `Minimum ${rule.min_days_between_attempts} day(s) required between 'Not Answered' attempts (last attempt on ${lastAttemptIso}). Next attempt allowed on ${nextAllowed}.`
        );
      }
    }

    if (currentAttempts >= rule.max_not_answered_attempts) {
      throw new RuleValidationError(
        `Maximum ${rule.max_not_answered_attempts} 'Not Answered' attempts reached for this ${scope === 'HF' ? 'calendar month' : 'visit'}.`
      );
    }

    const nextAttempts = currentAttempts + 1;
    const hitMax = nextAttempts >= rule.max_not_answered_attempts;
    const lastAnsweredIso = toIsoDate(task.last_answered_date);
    const anchorIso = toIsoDate(task.schedule_anchor_date) || toIsoDate(task.target_date);
    const inactiveBaseIso = lastAnsweredIso || anchorIso;
    const daysInactive = inactiveBaseIso ? diffDays(inactiveBaseIso, callIso) : 0;
    const isLtfuExceeded = hitMax && daysInactive !== null && daysInactive > rule.ltfu_days;

    const updatedStatus = isLtfuExceeded
      ? 'Lost to Follow-Up'
      : hitMax
        ? 'Missed (Max Attempts)'
        : 'Unable to Contact';

    await transaction.request()
      .input('tid', db.sql.Int, taskId)
      .input('status', db.sql.VarChar(50), updatedStatus)
      .input('attempts', db.sql.Int, nextAttempts)
      .input('callIso', db.sql.Date, callIso)
      .input('nurse', db.sql.VarChar(150), assignedNurse || null)
      .input('notes', db.sql.NVarChar(db.sql.MAX), notes || '')
      .query(`
        UPDATE dbo.patient_followup_tasks
        SET status = @status,
            attempt_count = @attempts,
            last_attempt_date = @callIso,
            last_contact_date = @callIso,
            assigned_nurse = COALESCE(@nurse, assigned_nurse),
            nurse_notes = @notes,
            updated_at = GETDATE()
        WHERE task_id = @tid;
      `);

    if (hitMax && !isLtfuExceeded) {
      await advanceToNextCycle({
        transaction,
        task,
        scope,
        rule,
        lastAnsweredIso,
        anchorIso
      });
    } else if (isLtfuExceeded && scope === 'ACS') {
      await closeTrailingAcsScheduled(transaction, task, 'Lost to Follow-Up');
    }

    return {
      status: updatedStatus,
      attempt_count: nextAttempts,
      max_attempts: rule.max_not_answered_attempts,
      advanced: hitMax && !isLtfuExceeded
    };
  }

  // -----------------------------------------------------------------
  // Branch B: ANSWERED — Resolve Current Cycle & Unlock Next Cycle
  // -----------------------------------------------------------------
  const wasAlreadyCompleted = String(task.status || '').toLowerCase() === 'completed';
  const isKeepingOpen = ['Pending', 'Pending Nurse Outreach', 'In Progress'].includes(rawFormStatus);
  const completedStatus = isKeepingOpen ? rawFormStatus : 'Completed';
  const anchorIso = toIsoDate(task.schedule_anchor_date) || toIsoDate(task.target_date) || callIso;

  const parsedAttempt = attemptNumber !== null && attemptNumber !== undefined && attemptNumber !== '' && !Number.isNaN(Number(attemptNumber))
    ? Math.max(0, Number(attemptNumber))
    : null;

  await transaction.request()
    .input('tid', db.sql.Int, taskId)
    .input('status', db.sql.VarChar(50), completedStatus)
    .input('callIso', db.sql.Date, callIso)
    .input('lastAnswered', db.sql.Date, isKeepingOpen ? toIsoDate(task.last_answered_date) : callIso)
    .input('nurse', db.sql.VarChar(150), assignedNurse || null)
    .input('targetDate', db.sql.Date, toIsoDate(targetDateOverride))
    .input('notes', db.sql.NVarChar(db.sql.MAX), notes || '')
    .input('attemptCount', db.sql.Int, parsedAttempt)
    .query(`
      UPDATE dbo.patient_followup_tasks
      SET status = @status,
          last_contact_date = @callIso,
          last_answered_date = COALESCE(@lastAnswered, last_answered_date),
          assigned_nurse = COALESCE(@nurse, assigned_nurse),
          target_date = COALESCE(@targetDate, target_date),
          nurse_notes = @notes,
          attempt_count = COALESCE(@attemptCount, attempt_count),
          updated_at = GETDATE()
      WHERE task_id = @tid;
    `);

  let nextCreatedOrActivated = null;
  if (!isKeepingOpen && !wasAlreadyCompleted) {
    nextCreatedOrActivated = await advanceToNextCycle({
      transaction,
      task,
      scope,
      rule,
      lastAnsweredIso: callIso,
      anchorIso,
      callIso
    });
  }

  return {
    status: completedStatus,
    last_answered_date: isKeepingOpen ? toIsoDate(task.last_answered_date) : callIso,
    advanced: Boolean(nextCreatedOrActivated),
    next_visit: nextCreatedOrActivated
  };
}

async function advanceToNextCycle({
  transaction,
  task,
  scope,
  rule,
  lastAnsweredIso = null,
  anchorIso = null,
  callIso = null
}) {
  if (scope === 'HF') {
    const freq = rule.frequency_months || 1;
    const baseMonth = task.due_month || toYYYYMM(callIso || task.target_date || getTodayIso());
    const callMonth = toYYYYMM(callIso || getTodayIso());
    const referenceMonth = callMonth && baseMonth && callMonth > baseMonth ? callMonth : baseMonth;
    const nextMonth = addMonthsYYYYMM(referenceMonth, freq);
    const nextTargetIso = `${nextMonth}-01`;
    const nextVisitNo = (Number(task.visit_no || 1)) + 1;
    const nextTimeframe = `Month ${nextVisitNo} (${monthLabel(nextMonth)})`;

    // Guard against duplicate monthly row creation
    const dupRes = await transaction.request()
      .input('pid', db.sql.Int, task.reg_patient_id)
      .input('srcReg', db.sql.VarChar(50), task.source_registry)
      .input('nextMonth', db.sql.Char(7), nextMonth)
      .query(`
        SELECT TOP 1 task_id FROM dbo.patient_followup_tasks
        WHERE reg_patient_id = @pid
          AND source_registry = @srcReg
          AND due_month = @nextMonth
          AND status NOT LIKE '%Superseded%';
      `);

    if (dupRes.recordset && dupRes.recordset.length > 0) {
      return { task_id: dupRes.recordset[0].task_id, visit_no: nextVisitNo, due_month: nextMonth };
    }

    const insRes = await transaction.request()
      .input('pid', db.sql.Int, task.reg_patient_id)
      .input('srcReg', db.sql.VarChar(50), task.source_registry)
      .input('srcRecId', db.sql.Int, task.source_record_id || null)
      .input('timeframe', db.sql.VarChar(100), nextTimeframe)
      .input('targetDate', db.sql.Date, nextTargetIso)
      .input('visitMode', db.sql.VarChar(100), task.visit_mode || 'Telephonic Follow-Up')
      .input('instructions', db.sql.NVarChar(db.sql.MAX), task.special_instructions || null)
      .input('visitNo', db.sql.Int, nextVisitNo)
      .input('dueMonth', db.sql.Char(7), nextMonth)
      .input('windowEndMonth', db.sql.Char(7), (rule.grace_months || 0) > 0 ? addMonthsYYYYMM(nextMonth, rule.grace_months) : nextMonth)
      .input('anchorDate', db.sql.Date, anchorIso || null)
      .input('lastAnswered', db.sql.Date, lastAnsweredIso || null)
      .query(`
        INSERT INTO dbo.patient_followup_tasks (
          reg_patient_id, source_registry, source_record_id, is_followup_required,
          timeframe, target_date, clinic_location, visit_mode, special_instructions,
          status, visit_no, due_month, window_end_month, schedule_anchor_date,
          attempt_count, last_attempt_date, last_answered_date, created_at, updated_at
        )
        OUTPUT INSERTED.task_id
        VALUES (
          @pid, @srcReg, @srcRecId, 'Yes',
          @timeframe, @targetDate, 'CARE Heart Institute', @visitMode, @instructions,
          'Required', @visitNo, @dueMonth, @windowEndMonth, @anchorDate,
          0, NULL, @lastAnswered, GETDATE(), GETDATE()
        );
      `);
    return { task_id: insRes.recordset?.[0]?.task_id, visit_no: nextVisitNo, due_month: nextMonth };
  }

  // ACS: Promote next Scheduled visit in the same episode & sync last_answered_date
  if (lastAnsweredIso) {
    await transaction.request()
      .input('pid', db.sql.Int, task.reg_patient_id)
      .input('srcReg', db.sql.VarChar(50), task.source_registry)
      .input('srcRecId', db.sql.Int, task.source_record_id || -1)
      .input('lastAnswered', db.sql.Date, lastAnsweredIso)
      .query(`
        UPDATE dbo.patient_followup_tasks
        SET last_answered_date = @lastAnswered
        WHERE reg_patient_id = @pid
          AND source_registry = @srcReg
          AND ISNULL(source_record_id, -1) = @srcRecId
          AND status = 'Scheduled';
      `);
  }

  const nextRes = await transaction.request()
    .input('pid', db.sql.Int, task.reg_patient_id)
    .input('srcReg', db.sql.VarChar(50), task.source_registry)
    .input('srcRecId', db.sql.Int, task.source_record_id || -1)
    .input('currVisit', db.sql.Int, Number(task.visit_no || 0))
    .query(`
      SELECT TOP 1 task_id, visit_no, due_month
      FROM dbo.patient_followup_tasks
      WHERE reg_patient_id = @pid
        AND source_registry = @srcReg
        AND ISNULL(source_record_id, -1) = @srcRecId
        AND status = 'Scheduled'
        AND ISNULL(visit_no, 999) > @currVisit
      ORDER BY ISNULL(visit_no, 999) ASC, target_date ASC, task_id ASC;
    `);

  const nextTask = nextRes.recordset?.[0];
  if (!nextTask) return null;

  await transaction.request()
    .input('tid', db.sql.Int, nextTask.task_id)
    .query(`
      UPDATE dbo.patient_followup_tasks
      SET status = 'Required',
          updated_at = GETDATE()
      WHERE task_id = @tid;
    `);

  return nextTask;
}

async function closeTrailingAcsScheduled(transaction, task, finalStatus) {
  await transaction.request()
    .input('pid', db.sql.Int, task.reg_patient_id)
    .input('srcReg', db.sql.VarChar(50), task.source_registry)
    .input('srcRecId', db.sql.Int, task.source_record_id || -1)
    .input('finalStatus', db.sql.VarChar(50), finalStatus)
    .query(`
      UPDATE dbo.patient_followup_tasks
      SET status = @finalStatus, updated_at = GETDATE()
      WHERE reg_patient_id = @pid
        AND source_registry = @srcReg
        AND ISNULL(source_record_id, -1) = @srcRecId
        AND status = 'Scheduled';
    `);
}

module.exports = {
  RuleValidationError,
  DEFAULT_RULES,
  getRulesConfig,
  updateRulesConfig,
  initializeScheduleForDischarge,
  ensureScheduleForRecordIfEmpty,
  evaluateLostToFollowUp,
  processOutreachAndAdvance,
  supersedeOpenTasksForRegistry,
  closeTasksOnPatientDeceased,
  restoreTasksOnUndelete,
  supersedeRecordTasksOnRevertToDraft,
  toIsoDate,
  toYYYYMM,
  getTodayIso,
  inferScope
};
