import mongoose from "mongoose";
import { UserRole } from "../constants/enums.js";

const organizationMemberSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    tenantId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Tenant",
      required: true,
      index: true,
    },
    organizationId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Organization",
      required: true,
      index: true,
    },
    role: {
      type: String,
      default: UserRole.EMPLOYEE,
    },
    customRoleId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Role",
      default: null,
    },
    isDefault: {
      type: Boolean,
      default: false,
    },
    status: {
      type: String,
      enum: ["ACTIVE", "INACTIVE"],
      default: "ACTIVE",
      index: true,
    },
  },
  { timestamps: true },
);

organizationMemberSchema.index(
  { userId: 1, organizationId: 1 },
  { unique: true },
);
organizationMemberSchema.index({ organizationId: 1, status: 1, role: 1 });

const OrganizationMember =
  mongoose.models.OrganizationMember ||
  mongoose.model("OrganizationMember", organizationMemberSchema);

export default OrganizationMember;
