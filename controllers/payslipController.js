import Employee from "../models/Employee.js";
import Payslip from "../models/Payslip.js";
import { UserRole } from "../constants/enums.js";
import { orgFilter, orgStamp } from "../utils/orgScope.js";
import { getResolvedPermissionsCached } from "../middleware/auth.js";

// Create payslip
// POST /api/payslips
export const createPayslip = async (req, res) => {
  try {
    const { employeeId, month, year, basicSalary, allowances, deductions } =
      req.body;

    if (!employeeId || !month || !year || !basicSalary) {
      return res.status(400).json({ error: "Missing fields" });
    }

    const netSalary =
      Number(basicSalary) + Number(allowances || 0) - Number(deductions || 0);

    const payslip = await Payslip.create({
      employeeId,
      month: Number(month),
      year: Number(year),
      basicSalary: Number(basicSalary),
      allowances: Number(allowances || 0),
      deductions: Number(deductions || 0),
      netSalary,
      ...orgStamp(req),
    });

    return res.json({ success: true, data: payslip });
  } catch (error) {
    return res.status(500).json({ error: "Failed" });
  }
};

// Get payslips
// GET /api/payslips
export const getPayslips = async (req, res) => {
  try {
    const session = req.session;
    const resolved = await getResolvedPermissionsCached(req);
    const isAdmin =
      session.role === UserRole.ADMIN ||
      resolved.permission_source === "full_access" ||
      Boolean(resolved.resolved_permissions?.PAYSLIPS?.create || resolved.resolved_permissions?.PAYSLIPS?.edit);
    if (isAdmin) {
      const payslips = await Payslip.find(orgFilter(req))
        .populate("employeeId")
        .sort({ createdAt: -1 });
      const data = payslips.map((p) => {
        const obj = p.toObject();
        return {
          ...obj,
          id: obj._id.toString(),
          employee: obj.employeeId,
          employeeId: obj.employeeId?._id?.toString(),
        };
      });
      return res.json({ data });
    } else {
      const employee = await Employee.findOne(
        orgFilter(req, { userId: session.userId }),
      );
      if (!employee) return res.status(404).json({ error: "Not found" });
      const payslips = await Payslip.find(
        orgFilter(req, { employeeId: employee._id }),
      ).sort({
        createdAt: -1,
      });
      return res.json({ data: payslips });
    }
  } catch (error) {
    return res.status(500).json({ error: "Failed" });
  }
};

// Get payslip by ID
// GET /api/payslips/:id
export const getPayslipById = async (req, res) => {
  try {
    const payslip = await Payslip.findById(req.params.id)
      .populate("employeeId")
      .lean();

    if (!payslip) return res.status(404).json({ error: "Not found" });

    const result = {
      ...payslip,
      id: payslip._id.toString(),
      employee: payslip.employeeId,
    };
    return res.json(result);
  } catch (error) {
    return res.status(500).json({ error: "Failed" });
  }
};
