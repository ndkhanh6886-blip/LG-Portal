import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { partners, salesPipelineActivities } from "@/db/schema";
import { requireAuth } from "@/lib/auth/rbac";
import { writeAuditLog } from "@/lib/audit";

const initPipelineSchema = z.object({
  partnerId: z.string().uuid(),
  quotationId: z.string().uuid().optional().nullable(),
  salesOrderId: z.string().uuid().optional().nullable(),
  scheduledAt: z.string().optional().nullable(),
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

/**
 * Initializes a new 8-step Sales Pipeline workflow always starting at Step 1 (Tìm hiểu thông tin / Data).
 * Subsequent steps 2..8 are transitioned sequentially via POST /api/sales/pipeline/[id]/advance.
 */
export async function POST(req: NextRequest) {
  const auth = await requireAuth("sales.so.write");
  if ("errorResponse" in auth) return auth.errorResponse;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Dữ liệu JSON không hợp lệ." }, { status: 400 });
  }

  const parsed = initPipelineSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Dữ liệu khởi tạo quy trình không hợp lệ." },
      { status: 400 }
    );
  }

  const [created] = await db
    .insert(salesPipelineActivities)
    .values({
      partnerId: parsed.data.partnerId,
      quotationId: parsed.data.quotationId ?? null,
      salesOrderId: parsed.data.salesOrderId ?? null,
      stepNo: 1,
      scheduledAt: parsed.data.scheduledAt ? new Date(parsed.data.scheduledAt) : null,
      completedAt: null,
      notes: parsed.data.notes?.trim() || "Khởi tạo quy trình bán hàng (Bước 1: Tìm hiểu thông tin)",
      ownerId: auth.user.id,
    })
    .returning();

  if (created) {
    await writeAuditLog(db, {
      actorId: auth.user.id,
      action: "SALES_PIPELINE_INIT",
      entityType: "SALES_PIPELINE",
      entityId: created.id,
      afterJson: { partnerId: created.partnerId, stepNo: 1 },
    });
  }

  return NextResponse.json({ item: created }, { status: 201 });
}
