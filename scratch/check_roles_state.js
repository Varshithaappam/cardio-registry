const db = require('../backend/config/db');

async function checkRoles() {
  const cols = await db.query("SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_NAME = 'roles'");
  console.log('Columns in roles right now:', cols.recordset.map(c => c.COLUMN_NAME));
  const rows = await db.query("SELECT * FROM dbo.roles");
  console.log('Current rows in roles:', rows.recordset);
  process.exit(0);
}

checkRoles().catch(err => {
  console.error(err);
  process.exit(1);
});
