const hfService = require("../services/hfService");
const patientService = require("../services/patientService");
const db = require("../config/db");
const { getAuthenticatedUser } = require("../utils/authUtils");
const { getPermissionsMapForUser } = require("../services/rbacPermissionService");

function parsePositiveInt(rawVal) {
    if (rawVal === undefined || rawVal === null || !/^\d+$/.test(String(rawVal).trim())) {
        return null;
    }
    const parsed = Number.parseInt(String(rawVal).trim(), 10);
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

async function resolveCurrentUserId(req) {
    const authUser = getAuthenticatedUser(req);
    return authUser ? authUser.userId : null;
}

function isFilled(val) {
    if (val === null || val === undefined) return false;
    if (typeof val === 'string') return val.trim() !== '';
    if (typeof val === 'boolean') return val;
    if (typeof val === 'number') return !isNaN(val);
    if (Array.isArray(val)) return val.some(isFilled);
    if (typeof val === 'object') return Object.values(val).some(isFilled);
    return false;
}

function hasAtLeastOneFilledField(body) {
    if (!body || typeof body !== 'object' || Object.keys(body).length === 0) {
        return false;
    }
    const { regPatientId, reg_patient_id, hf_id, created_by, updated_by, isDraft, ...formFields } = body;
    return Object.values(formFields).some(isFilled);
}

async function saveHfAssessment(req, res) {
    try {
        if (!hasAtLeastOneFilledField(req.body)) {
            return res.status(400).json({
                success: false,
                message: "At least one field must be provided"
            });
        }

        const targetPtId = req.body.regPatientId || req.body.reg_patient_id || req.body.patient_id;
        const paramTargetId = req.params?.hf_id;
        if (paramTargetId !== undefined && !parsePositiveInt(paramTargetId)) {
            return res.status(400).json({ success: false, message: "Invalid HF record ID." });
        }
        const rawTargetId = paramTargetId || req.body.id || req.body.hf_id || req.body.hfId;
        const isEdit = !!(rawTargetId && !String(rawTargetId).startsWith("hfa-") && !isNaN(Number(rawTargetId)));
        const isFinalSubmission = !(req.body.isDraft === true || String(req.body.status || '').toLowerCase() === 'draft');

        const perms = await getPermissionsMapForUser(req.user);
        if (req.method === 'POST' && !paramTargetId && isEdit && !perms?.HF_REGISTRY?.can_edit) {
            return res.status(403).json({
                success: false,
                error: 'FORBIDDEN',
                message: 'Edit permission (HF_REGISTRY:edit) is required to update an existing Heart Failure record.'
            });
        }
        if (isFinalSubmission && !perms?.HF_REGISTRY?.can_approve) {
            return res.status(403).json({
                success: false,
                error: 'FORBIDDEN',
                message: 'Approval permission (HF_REGISTRY:approve) is required to finalize a Heart Failure assessment.'
            });
        }

        const payloadToSave = paramTargetId ? { ...req.body, id: Number(paramTargetId), hf_id: Number(paramTargetId) } : req.body;

        if (!isEdit && targetPtId) {
            const vital = await patientService.getPatientVitalStatus(targetPtId);
            if (vital && vital.isDeceased) {
                return res.status(422).json({
                    success: false,
                    error: 'PATIENT_MARKED_DECEASED',
                    message: `Patient is recorded as DECEASED in ${vital.sourceRegistry || 'clinical records'}. Creating new Heart Failure assessments is restricted.`,
                    deceasedContext: vital
                });
            }
        }

        const userId = await resolveCurrentUserId(req);
        if (!userId) {
            return res.status(401).json({
                success: false,
                message: "Unauthorized: authenticated user context required."
            });
        }
        payloadToSave._req = req;
        const result = await hfService.saveHfAssessment(payloadToSave, userId);
        return res.status(isEdit ? 200 : 201).json({
            success: true,
            message: "Heart Failure Assessment details saved into database successfully.",
            data: result
        });
    } catch (error) {
        console.error("Error saving HF Assessment:", error);
        const statusCode = error.statusCode || 500;
        return res.status(statusCode).json({
            success: false,
            message: statusCode < 500 ? error.message : "Failed to save Heart Failure Assessment details."
        });
    }
}

async function getHfAssessment(req, res) {
    try {
        const hf_id = parsePositiveInt(req.params.hf_id);
        if (!hf_id) {
            return res.status(400).json({
                success: false,
                message: "Invalid HF record ID."
            });
        }
        console.log("Retrieving HF Assessment details for hf_id:", hf_id);
        const result = await hfService.getHfAssessment(hf_id);
        if (!result) {
            return res.status(404).json({
                success: false,
                message: "Heart Failure Assessment not found."
            });
        }
        return res.status(200).json({
            success: true,
            data: result
        });
    } catch (error) {
        console.error("Error retrieving HF Assessment:", error);
        return res.status(500).json({
            success: false,
            message: "Failed to retrieve Heart Failure Assessment details."
        });
    }
}

async function getHfHistory(req, res) {
    try {
        const regPatientId = parsePositiveInt(req.params.regPatientId);
        if (!regPatientId) {
            return res.status(400).json({
                success: false,
                message: "Invalid patient ID."
            });
        }
        console.log("Retrieving HF history for regPatientId:", regPatientId);
        const result = await hfService.getHfHistory(regPatientId);
        return res.status(200).json({
            success: true,
            data: result
        });
    } catch (error) {
        console.error("Error retrieving HF history:", error);
        return res.status(500).json({
            success: false,
            message: "Failed to retrieve Heart Failure history."
        });
    }
}

async function saveHfDraft(req, res) {
    try {
        if (!hasAtLeastOneFilledField(req.body)) {
            return res.status(400).json({
                success: false,
                message: "At least one field must be provided"
            });
        }

        const targetPtId = req.body.regPatientId || req.body.reg_patient_id || req.body.patient_id;
        const paramTargetId = req.params?.hf_id;
        if (paramTargetId !== undefined && !parsePositiveInt(paramTargetId)) {
            return res.status(400).json({ success: false, message: "Invalid HF record ID." });
        }
        const rawTargetId = paramTargetId || req.body.id || req.body.hf_id || req.body.hfId;
        const isEdit = !!(rawTargetId && !String(rawTargetId).startsWith("hfa-") && !isNaN(Number(rawTargetId)));

        const perms = await getPermissionsMapForUser(req.user);
        if (req.method === 'POST' && !paramTargetId && isEdit && !perms?.HF_REGISTRY?.can_edit) {
            return res.status(403).json({
                success: false,
                error: 'FORBIDDEN',
                message: 'Edit permission (HF_REGISTRY:edit) is required to update an existing Heart Failure record.'
            });
        }

        const payloadToSave = paramTargetId ? { ...req.body, id: Number(paramTargetId), hf_id: Number(paramTargetId) } : req.body;

        if (!isEdit && targetPtId) {
            const vital = await patientService.getPatientVitalStatus(targetPtId);
            if (vital && vital.isDeceased) {
                return res.status(422).json({
                    success: false,
                    error: 'PATIENT_MARKED_DECEASED',
                    message: `Patient is recorded as DECEASED in ${vital.sourceRegistry || 'clinical records'}. Creating new Heart Failure drafts is restricted.`,
                    deceasedContext: vital
                });
            }
        }

        const userId = await resolveCurrentUserId(req);
        if (!userId) {
            return res.status(401).json({
                success: false,
                message: "Unauthorized: authenticated user context required."
            });
        }
        payloadToSave._req = req;
        const result = await hfService.saveHfAssessment({ ...payloadToSave, isDraft: true }, userId);
        return res.status(200).json({
            success: true,
            message: "Heart Failure Assessment draft saved successfully.",
            data: result
        });
    } catch (error) {
        console.error("Error saving HF Assessment draft:", error);
        const statusCode = error.statusCode || 500;
        return res.status(statusCode).json({
            success: false,
            message: statusCode < 500 ? error.message : "Failed to save draft."
        });
    }
}

module.exports = {
    saveHfAssessment,
    saveHfDraft,
    getHfAssessment,
    getHfHistory
};
