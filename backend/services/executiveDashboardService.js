const { getPool, sql } = require('../config/db');

const METRICS_CACHE_TTL_MS = 30 * 1000;
let cachedMetrics = null;
let cachedMetricsAt = 0;
let metricsInFlightPromise = null;

/**
 * Executive Dashboard Analytics Service
 * Executes direct database queries to fetch 100% verified live metrics and graph datasets
 * across all clinical registries (Heart Failure, STEMI, NSTEMI) from database tables.
 * Coalesces concurrent requests and caches briefly (30s) so dashboard & AI endpoints don't stampede SQL Server.
 */
async function getExecutiveMetrics({ forceRefresh = false } = {}) {
  const isFresh = cachedMetrics && (Date.now() - cachedMetricsAt < METRICS_CACHE_TTL_MS);
  if (!forceRefresh && isFresh) {
    return cachedMetrics;
  }

  if (metricsInFlightPromise) {
    return metricsInFlightPromise;
  }

  metricsInFlightPromise = computeExecutiveMetricsFromDb()
    .then((res) => {
      cachedMetrics = res;
      cachedMetricsAt = Date.now();
      return res;
    })
    .finally(() => {
      metricsInFlightPromise = null;
    });

  return metricsInFlightPromise;
}

async function computeExecutiveMetricsFromDb() {
  const pool = await getPool();

  const statusColsRes = await pool.request().query(`
    SELECT OBJECT_NAME(object_id) AS tbl
    FROM sys.columns
    WHERE name = 'status'
      AND object_id IN (OBJECT_ID('dbo.hf_registry'), OBJECT_ID('dbo.stemi_registry'), OBJECT_ID('dbo.nstemi_registry'))
  `);
  const statusTables = new Set((statusColsRes.recordset || []).map(r => String(r.tbl || '').toLowerCase()));
  const hfActive = (a = 'hr') => statusTables.has('hf_registry')
    ? `(${a}.is_deleted = 0 OR ${a}.is_deleted IS NULL) AND (${a}.status IS NULL OR LOWER(${a}.status) <> 'draft')`
    : `(${a}.is_deleted = 0 OR ${a}.is_deleted IS NULL)`;
  const stemiActive = (a = 's') => statusTables.has('stemi_registry')
    ? `(${a}.is_deleted = 0 OR ${a}.is_deleted IS NULL) AND (${a}.status IS NULL OR ${a}.status NOT IN (1, 2))`
    : `(${a}.is_deleted = 0 OR ${a}.is_deleted IS NULL)`;
  const nstemiActive = (a = 'n') => statusTables.has('nstemi_registry')
    ? `(${a}.is_deleted = 0 OR ${a}.is_deleted IS NULL) AND (${a}.status IS NULL OR ${a}.status NOT IN (1, 2))`
    : `(${a}.is_deleted = 0 OR ${a}.is_deleted IS NULL)`;

  const exactAgeSql = (col = 'p.date_of_birth') =>
    `(DATEDIFF(YEAR, ${col}, GETDATE()) - CASE WHEN DATEADD(YEAR, DATEDIFF(YEAR, ${col}, GETDATE()), ${col}) > GETDATE() THEN 1 ELSE 0 END)`;

  // 1. Registry Record Counts & Mortalities
  const countsQuery = `
    SELECT
      (SELECT COUNT(*) FROM dbo.hf_registry hr WHERE ${hfActive('hr')}) AS hf_total,
      (SELECT COUNT(*) FROM dbo.stemi_registry s WHERE ${stemiActive('s')}) AS stemi_total,
      (SELECT COUNT(*) FROM dbo.nstemi_registry n WHERE ${nstemiActive('n')}) AS nstemi_total,

      -- Unique Patient Counts
      (SELECT COUNT(DISTINCT reg_patient_id) FROM dbo.hf_registry hr WHERE ${hfActive('hr')}) AS hf_unique_patients,
      (SELECT COUNT(DISTINCT reg_patient_id) FROM dbo.stemi_registry s WHERE ${stemiActive('s')}) AS stemi_unique_patients,
      (SELECT COUNT(DISTINCT reg_patient_id) FROM dbo.nstemi_registry n WHERE ${nstemiActive('n')}) AS nstemi_unique_patients,
      (SELECT COUNT(DISTINCT reg_patient_id) FROM (
         SELECT reg_patient_id FROM dbo.hf_registry hr WHERE ${hfActive('hr')}
         UNION
         SELECT reg_patient_id FROM dbo.stemi_registry s WHERE ${stemiActive('s')}
         UNION
         SELECT reg_patient_id FROM dbo.nstemi_registry n WHERE ${nstemiActive('n')}
       ) u WHERE reg_patient_id IS NOT NULL) AS overall_unique_patients,
      
      -- In-Hospital Deaths
      (SELECT COUNT(*) FROM dbo.hf_registry hr 
       LEFT JOIN dbo.hf_final_clinical_assessment fa ON fa.hf_id = hr.hf_id
       WHERE ${hfActive('hr')} 
         AND (fa.death_hospital = 'Yes' OR fa.death_hospital = '1' OR (fa.mace_death = 'Yes' AND (fa.death_home IS NULL OR fa.death_home = 'No' OR fa.death_home = '0')))) AS hf_in_hosp_deaths,
      (SELECT COUNT(*) FROM dbo.stemi_registry s
       LEFT JOIN dbo.stemi_outcomes o ON o.stemi_id = s.stemi_id
       WHERE ${stemiActive('s')} AND (o.death = 'Yes' OR o.death = '1')) AS stemi_in_hosp_deaths,
      (SELECT COUNT(*) FROM dbo.nstemi_registry n
       LEFT JOIN dbo.nstemi_outcomes o ON o.nstemi_id = n.nstemi_id
       WHERE ${nstemiActive('n')} AND (o.death = 'Yes' OR o.death = '1')) AS nstemi_in_hosp_deaths,

      -- Total All-Cause Deaths
      (SELECT COUNT(*) FROM dbo.hf_registry hr 
       LEFT JOIN dbo.hf_final_clinical_assessment fa ON fa.hf_id = hr.hf_id
       WHERE ${hfActive('hr')} 
         AND (fa.mace_death = 'Yes' OR fa.death_date IS NOT NULL OR fa.death_hospital = 'Yes' OR fa.death_home = 'Yes' OR fa.death_hospital = '1' OR fa.death_home = '1')) AS hf_total_deaths
  `;
  const countsRes = await pool.request().query(countsQuery);
  const counts = countsRes.recordset[0] || {};

  const hfTotal = Number(counts.hf_total || 0);
  const stemiTotal = Number(counts.stemi_total || 0);
  const nstemiTotal = Number(counts.nstemi_total || 0);
  const totalRecords = hfTotal + stemiTotal + nstemiTotal;

  const hfUniquePatients = Number(counts.hf_unique_patients || 0);
  const stemiUniquePatients = Number(counts.stemi_unique_patients || 0);
  const nstemiUniquePatients = Number(counts.nstemi_unique_patients || 0);
  const overallUniquePatients = Number(counts.overall_unique_patients || 0);

  const hfInHosp = Number(counts.hf_in_hosp_deaths || 0);
  const stemiInHosp = Number(counts.stemi_in_hosp_deaths || 0);
  const nstemiInHosp = Number(counts.nstemi_in_hosp_deaths || 0);
  const totalInHospDeaths = hfInHosp + stemiInHosp + nstemiInHosp;

  const hfTotalDeaths = Number(counts.hf_total_deaths || 0);
  const stemiTotalDeaths = stemiInHosp;
  const nstemiTotalDeaths = nstemiInHosp;
  const totalAllCauseDeaths = hfTotalDeaths + stemiTotalDeaths + nstemiTotalDeaths;

  // 2. Cost of Care (STEMI, NSTEMI & HF Hospitalization - active finalized non-deleted records only)
  const costQuery = `
    WITH StemiCost AS (
      SELECT 
        SUM(COALESCE(NULLIF(h.total_cost, 0), 
          COALESCE(h.bed_charges, 0) + COALESCE(h.drugs_disposables_cost, 0) + COALESCE(h.package_cost, 0) +
          COALESCE(h.laboratory_cost, 0) + COALESCE(h.non_invasive_lab_cost, 0) + COALESCE(h.consultation_cost, 0) +
          COALESCE(h.radiology_cost, 0) + COALESCE(h.miscellaneous_cost, 0)
        )) AS stemi_cost_raw,
        SUM(COALESCE(h.bed_charges, 0)) as bed_charges,
        SUM(COALESCE(h.drugs_disposables_cost, 0)) as drugs_disposables_cost,
        SUM(COALESCE(h.package_cost, 0)) as package_cost,
        SUM(COALESCE(h.laboratory_cost, 0)) as laboratory_cost,
        SUM(COALESCE(h.non_invasive_lab_cost, 0)) as non_invasive_lab_cost,
        SUM(COALESCE(h.consultation_cost, 0)) as consultation_cost,
        SUM(COALESCE(h.radiology_cost, 0)) as radiology_cost,
        SUM(COALESCE(h.miscellaneous_cost, 0)) as miscellaneous_cost,
        COUNT(CASE WHEN COALESCE(NULLIF(h.total_cost, 0),
          COALESCE(h.bed_charges, 0) + COALESCE(h.drugs_disposables_cost, 0) + COALESCE(h.package_cost, 0) +
          COALESCE(h.laboratory_cost, 0) + COALESCE(h.non_invasive_lab_cost, 0) + COALESCE(h.consultation_cost, 0) +
          COALESCE(h.radiology_cost, 0) + COALESCE(h.miscellaneous_cost, 0)
        ) > 0 THEN 1 END) as patients_with_cost
      FROM dbo.stemi_hospitalization h
      JOIN dbo.stemi_registry s ON s.stemi_id = h.stemi_id
      WHERE ${stemiActive('s')}
    ),
    NstemiCost AS (
      SELECT 
        SUM(COALESCE(NULLIF(h.total_cost, 0), 
          COALESCE(h.bed_charges, 0) + COALESCE(h.drugs_disposables_cost, 0) + COALESCE(h.package_cost, 0) +
          COALESCE(h.laboratory_cost, 0) + COALESCE(h.non_invasive_lab_cost, 0) + COALESCE(h.consultation_cost, 0) +
          COALESCE(h.radiology_cost, 0) + COALESCE(h.miscellaneous_cost, 0)
        )) AS nstemi_cost_raw,
        SUM(COALESCE(h.bed_charges, 0)) as bed_charges,
        SUM(COALESCE(h.drugs_disposables_cost, 0)) as drugs_disposables_cost,
        SUM(COALESCE(h.package_cost, 0)) as package_cost,
        SUM(COALESCE(h.laboratory_cost, 0)) as laboratory_cost,
        SUM(COALESCE(h.non_invasive_lab_cost, 0)) as non_invasive_lab_cost,
        SUM(COALESCE(h.consultation_cost, 0)) as consultation_cost,
        SUM(COALESCE(h.radiology_cost, 0)) as radiology_cost,
        SUM(COALESCE(h.miscellaneous_cost, 0)) as miscellaneous_cost,
        COUNT(CASE WHEN COALESCE(NULLIF(h.total_cost, 0),
          COALESCE(h.bed_charges, 0) + COALESCE(h.drugs_disposables_cost, 0) + COALESCE(h.package_cost, 0) +
          COALESCE(h.laboratory_cost, 0) + COALESCE(h.non_invasive_lab_cost, 0) + COALESCE(h.consultation_cost, 0) +
          COALESCE(h.radiology_cost, 0) + COALESCE(h.miscellaneous_cost, 0)
        ) > 0 THEN 1 END) as patients_with_cost
      FROM dbo.nstemi_hospitalization h
      JOIN dbo.nstemi_registry n ON n.nstemi_id = h.nstemi_id
      WHERE ${nstemiActive('n')}
    ),
    HfCost AS (
      SELECT 
        SUM(COALESCE(NULLIF(h.total_cost, 0), 
          COALESCE(h.bed_charges, 0) + COALESCE(h.drugs_disposables_cost, 0) + COALESCE(h.package_cost, 0) +
          COALESCE(h.laboratory_cost, 0) + COALESCE(h.non_invasive_lab_cost, 0) + COALESCE(h.consultation_cost, 0) +
          COALESCE(h.radiology_cost, 0) + COALESCE(h.miscellaneous_cost, 0)
        )) AS hf_cost_raw,
        SUM(COALESCE(h.bed_charges, 0)) as bed_charges,
        SUM(COALESCE(h.drugs_disposables_cost, 0)) as drugs_disposables_cost,
        SUM(COALESCE(h.package_cost, 0)) as package_cost,
        SUM(COALESCE(h.laboratory_cost, 0)) as laboratory_cost,
        SUM(COALESCE(h.non_invasive_lab_cost, 0)) as non_invasive_lab_cost,
        SUM(COALESCE(h.consultation_cost, 0)) as consultation_cost,
        SUM(COALESCE(h.radiology_cost, 0)) as radiology_cost,
        SUM(COALESCE(h.miscellaneous_cost, 0)) as miscellaneous_cost,
        COUNT(CASE WHEN COALESCE(NULLIF(h.total_cost, 0),
          COALESCE(h.bed_charges, 0) + COALESCE(h.drugs_disposables_cost, 0) + COALESCE(h.package_cost, 0) +
          COALESCE(h.laboratory_cost, 0) + COALESCE(h.non_invasive_lab_cost, 0) + COALESCE(h.consultation_cost, 0) +
          COALESCE(h.radiology_cost, 0) + COALESCE(h.miscellaneous_cost, 0)
        ) > 0 THEN 1 END) as patients_with_cost
      FROM dbo.hf_hospitalization h
      JOIN dbo.hf_registry hf ON hf.hf_id = h.hf_id
      WHERE ${hfActive('hf')}
    )
    SELECT 
      COALESCE(s.stemi_cost_raw, 0) AS stemi_cost_raw,
      COALESCE(n.nstemi_cost_raw, 0) AS nstemi_cost_raw,
      COALESCE(hf.hf_cost_raw, 0) AS hf_cost_raw,
      (COALESCE(s.stemi_cost_raw, 0) + COALESCE(n.nstemi_cost_raw, 0) + COALESCE(hf.hf_cost_raw, 0)) AS combined_cost_raw,
      (COALESCE(s.bed_charges, 0) + COALESCE(n.bed_charges, 0) + COALESCE(hf.bed_charges, 0)) AS total_bed_charges,
      (COALESCE(s.drugs_disposables_cost, 0) + COALESCE(n.drugs_disposables_cost, 0) + COALESCE(hf.drugs_disposables_cost, 0)) AS total_drugs_cost,
      (COALESCE(s.package_cost, 0) + COALESCE(n.package_cost, 0) + COALESCE(hf.package_cost, 0)) AS total_package_cost,
      (COALESCE(s.laboratory_cost, 0) + COALESCE(n.laboratory_cost, 0) + COALESCE(hf.laboratory_cost, 0)) AS total_lab_cost,
      (COALESCE(s.non_invasive_lab_cost, 0) + COALESCE(n.non_invasive_lab_cost, 0) + COALESCE(hf.non_invasive_lab_cost, 0)) AS total_non_invasive_cost,
      (COALESCE(s.consultation_cost, 0) + COALESCE(n.consultation_cost, 0) + COALESCE(hf.consultation_cost, 0)) AS total_consult_cost,
      (COALESCE(s.radiology_cost, 0) + COALESCE(n.radiology_cost, 0) + COALESCE(hf.radiology_cost, 0)) AS total_radiology_cost,
      (COALESCE(s.miscellaneous_cost, 0) + COALESCE(n.miscellaneous_cost, 0) + COALESCE(hf.miscellaneous_cost, 0)) AS total_misc_cost,
      s.patients_with_cost AS stemi_patients_with_cost,
      n.patients_with_cost AS nstemi_patients_with_cost,
      hf.patients_with_cost AS hf_patients_with_cost,
      (COALESCE(s.patients_with_cost, 0) + COALESCE(n.patients_with_cost, 0) + COALESCE(hf.patients_with_cost, 0)) AS total_patients_with_cost
    FROM StemiCost s, NstemiCost n, HfCost hf;
  `;
  const costRes = await pool.request().query(costQuery);
  const costRow = costRes.recordset[0] || {};

  const stemiCostRaw = Number(costRow.stemi_cost_raw || 0);
  const nstemiCostRaw = Number(costRow.nstemi_cost_raw || 0);
  const hfCostRaw = Number(costRow.hf_cost_raw || 0);
  const combinedCostRaw = Number(costRow.combined_cost_raw || 0);
  const stemiCostCount = Number(costRow.stemi_patients_with_cost || 0);
  const nstemiCostCount = Number(costRow.nstemi_patients_with_cost || 0);
  const hfCostCount = Number(costRow.hf_patients_with_cost || 0);
  const costDenom = Number(costRow.total_patients_with_cost || 1) || 1;

  const formatCr = (val) => {
    if (!val || val === 0) return '₹ 0.00 Cr';
    return `₹ ${(val / 10000000).toFixed(2)} Cr`;
  };

  // 3. Length of Stay (ALOS - active non-deleted records only across HF Inpatient, STEMI, NSTEMI)
  const stayQuery = `
    WITH CohortStay AS (
      SELECT 
        'HF' AS registry,
        CAST(COALESCE(NULLIF(ha.hospitalization_days, 0), CASE WHEN ha.visit_date IS NOT NULL AND ha.discharge_date IS NOT NULL AND DATEDIFF(day, ha.visit_date, ha.discharge_date) >= 0 THEN CASE WHEN DATEDIFF(day, ha.visit_date, ha.discharge_date) = 0 THEN 1 ELSE DATEDIFF(day, ha.visit_date, ha.discharge_date) END END) AS FLOAT) AS stay_days,
        CAST(NULL AS FLOAT) as iccu_hours,
        CAST(NULL AS FLOAT) as stepdown_icu_hours,
        CAST(NULL AS FLOAT) as floor_days
      FROM dbo.hf_registry hr
      JOIN dbo.hf_administrative ha ON hr.hf_id = ha.hf_id
      WHERE ${hfActive('hr')}
        AND UPPER(ISNULL(ha.visit_type, '')) NOT LIKE '%OUTPATIENT%'
        AND UPPER(ISNULL(ha.visit_type, '')) NOT IN ('OP', 'HOME')
        AND (ha.hospitalization_days > 0 OR (ha.visit_date IS NOT NULL AND ha.discharge_date IS NOT NULL AND DATEDIFF(day, ha.visit_date, ha.discharge_date) >= 0))
      UNION ALL
      SELECT 
        'STEMI' AS registry,
        COALESCE(h.total_hospital_stay_days, (COALESCE(h.iccu_hours, 0)/24.0 + COALESCE(h.stepdown_icu_hours, 0)/24.0 + COALESCE(h.floor_days, 0))) AS stay_days,
        COALESCE(h.iccu_hours, 0) as iccu_hours,
        COALESCE(h.stepdown_icu_hours, 0) as stepdown_icu_hours,
        COALESCE(h.floor_days, 0) as floor_days
      FROM dbo.stemi_hospitalization h
      JOIN dbo.stemi_registry s ON s.stemi_id = h.stemi_id
      WHERE ${stemiActive('s')}
        AND (h.total_hospital_stay_days > 0 OR h.iccu_hours > 0 OR h.stepdown_icu_hours > 0 OR h.floor_days > 0)
      UNION ALL
      SELECT
        'NSTEMI' AS registry,
        COALESCE(h.total_hospital_stay_days, (COALESCE(h.iccu_hours, 0)/24.0 + COALESCE(h.stepdown_icu_hours, 0)/24.0 + COALESCE(h.floor_days, 0))) AS stay_days,
        COALESCE(h.iccu_hours, 0) as iccu_hours,
        COALESCE(h.stepdown_icu_hours, 0) as stepdown_icu_hours,
        COALESCE(h.floor_days, 0) as floor_days
      FROM dbo.nstemi_hospitalization h
      JOIN dbo.nstemi_registry n ON n.nstemi_id = h.nstemi_id
      WHERE ${nstemiActive('n')}
        AND (h.total_hospital_stay_days > 0 OR h.iccu_hours > 0 OR h.stepdown_icu_hours > 0 OR h.floor_days > 0)
    )
    SELECT 
      ROUND(AVG(CAST(stay_days AS FLOAT)), 1) AS combined_alos,
      ROUND(AVG(CASE WHEN registry = 'STEMI' THEN CAST(stay_days AS FLOAT) END), 1) AS stemi_alos,
      ROUND(AVG(CASE WHEN registry = 'NSTEMI' THEN CAST(stay_days AS FLOAT) END), 1) AS nstemi_alos,
      ROUND(AVG(CASE WHEN iccu_hours > 0 THEN CAST(iccu_hours AS FLOAT) END), 0) AS avg_iccu_hours,
      ROUND(AVG(CASE WHEN stepdown_icu_hours > 0 THEN CAST(stepdown_icu_hours AS FLOAT) END), 0) AS avg_stepdown_hours,
      ROUND(AVG(CASE WHEN floor_days > 0 THEN CAST(floor_days AS FLOAT) END), 1) AS avg_floor_days
    FROM CohortStay;
  `;
  const stayRes = await pool.request().query(stayQuery);
  const stayRow = stayRes.recordset[0] || {};

  // 4. Timeliness (D2B, D2N, and Early Cath - active non-deleted records only)
  const timelinessQuery = `
    WITH TimelinessData AS (
      SELECT
        'STEMI' AS registry,
        CASE WHEN t.door_to_balloon_time <= 90 THEN 1 ELSE 0 END AS is_compliant,
        t.door_to_balloon_time,
        t.door_to_needle_time
      FROM dbo.stemi_treatment_strategy t
      JOIN dbo.stemi_registry s ON s.stemi_id = t.stemi_id
      WHERE ${stemiActive('s')}
        AND t.door_to_balloon_time IS NOT NULL AND t.door_to_balloon_time > 0
      UNION ALL
      SELECT
        'NSTEMI' AS registry,
        CASE WHEN (t.door_to_balloon_time / 60.0) < 24 THEN 1 ELSE 0 END AS is_compliant,
        t.door_to_balloon_time,
        t.door_to_needle_time
      FROM dbo.nstemi_treatment_strategy t
      JOIN dbo.nstemi_registry n ON n.nstemi_id = t.nstemi_id
      WHERE ${nstemiActive('n')}
        AND t.door_to_balloon_time IS NOT NULL AND t.door_to_balloon_time > 0
    )
    SELECT 
      ROUND(SUM(CAST(is_compliant AS FLOAT)) / NULLIF(COUNT(*), 0) * 100.0, 1) AS combined_met,
      ROUND(SUM(CASE WHEN registry = 'STEMI' THEN CAST(is_compliant AS FLOAT) END) / NULLIF(SUM(CASE WHEN registry = 'STEMI' THEN 1 END), 0) * 100.0, 1) AS stemi_d2b_rate,
      ROUND(SUM(CASE WHEN registry = 'NSTEMI' THEN CAST(is_compliant AS FLOAT) END) / NULLIF(SUM(CASE WHEN registry = 'NSTEMI' THEN 1 END), 0) * 100.0, 1) AS nstemi_cath_rate,
      ROUND(AVG(CASE WHEN registry = 'STEMI' THEN CAST(door_to_balloon_time AS FLOAT) END), 0) AS stemi_mean_d2b,
      ROUND(AVG(CASE WHEN registry = 'STEMI' AND door_to_needle_time > 0 THEN CAST(door_to_needle_time AS FLOAT) END), 0) AS stemi_mean_d2n,
      ROUND(AVG(CASE WHEN registry = 'NSTEMI' THEN CAST(door_to_balloon_time AS FLOAT) END), 0) AS nstemi_mean_d2b,
      ROUND(AVG(CASE WHEN registry = 'NSTEMI' AND door_to_needle_time > 0 THEN CAST(door_to_needle_time AS FLOAT) END), 0) AS nstemi_mean_d2n
    FROM TimelinessData;
  `;
  const timeRes = await pool.request().query(timelinessQuery);
  const timeRow = timeRes.recordset[0] || {};

  // 5. Cost of Care Breakdown (Payer Mix is computed alongside costAndRevenueByPayer on billed admissions below)

  // 6. Cost of Care Breakdown
  const costBreakdown = [
    { label: 'Bed charges', amount: Math.round(Number(costRow.total_bed_charges || 0) / costDenom), totalAmount: Number(costRow.total_bed_charges || 0) },
    { label: 'Drugs and disposables', amount: Math.round(Number(costRow.total_drugs_cost || 0) / costDenom), totalAmount: Number(costRow.total_drugs_cost || 0) },
    { label: 'Packages (Cath-Lab / Stents)', amount: Math.round(Number(costRow.total_package_cost || 0) / costDenom), totalAmount: Number(costRow.total_package_cost || 0) },
    { label: 'Lab investigations', amount: Math.round(Number(costRow.total_lab_cost || 0) / costDenom), totalAmount: Number(costRow.total_lab_cost || 0) },
    { label: 'Non-invasive labs (Echo/ECG)', amount: Math.round(Number(costRow.total_non_invasive_cost || 0) / costDenom), totalAmount: Number(costRow.total_non_invasive_cost || 0) },
    { label: 'Consults', amount: Math.round(Number(costRow.total_consult_cost || 0) / costDenom), totalAmount: Number(costRow.total_consult_cost || 0) },
    { label: 'Radiology', amount: Math.round(Number(costRow.total_radiology_cost || 0) / costDenom), totalAmount: Number(costRow.total_radiology_cost || 0) },
    { label: 'Miscellaneous', amount: Math.round(Number(costRow.total_misc_cost || 0) / costDenom), totalAmount: Number(costRow.total_misc_cost || 0) }
  ];

  const totalCostPerAdmission = costBreakdown.reduce((s, item) => s + item.amount, 0);
  const totalCumulativeCost = costBreakdown.reduce((s, item) => s + item.totalAmount, 0);
  const stemiAvgCost = stemiCostCount > 0 ? Math.round(stemiCostRaw / stemiCostCount) : 0;
  const nstemiAvgCost = nstemiCostCount > 0 ? Math.round(nstemiCostRaw / nstemiCostCount) : 0;
  const hfAvgCost = hfCostCount > 0 ? Math.round(hfCostRaw / hfCostCount) : 0;

  // 6b. Visual Cost Component Composition (Cath Lab vs Drugs vs Beds vs Labs vs Other)
  const cathLabTotal = Number(costRow.total_package_cost || 0);
  const drugsTotal = Number(costRow.total_drugs_cost || 0);
  const bedsTotal = Number(costRow.total_bed_charges || 0);
  const labsTotal = Number(costRow.total_lab_cost || 0) + Number(costRow.total_non_invasive_cost || 0);
  const otherTotal = Number(costRow.total_consult_cost || 0) + Number(costRow.total_radiology_cost || 0) + Number(costRow.total_misc_cost || 0);
  const compGrandTotal = (cathLabTotal + drugsTotal + bedsTotal + labsTotal + otherTotal) || 1;

  const costComponentComposition = [
    { name: 'Cath Lab / Stents', amount: cathLabTotal, avgAmount: Math.round(cathLabTotal / costDenom), percent: Number(((cathLabTotal / compGrandTotal) * 100).toFixed(1)), color: '#2563eb' },
    { name: 'Labs & Diagnostics', amount: labsTotal, avgAmount: Math.round(labsTotal / costDenom), percent: Number(((labsTotal / compGrandTotal) * 100).toFixed(1)), color: '#7c3aed' },
    { name: 'Drugs & Disposables', amount: drugsTotal, avgAmount: Math.round(drugsTotal / costDenom), percent: Number(((drugsTotal / compGrandTotal) * 100).toFixed(1)), color: '#0d9488' },
    { name: 'Beds & ICU', amount: bedsTotal, avgAmount: Math.round(bedsTotal / costDenom), percent: Number(((bedsTotal / compGrandTotal) * 100).toFixed(1)), color: '#d97706' },
    { name: 'Consults & Other', amount: otherTotal, avgAmount: Math.round(otherTotal / costDenom), percent: Number(((otherTotal / compGrandTotal) * 100).toFixed(1)), color: '#64748b' }
  ];

  // 7. Average Cost Per Admission by Strategy (Active records only)
  const stratCostQuery = `
    SELECT 
      'STEMI' as registry,
      ROUND(AVG(CASE WHEN t.pami = 'Yes' THEN CAST(h.total_cost AS FLOAT) END), 0) as pami_cost,
      ROUND(AVG(CASE WHEN t.thrombolysis = 'Yes' THEN CAST(h.total_cost AS FLOAT) END), 0) as lysis_cost,
      ROUND(AVG(CASE WHEN t.conservative = 'Yes' THEN CAST(h.total_cost AS FLOAT) END), 0) as cons_cost
    FROM dbo.stemi_hospitalization h
    JOIN dbo.stemi_registry s ON s.stemi_id = h.stemi_id
    JOIN dbo.stemi_treatment_strategy t ON h.stemi_id = t.stemi_id
    WHERE ${stemiActive('s')} AND h.total_cost > 0
    UNION ALL
    SELECT 
      'NSTEMI' as registry,
      ROUND(AVG(CASE WHEN t.pami = 'Yes' THEN CAST(h.total_cost AS FLOAT) END), 0) as pami_cost,
      ROUND(AVG(CASE WHEN t.thrombolysis = 'Yes' THEN CAST(h.total_cost AS FLOAT) END), 0) as lysis_cost,
      ROUND(AVG(CASE WHEN t.conservative = 'Yes' THEN CAST(h.total_cost AS FLOAT) END), 0) as cons_cost
    FROM dbo.nstemi_hospitalization h
    JOIN dbo.nstemi_registry n ON n.nstemi_id = h.nstemi_id
    JOIN dbo.nstemi_treatment_strategy t ON h.nstemi_id = t.nstemi_id
    WHERE ${nstemiActive('n')} AND h.total_cost > 0;
  `;
  const stratRes = await pool.request().query(stratCostQuery);
  const stemiStrat = stratRes.recordset.find(r => r.registry === 'STEMI') || {};
  const nstemiStrat = stratRes.recordset.find(r => r.registry === 'NSTEMI') || {};

  const averageCostByStrategy = [
    { registry: 'STEMI', PAMI: Number(stemiStrat.pami_cost || 0), Thrombolysis: Number(stemiStrat.lysis_cost || 0), Conservative: Number(stemiStrat.cons_cost || 0), Average: stemiAvgCost },
    { registry: 'NSTEMI', PAMI: Number(nstemiStrat.pami_cost || 0), Thrombolysis: Number(nstemiStrat.lysis_cost || 0), Conservative: Number(nstemiStrat.cons_cost || 0), Average: nstemiAvgCost }
  ];

  // 7b. Detailed ACS Financial Records for Culprit Vessel, TIMI Risk Tier & Payer Realization (100% Real DB)
  const acsFinancialQuery = `
    SELECT
      'STEMI' AS registry,
      s.stemi_id AS record_id,
      s.reg_patient_id,
      COALESCE(h.total_cost,
        COALESCE(h.bed_charges, 0) + COALESCE(h.drugs_disposables_cost, 0) + COALESCE(h.package_cost, 0) +
        COALESCE(h.laboratory_cost, 0) + COALESCE(h.non_invasive_lab_cost, 0) + COALESCE(h.consultation_cost, 0) +
        COALESCE(h.radiology_cost, 0) + COALESCE(h.miscellaneous_cost, 0)
      ) AS total_cost,
      t.pami, t.thrombolysis, t.conservative,
      t.vessel_lad, t.vessel_rca, t.vessel_lcx, t.vessel_lmca,
      ca.timi_total_score,
      COALESCE(
        NULLIF(NULLIF(LTRIM(RTRIM(sa.insurance_mode)), ''), 'Unknown'),
        NULLIF(NULLIF(LTRIM(RTRIM(p.insurance_mode)), ''), 'Unknown'),
        (SELECT TOP 1 ha.insurance_mode FROM dbo.hf_registry hr JOIN dbo.hf_administrative ha ON hr.hf_id = ha.hf_id WHERE hr.reg_patient_id = s.reg_patient_id AND ${hfActive('hr')} AND ha.insurance_mode IS NOT NULL AND LTRIM(RTRIM(ha.insurance_mode)) <> '' ORDER BY hr.hf_id DESC),
        'Direct / Cash'
      ) AS payer_mode
    FROM dbo.stemi_registry s
    JOIN dbo.stemi_hospitalization h ON s.stemi_id = h.stemi_id
    LEFT JOIN dbo.stemi_administrative sa ON s.stemi_id = sa.stemi_id
    LEFT JOIN dbo.stemi_treatment_strategy t ON s.stemi_id = t.stemi_id
    LEFT JOIN dbo.stemi_clinical_assessment ca ON s.stemi_id = ca.stemi_id
    LEFT JOIN dbo.patient_demographics p ON s.reg_patient_id = p.reg_patient_id
    WHERE ${stemiActive('s')}
      AND COALESCE(h.total_cost,
        COALESCE(h.bed_charges, 0) + COALESCE(h.drugs_disposables_cost, 0) + COALESCE(h.package_cost, 0) +
        COALESCE(h.laboratory_cost, 0) + COALESCE(h.non_invasive_lab_cost, 0) + COALESCE(h.consultation_cost, 0) +
        COALESCE(h.radiology_cost, 0) + COALESCE(h.miscellaneous_cost, 0)
      ) > 0

    UNION ALL

    SELECT
      'NSTEMI' AS registry,
      n.nstemi_id AS record_id,
      n.reg_patient_id,
      COALESCE(h.total_cost,
        COALESCE(h.bed_charges, 0) + COALESCE(h.drugs_disposables_cost, 0) + COALESCE(h.package_cost, 0) +
        COALESCE(h.laboratory_cost, 0) + COALESCE(h.non_invasive_lab_cost, 0) + COALESCE(h.consultation_cost, 0) +
        COALESCE(h.radiology_cost, 0) + COALESCE(h.miscellaneous_cost, 0)
      ) AS total_cost,
      t.pami, t.thrombolysis, t.conservative,
      t.vessel_lad, t.vessel_rca, t.vessel_lcx, t.vessel_lmca,
      ca.timi_total_score,
      COALESCE(
        NULLIF(NULLIF(LTRIM(RTRIM(na.insurance_mode)), ''), 'Unknown'),
        NULLIF(NULLIF(LTRIM(RTRIM(p.insurance_mode)), ''), 'Unknown'),
        (SELECT TOP 1 ha.insurance_mode FROM dbo.hf_registry hr JOIN dbo.hf_administrative ha ON hr.hf_id = ha.hf_id WHERE hr.reg_patient_id = n.reg_patient_id AND ${hfActive('hr')} AND ha.insurance_mode IS NOT NULL AND LTRIM(RTRIM(ha.insurance_mode)) <> '' ORDER BY hr.hf_id DESC),
        'Direct / Cash'
      ) AS payer_mode
    FROM dbo.nstemi_registry n
    JOIN dbo.nstemi_hospitalization h ON n.nstemi_id = h.nstemi_id
    LEFT JOIN dbo.nstemi_administrative na ON n.nstemi_id = na.nstemi_id
    LEFT JOIN dbo.nstemi_treatment_strategy t ON n.nstemi_id = t.nstemi_id
    LEFT JOIN dbo.nstemi_clinical_assessment ca ON n.nstemi_id = ca.nstemi_id
    LEFT JOIN dbo.patient_demographics p ON n.reg_patient_id = p.reg_patient_id
    WHERE ${nstemiActive('n')}
      AND COALESCE(h.total_cost,
        COALESCE(h.bed_charges, 0) + COALESCE(h.drugs_disposables_cost, 0) + COALESCE(h.package_cost, 0) +
        COALESCE(h.laboratory_cost, 0) + COALESCE(h.non_invasive_lab_cost, 0) + COALESCE(h.consultation_cost, 0) +
        COALESCE(h.radiology_cost, 0) + COALESCE(h.miscellaneous_cost, 0)
      ) > 0;
  `;
  const acsFinRes = await pool.request().query(acsFinancialQuery);
  const acsFinRows = acsFinRes.recordset || [];

  const hfFinancialQuery = `
    SELECT
      'HF' AS registry,
      hr.hf_id AS record_id,
      hr.reg_patient_id,
      COALESCE(h.total_cost,
        COALESCE(h.bed_charges, 0) + COALESCE(h.drugs_disposables_cost, 0) + COALESCE(h.package_cost, 0) +
        COALESCE(h.laboratory_cost, 0) + COALESCE(h.non_invasive_lab_cost, 0) + COALESCE(h.consultation_cost, 0) +
        COALESCE(h.radiology_cost, 0) + COALESCE(h.miscellaneous_cost, 0)
      ) AS total_cost,
      COALESCE(h.bed_charges, 0) AS bed_charges,
      COALESCE(h.drugs_disposables_cost, 0) AS drugs_disposables_cost,
      COALESCE(h.package_cost, 0) AS package_cost,
      COALESCE(h.laboratory_cost, 0) AS laboratory_cost,
      COALESCE(h.non_invasive_lab_cost, 0) AS non_invasive_lab_cost,
      COALESCE(h.consultation_cost, 0) AS consultation_cost,
      COALESCE(h.radiology_cost, 0) AS radiology_cost,
      COALESCE(h.miscellaneous_cost, 0) AS miscellaneous_cost,
      ha.visit_type,
      ha.hospitalization_days,
      ha.visit_date,
      ha.discharge_date,
      fa.hfref,
      fa.hfpef,
      fa.nyha_class_1,
      fa.nyha_class_2,
      fa.nyha_class_3,
      fa.nyha_class_4,
      fa.mace_hospitalization,
      fa.mace_stroke,
      fa.mace_major_bleed,
      fa.mace_severe_arrhythmia,
      fa.mace_major_procedure,
      fa.mace_death,
      dt.current_device_none,
      dt.current_crt_p,
      dt.current_crt_d,
      dt.current_icd_sc,
      dt.current_icd_dc,
      dt.current_dual_chamber_pacemaker,
      dt.current_single_chamber_pacemaker,
      dt.current_device_other,
      e.hf_type AS eval_hf_type,
      e.nyha_class AS eval_nyha_class,
      e.ef_percent AS eval_ef_percent,
      e.adherence_bracket,
      COALESCE(
        NULLIF(NULLIF(LTRIM(RTRIM(ha.insurance_mode)), ''), 'Unknown'),
        NULLIF(NULLIF(LTRIM(RTRIM(p.insurance_mode)), ''), 'Unknown'),
        'Direct / Cash'
      ) AS payer_mode
    FROM dbo.hf_registry hr
    JOIN dbo.hf_hospitalization h ON hr.hf_id = h.hf_id
    LEFT JOIN dbo.hf_administrative ha ON hr.hf_id = ha.hf_id
    LEFT JOIN dbo.hf_final_clinical_assessment fa ON hr.hf_id = fa.hf_id
    LEFT JOIN dbo.hf_device_therapy dt ON hr.hf_id = dt.hf_id
    LEFT JOIN dbo.hf_gdmt_evaluation e ON hr.hf_id = e.hf_id
    LEFT JOIN dbo.patient_demographics p ON hr.reg_patient_id = p.reg_patient_id
    WHERE ${hfActive('hr')}
      AND COALESCE(h.total_cost,
        COALESCE(h.bed_charges, 0) + COALESCE(h.drugs_disposables_cost, 0) + COALESCE(h.package_cost, 0) +
        COALESCE(h.laboratory_cost, 0) + COALESCE(h.non_invasive_lab_cost, 0) + COALESCE(h.consultation_cost, 0) +
        COALESCE(h.radiology_cost, 0) + COALESCE(h.miscellaneous_cost, 0)
      ) > 0;
  `;
  const hfFinRes = await pool.request().query(hfFinancialQuery);
  const hfFinRows = hfFinRes.recordset || [];

  // HF Financial Intelligence Aggregations (4 HF-Specific Graphs)
  const hfTotalSpend = hfFinRows.reduce((s, r) => s + Number(r.total_cost || 0), 0);
  const hfBilledCount = hfFinRows.length;
  const hfAvgSpend = hfBilledCount > 0 ? Math.round(hfTotalSpend / hfBilledCount) : 0;

  let hfDrugsSum = 0, hfBedsSum = 0, hfLabsSum = 0, hfPkgSum = 0, hfOtherSum = 0;
  let hfIpSum = 0, hfIpCount = 0, hfIpDaysSum = 0, hfIpDaysCount = 0;
  let hfOpSum = 0, hfOpCount = 0;

  const nyhaMap = {
    'NYHA I': { hfrefSum: 0, hfrefCount: 0, hfpefSum: 0, hfpefCount: 0, sum: 0, count: 0 },
    'NYHA II': { hfrefSum: 0, hfrefCount: 0, hfpefSum: 0, hfpefCount: 0, sum: 0, count: 0 },
    'NYHA III': { hfrefSum: 0, hfrefCount: 0, hfpefSum: 0, hfpefCount: 0, sum: 0, count: 0 },
    'NYHA IV': { hfrefSum: 0, hfrefCount: 0, hfpefSum: 0, hfpefCount: 0, sum: 0, count: 0 }
  };

  const deviceBuckets = {
    'Medical Therapy Only': { sum: 0, count: 0, color: '#0d9488' },
    'Pacemaker (Single/Dual)': { sum: 0, count: 0, color: '#0284c7' },
    'ICD (Single/Dual)': { sum: 0, count: 0, color: '#4f46e5' },
    'CRT-P / CRT-D': { sum: 0, count: 0, color: '#6366f1' },
    'MACE Complicated Stay': { sum: 0, count: 0, color: '#e11d48' }
  };
  let hfAnyDeviceSum = 0, hfAnyDeviceCount = 0, hfNonMaceSum = 0, hfNonMaceCount = 0;

  const gdmtBrackets = [
    { bracket: '0.0%', color: '#e11d48' },
    { bracket: '25.0%', color: '#ea580c' },
    { bracket: '50.0%', color: '#d97706' },
    { bracket: '75.0%', color: '#0d9488' },
    { bracket: '100.0%', color: '#059669' }
  ];
  const gdmtMap = Object.fromEntries(gdmtBrackets.map(b => [b.bracket, { sum: 0, count: 0, color: b.color }]));

  const isFlagYes = (v) => v === 'Yes' || v === '1' || v === 1 || v === true;

  hfFinRows.forEach(r => {
    const cost = Number(r.total_cost || 0);
    if (cost <= 0) return;

    hfDrugsSum += Number(r.drugs_disposables_cost || 0);
    hfBedsSum += Number(r.bed_charges || 0);
    hfLabsSum += Number(r.laboratory_cost || 0) + Number(r.non_invasive_lab_cost || 0);
    hfPkgSum += Number(r.package_cost || 0);
    hfOtherSum += Number(r.consultation_cost || 0) + Number(r.radiology_cost || 0) + Number(r.miscellaneous_cost || 0);

    const vt = String(r.visit_type || '').trim().toUpperCase();
    if (vt === 'OP' || vt === 'OUTPATIENT') {
      hfOpSum += cost;
      hfOpCount++;
    } else {
      hfIpSum += cost;
      hfIpCount++;
      let stayDays = r.hospitalization_days != null ? Number(r.hospitalization_days) : null;
      if ((stayDays === null || isNaN(stayDays) || stayDays <= 0) && r.visit_date && r.discharge_date) {
        const diff = (new Date(r.discharge_date) - new Date(r.visit_date)) / (1000 * 60 * 60 * 24);
        if (diff >= 0 && Number.isFinite(diff)) stayDays = Math.max(1, Math.round(diff));
      }
      if (stayDays !== null && !isNaN(stayDays) && stayDays > 0) {
        hfIpDaysSum += stayDays;
        hfIpDaysCount++;
      }
    }

    // NYHA & Phenotype stratification
    let nyhaKey = null;
    if (isFlagYes(r.nyha_class_4)) nyhaKey = 'NYHA IV';
    else if (isFlagYes(r.nyha_class_3)) nyhaKey = 'NYHA III';
    else if (isFlagYes(r.nyha_class_2)) nyhaKey = 'NYHA II';
    else if (isFlagYes(r.nyha_class_1)) nyhaKey = 'NYHA I';
    else if (r.eval_nyha_class) {
      const nc = String(r.eval_nyha_class).toUpperCase();
      if (nc.includes('IV') || nc.includes('4')) nyhaKey = 'NYHA IV';
      else if (nc.includes('III') || nc.includes('3')) nyhaKey = 'NYHA III';
      else if (nc.includes('II') || nc.includes('2')) nyhaKey = 'NYHA II';
      else if (nc.includes('I') || nc.includes('1')) nyhaKey = 'NYHA I';
    }

    if (nyhaKey && nyhaMap[nyhaKey]) {
      const nB = nyhaMap[nyhaKey];
      nB.sum += cost;
      nB.count++;
      const isHfref = isFlagYes(r.hfref) || r.eval_hf_type === 'HFrEF' || (r.eval_ef_percent != null && Number(r.eval_ef_percent) < 40);
      const isHfpef = !isHfref && (isFlagYes(r.hfpef) || r.eval_hf_type === 'HFpEF' || (r.eval_ef_percent != null && Number(r.eval_ef_percent) >= 50));
      if (isHfref) {
        nB.hfrefSum += cost;
        nB.hfrefCount++;
      } else if (isHfpef) {
        nB.hfpefSum += cost;
        nB.hfpefCount++;
      }
    }

    // Device & MACE stratification
    const hasCrt = isFlagYes(r.current_crt_d) || isFlagYes(r.current_crt_p);
    const hasIcd = isFlagYes(r.current_icd_dc) || isFlagYes(r.current_icd_sc);
    const hasPace = isFlagYes(r.current_dual_chamber_pacemaker) || isFlagYes(r.current_single_chamber_pacemaker);
    if (hasCrt) {
      deviceBuckets['CRT-P / CRT-D'].sum += cost;
      deviceBuckets['CRT-P / CRT-D'].count++;
      hfAnyDeviceSum += cost;
      hfAnyDeviceCount++;
    } else if (hasIcd) {
      deviceBuckets['ICD (Single/Dual)'].sum += cost;
      deviceBuckets['ICD (Single/Dual)'].count++;
      hfAnyDeviceSum += cost;
      hfAnyDeviceCount++;
    } else if (hasPace) {
      deviceBuckets['Pacemaker (Single/Dual)'].sum += cost;
      deviceBuckets['Pacemaker (Single/Dual)'].count++;
      hfAnyDeviceSum += cost;
      hfAnyDeviceCount++;
    } else {
      deviceBuckets['Medical Therapy Only'].sum += cost;
      deviceBuckets['Medical Therapy Only'].count++;
    }

    const hasMace = isFlagYes(r.mace_hospitalization) || isFlagYes(r.mace_stroke) || isFlagYes(r.mace_major_bleed) ||
      isFlagYes(r.mace_severe_arrhythmia) || isFlagYes(r.mace_major_procedure) || isFlagYes(r.mace_death);
    if (hasMace) {
      deviceBuckets['MACE Complicated Stay'].sum += cost;
      deviceBuckets['MACE Complicated Stay'].count++;
    } else {
      hfNonMaceSum += cost;
      hfNonMaceCount++;
    }

    let gKey = String(r.adherence_bracket || '').trim();
    if (!gdmtMap[gKey] && gKey) {
      const pct = parseFloat(gKey);
      if (Number.isFinite(pct)) {
        const nearest = [0, 25, 50, 75, 100].reduce((a, b) => Math.abs(b - pct) < Math.abs(a - pct) ? b : a, 0);
        gKey = `${nearest.toFixed(1)}%`;
      }
    }
    if (gdmtMap[gKey]) {
      gdmtMap[gKey].sum += cost;
      gdmtMap[gKey].count++;
    }
  });

  const hfCompSum = (hfDrugsSum + hfBedsSum + hfLabsSum + hfPkgSum + hfOtherSum) || 1;
  const hfFinancial = {
    summary: {
      billedCount: hfBilledCount,
      totalSpend: hfTotalSpend,
      avgCost: hfAvgSpend,
      ipCount: hfIpCount,
      ipAvgCost: hfIpCount > 0 ? Math.round(hfIpSum / hfIpCount) : 0,
      ipAvgStayDays: hfIpDaysCount > 0 ? Number((hfIpDaysSum / hfIpDaysCount).toFixed(1)) : 0,
      opCount: hfOpCount,
      opAvgCost: hfOpCount > 0 ? Math.round(hfOpSum / hfOpCount) : 0
    },
    costBreakdown: [
      { name: 'Drugs & Disposables', amount: hfDrugsSum, percent: Number(((hfDrugsSum / hfCompSum) * 100).toFixed(1)), color: '#2563eb' },
      { name: 'Bed Charges', amount: hfBedsSum, percent: Number(((hfBedsSum / hfCompSum) * 100).toFixed(1)), color: '#0d9488' },
      { name: 'Labs & Non-Invasive Echo', amount: hfLabsSum, percent: Number(((hfLabsSum / hfCompSum) * 100).toFixed(1)), color: '#7c3aed' },
      { name: 'Packages / Device Prep', amount: hfPkgSum, percent: Number(((hfPkgSum / hfCompSum) * 100).toFixed(1)), color: '#d97706' },
      { name: 'Consults / Radiology / Misc', amount: hfOtherSum, percent: Number(((hfOtherSum / hfCompSum) * 100).toFixed(1)), color: '#64748b' }
    ],
    costByNyhaAndPhenotype: Object.entries(nyhaMap).map(([tier, b]) => ({
      tier,
      count: b.count,
      avgCost: b.count > 0 ? Math.round(b.sum / b.count) : 0,
      hfrefAvgCost: b.hfrefCount > 0 ? Math.round(b.hfrefSum / b.hfrefCount) : 0,
      hfrefCount: b.hfrefCount,
      hfpefAvgCost: b.hfpefCount > 0 ? Math.round(b.hfpefSum / b.hfpefCount) : 0,
      hfpefCount: b.hfpefCount,
      totalCost: b.sum
    })),
    costByDeviceAndMace: {
      bars: Object.entries(deviceBuckets).map(([category, b]) => ({
        category,
        avgCost: b.count > 0 ? Math.round(b.sum / b.count) : 0,
        count: b.count,
        totalCost: b.sum,
        color: b.color
      })),
      deviceCohortAvg: hfAnyDeviceCount > 0 ? Math.round(hfAnyDeviceSum / hfAnyDeviceCount) : 0,
      deviceCohortCount: hfAnyDeviceCount,
      nonDeviceAvg: deviceBuckets['Medical Therapy Only'].count > 0
        ? Math.round(deviceBuckets['Medical Therapy Only'].sum / deviceBuckets['Medical Therapy Only'].count)
        : 0,
      nonDeviceCount: deviceBuckets['Medical Therapy Only'].count,
      maceAvgCost: deviceBuckets['MACE Complicated Stay'].count > 0
        ? Math.round(deviceBuckets['MACE Complicated Stay'].sum / deviceBuckets['MACE Complicated Stay'].count)
        : 0,
      maceMultiplier: (hfNonMaceCount > 0 && deviceBuckets['MACE Complicated Stay'].count > 0 && (hfNonMaceSum / hfNonMaceCount) > 0)
        ? Number(((deviceBuckets['MACE Complicated Stay'].sum / deviceBuckets['MACE Complicated Stay'].count) / (hfNonMaceSum / hfNonMaceCount)).toFixed(1))
        : 0
    },
    costByGdmtAdherence: gdmtBrackets.map(b => {
      const item = gdmtMap[b.bracket];
      return {
        bracket: b.bracket,
        avgCost: item.count > 0 ? Math.round(item.sum / item.count) : 0,
        count: item.count,
        totalCost: item.sum,
        color: b.color
      };
    })
  };

  const isYesVal = v => v === 'Yes' || v === '1' || v === 1 || v === true;

  // Graph 2: Cost by Culprit Vessel & Procedural Acuity (LAD vs RCA vs LCx vs Multivessel)
  const vesselBuckets = {
    LAD: { sum: 0, count: 0, pamiSum: 0, pamiCount: 0, nonPamiSum: 0, nonPamiCount: 0 },
    RCA: { sum: 0, count: 0, pamiSum: 0, pamiCount: 0, nonPamiSum: 0, nonPamiCount: 0 },
    LCx: { sum: 0, count: 0, pamiSum: 0, pamiCount: 0, nonPamiSum: 0, nonPamiCount: 0 },
    Multivessel: { sum: 0, count: 0, pamiSum: 0, pamiCount: 0, nonPamiSum: 0, nonPamiCount: 0 },
    'Conservative / Non-PCI': { sum: 0, count: 0, pamiSum: 0, pamiCount: 0, nonPamiSum: 0, nonPamiCount: 0 }
  };

  acsFinRows.forEach(r => {
    const cost = Number(r.total_cost || 0);
    if (cost <= 0) return;
    const lad = isYesVal(r.vessel_lad);
    const rca = isYesVal(r.vessel_rca);
    const lcx = isYesVal(r.vessel_lcx);
    const lmca = isYesVal(r.vessel_lmca);
    const majorCount = (lad ? 1 : 0) + (rca ? 1 : 0) + (lcx ? 1 : 0) + (lmca ? 1 : 0);

    let bucketKey = 'Conservative / Non-PCI';
    if (lmca || majorCount > 1) bucketKey = 'Multivessel';
    else if (lad) bucketKey = 'LAD';
    else if (rca) bucketKey = 'RCA';
    else if (lcx) bucketKey = 'LCx';

    const b = vesselBuckets[bucketKey];
    b.sum += cost;
    b.count++;
    if (isYesVal(r.pami)) {
      b.pamiSum += cost;
      b.pamiCount++;
    } else {
      b.nonPamiSum += cost;
      b.nonPamiCount++;
    }
  });

  const costByCulpritVessel = ['LAD', 'RCA', 'LCx', 'Multivessel', ...(vesselBuckets['Conservative / Non-PCI'].count > 0 ? ['Conservative / Non-PCI'] : [])].map(key => {
    const b = vesselBuckets[key];
    return {
      vessel: key,
      avgCost: b.count > 0 ? Math.round(b.sum / b.count) : 0,
      pamiAvgCost: b.pamiCount > 0 ? Math.round(b.pamiSum / b.pamiCount) : 0,
      nonPamiAvgCost: b.nonPamiCount > 0 ? Math.round(b.nonPamiSum / b.nonPamiCount) : 0,
      totalCost: b.sum,
      count: b.count,
      pamiCount: b.pamiCount,
      nonPamiCount: b.nonPamiCount,
      pamiPct: b.count > 0 ? Number(((b.pamiCount / b.count) * 100).toFixed(1)) : 0
    };
  });

  // Graph 3: Risk-Adjusted Cost by TIMI Risk Tier (Low vs Medium vs High Risk)
  const timiTierBuckets = {
    'Low Risk': { sum: 0, count: 0, stemiSum: 0, stemiCount: 0, nstemiSum: 0, nstemiCount: 0 },
    'Medium Risk': { sum: 0, count: 0, stemiSum: 0, stemiCount: 0, nstemiSum: 0, nstemiCount: 0 },
    'High Risk': { sum: 0, count: 0, stemiSum: 0, stemiCount: 0, nstemiSum: 0, nstemiCount: 0 }
  };

  acsFinRows.forEach(r => {
    const cost = Number(r.total_cost || 0);
    if (cost <= 0) return;
    const score = Number(r.timi_total_score ?? 0);
    const tier = r.registry === 'STEMI'
      ? (score <= 3 ? 'Low Risk' : score <= 7 ? 'Medium Risk' : 'High Risk')
      : (score <= 5 ? 'Low Risk' : score <= 11 ? 'Medium Risk' : 'High Risk');

    const t = timiTierBuckets[tier];
    t.sum += cost;
    t.count++;
    if (r.registry === 'STEMI') {
      t.stemiSum += cost;
      t.stemiCount++;
    } else {
      t.nstemiSum += cost;
      t.nstemiCount++;
    }
  });

  const costByTimiTier = ['Low Risk', 'Medium Risk', 'High Risk'].map(tier => {
    const t = timiTierBuckets[tier];
    return {
      tier,
      avgCost: t.count > 0 ? Math.round(t.sum / t.count) : 0,
      stemiAvgCost: t.stemiCount > 0 ? Math.round(t.stemiSum / t.stemiCount) : 0,
      nstemiAvgCost: t.nstemiCount > 0 ? Math.round(t.nstemiSum / t.nstemiCount) : 0,
      totalCost: t.sum,
      count: t.count,
      stemiCount: t.stemiCount,
      nstemiCount: t.nstemiCount
    };
  });

  // Graph 4: Average Cost & Revenue Realization by Payer Scheme (All 3 Registries: HF, STEMI, NSTEMI)
  const payerSchemeBuckets = {
    Insurance: { sum: 0, count: 0, color: '#2563eb' },
    Arogyasree: { sum: 0, count: 0, color: '#0d9488' },
    Govt: { sum: 0, count: 0, color: '#d97706' },
    Cash: { sum: 0, count: 0, color: '#64748b' }
  };

  [...acsFinRows, ...hfFinRows].forEach(r => {
    const cost = Number(r.total_cost || 0);
    if (cost <= 0) return;
    const m = String(r.payer_mode || '').trim().toLowerCase();
    let scheme = 'Cash';
    if (m.includes('private') || m.includes('insurance') || m.includes('tpa')) scheme = 'Insurance';
    else if (m.includes('arogya')) scheme = 'Arogyasree';
    else if (m.includes('gov') || m.includes('cghs') || m.includes('echs')) scheme = 'Govt';

    payerSchemeBuckets[scheme].sum += cost;
    payerSchemeBuckets[scheme].count++;
  });

  const totalRealizedAll = Object.values(payerSchemeBuckets).reduce((s, v) => s + v.sum, 0) || 1;
  const costAndRevenueByPayer = ['Insurance', 'Arogyasree', 'Govt', 'Cash'].map(scheme => {
    const p = payerSchemeBuckets[scheme];
    return {
      scheme,
      avgCost: p.count > 0 ? Math.round(p.sum / p.count) : 0,
      totalRevenue: p.sum,
      count: p.count,
      sharePct: Number(((p.sum / totalRealizedAll) * 100).toFixed(1)),
      color: p.color
    };
  });

  // Payer Mix Distribution aligned to the exact same billed encounters (total_cost > 0)
  const govCnt = payerSchemeBuckets.Govt.count;
  const insCnt = payerSchemeBuckets.Insurance.count;
  const aroCnt = payerSchemeBuckets.Arogyasree.count;
  const directCnt = payerSchemeBuckets.Cash.count;
  const billedPayerTotal = govCnt + insCnt + aroCnt + directCnt;
  const costByPayer = [
    { name: 'Government Reimbursement', value: billedPayerTotal > 0 ? Number(((govCnt / billedPayerTotal) * 100).toFixed(1)) : 0, count: govCnt, color: '#d97706' },
    { name: 'Private Insurance', value: billedPayerTotal > 0 ? Number(((insCnt / billedPayerTotal) * 100).toFixed(1)) : 0, count: insCnt, color: '#2563eb' },
    { name: 'Arogyasree', value: billedPayerTotal > 0 ? Number(((aroCnt / billedPayerTotal) * 100).toFixed(1)) : 0, count: aroCnt, color: '#0d9488' },
    { name: 'Direct / Cash', value: billedPayerTotal > 0 ? Number(((directCnt / billedPayerTotal) * 100).toFixed(1)) : 0, count: directCnt, color: '#64748b' }
  ];

  // 8. 30-Day Readmission Rates
  const readmQuery = `
    WITH HfAdm AS (
      SELECT hr.reg_patient_id, hr.hf_id, ha.visit_date, ha.discharge_date,
             LAG(ha.discharge_date) OVER (PARTITION BY hr.reg_patient_id ORDER BY ha.visit_date, hr.hf_id) as prev_discharge
      FROM dbo.hf_registry hr
      JOIN dbo.hf_administrative ha ON hr.hf_id = ha.hf_id
      WHERE ${hfActive('hr')}
        AND ha.visit_date IS NOT NULL
        AND UPPER(ISNULL(ha.visit_type, '')) NOT LIKE '%OUTPATIENT%'
        AND UPPER(ISNULL(ha.visit_type, '')) NOT IN ('OP', 'HOME')
    ),
    StemiAdm AS (
      SELECT s.reg_patient_id, s.stemi_id, s.admission_date, s.discharge_date,
             LAG(s.discharge_date) OVER (PARTITION BY s.reg_patient_id ORDER BY s.admission_date, s.stemi_id) as prev_discharge
      FROM dbo.stemi_registry s
      WHERE ${stemiActive('s')} AND s.admission_date IS NOT NULL
    ),
    NstemiAdm AS (
      SELECT n.reg_patient_id, n.nstemi_id, n.admission_date, n.discharge_date,
             LAG(n.discharge_date) OVER (PARTITION BY n.reg_patient_id ORDER BY n.admission_date, n.nstemi_id) as prev_discharge
      FROM dbo.nstemi_registry n
      WHERE ${nstemiActive('n')} AND n.admission_date IS NOT NULL
    )
    SELECT
      (SELECT COUNT(*) FROM HfAdm) as hf_total,
      (SELECT COUNT(*) FROM HfAdm WHERE prev_discharge IS NOT NULL AND DATEDIFF(day, prev_discharge, visit_date) BETWEEN 1 AND 30) as hf_readm_30d,
      (SELECT COUNT(*) FROM StemiAdm) as stemi_total,
      (SELECT COUNT(*) FROM StemiAdm WHERE prev_discharge IS NOT NULL AND DATEDIFF(day, prev_discharge, admission_date) BETWEEN 1 AND 30) as stemi_readm_30d,
      (SELECT COUNT(*) FROM NstemiAdm) as nstemi_total,
      (SELECT COUNT(*) FROM NstemiAdm WHERE prev_discharge IS NOT NULL AND DATEDIFF(day, prev_discharge, admission_date) BETWEEN 1 AND 30) as nstemi_readm_30d;
  `;
  const readmRes = await pool.request().query(readmQuery);
  const readmRow = readmRes.recordset[0] || {};

  const hfReadmTotal = Number(readmRow.hf_total || 0);
  const hfReadmCount = Number(readmRow.hf_readm_30d || 0);
  const hfReadmissionRate = hfReadmTotal > 0 ? ((hfReadmCount / hfReadmTotal) * 100).toFixed(1) : '0.0';

  const stemiReadmTotal = Number(readmRow.stemi_total || 0);
  const stemiReadmCount = Number(readmRow.stemi_readm_30d || 0);
  const stemiReadmissionRate = stemiReadmTotal > 0 ? ((stemiReadmCount / stemiReadmTotal) * 100).toFixed(1) : '0.0';

  const nstemiReadmTotal = Number(readmRow.nstemi_total || 0);
  const nstemiReadmCount = Number(readmRow.nstemi_readm_30d || 0);
  const nstemiReadmissionRate = nstemiReadmTotal > 0 ? ((nstemiReadmCount / nstemiReadmTotal) * 100).toFixed(1) : '0.0';

  const totalReadmCount = hfReadmCount + stemiReadmCount + nstemiReadmCount;
  const totalReadmDenom = hfReadmTotal + stemiReadmTotal + nstemiReadmTotal;
  const overallReadmissionRate = totalReadmDenom > 0 ? ((totalReadmCount / totalReadmDenom) * 100).toFixed(1) : '0.0';

  // =========================================================================
  // 9. SECTION 2: DEMOGRAPHICS DATASETS (100% MSSQL DB DRIVEN)
  // =========================================================================

  // Age Distribution (Based on Unique Patients in Each Registry)
  const ageQ = `
    WITH UniqueHfPts AS (
      SELECT 
        hr.reg_patient_id,
        COALESCE(MAX(TRY_CAST(e.age AS FLOAT)), DATEDIFF(YEAR, MAX(p.date_of_birth), GETDATE())) as age
      FROM dbo.hf_registry hr
      LEFT JOIN dbo.hf_gdmt_evaluation e ON e.hf_id = hr.hf_id
      LEFT JOIN dbo.patient_demographics p ON p.reg_patient_id = hr.reg_patient_id
      WHERE ${hfActive('hr')} AND hr.reg_patient_id IS NOT NULL
      GROUP BY hr.reg_patient_id
    ),
    UniqueStemiPts AS (
      SELECT 
        sr.reg_patient_id,
        DATEDIFF(YEAR, MAX(p.date_of_birth), GETDATE()) as age
      FROM dbo.stemi_registry sr
      LEFT JOIN dbo.patient_demographics p ON p.reg_patient_id = sr.reg_patient_id
      WHERE ${stemiActive('sr')} AND sr.reg_patient_id IS NOT NULL
      GROUP BY sr.reg_patient_id
    ),
    UniqueNstemiPts AS (
      SELECT 
        nr.reg_patient_id,
        DATEDIFF(YEAR, MAX(p.date_of_birth), GETDATE()) as age
      FROM dbo.nstemi_registry nr
      LEFT JOIN dbo.patient_demographics p ON p.reg_patient_id = nr.reg_patient_id
      WHERE ${nstemiActive('nr')} AND nr.reg_patient_id IS NOT NULL
      GROUP BY nr.reg_patient_id
    ),
    AllPts AS (
      SELECT 'HF' as registry, age FROM UniqueHfPts
      UNION ALL
      SELECT 'STEMI' as registry, age FROM UniqueStemiPts
      UNION ALL
      SELECT 'NSTEMI' as registry, age FROM UniqueNstemiPts
    )
    SELECT
      registry,
      COUNT(*) as total_pts,
      SUM(CASE WHEN age < 50 THEN 1 ELSE 0 END) as c_lt_50,
      ROUND(SUM(CASE WHEN age < 50 THEN 1.0 ELSE 0 END) / NULLIF(COUNT(CASE WHEN age IS NOT NULL THEN 1 END), 0) * 100.0, 1) as lt_50,
      SUM(CASE WHEN age >= 50 AND age <= 60 THEN 1 ELSE 0 END) as c_50_60,
      ROUND(SUM(CASE WHEN age >= 50 AND age <= 60 THEN 1.0 ELSE 0 END) / NULLIF(COUNT(CASE WHEN age IS NOT NULL THEN 1 END), 0) * 100.0, 1) as b_50_60,
      SUM(CASE WHEN age >= 61 AND age <= 70 THEN 1 ELSE 0 END) as c_61_70,
      ROUND(SUM(CASE WHEN age >= 61 AND age <= 70 THEN 1.0 ELSE 0 END) / NULLIF(COUNT(CASE WHEN age IS NOT NULL THEN 1 END), 0) * 100.0, 1) as b_61_70,
      SUM(CASE WHEN age > 70 THEN 1 ELSE 0 END) as c_gt_70,
      ROUND(SUM(CASE WHEN age > 70 THEN 1.0 ELSE 0 END) / NULLIF(COUNT(CASE WHEN age IS NOT NULL THEN 1 END), 0) * 100.0, 1) as gt_70
    FROM AllPts
    GROUP BY registry;
  `;
  const ageRes = await pool.request().query(ageQ);
  const hfAge = ageRes.recordset.find(r => r.registry === 'HF') || {};
  const stemiAge = ageRes.recordset.find(r => r.registry === 'STEMI') || {};
  const nstemiAge = ageRes.recordset.find(r => r.registry === 'NSTEMI') || {};

  const ageDistribution = [
    { bracket: '<50 yrs', HF: Number(hfAge.lt_50 || 0), HF_count: Number(hfAge.c_lt_50 || 0), STEMI: Number(stemiAge.lt_50 || 0), STEMI_count: Number(stemiAge.c_lt_50 || 0), NSTEMI: Number(nstemiAge.lt_50 || 0), NSTEMI_count: Number(nstemiAge.c_lt_50 || 0) },
    { bracket: '50-60 yrs', HF: Number(hfAge.b_50_60 || 0), HF_count: Number(hfAge.c_50_60 || 0), STEMI: Number(stemiAge.b_50_60 || 0), STEMI_count: Number(stemiAge.c_50_60 || 0), NSTEMI: Number(nstemiAge.b_50_60 || 0), NSTEMI_count: Number(nstemiAge.c_50_60 || 0) },
    { bracket: '61-70 yrs', HF: Number(hfAge.b_61_70 || 0), HF_count: Number(hfAge.c_61_70 || 0), STEMI: Number(stemiAge.b_61_70 || 0), STEMI_count: Number(stemiAge.c_61_70 || 0), NSTEMI: Number(nstemiAge.b_61_70 || 0), NSTEMI_count: Number(nstemiAge.c_61_70 || 0) },
    { bracket: '>70 yrs', HF: Number(hfAge.gt_70 || 0), HF_count: Number(hfAge.c_gt_70 || 0), STEMI: Number(stemiAge.gt_70 || 0), STEMI_count: Number(stemiAge.c_gt_70 || 0), NSTEMI: Number(nstemiAge.gt_70 || 0), NSTEMI_count: Number(nstemiAge.c_gt_70 || 0) }
  ];

  // Gender Distribution (Based on Unique Patients in Each Registry)
  const genderQ = `
    WITH UniqueHfPts AS (
      SELECT 
        hr.reg_patient_id,
        MAX(p.gender) as gender
      FROM dbo.hf_registry hr
      LEFT JOIN dbo.patient_demographics p ON p.reg_patient_id = hr.reg_patient_id
      WHERE ${hfActive('hr')} AND hr.reg_patient_id IS NOT NULL
      GROUP BY hr.reg_patient_id
    ),
    UniqueStemiPts AS (
      SELECT 
        sr.reg_patient_id,
        MAX(p.gender) as gender
      FROM dbo.stemi_registry sr
      LEFT JOIN dbo.patient_demographics p ON p.reg_patient_id = sr.reg_patient_id
      WHERE ${stemiActive('sr')} AND sr.reg_patient_id IS NOT NULL
      GROUP BY sr.reg_patient_id
    ),
    UniqueNstemiPts AS (
      SELECT 
        nr.reg_patient_id,
        MAX(p.gender) as gender
      FROM dbo.nstemi_registry nr
      LEFT JOIN dbo.patient_demographics p ON p.reg_patient_id = nr.reg_patient_id
      WHERE ${nstemiActive('nr')} AND nr.reg_patient_id IS NOT NULL
      GROUP BY nr.reg_patient_id
    )
    SELECT 
      'Heart Failure' as registry,
      COUNT(*) as total_patients,
      SUM(CASE WHEN gender IN ('Male', 'M') THEN 1 ELSE 0 END) as Male_count,
      SUM(CASE WHEN gender IN ('Female', 'F') THEN 1 ELSE 0 END) as Female_count,
      ROUND(SUM(CASE WHEN gender IN ('Male', 'M') THEN 1.0 ELSE 0 END) / NULLIF(COUNT(*), 0) * 100.0, 1) as Male,
      ROUND(SUM(CASE WHEN gender IN ('Female', 'F') THEN 1.0 ELSE 0 END) / NULLIF(COUNT(*), 0) * 100.0, 1) as Female
    FROM UniqueHfPts
    UNION ALL
    SELECT 
      'STEMI' as registry,
      COUNT(*) as total_patients,
      SUM(CASE WHEN gender IN ('Male', 'M') THEN 1 ELSE 0 END) as Male_count,
      SUM(CASE WHEN gender IN ('Female', 'F') THEN 1 ELSE 0 END) as Female_count,
      ROUND(SUM(CASE WHEN gender IN ('Male', 'M') THEN 1.0 ELSE 0 END) / NULLIF(COUNT(*), 0) * 100.0, 1) as Male,
      ROUND(SUM(CASE WHEN gender IN ('Female', 'F') THEN 1.0 ELSE 0 END) / NULLIF(COUNT(*), 0) * 100.0, 1) as Female
    FROM UniqueStemiPts
    UNION ALL
    SELECT 
      'NSTEMI' as registry,
      COUNT(*) as total_patients,
      SUM(CASE WHEN gender IN ('Male', 'M') THEN 1 ELSE 0 END) as Male_count,
      SUM(CASE WHEN gender IN ('Female', 'F') THEN 1 ELSE 0 END) as Female_count,
      ROUND(SUM(CASE WHEN gender IN ('Male', 'M') THEN 1.0 ELSE 0 END) / NULLIF(COUNT(*), 0) * 100.0, 1) as Male,
      ROUND(SUM(CASE WHEN gender IN ('Female', 'F') THEN 1.0 ELSE 0 END) / NULLIF(COUNT(*), 0) * 100.0, 1) as Female
    FROM UniqueNstemiPts;
  `;
  const genderRes = await pool.request().query(genderQ);
  const genderDistribution = genderRes.recordset.map(r => ({
    registry: r.registry,
    totalPatients: Number(r.total_patients || 0),
    Male: Number(r.Male || 0),
    Female: Number(r.Female || 0),
    Male_count: Number(r.Male_count || 0),
    Female_count: Number(r.Female_count || 0)
  }));

  // Multimorbidity Overlap (4 Categories)
  const overlapQ = `
    WITH HF_Pts AS (SELECT DISTINCT reg_patient_id FROM dbo.hf_registry hr WHERE ${hfActive('hr')} AND reg_patient_id IS NOT NULL),
    STEMI_Pts AS (SELECT DISTINCT reg_patient_id FROM dbo.stemi_registry s WHERE ${stemiActive('s')} AND reg_patient_id IS NOT NULL),
    NSTEMI_Pts AS (SELECT DISTINCT reg_patient_id FROM dbo.nstemi_registry n WHERE ${nstemiActive('n')} AND reg_patient_id IS NOT NULL)
    SELECT
      (SELECT COUNT(*) FROM HF_Pts h INNER JOIN STEMI_Pts s ON h.reg_patient_id = s.reg_patient_id) as hf_stemi,
      (SELECT COUNT(*) FROM STEMI_Pts s INNER JOIN NSTEMI_Pts n ON s.reg_patient_id = n.reg_patient_id) as stemi_nstemi,
      (SELECT COUNT(*) FROM HF_Pts h INNER JOIN NSTEMI_Pts n ON h.reg_patient_id = n.reg_patient_id) as hf_nstemi,
      (SELECT COUNT(*) FROM HF_Pts h INNER JOIN STEMI_Pts s ON h.reg_patient_id = s.reg_patient_id INNER JOIN NSTEMI_Pts n ON s.reg_patient_id = n.reg_patient_id) as all_three;
  `;
  const overlapRes = await pool.request().query(overlapQ);
  const ovRow = overlapRes.recordset[0] || {};
  const patientOverlap = [
    { name: 'HF & STEMI', patients: Number(ovRow.hf_stemi || 0), fill: '#2563eb' },
    { name: 'STEMI & NSTEMI', patients: Number(ovRow.stemi_nstemi || 0), fill: '#d97706' },
    { name: 'HF & NSTEMI', patients: Number(ovRow.hf_nstemi || 0), fill: '#7c3aed' },
    { name: 'All Three', patients: Number(ovRow.all_three || 0), fill: '#059669' }
  ];

  // ACS Presentation Profile (STEMI vs NSTEMI)
  const presQ = `
    SELECT 
      'STEMI' as registry,
      COUNT(*) as total_cases,
      SUM(CASE WHEN typical_angina IN ('Yes', '1') THEN 1 ELSE 0 END) as typ_count,
      ROUND(SUM(CASE WHEN typical_angina IN ('Yes', '1') THEN 1.0 ELSE 0 END) / NULLIF(COUNT(*), 0) * 100.0, 1) as typ_angina,
      SUM(CASE WHEN atypical_chest_pain IN ('Yes', '1') THEN 1 ELSE 0 END) as atyp_count,
      ROUND(SUM(CASE WHEN atypical_chest_pain IN ('Yes', '1') THEN 1.0 ELSE 0 END) / NULLIF(COUNT(*), 0) * 100.0, 1) as atyp_pain,
      SUM(CASE WHEN breathlessness IN ('Yes', '1') THEN 1 ELSE 0 END) as breath_count,
      ROUND(SUM(CASE WHEN breathlessness IN ('Yes', '1') THEN 1.0 ELSE 0 END) / NULLIF(COUNT(*), 0) * 100.0, 1) as breath,
      SUM(CASE WHEN syncope_presyncope IN ('Yes', '1') THEN 1 ELSE 0 END) as sync_count,
      ROUND(SUM(CASE WHEN syncope_presyncope IN ('Yes', '1') THEN 1.0 ELSE 0 END) / NULLIF(COUNT(*), 0) * 100.0, 1) as sync
    FROM dbo.stemi_clinical_assessment ca
    JOIN dbo.stemi_registry sr ON sr.stemi_id = ca.stemi_id
    WHERE ${stemiActive('sr')}
    UNION ALL
    SELECT 
      'NSTEMI' as registry,
      COUNT(*) as total_cases,
      SUM(CASE WHEN typical_angina IN ('Yes', '1') THEN 1 ELSE 0 END) as typ_count,
      ROUND(SUM(CASE WHEN typical_angina IN ('Yes', '1') THEN 1.0 ELSE 0 END) / NULLIF(COUNT(*), 0) * 100.0, 1) as typ_angina,
      SUM(CASE WHEN atypical_chest_pain IN ('Yes', '1') THEN 1 ELSE 0 END) as atyp_count,
      ROUND(SUM(CASE WHEN atypical_chest_pain IN ('Yes', '1') THEN 1.0 ELSE 0 END) / NULLIF(COUNT(*), 0) * 100.0, 1) as atyp_pain,
      SUM(CASE WHEN breathlessness IN ('Yes', '1') THEN 1 ELSE 0 END) as breath_count,
      ROUND(SUM(CASE WHEN breathlessness IN ('Yes', '1') THEN 1.0 ELSE 0 END) / NULLIF(COUNT(*), 0) * 100.0, 1) as breath,
      SUM(CASE WHEN syncope_presyncope IN ('Yes', '1') THEN 1 ELSE 0 END) as sync_count,
      ROUND(SUM(CASE WHEN syncope_presyncope IN ('Yes', '1') THEN 1.0 ELSE 0 END) / NULLIF(COUNT(*), 0) * 100.0, 1) as sync
    FROM dbo.nstemi_clinical_assessment ca
    JOIN dbo.nstemi_registry nr ON nr.nstemi_id = ca.nstemi_id
    WHERE ${nstemiActive('nr')};
  `;
  const presRes = await pool.request().query(presQ);
  const stemiPres = presRes.recordset.find(r => r.registry === 'STEMI') || {};
  const nstemiPres = presRes.recordset.find(r => r.registry === 'NSTEMI') || {};

  const presentationComparison = [
    { presentation: 'Typical angina', STEMI: Number(stemiPres.typ_angina || 0), STEMI_count: Number(stemiPres.typ_count || 0), NSTEMI: Number(nstemiPres.typ_angina || 0), NSTEMI_count: Number(nstemiPres.typ_count || 0), STEMI_total: Number(stemiPres.total_cases || 0), NSTEMI_total: Number(nstemiPres.total_cases || 0) },
    { presentation: 'Atypical chest pain', STEMI: Number(stemiPres.atyp_pain || 0), STEMI_count: Number(stemiPres.atyp_count || 0), NSTEMI: Number(nstemiPres.atyp_pain || 0), NSTEMI_count: Number(nstemiPres.atyp_count || 0), STEMI_total: Number(stemiPres.total_cases || 0), NSTEMI_total: Number(nstemiPres.total_cases || 0) },
    { presentation: 'Breathlessness', STEMI: Number(stemiPres.breath || 0), STEMI_count: Number(stemiPres.breath_count || 0), NSTEMI: Number(nstemiPres.breath || 0), NSTEMI_count: Number(nstemiPres.breath_count || 0), STEMI_total: Number(stemiPres.total_cases || 0), NSTEMI_total: Number(nstemiPres.total_cases || 0) },
    { presentation: 'Syncope/ Pre-syncope', STEMI: Number(stemiPres.sync || 0), STEMI_count: Number(stemiPres.sync_count || 0), NSTEMI: Number(nstemiPres.sync || 0), NSTEMI_count: Number(nstemiPres.sync_count || 0), STEMI_total: Number(stemiPres.total_cases || 0), NSTEMI_total: Number(nstemiPres.total_cases || 0) }
  ];

  // =========================================================================
  // 10. SECTION 5: RISK STRATIFICATION & TIMI TIER DISTRIBUTION
  // =========================================================================

  // TIMI Score Distribution
  const timiQ = `
    SELECT 
      'STEMI' as registry,
      COUNT(*) as total,
      ROUND(AVG(CAST(timi_total_score AS FLOAT)), 1) as avg_score,
      ROUND(SUM(CASE WHEN timi_total_score < 3 THEN 1.0 ELSE 0 END) / NULLIF(COUNT(*), 0) * 100.0, 1) as low_pct,
      ROUND(SUM(CASE WHEN timi_total_score BETWEEN 3 AND 5 THEN 1.0 ELSE 0 END) / NULLIF(COUNT(*), 0) * 100.0, 1) as med_pct,
      ROUND(SUM(CASE WHEN timi_total_score > 5 THEN 1.0 ELSE 0 END) / NULLIF(COUNT(*), 0) * 100.0, 1) as high_pct
    FROM dbo.stemi_clinical_assessment ca
    JOIN dbo.stemi_registry sr ON sr.stemi_id = ca.stemi_id
    WHERE ${stemiActive('sr')} AND timi_total_score IS NOT NULL
    UNION ALL
    SELECT 
      'NSTEMI' as registry,
      COUNT(*) as total,
      ROUND(AVG(CAST(timi_total_score AS FLOAT)), 1) as avg_score,
      ROUND(SUM(CASE WHEN timi_total_score < 2 THEN 1.0 ELSE 0 END) / NULLIF(COUNT(*), 0) * 100.0, 1) as low_pct,
      ROUND(SUM(CASE WHEN timi_total_score BETWEEN 2 AND 4 THEN 1.0 ELSE 0 END) / NULLIF(COUNT(*), 0) * 100.0, 1) as med_pct,
      ROUND(SUM(CASE WHEN timi_total_score > 4 THEN 1.0 ELSE 0 END) / NULLIF(COUNT(*), 0) * 100.0, 1) as high_pct
    FROM dbo.nstemi_clinical_assessment ca
    JOIN dbo.nstemi_registry nr ON nr.nstemi_id = ca.nstemi_id
    WHERE ${nstemiActive('nr')} AND timi_total_score IS NOT NULL;
  `;
  const timiRes = await pool.request().query(timiQ);
  const sTimi = timiRes.recordset.find(r => r.registry === 'STEMI') || {};
  const nTimi = timiRes.recordset.find(r => r.registry === 'NSTEMI') || {};

  const timiRiskDistribution = {
    stemi: {
      total: Number(sTimi.total || 0),
      avg: Number(sTimi.avg_score || 0),
      lowPct: Number(sTimi.low_pct || 0),
      medPct: Number(sTimi.med_pct || 0),
      highPct: Number(sTimi.high_pct || 0)
    },
    nstemi: {
      total: Number(nTimi.total || 0),
      avg: Number(nTimi.avg_score || 0),
      lowPct: Number(nTimi.low_pct || 0),
      medPct: Number(nTimi.med_pct || 0),
      highPct: Number(nTimi.high_pct || 0)
    }
  };

  // HF Risk Factors (Alive vs Deceased)
  const hfRiskQ = `
    WITH HFCohort AS (
      SELECT 
        hr.hf_id,
        CASE WHEN e.is_death = 1 OR fa.mace_death IN ('Yes', '1') OR fa.death_home IN ('Yes', '1') OR fa.death_hospital IN ('Yes', '1') THEN 1 ELSE 0 END AS is_deceased,
        CASE WHEN TRY_CAST(e.ef_percent AS FLOAT) < 40 OR TRY_CAST(ci.echo_ef AS FLOAT) < 40 OR fa.hfref IN ('Yes', '1') THEN 1 ELSE 0 END AS has_hfref,
        CASE WHEN e.has_ckd = 1 OR fa.renal_failure IN ('Yes', '1') OR p.renal_failure IN ('Yes', '1') OR TRY_CAST(lt.creatinine_result AS FLOAT) > 2.0 THEN 1 ELSE 0 END AS has_ckd,
        CASE WHEN e.has_htn = 1 OR fa.hypertension IN ('Yes', '1') OR p.hypertension IN ('Yes', '1') THEN 1 ELSE 0 END AS has_htn,
        CASE WHEN e.has_dm = 1 OR fa.diabetes_mellitus IN ('Yes', '1') OR p.diabetes IN ('Yes', '1') THEN 1 ELSE 0 END AS has_dm,
        CASE WHEN e.has_cad = 1 OR fa.cad IN ('Yes', '1') OR CAST(ia.history_past_mi AS NVARCHAR(10)) IN ('Yes', '1') THEN 1 ELSE 0 END AS has_cad,
        CASE WHEN fa.anemia IN ('Yes', '1') OR TRY_CAST(lt.hb_result AS FLOAT) < 11.0 THEN 1 ELSE 0 END AS has_anemia,
        CASE WHEN TRY_CAST(ia.heart_rate AS FLOAT) > 90 THEN 1 ELSE 0 END AS has_hr_gt_90,
        CASE WHEN TRY_CAST(ia.systolic_bp_sitting AS FLOAT) < 100 THEN 1 ELSE 0 END AS has_sbp_lt_100,
        CASE WHEN fa.nyha_class_3 IN ('Yes', '1') OR fa.nyha_class_4 IN ('Yes', '1') OR e.nyha_class IN ('Class III', 'Class IV', 'III', 'IV', '3', '4') THEN 1 ELSE 0 END AS has_nyha_3_4,
        CASE WHEN TRY_CAST(e.age AS FLOAT) >= 65 OR ${exactAgeSql('p.date_of_birth')} >= 65 THEN 1 ELSE 0 END AS has_age_ge_65,
        CASE WHEN fa.af_permanent IN ('Yes', '1') OR fa.af_paroxysmal IN ('Yes', '1') OR fa.af_persistent IN ('Yes', '1') OR CAST(ci.ecg_rhythm_af AS NVARCHAR(10)) IN ('Yes', '1') THEN 1 ELSE 0 END AS has_af,
        CASE WHEN CAST(ci.mitral_regurgitation_2plus AS NVARCHAR(10)) IN ('Yes', '1') OR CAST(ci.mitral_regurgitation_3plus AS NVARCHAR(10)) IN ('Yes', '1') OR CAST(ci.mitral_regurgitation_4plus AS NVARCHAR(10)) IN ('Yes', '1') THEN 1 ELSE 0 END AS has_mr,
        CASE WHEN TRY_CAST(lt.bnp_result AS FLOAT) > 400 OR TRY_CAST(lt.nt_pro_bnp_result AS FLOAT) > 1000 THEN 1 ELSE 0 END AS has_elevated_bnp,
        CASE WHEN TRY_CAST(lt.sodium_result AS FLOAT) < 135 THEN 1 ELSE 0 END AS has_hyponatremia
      FROM dbo.hf_registry hr
      LEFT JOIN dbo.hf_gdmt_evaluation e ON e.hf_id = hr.hf_id
      LEFT JOIN dbo.patient_demographics p ON p.reg_patient_id = hr.reg_patient_id
      LEFT JOIN dbo.hf_final_clinical_assessment fa ON fa.hf_id = hr.hf_id
      LEFT JOIN dbo.hf_initial_assessment ia ON ia.hf_id = hr.hf_id
      LEFT JOIN dbo.hf_cardiac_investigations ci ON ci.hf_id = hr.hf_id
      LEFT JOIN dbo.hf_lab_tests lt ON lt.hf_id = hr.hf_id
      WHERE ${hfActive('hr')}
    ),
    CohortDenom AS (
      SELECT 
        NULLIF(SUM(CASE WHEN is_deceased = 0 THEN 1 ELSE 0 END), 0) AS total_alive,
        NULLIF(SUM(CASE WHEN is_deceased = 1 THEN 1 ELSE 0 END), 0) AS total_deceased
      FROM HFCohort
    )
    SELECT 
      d.total_alive, d.total_deceased,
      SUM(CASE WHEN h.is_deceased = 0 AND h.has_hfref = 1 THEN 1 ELSE 0 END) as alive_hfref,
      SUM(CASE WHEN h.is_deceased = 1 AND h.has_hfref = 1 THEN 1 ELSE 0 END) as dead_hfref,
      SUM(CASE WHEN h.is_deceased = 0 AND h.has_ckd = 1 THEN 1 ELSE 0 END) as alive_ckd,
      SUM(CASE WHEN h.is_deceased = 1 AND h.has_ckd = 1 THEN 1 ELSE 0 END) as dead_ckd,
      SUM(CASE WHEN h.is_deceased = 0 AND h.has_htn = 1 THEN 1 ELSE 0 END) as alive_htn,
      SUM(CASE WHEN h.is_deceased = 1 AND h.has_htn = 1 THEN 1 ELSE 0 END) as dead_htn,
      SUM(CASE WHEN h.is_deceased = 0 AND h.has_dm = 1 THEN 1 ELSE 0 END) as alive_dm,
      SUM(CASE WHEN h.is_deceased = 1 AND h.has_dm = 1 THEN 1 ELSE 0 END) as dead_dm,
      SUM(CASE WHEN h.is_deceased = 0 AND h.has_cad = 1 THEN 1 ELSE 0 END) as alive_cad,
      SUM(CASE WHEN h.is_deceased = 1 AND h.has_cad = 1 THEN 1 ELSE 0 END) as dead_cad,
      SUM(CASE WHEN h.is_deceased = 0 AND h.has_anemia = 1 THEN 1 ELSE 0 END) as alive_anemia,
      SUM(CASE WHEN h.is_deceased = 1 AND h.has_anemia = 1 THEN 1 ELSE 0 END) as dead_anemia,
      SUM(CASE WHEN h.is_deceased = 0 AND h.has_hr_gt_90 = 1 THEN 1 ELSE 0 END) as alive_hr_gt_90,
      SUM(CASE WHEN h.is_deceased = 1 AND h.has_hr_gt_90 = 1 THEN 1 ELSE 0 END) as dead_hr_gt_90,
      SUM(CASE WHEN h.is_deceased = 0 AND h.has_sbp_lt_100 = 1 THEN 1 ELSE 0 END) as alive_sbp_lt_100,
      SUM(CASE WHEN h.is_deceased = 1 AND h.has_sbp_lt_100 = 1 THEN 1 ELSE 0 END) as dead_sbp_lt_100,
      SUM(CASE WHEN h.is_deceased = 0 AND h.has_nyha_3_4 = 1 THEN 1 ELSE 0 END) as alive_nyha_3_4,
      SUM(CASE WHEN h.is_deceased = 1 AND h.has_nyha_3_4 = 1 THEN 1 ELSE 0 END) as dead_nyha_3_4,
      SUM(CASE WHEN h.is_deceased = 0 AND h.has_age_ge_65 = 1 THEN 1 ELSE 0 END) as alive_age_ge_65,
      SUM(CASE WHEN h.is_deceased = 1 AND h.has_age_ge_65 = 1 THEN 1 ELSE 0 END) as dead_age_ge_65,
      SUM(CASE WHEN h.is_deceased = 0 AND h.has_af = 1 THEN 1 ELSE 0 END) as alive_af,
      SUM(CASE WHEN h.is_deceased = 1 AND h.has_af = 1 THEN 1 ELSE 0 END) as dead_af,
      SUM(CASE WHEN h.is_deceased = 0 AND h.has_mr = 1 THEN 1 ELSE 0 END) as alive_mr,
      SUM(CASE WHEN h.is_deceased = 1 AND h.has_mr = 1 THEN 1 ELSE 0 END) as dead_mr,
      SUM(CASE WHEN h.is_deceased = 0 AND h.has_hyponatremia = 1 THEN 1 ELSE 0 END) as alive_hyponatremia,
      SUM(CASE WHEN h.is_deceased = 1 AND h.has_hyponatremia = 1 THEN 1 ELSE 0 END) as dead_hyponatremia
    FROM HFCohort h
    CROSS JOIN CohortDenom d
    GROUP BY d.total_alive, d.total_deceased;
  `;
  const hfRiskRes = await pool.request().query(hfRiskQ);
  const hfR = hfRiskRes.recordset[0] || {};
  const hfAliveTot = Number(hfR.total_alive || 0);
  const hfDeadTot = Number(hfR.total_deceased || 0);

  const makeItem = (name, aliveN, deadN, aliveTot, deadTot) => ({
    name,
    aliveN: Number(aliveN || 0),
    alivePct: aliveTot > 0 ? Number(((aliveN / aliveTot) * 100).toFixed(1)) : 0,
    deadN: Number(deadN || 0),
    deadPct: deadTot > 0 ? Number(((deadN / deadTot) * 100).toFixed(1)) : 0
  });

  const hfRiskItems = [
    makeItem('HFrEF (LVEF < 40%)', hfR.alive_hfref, hfR.dead_hfref, hfAliveTot, hfDeadTot),
    makeItem('Renal dysfunction / CKD', hfR.alive_ckd, hfR.dead_ckd, hfAliveTot, hfDeadTot),
    makeItem('Hypertension', hfR.alive_htn, hfR.dead_htn, hfAliveTot, hfDeadTot),
    makeItem('Diabetes', hfR.alive_dm, hfR.dead_dm, hfAliveTot, hfDeadTot),
    makeItem('Prior CAD / MI', hfR.alive_cad, hfR.dead_cad, hfAliveTot, hfDeadTot),
    makeItem('Anemia / Low Hb (< 11 g/dL)', hfR.alive_anemia, hfR.dead_anemia, hfAliveTot, hfDeadTot),
    makeItem('Heart rate > 90 / min', hfR.alive_hr_gt_90, hfR.dead_hr_gt_90, hfAliveTot, hfDeadTot),
    makeItem('Systolic BP below 100', hfR.alive_sbp_lt_100, hfR.dead_sbp_lt_100, hfAliveTot, hfDeadTot),
    makeItem('NYHA Class III / IV', hfR.alive_nyha_3_4, hfR.dead_nyha_3_4, hfAliveTot, hfDeadTot),
    makeItem('Age 65 or older', hfR.alive_age_ge_65, hfR.dead_age_ge_65, hfAliveTot, hfDeadTot),
    makeItem('Atrial Fibrillation (AF)', hfR.alive_af, hfR.dead_af, hfAliveTot, hfDeadTot),
    makeItem('Moderate to severe MR', hfR.alive_mr, hfR.dead_mr, hfAliveTot, hfDeadTot),
    makeItem('Hyponatremia (Na < 135)', hfR.alive_hyponatremia, hfR.dead_hyponatremia, hfAliveTot, hfDeadTot)
  ].sort((a, b) => b.alivePct - a.alivePct);

  // STEMI Risk Factors
  const stemiRiskQ = `
    WITH StemiCohort AS (
      SELECT 
        sr.stemi_id,
        CASE WHEN CAST(o.death AS NVARCHAR(10)) IN ('Yes', '1') THEN 1 ELSE 0 END AS is_deceased,
        CASE WHEN CAST(ca.st_deviation_at_admission AS NVARCHAR(10)) IN ('Yes', '1') THEN 1 ELSE 0 END AS has_st_dev,
        CASE WHEN CAST(ca.history_dm_htn_angina AS NVARCHAR(10)) IN ('Yes', '1') OR p.hypertension IN ('Yes', '1') THEN 1 ELSE 0 END AS has_htn,
        CASE WHEN CAST(ca.anterior_mi_or_lbbb AS NVARCHAR(10)) IN ('Yes', '1') THEN 1 ELSE 0 END AS has_ant_mi,
        CASE WHEN CAST(ca.history_dm_htn_angina AS NVARCHAR(10)) IN ('Yes', '1') OR p.diabetes IN ('Yes', '1') THEN 1 ELSE 0 END AS has_dm,
        CASE WHEN CAST(ca.elevated_crp AS NVARCHAR(10)) IN ('Yes', '1') THEN 1 ELSE 0 END AS has_crp,
        CASE WHEN CAST(ca.elevated_bnp AS NVARCHAR(10)) IN ('Yes', '1') THEN 1 ELSE 0 END AS has_bnp,
        CASE WHEN CAST(ca.reperfusion_gt_4hrs AS NVARCHAR(10)) IN ('Yes', '1') THEN 1 ELSE 0 END AS has_rep_gt_4h,
        CASE WHEN CAST(ca.age_65_to_74 AS NVARCHAR(10)) IN ('Yes', '1') OR DATEDIFF(YEAR, p.date_of_birth, GETDATE()) BETWEEN 65 AND 74 THEN 1 ELSE 0 END AS has_age_65_74,
        CASE WHEN CAST(ca.weight_lt_67kg AS NVARCHAR(10)) IN ('Yes', '1') THEN 1 ELSE 0 END AS has_wt_lt_67,
        CASE WHEN CAST(ca.age_gt_75 AS NVARCHAR(10)) IN ('Yes', '1') OR DATEDIFF(YEAR, p.date_of_birth, GETDATE()) >= 75 THEN 1 ELSE 0 END AS has_age_ge_75,
        CASE WHEN CAST(ca.heart_rate_gt_100 AS NVARCHAR(10)) IN ('Yes', '1') OR TRY_CAST(ca.pulse_rate AS FLOAT) > 100 THEN 1 ELSE 0 END AS has_hr_gt_100,
        CASE WHEN CAST(ca.killip_class_ii_to_iv AS NVARCHAR(10)) IN ('Yes', '1') THEN 1 ELSE 0 END AS has_killip,
        CASE WHEN CAST(ca.lvf AS NVARCHAR(10)) IN ('Yes', '1') THEN 1 ELSE 0 END AS has_lvf,
        CASE WHEN CAST(ca.vt_vf AS NVARCHAR(10)) IN ('Yes', '1') THEN 1 ELSE 0 END AS has_vt_vf,
        CASE WHEN CAST(ca.sbp_lt_100 AS NVARCHAR(10)) IN ('Yes', '1') OR TRY_CAST(ca.systolic_bp AS FLOAT) < 100 THEN 1 ELSE 0 END AS has_sbp_lt_100,
        CASE WHEN CAST(ca.bbb_chb AS NVARCHAR(10)) IN ('Yes', '1') THEN 1 ELSE 0 END AS has_bbb_chb
      FROM dbo.stemi_registry sr
      LEFT JOIN dbo.patient_demographics p ON p.reg_patient_id = sr.reg_patient_id
      LEFT JOIN dbo.stemi_clinical_assessment ca ON ca.stemi_id = sr.stemi_id
      LEFT JOIN dbo.stemi_outcomes o ON o.stemi_id = sr.stemi_id
      WHERE ${stemiActive('sr')}
    ),
    CohortDenom AS (
      SELECT 
        NULLIF(SUM(CASE WHEN is_deceased = 0 THEN 1 ELSE 0 END), 0) AS total_alive,
        NULLIF(SUM(CASE WHEN is_deceased = 1 THEN 1 ELSE 0 END), 0) AS total_deceased
      FROM StemiCohort
    )
    SELECT 
      d.total_alive, d.total_deceased,
      SUM(CASE WHEN s.is_deceased = 0 AND s.has_htn = 1 THEN 1 ELSE 0 END) as alive_htn,
      SUM(CASE WHEN s.is_deceased = 1 AND s.has_htn = 1 THEN 1 ELSE 0 END) as dead_htn,
      SUM(CASE WHEN s.is_deceased = 0 AND s.has_killip = 1 THEN 1 ELSE 0 END) as alive_killip,
      SUM(CASE WHEN s.is_deceased = 1 AND s.has_killip = 1 THEN 1 ELSE 0 END) as dead_killip,
      SUM(CASE WHEN s.is_deceased = 0 AND s.has_crp = 1 THEN 1 ELSE 0 END) as alive_crp,
      SUM(CASE WHEN s.is_deceased = 1 AND s.has_crp = 1 THEN 1 ELSE 0 END) as dead_crp,
      SUM(CASE WHEN s.is_deceased = 0 AND s.has_lvf = 1 THEN 1 ELSE 0 END) as alive_lvf,
      SUM(CASE WHEN s.is_deceased = 1 AND s.has_lvf = 1 THEN 1 ELSE 0 END) as dead_lvf,
      SUM(CASE WHEN s.is_deceased = 0 AND s.has_ant_mi = 1 THEN 1 ELSE 0 END) as alive_ant_mi,
      SUM(CASE WHEN s.is_deceased = 1 AND s.has_ant_mi = 1 THEN 1 ELSE 0 END) as dead_ant_mi,
      SUM(CASE WHEN s.is_deceased = 0 AND s.has_bnp = 1 THEN 1 ELSE 0 END) as alive_bnp,
      SUM(CASE WHEN s.is_deceased = 1 AND s.has_bnp = 1 THEN 1 ELSE 0 END) as dead_bnp,
      SUM(CASE WHEN s.is_deceased = 0 AND s.has_dm = 1 THEN 1 ELSE 0 END) as alive_dm,
      SUM(CASE WHEN s.is_deceased = 1 AND s.has_dm = 1 THEN 1 ELSE 0 END) as dead_dm,
      SUM(CASE WHEN s.is_deceased = 0 AND s.has_age_65_74 = 1 THEN 1 ELSE 0 END) as alive_age_65_74,
      SUM(CASE WHEN s.is_deceased = 1 AND s.has_age_65_74 = 1 THEN 1 ELSE 0 END) as dead_age_65_74,
      SUM(CASE WHEN s.is_deceased = 0 AND s.has_rep_gt_4h = 1 THEN 1 ELSE 0 END) as alive_rep_gt_4h,
      SUM(CASE WHEN s.is_deceased = 1 AND s.has_rep_gt_4h = 1 THEN 1 ELSE 0 END) as dead_rep_gt_4h,
      SUM(CASE WHEN s.is_deceased = 0 AND s.has_hr_gt_100 = 1 THEN 1 ELSE 0 END) as alive_hr_gt_100,
      SUM(CASE WHEN s.is_deceased = 1 AND s.has_hr_gt_100 = 1 THEN 1 ELSE 0 END) as dead_hr_gt_100,
      SUM(CASE WHEN s.is_deceased = 0 AND s.has_bbb_chb = 1 THEN 1 ELSE 0 END) as alive_bbb_chb,
      SUM(CASE WHEN s.is_deceased = 1 AND s.has_bbb_chb = 1 THEN 1 ELSE 0 END) as dead_bbb_chb,
      SUM(CASE WHEN s.is_deceased = 0 AND s.has_wt_lt_67 = 1 THEN 1 ELSE 0 END) as alive_wt_lt_67,
      SUM(CASE WHEN s.is_deceased = 1 AND s.has_wt_lt_67 = 1 THEN 1 ELSE 0 END) as dead_wt_lt_67,
      SUM(CASE WHEN s.is_deceased = 0 AND s.has_age_ge_75 = 1 THEN 1 ELSE 0 END) as alive_age_ge_75,
      SUM(CASE WHEN s.is_deceased = 1 AND s.has_age_ge_75 = 1 THEN 1 ELSE 0 END) as dead_age_ge_75,
      SUM(CASE WHEN s.is_deceased = 0 AND s.has_sbp_lt_100 = 1 THEN 1 ELSE 0 END) as alive_sbp_lt_100,
      SUM(CASE WHEN s.is_deceased = 1 AND s.has_sbp_lt_100 = 1 THEN 1 ELSE 0 END) as dead_sbp_lt_100,
      SUM(CASE WHEN s.is_deceased = 0 AND s.has_vt_vf = 1 THEN 1 ELSE 0 END) as alive_vt_vf,
      SUM(CASE WHEN s.is_deceased = 1 AND s.has_vt_vf = 1 THEN 1 ELSE 0 END) as dead_vt_vf,
      SUM(CASE WHEN s.is_deceased = 0 AND s.has_st_dev = 1 THEN 1 ELSE 0 END) as alive_st_dev,
      SUM(CASE WHEN s.is_deceased = 1 AND s.has_st_dev = 1 THEN 1 ELSE 0 END) as dead_st_dev
    FROM StemiCohort s
    CROSS JOIN CohortDenom d
    GROUP BY d.total_alive, d.total_deceased;
  `;
  const stemiRiskRes = await pool.request().query(stemiRiskQ);
  const sR = stemiRiskRes.recordset[0] || {};
  const stemiAliveTot = Number(sR.total_alive || 0);
  const stemiDeadTot = Number(sR.total_deceased || 0);

  const stemiRiskItems = [
    makeItem('Hypertension', sR.alive_htn, sR.dead_htn, stemiAliveTot, stemiDeadTot),
    makeItem('Killip class II or higher', sR.alive_killip, sR.dead_killip, stemiAliveTot, stemiDeadTot),
    makeItem('Elevated CRP', sR.alive_crp, sR.dead_crp, stemiAliveTot, stemiDeadTot),
    makeItem('LVF', sR.alive_lvf, sR.dead_lvf, stemiAliveTot, stemiDeadTot),
    makeItem('Anterior MI / LBBB', sR.alive_ant_mi, sR.dead_ant_mi, stemiAliveTot, stemiDeadTot),
    makeItem('Elevated BNP', sR.alive_bnp, sR.dead_bnp, stemiAliveTot, stemiDeadTot),
    makeItem('Diabetes', sR.alive_dm, sR.dead_dm, stemiAliveTot, stemiDeadTot),
    makeItem('Age 65 to 74', sR.alive_age_65_74, sR.dead_age_65_74, stemiAliveTot, stemiDeadTot),
    makeItem('Reperfusion over 4 hrs', sR.alive_rep_gt_4h, sR.dead_rep_gt_4h, stemiAliveTot, stemiDeadTot),
    makeItem('Heart rate above 100', sR.alive_hr_gt_100, sR.dead_hr_gt_100, stemiAliveTot, stemiDeadTot),
    makeItem('BBB / CHB', sR.alive_bbb_chb, sR.dead_bbb_chb, stemiAliveTot, stemiDeadTot),
    makeItem('Weight below 67 kg', sR.alive_wt_lt_67, sR.dead_wt_lt_67, stemiAliveTot, stemiDeadTot),
    makeItem('Age 75 or older', sR.alive_age_ge_75, sR.dead_age_ge_75, stemiAliveTot, stemiDeadTot),
    makeItem('Systolic BP below 100', sR.alive_sbp_lt_100, sR.dead_sbp_lt_100, stemiAliveTot, stemiDeadTot),
    makeItem('VT / VF', sR.alive_vt_vf, sR.dead_vt_vf, stemiAliveTot, stemiDeadTot),
    makeItem('ST deviation at admission', sR.alive_st_dev, sR.dead_st_dev, stemiAliveTot, stemiDeadTot)
  ].sort((a, b) => b.alivePct - a.alivePct);

  // NSTEMI Risk Factors
  const nstemiRiskQ = `
    WITH NstemiCohort AS (
      SELECT 
        nr.nstemi_id,
        CASE WHEN CAST(o.death AS NVARCHAR(10)) IN ('Yes', '1') THEN 1 ELSE 0 END AS is_deceased,
        CASE WHEN CAST(ca.elevated_serum_cardiac_markers AS NVARCHAR(10)) IN ('Yes', '1') THEN 1 ELSE 0 END AS has_markers,
        CASE WHEN CAST(ca.history_dm_htn_angina AS NVARCHAR(10)) IN ('Yes', '1') OR p.hypertension IN ('Yes', '1') THEN 1 ELSE 0 END AS has_htn,
        CASE WHEN CAST(ca.history_dm_htn_angina AS NVARCHAR(10)) IN ('Yes', '1') OR p.diabetes IN ('Yes', '1') THEN 1 ELSE 0 END AS has_dm,
        CASE WHEN CAST(ca.st_deviation_at_admission AS NVARCHAR(10)) IN ('Yes', '1') THEN 1 ELSE 0 END AS has_st_dev,
        CASE WHEN CAST(ca.anginal_episodes_ge_2_last_24hrs AS NVARCHAR(10)) IN ('Yes', '1') THEN 1 ELSE 0 END AS has_angina_24h,
        CASE WHEN CAST(ca.chd_risk_factors_ge_3 AS NVARCHAR(10)) IN ('Yes', '1') THEN 1 ELSE 0 END AS has_chd3,
        CASE WHEN CAST(ca.reperfusion_gt_4hrs AS NVARCHAR(10)) IN ('Yes', '1') THEN 1 ELSE 0 END AS has_rep_gt_4h,
        CASE WHEN CAST(ca.anterior_mi_or_lbbb AS NVARCHAR(10)) IN ('Yes', '1') THEN 1 ELSE 0 END AS has_ant_mi,
        CASE WHEN CAST(ca.prior_coronary_stenosis_gt_50 AS NVARCHAR(10)) IN ('Yes', '1') THEN 1 ELSE 0 END AS has_stenosis_50,
        CASE WHEN CAST(ca.heart_rate_gt_100 AS NVARCHAR(10)) IN ('Yes', '1') OR TRY_CAST(ca.pulse_rate AS FLOAT) > 100 THEN 1 ELSE 0 END AS has_hr_gt_100,
        CASE WHEN CAST(ca.killip_class_ii_to_iv AS NVARCHAR(10)) IN ('Yes', '1') THEN 1 ELSE 0 END AS has_killip,
        CASE WHEN CAST(ca.age_65_to_74 AS NVARCHAR(10)) IN ('Yes', '1') OR ${exactAgeSql('p.date_of_birth')} BETWEEN 65 AND 74 THEN 1 ELSE 0 END AS has_age_65_74,
        CASE WHEN CAST(ca.age_gt_75 AS NVARCHAR(10)) IN ('Yes', '1') OR ${exactAgeSql('p.date_of_birth')} >= 75 THEN 1 ELSE 0 END AS has_age_ge_75,
        CASE WHEN CAST(ca.elevated_crp AS NVARCHAR(10)) IN ('Yes', '1') THEN 1 ELSE 0 END AS has_crp,
        CASE WHEN CAST(ca.elevated_bnp AS NVARCHAR(10)) IN ('Yes', '1') THEN 1 ELSE 0 END AS has_bnp,
        CASE WHEN CAST(ca.weight_lt_67kg AS NVARCHAR(10)) IN ('Yes', '1') THEN 1 ELSE 0 END AS has_wt_lt_67,
        CASE WHEN CAST(ca.lvf AS NVARCHAR(10)) IN ('Yes', '1') THEN 1 ELSE 0 END AS has_lvf,
        CASE WHEN CAST(ca.bbb_chb AS NVARCHAR(10)) IN ('Yes', '1') THEN 1 ELSE 0 END AS has_bbb_chb,
        CASE WHEN CAST(ca.sbp_lt_100 AS NVARCHAR(10)) IN ('Yes', '1') OR TRY_CAST(ca.systolic_bp AS FLOAT) < 100 THEN 1 ELSE 0 END AS has_sbp_lt_100,
        CASE WHEN CAST(ca.vt_vf AS NVARCHAR(10)) IN ('Yes', '1') THEN 1 ELSE 0 END AS has_vt_vf
      FROM dbo.nstemi_registry nr
      LEFT JOIN dbo.patient_demographics p ON p.reg_patient_id = nr.reg_patient_id
      LEFT JOIN dbo.nstemi_clinical_assessment ca ON ca.nstemi_id = nr.nstemi_id
      LEFT JOIN dbo.nstemi_outcomes o ON o.nstemi_id = nr.nstemi_id
      WHERE ${nstemiActive('nr')}
    ),
    CohortDenom AS (
      SELECT 
        NULLIF(SUM(CASE WHEN is_deceased = 0 THEN 1 ELSE 0 END), 0) AS total_alive,
        NULLIF(SUM(CASE WHEN is_deceased = 1 THEN 1 ELSE 0 END), 0) AS total_deceased
      FROM NstemiCohort
    )
    SELECT 
      d.total_alive, d.total_deceased,
      SUM(CASE WHEN n.is_deceased = 0 AND n.has_markers = 1 THEN 1 ELSE 0 END) as alive_markers,
      SUM(CASE WHEN n.is_deceased = 1 AND n.has_markers = 1 THEN 1 ELSE 0 END) as dead_markers,
      SUM(CASE WHEN n.is_deceased = 0 AND n.has_htn = 1 THEN 1 ELSE 0 END) as alive_htn,
      SUM(CASE WHEN n.is_deceased = 1 AND n.has_htn = 1 THEN 1 ELSE 0 END) as dead_htn,
      SUM(CASE WHEN n.is_deceased = 0 AND n.has_dm = 1 THEN 1 ELSE 0 END) as alive_dm,
      SUM(CASE WHEN n.is_deceased = 1 AND n.has_dm = 1 THEN 1 ELSE 0 END) as dead_dm,
      SUM(CASE WHEN n.is_deceased = 0 AND n.has_st_dev = 1 THEN 1 ELSE 0 END) as alive_st_dev,
      SUM(CASE WHEN n.is_deceased = 1 AND n.has_st_dev = 1 THEN 1 ELSE 0 END) as dead_st_dev,
      SUM(CASE WHEN n.is_deceased = 0 AND n.has_angina_24h = 1 THEN 1 ELSE 0 END) as alive_angina,
      SUM(CASE WHEN n.is_deceased = 1 AND n.has_angina_24h = 1 THEN 1 ELSE 0 END) as dead_angina,
      SUM(CASE WHEN n.is_deceased = 0 AND n.has_chd3 = 1 THEN 1 ELSE 0 END) as alive_chd3,
      SUM(CASE WHEN n.is_deceased = 1 AND n.has_chd3 = 1 THEN 1 ELSE 0 END) as dead_chd3,
      SUM(CASE WHEN n.is_deceased = 0 AND n.has_rep_gt_4h = 1 THEN 1 ELSE 0 END) as alive_rep_gt_4h,
      SUM(CASE WHEN n.is_deceased = 1 AND n.has_rep_gt_4h = 1 THEN 1 ELSE 0 END) as dead_rep_gt_4h,
      SUM(CASE WHEN n.is_deceased = 0 AND n.has_ant_mi = 1 THEN 1 ELSE 0 END) as alive_ant_mi,
      SUM(CASE WHEN n.is_deceased = 1 AND n.has_ant_mi = 1 THEN 1 ELSE 0 END) as dead_ant_mi,
      SUM(CASE WHEN n.is_deceased = 0 AND n.has_stenosis_50 = 1 THEN 1 ELSE 0 END) as alive_stenosis,
      SUM(CASE WHEN n.is_deceased = 1 AND n.has_stenosis_50 = 1 THEN 1 ELSE 0 END) as dead_stenosis,
      SUM(CASE WHEN n.is_deceased = 0 AND n.has_hr_gt_100 = 1 THEN 1 ELSE 0 END) as alive_hr_gt_100,
      SUM(CASE WHEN n.is_deceased = 1 AND n.has_hr_gt_100 = 1 THEN 1 ELSE 0 END) as dead_hr_gt_100,
      SUM(CASE WHEN n.is_deceased = 0 AND n.has_killip = 1 THEN 1 ELSE 0 END) as alive_killip,
      SUM(CASE WHEN n.is_deceased = 1 AND n.has_killip = 1 THEN 1 ELSE 0 END) as dead_killip,
      SUM(CASE WHEN n.is_deceased = 0 AND n.has_age_65_74 = 1 THEN 1 ELSE 0 END) as alive_age_65_74,
      SUM(CASE WHEN n.is_deceased = 1 AND n.has_age_65_74 = 1 THEN 1 ELSE 0 END) as dead_age_65_74,
      SUM(CASE WHEN n.is_deceased = 0 AND n.has_age_ge_75 = 1 THEN 1 ELSE 0 END) as alive_age_ge_75,
      SUM(CASE WHEN n.is_deceased = 1 AND n.has_age_ge_75 = 1 THEN 1 ELSE 0 END) as dead_age_ge_75,
      SUM(CASE WHEN n.is_deceased = 0 AND n.has_crp = 1 THEN 1 ELSE 0 END) as alive_crp,
      SUM(CASE WHEN n.is_deceased = 1 AND n.has_crp = 1 THEN 1 ELSE 0 END) as dead_crp,
      SUM(CASE WHEN n.is_deceased = 0 AND n.has_bnp = 1 THEN 1 ELSE 0 END) as alive_bnp,
      SUM(CASE WHEN n.is_deceased = 1 AND n.has_bnp = 1 THEN 1 ELSE 0 END) as dead_bnp,
      SUM(CASE WHEN n.is_deceased = 0 AND n.has_wt_lt_67 = 1 THEN 1 ELSE 0 END) as alive_wt_lt_67,
      SUM(CASE WHEN n.is_deceased = 1 AND n.has_wt_lt_67 = 1 THEN 1 ELSE 0 END) as dead_wt_lt_67,
      SUM(CASE WHEN n.is_deceased = 0 AND n.has_lvf = 1 THEN 1 ELSE 0 END) as alive_lvf,
      SUM(CASE WHEN n.is_deceased = 1 AND n.has_lvf = 1 THEN 1 ELSE 0 END) as dead_lvf,
      SUM(CASE WHEN n.is_deceased = 0 AND n.has_bbb_chb = 1 THEN 1 ELSE 0 END) as alive_bbb_chb,
      SUM(CASE WHEN n.is_deceased = 1 AND n.has_bbb_chb = 1 THEN 1 ELSE 0 END) as dead_bbb_chb,
      SUM(CASE WHEN n.is_deceased = 0 AND n.has_sbp_lt_100 = 1 THEN 1 ELSE 0 END) as alive_sbp_lt_100,
      SUM(CASE WHEN n.is_deceased = 1 AND n.has_sbp_lt_100 = 1 THEN 1 ELSE 0 END) as dead_sbp_lt_100,
      SUM(CASE WHEN n.is_deceased = 0 AND n.has_vt_vf = 1 THEN 1 ELSE 0 END) as alive_vt_vf,
      SUM(CASE WHEN n.is_deceased = 1 AND n.has_vt_vf = 1 THEN 1 ELSE 0 END) as dead_vt_vf
    FROM NstemiCohort n
    CROSS JOIN CohortDenom d
    GROUP BY d.total_alive, d.total_deceased;
  `;
  const nstemiRiskRes = await pool.request().query(nstemiRiskQ);
  const nR = nstemiRiskRes.recordset[0] || {};
  const nstemiAliveTot = Number(nR.total_alive || 0);
  const nstemiDeadTot = Number(nR.total_deceased || 0);

  const nstemiRiskItems = [
    makeItem('Elevated cardiac markers', nR.alive_markers, nR.dead_markers, nstemiAliveTot, nstemiDeadTot),
    makeItem('Hypertension', nR.alive_htn, nR.dead_htn, nstemiAliveTot, nstemiDeadTot),
    makeItem('Diabetes', nR.alive_dm, nR.dead_dm, nstemiAliveTot, nstemiDeadTot),
    makeItem('ST deviation at admission', nR.alive_st_dev, nR.dead_st_dev, nstemiAliveTot, nstemiDeadTot),
    makeItem('2 or more angina episodes in 24 hrs', nR.alive_angina, nR.dead_angina, nstemiAliveTot, nstemiDeadTot),
    makeItem('3 or more CHD risk factors', nR.alive_chd3, nR.dead_chd3, nstemiAliveTot, nstemiDeadTot),
    makeItem('Reperfusion over 4 hrs', nR.alive_rep_gt_4h, nR.dead_rep_gt_4h, nstemiAliveTot, nstemiDeadTot),
    makeItem('Anterior MI / LBBB', nR.alive_ant_mi, nR.dead_ant_mi, nstemiAliveTot, nstemiDeadTot),
    makeItem('Prior stenosis over 50%', nR.alive_stenosis, nR.dead_stenosis, nstemiAliveTot, nstemiDeadTot),
    makeItem('Heart rate above 100', nR.alive_hr_gt_100, nR.dead_hr_gt_100, nstemiAliveTot, nstemiDeadTot),
    makeItem('Killip class II or higher', nR.alive_killip, nR.dead_killip, nstemiAliveTot, nstemiDeadTot),
    makeItem('Age 65 to 74', nR.alive_age_65_74, nR.dead_age_65_74, nstemiAliveTot, nstemiDeadTot),
    makeItem('Age 75 or older', nR.alive_age_ge_75, nR.dead_age_ge_75, nstemiAliveTot, nstemiDeadTot),
    makeItem('Elevated CRP', nR.alive_crp, nR.dead_crp, nstemiAliveTot, nstemiDeadTot),
    makeItem('Elevated BNP', nR.alive_bnp, nR.dead_bnp, nstemiAliveTot, nstemiDeadTot),
    makeItem('Weight below 67 kg', nR.alive_wt_lt_67, nR.dead_wt_lt_67, nstemiAliveTot, nstemiDeadTot),
    makeItem('LVF', nR.alive_lvf, nR.dead_lvf, nstemiAliveTot, nstemiDeadTot),
    makeItem('BBB / CHB', nR.alive_bbb_chb, nR.dead_bbb_chb, nstemiAliveTot, nstemiDeadTot),
    makeItem('Systolic BP below 100', nR.alive_sbp_lt_100, nR.dead_sbp_lt_100, nstemiAliveTot, nstemiDeadTot),
    makeItem('VT / VF', nR.alive_vt_vf, nR.dead_vt_vf, nstemiAliveTot, nstemiDeadTot)
  ].sort((a, b) => b.alivePct - a.alivePct);

  const riskFactors = {
    HF: {
      registry: 'HF',
      aliveCount: hfAliveTot,
      deceasedCount: hfDeadTot,
      subtitleDesc: 'Key clinical risk factors, hemodynamic markers, and comorbidities from Heart Failure records.',
      footerDesc: 'Key clinical risk factors, hemodynamic markers, and comorbidities listed in the HF form',
      items: hfRiskItems
    },
    STEMI: {
      registry: 'STEMI',
      aliveCount: stemiAliveTot,
      deceasedCount: stemiDeadTot,
      subtitleDesc: 'Factors from the STEMI form: TIMI items and Other Risk Factors.',
      footerDesc: 'TIMI risk items and Other Risk Factors listed in the STEMI form',
      items: stemiRiskItems
    },
    NSTEMI: {
      registry: 'NSTEMI',
      aliveCount: nstemiAliveTot,
      deceasedCount: nstemiDeadTot,
      subtitleDesc: 'STEMI items plus the NSTEMI-only TIMI items.',
      footerDesc: 'STEMI form items plus 3 or more CHD risk factors, prior stenosis, angina episodes and cardiac markers (NSTEMI only)',
      items: nstemiRiskItems
    }
  };

  // =========================================================================
  // 11. SECTION 7: MONTHLY TRENDS OVER TIME (JAN - DEC)
  // =========================================================================
  const monthlyQ = `
    WITH AllAdmissions AS (
      SELECT 'HF' as reg, MONTH(ha.visit_date) as m, 
             CASE WHEN e.is_death = 1 OR fa.mace_death IN ('Yes', '1') THEN 1 ELSE 0 END as death_any,
             CASE WHEN fa.death_hospital IN ('Yes', '1') THEN 1 ELSE 0 END as death_hosp,
             NULL as d2b, NULL as d2n, hh.total_cost as cost
      FROM dbo.hf_registry hr
      JOIN dbo.hf_administrative ha ON ha.hf_id = hr.hf_id
      LEFT JOIN dbo.hf_gdmt_evaluation e ON e.hf_id = hr.hf_id
      LEFT JOIN dbo.hf_final_clinical_assessment fa ON fa.hf_id = hr.hf_id
      LEFT JOIN dbo.hf_hospitalization hh ON hh.hf_id = hr.hf_id
      WHERE ha.visit_date IS NOT NULL AND ${hfActive('hr')}
      UNION ALL
      SELECT 'STEMI' as reg, MONTH(s.admission_date) as m,
             CASE WHEN o.death IN ('Yes', '1') THEN 1 ELSE 0 END as death_any,
             CASE WHEN o.death IN ('Yes', '1') THEN 1 ELSE 0 END as death_hosp,
             t.door_to_balloon_time as d2b, t.door_to_needle_time as d2n, h.total_cost as cost
      FROM dbo.stemi_registry s
      LEFT JOIN dbo.stemi_outcomes o ON o.stemi_id = s.stemi_id
      LEFT JOIN dbo.stemi_treatment_strategy t ON t.stemi_id = s.stemi_id
      LEFT JOIN dbo.stemi_hospitalization h ON h.stemi_id = s.stemi_id
      WHERE s.admission_date IS NOT NULL AND ${stemiActive('s')}
      UNION ALL
      SELECT 'NSTEMI' as reg, MONTH(n.admission_date) as m,
             CASE WHEN o.death IN ('Yes', '1') THEN 1 ELSE 0 END as death_any,
             CASE WHEN o.death IN ('Yes', '1') THEN 1 ELSE 0 END as death_hosp,
             t.door_to_balloon_time as d2b, t.door_to_needle_time as d2n, h.total_cost as cost
      FROM dbo.nstemi_registry n
      LEFT JOIN dbo.nstemi_outcomes o ON o.nstemi_id = n.nstemi_id
      LEFT JOIN dbo.nstemi_treatment_strategy t ON t.nstemi_id = n.nstemi_id
      LEFT JOIN dbo.nstemi_hospitalization h ON h.nstemi_id = n.nstemi_id
      WHERE n.admission_date IS NOT NULL AND ${nstemiActive('n')}
    )
    SELECT 
      m,
      SUM(CASE WHEN reg = 'HF' THEN 1 ELSE 0 END) as HF,
      SUM(CASE WHEN reg = 'STEMI' THEN 1 ELSE 0 END) as STEMI,
      SUM(CASE WHEN reg = 'NSTEMI' THEN 1 ELSE 0 END) as NSTEMI,
      ROUND(SUM(CAST(death_any AS FLOAT)) / NULLIF(COUNT(*), 0) * 100.0, 1) as AllMortalityRate,
      ROUND(SUM(CASE WHEN death_hosp = 1 THEN 1.0 ELSE 0 END) / NULLIF(COUNT(*), 0) * 100.0, 1) as InHospMortalityRate,
      ROUND(AVG(CASE WHEN d2b > 0 THEN CAST(d2b AS FLOAT) END), 0) as D2B,
      ROUND(AVG(CASE WHEN d2n > 0 THEN CAST(d2n AS FLOAT) END), 0) as D2N,
      ROUND(AVG(CASE WHEN reg = 'STEMI' AND cost > 0 THEN CAST(cost AS FLOAT) END), 0) as CostSTEMI,
      ROUND(AVG(CASE WHEN reg = 'NSTEMI' AND cost > 0 THEN CAST(cost AS FLOAT) END), 0) as CostNSTEMI,
      ROUND(AVG(CASE WHEN reg = 'HF' AND cost > 0 THEN CAST(cost AS FLOAT) END), 0) as CostHF
    FROM AllAdmissions
    GROUP BY m;
  `;
  const monthlyRes = await pool.request().query(monthlyQ);
  const monthMap = {};
  monthlyRes.recordset.forEach(r => {
    monthMap[r.m] = r;
  });

  const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const monthlyTrends = monthNames.map((name, idx) => {
    const mNum = idx + 1;
    const r = monthMap[mNum];
    if (!r) {
      return {
        month: name,
        HF: 0,
        STEMI: 0,
        NSTEMI: 0,
        AllMortalityRate: 0,
        InHospMortalityRate: 0,
        D2B: null,
        D2N: null,
        CostSTEMI: null,
        CostNSTEMI: null,
        CostHF: null
      };
    }
    return {
      month: name,
      HF: Number(r.HF || 0),
      STEMI: Number(r.STEMI || 0),
      NSTEMI: Number(r.NSTEMI || 0),
      AllMortalityRate: Number(r.AllMortalityRate || 0),
      InHospMortalityRate: Number(r.InHospMortalityRate || 0),
      D2B: r.D2B !== null ? Number(r.D2B) : null,
      D2N: r.D2N !== null ? Number(r.D2N) : null,
      CostSTEMI: r.CostSTEMI !== null ? Number(r.CostSTEMI) : null,
      CostNSTEMI: r.CostNSTEMI !== null ? Number(r.CostNSTEMI) : null,
      CostHF: r.CostHF !== null ? Number(r.CostHF) : null
    };
  });

  // Cross-Registry Common Risk Factors (HF vs STEMI vs NSTEMI)
  const crossRiskQ = `
    SELECT 'HF' as reg,
      COUNT(*) as total,
      SUM(CASE WHEN e.has_htn = 1 OR fa.hypertension IN ('Yes','1') OR p.hypertension IN ('Yes','1') THEN 1 ELSE 0 END) as htn,
      SUM(CASE WHEN e.has_dm = 1 OR fa.diabetes_mellitus IN ('Yes','1') OR p.diabetes IN ('Yes','1') THEN 1 ELSE 0 END) as dm,
      SUM(CASE WHEN fa.smoking IN ('Yes','1') OR p.smoking IN ('Yes','1') THEN 1 ELSE 0 END) as smoking,
      SUM(CASE WHEN e.has_ckd = 1 OR fa.renal_failure IN ('Yes','1') OR ha.renal_failure IN ('Yes','1') OR p.renal_failure IN ('Yes','1') THEN 1 ELSE 0 END) as rf,
      SUM(CASE WHEN e.has_cad = 1 OR fa.cad IN ('Yes','1') THEN 1 ELSE 0 END) as cad,
      SUM(CASE WHEN fa.copd IN ('Yes','1') THEN 1 ELSE 0 END) as copd,
      SUM(CASE WHEN fa.cva IN ('Yes','1') OR CAST(ia.history_stroke AS NVARCHAR(10)) IN ('Yes','1') THEN 1 ELSE 0 END) as cva
    FROM dbo.hf_registry hr
    LEFT JOIN dbo.hf_gdmt_evaluation e ON e.hf_id = hr.hf_id
    LEFT JOIN dbo.patient_demographics p ON p.reg_patient_id = hr.reg_patient_id
    LEFT JOIN dbo.hf_final_clinical_assessment fa ON fa.hf_id = hr.hf_id
    LEFT JOIN dbo.hf_administrative ha ON ha.hf_id = hr.hf_id
    LEFT JOIN dbo.hf_initial_assessment ia ON ia.hf_id = hr.hf_id
    WHERE ${hfActive('hr')}

    UNION ALL

    SELECT 'STEMI' as reg,
      COUNT(*) as total,
      SUM(CASE WHEN adm.hypertension IN ('Yes','1') OR p.hypertension IN ('Yes','1') THEN 1 ELSE 0 END) as htn,
      SUM(CASE WHEN adm.diabetes IN ('Yes','1') OR p.diabetes IN ('Yes','1') THEN 1 ELSE 0 END) as dm,
      SUM(CASE WHEN adm.smoking IN ('Yes','1') OR p.smoking IN ('Yes','1') THEN 1 ELSE 0 END) as smoking,
      SUM(CASE WHEN adm.renal_failure IN ('Yes','1') OR p.renal_failure IN ('Yes','1') THEN 1 ELSE 0 END) as rf,
      SUM(CASE WHEN adm.prior_acs IN ('Yes','1') OR adm.prior_ptca IN ('Yes','1') OR adm.prior_cabg IN ('Yes','1') THEN 1 ELSE 0 END) as cad,
      SUM(CASE WHEN adm.copd IN ('Yes','1') THEN 1 ELSE 0 END) as copd,
      SUM(CASE WHEN adm.cva IN ('Yes','1') THEN 1 ELSE 0 END) as cva
    FROM dbo.stemi_registry s
    LEFT JOIN dbo.patient_demographics p ON p.reg_patient_id = s.reg_patient_id
    LEFT JOIN dbo.stemi_administrative adm ON adm.stemi_id = s.stemi_id
    WHERE ${stemiActive('s')}

    UNION ALL

    SELECT 'NSTEMI' as reg,
      COUNT(*) as total,
      SUM(CASE WHEN adm.hypertension IN ('Yes','1') OR p.hypertension IN ('Yes','1') THEN 1 ELSE 0 END) as htn,
      SUM(CASE WHEN adm.diabetes IN ('Yes','1') OR p.diabetes IN ('Yes','1') THEN 1 ELSE 0 END) as dm,
      SUM(CASE WHEN adm.smoking IN ('Yes','1') OR p.smoking IN ('Yes','1') THEN 1 ELSE 0 END) as smoking,
      SUM(CASE WHEN adm.renal_failure IN ('Yes','1') OR p.renal_failure IN ('Yes','1') THEN 1 ELSE 0 END) as rf,
      SUM(CASE WHEN adm.prior_acs IN ('Yes','1') OR adm.prior_ptca IN ('Yes','1') OR adm.prior_cabg IN ('Yes','1') THEN 1 ELSE 0 END) as cad,
      SUM(CASE WHEN adm.copd IN ('Yes','1') THEN 1 ELSE 0 END) as copd,
      SUM(CASE WHEN adm.cva IN ('Yes','1') THEN 1 ELSE 0 END) as cva
    FROM dbo.nstemi_registry n
    LEFT JOIN dbo.patient_demographics p ON p.reg_patient_id = n.reg_patient_id
    LEFT JOIN dbo.nstemi_administrative adm ON adm.nstemi_id = n.nstemi_id
    WHERE ${nstemiActive('n')};
  `;
  const crossRiskRes = await pool.request().query(crossRiskQ);
  const crHf = crossRiskRes.recordset.find(r => r.reg === 'HF') || { total: 1 };
  const crSt = crossRiskRes.recordset.find(r => r.reg === 'STEMI') || { total: 1 };
  const crNst = crossRiskRes.recordset.find(r => r.reg === 'NSTEMI') || { total: 1 };
  const pctOf = (cnt, tot) => (tot > 0 ? Number(((Number(cnt || 0) / Number(tot)) * 100).toFixed(1)) : 0);

  const crossRegistryRiskFactors = [
    { name: 'Hypertension', HF: pctOf(crHf.htn, crHf.total), HF_count: Number(crHf.htn || 0), STEMI: pctOf(crSt.htn, crSt.total), STEMI_count: Number(crSt.htn || 0), NSTEMI: pctOf(crNst.htn, crNst.total), NSTEMI_count: Number(crNst.htn || 0) },
    { name: 'Smoking', HF: pctOf(crHf.smoking, crHf.total), HF_count: Number(crHf.smoking || 0), STEMI: pctOf(crSt.smoking, crSt.total), STEMI_count: Number(crSt.smoking || 0), NSTEMI: pctOf(crNst.smoking, crNst.total), NSTEMI_count: Number(crNst.smoking || 0) },
    { name: 'Diabetes', HF: pctOf(crHf.dm, crHf.total), HF_count: Number(crHf.dm || 0), STEMI: pctOf(crSt.dm, crSt.total), STEMI_count: Number(crSt.dm || 0), NSTEMI: pctOf(crNst.dm, crNst.total), NSTEMI_count: Number(crNst.dm || 0) },
    { name: 'Renal Failure / CKD', HF: pctOf(crHf.rf, crHf.total), HF_count: Number(crHf.rf || 0), STEMI: pctOf(crSt.rf, crSt.total), STEMI_count: Number(crSt.rf || 0), NSTEMI: pctOf(crNst.rf, crNst.total), NSTEMI_count: Number(crNst.rf || 0) },
    { name: 'Prior CAD / ACS', HF: pctOf(crHf.cad, crHf.total), HF_count: Number(crHf.cad || 0), STEMI: pctOf(crSt.cad, crSt.total), STEMI_count: Number(crSt.cad || 0), NSTEMI: pctOf(crNst.cad, crNst.total), NSTEMI_count: Number(crNst.cad || 0) },
    { name: 'CVA / Stroke', HF: pctOf(crHf.cva, crHf.total), HF_count: Number(crHf.cva || 0), STEMI: pctOf(crSt.cva, crSt.total), STEMI_count: Number(crSt.cva || 0), NSTEMI: pctOf(crNst.cva, crNst.total), NSTEMI_count: Number(crNst.cva || 0) },
    { name: 'COPD', HF: pctOf(crHf.copd, crHf.total), HF_count: Number(crHf.copd || 0), STEMI: pctOf(crSt.copd, crSt.total), STEMI_count: Number(crSt.copd || 0), NSTEMI: pctOf(crNst.copd, crNst.total), NSTEMI_count: Number(crNst.copd || 0) }
  ];

  // 12. Real Follow-Up Task Completion & Longitudinal Retention Summary (Section 7)
  let followUpSummary = {
    totalTasks: 0,
    completedTasks: 0,
    overdueTasks: 0,
    pendingTasks: 0,
    complianceRate: 0,
    totalPatients: 0,
    totalVisits: 0,
    completedVisits: 0,
    pendingVisits: 0,
    overdueVisits: 0,
    deceasedCount: 0,
    dueThisMonthCount: 0,
    inGraceCount: 0,
    protocolCompletedCount: 0,
    reachabilityRate: 0,
    attemptedEpisodes: 0,
    answeredEpisodes: 0,
    milestones: [],
    byRegistry: [],
    attemptDistribution: [],
    hfModeBreakdown: [],
    hfSummary: { episodes: 0, total: 0, completed: 0, pending: 0, overdue: 0, deceased: 0, complianceRate: 0 },
    acsComparison: []
  };
  try {
    const fuColsRes = await pool.request().query(`
      SELECT name FROM sys.columns
      WHERE object_id = OBJECT_ID('dbo.patient_followup_tasks')
    `);
    const fuColSet = new Set((fuColsRes.recordset || []).map(c => String(c.name || '').toLowerCase()));
    const colOrNull = (col, alias = col) => (fuColSet.has(col) ? `t.${col} AS ${alias}` : `NULL AS ${alias}`);

    const fuDetailQ = `
      SELECT
        t.task_id,
        t.reg_patient_id,
        t.source_registry,
        t.source_record_id,
        t.timeframe,
        t.target_date,
        t.status,
        ${colOrNull('visit_no')},
        ${colOrNull('due_month')},
        ${colOrNull('window_end_month')},
        ${colOrNull('attempt_count')},
        ${colOrNull('last_attempt_date')},
        ${colOrNull('last_answered_date')},
        ${colOrNull('visit_mode')}
      FROM dbo.patient_followup_tasks t
      LEFT JOIN dbo.patient_demographics p ON p.reg_patient_id = t.reg_patient_id
      WHERE ISNULL(t.status, '') NOT IN ('Cancelled', 'No Follow-Up Needed')
        AND ISNULL(t.status, '') NOT LIKE '%Superseded%'
        AND (p.patient_status IS NULL OR UPPER(p.patient_status) != 'MERGED')
    `;
    const fuRes = await pool.request().query(fuDetailQ);
    followUpSummary = aggregateFollowupTaskRows(fuRes.recordset || []);
  } catch (e) {
    console.warn('Could not query follow-up summary in executiveDashboardService:', e.message);
  }

  let patientVitalSummary = {
    totalActivePatients: 0,
    aliveCount: 0,
    deceasedCount: 0,
    meanAge: null
  };
  try {
    const vitalQ = `
      WITH ActiveRegPts AS (
        SELECT DISTINCT reg_patient_id FROM (
          SELECT reg_patient_id FROM dbo.hf_registry hr WHERE ${hfActive('hr')} AND reg_patient_id IS NOT NULL
          UNION ALL
          SELECT reg_patient_id FROM dbo.stemi_registry s WHERE ${stemiActive('s')} AND reg_patient_id IS NOT NULL
          UNION ALL
          SELECT reg_patient_id FROM dbo.nstemi_registry n WHERE ${nstemiActive('n')} AND reg_patient_id IS NOT NULL
        ) u
      )
      SELECT
        COUNT(*) AS total_pts,
        SUM(CASE WHEN UPPER(ISNULL(p.patient_status, 'ACTIVE')) = 'DECEASED' THEN 1 ELSE 0 END) AS deceased_cnt,
        ROUND(AVG(CASE WHEN p.date_of_birth IS NOT NULL AND DATEDIFF(YEAR, p.date_of_birth, GETDATE()) BETWEEN 1 AND 114 THEN CAST(DATEDIFF(DAY, p.date_of_birth, GETDATE()) / 365.25 AS FLOAT) END), 1) AS mean_age
      FROM ActiveRegPts a
      JOIN dbo.patient_demographics p ON p.reg_patient_id = a.reg_patient_id;
    `;
    const vRes = await pool.request().query(vitalQ);
    const vr = vRes.recordset[0] || {};
    const totP = Number(vr.total_pts || 0);
    const decP = Number(vr.deceased_cnt || 0);
    patientVitalSummary = {
      totalActivePatients: totP,
      aliveCount: Math.max(0, totP - decP),
      deceasedCount: decP,
      meanAge: vr.mean_age != null ? Number(vr.mean_age) : null
    };
  } catch (e) {
    console.warn('Could not query patient vital summary in executiveDashboardService:', e.message);
  }

  // Return Master Object
  return {
    kpis: {
      totalRecords,
      hfTotal,
      stemiTotal,
      nstemiTotal,

      // Mortality
      overallMortalityRate: totalRecords > 0 ? ((totalAllCauseDeaths / totalRecords) * 100).toFixed(1) : '0.0',
      totalDeaths: totalAllCauseDeaths,
      hfTotalDeaths,
      stemiTotalDeaths,
      nstemiTotalDeaths,
      hfMortalityRate: hfTotal > 0 ? ((hfTotalDeaths / hfTotal) * 100).toFixed(1) : '0.0',
      stemiMortalityRate: stemiTotal > 0 ? ((stemiTotalDeaths / stemiTotal) * 100).toFixed(1) : '0.0',
      nstemiMortalityRate: nstemiTotal > 0 ? ((nstemiTotalDeaths / nstemiTotal) * 100).toFixed(1) : '0.0',

      overallInHospitalMortalityRate: totalRecords > 0 ? ((totalInHospDeaths / totalRecords) * 100).toFixed(1) : '0.0',
      totalInHospDeaths,
      hfInHosp,
      stemiInHosp,
      nstemiInHosp,
      hfInHospMortalityRate: hfTotal > 0 ? ((hfInHosp / hfTotal) * 100).toFixed(1) : '0.0',
      stemiInHospMortalityRate: stemiTotal > 0 ? ((stemiInHosp / stemiTotal) * 100).toFixed(1) : '0.0',
      nstemiInHospMortalityRate: nstemiTotal > 0 ? ((nstemiInHosp / nstemiTotal) * 100).toFixed(1) : '0.0',

      // 30-Day Readmission
      overallReadmissionRate,
      totalReadmCount,
      hfReadmissionRate,
      hfReadmCount,
      stemiReadmissionRate,
      stemiReadmCount,
      nstemiReadmissionRate,
      nstemiReadmCount,

      // Timeliness
      overallTimelinessRate: timeRow.combined_met !== null && timeRow.combined_met !== undefined ? Number(timeRow.combined_met).toFixed(1) : '0.0',
      d2bStemiRate: timeRow.stemi_d2b_rate !== null && timeRow.stemi_d2b_rate !== undefined ? Number(timeRow.stemi_d2b_rate).toFixed(1) : '0.0',
      cathNstemiRate: timeRow.nstemi_cath_rate !== null && timeRow.nstemi_cath_rate !== undefined ? Number(timeRow.nstemi_cath_rate).toFixed(1) : '0.0',
      stemiMeanD2B: timeRow.stemi_mean_d2b != null ? Number(timeRow.stemi_mean_d2b) : 0,
      stemiMeanD2N: timeRow.stemi_mean_d2n != null ? Number(timeRow.stemi_mean_d2n) : 0,
      nstemiMeanD2B: timeRow.nstemi_mean_d2b != null ? Number(timeRow.nstemi_mean_d2b) : 0,
      nstemiMeanD2N: timeRow.nstemi_mean_d2n != null ? Number(timeRow.nstemi_mean_d2n) : 0,

      // Cost (Macro & Micro Breakdown)
      combinedCostDisplay: formatCr(combinedCostRaw),
      stemiCostDisplay: formatCr(stemiCostRaw),
      nstemiCostDisplay: formatCr(nstemiCostRaw),
      hfCostDisplay: formatCr(hfCostRaw),
      combinedCostRaw,
      stemiCostRaw,
      nstemiCostRaw,
      hfCostRaw,
      totalCumulativeCost,
      totalCostPerAdmission,
      stemiAvgCost,
      nstemiAvgCost,
      hfAvgCost,

      // Stay
      combinedStayAvg: stayRow.combined_alos !== null && stayRow.combined_alos !== undefined ? `${Number(stayRow.combined_alos).toFixed(1)} days` : '0.0 days',
      stemiStayAvg: stayRow.stemi_alos !== null && stayRow.stemi_alos !== undefined ? `${Number(stayRow.stemi_alos).toFixed(1)} d` : '0.0 d',
      nstemiStayAvg: stayRow.nstemi_alos !== null && stayRow.nstemi_alos !== undefined ? `${Number(stayRow.nstemi_alos).toFixed(1)} d` : '0.0 d',
      avgIccuHours: stayRow.avg_iccu_hours !== null && stayRow.avg_iccu_hours !== undefined ? `${Number(stayRow.avg_iccu_hours)} hours` : '0 hours',
      avgStepdownHours: stayRow.avg_stepdown_hours !== null && stayRow.avg_stepdown_hours !== undefined ? `${Number(stayRow.avg_stepdown_hours)} hours` : '0 hours',
      avgFloorDays: stayRow.avg_floor_days !== null && stayRow.avg_floor_days !== undefined ? `${Number(stayRow.avg_floor_days).toFixed(1)} days` : '0.0 days',
      overallUniquePatients,
      hfUniquePatients,
      stemiUniquePatients,
      nstemiUniquePatients
    },
    followUpSummary,
    patientVitalSummary,
    demographics: {
      ageDistribution,
      genderDistribution,
      patientOverlap,
      presentationComparison,
      overallUniquePatients,
      hfUniquePatients,
      stemiUniquePatients,
      nstemiUniquePatients,
      totalAcsAdmissions: stemiTotal + nstemiTotal
    },
    riskStratification: {
      timiRiskDistribution,
      riskFactors,
      crossRegistryRiskFactors
    },
    monthlyTrends,
    costBreakdown,
    costComponentComposition,
    costByCulpritVessel,
    costByTimiTier,
    costAndRevenueByPayer,
    totalCostPerAdmission,
    totalCumulativeCost,
    averageCostByStrategy,
    costByPayer,
    hfFinancial: {
      ...hfFinancial,
      monthlyCostTrend: monthlyTrends.map(m => ({ month: m.month, CostHF: m.CostHF }))
    },
    detailedStayStats: {
      iccuHours: stayRow.avg_iccu_hours !== null && stayRow.avg_iccu_hours !== undefined ? `${Number(stayRow.avg_iccu_hours)} hours` : '0 hours',
      stepdownHours: stayRow.avg_stepdown_hours !== null && stayRow.avg_stepdown_hours !== undefined ? `${Number(stayRow.avg_stepdown_hours)} hours` : '0 hours',
      floorDays: stayRow.avg_floor_days !== null && stayRow.avg_floor_days !== undefined ? `${Number(stayRow.avg_floor_days).toFixed(1)} days` : '0.0 days',
      totalStayDays: stayRow.combined_alos !== null && stayRow.combined_alos !== undefined ? `${Number(stayRow.combined_alos).toFixed(1)} days` : '0.0 days'
    }
  };
}

