const db = require('../config/db');
const { logAuditTrail } = require('../utils/logAuditTrail');
const { generateAuditExcel } = require('../utils/auditExcelGenerator');
const { getAuthenticatedUser } = require('../utils/authUtils');
const { materializeSingleHfGdmt, softDeleteHfGdmt, restoreHfGdmt } = require('../services/gdmtEvaluationService');
const { supersedeOpenTasksForRegistry, restoreTasksOnUndelete } = require('../services/followupRuleService');
const patientService = require('../services/patientService');
const hfService = require('../services/hfService');
const { getPermissionsMapForUser } = require('../services/rbacPermissionService');

function parseAuditDateVal(ts) {
  if (!ts) return null;
  if (ts instanceof Date) return isNaN(ts.getTime()) ? null : ts;
  const s = String(ts).trim();
  const isoCandidate = /^\d{4}-\d{2}-\d{2}\s\d{2}:/.test(s) ? s.replace(' ', 'T') : s;
  const d = new Date(isoCandidate);
  return isNaN(d.getTime()) ? null : d;
}

/**
 * Format registry number e.g., HF00001
 */
function formatRegistryNumber(id) {
  return 'HF' + String(id).padStart(5, '0');
}

/**
 * Create Record (POST /api/hf-registry)
 * Protected by authenticateToken + requireRole('ADMIN', 'CLINICIAN', 'DATA_ENTRY')
 */
const createRecord = async (req, res) => {
  const userId = Number(req.user?.id || req.user?.userId);
  if (!Number.isInteger(userId) || userId <= 0) {
    return res.status(401).json({ success: false, message: 'Authenticated user session required.' });
  }
  const reg_patient_id = Number(req.body.regPatientId || req.body.reg_patient_id);
  if (!Number.isInteger(reg_patient_id) || reg_patient_id <= 0) {
    return res.status(400).json({ success: false, message: 'Valid Patient ID is required.' });
  }

  try {
    const vital = await patientService.getPatientVitalStatus(reg_patient_id);
    if (vital && vital.isDeceased) {
      return res.status(422).json({
        success: false,
        error: 'PATIENT_MARKED_DECEASED',
        message: `Patient is recorded as DECEASED in ${vital.sourceRegistry || 'clinical records'}. Creating new Heart Failure admissions is restricted.`,
        deceasedContext: vital
      });
    }
  } catch (vitalErr) {
    console.error('Error checking vital status before HF create:', vitalErr);
    return res.status(500).json({ success: false, message: 'Failed to validate patient vital status.' });
  }

  const conn = await db.getConnection();
  try {
    await conn.begin();

    // 1. Insert hf_registry with placeholder hf_registry_no and created_by / updated_by
    const initialStatus = req.body.status || 'draft';
    if (String(initialStatus).toLowerCase() !== 'draft') {
      const perms = await getPermissionsMapForUser(req.user);
      if (!perms?.HF_REGISTRY?.can_approve) {
        await conn.rollback();
        return res.status(403).json({
          success: false,
          error: 'FORBIDDEN',
          message: 'Approval permission (HF_REGISTRY:approve) is required to finalize a Heart Failure record.'
        });
      }
    }
    const result = await db.insert(conn, 'hf_registry', {
      reg_patient_id,
      hf_registry_no: 'HF00000',
      created_by: userId,
      updated_by: userId,
      status: initialStatus
    }, 'hf_id');
    const newRecordId = result.recordset[0].hf_id;

    // 2. Generate and update hf_registry_no
    const hf_registry_no = formatRegistryNumber(newRecordId);
    await conn.query(
      'UPDATE [hf_registry] SET [hf_registry_no] = @registryNo WHERE [hf_id] = @hfId;',
      { registryNo: hf_registry_no, hfId: newRecordId }
    );

    await materializeSingleHfGdmt(newRecordId, conn);
    await conn.commit();

    // 3. Log Audit Action
    try {
      await logAuditTrail(req, 'CREATE', 'HF', hf_registry_no, reg_patient_id, null, req.body);
    } catch (err) {
      console.error('logAuditTrail error:', err);
    }

    return res.status(201).json({
      success: true,
      message: 'HF Registry record created successfully.',
      data: {
        hf_id: newRecordId,
        hf_registry_no,
        reg_patient_id,
        created_by: userId,
        updated_by: userId
      }
    });
  } catch (error) {
    try {
      await conn.rollback();
    } catch (_) {}
    console.error('Error creating HF Registry record:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to create HF Registry record.'
    });
  } finally {
    if (conn) {
      try { conn.release(); } catch (_) {}
    }
  }
};

