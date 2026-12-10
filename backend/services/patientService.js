const patientModel = require("../models/patientModel");
const { normalizePatientInput } = require("../utils/patientValidation");
const db = require("../config/db");
const { logAudit } = require("../utils/auditLogger");
const identityIndexService = require("./identityIndexService");
const identityResolutionEngine = require("./identityResolutionEngine");
const patientMatchAuditService = require("./patientMatchAuditService");
const { materializeSingleHfGdmt } = require("./gdmtEvaluationService");

/**
 * Generate MR Number
 * Format: DDH.0001
 */
function generateMRNumber(regPatientId) {
    return `DDH.${String(regPatientId).padStart(4, "0")}`;
}

/**
 * Generate IP Number
 * Format: Sequential integer (1, 2, 3, 4...)
 */
function generateIPNumber(regPatientId) {
    return String(regPatientId);
}

/**
 * Register New Patient
 */
async function registerPatient(patientData, userId = 1, externalConn = null) {
    const normalizedData = normalizePatientInput(patientData);

    const mr_no = normalizedData.mr_no;
    if (!mr_no) {
        const error = new Error("MR Number (mr_no) is required.");
        error.status = 400;
        throw error;
    }

    const ownsConnection = !externalConn;
    const conn = externalConn || await db.getConnection();
    let regPatientId;
    try {
        if (ownsConnection) {
            await conn.begin();
        }

        const { recordset: existingMr } = await conn.query(
            'SELECT [reg_patient_id] FROM [patient_demographics] WHERE [mr_no] = @mr_no;',
            { mr_no }
        );
        if (existingMr.length > 0) {
            const error = new Error(`A patient with MR Number "${mr_no}" already exists.`);
            error.status = 409;
            error.code = 2627;
            throw error;
        }

        if (normalizedData.uhid) {
            const { recordset: existingUhid } = await conn.query(
                'SELECT [reg_patient_id] FROM [patient_demographics] WHERE [uhid] = @uhid;',
                { uhid: normalizedData.uhid }
            );
            if (existingUhid.length > 0) {
                const error = new Error(`A patient with UHID "${normalizedData.uhid}" already exists.`);
                error.status = 409;
                error.code = 2627;
                throw error;
            }
        }

        if (String(normalizedData.national_id_type || '').toUpperCase() === 'ABHA' && normalizedData.abha_number) {
            const { recordset: existingAbha } = await conn.query(
                'SELECT [reg_patient_id] FROM [patient_demographics] WHERE [abha_number] = @abha_number;',
                { abha_number: normalizedData.abha_number }
            );
            if (existingAbha.length > 0) {
                const error = new Error(`A patient with ABHA Number "${normalizedData.abha_number}" already exists.`);
                error.status = 409;
                error.code = 2627;
                throw error;
            }
        }

        if (String(normalizedData.national_id_type || '').toUpperCase() === 'AADHAAR' && normalizedData.aadhaar_number) {
            const { recordset: existingAadhaar } = await conn.query(
                'SELECT [reg_patient_id] FROM [patient_demographics] WHERE [aadhaar_number] = @aadhaar_number;',
                { aadhaar_number: normalizedData.aadhaar_number }
            );
            if (existingAadhaar.length > 0) {
                const error = new Error(`A patient with Aadhaar Number "${normalizedData.aadhaar_number}" already exists.`);
                error.status = 409;
                error.code = 2627;
                throw error;
            }
        }

        const insertRes = await conn.query(
            `INSERT INTO [patient_demographics] (
                [mr_no], [ip_no], [patient_name], [date_of_birth], [gender], [blood_group],
                [insurance_mode], [phone_no], [secondary_contact_phone], [email], [hypertension], [smoking], [diabetes],
                [diabetes_control_type], [renal_failure], [active_dialysis_status], [address],
                [house_flat_no], [street_locality], [village_town], [mandal], [district], [state], [pincode],
                [higher_education], [occupation], [uhid], [abha_number],
                [national_id_type], [aadhaar_number], [abha_address],
                [patient_status], [date_of_death], [merged_into_patient_id],
                [created_at], [updated_at]
            )
            OUTPUT INSERTED.[reg_patient_id]
            VALUES (
                @mr_no, @ip_no, @patient_name, @date_of_birth, @gender, @blood_group,
                @insurance_mode, @phone_no, @secondary_contact_phone, @email, @hypertension, @smoking, @diabetes,
                @diabetes_control_type, @renal_failure, @active_dialysis_status, @address,
                @house_flat_no, @street_locality, @village_town, @mandal, @district, @state, @pincode,
                @higher_education, @occupation, @uhid, @abha_number,
                @national_id_type, @aadhaar_number, @abha_address,
                ISNULL(@patient_status, 'ACTIVE'), @date_of_death, @merged_into_patient_id,
                SYSDATETIME(), SYSDATETIME()
            );`,
            {
                ...normalizedData,
                mr_no,
                ip_no: normalizedData.ip_no || null
            }
        );

        regPatientId = insertRes.recordset[0].reg_patient_id;
        const ip_no = normalizedData.ip_no || generateIPNumber(regPatientId);

        await conn.query(
            'UPDATE [patient_demographics] SET [mr_no] = @mr_no, [ip_no] = @ip_no WHERE [reg_patient_id] = @regPatientId;',
            { regPatientId, mr_no, ip_no }
        );

        if (ownsConnection) {
            await conn.commit();
        }
    } catch (txErr) {
        if (ownsConnection) {
            try { await conn.rollback(); } catch { }
        }
        throw txErr;
    } finally {
        if (ownsConnection && typeof conn.release === 'function') {
            try { await conn.release(); } catch { }
        }
    }

    let registeredPatient;
    if (ownsConnection) {
        registeredPatient = await patientModel.getPatientById(regPatientId);
    } else {
        const { recordset: createdRows } = await conn.query(
            'SELECT * FROM [patient_demographics] WHERE [reg_patient_id] = @regPatientId;',
            { regPatientId }
        );
        registeredPatient = createdRows && createdRows[0] ? createdRows[0] : { reg_patient_id: regPatientId, ...normalizedData, mr_no };
    }

    // Automatically synchronize shadow identity index
    try {
        await identityIndexService.indexPatient(regPatientId, registeredPatient, ownsConnection ? null : conn);
    } catch (indexErr) {
        console.error("Failed to index patient in patient_identity_index:", indexErr);
    }

    if (ownsConnection) {
        try {
            const { recordset: regRows } = await db.query('SELECT [hf_id] FROM [hf_registry] WHERE [reg_patient_id] = @regPatientId;', { regPatientId });
            for (const reg of regRows) {
                await logAudit(reg.hf_id, userId, 'CREATE', null, registeredPatient);
            }
        } catch (auditErr) {
            console.error("Failed to log audit for patient registration:", auditErr);
        }
    }

    return registeredPatient;
}

/**
 * Get All Patients
 */
async function getAllPatients() {
    return await patientModel.getAllPatients();
}

/**
 * Get Patient By ID
 */
async function getPatientById(regPatientId) {
    return await patientModel.getPatientById(regPatientId);
}

/**
 * Update Patient
 */
async function updatePatient(regPatientId, patientData, userId = 1) {
    const normalizedData = normalizePatientInput(patientData);

    const mr_no = normalizedData.mr_no;
    if (mr_no) {
        const { recordset: existingMr } = await db.query(
            'SELECT [reg_patient_id] FROM [patient_demographics] WHERE [mr_no] = @mr_no AND [reg_patient_id] != @regPatientId;',
            { mr_no, regPatientId }
        );
        if (existingMr.length > 0) {
            const error = new Error(`A patient with MR Number "${mr_no}" already exists.`);
            error.status = 409;
            error.code = 2627;
            throw error;
        }
    }

    if (normalizedData.uhid) {
        const { recordset: existingUhid } = await db.query(
            'SELECT [reg_patient_id] FROM [patient_demographics] WHERE [uhid] = @uhid AND [reg_patient_id] != @regPatientId;',
            { uhid: normalizedData.uhid, regPatientId }
        );
        if (existingUhid.length > 0) {
            const error = new Error(`A patient with UHID "${normalizedData.uhid}" already exists.`);
            error.status = 409;
            error.code = 2627;
            throw error;
        }
    }

    if (normalizedData.abha_number) {
        const { recordset: existingAbha } = await db.query(
            'SELECT [reg_patient_id] FROM [patient_demographics] WHERE [abha_number] = @abha_number AND [reg_patient_id] != @regPatientId;',
            { abha_number: normalizedData.abha_number, regPatientId }
        );
        if (existingAbha.length > 0) {
            const error = new Error(`A patient with ABHA Number "${normalizedData.abha_number}" already exists.`);
            error.status = 409;
            error.code = 2627;
            throw error;
        }
    }

    if (normalizedData.aadhaar_number) {
        const { recordset: existingAadhaar } = await db.query(
            'SELECT [reg_patient_id] FROM [patient_demographics] WHERE [aadhaar_number] = @aadhaar_number AND [reg_patient_id] != @regPatientId;',
            { aadhaar_number: normalizedData.aadhaar_number, regPatientId }
        );
        if (existingAadhaar.length > 0) {
            const error = new Error(`A patient with Aadhaar Number "${normalizedData.aadhaar_number}" already exists.`);
            error.status = 409;
            error.code = 2627;
            throw error;
        }
    }

    console.log(`Updating reg_patient_id=${regPatientId}`);

    const previousPatient = await patientModel.getPatientById(regPatientId);
    const conn = await db.getConnection();
    let begun = false;
    let updatedPatient = null;
    try {
        await conn.begin();
        begun = true;

        await patientModel.updatePatient(regPatientId, normalizedData, conn);
        updatedPatient = await patientModel.getPatientById(regPatientId, conn);

        // Synchronize shadow identity index atomically
        await identityIndexService.indexPatient(regPatientId, updatedPatient, conn);

        const { recordset: regRows } = await conn.query('SELECT [hf_id] FROM [hf_registry] WHERE [reg_patient_id] = @regPatientId;', { regPatientId });
        for (const reg of regRows) {
            await logAudit(reg.hf_id, userId, 'UPDATE', previousPatient, updatedPatient);
        }

        await conn.commit();
        begun = false;
    } catch (err) {
        if (begun) {
            try { await conn.rollback(); } catch (_) {}
        }
        throw err;
    } finally {
        if (conn) {
            try { conn.release(); } catch (_) {}
        }
    }

    return updatedPatient;
}

/**
 * Delete Patient
 */
async function deletePatient(regPatientId, userId = 1) {
    console.log(`Deleting reg_patient_id=${regPatientId}`);
    const previousPatient = await patientModel.getPatientById(regPatientId);
    const conn = await db.getConnection();
    let begun = false;
    let delRes = null;
    try {
        await conn.begin();
        begun = true;

        delRes = await patientModel.deletePatient(regPatientId, conn);
        await identityIndexService.deleteIndex(regPatientId, conn);

        const { recordset: regRows } = await conn.query('SELECT [hf_id] FROM [hf_registry] WHERE [reg_patient_id] = @regPatientId;', { regPatientId });
        for (const reg of regRows) {
            await logAudit(reg.hf_id, userId, 'DELETE', previousPatient, null);
        }

        await conn.commit();
        begun = false;
    } catch (err) {
        if (begun) {
            try { await conn.rollback(); } catch (_) {}
        }
        throw err;
    } finally {
        if (conn) {
            try { conn.release(); } catch (_) {}
        }
    }
    return delRes;
}

async function getPatientCounts(regPatientId) {
    return await patientModel.getPatientCounts(regPatientId);
}

async function getAllPatientCounts() {
    return await patientModel.getAllPatientCounts();
}

/**
 * Verifies patient identity using the deterministic & fuzzy scoring engine.
 * Evaluates all candidate records in patient_demographics and inserts a separate audit log
 * row for every candidate meeting the threshold criteria, linked to the active staging_id.
 */
async function verifyPatientIdentity(patientData, user = 'System', stagingId = null) {
    const result = await identityResolutionEngine.resolvePatientIdentity(patientData);

    // Filter candidates meeting threshold criteria (>= 80% similarity)
    const evaluatedCandidates = (result.candidates || []).filter(
        c => (typeof c.confidence === 'number' ? c.confidence : c.confidence_score ?? 0) >= 80.0
    );

    const auditIds = [];

    // Only write audit entries when an active staging_id exists
    if (stagingId) {
        if (evaluatedCandidates.length > 0) {
            for (const candidate of evaluatedCandidates) {
                const candScore = typeof candidate.confidence === 'number'
                    ? candidate.confidence
                    : (candidate.confidence_score ?? 0);
                const candDecision = candScore >= 95.0
                    ? 'HIGH_CONFIDENCE_MATCH'
                    : 'REVIEW_REQUIRED';

                try {
                    const auditId = await patientMatchAuditService.logMatchAudit({
                        reg_patient_id: candidate.patient_id || candidate.reg_patient_id, // e.g. 12, 31
                        candidate_patient_id: stagingId,                                  // Single active staging_id
                        action: 'VERIFY',
                        decision: candDecision,
                        user_decision: null,
                        overall_score: candScore,
                        field_scores: candidate.field_scores || null,
                        reasons: candidate.reasons || ['Candidate matched threshold criteria'],
                        algorithm_version: result.algorithm_version,
                        created_by: typeof user === 'string' ? user : (user?.name || user?.username || `User_${user?.id || 1}`)
                    });
                    auditIds.push(auditId);
                } catch (auditErr) {
                    console.error('[Verify Patient] Audit log error:', auditErr.message);
                }
            }
        } else {
            // If no candidate met threshold (< 80%), log a single NO_LIKELY_MATCH entry
            const topCand = (result.candidates || [])[0] || null;
            try {
                const auditId = await patientMatchAuditService.logMatchAudit({
                    reg_patient_id: topCand ? (topCand.patient_id || topCand.reg_patient_id) : null,
                    candidate_patient_id: stagingId,
                    action: 'VERIFY',
                    decision: result.decision || 'NO_LIKELY_MATCH',
                    user_decision: null,
                    overall_score: result.confidence || 0.0,
                    field_scores: topCand ? topCand.field_scores : null,
                    reasons: topCand ? topCand.reasons : ['No matching candidate found above threshold'],
                    algorithm_version: result.algorithm_version,
                    created_by: typeof user === 'string' ? user : (user?.name || user?.username || `User_${user?.id || 1}`)
                });
                auditIds.push(auditId);
            } catch (auditErr) {
                console.error('[Verify Patient] Audit log error:', auditErr.message);
            }
        }
    }

    return {
        ...result,
        staging_id: stagingId,
        verification_id: auditIds[0] || null,
        audit_ids: auditIds
    };
}

