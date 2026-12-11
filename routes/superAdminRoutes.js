import express from "express";
import { protect, protectSuperAdmin, requirePermission } from "../middleware/auth.js";
import {
  getInquiries,
  updateInquiry,
} from "../controllers/inquiryController.js";
import {
  getPlatformDashboard,
  getTenants,
  createTenant,
  updateTenant,
  getTenantDetails,
  getOrganizations,
  getOrganizationByIdAdmin,
  createOrganizationForTenant,
  updateOrganizationByAdmin,
  updateOrganizationStatus,
  getPlatformAdmins,
  createPlatformAdmin,
  resetPlatformAdminPassword,
  getPlatformUsers,
  updatePlatformUserStatus,
  resetAnyUserPassword,
  getBillingTransactions,
  createBillingTransaction,
  updateBillingTransactionStatus,
  getPlanCatalog,
  changeMySuperAdminPassword,
} from "../controllers/superAdminController.js";

const router = express.Router();

router.use(protect, protectSuperAdmin);

router.get("/dashboard", requirePermission("PLATFORM_DASHBOARD", "view"), getPlatformDashboard);
router.get("/tenants", requirePermission("TENANTS", "list"), getTenants);
router.get("/tenants/:id/details", requirePermission("TENANTS", "view"), getTenantDetails);
router.post("/tenants", requirePermission("TENANTS", "create"), createTenant);
router.patch("/tenants/:id", requirePermission("TENANTS", "edit"), updateTenant);
router.get("/organizations", requirePermission("ORGANIZATIONS", "list"), getOrganizations);
router.get("/organizations/:id", requirePermission("ORGANIZATIONS", "view"), getOrganizationByIdAdmin);
router.post("/organizations", requirePermission("ORGANIZATIONS", "create"), createOrganizationForTenant);
router.patch("/organizations/:id", requirePermission("ORGANIZATIONS", "edit"), updateOrganizationByAdmin);
router.patch("/organizations/:id/status", requirePermission("ORGANIZATIONS", "edit"), updateOrganizationStatus);
router.get("/admins", requirePermission("PLATFORM_ROLES", "list"), getPlatformAdmins);
router.post("/admins", requirePermission("PLATFORM_ROLES", "create"), createPlatformAdmin);
router.patch("/admins/:id/password", requirePermission("PLATFORM_ROLES", "edit"), resetPlatformAdminPassword);
router.get("/users", requirePermission("USERS", "list"), getPlatformUsers);
router.patch("/users/:id/status", requirePermission("USERS", "edit"), updatePlatformUserStatus);
router.patch("/users/:id/password", requirePermission("USERS", "edit"), resetAnyUserPassword);
router.get("/billing/transactions", requirePermission("BILLING", "list"), getBillingTransactions);
router.post("/billing/transactions", requirePermission("BILLING", "create"), createBillingTransaction);
router.patch("/billing/transactions/:id", requirePermission("BILLING", "edit"), updateBillingTransactionStatus);
router.get("/plans", requirePermission("PLATFORM_SETTINGS", "view"), getPlanCatalog);
router.patch("/settings/password", changeMySuperAdminPassword);
router.get("/inquiries", requirePermission("INQUIRIES", "view"), getInquiries);
router.patch("/inquiries/:id", requirePermission("INQUIRIES", "update"), updateInquiry);

export default router;
