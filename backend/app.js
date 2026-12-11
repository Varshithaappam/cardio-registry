const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
require("dotenv").config();

// Initialize Express App
const app = express();
const configuredTrustProxy = process.env.TRUST_PROXY;
if (configuredTrustProxy === 'true') {
    app.set("trust proxy", 1);
} else if (configuredTrustProxy && /^\d+$/.test(String(configuredTrustProxy))) {
    app.set("trust proxy", Number(configuredTrustProxy));
} else {
    app.set("trust proxy", false);
}

// Import Routes
const patientRoutes = require("./routes/patientRoutes");
const hfRoutes = require("./routes/hfRoutes");
const documentRoutes = require("./routes/documentRoutes");
const hfFilesRoutes = require("./routes/hfFilesRoutes");
const authRoutes = require("./routes/authRoutes");
const hfRegistryRoutes = require("./routes/hfRegistryRoutes");
const hfController = require('./controllers/hfController');
const patientController = require('./controllers/patientController');
const aiRoutes = require("./routes/aiRoutes");

// Security & Core Middleware
app.use(helmet());

const allowedOrigins = (
    process.env.ALLOWED_ORIGINS ||
    "http://localhost:3000,http://localhost:5173,http://127.0.0.1:3000,http://127.0.0.1:5173"
)
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);

app.use(cors({
    origin: (origin, callback) => {
        if (!origin || allowedOrigins.includes(origin)) {
            return callback(null, true);
        }
        const corsError = new Error("Origin not allowed by CORS.");
        corsError.status = 403;
        return callback(corsError);
    },
    credentials: true
}));

app.use(express.json({ limit: "2mb" }));
app.use((req, res, next) => {
    console.log(`[REQUEST] ${req.method} ${req.path}`);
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
const { authenticateToken, requirePermission, requireAnyPermission } = require('./middleware/authMiddleware');

const validationRoutes = require("./routes/validationRoutes");
const rbacRoutes = require("./routes/rbacRoutes");

// API Routes
app.use("/api/auth", authRoutes);
app.use("/api/rbac", rbacRoutes);
app.use("/api/ai", aiRoutes);
app.use("/api", validationRoutes);
app.use("/api/mpi-config", mpiConfigRoutes);
app.use("/api/hf-registry", hfRegistryRoutes);
app.post("/api/resolve-staging", authenticateToken, requireAnyPermission([['PATIENT_REGISTRATION', 'create'], ['PATIENT_REGISTRATION', 'edit'], ['PATIENT_REGISTRATION', 'approve']]), patientController.resolveStaging);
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

// Global Error Handler
app.use((err, req, res, next) => {
    const status = err.status || (err.type === "entity.parse.failed" ? 400 : 500);
    if (status >= 500) {
        console.error("[UNHANDLED_ERROR]", err);
    }
    const message = status === 400 && err.type === "entity.parse.failed"
        ? "Invalid JSON request payload."
        : (status < 500 ? err.message : "Internal server error.");
    res.status(status).json({
        success: false,
        message
    });
});

module.exports = app;