import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { productionOrders, productionOrderStageLogs } from "@/db/schema";
import { hasPermission, requireAuth } from "@/lib/auth/rbac";
import { writeAuditLog } from "@/lib/audit";

const patchLsxSchema = z.object({
  version: z.number().int().min(1),
  action: z.enum([
    "approve",
    "start_mechanical",
    "start_electrical",
    "mark_assembled",
    "handover_qc",
    "return_rework",
    "save_stage",
    "cancel",
  ]),
  stageCode: z.enum(["MECHANICAL", "ELECTRICAL", "ASSEMBLED", "IN_QC"]).optional(),
  technicianName: z.string().trim().optional().nullable(),
  componentLotTrace: z.string().trim().optional().nullable(),
  checklistNotes: z.string().trim().optional().nullable(),
  reworkReason: z.string().trim().optional().nullable(),
  serialNumbers: z.array(z.string().trim().min(1)).optional(),
  enforceDhr: z.boolean().optional(),
  notes: z.string().optional().nullable(),
});

const ACTION_TO_STAGE: Record<string, string> = {
  approve: "APPROVED",
  start_mechanical: "MECHANICAL",
  start_electrical: "ELECTRICAL",
  mark_assembled: "ASSEMBLED",
  handover_qc: "IN_QC",
  cancel: "CANCELED",
};

