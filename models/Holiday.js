import mongoose from "mongoose";

const holidaySchema = new mongoose.Schema(
  {
    tenantId: { type: mongoose.Schema.Types.ObjectId, ref: "Tenant", default: null, index: true },
    organizationId: { type: mongoose.Schema.Types.ObjectId, ref: "Organization", default: null, index: true },
    date: { type: Date, required: true },
    name: { type: String, required: true },
    year: { type: Number, required: true },
  },
  { timestamps: true },
);

holidaySchema.index({ organizationId: 1, date: 1, year: 1 }, { unique: true });

const Holiday =
  mongoose.models.Holiday || mongoose.model("Holiday", holidaySchema);

export default Holiday;
