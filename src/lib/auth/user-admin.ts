import { z } from "zod";
import { inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import { departments, roles } from "@/db/schema";
import { DomainError } from "@/lib/http";

export const roleAssignmentSchema = z.object({
  roleCode: z.string().trim().min(1).max(64),
  departmentCode: z.string().trim().min(1).max(64),
  isPrimary: z.boolean().default(false),
});

export type RoleAssignmentInput = z.infer<typeof roleAssignmentSchema>;

/** Resolves role/department codes to ids; throws 400 on unknown codes or several primaries. */
export async function resolveAssignments(
  items: RoleAssignmentInput[]
): Promise<Array<{ roleId: string; departmentId: string; isPrimary: boolean }>> {
  const roleCodes = [...new Set(items.map((i) => i.roleCode.toUpperCase()))];
  const deptCodes = [...new Set(items.map((i) => i.departmentCode.toUpperCase()))];
  const [roleRows, deptRows] = await Promise.all([
    db
      .select({ id: roles.id, code: roles.code })
      .from(roles)
      .where(inArray(sql`UPPER(${roles.code})`, roleCodes)),
    db
      .select({ id: departments.id, code: departments.code })
      .from(departments)
      .where(inArray(sql`UPPER(${departments.code})`, deptCodes)),
  ]);
  const roleMap = new Map(roleRows.map((r) => [r.code.toUpperCase(), r.id]));
  const deptMap = new Map(deptRows.map((d) => [d.code.toUpperCase(), d.id]));
  const seen = new Set<string>();
  const out: Array<{ roleId: string; departmentId: string; isPrimary: boolean }> = [];
  let primaryCount = 0;
  for (const i of items) {
    const roleId = roleMap.get(i.roleCode.toUpperCase());
    const departmentId = deptMap.get(i.departmentCode.toUpperCase());
    if (!roleId) throw new DomainError(`Vai trò không tồn tại: ${i.roleCode}`, "UNKNOWN_ROLE", 400);
    if (!departmentId) {
      throw new DomainError(`Phòng ban không tồn tại: ${i.departmentCode}`, "UNKNOWN_DEPT", 400);
    }
    const key = `${roleId}:${departmentId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (i.isPrimary) primaryCount++;
    out.push({ roleId, departmentId, isPrimary: i.isPrimary });
  }
  if (primaryCount > 1) throw new DomainError("Chỉ được chọn 1 vai trò chính.", "MULTIPLE_PRIMARY", 400);
  if (primaryCount === 0 && out[0]) out[0].isPrimary = true;
  return out;
}
