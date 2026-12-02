import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { debtLedgers, payments } from "@/db/schema";
import { requireAuth } from "@/lib/auth/rbac";
import { computeDebtState } from "@/lib/accounting/debt-calc";
import { writeAuditLog } from "@/lib/audit";

const confirmPaySchema = z.object({
  version: z.number().int().min(1),
  decision: z.enum(["CONFIRM", "REJECT"]).default("CONFIRM"),
  rejectionReason: z.string().trim().optional().nullable(),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth("accounting.payment.write");
  if ("errorResponse" in auth) return auth.errorResponse;

  const { id } = await context.params;
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Thiếu version xác nhận." }, { status: 400 });
  }

  const parsed = confirmPaySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Dữ liệu xác nhận không hợp lệ." }, { status: 400 });
  }

  if (parsed.data.decision === "REJECT") {
    if (!parsed.data.rejectionReason || parsed.data.rejectionReason.length < 5) {
      return NextResponse.json(
        { error: "Bắt buộc nhập lý do từ chối chứng từ thanh toán (tối thiểu 5 ký tự)." },
        { status: 400 }
      );
    }
    const [rejected] = await db
      .update(payments)
      .set({
        status: "REJECTED",
        notes: parsed.data.rejectionReason,
        updatedAt: new Date(),
        version: sql`${payments.version} + 1`,
      })
      .where(and(eq(payments.id, id), eq(payments.version, parsed.data.version), eq(payments.status, "RECORDED")))
      .returning();

    if (!rejected) {
      return NextResponse.json(
        { error: "Chứng từ thanh toán không thể từ chối hoặc đã bị thay đổi (409 Conflict)." },
        { status: 409 }
      );
    }

    await writeAuditLog(db, {
      actorId: auth.user.id,
      action: "PAYMENT_REJECT",
      entityType: "PAYMENT",
      entityId: id,
      afterJson: { code: rejected.code, reason: parsed.data.rejectionReason },
    });

    return NextResponse.json({ payment: rejected });
  }

  const result = await db.transaction(async (tx) => {
    const [pay] = await tx.select().from(payments).where(eq(payments.id, id)).limit(1);
    if (!pay) return { error: "Không tìm thấy chứng từ thanh toán.", status: 404 as const };
    if (pay.status === "CONFIRMED") {
      return { error: "Chứng từ thanh toán đã được xác nhận trước đó.", status: 409 as const };
    }
    if (pay.status === "REJECTED") {
      return { error: "Chứng từ thanh toán đã bị từ chối.", status: 409 as const };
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
      .where(and(eq(payments.id, id), eq(payments.version, parsed.data.version)))
      .returning();

    if (!updatedPay) {
      return { error: "Chứng từ thanh toán vừa bị thay đổi (409 Conflict).", status: 409 as const };
    }

    const [debt] = await tx
      .select()
      .from(debtLedgers)
      .where(eq(debtLedgers.id, pay.debtLedgerId))
      .limit(1);
    if (!debt) return { error: "Không tìm thấy sổ công nợ liên kết.", status: 404 as const };

    const newPaid = Number((Number(debt.paidAmount) + Number(pay.amount)).toFixed(2));
    const total = Number(debt.totalObligation);
    if (pay.paymentKind !== "ADVANCE" && newPaid > total + 0.01) {
      throw new Error("OVERPAYMENT_EXCEEDS_BALANCE");
    }

    const calc = computeDebtState({
      totalObligation: total,
      paidAmount: newPaid,
      dueDate: debt.dueDate,
    });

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
      .where(eq(debtLedgers.id, debt.id))
      .returning();

    await writeAuditLog(tx, {
      actorId: auth.user.id,
      action: "PAYMENT_CONFIRM",
      entityType: "PAYMENT",
      entityId: pay.id,
      afterJson: {
        paymentCode: pay.code,
        paidAmount: newPaid,
        paymentStatus: calc.paymentStatus,
        overdueStatus: calc.overdueStatus,
      },
    });

    return { payment: updatedPay, debt: updatedDebt };
  });

  if ("error" in result) {
    return NextResponse.json({ error: result.error }, { status: result.status });
  }
  return NextResponse.json(result);
}
