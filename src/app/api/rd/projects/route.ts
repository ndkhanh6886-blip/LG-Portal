import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { asc, desc, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { rdProjects, rdProjectSteps } from "@/db/schema";
import { requireAuth } from "@/lib/auth/rbac";
import { nextDocumentCode } from "@/lib/sequence";
import { writeAuditLog } from "@/lib/audit";

export const RD_10_STEPS = [
  { stepNo: 1, stepName: "Đề xuất sản phẩm", ownerRole: "SALES" },
  { stepNo: 2, stepName: "Đánh giá tính khả thi", ownerRole: "APP" },
  { stepNo: 3, stepName: "Lập kế hoạch nghiên cứu", ownerRole: "RD_MANAGER" },
  { stepNo: 4, stepName: "Duyệt kế hoạch", ownerRole: "MANAGER" },
  { stepNo: 5, stepName: "Tiến hành Nghiên cứu", ownerRole: "RD" },
  { stepNo: 6, stepName: "Báo cáo Lý thuyết", ownerRole: "RD" },
  { stepNo: 7, stepName: "Đề xuất NVL", ownerRole: "PROCUREMENT" },
  { stepNo: 8, stepName: "Thực nghiệm sản phẩm", ownerRole: "RD" },
  { stepNo: 9, stepName: "Báo cáo Thực nghiệm", ownerRole: "RD" },
  { stepNo: 10, stepName: "Tổng kết", ownerRole: "RD_MANAGER" },
] as const;

const createRdSchema = z.object({
  title: z.string().trim().min(3, "Tên đề tài nghiên cứu phải có ít nhất 3 ký tự."),
  notes: z.string().optional().nullable(),
});

export async function GET() {
  const auth = await requireAuth("rd.project.read");
  if ("errorResponse" in auth) return auth.errorResponse;

  const projects = await db
    .select()
    .from(rdProjects)
    .orderBy(desc(rdProjects.createdAt))
    .limit(50);

  const ids = projects.map((p) => p.id);
  const steps =
    ids.length === 0
      ? []
      : await db
          .select()
          .from(rdProjectSteps)
          .where(inArray(rdProjectSteps.rdProjectId, ids))
          .orderBy(asc(rdProjectSteps.stepNo));

  const stepsByProj = new Map<string, typeof steps>();
  for (const s of steps) {
    const arr = stepsByProj.get(s.rdProjectId) ?? [];
    arr.push(s);
    stepsByProj.set(s.rdProjectId, arr);
  }

  return NextResponse.json({
    items: projects.map((p) => ({ ...p, steps: stepsByProj.get(p.id) ?? [] })),
  });
}

export async function POST(req: NextRequest) {
  const auth = await requireAuth("rd.project.write");
  if ("errorResponse" in auth) return auth.errorResponse;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Dữ liệu JSON không hợp lệ." }, { status: 400 });
  }

  const parsed = createRdSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Dữ liệu đề tài không hợp lệ." },
      { status: 400 }
    );
  }

  const created = await db.transaction(async (tx) => {
    const code = await nextDocumentCode(tx, "PR");
    const rdCode = code.replace(/^PR-/, "RD-");
    const [proj] = await tx
      .insert(rdProjects)
      .values({
        code: rdCode,
        title: parsed.data.title,
        currentStep: 1,
        status: "PROPOSED",
        leadUserId: auth.user.id,
        notes: parsed.data.notes ?? null,
        createdBy: auth.user.id,
      })
      .returning();

    if (!proj) throw new Error("Failed to create R&D project");

    await tx.insert(rdProjectSteps).values(
      RD_10_STEPS.map((s) => ({
        rdProjectId: proj.id,
        stepNo: s.stepNo,
        stepName: s.stepName,
        ownerRole: s.ownerRole,
        status: s.stepNo === 1 ? "COMPLETED" : "PENDING",
        completedBy: s.stepNo === 1 ? auth.user.id : null,
        completedAt: s.stepNo === 1 ? new Date() : null,
      }))
    );

    await writeAuditLog(tx, {
      actorId: auth.user.id,
      action: "RD_PROJECT_CREATE",
      entityType: "RD_PROJECT",
      entityId: proj.id,
      afterJson: { code: proj.code, title: proj.title },
    });
    return proj;
  });

  return NextResponse.json({ item: created }, { status: 201 });
}
