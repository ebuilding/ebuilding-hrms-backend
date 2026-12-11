import bcrypt from "bcrypt";
import mongoose from "mongoose";
import Tenant from "../models/Tenant.js";
import Organization from "../models/Organization.js";
import User from "../models/User.js";
import Employee from "../models/Employee.js";
import OrganizationMember from "../models/OrganizationMember.js";
import Department from "../models/Department.js";
import BillingTransaction from "../models/BillingTransaction.js";
import { SAAS_PLANS } from "../constants/plans.js";
import {
  UserRole,
  TenantPlan,
  TenantStatus,
  OrganizationStatus,
  EmploymentStatus,
} from "../constants/enums.js";

function toSlug(str) {
  return String(str || "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "");
}

/**
 * GET /api/super-admin/dashboard
 * Single-pass MongoDB aggregation dashboard stats for 100k+ user scale.
 */
export const getPlatformDashboard = async (req, res) => {
  try {
    const [tenantAgg, orgAgg, empCount, userCount] = await Promise.all([
      Tenant.aggregate([
        {
          $facet: {
            totals: [
              {
                $group: {
                  _id: null,
                  total: { $sum: 1 },
                  active: {
                    $sum: { $cond: [{ $eq: ["$status", TenantStatus.ACTIVE] }, 1, 0] },
                  },
                  suspended: {
                    $sum: { $cond: [{ $eq: ["$status", TenantStatus.SUSPENDED] }, 1, 0] },
                  },
                },
              },
            ],
            planDistribution: [
              { $group: { _id: "$plan", value: { $sum: 1 } } },
              {
                $addFields: {
                  unitPrice: {
                    $switch: {
                      branches: [
                        { case: { $eq: ["$_id", TenantPlan.PRO] }, then: 49 },
                        { case: { $eq: ["$_id", TenantPlan.ENTERPRISE] }, then: 199 },
                      ],
                      default: 0,
                    },
                  },
                },
              },
              {
                $project: {
                  _id: 0,
                  name: "$_id",
                  value: 1,
                  revenue: { $multiply: ["$value", "$unitPrice"] },
                },
              },
            ],
            revenueTotals: [
              {
                $match: { status: TenantStatus.ACTIVE },
              },
              {
                $group: {
                  _id: null,
                  mrr: {
                    $sum: {
                      $switch: {
                        branches: [
                          { case: { $eq: ["$plan", TenantPlan.PRO] }, then: 49 },
                          { case: { $eq: ["$plan", TenantPlan.ENTERPRISE] }, then: 199 },
                        ],
                        default: 0,
                      },
                    },
                  },
                  paidTenants: {
                    $sum: {
                      $cond: [{ $in: ["$plan", [TenantPlan.PRO, TenantPlan.ENTERPRISE]] }, 1, 0],
                    },
                  },
                },
              },
            ],
            recentTenants: [
              { $sort: { createdAt: -1 } },
              { $limit: 5 },
              {
                $lookup: {
                  from: "organizations",
                  localField: "_id",
                  foreignField: "tenantId",
                  pipeline: [{ $count: "count" }],
                  as: "orgMeta",
                },
              },
              {
                $project: {
                  _id: 1,
                  name: 1,
                  slug: 1,
                  plan: 1,
                  status: 1,
                  createdAt: 1,
                  organizationCount: {
                    $ifNull: [{ $arrayElemAt: ["$orgMeta.count", 0] }, 0],
                  },
                },
              },
            ],
          },
        },
      ]),
      Organization.aggregate([
        {
          $group: {
            _id: null,
            total: { $sum: 1 },
            active: {
              $sum: { $cond: [{ $eq: ["$status", OrganizationStatus.ACTIVE] }, 1, 0] },
            },
          },
        },
      ]),
      Employee.countDocuments({
        isDeleted: { $ne: true },
        employmentStatus: { $ne: EmploymentStatus.INACTIVE },
      }),
      User.countDocuments({}),
    ]);

    const tFacet = tenantAgg[0] || {};
    const tTotals = tFacet.totals?.[0] || { total: 0, active: 0, suspended: 0 };
    const rTotals = tFacet.revenueTotals?.[0] || { mrr: 0, paidTenants: 0 };
    const oTotals = orgAgg[0] || { total: 0, active: 0 };

    return res.json({
      stats: {
        totalTenants: tTotals.total,
        activeTenants: tTotals.active,
        suspendedTenants: tTotals.suspended,
        paidTenants: rTotals.paidTenants,
        mrr: rTotals.mrr,
        arr: rTotals.mrr * 12,
        totalOrganizations: oTotals.total,
        activeOrganizations: oTotals.active,
        totalEmployees: empCount,
        totalUsers: userCount,
      },
      planDistribution: tFacet.planDistribution || [],
      recentTenants: tFacet.recentTenants || [],
    });
  } catch (error) {
    console.error("getPlatformDashboard error:", error);
    return res.status(500).json({ error: "Failed to load platform dashboard" });
  }
};

/**
 * GET /api/super-admin/tenants?page=1&limit=10&search=&status=&plan=
 */
export const getTenants = async (req, res) => {
  try {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 10));
    const skip = (page - 1) * limit;

    const match = {};
    if (req.query.status && req.query.status !== "ALL") {
      match.status = req.query.status;
    }
    if (req.query.plan && req.query.plan !== "ALL") {
      match.plan = req.query.plan;
    }
    if (req.query.search?.trim()) {
      const rx = new RegExp(req.query.search.trim(), "i");
      match.$or = [{ name: rx }, { slug: rx }, { contactEmail: rx }];
    }

    const [agg] = await Tenant.aggregate([
      { $match: match },
      { $sort: { createdAt: -1 } },
      {
        $facet: {
          meta: [{ $count: "total" }],
          items: [
            { $skip: skip },
            { $limit: limit },
            {
              $lookup: {
                from: "users",
                localField: "ownerUserId",
                foreignField: "_id",
                pipeline: [{ $project: { email: 1 } }],
                as: "owner",
              },
            },
            {
              $lookup: {
                from: "organizations",
                localField: "_id",
                foreignField: "tenantId",
                pipeline: [{ $count: "count" }],
                as: "orgMeta",
              },
            },
            {
              $project: {
                name: 1,
                slug: 1,
                status: 1,
                plan: 1,
                maxOrganizations: 1,
                maxEmployees: 1,
                contactEmail: 1,
                createdAt: 1,
                ownerEmail: { $ifNull: [{ $arrayElemAt: ["$owner.email", 0] }, "$contactEmail"] },
                organizationCount: {
                  $ifNull: [{ $arrayElemAt: ["$orgMeta.count", 0] }, 0],
                },
              },
            },
          ],
        },
      },
    ]);

    const total = agg?.meta?.[0]?.total || 0;
    return res.json({
      items: agg?.items || [],
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit) || 1,
      },
    });
  } catch (error) {
    console.error("getTenants error:", error);
    return res.status(500).json({ error: "Failed to fetch tenants" });
  }
};

