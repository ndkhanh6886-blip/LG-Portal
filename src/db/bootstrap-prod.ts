import "dotenv/config";
import { sql } from "drizzle-orm";
import { db, pool } from "./index";
import { userRoles, users } from "./schema";
import { syncReferenceData } from "./reference-data";
import { hashPassword, validatePasswordPolicy } from "@/lib/auth/session";

/**
 * Production-safe bootstrap (npm run db:bootstrap):
 *  1. Syncs reference data (departments, locations, permission catalog, roles, role-permissions).
 *     Re-run after every release that adds permissions.
 *  2. Creates the FIRST administrator only if no ADMIN assignment exists yet. The password comes
 *     from BOOTSTRAP_ADMIN_PASSWORD and is flagged mustChangePassword = true, so it is a one-time
 *     credential. No password is ever hardcoded.
 */
async function bootstrap() {
  console.log("[bootstrap] Syncing reference data...");
  const { deptMap, roleMap } = await syncReferenceData(db);

  const adminRoleId = roleMap.get("ADMIN");
  const bodDeptId = deptMap.get("BOD");
  if (!adminRoleId || !bodDeptId) throw new Error("ADMIN role or BOD department missing after sync.");

  const existing = await db.execute<{ n: number }>(
    sql`SELECT COUNT(*)::int AS n FROM user_roles WHERE role_id = ${adminRoleId}`
  );
  if ((existing.rows[0]?.n ?? 0) > 0) {
    console.log("[bootstrap] An administrator already exists — no account created.");
    return;
  }

  const username = (process.env.BOOTSTRAP_ADMIN_USERNAME ?? "admin").trim().toLowerCase();
  const email = (process.env.BOOTSTRAP_ADMIN_EMAIL ?? "").trim().toLowerCase();
  const password = process.env.BOOTSTRAP_ADMIN_PASSWORD ?? "";
  if (!email) throw new Error("BOOTSTRAP_ADMIN_EMAIL is required to create the first administrator.");
  const policyError = validatePasswordPolicy(password, username);
  if (policyError) throw new Error(`BOOTSTRAP_ADMIN_PASSWORD rejected: ${policyError}`);

  const [admin] = await db
    .insert(users)
    .values({
      username,
      email,
      passwordHash: await hashPassword(password),
      fullName: "Quản trị Hệ thống",
      mustChangePassword: true,
    })
    .returning({ id: users.id });
  if (!admin) throw new Error("Failed to create administrator.");

  await db.insert(userRoles).values({
    userId: admin.id,
    roleId: adminRoleId,
    departmentId: bodDeptId,
    isPrimary: true,
  });

  console.log(
    `[bootstrap] Administrator "${username}" created. Log in once, set a new password, then remove BOOTSTRAP_ADMIN_PASSWORD from the environment.`
  );
}

bootstrap()
  .catch((err) => {
    console.error("[bootstrap] FAILED:", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });
