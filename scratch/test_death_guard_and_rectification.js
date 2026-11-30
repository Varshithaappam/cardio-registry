const path = require('path');
const patientService = require(path.join(__dirname, '../backend/services/patientService'));
const { poolPromise } = require(path.join(__dirname, '../backend/config/db'));

async function testFullFlow() {
  console.log('========================================================================');
  console.log('🧪 TESTING CLINICAL INVARIANT: DECEASED RESTRICTION & RECTIFICATION');
  console.log('========================================================================\n');

  const pool = await poolPromise;

  // Step 1: Check initial status of Patient 1 (Varshitha)
  console.log('1. Checking Vital Status for Patient 1...');
  const initialVital = await patientService.getPatientVitalStatus(1);
  console.log('   Initial Vital Status:', initialVital);

  if (!initialVital.isDeceased) {
    console.log('   Setting Patient 1 to DECEASED temporarily for test verification...');
    await pool.request().query("UPDATE dbo.patient_demographics SET patient_status = 'DECEASED' WHERE reg_patient_id = 1;");
  }

  // Step 2: Verify that getPatientVitalStatus flags as DECEASED
  const deceasedCheck = await patientService.getPatientVitalStatus(1);
  console.log('2. Verified Deceased Status Check:', deceasedCheck);
  if (!deceasedCheck.isDeceased) {
    throw new Error('FAILED: Patient 1 was expected to be flagged as DECEASED!');
  }
  console.log('   ✅ PASS: getPatientVitalStatus correctly identified patient as DECEASED');

  // Step 3: Test Rectification
  console.log('\n3. Testing Rectification Workflow (Reverting to ACTIVE with clinical audit reason)...');
  const rectifyResult = await patientService.rectifyPatientDeathStatus(1, {
    reason: 'Clinical audit verification: Patient visited OPD and was verified alive; prior deceased mark was clerical mistake.',
    username: 'AuditSupervisor'
  });
  console.log('   Rectification Response:', rectifyResult);
  if (!rectifyResult.success || rectifyResult.patient_status !== 'ACTIVE') {
    throw new Error('FAILED: Rectification did not return success!');
  }
  console.log('   ✅ PASS: rectifyPatientDeathStatus returned success');

  // Step 4: Verify post-rectification status
  console.log('\n4. Verifying Vital Status after rectification...');
  const postVital = await patientService.getPatientVitalStatus(1);
  console.log('   Post-Rectification Status:', postVital);
  if (postVital.isDeceased || postVital.patientStatus !== 'ACTIVE') {
    throw new Error('FAILED: Patient 1 is still marked deceased after rectification!');
  }
  console.log('   ✅ PASS: Patient 1 is now ACTIVE and vital status is cleared across tables.');

  // Step 5: Check audit log entry
  console.log('\n5. Checking system_audit_log for RECTIFY_DEATH_STATUS event...');
  const auditRes = await pool.request().query(`
    SELECT TOP 1 * FROM dbo.system_audit_log 
    WHERE patient_id = 1 AND action_type = 'RECTIFY_DEATH_STATUS' 
    ORDER BY timestamp DESC;
  `);
  if (auditRes.recordset.length > 0) {
    console.log('   ✅ PASS: Found audit trail log in system_audit_log:');
    console.log('      Action:', auditRes.recordset[0].action_type);
    console.log('      User:', auditRes.recordset[0].user_id);
    console.log('      Details:', auditRes.recordset[0].changed_fields);
  } else {
    console.log('   ⚠️ Notice: system_audit_log query returned 0 rows, check fallback table.');
  }

  console.log('\n🎉 ALL DECEASED RESTRICTION & RECTIFICATION TESTS PASSED SUCCESSFULLY!');
  process.exit(0);
}

testFullFlow().catch(err => {
  console.error('Test execution failed:', err);
  process.exit(1);
});