/**
 * POST /api/super-admin/tenants
 * Creates a Tenant, Owner User account, and initial Organization.
 */
export const createTenant = async (req, res) => {
  try {
    const {
      name,
      ownerEmail,
      ownerPassword,
      plan = TenantPlan.FREE,
      maxOrganizations = 2,
      maxEmployees = 25,
      organizationName,
      industry = "Technology",
    } = req.body;

    if (!name?.trim() || !ownerEmail?.trim() || !ownerPassword?.trim()) {
      return res.status(400).json({
        error: "Tenant name, owner email, and password are required",
      });
    }

    const emailNorm = ownerEmail.trim().toLowerCase();
    const existingUser = await User.findOne({ email: emailNorm }).lean();
    if (existingUser) {
      return res.status(400).json({ error: "Owner email already exists" });
    }

    const baseSlug = toSlug(name) || "tenant";
    const slugExists = await Tenant.exists({ slug: baseSlug });
    const slug = slugExists ? `${baseSlug}-${Date.now().toString().slice(-4)}` : baseSlug;

    const hashedPassword = await bcrypt.hash(ownerPassword, 10);
    const ownerUser = await User.create({
      email: emailNorm,
      password: hashedPassword,
      role: UserRole.TENANT_OWNER,
      isApproved: true,
    });

    const tenant = await Tenant.create({
      name: name.trim(),
      slug,
      ownerUserId: ownerUser._id,
      plan,
      maxOrganizations: Number(maxOrganizations) || 2,
      maxEmployees: Number(maxEmployees) || 25,
      contactEmail: emailNorm,
      status: TenantStatus.ACTIVE,
    });

    const initialOrgName = (organizationName || name).trim();
    const orgSlug = toSlug(initialOrgName) || "main";
    const org = await Organization.create({
      tenantId: tenant._id,
      name: initialOrgName,
      slug: orgSlug,
      industry,
      status: OrganizationStatus.ACTIVE,
      createdBy: req.session.userId,
    });

    return res.status(201).json({
      success: true,
      message: "Tenant and initial organization created successfully",
      data: { tenant, organization: org },
    });
  } catch (error) {
    console.error("createTenant error:", error);
    return res.status(500).json({ error: error.message || "Failed to create tenant" });
  }
};

