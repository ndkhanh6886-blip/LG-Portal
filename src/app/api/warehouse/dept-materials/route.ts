import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { and, desc, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  deliverySlipItems,
  deliverySlips,
  departments,
  deptMaterialBalances,
  deptMaterialLedger,
  deptReturnRequestItems,
  deptReturnRequests,
  goodsReceiptItems,
  goodsReceipts,
  products,
  users,
} from "@/db/schema";
import { assertAnyPermission, canActForDepartment, hasPermission, requireAuth } from "@/lib/auth/rbac";
import { InventoryError, postDeptMaterialMovement } from "@/lib/inventory/ledger.service";
import { nextDocumentCode, getVietnamPeriodYymm } from "@/lib/sequence";
import { normalizeCode } from "@/lib/text";
import { writeAuditLog } from "@/lib/audit";
import { DomainError, optionalUuidQuery, withApi } from "@/lib/http";
import { isXlsxRequest, num, parseDateRange, xlsxResponse } from "@/lib/report";
import { effectiveUsage, round4 } from "@/lib/warehouse/stocktake";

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
    action: z.literal("adjust_usage"),
    departmentId: z.string().uuid(),
    /** The CONSUME_USAGE ledger entry being corrected (history is kept, never overwritten). */
    ledgerEntryId: z.string().uuid(),
    correctedQuantity: z.coerce.number().min(0, "Số lượng sử dụng điều chỉnh không được âm.").max(1e12),
    reason: z.string().trim().min(3, "Vui lòng ghi lý do điều chỉnh.").max(1000),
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

async function handleGET(req: NextRequest) {
  const auth = await requireAuth();
  if ("errorResponse" in auth) return auth.errorResponse;
  await assertAnyPermission(
    auth.user,
    ["warehouse.dept_nvl.manage", "warehouse.stock.read"],
    "Bạn không có quyền xem tồn NVL tại bộ phận."
  );

  const { searchParams } = new URL(req.url);
  const departmentId = optionalUuidQuery(searchParams, "departmentId");

  // Warehouse (stock.read) and BOD/Admin see every department; department staff only their own.
  const seesAll =
    hasPermission(auth.user, "warehouse.stock.read") ||
    auth.user.isAdmin ||
    auth.user.departmentCodes.has("BOD");
  const conditions = [];
  if (departmentId) conditions.push(eq(deptMaterialBalances.departmentId, departmentId));
  if (!seesAll) {
    const own = Array.from(auth.user.departmentIds);
    conditions.push(own.length > 0 ? inArray(deptMaterialBalances.departmentId, own) : sql`false`);
  }
  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

  if (searchParams.get("view") === "ledger") {
    return deptLedgerReport(searchParams, departmentId, seesAll ? null : Array.from(auth.user.departmentIds));
  }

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

  if (isXlsxRequest(searchParams)) {
    return xlsxResponse(
      "TonNVL_TaiBoPhan",
      ["Bộ phận", "Mã hàng", "Tên hàng", "ĐVT", "Số Lot", "Tồn tại bộ phận", "Cập nhật"],
      balances.map((b) => [b.departmentName, b.sku, b.productName, b.unit, b.lotCode, num(b.qtyOnHand), b.updatedAt]),
      "TonNVL_BoPhan"
    );
  }

  return NextResponse.json({ items: balances });
}

const MOVEMENT_LABEL: Record<string, string> = {
  RECEIVE_FROM_PG: "Nhận từ Kho (PG)",
  CONSUME_USAGE: "Ghi nhận sử dụng",
  USAGE_ADJUST: "Điều chỉnh sử dụng",
  RETURN_TO_WAREHOUSE: "Hoàn trả Kho",
  STOCKTAKE_ADJUST: "Điều chỉnh kiểm kê",
};

/**
 * NVL movement history at departments, by product, department, purpose and period
 * (received / used / returned / adjusted). Usage corrections link to the original entry.
 */
