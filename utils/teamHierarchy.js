import mongoose from "mongoose";
import Employee from "../models/Employee.js";
import { EmploymentStatus } from "../constants/enums.js";

/**
 * Returns true if the given employee has at least one active, non-deleted direct reportee.
 */
export async function isTeamLead(employeeId) {
  if (!employeeId) return false;
  const exists = await Employee.exists({
    reportingTo: employeeId,
    isDeleted: { $ne: true },
    employmentStatus: { $ne: EmploymentStatus.INACTIVE },
  });
  return Boolean(exists);
}

/**
 * Uses MongoDB $graphLookup to collect all direct and indirect active subordinate Employee IDs
 * under `managerEmployeeId` in a single aggregation query. Excludes `managerEmployeeId` itself.
 */
export async function getSubordinateIds(managerEmployeeId) {
  if (!managerEmployeeId) return [];
  const mgrObjId = new mongoose.Types.ObjectId(managerEmployeeId);

  const [res] = await Employee.aggregate([
    { $match: { _id: mgrObjId } },
    {
      $graphLookup: {
        from: "employees",
        startWith: "$_id",
        connectFromField: "_id",
        connectToField: "reportingTo",
        as: "subordinates",
        restrictSearchWithMatch: {
          isDeleted: { $ne: true },
          employmentStatus: { $ne: EmploymentStatus.INACTIVE },
        },
      },
    },
    {
      $project: {
        _id: 0,
        subordinateIds: {
          $filter: {
            input: "$subordinates._id",
            as: "subId",
            cond: { $ne: ["$$subId", mgrObjId] },
          },
        },
      },
    },
  ]);

  return res?.subordinateIds || [];
}

/**
 * Checks if assigning `newManagerId` as the manager of `employeeId` would create a cycle
 * using MongoDB $graphLookup upward traversal.
 */
export async function wouldCreateCycle(employeeId, newManagerId) {
  if (!newManagerId) return false;
  const empStr = employeeId.toString();
  const mgrStr = newManagerId.toString();
  if (empStr === mgrStr) return true;

  const [res] = await Employee.aggregate([
    { $match: { _id: new mongoose.Types.ObjectId(mgrStr) } },
    {
      $graphLookup: {
        from: "employees",
        startWith: "$reportingTo",
        connectFromField: "reportingTo",
        connectToField: "_id",
        as: "ancestors",
      },
    },
    {
      $project: {
        _id: 0,
        hasCycle: {
          $in: [new mongoose.Types.ObjectId(empStr), "$ancestors._id"],
        },
      },
    },
  ]);

  return Boolean(res?.hasCycle);
}
