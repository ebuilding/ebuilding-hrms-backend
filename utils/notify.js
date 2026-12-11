import Notification from "../models/Notification.js";
import OrganizationMember from "../models/OrganizationMember.js";
import Tenant from "../models/Tenant.js";
import Employee from "../models/Employee.js";
import { UserRole } from "../constants/enums.js";

/**
 * Returns userIds of all active Org Admins + Tenant Owner (deduplicated).
 */
export async function getOrgAdminAndOwnerUserIds(organizationId, tenantId = null) {
  const userIds = new Set();
  const [admins, tenant] = await Promise.all([
    OrganizationMember.find({
      organizationId,
      role: UserRole.ADMIN,
      status: "ACTIVE",
    })
      .select("userId")
      .lean(),
    tenantId ? Tenant.findById(tenantId).select("ownerUserId").lean() : Promise.resolve(null),
  ]);

  for (const a of admins) {
    if (a.userId) userIds.add(String(a.userId));
  }
  if (tenant?.ownerUserId) {
    userIds.add(String(tenant.ownerUserId));
  }
  return Array.from(userIds);
}

/**
 * Walks up the reportingTo chain (direct + indirect leads) for an employee and returns their userIds.
 */
export async function getManagerChainUserIds(organizationId, employeeOrUserId, byUserId = false) {
  const query = byUserId
    ? { organizationId, userId: employeeOrUserId, isDeleted: { $ne: true } }
    : { organizationId, _id: employeeOrUserId, isDeleted: { $ne: true } };

  let current = await Employee.findOne(query).select("reportingTo").lean();
  const managerUserIds = [];
  const visited = new Set();

  while (current?.reportingTo) {
    const mgrIdStr = String(current.reportingTo);
    if (visited.has(mgrIdStr)) break;
    visited.add(mgrIdStr);

    const mgr = await Employee.findById(current.reportingTo)
      .select("userId reportingTo")
      .lean();
    if (!mgr) break;
    if (mgr.userId) managerUserIds.push(String(mgr.userId));
    current = mgr;
  }

  return managerUserIds;
}

/**
 * Dispatches in-app notifications cleanly, deduplicating recipients and excluding the actor.
 */
export async function dispatchNotifications({
  recipientUserIds = [],
  actorId = null,
  tenantId = null,
  organizationId = null,
  type,
  title,
  message,
  link = "/dashboard",
}) {
  try {
    const uniqueRecipients = Array.from(
      new Set(recipientUserIds.filter(Boolean).map(String))
    ).filter((uid) => !actorId || uid !== String(actorId));

    if (uniqueRecipients.length === 0) return;

    await Notification.insertMany(
      uniqueRecipients.map((uid) => ({
        tenantId,
        organizationId,
        userId: uid,
        actorId,
        type,
        title,
        message,
        link,
      }))
    );
  } catch (err) {
    console.error("dispatchNotifications error:", err.message);
  }
}