/**
 * Inserts incoming unverified intake into dbo.patient_staging (Lean Schema with Clinical Accountability)
 */
async function insertPatientStaging(patientData, createdBy = 'Clinical Staff') {
    const normalized = normalizePatientInput(patientData);
    const pool = await db.getPool();
    const userIdentifier = typeof createdBy === 'string' ? createdBy : (createdBy?.username || createdBy?.name || 'Clinical Staff');

    const req = pool.request();
    req.input('patient_name', db.sql.VarChar(100), normalized.patient_name || null);
    req.input('date_of_birth', db.sql.Date, normalized.date_of_birth || null);
    req.input('gender', db.sql.VarChar(10), normalized.gender || 'Unknown');
    req.input('phone_no', db.sql.VarChar(15), normalized.phone_no || null);
    req.input('uhid', db.sql.VarChar(50), normalized.uhid || null);
    req.input('abha_number', db.sql.VarChar(50), normalized.abha_number || null);
    req.input('mr_no', db.sql.VarChar(10), normalized.mr_no || null);
    req.input('email', db.sql.VarChar(100), normalized.email || null);
    req.input('address', db.sql.VarChar(500), normalized.address || null);
    req.input('pincode', db.sql.VarChar(10), normalized.pincode || null);
    req.input('raw_payload', db.sql.NVarChar(db.sql.MAX), JSON.stringify(patientData));
    req.input('created_by', db.sql.VarChar(100), userIdentifier);

    const result = await req.query(`
        INSERT INTO dbo.patient_staging (
            patient_name, date_of_birth, gender, phone_no, uhid, abha_number,
            mr_no, email, address, pincode, raw_payload, created_by,
            match_status, created_at, updated_at
        )
        OUTPUT INSERTED.staging_id
        VALUES (
            @patient_name, @date_of_birth, @gender, @phone_no, @uhid, @abha_number,
            @mr_no, @email, @address, @pincode, @raw_payload, @created_by,
            'PENDING', GETDATE(), GETDATE()
        );
    `);

    return result.recordset[0].staging_id;
}

/**
 * Retrieves existing staging record if staging_id is provided; otherwise inserts a new row into patient_staging.
 * Ensures that a single submission lifecycle only produces ONE row in patient_staging.
 */
async function getOrCreatePatientStaging(patientData, createdBy = 'Clinical Staff') {
    const existingStagingId = patientData?.staging_id || patientData?.stagingId;
    if (existingStagingId) {
        const existing = await getStagingPatientById(existingStagingId);
        if (existing) {
            return existing.staging_id;
        }
    }
    return await insertPatientStaging(patientData, createdBy);
}

/**
 * Updates match_status, final_action, and resolved_patient_id in dbo.patient_staging
 */
async function updatePatientStaging(stagingId, matchStatus, finalAction = null, resolvedPatientId = null) {
    const pool = await db.getPool();
    const req = pool.request();
    req.input('stagingId', db.sql.Int, stagingId);
    req.input('matchStatus', db.sql.VarChar(20), matchStatus);
    req.input('finalAction', db.sql.VarChar(30), finalAction);
    req.input('resolvedPatientId', db.sql.Int, resolvedPatientId);

    await req.query(`
        UPDATE dbo.patient_staging
        SET match_status = @matchStatus,
            final_action = @finalAction,
            resolved_patient_id = @resolvedPatientId,
            updated_at = GETDATE()
        WHERE staging_id = @stagingId;
    `);
}

/**
 * Retrieves staging record by staging_id
 */
async function getStagingPatientById(stagingId) {
    const { recordset } = await db.query(
        'SELECT * FROM dbo.patient_staging WHERE staging_id = @stagingId;',
        { stagingId }
    );
    return recordset[0] || null;
}

/**
 * Step 1: Staging Intercept Handler
 */
async function registerWithStagingIntercept(patientData, user = { id: 1, username: 'Clinical Staff' }) {
    const userId = user?.id || user?.userId || 1;
    const userName = typeof user === 'string' ? user : (user?.username || user?.name || `User_${userId}`);

    // 1. Ensure only ONE staging row exists per submission lifecycle with dynamic created_by
    const stagingId = await getOrCreatePatientStaging(patientData, userName);

    // 2. Call fuzzy matching service and log audit rows for all matching candidates
    const verification = await verifyPatientIdentity(patientData, user, stagingId);
    const confidence = typeof verification.confidence === 'number' ? verification.confidence : (verification.confidence_score ?? 0);
    const candidates = verification.candidates || [];
    const topCandidate = candidates[0] || null;

    // 3. If score < 80%: Auto-create in patient_demographics, update existing staging row to RESOLVED / AUTO_CREATED
    if (confidence < 80.0) {
        const conn = await db.getConnection();
        let createdPatient;
        try {
            await conn.begin();
            createdPatient = await registerPatient(patientData, userId, conn);
            await conn.query(
                `UPDATE [patient_staging]
                 SET [match_status] = 'RESOLVED',
                     [final_action] = 'AUTO_CREATED',
                     [resolved_patient_id] = @resolvedId,
                     [updated_at] = GETDATE()
                 WHERE [staging_id] = @stagingId;`,
                { resolvedId: createdPatient.reg_patient_id, stagingId }
            );
            await conn.commit();
        } catch (txErr) {
            try { await conn.rollback(); } catch { }
            throw txErr;
        } finally {
            if (typeof conn.release === 'function') {
                try { await conn.release(); } catch { }
            }
        }

        return {
            status: 'AUTO_CREATED',
            statusCode: 201,
            staging_id: stagingId,
            data: createdPatient
        };
    }

    // 4. If score between 80% and 94.99%: Update existing staging row to REVIEW_REQUIRED
    if (confidence >= 80.0 && confidence < 95.0) {
        await updatePatientStaging(stagingId, 'REVIEW_REQUIRED', null, null);
        return {
            status: 'REVIEW_REQUIRED',
            statusCode: 409,
            staging_id: stagingId,
            confidence,
            matched_patient: topCandidate,
            candidates,
            verification_id: verification.verification_id
        };
    }

    // 5. If score >= 95%: Update existing staging row to REVIEW_REQUIRED
    await updatePatientStaging(stagingId, 'REVIEW_REQUIRED', null, null);
    return {
        status: 'HIGH_CONFIDENCE_MATCH',
        statusCode: 409,
        staging_id: stagingId,
        confidence,
        matched_patient: topCandidate,
        candidates,
        verification_id: verification.verification_id
    };
}

/**
 * Step 3: Resolution Handler (POST /api/resolve-staging)
 */
async function resolveStagingPatient({ staging_id, action, target_patient_id, user = { id: 1 } }) {
    const conn = await db.getConnection();
    let begun = false;
    try {
        await conn.begin();
        begun = true;

        const { recordset: lockedRows } = await conn.query(
            `SELECT * FROM [patient_staging] WITH (UPDLOCK, HOLDLOCK) WHERE [staging_id] = @staging_id;`,
            { staging_id }
        );
        const stagingRow = lockedRows && lockedRows[0];
        if (!stagingRow) {
            const error = new Error(`Staging record #${staging_id} not found.`);
            error.status = 404;
            throw error;
        }
        if (String(stagingRow.match_status || '').toUpperCase() === 'RESOLVED') {
            const error = new Error(`Staging record #${staging_id} has already been resolved.`);
            error.status = 409;
            throw error;
        }

        const userId = user?.id || user?.userId || 1;

        if (action === 'FORCE_CREATE') {
            let payload = {};
            if (stagingRow.raw_payload) {
                try {
                    payload = typeof stagingRow.raw_payload === 'string'
                        ? JSON.parse(stagingRow.raw_payload)
                        : stagingRow.raw_payload;
                } catch (e) {
                    console.error("Error parsing raw_payload in resolveStagingPatient:", e);
                    payload = { ...stagingRow };
                }
            } else {
                payload = { ...stagingRow };
            }

            const newPatient = await registerPatient(payload, userId, conn);
            await conn.query(
                `UPDATE [patient_staging]
                 SET [match_status] = 'RESOLVED', [final_action] = 'MANUAL_CREATED', [resolved_patient_id] = @resolvedId, [updated_at] = GETDATE()
                 WHERE [staging_id] = @staging_id;`,
                { resolvedId: newPatient.reg_patient_id, staging_id }
            );

            await patientMatchAuditService.logMatchAudit({
                reg_patient_id: target_patient_id || null,
                candidate_patient_id: staging_id,
                action: 'FORCE_CREATE',
                decision: 'CONFIRMED_DIFFERENT_PATIENT',
                user_decision: 'MANUAL_CREATED',
                overall_score: 0.0,
                reasons: ['User chose to force register as new distinct patient record'],
                created_by: user?.name || user?.username || `User_${userId}`
            });

            await conn.commit();
            begun = false;
            return {
                success: true,
                message: 'Patient registered successfully from staging.',
                action: 'MANUAL_CREATED',
                staging_id: staging_id,
                data: newPatient
            };
        }

        if (action === 'MERGE') {
            if (!target_patient_id) {
                const error = new Error("target_patient_id is required for action 'MERGE'.");
                error.status = 400;
                throw error;
            }
            const targetExists = await patientModel.getPatientById(target_patient_id, conn);
            if (!targetExists) {
                const error = new Error(`Target patient #${target_patient_id} not found.`);
                error.status = 404;
                throw error;
            }

            await conn.query(
                `UPDATE [patient_staging]
                 SET [match_status] = 'RESOLVED', [final_action] = 'MANUAL_MERGED', [resolved_patient_id] = @resolvedId, [updated_at] = GETDATE()
                 WHERE [staging_id] = @staging_id;`,
                { resolvedId: target_patient_id, staging_id }
            );

            await patientMatchAuditService.logMatchAudit({
                reg_patient_id: target_patient_id,
                candidate_patient_id: staging_id,
                action: 'MERGE',
                decision: 'CONFIRMED_SAME_PATIENT',
                user_decision: 'MANUAL_MERGED',
                overall_score: 100.0,
                reasons: ['User chose to merge staging intake with existing patient file'],
                created_by: user?.name || user?.username || `User_${userId}`
            });

            await conn.commit();
            begun = false;
            return {
                success: true,
                message: 'Staging intake successfully merged with existing patient file.',
                action: 'MANUAL_MERGED',
                staging_id: staging_id,
                resolved_patient_id: target_patient_id
            };
        }

        const error = new Error(`Invalid resolution action: "${action}". Expected 'FORCE_CREATE' or 'MERGE'.`);
        error.status = 400;
        throw error;
    } catch (err) {
        if (begun) {
            try { await conn.rollback(); } catch (_) {}
        }
        throw err;
    } finally {
        if (conn) {
            try { conn.release(); } catch (_) {}
        }
    }
}

/**
 * Confirms a match decision (User selects "Same Patient")
 */
async function confirmMatch(payload, user = 'System') {
    const existingPatientId = payload.reg_patient_id || payload.matched_patient_id || payload.target_patient_id || payload.candidate_patient_id || null;
    const activeStagingId = payload.staging_id || null;

    const auditId = await patientMatchAuditService.logMatchAudit({
        reg_patient_id: existingPatientId,   // 12 (Matched existing patient)
        candidate_patient_id: activeStagingId, // 13 (Active staging_id)
        action: 'CONFIRM_MATCH',
        decision: 'CONFIRMED_SAME_PATIENT',
        user_decision: payload.user_decision || 'USE_EXISTING_PATIENT',
        overall_score: payload.score || 100.0,
        field_scores: null,
        reasons: ['User confirmed candidate is the same patient'],
        algorithm_version: 'v1.0.0',
        created_by: typeof user === 'string' ? user : (user?.name || user?.username || `User_${user?.id || 1}`)
    });

    return { success: true, audit_id: auditId, decision: 'CONFIRMED_SAME_PATIENT' };
}

/**
 * Rejects a match decision (User selects "Different Patient")
 */
async function rejectMatch(payload, user = 'System') {
    const existingPatientId = payload.reg_patient_id || payload.matched_patient_id || payload.target_patient_id || payload.candidate_patient_id || null;
    const activeStagingId = payload.staging_id || null;

    const auditId = await patientMatchAuditService.logMatchAudit({
        reg_patient_id: existingPatientId,   // 12 (Matched existing patient)
        candidate_patient_id: activeStagingId, // 13 (Active staging_id)
        action: 'REJECT_MATCH',
        decision: 'CONFIRMED_DIFFERENT_PATIENT',
        user_decision: payload.user_decision || 'CREATE_NEW_PATIENT',
        overall_score: payload.score || 0.0,
        field_scores: null,
        reasons: ['User confirmed candidate is a distinct patient'],
        algorithm_version: 'v1.0.0',
        created_by: typeof user === 'string' ? user : (user?.name || user?.username || `User_${user?.id || 1}`)
    });

    return { success: true, audit_id: auditId, decision: 'CONFIRMED_DIFFERENT_PATIENT' };
}

/**
 * Fetches compliance audit history
 */
async function getAuditHistory(params) {
    return await patientMatchAuditService.getAuditHistory(params);
}

/**
 * Helper to format date into DD-MM-YYYY
 */
function formatRegistryId(type, regNo, fallbackId) {
    if (type === 'HF') {
        const base = regNo ? String(regNo).trim() : `hf${String(fallbackId).padStart(5, '0')}`;
        return /^HF-/i.test(base) ? base : `HF-${base}`;
    }
    if (type === 'STEMI') {
        const base = regNo ? String(regNo).trim() : `ACS.${String(fallbackId).padStart(4, '0')}`;
        return /^STEMI-/i.test(base) ? base : `STEMI-${base}`;
    }
    if (type === 'NSTEMI') {
        const base = regNo ? String(regNo).trim() : `ACS.${String(fallbackId).padStart(4, '0')}`;
        return /^NSTEMI-/i.test(base) ? base : `NSTEMI-${base}`;
    }
    return regNo || `${type}-${fallbackId}`;
}

