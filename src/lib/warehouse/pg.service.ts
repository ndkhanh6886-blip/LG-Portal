import { and, asc, desc, eq, sql } from "drizzle-orm";
import type { DbTransaction } from "@/db";
import {
  deliverySlipItems,
  deliverySlips,
  purchaseRequestItems,
  purchaseRequests,
  salesOrderItems,
  salesOrders,
} from "@/db/schema";
import { DomainError } from "@/lib/http";
import { normalizeCode } from "@/lib/text";
import { postWarehouseMovement } from "@/lib/inventory/ledger.service";

const EPS = 0.0001;

export interface PgLineInput {
  productId: string;
  lotCode?: string | null;
  serialNo?: string | null;
  quantity: number;
  notes?: string | null;
}

export interface PreparedPgLine {
  productId: string;
  lotCodeNorm: string;
  serialNoNorm: string;
  quantity: number;
  unitPrice: number;
  notes: string | null;
}

type SoRow = typeof salesOrders.$inferSelect;
type PrRow = typeof purchaseRequests.$inferSelect;

/** Merge duplicate product+lot+serial lines so a single request cannot bypass per-line checks. */
export function aggregatePgLines(items: PgLineInput[]): Array<Omit<PreparedPgLine, "unitPrice">> {
  const map = new Map<string, Omit<PreparedPgLine, "unitPrice">>();
  for (const it of items) {
    const lot = normalizeCode(it.lotCode);
    const serial = normalizeCode(it.serialNo);
    const key = `${it.productId}|${lot}|${serial}`;
    const cur = map.get(key);
    if (cur) {
      cur.quantity = Number((cur.quantity + it.quantity).toFixed(4));
    } else {
      map.set(key, {
        productId: it.productId,
        lotCodeNorm: lot,
        serialNoNorm: serial,
        quantity: it.quantity,
        notes: it.notes ?? null,
      });
    }
  }
  return [...map.values()];
}

function sumByProduct(lines: Array<{ productId: string; quantity: number }>): Map<string, number> {
  const m = new Map<string, number>();
  for (const l of lines) m.set(l.productId, (m.get(l.productId) ?? 0) + l.quantity);
  return m;
}

async function lockSo(tx: DbTransaction, soId: string): Promise<SoRow> {
  await tx.execute(sql`SELECT id FROM sales_orders WHERE id = ${soId} FOR UPDATE`);
  const [so] = await tx.select().from(salesOrders).where(eq(salesOrders.id, soId)).limit(1);
  if (!so) throw new DomainError("Không tìm thấy đơn hàng (SO) liên kết.", "SO_NOT_FOUND", 404);
  return so;
}

async function lockPr(tx: DbTransaction, prId: string): Promise<PrRow> {
  await tx.execute(sql`SELECT id FROM purchase_requests WHERE id = ${prId} FOR UPDATE`);
  const [pr] = await tx.select().from(purchaseRequests).where(eq(purchaseRequests.id, prId)).limit(1);
  if (!pr) throw new DomainError("Không tìm thấy phiếu đề xuất (PR) liên kết.", "PR_NOT_FOUND", 404);
  return pr;
}

function assertSoDeliverable(so: SoRow) {
  if (so.approvalStatus === "PENDING" || so.approvalStatus === "REJECTED") {
    throw new DomainError(
      `Đơn hàng ${so.code} chưa được Quản lý duyệt (trạng thái: ${so.approvalStatus}). Chặn xuất kho.`,
      "SO_NOT_APPROVED",
      400
    );
  }
  if (so.fulfillmentStatus === "CANCELED") {
    throw new DomainError(`Đơn hàng ${so.code} đã hủy, không thể xuất kho.`, "SO_CANCELED", 409);
  }
  if (so.fulfillmentStatus === "DELIVERED") {
    throw new DomainError(`Đơn hàng ${so.code} đã giao đủ.`, "SO_ALREADY_DELIVERED", 409);
  }
}

