import "dotenv/config";
import { eq } from "drizzle-orm";
import { db, pool } from "./index";
import { userRoles, users } from "./schema";
import { syncReferenceData } from "./reference-data";
import { hashPassword } from "@/lib/auth/session";

async function seedDev() {
  if (process.env.NODE_ENV === "production") {
    throw new Error("SAFETY BLOCK: seed-dev.ts MUST NEVER run in production.");
  }

  console.log("Seeding Loc Giang Science ERP reference data (dev only)...");

  const { deptMap, roleMap } = await syncReferenceData(db);

  // 6. Dev Admin Account (change password immediately)
  const adminHash = await hashPassword("LocGiang@2026!");
  await db
    .insert(users)
    .values({
      username: "admin",
      email: "admin@locgiangscience.com",
      passwordHash: adminHash,
      fullName: "Quản trị Hệ thống Lộc Giang",
    })
    .onConflictDoNothing();

  const [adminUser] = await db.select().from(users).where(eq(users.username, "admin")).limit(1);
  const adminRoleId = roleMap.get("ADMIN");
  const bodDeptId = deptMap.get("BOD");
  if (adminUser && adminRoleId && bodDeptId) {
    await db
      .insert(userRoles)
      .values({
        userId: adminUser.id,
        roleId: adminRoleId,
        departmentId: bodDeptId,
        isPrimary: true,
      })
      .onConflictDoNothing();
  }

  console.log("Dev seed completed. Default dev login: admin / LocGiang@2026!");
}

seedDev()
  .catch((err) => {
    console.error("Seed failed:", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });
