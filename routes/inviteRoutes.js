import express from "express";
import {
  createInvite,
  getInvites,
  deleteInvite,
  toggleInviteStatus,
  validateInvite,
  validateCorrectionToken,
  resubmitCorrection,
  approveSubmission,
  rejectSubmission,
  revokeSubmission,
} from "../controllers/inviteController.js";
import { protect, requirePermission } from "../middleware/auth.js";

const router = express.Router();

// Public routes for registration and candidate corrections
router.get("/validate/:token", validateInvite);
router.get("/correction/validate/:token", validateCorrectionToken);
router.put("/correction/resubmit/:token", resubmitCorrection);

// Protected invite routes (governed by EMPLOYEES RBAC)
router.use(protect);

router.post("/", requirePermission("EMPLOYEES", "create"), createInvite);
router.get("/", requirePermission("EMPLOYEES", "view"), getInvites);
router.delete("/:id", requirePermission("EMPLOYEES", "delete"), deleteInvite);
router.patch("/:id/toggle-status", requirePermission("EMPLOYEES", "update"), toggleInviteStatus);
router.patch("/:inviteId/submissions/:employeeId/approve", requirePermission("EMPLOYEES", "update"), approveSubmission);
router.patch("/:inviteId/submissions/:employeeId/reject", requirePermission("EMPLOYEES", "update"), rejectSubmission);
router.patch("/:inviteId/submissions/:employeeId/revoke", requirePermission("EMPLOYEES", "update"), revokeSubmission);

export default router;