/**
 * PATCH /api/super-admin/tenants/:id
 */
export const updateTenant = async (req, res) => {
  try {
    const { id } = req.params;
    const { status, plan, maxOrganizations, maxEmployees, name } = req.body;

    const updates = {};
    if (name?.trim()) updates.name = name.trim();
    if (status && Object.values(TenantStatus).includes(status)) updates.status = status;
    if (plan && Object.values(TenantPlan).includes(plan)) updates.plan = plan;
    if (maxOrganizations !== undefined) updates.maxOrganizations = Number(maxOrganizations);
    if (maxEmployees !== undefined) updates.maxEmployees = Number(maxEmployees);

    const tenant = await Tenant.findByIdAndUpdate(
      id,
      { $set: updates },
      { new: true },
    ).lean();

    if (!tenant) {
      return res.status(404).json({ error: "Tenant not found" });
    }

    return res.json({
      success: true,
      message: "Tenant updated successfully",
      data: tenant,
    });
  } catch (error) {
    console.error("updateTenant error:", error);
    return res.status(500).json({ error: "Failed to update tenant" });
  }
};

/**
 * GET /api/super-admin/organizations?page=1&limit=10&search=&tenantId=&status=
 */
export const getOrganizations = async (req, res) => {
  try {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 10));
    const skip = (page - 1) * limit;

    const match = {};
    if (req.query.status && req.query.status !== "ALL") {
      match.status = req.query.status;
    }
    if (req.query.tenantId && mongoose.Types.ObjectId.isValid(req.query.tenantId)) {
      match.tenantId = new mongoose.Types.ObjectId(req.query.tenantId);
    }
    if (req.query.search?.trim()) {
      const rx = new RegExp(req.query.search.trim(), "i");
      match.$or = [{ name: rx }, { slug: rx }, { industry: rx }];
    }

    const [agg] = await Organization.aggregate([
      { $match: match },
      { $sort: { createdAt: -1 } },
      {
        $facet: {
          meta: [{ $count: "total" }],
          items: [
            { $skip: skip },
            { $limit: limit },
            {
              $lookup: {
                from: "tenants",
                localField: "tenantId",
                foreignField: "_id",
                pipeline: [{ $project: { name: 1, slug: 1, plan: 1 } }],
                as: "tenant",
              },
            },
            {
              $project: {
                name: 1,
                slug: 1,
                industry: 1,
                timezone: 1,
                brandColor: 1,
                address: 1,
                website: 1,
                taskSheetMode: { $ifNull: ["$taskSheetMode", "STANDARD_EOD"] },
                status: 1,
                createdAt: 1,
                tenantId: 1,
                tenantName: { $ifNull: [{ $arrayElemAt: ["$tenant.name", 0] }, "—"] },
                tenantPlan: { $ifNull: [{ $arrayElemAt: ["$tenant.plan", 0] }, "FREE"] },
              },
            },
          ],
        },
      },
    ]);

    const total = agg?.meta?.[0]?.total || 0;
    return res.json({
      items: agg?.items || [],
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit) || 1,
      },
    });
  } catch (error) {
    console.error("getOrganizations error:", error);
    return res.status(500).json({ error: "Failed to fetch organizations" });
  }
};

/**
 * PATCH /api/super-admin/organizations/:id/status
 */
export const updateOrganizationStatus = async (req, res) => {
  try {
    const { id } = req.params;
    const { status } = req.body;
    if (!Object.values(OrganizationStatus).includes(status)) {
      return res.status(400).json({ error: "Invalid organization status" });
    }
    const org = await Organization.findByIdAndUpdate(
      id,
      { $set: { status } },
      { new: true },
    ).lean();

    if (!org) {
      return res.status(404).json({ error: "Organization not found" });
    }
    return res.json({ success: true, data: org });
  } catch (error) {
    console.error("updateOrganizationStatus error:", error);
    return res.status(500).json({ error: "Failed to update organization status" });
  }
};

