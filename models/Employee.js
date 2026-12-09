import mongoose from "mongoose";
import {
  EmploymentStatus,
  ApprovalStatus,
  Gender,
  MaritalStatus,
} from "../constants/enums.js";

const employeeSchema = new mongoose.Schema(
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
      default: null,
      index: true,
    },
    organizationId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Organization",
      default: null,
      index: true,
    },
    firstName: { type: String, required: true },
    lastName: { type: String, required: true },
    email: { type: String, required: true },
    phone: { type: String, required: true },
    position: { type: String, required: true },
    shiftHours: { type: Number, default: 0 },
    customShiftEnabled: { type: Boolean, default: false },
    attendanceExempt: { type: Boolean, default: false },
    basicSalary: { type: Number, default: 0 },
    allowances: { type: Number, default: 0 },
    deductions: { type: Number, default: 0 },
    employmentStatus: {
      type: String,
      enum: Object.values(EmploymentStatus),
      default: EmploymentStatus.ACTIVE,
    },
    approvalStatus: {
      type: String,
      enum: Object.values(ApprovalStatus),
      default: ApprovalStatus.APPROVED,
      index: true,
    },
    inviteId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "RegistrationInvite",
      default: null,
    },
    approvedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    approvedAt: { type: Date, default: null },
    rejectionReason: { type: String, default: "" },
    correctionToken: { type: String, default: null, index: true },
    correctionExpiresAt: { type: Date, default: null },
    joinDate: { type: Date, required: true },
    isDeleted: { type: Boolean, default: false },
    bio: { type: String, default: "" },
    profile_img: { type: String, default: "" },
    department: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Department",
      required: true,
    },
    reportingTo: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Employee",
      default: null,
      index: true,
    },
    leaveBalance: {
      paid: { type: Number, default: 0 },
      compOff: { type: Number, default: 0 },
      lastYearRemaining: { type: Number, default: 0 },
    },
    bankDetails: {
      accountHolderName: { type: String, default: "" },
      accountNumber: { type: String, default: "" },
      bankName: { type: String, default: "" },
      ifscCode: { type: String, default: "" },
      branchName: { type: String, default: "" },
    },
    personalInfo: {
      dob: { type: Date },
      gender: {
        type: String,
        enum: Object.values(Gender),
        default: Gender.MALE,
      },
      maritalStatus: {
        type: String,
        enum: Object.values(MaritalStatus),
        default: MaritalStatus.SINGLE,
      },
      address: {
        resident: { type: String, default: "" },
        permanent: { type: String, default: "" },
      },
    },
    education: [
      {
        degree: { type: String },
        institution: { type: String },
        year: { type: String },
        percentage: { type: String },
      },
    ],
    documents: [
      {
        name: { type: String },
        url: { type: String },
        uploadDate: { type: Date, default: Date.now },
      },
    ],
  },
  { timestamps: true },
);

employeeSchema.index({ organizationId: 1, userId: 1 }, { unique: true, sparse: true });
employeeSchema.index({ organizationId: 1, isDeleted: 1, employmentStatus: 1 });
employeeSchema.index({ organizationId: 1, reportingTo: 1 });

const Employee =
  mongoose.models.Employee || mongoose.model("Employee", employeeSchema);

export default Employee;
