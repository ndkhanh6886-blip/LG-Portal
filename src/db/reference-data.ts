import { eq } from "drizzle-orm";
import type { DbClient } from "./index";
import {
  departments,
  locations,
  permissions,
  rolePermissions,
  roles,
  systemSettings,
} from "./schema";
import {
  DEPARTMENTS_SEED,
  LOCATIONS_SEED,
  PERMISSIONS_CATALOG,
  ROLE_PERMISSION_MATRIX,
} from "@/lib/auth/permissions-catalog";

/**
 * Idempotent sync of reference data (departments, locations, permission catalog, system roles,
 * role-permission matrix, default settings). Safe to run in every environment, including
 * production: it only inserts missing rows and never deletes or downgrades anything.
 */
export async function syncReferenceData(db: DbClient): Promise<{
  deptMap: Map<string, string>;
  roleMap: Map<string, string>;
}> {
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

  return { deptMap, roleMap };
}
