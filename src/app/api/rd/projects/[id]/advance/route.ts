import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { fileAttachments, rdProjects, rdProjectSteps } from "@/db/schema";
import { hasPermission, requireAuth } from "@/lib/auth/rbac";
import { writeAuditLog } from "@/lib/audit";

const transferChecklistSchema = z.object({
  bomFinalized: z.boolean(),
  sopAssemblyReady: z.boolean(),
  qcSpecReady: z.boolean(),
  legalDossierReady: z.boolean(),
  salesAppReady: z.boolean(),
});

const advanceSchema = z.object({
  version: z.number().int().min(1),
  decision: z.enum(["APPROVE", "REJECT_TO_PREVIOUS"]).default("APPROVE"),
  summary: z.string().trim().optional().nullable(),
  targetProductId: z.string().uuid().optional().nullable(),
  transferChecklist: transferChecklistSchema.optional(),
});

const STEPS_REQUIRING_DHF_FILE = new Set([3, 5, 6, 8, 9]);

const STEP_TO_STATUS: Record<number, string> = {
  1: "PROPOSED",
  2: "FEASIBILITY",
  3: "PLANNING",
  4: "APPROVED",
  5: "RESEARCHING",
  6: "THEORY_REPORT",
  7: "NVL_REQUEST",
  8: "EXPERIMENTING",
  9: "EXP_REPORT",
  10: "COMPLETED",
};

/**
 * ISO 13485:7.3 Stage-Gate Enforcement for 10-step R&D workflow:
 * - Enforces role authority at Gate steps (Step 2 APP, Step 4 Manager/BOD, Step 10 Design Transfer).
 * - Enforces mandatory DHF file attachment on documentary steps (Steps 3, 5, 6, 8, 9).
 * - Supports REJECT_TO_PREVIOUS to send a stage back for revision with audit trail.
 * - At Step 10 (Design Transfer), enforces all 5 DMR checklist items + targetProductId linkage.
 */
