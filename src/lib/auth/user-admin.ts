import { z } from "zod";
import { inArray } from "drizzle-orm";
import { db } from "@/db";
import { departments, roles } from "@/db/schema";
import { DomainError } from "@/lib/http";

export const assignmentIdSchema = z.object({
  roleId: z.string().uuid("Vai trò không hợp lệ."),
  departmentId: z.string().uuid("Phòng ban không hợp lệ."),
  isPrimary: z.boolean().default(false),
});

export type AssignmentIdInput = z.infer<typeof assignmentIdSchema>;

export interface ResolvedAssignment {
  roleId: string;
  departmentId: string;
  isPrimary: boolean;
}

/**
 * Validates role/department ids exist, drops duplicate pairs and enforces exactly one primary
 * assignment (the first one when none is marked). Throws 400 on unknown ids or several primaries.
 */
export async function validateAssignmentIds(items: AssignmentIdInput[]): Promise<ResolvedAssignment[]> {
  const roleIds = [...new Set(items.map((i) => i.roleId))];
  const deptIds = [...new Set(items.map((i) => i.departmentId))];
  const [roleRows, deptRows] = await Promise.all([
    db.select({ id: roles.id }).from(roles).where(inArray(roles.id, roleIds)),
    db.select({ id: departments.id }).from(departments).where(inArray(departments.id, deptIds)),
  ]);
  const knownRoles = new Set(roleRows.map((r) => r.id));
  const knownDepts = new Set(deptRows.map((d) => d.id));
  const seen = new Set<string>();
  const out: ResolvedAssignment[] = [];
  let primaryCount = 0;
  for (const i of items) {
    if (!knownRoles.has(i.roleId)) throw new DomainError("Vai trò không tồn tại.", "UNKNOWN_ROLE", 400);
    if (!knownDepts.has(i.departmentId)) throw new DomainError("Phòng ban không tồn tại.", "UNKNOWN_DEPT", 400);
    const key = `${i.roleId}:${i.departmentId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (i.isPrimary) primaryCount++;
    out.push({ roleId: i.roleId, departmentId: i.departmentId, isPrimary: i.isPrimary });
  }
  if (primaryCount > 1) throw new DomainError("Chỉ được chọn 1 vai trò chính.", "MULTIPLE_PRIMARY", 400);
  if (primaryCount === 0 && out[0]) out[0].isPrimary = true;
  return out;
}
