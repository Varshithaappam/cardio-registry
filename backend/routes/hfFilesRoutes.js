const express = require("express");
const router = express.Router();
const db = require("../config/db");
const { authenticateToken, requirePermission } = require("../middleware/authMiddleware");

router.use(authenticateToken);

// PUT Endpoint: Edit Health Facility
router.put("/:id", requirePermission('HF_REGISTRY', 'edit'), async (req, res) => {
    const id = Number.parseInt(req.params.id, 10);
    if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({
            success: false,
            message: "Invalid health facility ID."
        });
    }
    const { facility_code, facility_name } = req.body;

    if (!facility_code || !facility_name) {
        return res.status(400).json({
            success: false,
            message: "facility_code and facility_name are required fields."
        });
    }

    try {
        // 1. Verify record exists and is not deleted
        const { recordset: rows } = await db.query(
            'SELECT [id], [facility_code], [facility_name] FROM [hf_files] WHERE [id] = @id AND [deleted_at] IS NULL;',
            { id }
        );

        if (rows.length === 0) {
            return res.status(404).json({
                success: false,
                message: "Health Facility not found."
            });
        }

        const before = {
            facility_code: rows[0].facility_code,
            facility_name: rows[0].facility_name
        };

        const changedBy = req.user?.userId || req.user?.id;
        if (!changedBy) {
            return res.status(401).json({
                success: false,
                message: "Authenticated user required."
            });
        }

        const after = { facility_code, facility_name };
        const changedFieldsJson = JSON.stringify({ before, after });
        const ipAddress = req.ip || req.connection?.remoteAddress || "127.0.0.1";

        const pool = await db.getPool();
        const transaction = new db.sql.Transaction(pool);
        await transaction.begin();
        let committed = false;
        try {
            await new db.sql.Request(transaction)
                .input('facilityCode', facility_code)
                .input('facilityName', facility_name)
                .input('id', id)
                .query('UPDATE [hf_files] SET [facility_code] = @facilityCode, [facility_name] = @facilityName WHERE [id] = @id;');

            await new db.sql.Request(transaction)
                .input('fileId', id)
                .input('action', 'EDIT')
                .input('changedBy', changedBy)
                .input('changedFields', changedFieldsJson)
                .input('ipAddress', ipAddress)
                .query(
                    `INSERT INTO hf_files_audit (file_id, action, changed_by, changed_fields, ip_address) 
                     VALUES (@fileId, @action, @changedBy, @changedFields, @ipAddress);`
                );

            await transaction.commit();
            committed = true;
        } catch (txErr) {
            if (!committed) {
                try { await transaction.rollback(); } catch (_) {}
            }
            throw txErr;
        }

        return res.status(200).json({
            success: true,
            message: "HF File updated successfully."
        });
    } catch (error) {
        console.error("Error editing health facility:", error);
        return res.status(500).json({
            success: false,
            message: "Failed to update Health Facility details."
        });
    }
});

module.exports = router;
