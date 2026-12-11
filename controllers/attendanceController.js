import moment from "moment-timezone";
import { inngest } from "../inngest/index.js";
import Attendance from "../models/Attendance.js";
import Employee from "../models/Employee.js";
import Config from "../models/Config.js";
import Holiday from "../models/Holiday.js";
import CalendarOverride from "../models/CalendarOverride.js";
import LeaveApplication from "../models/LeaveApplication.js";
import Organization from "../models/Organization.js";
import DailyTaskLog from "../models/DailyTaskLog.js";
import { getCalendarDaySchedule } from "../utils/calendarSchedule.js";
import { getCompOffLabelForDate } from "../utils/compOff.js";
import { restoreBaselineAttendance } from "../utils/attendanceBaseline.js";
import ExcelJS from "exceljs";
import {
  UserRole,
  AttendanceStatus,
  DayType,
  CompOffType,
  ReportExportType,
  LeaveStatus,
} from "../constants/enums.js";
import {
  getAttendanceShiftConfig,
  determineAttendanceDayType,
} from "../utils/shiftConfig.js";
import {
  generatePunchToken,
  verifyAndConsumePunchToken,
} from "../utils/punchToken.js";
import { orgFilter, orgStamp } from "../utils/orgScope.js";

const TZ = "Asia/Kolkata";

const getTodayDate = () => {
  return moment.tz(TZ).startOf("day").toDate();
};

const sendCheckOutEvent = async (attendance) => {
  try {
    const empId =
      attendance.employeeId?._id?.toString() ||
      attendance.employeeId?.toString();
    const attId = attendance._id?.toString();

    await inngest.send({
      name: "employee/check-out",
      data: {
        employeeId: empId,
        attendanceId: attId,
      },
    });
  } catch (error) {
    console.error("Failed to dispatch employee/check-out event:", error);
  }
};

const parseLocalDate = (value) => {
  if (!value) return null;
  return moment.tz(value, "YYYY-MM-DD", TZ).startOf("day").toDate();
};

const parseLocalTime = (time, baseDate) => {
  if (!time || !baseDate) return null;
  if (time.includes("T")) {
    return moment.tz(time, TZ).toDate();
  }
  const dateStr = moment(baseDate).tz(TZ).format("YYYY-MM-DD");
  return moment.tz(`${dateStr} ${time}`, "YYYY-MM-DD HH:mm", TZ).toDate();
};

// Generate single-use ephemeral punch token (45s expiration)
// GET /api/attendance/punch-token
export const getPunchToken = async (req, res) => {
  try {
    const session = req.session;
    if (!session?.userId) {
      return res.status(401).json({ error: "Unauthorized" });
    }
    const result = await generatePunchToken(session.userId, req.headers["user-agent"]);
    return res.json(result);
  } catch (error) {
    console.error("getPunchToken Error:", error);
    return res
      .status(500)
      .json({ error: "Failed to generate punch authorization token" });
  }
};

