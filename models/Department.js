import mongoose from "mongoose";

const departmentSchema = new mongoose.Schema(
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
    name: { type: String, required: true },
    description: { type: String },
    employeeCount: { type: Number, default: 0 },
  },
  { timestamps: true },
);

departmentSchema.index({ organizationId: 1, name: 1 }, { unique: true });

const Department =
  mongoose.models.Department || mongoose.model("Department", departmentSchema);

export default Department;
