const express = require('express');
const router = express.Router();
const db = require('../config/db');
const { authenticateToken, requireAnyPermission } = require('../middleware/authMiddleware');
const { initializeScheduleForDischarge, supersedeOpenTasksForRegistry } = require('../services/followupRuleService');

router.use(authenticateToken);

/**
 * Task 3: POST /api/hf-form/submit (Auto-Supersede Integration)
 * Uses an mssql Transaction to:
 * 1. Mark existing active tasks for reg_patient_id as 'Superseded by new assessment'.
 * 2. Insert form assessment into hf_followup_assessments and capture followup_id.
 * 3. Insert new active task into patient_followup_tasks if is_followup_required is true.
 */
router.post('/submit', requireAnyPermission([['HF_REGISTRY', 'create'], ['HF_REGISTRY', 'edit'], ['FOLLOWUP_MODULE', 'create'], ['FOLLOWUP_MODULE', 'edit']]), async (req, res) => {
  const connection = await db.getConnection();
  try {
    const {
      reg_patient_id,
      is_followup_required,
      followup_interval,
      scheduled_followup_date,
      visit_mode,
      special_instructions
    } = req.body;

    const pid = parseInt(reg_patient_id, 10);
    const isRequired = is_followup_required === 1 || is_followup_required === true || is_followup_required === 'Yes';

    // Begin SQL Transaction
    await connection.begin();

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

    return res.status(201).json({
      success: true,
      message: 'HF Assessment saved successfully. Previous active tasks superseded.',
      followup_id: followupId
    });
  } catch (error) {
    // Rollback SQL Transaction on failure
    await connection.rollback();
    console.error('Error in HF form dual-save transaction:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to submit HF form assessment.',
      error: error.message
    });
  }
});

module.exports = router;
