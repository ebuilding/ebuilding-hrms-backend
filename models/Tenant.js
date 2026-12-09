import mongoose from "mongoose";
import { TenantPlan, TenantStatus } from "../constants/enums.js";

const tenantSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    slug: { type: String, required: true, unique: true, lowercase: true, trim: true },
    ownerUserId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    status: {
      type: String,
      enum: Object.values(TenantStatus),
      default: TenantStatus.ACTIVE,
      index: true,
    },
    plan: {
      type: String,
      enum: Object.values(TenantPlan),
      default: TenantPlan.FREE,
      index: true,
    },
    maxOrganizations: { type: Number, default: 2, min: 1 },
    maxEmployees: { type: Number, default: 25, min: 1 },
    contactEmail: { type: String, default: "", trim: true },
    notes: { type: String, default: "" },
  },
  { timestamps: true },
);

tenantSchema.index({ status: 1, createdAt: -1 });
tenantSchema.index({ name: "text", slug: "text", contactEmail: "text" });

const Tenant = mongoose.models.Tenant || mongoose.model("Tenant", tenantSchema);

export default Tenant;
