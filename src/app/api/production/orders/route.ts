import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { and, desc, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  fileAttachments,
  locations,
  productionOrders,
  productionOrderStageLogs,
  products,
} from "@/db/schema";
import { requireAuth } from "@/lib/auth/rbac";
import { nextDocumentCode } from "@/lib/sequence";
import { writeAuditLog } from "@/lib/audit";
import { withApi } from "@/lib/http";
import { isXlsxRequest, num, parseDateRange, xlsxResponse } from "@/lib/report";

const STAGE_LABEL: Record<string, string> = {
  DRAFT: "Lập lệnh",
  APPROVED: "Đã duyệt",
  MECHANICAL: "Lắp ráp cơ khí",
  ELECTRICAL: "Lắp ráp điện",
  ASSEMBLED: "Hoàn chỉnh",
  IN_QC: "Đang QC",
  PARTIAL_STOCKED: "Nhập một phần",
  COMPLETED: "Hoàn tất",
  CANCELED: "Đã hủy",
};

const DHR_STAGES = ["MECHANICAL", "ELECTRICAL", "ASSEMBLED", "IN_QC"] as const;

const createLsxSchema = z.object({
  productId: z.string().uuid(),
  locationId: z.string().uuid(),
  orderKind: z.enum(["COMMERCIAL", "DEMO"]).default("COMMERCIAL"),
  plannedQty: z.coerce.number().positive("Số lượng kế hoạch phải > 0."),
  dueDate: z.string().optional().nullable(),
  notes: z.string().optional().nullable(),
});

async function ensureDhrStages(
  lsxRows: Array<{ id: string; stageStatus: string; createdAt: Date }>
) {
  if (lsxRows.length === 0) return [];
  const ids = lsxRows.map((l) => l.id);
  let logs = await db
    .select()
    .from(productionOrderStageLogs)
    .where(inArray(productionOrderStageLogs.productionOrderId, ids));

  const haveByLsx = new Map<string, Set<string>>();
  for (const log of logs) {
    if (!haveByLsx.has(log.productionOrderId)) haveByLsx.set(log.productionOrderId, new Set());
    haveByLsx.get(log.productionOrderId)!.add(log.stageCode);
  }

  const stageRank: Record<string, number> = {
    DRAFT: 0,
    APPROVED: 0,
    MECHANICAL: 1,
    ELECTRICAL: 2,
    ASSEMBLED: 3,
    IN_QC: 4,
    PARTIAL_STOCKED: 4,
    COMPLETED: 4,
  };

  let inserted = false;
  for (const lsx of lsxRows) {
    const have = haveByLsx.get(lsx.id) ?? new Set<string>();
    const rank = stageRank[lsx.stageStatus] ?? 0;
    const toAdd = [];
    for (let i = 0; i < DHR_STAGES.length; i++) {
      const code = DHR_STAGES[i]!;
      if (!have.has(code)) {
        toAdd.push({
          productionOrderId: lsx.id,
          stageCode: code,
          status: i + 1 <= rank ? "DONE" : "PENDING",
          completedAt: i + 1 <= rank ? lsx.createdAt : null,
        });
      }
    }
    if (toAdd.length > 0) {
      await db.insert(productionOrderStageLogs).values(toAdd).onConflictDoNothing();
      inserted = true;
    }
  }

  if (inserted) {
    logs = await db
      .select()
      .from(productionOrderStageLogs)
      .where(inArray(productionOrderStageLogs.productionOrderId, ids));
  }
  return logs;
}

