import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { desc, eq } from "drizzle-orm";
import { db } from "@/db";
import {
  goodsReceipts,
  iqcInspections,
  ncrCapaRecords,
  partners,
  products,
  purchaseOrders,
  users,
} from "@/db/schema";
import { requireAuth } from "@/lib/auth/rbac";
import { nextDocumentCode } from "@/lib/sequence";
import { writeAuditLog } from "@/lib/audit";
import { getFilesByEntityIds } from "@/lib/files/attach-map";

const createIqcSchema = z.object({
  goodsReceiptId: z.string().uuid().optional().nullable(),
  purchaseOrderId: z.string().uuid().optional().nullable(),
  supplierId: z.string().uuid().optional().nullable(),
  productId: z.string().uuid(),
  lotCode: z.string().trim().min(1, "Số Lô NVL đầu vào là bắt buộc.").max(80),
  receivedQty: z.coerce.number().positive(),
  sampledQty: z.coerce.number().positive(),
  passedQty: z.coerce.number().min(0),
  failedQty: z.coerce.number().min(0).default(0),
  supplierCoaVerified: z.boolean().default(true),
  decision: z.enum(["RELEASED", "QUARANTINE", "REJECTED_RETURN"]).default("RELEASED"),
  notes: z.string().trim().optional().nullable(),
});

export async function GET() {
  const auth = await requireAuth("qc.inspection.read");
  if ("errorResponse" in auth) return auth.errorResponse;

  const rows = await db
    .select({
      id: iqcInspections.id,
      code: iqcInspections.code,
      pnCode: goodsReceipts.code,
      poCode: purchaseOrders.code,
      supplierName: partners.name,
      sku: products.sku,
      productName: products.name,
      lotCode: iqcInspections.lotCode,
      receivedQty: iqcInspections.receivedQty,
      sampledQty: iqcInspections.sampledQty,
      passedQty: iqcInspections.passedQty,
      failedQty: iqcInspections.failedQty,
      supplierCoaVerified: iqcInspections.supplierCoaVerified,
      decision: iqcInspections.decision,
      notes: iqcInspections.notes,
      inspectorName: users.fullName,
      inspectedAt: iqcInspections.inspectedAt,
    })
    .from(iqcInspections)
    .innerJoin(products, eq(iqcInspections.productId, products.id))
    .innerJoin(users, eq(iqcInspections.inspectedBy, users.id))
    .leftJoin(goodsReceipts, eq(iqcInspections.goodsReceiptId, goodsReceipts.id))
    .leftJoin(purchaseOrders, eq(iqcInspections.purchaseOrderId, purchaseOrders.id))
    .leftJoin(partners, eq(iqcInspections.supplierId, partners.id))
    .orderBy(desc(iqcInspections.inspectedAt))
    .limit(50);

  const fileMap = await getFilesByEntityIds("IQC_RECORD", rows.map((r) => r.id));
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

  const parsed = createIqcSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Dữ liệu kiểm định đầu vào IQC không hợp lệ." },
      { status: 400 }
    );
  }

  const data = parsed.data;
  const result = await db.transaction(async (tx) => {
    const code = await nextDocumentCode(tx, "IQC");
    const [iqc] = await tx
      .insert(iqcInspections)
      .values({
        code,
        goodsReceiptId: data.goodsReceiptId ?? null,
        purchaseOrderId: data.purchaseOrderId ?? null,
        supplierId: data.supplierId ?? null,
        productId: data.productId,
        lotCode: data.lotCode.toUpperCase(),
        receivedQty: data.receivedQty.toFixed(4),
        sampledQty: data.sampledQty.toFixed(4),
        passedQty: data.passedQty.toFixed(4),
        failedQty: data.failedQty.toFixed(4),
        supplierCoaVerified: data.supplierCoaVerified,
        decision: data.decision,
        notes: data.notes ?? null,
        inspectedBy: auth.user.id,
      })
      .returning();

    if (!iqc) throw new Error("Failed to create IQC");

    // ISO 13485 Clause 8.3: auto-open NCR when incoming material is quarantined or rejected
    let autoNcrCode: string | null = null;
    if (data.decision !== "RELEASED") {
      autoNcrCode = await nextDocumentCode(tx, "NCR");
      await tx.insert(ncrCapaRecords).values({
        code: autoNcrCode,
        sourceType: "IQC",
        sourceRefCode: iqc.code,
        productId: data.productId,
        lotCode: data.lotCode.toUpperCase(),
        severity: data.decision === "REJECTED_RETURN" ? "CRITICAL" : "MAJOR",
        defectDescription:
          data.notes ||
          `IQC phát hiện NVL đầu vào không đạt (${data.failedQty}/${data.sampledQty} mẫu lỗi, quyết định: ${data.decision}).`,
        disposition: data.decision === "REJECTED_RETURN" ? "RETURN_SUPPLIER" : "PENDING",
        status: "OPEN",
        ownerId: auth.user.id,
      });
    }

    await writeAuditLog(tx, {
      actorId: auth.user.id,
      action: "IQC_INSPECT",
      entityType: "IQC_INSPECTION",
      entityId: iqc.id,
      afterJson: { code: iqc.code, decision: iqc.decision, autoNcrCode },
    });

    return { iqc, autoNcrCode };
  });

  return NextResponse.json({ item: result.iqc, autoNcrCode: result.autoNcrCode }, { status: 201 });
}