/**
 * GET /api/super-admin/tenants/:id/details
 * Aggregation returning Tenant, Owner info, Organizations & member/employee counts.
 */
export const getTenantDetails = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ error: "Invalid tenant ID" });
    }
    const tenantId = new mongoose.Types.ObjectId(id);

    const [result] = await Tenant.aggregate([
      { $match: { _id: tenantId } },
      {
        $lookup: {
          from: "users",
          localField: "ownerUserId",
          foreignField: "_id",
          pipeline: [{ $project: { email: 1, role: 1, createdAt: 1 } }],
          as: "owner",
        },
      },
      {
        $lookup: {
          from: "organizations",
          localField: "_id",
          foreignField: "tenantId",
          pipeline: [
            { $sort: { createdAt: -1 } },
            {
              $lookup: {
                from: "employees",
                localField: "_id",
                foreignField: "organizationId",
                pipeline: [
                  {
                    $match: {
                      isDeleted: { $ne: true },
                      employmentStatus: { $ne: EmploymentStatus.INACTIVE },
                    },
                  },
                  { $count: "count" },
                ],
                as: "empMeta",
              },
            },
            {
              $lookup: {
                from: "organizationmembers",
                localField: "_id",
                foreignField: "organizationId",
                pipeline: [{ $count: "count" }],
                as: "memMeta",
              },
            },
            {
              $project: {
                name: 1,
                slug: 1,
                industry: 1,
                timezone: 1,
                brandColor: 1,
                status: 1,
                createdAt: 1,
                employeeCount: { $ifNull: [{ $arrayElemAt: ["$empMeta.count", 0] }, 0] },
                memberCount: { $ifNull: [{ $arrayElemAt: ["$memMeta.count", 0] }, 0] },
              },
            },
          ],
          as: "organizations",
        },
      },
      {
        $project: {
          name: 1,
          slug: 1,
          status: 1,
          plan: 1,
          maxOrganizations: 1,
          maxEmployees: 1,
          contactEmail: 1,
          createdAt: 1,
          ownerEmail: { $ifNull: [{ $arrayElemAt: ["$owner.email", 0] }, "$contactEmail"] },
          organizations: 1,
        },
      },
    ]);

    if (!result) {
      return res.status(404).json({ error: "Tenant not found" });
    }

    return res.json({ data: result });
  } catch (error) {
    console.error("getTenantDetails error:", error);
    return res.status(500).json({ error: "Failed to fetch tenant details" });
  }
};

/**
 * POST /api/super-admin/organizations
 * Creates an Organization under a specific Tenant (Super Admin bypasses or respects tenant).
 */
export const createOrganizationForTenant = async (req, res) => {
  try {
    const {
      tenantId,
      name,
      industry = "Technology",
      timezone = "Asia/Kolkata",
      brandColor = "#811c50",
      address = "",
      website = "",
    } = req.body;

    if (!tenantId || !mongoose.Types.ObjectId.isValid(tenantId) || !name?.trim()) {
      return res.status(400).json({ error: "Valid tenantId and organization name are required" });
    }

    const tenant = await Tenant.findById(tenantId).lean();
    if (!tenant) {
      return res.status(404).json({ error: "Tenant not found" });
    }

    const baseSlug = toSlug(name) || "org";
    const slugExists = await Organization.exists({ tenantId: tenant._id, slug: baseSlug });
    const slug = slugExists ? `${baseSlug}-${Date.now().toString().slice(-4)}` : baseSlug;

    const org = await Organization.create({
      tenantId: tenant._id,
      name: name.trim(),
      slug,
      industry: industry?.trim() || "Technology",
      timezone: timezone?.trim() || "Asia/Kolkata",
      brandColor: brandColor?.trim() || "#811c50",
      address: address?.trim() || "",
      website: website?.trim() || "",
      status: OrganizationStatus.ACTIVE,
      createdBy: req.session.userId,
    });

    await Promise.all([
      tenant.ownerUserId
        ? OrganizationMember.create({
            userId: tenant.ownerUserId,
            tenantId: tenant._id,
            organizationId: org._id,
            role: UserRole.ADMIN,
            isDefault: false,
            status: "ACTIVE",
          })
        : Promise.resolve(),
      Department.create({
        tenantId: tenant._id,
        organizationId: org._id,
        name: "General",
        description: "Default Department",
      }),
    ]);

    return res.status(201).json({ success: true, data: org });
  } catch (error) {
    console.error("createOrganizationForTenant error:", error);
    return res.status(500).json({ error: "Failed to create organization" });
  }
};