const PREV_STAGE: Record<string, string> = {
  ELECTRICAL: "MECHANICAL",
  ASSEMBLED: "ELECTRICAL",
  IN_QC: "ASSEMBLED",
};

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth("assembly.lsx.read");
  if ("errorResponse" in auth) return auth.errorResponse;

  const { id } = await context.params;
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Dữ liệu JSON không hợp lệ." }, { status: 400 });
  }

  const parsed = patchLsxSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Yêu cầu không hợp lệ." },
      { status: 400 }
    );
  }

  const {
    action,
    version,
    notes,
    stageCode,
    technicianName,
    componentLotTrace,
    checklistNotes,
    reworkReason,
    serialNumbers,
    enforceDhr,
  } = parsed.data;

  // Confirmed Loc Giang rule: ONLY Manager / BOD / Admin can approve or cancel Production Orders (LSX)
  if (action === "approve" || action === "cancel") {
    if (!hasPermission(auth.user, "assembly.lsx.approve")) {
      return NextResponse.json(
        {
          error: "Quy định Lộc Giang: Chỉ Quản lý / BGĐ mới có quyền duyệt hoặc hủy Lệnh sản xuất (LSX).",
          code: "MANAGER_APPROVAL_REQUIRED",
        },
        { status: 403 }
      );
    }
  } else if (!hasPermission(auth.user, "assembly.lsx.write")) {
    return NextResponse.json({ error: "Không có quyền cập nhật tiến độ Lắp ráp." }, { status: 403 });
  }

  const [existing] = await db
    .select()
    .from(productionOrders)
    .where(eq(productionOrders.id, id))
    .limit(1);
  if (!existing) {
    return NextResponse.json({ error: "Không tìm thấy Lệnh sản xuất." }, { status: 404 });
  }

  if (action === "cancel" && (!notes || notes.trim().length < 3) && enforceDhr) {
    return NextResponse.json(
      { error: "Bắt buộc nhập lý do khi từ chối / hủy Lệnh sản xuất." },
      { status: 400 }
    );
  }

  if (action === "return_rework") {
    if (!reworkReason || reworkReason.trim().length < 5) {
      return NextResponse.json(
        { error: "Bắt buộc nhập lý do lỗi lắp ráp khi trả về công đoạn trước (tối thiểu 5 ký tự)." },
        { status: 400 }
      );
    }
    const prevStage = PREV_STAGE[existing.stageStatus] ?? "MECHANICAL";
    const updated = await db.transaction(async (tx) => {
      const [u] = await tx
        .update(productionOrders)
        .set({
          stageStatus: prevStage,
          updatedBy: auth.user.id,
          updatedAt: new Date(),
          version: sql`${productionOrders.version} + 1`,
        })
        .where(and(eq(productionOrders.id, id), eq(productionOrders.version, version)))
        .returning();
      if (!u) return null;

      await tx
        .insert(productionOrderStageLogs)
        .values({
          productionOrderId: id,
          stageCode: prevStage,
          status: "REWORK",
          reworkReason: reworkReason.trim(),
        })
        .onConflictDoUpdate({
          target: [productionOrderStageLogs.productionOrderId, productionOrderStageLogs.stageCode],
          set: { status: "REWORK", reworkReason: reworkReason.trim() },
        });

      await writeAuditLog(tx, {
        actorId: auth.user.id,
        action: "LSX_RETURN_REWORK",
        entityType: "PRODUCTION_ORDER",
        entityId: id,
        beforeJson: { stageStatus: existing.stageStatus },
        afterJson: { stageStatus: prevStage, reworkReason: reworkReason.trim() },
      });
      return u;
    });

    if (!updated) {
      return NextResponse.json(
        { error: "Lệnh sản xuất vừa bị thay đổi (409 Conflict). Vui lòng tải lại." },
        { status: 409 }
      );
    }
    return NextResponse.json({ item: updated });
  }

  if (action === "save_stage") {
    const targetStage = stageCode ?? "MECHANICAL";
    const updated = await db.transaction(async (tx) => {
      const [u] = await tx
        .update(productionOrders)
        .set({
          serialNumbers: serialNumbers ?? existing.serialNumbers,
          updatedBy: auth.user.id,
          updatedAt: new Date(),
          version: sql`${productionOrders.version} + 1`,
        })
        .where(and(eq(productionOrders.id, id), eq(productionOrders.version, version)))
        .returning();
      if (!u) return null;

      await tx
        .insert(productionOrderStageLogs)
        .values({
          productionOrderId: id,
          stageCode: targetStage,
          status: "PENDING",
          technicianName: technicianName || null,
          componentLotTrace: componentLotTrace || null,
          checklistNotes: checklistNotes || null,
        })
        .onConflictDoUpdate({
          target: [productionOrderStageLogs.productionOrderId, productionOrderStageLogs.stageCode],
          set: {
            technicianName: technicianName || null,
            componentLotTrace: componentLotTrace || null,
            checklistNotes: checklistNotes || null,
          },
        });
      return u;
    });

    if (!updated) {
      return NextResponse.json(
        { error: "Lệnh sản xuất vừa bị thay đổi (409 Conflict). Vui lòng tải lại." },
        { status: 409 }
      );
    }
    return NextResponse.json({ item: updated });
  }

  const nextStage = ACTION_TO_STAGE[action]!;
  const mergedSerials = serialNumbers && serialNumbers.length > 0 ? serialNumbers : existing.serialNumbers;

  if (action === "handover_qc" && enforceDhr && mergedSerials.length === 0) {
    return NextResponse.json(
      {
        error:
          "Chuẩn DHR ISO 13485: Bắt buộc khai báo danh sách Số Serial thiết bị đã lắp ráp trước khi bàn giao sang QC.",
        code: "DHR_SERIAL_REQUIRED",
      },
      { status: 400 }
    );
  }

  const updated = await db.transaction(async (tx) => {
    const [u] = await tx
      .update(productionOrders)
      .set({
        stageStatus: nextStage,
        serialNumbers: mergedSerials,
        rejectionReason: action === "cancel" ? notes ?? null : undefined,
        approvedBy: action === "approve" ? auth.user.id : undefined,
        approvedAt: action === "approve" ? new Date() : undefined,
        notes: notes ?? undefined,
        updatedBy: auth.user.id,
        updatedAt: new Date(),
        version: sql`${productionOrders.version} + 1`,
      })
      .where(and(eq(productionOrders.id, id), eq(productionOrders.version, version)))
      .returning();

    if (!u) return null;

    if (["MECHANICAL", "ELECTRICAL", "ASSEMBLED", "IN_QC"].includes(nextStage)) {
      await tx
        .insert(productionOrderStageLogs)
        .values({
          productionOrderId: id,
          stageCode: nextStage,
          status: "DONE",
          technicianName: technicianName || auth.user.fullName,
          componentLotTrace: componentLotTrace || null,
          checklistNotes: checklistNotes || notes || null,
          reworkReason: null,
          completedBy: auth.user.id,
          completedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: [productionOrderStageLogs.productionOrderId, productionOrderStageLogs.stageCode],
          set: {
            status: "DONE",
            technicianName: technicianName || auth.user.fullName,
            componentLotTrace: componentLotTrace || null,
            checklistNotes: checklistNotes || notes || null,
            reworkReason: null,
            completedBy: auth.user.id,
            completedAt: new Date(),
          },
        });
    }

    await writeAuditLog(tx, {
      actorId: auth.user.id,
      action: `LSX_${action.toUpperCase()}`,
      entityType: "PRODUCTION_ORDER",
      entityId: id,
      afterJson: { stageStatus: u.stageStatus, version: u.version, serialCount: mergedSerials.length },
    });

    return u;
  });

  if (!updated) {
    return NextResponse.json(
      { error: "Lệnh sản xuất vừa bị thay đổi (409 Conflict). Vui lòng tải lại." },
      { status: 409 }
    );
  }

  return NextResponse.json({ item: updated });
}
