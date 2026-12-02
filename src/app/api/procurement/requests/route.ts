import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import { departments, products, purchaseRequestItems, purchaseRequests } from "@/db/schema";
import { requireAuth } from "@/lib/auth/rbac";
import { nextDocumentCode } from "@/lib/sequence";
import { writeAuditLog } from "@/lib/audit";
import { withApi } from "@/lib/http";

const createPrSchema = z.object({
  departmentId: z.string().uuid(),
  purpose: z.enum(["PRODUCTION", "RD", "QC", "SALES_OEM"]),
  projectRef: z.string().optional().nullable(),
  dueDate: z.string().optional().nullable(),
  notes: z.string().optional().nullable(),
  submitImmediately: z.boolean().default(true),
  items: z
    .array(
      z.object({
        productId: z.string().uuid(),
        requestedQty: z.coerce.number().positive(),
        notes: z.string().optional().nullable(),
      })
    )
    .min(1, "Phiếu đề xuất (PR) cần ít nhất 1 dòng hàng."),
});

async function handleGET(req: NextRequest) {
  const auth = await requireAuth("procurement.pr.read");
  if ("errorResponse" in auth) return auth.errorResponse;

  const { searchParams } = new URL(req.url);
  const status = (searchParams.get("status") ?? "").trim();
  const purpose = (searchParams.get("purpose") ?? "").trim();
  const page = Math.max(1, Number(searchParams.get("page") ?? 1));
  const pageSize = Math.min(100, Math.max(1, Number(searchParams.get("pageSize") ?? 25)));

  const conditions = [];
  if (status) conditions.push(eq(purchaseRequests.status, status));
  if (purpose) conditions.push(eq(purchaseRequests.purpose, purpose));
  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

  const [countRes] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(purchaseRequests)
    .where(whereClause);

  const rows = await db
    .select({
      id: purchaseRequests.id,
      code: purchaseRequests.code,
      departmentId: purchaseRequests.departmentId,
      departmentName: departments.name,
      purpose: purchaseRequests.purpose,
      projectRef: purchaseRequests.projectRef,
      status: purchaseRequests.status,
      dueDate: purchaseRequests.dueDate,
      approvedAt: purchaseRequests.approvedAt,
      notes: purchaseRequests.notes,
      statusReason: purchaseRequests.statusReason,
      version: purchaseRequests.version,
      createdAt: purchaseRequests.createdAt,
    })
    .from(purchaseRequests)
    .innerJoin(departments, eq(purchaseRequests.departmentId, departments.id))
    .where(whereClause)
    .orderBy(desc(purchaseRequests.createdAt))
    .limit(pageSize)
    .offset((page - 1) * pageSize);

  const ids = rows.map((r) => r.id);
  const lines =
    ids.length === 0
      ? []
      : await db
          .select({
            id: purchaseRequestItems.id,
            purchaseRequestId: purchaseRequestItems.purchaseRequestId,
            productId: purchaseRequestItems.productId,
            sku: products.sku,
            productName: products.name,
            unit: products.unit,
            requestedQty: purchaseRequestItems.requestedQty,
            issuedQty: purchaseRequestItems.issuedQty,
            orderedQty: purchaseRequestItems.orderedQty,
          })
          .from(purchaseRequestItems)
          .innerJoin(products, eq(purchaseRequestItems.productId, products.id))
          .where(inArray(purchaseRequestItems.purchaseRequestId, ids));

  const linesByPr = new Map<string, typeof lines>();
  for (const l of lines) {
    const arr = linesByPr.get(l.purchaseRequestId) ?? [];
    arr.push(l);
    linesByPr.set(l.purchaseRequestId, arr);
  }

  return NextResponse.json({
    items: rows.map((r) => ({ ...r, items: linesByPr.get(r.id) ?? [] })),
    pagination: {
      page,
      pageSize,
      total: countRes?.total ?? 0,
      totalPages: Math.max(1, Math.ceil((countRes?.total ?? 0) / pageSize)),
    },
  });
}

async function handlePOST(req: NextRequest) {
  const auth = await requireAuth("procurement.pr.write");
  if ("errorResponse" in auth) return auth.errorResponse;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Dữ liệu JSON không hợp lệ." }, { status: 400 });
  }

  const parsed = createPrSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Dữ liệu PR không hợp lệ." },
      { status: 400 }
    );
  }

  const data = parsed.data;
  const created = await db.transaction(async (tx) => {
    const code = await nextDocumentCode(tx, "PR");
    const [pr] = await tx
      .insert(purchaseRequests)
      .values({
        code,
        departmentId: data.departmentId,
        purpose: data.purpose,
        projectRef: data.projectRef ?? null,
        status: data.submitImmediately ? "SUBMITTED" : "DRAFT",
        dueDate: data.dueDate ?? null,
        notes: data.notes ?? null,
        createdBy: auth.user.id,
        updatedBy: auth.user.id,
      })
      .returning();

    if (!pr) throw new Error("Failed to create PR");

    await tx.insert(purchaseRequestItems).values(
      data.items.map((item) => ({
        purchaseRequestId: pr.id,
        productId: item.productId,
        requestedQty: item.requestedQty.toFixed(4),
        notes: item.notes ?? null,
      }))
    );

    await writeAuditLog(tx, {
      actorId: auth.user.id,
      action: "PR_CREATE",
      entityType: "PURCHASE_REQUEST",
      entityId: pr.id,
      afterJson: { code: pr.code, purpose: pr.purpose, status: pr.status },
    });
    return pr;
  });

  return NextResponse.json({ item: created }, { status: 201 });
}

export const GET = withApi(handleGET);
export const POST = withApi(handlePOST);