/**
 * Update Record (PUT /api/hf-registry/:id)
 * Protected by authenticateToken + requireRole('ADMIN', 'CLINICIAN', 'DATA_ENTRY')
 */
const updateRecord = async (req, res) => {
  const userId = req.user?.id || req.user?.userId;
  if (!userId) {
    return res.status(401).json({ success: false, message: 'Unauthorized.' });
  }
  const recordId = Number(req.params.id);

  if (!recordId || isNaN(recordId)) {
    return res.status(400).json({ success: false, message: 'Invalid HF Registry ID.' });
  }

  try {
    // 1. Fetch current record before applying changes (previousData)
    const { recordset: rows } = await db.query('SELECT * FROM [hf_registry] WHERE [hf_id] = @recordId;', { recordId });
    if (rows.length === 0) {
      return res.status(404).json({ success: false, message: 'HF Registry record not found.' });
    }

    const hasAssessmentSections = Boolean(
      req.body && (
        req.body.administrative || req.body.initialAssessment || req.body.clinical ||
        req.body.medicalTherapyPart1 || req.body.medicalTherapyPart2 || req.body.medicalTherapyPart3 ||
        req.body.deviceTherapy || req.body.hospitalization || req.body.recommendations
      )
    );

    if (hasAssessmentSections) {
      const isFinalSubmission = !(req.body.isDraft === true || String(req.body.status || '').toLowerCase() === 'draft');
      if (isFinalSubmission) {
        const perms = await getPermissionsMapForUser(req.user);
        if (!perms?.HF_REGISTRY?.can_approve) {
          return res.status(403).json({
            success: false,
            error: 'FORBIDDEN',
            message: 'Approval permission (HF_REGISTRY:approve) is required to finalize a Heart Failure assessment.'
          });
        }
      }
      const result = await hfService.saveHfAssessment({ ...req.body, id: recordId, _req: req }, userId);
      return res.status(200).json({
        success: true,
        message: 'HF Registry record updated successfully.',
        data: result
      });
    }

    const previousData = rows[0];
    const nextStatus = (req.body?.status === 'draft' || req.body?.status === 'final') ? req.body.status : previousData.status;
    if (String(nextStatus || '').toLowerCase() === 'final' && String(previousData.status || '').toLowerCase() !== 'final') {
      const perms = await getPermissionsMapForUser(req.user);
      if (!perms?.HF_REGISTRY?.can_approve) {
        return res.status(403).json({
          success: false,
          error: 'FORBIDDEN',
          message: 'Approval permission (HF_REGISTRY:approve) is required to finalize a Heart Failure record.'
        });
      }
    }

    const txConn = await db.getConnection();
    let txBegun = false;
    let updatedData = previousData;
    try {
      await txConn.begin();
      txBegun = true;
      await txConn.query(
        `UPDATE [hf_registry]
         SET [status] = @nextStatus, [updated_by] = @userId, [updated_at] = SYSDATETIME()
         WHERE [hf_id] = @recordId;`,
        { nextStatus, userId, recordId }
      );
      await materializeSingleHfGdmt(recordId, txConn);
      const { recordset: updatedRows } = await txConn.query('SELECT * FROM [hf_registry] WHERE [hf_id] = @recordId;', { recordId });
      updatedData = updatedRows[0] || previousData;
      await txConn.commit();
      txBegun = false;
    } catch (txErr) {
      if (txBegun) {
        try { await txConn.rollback(); } catch (_) {}
      }
      throw txErr;
    } finally {
      try { txConn.release(); } catch (_) {}
    }

    try {
      await logAuditTrail(req, 'UPDATE', 'HF', previousData.hf_registry_no || recordId, previousData.reg_patient_id, previousData, updatedData);
    } catch (err) {
      console.error('logAuditTrail error:', err);
    }

    return res.status(200).json({
      success: true,
      message: 'HF Registry record updated successfully.',
      data: {
        hf_id: recordId,
        status: updatedData.status,
        updated_by: userId
      }
    });
  } catch (error) {
    console.error('Error updating HF Registry record:', error);
    return res.status(error.statusCode || 500).json({
      success: false,
      message: error.statusCode && error.statusCode < 500 ? error.message : 'Failed to update HF Registry record.'
    });
  }
};

