import moment from "moment-timezone";
import Employee from "../models/Employee.js";
import User from "../models/User.js";
import Attendance from "../models/Attendance.js";
import LeaveApplication from "../models/LeaveApplication.js";
import {
  AttendanceStatus,
  EmploymentStatus,
  LeaveStatus,
  UserRole,
} from "../constants/enums.js";
import {
  getSubordinateIds,
  isTeamLead,
  wouldCreateCycle,
} from "../utils/teamHierarchy.js";
import { getCelebrationsData } from "../utils/celebrations.js";
import { orgFilter } from "../utils/orgScope.js";

const TZ = "Asia/Kolkata";

function buildNode(emp) {
  return {
    id: emp._id.toString(),
    firstName: emp.firstName,
    lastName: emp.lastName,
    name: `${emp.firstName} ${emp.lastName}`.trim(),
    position: emp.position,
    department: emp.department?.name || "Unassigned",
    profile_img: emp.profile_img || "",
    email: emp.email,
    employmentStatus: emp.employmentStatus,
    reportingTo: emp.reportingTo ? emp.reportingTo.toString() : null,
    isAdmin: false,
    children: [],
  };
}

/**
 * GET /api/team/status
 * Returns whether the current user is a Team Lead (has >= 1 active subordinate).
 */
export const getTeamStatus = async (req, res) => {
  try {
    const session = req.session;
    if (session.role === UserRole.ADMIN) {
      return res.json({ isAdmin: true, isTeamLead: false, subordinateCount: 0 });
    }

    const employee = await Employee.findOne(orgFilter(req, { userId: session.userId })).lean();
    if (!employee) {
      return res.json({ isAdmin: false, isTeamLead: false, subordinateCount: 0 });
    }

    const lead = await isTeamLead(employee._id);
    const subordinateIds = lead ? await getSubordinateIds(employee._id) : [];

    return res.json({
      isAdmin: false,
      isTeamLead: lead,
      employeeId: employee._id,
      subordinateCount: subordinateIds.length,
    });
  } catch (error) {
    console.error("getTeamStatus error:", error);
    return res.status(500).json({ error: "Failed to check team status" });
  }
};

/**
 * GET /api/team/tree
 * Admin: Full org tree rooted at Admin.
 * Team Lead: Subtree rooted at the Team Lead.
 */
export const getTeamTree = async (req, res) => {
  try {
    const session = req.session;
    const isAdmin = session.role === UserRole.ADMIN;

    const activeEmployees = await Employee.find(orgFilter(req, {
      isDeleted: { $ne: true },
      employmentStatus: { $ne: EmploymentStatus.INACTIVE },
    }))
      .populate("department", "name")
      .select(
        "firstName lastName position department profile_img email employmentStatus reportingTo"
      )
      .sort({ firstName: 1, lastName: 1 })
      .lean();

    const nodeMap = new Map();
    for (const emp of activeEmployees) {
      nodeMap.set(emp._id.toString(), buildNode(emp));
    }

    // Attach children to their managers
    const topLevelNodes = [];
    for (const node of nodeMap.values()) {
      if (node.reportingTo && nodeMap.has(node.reportingTo)) {
        nodeMap.get(node.reportingTo).children.push(node);
      } else {
        topLevelNodes.push(node);
      }
    }

    if (isAdmin) {
      const adminUser = await User.findOne({ role: UserRole.ADMIN })
        .select("email")
        .lean();

      const root = {
        id: "ADMIN_ROOT",
        name: "Administrator",
        position: "Organization Head",
        department: "Management",
        profile_img: "",
        email: adminUser?.email || session.email || "",
        isAdmin: true,
        reportingTo: null,
        children: topLevelNodes,
      };

      return res.json({
        tree: root,
        isAdmin: true,
        employees: activeEmployees.map((e) => ({
          _id: e._id,
          name: `${e.firstName} ${e.lastName}`.trim(),
          position: e.position,
          department: e.department?.name || "Unassigned",
          reportingTo: e.reportingTo ? e.reportingTo.toString() : null,
        })),
      });
    }

    // Team Lead view
    const employee = await Employee.findOne(orgFilter(req, { userId: session.userId })).lean();
    if (!employee) {
      return res.status(404).json({ error: "Employee not found" });
    }

    const myNode = nodeMap.get(employee._id.toString());
    if (!myNode || myNode.children.length === 0) {
      return res.status(403).json({
        error: "You do not have any team members reporting to you.",
      });
    }

    return res.json({
      tree: myNode,
      isAdmin: false,
    });
  } catch (error) {
    console.error("getTeamTree error:", error);
    return res.status(500).json({ error: "Failed to load team hierarchy" });
  }
};

