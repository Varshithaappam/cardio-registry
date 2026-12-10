const express = require("express");
const router = express.Router();
const multer = require("multer");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const db = require("../config/db");
const { authenticateToken, requirePermission, requireAnyPermission } = require("../middleware/authMiddleware");

const UPLOAD_DIR = path.resolve(__dirname, "../uploads");
const ALLOWED_MIME_TO_EXTENSIONS = {
    "application/pdf": [".pdf"],
    "image/jpeg": [".jpg", ".jpeg"],
    "image/jpg": [".jpg", ".jpeg"],
    "image/png": [".png"]
};
const EXTENSION_TO_MIME = {
    ".pdf": "application/pdf",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png"
};

function detectMagicType(buffer) {
    if (!Buffer.isBuffer(buffer) || buffer.length < 5) return null;
    // PDF: %PDF-
    if (buffer[0] === 0x25 && buffer[1] === 0x50 && buffer[2] === 0x44 && buffer[3] === 0x46 && buffer[4] === 0x2D) {
        return "application/pdf";
    }
    // PNG: 89 50 4E 47 0D 0A 1A 0A
    if (
        buffer.length >= 8 &&
        buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4E && buffer[3] === 0x47 &&
        buffer[4] === 0x0D && buffer[5] === 0x0A && buffer[6] === 0x1A && buffer[7] === 0x0A
    ) {
        return "image/png";
    }
    // JPEG: FF D8 FF
    if (buffer[0] === 0xFF && buffer[1] === 0xD8 && buffer[2] === 0xFF) {
        return "image/jpeg";
    }
    return null;
}

function resolveSafeUploadPath(storedFileName) {
    const cleanName = path.basename(String(storedFileName || ""));
    if (!cleanName) return null;
    const resolved = path.resolve(UPLOAD_DIR, cleanName);
    if (!resolved.startsWith(UPLOAD_DIR + path.sep)) {
        return null;
    }
    return resolved;
}

const fileFilter = (req, file, cb) => {
    const mime = String(file.mimetype || "").toLowerCase();
    const ext = path.extname(String(file.originalname || "")).toLowerCase();
    const allowedExts = ALLOWED_MIME_TO_EXTENSIONS[mime];
    if (allowedExts && allowedExts.includes(ext)) {
        return cb(null, true);
    }
    return cb(new Error("Allowed file types: PDF, JPEG, JPG, PNG only."), false);
};

const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
        fileSize: 5 * 1024 * 1024 // 5 MB limit
    },
    fileFilter
});

const getParam = (param, idx) => (Array.isArray(param) ? param[idx] : param);

function safeUnlink(filePath) {
    try {
        if (filePath && fs.existsSync(filePath)) {
            fs.unlinkSync(filePath);
        }
    } catch (unlinkErr) {
        console.error("Failed to cleanup file:", unlinkErr.message);
    }
}

// Persist temp-* upload ownership across restarts with 24h TTL
const TEMP_OWNERS_FILE = path.resolve(__dirname, "../.temp-upload-owners.json");
const TEMP_OWNER_TTL_MS = 24 * 60 * 60 * 1000;
const tempHfOwners = new Map();

function loadTempHfOwners() {
    try {
        if (!fs.existsSync(TEMP_OWNERS_FILE)) return;
        const raw = JSON.parse(fs.readFileSync(TEMP_OWNERS_FILE, "utf8"));
        const now = Date.now();
        for (const [k, v] of Object.entries(raw || {})) {
            if (v && Number.isFinite(v.createdAt) && now - v.createdAt < TEMP_OWNER_TTL_MS) {
                tempHfOwners.set(k, v);
            }
        }
    } catch (err) {
        console.warn("Could not load temp upload owners store:", err.message);
    }
}

function persistTempHfOwners() {
    try {
        const now = Date.now();
        const obj = {};
        for (const [k, v] of tempHfOwners.entries()) {
            if (v && Number.isFinite(v.createdAt) && now - v.createdAt < TEMP_OWNER_TTL_MS) {
                obj[k] = v;
            } else {
                tempHfOwners.delete(k);
            }
        }
        fs.writeFileSync(TEMP_OWNERS_FILE, JSON.stringify(obj), "utf8");
    } catch (err) {
        console.warn("Could not persist temp upload owners store:", err.message);
    }
}

loadTempHfOwners();

function isAdminUser(req) {
    return String(req?.user?.role_code || req?.user?.role || "").toUpperCase() === "ROLE_ADMIN";
}

