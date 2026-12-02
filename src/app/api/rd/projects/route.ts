import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import {
  appFeasibilityReviews,
  fileAttachments,
  products,
  rdProjects,
  rdProjectSteps,
} from "@/db/schema";
import { requireAuth } from "@/lib/auth/rbac";
import { nextDocumentCode } from "@/lib/sequence";
import { writeAuditLog } from "@/lib/audit";
import { RD_10_STEPS } from "@/lib/rd/project-steps";
import { withApi } from "@/lib/http";


const createRdSchema = z.object({
  title: z.string().trim().min(3, "Tên đề tài nghiên cứu phải có ít nhất 3 ký tự."),
  targetProductId: z.string().uuid().optional().nullable(),
  notes: z.string().optional().nullable(),
});

async function handleGET() {
  const auth = await requireAuth("rd.project.read");
  if ("errorResponse" in auth) return auth.errorResponse;

  const projects = await db
    .select({
      id: rdProjects.id,
      code: rdProjects.code,
      title: rdProjects.title,
      targetProductId: rdProjects.targetProductId,
      targetSku: products.sku,
      targetProductName: products.name,
      currentStep: rdProjects.currentStep,
      status: rdProjects.status,
      transferStatus: rdProjects.transferStatus,
      transferChecklistJson: rdProjects.transferChecklistJson,
      notes: rdProjects.notes,
      version: rdProjects.version,
      createdAt: rdProjects.createdAt,
    })
    .from(rdProjects)
    .leftJoin(products, eq(rdProjects.targetProductId, products.id))
    .orderBy(desc(rdProjects.createdAt))
    .limit(50);

  const projIds = projects.map((p) => p.id);
  const steps =
    projIds.length === 0
      ? []
      : await db
          .select()
          .from(rdProjectSteps)
          .where(inArray(rdProjectSteps.rdProjectId, projIds))
          .orderBy(asc(rdProjectSteps.stepNo));

  const stepIds = steps.map((s) => s.id);
  const [attachments, feasibilities] = await Promise.all([
    stepIds.length === 0
      ? Promise.resolve([])
      : db
          .select({
            id: fileAttachments.id,
            entityId: fileAttachments.entityId,
            originalName: fileAttachments.originalName,
            sizeBytes: fileAttachments.sizeBytes,
            createdAt: fileAttachments.createdAt,
          })
          .from(fileAttachments)
          .where(
            and(
              eq(fileAttachments.entityType, "RD_PROJECT_STEP"),
              inArray(fileAttachments.entityId, stepIds)
            )
          ),
    projIds.length === 0
      ? Promise.resolve([])
      : db
          .select()
          .from(appFeasibilityReviews)
          .where(inArray(appFeasibilityReviews.rdProjectId, projIds)),
  ]);

  const filesByStep = new Map<string, typeof attachments>();
  for (const f of attachments) {
    const arr = filesByStep.get(f.entityId) ?? [];
    arr.push(f);
    filesByStep.set(f.entityId, arr);
  }

  const feasByProj = new Map<string, typeof feasibilities>();
  for (const f of feasibilities) {
    const arr = feasByProj.get(f.rdProjectId) ?? [];
    arr.push(f);
    feasByProj.set(f.rdProjectId, arr);
  }

  const stepsByProj = new Map<string, Array<(typeof steps)[number] & { files: typeof attachments }>>();
  for (const s of steps) {
    const arr = stepsByProj.get(s.rdProjectId) ?? [];
    arr.push({ ...s, files: filesByStep.get(s.id) ?? [] });
    stepsByProj.set(s.rdProjectId, arr);
  }

  return NextResponse.json({
    items: projects.map((p) => ({
      ...p,
      steps: stepsByProj.get(p.id) ?? [],
      feasibilityReviews: feasByProj.get(p.id) ?? [],
    })),
    stepDefinitions: RD_10_STEPS,
  });
}

async function handlePOST(req: NextRequest) {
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
        targetProductId: parsed.data.targetProductId ?? null,
        currentStep: 1,
        status: "PROPOSED",
        transferStatus: "NOT_READY",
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
        reviewDecision: s.stepNo === 1 ? "APPROVED" : "PENDING",
        completedBy: s.stepNo === 1 ? auth.user.id : null,
        completedAt: s.stepNo === 1 ? new Date() : null,
        summary: s.stepNo === 1 ? (parsed.data.notes ?? "Khởi tạo đề xuất sản phẩm (User Needs)") : null,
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

export const GET = withApi(handleGET);
export const POST = withApi(handlePOST);
