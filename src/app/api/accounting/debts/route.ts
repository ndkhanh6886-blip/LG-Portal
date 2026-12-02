import { NextRequest, NextResponse } from "next/server";
import ExcelJS from "exceljs";
import { z } from "zod";
import { and, desc, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { debtLedgers, deliverySlips, partners, purchaseOrders } from "@/db/schema";
import { deliverySlipGrossValue, purchaseOrderGrossValue } from "@/lib/accounting/source-value";
import { hasPermission, requireAuth } from "@/lib/auth/rbac";
import { debtScopeCondition } from "@/lib/accounting/scope";
import { computeDebtState, getTodayVietnamDateStr } from "@/lib/accounting/debt-calc";
import { writeAuditLog } from "@/lib/audit";
import { DomainError, dateOnly, parseOrThrow, pgErrorCode, readJson, withApi } from "@/lib/http";

const createDebtSchema = z.object({
  debtType: z.enum(["AR", "AP"]),
  partnerId: z.string().uuid(),
  sourceType: z.enum(["DELIVERY_SLIP", "PURCHASE_ORDER"]),
  sourceId: z.string().uuid(),
  /** Actual obligation (reconciled against PGH for AR, or actual PN + terms for AP) */
  totalObligation: z.coerce.number().positive("Nghĩa vụ công nợ phải > 0.").max(1e14).optional(),
  dueDate: dateOnly.optional().nullable(),
});

async function handleGET(req: NextRequest) {
  const auth = await requireAuth("accounting.debt.read");
  if ("errorResponse" in auth) return auth.errorResponse;

  const { searchParams } = new URL(req.url);
  const debtType = (searchParams.get("debtType") ?? "").trim();
  const format = (searchParams.get("format") ?? "json").toLowerCase();

  const scope = debtScopeCondition(auth.user);
  const conditions = [];
  if (debtType === "AR" || debtType === "AP") {
    conditions.push(eq(debtLedgers.debtType, debtType));
  }
  // ABAC Data Scoping (Sales: own customers' AR, Procurement: AP, others: none)
  if (scope) conditions.push(scope);

  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
  const rows = await db
    .select({
      id: debtLedgers.id,
      debtType: debtLedgers.debtType,
      partnerId: debtLedgers.partnerId,
      partnerCode: partners.code,
      partnerName: partners.name,
      sourceType: debtLedgers.sourceType,
      sourceId: debtLedgers.sourceId,
      totalObligation: debtLedgers.totalObligation,
      paidAmount: debtLedgers.paidAmount,
      dueDate: debtLedgers.dueDate,
      isFinanciallyClosed: debtLedgers.isFinanciallyClosed,
      version: debtLedgers.version,
      createdAt: debtLedgers.createdAt,
    })
    .from(debtLedgers)
    .innerJoin(partners, eq(debtLedgers.partnerId, partners.id))
    .where(whereClause)
    .orderBy(desc(debtLedgers.createdAt))
    .limit(500);

  const pgIds = rows.filter((r) => r.sourceType === "DELIVERY_SLIP").map((r) => r.sourceId);
  const poIds = rows.filter((r) => r.sourceType === "PURCHASE_ORDER").map((r) => r.sourceId);

  const [pgRows, poRows] = await Promise.all([
    pgIds.length > 0
      ? db.select({ id: deliverySlips.id, code: deliverySlips.code }).from(deliverySlips).where(inArray(deliverySlips.id, pgIds))
      : [],
    poIds.length > 0
      ? db.select({ id: purchaseOrders.id, code: purchaseOrders.code }).from(purchaseOrders).where(inArray(purchaseOrders.id, poIds))
      : [],
  ]);

  const sourceCodeMap = new Map<string, string>();
  for (const pg of pgRows) sourceCodeMap.set(pg.id, pg.code);
  for (const po of poRows) sourceCodeMap.set(po.id, po.code);

  const todayStr = getTodayVietnamDateStr();
  const enriched = rows.map((r) => {
    const calc = computeDebtState({
      totalObligation: Number(r.totalObligation),
      paidAmount: Number(r.paidAmount),
      dueDate: r.dueDate,
      todayStr,
    });
    return { ...r, sourceCode: sourceCodeMap.get(r.sourceId) ?? null, ...calc };
  });

  if (format === "xlsx") {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("CongNo_TuoiNo");
    ws.addRow([
      "Loại (AR/AP)",
      "Mã đối tượng",
      "Tên KH / NCC",
      "Chứng từ gốc",
      "Nghĩa vụ",
      "Đã thanh toán",
      "Còn lại",
      "Hạn thanh toán",
      "TT Thanh toán",
      "TT Thời hạn",
      "Số ngày quá hạn",
      "Tuổi nợ",
    ]);
    ws.getRow(1).font = { bold: true };
    for (const r of enriched) {
      ws.addRow([
        r.debtType,
        r.partnerCode,
        r.partnerName,
        r.sourceCode || r.sourceType,
        Number(r.totalObligation),
        Number(r.paidAmount),
        r.remainingAmount,
        r.dueDate || "",
        r.paymentStatus,
        r.overdueStatus,
        r.overdueDays,
        r.agingBucket,
      ]);
    }
    const buf = await wb.xlsx.writeBuffer();
    return new NextResponse(new Uint8Array(buf as ArrayBuffer), {
      status: 200,
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="LocGiang_CongNo_${todayStr}.xlsx"`,
      },
    });
  }

  return NextResponse.json({ items: enriched });
}

/** Server-side value of the source document (AR = PG incl. VAT, AP = PO grandTotal). */
async function sourceDocumentValue(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  data: z.infer<typeof createDebtSchema>
): Promise<{ partnerId: string; value: number; label: string }> {
  if (data.debtType === "AR") {
    if (data.sourceType !== "DELIVERY_SLIP") {
      throw new DomainError("Công nợ phải thu (AR) phải lập theo Phiếu giao hàng (PG).", "INVALID_SOURCE", 400);
    }
    const pg = await deliverySlipGrossValue(tx, data.sourceId);
    if (pg.status !== "ISSUED" && pg.status !== "RECEIVED") {
      throw new DomainError(`PG ${pg.code} chưa phát hành hoặc đã hủy.`, "SOURCE_NOT_ISSUED", 409);
    }
    return { partnerId: pg.partnerId, value: pg.value, label: pg.code };
  }
  if (data.sourceType !== "PURCHASE_ORDER") {
    throw new DomainError("Công nợ phải trả (AP) phải lập theo Đơn mua hàng (PO).", "INVALID_SOURCE", 400);
  }
  const po = await purchaseOrderGrossValue(tx, data.sourceId);
  if (!["APPROVED", "ORDERED", "PARTIAL_RECEIVED", "COMPLETED"].includes(po.status)) {
    throw new DomainError(`PO ${po.code} chưa duyệt hoặc đã hủy.`, "SOURCE_NOT_APPROVED", 409);
  }
  return { partnerId: po.partnerId, value: po.value, label: po.code };
}

async function handlePOST(req: NextRequest) {
  const auth = await requireAuth("accounting.payment.write");
  if ("errorResponse" in auth) return auth.errorResponse;

  const data = parseOrThrow(createDebtSchema, await readJson(req), "Dữ liệu công nợ không hợp lệ.");

  try {
    const created = await db.transaction(async (tx) => {
      const src = await sourceDocumentValue(tx, data);
      if (src.partnerId !== data.partnerId) {
        throw new DomainError(`Đối tượng công nợ không khớp với chứng từ ${src.label}.`, "PARTNER_MISMATCH", 400);
      }
      // Obligation defaults to the document value and may be reconciled down, never above it.
      const obligation = data.totalObligation ?? src.value;
      if (obligation <= 0) {
        throw new DomainError("Nghĩa vụ công nợ phải > 0.", "INVALID_AMOUNT", 400);
      }
      if (obligation > src.value + 0.005) {
        throw new DomainError(
          `Nghĩa vụ công nợ (${obligation.toLocaleString("vi-VN")} đ) vượt giá trị chứng từ ${src.label} (${src.value.toLocaleString("vi-VN")} đ).`,
          "OBLIGATION_EXCEEDS_SOURCE",
          400
        );
      }
      const calc = computeDebtState({ totalObligation: obligation, paidAmount: 0, dueDate: data.dueDate ?? null });
      const [row] = await tx
        .insert(debtLedgers)
        .values({
          debtType: data.debtType,
          partnerId: data.partnerId,
          sourceType: data.sourceType,
          sourceId: data.sourceId,
          totalObligation: obligation.toFixed(2),
          paidAmount: "0.00",
          dueDate: data.dueDate ?? null,
          paymentStatus: calc.paymentStatus,
          overdueStatus: calc.overdueStatus,
        })
        .returning();
      if (!row) throw new Error("Failed to create debt ledger");
      await writeAuditLog(tx, {
        actorId: auth.user.id,
        action: "DEBT_LEDGER_CREATE",
        entityType: "DEBT_LEDGER",
        entityId: row.id,
        afterJson: { ...row, sourceValue: src.value },
      });
      return row;
    });
    return NextResponse.json({ item: created }, { status: 201 });
  } catch (err: unknown) {
    if (pgErrorCode(err) === "23505") {
      throw new DomainError("Chứng từ gốc này đã được tạo sổ công nợ trước đó.", "DUPLICATE", 409);
    }
    throw err;
  }
}

export const GET = withApi(handleGET);
export const POST = withApi(handlePOST);
