import mongoose from "mongoose";
import DailyTaskLog from "../models/DailyTaskLog.js";
import Organization from "../models/Organization.js";
import OrganizationMember from "../models/OrganizationMember.js";
import Employee from "../models/Employee.js";
import Attendance from "../models/Attendance.js";
import User from "../models/User.js";
import { UserRole } from "../constants/enums.js";
import {
  dispatchNotifications,
  getOrgAdminAndOwnerUserIds,
  getManagerChainUserIds,
} from "../utils/notify.js";

const getTodayStr = () => new Date().toISOString().slice(0, 10);

const isOrgAdminOrOwner = (req) =>
  req.session?.role === UserRole.ADMIN ||
  req.session?.role === UserRole.SUPER_ADMIN ||
  req.session?.role === UserRole.TENANT_OWNER ||
  Boolean(req.session?.isTenantOwner) ||
  req.orgRole === UserRole.ADMIN;

function formatEmployee(emp) {
  const fullName = `${emp.firstName || ""} ${emp.lastName || ""}`.trim();
  return {
    _id: emp._id,
    userId: emp.userId,
    name: fullName || emp.email || "Employee",
    email: emp.email || "",
    position: emp.position || "Employee",
    department: emp.department?.name || "General",
    profile_img: emp.profile_img || "",
  };
}

async function getSubordinateUserIds(organizationId, leadUserId) {
  const leadEmp = await Employee.findOne({ organizationId, userId: leadUserId })
    .select("_id")
    .lean();
  if (!leadEmp) return [];

  const result = await Employee.aggregate([
    { $match: { organizationId: new mongoose.Types.ObjectId(organizationId), _id: leadEmp._id } },
    {
      $graphLookup: {
        from: "employees",
        startWith: "$_id",
        connectFromField: "_id",
        connectToField: "reportingTo",
        as: "reports",
        restrictSearchWithMatch: { organizationId: new mongoose.Types.ObjectId(organizationId) },
      },
    },
    { $project: { reportUserIds: "$reports.userId" } },
  ]);

  return result[0]?.reportUserIds?.filter(Boolean) || [];
}

