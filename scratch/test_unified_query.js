const db = require('../backend/config/db');

async function testQuery() {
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
        AND adm.treating_cardiologist IS NOT NULL
        AND LTRIM(RTRIM(adm.treating_cardiologist)) <> ''
      ORDER BY COALESCE(adm.assessment_date, adm.visit_date, r.created_at) DESC, r.hf_id DESC
    ) recent_hf
    OUTER APPLY (
      SELECT TOP 1 s.primary_consultant
      FROM [stemi_registry] s WITH (NOLOCK)
      WHERE s.reg_patient_id = p.reg_patient_id
        AND s.primary_consultant IS NOT NULL
        AND LTRIM(RTRIM(s.primary_consultant)) <> ''
      ORDER BY COALESCE(s.discharge_date, s.admission_date, s.created_at) DESC, s.stemi_id DESC
    ) recent_stemi
    OUTER APPLY (
      SELECT TOP 1 ns.primary_consultant
      FROM [nstemi_registry] ns WITH (NOLOCK)
      WHERE ns.reg_patient_id = p.reg_patient_id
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
        AND (fa.death_hospital IN ('Yes','1') OR fa.death_home IN ('Yes','1') OR fa.mace_death IN ('Yes','1') OR fa.death_date IS NOT NULL)
      ORDER BY h.hf_id DESC
    ) deceased_hf
    OUTER APPLY (
      SELECT TOP 1 
        1 AS is_deceased,
        'STEMI Registry' AS deceased_registry,
        COALESCE(s.acs_no, CONCAT('STEMI-', s.stemi_id)) AS deceased_record_id,
        s.admission_date AS date_of_death
      FROM [stemi_registry] s WITH (NOLOCK)
      JOIN [stemi_outcomes] o WITH (NOLOCK) ON o.stemi_id = s.stemi_id
      WHERE s.reg_patient_id = p.reg_patient_id AND (s.is_deleted = 0 OR s.is_deleted IS NULL)
        AND o.death IN ('Yes','1')
      ORDER BY s.stemi_id DESC
    ) deceased_stemi
    OUTER APPLY (
      SELECT TOP 1 
        1 AS is_deceased,
        'NSTEMI Registry' AS deceased_registry,
        COALESCE(ns.acs_no, CONCAT('NSTEMI-', ns.nstemi_id)) AS deceased_record_id,
        ns.admission_date AS date_of_death
      FROM [nstemi_registry] ns WITH (NOLOCK)
      JOIN [nstemi_outcomes] o WITH (NOLOCK) ON o.nstemi_id = ns.nstemi_id
      WHERE ns.reg_patient_id = p.reg_patient_id AND (ns.is_deleted = 0 OR ns.is_deleted IS NULL)
        AND o.death IN ('Yes','1')
      ORDER BY ns.nstemi_id DESC
    ) deceased_nstemi
    OUTER APPLY (
      SELECT TOP 1
        1 AS is_deceased,
        'Heart Failure Follow-Up' AS deceased_registry,
        CONCAT('HF-FU-', fu.followup_record_id) AS deceased_record_id,
        fu.date_of_death
      FROM [hf_followup_records] fu WITH (NOLOCK)
      WHERE fu.reg_patient_id = p.reg_patient_id
        AND (fu.event_death IN ('Yes','1') OR fu.health_status = 'Deceased' OR fu.date_of_death IS NOT NULL)
      ORDER BY fu.followup_record_id DESC
    ) deceased_fu
    ORDER BY p.[reg_patient_id] DESC;
  `;

  const result = await db.query(query);
  const deceasedRows = result.recordset.filter(r => r.is_deceased === 1);
  console.log('Total patients fetched:', result.recordset.length);
  console.log('Deceased patients found (' + deceasedRows.length + '):');
  deceasedRows.forEach(r => {
    console.log(`- Patient #${r.reg_patient_id} (${r.patient_name}): status=${r.computed_patient_status}, source=${r.deceased_registry}, record=${r.deceased_record_id}, date=${r.computed_date_of_death}`);
  });
  process.exit(0);
}

testQuery().catch(err => {
  console.error(err);
  process.exit(1);
});
