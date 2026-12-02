import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { deliverySlips, salesOrders } from "@/db/schema";
import { hasPermission, requireAuth } from "@/lib/auth/rbac";
import { writeAuditLog } from "@/lib/audit";

const patchSoSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("approve"),
    version: z.number().int().min(1),
  }),
  z.object({
    action: z.literal("reject"),
    version: z.number().int().min(1),
    reason: z.string().trim().min(1),
  }),
  z.object({
    action: z.literal("cancel"),
    version: z.number().int().min(1),
    reason: z.string().trim().min(1),
  }),
  z.object({
    action: z.literal("update_notes"),
    version: z.number().int().min(1),
    notes: z.string().optional().nullable(),
  }),
]);

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth("sales.so.read");
  if ("errorResponse" in auth) return auth.errorResponse;

  const { id } = await context.params;
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Dữ liệu JSON không hợp lệ." }, { status: 400 });
  }

  const parsed = patchSoSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Yêu cầu không hợp lệ." },
      { status: 400 }
    );
  }

  const [existing] = await db.select().from(salesOrders).where(eq(salesOrders.id, id)).limit(1);
  if (!existing) {
    return NextResponse.json({ error: "Không tìm thấy đơn hàng (SO)." }, { status: 404 });
  }

  const data = parsed.data;

  if (data.action === "approve" || data.action === "reject") {
    if (!hasPermission(auth.user, "sales.so.approve")) {
      return NextResponse.json(
        { error: "Chỉ Quản lý / BGĐ mới có quyền duyệt đơn hàng bù / demo." },
        { status: 403 }
      );
    }
    const [updated] = await db
      .update(salesOrders)
      .set({
        approvalStatus: data.action === "approve" ? "APPROVED" : "REJECTED",
        notes: data.action === "reject" ? data.reason : undefined,
        approvedBy: auth.user.id,
        approvedAt: new Date(),
        updatedBy: auth.user.id,
        updatedAt: new Date(),
        version: sql`${salesOrders.version} + 1`,
      })
      .where(and(eq(salesOrders.id, id), eq(salesOrders.version, data.version)))
      .returning();

    if (!updated) {
      return NextResponse.json({ error: "Đơn hàng vừa bị thay đổi (409 Conflict)." }, { status: 409 });
    }

    await writeAuditLog(db, {
      actorId: auth.user.id,
      action: data.action === "approve" ? "SO_APPROVE" : "SO_REJECT",
      entityType: "SALES_ORDER",
      entityId: id,
      reason: data.action === "reject" ? data.reason : undefined,
      afterJson: { approvalStatus: updated.approvalStatus },
    });
    return NextResponse.json({ item: updated });
  }

  if (data.action === "cancel") {
    if (!hasPermission(auth.user, "sales.so.write") && !hasPermission(auth.user, "sales.so.approve")) {
      return NextResponse.json({ error: "Không có quyền hủy đơn hàng." }, { status: 403 });
    }
    // Block cancel/delete if active delivery slips already exist
    const [activePg] = await db
      .select({ id: deliverySlips.id })
      .from(deliverySlips)
      .where(and(eq(deliverySlips.salesOrderId, id), sql`${deliverySlips.status} <> 'CANCELED'`))
      .limit(1);

    if (activePg) {
      return NextResponse.json(
        { error: "Không thể hủy đơn hàng đã phát sinh Phiếu giao hàng (PG) đang hiệu lực." },
        { status: 409 }
      );
    }

    const [updated] = await db
      .update(salesOrders)
      .set({
        fulfillmentStatus: "CANCELED",
        isLocked: true,
        updatedBy: auth.user.id,
        updatedAt: new Date(),
        version: sql`${salesOrders.version} + 1`,
      })
      .where(and(eq(salesOrders.id, id), eq(salesOrders.version, data.version)))
      .returning();

    if (!updated) {
      return NextResponse.json({ error: "Đơn hàng vừa bị thay đổi (409 Conflict)." }, { status: 409 });
    }

    await writeAuditLog(db, {
      actorId: auth.user.id,
      action: "SO_CANCEL",
      entityType: "SALES_ORDER",
      entityId: id,
      reason: data.reason,
    });
    return NextResponse.json({ item: updated });
  }

  // update_notes — blocked if locked/delivered
  if (existing.isLocked || existing.fulfillmentStatus !== "UNDELIVERED") {
    return NextResponse.json(
      { error: "Đơn hàng đã khóa hoặc đã phát sinh giao hàng, không được chỉnh sửa trực tiếp." },
      { status: 403 }
    );
  }

  const [updated] = await db
    .update(salesOrders)
    .set({
      notes: data.notes ?? existing.notes,
      updatedBy: auth.user.id,
      updatedAt: new Date(),
      version: sql`${salesOrders.version} + 1`,
    })
    .where(and(eq(salesOrders.id, id), eq(salesOrders.version, data.version)))
    .returning();

  if (!updated) {
    return NextResponse.json({ error: "Đơn hàng vừa bị thay đổi (409 Conflict)." }, { status: 409 });
  }
  return NextResponse.json({ item: updated });
}