/**
 * GET /api/super-admin/organizations/:id
 */
export const getOrganizationByIdAdmin = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ error: "Invalid organization ID" });
    }
    const org = await Organization.findById(id).populate("tenantId", "name plan slug").lean();
    if (!org) {
      return res.status(404).json({ error: "Organization not found" });
    }
    return res.json({ data: org });
  } catch (error) {
    console.error("getOrganizationByIdAdmin error:", error);
    return res.status(500).json({ error: "Failed to fetch organization" });
  }
};

/**
 * PATCH /api/super-admin/organizations/:id
 */
export const updateOrganizationByAdmin = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ error: "Invalid organization ID" });
    }
    const { name, industry, timezone, brandColor, address, website, status, taskSheetMode } = req.body;
    const updates = {};
    if (name?.trim()) updates.name = name.trim();
    if (industry !== undefined) updates.industry = industry.trim();
    if (timezone !== undefined) updates.timezone = timezone.trim();
    if (brandColor !== undefined) updates.brandColor = brandColor.trim();
    if (address !== undefined) updates.address = address.trim();
    if (website !== undefined) updates.website = website.trim();
    if (["STANDARD_EOD", "PUNCH_GATE_MORNING_EOD"].includes(taskSheetMode)) {
      updates.taskSheetMode = taskSheetMode;
    }
    if (status && Object.values(OrganizationStatus).includes(status)) {
      updates.status = status;
    }

    const org = await Organization.findByIdAndUpdate(
      id,
      { $set: updates },
      { new: true },
    ).lean();

    if (!org) {
      return res.status(404).json({ error: "Organization not found" });
    }
    return res.json({ success: true, data: org });
  } catch (error) {
    console.error("updateOrganizationByAdmin error:", error);
    return res.status(500).json({ error: "Failed to update organization" });
  }
};

/**
 * GET /api/super-admin/admins
 */
export const getPlatformAdmins = async (req, res) => {
  try {
    const admins = await User.aggregate([
      { $match: { role: UserRole.SUPER_ADMIN } },
      { $sort: { createdAt: -1 } },
      {
        $lookup: {
          from: "roles",
          localField: "customRoleId",
          foreignField: "_id",
          pipeline: [{ $project: { name: 1 } }],
          as: "roleDoc",
        },
      },
      {
        $project: {
          email: 1,
          role: 1,
          isApproved: 1,
          customRoleId: 1,
          createdAt: 1,
          customRoleName: {
            $ifNull: [{ $arrayElemAt: ["$roleDoc.name", 0] }, "Full Super Admin"],
          },
        },
      },
    ]);
    return res.json({ items: admins });
  } catch (error) {
    console.error("getPlatformAdmins error:", error);
    return res.status(500).json({ error: "Failed to fetch platform admins" });
  }
};

/**
 * POST /api/super-admin/admins
 */
export const createPlatformAdmin = async (req, res) => {
  try {
    const { email, password, customRoleId } = req.body;
    if (!email?.trim() || !password || password.length < 6) {
      return res.status(400).json({ error: "Valid email and password (min 6 chars) are required" });
    }
    const emailNorm = email.trim().toLowerCase();
    const exists = await User.exists({ email: emailNorm });
    if (exists) {
      return res.status(400).json({ error: "Email already exists" });
    }
    const hashedPassword = await bcrypt.hash(password, 10);
    const adminUser = await User.create({
      email: emailNorm,
      password: hashedPassword,
      role: UserRole.SUPER_ADMIN,
      isApproved: true,
      customRoleId: customRoleId || null,
    });

    return res.status(201).json({
      success: true,
      data: {
        _id: adminUser._id,
        email: adminUser.email,
        role: adminUser.role,
        customRoleId: adminUser.customRoleId,
      },
    });
  } catch (error) {
    console.error("createPlatformAdmin error:", error);
    return res.status(500).json({ error: "Failed to create platform admin" });
  }
};

/**
 * PATCH /api/super-admin/admins/:id/password
 */