/**
 * PUT /api/team/assign
 * Admin only: Assign or change an employee's reportingTo manager.
 */
export const assignManager = async (req, res) => {
  try {
    const { employeeId, reportingTo } = req.body;
    if (!employeeId) {
      return res.status(400).json({ error: "employeeId is required" });
    }

    const employee = await Employee.findById(employeeId);
    if (!employee) {
      return res.status(404).json({ error: "Employee not found" });
    }

    const managerId = reportingTo && reportingTo !== "ADMIN_ROOT" ? reportingTo : null;

    if (managerId) {
      const manager = await Employee.findById(managerId);
      if (!manager || manager.isDeleted || manager.employmentStatus === EmploymentStatus.INACTIVE) {
        return res.status(400).json({ error: "Selected manager is not active" });
      }
      const cycle = await wouldCreateCycle(employeeId, managerId);
      if (cycle) {
        return res.status(400).json({
          error: "Invalid assignment: this would create a circular reporting loop.",
        });
      }
    }

    employee.reportingTo = managerId;
    await employee.save();

    return res.json({
      success: true,
      message: "Reporting manager updated successfully",
      data: {
        _id: employee._id,
        reportingTo: employee.reportingTo,
      },
    });
  } catch (error) {
    console.error("assignManager error:", error);
    return res.status(500).json({ error: "Failed to assign reporting manager" });
  }
};

/**
 * GET /api/team/dashboard
 * Read-only Team Dashboard for Team Leads, scoped strictly to their direct + indirect reportees.
 * Excludes the Team Lead themselves and excludes INACTIVE/deleted employees.
 */
