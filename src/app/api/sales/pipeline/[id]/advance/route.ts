import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { salesPipelineActivities } from "@/db/schema";
import { requireAuth } from "@/lib/auth/rbac";
import { writeAuditLog } from "@/lib/audit";

const advanceSchema = z.object({
  stepNote: z.string().optional().nullable(),
});

const STEP_NAMES: Record<number, string> = {
  1: "Tìm hiểu thông tin (Data)",
  2: "Gửi email",
  3: "Meeting lần 1",
  4: "Gửi thông tin 1",
  5: "Meeting lần 2",
  6: "Gửi thông tin 2",
  7: "Demo sản phẩm (APP)",
  8: "Báo cáo kết quả",
};

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth("sales.so.write");
  if ("errorResponse" in auth) return auth.errorResponse;

  const { id } = await context.params;
  let body: unknown = {};
  try {
    body = await req.json();
  } catch {
    body = {};
  }

  const parsed = advanceSchema.safeParse(body);
  const note = parsed.success ? parsed.data.stepNote?.trim() : undefined;

  const [existing] = await db
    .select()
    .from(salesPipelineActivities)
    .where(eq(salesPipelineActivities.id, id))
    .limit(1);

  if (!existing) {
    return NextResponse.json({ error: "Không tìm thấy quy trình bán hàng." }, { status: 404 });
  }
  if (existing.stepNo >= 8) {
    return NextResponse.json({ error: "Quy trình bán hàng đã hoàn tất 8/8 bước." }, { status: 400 });
  }

  const nextStep = existing.stepNo + 1;
  const noteLine = note
    ? `[B${nextStep}: ${STEP_NAMES[nextStep]}] ${note}`
    : `[B${nextStep}: ${STEP_NAMES[nextStep]}] Hoàn tất`;
  const mergedNotes = existing.notes ? `${existing.notes}\n${noteLine}` : noteLine;

  const [updated] = await db
    .update(salesPipelineActivities)
    .set({
      stepNo: nextStep,
      completedAt: nextStep === 8 ? new Date() : null,
      notes: mergedNotes,
    })
    .where(eq(salesPipelineActivities.id, id))
    .returning();

  await writeAuditLog(db, {
    actorId: auth.user.id,
    action: "SALES_PIPELINE_ADVANCE",
    entityType: "SALES_PIPELINE",
    entityId: id,
    beforeJson: { stepNo: existing.stepNo },
    afterJson: { stepNo: nextStep },
  });

  return NextResponse.json({ item: updated });
}
