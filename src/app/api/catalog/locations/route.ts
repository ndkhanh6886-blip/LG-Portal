import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { departments, locations } from "@/db/schema";
import { requireAuth } from "@/lib/auth/rbac";
import { withApi } from "@/lib/http";

async function handleGET() {
  const auth = await requireAuth();
  if ("errorResponse" in auth) return auth.errorResponse;

  const [locs, depts] = await Promise.all([
    db.select().from(locations).where(eq(locations.isActive, true)),
    db.select().from(departments).where(eq(departments.isActive, true)),
  ]);

  return NextResponse.json({ locations: locs, departments: depts });
}

export const GET = withApi(handleGET);