function canAccessTempHf(hfIdStr, userId, careMrNo = null, isAdmin = false) {
    if (isAdmin) return true;
    const entry = tempHfOwners.get(hfIdStr);
    if (!entry) return false;
    if (Number(entry.userId) !== Number(userId)) return false;
    if (careMrNo && entry.careMrNo && String(entry.careMrNo).trim() !== String(careMrNo).trim()) return false;
    return true;
}

// POST Endpoint: Upload Documents
router.post("/upload", authenticateToken, requireAnyPermission([['HF_REGISTRY', 'create'], ['HF_REGISTRY', 'edit']]), (req, res) => {
    upload.array("files", 5)(req, res, async (err) => {
        const writtenPaths = [];
        try {
            if (err instanceof multer.MulterError) {
                return res.status(400).json({ success: false, message: `Upload error: ${err.message}` });
            } else if (err) {
                return res.status(400).json({ success: false, message: err.message });
            }

            const { hf_id, care_mr_no } = req.body;
            if (!hf_id || !care_mr_no || String(hf_id).trim().length > 100 || String(care_mr_no).trim().length > 100) {
                return res.status(400).json({ success: false, message: "Missing or invalid hf_id or care_mr_no" });
            }

            const hfIdStr = String(hf_id).trim();
            const uploaderUserId = Number(req.user?.userId || req.user?.id);
            const isTempHf = /^temp-[a-zA-Z0-9_-]{4,64}$/.test(hfIdStr);
            if (isTempHf) {
                if (tempHfOwners.has(hfIdStr)) {
                    if (!canAccessTempHf(hfIdStr, uploaderUserId, care_mr_no, isAdminUser(req))) {
                        return res.status(403).json({ success: false, error: 'FORBIDDEN', message: "Temporary upload identifier belongs to another user or patient." });
                    }
                } else if (!isAdminUser(req)) {
                    const { recordset: existingTempDocs } = await db.query(
                        `SELECT TOP 1 [id] FROM [hf_patient_documents] WHERE [hf_id] = @hfId;`,
                        { hfId: hfIdStr }
                    );
                    if (existingTempDocs && existingTempDocs.length > 0) {
                        return res.status(403).json({ success: false, error: 'FORBIDDEN', message: "Temporary upload identifier ownership could not be verified." });
                    }
                }
            } else {
                const numericHfId = Number(hfIdStr);
                if (!Number.isInteger(numericHfId) || numericHfId <= 0) {
                    return res.status(400).json({ success: false, message: "Invalid HF record identifier." });
                }
                const { recordset: hfRows } = await db.query(
                    `SELECT hr.hf_id, ha.care_mr_no
                     FROM [hf_registry] hr
                     LEFT JOIN [hf_administrative] ha ON ha.hf_id = hr.hf_id
                     WHERE hr.hf_id = @hfId AND (hr.is_deleted = 0 OR hr.is_deleted IS NULL);`,
                    { hfId: numericHfId }
                );
                if (!hfRows || hfRows.length === 0) {
                    return res.status(404).json({ success: false, message: "Target HF Registry record not found." });
                }
                if (hfRows[0].care_mr_no && String(hfRows[0].care_mr_no).trim() !== String(care_mr_no).trim()) {
                    return res.status(403).json({ success: false, error: 'FORBIDDEN', message: "care_mr_no does not match the target HF record." });
                }
            }

            const files = req.files || [];
            if (files.length === 0) {
                return res.status(400).json({ success: false, message: "No files uploaded" });
            }

            // Verify magic bytes for every file before touching disk or DB
            const validatedFiles = [];
            for (const file of files) {
                const ext = path.extname(String(file.originalname || "")).toLowerCase();
                const detectedMime = detectMagicType(file.buffer);
                const expectedMime = EXTENSION_TO_MIME[ext];
                if (!detectedMime || !expectedMime || detectedMime !== expectedMime) {
                    return res.status(400).json({
                        success: false,
                        message: `File "${file.originalname}" failed content signature verification. Only genuine PDF, JPG, JPEG, and PNG files are allowed.`
                    });
                }
                validatedFiles.push({
                    file,
                    ext,
                    verifiedMime: detectedMime
                });
            }

            if (!fs.existsSync(UPLOAD_DIR)) {
                fs.mkdirSync(UPLOAD_DIR, { recursive: true });
            }

            const pool = await db.getPool();
            const transaction = new db.sql.Transaction(pool);
            await transaction.begin();
            let committed = false;

            try {
                // Enforce 5-file limit inside locking transaction to prevent race conditions
                const countReq = new db.sql.Request(transaction);
                countReq.input("hfId", hfIdStr);
                const countRes = await countReq.query(
                    'SELECT COUNT(*) AS [count] FROM [hf_patient_documents] WITH (UPDLOCK, HOLDLOCK) WHERE [hf_id] = @hfId;'
                );
                const currentCount = countRes.recordset[0]?.count || 0;
                if (currentCount + validatedFiles.length > 5) {
                    await transaction.rollback();
                    return res.status(400).json({
                        success: false,
                        message: `Upload blocked. A maximum of 5 files can be uploaded per Heart Failure form. Currently has ${currentCount} file(s).`
                    });
                }

                for (let i = 0; i < validatedFiles.length; i++) {
                    const { file, ext, verifiedMime } = validatedFiles[i];
                    const docType = getParam(req.body.document_types, i) || "Other";
                    const notes = getParam(req.body.notes, i) || null;
                    const fileSizeKb = Math.max(1, Math.round(file.size / 1024));
                    const storedFileName = `${Date.now()}-${crypto.randomUUID()}${ext}`;
                    const destPath = resolveSafeUploadPath(storedFileName);
                    if (!destPath) {
                        throw new Error("Resolved upload path failed safety check.");
                    }

                    fs.writeFileSync(destPath, file.buffer);
                    writtenPaths.push(destPath);

                    const request = new db.sql.Request(transaction);
                    request.input("hfId", hfIdStr);
                    request.input("careMrNo", care_mr_no);
                    request.input("documentType", docType);
                    request.input("notes", notes);
                    request.input("originalFileName", path.basename(file.originalname));
                    request.input("filePath", storedFileName);
                    request.input("mimeType", verifiedMime);
                    request.input("fileSizeKb", fileSizeKb);

                    await request.query(
                        `INSERT INTO hf_patient_documents 
                        (hf_id, care_mr_no, document_type, notes, original_file_name, file_path, mime_type, file_size_kb) 
                        VALUES (@hfId, @careMrNo, @documentType, @notes, @originalFileName, @filePath, @mimeType, @fileSizeKb);`
                    );
                }
                await transaction.commit();
                committed = true;
                if (isTempHf && !tempHfOwners.has(hfIdStr)) {
                    tempHfOwners.set(hfIdStr, {
                        userId: uploaderUserId,
                        careMrNo: String(care_mr_no).trim(),
                        createdAt: Date.now()
                    });
                    persistTempHfOwners();
                }
            } catch (txErr) {
                if (!committed) {
                    try {
                        await transaction.rollback();
                    } catch {
                        // ignore rollback failure
                    }
                }
                throw txErr;
            }

            return res.status(200).json({ success: true, message: "Documents uploaded successfully." });
        } catch (dbError) {
            console.error("Database error saving document metadata:", dbError);
            writtenPaths.forEach(safeUnlink);
            if (!res.headersSent) {
                return res.status(500).json({ success: false, message: "Failed to save uploaded documents." });
            }
        }
    });
});