/**
 * Soft Delete Record (DELETE /api/hf-registry/:id)
 * Protected by authenticateToken + requirePermission('HF_REGISTRY', 'delete')
 */
const deleteRecord = async (req, res) => {
  const userId = req.user?.id || req.user?.userId;
  if (!userId) {
    return res.status(401).json({ success: false, message: 'Unauthorized.' });
  }
  const recordId = Number(req.params.id);

  if (!recordId || isNaN(recordId)) {
    return res.status(400).json({ success: false, message: 'Invalid HF Registry ID.' });
  }

  let conn;
  let begun = false;
  try {
    conn = await db.getConnection();
    await conn.begin();
    begun = true;

    const { recordset: rows } = await conn.query('SELECT * FROM [hf_registry] WHERE [hf_id] = @recordId;', { recordId });
    if (rows.length === 0) {
      await conn.rollback();
      begun = false;
      return res.status(404).json({ success: false, message: 'HF Registry record not found.' });
    }
    const previousData = rows[0];

    if (previousData.is_deleted === 1 || previousData.is_deleted === true) {
      await conn.rollback();
      begun = false;
      return res.status(400).json({ success: false, message: 'HF Registry record is already soft-deleted.' });
    }

    await conn.query(
      'UPDATE [hf_registry] SET [is_deleted] = 1, [deleted_at] = SYSDATETIME(), [deleted_by] = @userId WHERE [hf_id] = @recordId;',
      { userId, recordId }
    );
    await softDeleteHfGdmt(recordId, conn);
    if (previousData.reg_patient_id) {
      await supersedeOpenTasksForRegistry(conn, previousData.reg_patient_id, 'Heart Failure Registry', 'Superseded by soft-deletion of HF record');
      await patientService.syncPatientVitalStatusFromRegistries(conn, previousData.reg_patient_id);
    }

    const { recordset: updatedRows } = await conn.query('SELECT * FROM [hf_registry] WHERE [hf_id] = @recordId;', { recordId });
    await conn.commit();
    begun = false;

    const softDeletedData = updatedRows[0] || { ...previousData, is_deleted: 1, deleted_by: userId, deleted_at: new Date() };
    try {
      await logAuditTrail(req, 'DELETE', 'HF', previousData.hf_registry_no || recordId, previousData.reg_patient_id, previousData, softDeletedData);
    } catch (err) {
      console.error('logAuditTrail error:', err);
    }

    return res.status(200).json({
      success: true,
      message: 'HF Registry record soft-deleted successfully.',
      data: softDeletedData
    });
  } catch (error) {
    if (conn && begun) {
      try { await conn.rollback(); } catch {}
    }
    console.error('Error soft-deleting HF Registry record:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to soft-delete HF Registry record.'
    });
  } finally {
    if (conn && typeof conn.release === 'function') {
      try { await conn.release(); } catch {}
    }
  }
};

