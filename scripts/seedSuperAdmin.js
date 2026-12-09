import "dotenv/config";
import bcrypt from "bcrypt";
import mongoose from "mongoose";
import User from "../models/User.js";
import { UserRole } from "../constants/enums.js";

const SUPER_ADMIN_EMAIL = process.env.SUPER_ADMIN_EMAIL || "jenishbhilavalaofficial@gmail.com";
const SUPER_ADMIN_PASSWORD = process.env.SUPER_ADMIN_PASSWORD || "HRMS@123";

async function seedSuperAdmin() {
  try {
    if (!process.env.MONGODB_URI) {
      console.error("Missing MONGODB_URI in .env");
      process.exit(1);
    }

    await mongoose.connect(process.env.MONGODB_URI);
    const hashedPassword = await bcrypt.hash(SUPER_ADMIN_PASSWORD, 10);

    const existing = await User.findOne({ email: SUPER_ADMIN_EMAIL });
    if (existing) {
      existing.role = UserRole.SUPER_ADMIN;
      existing.password = hashedPassword;
      existing.isApproved = true;
      await existing.save();
      console.log(`Updated Super Admin user: ${SUPER_ADMIN_EMAIL}`);
    } else {
      await User.create({
        email: SUPER_ADMIN_EMAIL,
        password: hashedPassword,
        role: UserRole.SUPER_ADMIN,
        isApproved: true,
      });
      console.log(`Created Super Admin user: ${SUPER_ADMIN_EMAIL}`);
    }

    console.log("Login credentials:");
    console.log(`  Email:    ${SUPER_ADMIN_EMAIL}`);
    console.log(`  Password: ${SUPER_ADMIN_PASSWORD}`);
    await mongoose.disconnect();
    process.exit(0);
  } catch (err) {
    console.error("seedSuperAdmin error:", err);
    process.exit(1);
  }
}

seedSuperAdmin();
