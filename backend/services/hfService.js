const db = require("../config/db");
const hfModel = require("../models/hfModel");
const { logAudit } = require("../utils/auditLogger");
const { logAuditTrail, sanitizeAuditPayload } = require("../utils/logAuditTrail");
const { materializeSingleHfGdmt } = require("./gdmtEvaluationService");
const patientService = require("./patientService");
const {
    initializeScheduleForDischarge,
    ensureScheduleForRecordIfEmpty,
    supersedeOpenTasksForRegistry,
    closeTasksOnPatientDeceased,
    supersedeRecordTasksOnRevertToDraft
} = require("./followupRuleService");

/**
 * Format an HF registry number from the database insert ID.
 * Example: 1 -> HF00001
 */
function formatRegistryNumber(id) {
    return `HF${String(id).padStart(5, '0')}`;
}

const toNullableNum = (val) => {
    if (val === undefined || val === null) return null;
    if (typeof val === 'string' && val.trim() === '') return null;
    const n = Number(val);
    return Number.isFinite(n) ? n : null;
};

const toSqlDate = (dateVal) => {
    if (!dateVal) return null;
    try {
        if (typeof dateVal === 'string') {
            const trimmed = dateVal.trim();
            if (!trimmed) return null;
            if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
            const dmy = trimmed.match(/^(\d{2})[-/](\d{2})[-/](\d{4})$/);
            if (dmy) return `${dmy[3]}-${dmy[2]}-${dmy[1]}`;
        }
        const d = new Date(dateVal);
        if (isNaN(d.getTime())) return null;
        return d.toISOString().split('T')[0];
    } catch (err) {
        console.error("Error parsing date:", dateVal, err);
        return null;
    }
};

const normalizeReasonString = (val) => {
    if (Array.isArray(val)) {
        const joined = val.map(v => String(v || '').trim()).filter(Boolean).join(', ');
        return joined || null;
    }
    if (typeof val === 'string') {
        const cleaned = val.split(',').map(v => v.trim()).filter(Boolean).join(', ');
        return cleaned || null;
    }
    return null;
};

const toNullableCost = (val) => {
    if (val === undefined || val === null || val === '') return null;
    const num = Number(val);
    return Number.isFinite(num) ? Number(num.toFixed(2)) : null;
};

