export const PLATFORM_MODULES = [
  { key: "PLATFORM_DASHBOARD", label: "Platform Overview", actions: ["view"] },
  { key: "TENANTS", label: "Tenants & Plans", actions: ["view", "create", "update", "delete"] },
  { key: "ORGANIZATIONS", label: "Organizations", actions: ["view", "create", "update"] },
  { key: "USERS", label: "Platform User Directory", actions: ["view", "update"] },
  { key: "BILLING", label: "Transactions & Invoices", actions: ["view", "create", "update"] },
  { key: "INQUIRIES", label: "Demo & Sales Inquiries", actions: ["view", "update"] },
  { key: "PLATFORM_ROLES", label: "Platform Roles & RBAC", actions: ["view", "create", "update", "delete"] },
  { key: "PLATFORM_SETTINGS", label: "Plan Matrix & Settings", actions: ["view", "update"] },
];

export const ORG_MODULES = [
  { key: "DASHBOARD", label: "Dashboard", actions: ["view"] },
  { key: "EMPLOYEES", label: "Employees", actions: ["view", "create", "update", "delete"] },
  { key: "TEAM", label: "Team Hierarchy", actions: ["view", "update"] },
  { key: "ATTENDANCE", label: "Attendance", actions: ["view", "create", "update"] },
  { key: "LEAVE", label: "Leave Management", actions: ["view", "create", "update", "approve"] },
  { key: "REPORTS", label: "Reports & Exports", actions: ["view", "export"] },
  { key: "TASKSHEET", label: "Daily TaskSheet", actions: ["view", "create", "update"] },
  { key: "DOCUMENTS", label: "Documents", actions: ["view", "create", "delete"] },
  { key: "PAYSLIPS", label: "Payslips", actions: ["view", "create", "update"] },
  { key: "HOLIDAYS", label: "Holidays", actions: ["view", "create", "update", "delete"] },
  { key: "DEPARTMENTS", label: "Departments", actions: ["view", "create", "update", "delete"] },
  { key: "ORGANIZATIONS", label: "Organization Settings & Billing", actions: ["view", "create", "update"] },
  { key: "SETTINGS", label: "Workspace Settings", actions: ["view", "update"] },
  { key: "ROLES_RBAC", label: "Roles & Access Control", actions: ["view", "create", "update", "delete"] },
];

export const DEFAULT_EMPLOYEE_PERMISSIONS = {
  DASHBOARD: { view: true },
  ATTENDANCE: { view: true, create: true },
  LEAVE: { view: true, create: true },
  HOLIDAYS: { view: true },
  TASKSHEET: { view: true, create: true, update: true },
  DOCUMENTS: { view: true },
  PAYSLIPS: { view: true },
};
