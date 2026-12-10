const INSURANCE_ALIASES = {
    Direct: "Direct Cash / Self-Pay",
    Arogyasree: "Arogyasree Scheme"
};

const DIABETES_CONTROL_ALIASES = {
    None: "None (Uncontrolled)",
    Diet: "Dietary Control Only",
    Oral: "Oral Hypoglycemics (OHA)",
    Insulin: "Insulin Therapy"
};

const DIALYSIS_ALIASES = {
    Yes: "Under Dialysis",
    No: "No Dialysis"
};

const VALID_GENDERS = ["Male", "Female", "Other", "Unknown"];
const VALID_YES_NO_UNKNOWN = ["Yes", "No", "Unknown"];
const VALID_INSURANCE = [
    "Direct Cash / Self-Pay",
    "Private Insurance",
    "Government Reimbursement",
    "Arogyasree Scheme",
    "Unknown"
];
const VALID_BLOOD_GROUPS = [
    "A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-", "Unknown"
];
const VALID_DIABETES_CONTROL = [
    "None (Uncontrolled)",
    "Dietary Control Only",
    "Oral Hypoglycemics (OHA)",
    "Insulin Therapy",
    "Unknown"
];
const VALID_DIALYSIS_STATUS = ["Under Dialysis", "No Dialysis", "Unknown"];
const VALID_HIGHER_EDUCATION = ["Primary", "Secondary", "Graduate", "Post Graduate", "None"];

function normalizeInsuranceMode(value) {
    if (value === undefined || value === null || String(value).trim() === '') return null;
    return INSURANCE_ALIASES[value] || value;
}

function normalizeDiabetesControlType(value, diabetes) {
    if (diabetes !== "Yes") return "Unknown";
    if (!value) return "Unknown";
    return DIABETES_CONTROL_ALIASES[value] || value;
}

function normalizeDialysisStatus(value, renalFailure) {
    if (renalFailure !== "Yes") return "Unknown";
    if (!value) return "Unknown";
    return DIALYSIS_ALIASES[value] || value;
}

function validateEnum(value, allowedValues, fieldName) {
    if (!allowedValues.includes(value)) {
        throw new Error(
            `Invalid value "${value}" for ${fieldName}. Allowed values: ${allowedValues.join(", ")}`
        );
    }
}

