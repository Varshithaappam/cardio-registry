const db = require('../config/db');

const patientFields = [
  'mr_no', 'ip_no', 'patient_name', 'date_of_birth', 'gender', 'blood_group',
  'insurance_mode', 'phone_no', 'secondary_contact_phone', 'email', 'hypertension', 'smoking', 'diabetes',
  'diabetes_control_type', 'renal_failure', 'active_dialysis_status', 'address',
  'house_flat_no', 'street_locality', 'village_town', 'mandal', 'district', 'state', 'pincode',
  'higher_education', 'occupation', 'uhid', 'abha_number',
  'national_id_type', 'aadhaar_number', 'abha_address',
  'patient_status', 'date_of_death', 'merged_into_patient_id'
];

async function createPatient(patientData) {
  const pool = await db.getPool();
  const request = pool.request();

  request.input('mr_no', db.sql.VarChar(10), patientData.mr_no || null);
  request.input('ip_no', db.sql.VarChar(10), patientData.ip_no || null);
  request.input('patient_name', db.sql.NVarChar(150), patientData.patient_name);
  request.input('date_of_birth', db.sql.Date, patientData.date_of_birth);
  request.input('gender', db.sql.NVarChar(6), patientData.gender || 'Unknown');
  request.input('blood_group', db.sql.NVarChar(7), patientData.blood_group || 'Unknown');
  request.input('insurance_mode', db.sql.NVarChar(24), patientData.insurance_mode || 'Unknown');
  request.input('phone_no', db.sql.VarChar(15), patientData.phone_no || null);
  request.input('secondary_contact_phone', db.sql.VarChar(20), patientData.secondary_contact_phone || null);
  request.input('email', db.sql.VarChar(100), patientData.email || null);
  request.input('hypertension', db.sql.NVarChar(7), patientData.hypertension || 'No');
  request.input('smoking', db.sql.NVarChar(7), patientData.smoking || 'No');
  request.input('diabetes', db.sql.NVarChar(7), patientData.diabetes || 'No');
  request.input('diabetes_control_type', db.sql.NVarChar(26), patientData.diabetes_control_type || 'Unknown');
  request.input('renal_failure', db.sql.NVarChar(7), patientData.renal_failure || 'No');
  request.input('active_dialysis_status', db.sql.NVarChar(14), patientData.active_dialysis_status || 'Unknown');
  request.input('address', db.sql.VarChar(500), patientData.address || null);
  request.input('house_flat_no', db.sql.NVarChar(100), patientData.house_flat_no || null);
  request.input('street_locality', db.sql.NVarChar(255), patientData.street_locality || null);
  request.input('village_town', db.sql.NVarChar(150), patientData.village_town || null);
  request.input('mandal', db.sql.NVarChar(100), patientData.mandal || null);
  request.input('district', db.sql.NVarChar(100), patientData.district || null);
  request.input('state', db.sql.NVarChar(100), patientData.state || null);
  request.input('pincode', db.sql.VarChar(10), patientData.pincode || null);
  request.input('higher_education', db.sql.NVarChar(13), patientData.higher_education || 'None');
  request.input('occupation', db.sql.VarChar(255), patientData.occupation || null);
  request.input('uhid', db.sql.VarChar(50), patientData.uhid || null);
  request.input('abha_number', db.sql.VarChar(50), patientData.abha_number || null);
  request.input('national_id_type', db.sql.VarChar(20), patientData.national_id_type || null);
  request.input('aadhaar_number', db.sql.VarChar(20), patientData.aadhaar_number || null);
  request.input('abha_address', db.sql.VarChar(100), patientData.abha_address || null);
  request.input('patient_status', db.sql.VarChar(20), patientData.patient_status || 'ACTIVE');
  request.input('date_of_death', db.sql.Date, patientData.date_of_death || null);
  request.input('merged_into_patient_id', db.sql.Int, patientData.merged_into_patient_id || null);
  request.output('NewPatientId', db.sql.Int);

  try {
    const res = await request.execute('dbo.usp_RegisterPatient');
    const regPatientId = res.output?.NewPatientId || res.recordset?.[0]?.reg_patient_id;

    return {
      recordset: [{ reg_patient_id: regPatientId }],
      rowsAffected: res.rowsAffected
    };
  } catch (spErr) {
    console.warn('⚠️ Stored procedure usp_RegisterPatient execution notice:', spErr.message);
    console.log('🔄 Executing fallback parameterized T-SQL insert for patient_demographics...');

    const directInsertQuery = `
      INSERT INTO dbo.patient_demographics (
        mr_no, ip_no, patient_name, date_of_birth, gender, blood_group,
        insurance_mode, phone_no, secondary_contact_phone, email, hypertension, smoking, diabetes,
        diabetes_control_type, renal_failure, active_dialysis_status, address,
        house_flat_no, street_locality, village_town, mandal, district, state, pincode,
        higher_education, occupation, uhid, abha_number,
        national_id_type, aadhaar_number, abha_address,
        patient_status, date_of_death, merged_into_patient_id,
        created_at, updated_at
      )
      VALUES (
        @mr_no, @ip_no, @patient_name, @date_of_birth, @gender, @blood_group,
        @insurance_mode, @phone_no, @secondary_contact_phone, @email, @hypertension, @smoking, @diabetes,
        @diabetes_control_type, @renal_failure, @active_dialysis_status, @address,
        @house_flat_no, @street_locality, @village_town, @mandal, @district, @state, @pincode,
        @higher_education, @occupation, @uhid, @abha_number,
        @national_id_type, @aadhaar_number, @abha_address,
        ISNULL(@patient_status, 'ACTIVE'), @date_of_death, @merged_into_patient_id,
        SYSDATETIME(), SYSDATETIME()
      );
      SELECT SCOPE_IDENTITY() AS reg_patient_id;
    `;

    const res = await request.query(directInsertQuery);
    const regPatientId = res.recordset?.[0]?.reg_patient_id;

    return {
      recordset: [{ reg_patient_id: regPatientId }],
      rowsAffected: res.rowsAffected
    };
  }
}

