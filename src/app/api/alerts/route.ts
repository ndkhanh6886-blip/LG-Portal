import { NextResponse } from "next/server";
import { desc, inArray } from "drizzle-orm";
import { db } from "@/db";
import { alerts } from "@/db/schema";
import { requireAuth } from "@/lib/auth/rbac";
import { runAlertEvaluationSweep } from "@/lib/alerts/alert-engine";

export async function GET() {
  const auth = await requireAuth();
  if ("errorResponse" in auth) return auth.errorResponse;

  const items = await db
    .select()
    .from(alerts)
    .where(inArray(alerts.status, ["ACTIVE", "ESCALATED"]))
    .orderBy(desc(alerts.createdAt))
    .limit(50);

  return NextResponse.json({ items, totalActive: items.length });
}

export async function POST() {
  const auth = await requireAuth();
  if ("errorResponse" in auth) return auth.errorResponse;

  const summary = await runAlertEvaluationSweep();
  return NextResponse.json(summary);
}
