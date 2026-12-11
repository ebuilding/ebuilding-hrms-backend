import express from "express";
import { protect } from "../middleware/auth.js";
import {
  getTaskSheet,
  addTask,
  removeTask,
  toggleCompletion,
  addDailyTodo,
  toggleDailyTodo,
  removeDailyTodo,
  submitEodReport,
} from "../controllers/taskSheetController.js";
import {
  getDailyTaskLog,
  getWeeklyTaskStrip,
  getMonthlyTaskLogs,
  saveDailyTaskLog,
  carryForwardTasks,
  requestBackfill,
  getTeamTaskLogs,
  getPendingBackfills,
  getTeamTaskMatrix,
  addReviewNote,
  resolveBackfillRequest,
  adminUpsertTaskLog,
  getTaskLogComments,
  addTaskLogComment,
  toggleTaskLogReaction,
} from "../controllers/dailyTaskLogController.js";

const router = express.Router();

router.use(protect);

router.get("/", getTaskSheet);
router.post("/task", addTask);
router.delete("/task/:month/:taskId", removeTask);
router.post("/toggle", toggleCompletion);

// Daily To-dos
router.post("/daily-todo", addDailyTodo);
router.post("/daily-todo/toggle", toggleDailyTodo);
router.delete("/daily-todo/:month/:todoId", removeDailyTodo);

// EOD Report
router.post("/eod", submitEodReport);

// Daily TaskLog (Market-Ready TaskSheet)
router.get("/daily", getDailyTaskLog);
router.get("/weekly", getWeeklyTaskStrip);
router.get("/monthly", getMonthlyTaskLogs);
router.post("/daily", saveDailyTaskLog);
router.post("/daily/carry-forward", carryForwardTasks);
router.post("/daily/backfill-request", requestBackfill);

// Team Lead & Owner Visibility
router.get("/team", getTeamTaskLogs);
router.get("/team/backfills", getPendingBackfills);
router.get("/team-matrix", getTeamTaskMatrix);
router.patch("/team/:logId/review", addReviewNote);
router.patch("/team/:logId/backfill", resolveBackfillRequest);
router.post("/team/admin-upsert", adminUpsertTaskLog);

// Threaded Conversation on TaskSheet Logs
router.get("/:logId/comments", getTaskLogComments);
router.post("/:logId/comments", addTaskLogComment);
router.post("/:logId/comments/:commentId/react", toggleTaskLogReaction);

export default router;
