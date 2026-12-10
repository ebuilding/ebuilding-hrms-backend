import express from "express";
import { protect, requirePermission } from "../middleware/auth.js";
import {
  getHolidays,
  addHoliday,
  updateHoliday,
  deleteHoliday,
} from "../controllers/holidayController.js";

const router = express.Router();

router.use(protect);

// GET /api/holidays?year=2024
router.get("/", getHolidays);

// POST /api/holidays
router.post("/", requirePermission("HOLIDAYS", "create"), addHoliday);

// PUT /api/holidays/:id
router.put("/:id", requirePermission("HOLIDAYS", "edit"), updateHoliday);

// DELETE /api/holidays/:id
router.delete("/:id", requirePermission("HOLIDAYS", "delete"), deleteHoliday);

export default router;