export const resetPlatformAdminPassword = async (req, res) => {
  try {
    const { id } = req.params;
    const { password } = req.body;
    if (!password || password.length < 6) {
      return res.status(400).json({ error: "Password must be at least 6 characters" });
    }
    const hashedPassword = await bcrypt.hash(password, 10);
    const updated = await User.findOneAndUpdate(
      { _id: id, role: UserRole.SUPER_ADMIN },
      { $set: { password: hashedPassword } },
      { new: true },
    ).select("email role");

    if (!updated) {
      return res.status(404).json({ error: "Platform admin not found" });
    }
    return res.json({ success: true, message: "Password updated successfully" });
  } catch (error) {
    console.error("resetPlatformAdminPassword error:", error);
    return res.status(500).json({ error: "Failed to reset password" });
  }
};

/**
 * GET /api/super-admin/users?page=1&limit=15&search=&role=&organizationId=&tenantId=
 * Cross-organization platform user directory powered by MongoDB aggregation.
 */
export const getPlatformUsers = async (req, res) => {
  try {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 15));
    const skip = (page - 1) * limit;

    const userMatch = {};
    if (req.query.role && req.query.role !== "ALL") {
      userMatch.role = req.query.role;
    }
    if (req.query.search?.trim()) {
      const rx = new RegExp(req.query.search.trim(), "i");
      userMatch.email = rx;
    }

    const orgFilterId =
      req.query.organizationId && mongoose.Types.ObjectId.isValid(req.query.organizationId)
        ? new mongoose.Types.ObjectId(req.query.organizationId)
        : null;
    const tenantFilterId =
      req.query.tenantId && mongoose.Types.ObjectId.isValid(req.query.tenantId)
        ? new mongoose.Types.ObjectId(req.query.tenantId)
        : null;

    const pipeline = [
      { $match: userMatch },
      { $sort: { createdAt: -1 } },
      {
        $lookup: {
          from: "organizationmembers",
          localField: "_id",
          foreignField: "userId",
          as: "memberships",
        },
      },
      {
        $lookup: {
          from: "organizations",
          localField: "memberships.organizationId",
          foreignField: "_id",
          pipeline: [{ $project: { name: 1, slug: 1, brandColor: 1, tenantId: 1 } }],
          as: "orgs",
        },
      },
      {
        $lookup: {
          from: "tenants",
          localField: "memberships.tenantId",
          foreignField: "_id",
          pipeline: [{ $project: { name: 1, plan: 1 } }],
          as: "tenants",
        },
      },
      {
        $lookup: {
          from: "employees",
          localField: "_id",
          foreignField: "userId",
          pipeline: [{ $project: { firstName: 1, lastName: 1, position: 1, profile_img: 1 } }, { $limit: 1 }],
          as: "emp",
        },
      },
    ];

    if (orgFilterId) {
      pipeline.push({ $match: { "memberships.organizationId": orgFilterId } });
    }
    if (tenantFilterId) {
      pipeline.push({ $match: { "memberships.tenantId": tenantFilterId } });
    }

    pipeline.push({
      $facet: {
        meta: [{ $count: "total" }],
        items: [
          { $skip: skip },
          { $limit: limit },
          {
            $project: {
              email: 1,
              role: 1,
              isApproved: 1,
              createdAt: 1,
              fullName: {
                $trim: {
                  input: {
                    $concat: [
                      { $ifNull: [{ $arrayElemAt: ["$emp.firstName", 0] }, ""] },
                      " ",
                      { $ifNull: [{ $arrayElemAt: ["$emp.lastName", 0] }, ""] },
                    ],
                  },
                },
              },
              position: { $ifNull: [{ $arrayElemAt: ["$emp.position", 0] }, "Account User"] },
              profile_img: { $ifNull: [{ $arrayElemAt: ["$emp.profile_img", 0] }, ""] },
              organizations: {
                $map: {
                  input: "$orgs",
                  as: "o",
                  in: { _id: "$$o._id", name: "$$o.name", brandColor: "$$o.brandColor" },
                },
              },
              tenantName: { $ifNull: [{ $arrayElemAt: ["$tenants.name", 0] }, "Platform"] },
              tenantPlan: { $ifNull: [{ $arrayElemAt: ["$tenants.plan", 0] }, "—"] },
            },
          },
        ],
      },
    });

    const [agg] = await User.aggregate(pipeline);
    const total = agg?.meta?.[0]?.total || 0;

    return res.json({
      items: agg?.items || [],
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit) || 1,
      },
    });
  } catch (error) {
    console.error("getPlatformUsers error:", error);
    return res.status(500).json({ error: "Failed to fetch platform users" });
  }
};

/**
 * PATCH /api/super-admin/users/:id/status
 */