async function saveHfAssessment(data, userId = 1) {
    let previousAssessment = null;
    const rawTargetId = data.id || data.hf_id || data.hfId || data.targetHfId;
    const isEdit = !!(rawTargetId && !String(rawTargetId).startsWith("hfa-") && !isNaN(Number(rawTargetId)));
    if (isEdit) {
        data.id = Number(rawTargetId);
        try {
            previousAssessment = await getHfAssessment(Number(rawTargetId));
        } catch (prevErr) {
            console.error("Failed to fetch previous assessment for audit:", prevErr);
        }
    }

    const conn = await db.getConnection();
    try {
        await conn.begin();

        const isDraft = data.isDraft === true || data.status === 'draft' || data.status === 'DRAFT';
        const statusVal = isDraft ? 'draft' : 'final';

        const hasAnyKey = (keys) => keys.some((k) => data[k] !== undefined);
        const costFieldKeys = [
            'bed_charges', 'drugs_disposables_cost', 'package_cost',
            'laboratory_cost', 'non_invasive_lab_cost', 'consultation_cost',
            'radiology_cost', 'miscellaneous_cost', 'total_cost'
        ];
        const hasFollowupSection = Boolean(
            data.followupAssessment || data.hf_followup_assessments ||
            hasAnyKey(['is_followup_required', 'isFollowupRequired', 'scheduled_followup_date', 'scheduledFollowupDate'])
        );
        const shouldWriteAdministrative = !isEdit || hasAnyKey([
            'administrative', 'visitType', 'visit_type', 'inpatientDetails', 'assessmentDate', 'assessment_date',
            'dischargeDate', 'discharge_date', 'admissionType', 'admission_type', 'admissionReason', 'admission_reason',
            'hospitalizationDays', 'visitId', 'visit_id', 'encounterId', 'care_mr_no', 'careMrNo'
        ]);
        const shouldWriteInitialAssessment = !isEdit || hasAnyKey([
            'initialAssessment', 'initialClinicalAssessment', 'medicalHistory', 'recentHospitalizations',
            'vtVfRiskAssessment', 'nyhaClass', 'nyha_class', 'lvef', 'etiology', 'clinicalSymptoms',
            'previousDiagnosis', 'past_mi_years_ago', 'heart_rate', 'sbp', 'dbp', 'pedal_edema', 'jvp'
        ]);
        const shouldWriteFinalAssessment = !isEdit || hasAnyKey([
            'finalAssessment', 'finalClinicalAssessment', 'maceDeath', 'patientOutcome',
            'death_hospital', 'death_home', 'mace_death', 'discharge_status'
        ]);
        const shouldWriteMedicalTherapy = Boolean(data.medicalTherapy);
        const shouldWriteDeviceTherapy = Boolean(data.deviceTherapy);
        const shouldWriteHospitalization = Boolean(data.hospitalization) || hasAnyKey(costFieldKeys);
        const shouldWritePatientEducation = Boolean(data.patientEducation);
        const shouldWriteRecommendations = Boolean(data.recommendations);
        const shouldWriteInvestigations = Boolean(data.investigations);
        const shouldWriteFollowup = hasFollowupSection;

        let hf_id = null;
        let hf_registry_no = null;
        // If data.id is a valid database record ID (number or non-hfa string number)
        if (data.id && !String(data.id).startsWith("hfa-") && !isNaN(Number(data.id))) {
            hf_id = Number(data.id);

            // Retrieve the existing hf_registry_no from the database (must be active / not soft-deleted)
            const { recordset: regRows } = await conn.query(
                'SELECT [hf_registry_no], [is_deleted] FROM [hf_registry] WHERE [hf_id] = @hfId;',
                { hfId: hf_id }
            );
            if (!regRows || regRows.length === 0) {
                const notFoundErr = new Error(`Heart Failure record #${hf_id} not found.`);
                notFoundErr.statusCode = 404;
                throw notFoundErr;
            }
            if (regRows[0].is_deleted === 1 || regRows[0].is_deleted === true) {
                const deletedErr = new Error(`Heart Failure record #${hf_id} has been deleted and cannot be edited until restored.`);
                deletedErr.statusCode = 409;
                throw deletedErr;
            }
            hf_registry_no = regRows[0].hf_registry_no;

            // Update status and audit timestamps on existing record
            await conn.query(
                'UPDATE [hf_registry] SET [status] = @statusVal, [updated_at] = SYSDATETIME(), [updated_by] = @userId WHERE [hf_id] = @hfId;',
                { statusVal, userId, hfId: hf_id }
            );

            // Only delete child tables whose corresponding sections were actually sent in this payload
            const tablesToDelete = [];
            if (shouldWriteAdministrative) tablesToDelete.push('hf_administrative');
            if (shouldWriteInitialAssessment) tablesToDelete.push('hf_initial_assessment');
            if (shouldWriteFinalAssessment) tablesToDelete.push('hf_final_clinical_assessment');
            if (shouldWriteMedicalTherapy) {
                tablesToDelete.push('hf_medical_therapy_part1', 'hf_medical_therapy_part2', 'hf_medical_therapy_part3');
            }
            if (shouldWriteDeviceTherapy) tablesToDelete.push('hf_device_therapy');
            if (shouldWriteHospitalization) tablesToDelete.push('hf_hospitalization');
            if (shouldWritePatientEducation) tablesToDelete.push('hf_patient_education');
            if (shouldWriteRecommendations) tablesToDelete.push('hf_recommendations');
            if (shouldWriteInvestigations) {
                tablesToDelete.push('hf_lab_tests', 'hf_cardiac_investigations', 'hf_advanced_investigations');
            }
            if (shouldWriteFollowup) tablesToDelete.push('hf_followup_assessments');

            if (tablesToDelete.length > 0) {
                const batchDeleteSql = tablesToDelete.map(table => `DELETE FROM [${table}] WHERE [hf_id] = @hfId;`).join(' ');
                await conn.query(batchDeleteSql, { hfId: hf_id });
            }
        } else {
            // 1. Insert hf_registry with a placeholder and then update it with the final number & status
            hf_id = await hfModel.insertHfRegistry(conn, {
                reg_patient_id: data.regPatientId || data.reg_patient_id,
                hf_registry_no: 'HF00000',
                created_by: userId,
                updated_by: userId,
                status: statusVal
            });
            hf_registry_no = formatRegistryNumber(hf_id);
            await conn.query(
                'UPDATE [hf_registry] SET [hf_registry_no] = @hfRegistryNo, [status] = @statusVal, [updated_at] = SYSDATETIME(), [updated_by] = @userId WHERE [hf_id] = @hfId;',
                { hfRegistryNo: hf_registry_no, statusVal, userId, hfId: hf_id }
            );

            // Update pre-uploaded documents only when owned by current user (or admin)
            if (data.tempHfId && /^temp-[a-zA-Z0-9_-]{4,64}$/.test(String(data.tempHfId).trim())) {
                const tempHfId = String(data.tempHfId).trim();
                const docOwnership = require('../routes/documentRoutes');
                const isAdmin = docOwnership.isAdminUser ? docOwnership.isAdminUser(data._req) : false;
                if (docOwnership.hasTempHfOwner?.(tempHfId) && !docOwnership.canAccessTempHf?.(tempHfId, userId, null, isAdmin)) {
                    const err = new Error('Temporary upload identifier belongs to another user.');
                    err.statusCode = 403;
                    throw err;
                }
                await conn.query(
                    'UPDATE [hf_patient_documents] SET [hf_id] = @hfId WHERE [hf_id] = @tempHfId;',
                    { hfId: hf_id, tempHfId }
                );
            }
        }

        const withHfId = (obj) => ({ ...obj, hf_id });

        // Resolve care_mr_no from payload or fetch from patients table
        let care_mr_no = data.care_mr_no || data.careMrNo || data.mr_no || data.mrNo ||
            data.patient?.mr_no || data.patient?.mrNo ||
            data.patientRecord?.patient?.mr_no || data.patientRecord?.patient?.mrNo;

        if ((!care_mr_no || care_mr_no === 'Unknown') && (data.regPatientId || data.reg_patient_id)) {
            const pid = data.regPatientId || data.reg_patient_id;
            try {
                const { recordset: pRows } = await conn.query('SELECT [mr_no] FROM [patient_demographics] WHERE [reg_patient_id] = @regPatientId;', { regPatientId: pid });
                if (pRows.length > 0 && pRows[0].mr_no) {
                    care_mr_no = pRows[0].mr_no;
                }
            } catch (dbErr) {
                console.error("Failed to fetch mr_no from patient_demographics table:", dbErr);
            }
        }

        if (!care_mr_no || care_mr_no === 'Unknown') {
            care_mr_no = null;
        }

        // Resolve assessed_by strictly from authenticated userId
        const authUserId = Number(userId);
        const assessed_by = Number.isInteger(authUserId) && authUserId > 0 ? authUserId : null;

        // Validate dates (discharge_date >= assessment_date / admission_date)
        const assessment_date = toSqlDate(data.assessmentDate);
        const discharge_date = toSqlDate(data.inpatientDetails?.dischargeDate || data.dischargeDate);
        if (assessment_date && discharge_date && new Date(discharge_date) < new Date(assessment_date)) {
            throw new Error('Discharge date cannot be earlier than Admission/Assessment date.');
        }

        // Automated or manual visit_id logic
        const vt = data.visitType || '';
        let prefix = 'OP';
        if (vt.toLowerCase().includes('inpatient')) {
            prefix = 'IP';
        } else if (vt.toLowerCase().includes('home')) {
            prefix = 'HM';
        } else if (vt.toLowerCase().includes('outpatient')) {
            prefix = 'OP';
        } else {
            prefix = 'HF';
        }

        let finalVisitId = data.visitId || data.visit_id || data.inpatientDetails?.visitId || data.encounterId || data.inpatientDetails?.encounterId;
        if (finalVisitId && typeof finalVisitId === 'string') {
            finalVisitId = finalVisitId.trim();
        }
        if (!finalVisitId || finalVisitId === 'Auto-generated upon save') {
            finalVisitId = null;
        }

        if (!finalVisitId && isEdit && previousAssessment) {
            // Reuse previous visit_id if visitType has not changed
            const prevVisitType = previousAssessment.visitType || previousAssessment.visit_type;
            if (prevVisitType && prevVisitType.toLowerCase() === vt.toLowerCase() && (previousAssessment.visitId || previousAssessment.visit_id)) {
                finalVisitId = previousAssessment.visitId || previousAssessment.visit_id;
            }
        }

        if (!finalVisitId) {
            // Generate next sequence: IPXXXXX, OPXXXXX, HMXMXXX safely inside transaction
            const prefixPattern = `${prefix}%`;
            const { recordset: maxVisitRows } = await conn.query(
                `SELECT MAX(TRY_CAST(SUBSTRING([visit_id], LEN(@prefix) + 1, 20) AS BIGINT)) AS [max_num]
                 FROM [hf_administrative] WITH (UPDLOCK, HOLDLOCK)
                 WHERE [visit_id] LIKE @prefixPattern;`,
                { prefix, prefixPattern }
            );

            let nextNum = Number(maxVisitRows[0]?.max_num || 0) + 1;
            let candidate = `${prefix}${String(nextNum).padStart(5, '0')}`;
            for (let attempt = 0; attempt < 25; attempt++) {
                const { recordset: existsRows } = await conn.query(
                    'SELECT 1 AS [exists] FROM [hf_administrative] WHERE [visit_id] = @candidate;',
                    { candidate }
                );
                if (!existsRows || existsRows.length === 0) {
                    break;
                }
                nextNum += 1;
                candidate = `${prefix}${String(nextNum).padStart(5, '0')}`;
            }
            finalVisitId = candidate;
        }

        // 2. Insert hf_administrative
        const adminData = {
            assessed_by: assessed_by,
            visit_id: finalVisitId,
            assessment_date: toSqlDate(data.assessmentDate),
            care_mr_no: care_mr_no,
            visit_type: vt,
            address: data.patient?.address,
            education_level: data.patient?.highestEducation,
            monthly_income: (data.patient?.monthlyIncome !== undefined && data.patient?.monthlyIncome !== null && data.patient?.monthlyIncome !== '')
                ? (isNaN(Number(String(data.patient.monthlyIncome).replace(/,/g, ''))) ? null : Number(String(data.patient.monthlyIncome).replace(/,/g, '')))
                : null,
            occupation: data.patient?.occupation,
            caregiver_name: data.patient?.caregiverName,
            caregiver_relationship: data.patient?.caregiverRelationship,
            caregiver_phone: data.patient?.caregiverPhone,
            insurance_mode: data.patient?.insuranceMode,
            visit_date: toSqlDate(data.assessmentDate),
            discharge_date: toSqlDate(data.inpatientDetails?.dischargeDate),
            treating_cardiologist: data.inpatientDetails?.treatingCardiologist,
            referring_doctor: data.inpatientDetails?.referringDoctor,
            referred_from: data.patient?.referredFrom || data.patient?.referred_from || data.inpatientDetails?.referredFrom || data.inpatientDetails?.referred_from || data.referredFrom || data.referred_from || null,
            present_diagnosis: data.patient?.presentDiagnosis,
            myocardial_ischemia: data.inpatientDetails?.precipitatingFactors?.includes('Myocardial ischemia') ? 'Yes' : 'No',
            atrial_fibrillation: data.inpatientDetails?.precipitatingFactors?.includes('Atrial fibrillation') ? 'Yes' : 'No',
            bradyarrhythmia: data.inpatientDetails?.precipitatingFactors?.includes('Bradyarrhythmia') ? 'Yes' : 'No',
            ventricular_tachycardia: data.inpatientDetails?.precipitatingFactors?.includes('Ventricular tachycardia') ? 'Yes' : 'No',
            uncontrolled_hypertension: data.inpatientDetails?.precipitatingFactors?.includes('Uncontrolled hypertension') ? 'Yes' : 'No',
            infection: data.inpatientDetails?.precipitatingFactors?.includes('Infection') ? 'Yes' : 'No',
            renal_failure: data.inpatientDetails?.precipitatingFactors?.includes('Renal failure') ? 'Yes' : 'No',
            anaemia: data.inpatientDetails?.precipitatingFactors?.includes('Anaemia') ? 'Yes' : 'No',
            medication_non_adherence: data.inpatientDetails?.precipitatingFactors?.includes('Medication non adherence') ? 'Yes' : 'No',
            excessive_salt_intake: data.inpatientDetails?.precipitatingFactors?.includes('Excessive salt intake') ? 'Yes' : 'No',
            excessive_water_ingestion: data.inpatientDetails?.precipitatingFactors?.includes('Excessive water ingestion') ? 'Yes' : 'No',
            progressive_worsening: data.inpatientDetails?.precipitatingFactors?.includes('Progressive worsening') ? 'Yes' : 'No',
            precipitating_other: data.inpatientDetails?.otherPrecipitatingFactor,
            admission_type: data.inpatientDetails?.admission_type || data.inpatientDetails?.admissionType || data.admission_type || data.admissionType || null,
            admission_reason: normalizeReasonString(data.inpatientDetails?.admission_reason || data.inpatientDetails?.admissionReason || data.admission_reason || data.admissionReason),
            other_admission_reason: normalizeReasonString(data.inpatientDetails?.nonHfAdmissionReason),
            hospitalization_days: toNullableNum(data.inpatientDetails?.daysHospitalized)
        };
        if (shouldWriteAdministrative) {
            await hfModel.insertHfAdministrative(conn, withHfId(adminData));
        }

        // 3. Insert hf_initial_assessment
        if (data.past_mi_years_ago !== undefined && data.past_mi_years_ago !== null && String(data.past_mi_years_ago).trim() !== '') {
            const parsedYears = Number(data.past_mi_years_ago);
            if (!isNaN(parsedYears) && (parsedYears >= 125 || parsedYears < 0)) {
                throw new Error("Years since past MI must be less than 125 years.");
            }
        }
        const initialData = {
            assessed_by: assessed_by,
            assessment_date: toSqlDate(data.assessmentDate),
            previous_diagnosis: data.previous_diagnosis,
            history_cabg: data.history_cabg,
            history_ptca: data.history_ptca,
            history_stroke: data.history_stroke,
            history_major_bleed: data.history_major_bleed,
            history_thrombolysis: data.history_thrombolysis,
            history_past_mi: data.history_past_mi,
            past_mi_years_ago: data.past_mi_years_ago ? Number(data.past_mi_years_ago) : null,
            past_mi_location: data.past_mi_location,
            history_other: data.history_other,
            previous_hf_hospitalization: data.previous_hf_hospitalization,
            recent_hospitalization_dates: data.previous_hf_hospitalization === 'Yes' ? toSqlDate(data.recent_hospitalization_dates) : null,
            recent_hospitalization_reasons: data.previous_hf_hospitalization === 'Yes' ? (data.recent_hospitalization_reasons || null) : null,
            documented_vt_vf: data.documented_vt_vf,
            documented_pvcs: data.documented_pvcs,
            complaints_syncope_presyncope: data.complaints_syncope || data.complaints_syncope_presyncope || ((data.syncope_frequency || data.syncopeFrequency) ? 'Yes' : 'No'),
            syncope_frequency: data.syncope_frequency || data.syncopeFrequency || null,
            pvc_count: data.pvc_count ? Number(data.pvc_count) : null,
            pvc_frequency: data.pvc_frequency,
            documented_nsvt: data.documented_nsvt,
            nsvt_frequency: data.nsvt_frequency,
            weight: data.weight ? Number(data.weight) : null,
            unable_to_weigh: data.unable_to_weigh,
            unable_to_weigh_reason: data.unable_to_weigh_reason,
            height: data.height ? Number(data.height) : null,
            bmi: data.bmi ? Number(data.bmi) : null,
            heart_rate: data.heart_rate ? Number(data.heart_rate) : null,
            heart_rate_regular: data.heart_rate_regular,
            heart_rate_irregular: data.heart_rate_irregular,
            respiratory_rate: data.respiratory_rate ? Number(data.respiratory_rate) : null,
            oxygen_saturation: data.oxygen_saturation ? Number(data.oxygen_saturation) : null,
            systolic_bp_sitting: data.systolic_bp_sitting ? Number(data.systolic_bp_sitting) : null,
            diastolic_bp_sitting: data.diastolic_bp_sitting ? Number(data.diastolic_bp_sitting) : null,
            systolic_bp_standing: data.systolic_bp_standing ? Number(data.systolic_bp_standing) : null,
            diastolic_bp_standing: data.diastolic_bp_standing ? Number(data.diastolic_bp_standing) : null,
            mental_status_alert_oriented: data.mental_status_alert || 'No',
            mental_status_confused: data.mental_status_confused,
            mental_status_drowsy: data.mental_status_drowsy,
            dyspnea_at_rest: data.dyspnea_at_rest,
            dyspnea_with_exertion: data.dyspnea_with_exertion,
            fatigue: data.fatigue,
            orthopnea: data.orthopnea,
            loss_of_appetite_bloating: data.loss_of_appetite_bloating,
            decreased_exercise_tolerance: data.decreased_exercise_tolerance,
            weight_gain: data.weight_gain,
            weight_loss: data.weight_loss,
            syncope: data.syncope,
            pnd: data.pnd,
            muscle_cramps: data.muscle_cramps,
            wheeze: data.wheeze,
            giddiness: data.giddiness,
            symptom_other: data.symptom_other,
            symptom_other_details: data.symptom_other_details,
            peripheral_edema: data.peripheral_edema,
            ascites: data.ascites,
            rales: data.rales,
            jugular_venous_pressure: data.jugular_venous_pressure,
            hepatomegaly: data.hepatomegaly,
            clinical_sign_other: data.clinical_sign_other,
            clinical_sign_other_details: data.clinical_sign_other_details
        };
        if (shouldWriteInitialAssessment) {
            await hfModel.insertHfInitialAssessment(conn, withHfId(initialData));
        }

        // 4. Insert hf_final_clinical_assessment
        // Validate Date of Death cannot be in the future
        if (data.finalAssessment?.maceDeath === 'Yes' && data.finalAssessment?.maceDeathDate) {
            const deathStr = String(data.finalAssessment.maceDeathDate).split('T')[0];
            const todayStr = new Date().toISOString().split('T')[0];
            if (deathStr > todayStr) {
                throw new Error("Date of death cannot be in the future.");
            }
        }

        const finalData = {
            hfref: (data.typeOfHF && (data.typeOfHF === 'HFrEF (HF with reduced EF)' || data.typeOfHF.includes('reduced'))) || (data.finalAssessment?.finalTypeOfHF && (data.finalAssessment.finalTypeOfHF === 'HFrEF (HF with reduced EF)' || data.finalAssessment.finalTypeOfHF.includes('reduced'))) ? 'Yes' : 'No',
            hfpef: (data.typeOfHF && (data.typeOfHF === 'HFpEF (HF with preserved EF)' || data.typeOfHF.includes('preserved'))) || (data.finalAssessment?.finalTypeOfHF && (data.finalAssessment.finalTypeOfHF === 'HFpEF (HF with preserved EF)' || data.finalAssessment.finalTypeOfHF.includes('preserved'))) ? 'Yes' : 'No',
            etiology_ischemic: data.hfEtiology?.cardiovascular?.includes('Ischemic') ? 'Yes' : 'No',
            etiology_toxic: data.hfEtiology?.cardiovascular?.includes('Toxic (Alcohol, Cocaine, Chemotherapeutic)') ? 'Yes' : 'No',
            etiology_idiopathic: data.hfEtiology?.cardiovascular?.includes('Idiopathic (Dilated)') ? 'Yes' : 'No',
            etiology_hypertrophic: data.hfEtiology?.cardiovascular?.includes('Hypertrophic') ? 'Yes' : 'No',
            etiology_restrictive: data.hfEtiology?.cardiovascular?.includes('Restrictive (Amyloid, Sarcoid)') ? 'Yes' : 'No',
            etiology_valvular_rheumatic: data.hfEtiology?.cardiovascular?.includes('Valvular/ Rheumatic heart disease') ? 'Yes' : 'No',
            etiology_hypertensive: data.hfEtiology?.cardiovascular?.includes('Hypertensive') ? 'Yes' : 'No',
            etiology_tachycardia_induced: data.hfEtiology?.cardiovascular?.includes('Tachycardia Induced') ? 'Yes' : 'No',
            etiology_metabolic_disease: data.hfEtiology?.cardiovascular?.includes('Metabolic Diseases/Hemochromatosis/Wilson’s Disease') ? 'Yes' : 'No',
            etiology_hiv_viral_cardiomyopathy: data.hfEtiology?.cardiovascular?.includes('HIV and Viral Cardiomyopathy') ? 'Yes' : 'No',
            etiology_inflammatory_cardiomyopathy: data.hfEtiology?.cardiovascular?.includes('Inflammatory cardiomyopathy') ? 'Yes' : 'No',
            etiology_reduced_ef_previous_mi: data.hfEtiology?.cardiovascular?.includes('Reduced EF with/wo previous MI') ? 'Yes' : 'No',
            etiology_pregnancy: data.hfEtiology?.nonCardiac?.includes('Pregnancy') ? 'Yes' : 'No',
            etiology_thyroid_disease: data.hfEtiology?.nonCardiac?.includes('Thyroid Disease') ? 'Yes' : 'No',
            etiology_pheochromocytoma: data.hfEtiology?.nonCardiac?.includes('Pheochromocytoma') ? 'Yes' : 'No',
            etiology_chronic_renal_disease: data.hfEtiology?.nonCardiac?.includes('Chronic Renal Disease') ? 'Yes' : 'No',
            etiology_cor_pulmonale_copd: data.hfEtiology?.pulmonary?.includes('Cor Pulmonale secondary to COPD') ? 'Yes' : 'No',
            etiology_pulmonary_hypertension: data.hfEtiology?.pulmonary?.includes('Pulmonary Hypertension') ? 'Yes' : 'No',
            etiology_other: data.finalAssessment?.etiologyOther || 'No',
            etiology_other_details: data.finalAssessment?.etiologyOtherDetails || null,
            cad: data.finalAssessment?.comorbidities?.includes('Associated CAD') ? 'Yes' : 'No',
            renal_failure: (data.finalAssessment?.comorbidities?.includes('Renal Failure') || data.finalAssessment?.comorbidities?.includes('Renal failure')) ? 'Yes' : 'No',
            diabetes_mellitus: data.finalAssessment?.comorbidities?.includes('Diabetes Mellitus') ? 'Yes' : 'No',
            hypertension: data.finalAssessment?.comorbidities?.includes('Hypertension') ? 'Yes' : 'No',
            valvular_disease: data.finalAssessment?.comorbidities?.includes('Valvular Disease') ? 'Yes' : 'No',
            asthma: data.finalAssessment?.comorbidities?.includes('Asthma') ? 'Yes' : 'No',
            copd: data.finalAssessment?.comorbidities?.includes('COPD') ? 'Yes' : 'No',
            osa: data.finalAssessment?.comorbidities?.includes('OSA') ? 'Yes' : 'No',
            anemia: (data.finalAssessment?.comorbidities?.includes('Anemia') || data.finalAssessment?.comorbidities?.includes('Anaemia')) ? 'Yes' : 'No',
            cva: data.finalAssessment?.comorbidities?.includes('CVA') ? 'Yes' : 'No',
            severe_musculoskeletal_disease: data.finalAssessment?.comorbidities?.includes('Severe musculoskeletal disease') ? 'Yes' : 'No',
            cancer: data.finalAssessment?.comorbidities?.includes('Cancer') ? 'Yes' : 'No',
            apd: data.finalAssessment?.comorbidities?.includes('APD') ? 'Yes' : 'No',
            bleeding_diathesis: data.finalAssessment?.comorbidities?.includes('Bleeding diathesis') ? 'Yes' : 'No',
            pvd: data.finalAssessment?.comorbidities?.includes('PVD') ? 'Yes' : 'No',
            comorbidity_other: data.finalAssessment?.otherComorbidity ? 'Yes' : 'No',
            comorbidity_other_details: data.finalAssessment?.otherComorbidity || null,
            smoking: data.finalAssessment?.riskFactors?.includes('Smoking') ? 'Yes' : 'No',
            alcohol: data.finalAssessment?.riskFactors?.includes('Alcohol') ? 'Yes' : 'No',
            risk_factor_other: data.finalAssessment?.otherRiskFactor ? 'Yes' : 'No',
            risk_factor_other_details: data.finalAssessment?.otherRiskFactor || null,
            stage_a: (data.stageOfHF === 'Stage A' || data.finalAssessment?.finalStage === 'Stage A') ? 'Yes' : 'No',
            stage_b: (data.stageOfHF === 'Stage B' || data.finalAssessment?.finalStage === 'Stage B') ? 'Yes' : 'No',
            stage_c: (data.stageOfHF === 'Stage C' || data.finalAssessment?.finalStage === 'Stage C') ? 'Yes' : 'No',
            stage_d: (data.stageOfHF === 'Stage D' || data.finalAssessment?.finalStage === 'Stage D') ? 'Yes' : 'No',
            nyha_class_1: (data.nyhaClass === 'NYHA Class I' || data.finalAssessment?.finalNyhaClass === 'NYHA Class I') ? 'Yes' : 'No',
            nyha_class_2: (data.nyhaClass === 'NYHA Class II' || data.finalAssessment?.finalNyhaClass === 'NYHA Class II') ? 'Yes' : 'No',
            nyha_class_3: (data.nyhaClass === 'NYHA Class III' || data.finalAssessment?.finalNyhaClass === 'NYHA Class III') ? 'Yes' : 'No',
            nyha_class_4: (data.nyhaClass === 'NYHA Class IV' || data.finalAssessment?.finalNyhaClass === 'NYHA Class IV') ? 'Yes' : 'No',
            af_permanent: data.afStatus === 'Permanent' ? 'Yes' : 'No',
            af_paroxysmal: data.afStatus === 'Paroxysmal' ? 'Yes' : 'No',
            af_persistent: data.afStatus === 'Persistent' ? 'Yes' : 'No',
            af_nsr: data.afStatus === 'NSR' ? 'Yes' : 'No',
            mace_hospitalization: data.finalAssessment?.maceHospitalization || 'No',
            mace_stroke: data.finalAssessment?.maceStroke || 'No',
            mace_major_bleed: data.finalAssessment?.maceMajorBleed || 'No',
            mace_severe_arrhythmia: data.finalAssessment?.maceSevereArrhythmia || 'No',
            mace_major_procedure: data.finalAssessment?.maceProcedures || 'No',
            mace_other: data.finalAssessment?.maceOther || 'No',
            mace_other_details: data.finalAssessment?.maceOtherDetails || null,
            mace_death: data.finalAssessment?.maceDeath || 'No',
            death_date: toSqlDate(data.finalAssessment?.maceDeathDate),
            death_home: data.finalAssessment?.maceDeathLocation === 'Home' ? 'Yes' : 'No',
            death_hospital: data.finalAssessment?.maceDeathLocation === 'Hospital' ? 'Yes' : 'No',
            death_reason: data.finalAssessment?.maceDeathReason || null,
            hosp_note: data.finalAssessment?.hospNote || data.hosp_note || null,
            stroke_note: data.finalAssessment?.strokeNote || data.stroke_note || null,
            bleed_note: data.finalAssessment?.bleedNote || data.bleed_note || null,
            arrhythmia_note: data.finalAssessment?.arrhythmiaNote || data.arrhythmia_note || null,
            procedure_note: data.finalAssessment?.procedureNote || data.procedure_note || null,
            other_note: data.finalAssessment?.otherNote || data.other_note || null,
            death_note: data.finalAssessment?.deathNote || data.death_note || null
        };
        if (shouldWriteFinalAssessment) {
            await hfModel.insertHfFinalClinicalAssessment(conn, withHfId(finalData));
        }

        // 5, 6, 7. Insert medicalTherapy parts 1, 2, 3
        if (data.medicalTherapy) {
            const truncateObjDoses = (obj) => {
                if (!obj || typeof obj !== 'object') return obj;
                const sanitized = { ...obj };
                for (const k in sanitized) {
                    if (typeof sanitized[k] === 'string' && sanitized[k].length > 50) {
                        sanitized[k] = sanitized[k].substring(0, 50);
                    }
                }
                return sanitized;
            };
            const safeMedTherapy = truncateObjDoses(data.medicalTherapy);
            await hfModel.insertHfMedicalTherapyPart1(conn, withHfId(safeMedTherapy));
            await hfModel.insertHfMedicalTherapyPart2(conn, withHfId(safeMedTherapy));
            await hfModel.insertHfMedicalTherapyPart3(conn, withHfId(safeMedTherapy));
        }

        // 8. Insert deviceTherapy
        if (data.deviceTherapy) {
            await hfModel.insertHfDeviceTherapy(conn, withHfId(data.deviceTherapy));
        }

        // 8b. Insert hospitalization (Section 8: Cost of Care)
        const costSrc = data.hospitalization || data;
        const costFields = [
            'bed_charges', 'drugs_disposables_cost', 'package_cost',
            'laboratory_cost', 'non_invasive_lab_cost', 'consultation_cost',
            'radiology_cost', 'miscellaneous_cost'
        ];
        const parsedCosts = {};
        let hasAnyCost = false;
        let computedTotal = 0;
        for (const key of costFields) {
            const val = toNullableCost(costSrc[key]);
            parsedCosts[key] = val;
            if (val !== null) {
                hasAnyCost = true;
                computedTotal += val;
            }
        }
        const explicitTotal = toNullableCost(costSrc.total_cost);
        if (hasAnyCost || explicitTotal !== null) {
            parsedCosts.total_cost = explicitTotal !== null ? explicitTotal : Number(computedTotal.toFixed(2));
            await hfModel.insertHfHospitalization(conn, withHfId(parsedCosts));
        }

        // 9. Insert patientEducation
        if (data.patientEducation) {
            await hfModel.insertHfPatientEducation(conn, withHfId(data.patientEducation));
        }

        // 10. Insert recommendations
        if (data.recommendations) {
            const recs = data.recommendations;
            const recData = {
                fluid_and_diet: recs.fluid_and_diet || ((recs.fluid_and_diet_details || recs.fluidAndDiet) ? 'Yes' : 'No'),
                fluid_and_diet_details: recs.fluid_and_diet_details || recs.fluidAndDiet || null,
                exercise: recs.exercise || (recs.exercise_details ? 'Yes' : 'No'),
                exercise_details: recs.exercise_details || null,
                yoga: recs.yoga || (recs.yoga_details ? 'Yes' : 'No'),
                yoga_details: recs.yoga_details || null,
                smoking_cessation: recs.smoking_cessation || (recs.smoking_cessation_details ? 'Yes' : 'No'),
                smoking_cessation_details: recs.smoking_cessation_details || null,
                stress_management: recs.stress_management || (recs.stress_management_details ? 'Yes' : 'No'),
                stress_management_details: recs.stress_management_details || null,
                drugs: recs.drugs || (recs.drugs_details ? 'Yes' : 'No'),
                drugs_details: recs.drugs_details || null,
                investigations: recs.investigations || (recs.investigations_details ? 'Yes' : 'No'),
                investigations_details: recs.investigations_details || null,
                procedures: recs.procedures || (recs.procedures_details ? 'Yes' : 'No'),
                procedures_details: recs.procedures_details || null,
                other_recommendation: recs.other_recommendation || (recs.other_recommendation_details ? 'Yes' : 'No'),
                other_recommendation_details: recs.other_recommendation_details || null
            };
            await hfModel.insertHfRecommendations(conn, withHfId(recData));
        }

        // 11, 12, 13. Insert Investigations
        if (data.investigations) {
            const labData = {
                pneumococcal_vaccination: data.investigations.vacPneumococcal || 'No',
                pneumococcal_vaccination_date: toSqlDate(data.investigations.vacPneumococcalDate),
                influenza_vaccination: data.investigations.vacInfluenza || 'No',
                influenza_vaccination_date: toSqlDate(data.investigations.vacInfluenzaDate),
                blood_group: data.investigations.bloodGroup || null,
                potassium_result: data.investigations.labTests?.potassium?.result || null,
                potassium_date: toSqlDate(data.investigations.labTests?.potassium?.date),
                creatinine_result: data.investigations.labTests?.creatinine?.result || null,
                creatinine_date: toSqlDate(data.investigations.labTests?.creatinine?.date),
                hb_result: data.investigations.labTests?.hb?.result || null,
                hb_date: toSqlDate(data.investigations.labTests?.hb?.date),
                calcium_result: data.investigations.labTests?.calcium?.result || null,
                calcium_date: toSqlDate(data.investigations.labTests?.calcium?.date),
                bun_result: data.investigations.labTests?.bun?.result || null,
                bun_date: toSqlDate(data.investigations.labTests?.bun?.date),
                glucose_result: data.investigations.labTests?.glucose?.result || null,
                glucose_date: toSqlDate(data.investigations.labTests?.glucose?.date),
                hba1c_result: data.investigations.labTests?.hba1c?.result || null,
                hba1c_date: toSqlDate(data.investigations.labTests?.hba1c?.date),
                magnesium_result: data.investigations.labTests?.magnesium?.result || null,
                magnesium_date: toSqlDate(data.investigations.labTests?.magnesium?.date),
                sodium_result: data.investigations.labTests?.sodium?.result || null,
                sodium_date: toSqlDate(data.investigations.labTests?.sodium?.date),
                tsh_result: data.investigations.labTests?.tsh?.result || null,
                tsh_date: toSqlDate(data.investigations.labTests?.tsh?.date),
                t3_result: data.investigations.labTests?.t3?.result || null,
                t3_date: toSqlDate(data.investigations.labTests?.t3?.date),
                t4_result: data.investigations.labTests?.t4?.result || null,
                t4_date: toSqlDate(data.investigations.labTests?.t4?.date),
                bnp_result: data.investigations.labTests?.bnp?.result || null,
                bnp_date: toSqlDate(data.investigations.labTests?.bnp?.date),
                nt_pro_bnp_result: (data.investigations.labTests?.ntProBnp?.result || data.investigations.labTests?.nt_pro_bnp?.result) || null,
                nt_pro_bnp_date: toSqlDate(data.investigations.labTests?.ntProBnp?.date || data.investigations.labTests?.nt_pro_bnp?.date),
                ldl_result: data.investigations.labTests?.ldl?.result || null,
                ldl_date: toSqlDate(data.investigations.labTests?.ldl?.date),
                inr_result: data.investigations.labTests?.inr?.result || null,
                inr_date: toSqlDate(data.investigations.labTests?.inr?.date),
                st2_result: data.investigations.labTests?.st2?.result || null,
                st2_date: toSqlDate(data.investigations.labTests?.st2?.date),
                other_lab_test_name: data.investigations.labTests?.other?.name || null,
                other_lab_test_result: data.investigations.labTests?.other?.result || null,
                other_lab_test_date: toSqlDate(data.investigations.labTests?.other?.date)
            };
            await hfModel.insertHfLabTests(conn, withHfId(labData));

            const cardiacData = {
                ecg_test_date: toSqlDate(data.investigations.ecgDate),
                ecg_qrs_duration: (data.investigations?.ecgQrsDuration && !isNaN(parseFloat(data.investigations.ecgQrsDuration))) ? parseFloat(data.investigations.ecgQrsDuration) : null,
                ecg_rhythm_sinus: (data.investigations?.ecgRhythm === 'Sinus' || data.investigations?.ecgRhythm === 'Sinus Rhythm') ? 'Yes' : 'No',
                ecg_rhythm_af: (data.investigations?.ecgRhythm === 'AF' || data.investigations?.ecgRhythm === 'Atrial Fibrillation (AF)') ? 'Yes' : 'No',
                ecg_rhythm_other: data.investigations.ecgRhythm === 'Other' ? 'Yes' : 'No',
                ecg_rhythm_other_details: data.investigations.ecgRhythmOther || null,
                ecg_av_normal: (data.investigations?.ecgAvConduction === 'Normal' || data.investigations?.ecgAvConduction === 'Normal Conduction') ? 'Yes' : 'No',
                ecg_av_first_degree_block: (data.investigations?.ecgAvConduction === '1st degree AV block' || data.investigations?.ecgAvConduction === '1st Degree AV Block') ? 'Yes' : 'No',
                ecg_av_second_degree_block: (data.investigations?.ecgAvConduction === '2nd degree AV block' || data.investigations?.ecgAvConduction === '2nd Degree AV Block') ? 'Yes' : 'No',
                ecg_av_third_degree_block: (data.investigations?.ecgAvConduction === '3rd degree AV block' || data.investigations?.ecgAvConduction === 'Complete Heart Block (3rd Degree)') ? 'Yes' : 'No',
                ecg_qwaves_yes: data.investigations.ecgQWaves === 'Yes' ? 'Yes' : 'No',
                ecg_qwaves_none: (data.investigations.ecgQWaves === 'No' || data.investigations.ecgQWaves === 'None') ? 'Yes' : 'No',
                ecg_qwave_leads: data.investigations.ecgQWavesLeads || null,
                ecg_lbbb: (
                    data.investigations?.ecg_lbbb === 'Yes' ||
                    data.investigations?.lbbb === true ||
                    data.investigations?.lbbb === 'Yes' ||
                    data.investigations?.ecgBlockages === 'LBBB'
                ) ? 'Yes' : 'No',
                ecg_rbbb: (
                    data.investigations?.ecg_rbbb === 'Yes' ||
                    data.investigations?.rbbb === true ||
                    data.investigations?.rbbb === 'Yes' ||
                    data.investigations?.ecgBlockages === 'RBBB'
                ) ? 'Yes' : 'No',
                ecg_block_other: (
                    data.investigations?.ecg_block_other === 'Yes' ||
                    data.investigations?.blockOther === true ||
                    data.investigations?.blockOther === 'Yes' ||
                    data.investigations?.ecgBlockages === 'Other'
                ) ? 'Yes' : 'No',
                ecg_block_other_details: (
                    (
                        data.investigations?.ecg_block_other === 'Yes' ||
                        data.investigations?.blockOther === true ||
                        data.investigations?.blockOther === 'Yes' ||
                        data.investigations?.ecgBlockages === 'Other'
                    )
                        ? (data.investigations?.ecg_block_other_details || data.investigations?.blockOtherDetails || data.investigations?.ecgBlockagesOther || null)
                        : null
                ),
                ecg_apc: (data.investigations?.ecgExtraBeats === 'APC' || data.investigations?.ecgExtraBeats === 'APCs') ? 'Yes' : 'No',
                ecg_vpc: (data.investigations?.ecgExtraBeats === 'VPC' || data.investigations?.ecgExtraBeats === 'VPCs') ? 'Yes' : 'No',
                ecg_extra_beats_none: (data.investigations?.ecgExtraBeats === 'None') ? 'Yes' : 'No',
                ecg_qt: data.investigations.ecgQt ? Number(data.investigations.ecgQt) : null,
                ecg_qtc: data.investigations.ecgQtc ? Number(data.investigations.ecgQtc) : null,
                chest_xray_test_date: toSqlDate(data.investigations.cxrDate),
                cardiothoracic_ratio: (data.investigations?.cxrCtRatio && !isNaN(parseFloat(data.investigations.cxrCtRatio))) ? parseFloat(data.investigations.cxrCtRatio) : null,
                chest_pvh: data.investigations.cxrPvh ? 'Yes' : 'No',
                chest_pulmonary_edema: data.investigations.cxrPulmonaryEdema ? 'Yes' : 'No',
                chest_pleural_effusion: data.investigations.cxrPleuralEffusion ? 'Yes' : 'No',
                chest_other: data.investigations.cxrOthers ? 'Yes' : 'No',
                chest_other_details: data.investigations.cxrOthers || null,
                echo_test_date: toSqlDate(data.investigations.echoDate),
                echo_ef: data.investigations.echoEfPercent ? Number(data.investigations.echoEfPercent) : null,
                echo_ea_ratio: data.investigations.echoEaRatio ? Number(data.investigations.echoEaRatio) : null,
                echo_ee_ratio: data.investigations.echoEePrimeRatio ? Number(data.investigations.echoEePrimeRatio) : null,
                echo_deceleration_time: data.investigations.echoEDecelTime ? Number(data.investigations.echoEDecelTime) : null,
                echo_rv_tapsv: data.investigations.echoRvTapsv ? Number(data.investigations.echoRvTapsv) : null,
                echo_left_atrium_dimension: data.investigations.echoLaDimension ? 'Yes' : 'No',
                echo_left_ventricle_systole: data.investigations.echoLvSystole ? 'Yes' : 'No',
                echo_left_ventricle_diastole: data.investigations.echoLvDiastole ? 'Yes' : 'No',
                mitral_regurgitation_none: (data.investigations?.echoMrMitralRegurg === 'None' || data.investigations?.echoMrMitralRegurg === 'None / Trace') ? 'Yes' : 'No',
                mitral_regurgitation_1plus: (data.investigations?.echoMrMitralRegurg === '1plus' || data.investigations?.echoMrMitralRegurg === 'Mild (1+)') ? 'Yes' : 'No',
                mitral_regurgitation_2plus: (data.investigations?.echoMrMitralRegurg === '2plus' || data.investigations?.echoMrMitralRegurg === 'Moderate (2+)') ? 'Yes' : 'No',
                mitral_regurgitation_3plus: (data.investigations?.echoMrMitralRegurg === '3plus' || data.investigations?.echoMrMitralRegurg === 'Moderate-Severe (3+)') ? 'Yes' : 'No',
                mitral_regurgitation_4plus: (data.investigations?.echoMrMitralRegurg === '4plus' || data.investigations?.echoMrMitralRegurg === 'Severe (4+)') ? 'Yes' : 'No',
                other_valves: data.investigations.echoOtherValves || null,
                rv_systolic_pressure: data.investigations.echoRvSystolicPressure || null,
                rv_function_normal: data.investigations.echoRvFunction === 'Normal' ? 'Yes' : 'No',
                rv_function_impaired: data.investigations.echoRvFunction === 'Impaired' ? 'Yes' : 'No',
                rwmi_none: (data.investigations?.echoRwmi === 'None' || data.investigations?.echoRwmi === 'No RWMI') ? 'Yes' : 'No',
                rwmi_global: (data.investigations?.echoRwmi === 'Global' || data.investigations?.echoRwmi === 'Global Hypokinesia') ? 'Yes' : 'No',
                rwmi_anterior: (data.investigations?.echoRwmi === 'Anterior' || data.investigations?.echoRwmi === 'Anterior Wall Hypokinesia') ? 'Yes' : 'No',
                rwmi_lateral: (data.investigations?.echoRwmi === 'Lateral' || data.investigations?.echoRwmi === 'Lateral Wall Hypokinesia') ? 'Yes' : 'No',
                rwmi_inferior: (data.investigations?.echoRwmi === 'Inferior' || data.investigations?.echoRwmi === 'Inferior Wall Hypokinesia') ? 'Yes' : 'No'
            };
            await hfModel.insertHfCardiacInvestigations(conn, withHfId(cardiacData));

            const advancedData = {
                holter_test_date: toSqlDate(data.investigations.holterDate),
                ventricular_arrhythmia_no: data.investigations.holterVentricularArrhythmia === 'No' ? 'Yes' : 'No',
                ventricular_arrhythmia_yes: data.investigations.holterVentricularArrhythmia === 'Yes' ? 'Yes' : 'No',
                ventricular_arrhythmia_complex_vpc: data.investigations.holterVentricularArrhythmia === 'Complex VPC' ? 'Yes' : 'No',
                ventricular_arrhythmia_nsvt: data.investigations.holterVentricularArrhythmia === 'NSVT' ? 'Yes' : 'No',
                ventricular_arrhythmia_vt: data.investigations.holterVentricularArrhythmia === 'VT' ? 'Yes' : 'No',
                atrial_arrhythmia_none: data.investigations.holterAtrialArrhythmias === 'None' ? 'Yes' : 'No',
                atrial_arrhythmia_apcs: data.investigations.holterAtrialArrhythmias === 'APCs' ? 'Yes' : 'No',
                atrial_arrhythmia_af: data.investigations.holterAtrialArrhythmias === 'AF' ? 'Yes' : 'No',
                ventricular_pvc: data.investigations.holterVpcChecked ? 'Yes' : 'No',
                heart_rate_variability: data.investigations.holterHrv || null,
                stress_test_done: data.investigations.stressStatus === 'Done' ? 'Yes' : 'No',
                stress_test_date: toSqlDate(data.investigations.stressDate),
                stress_test_not_done: data.investigations.stressStatus === 'Not Done' ? 'Yes' : 'No',
                stress_mets_achieved: toNullableNum(data.investigations.stressMets),
                stress_target_heart_rate_achieved: data.investigations.stressTargetHr || null,
                stress_ischemic_changes_yes: (data.investigations.stressIschemicChanges === 'Yes' || data.investigations.stressIschemicChanges === 'Present') ? 'Yes' : 'No',
                stress_ischemic_changes_no: (data.investigations.stressIschemicChanges === 'No' || data.investigations.stressIschemicChanges === 'Absent') ? 'Yes' : 'No',
                stress_arrhythmias_yes: data.investigations.stressArrhythmias === 'Yes' ? 'Yes' : 'No',
                stress_arrhythmias_no: data.investigations.stressArrhythmias === 'No' ? 'Yes' : 'No',
                mri_test_date: toSqlDate(data.investigations.mriDate),
                mri_lvef: toNullableNum(data.investigations.mriLvef),
                mri_scar_present: (data.investigations.mriScar === 'Yes' || data.investigations.mriScar === 'Present') ? 'Yes' : 'No',
                mri_scar_absent: (data.investigations.mriScar === 'No' || data.investigations.mriScar === 'Absent') ? 'Yes' : 'No',
                pet_test_date: toSqlDate(data.investigations.petDate),
                six_minute_walk_done: data.investigations.sixMwtStatus === 'Done' ? 'Yes' : 'No',
                six_minute_walk_date: toSqlDate(data.investigations.sixMwtDate),
                six_minute_walk_distance: toNullableNum(data.investigations.sixMwtDistance),
                six_minute_walk_heart_rate_recovery: data.investigations.sixMwtHrRecovery || null,
                six_minute_walk_not_done: data.investigations.sixMwtStatus === 'Not Done' ? 'Yes' : 'No',
                six_minute_walk_reason: data.investigations.sixMwtNotDoneReason || null,
                anaerobic_threshold_test_date: toSqlDate(data.investigations.anaerobicDate),
                angiogram_done: data.investigations.angioStatus === 'Done' ? 'Yes' : 'No',
                angiogram_test_date: toSqlDate(data.investigations.angioDate),
                angiogram_normal: (data.investigations?.angioFinding === 'Normal' || data.investigations?.angioFinding === 'Normal Coronaries') ? 'Yes' : 'No',
                angiogram_one_vessel_disease: (data.investigations?.angioFinding === '1 vessel disease' || data.investigations?.angioFinding === 'Single Vessel Disease (SVD)') ? 'Yes' : 'No',
                angiogram_two_vessel_disease: (data.investigations?.angioFinding === '2 vessel disease' || data.investigations?.angioFinding === 'Double Vessel Disease (DVD)') ? 'Yes' : 'No',
                angiogram_three_vessel_disease: (data.investigations?.angioFinding === '3 vessel disease' || data.investigations?.angioFinding === 'Triple Vessel Disease (TVD)') ? 'Yes' : 'No',
                angiogram_lmca: (data.investigations?.angioFinding === 'LMCA' || data.investigations?.angioFinding === 'Left Main Disease') ? 'Yes' : 'No',
                angiogram_not_done: data.investigations.angioStatus === 'Not Done' ? 'Yes' : 'No',
                biopsy_done: data.investigations.biopsyStatus === 'Done' ? 'Yes' : 'No',
                biopsy_test_date: toSqlDate(data.investigations.biopsyDate),
                biopsy_not_done: data.investigations.biopsyStatus === 'Not Done' ? 'Yes' : 'No'
            };
            await hfModel.insertHfAdvancedInvestigations(conn, withHfId(advancedData));
        }

        // Section 11: Follow-up Assessment
        const fa = data.followupAssessment || data.hf_followup_assessments || (
            (data.is_followup_required !== undefined || data.isFollowupRequired !== undefined || data.scheduled_followup_date || data.scheduledFollowupDate) ? data : null
        );

        if (fa) {
            const valReq = fa.is_followup_required !== undefined ? fa.is_followup_required : fa.isFollowupRequired;
            const strReq = String(valReq !== undefined && valReq !== null ? valReq : '').trim().toLowerCase();
            const isYes = valReq === 1 || valReq === true || strReq === '1' || strReq === 'yes' || strReq === 'true';
            const isNo = !isYes;

            const sanitizeString = (val) => (val && String(val).trim() !== '' ? String(val).trim() : null);

            const followupData = {
                hf_id,
                reg_patient_id: data.regPatientId || data.reg_patient_id,
                is_followup_required: isYes ? 1 : 0,

                // Branch 1 (Yes)
                followup_interval: isYes ? sanitizeString(fa.followup_interval || fa.followupInterval || '1 Month') : null,
                scheduled_followup_date: isYes ? toSqlDate(fa.scheduled_followup_date || fa.scheduledFollowupDate) : null,
                visit_mode: isYes ? sanitizeString(fa.visit_mode || fa.visitMode || 'Telephonic follow-up') : null,
                primary_followup_reason: isYes ? sanitizeString(fa.primary_followup_reason || fa.primaryFollowupReason || 'Routine HF Telephonic Follow-up') : null,
                investigation_serum_lytes: isYes ? (fa.investigation_serum_lytes || fa.investigations?.serumLytes ? 1 : 0) : null,
                investigation_ecg: isYes ? (fa.investigation_ecg || fa.investigations?.ecg ? 1 : 0) : null,
                investigation_echo: isYes ? (fa.investigation_echo || fa.investigations?.echo ? 1 : 0) : null,
                investigation_bnp_ntprobnp: isYes ? (fa.investigation_bnp_ntprobnp || fa.investigations?.bnp ? 1 : 0) : null,
                investigation_6mw_test: isYes ? (fa.investigation_6mw_test || fa.investigations?.sixMwt ? 1 : 0) : null,
                special_instructions: isYes ? sanitizeString(fa.special_instructions || fa.specialInstructions) : null,

                // Branch 2 (No)
                primary_no_followup_reason: isNo ? sanitizeString(fa.primary_no_followup_reason || fa.primaryNoFollowupReason || 'No follow-up required') : null,
                pcp_transition_summary: isNo ? sanitizeString(fa.pcp_transition_summary || fa.pcpTransitionSummary) : null,
                self_care_instructions: isNo ? sanitizeString(fa.self_care_instructions || fa.selfCareInstructions) : null
            };

            await hfModel.insertHfFollowupAssessment(conn, followupData);

            // Sync rule-driven monthly schedule with patient_followup_tasks (scoped to Heart Failure, finalized encounters only)
            const targetPatientId = data.regPatientId || data.reg_patient_id;
            const visitModeVal = followupData.visit_mode;
            const instructionsVal = followupData.special_instructions || followupData.self_care_instructions;

            if (!isDraft) {
                if (isYes) {
                    const scheduleOpts = {
                        transaction: conn,
                        regPatientId: targetPatientId,
                        sourceRegistry: 'Heart Failure Registry',
                        sourceRecordId: hf_id,
                        dischargeDate: discharge_date || data.inpatientDetails?.dischargeDate,
                        admissionDate: assessment_date,
                        visitMode: visitModeVal || 'Telephonic Follow-Up',
                        specialInstructions: instructionsVal
                    };
                    if (isEdit) {
                        await ensureScheduleForRecordIfEmpty(scheduleOpts);
                    } else {
                        await initializeScheduleForDischarge(scheduleOpts);
                    }
                } else {
                    await supersedeOpenTasksForRegistry(conn, targetPatientId, 'Heart Failure Registry', 'Superseded by new encounter');
                    await conn.query(
                        `INSERT INTO patient_followup_tasks (
                            reg_patient_id, source_registry, source_record_id, status, target_date, timeframe, clinic_location, visit_mode, special_instructions, created_at, updated_at
                         ) VALUES (
                            @regPatientId, 'Heart Failure Registry', @hfIdVal, 'No Follow-Up Needed', NULL, NULL, 'CARE Heart Institute', @visitModeVal, @instructionsVal, GETDATE(), GETDATE()
                         );`,
                        {
                            regPatientId: targetPatientId,
                            hfIdVal: hf_id,
                            visitModeVal,
                            instructionsVal
                        }
                    );
                }
            } else if (isEdit && targetPatientId) {
                await supersedeRecordTasksOnRevertToDraft(conn, targetPatientId, 'Heart Failure Registry', hf_id);
            }
        } else if (!isDraft && discharge_date) {
            // Auto-initialize HF monthly follow-up schedule when a patient is discharged even without manual interval section
            const targetPatientId = data.regPatientId || data.reg_patient_id;
            const scheduleOpts = {
                transaction: conn,
                regPatientId: targetPatientId,
                sourceRegistry: 'Heart Failure Registry',
                sourceRecordId: hf_id,
                dischargeDate: discharge_date,
                admissionDate: assessment_date
            };
            if (isEdit) {
                await ensureScheduleForRecordIfEmpty(scheduleOpts);
            } else {
                await initializeScheduleForDischarge(scheduleOpts);
            }
        }

        // Synchronize patient_demographics.patient_status and supersede open follow-up tasks when death is logged
        const hfDeathReported =
            String(data.finalAssessment?.maceDeath || data.inpatientDetails?.maceDeath || data.maceDeath || '').toLowerCase() === 'yes' ||
            String(data.patientOutcome || '').toLowerCase() === 'death';
        if (hfDeathReported && (data.regPatientId || data.reg_patient_id)) {
            const targetPid = Number(data.regPatientId || data.reg_patient_id);
            const rawDeathDate = data.finalAssessment?.maceDeathDate || data.inpatientDetails?.maceDeathDate || data.maceDeathDate || null;
            await conn.query(
                `UPDATE [dbo].[patient_demographics]
                 SET [patient_status] = 'DECEASED',
                     [date_of_death] = COALESCE(@dod, [date_of_death]),
                     [updated_at] = GETDATE()
                 WHERE [reg_patient_id] = @pid;`,
                {
                    pid: targetPid,
                    dod: toSqlDate(rawDeathDate)
                }
            );
            await closeTasksOnPatientDeceased(conn, targetPid, 'Deceased');
        } else if (isEdit && (data.regPatientId || data.reg_patient_id)) {
            const targetPid = parseInt(data.regPatientId || data.reg_patient_id, 10);
            if (!isNaN(targetPid) && targetPid > 0) {
                await patientService.syncPatientVitalStatusFromRegistries(conn, targetPid);
            }
        }

        // Approach 3: Automatically materialize GDMT evaluation into dbo.hf_gdmt_evaluation
        await materializeSingleHfGdmt(hf_id, conn);

        await conn.commit();

        try {
            const actionType = isEdit ? 'UPDATE' : 'CREATE';
            const activeUserId = userId || data.user_id || data.userId || null;
            const auditReq = data._req;
            const auditNewData = sanitizeAuditPayload(data);
            const auditOldData = sanitizeAuditPayload(previousAssessment);

            // Strip synthetic frontend helper objects to avoid ghost diffs
            if (auditOldData) delete auditOldData.vtvfRiskAssessment;
            if (auditNewData) delete auditNewData.vtvfRiskAssessment;

            await logAudit(hf_id, activeUserId, actionType, auditOldData, auditNewData);

            if (auditReq) {
                const targetPatientId = data.regPatientId || data.reg_patient_id || previousAssessment?.regPatientId || previousAssessment?.reg_patient_id;
                await logAuditTrail(
                    auditReq,
                    actionType,
                    'HF',
                    hf_registry_no || `HF #${hf_id}`,
                    targetPatientId,
                    auditOldData,
                    auditNewData
                );
            }
        } catch (auditErr) {
            console.error("Error writing audit log in saveHfAssessment:", auditErr.message);
        }

        return { hf_id, hf_registry_no };
    } catch (err) {
        await conn.rollback();
        throw err;
    } finally {
        conn.release();
    }
}


