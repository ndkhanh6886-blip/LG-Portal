import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { debtLedgers, subcontractOrderMaterials, subcontractOrders } from "@/db/schema";
import { hasPermission, requireAuth } from "@/lib/auth/rbac";
import { InventoryError, postWarehouseMovement } from "@/lib/inventory/ledger.service";
import { postSubcontractorMaterialMovement } from "@/lib/mrp/mrp.service";
import { computeDebtState } from "@/lib/accounting/debt-calc";
import { writeAuditLog } from "@/lib/audit";
import { assertUuidParam, dateOnly, parseOrThrow, readJson, withApi } from "@/lib/http";

const lgcActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("approve"),
    version: z.number().int().min(1),
  }),
  z.object({
    action: z.literal("send_material"),
    version: z.number().int().min(1),
    materialProductId: z.string().uuid(),
    lotCode: z.string().max(80).optional().nullable(),
    quantity: z.coerce.number().positive(),
  }),
  z.object({
    action: z.literal("receive_output"),
    version: z.number().int().min(1),
    receivedQty: z.coerce.number().positive(),
    outputLotCode: z.string().max(80).optional().nullable(),
    consumedMaterials: z
      .array(
        z.object({
          materialProductId: z.string().uuid(),
          lotCode: z.string().max(80).optional().nullable(),
          consumedQty: z.coerce.number().min(0),
          scrapQty: z.coerce.number().min(0).default(0),
        })
      )
      .default([]),
    dueDate: dateOnly.optional().nullable(),
  }),
]);

