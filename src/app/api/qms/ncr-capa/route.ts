import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { and, desc, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { ncrCapaRecords, products, users } from "@/db/schema";
import { requireAuth } from "@/lib/auth/rbac";
import { nextDocumentCode } from "@/lib/sequence";
import { validateNcrClosure } from "@/lib/qms/iso13485-rules";
import { getFilesByEntityIds } from "@/lib/files/attach-map";
import { writeAuditLog } from "@/lib/audit";

const createNcrSchema = z.object({
  sourceType: z.enum(["IQC", "PRODUCTION", "FQC", "RMA", "FIELD_INCIDENT"]),
  sourceRefCode: z.string().trim().max(64).optional().nullable(),
  productId: z.string().uuid().optional().nullable(),
  lotCode: z.string().trim().max(80).optional().nullable(),
  serialNo: z.string().trim().max(80).optional().nullable(),
  severity: z.enum(["MINOR", "MAJOR", "CRITICAL"]).default("MAJOR"),
  defectDescription: z.string().trim().min(5, "Mô tả sự không phù hợp phải có ít nhất 5 ký tự."),
  disposition: z
    .enum(["PENDING", "REWORK", "SCRAP", "RETURN_SUPPLIER", "CONCESSION"])
    .default("PENDING"),
  dueDate: z.string().optional().nullable(),
});

const patchNcrSchema = z.object({
  id: z.string().uuid(),
  version: z.number().int().min(1),
  action: z.enum(["update_capa", "verify_close"]),
  disposition: z.enum(["PENDING", "REWORK", "SCRAP", "RETURN_SUPPLIER", "CONCESSION"]).optional(),
  rootCause: z.string().trim().optional().nullable(),
  correctiveAction: z.string().trim().optional().nullable(),
  preventiveAction: z.string().trim().optional().nullable(),
  effectivenessCheck: z.string().trim().optional().nullable(),
});

export async function GET() {
  const auth = await requireAuth("qc.inspection.read");
  if ("errorResponse" in auth) return auth.errorResponse;

  const rows = await db
    .select({
      id: ncrCapaRecords.id,
      code: ncrCapaRecords.code,
      sourceType: ncrCapaRecords.sourceType,
      sourceRefCode: ncrCapaRecords.sourceRefCode,
      sku: products.sku,
      productName: products.name,
      lotCode: ncrCapaRecords.lotCode,
      serialNo: ncrCapaRecords.serialNo,
      severity: ncrCapaRecords.severity,
      defectDescription: ncrCapaRecords.defectDescription,
      disposition: ncrCapaRecords.disposition,
      rootCause: ncrCapaRecords.rootCause,
      correctiveAction: ncrCapaRecords.correctiveAction,
      preventiveAction: ncrCapaRecords.preventiveAction,
      effectivenessCheck: ncrCapaRecords.effectivenessCheck,
      dueDate: ncrCapaRecords.dueDate,
      status: ncrCapaRecords.status,
      ownerName: users.fullName,
      version: ncrCapaRecords.version,
      createdAt: ncrCapaRecords.createdAt,
    })
    .from(ncrCapaRecords)
    .innerJoin(users, eq(ncrCapaRecords.ownerId, users.id))
    .leftJoin(products, eq(ncrCapaRecords.productId, products.id))
    .orderBy(desc(ncrCapaRecords.createdAt))
    .limit(50);

  const fileMap = await getFilesByEntityIds("NCR_EVIDENCE", rows.map((r) => r.id));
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

  const parsed = createNcrSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Dữ liệu phiếu NCR không hợp lệ." },
      { status: 400 }
    );
  }

  const d = parsed.data;
  const created = await db.transaction(async (tx) => {
    const code = await nextDocumentCode(tx, "NCR");
    const [rec] = await tx
      .insert(ncrCapaRecords)
      .values({
        code,
        sourceType: d.sourceType,
        sourceRefCode: d.sourceRefCode ?? null,
        productId: d.productId ?? null,
        lotCode: d.lotCode ? d.lotCode.toUpperCase() : null,
        serialNo: d.serialNo ? d.serialNo.toUpperCase() : null,
        severity: d.severity,
        defectDescription: d.defectDescription,
        disposition: d.disposition,
        dueDate: d.dueDate ?? null,
        status: "OPEN",
        ownerId: auth.user.id,
      })
      .returning();

    if (rec) {
      await writeAuditLog(tx, {
        actorId: auth.user.id,
        action: "NCR_OPEN",
        entityType: "NCR_CAPA",
        entityId: rec.id,
        afterJson: { code: rec.code, sourceType: rec.sourceType, severity: rec.severity },
      });
    }
    return rec;
  });

  return NextResponse.json({ item: created }, { status: 201 });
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

  const parsed = patchNcrSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Dữ liệu cập nhật CAPA không hợp lệ." }, { status: 400 });
  }

  const d = parsed.data;
  const [existing] = await db
    .select()
    .from(ncrCapaRecords)
    .where(eq(ncrCapaRecords.id, d.id))
    .limit(1);
  if (!existing) {
    return NextResponse.json({ error: "Không tìm thấy phiếu NCR / CAPA." }, { status: 404 });
  }

  const merged = {
    disposition: d.disposition ?? existing.disposition,
    rootCause: d.rootCause !== undefined ? d.rootCause : existing.rootCause,
    correctiveAction:
      d.correctiveAction !== undefined ? d.correctiveAction : existing.correctiveAction,
    preventiveAction:
      d.preventiveAction !== undefined ? d.preventiveAction : existing.preventiveAction,
    effectivenessCheck:
      d.effectivenessCheck !== undefined ? d.effectivenessCheck : existing.effectivenessCheck,
  };

  if (d.action === "verify_close") {
    const check = validateNcrClosure(merged);
    if (!check.ok) {
      return NextResponse.json({ error: check.error, code: "ISO13485_CAPA_INCOMPLETE" }, { status: 400 });
    }
  }

  const nextStatus =
    d.action === "verify_close"
      ? "VERIFIED_CLOSED"
      : merged.rootCause || merged.correctiveAction
        ? "CAPA_IN_PROGRESS"
        : "CONTAINED";

  const [updated] = await db
    .update(ncrCapaRecords)
    .set({
      ...merged,
      status: nextStatus,
      verifiedBy: d.action === "verify_close" ? auth.user.id : undefined,
      verifiedAt: d.action === "verify_close" ? new Date() : undefined,
      updatedAt: new Date(),
      version: sql`${ncrCapaRecords.version} + 1`,
    })
    .where(and(eq(ncrCapaRecords.id, d.id), eq(ncrCapaRecords.version, d.version)))
    .returning();

  if (!updated) {
    return NextResponse.json({ error: "Phiếu NCR vừa bị thay đổi (409 Conflict)." }, { status: 409 });
  }

  await writeAuditLog(db, {
    actorId: auth.user.id,
    action: d.action === "verify_close" ? "NCR_CAPA_VERIFY_CLOSE" : "NCR_CAPA_UPDATE",
    entityType: "NCR_CAPA",
    entityId: d.id,
    afterJson: { status: updated.status, disposition: updated.disposition },
  });

  return NextResponse.json({ item: updated });
}
