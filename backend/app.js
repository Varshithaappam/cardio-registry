const express = require("express");
const cors = require("cors");
const path = require("path");
require("dotenv").config();

// Initialize Express App
const app = express();

// Import Routes
const patientRoutes = require("./routes/patientRoutes");
const hfRoutes = require("./routes/hfRoutes");
const documentRoutes = require("./routes/documentRoutes");
const hfFilesRoutes = require("./routes/hfFilesRoutes");
const authRoutes = require("./routes/authRoutes");
const hfRegistryRoutes = require("./routes/hfRegistryRoutes");
const hfController = require('./controllers/hfController');
const patientController = require('./controllers/patientController');

// Middleware
app.use(cors());
app.use(express.json());
app.use((req, res, next) => {
    console.log(`[REQUEST] ${req.method} ${req.url}`);
    next();
});

// Health Check Route
app.get("/", (req, res) => {
    res.status(200).json({
        success: true,
        message: "Care Registry Backend Running Successfully 🚀"
    });
});

const hfFormRoutes = require("./routes/hfFormRoutes");
const nurseFollowUpReportRoutes = require("./routes/nurseFollowUpReportRoutes");
const nstemiRoutes = require("./routes/nstemiRoutes");
const stemiRoutes = require("./routes/stemiRoutes");
const mpiConfigRoutes = require("./routes/mpiConfigRoutes");
const executiveDashboardRoutes = require("./routes/executiveDashboardRoutes");

const hfRegistryController = require('./controllers/hfRegistryController');
const { authenticateToken, requirePermission } = require('./middleware/authMiddleware');

const validationRoutes = require("./routes/validationRoutes");
const rbacRoutes = require("./routes/rbacRoutes");

// API Routes
app.use("/api/auth", authRoutes);
app.use("/api/rbac", rbacRoutes);
app.use("/api", validationRoutes);
app.use("/api/mpi-config", mpiConfigRoutes);
app.use("/api/hf-registry", hfRegistryRoutes);
app.post("/api/resolve-staging", authenticateToken, requirePermission('PATIENT_REGISTRATION', 'approve'), patientController.resolveStaging);
app.use("/api/patients", patientRoutes);
app.get("/api/audit", authenticateToken, requirePermission('AUDIT_LOGS', 'view'), patientController.getAuditLogs);
app.use("/api/nurse-dashboard", nurseFollowUpReportRoutes);
app.use("/api/nurse-followup-report", nurseFollowUpReportRoutes);
app.use("/api/hf-form", hfFormRoutes);
app.use("/api/hf-assessment", hfRoutes);
app.use("/api/nstemi", nstemiRoutes);
app.use("/api/stemi", stemiRoutes);
app.use("/api/executive-dashboard", executiveDashboardRoutes);
app.use("/api/documents", documentRoutes);
app.use("/api/hf-files", hfFilesRoutes);
app.use("/uploads", authenticateToken, express.static(path.join(__dirname, "uploads")));
app.get('/api/hf/history/:regPatientId', authenticateToken, requirePermission('HF_REGISTRY', 'view'), hfController.getHfHistory);
app.patch('/api/hf/:id/undelete', authenticateToken, requirePermission('HF_REGISTRY', 'delete'), hfRegistryController.undeleteRecord);
app.put('/api/hf/:id/undelete', authenticateToken, requirePermission('HF_REGISTRY', 'delete'), hfRegistryController.undeleteRecord);

// Handle Unknown Routes
app.use((req, res) => {
    res.status(404).json({
        success: false,
        message: "Route not found."
    });
});

module.exports = app;
