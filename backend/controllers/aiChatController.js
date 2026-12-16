const { GoogleGenAI } = require('@google/genai');
const db = require('../config/db');
const { getCompactSchemaPrompt } = require('../services/aiSchemaCatalog');
const { createMasker } = require('../services/aiPhiMasker');
const { executeReadonlyQuery } = require('../services/aiSqlFirewall');

const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-2.5-flash';

function getGeminiClient() {
  if (!process.env.GEMINI_API_KEY) {
    throw new Error('GEMINI_API_KEY is not configured in .env');
  }
  return new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
}

async function loadSession(pool, sessionId, userId) {
  if (!sessionId) return null;
  try {
    const res = await pool.request()
      .input('sid', db.sql.NVarChar(100), String(sessionId))
      .input('uid', db.sql.Int, Number(userId || 0))
      .query(`
        SELECT TOP 1 session_id, user_id, active_patient_id, active_patient_name, active_pathway, recent_turns_json
        FROM dbo.ai_chat_sessions
        WHERE session_id = @sid AND user_id = @uid;
      `);
    return res.recordset?.[0] || null;
  } catch {
    return null;
  }
}

async function saveSession(pool, sessionId, userId, activePatient, activePathway, turns) {
  if (!sessionId || !userId) return;
  try {
    const trimmedTurns = JSON.stringify((turns || []).slice(-6));
    await pool.request()
      .input('sid', db.sql.NVarChar(100), String(sessionId))
      .input('uid', db.sql.Int, Number(userId))
      .input('pid', db.sql.Int, activePatient?.reg_patient_id || null)
      .input('pname', db.sql.NVarChar(200), activePatient?.patient_name || null)
      .input('pathway', db.sql.NVarChar(50), activePathway || null)
      .input('turns', db.sql.NVarChar(db.sql.MAX), trimmedTurns)
      .query(`
        MERGE dbo.ai_chat_sessions AS target
        USING (SELECT @sid AS session_id, @uid AS user_id) AS src
        ON target.session_id = src.session_id
        WHEN MATCHED THEN
          UPDATE SET user_id = @uid, active_patient_id = @pid, active_patient_name = @pname,
                     active_pathway = @pathway, recent_turns_json = @turns, updated_at = GETDATE()
        WHEN NOT MATCHED THEN
          INSERT (session_id, user_id, active_patient_id, active_patient_name, active_pathway, recent_turns_json, updated_at)
          VALUES (@sid, @uid, @pid, @pname, @pathway, @turns, GETDATE());
      `);
  } catch (err) {
    console.warn('[AI Audit] Session save notice:', err.message);
  }
}

function logAiAudit({ userId, role, sessionId, maskedPrompt, executedSql, rowCount, status }) {
  console.info(JSON.stringify({
    event: 'AI_CLINICAL_QUERY',
    timestamp: new Date().toISOString(),
    userId,
    role,
    sessionId,
    maskedPrompt,
    executedSql,
    rowCount,
    status
  }));
}

