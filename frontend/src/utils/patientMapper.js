const emptyArray = () => [];

const DIABETES_CONTROL_TO_UI = {
  "None (Uncontrolled)": "None",
  "Dietary Control Only": "Diet",
  "Oral Hypoglycemics (OHA)": "Oral",
  "Insulin Therapy": "Insulin",
  Unknown: "Unknown"
};

const DIABETES_CONTROL_TO_DB = {
  None: "None (Uncontrolled)",
  Diet: "Dietary Control Only",
  Oral: "Oral Hypoglycemics (OHA)",
  Insulin: "Insulin Therapy",
  Unknown: "Unknown"
};

const DIALYSIS_TO_UI = {
  "Under Dialysis": "Yes",
  "No Dialysis": "No",
  Unknown: "No"
};

const DIALYSIS_TO_DB = {
  Yes: "Under Dialysis",
  No: "No Dialysis",
  Unknown: "Unknown"
};

export function mapDiabetesControlToDb(value) {
  return DIABETES_CONTROL_TO_DB[value] || value || null;
}

export function mapDiabetesControlToUi(value) {
  return DIABETES_CONTROL_TO_UI[value] || value || "";
}

export function mapDialysisStatusToDb(value) {
  return DIALYSIS_TO_DB[value] || value || null;
}

export function mapDialysisStatusToUi(value) {
  return DIALYSIS_TO_UI[value] || value || "";
}

export function buildPatientPayload({
  name,
  dob,
  gender,
  mrNo,
  ipNo,
  bloodGroup,
  insuranceMode,
  phone,
  secondaryContactPhone,
  secondary_contact_phone,
  email,
  hypertension,
  smoking,
  diabetes,
  diabetesControl,
  renalFailure,
  dialysisStatus,
  address,
  houseFlatNo,
  streetLocality,
  villageTown,
  mandal,
  district,
  state,
  pincode,
  higherEducation,
  occupation,
  uhid,
  abhaNumber,
  nationalIdType,
  national_id_type,
  aadhaarNumber,
  aadhaar_number,
  abhaAddress,
  abha_address,
  patientStatus,
  patient_status,
  dateOfDeath,
  date_of_death
}) {
  const parts = [
    houseFlatNo,
    streetLocality,
    villageTown,
    mandal,
    district,
    state,
    pincode
  ].filter(Boolean);
  const combinedAddress = address || (parts.length > 0 ? parts.join(', ') : null);
  const statusRaw = patientStatus || patient_status;
  const status = statusRaw ? String(statusRaw).trim().toUpperCase() : undefined;
  const idType = nationalIdType || national_id_type || null;
  const aadhaar = aadhaarNumber || aadhaar_number || null;
  const abhaAddr = abhaAddress || abha_address || null;

  return {
    mr_no: mrNo ? String(mrNo).trim() : null,
    ip_no: ipNo ? String(ipNo).trim() : null,
    patient_name: name,
    date_of_birth: dob,
    gender,
    blood_group: bloodGroup,
    ...(insuranceMode !== undefined ? { insurance_mode: insuranceMode || "Unknown" } : {}),
    phone_no: phone,
    secondary_contact_phone: secondaryContactPhone ? String(secondaryContactPhone).trim() : (secondary_contact_phone ? String(secondary_contact_phone).trim() : null),
    email,
    hypertension: hypertension || null,
    smoking: smoking || null,
    diabetes: diabetes || null,
    diabetes_control_type: diabetes === "Yes" ? mapDiabetesControlToDb(diabetesControl) : null,
    renal_failure: renalFailure || null,
    active_dialysis_status: renalFailure === "Yes" ? mapDialysisStatusToDb(dialysisStatus) : (renalFailure === "No" ? "No Dialysis" : null),
    address: combinedAddress ? String(combinedAddress).trim() : null,
    house_flat_no: houseFlatNo ? String(houseFlatNo).trim() : null,
    street_locality: streetLocality ? String(streetLocality).trim() : null,
    village_town: villageTown ? String(villageTown).trim() : null,
    mandal: mandal ? String(mandal).trim() : null,
    district: district ? String(district).trim() : null,
    state: state ? String(state).trim() : null,
    pincode: pincode ? String(pincode).trim() : null,
    higher_education: higherEducation || "None",
    occupation: occupation ? String(occupation).trim() : null,
    uhid: uhid ? String(uhid).trim() : null,
    abha_number: abhaNumber ? String(abhaNumber).trim() : null,
    national_id_type: idType,
    aadhaar_number: aadhaar ? String(aadhaar).trim() : null,
    abha_address: abhaAddr ? String(abhaAddr).trim() : null,
    ...(status !== undefined ? {
      patient_status: status,
      date_of_death: status === 'DECEASED' ? (dateOfDeath || date_of_death || null) : null
    } : {})
  };
}

