import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { desc, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { deviceCertificates, products, qcRecordMeasurements, qcRecords, users } from "@/db/schema";
import { requireAuth } from "@/lib/auth/rbac";
import { nextDocumentCode } from "@/lib/sequence";
import { writeAuditLog } from "@/lib/audit";
import { withApi } from "@/lib/http";

const issueCertSchema = z.object({
  certType: z.enum(["CQ", "CO", "COA"]),
  qcRecordId: z.string().uuid(),
  serialNo: z.string().trim().max(80).default(""),
  manufactureDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  originCountry: z.string().trim().min(1).max(64).default("Vietnam"),
  standardApplied: z
    .string()
    .trim()
    .min(1)
    .default("ISO 13485:2016 / TCCS Loc Giang Science"),
  notes: z.string().optional().nullable(),
});

async function handleGET() {
  const auth = await requireAuth("qc.inspection.read");
  if ("errorResponse" in auth) return auth.errorResponse;

  const items = await db
    .select({
      id: deviceCertificates.id,
      code: deviceCertificates.code,
      certType: deviceCertificates.certType,
      qcRecordId: deviceCertificates.qcRecordId,
      qcCode: qcRecords.code,
      hwStatus: qcRecords.hwStatus,
      swStatus: qcRecords.swStatus,
      perfStatus: qcRecords.perfStatus,
      sku: products.sku,
      productName: products.name,
      lotCode: deviceCertificates.lotCode,
      serialNo: deviceCertificates.serialNo,
      manufactureDate: deviceCertificates.manufactureDate,
      originCountry: deviceCertificates.originCountry,
      standardApplied: deviceCertificates.standardApplied,
      status: deviceCertificates.status,
      issuedByName: users.fullName,
      issuedAt: deviceCertificates.issuedAt,
      notes: deviceCertificates.notes,
    })
    .from(deviceCertificates)
    .innerJoin(qcRecords, eq(deviceCertificates.qcRecordId, qcRecords.id))
    .innerJoin(products, eq(deviceCertificates.productId, products.id))
    .innerJoin(users, eq(deviceCertificates.issuedBy, users.id))
    .orderBy(desc(deviceCertificates.issuedAt))
    .limit(100);

  const qcIds = Array.from(new Set(items.map((i) => i.qcRecordId)));
  const meas =
    qcIds.length === 0
      ? []
      : await db
          .select()
          .from(qcRecordMeasurements)
          .where(inArray(qcRecordMeasurements.qcRecordId, qcIds));

  const measByQc = new Map<string, typeof meas>();
  for (const m of meas) {
    const arr = measByQc.get(m.qcRecordId) ?? [];
    arr.push(m);
    measByQc.set(m.qcRecordId, arr);
  }

  return NextResponse.json({
    items: items.map((i) => ({ ...i, measurements: measByQc.get(i.qcRecordId) ?? [] })),
  });
}

/**
 * Issues official CO (Certificate of Origin) or CQ (Certificate of Quality)
 * strictly from a PASSED QC record.
 */
async function handlePOST(req: NextRequest) {
  const auth = await requireAuth("qc.inspection.write");
  if ("errorResponse" in auth) return auth.errorResponse;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Dữ liệu JSON không hợp lệ." }, { status: 400 });
  }

  const parsed = issueCertSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Dữ liệu chứng chỉ CO/CQ không hợp lệ." },
      { status: 400 }
    );
  }

  const data = parsed.data;
  const [qc] = await db
    .select()
    .from(qcRecords)
    .where(eq(qcRecords.id, data.qcRecordId))
    .limit(1);

  if (!qc) {
    return NextResponse.json({ error: "Không tìm thấy hồ sơ QC." }, { status: 404 });
  }
  if (qc.overallResult !== "PASSED") {
    return NextResponse.json(
      {
        error: `Chặn cấp ${data.certType}: Hồ sơ QC ${qc.code} chưa đạt (trạng thái: ${qc.overallResult}). Chỉ cấp CO/CQ cho thiết bị đạt QC!`,
        code: "QC_NOT_PASSED",
      },
      { status: 400 }
    );
  }

  const created = await db.transaction(async (tx) => {
    const code = await nextDocumentCode(tx, data.certType);
    const [cert] = await tx
      .insert(deviceCertificates)
      .values({
        code,
        certType: data.certType,
        qcRecordId: qc.id,
        productId: qc.productId,
        lotCode: qc.lotCode,
        serialNo: data.serialNo.trim().toUpperCase(),
        manufactureDate: data.manufactureDate,
        originCountry: data.originCountry,
        standardApplied: data.standardApplied,
        status: "ISSUED",
        issuedBy: auth.user.id,
        notes: data.notes ?? null,
      })
      .returning();

    await writeAuditLog(tx, {
      actorId: auth.user.id,
      action: `CERT_${data.certType}_ISSUE`,
      entityType: "DEVICE_CERTIFICATE",
      entityId: cert!.id,
      afterJson: { code: cert!.code, qcCode: qc.code, lotCode: qc.lotCode, serialNo: cert!.serialNo },
    });
    return cert;
  });

  return NextResponse.json({ item: created }, { status: 201 });
}

export const GET = withApi(handleGET);
export const POST = withApi(handlePOST);