async function resolvePatientContext(q, sessionRow, clientActivePatient) {
  let activePatient = clientActivePatient || (sessionRow?.active_patient_id
    ? { reg_patient_id: sessionRow.active_patient_id, patient_name: sessionRow.active_patient_name }
    : null);

  const pidMatch = q.match(/(?:patient\s*id|id)\s*[:#]?\s*(\d+)/i);
  const mrMatch = q.match(/\b(MR[-_]?\d{3,10})\b/i);
  const nameMatch = q.match(/\b(?:for|about|patient|named)\s+([A-Za-z][A-Za-z\s]{1,40})(?:\?|$|\s+(?:in|with|from|who|have|has))/i);

  if (pidMatch) {
    const { rows } = await executeReadonlyQuery(
      `SELECT TOP 1 reg_patient_id, patient_name, mr_no, gender, patient_status
       FROM dbo.patient_demographics
       WHERE ISNULL(patient_status, '') <> 'MERGED' AND reg_patient_id = @pid`,
      { pid: parseInt(pidMatch[1], 10) }
    );
    if (rows[0]) activePatient = rows[0];
  } else if (mrMatch) {
    const { rows } = await executeReadonlyQuery(
      `SELECT TOP 1 reg_patient_id, patient_name, mr_no, gender, patient_status
       FROM dbo.patient_demographics
       WHERE ISNULL(patient_status, '') <> 'MERGED' AND mr_no LIKE @mr`,
      { mr: `%${mrMatch[1]}%` }
    );
    if (rows[0]) activePatient = rows[0];
  } else if (nameMatch) {
    const candidate = nameMatch[1].trim();
    if (!/^(he|she|him|her|they|them|this|that|the)$/i.test(candidate)) {
      const { rows } = await executeReadonlyQuery(
        `SELECT TOP 1 reg_patient_id, patient_name, mr_no, gender, patient_status
         FROM dbo.patient_demographics
         WHERE ISNULL(patient_status, '') <> 'MERGED' AND patient_name LIKE @name
         ORDER BY reg_patient_id DESC`,
        { name: `%${candidate}%` }
      );
      if (rows[0]) activePatient = rows[0];
    }
  }

  return activePatient;
}

exports.chatWithRegistry = async (req, res) => {
  const userId = req.user?.user_id || req.user?.id || 0;
  const role = req.user?.role || req.user?.role_name || 'UNKNOWN';
  const sessionId = req.body?.sessionId || `sess_${userId}`;
  const rawQuestion = String(req.body?.question || '').trim();

  if (!rawQuestion) {
    return res.status(400).json({ success: false, message: 'Question is required.' });
  }

  const masker = createMasker();
  let executedSql = '';

  try {
    const mainPool = await db.getPool();
    const sessionRow = await loadSession(mainPool, sessionId, userId);
    const activePatient = await resolvePatientContext(rawQuestion, sessionRow, req.body?.activePatient);

    let turns = [];
    try {
      turns = sessionRow?.recent_turns_json ? JSON.parse(sessionRow.recent_turns_json) : [];
    } catch { turns = []; }

    const maskedQuestion = masker.maskPrompt(rawQuestion, activePatient);
    const usesPronoun = /\b(he|she|his|her|him|they|their|this patient|that patient)\b/i.test(rawQuestion);

    const activeContextHint = activePatient
      ? `Active Patient Context: reg_patient_id = ${activePatient.reg_patient_id} (${masker.register('PATIENT', activePatient.patient_name)}). ${usesPronoun ? 'The user is referring to this active patient.' : ''}`
      : 'No active patient selected.';

    const ai = getGeminiClient();
    const schemaPrompt = await getCompactSchemaPrompt();

    // 1. Text-to-SQL generation (structured JSON, no search grounding)
    const sqlSystemPrompt = `You are a T-SQL generator for Microsoft SQL Server (CARE Cardiovascular Registry).
Return ONLY valid JSON: { "sql": "SELECT ...", "params": { "paramName": value } }
Rules:
- Use ONLY tables and columns from the schema below.
- Use @paramName placeholders for any filter values.
- If Active Patient Context is provided and the question is about that patient (or uses pronouns like he/she/his/her), filter by reg_patient_id = @pid with params: { "pid": ${activePatient?.reg_patient_id || 0} }.
- Never use semicolons, comments, or write operations.
${schemaPrompt}`;

    const sqlResp = await ai.models.generateContent({
      model: GEMINI_MODEL,
      contents: `${activeContextHint}\nRecent turns: ${JSON.stringify(turns.slice(-2))}\nQuestion: ${maskedQuestion}`,
      config: {
        systemInstruction: sqlSystemPrompt,
        responseMimeType: 'application/json',
        temperature: 0.1
      }
    });

    const parsed = JSON.parse(sqlResp.text || '{}');
    const { safeSql, rows } = await executeReadonlyQuery(parsed.sql, parsed.params || {});
    executedSql = safeSql;

    // 2. Mask PHI in returned rows before sending to Gemini for answer framing
    const maskedRows = masker.maskRows(rows);

    const answerResp = await ai.models.generateContent({
      model: GEMINI_MODEL,
      contents: `Question: ${maskedQuestion}\nSQL Result Rows (${maskedRows.length}): ${JSON.stringify(maskedRows)}`,
      config: {
        systemInstruction: `You are the CARE Cardiovascular Registry Clinical Assistant. Frame a clear, concise, accurate answer using ONLY the provided SQL result rows. Preserve any {{PATIENT_X}}, {{MR_X}}, {{PHONE_X}} placeholders verbatim. For any financial/cost figures, ALWAYS use Indian Rupees (₹) — never $ or USD — and format in Indian numbering style with Crores/Lakhs where helpful (e.g., ₹ 69,37,291 / ₹ 0.69 Cr).

If the user asks for a **summary / briefing / overview** of a dashboard or registry, format your response using this 9-section clinical summary structure (adapt length if they ask for Executive 2-min = 1,3,4,7; Clinical Head = 1-8; Audit = 1-9):
1. **Headline** (1-2 sentences: conclusion first, numbers second)
2. **Scope & Data Period** (registry, date range, encounter & patient counts)
3. **Key Indicators vs Targets** (always give denominator e.g. "5 of 250", target, and status)
4. **What Changed** (compare vs baseline/prior period if in rows, or note single-period snapshot)
5. **Drivers** (why it changed)
6. **Risks & Concerns** (overdue follow-ups, low adherence, etc.)
7. **Actions & Owners** (named owner + target date)
8. **Data Quality Caveats** (short, at the end)
9. **Drill-Down Links** (relevant tabs: HF, STEMI, NSTEMI, Financial, Follow-Up Report)`,
        temperature: 0.2
      }
    });

    const finalReply = masker.unmaskText(answerResp.text || 'No results found.');

    turns.push({ q: maskedQuestion, a: masker.maskPrompt(finalReply, activePatient) });
    await saveSession(mainPool, sessionId, userId, activePatient, sessionRow?.active_pathway || null, turns);

    logAiAudit({
      userId,
      role,
      sessionId,
      maskedPrompt: maskedQuestion,
      executedSql,
      rowCount: rows.length,
      status: 'SUCCESS'
    });

    return res.json({
      success: true,
      reply: finalReply,
      activePatient,
      rowCount: rows.length
    });
  } catch (err) {
    const maskedErrPrompt = masker.maskPrompt(rawQuestion, null);
    logAiAudit({
      userId,
      role,
      sessionId,
      maskedPrompt: maskedErrPrompt,
      executedSql,
      rowCount: 0,
      status: `ERROR: ${err.message}`
    });
    return res.status(err.message.startsWith('SQL Firewall:') ? 403 : 500).json({
      success: false,
      message: err.message.startsWith('SQL Firewall:')
        ? err.message
        : 'Unable to process AI query right now.'
    });
  }
};
