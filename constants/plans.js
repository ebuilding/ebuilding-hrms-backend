import { TenantPlan } from "./enums.js";

/**
 * SaaS Plan Tier Definitions & Revenue Pricing (USD/month)
 */
export const SAAS_PLANS = Object.freeze({
  [TenantPlan.FREE]: {
    id: TenantPlan.FREE,
    name: "Starter Free",
    monthlyPrice: 0,
    maxOrganizations: 1,
    maxEmployees: 15,
    features: [
      "1 Organization workspace",
      "Up to 15 active employees",
      "Attendance & leave tracking",
      "Holiday calendar management",
    ],
  },
  [TenantPlan.PRO]: {
    id: TenantPlan.PRO,
    name: "Growth Pro",
    monthlyPrice: 49,
    maxOrganizations: 5,
    maxEmployees: 150,
    features: [
      "Up to 5 organization branches",
      "Up to 150 active employees",
      "Custom Organization Branding & Themes",
      "Custom RBAC Role Matrix",
      "Payslips & Automated Reports",
    ],
  },
  [TenantPlan.ENTERPRISE]: {
    id: TenantPlan.ENTERPRISE,
    name: "Enterprise Scale",
    monthlyPrice: 199,
    maxOrganizations: 50,
    maxEmployees: 5000,
    features: [
      "Up to 50 multi-branch organizations",
      "Up to 5,000 active employees",
      "White-label Organization Branding",
      "Granular RBAC & Team Hierarchies",
      "Priority SLA & Audit Support",
    ],
  },
});
