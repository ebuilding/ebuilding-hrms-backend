import { Router } from "express";
import {
  changePassword,
  login,
  refreshToken,
  logout,
  session,
  registerEmployee,
  forgotPassword,
  verifyResetToken,
  resetPassword,
  registerTenant,
} from "../controllers/authController.js";
import { protect } from "../middleware/auth.js";

const authRouter = Router();

authRouter.post("/login", login);
authRouter.post("/refresh-token", refreshToken);
authRouter.post("/logout", logout);
authRouter.post("/register-employee", registerEmployee);
authRouter.post("/register-tenant", registerTenant);
authRouter.get("/session", protect, session);
authRouter.post("/change-password", protect, changePassword);

// Password Reset Flow
authRouter.post("/forgot-password", forgotPassword);
authRouter.get("/verify-reset-token", verifyResetToken);
authRouter.post("/reset-password", resetPassword);

export default authRouter;
