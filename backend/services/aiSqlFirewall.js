const sql = require('mssql');
const { getAllowedTables } = require('./aiSchemaCatalog');

let aiPoolPromise = null;

function getAiReadonlyPool() {
  if (aiPoolPromise) return aiPoolPromise;

  const configuredServer = process.env.DB_SERVER || 'localhost';
  const [server] = configuredServer.split('\\', 2);
  const database = process.env.DB_DATABASE || process.env.DB_NAME || 'care';
  const isLocalDbHost = ['localhost', '127.0.0.1', '::1', '.'].includes(String(server || '').trim().toLowerCase());

  const config = {
    server,
    database,
    user: process.env.AI_DB_USER || 'care_ai_readonly',
    password: process.env.AI_DB_PASSWORD || process.env.DB_PASSWORD,
    port: Number(process.env.DB_PORT || 1433),
    requestTimeout: 15000,
    pool: { max: 10, min: 0, idleTimeoutMillis: 30000 },
    options: {
      encrypt: process.env.DB_ENCRYPT !== 'false',
      trustServerCertificate: process.env.DB_TRUST_SERVER_CERTIFICATE !== undefined
        ? process.env.DB_TRUST_SERVER_CERTIFICATE === 'true'
        : isLocalDbHost,
      enableArithAbort: true
    }
  };

  aiPoolPromise = new sql.ConnectionPool(config)
    .connect()
    .then((pool) => {
      pool.on('error', () => { aiPoolPromise = null; });
      return pool;
    })
    .catch((err) => {
      aiPoolPromise = null;
      throw err;
    });

  return aiPoolPromise;
}

const FORBIDDEN_KEYWORDS = /\b(INSERT|UPDATE|DELETE|DROP|ALTER|EXEC|EXECUTE|MERGE|TRUNCATE|INTO|CREATE|GRANT|REVOKE|DENY|BULK|OPENROWSET|OPENDATASOURCE)\b|xp_|sp_/i;

async function validateAndSanitizeSql(rawSql) {
  if (!rawSql || typeof rawSql !== 'string') {
    throw new Error('SQL Firewall: Empty SQL query.');
  }
  const cleaned = rawSql.trim();

  if (!/^(SELECT|WITH)\b/i.test(cleaned)) {
    throw new Error('SQL Firewall: Only SELECT or WITH queries are allowed.');
  }
  if (cleaned.includes(';')) {
    throw new Error('SQL Firewall: Semicolons are not allowed.');
  }
  if (/--|\/\*/.test(cleaned)) {
    throw new Error('SQL Firewall: SQL comments are not allowed.');
  }
  if (FORBIDDEN_KEYWORDS.test(cleaned)) {
    throw new Error('SQL Firewall: Forbidden write/admin keyword detected.');
  }

  const allowedTables = await getAllowedTables();

  // Extract table references after FROM or JOIN
  const tableMatches = [...cleaned.matchAll(/\b(?:FROM|JOIN)\s+(?:dbo\.)?([a-zA-Z0-9_]+)/gi)];
  if (tableMatches.length === 0) {
    throw new Error('SQL Firewall: Query must reference at least one whitelisted table.');
  }
  for (const m of tableMatches) {
    const tbl = m[1].toLowerCase();
    if (tbl === 'users' || tbl.includes('audit') || !allowedTables.has(tbl)) {
      throw new Error(`SQL Firewall: Access to table '${m[1]}' is blocked.`);
    }
  }

  // Enforce TOP 50 row cap on top-level SELECT if not already present
  let safeSql = cleaned;
  if (/^SELECT\s+(?!TOP\b|DISTINCT\s+TOP\b)/i.test(safeSql)) {
    safeSql = safeSql.replace(/^SELECT\s+(DISTINCT\s+)?/i, (m, dist) => `SELECT ${dist || ''}TOP 50 `);
  }

  return safeSql;
}

async function executeReadonlyQuery(rawSql, params = {}) {
  const safeSql = await validateAndSanitizeSql(rawSql);
  const pool = await getAiReadonlyPool();
  const req = pool.request();

  for (const [key, val] of Object.entries(params || {})) {
    const cleanKey = key.replace(/^@/, '');
    if (typeof val === 'number' && Number.isInteger(val)) {
      req.input(cleanKey, sql.Int, val);
    } else if (typeof val === 'number') {
      req.input(cleanKey, sql.Float, val);
    } else if (typeof val === 'boolean') {
      req.input(cleanKey, sql.Bit, val ? 1 : 0);
    } else if (val !== null && val !== undefined) {
      req.input(cleanKey, sql.NVarChar(200), String(val));
    }
  }

  const result = await req.query(safeSql);
  return {
    safeSql,
    rows: (result.recordset || []).slice(0, 50)
  };
}

module.exports = {
  getAiReadonlyPool,
  validateAndSanitizeSql,
  executeReadonlyQuery
};
