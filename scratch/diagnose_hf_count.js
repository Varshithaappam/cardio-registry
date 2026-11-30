const db = require('../backend/config/db');

async function inspectMissing() {
  const tables = await db.query("SELECT TABLE_NAME FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_NAME LIKE 'hf_%'");
  console.log('Tables:', tables.recordset.map(t => t.TABLE_NAME));

  const ids = [27, 46, 76, 91, 118];
  for (const id of ids) {
    const reg = await db.query('SELECT * FROM dbo.hf_registry WHERE hf_id = @id', { id });
    const adm = await db.query('SELECT * FROM dbo.hf_administrative WHERE hf_id = @id', { id });
    const init = await db.query('SELECT * FROM dbo.hf_initial_assessment WHERE hf_id = @id', { id });
    const final = await db.query('SELECT * FROM dbo.hf_final_clinical_assessment WHERE hf_id = @id', { id });
    console.log(`\n=== HF_ID ${id} (Registry No: ${reg.recordset[0]?.hf_registry_no}) ===`);
    console.log('  Registry:', reg.recordset[0]);
    console.log('  Administrative exists?:', adm.recordset.length > 0, adm.recordset[0]);
    console.log('  Initial Assessment exists?:', init.recordset.length > 0, init.recordset[0]);
    console.log('  Final Assessment exists?:', final.recordset.length > 0, final.recordset[0]);
  }
  process.exit(0);
}

inspectMissing().catch(err => {
  console.error(err);
  process.exit(1);
});
