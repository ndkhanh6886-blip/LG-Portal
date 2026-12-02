import { NextRequest, NextResponse } from "next/server";
import ExcelJS from "exceljs";
import { z } from "zod";
import { and, desc, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { debtLedgers, deliverySlips, partners, purchaseOrders } from "@/db/schema";
import { hasPermission, requireAuth } from "@/lib/auth/rbac";
import { computeDebtState, getTodayVietnamDateStr } from "@/lib/accounting/debt-calc";
import { writeAuditLog } from "@/lib/audit";

const createDebtSchema = z.object({
  debtType: z.enum(["AR", "AP"]),
  partnerId: z.string().uuid(),
  sourceType: z.enum(["DELIVERY_SLIP", "PURCHASE_ORDER"]),
  sourceId: z.string().uuid(),
  /** Actual obligation (reconciled against PGH for AR, or actual PN + terms for AP) */
  totalObligation: z.coerce.number().positive("Nghĩa vụ công nợ phải > 0."),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
});

export async function GET(req: NextRequest) {
  const auth = await requireAuth("accounting.debt.read");
  if ("errorResponse" in auth) return auth.errorResponse;

  const { searchParams } = new URL(req.url);
  const debtType = (searchParams.get("debtType") ?? "").trim();
  const format = (searchParams.get("format") ?? "json").toLowerCase();

  const canReadAll = hasPermission(auth.user, "accounting.debt.read_all");
  const conditions = [];
  if (debtType === "AR" || debtType === "AP") {
    conditions.push(eq(debtLedgers.debtType, debtType));
  }
  // ABAC Data Scoping: Sales reps only view AR of their assigned customers
  if (!canReadAll && auth.user.departmentCodes.has("SALES")) {
    conditions.push(eq(debtLedgers.debtType, "AR"));
    conditions.push(eq(partners.assignedSalesId, auth.user.id));
  } else if (!canReadAll && auth.user.departmentCodes.has("PROCUREMENT")) {
    conditions.push(eq(debtLedgers.debtType, "AP"));
  }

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

export async function POST(req: NextRequest) {
  const auth = await requireAuth("accounting.payment.write");
  if ("errorResponse" in auth) return auth.errorResponse;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Dữ liệu JSON không hợp lệ." }, { status: 400 });
  }

  const parsed = createDebtSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Dữ liệu công nợ không hợp lệ." },
      { status: 400 }
    );
  }

  const data = parsed.data;
  const calc = computeDebtState({
    totalObligation: data.totalObligation,
    paidAmount: 0,
    dueDate: data.dueDate ?? null,
  });

  try {
    const [created] = await db
      .insert(debtLedgers)
      .values({
        debtType: data.debtType,
        partnerId: data.partnerId,
        sourceType: data.sourceType,
        sourceId: data.sourceId,
        totalObligation: data.totalObligation.toFixed(2),
        paidAmount: "0.00",
        dueDate: data.dueDate ?? null,
        paymentStatus: calc.paymentStatus,
        overdueStatus: calc.overdueStatus,
      })
      .returning();

    if (created) {
      await writeAuditLog(db, {
        actorId: auth.user.id,
        action: "DEBT_LEDGER_CREATE",
        entityType: "DEBT_LEDGER",
        entityId: created.id,
        afterJson: created,
      });
    }
    return NextResponse.json({ item: created }, { status: 201 });
  } catch (err: unknown) {
    if ((err as { code?: string })?.code === "23505") {
      return NextResponse.json(
        { error: "Chứng từ gốc này đã được tạo sổ công nợ trước đó." },
        { status: 409 }
      );
    }
    throw err;
  }
}
