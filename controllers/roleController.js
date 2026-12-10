import mongoose from "mongoose";
import Role from "../models/Role.js";
import OrganizationMember from "../models/OrganizationMember.js";
import User from "../models/User.js";
import { UserRole } from "../constants/enums.js";
import { PLATFORM_MODULES, ORG_MODULES } from "../constants/rbac.js";
import { resolveUserPermissions } from "../utils/rbacResolver.js";

function getRoleScope(req) {
  if (req.session?.role === UserRole.SUPER_ADMIN) {
    return { scope: "PLATFORM", organizationId: null };
  }
  return {
    scope: "ORGANIZATION",
    organizationId: req.organizationId
      ? new mongoose.Types.ObjectId(req.organizationId)
      : null,
  };
}

/**
 * GET /api/roles/catalog
 */
export const getPermissionCatalog = async (req, res) => {
  const isPlatform = req.session?.role === UserRole.SUPER_ADMIN;
  return res.json({
    scope: isPlatform ? "PLATFORM" : "ORGANIZATION",
    modules: isPlatform ? PLATFORM_MODULES : ORG_MODULES,
  });
};

/**
 * GET /api/roles/my-permissions
 */
export const getMyPermissions = async (req, res) => {
  try {
    const resolved = await resolveUserPermissions(req);
    return res.json(resolved);
  } catch (error) {
    console.error("getMyPermissions error:", error);
    return res.status(500).json({ error: "Failed to resolve permissions" });
  }
};

/**
 * GET /api/roles
 */
export const getRoles = async (req, res) => {
  try {
    const { scope, organizationId } = getRoleScope(req);
    const match = scope === "PLATFORM" ? { scope: "PLATFORM" } : { scope: "ORGANIZATION", organizationId };

    const roles = await Role.aggregate([
      { $match: match },
      { $sort: { createdAt: -1 } },
      {
        $lookup: {
          from: scope === "PLATFORM" ? "users" : "organizationmembers",
          localField: "_id",
          foreignField: "customRoleId",
          pipeline: [{ $count: "count" }],
          as: "memberMeta",
        },
      },
      {
        $addFields: {
          assignedCount: {
            $ifNull: [{ $arrayElemAt: ["$memberMeta.count", 0] }, 0],
          },
        },
      },
      { $project: { memberMeta: 0 } },
    ]);

    return res.json({ roles });
  } catch (error) {
    console.error("getRoles error:", error);
    return res.status(500).json({ error: "Failed to fetch roles" });
  }
};

/**
 * POST /api/roles
 */
export const createRole = async (req, res) => {
  try {
    const { name, description = "", permissions = {} } = req.body;
    if (!name?.trim()) {
      return res.status(400).json({ error: "Role name is required" });
    }
    const { scope, organizationId } = getRoleScope(req);

    const exists = await Role.exists({ scope, organizationId, name: name.trim() });
    if (exists) {
      return res.status(400).json({ error: "A role with this name already exists" });
    }

    const role = await Role.create({
      scope,
      organizationId,
      name: name.trim(),
      description: description.trim(),
      permissions,
    });

    return res.status(201).json({ success: true, data: role });
  } catch (error) {
    console.error("createRole error:", error);
    return res.status(500).json({ error: "Failed to create role" });
  }
};

/**
 * PUT /api/roles/:id
 */
export const updateRole = async (req, res) => {
  try {
    const { id } = req.params;
    const { name, description, permissions } = req.body;
    const { scope, organizationId } = getRoleScope(req);

    const role = await Role.findOne({ _id: id, scope, organizationId });
    if (!role) return res.status(404).json({ error: "Role not found" });

    if (name?.trim()) role.name = name.trim();
    if (description !== undefined) role.description = description.trim();
    if (permissions !== undefined) role.permissions = permissions;
    await role.save();

    return res.json({ success: true, data: role });
  } catch (error) {
    console.error("updateRole error:", error);
    return res.status(500).json({ error: "Failed to update role" });
  }
};

/**
 * DELETE /api/roles/:id
 */
