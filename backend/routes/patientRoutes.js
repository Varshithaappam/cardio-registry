const express = require("express");
const router = express.Router();

const patientController = require("../controllers/patientController");
const { authenticateToken, requirePermission, requireAnyPermission } = require("../middleware/authMiddleware");

const STAGING_MATCH_PERMS = [
  ['PATIENT_REGISTRATION', 'create'],
  ['PATIENT_REGISTRATION', 'edit'],
  ['PATIENT_REGISTRATION', 'approve']
];

// Verify Patient Identity (Pre-registration check)
router.post("/verify", authenticateToken, requirePermission('PATIENT_REGISTRATION', 'create'), patientController.verifyPatient);

// Resolve Staging (Action: FORCE_CREATE or MERGE; MERGE requires 'approve' enforced in controller)
router.post("/resolve-staging", authenticateToken, requireAnyPermission(STAGING_MATCH_PERMS), patientController.resolveStaging);

// Register New Patient
router.post("/register", authenticateToken, requirePermission('PATIENT_REGISTRATION', 'create'), patientController.registerPatient);
router.post("/", authenticateToken, requirePermission('PATIENT_REGISTRATION', 'create'), patientController.registerPatient);

// Confirm / Reject Matches (Audit & Action)
router.post("/confirm-match", authenticateToken, requireAnyPermission(STAGING_MATCH_PERMS), patientController.confirmMatch);
router.post("/:id/confirm-match", authenticateToken, requireAnyPermission(STAGING_MATCH_PERMS), patientController.confirmMatch);
router.post("/reject-match", authenticateToken, requireAnyPermission(STAGING_MATCH_PERMS), patientController.rejectMatch);
router.post("/:id/reject-match", authenticateToken, requireAnyPermission(STAGING_MATCH_PERMS), patientController.rejectMatch);

// Get Patient Match Audit History
router.get("/audit", authenticateToken, requirePermission('AUDIT_LOGS', 'view'), patientController.getAuditLogs);

const PATIENT_DIRECTORY_VIEW_PERMS = [
  ['PATIENT_REGISTRATION', 'view'],
  ['LONGITUDINAL_PROFILE', 'view'],
  ['HF_REGISTRY', 'view'],
  ['STEMI_REGISTRY', 'view'],
  ['NSTEMI_REGISTRY', 'view'],
  ['CABG_REGISTRY', 'view']
];

// Get Patient Counts
router.get("/counts/all", authenticateToken, requireAnyPermission(PATIENT_DIRECTORY_VIEW_PERMS), patientController.getAllPatientCounts);
router.get("/counts/:regPatientId", authenticateToken, requireAnyPermission(PATIENT_DIRECTORY_VIEW_PERMS), patientController.getPatientCounts);

// GDMT Clinical Intelligence & Cohort Analytics Endpoints
router.get("/gdmt-cohort", authenticateToken, requireAnyPermission([['HF_REGISTRY', 'view'], ['EXECUTIVE_DASHBOARD', 'view'], ['FINANCIAL_DASHBOARD', 'view']]), patientController.getGdmtCohort);
router.get("/hf-export-sheet1", authenticateToken, requireAnyPermission([['CLINICAL_REPORT_EXPORT', 'approve'], ['DASHBOARD_EXPORT', 'approve']]), patientController.getHfSheet1Export);
router.get("/stemi-cohort", authenticateToken, requireAnyPermission([['STEMI_REGISTRY', 'view'], ['EXECUTIVE_DASHBOARD', 'view'], ['FINANCIAL_DASHBOARD', 'view']]), patientController.getStemiCohort);
router.get("/nstemi-cohort", authenticateToken, requireAnyPermission([['NSTEMI_REGISTRY', 'view'], ['EXECUTIVE_DASHBOARD', 'view'], ['FINANCIAL_DASHBOARD', 'view']]), patientController.getNstemiCohort);

// Get All Patients
router.get("/", authenticateToken, requireAnyPermission(PATIENT_DIRECTORY_VIEW_PERMS), patientController.getAllPatients);

// Get Comprehensive Longitudinal Clinical Dossier
router.get("/:id/longitudinal-dossier", authenticateToken, requirePermission('LONGITUDINAL_PROFILE', 'view'), patientController.getLongitudinalDossier);

// Check Patient Vital Status (Alive vs Deceased Context)
router.get("/:id/vital-status", authenticateToken, requireAnyPermission([...PATIENT_DIRECTORY_VIEW_PERMS, ['DECEASED_RECTIFY', 'view']]), patientController.getPatientVitalStatus);

// Rectify Patient Death Status (Revert erroneous death marking to Alive)
router.post("/:id/rectify-death-status", authenticateToken, requirePermission('DECEASED_RECTIFY', 'approve'), patientController.rectifyDeathStatus);

// Get Patient By ID
router.get("/:id", authenticateToken, requireAnyPermission(PATIENT_DIRECTORY_VIEW_PERMS), patientController.getPatientById);

// Update Patient
router.put("/:id", authenticateToken, requirePermission('PATIENT_REGISTRATION', 'edit'), patientController.updatePatient);

// Delete Patient
router.delete("/:id", authenticateToken, requirePermission('PATIENT_REGISTRATION', 'delete'), patientController.deletePatient);

module.exports = router;
