import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import {
  fileAttachments,
  partners,
  products,
  salesPipelineActivities,
  salesPipelineStepLogs,
} from "@/db/schema";
import { requireAuth } from "@/lib/auth/rbac";
import { nextDocumentCode } from "@/lib/sequence";
import { writeAuditLog } from "@/lib/audit";
import { withApi } from "@/lib/http";

const initPipelineSchema = z.object({
  partnerId: z.string().uuid(),
  opportunityTitle: z.string().trim().min(3, "Vui lòng nhập tên cơ hội / dự án bán hàng."),
  productId: z.string().uuid().optional().nullable(),
  requestedQty: z.coerce.number().positive().default(1),
  estimatedValue: z.coerce.number().min(0).default(0),
  contactPerson: z.string().trim().optional().nullable(),
  contactPhone: z.string().trim().optional().nullable(),
  contactEmail: z.string().trim().optional().nullable(),
  customerRequirements: z.string().trim().optional().nullable(),
  expectedCloseDate: z.string().trim().optional().nullable(),
  quotationId: z.string().uuid().optional().nullable(),
  salesOrderId: z.string().uuid().optional().nullable(),
  scheduledAt: z.string().optional().nullable(),
  notes: z.string().optional().nullable(),
});

async function ensureStepsExist(
  pipelineRows: Array<{
    id: string;
    stepNo: number;
    notes: string | null;
    ownerId: string;
    createdAt: Date;
  }>
) {
  if (pipelineRows.length === 0) return [];
  const ids = pipelineRows.map((p) => p.id);
  let steps = await db
    .select()
    .from(salesPipelineStepLogs)
    .where(inArray(salesPipelineStepLogs.pipelineId, ids))
    .orderBy(asc(salesPipelineStepLogs.stepNo));

  const existingByPipe = new Map<string, Set<number>>();
  for (const s of steps) {
    if (!existingByPipe.has(s.pipelineId)) existingByPipe.set(s.pipelineId, new Set());
    existingByPipe.get(s.pipelineId)!.add(s.stepNo);
  }

  let backfilled = false;
  for (const p of pipelineRows) {
    const have = existingByPipe.get(p.id) ?? new Set<number>();
    const toInsert = [];
    for (let stepNo = 1; stepNo <= 8; stepNo++) {
      if (!have.has(stepNo)) {
        toInsert.push({
          pipelineId: p.id,
          stepNo,
          status: stepNo <= p.stepNo ? "DONE" : "PENDING",
          summary: stepNo === 1 ? p.notes ?? "Đã tiếp nhận & tìm hiểu thông tin khách hàng" : null,
          completedBy: stepNo <= p.stepNo ? p.ownerId : null,
          completedAt: stepNo <= p.stepNo ? p.createdAt : null,
        });
      }
    }
    if (toInsert.length > 0) {
      await db.insert(salesPipelineStepLogs).values(toInsert).onConflictDoNothing();
      backfilled = true;
    }
  }

  if (backfilled) {
    steps = await db
      .select()
      .from(salesPipelineStepLogs)
      .where(inArray(salesPipelineStepLogs.pipelineId, ids))
      .orderBy(asc(salesPipelineStepLogs.stepNo));
  }
  return steps;
}

async function handleGET(req: NextRequest) {
  const auth = await requireAuth("sales.so.read");
  if ("errorResponse" in auth) return auth.errorResponse;

  const { searchParams } = new URL(req.url);
  const partnerId = (searchParams.get("partnerId") ?? "").trim();

  const rows = await db
    .select({
      id: salesPipelineActivities.id,
      code: salesPipelineActivities.code,
      partnerId: salesPipelineActivities.partnerId,
      partnerName: partners.name,
      opportunityTitle: salesPipelineActivities.opportunityTitle,
      productId: salesPipelineActivities.productId,
      sku: products.sku,
      productName: products.name,
      productUnit: products.unit,
      requestedQty: salesPipelineActivities.requestedQty,
      estimatedValue: salesPipelineActivities.estimatedValue,
      contactPerson: salesPipelineActivities.contactPerson,
      contactPhone: salesPipelineActivities.contactPhone,
      contactEmail: salesPipelineActivities.contactEmail,
      customerRequirements: salesPipelineActivities.customerRequirements,
      expectedCloseDate: salesPipelineActivities.expectedCloseDate,
      outcome: salesPipelineActivities.outcome,
      quotationId: salesPipelineActivities.quotationId,
      salesOrderId: salesPipelineActivities.salesOrderId,
      stepNo: salesPipelineActivities.stepNo,
      scheduledAt: salesPipelineActivities.scheduledAt,
      completedAt: salesPipelineActivities.completedAt,
      notes: salesPipelineActivities.notes,
      version: salesPipelineActivities.version,
      ownerId: salesPipelineActivities.ownerId,
      createdAt: salesPipelineActivities.createdAt,
    })
    .from(salesPipelineActivities)
    .innerJoin(partners, eq(salesPipelineActivities.partnerId, partners.id))
    .leftJoin(products, eq(salesPipelineActivities.productId, products.id))
    .where(partnerId ? eq(salesPipelineActivities.partnerId, partnerId) : undefined)
    .orderBy(desc(salesPipelineActivities.createdAt))
    .limit(100);

  const steps = await ensureStepsExist(rows);
  const stepIds = steps.map((s) => s.id);
  const attachments =
    stepIds.length > 0
      ? await db
          .select({
            id: fileAttachments.id,
            entityId: fileAttachments.entityId,
            originalFilename: fileAttachments.originalName,
            mimeType: fileAttachments.mimeType,
            sizeBytes: fileAttachments.sizeBytes,
            createdAt: fileAttachments.createdAt,
          })
          .from(fileAttachments)
          .where(
            and(
              eq(fileAttachments.entityType, "SALES_PIPELINE_STEP"),
              inArray(fileAttachments.entityId, stepIds)
            )
          )
      : [];

  const filesByStep = new Map<string, typeof attachments>();
  for (const f of attachments) {
    const arr = filesByStep.get(f.entityId) ?? [];
    arr.push(f);
    filesByStep.set(f.entityId, arr);
  }

  const stepsByPipe = new Map<string, Array<(typeof steps)[number] & { files: typeof attachments }>>();
  for (const s of steps) {
    const arr = stepsByPipe.get(s.pipelineId) ?? [];
    arr.push({ ...s, files: filesByStep.get(s.id) ?? [] });
    stepsByPipe.set(s.pipelineId, arr);
  }

  return NextResponse.json({
    items: rows.map((r) => ({
      ...r,
      steps: stepsByPipe.get(r.id) ?? [],
    })),
  });
}

