import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import {
  departments,
  locations,
  productionOrders,
  purchaseRequestItems,
  purchaseRequests,
  salesOrderItems,
  salesOrders,
} from "@/db/schema";
import { requireAuth } from "@/lib/auth/rbac";
import { computeMrpForProductionOrder } from "@/lib/mrp/mrp.service";
import { InventoryError } from "@/lib/inventory/ledger.service";
import { nextDocumentCode } from "@/lib/sequence";
import { writeAuditLog } from "@/lib/audit";
import { withApi } from "@/lib/http";

const mrpActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("create_lsx_from_so"),
    salesOrderId: z.string().uuid(),
    locationId: z.string().uuid().optional(),
  }),
  z.object({
    action: z.literal("generate_pr_from_mrp"),
    lsxId: z.string().uuid(),
    mode: z.enum(["SHORTAGE_ONLY", "ALL_REQUIRED"]).default("SHORTAGE_ONLY"),
  }),
]);

async function handleGET(req: NextRequest) {
  const auth = await requireAuth("assembly.lsx.read");
  if ("errorResponse" in auth) return auth.errorResponse;

  const { searchParams } = new URL(req.url);
  const lsxId = (searchParams.get("lsxId") ?? "").trim();
  if (!lsxId) {
    return NextResponse.json({ error: "Thiếu lsxId để phân tích MRP." }, { status: 400 });
  }

  try {
    const analysis = await computeMrpForProductionOrder(lsxId);
    return NextResponse.json(analysis);
  } catch (err) {
    if (err instanceof InventoryError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: err.statusCode });
    }
    throw err;
  }
}

async function handlePOST(req: NextRequest) {
  const auth = await requireAuth("assembly.lsx.write");
  if ("errorResponse" in auth) return auth.errorResponse;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Dữ liệu JSON không hợp lệ." }, { status: 400 });
  }

  const parsed = mrpActionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Yêu cầu MRP không hợp lệ." },
      { status: 400 }
    );
  }

  const data = parsed.data;

  if (data.action === "create_lsx_from_so") {
    const [so] = await db
      .select()
      .from(salesOrders)
      .where(eq(salesOrders.id, data.salesOrderId))
      .limit(1);
    if (!so) {
      return NextResponse.json({ error: "Không tìm thấy đơn hàng SO." }, { status: 404 });
    }

    const soItems = await db
      .select()
      .from(salesOrderItems)
      .where(eq(salesOrderItems.salesOrderId, so.id));
    if (soItems.length === 0) {
      return NextResponse.json({ error: "SO không có dòng sản phẩm nào." }, { status: 400 });
    }

    let locId = data.locationId;
    if (!locId) {
      const [fac] = await db
        .select()
        .from(locations)
        .where(eq(locations.code, "FAC_TAYNINH"))
        .limit(1);
      locId = fac?.id;
    }
    if (!locId) {
      return NextResponse.json({ error: "Thiếu địa điểm nhà máy sản xuất." }, { status: 400 });
    }

    const createdOrders = await db.transaction(async (tx) => {
      const created = [];
      for (const line of soItems) {
        const remainingToMake = Math.max(0, Number(line.quantity) - Number(line.deliveredQty));
        if (remainingToMake <= 0) continue;

        const code = await nextDocumentCode(tx, "LSX");
        const autoLotCode = await nextDocumentCode(tx, "LOT");
        const [lsx] = await tx
          .insert(productionOrders)
          .values({
            code,
            salesOrderId: so.id,
            productId: line.productId,
            locationId: locId!,
            orderKind: so.orderType === "DEMO" ? "DEMO" : "COMMERCIAL",
            plannedQty: remainingToMake.toFixed(4),
            autoLotCode,
            stageStatus: "DRAFT",
            notes: `Tạo tự động từ đơn hàng ${so.code}`,
            createdBy: auth.user.id,
            updatedBy: auth.user.id,
          })
          .returning();
        if (lsx) {
          created.push(lsx);
          await writeAuditLog(tx, {
            actorId: auth.user.id,
            action: "LSX_CREATE_FROM_SO",
            entityType: "PRODUCTION_ORDER",
            entityId: lsx.id,
            afterJson: { code: lsx.code, fromSo: so.code, autoLotCode },
          });
        }
      }
      return created;
    });

    return NextResponse.json({ items: createdOrders }, { status: 201 });
  }

  // generate_pr_from_mrp
  const analysis = await computeMrpForProductionOrder(data.lsxId);
  const targetLines = analysis.requirements.filter((r) =>
    data.mode === "SHORTAGE_ONLY"
      ? r.shortageQty > 0 && r.supplySource !== "SUBCONTRACT"
      : r.requiredQty > 0
  );

  if (targetLines.length === 0) {
    return NextResponse.json(
      { error: "Không có dòng NVL nào thiếu cần lập phiếu đề xuất PR." },
      { status: 400 }
    );
  }

  const [asmDept] = await db
    .select()
    .from(departments)
    .where(eq(departments.code, "ASSEMBLY"))
    .limit(1);

  if (!asmDept) {
    return NextResponse.json({ error: "Không tìm thấy phòng Lắp ráp." }, { status: 500 });
  }

  const pr = await db.transaction(async (tx) => {
    const prCode = await nextDocumentCode(tx, "PR");
    const [createdPr] = await tx
      .insert(purchaseRequests)
      .values({
        code: prCode,
        departmentId: asmDept.id,
        purpose: "PRODUCTION",
        projectRef: analysis.lsx.code,
        status: "SUBMITTED",
        notes: `Tự động sinh từ MRP cho ${analysis.lsx.code} (${data.mode === "SHORTAGE_ONLY" ? "Mua bổ sung phần thiếu" : "Cấp NVL theo BOM"})`,
        createdBy: auth.user.id,
        updatedBy: auth.user.id,
      })
      .returning();

    await tx.insert(purchaseRequestItems).values(
      targetLines.map((l) => ({
        purchaseRequestId: createdPr!.id,
        productId: l.componentProductId,
        requestedQty: (data.mode === "SHORTAGE_ONLY" ? l.shortageQty : l.requiredQty).toFixed(4),
        notes: `MRP ${analysis.lsx.code}: cần ${l.requiredQty}, ATP ${l.warehouseAtp}, PO về ${l.incomingPoQty}`,
      }))
    );

    await writeAuditLog(tx, {
      actorId: auth.user.id,
      action: "PR_GENERATE_FROM_MRP",
      entityType: "PURCHASE_REQUEST",
      entityId: createdPr!.id,
      afterJson: { prCode, lsxCode: analysis.lsx.code, lineCount: targetLines.length },
    });

    return createdPr;
  });

  return NextResponse.json({ item: pr }, { status: 201 });
}

export const GET = withApi(handleGET);
export const POST = withApi(handlePOST);
