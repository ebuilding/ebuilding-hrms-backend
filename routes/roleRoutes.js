import express from "express";
import { protect, protectSuperAdmin, requirePermission } from "../middleware/auth.js";
import { UserRole } from "../constants/enums.js";
import {
  getPermissionCatalog,
  getMyPermissions,
  getRoles,
  createRole,
  updateRole,
  deleteRole,
  getMembersWithRoles,
  assignRoleToMember,
} from "../controllers/roleController.js";

const router = express.Router();

router.use(protect);

// Accessible by any authenticated user (Super Admin, Org Admin, Employee)
router.get("/my-permissions", getMyPermissions);
router.get("/catalog", getPermissionCatalog);

const guardRoleAction = (action) => (req, res, next) => {
  if (req.session?.role === UserRole.SUPER_ADMIN) {
    return protectSuperAdmin(req, res, () =>
      requirePermission("PLATFORM_ROLES", action)(req, res, next),
    );
  }
  return requirePermission("ROLES_RBAC", action)(req, res, next);
};

router.get("/", guardRoleAction("list"), getRoles);
router.post("/", guardRoleAction("create"), createRole);
router.put("/assign", guardRoleAction("edit"), assignRoleToMember);
router.get("/members", guardRoleAction("list"), getMembersWithRoles);
router.put("/:id", guardRoleAction("edit"), updateRole);
router.delete("/:id", guardRoleAction("delete"), deleteRole);

export default router;