function normalizePatientInput(body = {}) {
    const patient_name = String(body.patient_name || "").trim().substring(0, 100);
    const date_of_birth = body.date_of_birth;
    const gender = body.gender || "Unknown";
    const blood_group = body.blood_group || "Unknown";
    const insurance_mode = normalizeInsuranceMode(body.insurance_mode);
    const phone_no = body.phone_no ? String(body.phone_no).trim() : null;
    if (phone_no) {
        const cleanPrimaryPhone = phone_no.replace(/\D/g, '');
        if (!/^\d{10}$/.test(cleanPrimaryPhone)) {
            throw new Error("Primary contact phone must be a valid 10-digit number.");
        }
    }
    const secondary_contact_phone = (body.secondary_contact_phone || body.secondaryContactPhone)
        ? String(body.secondary_contact_phone || body.secondaryContactPhone).trim()
        : null;

    if (secondary_contact_phone) {
        const cleanSecPhone = secondary_contact_phone.replace(/\D/g, '');
        if (!/^\d{10}$/.test(cleanSecPhone)) {
            throw new Error("Secondary contact phone must be a valid 10-digit number.");
        }
    }
    const email = body.email ? String(body.email).trim() : null;
    const hypertension = body.hypertension || "Unknown";
    const smoking = body.smoking || "Unknown";
    const diabetes = body.diabetes || "Unknown";
    const renal_failure = body.renal_failure || "Unknown";
    const diabetes_control_type = normalizeDiabetesControlType(
        body.diabetes_control_type,
        diabetes
    );
    const active_dialysis_status = normalizeDialysisStatus(
        body.active_dialysis_status,
        renal_failure
    );
    const house_flat_no = body.house_flat_no ? String(body.house_flat_no).trim().substring(0, 100) : null;
    const street_locality = body.street_locality ? String(body.street_locality).trim().substring(0, 255) : null;
    const village_town = body.village_town ? String(body.village_town).trim().substring(0, 150) : null;
    const mandal = body.mandal ? String(body.mandal).trim().substring(0, 100) : null;
    const district = body.district ? String(body.district).trim().substring(0, 100) : null;
    const state = body.state ? String(body.state).trim().substring(0, 100) : null;
    const pincode = body.pincode ? String(body.pincode).trim().substring(0, 10) : null;

    let address = body.address ? String(body.address).trim().substring(0, 500) : null;
    if (!address) {
        const addressParts = [house_flat_no, street_locality, village_town, mandal, district, state, pincode].filter(Boolean);
        if (addressParts.length > 0) {
            address = addressParts.join(', ').substring(0, 500);
        }
    }

    const higher_education = body.higher_education || "None";
    const occupation = body.occupation ? String(body.occupation).trim().substring(0, 255) : null;
    const mr_no = body.mr_no || body.mrNo ? String(body.mr_no || body.mrNo).trim().substring(0, 10) : null;
    const ip_no = body.ip_no || body.ipNo ? String(body.ip_no || body.ipNo).trim().substring(0, 10) : null;
    const uhid = body.uhid || body.uhi ? String(body.uhid || body.uhi).trim() : null;
    let abha_number = body.abha_number || body.abhaNumber || body.abha ? String(body.abha_number || body.abhaNumber || body.abha).trim() : null;
    const rawNationalIdType = body.national_id_type || body.nationalIdType || (body.aadhaar_number || body.aadhaarNumber ? 'Aadhaar' : (body.abha_number || body.abhaNumber ? 'ABHA' : null));
    const national_id_type = rawNationalIdType ? String(rawNationalIdType).trim() : null;
    const nationalIdTypeUpper = national_id_type ? national_id_type.toUpperCase() : null;
    let aadhaar_number = body.aadhaar_number || body.aadhaarNumber || body.aadhaar ? String(body.aadhaar_number || body.aadhaarNumber || body.aadhaar).trim() : null;
    let abha_address = body.abha_address || body.abhaAddress ? String(body.abha_address || body.abhaAddress).trim() : null;

    if (nationalIdTypeUpper === 'AADHAAR') {
        abha_number = null;
        abha_address = null;
        if (aadhaar_number) {
            const rawAadhaar = aadhaar_number.replace(/\s+/g, '');
            if (!/^\d{12}$/.test(rawAadhaar)) {
                throw new Error("Aadhaar Number must be a 12-digit numeric identification number.");
            }
        }
    } else if (nationalIdTypeUpper === 'ABHA') {
        aadhaar_number = null;
        if (abha_number) {
            const rawAbha = abha_number.replace(/[-]/g, '');
            if (!/^\d{14}$/.test(rawAbha)) {
                throw new Error("ABHA Number must be a 14-digit numeric identification number.");
            }
        }
        if (abha_address) {
            const parts = abha_address.split('@');
            if (parts.length !== 2 || !parts[0] || !parts[1]) {
                throw new Error("ABHA Address must be in the format 'username@consent_manager' (e.g. username@abdm).");
            }
            const username = parts[0];
            if (username.length < 8 || username.length > 18) {
                throw new Error("ABHA Address username must be between 8 and 18 characters.");
            }
            if (/^[._]|[._]$/.test(username)) {
                throw new Error("ABHA Address username cannot start or end with a dot (.) or underscore (_).");
            }
            const dotCount = (username.match(/\./g) || []).length;
            const underscoreCount = (username.match(/_/g) || []).length;
            if (dotCount > 1 || underscoreCount > 1) {
                throw new Error("ABHA Address username allows at most one dot (.) and/or one underscore (_).");
            }
            if (!/^[a-zA-Z0-9._]+$/.test(username)) {
                throw new Error("ABHA Address contains invalid characters.");
            }
        }
    }

    const rawPatientStatus = body.patient_status !== undefined && body.patient_status !== null && String(body.patient_status).trim() !== ''
        ? String(body.patient_status).trim().toUpperCase()
        : null;
    if (rawPatientStatus !== null) {
        validateEnum(rawPatientStatus, ["ACTIVE", "INACTIVE", "DECEASED", "MERGED"], "patient_status");
    }
    const patient_status = rawPatientStatus;
    const rawDod = body.date_of_death || body.dateOfDeath;
    const date_of_death = (patient_status === "DECEASED" && rawDod)
        ? rawDod
        : (patient_status !== null && patient_status !== "DECEASED" ? null : undefined);
    const merged_into_patient_id = body.merged_into_patient_id ? parseInt(body.merged_into_patient_id, 10) : null;

    if (!patient_name) {
        throw new Error("Patient name is required.");
    }

    if (!date_of_birth) {
        throw new Error("Date of birth is required.");
    }
    const dobParsed = new Date(date_of_birth);
    if (isNaN(dobParsed.getTime())) {
        throw new Error("Date of birth is invalid.");
    }
    const todayEnd = new Date();
    todayEnd.setHours(23, 59, 59, 999);
    if (dobParsed > todayEnd) {
        throw new Error("Date of birth cannot be in the future.");
    }

    if (patient_status === "DECEASED" && date_of_death) {
        const dodParsed = new Date(date_of_death);
        if (isNaN(dodParsed.getTime())) {
            throw new Error("Date of death is invalid.");
        }
        if (dodParsed > todayEnd) {
            throw new Error("Date of death cannot be in the future.");
        }
        if (dodParsed < dobParsed) {
            throw new Error("Date of death cannot be earlier than date of birth.");
        }
    }

    if (!mr_no) {
        throw new Error("MR Number (mr_no) is required.");
    }

    validateEnum(gender, VALID_GENDERS, "gender");
    validateEnum(blood_group, VALID_BLOOD_GROUPS, "blood_group");
    if (insurance_mode !== null && insurance_mode !== undefined) {
        validateEnum(insurance_mode, VALID_INSURANCE, "insurance_mode");
    }
    validateEnum(hypertension, VALID_YES_NO_UNKNOWN, "hypertension");
    validateEnum(smoking, VALID_YES_NO_UNKNOWN, "smoking");
    validateEnum(diabetes, VALID_YES_NO_UNKNOWN, "diabetes");
    validateEnum(renal_failure, VALID_YES_NO_UNKNOWN, "renal_failure");
    validateEnum(diabetes_control_type, VALID_DIABETES_CONTROL, "diabetes_control_type");
    validateEnum(active_dialysis_status, VALID_DIALYSIS_STATUS, "active_dialysis_status");
    validateEnum(higher_education, VALID_HIGHER_EDUCATION, "higher_education");

    return {
        mr_no,
        ip_no,
        patient_name,
        date_of_birth,
        gender,
        blood_group,
        insurance_mode,
        phone_no,
        secondary_contact_phone,
        email,
        hypertension,
        smoking,
        diabetes,
        diabetes_control_type,
        renal_failure,
        active_dialysis_status,
        address,
        house_flat_no,
        street_locality,
        village_town,
        mandal,
        district,
        state,
        pincode,
        higher_education,
        occupation,
        uhid,
        abha_number,
        national_id_type,
        aadhaar_number,
        abha_address,
        patient_status,
        date_of_death,
        merged_into_patient_id
    };
}

