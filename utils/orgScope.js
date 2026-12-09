import mongoose from "mongoose";

/**
 * Builds an organization-scoped MongoDB filter object for controllers and aggregations.
 * Supports both legacy single-tenant fallback (null) and strict organizationId isolation.
 */
export function orgFilter(req, extra = {}) {
  if (!req?.organizationId) return { ...extra };
  const orgId =
    typeof req.organizationId === "string"
      ? new mongoose.Types.ObjectId(req.organizationId)
      : req.organizationId;
  return { organizationId: orgId, ...extra };
}

/**
 * Returns { tenantId, organizationId } fields to stamp onto newly created documents.
 */
export function orgStamp(req) {
  if (!req?.organizationId) return {};
  return {
    tenantId: req.tenantId || null,
    organizationId: req.organizationId,
  };
}