export const deleteRole = async (req, res) => {
  try {
    const { id } = req.params;
    const { scope, organizationId } = getRoleScope(req);

    const role = await Role.findOneAndDelete({ _id: id, scope, organizationId });
    if (!role) return res.status(404).json({ error: "Role not found" });

    // Clear references cleanly
    if (scope === "PLATFORM") {
      await User.updateMany({ customRoleId: id }, { $set: { customRoleId: null } });
    } else {
      await OrganizationMember.updateMany({ customRoleId: id }, { $set: { customRoleId: null } });
    }

    return res.json({ success: true, message: "Role deleted" });
  } catch (error) {
    console.error("deleteRole error:", error);
    return res.status(500).json({ error: "Failed to delete role" });
  }
};

/**
 * GET /api/roles/members
 * Returns members in scope with their assigned custom role for RBAC assignment.
 */
export const getMembersWithRoles = async (req, res) => {
  try {
    const { scope, organizationId } = getRoleScope(req);

    if (scope === "PLATFORM") {
      const admins = await User.aggregate([
        { $match: { role: UserRole.SUPER_ADMIN } },
        {
          $lookup: {
            from: "roles",
            localField: "customRoleId",
            foreignField: "_id",
            as: "customRole",
          },
        },
        { $unwind: { path: "$customRole", preserveNullAndEmptyArrays: true } },
        {
          $project: {
            _id: 1,
            email: 1,
            role: 1,
            customRoleId: 1,
            customRoleName: { $ifNull: ["$customRole.name", "Full Super Admin"] },
          },
        },
      ]);
      return res.json({ members: admins });
    }

    const members = await OrganizationMember.aggregate([
      { $match: { organizationId, status: "ACTIVE" } },
      {
        $lookup: {
          from: "users",
          localField: "userId",
          foreignField: "_id",
          as: "user",
        },
      },
      { $unwind: "$user" },
      {
        $lookup: {
          from: "employees",
          let: { uId: "$userId" },
          pipeline: [
            {
              $match: {
                $expr: { $eq: ["$userId", "$$uId"] },
                organizationId,
              },
            },
            { $limit: 1 },
          ],
          as: "emp",
        },
      },
      { $unwind: { path: "$emp", preserveNullAndEmptyArrays: true } },
      {
        $lookup: {
          from: "departments",
          localField: "emp.department",
          foreignField: "_id",
          pipeline: [{ $project: { name: 1 } }],
          as: "dept",
        },
      },
      { $unwind: { path: "$dept", preserveNullAndEmptyArrays: true } },
      {
        $lookup: {
          from: "roles",
          localField: "customRoleId",
          foreignField: "_id",
          as: "customRole",
        },
      },
      { $unwind: { path: "$customRole", preserveNullAndEmptyArrays: true } },
      {
        $project: {
          _id: 1,
          userId: 1,
          email: "$user.email",
          name: {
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
          department: { $ifNull: ["$dept.name", "General"] },
          position: { $ifNull: ["$emp.position", "Team Member"] },
          baseRole: "$role",
          customRoleId: 1,
          customRoleName: { $ifNull: ["$customRole.name", "Default (Base Role)"] },
        },
      },
    ]);

    return res.json({ members });
  } catch (error) {
    console.error("getMembersWithRoles error:", error);
    return res.status(500).json({ error: "Failed to load members" });
  }
};

/**
 * PUT /api/roles/assign
 */
export const assignRoleToMember = async (req, res) => {
  try {
    const { memberId, customRoleId } = req.body;
    const { scope, organizationId } = getRoleScope(req);
    const nextRoleId = customRoleId || null;

    if (scope === "PLATFORM") {
      await User.findByIdAndUpdate(memberId, { $set: { customRoleId: nextRoleId } });
    } else {
      await OrganizationMember.findOneAndUpdate(
        { _id: memberId, organizationId },
        { $set: { customRoleId: nextRoleId } },
      );
    }

    return res.json({ success: true, message: "Role assignment updated" });
  } catch (error) {
    console.error("assignRoleToMember error:", error);
    return res.status(500).json({ error: "Failed to assign role" });
  }
};
