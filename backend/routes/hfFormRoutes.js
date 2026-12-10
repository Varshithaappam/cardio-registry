const express = require('express');
const router = express.Router();
const db = require('../config/db');
const { authenticateToken, requireAnyPermission } = require('../middleware/authMiddleware');
const { initializeScheduleForDischarge, supersedeOpenTasksForRegistry } = require('../services/followupRuleService');

router.use(authenticateToken);

/**
 * POST /api/hf-form/submit (Auto-Supersede Integration)
 */
router.post('/submit', requireAnyPermission([['HF_REGISTRY', 'create'], ['HF_REGISTRY', 'edit'], ['FOLLOWUP_MODULE', 'create'], ['FOLLOWUP_MODULE', 'edit']]), async (req, res) => {
  const {
    reg_patient_id,
    is_followup_required,
    followup_interval,
    scheduled_followup_date,
    visit_mode,
    special_instructions
  } = req.body;

  const pid = parseInt(reg_patient_id, 10);
  if (!Number.isInteger(pid) || pid <= 0) {
    return res.status(400).json({
      success: false,
      message: 'Valid numeric reg_patient_id is required.'
    });
  }

  let connection;
  let begun = false;
  try {
    connection = await db.getConnection();
    const isRequired = is_followup_required === 1 || is_followup_required === true || is_followup_required === 'Yes';

    // Begin SQL Transaction
    await connection.begin();
    begun = true;

    // Step 1: Auto-Supersede existing active HF tasks for this reg_patient_id (without touching ACS tasks)
    await supersedeOpenTasksForRegistry(connection, pid, 'Heart Failure Registry', 'Superseded by new encounter');

    // Step 2: Insert into hf_followup_assessments using OUTPUT INSERTED.followup_id
    const insertHfSql = `
      INSERT INTO hf_followup_assessments (
        reg_patient_id,
        is_followup_required,
        followup_interval,
        scheduled_followup_date,
        visit_mode,
        special_instructions
      )
      OUTPUT INSERTED.followup_id
      VALUES (
        @pid,
        @is_followup_required,
        @followup_interval,
        @scheduled_followup_date,
        @visit_mode,
        @special_instructions
      );
    `;

    const hfResult = await connection.query(insertHfSql, {
      pid,
      is_followup_required: isRequired ? 1 : 0,
      followup_interval: followup_interval || null,
      scheduled_followup_date: scheduled_followup_date || null,
      visit_mode: visit_mode || null,
      special_instructions: special_instructions || null
    });

    const followupId = hfResult.recordset[0].followup_id;

    // Step 3: Initialize monthly rule-driven HF task if follow-up is required
    if (isRequired) {
      await initializeScheduleForDischarge({
        transaction: connection,
        regPatientId: pid,
        sourceRegistry: 'Heart Failure Registry',
        sourceRecordId: followupId,
        dischargeDate: req.body.discharge_date || scheduled_followup_date,
        visitMode: visit_mode || 'Telephonic Follow-Up',
        specialInstructions: special_instructions || null
      });
    }

    // Commit SQL Transaction
    await connection.commit();
    begun = false;

    return res.status(201).json({
      success: true,
      message: 'HF Assessment saved successfully. Previous active tasks superseded.',
      followup_id: followupId
    });
  } catch (error) {
    if (connection && begun) {
      try {
        await connection.rollback();
      } catch (rollbackErr) {
        console.warn('HF form rollback warning:', rollbackErr.message);
      }
    }
    console.error('Error in HF form dual-save transaction:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to submit HF form assessment.'
    });
  } finally {
    if (connection && typeof connection.release === 'function') {
      try {
        await connection.release();
      } catch {
        // ignore release error
      }
    }
  }
});

module.exports = router;
