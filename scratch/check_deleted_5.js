const db = require('../backend/config/db');

async function checkIsDeleted() {
  const ids = [27, 46, 76, 91, 118];
  const res = await db.query(`SELECT hf_id, reg_patient_id, hf_registry_no, is_deleted, deleted_at, deleted_by FROM dbo.hf_registry WHERE hf_id IN (${ids.join(',')})`);
  console.log('The 5 rows:');
  console.log(res.recordset);

  const allDeleted = await db.query(`SELECT is_deleted, COUNT(*) as cnt FROM dbo.hf_registry GROUP BY is_deleted`);
  console.log('\nAll hf_registry rows grouped by is_deleted:');
  console.log(allDeleted.recordset);

  process.exit(0);
}

checkIsDeleted().catch(err => {
  console.error(err);
  process.exit(1);
});
