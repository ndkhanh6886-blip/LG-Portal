import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { and, desc, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { debtLedgers, partners, payments } from "@/db/schema";
import { requireAuth } from "@/lib/auth/rbac";
import { nextDocumentCode } from "@/lib/sequence";
import { writeAuditLog } from "@/lib/audit";
import { getFilesByEntityIds } from "@/lib/files/attach-map";
import { DomainError, dateOnly, paginationMeta, parseOrThrow, parsePagination, readJson, withApi } from "@/lib/http";
import { debtScopeCondition } from "@/lib/accounting/scope";

const createPaymentSchema = z.object({
  debtLedgerId: z.string().uuid(),
  paymentKind: z.enum(["PARTIAL", "FULL", "ADVANCE"]),
  amount: z.coerce.number().positive("Số tiền thanh toán phải > 0.").max(1e14).optional(),
  paymentDate: dateOnly,
  method: z.enum(["CASH", "BANK_TRANSFER", "OTHER"]).default("BANK_TRANSFER"),
  notes: z.string().max(4000).optional().nullable(),
});

async function handleGET(req: NextRequest) {
  const auth = await requireAuth("accounting.debt.read");
  if ("errorResponse" in auth) return auth.errorResponse;

  const { searchParams } = new URL(req.url);
  const { page, pageSize, offset } = parsePagination(searchParams, { defaultSize: 50, maxSize: 200 });
  const scope = debtScopeCondition(auth.user);
  const [countRes] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(payments)
    .innerJoin(debtLedgers, eq(payments.debtLedgerId, debtLedgers.id))
    .innerJoin(partners, eq(debtLedgers.partnerId, partners.id))
    .where(scope);

  const items = await db
    .select({
      id: payments.id,
      code: payments.code,
      debtLedgerId: payments.debtLedgerId,
      debtType: debtLedgers.debtType,
      partnerCode: partners.code,
      partnerName: partners.name,
      partnerAddress: partners.address,
      partnerTaxCode: partners.taxCode,
      paymentKind: payments.paymentKind,
      amount: payments.amount,
      paymentDate: payments.paymentDate,
      method: payments.method,
      status: payments.status,
      confirmedAt: payments.confirmedAt,
      statusReason: payments.statusReason,
      notes: payments.notes,
      version: payments.version,
      createdAt: payments.createdAt,
    })
    .from(payments)
    .innerJoin(debtLedgers, eq(payments.debtLedgerId, debtLedgers.id))
    .innerJoin(partners, eq(debtLedgers.partnerId, partners.id))
    .where(scope)
    .orderBy(desc(payments.createdAt))
    .limit(pageSize)
    .offset(offset);

  const fileMap = await getFilesByEntityIds("PAYMENT_SLIP", items.map((i) => i.id));
  return NextResponse.json({
    items: items.map((i) => ({ ...i, files: fileMap.get(i.id) ?? [] })),
    pagination: paginationMeta(page, pageSize, countRes?.total ?? 0),
  });
}

/**
 * Records a payment (PARTIAL / FULL / ADVANCE) in status = RECORDED.
 * Per Loc Giang V3 Section 2.7: balance is ONLY updated after Accountant CONFIRMS.
 * The debt row is locked so that the remaining balance accounts for payments still awaiting
 * confirmation (two RECORDED payments can no longer together exceed the balance).
 */
async function handlePOST(req: NextRequest) {
  const auth = await requireAuth("accounting.payment.write");
  if ("errorResponse" in auth) return auth.errorResponse;

  const data = parseOrThrow(createPaymentSchema, await readJson(req), "Dữ liệu thanh toán không hợp lệ.");

  const created = await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT id FROM debt_ledgers WHERE id = ${data.debtLedgerId} FOR UPDATE`);
    const [debt] = await tx.select().from(debtLedgers).where(eq(debtLedgers.id, data.debtLedgerId)).limit(1);
    if (!debt) throw new DomainError("Không tìm thấy sổ công nợ.", "NOT_FOUND", 404);
    if (debt.isFinanciallyClosed) {
      throw new DomainError("Sổ công nợ đã tất toán, không thể ghi nhận thêm thanh toán.", "DEBT_CLOSED", 409);
    }

    const [pendingRes] = await tx
      .select({ total: sql<string>`COALESCE(SUM(${payments.amount}), 0)` })
      .from(payments)
      .where(and(eq(payments.debtLedgerId, debt.id), eq(payments.status, "RECORDED")));
    const pending = Number(pendingRes?.total ?? 0);
    const remaining = Number((Number(debt.totalObligation) - Number(debt.paidAmount) - pending).toFixed(2));
    const payAmount = data.paymentKind === "FULL" ? remaining : (data.amount ?? 0);

    if (payAmount <= 0) {
      throw new DomainError(
        pending > 0
          ? `Số dư còn lại đã được ghi nhận bởi chứng từ đang chờ xác nhận (${pending.toLocaleString("vi-VN")} đ).`
          : "Số tiền thanh toán phải > 0.",
        "INVALID_AMOUNT",
        400
      );
    }
    // ADVANCE is a prepayment against this ledger: still bounded by the obligation (paid <= total).
    if (payAmount > remaining + 0.005) {
      throw new DomainError(
        `Không được thanh toán vượt số dư công nợ còn lại (${remaining.toLocaleString("vi-VN")} đ` +
          (pending > 0 ? `, đã trừ ${pending.toLocaleString("vi-VN")} đ đang chờ xác nhận` : "") +
          ").",
        "OVERPAYMENT_BLOCKED",
        400
      );
    }

    const code = await nextDocumentCode(tx, "PAY");
    const [pay] = await tx
      .insert(payments)
      .values({
        code,
        debtLedgerId: debt.id,
        paymentKind: data.paymentKind,
        amount: payAmount.toFixed(2),
        paymentDate: data.paymentDate,
        method: data.method,
        status: "RECORDED",
        notes: data.notes ?? null,
        createdBy: auth.user.id,
      })
      .returning();
    if (!pay) throw new Error("Failed to record payment");

    await writeAuditLog(tx, {
      actorId: auth.user.id,
      action: "PAYMENT_RECORD",
      entityType: "PAYMENT",
      entityId: pay.id,
      afterJson: { code: pay.code, amount: pay.amount, kind: pay.paymentKind },
    });
    return pay;
  });

  return NextResponse.json({ item: created }, { status: 201 });
}

export const GET = withApi(handleGET);
export const POST = withApi(handlePOST);
