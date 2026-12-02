import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { productionOrders, productionOrderStageLogs } from "@/db/schema";
import { assertAnyPermission, requireAuth } from "@/lib/auth/rbac";
import { writeAuditLog } from "@/lib/audit";
import { DomainError, assertUuidParam, parseOrThrow, readJson, withApi } from "@/lib/http";
import { LSX_ACTIVE_STAGES, LSX_MACHINE, resolveTransition } from "@/lib/workflow";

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
  technicianName: z.string().trim().max(200).optional().nullable(),
  componentLotTrace: z.string().trim().max(4000).optional().nullable(),
  checklistNotes: z.string().trim().max(4000).optional().nullable(),
  reworkReason: z.string().trim().max(2000).optional().nullable(),
  serialNumbers: z.array(z.string().trim().min(1).max(80)).max(10000).optional(),
  /** Deprecated: DHR rules are always enforced server-side; kept so older clients still parse. */
  enforceDhr: z.boolean().optional(),
  notes: z.string().max(4000).optional().nullable(),
});

type MachineAction = keyof typeof LSX_MACHINE;

/** Rework sends the LSX back exactly one stage. */
const PREV_STAGE: Record<string, string> = {
  ELECTRICAL: "MECHANICAL",
  ASSEMBLED: "ELECTRICAL",
  IN_QC: "ASSEMBLED",
};

function normaliseSerials(list: string[]): string[] {
  const out = list.map((s) => s.trim().toUpperCase()).filter(Boolean);
  const seen = new Set<string>();
  for (const s of out) {
    if (seen.has(s)) {
      throw new DomainError(`Số Serial bị trùng trong danh sách: ${s}.`, "DUPLICATE_SERIAL", 400);
    }
    seen.add(s);
  }
  return out;
}