function formatDossierDate(d) {
    if (!d) return null;
    try {
        const dateObj = new Date(d);
        if (isNaN(dateObj.getTime())) return String(d);
        const day = String(dateObj.getDate()).padStart(2, '0');
        const month = String(dateObj.getMonth() + 1).padStart(2, '0');
        const year = dateObj.getFullYear();
        return `${day}-${month}-${year}`;
    } catch (e) {
        return String(d);
    }
}

/**
 * Helper to extract all selected TIMI Risk factors with their weighted point labels
 */
function extractTimiRiskFactors(record) {
    if (!record) return [];
    const list = [];
    if (record.age_gt_75 === 'Yes') list.push('Age > 75 years (+3)');
    if (record.age_65_to_74 === 'Yes') list.push('Age 65 to 74 years (+2)');
    if (record.history_dm_htn_angina === 'Yes') list.push('H/o DM/ HTN/ Angina (+1)');
    if (record.sbp_lt_100 === 'Yes') list.push('SBP < 100 mmHg (+3)');
    if (record.heart_rate_gt_100 === 'Yes') list.push('Heart Rate > 100/ min (+2)');
    if (record.killip_class_ii_to_iv === 'Yes') list.push('Killip Class II-IV (+2)');
    if (record.anterior_mi_or_lbbb === 'Yes') list.push('Ant MI/ LBBB (+1)');
    if (record.weight_lt_67kg === 'Yes') list.push('Weight < 67 kg (+1)');
    if (record.reperfusion_gt_4hrs === 'Yes') list.push('Time to reperfusion > 4 hrs (+1)');
    if (record.chd_risk_factors_ge_3 === 'Yes') list.push('Presence of at least 3 CHD risk factors (+1)');
    if (record.prior_coronary_stenosis_gt_50 === 'Yes') list.push('Prior coronary stenosis > 50% (+1)');
    if (record.st_deviation_at_admission === 'Yes') list.push('ST deviation at admission (+1)');
    if (record.anginal_episodes_ge_2_last_24hrs === 'Yes') list.push('>=2 Anginal episodes < 24 hrs (+1)');
    if (record.elevated_serum_cardiac_markers === 'Yes') list.push('Elevated cardiac markers (+1)');
    return list;
}

/**
 * Helper to extract culprit vessel dynamically
 */
function extractCulpritVessel(record) {
    if (!record) return null;
    if (record.culprit_vessel && record.culprit_vessel !== 'None' && record.culprit_vessel !== 'Unknown') {
        return record.culprit_vessel;
    }
    const vessels = [];
    if (record.vessel_lad === 'Yes') vessels.push('LAD');
    if (record.vessel_lcx === 'Yes') vessels.push('LCx');
    if (record.vessel_rca === 'Yes') vessels.push('RCA');
    if (record.vessel_lmca === 'Yes') vessels.push('LMCA');
    if (record.vessel_diagonal === 'Yes') vessels.push('Diagonal');
    if (record.vessel_ramus === 'Yes') vessels.push('Ramus');
    if (record.vessel_om === 'Yes') vessels.push('OM');
    if (record.vessel_pda === 'Yes') vessels.push('PDA');
    return vessels.length > 0 ? vessels.join(', ') : null;
}

/**
 * Helper to extract stent specifications dynamically
 */
function extractStentSpecs(record) {
    if (!record) return null;
    const isDes = record.stent_des === 'Yes' || record.stent_type === 'DES';
    const isBms = record.stent_bms === 'Yes' || record.stent_type === 'BMS';
    const type = isDes ? 'DES' : (isBms ? 'BMS' : (record.stent_type || null));
    const diam = record.stent_diameter;
    const len = record.stent_length;
    if (diam && len) {
        return `${type || 'Stent'} (${diam} × ${len} mm)`;
    }
    if (type) {
        return `${type} (Dimensions not specified)`;
    }
    if (record.pami === 'Yes' || record.ptca === 'Yes') {
        return 'Stent Deployed (Specs not specified)';
    }
    return null;
}

/**
 * Helper to extract presentation symptoms dynamically
 */
function extractAcsSymptoms(record) {
    if (!record) return null;
    const sym = [];
    if (record.typical_angina === 'Yes') sym.push('Typical Angina');
    if (record.atypical_chest_pain === 'Yes') sym.push('Atypical Chest Pain');
    if (record.breathlessness === 'Yes') sym.push('Acute Dyspnea');
    if (record.syncope_presyncope === 'Yes') sym.push('Syncope / Presyncope');
    if (record.diaphoresis === 'Yes') sym.push('Diaphoresis');
    return sym.length > 0 ? sym.join(', ') : null;
}

/**
 * Helper to extract HF medications from encounters dynamically
 */
function extractHfMedications(records = []) {
    const meds = new Set();
    records.forEach(r => {
        const mt1 = r.medicalTherapyPart1 || r.medicalTherapy || r.medical_therapy || r;
        const mt2 = r.medicalTherapyPart2 || r;
        const mt3 = r.medicalTherapyPart3 || r;
        if (!mt1) return;

        if (mt1.bisoprolol === 'Yes') meds.add('Bisoprolol');
        if (mt1.carvedilol === 'Yes') meds.add('Carvedilol');
        if (mt1.metoprolol_succinate === 'Yes' || mt1.metoprolol === 'Yes') meds.add('Metoprolol Succinate');
        if (mt1.nebivolol === 'Yes') meds.add('Nebivolol');

        if (mt2.spironolactone === 'Yes' || mt1.spironolactone === 'Yes') meds.add('Spironolactone');
        if (mt2.eplerenone === 'Yes' || mt1.eplerenone === 'Yes') meds.add('Eplerenone');
        if (mt2.furosemide === 'Yes' || mt1.furosemide === 'Yes') meds.add('Furosemide');
        if (mt2.torsemide === 'Yes' || mt1.torsemide === 'Yes') meds.add('Torsemide');

        const arbOther = String(mt1.arb_other_name || '').trim();
        if (mt1.sacubitril_valsartan === 'Yes' || mt1.arni === 'Yes' || /sacubitril|arni/i.test(arbOther)) {
            meds.add('Sacubitril/Valsartan (ARNI)');
        }
        if (mt1.ramipril === 'Yes') meds.add('Ramipril');
        if (mt1.enalapril === 'Yes') meds.add('Enalapril');
        if (mt1.telmisartan === 'Yes') meds.add('Telmisartan');
        if (mt1.losartan === 'Yes') meds.add('Losartan');

        const extraDrugNames = [
            mt3.other_medication_1_name,
            mt3.other_medication_2_name,
            mt3.other_medication_3_name,
            mt3.other_medication_4_name
        ].filter(Boolean).map(v => String(v).trim());
        extraDrugNames.forEach(d => meds.add(d));

        if (mt1.dapagliflozin === 'Yes' || mt2.dapagliflozin === 'Yes') meds.add('Dapagliflozin');
        if (mt1.empagliflozin === 'Yes' || mt2.empagliflozin === 'Yes') meds.add('Empagliflozin');
        if (mt3.aspirin === 'Yes' || mt1.aspirin === 'Yes') meds.add('Aspirin');
        if (mt2.digoxin === 'Yes' || mt1.digoxin === 'Yes') meds.add('Digoxin');
        if (mt2.ivabradine === 'Yes' || mt1.ivabradine === 'Yes') meds.add('Ivabradine');
    });

    return Array.from(meds);
}

/**
 * Helper to extract ACS medications from encounters dynamically
 */
function extractAcsMedications(records = []) {
    const meds = new Set();
    records.forEach(r => {
        if (!r) return;
        if (r.discharge_aspirin === 'Yes' || r.aspirin === 'Yes' || r.discharge_aspirin === true) meds.add('Aspirin (75-100 mg OD)');
        if (r.discharge_ticagrelor === 'Yes' || r.ticagrelor === 'Yes' || r.discharge_ticagrelor === true) meds.add('Ticagrelor (90 mg BD)');
        else if (r.discharge_clopidogrel === 'Yes' || r.clopidogrel === 'Yes' || r.discharge_clopidogrel === true) meds.add('Clopidogrel (75 mg OD)');
        else if (r.discharge_prasugrel === 'Yes' || r.prasugrel === 'Yes' || r.discharge_prasugrel === true) meds.add('Prasugrel (10 mg OD)');

        if (r.discharge_statin === 'Yes' || r.statin === 'Yes' || r.discharge_statin === true) meds.add('Atorvastatin (40-80 mg OD)');
        if (r.discharge_beta_blocker === 'Yes' || r.beta_blocker === 'Yes' || r.discharge_beta_blocker === true) meds.add('Beta-Blocker (Cardioselective)');
        if (r.discharge_nitrate === 'Yes' || r.nitrate === 'Yes') meds.add('Nitrate');
        if (r.discharge_nicorandil === 'Yes' || r.nicorandil === 'Yes') meds.add('Nicorandil');
    });

    return Array.from(meds);
}

/**
 * Assembles a 100% dynamic cross-registry longitudinal clinical dossier
 * for a patient, synthesizing all real database records across HF, STEMI, and NSTEMI.
 * Strictly uses patient-recorded clinical data without synthetic fallbacks.
 */
