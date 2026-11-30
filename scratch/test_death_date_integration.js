const { getPool, sql } = require('../backend/config/db');

async function runTest() {
  const pool = await getPool();
  console.log('--- Testing STEMI and NSTEMI death_date database operations ---');

  // Find a test patient ID
  const patientRes = await pool.request().query(`
    SELECT TOP 1 reg_patient_id FROM [patient_demographics] ORDER BY reg_patient_id ASC
  `);
  if (!patientRes.recordset.length) {
    console.error('No patients found in DB');
    process.exit(1);
  }
  const patientId = patientRes.recordset[0].reg_patient_id;
  console.log(`Using patient ID: ${patientId}`);

  // Test 1: Direct SQL insert & select into stemi_outcomes with death_date
  console.log('\n1. Testing stemi_outcomes death_date insertion...');
  const testDeathDate = '2026-11-28';
  
  // Find or create a temporary dummy STEMI record for testing
  const dummyStemi = await pool.request()
    .input('patient_id', sql.Int, patientId)
    .query(`
      INSERT INTO [stemi_registry] (reg_patient_id, acs_no, ip_no, admission_date, is_deleted)
      OUTPUT INSERTED.stemi_id
      VALUES (@patient_id, 'ACS.TEST999', 'TESTIP999', '2026-11-20', 1);
    `);
  const stemiId = dummyStemi.recordset[0].stemi_id;

  try {
    await pool.request()
      .input('stemi_id', sql.Int, stemiId)
      .input('death', sql.NVarChar(3), 'Yes')
      .input('death_date', sql.Date, new Date(testDeathDate))
      .query(`
        INSERT INTO [stemi_outcomes] (stemi_id, death, death_date, created_at, updated_at)
        VALUES (@stemi_id, @death, @death_date, GETDATE(), GETDATE());
      `);

    const verifyStemi = await pool.request()
      .input('stemi_id', sql.Int, stemiId)
      .query(`SELECT death, death_date FROM [stemi_outcomes] WHERE stemi_id = @stemi_id`);
    
    console.log('Retrieved STEMI outcomes:', verifyStemi.recordset[0]);
    const retrievedDateStr = verifyStemi.recordset[0].death_date instanceof Date
      ? verifyStemi.recordset[0].death_date.toISOString().split('T')[0]
      : String(verifyStemi.recordset[0].death_date);
    if (verifyStemi.recordset[0].death === 'Yes' && retrievedDateStr === testDeathDate) {
      console.log('✅ STEMI outcomes death_date INSERT & SELECT verified successfully!');
    } else {
      console.error('❌ STEMI outcomes death_date verification mismatch!');
    }

    // Test 2: Update stemi_outcomes
    const updatedDeathDate = '2026-11-29';
    await pool.request()
      .input('stemi_id', sql.Int, stemiId)
      .input('death', sql.NVarChar(3), 'Yes')
      .input('death_date', sql.Date, new Date(updatedDeathDate))
      .query(`
        UPDATE [stemi_outcomes]
        SET death = @death, death_date = @death_date, updated_at = GETDATE()
        WHERE stemi_id = @stemi_id;
      `);

    const verifyUpdate = await pool.request()
      .input('stemi_id', sql.Int, stemiId)
      .query(`SELECT death, death_date FROM [stemi_outcomes] WHERE stemi_id = @stemi_id`);
    const updatedDateStr = verifyUpdate.recordset[0].death_date instanceof Date
      ? verifyUpdate.recordset[0].death_date.toISOString().split('T')[0]
      : String(verifyUpdate.recordset[0].death_date);
    if (updatedDateStr === updatedDeathDate) {
      console.log('✅ STEMI outcomes death_date UPDATE verified successfully!');
    } else {
      console.error('❌ STEMI outcomes death_date UPDATE verification mismatch!');
    }
  } finally {
    // Cleanup test record
    await pool.request().input('stemi_id', sql.Int, stemiId).query(`
      DELETE FROM [stemi_outcomes] WHERE stemi_id = @stemi_id;
      DELETE FROM [stemi_registry] WHERE stemi_id = @stemi_id;
    `);
    console.log('Cleaned up dummy STEMI record.');
  }

  // Test 3: NSTEMI outcomes test
  console.log('\n2. Testing nstemi_outcomes death_date insertion...');
  const dummyNstemi = await pool.request()
    .input('patient_id', sql.Int, patientId)
    .query(`
      INSERT INTO [nstemi_registry] (reg_patient_id, acs_no, ip_no, admission_date, is_deleted)
      OUTPUT INSERTED.nstemi_id
      VALUES (@patient_id, 'ACS.TEST998', 'TESTIP998', '2026-11-20', 1);
    `);
  const nstemiId = dummyNstemi.recordset[0].nstemi_id;

  try {
    await pool.request()
      .input('nstemi_id', sql.Int, nstemiId)
      .input('death', sql.NVarChar(3), 'Yes')
      .input('death_date', sql.Date, new Date(testDeathDate))
      .query(`
        INSERT INTO [nstemi_outcomes] (nstemi_id, death, death_date)
        VALUES (@nstemi_id, @death, @death_date);
      `);

    const verifyNstemi = await pool.request()
      .input('nstemi_id', sql.Int, nstemiId)
      .query(`SELECT death, death_date FROM [nstemi_outcomes] WHERE nstemi_id = @nstemi_id`);
    
    console.log('Retrieved NSTEMI outcomes:', verifyNstemi.recordset[0]);
    const retrievedDateStr = verifyNstemi.recordset[0].death_date instanceof Date
      ? verifyNstemi.recordset[0].death_date.toISOString().split('T')[0]
      : String(verifyNstemi.recordset[0].death_date);
    if (verifyNstemi.recordset[0].death === 'Yes' && retrievedDateStr === testDeathDate) {
      console.log('✅ NSTEMI outcomes death_date INSERT & SELECT verified successfully!');
    } else {
      console.error('❌ NSTEMI outcomes death_date verification mismatch!');
    }
  } finally {
    // Cleanup test record
    await pool.request().input('nstemi_id', sql.Int, nstemiId).query(`
      DELETE FROM [nstemi_outcomes] WHERE nstemi_id = @nstemi_id;
      DELETE FROM [nstemi_registry] WHERE nstemi_id = @nstemi_id;
    `);
    console.log('Cleaned up dummy NSTEMI record.');
  }

  process.exit(0);
}

runTest().catch(err => {
  console.error('Test failed with error:', err);
  process.exit(1);
});
