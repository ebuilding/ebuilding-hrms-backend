import mongoose from "mongoose";

const configSchema = new mongoose.Schema(
  {
    tenantId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Tenant",
      default: null,
      index: true,
    },
    organizationId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Organization",
      default: null,
      index: true,
    },
    key: { type: String, required: true },
    value: { type: mongoose.Schema.Types.Mixed, required: true },
  },
  { timestamps: true },
);

configSchema.index({ organizationId: 1, key: 1 }, { unique: true });

const Config = mongoose.models.Config || mongoose.model("Config", configSchema);

export default Config;