const normalizeRecord = (dbPatient) => {
  const patient = dbPatient?.patient || dbPatient || {};
  const { age: _age, ...patientWithoutAge } = patient;
  const { age: _dbAge, ...dbPatientWithoutAge } = dbPatient || {};

  const patientName = patient.patient_name || patient.name || "";
  const regPatientId = patient.reg_patient_id || patient.id || patient.regPatientId || "";
  const dob = patient.date_of_birth || patient.dob || "";
  const bloodGroup = patient.blood_group || patient.bloodGroup || "Unknown";
  const insuranceMode = patient.insurance_mode || patient.insuranceMode || "Unknown";
  const phone = patient.phone_no || patient.phone || "";
  const secondaryContactPhone = patient.secondary_contact_phone || patient.secondaryContactPhone || dbPatient?.secondary_contact_phone || "";
  const email = patient.email || "";
  const gender = patient.gender || "Unknown";
  const hypertension = patient.hypertension ?? patient.comorbidities?.hypertension ?? "";
  const smoking = patient.smoking ?? patient.comorbidities?.smoking ?? "";
  const diabetes = patient.diabetes ?? patient.comorbidities?.diabetes ?? "";
  const renalFailure = patient.renal_failure ?? patient.comorbidities?.renalFailure ?? "";
  const diabetesControl = mapDiabetesControlToUi(
    patient.diabetes_control_type || patient.diabetesControl || patient.comorbidities?.diabetesControl
  );
  const dialysisStatus = mapDialysisStatusToUi(
    patient.active_dialysis_status || patient.dialysisStatus || patient.comorbidities?.dialysisStatus
  );
  const address = patient.address || "";
  const houseFlatNo = patient.house_flat_no || patient.houseFlatNo || "";
  const streetLocality = patient.street_locality || patient.streetLocality || "";
  const villageTown = patient.village_town || patient.villageTown || "";
  const mandal = patient.mandal || "";
  const district = patient.district || "";
  const state = patient.state || "";
  const pincode = patient.pincode || "";
  const higherEducation = patient.higher_education || patient.higherEducation || "None";
  const occupation = patient.occupation || "";
  const mrNo = patient.mr_no || patient.mrNo || "";
  const ipNo = patient.ip_no || patient.ipNo || "";
  const uhid = patient.uhid || patient.uhi || "";
  const abhaNumber = patient.abha_number || patient.abhaNumber || "";
  const nationalIdType = patient.national_id_type || patient.nationalIdType || (patient.aadhaar_number || patient.aadhaarNumber ? 'Aadhaar' : (abhaNumber ? 'ABHA' : ''));
  const aadhaarNumber = patient.aadhaar_number || patient.aadhaarNumber || "";
  const abhaAddress = patient.abha_address || patient.abhaAddress || "";
  const createdAt = patient.created_at || patient.createdAt || new Date().toISOString();
  const updatedAt = patient.updated_at || patient.updatedAt || createdAt;
  const primaryConsultant = patient.primary_consultant || dbPatient?.primary_consultant || patient.primaryConsultant || dbPatient?.primaryConsultant || patient.treating_cardiologist || patient.treatingCardiologist || "";

  return {
    ...dbPatientWithoutAge,
    patient: {
      ...patientWithoutAge,
      id: String(regPatientId),
      name: patientName,
      dob,
      gender,
      mrNo,
      ipNo,
      phone,
      secondaryContactPhone,
      secondary_contact_phone: secondaryContactPhone,
      email,
      bloodGroup,
      insuranceMode,
      address,
      houseFlatNo,
      house_flat_no: houseFlatNo,
      streetLocality,
      street_locality: streetLocality,
      villageTown,
      village_town: villageTown,
      mandal,
      district,
      state,
      pincode,
      higherEducation,
      occupation,
      uhid,
      uhi: uhid,
      abhaNumber,
      abha_number: abhaNumber,
      nationalIdType,
      national_id_type: nationalIdType,
      aadhaarNumber,
      aadhaar_number: aadhaarNumber,
      abhaAddress,
      abha_address: abhaAddress,
      is_deceased: Boolean(patient.is_deceased === 1 || patient.is_deceased === true || (patient.computed_patient_status || patient.patient_status) === 'DECEASED'),
      deceased_registry: patient.deceased_registry || null,
      deceased_record_id: patient.deceased_record_id || null,
      patient_status: (patient.computed_patient_status || ((patient.is_deceased === 1 || patient.is_deceased === true) ? 'DECEASED' : (patient.patient_status || patient.status || 'ACTIVE'))).toUpperCase(),
      status: (patient.computed_patient_status || ((patient.is_deceased === 1 || patient.is_deceased === true) ? 'DECEASED' : (patient.patient_status || patient.status || 'ACTIVE'))).toUpperCase(),
      date_of_death: patient.computed_date_of_death || patient.date_of_death || patient.dateOfDeath || null,
      dateOfDeath: patient.computed_date_of_death || patient.date_of_death || patient.dateOfDeath || null,
      primaryConsultant: primaryConsultant || null,
      primary_consultant: primaryConsultant || null,
      createdAt,
      updatedAt,
      hypertension,
      smoking,
      diabetes,
      renalFailure,
      diabetesControl,
      dialysisStatus
    },
    comorbidities: {
      ...patientWithoutAge,
      ...patient.comorbidities,
      hypertension,
      diabetes,
      diabetesControl,
      smoking,
      renalFailure,
      dialysisStatus
    },
    hospitalizations: Array.isArray(dbPatient?.hospitalizations) ? dbPatient.hospitalizations : emptyArray(),
    hfAssessments: Array.isArray(dbPatient?.hfAssessments) ? dbPatient.hfAssessments : emptyArray(),
    acsEvents: Array.isArray(dbPatient?.acsEvents) ? dbPatient.acsEvents : emptyArray(),
    cabgProcedures: Array.isArray(dbPatient?.cabgProcedures) ? dbPatient.cabgProcedures : emptyArray(),
    followUps: Array.isArray(dbPatient?.followUps) ? dbPatient.followUps : emptyArray(),
    labResults: Array.isArray(dbPatient?.labResults) ? dbPatient.labResults : emptyArray(),
    investigations: Array.isArray(dbPatient?.investigations) ? dbPatient.investigations : emptyArray(),
    medications: Array.isArray(dbPatient?.medications) ? dbPatient.medications : emptyArray(),
    auditTrail: Array.isArray(dbPatient?.auditTrail) ? dbPatient.auditTrail : emptyArray()
  };
};

export const mapPatientRecord = (dbPatient) => normalizeRecord(dbPatient);

export const mapPatientRecords = (rows = []) => rows.map(mapPatientRecord);