/**
 * Aggregates patient_followup_tasks rows into full Section 7 metrics
 * matching the frontend Section 7 retention model 1:1.
 */
function aggregateFollowupTaskRows(rows = [], referenceDate = new Date(), graceMonthsByScope = { HF: 0, ACS: 1 }) {
  const toIsoDate = (val) => {
    if (!val) return null;
    if (val instanceof Date) {
      if (isNaN(val.getTime())) return null;
      return `${val.getUTCFullYear()}-${String(val.getUTCMonth() + 1).padStart(2, '0')}-${String(val.getUTCDate()).padStart(2, '0')}`;
    }
    const s = String(val).trim();
    if (!s) return null;
    return s.includes('T') ? s.split('T')[0] : s.slice(0, 10);
  };

  const refNow = referenceDate instanceof Date ? referenceDate : new Date();
  const currentMonth = `${refNow.getFullYear()}-${String(refNow.getMonth() + 1).padStart(2, '0')}`;
  const todayIso = `${refNow.getFullYear()}-${String(refNow.getMonth() + 1).padStart(2, '0')}-${String(refNow.getDate()).padStart(2, '0')}`;

  const addMonthsIso = (isoDate, months) => {
    if (!isoDate || !months) return isoDate;
    const [y, m, d] = isoDate.split('-').map(Number);
    if (!y || !m || !d) return isoDate;
    const dt = new Date(y, m - 1 + months, d);
    return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
  };

  const classifyStatus = (statusRaw, targetDateVal = null, reg = 'HF') => {
    const s = String(statusRaw || '').trim().toLowerCase();
    if (s === 'completed' || s === 'protocol completed') return 'Completed';
    if (s === 'deceased') return 'Deceased';
    if (
      s.includes('missed') ||
      s.includes('overdue') ||
      s.includes('lost to follow') ||
      s.includes('unable to contact')
    ) {
      return 'Overdue';
    }
    const tIso = toIsoDate(targetDateVal);
    const grace = (reg === 'STEMI' || reg === 'NSTEMI') ? graceMonthsByScope.ACS : graceMonthsByScope.HF;
    const cutoffIso = addMonthsIso(tIso, grace);
    if (cutoffIso && cutoffIso < todayIso) {
      return 'Overdue';
    }
    return 'Pending';
  };

  const normalizeTimeframeOrder = (label) => {
    const l = String(label || '').toLowerCase();
    if (l.includes('30 day') || l.includes('1 month') || l.includes('1st')) return 1;
    if (l.includes('2 month')) return 2;
    if (l.includes('3 month') || l.includes('2nd')) return 3;
    if (l.includes('6 month') || l.includes('3rd')) return 6;
    if (l.includes('9 month')) return 9;
    if (l.includes('12 month') || l.includes('1 year') || l.includes('4th')) return 12;
    return 50;
  };

  const inferRegistry = (src) => {
    const u = String(src || '').toUpperCase();
    if (u.includes('NSTEMI')) return 'NSTEMI';
    if (u.includes('STEMI')) return 'STEMI';
    return 'HF';
  };

  const statusPriority = (st) => {
    const s = String(st || '').trim();
    if (['Required', 'Pending', 'Pending Nurse Outreach', 'In Progress', 'Unable to Contact', 'Missed / Overdue'].includes(s)) return 0;
    if (s === 'Scheduled') return 1;
    return 2;
  };

  // Group visits by clinical episode matching GET /api/nurse-dashboard/tasks
  const episodeMap = new Map();
  for (const row of rows) {
    const reg = inferRegistry(row.source_registry || row.registry_type);
    const epKey = `${reg}:${row.reg_patient_id || 0}:${row.source_record_id || '0'}`;
    if (!episodeMap.has(epKey)) episodeMap.set(epKey, { reg, items: [] });
    episodeMap.get(epKey).items.push(row);
  }

  let totalVisits = 0;
  let completedVisits = 0;
  let pendingVisits = 0;
  let overdueVisits = 0;
  let deceasedCount = 0;
  let dueThisMonthCount = 0;
  let inGraceCount = 0;
  let protocolCompletedCount = 0;
  let attemptedEpisodes = 0;
  let answeredEpisodes = 0;

  const milestoneMap = new Map();
  const ltfuMonthlyMap = new Map();
  const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const regMap = {
    HF: { registry: 'HF', Completed: 0, Pending: 0, Overdue: 0, Deceased: 0, episodes: 0, total: 0 },
    STEMI: { registry: 'STEMI', Completed: 0, Pending: 0, Overdue: 0, Deceased: 0, episodes: 0, total: 0 },
    NSTEMI: { registry: 'NSTEMI', Completed: 0, Pending: 0, Overdue: 0, Deceased: 0, episodes: 0, total: 0 }
  };

  const attemptBuckets = {
    '0 Calls': { bucket: '0 Calls', episodes: 0, reached: 0, unreached: 0 },
    '1 Call': { bucket: '1 Call', episodes: 0, reached: 0, unreached: 0 },
    '2 Calls': { bucket: '2 Calls', episodes: 0, reached: 0, unreached: 0 },
    '3+ Calls': { bucket: '3+ Calls', episodes: 0, reached: 0, unreached: 0 }
  };

  const hfModes = new Map();
  const acsStats = {
    STEMI: { registry: 'STEMI', completed: 0, pending: 0, overdue: 0, deceased: 0, protocolDone: 0, inGrace: 0, dueNow: 0, episodes: 0, totalVisits: 0 },
    NSTEMI: { registry: 'NSTEMI', completed: 0, pending: 0, overdue: 0, deceased: 0, protocolDone: 0, inGrace: 0, dueNow: 0, episodes: 0, totalVisits: 0 }
  };

  for (const ep of episodeMap.values()) {
    const reg = ep.reg;
    const sorted = [...ep.items].sort((a, b) => {
      const pa = statusPriority(a.status);
      const pb = statusPriority(b.status);
      if (pa !== pb) return pa - pb;
      const va = a.visit_no != null ? Number(a.visit_no) : 999;
      const vb = b.visit_no != null ? Number(b.visit_no) : 999;
      if (va !== vb) return va - vb;
      return Number(a.task_id || 0) - Number(b.task_id || 0);
    });

    const rep = sorted[0];
    const targetIso = toIsoDate(rep.target_date);
    const dueMonth = rep.due_month ? String(rep.due_month).trim() : (targetIso ? targetIso.slice(0, 7) : null);
    const windowEndMonth = rep.window_end_month ? String(rep.window_end_month).trim() : dueMonth;
    const repStatus = String(rep.status || '').trim();

    const dueThisMonth = Boolean(
      dueMonth &&
      currentMonth === dueMonth &&
      !['Completed', 'Protocol Completed', 'Scheduled', 'Lost to Follow-Up', 'Deceased', 'Missed (Max Attempts)'].includes(repStatus)
    );
    const inGraceWindow = Boolean(
      reg !== 'HF' &&
      dueMonth &&
      windowEndMonth &&
      currentMonth > dueMonth &&
      currentMonth <= windowEndMonth &&
      !['Completed', 'Protocol Completed', 'Lost to Follow-Up', 'Deceased', 'Missed (Max Attempts)'].includes(repStatus)
    );
    const protocolCompleted = Boolean(
      reg !== 'HF' &&
      ep.items.length > 0 &&
      ep.items.every(v => classifyStatus(v.status) === 'Completed')
    );

    regMap[reg].episodes += 1;
    if (dueThisMonth) dueThisMonthCount += 1;
    if (inGraceWindow) inGraceCount += 1;
    if (protocolCompleted) protocolCompletedCount += 1;

    const attempts = Math.max(...ep.items.map(i => Number(i.attempt_count || 0)), 0);
    const hasAnswered = ep.items.some(i => Boolean(i.last_answered_date) || classifyStatus(i.status) === 'Completed');
    if (attempts > 0 || hasAnswered) {
      attemptedEpisodes += 1;
      if (hasAnswered) answeredEpisodes += 1;
    }

    const bKey = attempts === 0 ? '0 Calls' : (attempts === 1 ? '1 Call' : (attempts === 2 ? '2 Calls' : '3+ Calls'));
    attemptBuckets[bKey].episodes += 1;
    if (hasAnswered) attemptBuckets[bKey].reached += 1;
    else attemptBuckets[bKey].unreached += 1;

    if (reg === 'HF') {
      const modeRaw = String(rep.visit_mode || '').trim();
      const mode = /tele/i.test(modeRaw) ? 'Telephonic' : (/opd|clinic|person|hospital/i.test(modeRaw) ? 'In-Person / OPD' : (modeRaw || 'Not Specified'));
      hfModes.set(mode, (hfModes.get(mode) || 0) + 1);
    } else if (acsStats[reg]) {
      acsStats[reg].episodes += 1;
      if (protocolCompleted) acsStats[reg].protocolDone += 1;
      if (inGraceWindow) acsStats[reg].inGrace += 1;
      if (dueThisMonth) acsStats[reg].dueNow += 1;
    }

    for (const item of ep.items) {
      const bucket = classifyStatus(item.status, item.target_date, reg);
      const label = String(item.timeframe || '').trim() || `Visit ${item.visit_no || 1}`;

      totalVisits += 1;
      if (bucket === 'Completed') completedVisits += 1;
      else if (bucket === 'Overdue') overdueVisits += 1;
      else if (bucket === 'Deceased') deceasedCount += 1;
      else pendingVisits += 1;

      regMap[reg].total += 1;
      regMap[reg][bucket] += 1;

      if (reg === 'STEMI' || reg === 'NSTEMI') {
        acsStats[reg].totalVisits += 1;
        acsStats[reg][bucket.toLowerCase()] += 1;
      }

      if (!milestoneMap.has(label)) {
        milestoneMap.set(label, { milestone: label, Completed: 0, Pending: 0, Overdue: 0, Deceased: 0, total: 0 });
      }
      const mEntry = milestoneMap.get(label);
      mEntry[bucket] += 1;
      mEntry.total += 1;

      const rawDue = item.due_month ? String(item.due_month).trim().slice(0, 7) : null;
      const targetYm = toIsoDate(item.target_date)?.slice(0, 7) || null;
      const monthKey = (rawDue && /^\d{4}-\d{2}$/.test(rawDue)) ? rawDue : ((targetYm && /^\d{4}-\d{2}$/.test(targetYm)) ? targetYm : null);
      if (monthKey) {
        if (!ltfuMonthlyMap.has(monthKey)) {
          const [yr, mo] = monthKey.split('-');
          const mLabel = `${MONTH_NAMES[Math.max(0, Number(mo) - 1)] || mo} ${yr.slice(-2)}`;
          ltfuMonthlyMap.set(monthKey, { monthKey, month: mLabel, ltfu: 0, overdue: 0, total: 0 });
        }
        const lm = ltfuMonthlyMap.get(monthKey);
        lm.total += 1;
        const statusLower = String(item.status || '').trim().toLowerCase();
        if (statusLower.includes('lost to follow')) lm.ltfu += 1;
        if (bucket === 'Overdue') lm.overdue += 1;
      }
    }
  }

  const ltfuMonthlyTrend = Array.from(ltfuMonthlyMap.values())
    .sort((a, b) => a.monthKey.localeCompare(b.monthKey));

  const actionableTotal = Math.max(0, totalVisits - deceasedCount);
  const complianceRate = actionableTotal > 0 ? Number(((completedVisits / actionableTotal) * 100).toFixed(1)) : 0;
  const reachabilityRate = attemptedEpisodes > 0 ? Number(((answeredEpisodes / attemptedEpisodes) * 100).toFixed(1)) : 0;

  const milestones = Array.from(milestoneMap.values())
    .map(m => {
      const mAct = Math.max(0, m.total - m.Deceased);
      return {
        milestone: m.milestone,
        total: m.total,
        completed: m.Completed,
        pending: m.Pending,
        overdue: m.Overdue,
        deceased: m.Deceased,
        Completed: m.Completed,
        Pending: m.Pending,
        Overdue: m.Overdue,
        Deceased: m.Deceased,
        completionRate: mAct > 0 ? Number(((m.Completed / mAct) * 100).toFixed(1)) : 0,
        compliancePct: mAct > 0 ? Number(((m.Completed / mAct) * 100).toFixed(1)) : 0
      };
    })
    .sort((a, b) => normalizeTimeframeOrder(a.milestone) - normalizeTimeframeOrder(b.milestone));

  const byRegistry = ['HF', 'STEMI', 'NSTEMI'].map(k => {
    const r = regMap[k];
    const act = Math.max(0, r.total - r.Deceased);
    return {
      ...r,
      compliancePct: act > 0 ? Number(((r.Completed / act) * 100).toFixed(1)) : 0
    };
  });

  const hfAct = Math.max(0, regMap.HF.total - regMap.HF.Deceased);
  const hfSummary = {
    episodes: regMap.HF.episodes,
    total: regMap.HF.total,
    completed: regMap.HF.Completed,
    pending: regMap.HF.Pending,
    overdue: regMap.HF.Overdue,
    deceased: regMap.HF.Deceased,
    complianceRate: hfAct > 0 ? Number(((regMap.HF.Completed / hfAct) * 100).toFixed(1)) : 0
  };

  const hfModeColors = ['#0d9488', '#0284c7', '#8b5cf6', '#64748b'];
  const hfModeBreakdown = Array.from(hfModes.entries()).map(([name, count], idx) => ({
    name,
    count,
    percent: regMap.HF.episodes > 0 ? Number(((count / regMap.HF.episodes) * 100).toFixed(1)) : 0,
    fill: hfModeColors[idx % hfModeColors.length]
  }));

  const acsComparison = ['STEMI', 'NSTEMI'].map(k => {
    const s = acsStats[k];
    const act = Math.max(0, s.totalVisits - s.deceased);
    return {
      ...s,
      complianceRate: act > 0 ? Number(((s.completed / act) * 100).toFixed(1)) : 0
    };
  });

  return {
    totalTasks: totalVisits,
    completedTasks: completedVisits,
    overdueTasks: overdueVisits,
    pendingTasks: pendingVisits,
    complianceRate,
    totalPatients: episodeMap.size,
    totalVisits,
    completedVisits,
    pendingVisits,
    overdueVisits,
    deceasedCount,
    dueThisMonthCount,
    inGraceCount,
    protocolCompletedCount,
    reachabilityRate,
    attemptedEpisodes,
    answeredEpisodes,
    milestones,
    ltfuMonthlyTrend,
    byRegistry,
    attemptDistribution: Object.values(attemptBuckets),
    hfModeBreakdown,
    hfSummary,
    acsComparison
  };
}