async function deptLedgerReport(
  searchParams: URLSearchParams,
  departmentId: string | null,
  ownDepartments: string[] | null
) {
  const { from, to } = parseDateRange(searchParams);
  const productId = optionalUuidQuery(searchParams, "productId");
  const purpose = (searchParams.get("purpose") ?? "").trim();
  const movementType = (searchParams.get("movementType") ?? "").trim();

  const conds = [];
  if (departmentId) conds.push(eq(deptMaterialLedger.departmentId, departmentId));
  if (ownDepartments) {
    conds.push(ownDepartments.length > 0 ? inArray(deptMaterialLedger.departmentId, ownDepartments) : sql`false`);
  }
  if (productId) conds.push(eq(deptMaterialLedger.productId, productId));
  if (purpose) conds.push(eq(deptMaterialLedger.purpose, purpose));
  if (movementType) conds.push(eq(deptMaterialLedger.movementType, movementType));
  if (from) conds.push(gte(deptMaterialLedger.createdAt, from));
  if (to) conds.push(lte(deptMaterialLedger.createdAt, to));

  const xlsx = isXlsxRequest(searchParams);
  const rows = await db
    .select({
      id: deptMaterialLedger.id,
      createdAt: deptMaterialLedger.createdAt,
      departmentId: deptMaterialLedger.departmentId,
      departmentName: departments.name,
      productId: products.id,
      sku: products.sku,
      productName: products.name,
      unit: products.unit,
      lotCode: deptMaterialLedger.lotCodeNorm,
      movementType: deptMaterialLedger.movementType,
      qtyDelta: deptMaterialLedger.qtyDelta,
      balanceAfter: deptMaterialLedger.balanceAfter,
      purpose: deptMaterialLedger.purpose,
      projectRef: deptMaterialLedger.projectRef,
      refType: deptMaterialLedger.refType,
      refId: deptMaterialLedger.refId,
      notes: deptMaterialLedger.notes,
      createdByName: users.fullName,
      adjustedTotal: sql<string>`(
        SELECT COALESCE(SUM(a.qty_delta), 0) FROM dept_material_ledger a
        WHERE a.movement_type = 'USAGE_ADJUST' AND a.ref_id = ${deptMaterialLedger.id}
      )`,
    })
    .from(deptMaterialLedger)
    .innerJoin(departments, eq(departments.id, deptMaterialLedger.departmentId))
    .innerJoin(products, eq(products.id, deptMaterialLedger.productId))
    .innerJoin(users, eq(users.id, deptMaterialLedger.createdBy))
    .where(conds.length ? and(...conds) : undefined)
    .orderBy(desc(deptMaterialLedger.createdAt))
    .limit(xlsx ? 5000 : 300);

  if (xlsx) {
    return xlsxResponse(
      "LichSu_NVL_BoPhan",
      ["Thời gian", "Bộ phận", "Mã hàng", "Tên hàng", "ĐVT", "Lot", "Nghiệp vụ", "Số lượng (+/-)", "Tồn sau", "Mục đích", "Dự án", "Người thực hiện", "Ghi chú"],
      rows.map((r) => [
        r.createdAt,
        r.departmentName,
        r.sku,
        r.productName,
        r.unit,
        r.lotCode,
        MOVEMENT_LABEL[r.movementType] ?? r.movementType,
        num(r.qtyDelta),
        num(r.balanceAfter),
        r.purpose,
        r.projectRef ?? "",
        r.createdByName,
        r.notes ?? "",
      ]),
      "LichSu_NVL_BoPhan"
    );
  }
  return NextResponse.json({
    items: rows.map((r) => ({
      ...r,
      movementLabel: MOVEMENT_LABEL[r.movementType] ?? r.movementType,
      effectiveUsedQty:
        r.movementType === "CONSUME_USAGE" ? effectiveUsage(Number(r.qtyDelta), [Number(r.adjustedTotal)]) : null,
    })),
  });
}

