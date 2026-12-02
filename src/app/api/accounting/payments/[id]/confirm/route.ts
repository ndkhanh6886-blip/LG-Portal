import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { debtLedgers, payments } from "@/db/schema";
import { requireAuth } from "@/lib/auth/rbac";
import { computeDebtState } from "@/lib/accounting/debt-calc";
import { writeAuditLog } from "@/lib/audit";
import { DomainError, assertUuidParam, parseOrThrow, readJson, withApi } from "@/lib/http";

const confirmPaySchema = z.object({
  version: z.number().int().min(1),
  decision: z.enum(["CONFIRM", "REJECT"]).default("CONFIRM"),
  rejectionReason: z.string().trim().max(2000).optional().nullable(),
});

/**
 * Confirms (or rejects) a RECORDED payment. The debt ledger row is locked FOR UPDATE and checked
 * against its version, so two concurrent confirmations can never double-count or overpay.
 */
async function handlePOST(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth("accounting.payment.write");
  if ("errorResponse" in auth) return auth.errorResponse;

  const id = assertUuidParam((await context.params).id, "chứng từ thanh toán");
  const data = parseOrThrow(confirmPaySchema, await readJson(req), "Dữ liệu xác nhận không hợp lệ.");

  if (data.decision === "REJECT" && (!data.rejectionReason || data.rejectionReason.length < 5)) {
    throw new DomainError(
      "Bắt buộc nhập lý do từ chối chứng từ thanh toán (tối thiểu 5 ký tự).",
      "REASON_REQUIRED",
      400
    );
  }

  const result = await db.transaction(async (tx) => {
    const [payHead] = await tx
      .select({ debtLedgerId: payments.debtLedgerId })
      .from(payments)
      .where(eq(payments.id, id))
      .limit(1);
    if (!payHead) throw new DomainError("Không tìm thấy chứng từ thanh toán.", "NOT_FOUND", 404);

    // Lock order: debt ledger first, then the payment (same order as payment recording).
    await tx.execute(sql`SELECT id FROM debt_ledgers WHERE id = ${payHead.debtLedgerId} FOR UPDATE`);
    await tx.execute(sql`SELECT id FROM payments WHERE id = ${id} FOR UPDATE`);
    const [pay] = await tx.select().from(payments).where(eq(payments.id, id)).limit(1);
    if (!pay) throw new DomainError("Không tìm thấy chứng từ thanh toán.", "NOT_FOUND", 404);
    if (pay.status === "CONFIRMED") {
      throw new DomainError("Chứng từ thanh toán đã được xác nhận trước đó.", "ALREADY_CONFIRMED", 409);
    }
    if (pay.status === "REJECTED") {
      throw new DomainError("Chứng từ thanh toán đã bị từ chối.", "ALREADY_REJECTED", 409);
    }
    if (pay.version !== data.version) {
      throw new DomainError("Chứng từ thanh toán vừa bị thay đổi (409 Conflict).", "VERSION_CONFLICT", 409);
    }

    if (data.decision === "REJECT") {
      const [rejected] = await tx
        .update(payments)
        .set({
          status: "REJECTED",
          statusReason: data.rejectionReason,
          updatedAt: new Date(),
          version: sql`${payments.version} + 1`,
        })
        .where(and(eq(payments.id, id), eq(payments.version, data.version)))
        .returning();
      if (!rejected) throw new DomainError("Chứng từ thanh toán vừa bị thay đổi (409 Conflict).", "VERSION_CONFLICT", 409);
      await writeAuditLog(tx, {
        actorId: auth.user.id,
        action: "PAYMENT_REJECT",
        entityType: "PAYMENT",
        entityId: id,
        reason: data.rejectionReason ?? undefined,
        afterJson: { code: rejected.code },
      });
      return { payment: rejected };
    }

    const [debt] = await tx.select().from(debtLedgers).where(eq(debtLedgers.id, pay.debtLedgerId)).limit(1);
    if (!debt) throw new DomainError("Không tìm thấy sổ công nợ liên kết.", "NOT_FOUND", 404);
    if (debt.isFinanciallyClosed) {
      throw new DomainError("Sổ công nợ đã tất toán, không thể xác nhận thêm.", "DEBT_CLOSED", 409);
    }

    const total = Number(debt.totalObligation);
    const newPaid = Number((Number(debt.paidAmount) + Number(pay.amount)).toFixed(2));
    if (newPaid > total + 0.005) {
      throw new DomainError(
        `Xác nhận chứng từ ${pay.code} sẽ vượt nghĩa vụ công nợ (${total.toLocaleString("vi-VN")} đ). Hãy từ chối chứng từ này.`,
        "OVERPAYMENT_EXCEEDS_BALANCE",
        409
      );
    }

    const [updatedPay] = await tx
      .update(payments)
      .set({
        status: "CONFIRMED",
        confirmedBy: auth.user.id,
        confirmedAt: new Date(),
        updatedAt: new Date(),
        version: sql`${payments.version} + 1`,
      })
      .where(and(eq(payments.id, id), eq(payments.version, data.version)))
      .returning();
    if (!updatedPay) throw new DomainError("Chứng từ thanh toán vừa bị thay đổi (409 Conflict).", "VERSION_CONFLICT", 409);

    const calc = computeDebtState({ totalObligation: total, paidAmount: newPaid, dueDate: debt.dueDate });
    const isClosed = calc.remainingAmount === 0;
    const [updatedDebt] = await tx
      .update(debtLedgers)
      .set({
        paidAmount: newPaid.toFixed(2),
        paymentStatus: calc.paymentStatus,
        overdueStatus: calc.overdueStatus,
        isFinanciallyClosed: isClosed,
        closedBy: isClosed ? auth.user.id : null,
        closedAt: isClosed ? new Date() : null,
        updatedAt: new Date(),
        version: sql`${debtLedgers.version} + 1`,
      })
      .where(and(eq(debtLedgers.id, debt.id), eq(debtLedgers.version, debt.version)))
      .returning();
    if (!updatedDebt) throw new DomainError("Sổ công nợ vừa bị thay đổi (409 Conflict).", "VERSION_CONFLICT", 409);

    await writeAuditLog(tx, {
      actorId: auth.user.id,
      action: "PAYMENT_CONFIRM",
      entityType: "PAYMENT",
      entityId: pay.id,
      afterJson: {
        paymentCode: pay.code,
        recordedBy: pay.createdBy,
        paidAmount: newPaid,
        paymentStatus: calc.paymentStatus,
        overdueStatus: calc.overdueStatus,
      },
    });

    return { payment: updatedPay, debt: updatedDebt };
  });

  return NextResponse.json(result);
}

export const POST = withApi(handlePOST);
