import express from "express";
import { protect, requirePermission } from "../middleware/auth.js";
import {
  getCalendarOverrides,
  createCalendarOverride,
  deleteCalendarOverride,
  syncCalendarOverridesWithLeavesController,
} from "../controllers/calendarOverrideController.js";

const router = express.Router();

// GET /api/calendar-overrides?year=YYYY (Authenticated users)
router.get("/", protect, getCalendarOverrides);

// POST /api/calendar-overrides (Holidays manage)
router.post("/", protect, requirePermission("HOLIDAYS", "create"), createCalendarOverride);

// POST /api/calendar-overrides/sync-leaves
router.post("/sync-leaves", protect, requirePermission("HOLIDAYS", "edit"), syncCalendarOverridesWithLeavesController);

// DELETE /api/calendar-overrides/:id
router.delete("/:id", protect, requirePermission("HOLIDAYS", "delete"), deleteCalendarOverride);

export default router;