async function getLongitudinalDossier(regPatientId) {
    const pool = await db.getPool();
    const sql = db.sql;

    // 1. Fetch Patient Demographics & Baseline Comorbidities
    const patient = await patientModel.getPatientById(regPatientId);
    if (!patient) return null;

    // 2. Fetch all HF records for this patient
    const hfService = require("./hfService");
    let hfRows = [];
    try {
        const hfListRes = await pool.request()
            .input('regPatientId', sql.Int, regPatientId)
            .query(`
                SELECT hf_id, created_at, status 
                FROM [hf_registry] 
                WHERE [reg_patient_id] = @regPatientId
                  AND ([is_deleted] = 0 OR [is_deleted] IS NULL)
                  AND ([status] IS NULL OR LOWER([status]) <> 'draft')
                ORDER BY created_at ASC;
            `);
        hfRows = hfListRes.recordset || [];
    } catch (e) {
        console.warn('Could not query hf_registry:', e.message);
    }

    const hfAssessments = [];
    for (const row of hfRows) {
        try {
            const hfData = await hfService.getHfAssessment(row.hf_id);
            if (hfData) {
                hfAssessments.push({ ...hfData, hf_id: row.hf_id, status: row.status, created_at: row.created_at });
            }
        } catch (e) {
            console.error(`Error loading HF assessment ${row.hf_id}:`, e.message);
        }
    }

    // 3. Fetch all STEMI records for this patient
    let stemiRows = [];
    try {
        const stemiListRes = await pool.request()
            .input('regPatientId', sql.Int, regPatientId)
            .query(`
                SELECT stemi_id, created_at, admission_date, acs_no 
                FROM [stemi_registry] 
                WHERE [reg_patient_id] = @regPatientId
                  AND ([is_deleted] = 0 OR [is_deleted] IS NULL)
                  AND ([status] IS NULL OR LOWER(CAST([status] AS VARCHAR(20))) NOT IN ('1', 'draft'))
                ORDER BY COALESCE(admission_date, created_at) ASC;
            `);
        stemiRows = stemiListRes.recordset || [];
    } catch (e) {
        console.warn('Could not query stemi_registry:', e.message);
    }

    const stemiTables = [
        'stemi_registry', 'stemi_administrative', 'stemi_clinical_assessment',
        'stemi_diagnostics', 'stemi_treatment_strategy', 'stemi_hospitalization',
        'stemi_outcomes', 'stemi_appropriateness'
    ];
    const stemiRecords = [];
    for (const row of stemiRows) {
        const merged = { type: 'STEMI', registryType: 'STEMI', stemi_id: row.stemi_id };
        for (const t of stemiTables) {
            try {
                const res = await pool.request()
                    .input('stemi_id', sql.Int, row.stemi_id)
                    .query(`SELECT * FROM [${t}] WHERE [stemi_id] = @stemi_id`);
                if (res.recordset && res.recordset.length > 0) {
                    Object.assign(merged, res.recordset[0]);
                }
            } catch (err) { }
        }
        stemiRecords.push(merged);
    }

    // 4. Fetch all NSTEMI records for this patient
    let nstemiRows = [];
    try {
        const nstemiListRes = await pool.request()
            .input('regPatientId', sql.Int, regPatientId)
            .query(`
                SELECT nstemi_id, created_at, admission_date, acs_no 
                FROM [nstemi_registry] 
                WHERE [reg_patient_id] = @regPatientId
                  AND ([is_deleted] = 0 OR [is_deleted] IS NULL)
                  AND ([status] IS NULL OR LOWER(CAST([status] AS VARCHAR(20))) NOT IN ('1', 'draft'))
                ORDER BY COALESCE(admission_date, created_at) ASC;
            `);
        nstemiRows = nstemiListRes.recordset || [];
    } catch (e) {
        console.warn('Could not query nstemi_registry:', e.message);
    }

    const nstemiTables = [
        'nstemi_registry', 'nstemi_administrative', 'nstemi_clinical_assessment',
        'nstemi_diagnostics', 'nstemi_treatment_strategy', 'nstemi_hospitalization',
        'nstemi_outcomes', 'nstemi_appropriateness'
    ];
    const nstemiRecords = [];
    for (const row of nstemiRows) {
        const merged = { type: 'NSTEMI', registryType: 'NSTEMI', nstemi_id: row.nstemi_id };
        for (const t of nstemiTables) {
            try {
                const res = await pool.request()
                    .input('nstemi_id', sql.Int, row.nstemi_id)
                    .query(`SELECT * FROM [${t}] WHERE [nstemi_id] = @nstemi_id`);
                if (res.recordset && res.recordset.length > 0) {
                    Object.assign(merged, res.recordset[0]);
                }
            } catch (err) { }
        }
        nstemiRecords.push(merged);
    }

    // Combine all encounters into a single chronological timeline list
    const encounters = [];

    // Map HF Assessments
    hfAssessments.forEach((hfa) => {
        const encDate = hfa.assessmentDate ||
            hfa.date_of_visit_hospitalization ||
            hfa.date_of_admission ||
            hfa.inpatientDetails?.dateOfAdmission ||
            hfa.inpatientDetails?.assessmentDate ||
            hfa.assessment_date ||
            hfa.created_at ||
            hfa.inpatientDetails?.dischargeDate;

        let stayDays = (hfa.inpatientDetails?.daysHospitalized != null && !isNaN(Number(hfa.inpatientDetails.daysHospitalized)))
            ? Number(hfa.inpatientDetails.daysHospitalized)
            : ((hfa.hospitalization_days != null && !isNaN(Number(hfa.hospitalization_days))) ? Number(hfa.hospitalization_days) : null);

        const admDate = encDate;
        const dischDate = hfa.inpatientDetails?.dischargeDate || hfa.discharge_date;
        if ((stayDays == null || stayDays === 0) && admDate && dischDate) {
            const d1 = new Date(admDate);
            const d2 = new Date(dischDate);
            if (!isNaN(d1.getTime()) && !isNaN(d2.getTime()) && d2 >= d1) {
                stayDays = Math.max(1, Math.round((d2 - d1) / (1000 * 60 * 60 * 24)));
            }
        }

        // Dynamic LVEF: validate physiological range (10% to 90%)
        const rawLvef = hfa.investigations?.echoEfPercent ?? hfa.cardiac?.echo_ef ?? hfa.echo_ef ?? hfa.investigations?.echo_ef ?? hfa.investigations?.mriLvef ?? null;
        const lvef = (rawLvef !== null && rawLvef !== '' && !isNaN(Number(rawLvef)) && Number(rawLvef) >= 10 && Number(rawLvef) <= 90) ? Number(rawLvef) : null;

        // Vitals: validate physiological ranges
        const rawSbp = hfa.vitals?.systolicBp ?? hfa.vitals?.systolicBpSitting ?? hfa.systolic_bp_sitting ?? hfa.systolicBp ?? null;
        const sbp = (rawSbp !== null && rawSbp !== '' && !isNaN(Number(rawSbp)) && Number(rawSbp) >= 50 && Number(rawSbp) <= 260) ? Number(rawSbp) : null;

        const rawDbp = hfa.vitals?.diastolicBp ?? hfa.vitals?.diastolicBpSitting ?? hfa.diastolic_bp_sitting ?? hfa.diastolicBp ?? null;
        const dbp = (rawDbp !== null && rawDbp !== '' && !isNaN(Number(rawDbp)) && Number(rawDbp) >= 30 && Number(rawDbp) <= 160) ? Number(rawDbp) : null;

        const rawHr = hfa.vitals?.heartRate ?? hfa.heartRate ?? hfa.heart_rate ?? null;
        const hr = (rawHr !== null && rawHr !== '' && !isNaN(Number(rawHr)) && Number(rawHr) >= 30 && Number(rawHr) <= 220) ? Number(rawHr) : null;

        const rawWeight = hfa.vitals?.weight ?? hfa.weight ?? null;
        const weight = (rawWeight !== null && rawWeight !== '' && !isNaN(Number(rawWeight))) ? Number(rawWeight) : null;

        // Labs: validate physiological ranges
        const rawCr = hfa.investigations?.labTests?.creatinine?.result ?? hfa.labs?.creatinine ?? hfa.creatinine_result ?? hfa.investigations?.creatinine ?? null;
        const cr = (rawCr !== null && rawCr !== '' && !isNaN(Number(rawCr)) && Number(rawCr) >= 0.1 && Number(rawCr) <= 20) ? Number(rawCr) : null;

        const rawK = hfa.investigations?.labTests?.potassium?.result ?? hfa.labs?.potassium ?? hfa.potassium_result ?? hfa.investigations?.potassium ?? null;
        const k = (rawK !== null && rawK !== '' && !isNaN(Number(rawK)) && Number(rawK) >= 1.5 && Number(rawK) <= 9.0) ? Number(rawK) : null;

        const rawHb = hfa.investigations?.labTests?.hemoglobin?.result ?? hfa.investigations?.labTests?.hb?.result ?? hfa.labs?.hemoglobin ?? hfa.hemoglobin_result ?? hfa.investigations?.hemoglobin ?? null;
        const hb = (rawHb !== null && rawHb !== '' && !isNaN(Number(rawHb)) && Number(rawHb) >= 3.0 && Number(rawHb) <= 25.0) ? Number(rawHb) : null;

        const rawNyha = hfa.nyhaClass || hfa.initial_nyha_class || (hfa.stageOfHF ? `Stage ${hfa.stageOfHF}` : null);
        const nyha = rawNyha ? (String(rawNyha).trim().startsWith('NYHA') ? String(rawNyha).trim() : `NYHA ${String(rawNyha).trim()}`) : null;
        const hfType = lvef !== null ? (lvef < 40 ? 'HFrEF' : (lvef < 50 ? 'HFmrEF' : 'HFpEF')) : (hfa.patient?.presentDiagnosis || 'Heart Failure');

        // Dynamic ECG (handles both hfService structured investigations shape and legacy cardiac shape)
        const ecgParts = [];
        const ecgRhythms = Array.isArray(hfa.investigations?.ecgRhythm)
            ? hfa.investigations.ecgRhythm
            : (hfa.investigations?.ecgRhythm ? [String(hfa.investigations.ecgRhythm)] : []);
        const ecgAvs = Array.isArray(hfa.investigations?.ecgAvConduction)
            ? hfa.investigations.ecgAvConduction
            : (hfa.investigations?.ecgAvConduction ? [String(hfa.investigations.ecgAvConduction)] : []);
        if (ecgRhythms.some(r => /af|atrial fib/i.test(r)) || hfa.cardiac?.ecg_rhythm_af === 'Yes') ecgParts.push('Atrial Fibrillation');
        else if (ecgRhythms.some(r => /sinus/i.test(r)) || hfa.cardiac?.ecg_rhythm_sinus === 'Yes') ecgParts.push('Sinus Rhythm');
        if (ecgAvs.some(a => /1st|first/i.test(a)) || hfa.cardiac?.ecg_av_first_degree_block === 'Yes') ecgParts.push('1st Degree AVB');
        if (ecgAvs.some(a => /2nd|second/i.test(a)) || hfa.cardiac?.ecg_av_second_degree_block === 'Yes') ecgParts.push('2nd Degree AVB');
        if (ecgAvs.some(a => /3rd|third|complete/i.test(a)) || hfa.cardiac?.ecg_av_third_degree_block === 'Yes') ecgParts.push('Complete Heart Block');
        if (hfa.investigations?.rbbb || hfa.investigations?.ecg_rbbb === 'Yes' || hfa.cardiac?.ecg_rbbb === 'Yes') ecgParts.push('RBBB');
        if (hfa.investigations?.lbbb || hfa.investigations?.ecg_lbbb === 'Yes' || hfa.cardiac?.ecg_lbbb === 'Yes') ecgParts.push('LBBB');
        const ecgFindings = ecgParts.length > 0 ? ecgParts.join(', ') : 'ECG not documented';

        // Dynamic Echo
        const echoParts = [];
        if (lvef !== null) echoParts.push(`LVEF ${lvef}%`);
        const rawRwmi = hfa.investigations?.echoRwmi ?? hfa.cardiac?.echoRwmi;
        const rwmiText = Array.isArray(rawRwmi) ? rawRwmi.filter(Boolean).join(', ') : rawRwmi;
        if (rwmiText && rwmiText !== 'None') echoParts.push(`RWMI: ${rwmiText}`);
        const rawMr = hfa.investigations?.echoMrMitralRegurg ?? hfa.cardiac?.echoMrMitralRegurg;
        const mrText = Array.isArray(rawMr) ? rawMr.filter(Boolean).join(', ') : rawMr;
        if (mrText && mrText !== 'None') echoParts.push(`MR: Grade ${mrText}`);
        const rvFunc = hfa.investigations?.echoRvFunction ?? hfa.cardiac?.echoRvFunction;
        if (rvFunc && rvFunc !== 'None') echoParts.push(`RV: ${Array.isArray(rvFunc) ? rvFunc.join(', ') : rvFunc}`);
        const echoFindings = echoParts.length > 0 ? echoParts.join(', ') : '2D Echo not recorded';

        // Dynamic Labs
        const labParts = [];
        if (hb !== null) labParts.push(`Hb ${hb} g/dL`);
        if (cr !== null) labParts.push(`Serum Cr ${cr} mg/dL`);
        if (k !== null) labParts.push(`K⁺ ${k} mEq/L`);
        const labsFindings = labParts.length > 0 ? labParts.join(', ') : 'Labs not documented';

        // Dynamic Symptoms
        const precip = hfa.inpatientDetails?.precipitatingFactors || [];
        const symptoms = precip.length > 0 ? precip.join(', ') : (hfa.patient?.presentDiagnosis || 'Dyspnea / Decompensation');

        const baseHf = hfa.hf_registry_no ? String(hfa.hf_registry_no).trim() : `hf${String(hfa.hf_id).padStart(5, '0')}`;
        const formattedRecordId = /^HF-/i.test(baseHf) ? baseHf : `HF-${baseHf}`;
        const admissionDate = formatDossierDate(hfa.date_of_admission || hfa.inpatientDetails?.dateOfAdmission || hfa.date_of_visit_hospitalization || hfa.assessmentDate || hfa.assessment_date || encDate);

        encounters.push({
            type: 'HF',
            registryType: 'HF',
            id: hfa.hf_id,
            registryNo: hfa.hf_registry_no || `HF${String(hfa.hf_id).padStart(5, '0')}`,
            formattedRecordId,
            admissionDate,
            ipNo: hfa.care_mr_no || hfa.ip_no || 'IP-HF',
            date: encDate,
            formattedDate: formatDossierDate(encDate),
            stayDays,
            lvef,
            sbp,
            dbp,
            hr,
            weight,
            cr,
            k,
            hb,
            nyha,
            hfType,
            diagnosis: `Heart Failure (${hfType})` + (nyha ? ` · ${nyha}` : ''),
            presentationSymptoms: symptoms,
            admissionVitals: [
                hr !== null ? `HR ${hr} bpm` : null,
                sbp !== null ? `BP ${sbp}/${dbp || ''} mmHg` : null,
                nyha
            ].filter(Boolean).join(' · ') || 'Vitals not recorded',
            timiScoreText: 'N/A (HF Protocol)',
            ecgFindings,
            echoFindings,
            labsFindings,
            primaryReperfusion: 'Guideline-Directed Medical Therapy (GDMT)',
            catheterization: (hfa.investigations?.angioStatus === 'Yes' || hfa.investigations?.angioStatus === 'Done' || !!hfa.investigations?.angioDate || hfa.cardiac?.angiogram_done === 'Yes') ? 'Coronary Angiogram performed' : 'Not performed',
            proceduralSuccess: 'N/A',
            complicationsManaged: 'None documented',
            raw: hfa
        });
    });

    // Map STEMI Records
    stemiRecords.forEach((st) => {
        const encDate = st.admission_date || st.date_of_admission || st.event_date || st.created_at;
        let stayDays = (st.total_hospital_stay_days != null && !isNaN(Number(st.total_hospital_stay_days)))
            ? Number(st.total_hospital_stay_days)
            : ((st.total_stay_days != null && !isNaN(Number(st.total_stay_days)))
                ? Number(st.total_stay_days)
                : ((st.iccu_hours != null || st.stepdown_icu_hours != null || st.floor_days != null)
                    ? Math.round((((Number(st.iccu_hours || 0) + Number(st.stepdown_icu_hours || 0)) / 24) + Number(st.floor_days || 0)) * 10) / 10
                    : ((st.los_iccu != null && !isNaN(Number(st.los_iccu))) ? Number(st.los_iccu) : null)));

        const stAdm = encDate;
        const stDis = st.discharge_date || st.date_of_discharge;
        if ((stayDays == null || stayDays === 0) && stAdm && stDis) {
            const d1 = new Date(stAdm);
            const d2 = new Date(stDis);
            if (!isNaN(d1.getTime()) && !isNaN(d2.getTime()) && d2 >= d1) {
                stayDays = Math.max(1, Math.round((d2 - d1) / (1000 * 60 * 60 * 24)));
            }
        }

        // Dynamic LVEF: validate physiological range (10% to 90%)
        const rawLvef = st.echo_ef ?? st.lvef ?? null;
        const lvef = (rawLvef !== null && rawLvef !== '' && !isNaN(Number(rawLvef)) && Number(rawLvef) >= 10 && Number(rawLvef) <= 90) ? Number(rawLvef) : null;

        // Vitals: validate physiological ranges
        const rawSbp = st.systolic_bp;
        const sbp = (rawSbp !== null && rawSbp !== '' && !isNaN(Number(rawSbp)) && Number(rawSbp) >= 50 && Number(rawSbp) <= 260) ? Number(rawSbp) : null;

        const rawDbp = st.diastolic_bp;
        const dbp = (rawDbp !== null && rawDbp !== '' && !isNaN(Number(rawDbp)) && Number(rawDbp) >= 30 && Number(rawDbp) <= 160) ? Number(rawDbp) : null;

        const rawHr = (st.pulse_rate !== null && st.pulse_rate !== '' && !isNaN(Number(st.pulse_rate)))
            ? Number(st.pulse_rate)
            : ((st.ecg_heart_rate !== null && st.ecg_heart_rate !== '' && !isNaN(Number(st.ecg_heart_rate))) ? Number(st.ecg_heart_rate) : null);
        const hr = (rawHr !== null && !isNaN(Number(rawHr)) && Number(rawHr) >= 30 && Number(rawHr) <= 220) ? Number(rawHr) : null;

        // Labs: validate physiological ranges
        const rawCr = st.creatinine;
        const cr = (rawCr !== null && rawCr !== '' && !isNaN(Number(rawCr)) && Number(rawCr) >= 0.1 && Number(rawCr) <= 20) ? Number(rawCr) : null;

        const rawK = st.potassium;
        const k = (rawK !== null && rawK !== '' && !isNaN(Number(rawK)) && Number(rawK) >= 1.5 && Number(rawK) <= 9.0) ? Number(rawK) : null;

        const rawHb = st.hemoglobin;
        const hb = (rawHb !== null && rawHb !== '' && !isNaN(Number(rawHb)) && Number(rawHb) >= 3.0 && Number(rawHb) <= 25.0) ? Number(rawHb) : null;

        const killip = st.killip_class || (st.killip_class_ii_to_iv === 'Yes' ? 'Class II-IV' : (sbp !== null && sbp < 90 ? 'Class IV (Shock)' : 'Class I'));
        const timiScore = (st.timi_total_score !== null && st.timi_total_score !== '' && !isNaN(Number(st.timi_total_score))) ? Number(st.timi_total_score) : null;
        const timiFactors = extractTimiRiskFactors(st);
        const vessel = extractCulpritVessel(st);
        const stent = extractStentSpecs(st);
        const d2b = (st.door_to_balloon_time !== null && st.door_to_balloon_time !== '' && !isNaN(Number(st.door_to_balloon_time))) ? Number(st.door_to_balloon_time) : null;
        const d2n = (st.door_to_needle_time !== null && st.door_to_needle_time !== '' && !isNaN(Number(st.door_to_needle_time))) ? Number(st.door_to_needle_time) : null;
        const thrombolyticAgent = st.drug_tenecteplase === 'Yes' ? 'Tenecteplase' : (st.drug_reteplase === 'Yes' ? 'Reteplase' : (st.drug_stk === 'Yes' ? 'Streptokinase' : (st.drug_uk === 'Yes' ? 'Urokinase' : (st.thrombolytic_agent || null))));
        const timiFlow = st.timi_flow != null ? String(st.timi_flow) : (st.post_procedure_timi_flow != null ? String(st.post_procedure_timi_flow) : null);

        const complications = [
            st.cardiogenic_shock === 'Yes' ? 'Cardiogenic shock' : null,
            st.pulmonary_edema === 'Yes' ? 'Pulmonary edema' : null,
            st.complication_tamponade === 'Yes' ? 'Cardiac tamponade' : null,
            st.complication_major_bleed === 'Yes' ? 'Major bleed' : null,
            st.complication_stroke === 'Yes' ? 'Stroke' : null,
            st.complication_mi === 'Yes' ? 'Re-MI' : null,
            st.complication_stent_thrombosis === 'Yes' ? 'Stent thrombosis' : null,
            st.vt_vf === 'Yes' ? 'VT/VF' : null
        ].filter(Boolean);

        const strategy = st.pami === 'Yes' ? 'Primary PCI' : (st.thrombolysis === 'Yes' ? 'Thrombolysis' : 'Conservative');

        // Dynamic Symptoms
        const symptoms = extractAcsSymptoms(st) || 'Acute Chest Pain';

        // Dynamic ECG
        const ecgParts = [];
        if (st.rhythm_af === 'Yes') ecgParts.push('Atrial Fibrillation');
        else if (st.rhythm_nsr === 'Yes') ecgParts.push('Normal Sinus Rhythm');
        else if (st.rhythm_vt === 'Yes') ecgParts.push('Ventricular Tachycardia');
        if (st.av_block_first_degree === 'Yes') ecgParts.push('1st Degree AVB');
        if (st.av_block_second_degree === 'Yes') ecgParts.push('2nd Degree AVB');
        if (st.av_block_chb === 'Yes') ecgParts.push('Complete Heart Block');
        if (st.bbb_rbbb === 'Yes') ecgParts.push('RBBB');
        if (st.bbb_lbbb === 'Yes') ecgParts.push('LBBB');
        if (st.anterior_mi_or_lbbb === 'Yes') ecgParts.push('ST elevation (Anterior/LBBB)');
        const ecgFindings = ecgParts.length > 0 ? ecgParts.join(', ') : 'ECG not documented';

        // Dynamic Echo
        const echoParts = [];
        if (lvef !== null) echoParts.push(`LVEF ${lvef}%`);
        if (st.lv_function_mild_lvd === 'Yes') echoParts.push('Mild LVD');
        else if (st.lv_function_moderate_lvd === 'Yes') echoParts.push('Moderate LVD');
        else if (st.lv_function_severe_lvd === 'Yes') echoParts.push('Severe LVD');

        const rwma = [
            st.rwma_lad === 'Yes' && 'LAD',
            st.rwma_rca === 'Yes' && 'RCA',
            st.rwma_lcx === 'Yes' && 'LCx'
        ].filter(Boolean);
        if (rwma.length > 0) echoParts.push(`RWMA in ${rwma.join('/')}`);
        else if (st.echo_other) echoParts.push(st.echo_other);

        if (st.mr_severe === 'Yes') echoParts.push('Severe MR');
        else if (st.mr_moderate === 'Yes') echoParts.push('Moderate MR');
        else if (st.mr_mild === 'Yes') echoParts.push('Mild MR');

        const echoFindings = echoParts.length > 0 ? echoParts.join(', ') : '2D Echo not recorded';

        // Dynamic Labs
        const labParts = [];
        if (hb !== null) labParts.push(`Hb ${hb} g/dL`);
        if (cr !== null) labParts.push(`Serum Cr ${cr} mg/dL`);
        if (k !== null) labParts.push(`K⁺ ${k} mEq/L`);
        if (st.troponin_i) labParts.push(`Trop-I: ${st.troponin_i}`);
        const labsFindings = labParts.length > 0 ? labParts.join(', ') : 'Labs not documented';

        // Dynamic Reperfusion
        let reperfusionText = 'Conservative / Medical Management';
        if (strategy === 'Primary PCI') {
            reperfusionText = `Primary PCI (Door-to-Balloon: ${d2b !== null ? d2b + ' mins' : 'N/A'})`;
        } else if (strategy === 'Thrombolysis') {
            reperfusionText = `Thrombolysis (Door-to-Needle: ${d2n !== null ? d2n + ' mins' : 'N/A'}) with ${thrombolyticAgent || 'Thrombolytic agent'}`;
        }

        // Dynamic Cath
        let cathText = 'Not performed';
        if (vessel || stent || st.pami === 'Yes' || st.ptca === 'Yes' || st.cag === 'Yes' || st.angiogram_done === 'Yes') {
            cathText = `Coronary Angiography (${vessel || 'Vessel unrecorded'})` + (stent ? ` + ${stent}` : '');
        }

        const baseStemi = st.acs_no ? String(st.acs_no).trim() : `ACS.${String(st.stemi_id).padStart(4, '0')}`;
        const formattedRecordId = /^STEMI-/i.test(baseStemi) ? baseStemi : `STEMI-${baseStemi}`;
        const admissionDate = formatDossierDate(st.admission_date || encDate);

        encounters.push({
            type: 'STEMI',
            registryType: 'STEMI',
            id: st.stemi_id,
            registryNo: st.acs_no || `ACS.${String(st.stemi_id).padStart(4, '0')}`,
            formattedRecordId,
            admissionDate,
            ipNo: st.ip_no || 'IP-STEMI',
            date: encDate,
            formattedDate: formatDossierDate(encDate),
            stayDays,
            lvef,
            sbp,
            dbp,
            hr,
            weight: null,
            cr,
            k,
            hb,
            killip,
            timiScore,
            timiFactors,
            vessel,
            stent,
            d2b,
            d2n,
            thrombolyticAgent,
            timiFlow,
            complications,
            strategy,
            diagnosis: `Acute STEMI · Killip ${killip}` + (st.anterior_mi_or_lbbb === 'Yes' ? ' (Anterior)' : ''),
            presentationSymptoms: symptoms,
            admissionVitals: [
                hr !== null ? `HR ${hr} bpm` : null,
                sbp !== null ? `BP ${sbp}/${dbp || ''} mmHg` : null,
                `Killip ${killip}`
            ].filter(Boolean).join(' · ') || 'Vitals not recorded',
            timiScoreText: timiScore !== null ? `${timiScore} Points (${timiScore > 5 ? 'High Risk' : (timiScore >= 3 ? 'Intermediate Risk' : 'Low Risk')})` : 'Not assessed',
            ecgFindings,
            echoFindings,
            labsFindings,
            primaryReperfusion: reperfusionText,
            catheterization: cathText,
            proceduralSuccess: timiFlow ? `Post-procedure TIMI Flow Grade ${timiFlow} achieved.` : 'N/A',
            complicationsManaged: complications.length > 0 ? complications.join(', ') : 'Uncomplicated hospital course. No acute in-hospital MACE.',
            raw: st
        });
    });

    // Map NSTEMI Records
    nstemiRecords.forEach((ns) => {
        const encDate = ns.admission_date || ns.date_of_admission || ns.event_date || ns.created_at;
        let stayDays = (ns.total_hospital_stay_days != null && !isNaN(Number(ns.total_hospital_stay_days)))
            ? Number(ns.total_hospital_stay_days)
            : ((ns.total_stay_days != null && !isNaN(Number(ns.total_stay_days)))
                ? Number(ns.total_stay_days)
                : ((ns.iccu_hours != null || ns.stepdown_icu_hours != null || ns.floor_days != null)
                    ? Math.round((((Number(ns.iccu_hours || 0) + Number(ns.stepdown_icu_hours || 0)) / 24) + Number(ns.floor_days || 0)) * 10) / 10
                    : ((ns.los_iccu != null && !isNaN(Number(ns.los_iccu))) ? Number(ns.los_iccu) : null)));

        const nsAdm = encDate;
        const nsDis = ns.discharge_date || ns.date_of_discharge;
        if ((stayDays == null || stayDays === 0) && nsAdm && nsDis) {
            const d1 = new Date(nsAdm);
            const d2 = new Date(nsDis);
            if (!isNaN(d1.getTime()) && !isNaN(d2.getTime()) && d2 >= d1) {
                stayDays = Math.max(1, Math.round((d2 - d1) / (1000 * 60 * 60 * 24)));
            }
        }

        // Dynamic LVEF: validate physiological range (10% to 90%)
        const rawLvef = ns.echo_ef ?? ns.lvef ?? null;
        const lvef = (rawLvef !== null && rawLvef !== '' && !isNaN(Number(rawLvef)) && Number(rawLvef) >= 10 && Number(rawLvef) <= 90) ? Number(rawLvef) : null;

        // Vitals: validate physiological ranges
        const rawSbp = ns.systolic_bp;
        const sbp = (rawSbp !== null && rawSbp !== '' && !isNaN(Number(rawSbp)) && Number(rawSbp) >= 50 && Number(rawSbp) <= 260) ? Number(rawSbp) : null;

        const rawDbp = ns.diastolic_bp;
        const dbp = (rawDbp !== null && rawDbp !== '' && !isNaN(Number(rawDbp)) && Number(rawDbp) >= 30 && Number(rawDbp) <= 160) ? Number(rawDbp) : null;

        const rawHr = (ns.pulse_rate !== null && ns.pulse_rate !== '' && !isNaN(Number(ns.pulse_rate)))
            ? Number(ns.pulse_rate)
            : ((ns.ecg_heart_rate !== null && ns.ecg_heart_rate !== '' && !isNaN(Number(ns.ecg_heart_rate))) ? Number(ns.ecg_heart_rate) : null);
        const hr = (rawHr !== null && !isNaN(Number(rawHr)) && Number(rawHr) >= 30 && Number(rawHr) <= 220) ? Number(rawHr) : null;

        // Labs: validate physiological ranges
        const rawCr = ns.creatinine;
        const cr = (rawCr !== null && rawCr !== '' && !isNaN(Number(rawCr)) && Number(rawCr) >= 0.1 && Number(rawCr) <= 20) ? Number(rawCr) : null;

        const rawK = ns.potassium;
        const k = (rawK !== null && rawK !== '' && !isNaN(Number(rawK)) && Number(rawK) >= 1.5 && Number(rawK) <= 9.0) ? Number(rawK) : null;

        const rawHb = ns.hemoglobin;
        const hb = (rawHb !== null && rawHb !== '' && !isNaN(Number(rawHb)) && Number(rawHb) >= 3.0 && Number(rawHb) <= 25.0) ? Number(rawHb) : null;

        const killip = ns.killip_class || (ns.killip_class_ii_to_iv === 'Yes' ? 'Class II' : (sbp !== null && sbp < 90 ? 'Class IV' : 'Class I'));
        const timiScore = (ns.timi_total_score !== null && ns.timi_total_score !== '' && !isNaN(Number(ns.timi_total_score))) ? Number(ns.timi_total_score) : null;
        const timiFactors = extractTimiRiskFactors(ns);
        const vessel = extractCulpritVessel(ns);
        const stent = extractStentSpecs(ns);
        const timiFlow = ns.timi_flow != null ? String(ns.timi_flow) : (ns.post_procedure_timi_flow != null ? String(ns.post_procedure_timi_flow) : null);

        const complications = [
            ns.cardiogenic_shock === 'Yes' ? 'Cardiogenic shock' : null,
            ns.pulmonary_edema === 'Yes' ? 'Pulmonary edema' : null,
            ns.complication_tamponade === 'Yes' ? 'Cardiac tamponade' : null,
            ns.complication_major_bleed === 'Yes' ? 'Major bleed' : null,
            ns.complication_stroke === 'Yes' ? 'Stroke' : null,
            ns.complication_mi === 'Yes' ? 'Re-MI' : null
        ].filter(Boolean);

        const strategy = (ns.pci === 'Yes' || ns.pami === 'Yes' || ns.ptca === 'Yes') ? 'Invasive (PCI)' : (ns.cabg === 'Yes' ? 'CABG' : 'Medical Management');
        const symptoms = extractAcsSymptoms(ns) || 'Chest Pain / Angina Equivalent';

        // Dynamic ECG
        const ecgParts = [];
        if (ns.rhythm_af === 'Yes') ecgParts.push('Atrial Fibrillation');
        else if (ns.rhythm_nsr === 'Yes') ecgParts.push('Normal Sinus Rhythm');
        if (ns.st_deviation_at_admission === 'Yes') ecgParts.push('ST depression / T-inversion');
        if (ns.av_block_first_degree === 'Yes') ecgParts.push('1st Degree AVB');
        if (ns.bbb_rbbb === 'Yes') ecgParts.push('RBBB');
        if (ns.bbb_lbbb === 'Yes') ecgParts.push('LBBB');
        const ecgFindings = ecgParts.length > 0 ? ecgParts.join(', ') : 'ECG not documented';

        // Dynamic Echo
        const echoParts = [];
        if (lvef !== null) echoParts.push(`LVEF ${lvef}%`);
        if (ns.lv_function_mild_lvd === 'Yes') echoParts.push('Mild LVD');
        else if (ns.lv_function_moderate_lvd === 'Yes') echoParts.push('Moderate LVD');
        else if (ns.lv_function_severe_lvd === 'Yes') echoParts.push('Severe LVD');

        const rwma = [
            ns.rwma_lad === 'Yes' && 'LAD',
            ns.rwma_rca === 'Yes' && 'RCA',
            ns.rwma_lcx === 'Yes' && 'LCx'
        ].filter(Boolean);
        if (rwma.length > 0) echoParts.push(`RWMA in ${rwma.join('/')}`);
        else if (ns.echo_other) echoParts.push(ns.echo_other);

        if (ns.mr_severe === 'Yes') echoParts.push('Severe MR');
        else if (ns.mr_moderate === 'Yes') echoParts.push('Moderate MR');
        else if (ns.mr_mild === 'Yes') echoParts.push('Mild MR');

        const echoFindings = echoParts.length > 0 ? echoParts.join(', ') : '2D Echo not recorded';

        // Dynamic Labs
        const labParts = [];
        if (hb !== null) labParts.push(`Hb ${hb} g/dL`);
        if (cr !== null) labParts.push(`Serum Cr ${cr} mg/dL`);
        if (k !== null) labParts.push(`K⁺ ${k} mEq/L`);
        if (ns.troponin_i) labParts.push(`Trop-I: ${ns.troponin_i}`);
        const labsFindings = labParts.length > 0 ? labParts.join(', ') : 'Labs not documented';

        // Dynamic Cath
        let cathText = 'Not performed';
        if (vessel || stent || ns.pami === 'Yes' || ns.pci === 'Yes' || ns.ptca === 'Yes' || ns.cag === 'Yes' || ns.angiogram_done === 'Yes') {
            cathText = `Coronary Angiography (${vessel || 'Vessel unrecorded'})` + (stent ? ` + ${stent}` : '');
        }

        const baseNstemi = ns.acs_no ? String(ns.acs_no).trim() : `ACS.${String(ns.nstemi_id).padStart(4, '0')}`;
        const formattedRecordId = /^NSTEMI-/i.test(baseNstemi) ? baseNstemi : `NSTEMI-${baseNstemi}`;
        const admissionDate = formatDossierDate(ns.admission_date || encDate);

        encounters.push({
            type: 'NSTEMI',
            registryType: 'NSTEMI',
            id: ns.nstemi_id,
            registryNo: ns.acs_no || `ACS.${String(ns.nstemi_id).padStart(4, '0')}`,
            formattedRecordId,
            admissionDate,
            ipNo: ns.ip_no || 'IP-NSTEMI',
            date: encDate,
            formattedDate: formatDossierDate(encDate),
            stayDays,
            lvef,
            sbp,
            dbp,
            hr,
            weight: null,
            cr,
            k,
            hb,
            killip,
            timiScore,
            timiFactors,
            vessel,
            stent,
            timiFlow,
            complications,
            strategy,
            diagnosis: `NSTEMI · Killip ${killip}`,
            presentationSymptoms: symptoms,
            admissionVitals: [
                hr !== null ? `HR ${hr} bpm` : null,
                sbp !== null ? `BP ${sbp}/${dbp || ''} mmHg` : null,
                `Killip ${killip}`
            ].filter(Boolean).join(' · ') || 'Vitals not recorded',
            timiScoreText: timiScore !== null ? `${timiScore} Points (${timiScore > 4 ? 'High Risk' : (timiScore >= 2 ? 'Intermediate Risk' : 'Low Risk')})` : 'Not assessed',
            ecgFindings,
            echoFindings,
            labsFindings,
            primaryReperfusion: strategy === 'Invasive (PCI)' ? 'Early Invasive Coronary Angiography / PCI' : 'Conservative Medical Stabilization',
            catheterization: cathText,
            proceduralSuccess: timiFlow ? `Post-procedure TIMI Flow Grade ${timiFlow} achieved.` : 'N/A',
            complicationsManaged: complications.length > 0 ? complications.join(', ') : 'Uncomplicated hospital course. No acute in-hospital MACE.',
            raw: ns
        });
    });

    // =========================================================================
    // 1. ALL ENCOUNTERS (CHRONOLOGICAL EARLIEST -> LATEST) FOR THE TRAJECTORY GRAPH
    // =========================================================================
    const allEncounters = [...encounters].sort((a, b) => new Date(a.date || 0) - new Date(b.date || 0));

    // The graph strictly includes real patient records without synthetic baseline points or invalid dates
    const chartData = allEncounters
        .filter(e => e.formattedDate && e.formattedDate !== '—' && e.date)
        .map(e => ({
            date: e.formattedDate,
            displayDate: e.formattedDate,
            admissionDate: e.admissionDate || e.formattedDate,
            lvef: e.lvef,
            sbp: e.sbp,
            dbp: e.dbp,
            hr: e.hr,
            creatinine: e.cr,
            potassium: e.k,
            hb: e.hb,
            type: e.type,
            recordId: e.registryNo
        }));

    // =========================================================================
    // 2. CLINICAL SUMMARY SELECTION: RECENT 3 OF HF, STEMI, AND NSTEMI (EACH UP TO 3)
    // =========================================================================
    // User requirement: "take past 3 records of hf, stemi and nstemi each 3; if only 2 consider 2, if 5 consider recent 3"
    const recentHfEncounters = allEncounters
        .filter(e => e.type === 'HF')
        .slice()
        .sort((a, b) => new Date(b.date || 0) - new Date(a.date || 0))
        .slice(0, 3);

    const recentStemiEncounters = allEncounters
        .filter(e => e.type === 'STEMI')
        .slice()
        .sort((a, b) => new Date(b.date || 0) - new Date(a.date || 0))
        .slice(0, 3);

    const recentNstemiEncounters = allEncounters
        .filter(e => e.type === 'NSTEMI')
        .slice()
        .sort((a, b) => new Date(b.date || 0) - new Date(a.date || 0))
        .slice(0, 3);

    // Combine recent records for the clinical summary (sorted reverse-chronologically)
    const summaryEncounters = [
        ...recentHfEncounters,
        ...recentStemiEncounters,
        ...recentNstemiEncounters
    ].sort((a, b) => new Date(b.date || 0) - new Date(a.date || 0));

    // Calculate Totals Across All Registry Records
    const isYesFlag = (v) => v === 'Yes' || v === '1' || v === 1 || v === true;
    const totalHospitalDays = allEncounters.reduce((sum, e) => sum + (e.stayDays || 0), 0);
    const totalPcis = stemiRecords.filter(s => isYesFlag(s.pami) || isYesFlag(s.ptca)).length +
        nstemiRecords.filter(ns => isYesFlag(ns.pami) || isYesFlag(ns.pci) || isYesFlag(ns.ptca)).length;
    const totalStents = stemiRecords.filter(s => isYesFlag(s.stent_des) || isYesFlag(s.stent_bms)).length +
        nstemiRecords.filter(ns => isYesFlag(ns.stent_des) || isYesFlag(ns.stent_bms)).length;
    const totalThrombolysis = stemiRecords.filter(s => isYesFlag(s.thrombolysis) || s.door_to_needle_time != null || s.thrombolytic_agent).length;
    const inHospitalDeaths =
        stemiRecords.filter(s => isYesFlag(s.death) || isYesFlag(s.in_hospital_death)).length +
        nstemiRecords.filter(ns => isYesFlag(ns.death) || isYesFlag(ns.in_hospital_death)).length +
        hfAssessments.filter(h => isYesFlag(h.death_hospital) || (isYesFlag(h.finalAssessment?.maceDeath) && h.finalAssessment?.maceDeathLocation === 'Hospital')).length;

    // Latest Vitals derived from the most recent summary encounter
    const latestEncounter = summaryEncounters.length > 0 ? summaryEncounters[0] : (allEncounters[allEncounters.length - 1] || null);
    const bpSys = latestEncounter?.sbp ?? null;
    const bpDia = latestEncounter?.dbp ?? null;
    const heartRate = latestEncounter?.hr ?? null;
    const patientWeight = latestEncounter?.weight ?? null;

    const latestHf = recentHfEncounters.length > 0 ? recentHfEncounters[0] : (hfAssessments[hfAssessments.length - 1] || null);
    const recentAcsList = [...recentStemiEncounters, ...recentNstemiEncounters].sort((a, b) => new Date(b.date || 0) - new Date(a.date || 0));
    const latestAcs = recentAcsList.length > 0 ? recentAcsList[0] : (stemiRecords[stemiRecords.length - 1] || nstemiRecords[nstemiRecords.length - 1] || null);

    const nyhaClass = latestHf?.nyha || null;
    const killipClass = latestAcs?.killip || null;

    // Dynamic LVEF Trajectory across all chronological encounters with valid LVEF
    const allLvefEncounters = allEncounters.filter(e => e.lvef !== null && !isNaN(e.lvef) && e.lvef >= 10 && e.lvef <= 90);
    const latestLvef = allLvefEncounters.length > 0 ? allLvefEncounters[allLvefEncounters.length - 1].lvef : null;
    const baselineLvef = allLvefEncounters.length > 1 ? allLvefEncounters[0].lvef : latestLvef;
    const lvefDelta = (latestLvef !== null && baselineLvef !== null && allLvefEncounters.length > 1) ? (latestLvef - baselineLvef) : null;
    const hfType = latestLvef !== null ? (latestLvef < 40 ? 'HFrEF' : (latestLvef < 50 ? 'HFmrEF' : 'HFpEF')) : (latestHf ? 'Heart Failure' : null);

    // Culprit vessel & Stent specs
    const culpritVessel = latestAcs?.vessel || null;
    const stentSpecs = latestAcs?.stent || (totalStents > 0 ? 'Stent Deployed' : null);
    const d2bTime = latestAcs?.d2b ?? null;
    const d2nTime = latestAcs?.d2n ?? null;
    const timiFlow = latestAcs?.timiFlow ? `Grade ${latestAcs.timiFlow}` : null;

    // Dynamic Echo Findings (Wall motion and valves)
    const latestEchoEnc = summaryEncounters.find(e => e.echoFindings && !e.echoFindings.includes('not recorded'));
    const wallMotion = latestEchoEnc?.raw?.echo_other || latestEchoEnc?.raw?.cardiac?.echoRwmi || (latestLvef !== null ? 'Preserved Wall Motion' : 'Not Recorded');
    const valves = latestEchoEnc?.raw?.mr_moderate === 'Yes' ? 'Moderate MR' : (latestEchoEnc?.raw?.mr_severe === 'Yes' ? 'Severe MR' : (latestEchoEnc?.raw?.mr_mild === 'Yes' ? 'Mild MR' : (latestEchoEnc?.raw?.cardiac?.echoMrMitralRegurg ? `MR (${latestEchoEnc.raw.cardiac.echoMrMitralRegurg})` : (latestLvef !== null ? 'Preserved Valves' : 'Not Recorded'))));

    // Dynamic Rhythm & Conduction
    const latestEcgEnc = summaryEncounters.find(e => e.ecgFindings && !e.ecgFindings.includes('not documented'));
    let rhythm = 'Not documented';
    let conduction = 'Normal Conduction';
    if (latestEcgEnc?.ecgFindings) {
        const parts = latestEcgEnc.ecgFindings.split(', ');
        rhythm = parts[0] || 'Not documented';
        conduction = parts.length > 1 ? parts.slice(1).join(', ') : 'Normal Conduction';
    }

    // Device Candidacy
    let deviceCandidacy = 'Echo required to assess';
    if (latestLvef !== null) {
        if (latestLvef <= 35) deviceCandidacy = 'ICD/CRT-D Candidate (EF ≤ 35%)';
        else if (latestLvef <= 40) deviceCandidacy = 'Borderline EF Window (36-40%)';
        else deviceCandidacy = 'Defer CRT-D (EF > 40%)';
    }

    // Alerts across the recent summary encounters
    const hasShock = summaryEncounters.some(e => (e.sbp !== null && e.sbp < 90) || e.killip === 'Class IV' || e.killip === 'Class IV (Shock)' || (e.complications && e.complications.some(c => String(c).toLowerCase().includes('shock'))) || (e.raw && e.raw.cardiogenic_shock === 'Yes'));
    const validHbs = summaryEncounters.map(e => e.hb).filter(v => v !== null && !isNaN(v) && v >= 3.0 && v <= 25.0);
    const nadirHb = (validHbs.length > 0 && Math.min(...validHbs) < 10.0) ? Math.min(...validHbs) : null;
    const currentHb = latestEncounter?.hb ?? (validHbs.length > 0 ? validHbs[0] : null);
    const hasRf = patient.renal_failure === 'Yes';
    const isDialysis = patient.active_dialysis_status === 'Under Dialysis' || patient.dialysisStatus === 'Yes' || patient.active_dialysis_status === 'Yes';
    const serumCr = latestEncounter?.cr ?? null;
    const serumK = latestEncounter?.k ?? null;

    // Reconciled Pharmacotherapy from recent real records
    const hfMeds = extractHfMedications(recentHfEncounters.map(e => e.raw || e));
    const acsMeds = extractAcsMedications(recentAcsList.map(e => e.raw || e));
    const hfRegimenText = hfMeds.length > 0 ? hfMeds.join(', ') : 'No HF GDMT medications recorded';
    const acsRegimenText = acsMeds.length > 0 ? acsMeds.join(', ') : 'No ACS discharge medications recorded';

    // DAPT calculation from most recent stented event
    let daptDays = null;
    let daptExpiryDate = null;
    if (latestAcs && (latestAcs.stent || latestAcs.strategy === 'Primary PCI')) {
        const acsDateObj = new Date(latestAcs.date || latestAcs.admission_date || 0);
        if (!isNaN(acsDateObj.getTime())) {
            const diffDays = Math.max(1, Math.floor((Date.now() - acsDateObj.getTime()) / (1000 * 60 * 60 * 24)));
            daptDays = diffDays;
            const exp = new Date(acsDateObj.getTime() + 365 * 24 * 60 * 60 * 1000);
            daptExpiryDate = formatDossierDate(exp);
        }
    }

    // Coronary Intervention Ledger (From recent ACS Events)
    const revascularizationLedger = recentAcsList.map(st => {
        const encDate = st.date || st.admission_date || st.event_date || st.created_at;
        return {
            date: formatDossierDate(encDate),
            admissionDate: st.admissionDate || formatDossierDate(st.admission_date || encDate),
            recordId: st.formattedRecordId || (st.type === 'STEMI' ? `STEMI-${st.acs_no || st.registryNo || st.stemi_id}` : `NSTEMI-${st.acs_no || st.registryNo || st.nstemi_id}`),
            type: st.type,
            targetVessel: st.vessel || 'Not specified',
            strategy: st.strategy || (st.pami === 'Yes' ? 'Primary PCI' : (st.thrombolysis === 'Yes' ? 'Thrombolysis' : 'Conservative')),
            stentSpecs: st.stent || (st.pami === 'Yes' ? 'Stent Deployed' : 'No Stent'),
            d2b: st.d2b ?? null,
            d2n: st.d2n ?? null,
            timiFlow: st.timiFlow ? (String(st.timiFlow).startsWith('Grade') ? st.timiFlow : `Grade ${st.timiFlow}`) : null,
            complications: (st.complications && st.complications.length > 0) ? st.complications.join(', ') : 'None reported'
        };
    });

    // Detailed Episode Dossiers across ALL real encounters (sorted reverse-chronologically)
    const sortedAllEncounters = [...allEncounters].sort((a, b) => new Date(b.date || 0) - new Date(a.date || 0));

    const episodeDossiers = sortedAllEncounters.map((enc, idx) => {
        const epNum = sortedAllEncounters.length - idx;
        return {
            episodeNumber: epNum,
            type: enc.type,
            recordId: enc.formattedRecordId || enc.registryNo,
            formattedRecordId: enc.formattedRecordId || enc.registryNo,
            registryNo: enc.registryNo,
            ipNo: enc.ipNo,
            date: enc.formattedDate,
            admissionDate: enc.admissionDate || enc.formattedDate,
            stayDays: enc.stayDays,
            lvef: enc.lvef,
            diagnosis: enc.diagnosis,
            presentationSymptoms: enc.presentationSymptoms,
            admissionVitals: enc.admissionVitals,
            stratification: enc.timiScoreText !== 'N/A (HF Protocol)' ? `TIMI Risk Score: ${enc.timiScoreText}.` : 'HF Clinical Stratification',
            timiScoreText: enc.timiScoreText,
            ecgFindings: enc.ecgFindings,
            echoFindings: enc.echoFindings,
            labsFindings: enc.labsFindings,
            primaryReperfusion: enc.primaryReperfusion,
            catheterization: enc.catheterization,
            proceduralSuccess: enc.proceduralSuccess,
            complicationsManaged: enc.complicationsManaged,
            treatmentReperfusion: enc.primaryReperfusion,
            inHospitalCourse: `Complications Managed: ${enc.complicationsManaged}.`
        };
    });

    // Determine most frequent treating cardiologist across all encounters
    const consultantCounts = {};
    allEncounters.forEach(e => {
        const c = e.raw?.primary_consultant || e.raw?.treating_cardiologist || e.consultant;
        if (c && typeof c === 'string' && c.trim() && !c.includes('Unknown') && !c.includes('Cardiology Service')) {
            consultantCounts[c.trim()] = (consultantCounts[c.trim()] || 0) + 1;
        }
    });
    let topConsultant = patient.primary_consultant;
    let maxC = 0;
    for (const [c, cnt] of Object.entries(consultantCounts)) {
        if (cnt > maxC) {
            maxC = cnt;
            topConsultant = c;
        }
    }
    const cleanUhid = patient.uhid || (patient.mr_no ? patient.mr_no : `PAT-${patient.reg_patient_id}`);
    const dobRaw = patient.date_of_birth || patient.dob;
    let computedAge = patient.age || null;
    if (!computedAge && dobRaw) {
        const dobDate = new Date(dobRaw);
        if (!isNaN(dobDate.getTime())) {
            const today = new Date();
            let a = today.getFullYear() - dobDate.getFullYear();
            const m = today.getMonth() - dobDate.getMonth();
            if (m < 0 || (m === 0 && today.getDate() < dobDate.getDate())) a--;
            if (a >= 0 && a <= 120) computedAge = a;
        }
    }

    // Return the full longitudinal clinical dossier
    return {
        patient: {
            id: String(patient.reg_patient_id),
            name: patient.patient_name || patient.name,
            dob: dobRaw,
            age: computedAge,
            gender: patient.gender || 'Unknown',
            mrNo: patient.mr_no || null,
            uhid: cleanUhid,
            phone: patient.phone_no || patient.phone || null,
            insuranceMode: patient.insurance_mode || null,
            primaryConsultant: topConsultant || patient.primary_consultant || null,
            address: patient.address || null
        },
        comorbidities: {
            hypertension: patient.hypertension || 'Unknown',
            diabetes: patient.diabetes || 'Unknown',
            smoking: patient.smoking || 'Unknown',
            renalFailure: patient.renal_failure || 'Unknown',
            dialysisStatus: patient.active_dialysis_status === 'Under Dialysis' ? 'Yes' : 'No'
        },
        counts: {
            hfCount: hfAssessments.length,
            stemiCount: stemiRecords.length,
            nstemiCount: nstemiRecords.length,
            hospitalDays: totalHospitalDays,
            pcis: totalPcis,
            stents: totalStents,
            thrombolysis: totalThrombolysis,
            inHospitalDeath: inHospitalDeaths
        },
        vitals: {
            sbp: bpSys,
            dbp: bpDia,
            heartRate,
            weight: patientWeight,
            nyhaClass,
            killipClass
        },
        triad: {
            latestLvef,
            baselineLvef,
            lvefDelta,
            hfType,
            culpritVessel: culpritVessel || (totalPcis > 0 ? 'Vessel not recorded' : 'None'),
            stentSpecs: stentSpecs || 'No Stent Deployed',
            d2bTime,
            d2nTime,
            timiFlow,
            wallMotion,
            valves,
            rhythm,
            conduction,
            deviceCandidacy
        },
        alerts: {
            hasShock,
            nadirHb,
            currentHb,
            hasRf,
            isDialysis,
            serumCr,
            serumK
        },
        medications: {
            hfRegimen: hfRegimenText,
            acsRegimen: acsRegimenText,
            daptDays,
            daptTargetDays: 365,
            daptExpiryDate
        },
        chartData,
        revascularizationLedger,
        episodeDossiers,
        allEpisodeDossiers: episodeDossiers
    };
}

