import { Router } from "express";
import { protect, requirePermission } from "../middleware/auth.js";
import {
  createPayslip,
  getPayslipById,
  getPayslips,
} from "../controllers/payslipController.js";

const payslipRouter = Router();

payslipRouter.post("/", protect, requirePermission("PAYSLIPS", "create"), createPayslip);
payslipRouter.get("/", protect, getPayslips);
payslipRouter.get("/:id", protect, getPayslipById);

export default payslipRouter;