/**
 * Restore / Undelete Record (PATCH /api/hf-registry/:id/undelete)
 * Protected by authenticateToken + requirePermission('HF_REGISTRY', 'delete')
 */
const undeleteRecord = async (req, res) => {
  const userId = req.user?.id || req.user?.userId;
  if (!userId) {
    return res.status(401).json({ success: false, message: 'Unauthorized.' });
  }
  const recordId = Number(req.params.id);

  if (!recordId || isNaN(recordId)) {
    return res.status(400).json({ success: false, message: 'Invalid HF Registry ID.' });
  }

  let conn;
  let begun = false;
  try {
    conn = await db.getConnection();
    await conn.begin();
    begun = true;

    const { recordset: rows } = await conn.query('SELECT * FROM [hf_registry] WHERE [hf_id] = @recordId;', { recordId });
    if (rows.length === 0) {
      await conn.rollback();
      begun = false;
      return res.status(404).json({ success: false, message: 'HF Registry record not found.' });
    }
    const previousData = rows[0];

    if (previousData.is_deleted === 0 || previousData.is_deleted === false) {
      await conn.rollback();
      begun = false;
      return res.status(400).json({ success: false, message: 'HF Registry record is already active.' });
    }

    await conn.query(
      'UPDATE [hf_registry] SET [is_deleted] = 0, [deleted_at] = NULL, [deleted_by] = NULL, [updated_at] = SYSDATETIME(), [updated_by] = @userId WHERE [hf_id] = @recordId;',
      { userId, recordId }
    );
    await restoreHfGdmt(recordId, conn);
    if (previousData.reg_patient_id && String(previousData.status || '').toLowerCase() !== 'draft') {
      await restoreTasksOnUndelete(conn, previousData.reg_patient_id, 'Heart Failure Registry', recordId);
    }
    if (previousData.reg_patient_id) {
      await patientService.syncPatientVitalStatusFromRegistries(conn, previousData.reg_patient_id);
    }

    const { recordset: updatedRows } = await conn.query('SELECT * FROM [hf_registry] WHERE [hf_id] = @recordId;', { recordId });
    await conn.commit();
    begun = false;

    const restoredData = updatedRows[0] || { ...previousData, is_deleted: 0, deleted_by: null, deleted_at: null };
    try {
      await logAuditTrail(req, 'RESTORE', 'HF', previousData.hf_registry_no || recordId, previousData.reg_patient_id, previousData, restoredData);
    } catch (err) {
      console.error('logAuditTrail error:', err);
    }

    return res.status(200).json({
      success: true,
      message: 'HF Registry record restored successfully.',
      data: restoredData
    });
  } catch (error) {
    if (conn && begun) {
      try { await conn.rollback(); } catch {}
    }
    console.error('Error restoring HF Registry record:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to restore HF Registry record.'
    });
  } finally {
    if (conn && typeof conn.release === 'function') {
      try { await conn.release(); } catch {}
    }
  }
};

/**
 * Expose Patient Audit Logs Endpoint (GET /api/hf-registry/patient/:regPatientId/audit)
 * Queries all hf_registry_audit records for a given reg_patient_id across all registries.
 */