// GET Endpoint: Securely Download / Preview Document by ID (replaces static /uploads)
router.get("/download/:id", authenticateToken, requirePermission('HF_REGISTRY', 'view'), async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ success: false, message: "Invalid document ID." });
    }

    try {
        const { recordset: rows } = await db.query(
            `SELECT d.*, hr.[is_deleted] AS parent_is_deleted
             FROM [hf_patient_documents] d
             LEFT JOIN [hf_registry] hr ON TRY_CAST(d.[hf_id] AS INT) = hr.[hf_id]
             WHERE d.[id] = @id;`,
            { id }
        );
        if (!rows || rows.length === 0 || rows[0].parent_is_deleted === 1 || rows[0].parent_is_deleted === true) {
            return res.status(404).json({ success: false, message: "Document not found." });
        }

        const doc = rows[0];
        if (/^temp-[a-zA-Z0-9_-]{4,64}$/.test(String(doc.hf_id || '')) && !canAccessTempHf(String(doc.hf_id), req.user?.userId || req.user?.id, null, isAdminUser(req))) {
            return res.status(403).json({ success: false, error: 'FORBIDDEN', message: "Temporary upload identifier belongs to another user." });
        }
        const safePath = resolveSafeUploadPath(doc.file_path);
        if (!safePath || !fs.existsSync(safePath)) {
            return res.status(404).json({ success: false, message: "Document file missing on disk." });
        }

        const ext = path.extname(safePath).toLowerCase();
        const safeMime = EXTENSION_TO_MIME[ext];
        if (!safeMime) {
            return res.status(403).json({ success: false, error: 'FORBIDDEN', message: "Unsupported or unsafe file type." });
        }

        const safeDownloadName = path.basename(String(doc.original_file_name || `document_${id}${ext}`)).replace(/["\r\n]/g, "_");
        res.setHeader("X-Content-Type-Options", "nosniff");
        res.setHeader("Content-Type", safeMime);
        res.setHeader("Content-Disposition", `attachment; filename="${safeDownloadName}"`);
        return res.sendFile(safePath);
    } catch (error) {
        console.error("Error serving document:", error);
        return res.status(500).json({ success: false, message: "Failed to download document." });
    }
});