function assertPrIssuable(pr: PrRow) {
  if (!["APPROVED", "PARTIAL_ISSUED"].includes(pr.status)) {
    throw new DomainError(
      `Không thể xuất NVL cho phiếu đề xuất ${pr.code} chưa được Quản lý duyệt (trạng thái: ${pr.status}).`,
      "PR_NOT_APPROVED",
      400
    );
  }
}

/**
 * Validates PG lines against the source document (SO / PR) and prices them from the SO.
 * `pendingByProduct` = quantities already sitting on other PREPARING slips of the same source,
 * which also count against the remaining quantity (prevents two drafts both taking the balance).
 */
export async function preparePgLines(
  tx: DbTransaction,
  input: {
    slipType: "SO_DELIVERY" | "PR_DEPT_ISSUE";
    salesOrderId?: string | null;
    purchaseRequestId?: string | null;
    targetDepartmentId?: string | null;
    items: PgLineInput[];
    excludeSlipId?: string;
  }
): Promise<PreparedPgLine[]> {
  const lines = aggregatePgLines(input.items);
  const pending = await pendingQtyBySource(tx, input);

  if (input.slipType === "SO_DELIVERY") {
    if (!input.salesOrderId) {
      throw new DomainError("Phiếu giao hàng bán bắt buộc liên kết đơn hàng (SO).", "SO_REQUIRED", 400);
    }
    const so = await lockSo(tx, input.salesOrderId);
    assertSoDeliverable(so);
    const soLines = await tx.select().from(salesOrderItems).where(eq(salesOrderItems.salesOrderId, so.id));
    const want = sumByProduct(lines);
    for (const [productId, qty] of want) {
      const matches = soLines.filter((l) => l.productId === productId);
      if (matches.length === 0) {
        throw new DomainError(`Mặt hàng xuất không có trong đơn ${so.code}.`, "LINE_NOT_IN_SO", 400);
      }
      const remaining =
        matches.reduce((s, l) => s + Number(l.quantity) - Number(l.deliveredQty), 0) - (pending.get(productId) ?? 0);
      if (qty > remaining + EPS) {
        throw new DomainError(
          `Chặn giao vượt số lượng đặt trên ${so.code}: còn được giao ${Number(remaining.toFixed(4))}, yêu cầu xuất ${qty}.`,
          "OVER_DELIVERY_BLOCKED",
          400
        );
      }
    }
    // Price every PG line from the SO (weighted average if the product appears on several SO lines).
    return lines.map((l) => {
      const matches = soLines.filter((s) => s.productId === l.productId);
      const totQty = matches.reduce((s, m) => s + Number(m.quantity), 0);
      const totVal = matches.reduce((s, m) => s + Number(m.quantity) * Number(m.unitPrice), 0);
      return { ...l, unitPrice: totQty > 0 ? Number((totVal / totQty).toFixed(2)) : 0 };
    });
  }

  if (!input.purchaseRequestId) {
    throw new DomainError("Xuất NVL cho bộ phận bắt buộc liên kết phiếu đề xuất (PR) đã duyệt.", "PR_REQUIRED", 400);
  }
  const pr = await lockPr(tx, input.purchaseRequestId);
  assertPrIssuable(pr);
  if (!input.targetDepartmentId || input.targetDepartmentId !== pr.departmentId) {
    throw new DomainError(
      `Bộ phận nhận phải đúng bộ phận đề xuất của ${pr.code}.`,
      "TARGET_DEPT_MISMATCH",
      400
    );
  }
  const prLines = await tx
    .select()
    .from(purchaseRequestItems)
    .where(eq(purchaseRequestItems.purchaseRequestId, pr.id));
  for (const [productId, qty] of sumByProduct(lines)) {
    const matches = prLines.filter((l) => l.productId === productId);
    if (matches.length === 0) {
      throw new DomainError(`Mặt hàng xuất không có trong phiếu ${pr.code}.`, "LINE_NOT_IN_PR", 400);
    }
    const remaining =
      matches.reduce((s, l) => s + Number(l.requestedQty) - Number(l.issuedQty), 0) - (pending.get(productId) ?? 0);
    if (qty > remaining + EPS) {
      throw new DomainError(
        `Chặn cấp vượt số lượng đề xuất trên ${pr.code}: còn được cấp ${Number(remaining.toFixed(4))}, yêu cầu ${qty}.`,
        "OVER_ISSUE_BLOCKED",
        400
      );
    }
  }
  // Internal issue: no sales value.
  return lines.map((l) => ({ ...l, unitPrice: 0 }));
}

