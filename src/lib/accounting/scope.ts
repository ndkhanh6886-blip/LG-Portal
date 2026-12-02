import { and, eq, or, sql, type SQL } from "drizzle-orm";
import { debtLedgers, partners } from "@/db/schema";
import type { AuthenticatedUser } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/rbac";

/**
 * ABAC data scope for debts and payments (queries must join `partners` on debt_ledgers.partner_id):
 * - accounting.debt.read_all (Accounting / BOD / Admin): everything.
 * - SALES members: AR of customers assigned to them.
 * - PROCUREMENT members: AP.
 * - Anyone else holding accounting.debt.read: nothing (fail closed).
 * Users in several departments get the union of their scopes.
 */
export function debtScopeCondition(user: AuthenticatedUser): SQL | undefined {
  if (hasPermission(user, "accounting.debt.read_all")) return undefined;
  const parts: SQL[] = [];
  if (user.departmentCodes.has("SALES")) {
    parts.push(and(eq(debtLedgers.debtType, "AR"), eq(partners.assignedSalesId, user.id))!);
  }
  if (user.departmentCodes.has("PROCUREMENT")) {
    parts.push(eq(debtLedgers.debtType, "AP"));
  }
  if (parts.length === 0) return sql`false`;
  return parts.length === 1 ? parts[0] : or(...parts);
}