// GET Endpoint: Fetch Uploaded Documents
router.get("/:hf_id", authenticateToken, requirePermission('HF_REGISTRY', 'view'), async (req, res) => {
    try {
        const hf_id = String(req.params.hf_id || '').trim();
        if (!hf_id || hf_id.length > 100) {
            return res.status(400).json({ success: false, message: "Invalid HF record identifier." });
        }
        if (/^temp-[a-zA-Z0-9_-]{4,64}$/.test(hf_id)) {
            if (tempHfOwners.has(hf_id)) {
                if (!canAccessTempHf(hf_id, req.user?.userId || req.user?.id, null, isAdminUser(req))) {
                    return res.status(403).json({ success: false, error: 'FORBIDDEN', message: "Temporary upload identifier belongs to another user." });
                }
            } else if (!isAdminUser(req)) {
                const { recordset: existingTempDocs } = await db.query(
                    `SELECT TOP 1 [id] FROM [hf_patient_documents] WHERE [hf_id] = @hfId;`,
                    { hfId: hf_id }
                );
                if (existingTempDocs && existingTempDocs.length > 0) {
                    return res.status(403).json({ success: false, error: 'FORBIDDEN', message: "Temporary upload identifier ownership could not be verified." });
                }
                return res.status(200).json({ success: true, data: [] });
            }
        }
        const { recordset: rows } = await db.query(
            `SELECT d.*
             FROM [hf_patient_documents] d
             LEFT JOIN [hf_registry] hr ON TRY_CAST(d.[hf_id] AS INT) = hr.[hf_id]
             WHERE d.[hf_id] = @hfId
               AND (hr.[hf_id] IS NULL OR hr.[is_deleted] = 0 OR hr.[is_deleted] IS NULL)
             ORDER BY d.[uploaded_at] DESC;`,
            { hfId: hf_id }
        );
        return res.status(200).json({ success: true, data: rows || [] });
    } catch (error) {
        console.error("Error retrieving documents:", error);
        return res.status(500).json({ success: false, message: "Failed to retrieve documents." });
    }
});

// DELETE Endpoint: Remove Document
router.delete("/:id", authenticateToken, requirePermission('HF_REGISTRY', 'delete'), async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ success: false, message: "Invalid document ID." });
    }

    try {
        const { recordset: rows } = await db.query(
            `SELECT d.*, hr.[is_deleted] AS parent_is_deleted
             FROM [hf_patient_documents] d
             LEFT JOIN [hf_registry] hr ON TRY_CAST(d.[hf_id] AS INT) = hr.[hf_id]
             WHERE d.[id] = @id;`,
            { id }
        );

        if (!rows || rows.length === 0 || rows[0].parent_is_deleted === 1 || rows[0].parent_is_deleted === true) {
            return res.status(404).json({ success: false, message: "Document not found." });
        }

        const document = rows[0];
        if (/^temp-[a-zA-Z0-9_-]{4,64}$/.test(String(document.hf_id || '')) && !canAccessTempHf(String(document.hf_id), req.user?.userId || req.user?.id, null, isAdminUser(req))) {
            return res.status(403).json({ success: false, error: 'FORBIDDEN', message: "Temporary upload identifier belongs to another user." });
        }
        const filePath = resolveSafeUploadPath(document.file_path);

        await db.query(
            'DELETE FROM [hf_patient_documents] WHERE [id] = @id;',
            { id }
        );

        safeUnlink(filePath);

        return res.status(200).json({ success: true, message: "Document deleted successfully." });
    } catch (error) {
        console.error("Error deleting document:", error);
        return res.status(500).json({ success: false, message: "Failed to delete document." });
    }
});

router.canAccessTempHf = canAccessTempHf;
router.hasTempHfOwner = (hfIdStr) => tempHfOwners.has(hfIdStr);
router.isAdminUser = isAdminUser;

module.exports = router;
