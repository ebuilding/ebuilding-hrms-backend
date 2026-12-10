import { Router } from "express";
import { protect, requirePermission } from "../middleware/auth.js";
import {
  createLeave,
  getLeaves,
  updateLeaveStatus,
  adminCreateLeave,
  getOnLeaveToday,
  getLeaveCalendar,
  calculateLeaveDays,
  editPendingLeave,
  deletePendingLeave,
  requestRevokeLeave,
  processRevokeLeave,
  revertPartialLeaveDates,
} from "../controllers/leaveController.js";

const leaveRouter = Router();

leaveRouter.get("/today", protect, requirePermission("LEAVE", "list"), getOnLeaveToday);
leaveRouter.get("/calendar", protect, getLeaveCalendar);
leaveRouter.get("/calculate-days", protect, calculateLeaveDays);
leaveRouter.post("/", protect, createLeave);
leaveRouter.post("/admin", protect, requirePermission("LEAVE", "create"), adminCreateLeave);
leaveRouter.get("/", protect, getLeaves);
leaveRouter.patch("/:id", protect, requirePermission("LEAVE", "approve"), updateLeaveStatus);
leaveRouter.put("/:id", protect, editPendingLeave);
leaveRouter.delete("/:id", protect, deletePendingLeave);
leaveRouter.post("/:id/revoke-request", protect, requestRevokeLeave);
leaveRouter.patch("/:id/revoke", protect, requirePermission("LEAVE", "approve"), processRevokeLeave);
leaveRouter.patch("/:id/revert-dates", protect, requirePermission("LEAVE", "edit"), revertPartialLeaveDates);

export default leaveRouter;

