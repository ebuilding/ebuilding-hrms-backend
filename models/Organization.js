import mongoose from "mongoose";
import { OrganizationStatus } from "../constants/enums.js";

const organizationSchema = new mongoose.Schema(
  {
    tenantId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Tenant",
      required: true,
      index: true,
    },
    name: { type: String, required: true, trim: true },
    slug: { type: String, required: true, lowercase: true, trim: true },
    industry: { type: String, default: "Technology", trim: true },
    timezone: { type: String, default: "Asia/Kolkata" },
    logo: { type: String, default: "" },
    brandColor: { type: String, default: "#811c50" },
    address: { type: String, default: "" },
    website: { type: String, default: "" },
    taskSheetMode: {
      type: String,
      enum: ["STANDARD_EOD", "PUNCH_GATE_MORNING_EOD"],
      default: "STANDARD_EOD",
    },
    taskSheetCategories: {
      type: [String],
      default: [
        "Core Work",
        "Client / Delivery",
        "Operations",
        "Meetings",
        "Support",
        "Other",
      ],
    },
    status: {
      type: String,
      enum: Object.values(OrganizationStatus),
      default: OrganizationStatus.ACTIVE,
      index: true,
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
  },
  { timestamps: true },
);

organizationSchema.index({ tenantId: 1, slug: 1 }, { unique: true });
organizationSchema.index({ tenantId: 1, status: 1, createdAt: -1 });

const Organization =
  mongoose.models.Organization ||
  mongoose.model("Organization", organizationSchema);

export default Organization;