export const updatePlatformUserStatus = async (req, res) => {
  try {
    const { id } = req.params;
    const { isApproved } = req.body;
    const updated = await User.findByIdAndUpdate(
      id,
      { $set: { isApproved: Boolean(isApproved) } },
      { new: true },
    ).select("email role isApproved");
    if (!updated) return res.status(404).json({ error: "User not found" });
    return res.json({ success: true, data: updated });
  } catch (error) {
    return res.status(500).json({ error: "Failed to update user status" });
  }
};

/**
 * PATCH /api/super-admin/users/:id/password
 */
export const resetAnyUserPassword = async (req, res) => {
  try {
    const { id } = req.params;
    const { password } = req.body;
    if (!password || password.length < 6) {
      return res.status(400).json({ error: "Password must be at least 6 characters" });
    }
    const hashedPassword = await bcrypt.hash(password, 10);
    const updated = await User.findByIdAndUpdate(
      id,
      { $set: { password: hashedPassword } },
      { new: true },
    ).select("email role");
    if (!updated) return res.status(404).json({ error: "User not found" });
    return res.json({ success: true, message: "Password updated" });
  } catch (error) {
    return res.status(500).json({ error: "Failed to reset password" });
  }
};

/**
 * GET /api/super-admin/billing/transactions?page=1&limit=12&status=&search=&tenantId=
 */
export const getBillingTransactions = async (req, res) => {
  try {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 12));
    const skip = (page - 1) * limit;

    const match = {};
    if (req.query.status && req.query.status !== "ALL") {
      match.status = req.query.status;
    }
    if (req.query.tenantId && mongoose.Types.ObjectId.isValid(req.query.tenantId)) {
      match.tenantId = new mongoose.Types.ObjectId(req.query.tenantId);
    }
    if (req.query.search?.trim()) {
      const rx = new RegExp(req.query.search.trim(), "i");
      match.$or = [{ invoiceNumber: rx }, { description: rx }];
    }

    const [agg, summaryAgg] = await Promise.all([
      BillingTransaction.aggregate([
        { $match: match },
        { $sort: { createdAt: -1 } },
        {
          $facet: {
            meta: [{ $count: "total" }],
            items: [
              { $skip: skip },
              { $limit: limit },
              {
                $lookup: {
                  from: "tenants",
                  localField: "tenantId",
                  foreignField: "_id",
                  pipeline: [{ $project: { name: 1, contactEmail: 1, slug: 1, ownerUserId: 1 } }],
                  as: "tenant",
                },
              },
              {
                $lookup: {
                  from: "organizations",
                  localField: "tenantId",
                  foreignField: "tenantId",
                  pipeline: [{ $project: { name: 1, address: 1 } }, { $limit: 1 }],
                  as: "primaryOrg",
                },
              },
              {
                $project: {
                  invoiceNumber: 1,
                  tenantId: 1,
                  tenantName: { $ifNull: [{ $arrayElemAt: ["$tenant.name", 0] }, "Unknown"] },
                  tenantEmail: { $ifNull: [{ $arrayElemAt: ["$tenant.contactEmail", 0] }, ""] },
                  tenantAddress: { $ifNull: [{ $arrayElemAt: ["$primaryOrg.address", 0] }, ""] },
                  plan: 1,
                  amount: 1,
                  currency: 1,
                  status: 1,
                  paymentMethod: 1,
                  billingPeriodStart: 1,
                  billingPeriodEnd: 1,
                  paidAt: 1,
                  description: 1,
                  createdAt: 1,
                },
              },
            ],
          },
        },
      ]),
      BillingTransaction.aggregate([
        {
          $group: {
            _id: null,
            paidTotal: {
              $sum: { $cond: [{ $eq: ["$status", "PAID"] }, "$amount", 0] },
            },
            pendingTotal: {
              $sum: { $cond: [{ $eq: ["$status", "PENDING"] }, "$amount", 0] },
            },
            refundedTotal: {
              $sum: { $cond: [{ $eq: ["$status", "REFUNDED"] }, "$amount", 0] },
            },
            paidCount: {
              $sum: { $cond: [{ $eq: ["$status", "PAID"] }, 1, 0] },
            },
          },
        },
      ]),
    ]);

    const total = agg?.[0]?.meta?.[0]?.total || 0;
    const summary = summaryAgg?.[0] || {
      paidTotal: 0,
      pendingTotal: 0,
      refundedTotal: 0,
      paidCount: 0,
    };

    return res.json({
      items: agg?.[0]?.items || [],
      summary,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit) || 1,
      },
    });
  } catch (error) {
    console.error("getBillingTransactions error:", error);
    return res.status(500).json({ error: "Failed to fetch billing transactions" });
  }
};

