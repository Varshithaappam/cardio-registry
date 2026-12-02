const express = require("express");
const router = express.Router();
const hfController = require("../controllers/hfController");
const { authenticateToken, requirePermission, requireAnyPermission } = require("../middleware/authMiddleware");

router.use(authenticateToken);

router.post("/draft", requireAnyPermission([['HF_REGISTRY', 'create'], ['HF_REGISTRY', 'edit']]), hfController.saveHfDraft);
router.put("/draft", requireAnyPermission([['HF_REGISTRY', 'create'], ['HF_REGISTRY', 'edit']]), hfController.saveHfDraft);
router.post("/", requirePermission('HF_REGISTRY', 'create'), hfController.saveHfAssessment);
router.put("/", requirePermission('HF_REGISTRY', 'edit'), hfController.saveHfAssessment);
router.post("/:hf_id", requireAnyPermission([['HF_REGISTRY', 'create'], ['HF_REGISTRY', 'edit']]), hfController.saveHfAssessment);
router.put("/:hf_id", requirePermission('HF_REGISTRY', 'edit'), hfController.saveHfAssessment);
router.get("/:hf_id", requirePermission('HF_REGISTRY', 'view'), hfController.getHfAssessment);

module.exports = router;