function mapDatabaseError(error) {
    if (!error || (!error.code && !error.number)) {
        return {
            status: 500,
            message: "An unexpected error occurred."
        };
    }

    const rawMsg = String(error.sqlMessage || error.message || "").toLowerCase();

    switch (error.number || error.code) {
        case 245:
        case 241:
            return {
                status: 400,
                message: "Invalid field value provided."
            };
        case 2601:
        case 2627: {
            let duplicateMsg = "A duplicate patient identifier already exists.";
            if (rawMsg.includes("uhid")) {
                duplicateMsg = "A patient with the same UHID already exists.";
            } else if (rawMsg.includes("abha")) {
                duplicateMsg = "A patient with the same ABHA ID/Number already exists.";
            } else if (rawMsg.includes("aadhaar")) {
                duplicateMsg = "A patient with the same Aadhaar Number already exists.";
            } else if (rawMsg.includes("mr_no") || rawMsg.includes("mr number")) {
                duplicateMsg = "A patient with the same MR Number already exists.";
            }
            return {
                status: 409,
                message: duplicateMsg
            };
        }
        case 515:
            return {
                status: 400,
                message: "A required field is missing."
            };
        case "ECONNREFUSED":
        case "ELOGIN":
        case "ESOCKET":
            return {
                status: 503,
                message: "Database connection failed. Please verify backend database settings."
            };
        default:
            return {
                status: 500,
                message: "Failed to process patient request."
            };
    }
}

module.exports = {
    normalizePatientInput,
    mapDatabaseError,
    VALID_HIGHER_EDUCATION
};
