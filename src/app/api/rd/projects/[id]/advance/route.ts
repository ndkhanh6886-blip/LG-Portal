import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { rdProjects, rdProjectSteps } from "@/db/schema";
import { hasPermission, requireAuth } from "@/lib/auth/rbac";
import { writeAuditLog } from "@/lib/audit";

const advanceSchema = z.object({
  version: z.number().int().min(1),
  summary: z.string().optional().nullable(),
});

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
    return NextResponse.json({ error: "Thiếu version hợp lệ." }, { status: 400 });
  }

  const [proj] = await db.select().from(rdProjects).where(eq(rdProjects.id, id)).limit(1);
  if (!proj) {
    return NextResponse.json({ error: "Không tìm thấy đề tài R&D." }, { status: 404 });
  }
  if (proj.currentStep >= 10) {
    return NextResponse.json({ error: "Đề tài R&D đã hoàn tất 10/10 bước." }, { status: 400 });
  }

  const nextStep = proj.currentStep + 1;
  if (nextStep === 4 && !hasPermission(auth.user, "rd.project.approve")) {
    return NextResponse.json(
      { error: "Bước 4 (Duyệt kế hoạch R&D) yêu cầu quyền Quản lý / BGĐ." },
      { status: 403 }
    );
  }
  if (nextStep === 2 && !hasPermission(auth.user, "app.feasibility.write") && !auth.user.isAdmin) {
    return NextResponse.json(
      { error: "Bước 2 (Đánh giá tính khả thi) thuộc thẩm quyền bộ phận Application (APP)." },
      { status: 403 }
    );
  }

  const updated = await db.transaction(async (tx) => {
    const [u] = await tx
      .update(rdProjects)
      .set({
        currentStep: nextStep,
        status: STEP_TO_STATUS[nextStep] ?? "RESEARCHING",
        updatedAt: new Date(),
        version: sql`${rdProjects.version} + 1`,
      })
      .where(and(eq(rdProjects.id, id), eq(rdProjects.version, parsed.data.version)))
      .returning();

    if (!u) return null;

    await tx
      .update(rdProjectSteps)
      .set({
        status: "COMPLETED",
        completedBy: auth.user.id,
        completedAt: new Date(),
        summary: parsed.data.summary ?? null,
      })
      .where(and(eq(rdProjectSteps.rdProjectId, id), eq(rdProjectSteps.stepNo, nextStep)));

    await writeAuditLog(tx, {
      actorId: auth.user.id,
      action: "RD_STEP_ADVANCE",
      entityType: "RD_PROJECT",
      entityId: id,
      afterJson: { stepNo: nextStep, status: u.status },
    });
    return u;
  });

  if (!updated) {
    return NextResponse.json({ error: "Đề tài vừa bị cập nhật (409 Conflict)." }, { status: 409 });
  }

  return NextResponse.json({ item: updated });
}