async function getHfHistory(regPatientId) {
    const query = `
        SELECT hf_registry.hf_id, hf_registry.hf_registry_no, hf_registry.created_at, 
               ISNULL(hf_registry.status, 'final') AS status, 
               hf_registry.is_deleted, hf_registry.deleted_at, hf_registry.deleted_by,
               p.patient_name,
               COALESCE(
                   (SELECT TOP 1 visit_date FROM hf_administrative WHERE hf_administrative.hf_id = hf_registry.hf_id AND visit_date IS NOT NULL),
                   (SELECT TOP 1 assessment_date FROM hf_administrative WHERE hf_administrative.hf_id = hf_registry.hf_id AND assessment_date IS NOT NULL),
                   (SELECT TOP 1 assessment_date FROM hf_initial_assessment WHERE hf_initial_assessment.hf_id = hf_registry.hf_id AND assessment_date IS NOT NULL)
               ) as admission_date,
               COALESCE(
                   (SELECT TOP 1 visit_date FROM hf_administrative WHERE hf_administrative.hf_id = hf_registry.hf_id AND visit_date IS NOT NULL),
                   (SELECT TOP 1 assessment_date FROM hf_administrative WHERE hf_administrative.hf_id = hf_registry.hf_id AND assessment_date IS NOT NULL),
                   (SELECT TOP 1 assessment_date FROM hf_initial_assessment WHERE hf_initial_assessment.hf_id = hf_registry.hf_id AND assessment_date IS NOT NULL)
               ) as date_of_admission,
               COALESCE(
                   (SELECT TOP 1 assessment_date FROM hf_initial_assessment WHERE hf_initial_assessment.hf_id = hf_registry.hf_id),
                   (SELECT TOP 1 assessment_date FROM hf_administrative WHERE hf_administrative.hf_id = hf_registry.hf_id)
               ) as assessment_date
        FROM hf_registry
        LEFT JOIN patient_demographics p ON p.reg_patient_id = hf_registry.reg_patient_id
        WHERE hf_registry.reg_patient_id = @regPatientId
        ORDER BY hf_registry.created_at DESC
    `;
    const { recordset } = await db.query(query, { regPatientId });
    return recordset;
}