async function updatePatientNumbers(regPatientId, mr_no, ip_no) {
  return db.query(
    'UPDATE [patient_demographics] SET [mr_no] = @mr_no, [ip_no] = @ip_no WHERE [reg_patient_id] = @regPatientId;',
    { regPatientId, mr_no, ip_no }
  );
}

async function getHfFollowupColumns() {
  try {
    const res = await db.query(
      `SELECT LOWER(name) AS name FROM sys.columns WHERE object_id = OBJECT_ID('dbo.hf_followup_records');`
    );
    return new Set((res.recordset || []).map((r) => r.name));
  } catch {
    return new Set(['record_id', 'is_deceased', 'health_status', 'date_of_death']);
  }
}

function buildDeceasedFuApply(cols) {
  const pkCol = cols.has('followup_record_id') ? 'followup_record_id' : 'record_id';
  const deathPredicates = [`fu.date_of_death IS NOT NULL`, `LOWER(ISNULL(fu.health_status, '')) IN ('dead', 'deceased')`];
  if (cols.has('is_deceased')) deathPredicates.push(`fu.is_deceased IN ('Yes', '1')`);
  if (cols.has('event_death')) deathPredicates.push(`fu.event_death IN ('Yes', '1')`);
  return `
    OUTER APPLY (
      SELECT TOP 1
        1 AS is_deceased,
        'Heart Failure Follow-Up' AS deceased_registry,
        CONCAT('HF-FU-', fu.${pkCol}) AS deceased_record_id,
        fu.date_of_death
      FROM [hf_followup_records] fu WITH (NOLOCK)
      WHERE fu.reg_patient_id = p.reg_patient_id
        AND (${deathPredicates.join(' OR ')})
      ORDER BY fu.${pkCol} DESC
    ) deceased_fu
  `;
}