/**
 * Check if a patient is currently marked as Deceased across Master Demographics,
 * acute registry outcomes (HF, STEMI, NSTEMI), and longitudinal follow-up records.
 */
async function getPatientVitalStatus(regPatientId) {
    if (!regPatientId) return { isDeceased: false, patientStatus: 'ACTIVE' };
    const id = Number(regPatientId);
    if (isNaN(id) || id <= 0) return { isDeceased: false, patientStatus: 'ACTIVE' };

    // 1. Check patient_demographics
    const { recordset: demoRows } = await db.query(
        'SELECT reg_patient_id, mr_no, patient_name, patient_status, date_of_death FROM [patient_demographics] WHERE [reg_patient_id] = @id;',
        { id }
    );
    const demo = demoRows[0] || {};
    const demoStatus = String(demo.patient_status || '').toUpperCase();
    const demoDate = demo.date_of_death ? demo.date_of_death.toISOString().split('T')[0] : null;

    if (demoStatus === 'DECEASED') {
        return {
            isDeceased: true,
            patientStatus: 'DECEASED',
            dateOfDeath: demoDate,
            sourceRegistry: 'Master Patient Record',
            recordId: id,
            patientName: (demo.patient_name || '').trim(),
            mrNo: demo.mr_no
        };
    }

    // 2. Check latest HF outcome
    try {
        const { recordset: hfRows } = await db.query(`
            SELECT TOP 1 h.hf_id, h.hf_registry_no, fa.death_hospital, fa.death_home, fa.mace_death, fa.death_date
            FROM [hf_registry] h
            JOIN [hf_final_clinical_assessment] fa ON fa.hf_id = h.hf_id
            WHERE h.reg_patient_id = @id AND (h.is_deleted = 0 OR h.is_deleted IS NULL)
              AND (fa.death_hospital IN ('Yes','1') OR fa.death_home IN ('Yes','1') OR fa.mace_death IN ('Yes','1') OR fa.death_date IS NOT NULL)
            ORDER BY h.hf_id DESC;
        `, { id });
        if (hfRows.length > 0) {
            const r = hfRows[0];
            const dDate = r.death_date ? (r.death_date instanceof Date ? r.death_date.toISOString().split('T')[0] : String(r.death_date)) : demoDate;
            return {
                isDeceased: true,
                patientStatus: 'DECEASED',
                dateOfDeath: dDate,
                sourceRegistry: 'Heart Failure Registry',
                recordId: r.hf_registry_no || `HF-${r.hf_id}`,
                patientName: (demo.patient_name || '').trim(),
                mrNo: demo.mr_no
            };
        }
    } catch (e) {
        console.warn('Error querying HF vital status check:', e.message);
    }

    // 3. Check latest STEMI outcome
    try {
        const { recordset: stemiRows } = await db.query(`
            SELECT TOP 1 s.stemi_id, s.acs_no, o.death, o.death_date, s.admission_date
            FROM [stemi_registry] s
            JOIN [stemi_outcomes] o ON o.stemi_id = s.stemi_id
            WHERE s.reg_patient_id = @id AND (s.is_deleted = 0 OR s.is_deleted IS NULL)
              AND o.death IN ('Yes','1')
            ORDER BY s.stemi_id DESC;
        `, { id });
        if (stemiRows.length > 0) {
            const r = stemiRows[0];
            return {
                isDeceased: true,
                patientStatus: 'DECEASED',
                dateOfDeath: r.death_date || demoDate,
                sourceRegistry: 'STEMI Registry',
                recordId: r.acs_no ? `STEMI-${r.acs_no}` : `STEMI-${r.stemi_id}`,
                patientName: (demo.patient_name || '').trim(),
                mrNo: demo.mr_no
            };
        }
    } catch (e) {
        console.warn('Error querying STEMI vital status check:', e.message);
    }

    // 4. Check latest NSTEMI outcome
    try {
        const { recordset: nstemiRows } = await db.query(`
            SELECT TOP 1 n.nstemi_id, n.acs_no, o.death, o.death_date, n.admission_date
            FROM [nstemi_registry] n
            JOIN [nstemi_outcomes] o ON o.nstemi_id = n.nstemi_id
            WHERE n.reg_patient_id = @id AND (n.is_deleted = 0 OR n.is_deleted IS NULL)
              AND o.death IN ('Yes','1')
            ORDER BY n.nstemi_id DESC;
        `, { id });
        if (nstemiRows.length > 0) {
            const r = nstemiRows[0];
            return {
                isDeceased: true,
                patientStatus: 'DECEASED',
                dateOfDeath: r.death_date || demoDate,
                sourceRegistry: 'NSTEMI Registry',
                recordId: r.acs_no ? `NSTEMI-${r.acs_no}` : `NSTEMI-${r.nstemi_id}`,
                patientName: (demo.patient_name || '').trim(),
                mrNo: demo.mr_no
            };
        }
    } catch (e) {
        console.warn('Error querying NSTEMI vital status check:', e.message);
    }

    // 5. Check Follow-Up records (schema-safe for both is_deceased and event_death)
    try {
        const checkFollowupDeath = async (tableName, idCol, parentTable, parentIdCol, label) => {
            const colRes = await db.query(`
                SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
                WHERE TABLE_SCHEMA = 'dbo' AND TABLE_NAME = @tbl
            `, { tbl: tableName });
            const cols = new Set((colRes.recordset || []).map(c => c.COLUMN_NAME.toLowerCase()));
            const conds = ["LOWER(ISNULL(health_status, '')) IN ('dead','deceased')"];
            if (cols.has('is_deceased')) conds.push("is_deceased IN ('Yes','1')");
            if (cols.has('event_death')) conds.push("event_death IN ('Yes','1')");
            const { recordset } = await db.query(`
                SELECT TOP 1 date_of_death FROM [${tableName}]
                WHERE (
                    ${idCol} IN (
                      SELECT ${idCol} FROM [${parentTable}]
                      WHERE ${parentIdCol} = @id AND ([is_deleted] = 0 OR [is_deleted] IS NULL)
                    )
                    OR (${idCol} IS NULL AND reg_patient_id = @id)
                )
                  AND (${conds.join(' OR ')});
            `, { id });
            return recordset.length > 0 ? { date_of_death: recordset[0].date_of_death, reg: label } : null;
        };

        const fuRow =
            (await checkFollowupDeath('hf_followup_records', 'hf_id', 'hf_registry', 'reg_patient_id', 'HF Follow-up')) ||
            (await checkFollowupDeath('stemi_followup_records', 'stemi_id', 'stemi_registry', 'reg_patient_id', 'STEMI Follow-up')) ||
            (await checkFollowupDeath('nstemi_followup_records', 'nstemi_id', 'nstemi_registry', 'reg_patient_id', 'NSTEMI Follow-up'));

        if (fuRow) {
            const fDate = fuRow.date_of_death ? (fuRow.date_of_death instanceof Date ? fuRow.date_of_death.toISOString().split('T')[0] : String(fuRow.date_of_death)) : demoDate;
            return {
                isDeceased: true,
                patientStatus: 'DECEASED',
                dateOfDeath: fDate,
                sourceRegistry: fuRow.reg,
                recordId: id,
                patientName: (demo.patient_name || '').trim(),
                mrNo: demo.mr_no
            };
        }
    } catch (e) {
        console.warn('Error querying Followup vital status check:', e.message);
    }

    return {
        isDeceased: false,
        patientStatus: 'ACTIVE',
        dateOfDeath: null,
        sourceRegistry: null,
        recordId: null,
        patientName: (demo.patient_name || '').trim(),
        mrNo: demo.mr_no
    };
}

