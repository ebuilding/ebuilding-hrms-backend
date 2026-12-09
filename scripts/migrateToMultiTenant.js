import "dotenv/config";
import mongoose from "mongoose";
import User from "../models/User.js";
import Tenant from "../models/Tenant.js";
import Organization from "../models/Organization.js";
import OrganizationMember from "../models/OrganizationMember.js";
import Employee from "../models/Employee.js";
import Department from "../models/Department.js";
import Config from "../models/Config.js";
import Attendance from "../models/Attendance.js";
import LeaveApplication from "../models/LeaveApplication.js";
import Holiday from "../models/Holiday.js";
import LeavePolicy from "../models/LeavePolicy.js";
import LeaveLedger from "../models/LeaveLedger.js";
import Payslip from "../models/Payslip.js";
import CompanyDocument from "../models/CompanyDocument.js";
import { UserRole, TenantPlan, TenantStatus, OrganizationStatus } from "../constants/enums.js";

async function safeDropIndex(collection, indexName) {
  try {
    await collection.dropIndex(indexName);
    console.log(`  Dropped legacy index ${indexName} on ${collection.collectionName}`);
  } catch {
    // Index may not exist; ignore
  }
}

async function migrate() {
  try {
    if (!process.env.MONGODB_URI) {
      console.error("MONGODB_URI missing in .env");
      process.exit(1);
    }
    await mongoose.connect(process.env.MONGODB_URI);
    console.log("Connected to MongoDB. Starting Multi-Tenant Migration...\n");

    // 1. Find primary Admin user to own the default Tenant
    const adminUser =
      (await User.findOne({ role: UserRole.TENANT_OWNER })) ||
      (await User.findOne({ role: UserRole.ADMIN })) ||
      (await User.findOne({ role: { $ne: UserRole.SUPER_ADMIN } }));

    if (!adminUser) {
      console.error("No admin user found to own default tenant.");
      process.exit(1);
    }

    // 2. Ensure Default Tenant (derived from company name)
    let tenant =
      (await Tenant.findOne({ slug: "ebuilding" })) ||
      (await Tenant.findOne({ slug: "default-org" }));
    if (!tenant) {
      tenant = await Tenant.create({
        name: "EBuilding",
        slug: "ebuilding",
        ownerUserId: adminUser._id,
        status: TenantStatus.ACTIVE,
        plan: TenantPlan.ENTERPRISE,
        maxOrganizations: 50,
        maxEmployees: 5000,
        contactEmail: adminUser.email,
      });
      console.log(`✅ Created Default Tenant: ${tenant.name} (${tenant.slug})`);
    } else {
      console.log(`ℹ️ Existing Default Tenant found: ${tenant.name} (${tenant.slug})`);
    }

    // 3. Ensure Default Organization (derived from company name)
    let org =
      (await Organization.findOne({ tenantId: tenant._id, slug: "ebuilding" })) ||
      (await Organization.findOne({ tenantId: tenant._id, slug: "main" }));
    if (!org) {
      org = await Organization.create({
        tenantId: tenant._id,
        name: "EBuilding",
        slug: "ebuilding",
        industry: "Technology",
        status: OrganizationStatus.ACTIVE,
        createdBy: adminUser._id,
      });
      console.log(`✅ Created Default Organization: ${org.name} (${org.slug})`);
    } else {
      console.log(`ℹ️ Existing Default Organization found: ${org.name} (${org.slug})`);
    }

    // 4. Drop legacy single-field unique indexes so compound org indexes work cleanly
    await safeDropIndex(Department.collection, "name_1");
    await safeDropIndex(Config.collection, "key_1");
    await safeDropIndex(Employee.collection, "userId_1");
    await safeDropIndex(LeavePolicy.collection, "scope_1");
    await safeDropIndex(Holiday.collection, "date_1_year_1");
    await safeDropIndex(Attendance.collection, "employeeId_1_date_1");

    // 5. Backfill tenantId and organizationId on all existing documents
    const models = [
      { name: "Employee", model: Employee },
      { name: "Department", model: Department },
      { name: "Config", model: Config },
      { name: "Attendance", model: Attendance },
      { name: "LeaveApplication", model: LeaveApplication },
      { name: "Holiday", model: Holiday },
      { name: "LeavePolicy", model: LeavePolicy },
      { name: "LeaveLedger", model: LeaveLedger },
      { name: "Payslip", model: Payslip },
      { name: "CompanyDocument", model: CompanyDocument },
    ];

    for (const item of models) {
      const res = await item.model.updateMany(
        { $or: [{ organizationId: null }, { organizationId: { $exists: false } }] },
        { $set: { tenantId: tenant._id, organizationId: org._id } },
      );
      console.log(`  Backfilled ${item.name}: ${res.modifiedCount} docs updated`);
    }

    // Also backfill additional domain collections directly so no legacy records are left unscoped
    const extraCollections = [
      "compoffrequests",
      "calendaroverrides",
      "registrationinvites",
      "documentacknowledgments",
      "tasksheets",
      "taskcompletions",
      "dailytaskupdates",
      "dailyfoci",
      "dailyworkentries",
      "dateoverrides",
    ];
    for (const colName of extraCollections) {
      try {
        const col = mongoose.connection.db.collection(colName);
        const res = await col.updateMany(
          { $or: [{ organizationId: null }, { organizationId: { $exists: false } }] },
          { $set: { tenantId: tenant._id, organizationId: org._id } },
        );
        if (res.modifiedCount > 0) {
          console.log(`  Backfilled ${colName}: ${res.modifiedCount} docs updated`);
        }
      } catch {
        // Collection may not exist
      }
    }

    // 6. Create OrganizationMember records for all non-SUPER_ADMIN users
    const users = await User.find({ role: { $ne: UserRole.SUPER_ADMIN } }).lean();
    let membershipsCreated = 0;
    for (const u of users) {
      const existingMem = await OrganizationMember.findOne({
        userId: u._id,
        organizationId: org._id,
      });
      if (!existingMem) {
        await OrganizationMember.create({
          userId: u._id,
          tenantId: tenant._id,
          organizationId: org._id,
          role: u.role === UserRole.TENANT_OWNER ? UserRole.ADMIN : u.role,
          isDefault: true,
          status: "ACTIVE",
        });
        membershipsCreated++;
      }
    }
    console.log(`\n✅ Created ${membershipsCreated} OrganizationMember record(s).`);

    // 7. Sync updated mongoose indexes
    for (const item of models) {
      await item.model.syncIndexes();
    }
    await OrganizationMember.syncIndexes();
    console.log("🚀 Multi-Tenant Migration Complete!");

    await mongoose.disconnect();
    process.exit(0);
  } catch (error) {
    console.error("Migration error:", error);
    process.exit(1);
  }
}

migrate();
