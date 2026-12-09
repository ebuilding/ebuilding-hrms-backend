import jwt from "jsonwebtoken";
import { UserRole, TenantStatus, OrganizationStatus } from "../constants/enums.js";
import OrganizationMember from "../models/OrganizationMember.js";
import Organization from "../models/Organization.js";
import Tenant from "../models/Tenant.js";
import { resolveUserPermissions } from "../utils/rbacResolver.js";

export const protect = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return res.status(401).json({ error: "Unauthorized" });
    }
    const token = authHeader.split(" ")[1];
    const session = jwt.verify(token, process.env.JWT_SECRET);

    if (!session) {
      return res.status(401).json({ error: "Unauthorized" });
    }
    req.session = { ...session };

    // Resolve Organization & Tenant context for non-SUPER_ADMIN users
    if (session.role !== UserRole.SUPER_ADMIN) {
      const requestedOrgId = req.headers["x-organization-id"];
      let membership = null;

      if (requestedOrgId) {
        membership = await OrganizationMember.findOne({
          userId: session.userId,
          organizationId: requestedOrgId,
          status: "ACTIVE",
        }).lean();

        if (!membership && session.role !== UserRole.TENANT_OWNER) {
          return res.status(403).json({
            error: "You do not have access to the selected organization.",
          });
        }

        // If TENANT_OWNER owns the tenant of requestedOrgId, allow access
        if (!membership && session.role === UserRole.TENANT_OWNER) {
          const org = await Organization.findById(requestedOrgId).lean();
          const tenant = org
            ? await Tenant.findOne({ _id: org.tenantId, ownerUserId: session.userId }).lean()
            : null;
          if (!org || !tenant) {
            return res.status(403).json({ error: "Organization access denied." });
          }
          membership = {
            organizationId: org._id,
            tenantId: tenant._id,
            role: UserRole.ADMIN,
          };
        }
      } else {
        membership =
          (await OrganizationMember.findOne({
            userId: session.userId,
            isDefault: true,
            status: "ACTIVE",
          }).lean()) ||
          (await OrganizationMember.findOne({
            userId: session.userId,
            status: "ACTIVE",
          }).lean());

        // Fallback if TENANT_OWNER has no membership doc yet
        if (!membership && session.role === UserRole.TENANT_OWNER) {
          const tenant = await Tenant.findOne({ ownerUserId: session.userId }).lean();
          const org = tenant
            ? await Organization.findOne({ tenantId: tenant._id }).lean()
            : null;
          if (tenant && org) {
            membership = {
              organizationId: org._id,
              tenantId: tenant._id,
              role: UserRole.ADMIN,
            };
          }
        }
      }

      if (membership) {
        const [tenant, org] = await Promise.all([
          Tenant.findById(membership.tenantId).select("status").lean(),
          Organization.findById(membership.organizationId).select("status").lean(),
        ]);

        if (tenant?.status === TenantStatus.SUSPENDED) {
          return res.status(403).json({
            error: "Your company account is currently suspended.",
          });
        }
        if (org?.status === OrganizationStatus.SUSPENDED) {
          return res.status(403).json({
            error: "This organization is currently suspended.",
          });
        }

        req.tenantId = membership.tenantId;
        req.organizationId = membership.organizationId;
        req.orgRole = membership.role;
        // Tenant owners and org-level admins operate as ADMIN within that organization
        if (session.role === UserRole.TENANT_OWNER || membership.role === UserRole.ADMIN) {
          req.session.role = UserRole.ADMIN;
          req.session.isTenantOwner = session.role === UserRole.TENANT_OWNER;
        }
      }
    }

    next();
  } catch (error) {
    if (error?.name === "TokenExpiredError") {
      return res.status(401).json({ error: "Token expired", code: "TOKEN_EXPIRED" });
    }
    return res.status(401).json({ error: "Unauthorized" });
  }
};

export const protectAdmin = (req, res, next) => {
  if (req?.session?.role !== UserRole.ADMIN && req?.session?.role !== UserRole.TENANT_OWNER) {
    return res.status(403).json({ error: "Admin access required" });
  }
  next();
};

export const protectSuperAdmin = (req, res, next) => {
  if (req?.session?.role !== UserRole.SUPER_ADMIN) {
    return res.status(403).json({ error: "Super Admin access required" });
  }
  next();
};

export const getResolvedPermissionsCached = async (req) => {
  if (!req._resolvedPermissions) {
    req._resolvedPermissions = await resolveUserPermissions(req);
  }
  return req._resolvedPermissions;
};

/**
 * Granular RBAC Guard Factory (e.g., requirePermission("EMPLOYEES", "create"))
 * Full-access users (Super Admin, Tenant Owner, Org Admin) always pass.
 * Employees or sub-admins with custom roles pass iff the module action is granted.
 */
export const requirePermission = (moduleKey, action = "view") => {
  return async (req, res, next) => {
    try {
      const resolved = await getResolvedPermissionsCached(req);
      if (resolved.permission_source === "full_access") return next();
      const modPerms = resolved.resolved_permissions?.[moduleKey];
      let allowed = false;
      if (action === "update" || action === "edit") {
        allowed = Boolean(modPerms?.update || modPerms?.edit);
      } else if (action === "list") {
        allowed = Boolean(modPerms?.view || modPerms?.list);
      } else {
        allowed = Boolean(modPerms?.[action]);
      }
      if (allowed) return next();
      return res.status(403).json({
        error: `Missing permission: ${moduleKey}.${action}`,
      });
    } catch {
      return res.status(403).json({ error: "Permission check failed" });
    }
  };
};

export default {
  protect,
  protectAdmin,
  protectSuperAdmin,
  requirePermission,
};