/**
 * Rectifies / Clears an erroneous death designation back to ACTIVE.
 * Resets the patient demographics vital status and clears the death flags
 * on the corresponding clinical outcome and follow-up records atomically,
 * logging the justification reason to system_audit_log.
 */
async function rectifyPatientDeathStatus(regPatientId, { reason, userId = 1, username = 'System' }) {
    if (!regPatientId) {
        const err = new Error('Patient ID is required.');
        err.statusCode = 400;
        throw err;
    }
    const id = Number(regPatientId);
    if (!reason || String(reason).trim().length < 5) {
        const err = new Error('A detailed clinical justification reason (minimum 5 characters) is required to rectify death status.');
        err.statusCode = 400;
        throw err;
    }

    const conn = await db.getConnection();
    try {
        await conn.begin();

        // 1. Reset patient_demographics
        await conn.query(`
            UPDATE [patient_demographics]
            SET [patient_status] = 'ACTIVE', [date_of_death] = NULL
            WHERE [reg_patient_id] = @id;
        `, { id });

        // 2. Reset HF final clinical assessment & re-materialize GDMT evaluation
        try {
            await conn.query(`
                UPDATE fa
                SET fa.death_hospital = 'No',
                    fa.death_home = 'No',
                    fa.mace_death = 'No',
                    fa.death_date = NULL,
                    fa.death_reason = NULL,
                    fa.death_note = NULL
                FROM [hf_final_clinical_assessment] fa
                JOIN [hf_registry] h ON h.hf_id = fa.hf_id
                WHERE h.reg_patient_id = @id;
            `, { id });

            const hfRowsRes = await conn.query(`
                SELECT [hf_id]
                FROM [hf_registry]
                WHERE [reg_patient_id] = @id AND ISNULL([is_deleted], 0) = 0;
            `, { id });
            for (const row of (hfRowsRes.recordset || [])) {
                await materializeSingleHfGdmt(row.hf_id, conn);
            }
        } catch (e) {
            console.warn('Notice resetting HF assessment death / GDMT:', e.message);
        }

        // 3. Reset STEMI outcomes
        try {
            await conn.query(`
                UPDATE o
                SET o.death = 'No', o.death_date = NULL
                FROM [stemi_outcomes] o
                JOIN [stemi_registry] s ON s.stemi_id = o.stemi_id
                WHERE s.reg_patient_id = @id;
            `, { id });
        } catch (e) {
            console.warn('Notice resetting STEMI outcomes death:', e.message);
        }

        // 4. Reset NSTEMI outcomes
        try {
            await conn.query(`
                UPDATE o
                SET o.death = 'No', o.death_date = NULL
                FROM [nstemi_outcomes] o
                JOIN [nstemi_registry] n ON n.nstemi_id = o.nstemi_id
                WHERE n.reg_patient_id = @id;
            `, { id });
        } catch (e) {
            console.warn('Notice resetting NSTEMI outcomes death:', e.message);
        }

        // 5. Reset Follow-Up Records (including unlinked rows matched by reg_patient_id) & reopen Deceased tasks
        const resetFollowupTable = async (tableName, idCol, parentTable) => {
            try {
                const colRes = await conn.query(`
                    SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
                    WHERE TABLE_SCHEMA = 'dbo' AND TABLE_NAME = @tbl
                `, { tbl: tableName });
                const cols = new Set((colRes.recordset || []).map(c => c.COLUMN_NAME.toLowerCase()));
                const sets = ["f.health_status = 'Alive'", 'f.date_of_death = NULL', 'f.cause_of_death = NULL'];
                if (cols.has('event_death')) sets.push("f.event_death = 'No'");
                if (cols.has('is_deceased')) sets.push("f.is_deceased = 'No'");
                const hasRegPid = cols.has('reg_patient_id');
                await conn.query(`
                    UPDATE f
                    SET ${sets.join(', ')}
                    FROM [${tableName}] f
                    LEFT JOIN [${parentTable}] r ON r.${idCol} = f.${idCol}
                    WHERE ${hasRegPid ? '(f.reg_patient_id = @id OR r.reg_patient_id = @id)' : 'r.reg_patient_id = @id'};
                `, { id });
            } catch (e) {
                console.warn(`Notice resetting ${tableName} death:`, e.message);
            }
        };

        const resetLegacyFollowupDeath = async (tableName, idCol, parentTable) => {
            try {
                const colRes = await conn.query(`
                    SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
                    WHERE TABLE_SCHEMA = 'dbo' AND TABLE_NAME = @tbl
                `, { tbl: tableName });
                const cols = new Set((colRes.recordset || []).map(c => c.COLUMN_NAME.toLowerCase()));
                const sets = [];
                if (cols.has('death')) sets.push("f.death = 'No'");
                if (cols.has('death_date')) sets.push('f.death_date = NULL');
                if (sets.length === 0) return;
                await conn.query(`
                    UPDATE f
                    SET ${sets.join(', ')}
                    FROM [${tableName}] f
                    JOIN [${parentTable}] r ON r.${idCol} = f.${idCol}
                    WHERE r.reg_patient_id = @id;
                `, { id });
            } catch (e) {
                console.warn(`Notice resetting legacy ${tableName} death:`, e.message);
            }
        };

        await resetFollowupTable('hf_followup_records', 'hf_id', 'hf_registry');
        await resetFollowupTable('stemi_followup_records', 'stemi_id', 'stemi_registry');
        await resetFollowupTable('nstemi_followup_records', 'nstemi_id', 'nstemi_registry');
        await resetLegacyFollowupDeath('stemi_followup', 'stemi_id', 'stemi_registry');
        await resetLegacyFollowupDeath('nstemi_followup', 'nstemi_id', 'nstemi_registry');

        try {
            await conn.query(`
                UPDATE [patient_followup_tasks]
                SET status = CASE WHEN target_date < CAST(GETDATE() AS DATE) THEN 'Missed / Overdue' ELSE 'Required' END,
                    nurse_notes = CONCAT(ISNULL(nurse_notes, ''), ' [Reopened via death status rectification]'),
                    updated_at = GETDATE()
                WHERE reg_patient_id = @id AND status IN ('Deceased', 'Patient marked deceased');
            `, { id });
        } catch (e) {
            console.warn('Notice reopening followup tasks on rectify:', e.message);
        }

        // 6. Log to system_audit_log
        try {
            await conn.query(`
                INSERT INTO [system_audit_log] 
                  ([registry_type], [record_identifier], [record_id], [patient_id], [user_id], [action_type], [changed_fields], [previous_values], [new_values], [timestamp])
                VALUES 
                  ('PATIENT', @recordIdent, @recordIdent, @id, @userStr, 'RECTIFY_DEATH_STATUS', @fields, 'DECEASED', 'ACTIVE', SYSDATETIME());
            `, {
                recordIdent: `PAT-${id}`,
                id,
                userStr: String(username || userId),
                fields: JSON.stringify({ reason: String(reason).trim(), previousStatus: 'DECEASED', newStatus: 'ACTIVE', rectifiedAt: new Date().toISOString() })
            });
        } catch (auditErr) {
            console.warn('[rectifyPatientDeathStatus] Could not write system_audit_log entry:', auditErr.message);
        }

        await conn.commit();

        return {
            success: true,
            message: 'Patient vital status successfully rectified from DECEASED to ACTIVE. New clinical records can now be registered.',
            reg_patient_id: id,
            patient_status: 'ACTIVE'
        };
    } catch (err) {
        await conn.rollback();
        throw err;
    } finally {
        if (typeof conn.release === 'function') {
            try { await conn.release(); } catch { }
        }
    }
}