async function getHfAssessment(hf_id) {
    const batchQuery = `
        SELECT r.*, u.username AS deleted_by_username, u.email AS deleted_by_email 
        FROM [hf_registry] r WITH (NOLOCK)
        LEFT JOIN [users] u WITH (NOLOCK) ON u.user_id = r.deleted_by
        WHERE r.[hf_id] = @hfId;

        SELECT * FROM [hf_administrative] WITH (NOLOCK) WHERE [hf_id] = @hfId;
        SELECT * FROM [hf_initial_assessment] WITH (NOLOCK) WHERE [hf_id] = @hfId;
        SELECT * FROM [hf_final_clinical_assessment] WITH (NOLOCK) WHERE [hf_id] = @hfId;
        SELECT * FROM [hf_medical_therapy_part1] WITH (NOLOCK) WHERE [hf_id] = @hfId;
        SELECT * FROM [hf_medical_therapy_part2] WITH (NOLOCK) WHERE [hf_id] = @hfId;
        SELECT * FROM [hf_medical_therapy_part3] WITH (NOLOCK) WHERE [hf_id] = @hfId;
        SELECT * FROM [hf_device_therapy] WITH (NOLOCK) WHERE [hf_id] = @hfId;
        SELECT * FROM [hf_patient_education] WITH (NOLOCK) WHERE [hf_id] = @hfId;
        SELECT * FROM [hf_recommendations] WITH (NOLOCK) WHERE [hf_id] = @hfId;
        SELECT * FROM [hf_lab_tests] WITH (NOLOCK) WHERE [hf_id] = @hfId;
        SELECT * FROM [hf_cardiac_investigations] WITH (NOLOCK) WHERE [hf_id] = @hfId;
        SELECT * FROM [hf_advanced_investigations] WITH (NOLOCK) WHERE [hf_id] = @hfId;
        SELECT * FROM [hf_followup_assessments] WITH (NOLOCK) WHERE [hf_id] = @hfId;
        SELECT * FROM [hf_hospitalization] WITH (NOLOCK) WHERE [hf_id] = @hfId;
    `;

    const { recordsets } = await db.query(batchQuery, { hfId: hf_id });
    if (!recordsets || recordsets.length === 0 || recordsets[0].length === 0) return null;

    const registry = recordsets[0][0];
    const deleted_by_user = registry.deleted_by_username || registry.deleted_by_email || null;

    const admin = recordsets[1]?.[0] || {};
    const initial = recordsets[2]?.[0] || {};
    const final = recordsets[3]?.[0] || {};
    const part1 = recordsets[4]?.[0] || {};
    const part2 = recordsets[5]?.[0] || {};
    const part3 = recordsets[6]?.[0] || {};
    const device = recordsets[7]?.[0] || {};
    const education = recordsets[8]?.[0] || {};
    const recommendation = recordsets[9]?.[0] || {};
    const lab = recordsets[10]?.[0] || {};
    const cardiac = recordsets[11]?.[0] || {};
    const advanced = recordsets[12]?.[0] || {};
    const followup = recordsets[13]?.[0] || null;
    const hospitalization = recordsets[14]?.[0] || {};

        // Merge medical therapy
        const medicalTherapy = { ...part1, ...part2, ...part3 };

        // Deconstruct precipitating factors
        const precipitatingFactors = [];
        if (admin.myocardial_ischemia === 'Yes') precipitatingFactors.push('Myocardial ischemia');
        if (admin.atrial_fibrillation === 'Yes') precipitatingFactors.push('Atrial fibrillation');
        if (admin.bradyarrhythmia === 'Yes') precipitatingFactors.push('Bradyarrhythmia');
        if (admin.ventricular_tachycardia === 'Yes') precipitatingFactors.push('Ventricular tachycardia');
        if (admin.uncontrolled_hypertension === 'Yes') precipitatingFactors.push('Uncontrolled hypertension');
        if (admin.infection === 'Yes') precipitatingFactors.push('Infection');
        if (admin.renal_failure === 'Yes') precipitatingFactors.push('Renal failure');
        if (admin.anaemia === 'Yes') precipitatingFactors.push('Anaemia');
        if (admin.medication_non_adherence === 'Yes') precipitatingFactors.push('Medication non adherence');
        if (admin.excessive_salt_intake === 'Yes') precipitatingFactors.push('Excessive salt intake');
        if (admin.excessive_water_ingestion === 'Yes') precipitatingFactors.push('Excessive water ingestion');
        if (admin.progressive_worsening === 'Yes') precipitatingFactors.push('Progressive worsening');

        // Deconstruct cardiovascular etiologies
        const cvEtiology = [];
        if (final.etiology_ischemic === 'Yes') cvEtiology.push('Ischemic');
        if (final.etiology_toxic === 'Yes') cvEtiology.push('Toxic (Alcohol, Cocaine, Chemotherapeutic)');
        if (final.etiology_idiopathic === 'Yes') cvEtiology.push('Idiopathic (Dilated)');
        if (final.etiology_hypertrophic === 'Yes') cvEtiology.push('Hypertrophic');
        if (final.etiology_restrictive === 'Yes') cvEtiology.push('Restrictive (Amyloid, Sarcoid)');
        if (final.etiology_valvular_rheumatic === 'Yes') cvEtiology.push('Valvular/ Rheumatic heart disease');
        if (final.etiology_hypertensive === 'Yes') cvEtiology.push('Hypertensive');
        if (final.etiology_tachycardia_induced === 'Yes') cvEtiology.push('Tachycardia Induced');
        if (final.etiology_metabolic_disease === 'Yes') cvEtiology.push('Metabolic Diseases/Hemochromatosis/Wilson’s Disease');
        if (final.etiology_hiv_viral_cardiomyopathy === 'Yes') cvEtiology.push('HIV and Viral Cardiomyopathy');
        if (final.etiology_inflammatory_cardiomyopathy === 'Yes') cvEtiology.push('Inflammatory cardiomyopathy');
        if (final.etiology_reduced_ef_previous_mi === 'Yes') cvEtiology.push('Reduced EF with/wo previous MI');

        // Deconstruct non-cardiac etiologies
        const ncEtiology = [];
        if (final.etiology_pregnancy === 'Yes') ncEtiology.push('Pregnancy');
        if (final.etiology_thyroid_disease === 'Yes') ncEtiology.push('Thyroid Disease');
        if (final.etiology_pheochromocytoma === 'Yes') ncEtiology.push('Pheochromocytoma');
        if (final.etiology_chronic_renal_disease === 'Yes') ncEtiology.push('Chronic Renal Disease');

        // Deconstruct pulmonary etiologies
        const pulmEtiology = [];
        if (final.etiology_cor_pulmonale_copd === 'Yes') pulmEtiology.push('Cor Pulmonale secondary to COPD');
        if (final.etiology_pulmonary_hypertension === 'Yes') pulmEtiology.push('Pulmonary Hypertension');

        // Deconstruct comorbidities
        const comorbidities = [];
        if (final.cad === 'Yes') comorbidities.push('Associated CAD');
        if (final.renal_failure === 'Yes') comorbidities.push('Renal Failure');
        if (final.diabetes_mellitus === 'Yes') comorbidities.push('Diabetes Mellitus');
        if (final.hypertension === 'Yes') comorbidities.push('Hypertension');
        if (final.valvular_disease === 'Yes') comorbidities.push('Valvular Disease');
        if (final.asthma === 'Yes') comorbidities.push('Asthma');
        if (final.copd === 'Yes') comorbidities.push('COPD');
        if (final.osa === 'Yes') comorbidities.push('OSA');
        if (final.anemia === 'Yes') comorbidities.push('Anemia');
        if (final.cva === 'Yes') comorbidities.push('CVA');
        if (final.severe_musculoskeletal_disease === 'Yes') comorbidities.push('Severe musculoskeletal disease');
        if (final.cancer === 'Yes') comorbidities.push('Cancer');
        if (final.apd === 'Yes') comorbidities.push('APD');
        if (final.bleeding_diathesis === 'Yes') comorbidities.push('Bleeding diathesis');
        if (final.pvd === 'Yes') comorbidities.push('PVD');

        // Deconstruct risk factors
        const riskFactors = [];
        if (final.smoking === 'Yes') riskFactors.push('Smoking');
        if (final.alcohol === 'Yes') riskFactors.push('Alcohol');

        // Parse ECG Rhythm & AV blockages
        let ecgRhythm = '';
        if (cardiac.ecg_rhythm_sinus === 'Yes') ecgRhythm = 'Sinus';
        else if (cardiac.ecg_rhythm_af === 'Yes') ecgRhythm = 'AF';
        else if (cardiac.ecg_rhythm_other === 'Yes') ecgRhythm = 'Other';

        let ecgAvConduction = '';
        if (cardiac.ecg_av_normal === 'Yes') ecgAvConduction = 'Normal';
        else if (cardiac.ecg_av_first_degree_block === 'Yes') ecgAvConduction = '1st degree AV block';
        else if (cardiac.ecg_av_second_degree_block === 'Yes') ecgAvConduction = '2nd degree AV block';
        else if (cardiac.ecg_av_third_degree_block === 'Yes') ecgAvConduction = '3rd degree AV block';

        let ecgQWaves = '';
        if (cardiac.ecg_qwaves_yes === 'Yes') ecgQWaves = 'Yes';
        else if (cardiac.ecg_qwaves_none === 'Yes') ecgQWaves = 'None';

        let ecgBlockages = '';
        if (cardiac.ecg_lbbb === 'Yes') ecgBlockages = 'LBBB';
        else if (cardiac.ecg_rbbb === 'Yes') ecgBlockages = 'RBBB';
        else if (cardiac.ecg_block_other === 'Yes') ecgBlockages = 'Other';

        let ecgExtraBeats = '';
        if (cardiac.ecg_apc === 'Yes') ecgExtraBeats = 'APC';
        else if (cardiac.ecg_vpc === 'Yes') ecgExtraBeats = 'VPC';
        else if (cardiac.ecg_extra_beats_none === 'Yes') ecgExtraBeats = 'None';

        // Parse Echo Mitral Regurg dimensions
        let echoMrMitralRegurg = '';
        if (cardiac.mitral_regurgitation_none === 'Yes') echoMrMitralRegurg = 'None';
        else if (cardiac.mitral_regurgitation_1plus === 'Yes') echoMrMitralRegurg = '1plus';
        else if (cardiac.mitral_regurgitation_2plus === 'Yes') echoMrMitralRegurg = '2plus';
        else if (cardiac.mitral_regurgitation_3plus === 'Yes') echoMrMitralRegurg = '3plus';
        else if (cardiac.mitral_regurgitation_4plus === 'Yes') echoMrMitralRegurg = '4plus';

        let echoRvFunction = '';
        if (cardiac.rv_function_normal === 'Yes') echoRvFunction = 'Normal';
        else if (cardiac.rv_function_impaired === 'Yes') echoRvFunction = 'Impaired';

        let echoRwmi = '';
        if (cardiac.rwmi_none === 'Yes') echoRwmi = 'None';
        else if (cardiac.rwmi_global === 'Yes') echoRwmi = 'Global';
        else if (cardiac.rwmi_anterior === 'Yes') echoRwmi = 'Anterior';
        else if (cardiac.rwmi_lateral === 'Yes') echoRwmi = 'Lateral';
        else if (cardiac.rwmi_inferior === 'Yes') echoRwmi = 'Inferior';

        // Parse Advanced Investigations
        let holterVentricularArrhythmia = '';
        if (advanced.ventricular_arrhythmia_no === 'Yes') holterVentricularArrhythmia = 'No';
        else if (advanced.ventricular_arrhythmia_yes === 'Yes') holterVentricularArrhythmia = 'Yes';
        else if (advanced.ventricular_arrhythmia_complex_vpc === 'Yes') holterVentricularArrhythmia = 'Complex VPC';
        else if (advanced.ventricular_arrhythmia_nsvt === 'Yes') holterVentricularArrhythmia = 'NSVT';
        else if (advanced.ventricular_arrhythmia_vt === 'Yes') holterVentricularArrhythmia = 'VT';

        let holterAtrialArrhythmias = '';
        if (advanced.atrial_arrhythmia_none === 'Yes') holterAtrialArrhythmias = 'None';
        else if (advanced.atrial_arrhythmia_apcs === 'Yes') holterAtrialArrhythmias = 'APCs';
        else if (advanced.atrial_arrhythmia_af === 'Yes') holterAtrialArrhythmias = 'AF';

        let stressStatus = '';
        if (advanced.stress_test_done === 'Yes') stressStatus = 'Done';
        else if (advanced.stress_test_not_done === 'Yes') stressStatus = 'Not Done';

        let sixMwtStatus = '';
        if (advanced.six_minute_walk_done === 'Yes') sixMwtStatus = 'Done';
        else if (advanced.six_minute_walk_not_done === 'Yes') sixMwtStatus = 'Not Done';

        let angioStatus = '';
        if (advanced.angiogram_done === 'Yes') angioStatus = 'Done';
        else if (advanced.angiogram_not_done === 'Yes') angioStatus = 'Not Done';

        let angioFinding = '';
        if (advanced.angiogram_normal === 'Yes') angioFinding = 'Normal';
        else if (advanced.angiogram_one_vessel_disease === 'Yes') angioFinding = '1 vessel disease';
        else if (advanced.angiogram_two_vessel_disease === 'Yes') angioFinding = '2 vessel disease';
        else if (advanced.angiogram_three_vessel_disease === 'Yes') angioFinding = '3 vessel disease';
        else if (advanced.angiogram_lmca === 'Yes') angioFinding = 'LMCA';

        let biopsyStatus = '';
        if (advanced.biopsy_done === 'Yes') biopsyStatus = 'Done';
        else if (advanced.biopsy_not_done === 'Yes') biopsyStatus = 'Not Done';

        let stressIschemicChanges = '';
        if (advanced.stress_ischemic_changes_yes === 'Yes') stressIschemicChanges = 'Yes';
        else if (advanced.stress_ischemic_changes_no === 'Yes') stressIschemicChanges = 'No';

        let stressArrhythmias = '';
        if (advanced.stress_arrhythmias_yes === 'Yes') stressArrhythmias = 'Yes';
        else if (advanced.stress_arrhythmias_no === 'Yes') stressArrhythmias = 'No';

        let mriScar = '';
        if (advanced.mri_scar_present === 'Yes') mriScar = 'Yes';
        else if (advanced.mri_scar_absent === 'Yes') mriScar = 'No';

        return {
            id: registry.hf_id,
            visitId: admin.visit_id,
            visit_id: admin.visit_id,
            hfRegistryNo: registry.hf_registry_no,
            hf_registry_no: registry.hf_registry_no,
            regPatientId: registry.reg_patient_id,
            encounterId: admin.care_mr_no,
            assessmentDate: admin.assessment_date,
            visitType: admin.visit_type,
            admission_type: admin.admission_type,
            admissionType: admin.admission_type,
            admission_reason: admin.admission_reason || admin.other_admission_reason,
            admissionReason: admin.admission_reason || admin.other_admission_reason,
            address: admin.address,
            referredFrom: admin.referred_from,
            referred_from: admin.referred_from,
            patient: {
                address: admin.address,
                highestEducation: admin.education_level,
                monthlyIncome: admin.monthly_income,
                occupation: admin.occupation,
                caregiverName: admin.caregiver_name,
                caregiverRelationship: admin.caregiver_relationship,
                caregiverPhone: admin.caregiver_phone,
                insuranceMode: admin.insurance_mode,
                referredFrom: admin.referred_from,
                referred_from: admin.referred_from,
                presentDiagnosis: admin.present_diagnosis
            },
            inpatientDetails: {
                treatingCardiologist: admin.treating_cardiologist,
                referringDoctor: admin.referring_doctor,
                referredFrom: admin.referred_from,
                referred_from: admin.referred_from,
                dischargeDate: admin.discharge_date,
                encounterId: admin.care_mr_no,
                precipitatingFactors,
                otherPrecipitatingFactor: admin.precipitating_other,
                admission_type: admin.admission_type,
                admissionType: admin.admission_type,
                admission_reason: admin.admission_reason || admin.other_admission_reason,
                admissionReason: admin.admission_reason || admin.other_admission_reason,
                nonHfAdmissionReason: admin.admission_reason || admin.other_admission_reason,
                daysHospitalized: admin.hospitalization_days
            },
            previous_diagnosis: initial.previous_diagnosis,
            previousDiagnosis: initial.previous_diagnosis,
            history_cabg: initial.history_cabg,
            history_ptca: initial.history_ptca,
            history_stroke: initial.history_stroke,
            history_major_bleed: initial.history_major_bleed,
            history_thrombolysis: initial.history_thrombolysis,
            history_past_mi: initial.history_past_mi,
            past_mi_years_ago: initial.past_mi_years_ago,
            past_mi_location: initial.past_mi_location,
            history_other: initial.history_other,
            previous_hf_hospitalization: initial.previous_hf_hospitalization,
            recent_hospitalization_dates: toSqlDate(initial.recent_hospitalization_dates),
            recent_hospitalization_reasons: initial.recent_hospitalization_reasons,
            documented_vt_vf: initial.documented_vt_vf,
            complaints_syncope: (initial.complaints_syncope_presyncope === 'Yes' || (initial.syncope_frequency && String(initial.syncope_frequency).trim() !== '')) ? 'Yes' : 'No',
            complaints_syncope_presyncope: (initial.complaints_syncope_presyncope === 'Yes' || (initial.syncope_frequency && String(initial.syncope_frequency).trim() !== '')) ? 'Yes' : 'No',
            syncope_frequency: initial.syncope_frequency || null,
            syncopeFrequency: initial.syncope_frequency || null,
            vtvfRiskAssessment: {
                documentedVT_VF: initial.documented_vt_vf === 'Yes',
                documentedVtVf: initial.documented_vt_vf,
                syncopeComplaints: initial.complaints_syncope_presyncope === 'Yes' || !!initial.syncope_frequency,
                complaintsSyncope: (initial.complaints_syncope_presyncope === 'Yes' || (initial.syncope_frequency && String(initial.syncope_frequency).trim() !== '')) ? 'Yes' : 'No',
                syncopeFrequency: initial.syncope_frequency || null,
                syncope_frequency: initial.syncope_frequency || null,
                documentedPVCs: initial.documented_pvcs === 'Yes',
                documentedPvcs: initial.documented_pvcs,
                pvcCount: initial.pvc_count,
                pvcFrequency: initial.pvc_frequency,
                documentedNSVT: initial.documented_nsvt === 'Yes',
                documentedNsvt: initial.documented_nsvt,
                nsvtFrequency: initial.nsvt_frequency,
            },
            documented_pvcs: initial.documented_pvcs,
            pvc_count: initial.pvc_count,
            pvc_frequency: initial.pvc_frequency,
            documented_nsvt: initial.documented_nsvt,
            nsvt_frequency: initial.nsvt_frequency,

            weight: initial.weight,
            unable_to_weigh: initial.unable_to_weigh,
            unable_to_weigh_reason: initial.unable_to_weigh_reason,
            height: initial.height,
            bmi: initial.bmi,
            heart_rate: initial.heart_rate,
            heart_rate_regular: initial.heart_rate_regular,
            heart_rate_irregular: initial.heart_rate_irregular,
            respiratory_rate: initial.respiratory_rate,
            oxygen_saturation: initial.oxygen_saturation,
            systolic_bp_sitting: initial.systolic_bp_sitting,
            diastolic_bp_sitting: initial.diastolic_bp_sitting,
            systolic_bp_standing: initial.systolic_bp_standing,
            diastolic_bp_standing: initial.diastolic_bp_standing,
            mental_status_alert: initial.mental_status_alert_oriented,
            mental_status_confused: initial.mental_status_confused,
            mental_status_drowsy: initial.mental_status_drowsy,

            dyspnea_at_rest: initial.dyspnea_at_rest,
            dyspnea_with_exertion: initial.dyspnea_with_exertion,
            fatigue: initial.fatigue,
            orthopnea: initial.orthopnea,
            loss_of_appetite_bloating: initial.loss_of_appetite_bloating,
            decreased_exercise_tolerance: initial.decreased_exercise_tolerance,
            weight_gain: initial.weight_gain,
            weight_loss: initial.weight_loss,
            syncope: initial.syncope,
            pnd: initial.pnd,
            muscle_cramps: initial.muscle_cramps,
            wheeze: initial.wheeze,
            giddiness: initial.giddiness,
            symptom_other: initial.symptom_other,
            symptom_other_details: initial.symptom_other_details,

            peripheral_edema: initial.peripheral_edema,
            rales: initial.rales,
            hepatomegaly: initial.hepatomegaly,
            ascites: initial.ascites,
            jugular_venous_pressure: initial.jugular_venous_pressure,
            clinical_sign_other: initial.clinical_sign_other,
            clinical_sign_other_details: initial.clinical_sign_other_details,

            typeOfHF: final.hfref === 'Yes' ? 'HFrEF (HF with reduced EF)' : (final.hfpef === 'Yes' ? 'HFpEF (HF with preserved EF)' : null),
            hfEtiology: {
                cardiovascular: cvEtiology,
                nonCardiac: ncEtiology,
                pulmonary: pulmEtiology
            },
            stageOfHF: final.stage_a === 'Yes' ? 'Stage A' : (final.stage_b === 'Yes' ? 'Stage B' : (final.stage_c === 'Yes' ? 'Stage C' : (final.stage_d === 'Yes' ? 'Stage D' : ''))),
            nyhaClass: final.nyha_class_1 === 'Yes' ? 'NYHA Class I' : (final.nyha_class_2 === 'Yes' ? 'NYHA Class II' : (final.nyha_class_3 === 'Yes' ? 'NYHA Class III' : (final.nyha_class_4 === 'Yes' ? 'NYHA Class IV' : ''))),
            afStatus: final.af_permanent === 'Yes' ? 'Permanent' : (final.af_paroxysmal === 'Yes' ? 'Paroxysmal' : (final.af_persistent === 'Yes' ? 'Persistent' : (final.af_nsr === 'Yes' ? 'NSR' : ''))),
            finalAssessment: {
                finalNyhaClass: final.nyha_class_1 === 'Yes' ? 'NYHA Class I' : (final.nyha_class_2 === 'Yes' ? 'NYHA Class II' : (final.nyha_class_3 === 'Yes' ? 'NYHA Class III' : (final.nyha_class_4 === 'Yes' ? 'NYHA Class IV' : ''))),
                finalStage: final.stage_a === 'Yes' ? 'Stage A' : (final.stage_b === 'Yes' ? 'Stage B' : (final.stage_c === 'Yes' ? 'Stage C' : (final.stage_d === 'Yes' ? 'Stage D' : ''))),
                finalTypeOfHF: final.hfref === 'Yes' ? 'HFrEF (HF with reduced EF)' : (final.hfpef === 'Yes' ? 'HFpEF (HF with preserved EF)' : null),
                comorbidities,
                otherComorbidity: final.comorbidity_other_details,
                riskFactors,
                etiologyOther: final.etiology_other,
                etiologyOtherDetails: final.etiology_other_details,
                otherRiskFactor: final.risk_factor_other_details,
                maceHospitalization: final.mace_hospitalization,
                maceStroke: final.mace_stroke,
                maceProcedures: final.mace_major_procedure,
                maceMajorBleed: final.mace_major_bleed,
                maceSevereArrhythmia: final.mace_severe_arrhythmia,
                maceOther: final.mace_other,
                maceOtherDetails: final.mace_other_details,
                maceDeath: final.mace_death,
                maceDeathDate: final.death_date,
                maceDeathLocation: final.death_home === 'Yes' ? 'Home' : (final.death_hospital === 'Yes' ? 'Hospital' : null),
                maceDeathReason: final.death_reason,
                hospNote: final.hosp_note,
                strokeNote: final.stroke_note,
                bleedNote: final.bleed_note,
                arrhythmiaNote: final.arrhythmia_note,
                procedureNote: final.procedure_note,
                otherNote: final.other_note,
                deathNote: final.death_note,
                clinicalNotes: final.death_reason
            },
            investigations: {
                vacPneumococcal: lab.pneumococcal_vaccination,
                vacPneumococcalDate: lab.pneumococcal_vaccination_date,
                vacInfluenza: lab.influenza_vaccination,
                vacInfluenzaDate: lab.influenza_vaccination_date,
                bloodGroup: lab.blood_group,
                labTests: {
                    potassium: { checked: !!lab.potassium_result, result: lab.potassium_result, date: lab.potassium_date },
                    creatinine: { checked: !!lab.creatinine_result, result: lab.creatinine_result, date: lab.creatinine_date },
                    hb: { checked: !!lab.hb_result, result: lab.hb_result, date: lab.hb_date },
                    calcium: { checked: !!lab.calcium_result, result: lab.calcium_result, date: lab.calcium_date },
                    bun: { checked: !!lab.bun_result, result: lab.bun_result, date: lab.bun_date },
                    glucose: { checked: !!lab.glucose_result, result: lab.glucose_result, date: lab.glucose_date },
                    hba1c: { checked: !!lab.hba1c_result, result: lab.hba1c_result, date: lab.hba1c_date },
                    magnesium: { checked: !!lab.magnesium_result, result: lab.magnesium_result, date: lab.magnesium_date },
                    sodium: { checked: !!lab.sodium_result, result: lab.sodium_result, date: lab.sodium_date },
                    tsh: { checked: !!lab.tsh_result, result: lab.tsh_result, date: lab.tsh_date },
                    t3: { checked: !!lab.t3_result, result: lab.t3_result, date: lab.t3_date },
                    t4: { checked: !!lab.t4_result, result: lab.t4_result, date: lab.t4_date },
                    bnp: { checked: !!lab.bnp_result, result: lab.bnp_result, date: lab.bnp_date },
                    ntProBnp: { checked: !!lab.nt_pro_bnp_result, result: lab.nt_pro_bnp_result, date: lab.nt_pro_bnp_date },
                    ldl: { checked: !!lab.ldl_result, result: lab.ldl_result, date: lab.ldl_date },
                    inr: { checked: !!lab.inr_result, result: lab.inr_result, date: lab.inr_date },
                    st2: { checked: !!lab.st2_result, result: lab.st2_result, date: lab.st2_date },
                    other: { checked: !!lab.other_lab_test_name, name: lab.other_lab_test_name, result: lab.other_lab_test_result, date: lab.other_lab_test_date }
                },
                ecgDate: cardiac.ecg_test_date,
                ecgQrsDuration: cardiac.ecg_qrs_duration,
                ecgRhythm,
                ecgRhythmOther: cardiac.ecg_rhythm_other_details,
                ecgAvConduction,
                ecgQWaves,
                ecgQWavesLeads: cardiac.ecg_qwave_leads,
                ecgBlockages,
                ecgBlockagesOther: cardiac.ecg_block_other_details,
                ecg_lbbb: cardiac.ecg_lbbb || 'No',
                ecg_rbbb: cardiac.ecg_rbbb || 'No',
                ecg_block_other: cardiac.ecg_block_other || 'No',
                ecg_block_other_details: cardiac.ecg_block_other_details || null,
                lbbb: cardiac.ecg_lbbb === 'Yes',
                rbbb: cardiac.ecg_rbbb === 'Yes',
                blockOther: cardiac.ecg_block_other === 'Yes',
                blockOtherDetails: cardiac.ecg_block_other_details || null,
                ecgExtraBeats,
                ecgQt: cardiac.ecg_qt,
                ecgQtc: cardiac.ecg_qtc,
                cxrDate: cardiac.chest_xray_test_date,
                cxrCtRatio: cardiac.cardiothoracic_ratio,
                cxrPvh: cardiac.chest_pvh === 'Yes',
                cxrPulmonaryEdema: cardiac.chest_pulmonary_edema === 'Yes',
                cxrPleuralEffusion: cardiac.chest_pleural_effusion === 'Yes',
                cxrOthers: cardiac.chest_other_details,
                echoDate: cardiac.echo_test_date,
                echoEfPercent: cardiac.echo_ef,
                echoEaRatio: cardiac.echo_ea_ratio,
                echoRvTapsv: cardiac.echo_rv_tapsv,
                echoEePrimeRatio: cardiac.echo_ee_ratio,
                echoEDecelTime: cardiac.echo_deceleration_time,
                echoLaDimension: cardiac.echo_left_atrium_dimension === 'Yes',
                echoLvSystole: cardiac.echo_left_ventricle_systole === 'Yes',
                echoLvDiastole: cardiac.echo_left_ventricle_diastole === 'Yes',
                echoMrMitralRegurg,
                echoOtherValves: cardiac.other_valves,
                echoRvSystolicPressure: cardiac.rv_systolic_pressure,
                echoRvFunction,
                echoRwmi,
                holterDate: advanced.holter_test_date,
                holterVpcChecked: advanced.ventricular_pvc === 'Yes',
                holterVentricularArrhythmia,
                holterAtrialArrhythmias,
                holterHrv: advanced.heart_rate_variability,
                stressStatus,
                stressDate: advanced.stress_test_date,
                stressMets: advanced.stress_mets_achieved,
                stressTargetHr: advanced.stress_target_heart_rate_achieved,
                stressIschemicChanges,
                stressArrhythmias,
                mriLvef: advanced.mri_lvef,
                mriScar,
                mriDate: advanced.mri_test_date,
                petDate: advanced.pet_test_date,
                sixMwtStatus,
                sixMwtDate: advanced.six_minute_walk_date,
                sixMwtDistance: advanced.six_minute_walk_distance,
                sixMwtHrRecovery: advanced.six_minute_walk_heart_rate_recovery,
                sixMwtNotDoneReason: advanced.six_minute_walk_reason,
                anaerobicDate: advanced.anaerobic_threshold_test_date,
                angioStatus,
                angioDate: advanced.angiogram_test_date,
                angioFinding,
                biopsyStatus,
                biopsyDate: advanced.biopsy_test_date
            },
            medicalTherapy,
            deviceTherapy: device,
            hospitalization,
            patientEducation: education,
            recommendations: {
                fluidAndDiet: recommendation.fluid_and_diet_details,
                fluid_and_diet: recommendation.fluid_and_diet,
                fluid_and_diet_details: recommendation.fluid_and_diet_details,
                exercise: recommendation.exercise,
                exercise_details: recommendation.exercise_details,
                yoga: recommendation.yoga,
                yoga_details: recommendation.yoga_details,
                smoking_cessation: recommendation.smoking_cessation,
                smoking_cessation_details: recommendation.smoking_cessation_details,
                stress_management: recommendation.stress_management,
                stress_management_details: recommendation.stress_management_details,
                drugs: recommendation.drugs,
                drugs_details: recommendation.drugs_details,
                investigations: recommendation.investigations,
                investigations_details: recommendation.investigations_details,
                procedures: recommendation.procedures,
                procedures_details: recommendation.procedures_details,
                other_recommendation: recommendation.other_recommendation,
                other_recommendation_details: recommendation.other_recommendation_details
            },
            followupAssessment: followup ? {
                is_followup_required: followup.is_followup_required,
                isFollowupRequired: followup.is_followup_required === 1 ? 'Yes' : 'No',
                followup_interval: followup.followup_interval,
                followupInterval: followup.followup_interval,
                scheduled_followup_date: followup.scheduled_followup_date,
                scheduledFollowupDate: followup.scheduled_followup_date,
                visit_mode: followup.visit_mode,
                visitMode: followup.visit_mode,
                primary_followup_reason: followup.primary_followup_reason,
                primaryFollowupReason: followup.primary_followup_reason,
                investigation_serum_lytes: followup.investigation_serum_lytes,
                investigation_ecg: followup.investigation_ecg,
                investigation_echo: followup.investigation_echo,
                investigation_bnp_ntprobnp: followup.investigation_bnp_ntprobnp,
                investigation_6mw_test: followup.investigation_6mw_test,
                investigations: {
                    serumLytes: followup.investigation_serum_lytes === 1,
                    ecg: followup.investigation_ecg === 1,
                    echo: followup.investigation_echo === 1,
                    bnp: followup.investigation_bnp_ntprobnp === 1,
                    sixMwt: followup.investigation_6mw_test === 1
                },
                special_instructions: followup.special_instructions,
                specialInstructions: followup.special_instructions,
                primary_no_followup_reason: followup.primary_no_followup_reason,
                primaryNoFollowupReason: followup.primary_no_followup_reason,
                pcp_transition_summary: followup.pcp_transition_summary,
                pcpTransitionSummary: followup.pcp_transition_summary,
                self_care_instructions: followup.self_care_instructions,
                selfCareInstructions: followup.self_care_instructions
            } : null,
            is_deleted: registry.is_deleted === 1 || registry.is_deleted === true,
            deleted_at: registry.deleted_at,
            deleted_by: registry.deleted_by,
            deleted_by_user,
            status: registry.status || 'final',
            isDraft: registry.status === 'draft' || registry.status === 'DRAFT'
        };
}

module.exports = {
    saveHfAssessment,
    getHfHistory,
    getHfAssessment
};
