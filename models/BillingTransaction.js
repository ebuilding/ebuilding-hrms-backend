import mongoose from "mongoose";
import { TenantPlan } from "../constants/enums.js";

const billingTransactionSchema = new mongoose.Schema(
  {
    tenantId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Tenant",
      required: true,
      index: true,
    },
    invoiceNumber: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    plan: {
      type: String,
      enum: Object.values(TenantPlan),
      required: true,
    },
    amount: {
      type: Number,
      required: true,
      min: 0,
    },
    currency: {
      type: String,
      default: "USD",
    },
    status: {
      type: String,
      enum: ["PAID", "PENDING", "FAILED", "REFUNDED"],
      default: "PAID",
      index: true,
    },
    paymentMethod: {
      type: String,
      enum: ["CARD", "UPI", "BANK_TRANSFER", "MANUAL"],
      default: "CARD",
    },
    billingPeriodStart: { type: Date, required: true },
    billingPeriodEnd: { type: Date, required: true },
    paidAt: { type: Date, default: null },
    description: { type: String, default: "" },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
  },
  { timestamps: true },
);

billingTransactionSchema.index({ tenantId: 1, createdAt: -1 });
billingTransactionSchema.index({ status: 1, createdAt: -1 });

const BillingTransaction =
  mongoose.models.BillingTransaction ||
  mongoose.model("BillingTransaction", billingTransactionSchema);

export default BillingTransaction;
