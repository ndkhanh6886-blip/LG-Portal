import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { and, desc, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { appFeasibilityReviews, fileAttachments, rdProjects } from "@/db/schema";
import { requireAuth } from "@/lib/auth/rbac";
import { writeAuditLog } from "@/lib/audit";
import { withApi } from "@/lib/http";

const createFeasibilitySchema = z.object({
  rdProjectId: z.string().uuid(),
  recommendation: z.enum(["FEASIBLE", "NOT_FEASIBLE", "NEED_INFO"]),
  technicalNotes: z.string().optional().nullable(),
  clinicalLabNotes: z.string().optional().nullable(),
  marketDemand: z.string().optional().nullable(),
  competitorAnalysis: z.string().optional().nullable(),
  targetPriceVnd: z.coerce.number().min(0).optional().nullable(),
});

async function handleGET() {
  const auth = await requireAuth("app.ticket.read");
  if ("errorResponse" in auth) return auth.errorResponse;

  const rows = await db
    .select({
      id: appFeasibilityReviews.id,
      rdProjectId: appFeasibilityReviews.rdProjectId,
      rdCode: rdProjects.code,
      rdTitle: rdProjects.title,
      recommendation: appFeasibilityReviews.recommendation,
      technicalNotes: appFeasibilityReviews.technicalNotes,
      clinicalLabNotes: appFeasibilityReviews.clinicalLabNotes,
      marketDemand: appFeasibilityReviews.marketDemand,
      competitorAnalysis: appFeasibilityReviews.competitorAnalysis,
      targetPriceVnd: appFeasibilityReviews.targetPriceVnd,
      createdAt: appFeasibilityReviews.createdAt,
    })
    .from(appFeasibilityReviews)
    .innerJoin(rdProjects, eq(appFeasibilityReviews.rdProjectId, rdProjects.id))
    .orderBy(desc(appFeasibilityReviews.createdAt))
    .limit(50);

  const ids = rows.map((r) => r.id);
  const files =
    ids.length > 0
      ? await db
          .select({
            id: fileAttachments.id,
            entityId: fileAttachments.entityId,
            originalName: fileAttachments.originalName,
            sizeBytes: fileAttachments.sizeBytes,
          })
          .from(fileAttachments)
          .where(
            and(
              eq(fileAttachments.entityType, "APP_FEASIBILITY"),
              inArray(fileAttachments.entityId, ids)
            )
          )
      : [];

  const filesById = new Map<string, typeof files>();
  for (const f of files) {
    const arr = filesById.get(f.entityId) ?? [];
    arr.push(f);
    filesById.set(f.entityId, arr);
  }

  return NextResponse.json({
    items: rows.map((r) => ({ ...r, files: filesById.get(r.id) ?? [] })),
  });
}

async function handlePOST(req: NextRequest) {
  const auth = await requireAuth("app.feasibility.write");
  if ("errorResponse" in auth) return auth.errorResponse;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Dữ liệu JSON không hợp lệ." }, { status: 400 });
  }

  const parsed = createFeasibilitySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Dữ liệu đánh giá khả thi không hợp lệ." }, { status: 400 });
  }

  const [created] = await db
    .insert(appFeasibilityReviews)
    .values({
      rdProjectId: parsed.data.rdProjectId,
      recommendation: parsed.data.recommendation,
      technicalNotes: parsed.data.technicalNotes ?? null,
      clinicalLabNotes: parsed.data.clinicalLabNotes ?? null,
      marketDemand: parsed.data.marketDemand ?? null,
      competitorAnalysis: parsed.data.competitorAnalysis ?? null,
      targetPriceVnd:
        parsed.data.targetPriceVnd !== undefined && parsed.data.targetPriceVnd !== null
          ? String(parsed.data.targetPriceVnd)
          : null,
      reviewedBy: auth.user.id,
    })
    .returning();

  if (created) {
    await writeAuditLog(db, {
      actorId: auth.user.id,
      action: "APP_FEASIBILITY_REVIEW",
      entityType: "RD_PROJECT",
      entityId: parsed.data.rdProjectId,
      afterJson: { recommendation: created.recommendation },
    });
  }

  return NextResponse.json({ item: created }, { status: 201 });
}

export const GET = withApi(handleGET);
export const POST = withApi(handlePOST);
