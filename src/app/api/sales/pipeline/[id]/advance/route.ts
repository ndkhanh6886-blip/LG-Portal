import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { salesPipelineActivities, salesPipelineStepLogs } from "@/db/schema";
import { requireAuth } from "@/lib/auth/rbac";
import { writeAuditLog } from "@/lib/audit";
import { withApi } from "@/lib/http";

const advanceSchema = z.object({
  mode: z.enum(["ADVANCE", "SAVE_STEP"]).default("ADVANCE"),
  stepNo: z.number().int().min(1).max(8).optional(),
  version: z.number().int().min(1).optional(),
  actionDate: z.string().trim().optional().nullable(),
  summary: z.string().trim().optional().nullable(),
  stepNote: z.string().trim().optional().nullable(),
  customerFeedback: z.string().trim().optional().nullable(),
  nextAction: z.string().trim().optional().nullable(),
  stepPayload: z.record(z.string(), z.unknown()).optional(),
  outcome: z.enum(["IN_PROGRESS", "WON", "LOST", "ON_HOLD"]).optional(),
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

async function handlePOST(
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
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Dữ liệu cập nhật bước không hợp lệ." },
      { status: 400 }
    );
  }

  const data = parsed.data;
  const summaryText = (data.summary ?? data.stepNote ?? "").trim();

  const [existing] = await db
    .select()
    .from(salesPipelineActivities)
    .where(eq(salesPipelineActivities.id, id))
    .limit(1);

  if (!existing) {
    return NextResponse.json({ error: "Không tìm thấy quy trình bán hàng." }, { status: 404 });
  }

  if (data.version !== undefined && existing.version !== data.version) {
    return NextResponse.json(
      { error: "Dữ liệu cơ hội bán hàng đã bị cập nhật bởi người khác. Vui lòng tải lại." },
      { status: 409 }
    );
  }

  const todayStr = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Ho_Chi_Minh" }).format(
    new Date()
  );

  // Mode 1: Update/save details of a specific step without advancing
  if (data.mode === "SAVE_STEP") {
    const targetStep = data.stepNo ?? existing.stepNo;
    await db
      .insert(salesPipelineStepLogs)
      .values({
        pipelineId: id,
        stepNo: targetStep,
        status: targetStep <= existing.stepNo ? "DONE" : "PENDING",
        actionDate: data.actionDate || todayStr,
        summary: summaryText || null,
        customerFeedback: data.customerFeedback || null,
        nextAction: data.nextAction || null,
        stepPayload: data.stepPayload ?? {},
        completedBy: targetStep <= existing.stepNo ? auth.user.id : null,
        completedAt: targetStep <= existing.stepNo ? new Date() : null,
      })
      .onConflictDoUpdate({
        target: [salesPipelineStepLogs.pipelineId, salesPipelineStepLogs.stepNo],
        set: {
          actionDate: data.actionDate || todayStr,
          summary: summaryText || null,
          customerFeedback: data.customerFeedback || null,
          nextAction: data.nextAction || null,
          stepPayload: data.stepPayload ?? {},
        },
      });

    if (data.outcome) {
      await db
        .update(salesPipelineActivities)
        .set({ outcome: data.outcome, version: sql`${salesPipelineActivities.version} + 1` })
        .where(eq(salesPipelineActivities.id, id));
    }

    await writeAuditLog(db, {
      actorId: auth.user.id,
      action: "SALES_PIPELINE_STEP_SAVE",
      entityType: "SALES_PIPELINE",
      entityId: id,
      afterJson: { stepNo: targetStep, summary: summaryText },
    });

    return NextResponse.json({ ok: true, stepNo: targetStep });
  }

  // Mode 2: Advance to next step with mandatory recorded result
  if (existing.stepNo >= 8) {
    return NextResponse.json({ error: "Quy trình bán hàng đã hoàn tất 8/8 bước." }, { status: 400 });
  }

  if (summaryText.length < 3) {
    return NextResponse.json(
      {
        error: `Vui lòng ghi nhận kết quả thực hiện cho Bước ${existing.stepNo + 1} (${STEP_NAMES[existing.stepNo + 1]}) trước khi chuyển bước.`,
      },
      { status: 400 }
    );
  }

  const nextStep = existing.stepNo + 1;
  const noteLine = `[B${nextStep}: ${STEP_NAMES[nextStep]}] ${summaryText}`;
  const mergedNotes = existing.notes ? `${existing.notes}\n${noteLine}` : noteLine;
  const nextOutcome =
    nextStep === 8 && data.outcome && data.outcome !== "IN_PROGRESS"
      ? data.outcome
      : existing.outcome;

  const updated = await db.transaction(async (tx) => {
    const [u] = await tx
      .update(salesPipelineActivities)
      .set({
        stepNo: nextStep,
        outcome: nextOutcome,
        completedAt: nextStep === 8 ? new Date() : null,
        notes: mergedNotes,
        version: sql`${salesPipelineActivities.version} + 1`,
      })
      .where(
        data.version !== undefined
          ? and(
              eq(salesPipelineActivities.id, id),
              eq(salesPipelineActivities.version, data.version)
            )
          : eq(salesPipelineActivities.id, id)
      )
      .returning();

    if (!u) return null;

    await tx
      .insert(salesPipelineStepLogs)
      .values({
        pipelineId: id,
        stepNo: nextStep,
        status: "DONE",
        actionDate: data.actionDate || todayStr,
        summary: summaryText,
        customerFeedback: data.customerFeedback || null,
        nextAction: data.nextAction || null,
        stepPayload: data.stepPayload ?? {},
        completedBy: auth.user.id,
        completedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: [salesPipelineStepLogs.pipelineId, salesPipelineStepLogs.stepNo],
        set: {
          status: "DONE",
          actionDate: data.actionDate || todayStr,
          summary: summaryText,
          customerFeedback: data.customerFeedback || null,
          nextAction: data.nextAction || null,
          stepPayload: data.stepPayload ?? {},
          completedBy: auth.user.id,
          completedAt: new Date(),
        },
      });

    await writeAuditLog(tx, {
      actorId: auth.user.id,
      action: "SALES_PIPELINE_ADVANCE",
      entityType: "SALES_PIPELINE",
      entityId: id,
      beforeJson: { stepNo: existing.stepNo, outcome: existing.outcome },
      afterJson: { stepNo: nextStep, outcome: nextOutcome, summary: summaryText },
    });

    return u;
  });

  if (!updated) {
    return NextResponse.json(
      { error: "Dữ liệu cơ hội bán hàng đã thay đổi. Vui lòng tải lại." },
      { status: 409 }
    );
  }

  return NextResponse.json({ item: updated });
}

export const POST = withApi(handlePOST);
