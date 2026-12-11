import mongoose from "mongoose";
import dotenv from "dotenv";
import Organization from "../models/Organization.js";
import Employee from "../models/Employee.js";
import Attendance from "../models/Attendance.js";
import DailyTaskLog from "../models/DailyTaskLog.js";

dotenv.config();

const MONGO_URI = process.env.MONGO_URI || process.env.MONGODB_URI;

const SAMPLE_PLAN = `1. PR Reviews and branch sync
2. Client onboarding calls & follow-ups
3. Portal UI refinements and bug fixes`;

const SAMPLE_EOD = `Today's Update:
1. Completed PR reviews and merged pending branches
2. Attended vendor and client onboarding calls
3. Deployed portal UI improvements and verified staging`;

async function run() {
  await mongoose.connect(MONGO_URI);
  console.log("Connected to MongoDB");

  const org = await Organization.findOne({ name: /ebuilding/i }).lean();
  if (!org) {
    console.error("EBuilding organization not found");
    process.exit(1);
  }

  const employees = await Employee.find({ organizationId: org._id }).lean();
  const empIds = employees.map((e) => e._id);

  const decStart = new Date("2026-12-01T00:00:00.000Z");
  const decEnd = new Date("2026-12-31T23:59:59.999Z");

  await Promise.all([
    Attendance.deleteMany({
      employeeId: { $in: empIds },
      date: { $gte: decStart, $lte: decEnd },
    }),
    DailyTaskLog.deleteMany({
      organizationId: org._id,
      month: "2026-12",
    }),
  ]);

  const attendanceDocs = [];
  const taskLogDocs = [];

  for (let day = 1; day <= 10; day++) {
    const dayStr = String(day).padStart(2, "0");
    const dateStr = `2026-12-${dayStr}`;
    const d = new Date(`${dateStr}T00:00:00.000Z`);
    if (d.getUTCDay() === 0) continue;

    const checkIn = new Date(`${dateStr}T04:30:00.000Z`);
    const checkOut = new Date(`${dateStr}T13:30:00.000Z`);

    for (const emp of employees) {
      attendanceDocs.push({
        tenantId: org.tenantId,
        organizationId: org._id,
        employeeId: emp._id,
        date: d,
        checkIn,
        checkOut,
        status: "PRESENT",
        workingHours: 9,
      });

      if (emp.userId) {
        taskLogDocs.push({
          tenantId: org.tenantId,
          organizationId: org._id,
          userId: emp.userId,
          date: dateStr,
          month: "2026-12",
          status: "SUBMITTED",
          morningPlan: SAMPLE_PLAN,
          eodUpdate: SAMPLE_EOD,
          planLoggedAt: checkIn,
          submittedAt: checkOut,
        });
      }
    }
  }

  if (attendanceDocs.length) await Attendance.insertMany(attendanceDocs);
  if (taskLogDocs.length) await DailyTaskLog.insertMany(taskLogDocs);

  console.log(`Re-seeded ${attendanceDocs.length} Attendance and ${taskLogDocs.length} DailyTaskLog records (Dec 1–10). Dec 11 left empty.`);
  await mongoose.disconnect();
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
