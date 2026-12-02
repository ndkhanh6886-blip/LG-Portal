import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { purchaseOrders } from "@/db/schema";
import { hasPermission, requireAuth } from "@/lib/auth/rbac";
import { writeAuditLog } from "@/lib/audit";

const patchPoSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("mark_ordered"),
    version: z.number().int().min(1),
    expectedDeliveryDate: z.string().optional().nullable(),
    notes: z.string().optional().nullable(),
  }),
  z.object({
    action: z.literal("mark_partial_received"),
    version: z.number().int().min(1),
    notes: z.string().optional().nullable(),
  }),
  z.object({
    action: z.literal("mark_completed"),
    version: z.number().int().min(1),
    notes: z.string().optional().nullable(),
  }),
  z.object({
    action: z.literal("update_progress"),
    version: z.number().int().min(1),
    expectedDeliveryDate: z.string().optional().nullable(),
    notes: z.string().trim().min(1, "Vui lòng nhập nội dung cập nhật tiến độ giao hàng."),
  }),
  z.object({ action: z.literal("approve"), version: z.number().int().min(1) }),
  z.object({
    action: z.literal("cancel"),
    version: z.number().int().min(1),
    reason: z.string().trim().min(2, "Vui lòng nhập lý do hủy PO."),
  }),
]);

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth("procurement.po.read");
  if ("errorResponse" in auth) return auth.errorResponse;

  const { id } = await context.params;
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Dữ liệu JSON không hợp lệ." }, { status: 400 });
  }

  const parsed = patchPoSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Yêu cầu không hợp lệ." },
      { status: 400 }
    );
  }

  const data = parsed.data;
  if (data.action === "approve" && !hasPermission(auth.user, "procurement.po.approve")) {
    return NextResponse.json(
      { error: "Chỉ Quản lý / BGĐ mới có quyền duyệt PO." },
      { status: 403 }
    );
  }
  if (
    data.action !== "approve" &&
    !hasPermission(auth.user, "procurement.po.write") &&
    !hasPermission(auth.user, "procurement.po.approve")
  ) {
    return NextResponse.json({ error: "Không có quyền cập nhật trạng thái PO." }, { status: 403 });
  }

  const [existing] = await db
    .select()
    .from(purchaseOrders)
    .where(eq(purchaseOrders.id, id))
    .limit(1);
  if (!existing) {
    return NextResponse.json({ error: "Không tìm thấy Đơn mua hàng (PO)." }, { status: 404 });
  }

  const nextStatus =
    data.action === "cancel"
      ? "CANCELED"
      : data.action === "mark_partial_received"
        ? "PARTIAL_RECEIVED"
        : data.action === "mark_completed"
          ? "COMPLETED"
          : data.action === "update_progress"
            ? existing.status
            : "ORDERED";

  const nextNotes =
    data.action === "cancel"
      ? `Đã hủy: ${data.reason}`
      : "notes" in data && data.notes
        ? data.notes
        : undefined;

  const nextEta =
    "expectedDeliveryDate" in data && data.expectedDeliveryDate
      ? data.expectedDeliveryDate
      : undefined;

  const [updated] = await db
    .update(purchaseOrders)
    .set({
      status: nextStatus,
      expectedDeliveryDate: nextEta ?? undefined,
      notes: nextNotes,
      approvedBy: data.action === "approve" ? auth.user.id : undefined,
      approvedAt: data.action === "approve" ? new Date() : undefined,
      updatedBy: auth.user.id,
      updatedAt: new Date(),
      version: sql`${purchaseOrders.version} + 1`,
    })
    .where(and(eq(purchaseOrders.id, id), eq(purchaseOrders.version, data.version)))
    .returning();

  if (!updated) {
    return NextResponse.json({ error: "PO vừa bị thay đổi (409 Conflict)." }, { status: 409 });
  }

  await writeAuditLog(db, {
    actorId: auth.user.id,
    action: `PO_${data.action.toUpperCase()}`,
    entityType: "PURCHASE_ORDER",
    entityId: id,
    reason: "reason" in data ? data.reason : nextNotes,
    beforeJson: { status: existing.status },
    afterJson: { status: updated.status, expectedDeliveryDate: updated.expectedDeliveryDate },
  });

  return NextResponse.json({ item: updated });
}
