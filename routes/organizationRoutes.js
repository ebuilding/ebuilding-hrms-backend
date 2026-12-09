import express from "express";
import { protect, protectAdmin } from "../middleware/auth.js";
import {
  getMyOrganizations,
  createOrganization,
  updateOrganization,
  getTenantBillingSummary,
  upgradeTenantPlan,
  getTenantInvoices,
} from "../controllers/organizationController.js";

const router = express.Router();

router.use(protect);

router.get("/my", getMyOrganizations);
router.get("/billing", protectAdmin, getTenantBillingSummary);
router.get("/invoices", protectAdmin, getTenantInvoices);
router.post("/upgrade-plan", protectAdmin, upgradeTenantPlan);
router.post("/", protectAdmin, createOrganization);
router.put("/:id", protectAdmin, updateOrganization);

export default router;
