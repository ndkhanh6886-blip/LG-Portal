import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { productionOrders } from "@/db/schema";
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
    "cancel",
  ]),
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

  const { action, version, notes } = parsed.data;

  // Confirmed Loc Giang rule: ONLY Manager / BOD / Admin can approve Production Orders (LSX)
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

  const nextStage = ACTION_TO_STAGE[action]!;
  const [updated] = await db
    .update(productionOrders)
    .set({
      stageStatus: nextStage,
      approvedBy: action === "approve" ? auth.user.id : undefined,
      approvedAt: action === "approve" ? new Date() : undefined,
      notes: notes ?? undefined,
      updatedBy: auth.user.id,
      updatedAt: new Date(),
      version: sql`${productionOrders.version} + 1`,
    })
    .where(and(eq(productionOrders.id, id), eq(productionOrders.version, version)))
    .returning();

  if (!updated) {
    return NextResponse.json(
      { error: "Lệnh sản xuất vừa bị thay đổi (409 Conflict). Vui lòng tải lại." },
      { status: 409 }
    );
  }

  await writeAuditLog(db, {
    actorId: auth.user.id,
    action: `LSX_${action.toUpperCase()}`,
    entityType: "PRODUCTION_ORDER",
    entityId: id,
    afterJson: { stageStatus: updated.stageStatus, version: updated.version },
  });

  return NextResponse.json({ item: updated });
}
