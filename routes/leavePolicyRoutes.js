import { Router } from "express";
import {
  getLeavePolicy,
  saveLeavePolicy,
} from "../controllers/leavePolicyController.js";
import { protect, requirePermission } from "../middleware/auth.js";

const leavePolicyRouter = Router();

leavePolicyRouter.use(protect);
leavePolicyRouter.get("/", requirePermission("SETTINGS", "view"), getLeavePolicy);
leavePolicyRouter.put("/", requirePermission("SETTINGS", "edit"), saveLeavePolicy);

export default leavePolicyRouter;