async function resolveSenderProfile(organizationId, userId) {
  const [orgEmp, anyEmp, userDoc] = await Promise.all([
    Employee.findOne({ organizationId, userId, isDeleted: { $ne: true } })
      .select("firstName lastName profile_img")
      .lean(),
    Employee.findOne({ userId, isDeleted: { $ne: true } })
      .select("firstName lastName profile_img")
      .lean(),
    User.findById(userId).select("email role").lean(),
  ]);

  const emp = orgEmp || anyEmp;
  const fullName = emp ? `${emp.firstName || ""} ${emp.lastName || ""}`.trim() : "";
  const fallbackFromEmail = userDoc?.email
    ? userDoc.email.split("@")[0].replace(/[._-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase())
    : "User";

  return {
    name: fullName || fallbackFromEmail,
    avatar: emp?.profile_img || "",
  };
}

// GET /api/tasksheet/daily?date=YYYY-MM-DD
export const getDailyTaskLog = async (req, res) => {
  try {
    const userId = req.session?.userId;
    const organizationId = req.organizationId;
    const date = req.query.date || getTodayStr();

    const [log, org, myEmp] = await Promise.all([
      DailyTaskLog.findOne({ organizationId, userId, date })
        .populate("reviewedBy", "name email")
        .lean(),
      Organization.findById(organizationId)
        .select("taskSheetMode")
        .lean(),
      Employee.findOne({ organizationId, userId, isDeleted: { $ne: true } })
        .select("_id")
        .lean(),
    ]);

    const hasReportees = myEmp
      ? Boolean(
          await Employee.exists({
            organizationId,
            reportingTo: myEmp._id,
            isDeleted: { $ne: true },
          })
        )
      : false;

    return res.json({
      log: log || null,
      date,
      today: getTodayStr(),
      taskSheetMode: org?.taskSheetMode || "STANDARD_EOD",
      canViewTeam: isOrgAdminOrOwner(req) || hasReportees,
    });
  } catch (error) {
    console.error("getDailyTaskLog error:", error);
    return res.status(500).json({ error: "Failed to fetch daily task log" });
  }
};

// GET /api/tasksheet/weekly?startDate=YYYY-MM-DD&endDate=YYYY-MM-DD
export const getWeeklyTaskStrip = async (req, res) => {
  try {
    const userId = req.session?.userId;
    const organizationId = req.organizationId;
    const { startDate, endDate } = req.query;

    const filter = { organizationId, userId };
    if (startDate && endDate) {
      filter.date = { $gte: startDate, $lte: endDate };
    }

    const logs = await DailyTaskLog.find(filter)
      .select("date status morningPlan eodUpdate backfillRequest reviewNote comments")
      .sort({ date: 1 })
      .lean();

    return res.json({ logs });
  } catch (error) {
    console.error("getWeeklyTaskStrip error:", error);
    return res.status(500).json({ error: "Failed to fetch weekly task strip" });
  }
};

// GET /api/tasksheet/monthly?month=YYYY-MM
export const getMonthlyTaskLogs = async (req, res) => {
  try {
    const userId = req.session?.userId;
    const organizationId = req.organizationId;
    const month = req.query.month || getTodayStr().slice(0, 7);

    const logs = await DailyTaskLog.find({ organizationId, userId, month })
      .select("date status morningPlan eodUpdate backfillRequest reviewNote comments")
      .sort({ date: 1 })
      .lean();

    return res.json({ logs, month });
  } catch (error) {
    console.error("getMonthlyTaskLogs error:", error);
    return res.status(500).json({ error: "Failed to fetch monthly task logs" });
  }
};

// POST /api/tasksheet/daily
export const saveDailyTaskLog = async (req, res) => {
  try {
    const userId = req.session?.userId;
    const tenantId = req.tenantId || req.session?.tenantId || null;
    const organizationId = req.organizationId;
    const date = req.body.date || getTodayStr();
    const today = getTodayStr();
    const morningPlan = (req.body.morningPlan ?? "").trim();
    const eodUpdate = (req.body.eodUpdate ?? "").trim();

    const [existing, org] = await Promise.all([
      DailyTaskLog.findOne({ organizationId, userId, date }),
      Organization.findById(organizationId).select("taskSheetMode").lean(),
    ]);
    const isPunchGate = org?.taskSheetMode === "PUNCH_GATE_MORNING_EOD";

    if (date < today && !isOrgAdminOrOwner(req)) {
      if (existing?.backfillRequest?.status !== "APPROVED") {
        return res.status(403).json({
          error: "Past-day TaskSheets are locked. Please request a backfill from your Admin/Owner.",
          code: "PAST_DAY_LOCKED",
        });
      }
    }

    let status = "NOT_SUBMITTED";
    if (isPunchGate) {
      if (eodUpdate) {
        status = "SUBMITTED";
      } else if (morningPlan) {
        status = "PLAN_LOGGED";
      } else {
        return res.status(400).json({ error: "Please enter Today's Plan or Today's Update" });
      }
    } else {
      if (!eodUpdate) {
        return res.status(400).json({ error: "Please enter Today's Update" });
      }
      status = "SUBMITTED";
    }

    const month = date.slice(0, 7);
    const shouldConsumeBackfill =
      date < today &&
      !isOrgAdminOrOwner(req) &&
      existing?.backfillRequest?.status === "APPROVED" &&
      status === "SUBMITTED";

    const update = {
      tenantId,
      organizationId,
      userId,
      date,
      month,
      status,
      ...(req.body.morningPlan !== undefined ? { morningPlan } : {}),
      ...(req.body.eodUpdate !== undefined ? { eodUpdate } : {}),
      ...(status === "PLAN_LOGGED" && !existing?.planLoggedAt ? { planLoggedAt: new Date() } : {}),
      ...(status === "SUBMITTED" ? { submittedAt: new Date() } : {}),
      ...(shouldConsumeBackfill ? { "backfillRequest.status": "COMPLETED" } : {}),
    };

    const log = await DailyTaskLog.findOneAndUpdate(
      { organizationId, userId, date },
      { $set: update },
      { new: true, upsert: true, setDefaultsOnInsert: true }
    ).lean();

    return res.json({ log });
  } catch (error) {
    console.error("saveDailyTaskLog error:", error);
    return res.status(500).json({ error: "Failed to save daily task log" });
  }
};

// POST /api/tasksheet/daily/carry-forward (kept as no-op compatibility)
export const carryForwardTasks = async (_req, res) => {
  return res.json({ carriedCount: 0 });
};

// POST /api/tasksheet/daily/backfill-request
export const requestBackfill = async (req, res) => {
  try {
    const userId = req.session?.userId;
    const tenantId = req.tenantId || req.session?.tenantId || null;
    const organizationId = req.organizationId;
    const { date, reason } = req.body;

    if (!date || !reason?.trim()) {
      return res.status(400).json({ error: "Date and reason are required" });
    }

    const log = await DailyTaskLog.findOneAndUpdate(
      { organizationId, userId, date },
      {
        $setOnInsert: {
          tenantId,
          organizationId,
          userId,
          date,
          month: date.slice(0, 7),
          status: "NOT_SUBMITTED",
        },
        $set: {
          backfillRequest: {
            status: "PENDING",
            reason: reason.trim(),
            requestedAt: new Date(),
          },
        },
      },
      { new: true, upsert: true, setDefaultsOnInsert: true }
    ).lean();

    const [emp, adminIds] = await Promise.all([
      Employee.findOne({ organizationId, userId }).select("firstName lastName").lean(),
      getOrgAdminAndOwnerUserIds(organizationId, tenantId),
    ]);
    const empName = emp ? `${emp.firstName || ""} ${emp.lastName || ""}`.trim() : "An employee";

    await dispatchNotifications({
      recipientUserIds: adminIds,
      actorId: userId,
      tenantId,
      organizationId,
      type: "TASKSHEET_BACKFILL_REQUEST",
      title: "Backfill Request Submitted",
      message: `${empName} requested backfill for ${date}: "${reason.trim()}"`,
      link: `/work-tracker?tab=backfills`,
    });

    return res.json({ log });
  } catch (error) {
    console.error("requestBackfill error:", error);
    return res.status(500).json({ error: "Failed to submit backfill request" });
  }
};

// GET /api/tasksheet/team?date=YYYY-MM-DD&status=...&search=...
export const getTeamTaskLogs = async (req, res) => {
  try {
    const userId = req.session?.userId;
    const organizationId = req.organizationId;
    const date = req.query.date || getTodayStr();
    const statusFilter = req.query.status || "ALL";
    const search = (req.query.search || "").trim().toLowerCase();

    const adminOrOwner = isOrgAdminOrOwner(req);
    let allowedUserIds = null;

    if (!adminOrOwner) {
      allowedUserIds = await getSubordinateUserIds(organizationId, userId);
      if (allowedUserIds.length === 0) {
        return res.json({
          members: [],
          summary: { total: 0, submitted: 0, planOnly: 0, notSubmitted: 0, pendingBackfills: 0 },
        });
      }
    }

    const empFilter = { organizationId, isDeleted: { $ne: true }, employmentStatus: { $ne: "TERMINATED" } };
    if (allowedUserIds) {
      empFilter.userId = { $in: allowedUserIds };
    }

    const rawEmployees = await Employee.find(empFilter)
      .select("userId firstName lastName email position department profile_img")
      .populate("department", "name")
      .lean();

    const employees = rawEmployees.map(formatEmployee);
    const empIds = employees.map((e) => e._id);
    const empUserIds = employees.map((e) => e.userId).filter(Boolean);

    // Date bounds for matching Attendance workingHours
    const dayStart = new Date(`${date}T00:00:00.000Z`);
    dayStart.setUTCMinutes(dayStart.getUTCMinutes() - 330); // IST midnight in UTC
    const dayEnd = new Date(dayStart.getTime() + 24 * 60 * 60 * 1000);

    const [logs, attendances] = await Promise.all([
      DailyTaskLog.find({
        organizationId,
        date,
        userId: { $in: empUserIds },
      })
        .populate("reviewedBy", "name")
        .lean(),
      Attendance.find({
        organizationId,
        employeeId: { $in: empIds },
        date: { $gte: dayStart, $lt: dayEnd },
      })
        .select("employeeId checkIn checkOut workingHours status")
        .lean(),
    ]);

    const logByUser = new Map(logs.map((l) => [String(l.userId), l]));
    const attByEmp = new Map(attendances.map((a) => [String(a.employeeId), a]));

    let members = employees.map((emp) => {
      const log = logByUser.get(String(emp.userId)) || null;
      const attendance = attByEmp.get(String(emp._id)) || null;
      return {
        employee: emp,
        log,
        attendance,
        effectiveStatus: log?.status || "NOT_SUBMITTED",
      };
    });

    const summary = {
      total: members.length,
      submitted: members.filter((m) => m.effectiveStatus === "SUBMITTED").length,
      planOnly: members.filter((m) => m.effectiveStatus === "PLAN_LOGGED").length,
      notSubmitted: members.filter((m) => m.effectiveStatus === "NOT_SUBMITTED").length,
      pendingBackfills: members.filter((m) => m.log?.backfillRequest?.status === "PENDING").length,
    };

    if (statusFilter !== "ALL") {
      if (statusFilter === "BACKFILL_PENDING") {
        members = members.filter((m) => m.log?.backfillRequest?.status === "PENDING");
      } else {
        members = members.filter((m) => m.effectiveStatus === statusFilter);
      }
    }

    if (search) {
      members = members.filter(
        (m) =>
          m.employee.name.toLowerCase().includes(search) ||
          m.employee.department.toLowerCase().includes(search)
      );
    }

    return res.json({ members, summary, date });
  } catch (error) {
    console.error("getTeamTaskLogs error:", error);
    return res.status(500).json({ error: "Failed to fetch team task logs" });
  }
};

// GET /api/tasksheet/team/backfills
export const getPendingBackfills = async (req, res) => {
  try {
    if (!isOrgAdminOrOwner(req)) {
      return res.status(403).json({ error: "Admin or Owner access required" });
    }
    const organizationId = req.organizationId;
    const statusFilter = req.query.status || "PENDING";

    const query = { organizationId };
    if (statusFilter === "ALL") {
      query["backfillRequest.status"] = { $in: ["PENDING", "APPROVED", "REJECTED", "COMPLETED"] };
    } else {
      query["backfillRequest.status"] = statusFilter;
    }

    const logs = await DailyTaskLog.find(query)
      .sort({ "backfillRequest.requestedAt": -1 })
      .lean();

    const userIds = logs.map((l) => l.userId).filter(Boolean);
    const rawEmps = await Employee.find({
      organizationId,
      userId: { $in: userIds },
    })
      .select("userId firstName lastName email position department")
      .populate("department", "name")
      .lean();

    const empByUser = new Map(rawEmps.map((e) => [String(e.userId), formatEmployee(e)]));

    const items = logs.map((log) => ({
      log,
      employee: empByUser.get(String(log.userId)) || {
        name: "Employee",
        position: "Employee",
        department: "General",
      },
    }));

    return res.json({ items });
  } catch (error) {
    console.error("getPendingBackfills error:", error);
    return res.status(500).json({ error: "Failed to fetch backfill requests" });
  }
};

// GET /api/tasksheet/team-matrix?startDate=YYYY-MM-DD&endDate=YYYY-MM-DD&search=...
export const getTeamTaskMatrix = async (req, res) => {
  try {
    const userId = req.session?.userId;
    const organizationId = req.organizationId;
    const { startDate, endDate } = req.query;
    const search = (req.query.search || "").trim().toLowerCase();

    if (!startDate || !endDate) {
      return res.status(400).json({ error: "startDate and endDate are required" });
    }

    const adminOrOwner = isOrgAdminOrOwner(req);
    let allowedUserIds = null;

    if (!adminOrOwner) {
      allowedUserIds = await getSubordinateUserIds(organizationId, userId);
      if (allowedUserIds.length === 0) {
        return res.json({ rows: [], startDate, endDate });
      }
    }

    const empFilter = { organizationId, isDeleted: { $ne: true }, employmentStatus: { $ne: "TERMINATED" } };
    if (allowedUserIds) {
      empFilter.userId = { $in: allowedUserIds };
    }

    const rawEmployees = await Employee.find(empFilter)
      .select("userId firstName lastName email position department profile_img")
      .populate("department", "name")
      .lean();

    let employees = rawEmployees.map(formatEmployee);

    if (search) {
      employees = employees.filter(
        (e) =>
          e.name.toLowerCase().includes(search) ||
          e.department.toLowerCase().includes(search)
      );
    }

    const empIds = employees.map((e) => e._id);
    const empUserIds = employees.map((e) => e.userId).filter(Boolean);

    const rangeStart = new Date(`${startDate}T00:00:00.000Z`);
    rangeStart.setUTCMinutes(rangeStart.getUTCMinutes() - 330);
    const rangeEnd = new Date(`${endDate}T00:00:00.000Z`);
    rangeEnd.setUTCMinutes(rangeEnd.getUTCMinutes() - 330);
    rangeEnd.setUTCDate(rangeEnd.getUTCDate() + 1);

    const [logs, attendances] = await Promise.all([
      DailyTaskLog.find({
        organizationId,
        userId: { $in: empUserIds },
        date: { $gte: startDate, $lte: endDate },
      })
        .select("userId date status morningPlan eodUpdate reviewNote backfillRequest comments")
        .populate("reviewedBy", "name")
        .sort({ date: -1 })
        .lean(),
      Attendance.find({
        organizationId,
        employeeId: { $in: empIds },
        date: { $gte: rangeStart, $lt: rangeEnd },
      })
        .select("employeeId date checkIn checkOut workingHours")
        .lean(),
    ]);

    const logsByUser = new Map();
    for (const l of logs) {
      const uid = String(l.userId);
      if (!logsByUser.has(uid)) logsByUser.set(uid, {});
      logsByUser.get(uid)[l.date] = l;
    }

    const attByEmp = new Map();
    for (const a of attendances) {
      const eid = String(a.employeeId);
      if (!attByEmp.has(eid)) attByEmp.set(eid, {});
      // Convert UTC date + 5h30m to IST YYYY-MM-DD
      const istDate = new Date(a.date.getTime() + 330 * 60 * 1000).toISOString().slice(0, 10);
      attByEmp.get(eid)[istDate] = a;
    }

    const rows = employees.map((emp) => ({
      employee: emp,
      days: logsByUser.get(String(emp.userId)) || {},
      attendanceDays: attByEmp.get(String(emp._id)) || {},
    }));

    return res.json({ rows, startDate, endDate });
  } catch (error) {
    console.error("getTeamTaskMatrix error:", error);
    return res.status(500).json({ error: "Failed to fetch team matrix" });
  }
};

// PATCH /api/tasksheet/team/:logId/review
export const addReviewNote = async (req, res) => {
  try {
    const reviewerId = req.session?.userId;
    const tenantId = req.tenantId || req.session?.tenantId || null;
    const organizationId = req.organizationId;
    const { logId } = req.params;
    const { reviewNote } = req.body;

    if (!reviewNote?.trim()) {
      return res.status(400).json({ error: "Review note cannot be empty" });
    }

    const log = await DailyTaskLog.findOneAndUpdate(
      { _id: logId, organizationId },
      {
        $set: {
          reviewNote: reviewNote.trim(),
          reviewedBy: reviewerId,
          reviewedAt: new Date(),
        },
      },
      { new: true }
    )
      .populate("reviewedBy", "name email")
      .lean();

    if (!log) return res.status(404).json({ error: "TaskSheet log not found" });

    return res.json({ log });
  } catch (error) {
    console.error("addReviewNote error:", error);
    return res.status(500).json({ error: "Failed to add review note" });
  }
};

// PATCH /api/tasksheet/team/:logId/backfill
export const resolveBackfillRequest = async (req, res) => {
  try {
    if (!isOrgAdminOrOwner(req)) {
      return res.status(403).json({ error: "Only Admin or Owner can resolve backfill requests" });
    }
    const resolverId = req.session?.userId;
    const tenantId = req.tenantId || req.session?.tenantId || null;
    const organizationId = req.organizationId;
    const { logId } = req.params;
    const { action } = req.body;

    if (!["APPROVED", "REJECTED"].includes(action)) {
      return res.status(400).json({ error: "Invalid action" });
    }

    const log = await DailyTaskLog.findOneAndUpdate(
      { _id: logId, organizationId },
      {
        $set: {
          "backfillRequest.status": action,
          "backfillRequest.resolvedBy": resolverId,
          "backfillRequest.resolvedAt": new Date(),
        },
      },
      { new: true }
    ).lean();

    if (!log) return res.status(404).json({ error: "TaskSheet log not found" });

    await dispatchNotifications({
      recipientUserIds: [log.userId],
      actorId: resolverId,
      tenantId,
      organizationId,
      type: action === "APPROVED" ? "TASKSHEET_BACKFILL_APPROVED" : "TASKSHEET_BACKFILL_REJECTED",
      title: `Backfill Request ${action === "APPROVED" ? "Approved" : "Rejected"}`,
      message: `Your TaskSheet backfill request for ${log.date} was ${action.toLowerCase()}.`,
      link: `/work-tracker?tab=my&date=${log.date}`,
    });

    return res.json({ log });
  } catch (error) {
    console.error("resolveBackfillRequest error:", error);
    return res.status(500).json({ error: "Failed to resolve backfill request" });
  }
};

// POST /api/tasksheet/team/admin-upsert
export const adminUpsertTaskLog = async (req, res) => {
  try {
    if (!isOrgAdminOrOwner(req)) {
      return res.status(403).json({ error: "Only Admin or Owner can edit employee TaskSheets" });
    }
    const tenantId = req.tenantId || req.session?.tenantId || null;
    const organizationId = req.organizationId;
    const { targetUserId, date, morningPlan = "", eodUpdate = "", status = "SUBMITTED" } = req.body;

    if (!targetUserId || !date) {
      return res.status(400).json({ error: "targetUserId and date are required" });
    }

    const log = await DailyTaskLog.findOneAndUpdate(
      { organizationId, userId: targetUserId, date },
      {
        $set: {
          tenantId,
          organizationId,
          userId: targetUserId,
          date,
          month: date.slice(0, 7),
          morningPlan: morningPlan.trim(),
          eodUpdate: eodUpdate.trim(),
          status,
          ...(status === "SUBMITTED" ? { submittedAt: new Date() } : {}),
        },
      },
      { new: true, upsert: true, setDefaultsOnInsert: true }
    ).lean();

    return res.json({ log });
  } catch (error) {
    console.error("adminUpsertTaskLog error:", error);
    return res.status(500).json({ error: "Failed to save employee TaskSheet" });
  }
};

// GET /api/tasksheet/:logId/comments
export const getTaskLogComments = async (req, res) => {
  try {
    const userId = req.session?.userId;
    const organizationId = req.organizationId;
    const { logId } = req.params;

    const log = await DailyTaskLog.findOne({ _id: logId, organizationId }).lean();
    if (!log) return res.status(404).json({ error: "TaskSheet log not found" });

    const isOwnerOfLog = String(log.userId) === String(userId);
    const adminOrOwner = isOrgAdminOrOwner(req);
    let isLead = false;
    if (!isOwnerOfLog && !adminOrOwner) {
      const subs = await getSubordinateUserIds(organizationId, userId);
      isLead = subs.some((sid) => String(sid) === String(log.userId));
    }

    if (!isOwnerOfLog && !adminOrOwner && !isLead) {
      return res.status(403).json({ error: "Not authorized to view this conversation" });
    }

    // Enrich existing comments with latest sender display name & avatar
    const uniqueSenderIds = Array.from(
      new Set((log.comments || []).map((c) => String(c.senderId)).filter(Boolean))
    );
    const profilesArr = await Promise.all(
      uniqueSenderIds.map(async (sid) => [sid, await resolveSenderProfile(organizationId, sid)])
    );
    const profileMap = new Map(profilesArr);

    const commentMap = new Map((log.comments || []).map((c) => [String(c._id), c]));

    const enrichedComments = (log.comments || []).map((c) => {
      const prof = profileMap.get(String(c.senderId));
      const cleanName =
        c.senderName && !c.senderName.includes("@") ? c.senderName : prof?.name || c.senderName;
      let cleanReplySender = c.replyToSender;
      if (cleanReplySender && cleanReplySender.includes("@") && c.replyToId) {
        const parent = commentMap.get(String(c.replyToId));
        const pProf = parent ? profileMap.get(String(parent.senderId)) : null;
        if (pProf?.name) cleanReplySender = pProf.name;
      }
      return {
        ...c,
        senderName: cleanName,
        senderAvatar: c.senderAvatar || prof?.avatar || "",
        replyToSender: cleanReplySender,
      };
    });

    return res.json({ log, comments: enrichedComments });
  } catch (error) {
    console.error("getTaskLogComments error:", error);
    return res.status(500).json({ error: "Failed to load conversation" });
  }
};

// POST /api/tasksheet/:logId/comments
export const addTaskLogComment = async (req, res) => {
  try {
    const senderId = req.session?.userId;
    const tenantId = req.tenantId || req.session?.tenantId || null;
    const organizationId = req.organizationId;
    const { logId } = req.params;
    const { text, replyToId = null } = req.body;

    if (!text?.trim()) {
      return res.status(400).json({ error: "Message cannot be empty" });
    }

    const log = await DailyTaskLog.findOne({ _id: logId, organizationId });
    if (!log) return res.status(404).json({ error: "TaskSheet log not found" });

    const isOwnerOfLog = String(log.userId) === String(senderId);
    const adminOrOwner = isOrgAdminOrOwner(req);
    let isLead = false;
    if (!isOwnerOfLog && !adminOrOwner) {
      const subs = await getSubordinateUserIds(organizationId, senderId);
      isLead = subs.some((sid) => String(sid) === String(log.userId));
    }

    if (!isOwnerOfLog && !adminOrOwner && !isLead) {
      return res.status(403).json({ error: "Not authorized to comment on this TaskSheet" });
    }

    // Resolve sender display name, avatar & role label
    const senderProfile = await resolveSenderProfile(organizationId, senderId);
    const senderName = senderProfile.name;
    const senderAvatar = senderProfile.avatar;

    const senderRole =
      req.session?.role === UserRole.TENANT_OWNER || req.session?.isTenantOwner
        ? "Owner"
        : adminOrOwner
        ? "Admin"
        : isLead
        ? "Team Lead"
        : "Employee";

    let replyToSender = "";
    let replyToPreview = "";
    let validReplyToId = null;
    if (replyToId) {
      const parentMsg = log.comments.id(replyToId);
      if (parentMsg) {
        validReplyToId = parentMsg._id;
        replyToSender = parentMsg.senderName?.includes("@")
          ? (await resolveSenderProfile(organizationId, parentMsg.senderId)).name
          : parentMsg.senderName;
        replyToPreview = parentMsg.text.slice(0, 120);
      }
    }

    log.comments.push({
      senderId,
      senderName,
      senderAvatar,
      senderRole,
      text: text.trim(),
      replyToId: validReplyToId,
      replyToSender,
      replyToPreview,
      reactions: [],
    });
    await log.save();

    const newMsg = log.comments[log.comments.length - 1];

    // Notify employee, direct/indirect leads, and org admins/owner (excluding sender)
    const [leadIds, adminIds] = await Promise.all([
      getManagerChainUserIds(organizationId, log.userId, true),
      getOrgAdminAndOwnerUserIds(organizationId, tenantId),
    ]);

    const allRecipients = Array.from(
      new Set([String(log.userId), ...leadIds, ...adminIds])
    ).filter((uid) => uid !== String(senderId));

    // Send individualized links so employee lands on "my" tab and others land on "team" tab
    await Promise.all(
      allRecipients.map((recipientId) => {
        const isRecipientOwnerOfLog = recipientId === String(log.userId);
        const tabParam = isRecipientOwnerOfLog ? "my" : "team";
        return dispatchNotifications({
          recipientUserIds: [recipientId],
          actorId: senderId,
          tenantId,
          organizationId,
          type: validReplyToId ? "TASKSHEET_REPLY" : "TASKSHEET_COMMENT",
          title: validReplyToId
            ? `${senderName} replied on TaskSheet (${log.date})`
            : `${senderName} commented on TaskSheet (${log.date})`,
          message: text.trim().slice(0, 140),
          link: `/work-tracker?tab=${tabParam}&date=${log.date}&chatLogId=${log._id}&msgId=${newMsg._id}`,
        });
      })
    );

    return res.json({ log: log.toObject(), comments: log.comments, newComment: newMsg });
  } catch (error) {
    console.error("addTaskLogComment error:", error);
    return res.status(500).json({ error: "Failed to post comment" });
  }
};

// POST /api/tasksheet/:logId/comments/:commentId/react
export const toggleTaskLogReaction = async (req, res) => {
  try {
    const userId = req.session?.userId;
    const organizationId = req.organizationId;
    const { logId, commentId } = req.params;
    const { emoji } = req.body;

    if (!emoji || typeof emoji !== "string") {
      return res.status(400).json({ error: "Emoji is required" });
    }

    const log = await DailyTaskLog.findOne({ _id: logId, organizationId });
    if (!log) return res.status(404).json({ error: "TaskSheet log not found" });

    const comment = log.comments.id(commentId);
    if (!comment) return res.status(404).json({ error: "Comment not found" });

    const userProfile = await resolveSenderProfile(organizationId, userId);

    if (!Array.isArray(comment.reactions)) comment.reactions = [];
    const existingGroup = comment.reactions.find((r) => r.emoji === emoji);

    if (existingGroup) {
      const idx = existingGroup.users.findIndex(
        (u) => String(u.userId) === String(userId)
      );
      if (idx >= 0) {
        existingGroup.users.splice(idx, 1);
        if (existingGroup.users.length === 0) {
          comment.reactions = comment.reactions.filter((r) => r.emoji !== emoji);
        }
      } else {
        existingGroup.users.push({ userId, name: userProfile.name });
      }
    } else {
      comment.reactions.push({
        emoji,
        users: [{ userId, name: userProfile.name }],
      });
    }

    await log.save();
    return res.json({ comments: log.comments });
  } catch (error) {
    console.error("toggleTaskLogReaction error:", error);
    return res.status(500).json({ error: "Failed to toggle reaction" });
  }
};
