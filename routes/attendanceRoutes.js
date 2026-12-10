import { Router } from "express";
import { protect, requirePermission } from "../middleware/auth.js";
import {
  clockInOut,
  getPunchToken,
  getAttendance,
  adminClockInOut,
  deleteAdminAttendance,
  getAdminTodayAttendance,
  getAttendanceStats,
  getTodayAttendance,
  exportMonthlyAttendance,
  getMonthlyReportData,
} from "../controllers/attendanceController.js";

const attendanceRouter = Router();

attendanceRouter.get("/punch-token", protect, getPunchToken);
attendanceRouter.post("/", protect, clockInOut);
attendanceRouter.post("/history", protect, getAttendance);
attendanceRouter.get(
  "/admin/:employeeId/today",
  protect,
  requirePermission("ATTENDANCE", "view"),
  getAdminTodayAttendance,
);
attendanceRouter.get(
  "/admin/report",
  protect,
  requirePermission("REPORTS", "view"),
  getMonthlyReportData,
);
attendanceRouter.post(
  "/admin/export",
  protect,
  requirePermission("REPORTS", "export"),
  exportMonthlyAttendance,
);
attendanceRouter.post(
  "/admin/:employeeId",
  protect,
  requirePermission("ATTENDANCE", "edit"),
  adminClockInOut,
);
attendanceRouter.delete(
  "/admin/:employeeId",
  protect,
  requirePermission("ATTENDANCE", "edit"),
  deleteAdminAttendance,
);

attendanceRouter.get("/stats/trend", protect, getAttendanceStats);
attendanceRouter.get("/today", protect, getTodayAttendance);

attendanceRouter.get("/run-cron", async (req, res) => {
  try {
    const { runAttendanceCron } = await import("../cron/attendanceCron.js");
    await runAttendanceCron();
    res.json({ success: true, message: "Cron job executed successfully" });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

export default attendanceRouter;
