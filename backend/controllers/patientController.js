const patientService = require("../services/patientService");
const patientMatchAuditService = require("../services/patientMatchAuditService");
const identityResolutionEngine = require("../services/identityResolutionEngine");
const { mapDatabaseError } = require("../utils/patientValidation");
const { getAuthenticatedUser } = require("../utils/authUtils");
const { getPermissionsMapForUser } = require("../services/rbacPermissionService");

function parsePositiveInt(rawVal) {
    if (rawVal === undefined || rawVal === null || !/^\d+$/.test(String(rawVal).trim())) {
        return null;
    }
    const parsed = Number.parseInt(String(rawVal).trim(), 10);
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

function handlePatientError(res, error, action) {
    console.error(`${action} Error:`, {
        message: error.message,
        code: error.code,
        sqlMessage: error.sqlMessage
    });

    const statusCode = error.statusCode || error.status;
    if (statusCode) {
        return res.status(statusCode).json({
            success: false,
            message: statusCode >= 500 ? "Internal server error." : error.message
        });
    }

    if (
        error instanceof TypeError ||
        error instanceof ReferenceError ||
        error instanceof SyntaxError ||
        error instanceof RangeError
    ) {
        return res.status(500).json({
            success: false,
            message: `Internal server error while executing ${action}.`
        });
    }

    if (error.message && !error.code) {
        return res.status(400).json({
            success: false,
            message: error.message
        });
    }

    const mappedError = mapDatabaseError(error);

    return res.status(mappedError.status).json({
        success: false,
        message: mappedError.message
    });
}

/**
 * Step 1: Register New Patient via Staging Intercept
 */
async function registerPatient(req, res) {
    try {
        const user = getAuthenticatedUser(req);
        if (!user) {
            return res.status(401).json({ success: false, message: "Unauthorized access." });
        }
        const userId = user.userId || user.id;
        const userName = user.username || user.name;
        const confirmOverride = req.query.confirm_no_existing_match === 'true' ||
            req.body.confirm_no_existing_match === true ||
            req.body.force_create === true;

        // If clinical safety override is confirmed (Force Register as New Record)
        if (confirmOverride) {
            const stagingId = req.body.staging_id || await patientService.getOrCreatePatientStaging(req.body, userName);
            const newPatient = await patientService.registerPatient(req.body, userId);
            await patientService.updatePatientStaging(stagingId, 'RESOLVED', 'MANUAL_CREATED', newPatient.reg_patient_id);

            // Determine existing matched patient ID if not passed in payload
            let existingMatchedId = req.body.matched_patient_id || req.body.candidate_patient_id || req.body.target_patient_id || null;
            if (!existingMatchedId) {
                const matchCheck = await identityResolutionEngine.resolvePatientIdentity(req.body);
                existingMatchedId = matchCheck.candidates?.[0]?.patient_id || null;
            }

            // Log single audit entry with BOTH foreign keys populated in one row:
            // reg_patient_id: ID of existing matched patient from patient_demographics (e.g. 12)
            // candidate_patient_id: Active staging_id from patient_staging (e.g. 13)
            try {
                await patientMatchAuditService.logMatchAudit({
                    reg_patient_id: existingMatchedId,
                    candidate_patient_id: stagingId,
                    action: 'FORCE_CREATE',
                    decision: 'CONFIRMED_DIFFERENT_PATIENT',
                    user_decision: 'MANUAL_CREATED',
                    overall_score: 0.0,
                    reasons: ['User confirmed clinical safety override and forced registration'],
                    created_by: userName
                });
            } catch (auditErr) {
                console.error("Audit log error on force create:", auditErr);
            }

            return res.status(201).json({
                success: true,
                message: "Patient registered successfully under clinical safety override.",
                staging_id: stagingId,
                data: newPatient
            });
        }

        const result = await patientService.registerWithStagingIntercept(req.body, user);

        if (result.statusCode === 201) {
            return res.status(201).json({
                success: true,
                message: "Patient registered successfully.",
                staging_id: result.staging_id,
                data: result.data
            });
        }

        // Return 409 Conflict with staging_id, status ('REVIEW_REQUIRED' or 'HIGH_CONFIDENCE_MATCH'), and matched patient data
        return res.status(409).json({
            success: false,
            status: result.status,
            decision: result.status,
            staging_id: result.staging_id,
            confidence: result.confidence,
            matched_patient: result.matched_patient,
            candidates: result.candidates,
            verification_id: result.verification_id,
            message: result.status === 'HIGH_CONFIDENCE_MATCH'
                ? "Duplicate patient record detected with high confidence."
                : "Potential existing patient match found. Review required."
        });
    } catch (error) {
        return handlePatientError(res, error, "Register Patient with Staging Intercept");
    }
}

/**
 * Step 3: Resolution Endpoint Controller (POST /api/resolve-staging)
 */
async function resolveStaging(req, res) {
    try {
        const user = getAuthenticatedUser(req);
        if (!user) {
            return res.status(401).json({ success: false, message: "Unauthorized access." });
        }
        const { staging_id, action, target_patient_id } = req.body;

        if (!staging_id || !action) {
            return res.status(400).json({
                success: false,
                message: "Both 'staging_id' and 'action' ('FORCE_CREATE' or 'MERGE') are required."
            });
        }

        const normalizedAction = String(action).toUpperCase();
        if (normalizedAction === 'MERGE') {
            const perms = await getPermissionsMapForUser(req.user);
            if (!perms?.PATIENT_REGISTRATION?.can_approve) {
                return res.status(403).json({
                    success: false,
                    message: "Approval permission (PATIENT_REGISTRATION:approve) is required to merge patient records."
                });
            }
        }

        const result = await patientService.resolveStagingPatient({
            staging_id: parseInt(staging_id, 10),
            action: normalizedAction,
            target_patient_id: target_patient_id ? parseInt(target_patient_id, 10) : null,
            user
        });

        const statusCode = result.action === 'MANUAL_CREATED' ? 201 : 200;
        return res.status(statusCode).json(result);
    } catch (error) {
        return handlePatientError(res, error, "Resolve Staging Patient");
    }
}

/**
 * Verify Patient Identity (Pre-registration check)
 */
async function verifyPatient(req, res) {
    try {
        const user = getAuthenticatedUser(req);
        if (!user) {
            return res.status(401).json({ success: false, message: "Unauthorized access." });
        }
        const stagingId = req.body.staging_id || null;

        // Perform fuzzy identity resolution
        const result = await patientService.verifyPatientIdentity(req.body, user, stagingId);

        return res.status(200).json({
            success: true,
            staging_id: stagingId,
            ...result
        });
    } catch (error) {
        return handlePatientError(res, error, "Verify Patient Identity");
    }
}

/**
 * Confirm Patient Match (Link/Use Existing Patient)
 */
async function confirmMatch(req, res) {
    try {
        const user = getAuthenticatedUser(req);
        if (!user) {
            return res.status(401).json({ success: false, message: "Unauthorized access." });
        }
        const candidateId = req.params.id || req.body.candidate_patient_id;
        const result = await patientService.confirmMatch({
            ...req.body,
            candidate_patient_id: candidateId
        }, user);

        return res.status(200).json({
            success: true,
            message: "Patient match confirmed successfully.",
            data: result
        });
    } catch (error) {
        return handlePatientError(res, error, "Confirm Patient Match");
    }
}

/**
 * Reject Patient Match (Mark as Different Person)
 */
async function rejectMatch(req, res) {
    try {
        const user = getAuthenticatedUser(req);
        if (!user) {
            return res.status(401).json({ success: false, message: "Unauthorized access." });
        }
        const candidateId = req.params.id || req.body.candidate_patient_id;
        const result = await patientService.rejectMatch({
            ...req.body,
            candidate_patient_id: candidateId
        }, user);

        return res.status(200).json({
            success: true,
            message: "Candidate marked as different patient.",
            data: result
        });
    } catch (error) {
        return handlePatientError(res, error, "Reject Patient Match");
    }
}

/**
 * Get Identity Matching Audit Trail
 */
async function getAuditLogs(req, res) {
    try {
        const rawLimit = parseInt(req.query.limit, 10);
        const limit = Number.isInteger(rawLimit) ? Math.min(Math.max(rawLimit, 1), 500) : 50;
        const rawOffset = parseInt(req.query.offset, 10);
        const offset = Number.isInteger(rawOffset) ? Math.max(rawOffset, 0) : 0;
        const patientId = req.query.patient_id ? parseInt(req.query.patient_id, 10) : null;

        const auditData = await patientService.getAuditHistory({ limit, offset, patientId });

        return res.status(200).json({
            success: true,
            ...auditData
        });
    } catch (error) {
        return handlePatientError(res, error, "Get Patient Match Audit");
    }
}

/**
 * Get All Patients
 */
async function getAllPatients(req, res) {
    try {
        const patients = await patientService.getAllPatients();

        return res.status(200).json({
            success: true,
            count: patients.length,
            data: patients
        });
    } catch (error) {
        return handlePatientError(res, error, "Get Patients");
    }
}

/**
 * Get Patient By ID
 */
async function getPatientById(req, res) {
    try {
        const regPatientId = parsePositiveInt(req.params.id);
        if (!regPatientId) {
            return res.status(400).json({ success: false, message: "Invalid patient ID." });
        }
        const patient = await patientService.getPatientById(regPatientId);

        if (!patient) {
            return res.status(404).json({
                success: false,
                message: "Patient not found."
            });
        }

        return res.status(200).json({
            success: true,
            data: patient
        });
    } catch (error) {
        return handlePatientError(res, error, "Get Patient");
    }
}

/**
 * Update Patient
 */
async function updatePatient(req, res) {
    try {
        const regPatientId = parsePositiveInt(req.params.id);
        if (!regPatientId) {
            return res.status(400).json({ success: false, message: "Invalid patient ID." });
        }
        const user = getAuthenticatedUser(req);
        if (!user) {
            return res.status(401).json({ success: false, message: "Unauthorized access." });
        }
        const userId = user.userId || user.id;
        const patient = await patientService.updatePatient(
            regPatientId,
            req.body,
            userId
        );

        if (!patient) {
            return res.status(404).json({
                success: false,
                message: "Patient not found."
            });
        }

        return res.status(200).json({
            success: true,
            message: "Patient updated successfully.",
            data: patient
        });
    } catch (error) {
        return handlePatientError(res, error, "Update Patient");
    }
}

/**
 * Delete Patient
 */
async function deletePatient(req, res) {
    try {
        const regPatientId = parsePositiveInt(req.params.id);
        if (!regPatientId) {
            return res.status(400).json({ success: false, message: "Invalid patient ID." });
        }
        const user = getAuthenticatedUser(req);
        if (!user) {
            return res.status(401).json({ success: false, message: "Unauthorized access." });
        }
        const userId = user.userId || user.id;
        const result = await patientService.deletePatient(regPatientId, userId);

        if ((result.rowsAffected?.[0] || 0) === 0) {
            return res.status(404).json({
                success: false,
                message: "Patient not found."
            });
        }

        return res.status(200).json({
            success: true,
            message: "Patient deleted successfully."
        });
    } catch (error) {
        return handlePatientError(res, error, "Delete Patient");
    }
}

async function getPatientCounts(req, res) {
    try {
        const regPatientId = parsePositiveInt(req.params.regPatientId);
        if (!regPatientId) {
            return res.status(400).json({ success: false, message: "Invalid patient ID." });
        }
        const counts = await patientService.getPatientCounts(regPatientId);
        return res.status(200).json({
            success: true,
            data: counts
        });
    } catch (error) {
        return handlePatientError(res, error, "Get Patient Counts");
    }
}

async function getAllPatientCounts(req, res) {
    try {
        const countsMap = await patientService.getAllPatientCounts();
        return res.status(200).json({
            success: true,
            data: countsMap
        });
    } catch (error) {
        return handlePatientError(res, error, "Get All Patient Counts");
    }
}

/**
 * Get GDMT Clinical Intelligence & Cohort Analytics
 */
async function getGdmtCohort(req, res) {
    try {
        const gdmtService = require("../services/gdmtService");
        const patients = await gdmtService.getPatientsCohort();
        const analytics = gdmtService.calculateCohortAnalytics(patients);

        return res.status(200).json({
            success: true,
            source: 'database',
            count: patients.length,
            analytics,
            data: patients
        });
    } catch (error) {
        return handlePatientError(res, error, "Get GDMT Cohort");
    }
}

/**
 * Get Sheet1 Export Data according to mapping.xlsx rules up to "Current device therapy"
 */
async function getHfSheet1Export(req, res) {
    try {
        const hfExportService = require("../services/hfExportService");
        const exportData = await hfExportService.getHfSheet1ExportData({
            hfIds: req.query.hfIds
        });
        return res.status(200).json({
            success: true,
            ...exportData
        });
    } catch (error) {
        return handlePatientError(res, error, "Get HF Sheet1 Export Data");
    }
}

/**
 * Get STEMI Cohort Analytics Data from DB
 */
async function getStemiCohort(req, res) {
    try {
        const acsService = require("../services/acsService");
        const data = await acsService.getStemiCohortFromDb();
        return res.status(200).json({
            success: true,
            source: 'database',
            count: data.length,
            data
        });
    } catch (error) {
        return handlePatientError(res, error, "Get STEMI Cohort");
    }
}

/**
 * Get NSTEMI Cohort Analytics Data from DB
 */
async function getNstemiCohort(req, res) {
    try {
        const acsService = require("../services/acsService");
        const data = await acsService.getNstemiCohortFromDb();
        return res.status(200).json({
            success: true,
            source: 'database',
            count: data.length,
            data
        });
    } catch (error) {
        return handlePatientError(res, error, "Get NSTEMI Cohort");
    }
}

/**
 * GET /api/patients/:id/longitudinal-dossier - Comprehensive 100% dynamic clinical summary
 */
async function getLongitudinalDossier(req, res) {
    try {
        const regPatientId = parsePositiveInt(req.params.id);
        if (!regPatientId) {
            return res.status(400).json({ success: false, message: "Invalid patient ID." });
        }
        const dossier = await patientService.getLongitudinalDossier(regPatientId);
        if (!dossier) {
            return res.status(404).json({
                success: false,
                message: "Patient record not found."
            });
        }
        return res.status(200).json({
            success: true,
            data: dossier
        });
    } catch (error) {
        return handlePatientError(res, error, "Get Longitudinal Dossier");
    }
}

/**
 * Get Patient Vital Status (Alive vs Deceased Context)
 */
async function getPatientVitalStatus(req, res) {
    try {
        const id = parsePositiveInt(req.params.id);
        if (!id) {
            return res.status(400).json({ success: false, message: "Invalid patient ID." });
        }
        const vitalStatus = await patientService.getPatientVitalStatus(id);
        return res.status(200).json({
            success: true,
            data: vitalStatus
        });
    } catch (error) {
        return handlePatientError(res, error, "Get Patient Vital Status");
    }
}

/**
 * Rectify / Revert an erroneous death marking to ACTIVE with justification audit
 */
async function rectifyDeathStatus(req, res) {
    try {
        const id = parsePositiveInt(req.params.id);
        if (!id) {
            return res.status(400).json({ success: false, message: "Invalid patient ID." });
        }
        const user = getAuthenticatedUser(req);
        if (!user) {
            return res.status(401).json({ success: false, message: "Unauthorized access." });
        }
        const userId = user.userId || user.id;
        const userName = user.username || user.name;
        const reason = req.body?.reason || req.body?.justification;

        const result = await patientService.rectifyPatientDeathStatus(id, {
            reason,
            userId,
            username: userName
        });

        return res.status(200).json({
            success: true,
            message: result.message,
            data: result
        });
    } catch (error) {
        return handlePatientError(res, error, "Rectify Patient Death Status");
    }
}

module.exports = {
    registerPatient,
    resolveStaging,
    verifyPatient,
    confirmMatch,
    rejectMatch,
    getAuditLogs,
    getAllPatients,
    getPatientById,
    updatePatient,
    deletePatient,
    getPatientCounts,
    getAllPatientCounts,
    getGdmtCohort,
    getHfSheet1Export,
    getStemiCohort,
    getNstemiCohort,
    getLongitudinalDossier,
    getPatientVitalStatus,
    rectifyDeathStatus
};

