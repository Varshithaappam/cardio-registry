/**
 * Live Schema Catalog for CARE Cardiovascular Registry (Microsoft SQL Server `care` database).
 * Auto-loads exact table names, column names, and SQL data types from INFORMATION_SCHEMA.
 * Contains zero real patient data.
 */

const sql = require('mssql');

const EXCLUDED_TABLES = new Set([
  'users',
  'system_audit_log',
  'patient_match_audit',
  'hf_files_audit',
  'hf_registry_audit',
  'ai_chat_sessions',
  'sysdiagrams'
]);

let cachedAllowedTables = null;
let cachedSchemaPrompt = null;
let cachedStats = { tableCount: 0, columnCount: 0, tables: [] };
let loadingPromise = null;

function createReadonlyConfig() {
  const configuredServer = process.env.DB_SERVER || 'localhost';
  const [server] = configuredServer.split('\\', 2);
  const database = process.env.DB_DATABASE || process.env.DB_NAME || 'care';
  const isLocalDbHost = ['localhost', '127.0.0.1', '::1', '.'].includes(String(server || '').trim().toLowerCase());

  return {
    server,
    database,
    user: process.env.AI_DB_USER || 'care_ai_readonly',
    password: process.env.AI_DB_PASSWORD || process.env.DB_PASSWORD,
    port: Number(process.env.DB_PORT || 1433),
    requestTimeout: 15000,
    options: {
      encrypt: process.env.DB_ENCRYPT !== 'false',
      trustServerCertificate: process.env.DB_TRUST_SERVER_CERTIFICATE !== undefined
        ? process.env.DB_TRUST_SERVER_CERTIFICATE === 'true'
        : isLocalDbHost,
      enableArithAbort: true
    }
  };
}

async function loadLiveSchema(force = false) {
  if (!force && cachedAllowedTables && cachedSchemaPrompt) {
    return { allowedTables: cachedAllowedTables, schemaPrompt: cachedSchemaPrompt, stats: cachedStats };
  }
  if (loadingPromise && !force) return loadingPromise;

  loadingPromise = (async () => {
    const pool = await new sql.ConnectionPool(createReadonlyConfig()).connect();
    try {
      const res = await pool.request().query(`
        SELECT c.TABLE_NAME, c.COLUMN_NAME, c.DATA_TYPE
        FROM INFORMATION_SCHEMA.COLUMNS c
        INNER JOIN INFORMATION_SCHEMA.TABLES t
          ON t.TABLE_SCHEMA = c.TABLE_SCHEMA AND t.TABLE_NAME = c.TABLE_NAME
        WHERE c.TABLE_SCHEMA = 'dbo'
          AND t.TABLE_TYPE = 'BASE TABLE'
          AND c.TABLE_NAME NOT LIKE '%audit%'
        ORDER BY c.TABLE_NAME, c.ORDINAL_POSITION;
      `);

      const tableMap = new Map();
      let totalCols = 0;

      for (const row of res.recordset || []) {
        const tbl = String(row.TABLE_NAME || '').trim();
        const lower = tbl.toLowerCase();
        if (!tbl || EXCLUDED_TABLES.has(lower) || lower.includes('audit')) continue;

        if (!tableMap.has(tbl)) tableMap.set(tbl, []);
        tableMap.get(tbl).push(`${row.COLUMN_NAME}:${row.DATA_TYPE}`);
        totalCols += 1;
      }

      const allowed = new Set([...tableMap.keys()].map((t) => t.toLowerCase()));
      const lines = [];
      for (const [tbl, cols] of tableMap.entries()) {
        lines.push(`${tbl}(${cols.join(', ')})`);
      }

      const header = `Microsoft SQL Server (T-SQL) Live Schema for CARE Cardiovascular Registry:
Join & Filter Rules:
- Patient master table: dbo.patient_demographics (PK: reg_patient_id; filter active with ISNULL(patient_status, '') <> 'MERGED'). Note: no 'age' column; use DATEDIFF(YEAR, date_of_birth, GETDATE()).
- Registry parent tables: dbo.hf_registry (PK: hf_id, FK: reg_patient_id; active: ISNULL(is_deleted,0)=0 AND LOWER(ISNULL(status,''))<>'draft'), dbo.stemi_registry (PK: stemi_id, FK: reg_patient_id; active: ISNULL(is_deleted,0)=0 AND ISNULL(status,0)=0), dbo.nstemi_registry (PK: nstemi_id, FK: reg_patient_id; active: ISNULL(is_deleted,0)=0 AND ISNULL(status,0)=0).
- Child tables join via hf_id, stemi_id, or nstemi_id. Follow-up tasks: dbo.patient_followup_tasks (FK: reg_patient_id).
- Financial / Cost Totals (all amounts in Indian Rupees INR ₹):
  * HF Cost: SUM(ISNULL(h.total_cost, 0)) FROM dbo.hf_registry r JOIN dbo.hf_hospitalization h ON h.hf_id = r.hf_id WHERE ISNULL(r.is_deleted,0)=0 AND LOWER(ISNULL(r.status,''))<>'draft'
  * STEMI Cost: SUM(ISNULL(h.total_cost, 0)) FROM dbo.stemi_registry r JOIN dbo.stemi_hospitalization h ON h.stemi_id = r.stemi_id WHERE ISNULL(r.is_deleted,0)=0 AND ISNULL(r.status,0)=0
  * NSTEMI Cost: SUM(ISNULL(h.total_cost, 0)) FROM dbo.nstemi_registry r JOIN dbo.nstemi_hospitalization h ON h.nstemi_id = r.nstemi_id WHERE ISNULL(r.is_deleted,0)=0 AND ISNULL(r.status,0)=0

Tables & Exact Columns:`;

      cachedAllowedTables = allowed;
      cachedSchemaPrompt = `${header}\n${lines.join('\n')}`;
      cachedStats = {
        tableCount: tableMap.size,
        columnCount: totalCols,
        tables: [...tableMap.keys()]
      };

      return { allowedTables: cachedAllowedTables, schemaPrompt: cachedSchemaPrompt, stats: cachedStats };
    } finally {
      await pool.close().catch(() => {});
      loadingPromise = null;
    }
  })();

  return loadingPromise;
}

async function getAllowedTables() {
  const { allowedTables } = await loadLiveSchema();
  return allowedTables;
}

async function getCompactSchemaPrompt() {
  const { schemaPrompt } = await loadLiveSchema();
  return schemaPrompt;
}

async function getSchemaStats() {
  const { stats } = await loadLiveSchema();
  return stats;
}

module.exports = {
  loadLiveSchema,
  getAllowedTables,
  getCompactSchemaPrompt,
  getSchemaStats
};