export const getTeamDashboard = async (req, res) => {
  try {
    const session = req.session;
    const employee = await Employee.findOne({ userId: session.userId }).lean();
    if (!employee) {
      return res.status(404).json({ error: "Employee not found" });
    }

    const subordinateIds = await getSubordinateIds(employee._id);
    if (subordinateIds.length === 0) {
      return res.status(403).json({
        error: "You do not have any team members reporting to you.",
      });
    }

    const todayStart = moment.tz(TZ).startOf("day").toDate();
    const todayEnd = moment.tz(TZ).endOf("day").toDate();
    const sevenDaysAgo = moment.tz(TZ).subtract(6, "days").startOf("day").toDate();

    const [
      teamDashboardAgg,
      pendingLeavesCount,
      revokeRequestedCount,
      recentLeavesAgg,
      trendAgg,
      leaveStatsAgg,
      onLeaveTodayAgg,
      allCelebrations,
    ] = await Promise.all([
      Employee.aggregate([
        {
          $match: {
            _id: { $in: subordinateIds },
            isDeleted: { $ne: true },
            employmentStatus: { $ne: EmploymentStatus.INACTIVE },
          },
        },
        {
          $lookup: {
            from: "departments",
            localField: "department",
            foreignField: "_id",
            as: "dept",
          },
        },
        { $unwind: { path: "$dept", preserveNullAndEmptyArrays: true } },
        {
          $lookup: {
            from: "attendances",
            let: { empId: "$_id" },
            pipeline: [
              {
                $match: {
                  $expr: { $eq: ["$employeeId", "$$empId"] },
                  date: { $gte: todayStart, $lte: todayEnd },
                },
              },
              { $limit: 1 },
            ],
            as: "todayAtt",
          },
        },
        { $unwind: { path: "$todayAtt", preserveNullAndEmptyArrays: true } },
        {
          $lookup: {
            from: "leaveapplications",
            let: { empId: "$_id" },
            pipeline: [
              {
                $match: {
                  $expr: { $eq: ["$employeeId", "$$empId"] },
                  status: LeaveStatus.APPROVED,
                  startDate: { $lte: todayEnd },
                  endDate: { $gte: todayStart },
                },
              },
              { $limit: 1 },
            ],
            as: "todayLeave",
          },
        },
        { $unwind: { path: "$todayLeave", preserveNullAndEmptyArrays: true } },
        {
          $addFields: {
            deptName: { $ifNull: ["$dept.name", "Unassigned"] },
            fullName: { $trim: { input: { $concat: ["$firstName", " ", "$lastName"] } } },
            isPunchedIn: {
              $or: [
                { $in: ["$todayAtt.status", [AttendanceStatus.PRESENT, AttendanceStatus.HALF_DAY]] },
                { $ne: [{ $ifNull: ["$todayAtt.checkIn", null] }, null] },
              ],
            },
            isOnLeaveToday: {
              $or: [
                { $ne: [{ $ifNull: ["$todayLeave._id", null] }, null] },
                { $eq: ["$todayAtt.status", AttendanceStatus.LEAVE] },
              ],
            },
          },
        },
        {
          $facet: {
            totalCount: [{ $count: "count" }],
            departmentStats: [
              { $group: { _id: "$deptName", value: { $sum: 1 } } },
              { $project: { _id: 0, name: "$_id", value: 1 } },
            ],
            punchedInList: [
              { $match: { isPunchedIn: true } },
              {
                $project: {
                  _id: 0,
                  id: "$_id",
                  name: "$fullName",
                  position: 1,
                  department: "$deptName",
                  profile_img: { $ifNull: ["$profile_img", ""] },
                  checkIn: "$todayAtt.checkIn",
                  checkOut: "$todayAtt.checkOut",
                  workingHours: { $ifNull: ["$todayAtt.workingHours", 0] },
                },
              },
            ],
            notPunchedInList: [
              {
                $match: {
                  isPunchedIn: false,
                  $or: [
                    { isOnLeaveToday: true },
                    { attendanceExempt: { $ne: true } },
                  ],
                },
              },
              {
                $project: {
                  _id: 0,
                  id: "$_id",
                  name: "$fullName",
                  position: 1,
                  department: "$deptName",
                  profile_img: { $ifNull: ["$profile_img", ""] },
                  isOnLeave: "$isOnLeaveToday",
                },
              },
            ],
            presenceCounts: [
              {
                $group: {
                  _id: null,
                  present: { $sum: { $cond: ["$isPunchedIn", 1, 0] } },
                  onLeave: {
                    $sum: {
                      $cond: [{ $and: [{ $not: "$isPunchedIn" }, "$isOnLeaveToday"] }, 1, 0],
                    },
                  },
                  notMarked: {
                    $sum: {
                      $cond: [
                        { $and: [{ $not: "$isPunchedIn" }, { $not: "$isOnLeaveToday" }] },
                        1,
                        0,
                      ],
                    },
                  },
                  currentlyWorking: {
                    $sum: {
                      $cond: [
                        {
                          $and: [
                            "$isPunchedIn",
                            { $eq: [{ $ifNull: ["$todayAtt.checkOut", null] }, null] },
                          ],
                        },
                        1,
                        0,
                      ],
                    },
                  },
                  clockedOut: {
                    $sum: {
                      $cond: [
                        {
                          $and: [
                            "$isPunchedIn",
                            { $ne: [{ $ifNull: ["$todayAtt.checkOut", null] }, null] },
                          ],
                        },
                        1,
                        0,
                      ],
                    },
                  },
                },
              },
            ],
          },
        },
      ]),
      LeaveApplication.countDocuments({
        employeeId: { $in: subordinateIds },
        status: LeaveStatus.PENDING,
      }),
      LeaveApplication.countDocuments({
        employeeId: { $in: subordinateIds },
        status: LeaveStatus.REVOKE_REQUESTED,
      }),
      LeaveApplication.aggregate([
        { $match: { employeeId: { $in: subordinateIds } } },
        { $sort: { createdAt: -1 } },
        { $limit: 10 },
        {
          $lookup: {
            from: "employees",
            localField: "employeeId",
            foreignField: "_id",
            as: "emp",
          },
        },
        { $unwind: { path: "$emp", preserveNullAndEmptyArrays: true } },
        {
          $project: {
            _id: 0,
            id: "$_id",
            employeeId: "$emp._id",
            employeeName: {
              $trim: {
                input: {
                  $concat: [
                    { $ifNull: ["$emp.firstName", ""] },
                    " ",
                    { $ifNull: ["$emp.lastName", ""] },
                  ],
                },
              },
            },
            type: 1,
            startDate: 1,
            endDate: 1,
            status: 1,
            reason: 1,
            isHalfDay: 1,
          },
        },
      ]),
      Attendance.aggregate([
        {
          $match: {
            employeeId: { $in: subordinateIds },
            date: { $gte: sevenDaysAgo, $lte: todayEnd },
            status: { $in: [AttendanceStatus.PRESENT, AttendanceStatus.HALF_DAY] },
          },
        },
        {
          $group: {
            _id: { $dateToString: { format: "%Y-%m-%d", date: "$date", timezone: TZ } },
            count: { $sum: 1 },
          },
        },
      ]),
      LeaveApplication.aggregate([
        { $match: { employeeId: { $in: subordinateIds } } },
        { $group: { _id: "$status", count: { $sum: 1 } } },
        { $project: { _id: 0, name: "$_id", value: "$count" } },
      ]),
      LeaveApplication.aggregate([
        {
          $match: {
            employeeId: { $in: subordinateIds },
            status: LeaveStatus.APPROVED,
            startDate: { $lte: todayEnd },
            endDate: { $gte: todayStart },
          },
        },
        {
          $lookup: {
            from: "employees",
            localField: "employeeId",
            foreignField: "_id",
            as: "emp",
          },
        },
        { $unwind: "$emp" },
        {
          $project: {
            _id: 0,
            id: "$_id",
            employeeId: "$emp._id",
            name: { $trim: { input: { $concat: ["$emp.firstName", " ", "$emp.lastName"] } } },
            position: "$emp.position",
            profile_img: { $ifNull: ["$emp.profile_img", ""] },
            type: 1,
            isHalfDay: 1,
            halfDayType: 1,
            startDate: 1,
            endDate: 1,
          },
        },
      ]),
      getCelebrationsData(30).catch(() => ({ birthdays: [], anniversaries: [] })),
    ]);

    const facet = teamDashboardAgg[0] || {};
    const totalEmployees = facet.totalCount?.[0]?.count || 0;
    const counts = facet.presenceCounts?.[0] || {
      present: 0,
      onLeave: 0,
      notMarked: 0,
      currentlyWorking: 0,
      clockedOut: 0,
    };
    const punchedInList = facet.punchedInList || [];
    const notPunchedInList = facet.notPunchedInList || [];

    const trendMap = new Map(trendAgg.map((t) => [t._id, t.count]));
    const attendanceTrend = Array.from({ length: 7 }, (_, idx) => {
      const d = moment.tz(TZ).subtract(6 - idx, "days");
      return {
        date: d.format("MMM DD"),
        count: trendMap.get(d.format("YYYY-MM-DD")) || 0,
      };
    });

    const subIdSet = new Set(subordinateIds.map((id) => id.toString()));
    const teamCelebrations = {
      birthdays: (allCelebrations.birthdays || []).filter((b) =>
        subIdSet.has((b.employeeId || b._id || b.id || "").toString())
      ),
      anniversaries: (allCelebrations.anniversaries || []).filter((a) =>
        subIdSet.has((a.employeeId || a._id || a.id || "").toString())
      ),
    };

    return res.json({
      role: UserRole.ADMIN,
      readOnly: true,
      totalEmployees,
      totalDepartments: (facet.departmentStats || []).length,
      todayAttendance: counts.present,
      pendingLeaves: pendingLeavesCount + revokeRequestedCount,
      pendingApplicationsCount: pendingLeavesCount,
      pendingRevocationsCount: revokeRequestedCount,
      charts: {
        departmentStats: facet.departmentStats || [],
        attendanceDistribution: [
          { name: "Present", value: counts.present },
          { name: "On Leave", value: counts.onLeave },
          { name: "Not Marked", value: counts.notMarked },
        ],
        leaveStats: leaveStatsAgg,
        attendanceTrend,
      },
      recentLeaves: recentLeavesAgg,
      onLeaveToday: onLeaveTodayAgg,
      attendanceWatchlist: {
        totalEmployees,
        punchedInCount: punchedInList.length,
        currentlyWorkingCount: counts.currentlyWorking,
        clockedOutCount: counts.clockedOut,
        notPunchedInCount: notPunchedInList.length,
        onLeaveCount: counts.onLeave,
        punchedInList,
        notPunchedInList,
        lateArrivals: [],
        missingPunchOuts: [],
      },
      celebrations: teamCelebrations,
      pendingInvites: [],
    });
  } catch (error) {
    console.error("getTeamDashboard error:", error);
    return res.status(500).json({ error: "Failed to load team dashboard" });
  }
};
