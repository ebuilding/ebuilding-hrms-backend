import Role from "../models/Role.js";
import User from "../models/User.js";
import OrganizationMember from "../models/OrganizationMember.js";
import { UserRole } from "../constants/enums.js";
import { DEFAULT_EMPLOYEE_PERMISSIONS } from "../constants/rbac.js";

/**
 * Resolves effective permissions for either Platform (Super Admin) or Organization session.
 * Mirrors EBuilding's permission_source ("full_access" | "custom_role" | "default_employee") pattern.
 */
export async function resolveUserPermissions(req) {
  const session = req.session;
  if (!session) {
    return { permission_source: "none", resolved_permissions: {}, roleName: "Guest" };
  }

  // 1. Platform scope (Super Admin Console)
  if (session.role === UserRole.SUPER_ADMIN) {
    const userDoc = await User.findById(session.userId).select("customRoleId").lean();
    if (!userDoc?.customRoleId) {
      return {
        permission_source: "full_access",
        resolved_permissions: {},
        roleName: "Super Admin",
      };
    }
    const role = await Role.findById(userDoc.customRoleId).lean();
    return {
      permission_source: "custom_role",
      resolved_permissions: role?.permissions || {},
      roleName: role?.name || "Custom Platform Admin",
    };
  }

  // 2. Organization scope
  let membership = null;
  if (req.organizationId) {
    membership = await OrganizationMember.findOne({
      userId: session.userId,
      organizationId: req.organizationId,
      status: "ACTIVE",
    }).lean();
  }

  if (membership?.customRoleId) {
    const role = await Role.findById(membership.customRoleId).lean();
    if (role) {
      return {
        permission_source: "custom_role",
        resolved_permissions: role.permissions || {},
        roleName: role.name,
      };
    }
  }

  if (session.role === UserRole.ADMIN || session.isTenantOwner || membership?.role === UserRole.ADMIN) {
    return {
      permission_source: "full_access",
      resolved_permissions: {},
      roleName: session.isTenantOwner ? "Tenant Owner" : "Admin",
    };
  }

  return {
    permission_source: "default_employee",
    resolved_permissions: DEFAULT_EMPLOYEE_PERMISSIONS,
    roleName: "Employee",
  };
}