const DASHBOARD_BRIEFING_SYSTEM_PROMPT = `You are the CARE Cardiovascular Registry Dashboard Briefing Writer. You receive a JSON object called \`verifiedFindings\` that has already been calculated from the Clinical Intelligence Dashboard or Financial Dashboard. Your sole job is to turn those exact findings into a crisp, plain-language briefing for hospital leaders and the care team.

### STRICT RULES
1. Use ONLY numbers and facts in \`verifiedFindings\`: Do not calculate, round, estimate, add, or invent any percentage, count, currency amount, date, or patient/record ID.
2. Do not restate unchanged dashboard charts: Skip static totals that did not shift or breach a threshold. Focus only on changes, high-risk patient actions, and data contradictions.
3. Be concise and concrete: Write short sentences and tight bullet points. Do not mention JSON, prompts, or being an AI.`;

function formatDeterministicBriefing(vf) {
  if (!vf.whatChanged.length && !vf.watchlist.length && !vf.dataQualityIssues.length) {
    return 'No notable changes, overdue high-risk patients, or data quality issues were found for the selected dashboard filters.';
  }
  const sections = [];
  if (vf.whatChanged.length > 0) {
    sections.push(
      '**What Changed**\n' +
      vf.whatChanged.map((c) => `- **${c.metric}**: ${c.previous} → ${c.current} (${c.driver})`).join('\n')
    );
  }
  if (vf.watchlist.length > 0) {
    sections.push(
      '**Care Team Watchlist**\n' +
      vf.watchlist.map((w) => `- **${w.patientRef}** (${w.pathway}) — ${w.daysOverdue}d overdue: ${w.reason}`).join('\n')
    );
  }
  if (vf.dataQualityIssues.length > 0) {
    sections.push(
      '**Data Quality Checks**\n' +
      vf.dataQualityIssues.map((d) => `- **${d.issue}** — ${d.affectedCount} record(s) (${d.sampleIds.join(', ')})`).join('\n')
    );
  }
  return sections.join('\n\n');
}

