import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { and, desc, eq } from "drizzle-orm";
import { db } from "@/db";
import {
  deliverySlipItems,
  deliverySlips,
  departments,
  deptMaterialBalances,
  deptReturnRequestItems,
  deptReturnRequests,
  goodsReceiptItems,
  goodsReceipts,
  products,
} from "@/db/schema";
import { requireAuth } from "@/lib/auth/rbac";
import { InventoryError, postDeptMaterialMovement } from "@/lib/inventory/ledger.service";
import { nextDocumentCode, getVietnamPeriodYymm } from "@/lib/sequence";
import { normalizeCode } from "@/lib/text";
import { writeAuditLog } from "@/lib/audit";

const actionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("receive_pg"),
    deliverySlipId: z.string().uuid(),
  }),
  z.object({
    action: z.literal("consume"),
    departmentId: z.string().uuid(),
    productId: z.string().uuid(),
    lotCode: z.string().max(80).optional().nullable(),
    quantity: z.coerce.number().positive("Số lượng sử dụng phải > 0."),
    purpose: z.enum(["PRODUCTION", "RD", "QC"]),
    projectRef: z.string().optional().nullable(),
    notes: z.string().optional().nullable(),
  }),
  z.object({
    action: z.literal("return_surplus"),
    departmentId: z.string().uuid(),
    locationId: z.string().uuid(),
    productId: z.string().uuid(),
    lotCode: z.string().max(80).optional().nullable(),
    quantity: z.coerce.number().positive("Số lượng hoàn trả phải > 0."),
    notes: z.string().optional().nullable(),
  }),
]);

export async function GET(req: NextRequest) {
  const auth = await requireAuth();
  if ("errorResponse" in auth) return auth.errorResponse;

  const { searchParams } = new URL(req.url);
  const departmentId = (searchParams.get("departmentId") ?? "").trim();

  const whereClause = departmentId
    ? eq(deptMaterialBalances.departmentId, departmentId)
    : undefined;

  const balances = await db
    .select({
      id: deptMaterialBalances.id,
      departmentId: departments.id,
      departmentCode: departments.code,
      departmentName: departments.name,
      productId: products.id,
      sku: products.sku,
      productName: products.name,
      unit: products.unit,
      lotCode: deptMaterialBalances.lotCodeNorm,
      qtyOnHand: deptMaterialBalances.qtyOnHand,
      updatedAt: deptMaterialBalances.updatedAt,
    })
    .from(deptMaterialBalances)
    .innerJoin(departments, eq(deptMaterialBalances.departmentId, departments.id))
    .innerJoin(products, eq(deptMaterialBalances.productId, products.id))
    .where(whereClause)
    .orderBy(departments.code, desc(deptMaterialBalances.updatedAt));

  return NextResponse.json({ items: balances });
}

