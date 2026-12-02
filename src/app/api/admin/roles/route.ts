import { NextResponse } from "next/server";
import { asc } from "drizzle-orm";
import { db } from "@/db";
import { departments, roles } from "@/db/schema";
import { requireAuth } from "@/lib/auth/rbac";
import { withApi } from "@/lib/http";

async function handleGET() {
  const auth = await requireAuth("admin.users.manage");
  if ("errorResponse" in auth) return auth.errorResponse;

  const [roleRows, deptRows] = await Promise.all([
    db.select({ id: roles.id, code: roles.code, name: roles.name }).from(roles).orderBy(asc(roles.code)),
    db
      .select({ id: departments.id, code: departments.code, name: departments.name })
      .from(departments)
      .orderBy(asc(departments.code)),
  ]);
  return NextResponse.json({ roles: roleRows, departments: deptRows });
}

export const GET = withApi(handleGET);