async function handlePOST(req: NextRequest) {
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

    if (data.action !== "receive_pg" && !canActForDepartment(auth.user, data.departmentId)) {
      throw new InventoryError(
        "Bạn chỉ được thao tác NVL của bộ phận mình đang công tác.",
        "DEPT_SCOPE_FORBIDDEN",
        403
      );
    }

    if (data.action === "receive_pg") {
      const result = await db.transaction(async (tx) => {
        const lockedRes = await tx.execute<{ id: string }>(
          sql`SELECT id FROM delivery_slips WHERE id = ${data.deliverySlipId} FOR UPDATE`
        );
        if (lockedRes.rows.length === 0) {
          throw new InventoryError("Không tìm thấy phiếu xuất kho.", "NOT_FOUND", 404);
        }
        const [slip] = await tx
          .select()
          .from(deliverySlips)
          .where(eq(deliverySlips.id, data.deliverySlipId))
          .limit(1);

        if (!slip || slip.slipType !== "PR_DEPT_ISSUE" || !slip.targetDepartmentId) {
          throw new InventoryError("Phiếu xuất không phải phiếu cấp NVL cho bộ phận.", "INVALID_SLIP", 400);
        }
        if (!canActForDepartment(auth.user, slip.targetDepartmentId)) {
          throw new InventoryError("Chỉ bộ phận nhận hàng mới được xác nhận phiếu này.", "DEPT_SCOPE_FORBIDDEN", 403);
        }
        // Flip the status FIRST (row is locked): a double-click or a concurrent request finds
        // RECEIVED and stops here, so the department balance can never be credited twice.
        const [flipped] = await tx
          .update(deliverySlips)
          .set({
            status: "RECEIVED",
            receivedBy: auth.user.id,
            receivedAt: new Date(),
            updatedAt: new Date(),
            version: sql`${deliverySlips.version} + 1`,
          })
          .where(and(eq(deliverySlips.id, slip.id), eq(deliverySlips.status, "ISSUED")))
          .returning({ id: deliverySlips.id });
        if (!flipped) {
          throw new InventoryError(
            slip.status === "RECEIVED"
              ? `Phiếu ${slip.code} đã được bộ phận xác nhận nhận hàng trước đó.`
              : "Chỉ xác nhận nhận hàng đối với PG đang ở trạng thái Đã xuất.",
            "INVALID_STATE",
            409
          );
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

        await writeAuditLog(tx, {
          actorId: auth.user.id,
          action: "DEPT_NVL_RECEIVE_PG",
          entityType: "DELIVERY_SLIP",
          entityId: slip.id,
          afterJson: { code: slip.code, lineCount: lines.length },
        });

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

    if (data.action === "adjust_usage") {
      const res = await db.transaction(async (tx) => {
        // Lock the original entry so two corrections of the same usage serialize.
        const lockedRes = await tx.execute<{ id: string }>(
          sql`SELECT id FROM dept_material_ledger WHERE id = ${data.ledgerEntryId} FOR UPDATE`
        );
        if (lockedRes.rows.length === 0) throw new DomainError("Không tìm thấy dòng ghi nhận sử dụng.", "NOT_FOUND", 404);
        const [orig] = await tx
          .select()
          .from(deptMaterialLedger)
          .where(eq(deptMaterialLedger.id, data.ledgerEntryId))
          .limit(1);
        if (!orig || orig.movementType !== "CONSUME_USAGE") {
          throw new DomainError("Chỉ điều chỉnh được dòng ghi nhận sử dụng.", "INVALID_ENTRY", 400);
        }
        if (orig.departmentId !== data.departmentId) {
          throw new DomainError("Dòng ghi nhận không thuộc bộ phận đã chọn.", "DEPT_MISMATCH", 400);
        }
        const adj = await tx
          .select({ qtyDelta: deptMaterialLedger.qtyDelta })
          .from(deptMaterialLedger)
          .where(and(eq(deptMaterialLedger.movementType, "USAGE_ADJUST"), eq(deptMaterialLedger.refId, orig.id)));
        const current = effectiveUsage(Number(orig.qtyDelta), adj.map((a) => Number(a.qtyDelta)));
        // Less usage than recorded: NVL comes back to the department balance (and vice versa).
        const delta = round4(current - data.correctedQuantity);
        if (Math.abs(delta) <= 0.0001) {
          throw new DomainError("Số lượng điều chỉnh trùng với số lượng đang ghi nhận.", "NO_CHANGE", 400);
        }
        const mov = await postDeptMaterialMovement(tx, {
          departmentId: orig.departmentId,
          productId: orig.productId,
          lotCode: orig.lotCodeNorm,
          movementType: "USAGE_ADJUST",
          qtyDelta: delta,
          purpose: orig.purpose,
          projectRef: orig.projectRef,
          refType: "DEPT_USAGE_ADJUST",
          refId: orig.id,
          notes: data.reason,
          actorId: auth.user.id,
        });
        await writeAuditLog(tx, {
          actorId: auth.user.id,
          action: "DEPT_NVL_USAGE_ADJUST",
          entityType: "DEPT_MATERIAL_LEDGER",
          entityId: orig.id,
          beforeJson: { usedQty: current },
          afterJson: { usedQty: data.correctedQuantity, balanceAfter: mov.balanceAfter },
          reason: data.reason,
        });
        return { usedQtyBefore: current, usedQtyAfter: data.correctedQuantity, balanceAfter: mov.balanceAfter };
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

export const GET = withApi(handleGET);
export const POST = withApi(handlePOST);