async function getAllPatients() {
  const fuCols = await getHfFollowupColumns();
  const deceasedFuApply = buildDeceasedFuApply(fuCols);
  const query = `
    SELECT 
      p.*,
      COALESCE(recent_hf.treating_cardiologist, recent_stemi.primary_consultant, recent_nstemi.primary_consultant) AS primary_consultant,
      COALESCE(deceased_hf.is_deceased, deceased_stemi.is_deceased, deceased_nstemi.is_deceased, deceased_fu.is_deceased, CASE WHEN p.patient_status = 'DECEASED' THEN 1 ELSE 0 END) AS is_deceased,
      COALESCE(deceased_hf.deceased_registry, deceased_stemi.deceased_registry, deceased_nstemi.deceased_registry, deceased_fu.deceased_registry, CASE WHEN p.patient_status = 'DECEASED' THEN 'Master Patient Record' ELSE NULL END) AS deceased_registry,
      COALESCE(deceased_hf.deceased_record_id, deceased_stemi.deceased_record_id, deceased_nstemi.deceased_record_id, deceased_fu.deceased_record_id, CASE WHEN p.patient_status = 'DECEASED' THEN CAST(p.reg_patient_id AS VARCHAR) ELSE NULL END) AS deceased_record_id,
      COALESCE(p.date_of_death, deceased_hf.date_of_death, deceased_stemi.date_of_death, deceased_nstemi.date_of_death, deceased_fu.date_of_death) AS computed_date_of_death,
      CASE 
        WHEN p.patient_status = 'DECEASED' OR deceased_hf.is_deceased = 1 OR deceased_stemi.is_deceased = 1 OR deceased_nstemi.is_deceased = 1 OR deceased_fu.is_deceased = 1 
        THEN 'DECEASED'
        ELSE COALESCE(p.patient_status, 'ACTIVE')
      END AS computed_patient_status
    FROM [patient_demographics] p
    OUTER APPLY (
      SELECT TOP 1 adm.treating_cardiologist
      FROM [hf_registry] r WITH (NOLOCK)
      INNER JOIN [hf_administrative] adm WITH (NOLOCK) ON r.hf_id = adm.hf_id
      WHERE r.reg_patient_id = p.reg_patient_id
        AND (r.is_deleted = 0 OR r.is_deleted IS NULL)
        AND (r.status IS NULL OR LOWER(r.status) <> 'draft')
        AND adm.treating_cardiologist IS NOT NULL
        AND LTRIM(RTRIM(adm.treating_cardiologist)) <> ''
      ORDER BY COALESCE(adm.assessment_date, adm.visit_date, r.created_at) DESC, r.hf_id DESC
    ) recent_hf
    OUTER APPLY (
      SELECT TOP 1 s.primary_consultant
      FROM [stemi_registry] s WITH (NOLOCK)
      WHERE s.reg_patient_id = p.reg_patient_id
        AND (s.is_deleted = 0 OR s.is_deleted IS NULL)
        AND (s.status IS NULL OR LOWER(CAST(s.status AS VARCHAR(20))) NOT IN ('1', 'draft'))
        AND s.primary_consultant IS NOT NULL
        AND LTRIM(RTRIM(s.primary_consultant)) <> ''
      ORDER BY COALESCE(s.discharge_date, s.admission_date, s.created_at) DESC, s.stemi_id DESC
    ) recent_stemi
    OUTER APPLY (
      SELECT TOP 1 ns.primary_consultant
      FROM [nstemi_registry] ns WITH (NOLOCK)
      WHERE ns.reg_patient_id = p.reg_patient_id
        AND (ns.is_deleted = 0 OR ns.is_deleted IS NULL)
        AND (ns.status IS NULL OR LOWER(CAST(ns.status AS VARCHAR(20))) NOT IN ('1', 'draft'))
        AND ns.primary_consultant IS NOT NULL
        AND LTRIM(RTRIM(ns.primary_consultant)) <> ''
      ORDER BY COALESCE(ns.discharge_date, ns.admission_date, ns.created_at) DESC, ns.nstemi_id DESC
    ) recent_nstemi
    OUTER APPLY (
      SELECT TOP 1 
        1 AS is_deceased,
        'Heart Failure Registry' AS deceased_registry,
        COALESCE(h.hf_registry_no, CONCAT('HF-', h.hf_id)) AS deceased_record_id,
        COALESCE(fa.death_date, h.created_at) AS date_of_death
      FROM [hf_registry] h WITH (NOLOCK)
      JOIN [hf_final_clinical_assessment] fa WITH (NOLOCK) ON fa.hf_id = h.hf_id
      WHERE h.reg_patient_id = p.reg_patient_id AND (h.is_deleted = 0 OR h.is_deleted IS NULL)
        AND (h.status IS NULL OR LOWER(h.status) <> 'draft')
        AND (fa.death_hospital IN ('Yes','1') OR fa.death_home IN ('Yes','1') OR fa.mace_death IN ('Yes','1') OR fa.death_date IS NOT NULL)
      ORDER BY h.hf_id DESC
    ) deceased_hf
    OUTER APPLY (
      SELECT TOP 1 
        1 AS is_deceased,
        'STEMI Registry' AS deceased_registry,
        COALESCE(s.acs_no, CONCAT('STEMI-', s.stemi_id)) AS deceased_record_id,
        COALESCE(o.death_date, s.admission_date) AS date_of_death
      FROM [stemi_registry] s WITH (NOLOCK)
      JOIN [stemi_outcomes] o WITH (NOLOCK) ON o.stemi_id = s.stemi_id
      WHERE s.reg_patient_id = p.reg_patient_id AND (s.is_deleted = 0 OR s.is_deleted IS NULL)
        AND (s.status IS NULL OR LOWER(CAST(s.status AS VARCHAR(20))) NOT IN ('1', 'draft'))
        AND o.death IN ('Yes','1')
      ORDER BY s.stemi_id DESC
    ) deceased_stemi
    OUTER APPLY (
      SELECT TOP 1 
        1 AS is_deceased,
        'NSTEMI Registry' AS deceased_registry,
        COALESCE(ns.acs_no, CONCAT('NSTEMI-', ns.nstemi_id)) AS deceased_record_id,
        COALESCE(o.death_date, ns.admission_date) AS date_of_death
      FROM [nstemi_registry] ns WITH (NOLOCK)
      JOIN [nstemi_outcomes] o WITH (NOLOCK) ON o.nstemi_id = ns.nstemi_id
      WHERE ns.reg_patient_id = p.reg_patient_id AND (ns.is_deleted = 0 OR ns.is_deleted IS NULL)
        AND (ns.status IS NULL OR LOWER(CAST(ns.status AS VARCHAR(20))) NOT IN ('1', 'draft'))
        AND o.death IN ('Yes','1')
      ORDER BY ns.nstemi_id DESC
    ) deceased_nstemi
    ${deceasedFuApply}
    ORDER BY p.[reg_patient_id] DESC;
  `;
  const result = await db.query(query);
  return result.recordset;
}

