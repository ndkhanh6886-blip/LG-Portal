import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { partners, salesPipelineActivities } from "@/db/schema";
import { requireAuth } from "@/lib/auth/rbac";

const createActivitySchema = z.object({
  partnerId: z.string().uuid(),
  quotationId: z.string().uuid().optional().nullable(),
  salesOrderId: z.string().uuid().optional().nullable(),
  stepNo: z.coerce.number().int().min(1).max(8),
  scheduledAt: z.string().optional().nullable(),
  completed: z.boolean().default(false),
  notes: z.string().optional().nullable(),
});

export async function GET(req: NextRequest) {
  const auth = await requireAuth("sales.so.read");
  if ("errorResponse" in auth) return auth.errorResponse;

  const { searchParams } = new URL(req.url);
  const partnerId = (searchParams.get("partnerId") ?? "").trim();

  const items = await db
    .select({
      id: salesPipelineActivities.id,
      partnerId: salesPipelineActivities.partnerId,
      partnerName: partners.name,
      stepNo: salesPipelineActivities.stepNo,
      scheduledAt: salesPipelineActivities.scheduledAt,
      completedAt: salesPipelineActivities.completedAt,
      notes: salesPipelineActivities.notes,
      createdAt: salesPipelineActivities.createdAt,
    })
    .from(salesPipelineActivities)
    .innerJoin(partners, eq(salesPipelineActivities.partnerId, partners.id))
    .where(partnerId ? eq(salesPipelineActivities.partnerId, partnerId) : undefined)
    .orderBy(desc(salesPipelineActivities.createdAt))
    .limit(100);

  return NextResponse.json({ items });
}

export async function POST(req: NextRequest) {
  const auth = await requireAuth("sales.so.write");
  if ("errorResponse" in auth) return auth.errorResponse;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Dữ liệu JSON không hợp lệ." }, { status: 400 });
  }

  const parsed = createActivitySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Dữ liệu pipeline không hợp lệ." },
      { status: 400 }
    );
  }

  const [created] = await db
    .insert(salesPipelineActivities)
    .values({
      partnerId: parsed.data.partnerId,
      quotationId: parsed.data.quotationId ?? null,
      salesOrderId: parsed.data.salesOrderId ?? null,
      stepNo: parsed.data.stepNo,
      scheduledAt: parsed.data.scheduledAt ? new Date(parsed.data.scheduledAt) : null,
      completedAt: parsed.data.completed ? new Date() : null,
      notes: parsed.data.notes ?? null,
      ownerId: auth.user.id,
    })
    .returning();

  return NextResponse.json({ item: created }, { status: 201 });
}
