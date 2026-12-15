const db = require("../config/db");

/**
 * Safely extract a patient name from natural language questions
 * like "how many records for ramu" or "tell me about patient Suresh".
 */
function extractPatientName(question = "") {
  const q = String(question || "").trim();
  const patterns = [
    /(?:for|about|of|patient)\s+([a-zA-Z][a-zA-Z0-9.\s]{1,40}?)(?:\s+(?:patient|record|records|history|smoking|diabetes|ef|lvef|followup|follow-up|status|age|phone)\b|[?.!]|$)/i,
    /^([a-zA-Z][a-zA-Z0-9.\s]{1,30}?)\s+(?:patient|records|history|status)\b/i
  ];
  for (const re of patterns) {
    const m = q.match(re);
    if (m && m[1]) {
      const candidate = m[1].trim();
      const stopWords = new Set(["the", "this", "that", "all", "any", "my", "our", "screen", "dashboard", "patient", "patients", "records", "followups", "followup"]);
      if (!stopWords.has(candidate.toLowerCase()) && candidate.length >= 2) {
        return candidate;
      }
    }
  }
  return null;
}

exports.chatWithRegistry = async (req, res) => {
  try {
    const pool = await db.getPool();
    const { question = "", activePatient = null } = req.body || {};
    const q = String(question || "").trim();
    const lowerQ = q.toLowerCase();

    if (!q) {
      return res.json({ success: true, reply: "Please ask a question about any patient, registry, or metric.", activePatient });
    }

    // 1. Resolve patient context (new name in question OR remembered activePatient)
    const extractedName = extractPatientName(q);
    let currentPatient = activePatient;

    const pidMatch = q.match(/(?:patient\s*id|id)\s*[:#]?\s*(\d+)/i);
    if (pidMatch) {
      const pSearch = await pool.request()
        .input("pid", db.sql.Int, parseInt(pidMatch[1], 10))
        .query(`
          SELECT TOP 1 reg_patient_id, patient_name, mr_no, gender, patient_status
          FROM dbo.patient_demographics
          WHERE ISNULL(patient_status, '') <> 'MERGED'
            AND reg_patient_id = @pid;
        `);
      if (pSearch.recordset && pSearch.recordset.length > 0) {
        currentPatient = pSearch.recordset[0];
      }
    } else if (extractedName) {
      const pSearch = await pool.request()
        .input("name", db.sql.NVarChar(100), `%${extractedName}%`)
        .query(`
          SELECT TOP 1 reg_patient_id, patient_name, mr_no, gender, patient_status
          FROM dbo.patient_demographics
          WHERE ISNULL(patient_status, '') <> 'MERGED'
            AND (patient_name LIKE @name OR mr_no LIKE @name)
          ORDER BY reg_patient_id DESC;
        `);
      if (pSearch.recordset && pSearch.recordset.length > 0) {
        currentPatient = pSearch.recordset[0];
      }
    }

    // 2. If question refers to a patient (either newly found or via pronoun like "he/she/his/her/their")
    const usesPronoun = /\b(he|she|his|her|him|they|their|this patient)\b/i.test(q);
    if (currentPatient && (pidMatch || extractedName || usesPronoun)) {
      const pid = currentPatient.reg_patient_id;
      const detailRes = await pool.request()
        .input("pid", db.sql.Int, pid)
        .query(`
          SELECT
            (SELECT COUNT(*) FROM dbo.hf_registry WHERE reg_patient_id = @pid AND ISNULL(is_deleted, 0) = 0 AND LOWER(ISNULL(status,'')) <> 'draft') AS hf_count,
            (SELECT COUNT(*) FROM dbo.stemi_registry WHERE reg_patient_id = @pid AND ISNULL(is_deleted, 0) = 0 AND ISNULL(status, 0) = 0) AS stemi_count,
            (SELECT COUNT(*) FROM dbo.nstemi_registry WHERE reg_patient_id = @pid AND ISNULL(is_deleted, 0) = 0 AND ISNULL(status, 0) = 0) AS nstemi_count,
            (SELECT TOP 1 status FROM dbo.patient_followup_tasks WHERE reg_patient_id = @pid AND status NOT LIKE '%Superseded%' ORDER BY task_id DESC) AS latest_fu_status,
            (SELECT TOP 1 CONVERT(VARCHAR(10), target_date, 23) FROM dbo.patient_followup_tasks WHERE reg_patient_id = @pid AND status NOT LIKE '%Superseded%' ORDER BY task_id DESC) AS latest_fu_date;
        `);
      const d = detailRes.recordset?.[0] || {};
      const totalEnc = (d.hf_count || 0) + (d.stemi_count || 0) + (d.nstemi_count || 0);

      if (lowerQ.includes("followup") || lowerQ.includes("follow-up") || lowerQ.includes("overdue")) {
        return res.json({
          success: true,
          reply: `**${currentPatient.patient_name}** (${currentPatient.mr_no || '—'}): Latest follow-up status is **${d.latest_fu_status || 'None'}** (Target date: **${d.latest_fu_date || '—'}**).`,
          activePatient: currentPatient
        });
      }

      return res.json({
        success: true,
        reply: `**${currentPatient.patient_name}** (${currentPatient.mr_no || '—'}) · ${currentPatient.gender || '—'} · Status: **${currentPatient.patient_status || 'ACTIVE'}**\n- **Total Records:** **${totalEnc}** (**${d.hf_count || 0}** HF, **${d.stemi_count || 0}** STEMI, **${d.nstemi_count || 0}** NSTEMI)\n- **Latest Follow-Up:** ${d.latest_fu_status || 'None'} (${d.latest_fu_date || '—'})`,
        activePatient: currentPatient
      });
    }

    // 3. General Cohort / Database Questions
    const statsRes = await pool.request().query(`
      SELECT
        (SELECT COUNT(*) FROM dbo.patient_demographics WHERE ISNULL(patient_status, '') <> 'MERGED') AS total_patients,
        (SELECT COUNT(*) FROM dbo.patient_demographics WHERE UPPER(ISNULL(patient_status, '')) = 'DECEASED') AS deceased_patients,
        (SELECT COUNT(*) FROM dbo.patient_demographics WHERE ISNULL(patient_status, '') <> 'MERGED' AND LOWER(ISNULL(gender,'')) = 'female') AS female_patients,
        (SELECT COUNT(*) FROM dbo.patient_demographics WHERE ISNULL(patient_status, '') <> 'MERGED' AND LOWER(ISNULL(gender,'')) = 'male') AS male_patients,
        (SELECT COUNT(*) FROM dbo.hf_registry WHERE ISNULL(is_deleted, 0) = 0 AND LOWER(ISNULL(status,'')) <> 'draft') AS hf_records,
        (SELECT COUNT(*) FROM dbo.stemi_registry WHERE ISNULL(is_deleted, 0) = 0 AND ISNULL(status, 0) = 0) AS stemi_records,
        (SELECT COUNT(*) FROM dbo.nstemi_registry WHERE ISNULL(is_deleted, 0) = 0 AND ISNULL(status, 0) = 0) AS nstemi_records,
        (SELECT COUNT(*) FROM dbo.patient_followup_tasks WHERE status NOT LIKE '%Superseded%' AND LOWER(ISNULL(status,'')) IN ('pending','required','scheduled','in progress') AND target_date < CAST(GETDATE() AS DATE)) AS fu_overdue,
        (SELECT COUNT(*) FROM dbo.patient_followup_tasks WHERE status NOT LIKE '%Superseded%' AND LOWER(ISNULL(status,'')) IN ('pending','required','scheduled','in progress') AND target_date >= CAST(GETDATE() AS DATE)) AS fu_pending,
        (SELECT COUNT(*) FROM dbo.patient_followup_tasks WHERE status NOT LIKE '%Superseded%' AND LOWER(ISNULL(status,'')) = 'completed') AS fu_completed;
    `);
    const st = statsRes.recordset?.[0] || {};
    const totalRecs = (st.hf_records || 0) + (st.stemi_records || 0) + (st.nstemi_records || 0);

    return res.json({
      success: true,
      reply: `Here is the live database snapshot:\n- **Patients:** **${st.total_patients || 0}** total (**${st.male_patients || 0}** Male, **${st.female_patients || 0}** Female, **${st.deceased_patients || 0}** Deceased)\n- **Clinical Records:** **${totalRecs}** (**${st.hf_records || 0}** HF, **${st.stemi_records || 0}** STEMI, **${st.nstemi_records || 0}** NSTEMI)\n- **Follow-Ups:** **${st.fu_pending || 0}** Pending, **${st.fu_overdue || 0}** Overdue, **${st.fu_completed || 0}** Completed`,
      activePatient: currentPatient
    });
  } catch (err) {
    console.error("AI Chat error:", err);
    return res.status(500).json({ success: false, message: "Failed to query registry database." });
  }
};