async function getPatientById(regPatientId) {
  const fuCols = await getHfFollowupColumns();
  const deceasedFuApply = buildDeceasedFuApply(fuCols);
  const query = `
    SELECT 
      p.*,
      COALESCE(recent_hf.treating_cardiologist, recent_stemi.primary_consultant, recent_nstemi.primary_consultant) AS primary_consultant,
      COALESCE(deceased_hf.is_deceased, deceased_stemi.is_deceased, deceased_nstemi.is_deceased, deceased_fu.is_deceased, CASE WHEN p.patient_status = 'DECEASED' THEN 1 ELSE 0 END) AS is_deceased,
      COALESCE(deceased_hf.deceased_registry, deceased_stemi.deceased_registry, deceased_nstemi.deceased_registry, deceased_fu.deceased_registry, CASE WHEN p.patient_status = 'DECEASED' THEN 'Master Patient Record' ELSE NULL END) AS deceased_registry,
      COALESCE(deceased_hf.deceased_record_id, deceased_stemi.deceased_record_id, deceased_nstemi.deceased_record_id, deceased_fu.deceased_record_id, CASE WHEN p.patient_status = 'DECEASED' THEN CAST(p.reg_patient_id AS VARCHAR) ELSE NULL END) AS deceased_record_id,
      COALESCE(p.date_of_death, deceased_hf.date_of_death, deceased_stemi.date_of_death, deceased_nstemi.date_of_death, deceased_fu.date_of_death) AS computed_date_of_death,
      CASE 
        WHEN p.patient_status = 'DECEASED' OR deceased_hf.is_deceased = 1 OR deceased_stemi.is_deceased = 1 OR deceased_nstemi.is_deceased = 1 OR deceased_fu.is_deceased = 1 
        THEN 'DECEASED'
        ELSE COALESCE(p.patient_status, 'ACTIVE')
      END AS computed_patient_status
    FROM [patient_demographics] p
    OUTER APPLY (
      SELECT TOP 1 adm.treating_cardiologist
      FROM [hf_registry] r WITH (NOLOCK)
      INNER JOIN [hf_administrative] adm WITH (NOLOCK) ON r.hf_id = adm.hf_id
      WHERE r.reg_patient_id = p.reg_patient_id
        AND (r.is_deleted = 0 OR r.is_deleted IS NULL)
        AND (r.status IS NULL OR LOWER(r.status) <> 'draft')
        AND adm.treating_cardiologist IS NOT NULL
        AND LTRIM(RTRIM(adm.treating_cardiologist)) <> ''
      ORDER BY COALESCE(adm.assessment_date, adm.visit_date, r.created_at) DESC, r.hf_id DESC
    ) recent_hf
    OUTER APPLY (
      SELECT TOP 1 s.primary_consultant
      FROM [stemi_registry] s WITH (NOLOCK)
      WHERE s.reg_patient_id = p.reg_patient_id
        AND (s.is_deleted = 0 OR s.is_deleted IS NULL)
        AND (s.status IS NULL OR LOWER(CAST(s.status AS VARCHAR(20))) NOT IN ('1', 'draft'))
        AND s.primary_consultant IS NOT NULL
        AND LTRIM(RTRIM(s.primary_consultant)) <> ''
      ORDER BY COALESCE(s.discharge_date, s.admission_date, s.created_at) DESC, s.stemi_id DESC
    ) recent_stemi
    OUTER APPLY (
      SELECT TOP 1 ns.primary_consultant
      FROM [nstemi_registry] ns WITH (NOLOCK)
      WHERE ns.reg_patient_id = p.reg_patient_id
        AND (ns.is_deleted = 0 OR ns.is_deleted IS NULL)
        AND (ns.status IS NULL OR LOWER(CAST(ns.status AS VARCHAR(20))) NOT IN ('1', 'draft'))
        AND ns.primary_consultant IS NOT NULL
        AND LTRIM(RTRIM(ns.primary_consultant)) <> ''
      ORDER BY COALESCE(ns.discharge_date, ns.admission_date, ns.created_at) DESC, ns.nstemi_id DESC
    ) recent_nstemi
    OUTER APPLY (
      SELECT TOP 1 
        1 AS is_deceased,
        'Heart Failure Registry' AS deceased_registry,
        COALESCE(h.hf_registry_no, CONCAT('HF-', h.hf_id)) AS deceased_record_id,
        COALESCE(fa.death_date, h.created_at) AS date_of_death
      FROM [hf_registry] h WITH (NOLOCK)
      JOIN [hf_final_clinical_assessment] fa WITH (NOLOCK) ON fa.hf_id = h.hf_id
      WHERE h.reg_patient_id = p.reg_patient_id AND (h.is_deleted = 0 OR h.is_deleted IS NULL)
        AND (h.status IS NULL OR LOWER(h.status) <> 'draft')
        AND (fa.death_hospital IN ('Yes','1') OR fa.death_home IN ('Yes','1') OR fa.mace_death IN ('Yes','1') OR fa.death_date IS NOT NULL)
      ORDER BY h.hf_id DESC
    ) deceased_hf
    OUTER APPLY (
      SELECT TOP 1 
        1 AS is_deceased,
        'STEMI Registry' AS deceased_registry,
        COALESCE(s.acs_no, CONCAT('STEMI-', s.stemi_id)) AS deceased_record_id,
        COALESCE(o.death_date, s.admission_date) AS date_of_death
      FROM [stemi_registry] s WITH (NOLOCK)
      JOIN [stemi_outcomes] o WITH (NOLOCK) ON o.stemi_id = s.stemi_id
      WHERE s.reg_patient_id = p.reg_patient_id AND (s.is_deleted = 0 OR s.is_deleted IS NULL)
        AND (s.status IS NULL OR LOWER(CAST(s.status AS VARCHAR(20))) NOT IN ('1', 'draft'))
        AND o.death IN ('Yes','1')
      ORDER BY s.stemi_id DESC
    ) deceased_stemi
    OUTER APPLY (
      SELECT TOP 1 
        1 AS is_deceased,
        'NSTEMI Registry' AS deceased_registry,
        COALESCE(ns.acs_no, CONCAT('NSTEMI-', ns.nstemi_id)) AS deceased_record_id,
        COALESCE(o.death_date, ns.admission_date) AS date_of_death
      FROM [nstemi_registry] ns WITH (NOLOCK)
      JOIN [nstemi_outcomes] o WITH (NOLOCK) ON o.nstemi_id = ns.nstemi_id
      WHERE ns.reg_patient_id = p.reg_patient_id AND (ns.is_deleted = 0 OR ns.is_deleted IS NULL)
        AND (ns.status IS NULL OR LOWER(CAST(ns.status AS VARCHAR(20))) NOT IN ('1', 'draft'))
        AND o.death IN ('Yes','1')
      ORDER BY ns.nstemi_id DESC
    ) deceased_nstemi
    ${deceasedFuApply}
    WHERE p.[reg_patient_id] = @regPatientId;
  `;
  const result = await db.query(query, { regPatientId });
  return result.recordset[0];
}

