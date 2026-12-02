import "dotenv/config";
import { eq } from "drizzle-orm";
import { db, pool } from "./index";
import {
  departments,
  locations,
  permissions,
  rolePermissions,
  roles,
  systemSettings,
  userRoles,
  users,
} from "./schema";
import {
  DEPARTMENTS_SEED,
  LOCATIONS_SEED,
  PERMISSIONS_CATALOG,
  ROLE_PERMISSION_MATRIX,
} from "@/lib/auth/permissions-catalog";
import { hashPassword } from "@/lib/auth/session";

async function seedDev() {
  if (process.env.NODE_ENV === "production") {
    throw new Error("SAFETY BLOCK: seed-dev.ts MUST NEVER run in production.");
  }

  console.log("Seeding Loc Giang Science ERP reference data (dev only)...");

  // 1. Departments
  const deptMap = new Map<string, string>();
  for (const d of DEPARTMENTS_SEED) {
    await db.insert(departments).values(d).onConflictDoNothing();
    const [row] = await db.select().from(departments).where(eq(departments.code, d.code)).limit(1);
    if (row) deptMap.set(d.code, row.id);
  }

  // 2. Locations (Head Office + Factory)
  for (const loc of LOCATIONS_SEED) {
    await db.insert(locations).values(loc).onConflictDoNothing();
  }

  // 3. Permissions
  const permMap = new Map<string, string>();
  for (const p of PERMISSIONS_CATALOG) {
    await db.insert(permissions).values(p).onConflictDoNothing();
    const [row] = await db.select().from(permissions).where(eq(permissions.code, p.code)).limit(1);
    if (row) permMap.set(p.code, row.id);
  }

  // 4. Roles & Role-Permissions
  const roleMap = new Map<string, string>();
  for (const [roleCode, def] of Object.entries(ROLE_PERMISSION_MATRIX)) {
    await db
      .insert(roles)
      .values({ code: roleCode, name: def.name, isSystem: true })
      .onConflictDoNothing();
    const [roleRow] = await db.select().from(roles).where(eq(roles.code, roleCode)).limit(1);
    if (!roleRow) continue;
    roleMap.set(roleCode, roleRow.id);

    for (const permCode of def.permissions) {
      const permId = permMap.get(permCode);
      if (permId) {
        await db
          .insert(rolePermissions)
          .values({ roleId: roleRow.id, permissionId: permId })
          .onConflictDoNothing();
      }
    }
  }

  // 5. Company Profile & Alert Settings
  await db
    .insert(systemSettings)
    .values([
      {
        key: "company_profile",
        valueJson: {
          nameEn: "Loc Giang Science Co., Ltd.",
          nameVi: "Công ty TNHH Khoa học Lộc Giang",
          hotline: "(+84) 963 160 771",
          email: "info@locgiangscience.com",
          headOffice: "53 Street 26, An Lac Ward, Ho Chi Minh City",
          factory:
            "Lot CNOI.I, T5-2 Road, CNOI Zone, Loc Giang Industrial Park, Tay Ninh Province",
          logos: {
            light: "/brand/logo-green-transparent.png",
            dark: "/brand/logo-white.png",
            whiteBg: "/brand/logo-green-whitebg.png",
          },
        },
        description: "Thông tin doanh nghiệp và nhận diện thương hiệu trên giao diện & mẫu in",
      },
      {
        key: "alert_thresholds",
        valueJson: {
          monthlyInventoryAlertDay: 25,
          stocktakeRemindBeforeMonthEndDays: 5,
          stocktakeWarningBeforeMonthEndDays: 2,
          legalExpiryNoticeDays: [90, 60, 30],
          debtDueSoonDays: 7,
        },
        description: "Cấu hình ngưỡng cảnh báo tự động (CB01–CB21, Kế toán, Pháp chế, APP)",
      },
    ])
    .onConflictDoNothing();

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
