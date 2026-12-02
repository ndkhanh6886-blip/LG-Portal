import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { appTickets } from "@/db/schema";
import { hasPermission, requireAuth } from "@/lib/auth/rbac";
import { writeAuditLog } from "@/lib/audit";

const advanceSchema = z.object({
  version: z.number().int().min(1),
  reportSummary: z.string().optional().nullable(),
});

const STEP_STATUS: Record<number, string> = {
  1: "PROPOSED",
  2: "PLANNED",
  3: "PLAN_APPROVED",
  4: "IN_PROGRESS",
  5: "REPORTED",
  6: "CUSTOMER_CARED",
};

/**
 * Advances 6-step Application workflow (Demo & Incident per V3 Section 7.1 & 7.3):
 * 1. Đề xuất (KD) -> 2. Lập kế hoạch (APP) -> 3. Duyệt kế hoạch (Quản lý) ->
 * 4. Tiến hành Demo/Xử lý (APP) -> 5. Báo cáo kết quả (APP) -> 6. Chăm sóc KH (KD).
 */
export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth("app.ticket.read");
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
    return NextResponse.json({ error: "Thiếu version hợp lệ." }, { status: 400 });
  }

  const [ticket] = await db.select().from(appTickets).where(eq(appTickets.id, id)).limit(1);
  if (!ticket) {
    return NextResponse.json({ error: "Không tìm thấy phiếu Application." }, { status: 404 });
  }
  if (ticket.currentStep >= 6) {
    return NextResponse.json({ error: "Phiếu đã hoàn tất 6/6 bước." }, { status: 400 });
  }

  const nextStep = ticket.currentStep + 1;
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

  const [updated] = await db
    .update(appTickets)
    .set({
      currentStep: nextStep,
      status: STEP_STATUS[nextStep] ?? "IN_PROGRESS",
      assignedAppId: nextStep === 2 ? auth.user.id : ticket.assignedAppId,
      planApprovedBy: nextStep === 3 ? auth.user.id : ticket.planApprovedBy,
      planApprovedAt: nextStep === 3 ? new Date() : ticket.planApprovedAt,
      reportSummary: parsed.data.reportSummary ?? ticket.reportSummary,
      updatedBy: auth.user.id,
      updatedAt: new Date(),
      version: sql`${appTickets.version} + 1`,
    })
    .where(and(eq(appTickets.id, id), eq(appTickets.version, parsed.data.version)))
    .returning();

  if (!updated) {
    return NextResponse.json({ error: "Phiếu vừa bị cập nhật (409 Conflict)." }, { status: 409 });
  }

  await writeAuditLog(db, {
    actorId: auth.user.id,
    action: "APP_TICKET_ADVANCE",
    entityType: "APP_TICKET",
    entityId: id,
    afterJson: { currentStep: updated.currentStep, status: updated.status },
  });

  return NextResponse.json({ item: updated });
}