async function updatePatient(regPatientId, patientData) {
  const pool = await db.getPool();
  const request = pool.request();

  request.input('regPatientId', db.sql.Int, regPatientId);
  request.input('mr_no', db.sql.VarChar(10), patientData.mr_no || null);
  request.input('ip_no', db.sql.VarChar(10), patientData.ip_no || null);
  request.input('patient_name', db.sql.NVarChar(150), patientData.patient_name);
  request.input('date_of_birth', db.sql.Date, patientData.date_of_birth);
  request.input('gender', db.sql.NVarChar(6), patientData.gender || 'Unknown');
  request.input('blood_group', db.sql.NVarChar(7), patientData.blood_group || 'Unknown');
  request.input('insurance_mode', db.sql.NVarChar(24), patientData.insurance_mode || null);
  request.input('phone_no', db.sql.VarChar(15), patientData.phone_no || null);
  request.input('secondary_contact_phone', db.sql.VarChar(20), patientData.secondary_contact_phone || null);
  request.input('email', db.sql.VarChar(100), patientData.email || null);
  request.input('hypertension', db.sql.NVarChar(7), patientData.hypertension || 'No');
  request.input('smoking', db.sql.NVarChar(7), patientData.smoking || 'No');
  request.input('diabetes', db.sql.NVarChar(7), patientData.diabetes || 'No');
  request.input('diabetes_control_type', db.sql.NVarChar(26), patientData.diabetes_control_type || 'Unknown');
  request.input('renal_failure', db.sql.NVarChar(7), patientData.renal_failure || 'No');
  request.input('active_dialysis_status', db.sql.NVarChar(14), patientData.active_dialysis_status || 'Unknown');
  request.input('address', db.sql.VarChar(500), patientData.address || null);
  request.input('house_flat_no', db.sql.NVarChar(100), patientData.house_flat_no || null);
  request.input('street_locality', db.sql.NVarChar(255), patientData.street_locality || null);
  request.input('village_town', db.sql.NVarChar(150), patientData.village_town || null);
  request.input('mandal', db.sql.NVarChar(100), patientData.mandal || null);
  request.input('district', db.sql.NVarChar(100), patientData.district || null);
  request.input('state', db.sql.NVarChar(100), patientData.state || null);
  request.input('pincode', db.sql.VarChar(10), patientData.pincode || null);
  request.input('higher_education', db.sql.NVarChar(13), patientData.higher_education || 'None');
  request.input('occupation', db.sql.VarChar(255), patientData.occupation || null);
  request.input('uhid', db.sql.VarChar(50), patientData.uhid || null);
  request.input('abha_number', db.sql.VarChar(50), patientData.abha_number || null);
  request.input('national_id_type', db.sql.VarChar(20), patientData.national_id_type || null);
  request.input('aadhaar_number', db.sql.VarChar(20), patientData.aadhaar_number || null);
  request.input('abha_address', db.sql.VarChar(100), patientData.abha_address || null);
  request.input('patient_status', db.sql.VarChar(20), patientData.patient_status || null);
  request.input('date_of_death', db.sql.Date, patientData.date_of_death || null);
  request.input('merged_into_patient_id', db.sql.Int, patientData.merged_into_patient_id || null);

  return request.query(`
    UPDATE [patient_demographics]
    SET [mr_no] = COALESCE(@mr_no, [mr_no]),
        [ip_no] = COALESCE(@ip_no, [ip_no]),
        [patient_name] = @patient_name,
        [date_of_birth] = @date_of_birth,
        [gender] = @gender,
        [blood_group] = @blood_group,
        [insurance_mode] = COALESCE(NULLIF(@insurance_mode, ''), [insurance_mode]),
        [phone_no] = @phone_no,
        [secondary_contact_phone] = @secondary_contact_phone,
        [email] = @email,
        [hypertension] = @hypertension,
        [smoking] = @smoking,
        [diabetes] = @diabetes,
        [diabetes_control_type] = @diabetes_control_type,
        [renal_failure] = @renal_failure,
        [active_dialysis_status] = @active_dialysis_status,
        [address] = @address,
        [house_flat_no] = @house_flat_no,
        [street_locality] = @street_locality,
        [village_town] = @village_town,
        [mandal] = @mandal,
        [district] = @district,
        [state] = @state,
        [pincode] = @pincode,
        [higher_education] = @higher_education,
        [occupation] = @occupation,
        [uhid] = @uhid,
        [abha_number] = @abha_number,
        [national_id_type] = @national_id_type,
        [aadhaar_number] = @aadhaar_number,
        [abha_address] = @abha_address,
        [patient_status] = COALESCE(@patient_status, [patient_status]),
        [date_of_death] = COALESCE(@date_of_death, [date_of_death]),
        [merged_into_patient_id] = COALESCE(@merged_into_patient_id, [merged_into_patient_id]),
        [updated_at] = GETDATE()
    WHERE [reg_patient_id] = @regPatientId;
  `);
}