async function pendingQtyBySource(
  tx: DbTransaction,
  input: { salesOrderId?: string | null; purchaseRequestId?: string | null; slipType: string; excludeSlipId?: string }
): Promise<Map<string, number>> {
  const sourceCond =
    input.slipType === "SO_DELIVERY"
      ? input.salesOrderId
        ? eq(deliverySlips.salesOrderId, input.salesOrderId)
        : undefined
      : input.purchaseRequestId
        ? eq(deliverySlips.purchaseRequestId, input.purchaseRequestId)
        : undefined;
  if (!sourceCond) return new Map();
  const rows = await tx
    .select({ productId: deliverySlipItems.productId, qty: deliverySlipItems.quantity, slipId: deliverySlips.id })
    .from(deliverySlipItems)
    .innerJoin(deliverySlips, eq(deliverySlipItems.deliverySlipId, deliverySlips.id))
    .where(and(sourceCond, eq(deliverySlips.status, "PREPARING")));
  const m = new Map<string, number>();
  for (const r of rows) {
    if (r.slipId === input.excludeSlipId) continue;
    m.set(r.productId, (m.get(r.productId) ?? 0) + Number(r.qty));
  }
  return m;
}

/**
 * Posts the stock movements for an issued PG and synchronises SO deliveredQty / PR issuedQty.
 * `sign` = +1 for issue, -1 for cancel-reversal. Allocation across several SO/PR lines of the
 * same product is FIFO by line order on issue and LIFO on reversal.
 */
