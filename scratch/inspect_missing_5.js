const db = require('../backend/config/db');

async function inspectMissing() {
  const ids = [27, 46, 76, 91, 118];
  for (const id of ids) {
    const reg = await db.query('SELECT * FROM dbo.hf_registry WHERE hf_id = @id', { id });
    const adm = await db.query('SELECT * FROM dbo.hf_administrative WHERE hf_id = @id', { id });
    const init = await db.query('SELECT * FROM dbo.hf_initial_assessment WHERE hf_id = @id', { id });
    const final = await db.query('SELECT * FROM dbo.hf_final_clinical_assessment WHERE hf_id = @id', { id });
    const meds = await db.query('SELECT COUNT(*) as cnt FROM dbo.hf_discharge_medications WHERE hf_id = @id', { id });
    console.log(`\n=== HF_ID ${id} (Registry No: ${reg.recordset[0]?.hf_registry_no}) ===`);
    console.log('  Registry:', reg.recordset[0]);
    console.log('  Administrative exists?:', adm.recordset.length > 0);
    console.log('  Initial Assessment exists?:', init.recordset.length > 0);
    console.log('  Final Assessment exists?:', final.recordset.length > 0);
    console.log('  Discharge Meds Count:', meds.recordset[0]?.cnt);
  }
  process.exit(0);
}

inspectMissing().catch(err => {
  console.error(err);
  process.exit(1);
});