const getPatientAuditLog = async (req, res) => {
  const reg_patient_id = Number(req.params.regPatientId || req.params.id);

  if (!reg_patient_id || isNaN(reg_patient_id)) {
    return res.status(400).json({ success: false, message: 'Invalid Patient ID.' });
  }

  try {
    const query = `
      SELECT 
        s.audit_id, 
        s.registry_type,
        COALESCE(s.record_identifier, CAST(s.record_id AS VARCHAR(100))) AS record_identifier,
        s.patient_id AS reg_patient_id, 
        s.user_id AS username, 
        s.action_type, 
        s.changed_fields,
        s.previous_values,
        s.new_values,
        s.timestamp, 
        p.patient_name, 
        p.mr_no 
      FROM system_audit_log s
      LEFT JOIN patient_demographics p ON TRY_CAST(s.patient_id AS INT) = p.reg_patient_id 
      WHERE TRY_CAST(s.patient_id AS INT) = @regPatientId

      UNION ALL

      SELECT 
        a.audit_id + 1000000 AS audit_id, 
        'HF' AS registry_type,
        CASE 
          WHEN hf.hf_registry_no IS NOT NULL AND hf.hf_registry_no <> '' THEN hf.hf_registry_no
          ELSE 'HF #' + CAST(a.hf_id AS VARCHAR(100))
        END AS record_identifier,
        p.reg_patient_id, 
        COALESCE(u.username, CAST(a.user_id AS VARCHAR(100))) AS username, 
        a.action_type, 
        a.changed_fields,
        a.previous_values,
        a.new_values, 
        a.timestamp, 
        p.patient_name, 
        p.mr_no 
      FROM hf_registry_audit a 
      LEFT JOIN users u ON a.user_id = u.user_id 
      LEFT JOIN hf_registry hf ON a.hf_id = hf.hf_id 
      LEFT JOIN patient_demographics p ON hf.reg_patient_id = p.reg_patient_id 
      WHERE p.reg_patient_id = @regPatientId
        AND NOT EXISTS (
          SELECT 1 FROM system_audit_log s 
          WHERE TRY_CAST(s.patient_id AS INT) = p.reg_patient_id 
            AND s.registry_type = 'HF'
            AND s.timestamp BETWEEN DATEADD(second, -5, a.timestamp) AND DATEADD(second, 5, a.timestamp)
        )
      ORDER BY timestamp DESC;
    `;
    const { recordset: rows } = await db.query(query, { regPatientId: reg_patient_id });

    const data = rows.map(row => {
      let prevVal = row.previous_values || null;
      let newVal = row.new_values || null;

      if (!prevVal && !newVal && row.changed_fields) {
        try {
          const parsed = typeof row.changed_fields === 'string' ? JSON.parse(row.changed_fields) : row.changed_fields;
          if (parsed && (parsed.previous !== undefined || parsed.new !== undefined)) {
            prevVal = parsed.previous;
            newVal = parsed.new;
          } else {
            newVal = parsed;
          }
        } catch {
          newVal = row.changed_fields;
        }
      }

      return {
        audit_id: row.audit_id,
        registry_type: row.registry_type || 'HF',
        record_identifier: row.record_identifier || '—',
        reg_patient_id: row.reg_patient_id,
        patient_name: row.patient_name,
        mr_no: row.mr_no,
        username: row.username || 'System User',
        action_type: row.action_type,
        previous_values: prevVal,
        new_values: newVal,
        changed_fields: row.changed_fields || null,
        timestamp: row.timestamp
      };
    });

    return res.status(200).json({
      success: true,
      data
    });
  } catch (error) {
    console.error('SQL Error (getPatientAuditLog):', error.message || error);
    return res.status(500).json({
      success: false,
      message: 'Failed to retrieve patient audit history.'
    });
  }
};


/**
 * Expose Single HF Record Audit Logs Endpoint (GET /api/hf-registry/:id/audit)
 */
