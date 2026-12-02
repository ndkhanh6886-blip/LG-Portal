import { eq, sql } from "drizzle-orm";
import type { DbTransaction } from "@/db";
import { db } from "@/db";
import { deliverySlipItems, deliverySlips, purchaseOrders, salesOrderItems, salesOrders } from "@/db/schema";
import { DomainError } from "@/lib/http";

type Executor = DbTransaction | typeof db;

/**
 * Gross (VAT-inclusive) value of a sales delivery slip: PG lines are priced from the SO, then scaled
 * by the SO's grandTotal / line subtotal ratio, which covers both tax-inclusive and tax-exclusive SOs.
 */
export async function deliverySlipGrossValue(
  ex: Executor,
  deliverySlipId: string
): Promise<{ partnerId: string; value: number; code: string; status: string }> {
  const [pg] = await ex.select().from(deliverySlips).where(eq(deliverySlips.id, deliverySlipId)).limit(1);
  if (!pg || pg.slipType !== "SO_DELIVERY" || !pg.salesOrderId) {
    throw new DomainError("Không tìm thấy Phiếu giao hàng bán (PG) hợp lệ.", "SOURCE_NOT_FOUND", 404);
  }
  const [so] = await ex.select().from(salesOrders).where(eq(salesOrders.id, pg.salesOrderId)).limit(1);
  if (!so) throw new DomainError("Không tìm thấy đơn hàng của PG.", "SOURCE_NOT_FOUND", 404);
  const [pgSum] = await ex
    .select({ v: sql<string>`COALESCE(SUM(${deliverySlipItems.lineTotal}), 0)` })
    .from(deliverySlipItems)
    .where(eq(deliverySlipItems.deliverySlipId, pg.id));
  const [soSum] = await ex
    .select({ v: sql<string>`COALESCE(SUM(${salesOrderItems.lineTotal}), 0)` })
    .from(salesOrderItems)
    .where(eq(salesOrderItems.salesOrderId, so.id));
  const lines = Number(soSum?.v ?? 0);
  const ratio = lines > 0 ? Number(so.grandTotal) / lines : 1;
  return {
    partnerId: so.partnerId,
    value: Number((Number(pgSum?.v ?? 0) * ratio).toFixed(2)),
    code: pg.code,
    status: pg.status,
  };
}

export async function purchaseOrderGrossValue(
  ex: Executor,
  purchaseOrderId: string
): Promise<{ partnerId: string; value: number; code: string; status: string }> {
  const [po] = await ex.select().from(purchaseOrders).where(eq(purchaseOrders.id, purchaseOrderId)).limit(1);
  if (!po) throw new DomainError("Không tìm thấy Đơn mua hàng (PO).", "SOURCE_NOT_FOUND", 404);
  return { partnerId: po.supplierId, value: Number(po.grandTotal), code: po.code, status: po.status };
}
