import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { and, desc, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { departments, products, qmsDocuments } from "@/db/schema";
import { requireAuth } from "@/lib/auth/rbac";
import { getFilesByEntityIds } from "@/lib/files/attach-map";
import { writeAuditLog } from "@/lib/audit";

const createDocSchema = z.object({
  docCode: z.string().trim().min(2, "Mã tài liệu là bắt buộc.").max(48),
  docType: z.enum(["SOP", "WI", "DMR", "TCCS", "FORM", "RISK_ISO14971"]),
  title: z.string().trim().min(3, "Tiêu đề tài liệu là bắt buộc."),
  revision: z.string().trim().min(1).max(16).default("Rev 1.0"),
  departmentId: z.string().uuid().optional().nullable(),
  productId: z.string().uuid().optional().nullable(),
  effectiveDate: z.string().optional().nullable(),
  nextReviewDate: z.string().optional().nullable(),
  summary: z.string().trim().optional().nullable(),
});

const patchDocSchema = z.object({
  id: z.string().uuid(),
  version: z.number().int().min(1),
  action: z.enum(["approve_effective", "mark_obsolete"]),
});

export async function GET() {
  const auth = await requireAuth("qc.inspection.read");
  if ("errorResponse" in auth) return auth.errorResponse;

  const rows = await db
    .select({
      id: qmsDocuments.id,
      docCode: qmsDocuments.docCode,
      docType: qmsDocuments.docType,
      title: qmsDocuments.title,
      revision: qmsDocuments.revision,
      departmentName: departments.name,
      sku: products.sku,
      productName: products.name,
      effectiveDate: qmsDocuments.effectiveDate,
      nextReviewDate: qmsDocuments.nextReviewDate,
      status: qmsDocuments.status,
      summary: qmsDocuments.summary,
      version: qmsDocuments.version,
      createdAt: qmsDocuments.createdAt,
    })
    .from(qmsDocuments)
    .leftJoin(departments, eq(qmsDocuments.departmentId, departments.id))
    .leftJoin(products, eq(qmsDocuments.productId, products.id))
    .orderBy(desc(qmsDocuments.createdAt))
    .limit(100);

  const fileMap = await getFilesByEntityIds("QMS_DOC", rows.map((r) => r.id));
  return NextResponse.json({
    items: rows.map((r) => ({ ...r, files: fileMap.get(r.id) ?? [] })),
  });
}

export async function POST(req: NextRequest) {
  const auth = await requireAuth("qc.inspection.write");
  if ("errorResponse" in auth) return auth.errorResponse;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Dữ liệu JSON không hợp lệ." }, { status: 400 });
  }

  const parsed = createDocSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Dữ liệu tài liệu QMS không hợp lệ." },
      { status: 400 }
    );
  }

  const d = parsed.data;
  try {
    const [created] = await db
      .insert(qmsDocuments)
      .values({
        docCode: d.docCode.toUpperCase(),
        docType: d.docType,
        title: d.title,
        revision: d.revision,
        departmentId: d.departmentId ?? null,
        productId: d.productId ?? null,
        effectiveDate: d.effectiveDate ?? null,
        nextReviewDate: d.nextReviewDate ?? null,
        status: "DRAFT",
        summary: d.summary ?? null,
        createdBy: auth.user.id,
      })
      .returning();

    if (created) {
      await writeAuditLog(db, {
        actorId: auth.user.id,
        action: "QMS_DOC_CREATE",
        entityType: "QMS_DOCUMENT",
        entityId: created.id,
        afterJson: { docCode: created.docCode, revision: created.revision, docType: created.docType },
      });
    }
    return NextResponse.json({ item: created }, { status: 201 });
  } catch (err: unknown) {
    if ((err as { code?: string })?.code === "23505") {
      return NextResponse.json(
        { error: `Tài liệu ${d.docCode.toUpperCase()} (${d.revision}) đã tồn tại.` },
        { status: 409 }
      );
    }
    throw err;
  }
}

export async function PATCH(req: NextRequest) {
  const auth = await requireAuth("qc.inspection.write");
  if ("errorResponse" in auth) return auth.errorResponse;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Dữ liệu JSON không hợp lệ." }, { status: 400 });
  }

  const parsed = patchDocSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Yêu cầu cập nhật trạng thái tài liệu không hợp lệ." }, { status: 400 });
  }

  const d = parsed.data;
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Ho_Chi_Minh" }).format(
    new Date()
  );

  const [updated] = await db
    .update(qmsDocuments)
    .set({
      status: d.action === "approve_effective" ? "EFFECTIVE" : "OBSOLETE",
      effectiveDate: d.action === "approve_effective" ? today : undefined,
      approvedBy: d.action === "approve_effective" ? auth.user.id : undefined,
      approvedAt: d.action === "approve_effective" ? new Date() : undefined,
      updatedAt: new Date(),
      version: sql`${qmsDocuments.version} + 1`,
    })
    .where(and(eq(qmsDocuments.id, d.id), eq(qmsDocuments.version, d.version)))
    .returning();

  if (!updated) {
    return NextResponse.json({ error: "Tài liệu vừa bị thay đổi (409 Conflict)." }, { status: 409 });
  }

  await writeAuditLog(db, {
    actorId: auth.user.id,
    action: d.action === "approve_effective" ? "QMS_DOC_APPROVE" : "QMS_DOC_OBSOLETE",
    entityType: "QMS_DOCUMENT",
    entityId: d.id,
    afterJson: { docCode: updated.docCode, revision: updated.revision, status: updated.status },
  });

  return NextResponse.json({ item: updated });
}
