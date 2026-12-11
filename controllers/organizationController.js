import mongoose from "mongoose";
import Organization from "../models/Organization.js";
import OrganizationMember from "../models/OrganizationMember.js";
import Tenant from "../models/Tenant.js";
import Employee from "../models/Employee.js";
import Department from "../models/Department.js";
import BillingTransaction from "../models/BillingTransaction.js";
import { OrganizationStatus, UserRole, TenantPlan } from "../constants/enums.js";
import { SAAS_PLANS } from "../constants/plans.js";

function toSlug(str) {
  return String(str || "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "");
}

/**
 * GET /api/organizations/my
 * Returns all active organizations the user belongs to or owns (via Tenant).
 */
export const getMyOrganizations = async (req, res) => {
  try {
    const userId = new mongoose.Types.ObjectId(req.session.userId);

    // 1. Direct memberships via aggregation
    const memberships = await OrganizationMember.aggregate([
      { $match: { userId, status: "ACTIVE" } },
      {
        $lookup: {
          from: "organizations",
          localField: "organizationId",
          foreignField: "_id",
          as: "org",
        },
      },
      { $unwind: "$org" },
      { $match: { "org.status": OrganizationStatus.ACTIVE } },
      {
        $lookup: {
          from: "tenants",
          localField: "tenantId",
          foreignField: "_id",
          as: "tenant",
        },
      },
      { $unwind: { path: "$tenant", preserveNullAndEmptyArrays: true } },
      {
        $lookup: {
          from: "employees",
          let: { orgId: "$org._id" },
          pipeline: [
            {
              $match: {
                $expr: { $eq: ["$organizationId", "$$orgId"] },
                isDeleted: { $ne: true },
              },
            },
            { $count: "count" },
          ],
          as: "empMeta",
        },
      },
      {
        $project: {
          _id: "$org._id",
          tenantId: "$org.tenantId",
          name: "$org.name",
          slug: "$org.slug",
          industry: "$org.industry",
          timezone: "$org.timezone",
          logo: "$org.logo",
          brandColor: { $ifNull: ["$org.brandColor", "#811c50"] },
          taskSheetMode: { $ifNull: ["$org.taskSheetMode", "STANDARD_EOD"] },
          address: { $ifNull: ["$org.address", ""] },
          website: { $ifNull: ["$org.website", ""] },
          role: "$role",
          isDefault: "$isDefault",
          tenantName: "$tenant.name",
          tenantPlan: "$tenant.plan",
          maxOrganizations: { $ifNull: ["$tenant.maxOrganizations", 1] },
          maxEmployees: { $ifNull: ["$tenant.maxEmployees", 15] },
          employeeCount: { $ifNull: [{ $arrayElemAt: ["$empMeta.count", 0] }, 0] },
        },
      },
      { $sort: { isDefault: -1, name: 1 } },
    ]);

    return res.json({
      organizations: memberships,
      activeOrganizationId: req.organizationId || memberships[0]?._id || null,
    });
  } catch (error) {
    console.error("getMyOrganizations error:", error);
    return res.status(500).json({ error: "Failed to load organizations" });
  }
};

/**
 * POST /api/organizations
 * Allows Tenant Owner (or Admin) to create an additional Organization under their Tenant.
 */
export const createOrganization = async (req, res) => {
  try {
    const userId = req.session.userId;
    const { name, industry = "Technology", timezone = "Asia/Kolkata" } = req.body;

    if (!name?.trim()) {
      return res.status(400).json({ error: "Organization name is required" });
    }

    const tenant =
      (await Tenant.findOne({ ownerUserId: userId }).lean()) ||
      (req.tenantId ? await Tenant.findById(req.tenantId).lean() : null);

    if (!tenant) {
      return res.status(403).json({ error: "No active tenant found for this account" });
    }

    const currentOrgCount = await Organization.countDocuments({ tenantId: tenant._id });
    if (currentOrgCount >= (tenant.maxOrganizations || 1)) {
      return res.status(403).json({
        error: `Plan limit reached (${tenant.maxOrganizations} organization(s) max). Upgrade your plan to add more.`,
      });
    }

    const baseSlug = toSlug(name) || "org";
    const slugExists = await Organization.exists({ tenantId: tenant._id, slug: baseSlug });
    const slug = slugExists ? `${baseSlug}-${Date.now().toString().slice(-4)}` : baseSlug;

    const org = await Organization.create({
      tenantId: tenant._id,
      name: name.trim(),
      slug,
      industry,
      timezone,
      status: OrganizationStatus.ACTIVE,
      createdBy: userId,
    });

    await Promise.all([
      OrganizationMember.create({
        userId,
        tenantId: tenant._id,
        organizationId: org._id,
        role: UserRole.ADMIN,
        isDefault: false,
        status: "ACTIVE",
      }),
      Department.create({
        tenantId: tenant._id,
        organizationId: org._id,
        name: "General",
        description: "Default Department",
      }),
    ]);

    return res.status(201).json({
      success: true,
      message: "Organization created successfully",
      data: org,
    });
  } catch (error) {
    console.error("createOrganization error:", error);
    return res.status(500).json({ error: "Failed to create organization" });
  }
};

/**
 * PUT /api/organizations/:id
 * Allows Org Admin / Tenant Owner to customize organization branding & details.
 */
export const updateOrganization = async (req, res) => {
  try {
    const { id } = req.params;
    const { name, industry, timezone, logo, brandColor, address, website } = req.body;

    const member = await OrganizationMember.findOne({
      userId: req.session.userId,
      organizationId: id,
      status: "ACTIVE",
    }).lean();

    if (!member && !req.session.isTenantOwner) {
      return res.status(403).json({ error: "You do not have access to update this organization" });
    }

    const updates = {};
    if (name?.trim()) updates.name = name.trim();
    if (industry !== undefined) updates.industry = industry;
    if (timezone !== undefined) updates.timezone = timezone;
    if (logo !== undefined) updates.logo = logo;
    if (brandColor !== undefined) updates.brandColor = brandColor;
    if (address !== undefined) updates.address = address;
    if (website !== undefined) updates.website = website;

    const org = await Organization.findByIdAndUpdate(
      id,
      { $set: updates },
      { new: true },
    ).lean();

    if (!org) {
      return res.status(404).json({ error: "Organization not found" });
    }

    return res.json({
      success: true,
      message: "Organization updated successfully",
      data: org,
    });
  } catch (error) {
    console.error("updateOrganization error:", error);
    return res.status(500).json({ error: "Failed to update organization" });
  }
};

/**
 * GET /api/organizations/billing
 * Returns current Tenant subscription tier, usage quotas, and available SaaS plans.
 */
export const getTenantBillingSummary = async (req, res) => {
  try {
    const tenant =
      (req.tenantId && (await Tenant.findById(req.tenantId).lean())) ||
      (await Tenant.findOne({ ownerUserId: req.session.userId }).lean());

    if (!tenant) {
      return res.status(404).json({ error: "Tenant subscription not found" });
    }

    const [orgCount, empCount] = await Promise.all([
      Organization.countDocuments({ tenantId: tenant._id }),
      Employee.countDocuments({
        tenantId: tenant._id,
        isDeleted: { $ne: true },
        employmentStatus: { $ne: "INACTIVE" },
      }),
    ]);

    const currentPlan = SAAS_PLANS[tenant.plan] || SAAS_PLANS[TenantPlan.FREE];

    return res.json({
      tenant: {
        _id: tenant._id,
        name: tenant.name,
        plan: tenant.plan,
        status: tenant.status,
        maxOrganizations: tenant.maxOrganizations,
        maxEmployees: tenant.maxEmployees,
      },
      usage: {
        organizationsUsed: orgCount,
        employeesUsed: empCount,
      },
      currentPlan,
      plans: Object.values(SAAS_PLANS),
    });
  } catch (error) {
    console.error("getTenantBillingSummary error:", error);
    return res.status(500).json({ error: "Failed to load subscription billing summary" });
  }
};

/**
 * POST /api/organizations/upgrade-plan
 * Allows Admin / Tenant Owner to upgrade subscription tier & unlock limits immediately.
 */
export const upgradeTenantPlan = async (req, res) => {
  try {
    const { plan } = req.body;
    const planMeta = SAAS_PLANS[plan];
    if (!planMeta) {
      return res.status(400).json({ error: "Invalid subscription plan selected" });
    }

    const tenant =
      (req.tenantId && (await Tenant.findById(req.tenantId))) ||
      (await Tenant.findOne({ ownerUserId: req.session.userId }));

    if (!tenant) {
      return res.status(404).json({ error: "Tenant not found" });
    }

    tenant.plan = planMeta.id;
    tenant.maxOrganizations = Math.max(tenant.maxOrganizations || 1, planMeta.maxOrganizations);
    tenant.maxEmployees = Math.max(tenant.maxEmployees || 15, planMeta.maxEmployees);
    await tenant.save();

    const now = new Date();
    const periodEnd = new Date(now);
    periodEnd.setMonth(periodEnd.getMonth() + 1);
    const invoiceNumber = `INV-${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, "0")}-${Date.now().toString().slice(-5)}`;

    await BillingTransaction.create({
      tenantId: tenant._id,
      invoiceNumber,
      plan: planMeta.id,
      amount: planMeta.monthlyPrice,
      currency: "USD",
      status: "PAID",
      paymentMethod: "CARD",
      billingPeriodStart: now,
      billingPeriodEnd: periodEnd,
      paidAt: now,
      description: `Plan update to ${planMeta.name}`,
      createdBy: req.session.userId,
    });

    return res.json({
      success: true,
      message: `Subscription updated to ${planMeta.name}`,
      data: tenant,
    });
  } catch (error) {
    console.error("upgradeTenantPlan error:", error);
    return res.status(500).json({ error: "Failed to update subscription plan" });
  }
};

/**
 * GET /api/organizations/invoices
 * Returns billing invoices & transactions for the current tenant.
 */
export const getTenantInvoices = async (req, res) => {
  try {
    const tenant =
      (req.tenantId && (await Tenant.findById(req.tenantId).lean())) ||
      (await Tenant.findOne({ ownerUserId: req.session.userId }).lean());

    if (!tenant) {
      return res.status(404).json({ error: "Tenant not found" });
    }

    const [agg] = await BillingTransaction.aggregate([
      { $match: { tenantId: tenant._id } },
      { $sort: { createdAt: -1 } },
      {
        $facet: {
          items: [{ $limit: 50 }],
          summary: [
            {
              $group: {
                _id: null,
                totalPaid: {
                  $sum: { $cond: [{ $eq: ["$status", "PAID"] }, "$amount", 0] },
                },
                pendingTotal: {
                  $sum: { $cond: [{ $eq: ["$status", "PENDING"] }, "$amount", 0] },
                },
                count: { $sum: 1 },
              },
            },
          ],
        },
      },
    ]);

    return res.json({
      items: agg?.items || [],
      tenant: {
        name: tenant.name,
        contactEmail: tenant.contactEmail,
        slug: tenant.slug,
      },
      summary: agg?.summary?.[0] || { totalPaid: 0, pendingTotal: 0, count: 0 },
    });
  } catch (error) {
    console.error("getTenantInvoices error:", error);
    return res.status(500).json({ error: "Failed to load tenant invoices" });
  }
};