async function handlePATCH(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth("assembly.lsx.read");
  if ("errorResponse" in auth) return auth.errorResponse;

  const id = assertUuidParam((await context.params).id, "Lệnh sản xuất");
  const data = parseOrThrow(patchLsxSchema, await readJson(req), "Yêu cầu không hợp lệ.");
  const { action, version, notes, stageCode, technicianName, componentLotTrace, checklistNotes, reworkReason } = data;

  const updated = await db.transaction(async (tx) => {
    const locked = await tx.execute<{ id: string }>(sql`SELECT id FROM production_orders WHERE id = ${id} FOR UPDATE`);
    if (locked.rows.length === 0) throw new DomainError("Không tìm thấy Lệnh sản xuất.", "NOT_FOUND", 404);
    const [existing] = await tx.select().from(productionOrders).where(eq(productionOrders.id, id)).limit(1);
    if (!existing) throw new DomainError("Không tìm thấy Lệnh sản xuất.", "NOT_FOUND", 404);
    if (existing.version !== version) {
      throw new DomainError("Lệnh sản xuất vừa bị thay đổi (409 Conflict). Vui lòng tải lại.", "VERSION_CONFLICT", 409);
    }

    const serials =
      data.serialNumbers !== undefined ? normaliseSerials(data.serialNumbers) : existing.serialNumbers;
    if (serials.length > Number(existing.plannedQty)) {
      throw new DomainError(
        `Số lượng Serial (${serials.length}) vượt số lượng kế hoạch LSX (${Number(existing.plannedQty)}).`,
        "SERIAL_EXCEEDS_PLANNED",
        400
      );
    }

    const bump = {
      updatedBy: auth.user.id,
      updatedAt: new Date(),
      version: sql`${productionOrders.version} + 1`,
    };
    const guard = and(eq(productionOrders.id, id), eq(productionOrders.version, version));

    if (action === "return_rework") {
      await assertAnyPermission(auth.user, ["assembly.lsx.write"], "Không có quyền cập nhật tiến độ Lắp ráp.", {
        entityType: "PRODUCTION_ORDER",
        entityId: id,
      });
      if (!reworkReason || reworkReason.length < 5) {
        throw new DomainError(
          "Bắt buộc nhập lý do lỗi lắp ráp khi trả về công đoạn trước (tối thiểu 5 ký tự).",
          "REASON_REQUIRED",
          400
        );
      }
      const prevStage = PREV_STAGE[existing.stageStatus];
      if (!prevStage) {
        throw new DomainError(
          `Không thể trả về công đoạn trước khi LSX đang ở trạng thái ${existing.stageStatus}.`,
          "INVALID_STATE_TRANSITION",
          409
        );
      }
      const [u] = await tx.update(productionOrders).set({ stageStatus: prevStage, ...bump }).where(guard).returning();
      if (!u) throw new DomainError("Lệnh sản xuất vừa bị thay đổi (409 Conflict).", "VERSION_CONFLICT", 409);
      await tx
        .insert(productionOrderStageLogs)
        .values({ productionOrderId: id, stageCode: prevStage, status: "REWORK", reworkReason })
        .onConflictDoUpdate({
          target: [productionOrderStageLogs.productionOrderId, productionOrderStageLogs.stageCode],
          set: { status: "REWORK", reworkReason },
        });
      await writeAuditLog(tx, {
        actorId: auth.user.id,
        action: "LSX_RETURN_REWORK",
        entityType: "PRODUCTION_ORDER",
        entityId: id,
        reason: reworkReason,
        beforeJson: { stageStatus: existing.stageStatus },
        afterJson: { stageStatus: prevStage },
      });
      return u;
    }

    if (action === "save_stage") {
      await assertAnyPermission(auth.user, ["assembly.lsx.write"], "Không có quyền cập nhật tiến độ Lắp ráp.", {
        entityType: "PRODUCTION_ORDER",
        entityId: id,
      });
      if (!(LSX_ACTIVE_STAGES as readonly string[]).includes(existing.stageStatus)) {
        throw new DomainError(
          `LSX đang ở trạng thái ${existing.stageStatus}, không thể cập nhật hồ sơ công đoạn.`,
          "LSX_NOT_ACTIVE",
          409
        );
      }
      const targetStage = stageCode ?? "MECHANICAL";
      const [u] = await tx.update(productionOrders).set({ serialNumbers: serials, ...bump }).where(guard).returning();
      if (!u) throw new DomainError("Lệnh sản xuất vừa bị thay đổi (409 Conflict).", "VERSION_CONFLICT", 409);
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
      await writeAuditLog(tx, {
        actorId: auth.user.id,
        action: "LSX_SAVE_STAGE",
        entityType: "PRODUCTION_ORDER",
        entityId: id,
        afterJson: { stageCode: targetStage, serialCount: serials.length },
      });
      return u;
    }

    const t = resolveTransition(LSX_MACHINE, action as MachineAction, existing.stageStatus, `LSX ${existing.code}`);
    await assertAnyPermission(
      auth.user,
      [...t.permissions],
      action === "approve" || action === "cancel"
        ? "Quy định Lộc Giang: Chỉ Quản lý / BGĐ mới có quyền duyệt hoặc hủy Lệnh sản xuất (LSX)."
        : "Không có quyền cập nhật tiến độ Lắp ráp.",
      { entityType: "PRODUCTION_ORDER", entityId: id }
    );

    if (action === "cancel" && (!notes || notes.trim().length < 3)) {
      throw new DomainError("Bắt buộc nhập lý do khi từ chối / hủy Lệnh sản xuất.", "REASON_REQUIRED", 400);
    }
    // ISO 13485 DHR: serials are mandatory before handing the build over to QC (always enforced).
    if (action === "handover_qc" && serials.length === 0) {
      throw new DomainError(
        "Chuẩn DHR ISO 13485: Bắt buộc khai báo danh sách Số Serial thiết bị đã lắp ráp trước khi bàn giao sang QC.",
        "DHR_SERIAL_REQUIRED",
        400
      );
    }

    const [u] = await tx
      .update(productionOrders)
      .set({
        stageStatus: t.to,
        serialNumbers: serials,
        rejectionReason: action === "cancel" ? notes!.trim() : undefined,
        approvedBy: action === "approve" ? auth.user.id : undefined,
        approvedAt: action === "approve" ? new Date() : undefined,
        notes: action === "cancel" ? undefined : (notes ?? undefined),
        ...bump,
      })
      .where(guard)
      .returning();
    if (!u) throw new DomainError("Lệnh sản xuất vừa bị thay đổi (409 Conflict).", "VERSION_CONFLICT", 409);

    if (["MECHANICAL", "ELECTRICAL", "ASSEMBLED", "IN_QC"].includes(t.to)) {
      const log = {
        status: "DONE",
        technicianName: technicianName || auth.user.fullName,
        componentLotTrace: componentLotTrace || null,
        checklistNotes: checklistNotes || notes || null,
        reworkReason: null,
        completedBy: auth.user.id,
        completedAt: new Date(),
      };
      await tx
        .insert(productionOrderStageLogs)
        .values({ productionOrderId: id, stageCode: t.to, ...log })
        .onConflictDoUpdate({
          target: [productionOrderStageLogs.productionOrderId, productionOrderStageLogs.stageCode],
          set: log,
        });
    }

    await writeAuditLog(tx, {
      actorId: auth.user.id,
      action: `LSX_${action.toUpperCase()}`,
      entityType: "PRODUCTION_ORDER",
      entityId: id,
      reason: action === "cancel" ? notes!.trim() : undefined,
      beforeJson: { stageStatus: existing.stageStatus },
      afterJson: { stageStatus: u.stageStatus, version: u.version, serialCount: serials.length },
    });
    return u;
  });

  return NextResponse.json({ item: updated });
}

export const PATCH = withApi(handlePATCH);