/**
 * Initializes a new 8-step Sales Pipeline opportunity always starting at Step 1 (Tìm hiểu thông tin / Data),
 * capturing target equipment/product, quantity, estimated value, customer contact & technical requirements,
 * and pre-seeding 8 structured step log records.
 */
async function handlePOST(req: NextRequest) {
  const auth = await requireAuth("sales.so.write");
  if ("errorResponse" in auth) return auth.errorResponse;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Dữ liệu JSON không hợp lệ." }, { status: 400 });
  }

  const parsed = initPipelineSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Dữ liệu khởi tạo quy trình không hợp lệ." },
      { status: 400 }
    );
  }

  const data = parsed.data;
  const todayStr = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Ho_Chi_Minh" }).format(
    new Date()
  );

  const created = await db.transaction(async (tx) => {
    const code = await nextDocumentCode(tx, "OPP");
    const [opp] = await tx
      .insert(salesPipelineActivities)
      .values({
        code,
        partnerId: data.partnerId,
        opportunityTitle: data.opportunityTitle,
        productId: data.productId ?? null,
        requestedQty: String(data.requestedQty),
        estimatedValue: String(data.estimatedValue),
        contactPerson: data.contactPerson || null,
        contactPhone: data.contactPhone || null,
        contactEmail: data.contactEmail || null,
        customerRequirements: data.customerRequirements || null,
        expectedCloseDate: data.expectedCloseDate || null,
        outcome: "IN_PROGRESS",
        quotationId: data.quotationId ?? null,
        salesOrderId: data.salesOrderId ?? null,
        stepNo: 1,
        scheduledAt: data.scheduledAt ? new Date(data.scheduledAt) : null,
        completedAt: null,
        notes: data.notes?.trim() || data.customerRequirements?.trim() || data.opportunityTitle,
        ownerId: auth.user.id,
      })
      .returning();

    if (!opp) throw new Error("Failed to create sales opportunity");

    const stepRows = [];
    for (let s = 1; s <= 8; s++) {
      stepRows.push({
        pipelineId: opp.id,
        stepNo: s,
        status: s === 1 ? "DONE" : "PENDING",
        actionDate: s === 1 ? todayStr : null,
        summary:
          s === 1
            ? data.customerRequirements?.trim() ||
              data.notes?.trim() ||
              `Khởi tạo cơ hội: ${data.opportunityTitle}`
            : null,
        stepPayload:
          s === 1
            ? {
                contactPerson: data.contactPerson || "",
                contactPhone: data.contactPhone || "",
                contactEmail: data.contactEmail || "",
              }
            : {},
        completedBy: s === 1 ? auth.user.id : null,
        completedAt: s === 1 ? new Date() : null,
      });
    }
    await tx.insert(salesPipelineStepLogs).values(stepRows);

    await writeAuditLog(tx, {
      actorId: auth.user.id,
      action: "SALES_PIPELINE_INIT",
      entityType: "SALES_PIPELINE",
      entityId: opp.id,
      afterJson: {
        code: opp.code,
        partnerId: opp.partnerId,
        opportunityTitle: opp.opportunityTitle,
        productId: opp.productId,
        requestedQty: data.requestedQty,
        estimatedValue: data.estimatedValue,
        stepNo: 1,
      },
    });

    return opp;
  });

  return NextResponse.json({ item: created }, { status: 201 });
}

export const GET = withApi(handleGET);
export const POST = withApi(handlePOST);
