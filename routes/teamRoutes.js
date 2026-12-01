import express from "express";
import { protect } from "../middleware/auth.js";
import { UserRole } from "../constants/enums.js";
import {
  getTeamStatus,
  getTeamTree,
  assignManager,
  getTeamDashboard,
} from "../controllers/teamController.js";

const router = express.Router();

router.use(protect);

router.get("/status", getTeamStatus);
router.get("/tree", getTeamTree);
router.get("/dashboard", getTeamDashboard);
router.put(
  "/assign",
  (req, res, next) => {
    if (req.session?.role !== UserRole.ADMIN) {
      return res.status(403).json({ error: "Admin access required" });
    }
    next();
  },
  assignManager,
);

export default router;
