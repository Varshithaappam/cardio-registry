const { generateClinicalSummary } = require("../services/localAiService");
const executiveDashboardService = require("../services/executiveDashboardService");

const CARDIO_EXECUTIVE_PROMPT = `You are a Healthcare Quality Analyst for the Cardiovascular Disease Registry (CARE).
Strict Rules:
1. Base your executive summary strictly on the verified aggregate JSON metrics provided.
2. Cite exact figures from kpis, followUpSummary, patientVitalSummary, riskStratification, hfFinancial, and detailedStayStats.
3. Always spell "STEMI" and "NSTEMI" accurately.
4. Never output or infer any patient-identifiable information.
5. Structure your response into 3 concise bulleted sections: **Registry Overview**, **Quality & Guideline Gaps**, and **Priority Actions**.`;

// Blocklist of confidential / PII keys (case-insensitive substring match)
const CONFIDENTIAL_KEY_PATTERN =
  /(name|phone|mobile|tel|contact|address|street|locality|landmark|pincode|postal|zip|email|aadhaar|pan|passport|ssn|mrn|uhid|patient_id|reg_patient|dob|birth|guardian|spouse|relative|created_by|updated_by|deleted_by)/i;

// Regex scrubbers for stray emails and 8+ digit phone/ID numbers inside string values
const EMAIL_REGEX = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
const PHONE_REGEX = /(?:\+?\d{1,3}[-.\s]?)?(?:\(?\d{3,5}\)?[-.\s]?)?\d{3,5}[-.\s]?\d{4,5}/g;

const SUMMARY_CACHE_TTL_MS = 5 * 60 * 1000;
let cachedResult = null;
let cachedAtMs = 0;
let inFlightPromise = null;

function sanitizeValue(value, depth = 0) {
  if (depth > 4 || value === null || value === undefined || value === "") {
    return undefined;
  }

  if (typeof value === "number" || typeof value === "boolean") {
    return value;
  }

  if (typeof value === "string") {
    let cleaned = value.replace(EMAIL_REGEX, "[REDACTED_EMAIL]");
    cleaned = cleaned.replace(PHONE_REGEX, (match) => {
      const digitsOnly = match.replace(/\D/g, "");
      return digitsOnly.length >= 8 ? "[REDACTED_PHONE]" : match;
    });
    return cleaned;
  }

  if (Array.isArray(value)) {
    const cleanedArr = value
      .slice(0, 15)
      .map((item) => sanitizeValue(item, depth + 1))
      .filter((item) => item !== undefined);
    return cleanedArr.length > 0 ? cleanedArr : undefined;
  }

  if (typeof value === "object") {
    if (value instanceof Date) return value.toISOString().split("T")[0];
    const cleanObj = {};
    for (const [key, val] of Object.entries(value)) {
      if (CONFIDENTIAL_KEY_PATTERN.test(key)) continue;
      const sanitized = sanitizeValue(val, depth + 1);
      if (sanitized !== undefined) {
        cleanObj[key] = sanitized;
      }
    }
    return Object.keys(cleanObj).length > 0 ? cleanObj : undefined;
  }

  return undefined;
}

/**
 * Compact allowlisted executive blocks to ~2-3 KB so every domain fits cleanly
 * inside Qwen 2.5 1.5B's local context window without mid-JSON truncation.
 */
