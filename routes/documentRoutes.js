import express from "express";
import { protect, requirePermission } from "../middleware/auth.js";
import {
  createCompanyDocument,
  getCompanyDocuments,
  distributeDocument,
  getDocumentSignatures,
  getMyDocuments,
  signDocument,
  toggleDocumentStatus,
} from "../controllers/documentController.js";

const router = express.Router();

// Both roles need to hit this router, so we apply protect to all
router.use(protect);

// Admin routes
router.post("/company", requirePermission("DOCUMENTS", "create"), createCompanyDocument);
router.get("/company", requirePermission("DOCUMENTS", "list"), getCompanyDocuments);
router.post("/company/:id/distribute", requirePermission("DOCUMENTS", "create"), distributeDocument);
router.get("/company/:id/signatures", requirePermission("DOCUMENTS", "view"), getDocumentSignatures);
router.patch("/company/:id/status", requirePermission("DOCUMENTS", "create"), toggleDocumentStatus);

// Employee routes
router.get("/my-documents", getMyDocuments);
router.post("/acknowledge/:id", signDocument);

export default router;