const getAuditLog = async (req, res) => {
  const targetId = Number(req.params.id);

  if (!targetId || isNaN(targetId)) {
    return res.status(400).json({ success: false, message: 'Invalid ID.' });
  }

  try {
    const hfQuery = `
      SELECT 
        a.audit_id, 
        a.hf_id, 
        a.action_type, 
        a.changed_fields,
        a.previous_values,
        a.new_values, 
        a.timestamp, 
        u.username, 
        u.email, 
        p.reg_patient_id, 
        p.patient_name, 
        p.mr_no 
      FROM hf_registry_audit a 
      JOIN users u ON a.user_id = u.user_id 
      JOIN hf_registry hf ON a.hf_id = hf.hf_id 
      JOIN patient_demographics p ON hf.reg_patient_id = p.reg_patient_id 
      WHERE a.hf_id = @targetId
      ORDER BY a.timestamp DESC;
    `;
    let { recordset: rows } = await db.query(hfQuery, { targetId });

    // Fallback if no rows found by JOINs
    if (rows.length === 0) {
      const fallbackQuery = `
        SELECT a.*, u.username, u.email
        FROM hf_registry_audit a
        JOIN users u ON a.user_id = u.user_id
        WHERE a.hf_id = @targetId
        ORDER BY a.timestamp DESC
      `;
      const { recordset: fallbackRows } = await db.query(fallbackQuery, { targetId });
      rows = fallbackRows;
    }

    const data = rows.map(row => {
      let prevVal = row.previous_values || null;
      let newVal = row.new_values || null;

      if (!prevVal && !newVal && row.changed_fields) {
        try {
          const parsed = typeof row.changed_fields === 'string' ? JSON.parse(row.changed_fields) : row.changed_fields;
          if (parsed && (parsed.previous !== undefined || parsed.new !== undefined)) {
            prevVal = parsed.previous;
            newVal = parsed.new;
          } else {
            newVal = parsed;
          }
        } catch {
          newVal = row.changed_fields;
        }
      }

      return {
        audit_id: row.audit_id,
        hf_id: row.hf_id,
        user_id: row.user_id,
        username: row.username,
        email: row.email,
        action_type: row.action_type,
        previous_values: prevVal,
        new_values: newVal,
        changed_fields: row.changed_fields || null,
        timestamp: row.timestamp
      };
    });

    return res.status(200).json({
      success: true,
      data
    });
  } catch (error) {
    console.error('Error fetching audit log:', error);
    return res.status(500).json({
      success: false,
      message: error.message || 'Failed to retrieve audit log.'
    });
  }
};

/**
 * Expose Patient Audit Excel Export Endpoint (POST /api/hf-registry/export-audit-excel)
 */