export async function POST(req: NextRequest) {
  const auth = await requireAuth("warehouse.dept_nvl.manage");
  if ("errorResponse" in auth) return auth.errorResponse;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Dữ liệu JSON không hợp lệ." }, { status: 400 });
  }

  const parsed = actionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Yêu cầu không hợp lệ." },
      { status: 400 }
    );
  }

  try {
    const data = parsed.data;

    if (data.action === "receive_pg") {
      const result = await db.transaction(async (tx) => {
        const [slip] = await tx
          .select()
          .from(deliverySlips)
          .where(eq(deliverySlips.id, data.deliverySlipId))
          .limit(1);

        if (!slip || slip.slipType !== "PR_DEPT_ISSUE" || !slip.targetDepartmentId) {
          throw new InventoryError("Phiếu xuất không phải phiếu cấp NVL cho bộ phận.", "INVALID_SLIP", 400);
        }
        if (slip.status !== "ISSUED") {
          throw new InventoryError("Chỉ xác nhận nhận hàng đối với PG đang ở trạng thái Đã xuất.", "INVALID_STATE", 409);
        }

        const lines = await tx
          .select()
          .from(deliverySlipItems)
          .where(eq(deliverySlipItems.deliverySlipId, slip.id));

        for (const l of lines) {
          await postDeptMaterialMovement(tx, {
            departmentId: slip.targetDepartmentId,
            productId: l.productId,
            lotCode: l.lotCodeNorm,
            movementType: "RECEIVE_FROM_PG",
            qtyDelta: Number(l.quantity),
            purpose: "DEPT_RECEIPT",
            refType: "DELIVERY_SLIP",
            refId: slip.id,
            actorId: auth.user.id,
          });
        }

        await tx
          .update(deliverySlips)
          .set({ status: "RECEIVED", receivedBy: auth.user.id, receivedAt: new Date(), updatedAt: new Date() })
          .where(and(eq(deliverySlips.id, slip.id), eq(deliverySlips.status, "ISSUED")));

        return { receivedSlipCode: slip.code };
      });
      return NextResponse.json(result);
    }

    if (data.action === "consume") {
      const res = await db.transaction(async (tx) => {
        // GOLDEN RULE: Only reduces dept_material_balances; NEVER touches warehouse_stock_balances!
        const mov = await postDeptMaterialMovement(tx, {
          departmentId: data.departmentId,
          productId: data.productId,
          lotCode: data.lotCode,
          movementType: "CONSUME_USAGE",
          qtyDelta: -data.quantity,
          purpose: data.purpose,
          projectRef: data.projectRef ?? null,
          refType: "DEPT_USAGE",
          refId: data.productId,
          notes: data.notes ?? null,
          actorId: auth.user.id,
        });

        await writeAuditLog(tx, {
          actorId: auth.user.id,
          action: "DEPT_NVL_CONSUME",
          entityType: "DEPT_MATERIAL",
          entityId: data.productId,
          afterJson: { departmentId: data.departmentId, usedQty: data.quantity, balanceAfter: mov.balanceAfter },
        });
        return mov;
      });
      return NextResponse.json(res);
    }

    // return_surplus: creates RET + pending PN (DEPT_NVL_RETURN) waiting for Warehouse confirmation
    const retResult = await db.transaction(async (tx) => {
      const retCode = await nextDocumentCode(tx, "RET");
      const pnCode = await nextDocumentCode(tx, "PN");
      const periodYyyymm = `20${getVietnamPeriodYymm()}`;
      const todayVn = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Ho_Chi_Minh" }).format(
        new Date()
      );

      const [retReq] = await tx
        .insert(deptReturnRequests)
        .values({
          code: retCode,
          departmentId: data.departmentId,
          periodYyyymm,
          status: "PENDING_WAREHOUSE",
          notes: data.notes ?? null,
          createdBy: auth.user.id,
        })
        .returning();

      if (!retReq) throw new Error("Failed to create return request");

      await tx.insert(deptReturnRequestItems).values({
        returnRequestId: retReq.id,
        productId: data.productId,
        lotCodeNorm: normalizeCode(data.lotCode),
        quantity: data.quantity.toFixed(4),
        notes: data.notes ?? null,
      });

      const [pn] = await tx
        .insert(goodsReceipts)
        .values({
          code: pnCode,
          receiptType: "DEPT_NVL_RETURN",
          locationId: data.locationId,
          sourceRefType: "DEPT_RETURN_REQUEST",
          sourceRefId: retReq.id,
          status: "PENDING_CONFIRM",
          handedOverBy: auth.user.id,
          receiptDate: todayVn,
          notes: `Hoàn trả NVL dư theo ${retCode}`,
          createdBy: auth.user.id,
          updatedBy: auth.user.id,
        })
        .returning();

      if (!pn) throw new Error("Failed to create pending return PN");

      await tx.insert(goodsReceiptItems).values({
        goodsReceiptId: pn.id,
        productId: data.productId,
        lotCodeNorm: normalizeCode(data.lotCode),
        quantity: data.quantity.toFixed(4),
        unitCost: "0.00",
      });

      return { returnRequest: retReq, pendingReceipt: pn };
    });

    return NextResponse.json(retResult, { status: 201 });
  } catch (err) {
    if (err instanceof InventoryError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: err.statusCode });
    }
    throw err;
  }
}