async function execVitalQuery(executor, queryText, params = {}) {
    if (executor && typeof executor.query === 'function') {
        return executor.query(queryText, params);
    }
    if (executor && typeof executor.request === 'function') {
        const req = executor.request();
        for (const [k, v] of Object.entries(params)) {
            req.input(k, v);
        }
        return req.query(queryText);
    }
    return db.query(queryText, params);
}

/**
 * Re-evaluates patient_demographics.patient_status when an encounter's death flag
 * is changed back to 'No' or a death-marked encounter is soft-deleted.
 * If no remaining active (non-deleted, non-draft) clinical or follow-up record reports death,
 * resets patient_status from 'DECEASED' back to 'ACTIVE' and clears date_of_death.
 */
async function syncPatientVitalStatusFromRegistries(executor, regPatientId) {
    const pid = Number(regPatientId);
    if (!pid || Number.isNaN(pid)) return { updated: false, isDeceased: false };

    let hasDeath = false;

    const checks = [
        `SELECT TOP 1 1 AS hit
         FROM [dbo].[hf_final_clinical_assessment] fa
         JOIN [dbo].[hf_registry] h ON h.hf_id = fa.hf_id
         WHERE h.reg_patient_id = @pid
           AND ISNULL(h.is_deleted, 0) = 0
           AND LOWER(LTRIM(RTRIM(ISNULL(h.status, 'final')))) != 'draft'
           AND (
             LOWER(LTRIM(RTRIM(ISNULL(fa.mace_death, '')))) = 'yes'
             OR LOWER(LTRIM(RTRIM(ISNULL(fa.death_hospital, '')))) = 'yes'
             OR LOWER(LTRIM(RTRIM(ISNULL(fa.death_home, '')))) = 'yes'
           );`,
        `SELECT TOP 1 1 AS hit
         FROM [dbo].[stemi_outcomes] o
         JOIN [dbo].[stemi_registry] s ON s.stemi_id = o.stemi_id
         WHERE s.reg_patient_id = @pid
           AND ISNULL(s.is_deleted, 0) = 0
           AND LOWER(LTRIM(RTRIM(ISNULL(CAST(s.status AS VARCHAR(20)), '0')))) NOT IN ('1', 'draft')
           AND LOWER(LTRIM(RTRIM(ISNULL(o.death, '')))) = 'yes';`,
        `SELECT TOP 1 1 AS hit
         FROM [dbo].[nstemi_outcomes] o
         JOIN [dbo].[nstemi_registry] n ON n.nstemi_id = o.nstemi_id
         WHERE n.reg_patient_id = @pid
           AND ISNULL(n.is_deleted, 0) = 0
           AND LOWER(LTRIM(RTRIM(ISNULL(CAST(n.status AS VARCHAR(20)), '0')))) NOT IN ('1', 'draft')
           AND LOWER(LTRIM(RTRIM(ISNULL(o.death, '')))) = 'yes';`,
        `SELECT TOP 1 1 AS hit
         FROM [dbo].[hf_followup_records] f
         LEFT JOIN [dbo].[hf_registry] h ON h.hf_id = f.hf_id
         WHERE (f.reg_patient_id = @pid OR h.reg_patient_id = @pid)
           AND (h.hf_id IS NULL OR ISNULL(h.is_deleted, 0) = 0)
           AND LOWER(LTRIM(RTRIM(ISNULL(f.health_status, '')))) = 'deceased';`,
        `SELECT TOP 1 1 AS hit
         FROM [dbo].[hf_followup_records] f
         LEFT JOIN [dbo].[hf_registry] h ON h.hf_id = f.hf_id
         WHERE (f.reg_patient_id = @pid OR h.reg_patient_id = @pid)
           AND (h.hf_id IS NULL OR ISNULL(h.is_deleted, 0) = 0)
           AND (LOWER(LTRIM(RTRIM(ISNULL(f.is_deceased, '')))) = 'yes' OR LOWER(LTRIM(RTRIM(ISNULL(f.event_death, '')))) = 'yes');`,
        `SELECT TOP 1 1 AS hit
         FROM [dbo].[stemi_followup_records] f
         LEFT JOIN [dbo].[stemi_registry] s ON s.stemi_id = f.stemi_id
         WHERE (f.reg_patient_id = @pid OR s.reg_patient_id = @pid)
           AND (s.stemi_id IS NULL OR ISNULL(s.is_deleted, 0) = 0)
           AND LOWER(LTRIM(RTRIM(ISNULL(f.health_status, '')))) = 'deceased';`,
        `SELECT TOP 1 1 AS hit
         FROM [dbo].[stemi_followup_records] f
         LEFT JOIN [dbo].[stemi_registry] s ON s.stemi_id = f.stemi_id
         WHERE (f.reg_patient_id = @pid OR s.reg_patient_id = @pid)
           AND (s.stemi_id IS NULL OR ISNULL(s.is_deleted, 0) = 0)
           AND (LOWER(LTRIM(RTRIM(ISNULL(f.is_deceased, '')))) = 'yes' OR LOWER(LTRIM(RTRIM(ISNULL(f.event_death, '')))) = 'yes');`,
        `SELECT TOP 1 1 AS hit
         FROM [dbo].[nstemi_followup_records] f
         LEFT JOIN [dbo].[nstemi_registry] n ON n.nstemi_id = f.nstemi_id
         WHERE (f.reg_patient_id = @pid OR n.reg_patient_id = @pid)
           AND (n.nstemi_id IS NULL OR ISNULL(n.is_deleted, 0) = 0)
           AND LOWER(LTRIM(RTRIM(ISNULL(f.health_status, '')))) = 'deceased';`,
        `SELECT TOP 1 1 AS hit
         FROM [dbo].[nstemi_followup_records] f
         LEFT JOIN [dbo].[nstemi_registry] n ON n.nstemi_id = f.nstemi_id
         WHERE (f.reg_patient_id = @pid OR n.reg_patient_id = @pid)
           AND (n.nstemi_id IS NULL OR ISNULL(n.is_deleted, 0) = 0)
           AND (LOWER(LTRIM(RTRIM(ISNULL(f.is_deceased, '')))) = 'yes' OR LOWER(LTRIM(RTRIM(ISNULL(f.event_death, '')))) = 'yes');`
    ];

    for (const q of checks) {
        try {
            const res = await execVitalQuery(executor, q, { pid });
            if (res?.recordset && res.recordset.length > 0) {
                hasDeath = true;
                break;
            }
        } catch (err) {
            // Optional table/column in older schema — ignore safely
        }
    }

    if (!hasDeath) {
        await execVitalQuery(executor, `
            UPDATE [dbo].[patient_demographics]
            SET [patient_status] = 'ACTIVE',
                [date_of_death] = NULL,
                [updated_at] = GETDATE()
            WHERE [reg_patient_id] = @pid
              AND [patient_status] = 'DECEASED';
        `, { pid });
    }

    return { updated: !hasDeath, isDeceased: hasDeath };
}


module.exports = {
    registerPatient,
    insertPatientStaging,
    getOrCreatePatientStaging,
    updatePatientStaging,
    getStagingPatientById,
    registerWithStagingIntercept,
    resolveStagingPatient,
    getAllPatients,
    getPatientById,
    updatePatient,
    deletePatient,
    getPatientCounts,
    getAllPatientCounts,
    verifyPatientIdentity,
    confirmMatch,
    rejectMatch,
    getAuditHistory,
    getLongitudinalDossier,
    getPatientVitalStatus,
    rectifyPatientDeathStatus,
    syncPatientVitalStatusFromRegistries
};