export async function applyPgStockAndSource(
  tx: DbTransaction,
  slip: typeof deliverySlips.$inferSelect,
  lines: Array<{ productId: string; lotCodeNorm: string; serialNoNorm: string; quantity: number }>,
  actorId: string,
  sign: 1 | -1
) {
  const movementType =
    sign === -1 ? "CANCEL_REVERSAL" : slip.slipType === "PR_DEPT_ISSUE" ? "OUT_PR_DEPT" : "OUT_SO";
  for (const l of lines) {
    await postWarehouseMovement(tx, {
      productId: l.productId,
      locationId: slip.locationId,
      lotCode: l.lotCodeNorm,
      serialNo: l.serialNoNorm,
      movementType,
      qtyDelta: -sign * l.quantity,
      refType: "DELIVERY_SLIP",
      refId: slip.id,
      notes: sign === 1 ? `Xuất kho ${slip.code}` : `Đảo bút toán do hủy ${slip.code}`,
      actorId,
    });
  }

  const want = sumByProduct(lines);

  if (slip.slipType === "SO_DELIVERY" && slip.salesOrderId) {
    const so = await lockSo(tx, slip.salesOrderId);
    const soLines = await tx
      .select()
      .from(salesOrderItems)
      .where(eq(salesOrderItems.salesOrderId, so.id))
      .orderBy(sign === 1 ? asc(salesOrderItems.lineNo) : desc(salesOrderItems.lineNo));
    for (const [productId, qtyTotal] of want) {
      let left = qtyTotal;
      for (const li of soLines.filter((x) => x.productId === productId)) {
        if (left <= EPS) break;
        const cap = sign === 1 ? Number(li.quantity) - Number(li.deliveredQty) : Number(li.deliveredQty);
        const take = Math.min(cap, left);
        if (take <= EPS) continue;
        const next = Number(li.deliveredQty) + sign * take;
        li.deliveredQty = next.toFixed(4);
        await tx.update(salesOrderItems).set({ deliveredQty: li.deliveredQty }).where(eq(salesOrderItems.id, li.id));
        left -= take;
      }
      if (left > EPS) {
        throw new DomainError(
          sign === 1 ? `Chặn giao vượt số lượng đặt trên ${so.code}.` : `Dữ liệu đã giao trên ${so.code} không khớp để đảo.`,
          sign === 1 ? "OVER_DELIVERY_BLOCKED" : "REVERSAL_MISMATCH",
          409
        );
      }
    }
    const allDelivered = soLines.every((li) => Number(li.deliveredQty) >= Number(li.quantity) - EPS);
    const noneDelivered = soLines.every((li) => Number(li.deliveredQty) <= EPS);
    await tx
      .update(salesOrders)
      .set({
        fulfillmentStatus: allDelivered ? "DELIVERED" : noneDelivered ? "UNDELIVERED" : "PARTIAL",
        isLocked: true,
        updatedBy: actorId,
        updatedAt: new Date(),
        version: sql`${salesOrders.version} + 1`,
      })
      .where(eq(salesOrders.id, so.id));
  }

  if (slip.slipType === "PR_DEPT_ISSUE" && slip.purchaseRequestId) {
    const pr = await lockPr(tx, slip.purchaseRequestId);
    const prLines = await tx
      .select()
      .from(purchaseRequestItems)
      .where(eq(purchaseRequestItems.purchaseRequestId, pr.id))
      .orderBy(sign === 1 ? asc(purchaseRequestItems.id) : desc(purchaseRequestItems.id));
    for (const [productId, qtyTotal] of want) {
      let left = qtyTotal;
      for (const li of prLines.filter((x) => x.productId === productId)) {
        if (left <= EPS) break;
        const cap = sign === 1 ? Number(li.requestedQty) - Number(li.issuedQty) : Number(li.issuedQty);
        const take = Math.min(cap, left);
        if (take <= EPS) continue;
        li.issuedQty = (Number(li.issuedQty) + sign * take).toFixed(4);
        await tx.update(purchaseRequestItems).set({ issuedQty: li.issuedQty }).where(eq(purchaseRequestItems.id, li.id));
        left -= take;
      }
      if (left > EPS) {
        throw new DomainError(
          sign === 1 ? `Chặn cấp vượt số lượng đề xuất trên ${pr.code}.` : `Dữ liệu đã cấp trên ${pr.code} không khớp để đảo.`,
          sign === 1 ? "OVER_ISSUE_BLOCKED" : "REVERSAL_MISMATCH",
          409
        );
      }
    }
    const allIssued = prLines.length > 0 && prLines.every((pl) => Number(pl.issuedQty) >= Number(pl.requestedQty) - EPS);
    const noneIssued = prLines.every((pl) => Number(pl.issuedQty) <= EPS);
    await tx
      .update(purchaseRequests)
      .set({
        status: allIssued ? "COMPLETED" : noneIssued ? "APPROVED" : "PARTIAL_ISSUED",
        updatedBy: actorId,
        updatedAt: new Date(),
        version: sql`${purchaseRequests.version} + 1`,
      })
      .where(eq(purchaseRequests.id, pr.id));
  }
}

/**
 * Re-validates a PREPARING slip at issue time (the source may have changed since it was drafted).
 */
export async function revalidatePreparingSlip(
  tx: DbTransaction,
  slip: typeof deliverySlips.$inferSelect,
  lines: Array<{ productId: string; lotCodeNorm: string; serialNoNorm: string; quantity: string }>
) {
  await preparePgLines(tx, {
    slipType: slip.slipType as "SO_DELIVERY" | "PR_DEPT_ISSUE",
    salesOrderId: slip.salesOrderId,
    purchaseRequestId: slip.purchaseRequestId,
    targetDepartmentId: slip.targetDepartmentId,
    excludeSlipId: slip.id,
    items: lines.map((l) => ({
      productId: l.productId,
      lotCode: l.lotCodeNorm,
      serialNo: l.serialNoNorm,
      quantity: Number(l.quantity),
    })),
  });
}