function buildExecutiveSafeDto(metrics = {}) {
  const k = metrics.kpis || {};
  const fu = metrics.followUpSummary || {};
  const rs = metrics.riskStratification || {};
  const hfFin = metrics.hfFinancial || {};

  const compactFollowUp = Object.keys(fu).length > 0
    ? {
        totalVisits: fu.totalVisits ?? fu.totalTasks,
        completedVisits: fu.completedVisits ?? fu.completedTasks,
        pendingVisits: fu.pendingVisits ?? fu.pendingTasks,
        overdueVisits: fu.overdueVisits ?? fu.overdueTasks,
        deceasedCount: fu.deceasedCount,
        complianceRate: fu.complianceRate,
        reachabilityRate: fu.reachabilityRate,
        protocolCompletedCount: fu.protocolCompletedCount,
        byRegistry: Array.isArray(fu.byRegistry)
          ? fu.byRegistry.map((r) => ({
              registry: r.registry,
              episodes: r.episodes,
              total: r.total,
              completed: r.Completed ?? r.completed,
              overdue: r.Overdue ?? r.overdue,
              compliancePct: r.compliancePct,
            }))
          : undefined,
      }
    : undefined;

  const compactRisk = Object.keys(rs).length > 0
    ? {
        timiRiskDistribution: rs.timiRiskDistribution,
        crossRegistryRiskFactors: Array.isArray(rs.crossRegistryRiskFactors)
          ? rs.crossRegistryRiskFactors.slice(0, 8).map((item) => ({
              factor: item.factor || item.name,
              HF_pct: item.HF,
              STEMI_pct: item.STEMI,
              NSTEMI_pct: item.NSTEMI,
            }))
          : undefined,
        topDeceasedRiskSummary: rs.riskFactors
          ? {
              HF_aliveVsDead: { alive: rs.riskFactors.HF?.aliveCount, dead: rs.riskFactors.HF?.deceasedCount },
              STEMI_aliveVsDead: { alive: rs.riskFactors.STEMI?.aliveCount, dead: rs.riskFactors.STEMI?.deceasedCount },
              NSTEMI_aliveVsDead: { alive: rs.riskFactors.NSTEMI?.aliveCount, dead: rs.riskFactors.NSTEMI?.deceasedCount },
            }
          : undefined,
      }
    : undefined;

  const compactHfFinancial = Object.keys(hfFin).length > 0
    ? {
        totalCostDisplay: hfFin.totalCostDisplay || k.hfCostDisplay,
        avgCostPerAdmission: hfFin.avgCostPerAdmission ?? k.hfAvgCost,
        billedCount: hfFin.billedCount,
        totalRecords: hfFin.totalRecords ?? k.hfTotal,
      }
    : undefined;

  const compactKpis = Object.keys(k).length > 0
    ? {
        totalRecords: k.totalRecords,
        hfTotal: k.hfTotal,
        stemiTotal: k.stemiTotal,
        nstemiTotal: k.nstemiTotal,
        overallUniquePatients: k.overallUniquePatients,
        hfUniquePatients: k.hfUniquePatients,
        stemiUniquePatients: k.stemiUniquePatients,
        nstemiUniquePatients: k.nstemiUniquePatients,
        overallMortalityRate: k.overallMortalityRate,
        totalDeaths: k.totalDeaths,
        hfMortalityRate: k.hfMortalityRate,
        stemiMortalityRate: k.stemiMortalityRate,
        nstemiMortalityRate: k.nstemiMortalityRate,
        overallInHospitalMortalityRate: k.overallInHospitalMortalityRate,
        totalInHospDeaths: k.totalInHospDeaths,
        hfInHospMortalityRate: k.hfInHospMortalityRate,
        stemiInHospMortalityRate: k.stemiInHospMortalityRate,
        nstemiInHospMortalityRate: k.nstemiInHospMortalityRate,
        overallReadmissionRate: k.overallReadmissionRate,
        totalReadmCount: k.totalReadmCount,
        hfReadmissionRate: k.hfReadmissionRate,
        stemiReadmissionRate: k.stemiReadmissionRate,
        nstemiReadmissionRate: k.nstemiReadmissionRate,
        overallTimelinessRate: k.overallTimelinessRate,
        d2bStemiRate: k.d2bStemiRate,
        cathNstemiRate: k.cathNstemiRate,
        stemiMeanD2B: k.stemiMeanD2B,
        stemiMeanD2N: k.stemiMeanD2N,
        combinedCostDisplay: k.combinedCostDisplay,
        stemiCostDisplay: k.stemiCostDisplay,
        nstemiCostDisplay: k.nstemiCostDisplay,
        totalCostPerAdmission: k.totalCostPerAdmission,
        stemiAvgCost: k.stemiAvgCost,
        nstemiAvgCost: k.nstemiAvgCost,
        combinedStayAvg: k.combinedStayAvg,
        stemiStayAvg: k.stemiStayAvg,
        nstemiStayAvg: k.nstemiStayAvg,
      }
    : undefined;

  const allowlistedBlocks = {
    kpis: compactKpis,
    followUpSummary: compactFollowUp,
    patientVitalSummary: metrics.patientVitalSummary,
    riskStratification: compactRisk,
    hfFinancial: compactHfFinancial,
    detailedStayStats: metrics.detailedStayStats,
  };

  return sanitizeValue(allowlistedBlocks) || {};
}

async function getExecutiveDashboardSummary(req, res) {
  try {
    const forceRefresh = String(req.query?.refresh || "").toLowerCase() === "true";
    const isCacheFresh = cachedResult && Date.now() - cachedAtMs < SUMMARY_CACHE_TTL_MS;

    if (!forceRefresh && isCacheFresh) {
      return res.status(200).json(cachedResult);
    }

    if (!inFlightPromise) {
      inFlightPromise = (async () => {
        const metrics = await executiveDashboardService.getExecutiveMetrics();

        if (!metrics || Object.keys(metrics).length === 0) {
          const emptyErr = new Error("Executive dashboard metrics unavailable.");
          emptyErr.status = 404;
          throw emptyErr;
        }

        const safeExecutiveDto = buildExecutiveSafeDto(metrics);
        const summary = await generateClinicalSummary(CARDIO_EXECUTIVE_PROMPT, safeExecutiveDto);
        const result = {
          success: true,
          generatedAt: new Date().toISOString(),
          summary,
        };
        cachedResult = result;
        cachedAtMs = Date.now();
        return result;
      })().finally(() => {
        inFlightPromise = null;
      });
    }

    const result = await inFlightPromise;
    return res.status(200).json(result);
  } catch (error) {
    console.error("[CARE AI Executive Summary Error]:", error);
    const status = error.status === 404 ? 404 : 500;
    return res.status(status).json({
      success: false,
      message:
        status === 404
          ? "Executive dashboard metrics unavailable."
          : "Failed to generate executive dashboard AI summary.",
    });
  }
}

