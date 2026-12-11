import moment from "moment-timezone";
import CompOffRequest from "../models/CompOffRequest.js";
import Attendance from "../models/Attendance.js";
import Employee from "../models/Employee.js";
import {
  UserRole,
  CompOffRequestStatus,
  DayType,
  CompOffType,
} from "../constants/enums.js";
import { creditCompOffForAttendance } from "../utils/compOff.js";
import { getAttendanceShiftConfig } from "../utils/shiftConfig.js";
import { orgFilter, orgStamp } from "../utils/orgScope.js";
import {
  dispatchNotifications,
  getOrgAdminAndOwnerUserIds,
  getManagerChainUserIds,
} from "../utils/notify.js";

const TZ = "Asia/Kolkata";

/**
 * EMPLOYEE: Get eligible worked non-working days (Sundays / Holidays)
 * that have not yet been requested or credited.
 * GET /api/compoff/eligible-days
 */
export const getEligibleDays = async (req, res) => {
  try {
    const employee = await Employee.findOne(orgFilter(req, { userId: req.session.userId }));
    if (!employee) {
      return res.status(404).json({ error: "Employee not found" });
    }

    const shiftConfig = await getAttendanceShiftConfig(req);
    const minCompOffHours = Number(shiftConfig?.minHoursForFullDay) || 4;
    const fullDayShiftHours = Number(shiftConfig?.shiftHours) || 9;

    // 1. Fetch all attendance records on non-working days with completed checkIn/checkOut
    const workedDays = await Attendance.find({
      employeeId: employee._id,
      compoffFor: { $in: Object.values(CompOffType) },
      checkIn: { $ne: null },
      checkOut: { $ne: null },
      workingHours: { $gte: minCompOffHours },
      compOffCredited: { $ne: true },
    })
      .sort({ date: -1 })
      .lean();

    // 2. Fetch existing CompOffRequests that are PENDING or APPROVED
    const activeRequests = await CompOffRequest.find({
      employeeId: employee._id,
      status: { $in: [CompOffRequestStatus.PENDING, CompOffRequestStatus.APPROVED] },
    })
      .select("attendanceId")
      .lean();

    const activeAttendanceIds = new Set(
      activeRequests.map((r) => r.attendanceId.toString())
    );

    // 3. Filter out days that already have active requests
    const eligibleDays = workedDays
      .filter((day) => !activeAttendanceIds.has(day._id.toString()))
      .map((day) => {
        const dateFormatted = moment(day.date).tz(TZ).format("MMM D, YYYY");
        const dayName = moment(day.date).tz(TZ).format("dddd");
        const hours = day.workingHours || 0;
        const creditedDays = hours >= fullDayShiftHours ? 1 : 0.5;
        const dayType = creditedDays === 1 ? DayType.FULL_DAY : DayType.HALF_DAY;

        return {
          attendanceId: day._id,
          date: day.date,
          dateFormatted,
          dayName,
          checkIn: day.checkIn,
          checkOut: day.checkOut,
          workingHours: hours,
          dayType,
          creditedDays,
          compoffFor: day.compoffFor || CompOffType.WEEK_OFF,
          displayLabel: `${dateFormatted} - ${dayName} (${day.compoffFor || CompOffType.WEEK_OFF}) • ${hours} hrs → ${creditedDays} Day Credit`,
        };
      });

    return res.json({ success: true, data: eligibleDays });
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
};

/**
 * EMPLOYEE: Submit a new Comp-Off Request
 * POST /api/compoff/request
 */
export const requestCompOff = async (req, res) => {
  try {
    const { attendanceId, reason } = req.body;

    if (!attendanceId) {
      return res.status(400).json({ error: "Please select an eligible worked day" });
    }
    if (!reason || !reason.trim()) {
      return res.status(400).json({ error: "Please provide a reason or work description" });
    }

    const employee = await Employee.findOne({ userId: req.session.userId });
    if (!employee) {
      return res.status(404).json({ error: "Employee not found" });
    }

    const attendance = await Attendance.findOne({
      _id: attendanceId,
      employeeId: employee._id,
    });

    if (!attendance) {
      return res.status(404).json({ error: "Attendance record not found" });
    }

    if (!attendance.checkIn || !attendance.checkOut) {
      return res.status(400).json({ error: "Selected day has incomplete check-in/out records" });
    }

    const shiftConfig = await getAttendanceShiftConfig();
    const minCompOffHours = Number(shiftConfig?.minHoursForFullDay) || 4;
    const fullDayShiftHours = Number(shiftConfig?.shiftHours) || 9;

    if (!attendance.workingHours || attendance.workingHours < minCompOffHours) {
      return res.status(400).json({ error: `A minimum of ${minCompOffHours} working hours is required to claim comp-off` });
    }

    if (attendance.compOffCredited) {
      return res.status(400).json({ error: "Comp-off has already been credited for this day" });
    }

    // Check for existing pending or approved request
    const existing = await CompOffRequest.findOne({
      employeeId: employee._id,
      attendanceId: attendance._id,
      status: { $in: [CompOffRequestStatus.PENDING, CompOffRequestStatus.APPROVED] },
    });

    if (existing) {
      return res.status(400).json({
        error:
          existing.status === CompOffRequestStatus.PENDING
            ? "A comp-off request for this date is already awaiting review"
            : "Comp-off has already been approved for this date",
      });
    }

    const hours = attendance.workingHours || 0;
    const creditedDays = hours >= fullDayShiftHours ? 1 : 0.5;
    const dayType = creditedDays === 1 ? DayType.FULL_DAY : DayType.HALF_DAY;

    const compOffReq = await CompOffRequest.create({
      employeeId: employee._id,
      attendanceId: attendance._id,
      workedDate: attendance.date,
      workedHours: hours,
      dayType,
      creditedDays,
      compoffFor: attendance.compoffFor || CompOffType.WEEK_OFF,
      reason: reason.trim(),
      status: CompOffRequestStatus.PENDING,
      ...orgStamp(req),
    });

    const [adminIds, leadIds] = await Promise.all([
      getOrgAdminAndOwnerUserIds(req.organizationId, req.tenantId || req.session?.tenantId),
      getManagerChainUserIds(req.organizationId, employee._id),
    ]);
    const empName = `${employee.firstName || ""} ${employee.lastName || ""}`.trim() || "Employee";
    dispatchNotifications({
      recipientUserIds: [...adminIds, ...leadIds],
      actorId: req.session?.userId,
      tenantId: req.tenantId || req.session?.tenantId || null,
      organizationId: req.organizationId,
      type: "COMPOFF_REQUESTED",
      title: "New Comp-Off Request",
      message: `${empName} requested ${creditedDays} day comp-off credit.`,
      link: `/leave?tab=COMP_OFF`,
    });

    return res.status(201).json({
      success: true,
      message: "Comp-off request submitted successfully for administrator approval",
      data: compOffReq,
    });
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
};

/**
 * ADMIN & EMPLOYEE: Get Comp-Off Requests
 * GET /api/compoff/requests
 */
export const getCompOffRequests = async (req, res) => {
  try {
    const session = req.session;
    const { status } = req.query;

    let query = {};

    if (status && Object.values(CompOffRequestStatus).includes(status)) {
      query.status = status;
    }

    if (session.role === UserRole.ADMIN) {
      // Admin sees all employee requests in current org
      const requests = await CompOffRequest.find(orgFilter(req, query))
        .populate({
          path: "employeeId",
          select: "firstName lastName email profile_img department position",
          populate: { path: "department", select: "name" },
        })
        .populate("reviewedBy", "email")
        .sort({ createdAt: -1 })
        .lean();

      return res.json({ success: true, data: requests });
    } else {
      // Employee sees only their own requests
      const employee = await Employee.findOne(orgFilter(req, { userId: session.userId }));
      if (!employee) {
        return res.status(404).json({ error: "Employee not found" });
      }

      query.employeeId = employee._id;

      const requests = await CompOffRequest.find(orgFilter(req, query))
        .populate("reviewedBy", "email")
        .sort({ createdAt: -1 })
        .lean();

      return res.json({ success: true, data: requests });
    }
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
};

/**
 * ADMIN: Approve Comp-Off Request
 * PATCH /api/compoff/requests/:id/approve
 */
export const approveCompOffRequest = async (req, res) => {
  try {
    const { id } = req.params;

    const request = await CompOffRequest.findById(id);
    if (!request) {
      return res.status(404).json({ error: "Comp-off request not found" });
    }

    if (request.status !== CompOffRequestStatus.PENDING) {
      return res.status(400).json({
        error: `Cannot approve request that is already ${request.status.toLowerCase()}`,
      });
    }

    // 1. Credit the comp-off via attendance utility (idempotent, updates employee balance)
    const creditResult = await creditCompOffForAttendance(request.attendanceId);

    // 2. Mark request as approved
    request.status = CompOffRequestStatus.APPROVED;
    request.reviewedBy = req.session.userId;
    request.reviewedAt = new Date();
    request.rejectionReason = null;
    await request.save();

    const emp = await Employee.findById(request.employeeId).select("userId").lean();
    if (emp?.userId) {
      dispatchNotifications({
        recipientUserIds: [emp.userId],
        actorId: req.session?.userId,
        tenantId: request.tenantId || req.tenantId || null,
        organizationId: request.organizationId || req.organizationId,
        type: "COMPOFF_APPROVED",
        title: "Comp-Off Approved",
        message: `Your comp-off request (+${request.creditedDays} day) was approved.`,
        link: `/leave?tab=COMP_OFF`,
      });
    }

    return res.json({
      success: true,
      message: `Comp-off request approved. +${request.creditedDays} day credited to employee balance.`,
      data: request,
      balanceAfter: creditResult.balanceAfter,
    });
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
};

/**
 * ADMIN: Reject Comp-Off Request
 * PATCH /api/compoff/requests/:id/reject
 */
export const rejectCompOffRequest = async (req, res) => {
  try {
    const { id } = req.params;
    const { rejectionReason } = req.body;

    if (!rejectionReason || !rejectionReason.trim()) {
      return res.status(400).json({ error: "Please provide a rejection reason" });
    }

    const request = await CompOffRequest.findById(id);
    if (!request) {
      return res.status(404).json({ error: "Comp-off request not found" });
    }

    if (request.status !== CompOffRequestStatus.PENDING) {
      return res.status(400).json({
        error: `Cannot reject request that is already ${request.status.toLowerCase()}`,
      });
    }

    request.status = CompOffRequestStatus.REJECTED;
    request.rejectionReason = rejectionReason.trim();
    request.reviewedBy = req.session.userId;
    request.reviewedAt = new Date();
    await request.save();

    const emp = await Employee.findById(request.employeeId).select("userId").lean();
    if (emp?.userId) {
      dispatchNotifications({
        recipientUserIds: [emp.userId],
        actorId: req.session?.userId,
        tenantId: request.tenantId || req.tenantId || null,
        organizationId: request.organizationId || req.organizationId,
        type: "COMPOFF_REJECTED",
        title: "Comp-Off Rejected",
        message: `Your comp-off request was rejected: "${rejectionReason.trim()}"`,
        link: `/leave?tab=COMP_OFF`,
      });
    }

    return res.json({
      success: true,
      message: "Comp-off request rejected.",
      data: request,
    });
  } catch (error) {
    return res.status(500).json({ error: error.message });
  }
};
