import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { debtLedgers, partners, payments } from "@/db/schema";
import { requireAuth } from "@/lib/auth/rbac";
import { nextDocumentCode } from "@/lib/sequence";
import { writeAuditLog } from "@/lib/audit";
import { getFilesByEntityIds } from "@/lib/files/attach-map";

const createPaymentSchema = z.object({
  debtLedgerId: z.string().uuid(),
  paymentKind: z.enum(["PARTIAL", "FULL", "ADVANCE"]),
  amount: z.coerce.number().positive("Số tiền thanh toán phải > 0.").optional(),
  paymentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  method: z.enum(["CASH", "BANK_TRANSFER", "OTHER"]).default("BANK_TRANSFER"),
  notes: z.string().optional().nullable(),
});

export async function GET() {
  const auth = await requireAuth("accounting.debt.read");
  if ("errorResponse" in auth) return auth.errorResponse;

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
      notes: payments.notes,
      version: payments.version,
      createdAt: payments.createdAt,
    })
    .from(payments)
    .innerJoin(debtLedgers, eq(payments.debtLedgerId, debtLedgers.id))
    .innerJoin(partners, eq(debtLedgers.partnerId, partners.id))
    .orderBy(desc(payments.createdAt))
    .limit(50);

  const fileMap = await getFilesByEntityIds("PAYMENT_SLIP", items.map((i) => i.id));
  return NextResponse.json({
    items: items.map((i) => ({ ...i, files: fileMap.get(i.id) ?? [] })),
  });
}

/**
 * Records a payment (PARTIAL / FULL / ADVANCE) in status = RECORDED.
 * Per Loc Giang V3 Section 2.7: balance is ONLY updated after Accountant CONFIRMS.
 * Blocks overpayment in standard flow (PARTIAL/FULL).
 */
export async function POST(req: NextRequest) {
  const auth = await requireAuth("accounting.payment.write");
  if ("errorResponse" in auth) return auth.errorResponse;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Dữ liệu JSON không hợp lệ." }, { status: 400 });
  }

  const parsed = createPaymentSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Dữ liệu thanh toán không hợp lệ." },
      { status: 400 }
    );
  }

  const data = parsed.data;
  const [debt] = await db
    .select()
    .from(debtLedgers)
    .where(eq(debtLedgers.id, data.debtLedgerId))
    .limit(1);

  if (!debt) {
    return NextResponse.json({ error: "Không tìm thấy sổ công nợ." }, { status: 404 });
  }

  const remaining = Math.max(0, Number(debt.totalObligation) - Number(debt.paidAmount));
  const payAmount = data.paymentKind === "FULL" ? remaining : (data.amount ?? 0);

  if (payAmount <= 0) {
    return NextResponse.json({ error: "Số tiền thanh toán phải > 0." }, { status: 400 });
  }
  if (data.paymentKind !== "ADVANCE" && payAmount > remaining + 0.01) {
    return NextResponse.json(
      {
        error: `Không được thanh toán vượt số dư công nợ còn lại (${remaining.toLocaleString("vi-VN")} đ).`,
        code: "OVERPAYMENT_BLOCKED",
      },
      { status: 400 }
    );
  }

  const created = await db.transaction(async (tx) => {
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
