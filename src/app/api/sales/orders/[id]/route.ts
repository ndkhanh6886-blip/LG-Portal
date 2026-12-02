import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { deliverySlips, salesOrders } from "@/db/schema";
import { assertAnyPermission, requireAuth } from "@/lib/auth/rbac";
import { writeAuditLog } from "@/lib/audit";
import { DomainError, assertUuidParam, parseOrThrow, readJson, withApi } from "@/lib/http";
import { SO_APPROVAL_MACHINE, resolveTransition } from "@/lib/workflow";

const patchSoSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("approve"),
    version: z.number().int().min(1),
  }),
  z.object({
    action: z.literal("reject"),
    version: z.number().int().min(1),
    reason: z.string().trim().min(3, "Bắt buộc nhập lý do từ chối (tối thiểu 3 ký tự)."),
  }),
  z.object({
    action: z.literal("cancel"),
    version: z.number().int().min(1),
    reason: z.string().trim().min(3, "Bắt buộc nhập lý do hủy (tối thiểu 3 ký tự)."),
  }),
  z.object({
    action: z.literal("update_notes"),
    version: z.number().int().min(1),
    notes: z.string().max(4000).optional().nullable(),
  }),
]);

async function handlePATCH(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth("sales.so.read");
  if ("errorResponse" in auth) return auth.errorResponse;

  const id = assertUuidParam((await context.params).id, "đơn hàng (SO)");
  const data = parseOrThrow(patchSoSchema, await readJson(req));

  const updated = await db.transaction(async (tx) => {
    // Row lock serialises this change with concurrent PG issuance on the same SO.
    const locked = await tx.execute<{ id: string }>(sql`SELECT id FROM sales_orders WHERE id = ${id} FOR UPDATE`);
    if (locked.rows.length === 0) throw new DomainError("Không tìm thấy đơn hàng (SO).", "NOT_FOUND", 404);
    const [so] = await tx.select().from(salesOrders).where(eq(salesOrders.id, id)).limit(1);
    if (!so) throw new DomainError("Không tìm thấy đơn hàng (SO).", "NOT_FOUND", 404);
    if (so.version !== data.version) {
      throw new DomainError("Đơn hàng vừa bị thay đổi (409 Conflict). Vui lòng tải lại.", "VERSION_CONFLICT", 409);
    }

    let patch: Record<string, unknown> = {};
    let auditReason: string | undefined;

    if (data.action === "approve" || data.action === "reject") {
      const t = resolveTransition(SO_APPROVAL_MACHINE, data.action, so.approvalStatus, `đơn ${so.code}`);
      await assertAnyPermission(
        auth.user,
        [...t.permissions],
        "Chỉ Quản lý / BGĐ mới có quyền duyệt đơn hàng bù / demo.",
        { entityType: "SALES_ORDER", entityId: id }
      );
      if (so.fulfillmentStatus === "CANCELED") {
        throw new DomainError(`Đơn ${so.code} đã hủy, không thể duyệt.`, "SO_CANCELED", 409);
      }
      patch = {
        approvalStatus: t.to,
        approvedBy: auth.user.id,
        approvedAt: new Date(),
        statusReason: data.action === "reject" ? data.reason : undefined,
      };
      auditReason = data.action === "reject" ? data.reason : undefined;
    } else if (data.action === "cancel") {
      await assertAnyPermission(
        auth.user,
        ["sales.so.write", "sales.so.approve"],
        "Không có quyền hủy đơn hàng.",
        { entityType: "SALES_ORDER", entityId: id }
      );
      if (so.fulfillmentStatus !== "UNDELIVERED") {
        throw new DomainError(
          `Không thể hủy đơn ${so.code} ở trạng thái giao hàng ${so.fulfillmentStatus}.`,
          "INVALID_STATE_TRANSITION",
          409
        );
      }
      const [activePg] = await tx
        .select({ id: deliverySlips.id, code: deliverySlips.code })
        .from(deliverySlips)
        .where(and(eq(deliverySlips.salesOrderId, id), sql`${deliverySlips.status} <> 'CANCELED'`))
        .limit(1);
      if (activePg) {
        throw new DomainError(
          `Không thể hủy đơn hàng đã phát sinh Phiếu giao hàng ${activePg.code} đang hiệu lực.`,
          "SO_HAS_ACTIVE_PG",
          409
        );
      }
      patch = { fulfillmentStatus: "CANCELED", isLocked: true, statusReason: data.reason };
      auditReason = data.reason;
    } else {
      await assertAnyPermission(auth.user, ["sales.so.write"], "Không có quyền chỉnh sửa đơn hàng.", {
        entityType: "SALES_ORDER",
        entityId: id,
      });
      if (so.isLocked || so.fulfillmentStatus !== "UNDELIVERED") {
        throw new DomainError(
          "Đơn hàng đã khóa hoặc đã phát sinh giao hàng, không được chỉnh sửa trực tiếp.",
          "SO_LOCKED",
          403
        );
      }
      patch = { notes: data.notes ?? so.notes };
    }

    const [u] = await tx
      .update(salesOrders)
      .set({ ...patch, updatedBy: auth.user.id, updatedAt: new Date(), version: sql`${salesOrders.version} + 1` })
      .where(and(eq(salesOrders.id, id), eq(salesOrders.version, data.version)))
      .returning();
    if (!u) throw new DomainError("Đơn hàng vừa bị thay đổi (409 Conflict).", "VERSION_CONFLICT", 409);

    await writeAuditLog(tx, {
      actorId: auth.user.id,
      action: data.action === "update_notes" ? "SO_UPDATE_NOTES" : `SO_${data.action.toUpperCase()}`,
      entityType: "SALES_ORDER",
      entityId: id,
      reason: auditReason,
      beforeJson: { approvalStatus: so.approvalStatus, fulfillmentStatus: so.fulfillmentStatus },
      afterJson: { approvalStatus: u.approvalStatus, fulfillmentStatus: u.fulfillmentStatus },
    });
    return u;
  });

  return NextResponse.json({ item: updated });
}

export const PATCH = withApi(handlePATCH);
