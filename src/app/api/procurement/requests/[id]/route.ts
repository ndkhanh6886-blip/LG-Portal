import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { purchaseRequests } from "@/db/schema";
import { hasPermission, requireAuth } from "@/lib/auth/rbac";
import { writeAuditLog } from "@/lib/audit";

const patchPrSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("submit"), version: z.number().int().min(1) }),
  z.object({ action: z.literal("approve"), version: z.number().int().min(1) }),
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
]);

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth("procurement.pr.read");
  if ("errorResponse" in auth) return auth.errorResponse;

  const { id } = await context.params;
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Dữ liệu JSON không hợp lệ." }, { status: 400 });
  }

  const parsed = patchPrSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Yêu cầu không hợp lệ." },
      { status: 400 }
    );
  }

  const data = parsed.data;
  if (data.action === "approve" || data.action === "reject") {
    // Confirmed Loc Giang rule: ONLY Manager / BOD / Admin can approve PR
    if (!hasPermission(auth.user, "procurement.pr.approve")) {
      return NextResponse.json(
        {
          error: "Quy định Lộc Giang: Chỉ Quản lý / BGĐ mới có quyền duyệt Phiếu đề xuất (PR).",
          code: "MANAGER_APPROVAL_REQUIRED",
        },
        { status: 403 }
      );
    }
  }

  const nextStatus =
    data.action === "submit"
      ? "SUBMITTED"
      : data.action === "approve"
        ? "APPROVED"
        : data.action === "reject"
          ? "REJECTED"
          : "CANCELED";

  const [updated] = await db
    .update(purchaseRequests)
    .set({
      status: nextStatus,
      notes: data.action === "reject" || data.action === "cancel" ? data.reason : undefined,
      approvedBy: data.action === "approve" ? auth.user.id : undefined,
      approvedAt: data.action === "approve" ? new Date() : undefined,
      updatedBy: auth.user.id,
      updatedAt: new Date(),
      version: sql`${purchaseRequests.version} + 1`,
    })
    .where(and(eq(purchaseRequests.id, id), eq(purchaseRequests.version, data.version)))
    .returning();

  if (!updated) {
    return NextResponse.json(
      { error: "Phiếu PR vừa bị cập nhật bởi người khác (409 Conflict)." },
      { status: 409 }
    );
  }

  await writeAuditLog(db, {
    actorId: auth.user.id,
    action: `PR_${data.action.toUpperCase()}`,
    entityType: "PURCHASE_REQUEST",
    entityId: id,
    reason: "reason" in data ? data.reason : undefined,
    afterJson: { status: updated.status },
  });

  return NextResponse.json({ item: updated });
}