export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth("rd.project.read");
  if ("errorResponse" in auth) return auth.errorResponse;

  const { id } = await context.params;
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Dữ liệu JSON không hợp lệ." }, { status: 400 });
  }

  const parsed = advanceSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Dữ liệu chuyển giai đoạn không hợp lệ." }, { status: 400 });
  }

  const data = parsed.data;
  const [proj] = await db.select().from(rdProjects).where(eq(rdProjects.id, id)).limit(1);
  if (!proj) {
    return NextResponse.json({ error: "Không tìm thấy đề tài R&D." }, { status: 404 });
  }

  // Handle Gate Rejection (send back 1 step for revision)
  if (data.decision === "REJECT_TO_PREVIOUS") {
    if (!hasPermission(auth.user, "rd.project.approve")) {
      return NextResponse.json(
        { error: "Chỉ Quản lý / BGĐ mới có quyền trả hồ sơ yêu cầu chỉnh sửa." },
        { status: 403 }
      );
    }
    if (!data.summary || data.summary.length < 5) {
      return NextResponse.json(
        { error: "Bắt buộc nhập lý do yêu cầu chỉnh sửa khi trả lùi giai đoạn." },
        { status: 400 }
      );
    }
    const prevStep = Math.max(1, proj.currentStep - 1);
    const updated = await db.transaction(async (tx) => {
      const [u] = await tx
        .update(rdProjects)
        .set({
          currentStep: prevStep,
          status: STEP_TO_STATUS[prevStep] ?? "PLANNING",
          updatedAt: new Date(),
          version: sql`${rdProjects.version} + 1`,
        })
        .where(and(eq(rdProjects.id, id), eq(rdProjects.version, data.version)))
        .returning();
      if (!u) return null;

      await tx
        .update(rdProjectSteps)
        .set({
          status: "PENDING",
          reviewDecision: "REVISION_REQUIRED",
          reviewedBy: auth.user.id,
          reviewedAt: new Date(),
          summary: `[Yêu cầu chỉnh sửa] ${data.summary}`,
        })
        .where(and(eq(rdProjectSteps.rdProjectId, id), eq(rdProjectSteps.stepNo, proj.currentStep)));

      await writeAuditLog(tx, {
        actorId: auth.user.id,
        action: "RD_GATE_REJECT_REVISION",
        entityType: "RD_PROJECT",
        entityId: id,
        reason: data.summary ?? undefined,
        afterJson: { rolledBackToStep: prevStep },
      });
      return u;
    });

    if (!updated) {
      return NextResponse.json({ error: "Đề tài vừa bị cập nhật (409 Conflict)." }, { status: 409 });
    }
    return NextResponse.json({ item: updated });
  }

  if (proj.currentStep >= 10) {
    return NextResponse.json({ error: "Đề tài R&D đã hoàn tất 10/10 bước và chuyển giao." }, { status: 400 });
  }

  const nextStep = proj.currentStep + 1;

  // Role-based Stage-Gate checks
  if (nextStep === 2 && !hasPermission(auth.user, "app.feasibility.write") && !auth.user.isAdmin) {
    return NextResponse.json(
      { error: "Bước 2 (Đánh giá tính khả thi) thuộc thẩm quyền bộ phận Application (APP)." },
      { status: 403 }
    );
  }
  if (nextStep === 4 && !hasPermission(auth.user, "rd.project.approve")) {
    return NextResponse.json(
      { error: "Bước 4 (Gate Review #1 — Duyệt kế hoạch R&D) yêu cầu quyền Quản lý / BGĐ." },
      { status: 403 }
    );
  }
  if (nextStep === 10 && !hasPermission(auth.user, "rd.project.approve") && !auth.user.isAdmin) {
    return NextResponse.json(
      { error: "Bước 10 (Phê duyệt Chuyển giao R&D → Sản xuất & Kinh doanh) yêu cầu quyền Quản lý / BGĐ." },
      { status: 403 }
    );
  }

  const [stepRow] = await db
    .select()
    .from(rdProjectSteps)
    .where(and(eq(rdProjectSteps.rdProjectId, id), eq(rdProjectSteps.stepNo, nextStep)))
    .limit(1);

  // Enforce mandatory DHF file attachment on documentary stages (3, 5, 6, 8, 9)
  if (STEPS_REQUIRING_DHF_FILE.has(nextStep) && stepRow) {
    const files = await db
      .select({ id: fileAttachments.id })
      .from(fileAttachments)
      .where(
        and(
          eq(fileAttachments.entityType, "RD_PROJECT_STEP"),
          eq(fileAttachments.entityId, stepRow.id)
        )
      )
      .limit(1);

    if (files.length === 0) {
      return NextResponse.json(
        {
          error: `ISO 13485 Gate Block: Bước ${nextStep} (${stepRow.stepName}) BẮT BUỘC phải tải lên tối thiểu 1 hồ sơ DHF đính kèm trước khi qua giai đoạn.`,
          code: "DHF_ATTACHMENT_REQUIRED",
        },
        { status: 400 }
      );
    }
  }

  // Enforce mandatory 5-item Design Transfer DMR checklist at Step 10
  if (nextStep === 10) {
    const cl = data.transferChecklist;
    const effectiveProdId = data.targetProductId ?? proj.targetProductId;
    if (
      !effectiveProdId ||
      !cl ||
      !cl.bomFinalized ||
      !cl.sopAssemblyReady ||
      !cl.qcSpecReady ||
      !cl.legalDossierReady ||
      !cl.salesAppReady
    ) {
      return NextResponse.json(
        {
          error:
            "Chặn Chuyển giao (Design Transfer): Bắt buộc liên kết mã Sản phẩm thương mại và xác nhận đủ 5 hạng mục DMR (BOM, SOP Lắp ráp, Tiêu chuẩn QC, Hồ sơ Pháp chế TBYT, Tài liệu Kinh doanh/APP).",
          code: "DESIGN_TRANSFER_INCOMPLETE",
        },
        { status: 400 }
      );
    }
  }

  const updated = await db.transaction(async (tx) => {
    const [u] = await tx
      .update(rdProjects)
      .set({
        currentStep: nextStep,
        status: STEP_TO_STATUS[nextStep] ?? "RESEARCHING",
        targetProductId: data.targetProductId ?? proj.targetProductId,
        transferStatus: nextStep === 10 ? "TRANSFERRED" : nextStep === 9 ? "READY_FOR_TRANSFER" : proj.transferStatus,
        transferChecklistJson: data.transferChecklist ?? proj.transferChecklistJson,
        updatedAt: new Date(),
        version: sql`${rdProjects.version} + 1`,
      })
      .where(and(eq(rdProjects.id, id), eq(rdProjects.version, data.version)))
      .returning();

    if (!u) return null;

    await tx
      .update(rdProjectSteps)
      .set({
        status: "COMPLETED",
        reviewDecision: "APPROVED",
        reviewedBy: [4, 10].includes(nextStep) ? auth.user.id : undefined,
        reviewedAt: [4, 10].includes(nextStep) ? new Date() : undefined,
        completedBy: auth.user.id,
        completedAt: new Date(),
        summary: data.summary ?? `Hoàn tất Bước ${nextStep}`,
      })
      .where(and(eq(rdProjectSteps.rdProjectId, id), eq(rdProjectSteps.stepNo, nextStep)));

    await writeAuditLog(tx, {
      actorId: auth.user.id,
      action: nextStep === 10 ? "RD_DESIGN_TRANSFER_APPROVED" : "RD_STEP_ADVANCE",
      entityType: "RD_PROJECT",
      entityId: id,
      afterJson: {
        stepNo: nextStep,
        status: u.status,
        transferStatus: u.transferStatus,
      },
    });
    return u;
  });

  if (!updated) {
    return NextResponse.json({ error: "Đề tài vừa bị cập nhật (409 Conflict)." }, { status: 409 });
  }

  return NextResponse.json({ item: updated });
}