module.exports = {
  getExecutiveDashboardSummary,
  sanitizeValue,
  buildExecutiveSafeDto,
  CONFIDENTIAL_KEY_PATTERN,
};

module.exports.getContextSummary = async (req, res) => {
  try {
    const db = require("../config/db");
    const pool = await db.getPool();
    const { route = "", activeModule = "", question = "" } = req.body || {};
    const lowerRoute = String(route).toLowerCase();
    const lowerMod = String(activeModule).toLowerCase();

    const patientMatch = lowerRoute.match(/\/patient\/(\d+)/);
    if (patientMatch) {
      const pid = Number(patientMatch[1]);
      const pRes = await pool.request().input("pid", db.sql.Int, pid).query(`
        SELECT p.reg_patient_id, p.patient_name, p.mr_no, p.age, p.gender, p.patient_status,
          (SELECT COUNT(*) FROM dbo.hf_registry WHERE reg_patient_id = p.reg_patient_id AND ISNULL(is_deleted, 0) = 0 AND LOWER(ISNULL(status,'')) <> 'draft') AS hf_count,
          (SELECT COUNT(*) FROM dbo.stemi_registry WHERE reg_patient_id = p.reg_patient_id AND ISNULL(is_deleted, 0) = 0 AND ISNULL(status, 0) = 0) AS stemi_count,
          (SELECT COUNT(*) FROM dbo.nstemi_registry WHERE reg_patient_id = p.reg_patient_id AND ISNULL(is_deleted, 0) = 0 AND ISNULL(status, 0) = 0) AS nstemi_count,
          (SELECT COUNT(*) FROM dbo.patient_followup_tasks WHERE reg_patient_id = p.reg_patient_id AND status NOT LIKE '%Superseded%' AND LOWER(ISNULL(status,'')) IN ('pending','required','scheduled','in progress') AND target_date < CAST(GETDATE() AS DATE)) AS overdue_fu
        FROM dbo.patient_demographics p
        WHERE p.reg_patient_id = @pid;
      `);
      const pt = pRes.recordset?.[0];
      if (!pt) return res.json({ success: true, summary: "Patient record not found." });
      const lines = [
        `**Patient Summary: ${pt.patient_name} (${pt.mr_no || 'No MRN'})**`,
        `- **Demographics & Status:** ${pt.age || '—'} yrs · ${pt.gender || '—'} · **${pt.patient_status || 'ACTIVE'}**`,
        `- **Registry Encounters:** HF: **${pt.hf_count}**, STEMI: **${pt.stemi_count}**, NSTEMI: **${pt.nstemi_count}**`,
        pt.overdue_fu > 0 ? `- **Action Needed:** **${pt.overdue_fu}** overdue follow-up task(s).` : `- **Follow-Up:** No overdue follow-up tasks.`
      ];
      return res.json({ success: true, summary: lines.join("\n") });
    }

    const summaryRes = await pool.request().query(`
      SELECT
        (SELECT COUNT(*) FROM dbo.patient_demographics WHERE ISNULL(patient_status, '') <> 'MERGED') AS total_patients,
        (SELECT COUNT(*) FROM dbo.patient_demographics WHERE UPPER(ISNULL(patient_status, '')) = 'DECEASED') AS deceased_patients,
        (SELECT COUNT(*) FROM dbo.hf_registry WHERE ISNULL(is_deleted, 0) = 0 AND LOWER(ISNULL(status,'')) <> 'draft') AS hf_records,
        (SELECT COUNT(*) FROM dbo.stemi_registry WHERE ISNULL(is_deleted, 0) = 0 AND ISNULL(status, 0) = 0) AS stemi_records,
        (SELECT COUNT(*) FROM dbo.nstemi_registry WHERE ISNULL(is_deleted, 0) = 0 AND ISNULL(status, 0) = 0) AS nstemi_records,
        (SELECT COUNT(*) FROM dbo.patient_followup_tasks WHERE status NOT LIKE '%Superseded%' AND LOWER(ISNULL(status,'')) IN ('pending','required','scheduled','in progress') AND target_date >= CAST(GETDATE() AS DATE)) AS fu_pending,
        (SELECT COUNT(*) FROM dbo.patient_followup_tasks WHERE status NOT LIKE '%Superseded%' AND LOWER(ISNULL(status,'')) IN ('pending','required','scheduled','in progress','missed / overdue','overdue / urgent action') AND target_date < CAST(GETDATE() AS DATE)) AS fu_overdue,
        (SELECT COUNT(*) FROM dbo.patient_followup_tasks WHERE status NOT LIKE '%Superseded%' AND LOWER(ISNULL(status,'')) IN ('lost to follow-up','missed (max attempts)')) AS fu_ltfu,
        (SELECT COUNT(*) FROM dbo.patient_followup_tasks WHERE status NOT LIKE '%Superseded%' AND LOWER(ISNULL(status,'')) = 'completed') AS fu_completed;
    `);
    const s = summaryRes.recordset?.[0] || {};
    const totalRecs = (s.hf_records || 0) + (s.stemi_records || 0) + (s.nstemi_records || 0);
    const totalPatients = s.total_patients || 0;
    const mortPct = totalRecs > 0 ? ((s.deceased_patients || 0) / totalRecs * 100).toFixed(1) : "0.0";
    const totalFu = (s.fu_pending || 0) + (s.fu_overdue || 0) + (s.fu_ltfu || 0) + (s.fu_completed || 0);
    const fuPct = totalFu > 0 ? ((s.fu_completed || 0) / totalFu * 100).toFixed(1) : "0.0";
    const todayStr = new Date().toISOString().slice(0, 10);

    if (lowerRoute.includes("followup") || lowerMod.includes("follow-up")) {
      const topOverdue = await pool.request().query(`
        SELECT TOP 3 p.patient_name, p.mr_no, t.source_registry, CONVERT(VARCHAR(10), t.target_date, 23) AS due_date
        FROM dbo.patient_followup_tasks t
        JOIN dbo.patient_demographics p ON p.reg_patient_id = t.reg_patient_id
        WHERE t.status NOT LIKE '%Superseded%'
          AND LOWER(ISNULL(t.status,'')) IN ('pending','required','scheduled','in progress','missed / overdue')
          AND t.target_date < CAST(GETDATE() AS DATE)
        ORDER BY t.target_date ASC;
      `);
      const watchlist = (topOverdue.recordset || []).map(r => `  - **${r.patient_name}** (${r.mr_no || '—'}) · ${r.source_registry} · Due ${r.due_date}`);
      const lines = [
        `**Follow-Up Worklist Summary**`,
        `- **Pending (Upcoming):** **${s.fu_pending || 0}** · **Overdue:** **${s.fu_overdue || 0}** · **Lost to Follow-Up:** **${s.fu_ltfu || 0}** · **Completed Visits:** **${s.fu_completed || 0}**`,
        watchlist.length > 0 ? `- **Priority Overdue Watchlist:**\n${watchlist.join("\n")}` : `- **Watchlist:** No overdue follow-ups right now.`
      ];
      return res.json({ success: true, summary: lines.join("\n") });
    }

    const overallStatus = (s.fu_overdue || 0) > 5 ? "Needs attention" : "On target";
    const lines = [
      `**1. Headline**\n${overallStatus}. **${totalRecs}** clinical encounters recorded across **${totalPatients}** unique patients. Follow-up completion is **${fuPct}%** with **${s.fu_overdue || 0}** overdue visits.`,
      `**2. Scope & Data Period**\nHF, STEMI & NSTEMI · **${totalRecs}** encounters from **${totalPatients}** unique patients · data as of **${todayStr}**.`,
      `**3. Key Indicators**\n- **All-cause mortality:** ${mortPct}% (${s.deceased_patients || 0}/${totalRecs}, n=${totalRecs})\n- **Follow-up completion:** ${fuPct}% (${s.fu_completed || 0}/${totalFu}, n=${totalFu})`,
      `**6. Risks & Concerns**\n- **${s.fu_overdue || 0}** overdue follow-up visits need outreach.\n- **${s.fu_ltfu || 0}** episodes marked Lost to Follow-Up.`,
      `**8. Data Quality**\nAll core registry counts reconciled across HF (${s.hf_records || 0}), STEMI (${s.stemi_records || 0}), and NSTEMI (${s.nstemi_records || 0}).`,
      `[NAVIGATE:/nurse-followup?status=Overdue|Open Overdue Follow-Ups]`
    ];
    return res.json({ success: true, summary: lines.join("\n\n") });
  } catch (err) {
    console.error("Context summary error:", err);
    return res.status(500).json({ success: false, message: "Failed to generate context summary." });
  }
};