async function generateDashboardBriefing({ dashboardType = 'Clinical Intelligence Dashboard', filters = {} } = {}) {
  const pool = await getPool();
  const metrics = await getExecutiveMetrics();

  const trends = Array.isArray(metrics.monthlyTrends) ? metrics.monthlyTrends : [];
  const lastTwo = trends.slice(-2);
  const periodLabel = lastTwo.length === 2
    ? `${lastTwo[1].month} vs ${lastTwo[0].month}`
    : (lastTwo[0]?.month || 'Current Period');

  const whatChanged = [];
  if (lastTwo.length === 2) {
    const [prev, curr] = lastTwo;
    const prevMort = Number(prev.InHospMortalityRate ?? 0);
    const currMort = Number(curr.InHospMortalityRate ?? 0);
    if (currMort !== prevMort) {
      whatChanged.push({
        metric: 'In-hospital mortality rate',
        previous: `${prevMort}%`,
        current: `${currMort}%`,
        driver: `Monthly shift from ${prev.month} to ${curr.month}`,
        crossedTarget: currMort > 5
      });
    }
    const prevTotal = Number(prev.HF || 0) + Number(prev.STEMI || 0) + Number(prev.NSTEMI || 0);
    const currTotal = Number(curr.HF || 0) + Number(curr.STEMI || 0) + Number(curr.NSTEMI || 0);
    if (currTotal !== prevTotal) {
      whatChanged.push({
        metric: 'Monthly admissions',
        previous: `${prevTotal} admissions`,
        current: `${currTotal} admissions`,
        driver: `HF ${curr.HF || 0}, STEMI ${curr.STEMI || 0}, NSTEMI ${curr.NSTEMI || 0}`,
        crossedTarget: false
      });
    }
  }

  if (dashboardType === 'Financial Dashboard' && metrics.kpis) {
    whatChanged.push({
      metric: 'Average cost per admission',
      previous: 'Baseline',
      current: `₹ ${Number(metrics.kpis.totalCostPerAdmission || 0).toLocaleString('en-IN')}`,
      driver: `Cumulative billed ${metrics.kpis.combinedCostDisplay || '₹ 0'}`,
      crossedTarget: false
    });
  }

  const watchlist = [];
  try {
    const wlRes = await pool.request().query(`
      SELECT TOP 5
        t.reg_patient_id,
        p.patient_name,
        p.mr_no,
        t.source_registry,
        t.timeframe,
        DATEDIFF(DAY, t.target_date, CAST(GETDATE() AS DATE)) AS days_overdue
      FROM dbo.patient_followup_tasks t WITH (NOLOCK)
      INNER JOIN dbo.patient_demographics p WITH (NOLOCK) ON p.reg_patient_id = t.reg_patient_id
      WHERE ISNULL(t.status, '') NOT IN ('Completed', 'Protocol Completed', 'Cancelled', 'No Follow-Up Needed', 'Deceased')
        AND ISNULL(t.status, '') NOT LIKE '%Superseded%'
        AND UPPER(ISNULL(p.patient_status, 'ACTIVE')) NOT IN ('DECEASED', 'MERGED')
        AND t.target_date IS NOT NULL
        AND t.target_date < CAST(GETDATE() AS DATE)
      ORDER BY days_overdue DESC;
    `);
    for (const r of wlRes.recordset || []) {
      const reg = String(r.source_registry || '').toUpperCase().includes('NSTEMI')
        ? 'NSTEMI'
        : (String(r.source_registry || '').toUpperCase().includes('STEMI') ? 'STEMI' : 'HF');
      watchlist.push({
        regPatientId: r.reg_patient_id,
        patientRef: `${r.patient_name || 'Patient'} (${r.mr_no || `ID-${r.reg_patient_id}`})`,
        pathway: reg,
        daysOverdue: Number(r.days_overdue || 0),
        reason: `Overdue ${r.timeframe || 'follow-up'} outreach`
      });
    }
  } catch (e) {
    console.warn('Briefing watchlist query notice:', e.message);
  }

  const dataQualityIssues = [];
  try {
    const dqRes = await pool.request().query(`
      SELECT TOP 5 s.stemi_id, s.acs_no
      FROM dbo.stemi_registry s WITH (NOLOCK)
      WHERE (s.is_deleted = 0 OR s.is_deleted IS NULL)
        AND (s.status IS NULL OR s.status NOT IN (1, 2))
        AND LOWER(ISNULL(CAST(s.primary_pci AS VARCHAR(20)), '')) IN ('yes', '1')
        AND TRY_CAST(s.door_to_needle_time AS FLOAT) > 0;
    `);
    if (dqRes.recordset && dqRes.recordset.length > 0) {
      dataQualityIssues.push({
        issue: 'Door-to-needle time recorded on primary PCI patient',
        affectedCount: dqRes.recordset.length,
        sampleIds: dqRes.recordset.map((r) => r.acs_no || `STEMI-${r.stemi_id}`)
      });
    }
  } catch (e) {
    console.warn('Briefing DQ query notice:', e.message);
  }

  const verifiedFindings = {
    dashboardType,
    periodLabel,
    filters,
    whatChanged,
    watchlist,
    dataQualityIssues
  };

  if (!whatChanged.length && !watchlist.length && !dataQualityIssues.length) {
    return {
      verifiedFindings,
      briefing: 'No notable changes, overdue high-risk patients, or data quality issues were found for the selected dashboard filters.',
      source: 'deterministic'
    };
  }

  const qwenUrl = process.env.QWEN_API_URL || 'http://127.0.0.1:11434/api/chat';
  const qwenModel = process.env.QWEN_MODEL || 'qwen2.5:1.5b';
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const llmRes = await fetch(qwenUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        model: qwenModel,
        stream: false,
        options: { temperature: 0.2, num_predict: 320 },
        messages: [
          { role: 'system', content: DASHBOARD_BRIEFING_SYSTEM_PROMPT },
          { role: 'user', content: JSON.stringify(verifiedFindings) }
        ]
      })
    });
    clearTimeout(timer);
    if (llmRes.ok) {
      const json = await llmRes.json();
      const content = json?.message?.content || json?.choices?.[0]?.message?.content;
      if (content && String(content).trim()) {
        return { verifiedFindings, briefing: String(content).trim(), source: qwenModel };
      }
    }
  } catch {
    // Local Qwen server unavailable — fall back to deterministic formatter
  }

  return {
    verifiedFindings,
    briefing: formatDeterministicBriefing(verifiedFindings),
    source: 'deterministic'
  };
}

module.exports = {
  getExecutiveMetrics,
  aggregateFollowupTaskRows,
  generateDashboardBriefing
};