async function deletePatient(regPatientId) {
  return db.query('DELETE FROM [patient_demographics] WHERE [reg_patient_id] = @regPatientId;', { regPatientId });
}

async function getPatientCounts(regPatientId) {
  const result = await db.query(`
    SELECT
      (SELECT COUNT(*) FROM [hf_registry] WHERE [reg_patient_id] = @regPatientId AND ([is_deleted] = 0 OR [is_deleted] IS NULL)) AS hfCount,
      (SELECT COUNT(*) FROM [stemi_registry] WHERE [reg_patient_id] = @regPatientId AND ([is_deleted] = 0 OR [is_deleted] IS NULL) AND ([status] IS NULL OR [status] != 1)) AS stemiCount,
      (SELECT COUNT(*) FROM [nstemi_registry] WHERE [reg_patient_id] = @regPatientId AND ([is_deleted] = 0 OR [is_deleted] IS NULL) AND ([status] IS NULL OR [status] != 1)) AS nstemiCount,
      (SELECT COUNT(*) FROM [cabg_registry] WHERE [reg_patient_id] = @regPatientId) AS cabgCount;
  `, { regPatientId });
  return result.recordset[0];
}

async function getAllPatientCounts() {
  const result = await db.query(`
    SELECT 
      pd.[reg_patient_id] AS patientId,
      (SELECT COUNT(1) FROM [hf_registry] WITH (NOLOCK) WHERE [reg_patient_id] = pd.[reg_patient_id] AND ([is_deleted] = 0 OR [is_deleted] IS NULL)) AS hfCount,
      (SELECT COUNT(1) FROM [stemi_registry] WITH (NOLOCK) WHERE [reg_patient_id] = pd.[reg_patient_id] AND ([is_deleted] = 0 OR [is_deleted] IS NULL) AND ([status] IS NULL OR [status] != 1)) AS stemiCount,
      (SELECT COUNT(1) FROM [nstemi_registry] WITH (NOLOCK) WHERE [reg_patient_id] = pd.[reg_patient_id] AND ([is_deleted] = 0 OR [is_deleted] IS NULL) AND ([status] IS NULL OR [status] != 1)) AS nstemiCount,
      (SELECT COUNT(1) FROM [cabg_registry] WITH (NOLOCK) WHERE [reg_patient_id] = pd.[reg_patient_id]) AS cabgCount
    FROM [patient_demographics] pd WITH (NOLOCK);
  `);

  const countsMap = {};
  (result.recordset || []).forEach(row => {
    countsMap[row.patientId] = {
      hfCount: row.hfCount || 0,
      stemiCount: row.stemiCount || 0,
      nstemiCount: row.nstemiCount || 0,
      cabgCount: row.cabgCount || 0
    };
  });
  return countsMap;
}

module.exports = {
  createPatient,
  updatePatientNumbers,
  getAllPatients,
  getPatientById,
  updatePatient,
  deletePatient,
  getPatientCounts,
  getAllPatientCounts
};
