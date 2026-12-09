import { Router } from "express";
import { protect, requirePermission } from "../middleware/auth.js";
import {
  getDepartments,
  getPublicDepartments,
  createDepartment,
  updateDepartment,
  deleteDepartment,
} from "../controllers/departmentController.js";

const departmentRouter = Router();

departmentRouter.get("/public", getPublicDepartments);
departmentRouter.get("/", protect, getDepartments);
departmentRouter.post("/", protect, requirePermission("DEPARTMENTS", "create"), createDepartment);
departmentRouter.put("/:id", protect, requirePermission("DEPARTMENTS", "edit"), updateDepartment);
departmentRouter.delete("/:id", protect, requirePermission("DEPARTMENTS", "delete"), deleteDepartment);

export default departmentRouter;
