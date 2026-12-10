import mongoose from "mongoose";

const inquirySchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, trim: true, lowercase: true, index: true },
    phone: { type: String, default: "", trim: true },
    companyName: { type: String, default: "", trim: true },
    employeeCount: { type: String, default: "1-50" },
    message: { type: String, required: true, trim: true },
    status: {
      type: String,
      enum: ["NEW", "CONTACTED", "QUALIFIED", "CLOSED"],
      default: "NEW",
      index: true,
    },
    notes: { type: String, default: "" },
    source: { type: String, default: "LANDING_PAGE" },
  },
  { timestamps: true },
);

inquirySchema.index({ status: 1, createdAt: -1 });

const Inquiry =
  mongoose.models.Inquiry || mongoose.model("Inquiry", inquirySchema);

export default Inquiry;
