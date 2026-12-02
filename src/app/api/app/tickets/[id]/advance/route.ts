import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { appTickets, appTicketSteps, fileAttachments } from "@/db/schema";
import { hasPermission, requireAuth } from "@/lib/auth/rbac";
import { writeAuditLog } from "@/lib/audit";
import { assertUuidParam, withApi } from "@/lib/http";

const advanceSchema = z.object({
  version: z.number().int().min(1),
  decision: z.enum(["APPROVE", "REJECT_TO_PREVIOUS"]).default("APPROVE"),
  reportSummary: z.string().trim().optional().nullable(),
  stepPayload: z.record(z.string(), z.unknown()).optional(),
});

const STEPS_REQUIRING_EVIDENCE_FILE = new Set([4, 5]);

const STEP_STATUS: Record<number, string> = {
  1: "PROPOSED",
  2: "PLANNED",
  3: "PLAN_APPROVED",
  4: "IN_PROGRESS",
  5: "REPORTED",
  6: "CUSTOMER_CARED",
};

/**
 * Enterprise Stage-Gate Enforcement for 6-step Application workflow (Demo & Incident):
 * - Role checks: Step 3 (Manager/BOD), Steps 2/4/5 (APP Engineer).
 * - Supports REJECT_TO_PREVIOUS at Gate Review (Step 3 -> rolls back to Step 2 with reason).
 * - Enforces mandatory evidence file upload on Step 4 (Field Handover/Execution) & Step 5 (Final Report).
 */
