import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { purchaseRequestItems, purchaseRequests } from "@/db/schema";
import { assertAnyPermission, canActForDepartment, hasPermission, requireAuth } from "@/lib/auth/rbac";
import { writeAuditLog } from "@/lib/audit";
import { DomainError, assertUuidParam, parseOrThrow, readJson, withApi } from "@/lib/http";
import { PR_MACHINE, resolveTransition } from "@/lib/workflow";

const patchPrSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("submit"), version: z.number().int().min(1) }),
  z.object({ action: z.literal("approve"), version: z.number().int().min(1) }),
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
]);

/**
 * PR state machine: DRAFT/REJECTED --submit--> SUBMITTED --approve/reject--> APPROVED/REJECTED;
 * cancel allowed before anything was issued or ordered. Approval: Manager / BOD only.
 * Submit / cancel: the requester or someone of the requesting department (or an approver).
 */
async function handlePATCH(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth("procurement.pr.read");
  if ("errorResponse" in auth) return auth.errorResponse;

  const id = assertUuidParam((await context.params).id, "phiếu đề xuất (PR)");
  const data = parseOrThrow(patchPrSchema, await readJson(req));

  const updated = await db.transaction(async (tx) => {
    const locked = await tx.execute<{ id: string }>(
      sql`SELECT id FROM purchase_requests WHERE id = ${id} FOR UPDATE`
    );
    if (locked.rows.length === 0) throw new DomainError("Không tìm thấy PR.", "NOT_FOUND", 404);
    const [pr] = await tx.select().from(purchaseRequests).where(eq(purchaseRequests.id, id)).limit(1);
    if (!pr) throw new DomainError("Không tìm thấy PR.", "NOT_FOUND", 404);
    if (pr.version !== data.version) {
      throw new DomainError("Phiếu PR vừa bị cập nhật bởi người khác (409 Conflict).", "VERSION_CONFLICT", 409);
    }

    const t = resolveTransition(PR_MACHINE, data.action, pr.status, `PR ${pr.code}`);
    await assertAnyPermission(
      auth.user,
      [...t.permissions],
      data.action === "approve" || data.action === "reject"
        ? "Quy định Lộc Giang: Chỉ Quản lý / BGĐ mới có quyền duyệt Phiếu đề xuất (PR)."
        : "Bạn không có quyền thực hiện thao tác này trên PR.",
      { entityType: "PURCHASE_REQUEST", entityId: id }
    );

    if (data.action === "submit" || data.action === "cancel") {
      const isOwner = pr.createdBy === auth.user.id || canActForDepartment(auth.user, pr.departmentId);
      if (!isOwner && !hasPermission(auth.user, "procurement.pr.approve")) {
        throw new DomainError(
          "Chỉ người lập / bộ phận đề xuất (hoặc Quản lý) mới được gửi hoặc hủy PR này.",
          "NOT_PR_OWNER",
          403
        );
      }
    }

    if (data.action === "cancel") {
      const lines = await tx
        .select()
        .from(purchaseRequestItems)
        .where(eq(purchaseRequestItems.purchaseRequestId, id));
      if (lines.some((l) => Number(l.issuedQty) > 0 || Number(l.orderedQty) > 0)) {
        throw new DomainError(
          `Không thể hủy ${pr.code}: đã phát sinh cấp NVL hoặc đặt mua (PO) theo phiếu này.`,
          "PR_IN_USE",
          409
        );
      }
    }

    const [u] = await tx
      .update(purchaseRequests)
      .set({
        status: t.to,
        statusReason: data.action === "reject" || data.action === "cancel" ? data.reason : undefined,
        approvedBy: data.action === "approve" ? auth.user.id : undefined,
        approvedAt: data.action === "approve" ? new Date() : undefined,
        updatedBy: auth.user.id,
        updatedAt: new Date(),
        version: sql`${purchaseRequests.version} + 1`,
      })
      .where(and(eq(purchaseRequests.id, id), eq(purchaseRequests.version, data.version)))
      .returning();
    if (!u) throw new DomainError("Phiếu PR vừa bị cập nhật bởi người khác (409 Conflict).", "VERSION_CONFLICT", 409);

    await writeAuditLog(tx, {
      actorId: auth.user.id,
      action: `PR_${data.action.toUpperCase()}`,
      entityType: "PURCHASE_REQUEST",
      entityId: id,
      reason: "reason" in data ? data.reason : undefined,
      beforeJson: { status: pr.status },
      afterJson: { status: u.status },
    });
    return u;
  });

  return NextResponse.json({ item: updated });
}

export const PATCH = withApi(handlePATCH);
