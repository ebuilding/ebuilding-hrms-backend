import mongoose from "mongoose";

const roleSchema = new mongoose.Schema(
  {
    scope: {
      type: String,
      enum: ["PLATFORM", "ORGANIZATION"],
      default: "ORGANIZATION",
      index: true,
    },
    organizationId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Organization",
      default: null,
      index: true,
    },
    name: {
      type: String,
      required: true,
      trim: true,
    },
    description: {
      type: String,
      default: "",
      trim: true,
    },
    isSystem: {
      type: Boolean,
      default: false,
    },
    // Map of moduleKey -> { view: true, create: false, ... }
    permissions: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
  },
  { timestamps: true },
);

roleSchema.index({ scope: 1, organizationId: 1, name: 1 }, { unique: true });

const Role = mongoose.models.Role || mongoose.model("Role", roleSchema);

export default Role;
