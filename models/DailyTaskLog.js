import mongoose from "mongoose";

const reactionSchema = new mongoose.Schema(
  {
    emoji: { type: String, required: true, trim: true },
    users: [
      {
        userId: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
        name: { type: String, default: "" },
      },
    ],
  },
  { _id: false }
);

const commentSchema = new mongoose.Schema(
  {
    senderId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    senderName: { type: String, default: "User", trim: true },
    senderAvatar: { type: String, default: "", trim: true },
    senderRole: { type: String, default: "Employee", trim: true },
    text: { type: String, required: true, trim: true },
    replyToId: { type: mongoose.Schema.Types.ObjectId, default: null },
    replyToSender: { type: String, default: "", trim: true },
    replyToPreview: { type: String, default: "", trim: true },
    reactions: { type: [reactionSchema], default: [] },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

const dailyTaskLogSchema = new mongoose.Schema(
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
      required: true,
      index: true,
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    date: { type: String, required: true }, // YYYY-MM-DD
    month: { type: String, required: true }, // YYYY-MM
    status: {
      type: String,
      enum: ["NOT_SUBMITTED", "PLAN_LOGGED", "SUBMITTED"],
      default: "NOT_SUBMITTED",
    },
    morningPlan: { type: String, default: "", trim: true },
    eodUpdate: { type: String, default: "", trim: true },
    planLoggedAt: { type: Date, default: null },
    submittedAt: { type: Date, default: null },
    reviewNote: { type: String, default: "", trim: true },
    reviewedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    reviewedAt: { type: Date, default: null },
    comments: { type: [commentSchema], default: [] },
    backfillRequest: {
      status: {
        type: String,
        enum: ["NONE", "PENDING", "APPROVED", "REJECTED", "COMPLETED"],
        default: "NONE",
      },
      reason: { type: String, default: "", trim: true },
      requestedAt: { type: Date, default: null },
      resolvedBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        default: null,
      },
      resolvedAt: { type: Date, default: null },
    },
  },
  { timestamps: true }
);

dailyTaskLogSchema.index({ organizationId: 1, userId: 1, date: 1 }, { unique: true });
dailyTaskLogSchema.index({ organizationId: 1, date: 1, status: 1 });

const DailyTaskLog =
  mongoose.models.DailyTaskLog ||
  mongoose.model("DailyTaskLog", dailyTaskLogSchema);

export default DailyTaskLog;