async function handlePOST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth("assembly.lsx.read");
  if ("errorResponse" in auth) return auth.errorResponse;

  const id = assertUuidParam((await context.params).id, "Lệnh gia công ngoài");
  const data = parseOrThrow(lgcActionSchema, await readJson(req), "Yêu cầu gia công không hợp lệ.");
  if (data.action === "approve" && !hasPermission(auth.user, "assembly.lsx.approve")) {
    return NextResponse.json(
      { error: "Chỉ Quản lý / BGĐ mới có quyền duyệt Lệnh gia công ngoài (LGC)." },
      { status: 403 }
    );
  }
  if (
    (data.action === "send_material" || data.action === "receive_output") &&
    !hasPermission(auth.user, "warehouse.pg.create") &&
    !hasPermission(auth.user, "warehouse.pn.confirm") &&
    !auth.user.isAdmin
  ) {
    return NextResponse.json(
      { error: "Chỉ Thủ kho / Quản trị mới được xác nhận xuất phôi hoặc nhập hàng gia công." },
      { status: 403 }
    );
  }

  try {
    const result = await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT id FROM subcontract_orders WHERE id = ${id} FOR UPDATE`);
      const [lgc] = await tx
        .select()
        .from(subcontractOrders)
        .where(eq(subcontractOrders.id, id))
        .limit(1);
      if (!lgc) {
        throw new InventoryError("Không tìm thấy Lệnh gia công ngoài.", "NOT_FOUND", 404);
      }
      if (lgc.version !== data.version) {
        throw new InventoryError("LGC vừa bị cập nhật (409 Conflict).", "VERSION_CONFLICT", 409);
      }
      const bomLines = await tx
        .select()
        .from(subcontractOrderMaterials)
        .where(eq(subcontractOrderMaterials.subcontractOrderId, lgc.id));

      if (data.action === "approve") {
        if (lgc.status !== "DRAFT") {
          throw new InventoryError(
            `Chỉ duyệt được LGC ở trạng thái Nháp (hiện tại: ${lgc.status}).`,
            "INVALID_STATE_TRANSITION",
            409
          );
        }
        const [u] = await tx
          .update(subcontractOrders)
          .set({
            status: "APPROVED",
            approvedBy: auth.user.id,
            approvedAt: new Date(),
            updatedBy: auth.user.id,
            updatedAt: new Date(),
            version: sql`${subcontractOrders.version} + 1`,
          })
          .where(and(eq(subcontractOrders.id, id), eq(subcontractOrders.version, data.version)))
          .returning();
        if (!u) throw new InventoryError("LGC vừa bị cập nhật (409 Conflict).", "VERSION_CONFLICT", 409);
        await writeAuditLog(tx, {
          actorId: auth.user.id,
          action: "SUBCONTRACT_APPROVE",
          entityType: "SUBCONTRACT_ORDER",
          entityId: lgc.id,
          beforeJson: { status: lgc.status },
          afterJson: { status: u.status },
        });
        return u;
      }

      if (data.action === "send_material") {
        if (!["APPROVED", "MATERIAL_SENT", "PARTIAL_RECEIVED"].includes(lgc.status)) {
          throw new InventoryError("Lệnh gia công chưa được Quản lý duyệt.", "NOT_APPROVED", 400);
        }
        if (!bomLines.some((b) => b.materialProductId === data.materialProductId)) {
          throw new InventoryError(
            `Vật tư gửi không nằm trong định mức phôi của ${lgc.code}.`,
            "MATERIAL_NOT_IN_ORDER",
            400
          );
        }

        // Deduct from Central Warehouse AND add to Subcontractor Material Ledger atomically
        await postWarehouseMovement(tx, {
          productId: data.materialProductId,
          locationId: lgc.locationId,
          lotCode: data.lotCode,
          movementType: "OUT_PR_DEPT",
          qtyDelta: -data.quantity,
          refType: "SUBCONTRACT_ORDER",
          refId: lgc.id,
          notes: `Xuất phôi gửi gia công ${lgc.code}`,
          actorId: auth.user.id,
        });

        await postSubcontractorMaterialMovement(tx, {
          subcontractorId: lgc.subcontractorId,
          productId: data.materialProductId,
          lotCode: data.lotCode,
          movementType: "SEND_TO_SUBCONTRACTOR",
          qtyDelta: data.quantity,
          subcontractOrderId: lgc.id,
          notes: `Gửi phôi theo ${lgc.code}`,
          actorId: auth.user.id,
        });

        await tx
          .update(subcontractOrderMaterials)
          .set({ sentQty: sql`${subcontractOrderMaterials.sentQty} + ${data.quantity.toFixed(4)}` })
          .where(
            and(
              eq(subcontractOrderMaterials.subcontractOrderId, lgc.id),
              eq(subcontractOrderMaterials.materialProductId, data.materialProductId)
            )
          );

        const [u] = await tx
          .update(subcontractOrders)
          .set({
            status: "MATERIAL_SENT",
            updatedBy: auth.user.id,
            updatedAt: new Date(),
            version: sql`${subcontractOrders.version} + 1`,
          })
          .where(and(eq(subcontractOrders.id, id), eq(subcontractOrders.version, data.version)))
          .returning();
        if (!u) throw new InventoryError("LGC vừa bị cập nhật (409 Conflict).", "VERSION_CONFLICT", 409);

        await writeAuditLog(tx, {
          actorId: auth.user.id,
          action: "SUBCONTRACT_SEND_MATERIAL",
          entityType: "SUBCONTRACT_ORDER",
          entityId: lgc.id,
          afterJson: { materialProductId: data.materialProductId, quantity: data.quantity },
        });
        return u;
      }

      // receive_output: IQC passed output -> add to Central Warehouse, deduct consumed/scrap from subcontractor, record AP debt for PROCESSING FEE ONLY
      if (!["APPROVED", "MATERIAL_SENT", "PARTIAL_RECEIVED"].includes(lgc.status)) {
        throw new InventoryError("Trạng thái LGC không hợp lệ để nhận hàng.", "INVALID_STATE", 400);
      }
      const remainingOutput = Number(lgc.plannedOutputQty) - Number(lgc.receivedOutputQty);
      if (data.receivedQty > remainingOutput + 0.0001) {
        throw new InventoryError(
          `Chặn nhận vượt số lượng gia công kế hoạch (còn lại ${Number(remainingOutput.toFixed(4))}).`,
          "OVER_RECEIPT_BLOCKED",
          400
        );
      }
      for (const cm of data.consumedMaterials) {
        if (!bomLines.some((b) => b.materialProductId === cm.materialProductId)) {
          throw new InventoryError(
            `Vật tư tiêu hao khai báo không nằm trong định mức phôi của ${lgc.code}.`,
            "MATERIAL_NOT_IN_ORDER",
            400
          );
        }
      }

      // 1. Add machined/subcontracted output to Central Warehouse
      await postWarehouseMovement(tx, {
        productId: lgc.outputProductId,
        locationId: lgc.locationId,
        lotCode: data.outputLotCode,
        movementType: "IN_PO",
        qtyDelta: data.receivedQty,
        refType: "SUBCONTRACT_ORDER",
        refId: lgc.id,
        notes: `Nhập bộ phận gia công hoàn chỉnh ${lgc.code}`,
        actorId: auth.user.id,
      });

      // 2. Deduct consumed + scrap company-owned materials from Subcontractor balance
      for (const cm of data.consumedMaterials) {
        if (cm.consumedQty > 0) {
          await postSubcontractorMaterialMovement(tx, {
            subcontractorId: lgc.subcontractorId,
            productId: cm.materialProductId,
            lotCode: cm.lotCode,
            movementType: "CONSUME_ON_RECEIPT",
            qtyDelta: -cm.consumedQty,
            subcontractOrderId: lgc.id,
            actorId: auth.user.id,
          });
        }
        if (cm.scrapQty > 0) {
          await postSubcontractorMaterialMovement(tx, {
            subcontractorId: lgc.subcontractorId,
            productId: cm.materialProductId,
            lotCode: cm.lotCode,
            movementType: "SCRAP_LOSS",
            qtyDelta: -cm.scrapQty,
            subcontractOrderId: lgc.id,
            actorId: auth.user.id,
          });
        }
        await tx
          .update(subcontractOrderMaterials)
          .set({
            consumedQty: sql`${subcontractOrderMaterials.consumedQty} + ${cm.consumedQty.toFixed(4)}`,
            scrapQty: sql`${subcontractOrderMaterials.scrapQty} + ${cm.scrapQty.toFixed(4)}`,
          })
          .where(
            and(
              eq(subcontractOrderMaterials.subcontractOrderId, lgc.id),
              eq(subcontractOrderMaterials.materialProductId, cm.materialProductId)
            )
          );
      }

      const newReceived = Number(lgc.receivedOutputQty) + data.receivedQty;
      const nextStatus =
        newReceived >= Number(lgc.plannedOutputQty) ? "COMPLETED" : "PARTIAL_RECEIVED";

      const [u] = await tx
        .update(subcontractOrders)
        .set({
          receivedOutputQty: newReceived.toFixed(4),
          status: nextStatus,
          updatedBy: auth.user.id,
          updatedAt: new Date(),
          version: sql`${subcontractOrders.version} + 1`,
        })
        .where(and(eq(subcontractOrders.id, id), eq(subcontractOrders.version, data.version)))
        .returning();
      if (!u) throw new InventoryError("LGC vừa bị cập nhật (409 Conflict).", "VERSION_CONFLICT", 409);

      // 3. Reconcile AP Debt for PROCESSING FEE ONLY (excludes raw material value!)
      const totalProcessingFee = Number((newReceived * Number(lgc.unitProcessingFee)).toFixed(2));
      if (totalProcessingFee > 0) {
        const [existingDebt] = await tx
          .select()
          .from(debtLedgers)
          .where(
            and(
              eq(debtLedgers.debtType, "AP"),
              eq(debtLedgers.sourceType, "SUBCONTRACT_ORDER"),
              eq(debtLedgers.sourceId, lgc.id)
            )
          )
          .limit(1);

        if (existingDebt) {
          await tx.execute(sql`SELECT id FROM debt_ledgers WHERE id = ${existingDebt.id} FOR UPDATE`);
          const calc = computeDebtState({
            totalObligation: totalProcessingFee,
            paidAmount: Number(existingDebt.paidAmount),
            dueDate: existingDebt.dueDate,
          });
          await tx
            .update(debtLedgers)
            .set({
              totalObligation: totalProcessingFee.toFixed(2),
              paymentStatus: calc.paymentStatus,
              overdueStatus: calc.overdueStatus,
              // A larger obligation re-opens a ledger that had been settled at the previous amount.
              isFinanciallyClosed: calc.remainingAmount === 0,
              closedBy: calc.remainingAmount === 0 ? existingDebt.closedBy : null,
              closedAt: calc.remainingAmount === 0 ? existingDebt.closedAt : null,
              updatedAt: new Date(),
              version: sql`${debtLedgers.version} + 1`,
            })
            .where(eq(debtLedgers.id, existingDebt.id));
        } else {
          const calc = computeDebtState({
            totalObligation: totalProcessingFee,
            paidAmount: 0,
            dueDate: data.dueDate ?? lgc.dueDate,
          });
          await tx.insert(debtLedgers).values({
            debtType: "AP",
            partnerId: lgc.subcontractorId,
            sourceType: "SUBCONTRACT_ORDER",
            sourceId: lgc.id,
            totalObligation: totalProcessingFee.toFixed(2),
            paidAmount: "0.00",
            dueDate: data.dueDate ?? lgc.dueDate,
            paymentStatus: calc.paymentStatus,
            overdueStatus: calc.overdueStatus,
          });
        }
      }

      await writeAuditLog(tx, {
        actorId: auth.user.id,
        action: "SUBCONTRACT_RECEIVE_OUTPUT",
        entityType: "SUBCONTRACT_ORDER",
        entityId: lgc.id,
        afterJson: { receivedQty: data.receivedQty, totalProcessingFee },
      });

      return u;
    });

    return NextResponse.json({ item: result });
  } catch (err) {
    if (err instanceof InventoryError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: err.statusCode });
    }
    throw err;
  }
}

export const POST = withApi(handlePOST);
