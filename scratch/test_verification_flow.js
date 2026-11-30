const patientModel = require('../backend/models/patientModel');
const patientService = require('../backend/services/patientService');
const db = require('../backend/config/db');

async function verifyAll() {
  console.log('--- 1. Testing patientModel.getPatientById for Patient 6 and Patient 4 ---');
  const p6 = await patientModel.getPatientById(6);
  console.log('Patient 6 model output:', {
    id: p6.reg_patient_id,
    name: p6.patient_name,
    status: p6.computed_patient_status,
    is_deceased: p6.is_deceased,
    registry: p6.deceased_registry,
    recordId: p6.deceased_record_id
  });

  const p4 = await patientModel.getPatientById(4);
  console.log('Patient 4 model output:', {
    id: p4.reg_patient_id,
    name: p4.patient_name,
    status: p4.computed_patient_status,
    is_deceased: p4.is_deceased,
    registry: p4.deceased_registry,
    recordId: p4.deceased_record_id
  });

  if (p6.is_deceased !== 1 || p6.deceased_record_id !== 'HF00074') {
    throw new Error('Patient 6 did not match expected deceased status/record!');
  }
  if (p4.is_deceased !== 1 || p4.deceased_record_id !== 'HF00153') {
    throw new Error('Patient 4 did not match expected deceased status/record!');
  }
  console.log('✅ Model queries accurately detect deceased patients and specific triggering record IDs.');

  console.log('\n--- 2. Testing patientService.getPatientVitalStatus ---');
  const v6 = await patientService.getPatientVitalStatus(6);
  console.log('Patient 6 vital status:', v6);
  if (!v6.isDeceased || v6.recordId !== 'HF00074') {
    throw new Error('Patient 6 vital status check failed!');
  }
  console.log('✅ Vital status endpoint accurately reports recordId and sourceRegistry.');

  console.log('\n--- 3. Testing Rectification & Rollback Verification on Patient 6 ---');
  // Rectify Patient 6
  const rectifyResult = await patientService.rectifyPatientDeathStatus(6, {
    reason: 'Verified Alive in Follow-up OPD; Clerical Mistake in HF00074',
    userId: 1,
    username: 'Supervisor'
  });
  console.log('Rectification result:', rectifyResult);

  const postRectifyP6 = await patientModel.getPatientById(6);
  console.log('Post-Rectification Patient 6 model output:', {
    id: postRectifyP6.reg_patient_id,
    status: postRectifyP6.computed_patient_status,
    is_deceased: postRectifyP6.is_deceased,
    registry: postRectifyP6.deceased_registry
  });

  const postRectifyV6 = await patientService.getPatientVitalStatus(6);
  console.log('Post-Rectification Patient 6 vital status:', postRectifyV6);

  if (postRectifyP6.is_deceased !== 0 || postRectifyV6.isDeceased !== false) {
    throw new Error('Patient 6 was not successfully restored to ACTIVE!');
  }
  console.log('✅ Patient 6 successfully restored to ACTIVE; buttons would now be enabled and notice removed.');

  // Restore Patient 6 back to DECEASED in HF00074 so the user's initial state remains intact for their verification
  console.log('\n--- 4. Restoring Patient 6 death marking in HF00074 for user inspection ---');
  await db.query(`
    UPDATE [hf_final_clinical_assessment]
    SET mace_death = 'Yes', death_date = '2026-11-16'
    WHERE hf_id = 74;
  `);
  const finalV6 = await patientService.getPatientVitalStatus(6);
  console.log('Restored Patient 6 status for user testing:', finalV6);
  console.log('✅ Verification flow completed 100% successfully!');
  process.exit(0);
}

verifyAll().catch(err => {
  console.error('Test failed:', err);
  process.exit(1);
});