/**
 * POST /api/super-admin/billing/transactions
 */
export const createBillingTransaction = async (req, res) => {
  try {
    const {
      tenantId,
      plan,
      amount,
      status = "PAID",
      paymentMethod = "MANUAL",
      description = "",
    } = req.body;

    if (!tenantId || !mongoose.Types.ObjectId.isValid(tenantId)) {
      return res.status(400).json({ error: "Valid tenant is required" });
    }
    const tenant = await Tenant.findById(tenantId).lean();
    if (!tenant) return res.status(404).json({ error: "Tenant not found" });

    const now = new Date();
    const periodEnd = new Date(now);
    periodEnd.setMonth(periodEnd.getMonth() + 1);
    const invoiceNumber = `INV-${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, "0")}-${Date.now().toString().slice(-5)}`;

    const selectedPlan = plan || tenant.plan || TenantPlan.PRO;
    const computedAmount =
      amount !== undefined && amount !== ""
        ? Number(amount)
        : SAAS_PLANS[selectedPlan]?.monthlyPrice ?? 0;

    const tx = await BillingTransaction.create({
      tenantId: tenant._id,
      invoiceNumber,
      plan: selectedPlan,
      amount: computedAmount,
      currency: "USD",
      status,
      paymentMethod,
      billingPeriodStart: now,
      billingPeriodEnd: periodEnd,
      paidAt: status === "PAID" ? now : null,
      description: description || `${SAAS_PLANS[selectedPlan]?.name || selectedPlan} Subscription Invoice`,
      createdBy: req.session.userId,
    });

    return res.status(201).json({ success: true, data: tx });
  } catch (error) {
    console.error("createBillingTransaction error:", error);
    return res.status(500).json({ error: "Failed to record invoice" });
  }
};

/**
 * PATCH /api/super-admin/billing/transactions/:id
 */
export const updateBillingTransactionStatus = async (req, res) => {
  try {
    const { id } = req.params;
    const { status } = req.body;
    if (!["PAID", "PENDING", "FAILED", "REFUNDED"].includes(status)) {
      return res.status(400).json({ error: "Invalid transaction status" });
    }

    const existing = await BillingTransaction.findById(id).lean();
    if (!existing) return res.status(404).json({ error: "Invoice not found" });

    if (existing.status === "PAID" || existing.status === "REFUNDED") {
      return res.status(400).json({
        error: `Finalized (${existing.status}) invoices cannot have their status modified.`,
      });
    }

    const tx = await BillingTransaction.findByIdAndUpdate(
      id,
      {
        $set: {
          status,
          paidAt: status === "PAID" ? new Date() : null,
        },
      },
      { new: true },
    ).lean();
    return res.json({ success: true, data: tx });
  } catch (error) {
    return res.status(500).json({ error: "Failed to update invoice status" });
  }
};

/**
 * GET /api/super-admin/plans
 */
export const getPlanCatalog = async (_req, res) => {
  try {
    const counts = await Tenant.aggregate([
      { $group: { _id: "$plan", tenants: { $sum: 1 } } },
    ]);
    const countMap = Object.fromEntries(counts.map((c) => [c._id, c.tenants]));
    const plans = Object.values(SAAS_PLANS).map((p) => ({
      ...p,
      activeTenantsCount: countMap[p.id] || 0,
    }));
    return res.json({ plans });
  } catch (error) {
    return res.status(500).json({ error: "Failed to load plan catalog" });
  }
};

/**
 * PATCH /api/super-admin/settings/password
 */
export const changeMySuperAdminPassword = async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body;
    if (!currentPassword || !newPassword || newPassword.length < 6) {
      return res.status(400).json({
        error: "Current password and new password (min 6 chars) are required",
      });
    }
    const user = await User.findById(req.session.userId);
    if (!user) return res.status(404).json({ error: "Account not found" });

    const match = await bcrypt.compare(currentPassword, user.password);
    if (!match) {
      return res.status(401).json({ error: "Current password is incorrect" });
    }
    user.password = await bcrypt.hash(newPassword, 10);
    await user.save();
    return res.json({ success: true, message: "Password updated successfully" });
  } catch (error) {
    return res.status(500).json({ error: "Failed to update password" });
  }
};