async function handlePOST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth("app.ticket.read");
  if ("errorResponse" in auth) return auth.errorResponse;

  const id = assertUuidParam((await context.params).id, "phiếu Application");
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Dữ liệu JSON không hợp lệ." }, { status: 400 });
  }

  const parsed = advanceSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Dữ liệu chuyển bước không hợp lệ." }, { status: 400 });
  }

  const data = parsed.data;
  const [ticket] = await db.select().from(appTickets).where(eq(appTickets.id, id)).limit(1);
  if (!ticket) {
    return NextResponse.json({ error: "Không tìm thấy phiếu Application." }, { status: 404 });
  }

  if (data.decision === "REJECT_TO_PREVIOUS") {
    if (!hasPermission(auth.user, "app.ticket.approve")) {
      return NextResponse.json(
        { error: "Chỉ Quản lý / BGĐ mới có quyền trả kế hoạch về bước trước để chỉnh sửa." },
        { status: 403 }
      );
    }
    if (!data.reportSummary || data.reportSummary.length < 5) {
      return NextResponse.json(
        { error: "Bắt buộc nhập lý do yêu cầu chỉnh sửa khi trả về bước trước." },
        { status: 400 }
      );
    }
    const prevStep = Math.max(1, ticket.currentStep - 1);
    const updated = await db.transaction(async (tx) => {
      const [u] = await tx
        .update(appTickets)
        .set({
          currentStep: prevStep,
          status: STEP_STATUS[prevStep] ?? "PROPOSED",
          updatedBy: auth.user.id,
          updatedAt: new Date(),
          version: sql`${appTickets.version} + 1`,
        })
        .where(and(eq(appTickets.id, id), eq(appTickets.version, data.version)))
        .returning();
      if (!u) return null;

      await tx
        .update(appTicketSteps)
        .set({
          status: "PENDING",
          reviewDecision: "REVISION_REQUIRED",
          reviewedBy: auth.user.id,
          reviewedAt: new Date(),
          summary: `[Yêu cầu chỉnh sửa] ${data.reportSummary}`,
        })
        .where(
          and(eq(appTicketSteps.ticketId, id), eq(appTicketSteps.stepNo, ticket.currentStep))
        );

      await writeAuditLog(tx, {
        actorId: auth.user.id,
        action: "APP_GATE_REJECT_REVISION",
        entityType: "APP_TICKET",
        entityId: id,
        reason: data.reportSummary ?? undefined,
        afterJson: { rolledBackToStep: prevStep },
      });
      return u;
    });

    if (!updated) {
      return NextResponse.json({ error: "Phiếu vừa bị cập nhật (409 Conflict)." }, { status: 409 });
    }
    return NextResponse.json({ item: updated });
  }

  if (ticket.currentStep >= 6) {
    return NextResponse.json({ error: "Phiếu đã hoàn tất 6/6 bước." }, { status: 400 });
  }

  const nextStep = ticket.currentStep + 1;
  // Step 6 (customer care / closing) and any future step: proposer, APP engineer or manager only.
  if (
    ![2, 3, 4, 5].includes(nextStep) &&
    !["app.ticket.execute", "app.ticket.propose", "app.ticket.approve"].some((p) => hasPermission(auth.user, p))
  ) {
    return NextResponse.json(
      { error: `Bước ${nextStep} yêu cầu quyền thực hiện phiếu Application.`, code: "FORBIDDEN" },
      { status: 403 }
    );
  }
  if (nextStep === 3 && !hasPermission(auth.user, "app.ticket.approve")) {
    return NextResponse.json(
      { error: "Bước 3 (Duyệt kế hoạch Demo / Xử lý sự cố) yêu cầu quyền Quản lý / BGĐ." },
      { status: 403 }
    );
  }
  if ([2, 4, 5].includes(nextStep) && !hasPermission(auth.user, "app.ticket.execute")) {
    return NextResponse.json(
      { error: "Các bước 2, 4, 5 thuộc thẩm quyền Kỹ sư Application (APP)." },
      { status: 403 }
    );
  }

  const [stepRow] = await db
    .select()
    .from(appTicketSteps)
    .where(and(eq(appTicketSteps.ticketId, id), eq(appTicketSteps.stepNo, nextStep)))
    .limit(1);

  if (STEPS_REQUIRING_EVIDENCE_FILE.has(nextStep) && !stepRow) {
    // Fail closed: an evidence gate without its step record can never be passed.
    return NextResponse.json(
      { error: `Thiếu bản ghi Bước ${nextStep} của phiếu; không thể xác minh bằng chứng.`, code: "APP_STEP_RECORD_MISSING" },
      { status: 409 }
    );
  }
  if (STEPS_REQUIRING_EVIDENCE_FILE.has(nextStep) && stepRow) {
    const files = await db
      .select({ id: fileAttachments.id })
      .from(fileAttachments)
      .where(
        and(
          eq(fileAttachments.entityType, "APP_TICKET_STEP"),
          eq(fileAttachments.entityId, stepRow.id)
        )
      )
      .limit(1);

    if (files.length === 0) {
      return NextResponse.json(
        {
          error: `Stage-Gate Block: Bước ${nextStep} (${stepRow.stepName}) BẮT BUỘC phải tải lên tối thiểu 1 file bằng chứng/biên bản trước khi chuyển bước.`,
          code: "APP_EVIDENCE_FILE_REQUIRED",
        },
        { status: 400 }
      );
    }
  }

  const updated = await db.transaction(async (tx) => {
    const [u] = await tx
      .update(appTickets)
      .set({
        currentStep: nextStep,
        status: STEP_STATUS[nextStep] ?? "IN_PROGRESS",
        assignedAppId: nextStep === 2 ? auth.user.id : ticket.assignedAppId,
        planApprovedBy: nextStep === 3 ? auth.user.id : ticket.planApprovedBy,
        planApprovedAt: nextStep === 3 ? new Date() : ticket.planApprovedAt,
        reportSummary: data.reportSummary ?? ticket.reportSummary,
        updatedBy: auth.user.id,
        updatedAt: new Date(),
        version: sql`${appTickets.version} + 1`,
      })
      .where(and(eq(appTickets.id, id), eq(appTickets.version, data.version)))
      .returning();

    if (!u) return null;

    await tx
      .update(appTicketSteps)
      .set({
        status: "COMPLETED",
        reviewDecision: "APPROVED",
        reviewedBy: nextStep === 3 ? auth.user.id : undefined,
        reviewedAt: nextStep === 3 ? new Date() : undefined,
        completedBy: auth.user.id,
        completedAt: new Date(),
        stepPayloadJson: data.stepPayload ? JSON.stringify(data.stepPayload) : undefined,
        summary: data.reportSummary ?? `Hoàn tất Bước ${nextStep}`,
      })
      .where(and(eq(appTicketSteps.ticketId, id), eq(appTicketSteps.stepNo, nextStep)));

    await writeAuditLog(tx, {
      actorId: auth.user.id,
      action: "APP_TICKET_ADVANCE",
      entityType: "APP_TICKET",
      entityId: id,
      afterJson: { currentStep: u.currentStep, status: u.status },
    });
    return u;
  });

  if (!updated) {
    return NextResponse.json({ error: "Phiếu vừa bị cập nhật (409 Conflict)." }, { status: 409 });
  }

  return NextResponse.json({ item: updated });
}

export const POST = withApi(handlePOST);