// Clock in/out for employee
// POST /api/attendance
export const clockInOut = async (req, res) => {
  try {
    const session = req.session;

    // Verify single-use ephemeral punch token for non-admin requests or employee self-punches
    const isAdminOverride = Boolean(req.body?.employeeId && session.role === UserRole.ADMIN);
    if (!isAdminOverride) {
      const punchToken = req.body?.punchToken;
      const verification = await verifyAndConsumePunchToken(punchToken, session.userId, req);
      if (!verification.valid) {
        return res.status(403).json({ error: verification.error });
      }
    }

    let employee;

    if (isAdminOverride) {
      employee = await Employee.findOne(orgFilter(req, { _id: req.body.employeeId }));
    } else {
      employee = await Employee.findOne(orgFilter(req, { userId: session.userId }));
    }

    if (!employee) return res.status(404).json({ error: "Employee not found" });
    if (employee.isDeleted || employee.employmentStatus === "INACTIVE")
      return res.status(403).json({
        error: "Your account is deactivated. You cannot clock in/out.",
      });

    const now = moment.tz(TZ).toDate();

    // Check location if config is set
    const locationConfig = await Config.findOne(orgFilter(req, { key: "companyLocation" }));
    if (
      locationConfig &&
      locationConfig.value &&
      locationConfig.value.enabled
    ) {
      const { lat, lng, radius } = locationConfig.value;
      const userLat = req.body?.latitude;
      const userLng = req.body?.longitude;

      if (
        userLat === undefined ||
        userLat === null ||
        userLng === undefined ||
        userLng === null ||
        isNaN(Number(userLat)) ||
        isNaN(Number(userLng))
      ) {
        return res
          .status(400)
          .json({ error: "Location is required to punch in/out. Please enable GPS/location on your device." });
      }

      // Haversine formula
      const R = 6371e3; // metres
      const φ1 = (lat * Math.PI) / 180; // φ, λ in radians
      const φ2 = (userLat * Math.PI) / 180;
      const Δφ = ((userLat - lat) * Math.PI) / 180;
      const Δλ = ((userLng - lng) * Math.PI) / 180;

      const a =
        Math.sin(Δφ / 2) * Math.sin(Δφ / 2) +
        Math.cos(φ1) * Math.cos(φ2) * Math.sin(Δλ / 2) * Math.sin(Δλ / 2);
      const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
      const distance = R * c; // in metres

      if (distance > radius) {
        return res
          .status(403)
          .json({
            error: `You must be within ${radius}m of the company to punch in/out. You are ${Math.round(distance)}m away.`,
          });
      }
    }

    // 1. Search for any open attendance record (checked in but not checked out) within the last 16 hours
    // to support clocking out of shifts that cross midnight
    const openCutoff = moment(now).subtract(16, "hours").toDate();
    const openRecord = await Attendance.findOne({
      employeeId: employee._id,
      checkIn: { $ne: null, $gte: openCutoff },
      checkOut: null,
    });

    const orgDoc = !isAdminOverride && req.organizationId
      ? await Organization.findById(req.organizationId).select("taskSheetMode").lean()
      : null;
    const isPunchGate = orgDoc?.taskSheetMode === "PUNCH_GATE_MORNING_EOD";

    if (openRecord) {
      if (isPunchGate) {
        const punchDateStr = moment(openRecord.date).tz(TZ).format("YYYY-MM-DD");
        const inlineEod = (req.body?.eodUpdate || "").trim();
        const taskLog = await DailyTaskLog.findOne({
          organizationId: req.organizationId,
          userId: employee.userId,
          date: punchDateStr,
        });
        if (!inlineEod && !taskLog?.eodUpdate?.trim()) {
          return res.status(400).json({
            error: "Please submit Today's Update (EOD) before clocking out.",
            code: "EOD_UPDATE_REQUIRED",
          });
        }
        if (inlineEod && !taskLog?.eodUpdate?.trim()) {
          await DailyTaskLog.findOneAndUpdate(
            { organizationId: req.organizationId, userId: employee.userId, date: punchDateStr },
            {
              $setOnInsert: {
                tenantId: req.tenantId || req.session?.tenantId || null,
                organizationId: req.organizationId,
                userId: employee.userId,
                date: punchDateStr,
                month: punchDateStr.slice(0, 7),
              },
              $set: {
                eodUpdate: inlineEod,
                status: "SUBMITTED",
                submittedAt: new Date(),
              },
            },
            { upsert: true }
          );
        }
      }

      openRecord.checkOut = now;
      const duration = Math.max(
        0,
        (openRecord.checkOut - openRecord.checkIn) / (1000 * 60 * 60),
      );
      openRecord.workingHours = parseFloat(duration.toFixed(2));
      const shiftConfig = await getAttendanceShiftConfig();

      // Check if this date has an approved half-day leave
      const isApprovedHalfDayLeave =
        openRecord.dayType === DayType.HALF_DAY ||
        openRecord.halfDayType != null ||
        (await LeaveApplication.exists({
          employeeId: employee._id,
          status: LeaveStatus.APPROVED,
          isHalfDay: true,
          startDate: { $lte: moment(openRecord.date).tz(TZ).endOf("day").toDate() },
          endDate: { $gte: moment(openRecord.date).tz(TZ).startOf("day").toDate() },
        }));

      if (isApprovedHalfDayLeave) {
        // If employee applied for half-day leave, it remains Half Day ONLY even if they worked 6h or 9h,
        // until admin reverts the half-day leave!
        openRecord.dayType = DayType.HALF_DAY;
        openRecord.status = AttendanceStatus.HALF_DAY;
      } else {
        const { dayType } = determineAttendanceDayType(
          openRecord.workingHours,
          shiftConfig,
        );
        openRecord.dayType = dayType;
      }
      await openRecord.save();
      // Comp-off is not credited automatically; employee must submit a Comp-Off Request for admin approval
      return res.json({ success: true, type: "CHECK_OUT", data: openRecord });
    }

    // 2. If no open record exists, look for today's record to register a check-in
    const todayStart = moment.tz(TZ).startOf("day").toDate();
    const todayEnd = moment.tz(TZ).endOf("day").toDate();

    const existing = await Attendance.findOne({
      employeeId: employee._id,
      date: { $gte: todayStart, $lte: todayEnd },
    });

    if (isPunchGate && (!existing || !existing.checkIn)) {
      const todayStr = moment(now).tz(TZ).format("YYYY-MM-DD");
      const inlinePlan = (req.body?.morningPlan || "").trim();
      const taskLog = await DailyTaskLog.findOne({
        organizationId: req.organizationId,
        userId: employee.userId,
        date: todayStr,
      });
      if (!inlinePlan && !taskLog?.morningPlan?.trim()) {
        return res.status(400).json({
          error: "Please log Today's Plan before clocking in.",
          code: "MORNING_PLAN_REQUIRED",
        });
      }
      if (inlinePlan && !taskLog?.morningPlan?.trim()) {
        await DailyTaskLog.findOneAndUpdate(
          { organizationId: req.organizationId, userId: employee.userId, date: todayStr },
          {
            $setOnInsert: {
              tenantId: req.tenantId || req.session?.tenantId || null,
              organizationId: req.organizationId,
              userId: employee.userId,
              date: todayStr,
              month: todayStr.slice(0, 7),
            },
            $set: {
              morningPlan: inlinePlan,
              status: taskLog?.eodUpdate?.trim() ? "SUBMITTED" : "PLAN_LOGGED",
              planLoggedAt: new Date(),
            },
          },
          { upsert: true }
        );
      }
    }

    if (!existing) {
      const compoffLabel = await getCompOffLabelForDate(todayStart);
      const attendance = await Attendance.create({
        employeeId: employee._id,
        date: todayStart,
        checkIn: now,
        status: AttendanceStatus.PRESENT,
        ...(compoffLabel ? { compoffFor: compoffLabel } : {}),
        ...orgStamp(req),
      });

      sendCheckOutEvent(attendance).catch(() => {});

      return res.json({ success: true, type: "CHECK_IN", data: attendance });
    } else if (
      (existing.status === AttendanceStatus.HOLIDAY || existing.status === AttendanceStatus.WEEK_OFF) &&
      !existing.checkIn
    ) {
      const compoffLabel = await getCompOffLabelForDate(todayStart);
      existing.checkIn = now;
      existing.status = AttendanceStatus.PRESENT;
      existing.compoffFor = compoffLabel;
      if (!existing.organizationId) Object.assign(existing, orgStamp(req));
      await existing.save();

      sendCheckOutEvent(existing).catch(() => {});
      return res.json({ success: true, type: "CHECK_IN", data: existing });
    } else if (!existing.checkIn) {
      existing.checkIn = now;
      existing.status = AttendanceStatus.PRESENT;
      if (!existing.organizationId) Object.assign(existing, orgStamp(req));
      await existing.save();

      sendCheckOutEvent(existing).catch(() => {});
      return res.json({ success: true, type: "CHECK_IN", data: existing });
    } else {
      return res.status(400).json({ error: "Already checked out for today" });
    }
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};

// Get attendance history
// POST /api/attendance/history
export const getAttendance = async (req, res) => {
  try {
    const session = req.session;
    const { month, employeeId } = req.body; // format: "YYYY-MM"

    let employee;
    if (employeeId && session.role === UserRole.ADMIN) {
      employee = await Employee.findOne(orgFilter(req, { _id: employeeId }));
    } else {
      employee = await Employee.findOne(orgFilter(req, { userId: session.userId }));
      if (!employee && session.role === UserRole.ADMIN) {
        employee = await Employee.findOne(orgFilter(req, { isDeleted: { $ne: true } }));
      }
    }

    if (!employee) return res.status(404).json({ error: "No employee record found" });

    const [year, monthNum] = month.split("-");
    const startOfMonth = moment
      .tz(`${year}-${monthNum}-01`, "YYYY-MM-DD", TZ)
      .startOf("month")
      .toDate();
    const endOfMonth = moment
      .tz(`${year}-${monthNum}-01`, "YYYY-MM-DD", TZ)
      .endOf("month")
      .toDate();

    const todayStart = moment.tz(TZ).startOf("day").toDate();
    const todayEnd = moment.tz(TZ).endOf("day").toDate();

    const [
      shiftConfig,
      results,
      todayRecord,
      holidays,
      overrides,
      weekOffConfigDoc,
      approvedLeaves,
    ] = await Promise.all([
      getAttendanceShiftConfig(),
      Attendance.aggregate([
        {
          $match: {
            employeeId: employee._id,
            date: { $gte: startOfMonth, $lte: endOfMonth },
          },
        },
        {
          $facet: {
            history: [{ $sort: { date: 1 } }],
            summary: [
              {
                $group: {
                  _id: null,
                  present: {
                    $sum: {
                      $cond: [
                        {
                          $and: [
                            { $eq: ["$status", AttendanceStatus.PRESENT] },
                            { $ne: ["$dayType", DayType.HALF_DAY] },
                          ],
                        },
                        1,
                        0,
                      ],
                    },
                  },
                  leave: {
                    $sum: {
                      $cond: [
                        { $eq: ["$status", AttendanceStatus.LEAVE] },
                        { $cond: [{ $eq: ["$dayType", DayType.HALF_DAY] }, 0.5, 1.0] },
                        0,
                      ],
                    },
                  },
                  holiday: {
                    $sum: { $cond: [{ $eq: ["$status", AttendanceStatus.HOLIDAY] }, 1, 0] },
                  },
                  weekOff: {
                    $sum: { $cond: [{ $eq: ["$status", AttendanceStatus.WEEK_OFF] }, 1, 0] },
                  },
                  halfDay: {
                    $sum: {
                      $cond: [
                        {
                          $and: [
                            { $ne: ["$status", AttendanceStatus.LEAVE] },
                            {
                              $or: [
                                { $eq: ["$dayType", DayType.HALF_DAY] },
                                { $eq: ["$status", AttendanceStatus.HALF_DAY] },
                              ],
                            },
                          ],
                        },
                        1,
                        0,
                      ],
                    },
                  },
                  notMarked: {
                    $sum: { $cond: [{ $eq: ["$status", AttendanceStatus.NOT_MARKED] }, 1, 0] },
                  },
                  totalHours: { $sum: "$workingHours" },
                },
              },
            ],
          },
        },
      ]),
      Attendance.findOne({
        employeeId: employee._id,
        date: { $gte: todayStart, $lte: todayEnd },
      }).lean(),
      Holiday.find(
        orgFilter(req, {
          date: { $gte: startOfMonth, $lte: endOfMonth },
        }),
      ).lean(),
      CalendarOverride.find(
        orgFilter(req, {
          $or: [
            { date: { $gte: startOfMonth, $lte: endOfMonth } },
            { swapDate: { $gte: startOfMonth, $lte: endOfMonth } },
          ],
        }),
      ).lean(),
      Config.findOne(orgFilter(req, { key: "weekOffDays" })).lean(),
      LeaveApplication.find({
        employeeId: employee._id,
        status: LeaveStatus.APPROVED,
        startDate: { $lte: endOfMonth },
        endDate: { $gte: startOfMonth },
      }).lean(),
    ]);

    const history = results[0].history;
    const stats = results[0].summary[0] || {
      present: 0,
      leave: 0,
      holiday: 0,
      weekOff: 0,
      halfDay: 0,
      notMarked: 0,
      totalHours: 0,
    };

    // Map active (non-reverted) approved leave dates in this month
    const activeLeaveMap = new Map();
    for (const leave of approvedLeaves) {
      const revertedKeys = new Set(
        (leave.revertedDates || []).map((rd) => moment(rd).tz(TZ).format("YYYY-MM-DD"))
      );

      if (Array.isArray(leave.workingDates) && leave.workingDates.length > 0) {
        for (const wd of leave.workingDates) {
          const dKey = moment(wd).tz(TZ).format("YYYY-MM-DD");
          if (!revertedKeys.has(dKey)) {
            activeLeaveMap.set(dKey, leave);
          }
        }
      } else {
        const cur = moment(leave.startDate).tz(TZ).startOf("day");
        const end = moment(leave.endDate).tz(TZ).startOf("day");
        while (cur.isSameOrBefore(end, "day")) {
          const dKey = cur.format("YYYY-MM-DD");
          if (!revertedKeys.has(dKey)) {
            activeLeaveMap.set(dKey, leave);
          }
          cur.add(1, "day");
        }
      }
    }

    // Ensure approved leaves without punches are present in attendance history
    const historyDateKeys = new Set(
      history.map((h) => moment(h.date).tz(TZ).format("YYYY-MM-DD"))
    );

    activeLeaveMap.forEach((leave, dKey) => {
      const cur = moment.tz(dKey, "YYYY-MM-DD", TZ);
      if (
        !historyDateKeys.has(dKey) &&
        cur.isSameOrAfter(startOfMonth, "day") &&
        cur.isSameOrBefore(endOfMonth, "day")
      ) {
        history.push({
          _id: `synth-leave-${leave._id}-${dKey}`,
          employeeId: employee._id,
          date: cur.toDate(),
          status: AttendanceStatus.LEAVE,
          dayType: leave.isHalfDay ? DayType.HALF_DAY : DayType.FULL_DAY,
          halfDayType: leave.halfDayType || null,
          checkIn: null,
          checkOut: null,
          workingHours: 0,
          isDirectAdminLeave: Boolean(leave.addedBy),
          notes: leave.reason || "Approved Leave",
        });
        historyDateKeys.add(dKey);
      }
    });

    // Check records where employee worked on an active approved full-day leave
    let workedOnLeaveDaysCount = 0;
    for (const rec of history) {
      const dKey = moment(rec.date).tz(TZ).format("YYYY-MM-DD");
      const activeLeave = activeLeaveMap.get(dKey);
      if (activeLeave && !activeLeave.isHalfDay && (rec.checkIn || rec.status === AttendanceStatus.PRESENT)) {
        rec.activeLeave = {
          leaveId: activeLeave._id,
          type: activeLeave.type,
          reason: activeLeave.reason,
          message: "Active approved leave on this date. Revert leave in Leave Management to refund leave balance.",
        };
        workedOnLeaveDaysCount++;
      } else if (activeLeave && activeLeave.isHalfDay) {
        rec.isHalfDayLeave = true;
        rec.halfDayType = activeLeave.halfDayType || null;
      }
    }

    // Stats synchronization:
    // Total approved leave days in this month
    let totalApprovedLeaveDays = 0;
    activeLeaveMap.forEach((leave, dKey) => {
      const cur = moment.tz(dKey, "YYYY-MM-DD", TZ);
      if (cur.isSameOrAfter(startOfMonth, "day") && cur.isSameOrBefore(endOfMonth, "day")) {
        totalApprovedLeaveDays += leave.isHalfDay ? 0.5 : 1.0;
      }
    });

    // Total leaves: match approved leave count (e.g. 7.0 for 6 full days + 2 half days)
    stats.leave = Math.max(totalApprovedLeaveDays, stats.leave || 0);
    stats.workedOnLeaveDays = workedOnLeaveDaysCount;

    // Build calendarDays map for every day in the month using the schedule resolver
    const weekOffConfig = weekOffConfigDoc?.value || { weeklyDays: ["Sunday"] };
    const daysInMonth = moment(startOfMonth).tz(TZ).daysInMonth();
    const calendarDays = {};
    let scheduledHolidays = 0;
    let scheduledWeekOffs = 0;

    for (let d = 1; d <= daysInMonth; d++) {
      const dayMoment = moment(startOfMonth).tz(TZ).date(d);
      const schedule = getCalendarDaySchedule(dayMoment, {
        overrides,
        holidays,
        weekOffConfig,
        timezone: TZ,
      });

      calendarDays[schedule.dateKey] = {
        dateKey: schedule.dateKey,
        dayName: schedule.dayName,
        isWorkingDay: schedule.isWorkingDay,
        isHoliday: schedule.isHoliday,
        isWeekOff: schedule.isWeekOff,
        isSwapOff: Boolean(schedule.isSwapOff),
        isOverride: Boolean(schedule.isOverride),
        overrideType: schedule.overrideType || null,
        label: schedule.label || (schedule.isHoliday ? "Holiday" : schedule.isWeekOff ? "Week Off" : "Working Day"),
        reason: schedule.reason || "",
      };

      if (schedule.isHoliday) scheduledHolidays++;
      if (schedule.isWeekOff) scheduledWeekOffs++;
    }

    stats.weekOff = scheduledWeekOffs;
    stats.holiday = scheduledHolidays;

    // Ensure totalHours is rounded
    stats.totalHours = parseFloat((stats.totalHours || 0).toFixed(2));

    res.json({
      success: true,
      data: history,
      todayRecord,
      stats,
      shiftConfig,
      calendarDays,
      employee: {
        isDeleted: employee.isDeleted,
        attendanceExempt: Boolean(employee.attendanceExempt),
      },
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};

// Admin: Clock in/out for any employee
// POST /api/attendance/admin/:employeeId
export const adminClockInOut = async (req, res) => {
  try {
    const { employeeId } = req.params;
    const { date, checkIn, checkOut, status, dayType, compoffFor, removeCheckOut, deleteRecord } = req.body;

    const baseDate = parseLocalDate(date);
    if (!baseDate) return res.status(400).json({ error: "Invalid date" });

    const todayStart = moment(baseDate).tz(TZ).startOf("day").toDate();
    const todayEnd = moment(baseDate).tz(TZ).endOf("day").toDate();

    let attendance = await Attendance.findOne({
      employeeId,
      date: { $gte: todayStart, $lte: todayEnd },
    });

    // If admin requested full deletion of this day's attendance
    if (deleteRecord) {
      const result = await restoreBaselineAttendance(employeeId, baseDate);
      return res.json({
        success: true,
        message: result.message,
        restored: result.restored,
        status: result.status,
      });
    }

    const checkInTime = parseLocalTime(checkIn, baseDate);
    // If removeCheckOut is explicitly requested or checkOut is null/empty while checkIn exists
    const checkOutTime = removeCheckOut ? null : parseLocalTime(checkOut, baseDate);

    if (!attendance) {
      if (!checkInTime && !checkOutTime) {
        return res.json({ success: true, message: "No attendance to record", data: null });
      }
      attendance = new Attendance({
        employeeId,
        date: todayStart,
      });
    }

    attendance.checkIn = checkInTime;
    attendance.checkOut = checkOutTime;
    attendance.compoffFor = compoffFor || "";
    attendance.updatedBy = req.session?.email || UserRole.ADMIN;
    attendance.adminUpdatedAt = new Date();

    if (checkInTime && checkOutTime) {
      if (checkOutTime < checkInTime) {
        checkOutTime.setDate(checkOutTime.getDate() + 1);
        attendance.checkOut = checkOutTime;
      }
      // Note: This logic assumes shifts are less than 24 hours.
      const duration = Math.max(
        0,
        (checkOutTime - checkInTime) / (1000 * 60 * 60),
      );
      attendance.workingHours = parseFloat(duration.toFixed(2));

      if (dayType) {
        attendance.dayType = dayType;
        attendance.status = status || (dayType === DayType.HALF_DAY ? AttendanceStatus.HALF_DAY : AttendanceStatus.PRESENT);
      } else {
        const isApprovedHalfDayLeave = await LeaveApplication.exists({
          employeeId,
          status: LeaveStatus.APPROVED,
          isHalfDay: true,
          startDate: { $lte: todayEnd },
          endDate: { $gte: todayStart },
        });

        if (isApprovedHalfDayLeave) {
          // If employee applied for half-day leave, it remains Half Day ONLY even if they worked 6h or 9h,
          // until admin reverts the half-day leave!
          attendance.dayType = DayType.HALF_DAY;
          attendance.status = AttendanceStatus.HALF_DAY;
        } else {
          const shiftConfig = await getAttendanceShiftConfig();
          const { dayType: determinedDayType, status: determinedStatus } = determineAttendanceDayType(
            attendance.workingHours,
            shiftConfig,
          );
          attendance.dayType = determinedDayType;
          attendance.status = status || determinedStatus;
        }
      }
    } else if (checkInTime && !checkOutTime) {
      // Re-opened shift or open punch (employee can clock out at end of day)
      const isApprovedHalfDayLeave = await LeaveApplication.exists({
        employeeId,
        status: LeaveStatus.APPROVED,
        isHalfDay: true,
        startDate: { $lte: todayEnd },
        endDate: { $gte: todayStart },
      });
      attendance.workingHours = null;
      attendance.dayType = dayType || (isApprovedHalfDayLeave ? DayType.HALF_DAY : DayType.FULL_DAY);
      attendance.status = status || (isApprovedHalfDayLeave ? AttendanceStatus.HALF_DAY : AttendanceStatus.PRESENT);
      // Re-dispatch auto checkout reminder
      await sendCheckOutEvent(attendance);
    } else {
      // No check-in or check-out provided
      attendance.workingHours = 0;
      attendance.status = status || AttendanceStatus.NOT_MARKED;
      attendance.dayType = dayType || DayType.FULL_DAY;
    }

    await attendance.save();
    res.json({ success: true, data: attendance });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};

// Admin: Delete attendance record for a specific employee and date
// DELETE /api/attendance/admin/:employeeId
export const deleteAdminAttendance = async (req, res) => {
  try {
    const { employeeId } = req.params;
    const { date } = req.query;

    const baseDate = parseLocalDate(date);
    if (!baseDate) return res.status(400).json({ error: "Invalid date" });

    const result = await restoreBaselineAttendance(employeeId, baseDate);

    res.json({
      success: true,
      message: result.message,
      restored: result.restored,
      status: result.status,
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};

// Admin: Get today's attendance for a specific employee
// GET /api/attendance/admin/:employeeId/today
export const getAdminTodayAttendance = async (req, res) => {
  try {
    const { employeeId } = req.params;
    const { date } = req.query;

    const baseDate = date
      ? parseLocalDate(date)
      : moment.tz(TZ).startOf("day").toDate();
    const todayStart = moment(baseDate).tz(TZ).startOf("day").toDate();
    const todayEnd = moment(baseDate).tz(TZ).endOf("day").toDate();

    const attendance = await Attendance.findOne({
      employeeId,
      date: { $gte: todayStart, $lte: todayEnd },
    });

    res.json(attendance);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};

// Get attendance stats/trend for employee dashboard
// GET /api/attendance/stats/trend
export const getAttendanceStats = async (req, res) => {
  try {
    const session = req.session;
    const { range = "week" } = req.query;
    const employee = await Employee.findOne(orgFilter(req, { userId: session.userId }));
    if (!employee) return res.status(404).json({ error: "Employee not found" });

    const now = moment.tz(TZ);
    let startDate;

    if (range === "month") {
      startDate = now.clone().startOf("month");
    } else {
      startDate = now.clone().subtract(6, "days").startOf("day");
    }

    const attendance = await Attendance.find({
      employeeId: employee._id,
      date: { $gte: startDate.toDate(), $lte: now.toDate() },
    })
      .sort({ date: 1 })
      .lean();

    const trend = [];
    const days = range === "month" ? now.date() : 7;

    for (let i = days - 1; i >= 0; i--) {
      const d = now.clone().subtract(i, "days").startOf("day");
      const record = attendance.find((a) =>
        moment(a.date).tz(TZ).isSame(d, "day"),
      );

      let hours = record ? record.workingHours || 0 : 0;
      let isOngoing = false;
      if (record && record.checkIn && !record.checkOut) {
        hours = Math.max(
          0,
          (Date.now() - new Date(record.checkIn).getTime()) / (1000 * 60 * 60),
        );
        isOngoing = true;
      }

      trend.push({
        date: d.format("MMM DD"),
        hours: parseFloat(hours.toFixed(2)),
        status: record ? record.status : AttendanceStatus.LEAVE,
        isOngoing,
      });
    }

    res.json(trend);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};

// Get today attendance for button state
// GET /api/attendance/today
export const getTodayAttendance = async (req, res) => {
  try {
    const session = req.session;
    const employee = await Employee.findOne(orgFilter(req, { userId: session.userId }));
    if (!employee) return res.status(404).json({ error: "Employee not found" });

    const todayStart = moment.tz(TZ).startOf("day").toDate();
    const todayEnd = moment.tz(TZ).endOf("day").toDate();

    const todayRecord = await Attendance.findOne({
      employeeId: employee._id,
      date: { $gte: todayStart, $lte: todayEnd },
    });

    res.json(todayRecord);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};

import { calculateMonthlyReportData } from "../utils/attendanceReport.js";

// Admin: Get monthly report JSON data
// GET /api/attendance/admin/report?month=YYYY-MM
export const getMonthlyReportData = async (req, res) => {
  try {
    const month = req.query.month || moment().tz(TZ).format("YYYY-MM");
    const reportData = await calculateMonthlyReportData(month, req);
    res.json({ success: true, ...reportData });
  } catch (error) {
    console.error("Report Data Error:", error);
    res.status(500).json({ error: error.message });
  }
};

// Admin: Export monthly attendance to Excel (Two-tab report: Quick Summary & Detailed Timesheet)
// POST /api/attendance/admin/export
export const exportMonthlyAttendance = async (req, res) => {
  try {
    const { month, exportType = ReportExportType.SUMMARY, employeeId } = req.body; // format: "YYYY-MM"
    if (!month) {
      return res.status(400).json({ error: "Month is required" });
    }

    const reportData = await calculateMonthlyReportData(month, req);
    const { summary, detailed, monthName } = reportData;

    const workbook = new ExcelJS.Workbook();
    workbook.creator = "E Building HRMS";
    workbook.lastModifiedBy = "Admin";
    workbook.created = new Date();
    workbook.modified = new Date();

    const includeSummary =
      exportType === ReportExportType.SUMMARY ||
      exportType === ReportExportType.ALL;
    const includeDetailed =
      exportType === ReportExportType.DETAILED ||
      exportType === ReportExportType.ALL;

    // Filter detailed employees if employeeId provided
    const targetDetailed = employeeId
      ? detailed.filter((e) => e.employeeId === employeeId)
      : detailed;

    // ==========================================
    // TAB 1: QUICK SUMMARY
    // ==========================================
    if (includeSummary) {
      const summarySheet = workbook.addWorksheet("Quick Summary", {
        views: [{ showGridLines: true }],
      });

      summarySheet.columns = [
        { key: "index", width: 8 },
        { key: "employee", width: 28 },
        { key: "workingDays", width: 16 },
        { key: "presentDays", width: 16 },
        { key: "leave", width: 14 },
        { key: "notMarked", width: 14 },
        { key: "hoursLogged", width: 18 },
        { key: "expectedHours", width: 18 },
        { key: "missedHours", width: 24 },
      ];

      // Sheet Title
      summarySheet.mergeCells("A1:I1");
      const titleCell = summarySheet.getCell("A1");
      titleCell.value = `Attendance Quick Summary - ${monthName}`;
      titleCell.font = { name: "Arial", size: 14, bold: true, color: { argb: "FFFFFFFF" } };
      titleCell.fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: { argb: "FF0F172A" }, // Dark Slate (Tailwind slate-900)
      };
      titleCell.alignment = { vertical: "middle", horizontal: "center" };
      summarySheet.getRow(1).height = 34;

      // Header Row
      const summaryHeaderRow = summarySheet.addRow([
        "#",
        "Employee",
        "Working Days",
        "Present Days",
        "Leave",
        "Not Marked",
        "Hours Logged",
        "Expected Hours",
        "Missed Hours",
      ]);
      summaryHeaderRow.height = 26;

      summaryHeaderRow.eachCell((cell) => {
        cell.font = { name: "Arial", size: 10, bold: true, color: { argb: "FFFFFFFF" } };
        cell.fill = {
          type: "pattern",
          pattern: "solid",
          fgColor: { argb: "FF334155" }, // Slate-700
        };
        cell.alignment = { vertical: "middle", horizontal: "center" };
        cell.border = {
          top: { style: "thin", color: { argb: "FF94A3B8" } },
          bottom: { style: "medium", color: { argb: "FF475569" } },
          left: { style: "thin", color: { argb: "FF94A3B8" } },
          right: { style: "thin", color: { argb: "FF94A3B8" } },
        };
      });

      // Data Rows
      summary.forEach((item, idx) => {
        const row = summarySheet.addRow([
          item.index,
          item.employee,
          item.workingDays,
          item.presentDays,
          item.leave,
          item.notMarked,
          item.hoursLogged,
          item.expectedHours,
          item.missedHours,
        ]);
        row.height = 22;

        const isEven = idx % 2 === 0;
        const bgArgb = isEven ? "FFFFFFFF" : "FFF8FAFC";

        row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
          cell.font = { name: "Arial", size: 10, color: { argb: "FF1E293B" } };
          cell.fill = {
            type: "pattern",
            pattern: "solid",
            fgColor: { argb: bgArgb },
          };
          cell.border = {
            top: { style: "thin", color: { argb: "FFE2E8F0" } },
            bottom: { style: "thin", color: { argb: "FFE2E8F0" } },
            left: { style: "thin", color: { argb: "FFE2E8F0" } },
            right: { style: "thin", color: { argb: "FFE2E8F0" } },
          };

          // Alignments
          if (colNumber === 1) {
            cell.alignment = { vertical: "middle", horizontal: "center" };
          } else if (colNumber === 2) {
            cell.alignment = { vertical: "middle", horizontal: "left" };
            cell.font = { name: "Arial", size: 10, bold: true, color: { argb: "FF0F172A" } };
          } else if (colNumber >= 3 && colNumber <= 5) {
            cell.alignment = { vertical: "middle", horizontal: "center" };
          } else if (colNumber === 6) {
            // Not Marked
            cell.alignment = { vertical: "middle", horizontal: "center" };
            if (Number(item.notMarked) > 0) {
              cell.font = { name: "Arial", size: 10, bold: true, color: { argb: "FFEA580C" } }; // Orange
              cell.fill = {
                type: "pattern",
                pattern: "solid",
                fgColor: { argb: "FFFFF7ED" },
              };
            }
          } else if (colNumber === 7 || colNumber === 8) {
            cell.alignment = { vertical: "middle", horizontal: "right" };
          } else if (colNumber === 9) {
            cell.alignment = { vertical: "middle", horizontal: "right" };
            if (item.missedHours !== "0:00" && item.missedHours !== "Not in attendance data") {
              cell.font = { name: "Arial", size: 10, bold: true, color: { argb: "FFDC2626" } }; // Red
              cell.fill = {
                type: "pattern",
                pattern: "solid",
                fgColor: { argb: "FFFFF1F2" }, // Soft rose
              };
            } else if (item.missedHours === "Not in attendance data") {
              cell.font = { name: "Arial", size: 9, italic: true, color: { argb: "FF64748B" } };
              cell.alignment = { vertical: "middle", horizontal: "center" };
            } else {
              cell.font = { name: "Arial", size: 10, color: { argb: "FF059669" } }; // Green
            }
          }
        });
      });
    }

    // ==========================================
    // TAB 2: DETAILED EMPLOYEE REPORT
    // ==========================================
    if (includeDetailed) {
      const detailSheet = workbook.addWorksheet("Detailed Employee Report", {
        views: [{ showGridLines: true }],
      });

      detailSheet.columns = [
        { key: "date", width: 14 },
        { key: "day", width: 14 },
        { key: "status", width: 18 },
        { key: "checkIn", width: 14 },
        { key: "checkOut", width: 14 },
        { key: "hoursWorked", width: 16 },
        { key: "expectedHours", width: 16 },
        { key: "gap", width: 18 },
      ];

      // Sheet Main Title
      detailSheet.mergeCells("A1:H1");
      const detailTitleCell = detailSheet.getCell("A1");
      detailTitleCell.value = `Detailed Employee Attendance Report - ${monthName}`;
      detailTitleCell.font = { name: "Arial", size: 14, bold: true, color: { argb: "FFFFFFFF" } };
      detailTitleCell.fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: { argb: "FF0F172A" },
      };
      detailTitleCell.alignment = { vertical: "middle", horizontal: "center" };
      detailSheet.getRow(1).height = 34;

      detailSheet.addRow([]); // Blank spacer

      targetDetailed.forEach((emp) => {
        // 1. Employee Name Header Banner
        const empHeaderRow = detailSheet.addRow([
          `Employee: ${emp.employee}  (${emp.department} • Shift: ${emp.shiftHours} hrs)`,
        ]);
        empHeaderRow.height = 24;
        const startRowIdx = empHeaderRow.number;
        detailSheet.mergeCells(`A${startRowIdx}:H${startRowIdx}`);
        const empCell = detailSheet.getCell(`A${startRowIdx}`);
        empCell.font = { name: "Arial", size: 11, bold: true, color: { argb: "FF1E293B" } };
        empCell.fill = {
          type: "pattern",
          pattern: "solid",
          fgColor: { argb: "FFE2E8F0" }, // Slate-200
        };
        empCell.alignment = { vertical: "middle", horizontal: "left" };
        empCell.border = {
          top: { style: "medium", color: { argb: "FF64748B" } },
          bottom: { style: "thin", color: { argb: "FFCBD5E1" } },
          left: { style: "medium", color: { argb: "FF64748B" } },
          right: { style: "medium", color: { argb: "FF64748B" } },
        };

        // 2. One-line Quick Summary row for this employee
        const s = emp.summary;
        const summaryText = s.hasData
          ? `Working Days: ${s.workingDays}  |  Present Days: ${s.presentDays}  |  Leave: ${s.leave}  |  Not Marked: ${s.notMarked}  |  Hours Logged: ${s.hoursLogged}  |  Expected Hours: ${s.expectedHours}  |  Missed Hours: ${s.missedHours}`
          : "No attendance data available for this employee this month";

        const empSummaryRow = detailSheet.addRow([summaryText]);
        empSummaryRow.height = 20;
        const summaryRowIdx = empSummaryRow.number;
        detailSheet.mergeCells(`A${summaryRowIdx}:H${summaryRowIdx}`);
        const summaryCell = detailSheet.getCell(`A${summaryRowIdx}`);
        summaryCell.font = {
          name: "Arial",
          size: 9.5,
          bold: true,
          color: s.missedHours && s.missedHours !== "0:00" && s.hasData ? { argb: "FFB91C1C" } : { argb: "FF475569" },
        };
        summaryCell.fill = {
          type: "pattern",
          pattern: "solid",
          fgColor: { argb: "FFF8FAFC" },
        };
        summaryCell.alignment = { vertical: "middle", horizontal: "left" };
        summaryCell.border = {
          bottom: { style: "thin", color: { argb: "FF94A3B8" } },
          left: { style: "medium", color: { argb: "FF64748B" } },
          right: { style: "medium", color: { argb: "FF64748B" } },
        };

        // 3. Table Headers for daily timesheet
        const tableHeaderRow = detailSheet.addRow([
          "Date",
          "Day",
          "Status",
          "Check In",
          "Check Out",
          "Hours Worked",
          "Expected Hours",
          "Hours Gap",
        ]);
        tableHeaderRow.height = 20;
        tableHeaderRow.eachCell((cell) => {
          cell.font = { name: "Arial", size: 9, bold: true, color: { argb: "FFFFFFFF" } };
          cell.fill = {
            type: "pattern",
            pattern: "solid",
            fgColor: { argb: "FF475569" }, // Slate-600
          };
          cell.alignment = { vertical: "middle", horizontal: "center" };
          cell.border = {
            top: { style: "thin", color: { argb: "FF94A3B8" } },
            bottom: { style: "thin", color: { argb: "FF94A3B8" } },
            left: { style: "thin", color: { argb: "FF94A3B8" } },
            right: { style: "thin", color: { argb: "FF94A3B8" } },
          };
        });

        // 4. Daily Data Rows
        emp.days.forEach((day, dIdx) => {
          const dRow = detailSheet.addRow([
            day.date,
            day.day,
            day.status,
            day.checkIn,
            day.checkOut,
            day.hoursWorked,
            day.expectedHours,
            day.gap,
          ]);
          dRow.height = 18;

          const isRowEven = dIdx % 2 === 0;
          const rowBg = isRowEven ? "FFFFFFFF" : "FFF8FAFC";

          dRow.eachCell({ includeEmpty: true }, (cell, colIdx) => {
            cell.font = { name: "Arial", size: 9, color: { argb: "FF334155" } };
            cell.fill = {
              type: "pattern",
              pattern: "solid",
              fgColor: { argb: rowBg },
            };
            cell.border = {
              top: { style: "thin", color: { argb: "FFE2E8F0" } },
              bottom: { style: "thin", color: { argb: "FFE2E8F0" } },
              left: { style: "thin", color: { argb: "FFE2E8F0" } },
              right: { style: "thin", color: { argb: "FFE2E8F0" } },
            };

            if (colIdx <= 2) {
              cell.alignment = { vertical: "middle", horizontal: "center" };
            } else if (colIdx === 3) {
              cell.alignment = { vertical: "middle", horizontal: "left" };
              const sVal = String(day.status || "");
              if (sVal === "Present") {
                cell.font = { name: "Arial", size: 9, bold: true, color: { argb: "FF059669" } };
              } else if (sVal.startsWith("Holiday")) {
                cell.font = { name: "Arial", size: 9, bold: true, color: { argb: "FF2563EB" } }; // Blue
                cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFEFF6FF" } };
              } else if (sVal.startsWith("Week Off")) {
                cell.font = { name: "Arial", size: 9, color: { argb: "FF64748B" } }; // Slate
                cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF1F5F9" } };
              } else if (sVal === "Not Marked") {
                cell.font = { name: "Arial", size: 9, bold: true, color: { argb: "FFEA580C" } }; // Orange
                cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFFF7ED" } };
              } else if (sVal === "Leave" || sVal === "Absent") {
                cell.font = { name: "Arial", size: 9, bold: true, color: { argb: "FFE11D48" } };
              } else if (sVal === "Half Day") {
                cell.font = { name: "Arial", size: 9, bold: true, color: { argb: "FFD97706" } };
              }
            } else if (colIdx === 4 || colIdx === 5) {
              cell.alignment = { vertical: "middle", horizontal: "center" };
            } else if (colIdx === 6 || colIdx === 7) {
              cell.alignment = { vertical: "middle", horizontal: "right" };
            } else if (colIdx === 8) {
              cell.alignment = { vertical: "middle", horizontal: "right" };
              if (day.isShortage) {
                cell.font = { name: "Arial", size: 9, bold: true, color: { argb: "FFDC2626" } }; // Red for shortage
                cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFFF1F2" } };
              } else if (day.gap.startsWith("+")) {
                cell.font = { name: "Arial", size: 9, bold: true, color: { argb: "FF059669" } }; // Green for surplus
              }
            }
          });
        });

        // 5. Spacer between employees
        const spacerRow = detailSheet.addRow([]);
        spacerRow.height = 14;
      });
    }

    // Write buffer and send
    const excelBuffer = await workbook.xlsx.writeBuffer();

    let filePrefix = "Attendance_Report";
    if (exportType === ReportExportType.SUMMARY) filePrefix = "Attendance_Summary";
    else if (exportType === ReportExportType.DETAILED) filePrefix = "Attendance_Detailed";

    res.setHeader(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );
    res.setHeader(
      "Content-Disposition",
      `attachment; filename=${filePrefix}_${month}.xlsx`,
    );
    res.send(excelBuffer);
  } catch (error) {
    console.error("Export Error:", error);
    res.status(500).json({ error: error.message });
  }
};