async function handleGET(req: NextRequest) {
  const auth = await requireAuth("assembly.lsx.read");
  if ("errorResponse" in auth) return auth.errorResponse;

  const { searchParams } = new URL(req.url);
  const stageStatus = (searchParams.get("stageStatus") ?? "").trim();
  const page = Math.max(1, Number(searchParams.get("page") ?? 1));
  const pageSize = Math.min(100, Math.max(1, Number(searchParams.get("pageSize") ?? 25)));

  const { from, to } = parseDateRange(searchParams);
  const orderKind = (searchParams.get("orderKind") ?? "").trim();
  const conds = [];
  if (stageStatus) conds.push(eq(productionOrders.stageStatus, stageStatus));
  if (orderKind) conds.push(eq(productionOrders.orderKind, orderKind));
  if (from) conds.push(gte(productionOrders.createdAt, from));
  if (to) conds.push(lte(productionOrders.createdAt, to));
  const whereClause = conds.length ? and(...conds) : undefined;

  if (isXlsxRequest(searchParams)) {
    const all = await db
      .select({
        code: productionOrders.code,
        orderKind: productionOrders.orderKind,
        sku: products.sku,
        productName: products.name,
        unit: products.unit,
        locationName: locations.name,
        plannedQty: productionOrders.plannedQty,
        stockedQty: productionOrders.stockedQty,
        autoLotCode: productionOrders.autoLotCode,
        serialNumbers: productionOrders.serialNumbers,
        dueDate: productionOrders.dueDate,
        stageStatus: productionOrders.stageStatus,
        createdAt: productionOrders.createdAt,
      })
      .from(productionOrders)
      .innerJoin(products, eq(productionOrders.productId, products.id))
      .innerJoin(locations, eq(productionOrders.locationId, locations.id))
      .where(whereClause)
      .orderBy(desc(productionOrders.createdAt))
      .limit(5000);
    return xlsxResponse(
      "LenhSanXuat",
      ["Mã LSX", "Loại", "Mã SP", "Tên SP", "ĐVT", "Nhà máy", "SL kế hoạch", "Đã nhập kho", "Số Lot", "Serial", "Hạn hoàn thành", "Trạng thái", "Ngày lập"],
      all.map((r) => [
        r.code,
        r.orderKind === "DEMO" ? "Demo" : "Thương mại",
        r.sku,
        r.productName,
        r.unit,
        r.locationName,
        num(r.plannedQty),
        num(r.stockedQty),
        r.autoLotCode,
        (r.serialNumbers ?? []).join(", "),
        r.dueDate ?? "",
        STAGE_LABEL[r.stageStatus] ?? r.stageStatus,
        r.createdAt,
      ]),
      "LenhSanXuat"
    );
  }

  const [countRes] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(productionOrders)
    .where(whereClause);

  const rows = await db
    .select({
      id: productionOrders.id,
      code: productionOrders.code,
      productId: productionOrders.productId,
      sku: products.sku,
      productName: products.name,
      unit: products.unit,
      locationId: productionOrders.locationId,
      locationName: locations.name,
      orderKind: productionOrders.orderKind,
      plannedQty: productionOrders.plannedQty,
      stockedQty: productionOrders.stockedQty,
      autoLotCode: productionOrders.autoLotCode,
      dueDate: productionOrders.dueDate,
      stageStatus: productionOrders.stageStatus,
      serialNumbers: productionOrders.serialNumbers,
      rejectionReason: productionOrders.rejectionReason,
      approvedAt: productionOrders.approvedAt,
      notes: productionOrders.notes,
      version: productionOrders.version,
      createdAt: productionOrders.createdAt,
    })
    .from(productionOrders)
    .innerJoin(products, eq(productionOrders.productId, products.id))
    .innerJoin(locations, eq(productionOrders.locationId, locations.id))
    .where(whereClause)
    .orderBy(desc(productionOrders.createdAt))
    .limit(pageSize)
    .offset((page - 1) * pageSize);

  const stageLogs = await ensureDhrStages(rows);
  const stageIds = stageLogs.map((s) => s.id);
  const files =
    stageIds.length > 0
      ? await db
          .select({
            id: fileAttachments.id,
            entityId: fileAttachments.entityId,
            originalName: fileAttachments.originalName,
            sizeBytes: fileAttachments.sizeBytes,
          })
          .from(fileAttachments)
          .where(
            and(
              eq(fileAttachments.entityType, "LSX_STAGE"),
              inArray(fileAttachments.entityId, stageIds)
            )
          )
      : [];

  const filesByStage = new Map<string, typeof files>();
  for (const f of files) {
    const arr = filesByStage.get(f.entityId) ?? [];
    arr.push(f);
    filesByStage.set(f.entityId, arr);
  }

  const stageOrder: Record<string, number> = {
    MECHANICAL: 1,
    ELECTRICAL: 2,
    ASSEMBLED: 3,
    IN_QC: 4,
  };

  const logsByLsx = new Map<string, Array<(typeof stageLogs)[number] & { files: typeof files }>>();
  for (const s of stageLogs) {
    const arr = logsByLsx.get(s.productionOrderId) ?? [];
    arr.push({ ...s, files: filesByStage.get(s.id) ?? [] });
    logsByLsx.set(s.productionOrderId, arr);
  }
  for (const arr of logsByLsx.values()) {
    arr.sort((a, b) => (stageOrder[a.stageCode] ?? 9) - (stageOrder[b.stageCode] ?? 9));
  }

  return NextResponse.json({
    items: rows.map((r) => ({
      ...r,
      stageLogs: logsByLsx.get(r.id) ?? [],
    })),
    pagination: {
      page,
      pageSize,
      total: countRes?.total ?? 0,
      totalPages: Math.max(1, Math.ceil((countRes?.total ?? 0) / pageSize)),
    },
  });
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

  const parsed = createLsxSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Dữ liệu Lệnh sản xuất không hợp lệ." },
      { status: 400 }
    );
  }

  const data = parsed.data;
  const [prod] = await db
    .select({ id: products.id, sku: products.sku, itemGroup: products.itemGroup })
    .from(products)
    .where(eq(products.id, data.productId))
    .limit(1);

  if (!prod) {
    return NextResponse.json({ error: "Không tìm thấy mã sản phẩm." }, { status: 404 });
  }
  if (data.orderKind === "DEMO" && prod.itemGroup !== "DEMO") {
    return NextResponse.json(
      { error: `Lệnh sản xuất Demo bắt buộc chọn sản phẩm thuộc nhóm DEMO (mã ${prod.sku} là ${prod.itemGroup}).` },
      { status: 400 }
    );
  }
  if (data.orderKind === "COMMERCIAL" && prod.itemGroup !== "FINISHED_GOOD" && prod.itemGroup !== "DEMO") {
    // Only own-made finished goods are produced; NVL / OEM are bought and services carry no stock.
    return NextResponse.json(
      { error: `Chỉ lập Lệnh sản xuất cho Hàng sản xuất (thành phẩm). Mã ${prod.sku} thuộc nhóm ${prod.itemGroup}.` },
      { status: 400 }
    );
  }
  if (data.orderKind === "COMMERCIAL" && prod.itemGroup === "DEMO") {
    return NextResponse.json(
      { error: `Sản phẩm Demo (${prod.sku}) phải lập theo Lệnh sản xuất Demo, không lẫn thương mại.` },
      { status: 400 }
    );
  }

  const created = await db.transaction(async (tx) => {
    const code = await nextDocumentCode(tx, "LSX");
    const autoLotCode = await nextDocumentCode(tx, "LOT");

    const [lsx] = await tx
      .insert(productionOrders)
      .values({
        code,
        productId: data.productId,
        locationId: data.locationId,
        orderKind: data.orderKind,
        plannedQty: data.plannedQty.toFixed(4),
        autoLotCode,
        dueDate: data.dueDate ?? null,
        stageStatus: "DRAFT",
        notes: data.notes ?? null,
        createdBy: auth.user.id,
        updatedBy: auth.user.id,
      })
      .returning();

    if (!lsx) throw new Error("Failed to create LSX");

    await tx.insert(productionOrderStageLogs).values(
      DHR_STAGES.map((stageCode) => ({
        productionOrderId: lsx.id,
        stageCode,
        status: "PENDING",
      }))
    );

    await writeAuditLog(tx, {
      actorId: auth.user.id,
      action: "LSX_CREATE",
      entityType: "PRODUCTION_ORDER",
      entityId: lsx.id,
      afterJson: { code: lsx.code, autoLotCode: lsx.autoLotCode, orderKind: lsx.orderKind },
    });

    return lsx;
  });

  return NextResponse.json({ item: created }, { status: 201 });
}

export const GET = withApi(handleGET);
export const POST = withApi(handlePOST);
