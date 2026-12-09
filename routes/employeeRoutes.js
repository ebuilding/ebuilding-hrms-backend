import { Router } from "express";
import {
  createEmployee,
  deleteEmployee,
  getEmployees,
  updateEmployee,
  getEmployeeById,
} from "../controllers/employeeController.js";
import { protect, requirePermission } from "../middleware/auth.js";

const employeesRouter = Router();

employeesRouter.get("/", protect, requirePermission("EMPLOYEES", "list"), getEmployees);
employeesRouter.get("/:id", protect, getEmployeeById);
employeesRouter.post("/", protect, requirePermission("EMPLOYEES", "create"), createEmployee);
employeesRouter.put("/:id", protect, requirePermission("EMPLOYEES", "edit"), updateEmployee);
employeesRouter.delete("/:id", protect, requirePermission("EMPLOYEES", "delete"), deleteEmployee);

export default employeesRouter;