const exportPatientAuditExcel = async (req, res) => {
  try {
    let logs = [];
    const patientName = req.body?.patientName || req.query?.patientName || '';
    const patientMr = req.body?.patientMr || req.query?.patientMr || '';
    const patientId = req.body?.patientId || req.query?.patientId || req.params?.regPatientId || '';
    const startDate = req.body?.startDate || req.query?.startDate || '';
    const endDate = req.body?.endDate || req.query?.endDate || '';
    const actionFilter = req.body?.actionFilter || req.query?.actionFilter || 'ALL';

    {
      const reg_patient_id = Number(patientId || req.params?.regPatientId);
      if (!Number.isInteger(reg_patient_id) || reg_patient_id <= 0) {
        return res.status(400).json({ success: false, message: 'Valid patient ID is required to export audit logs.' });
      }
      {
        const query = `
          SELECT 
            s.audit_id, 
            s.registry_type,
            COALESCE(s.record_identifier, CAST(s.record_id AS VARCHAR(100))) AS record_identifier,
            s.patient_id AS reg_patient_id, 
            s.user_id AS username, 
            s.action_type, 
            s.changed_fields,
            s.previous_values,
            s.new_values,
            s.timestamp, 
            p.patient_name, 
            p.mr_no 
          FROM system_audit_log s
          LEFT JOIN patient_demographics p ON TRY_CAST(s.patient_id AS INT) = p.reg_patient_id 
          WHERE TRY_CAST(s.patient_id AS INT) = @regPatientId

          UNION ALL

          SELECT 
            a.audit_id + 1000000 AS audit_id, 
            'HF' AS registry_type,
            CASE 
              WHEN hf.hf_registry_no IS NOT NULL AND hf.hf_registry_no <> '' THEN hf.hf_registry_no
              ELSE 'HF #' + CAST(a.hf_id AS VARCHAR(100))
            END AS record_identifier,
            p.reg_patient_id, 
            COALESCE(u.username, CAST(a.user_id AS VARCHAR(100))) AS username, 
            a.action_type, 
            a.changed_fields,
            a.previous_values,
            a.new_values, 
            a.timestamp, 
            p.patient_name, 
            p.mr_no 
          FROM hf_registry_audit a 
          LEFT JOIN users u ON a.user_id = u.user_id 
          LEFT JOIN hf_registry hf ON a.hf_id = hf.hf_id 
          LEFT JOIN patient_demographics p ON hf.reg_patient_id = p.reg_patient_id 
          WHERE p.reg_patient_id = @regPatientId
            AND NOT EXISTS (
              SELECT 1 FROM system_audit_log s 
              WHERE TRY_CAST(s.patient_id AS INT) = p.reg_patient_id 
                AND s.registry_type = 'HF'
                AND (
                  s.record_identifier = hf.hf_registry_no
                  OR TRY_CAST(s.record_id AS INT) = a.hf_id
                  OR s.record_identifier IS NULL
                )
                AND s.timestamp BETWEEN DATEADD(second, -5, a.timestamp) AND DATEADD(second, 5, a.timestamp)
            )
          ORDER BY timestamp DESC;
        `;
        const { recordset: rows } = await db.query(query, { regPatientId: reg_patient_id });
        logs = rows.map(row => ({
          audit_id: row.audit_id,
          registry_type: row.registry_type || 'HF',
          record_identifier: row.record_identifier || '—',
          reg_patient_id: row.reg_patient_id,
          patient_name: row.patient_name,
          mr_no: row.mr_no,
          username: row.username || 'User',
          action_type: row.action_type,
          previous_values: row.previous_values,
          new_values: row.new_values,
          changed_fields: row.changed_fields || null,
          timestamp: row.timestamp
        }));

        if (startDate) {
          const start = new Date(startDate);
          start.setHours(0, 0, 0, 0);
          logs = logs.filter(l => {
            const d = parseAuditDateVal(l.timestamp);
            return d ? d >= start : false;
          });
        }
        if (endDate) {
          const end = new Date(endDate);
          end.setHours(23, 59, 59, 999);
          logs = logs.filter(l => {
            const d = parseAuditDateVal(l.timestamp);
            return d ? d <= end : false;
          });
        }
        if (actionFilter && actionFilter !== 'ALL') {
          logs = logs.filter(l => {
            const act = String(l.action_type || '').toUpperCase();
            if (actionFilter === 'CREATE') return act === 'CREATE' || act === 'CREATION';
            if (actionFilter === 'UPDATE') return act === 'UPDATE' || act === 'UPDATED';
            if (actionFilter === 'DELETE') return act === 'DELETE' || act === 'DELETION';
            if (actionFilter === 'RESTORE') return act === 'RESTORE' || act === 'RESTORED';
            return act === actionFilter;
          });
        }
      }
    }

    const dbPatientName = (logs && logs[0]?.patient_name) || patientName;
    const dbPatientMr = (logs && logs[0]?.mr_no) || patientMr;

    return await generateAuditExcel({
      logs: logs || [],
      patientName: dbPatientName,
      patientMr: dbPatientMr,
      patientId: patientId || (logs && logs[0]?.reg_patient_id ? String(logs[0].reg_patient_id) : ''),
      startDate,
      endDate,
      actionFilter
    }, res);
  } catch (error) {
    console.error('Error generating audit excel report:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to generate Excel audit report.'
    });
  }
};

module.exports = {
  createRecord,
  updateRecord,
  deleteRecord,
  undeleteRecord,
  softDeleteRegistryRecord: deleteRecord,
  getAuditLog,
  getPatientAuditLog,
  exportPatientAuditExcel
};
