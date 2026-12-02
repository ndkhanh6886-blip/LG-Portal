import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import { departments, deptMonthlyStocktakeItems, deptMonthlyStocktakes, products, users } from "@/db/schema";
import { assertAnyPermission, canActForDepartment, hasPermission, requireAuth } from "@/lib/auth/rbac";
import { postDeptMaterialMovement } from "@/lib/inventory/ledger.service";
import { writeAuditLog } from "@/lib/audit";
import { DomainError, optionalUuidQuery, parseOrThrow, readJson, withApi } from "@/lib/http";
import { isXlsxRequest, num, xlsxResponse } from "@/lib/report";
import {
  allocateShortage,
  bookQty,
  currentPeriodVn,
  evaluateCount,
  isValidPeriod,
  periodBounds,
  previousPeriod,
  round4,
} from "@/lib/warehouse/stocktake";

const STATUS_LABEL: Record<string, string> = {
  OPEN: "Chưa kiểm kê / đang kiểm",
  DISCREPANCY: "Chênh lệch — chờ duyệt",
  COMPLETED: "Hoàn tất",
};

const actionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("open"),
    departmentId: z.string().uuid(),
    periodYyyymm: z.string().trim().refine(isValidPeriod, "Kỳ kiểm kê phải có dạng YYYYMM."),
  }),
  z.object({
    action: z.literal("submit"),
    stocktakeId: z.string().uuid(),
    version: z.number().int().min(1),
    items: z
      .array(
        z.object({
          itemId: z.string().uuid(),
          actualQty: z.coerce.number().min(0, "Tồn thực tế không được âm.").max(1e12),
          explanation: z.string().trim().max(2000).optional().nullable(),
        })
      )
      .min(1)
      .max(2000),
  }),
  z.object({
    action: z.literal("resolve"),
    stocktakeId: z.string().uuid(),
    version: z.number().int().min(1),
    decision: z.enum(["ADJUST", "RECOUNT"]),
    note: z.string().trim().min(3, "Vui lòng ghi rõ cách xử lý chênh lệch.").max(2000),
  }),
]);

function seesAllDepartments(user: Parameters<typeof hasPermission>[0]): boolean {
  return hasPermission(user, "warehouse.stock.read") || user.isAdmin || user.departmentCodes.has("BOD");
}

async function handleGET(req: NextRequest) {
  const auth = await requireAuth();
  if ("errorResponse" in auth) return auth.errorResponse;
  await assertAnyPermission(
    auth.user,
    ["warehouse.dept_nvl.manage", "warehouse.stock.read", "warehouse.stocktake.approve"],
    "Bạn không có quyền xem kiểm kê NVL tại bộ phận."
  );

  const { searchParams } = new URL(req.url);
  const departmentId = optionalUuidQuery(searchParams, "departmentId");
  const period = (searchParams.get("period") ?? "").trim();
  if (period && !isValidPeriod(period)) throw new DomainError("Kỳ phải có dạng YYYYMM.", "INVALID_QUERY", 400);

  const conditions = [];
  if (departmentId) conditions.push(eq(deptMonthlyStocktakes.departmentId, departmentId));
  if (period) conditions.push(eq(deptMonthlyStocktakes.periodYyyymm, period));
  if (!seesAllDepartments(auth.user) && !hasPermission(auth.user, "warehouse.stocktake.approve")) {
    const own = Array.from(auth.user.departmentIds);
    conditions.push(own.length > 0 ? inArray(deptMonthlyStocktakes.departmentId, own) : sql`false`);
  }

  const heads = await db
    .select({
      id: deptMonthlyStocktakes.id,
      periodYyyymm: deptMonthlyStocktakes.periodYyyymm,
      departmentId: deptMonthlyStocktakes.departmentId,
      departmentCode: departments.code,
      departmentName: departments.name,
      status: deptMonthlyStocktakes.status,
      submittedAt: deptMonthlyStocktakes.submittedAt,
      approvedAt: deptMonthlyStocktakes.approvedAt,
      resolutionDecision: deptMonthlyStocktakes.resolutionDecision,
      resolutionNote: deptMonthlyStocktakes.resolutionNote,
      createdBy: deptMonthlyStocktakes.createdBy,
      createdByName: users.fullName,
      createdAt: deptMonthlyStocktakes.createdAt,
      version: deptMonthlyStocktakes.version,
    })
    .from(deptMonthlyStocktakes)
    .innerJoin(departments, eq(departments.id, deptMonthlyStocktakes.departmentId))
    .innerJoin(users, eq(users.id, deptMonthlyStocktakes.createdBy))
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(desc(deptMonthlyStocktakes.periodYyyymm), asc(departments.code))
    .limit(200);

  const ids = heads.map((h) => h.id);
  const items = ids.length
    ? await db
        .select({
          id: deptMonthlyStocktakeItems.id,
          stocktakeId: deptMonthlyStocktakeItems.stocktakeId,
          productId: products.id,
          sku: products.sku,
          productName: products.name,
          unit: products.unit,
          openingQty: deptMonthlyStocktakeItems.openingQty,
          receivedQty: deptMonthlyStocktakeItems.receivedQty,
          usedQty: deptMonthlyStocktakeItems.usedQty,
          returnedQty: deptMonthlyStocktakeItems.returnedQty,
          bookQty: deptMonthlyStocktakeItems.bookQty,
          actualQty: deptMonthlyStocktakeItems.actualQty,
          varianceQty: deptMonthlyStocktakeItems.varianceQty,
          explanation: deptMonthlyStocktakeItems.explanation,
          resolutionStatus: deptMonthlyStocktakeItems.resolutionStatus,
        })
        .from(deptMonthlyStocktakeItems)
        .innerJoin(products, eq(products.id, deptMonthlyStocktakeItems.productId))
        .where(inArray(deptMonthlyStocktakeItems.stocktakeId, ids))
        .orderBy(asc(products.sku))
    : [];

  if (isXlsxRequest(searchParams)) {
    const headById = new Map(heads.map((h) => [h.id, h]));
    return xlsxResponse(
      "KiemKe_NVL_BoPhan",
      ["Kỳ", "Bộ phận", "Trạng thái", "Mã hàng", "Tên hàng", "ĐVT", "Đầu kỳ", "Nhận", "Sử dụng", "Hoàn trả", "Tồn sổ", "Thực tế", "Chênh lệch", "Giải trình", "Xử lý"],
      items.map((i) => {
        const h = headById.get(i.stocktakeId);
        return [
          h?.periodYyyymm,
          h?.departmentName,
          STATUS_LABEL[h?.status ?? ""] ?? h?.status,
          i.sku,
          i.productName,
          i.unit,
          num(i.openingQty),
          num(i.receivedQty),
          num(i.usedQty),
          num(i.returnedQty),
          num(i.bookQty),
          num(i.actualQty),
          num(i.varianceQty),
          i.explanation ?? "",
          i.resolutionStatus,
        ];
      }),
      "KiemKe"
    );
  }

  return NextResponse.json({
    currentPeriod: currentPeriodVn(),
    items: heads.map((h) => ({ ...h, lines: items.filter((i) => i.stocktakeId === h.id) })),
  });
}

async function lockStocktake(tx: Parameters<Parameters<typeof db.transaction>[0]>[0], id: string, version: number) {
  const locked = await tx.execute<{ id: string }>(sql`SELECT id FROM dept_monthly_stocktakes WHERE id = ${id} FOR UPDATE`);
  if (locked.rows.length === 0) throw new DomainError("Không tìm thấy phiếu kiểm kê.", "NOT_FOUND", 404);
  const [st] = await tx.select().from(deptMonthlyStocktakes).where(eq(deptMonthlyStocktakes.id, id)).limit(1);
  if (!st) throw new DomainError("Không tìm thấy phiếu kiểm kê.", "NOT_FOUND", 404);
  if (st.version !== version) {
    throw new DomainError("Phiếu kiểm kê vừa được người khác cập nhật. Vui lòng tải lại.", "VERSION_CONFLICT", 409);
  }
  return st;
}

async function handlePOST(req: NextRequest) {
  const auth = await requireAuth();
  if ("errorResponse" in auth) return auth.errorResponse;
  const data = parseOrThrow(actionSchema, await readJson(req));
  const user = auth.user;

  if (data.action === "open") {
    await assertAnyPermission(user, ["warehouse.dept_nvl.manage"], "Bạn không có quyền lập kiểm kê NVL.");
    if (!canActForDepartment(user, data.departmentId)) {
      throw new DomainError("Bạn chỉ được kiểm kê NVL của bộ phận mình.", "DEPT_SCOPE_FORBIDDEN", 403);
    }
    const cur = currentPeriodVn();
    if (data.periodYyyymm !== cur && data.periodYyyymm !== previousPeriod(cur)) {
      throw new DomainError("Chỉ được lập kiểm kê cho kỳ hiện tại hoặc kỳ liền trước.", "INVALID_PERIOD", 400);
    }

    const created = await db.transaction(async (tx) => {
      const { start, end } = periodBounds(data.periodYyyymm);
      const cutoff = end.getTime() < Date.now() ? end : new Date();
      const agg = await tx.execute<{
        product_id: string;
        opening: string;
        received: string;
        used: string;
        returned: string;
        adjusted: string;
        moved: string;
      }>(sql`
        SELECT product_id,
          COALESCE(SUM(qty_delta) FILTER (WHERE created_at < ${start}), 0) AS opening,
          COALESCE(SUM(qty_delta) FILTER (WHERE created_at >= ${start} AND created_at < ${cutoff} AND movement_type = 'RECEIVE_FROM_PG'), 0) AS received,
          COALESCE(-SUM(qty_delta) FILTER (WHERE created_at >= ${start} AND created_at < ${cutoff} AND movement_type IN ('CONSUME_USAGE', 'USAGE_ADJUST')), 0) AS used,
          COALESCE(-SUM(qty_delta) FILTER (WHERE created_at >= ${start} AND created_at < ${cutoff} AND movement_type = 'RETURN_TO_WAREHOUSE'), 0) AS returned,
          COALESCE(SUM(qty_delta) FILTER (WHERE created_at >= ${start} AND created_at < ${cutoff} AND movement_type = 'STOCKTAKE_ADJUST'), 0) AS adjusted,
          COUNT(*) FILTER (WHERE created_at >= ${start} AND created_at < ${cutoff}) AS moved
        FROM dept_material_ledger
        WHERE department_id = ${data.departmentId} AND created_at < ${cutoff}
        GROUP BY product_id
      `);
      const lines = agg.rows
        .map((r) => {
          const input = {
            opening: Number(r.opening),
            received: Number(r.received),
            used: Number(r.used),
            returned: Number(r.returned),
            adjusted: Number(r.adjusted),
          };
          return { productId: r.product_id, ...input, book: bookQty(input), moved: Number(r.moved) };
        })
        .filter((l) => Math.abs(l.opening) > 0.0001 || l.moved > 0);
      if (lines.length === 0) {
        throw new DomainError("Bộ phận không có NVL nào cần kiểm kê trong kỳ này.", "NOTHING_TO_COUNT", 409);
      }

      const [head] = await tx
        .insert(deptMonthlyStocktakes)
        .values({ periodYyyymm: data.periodYyyymm, departmentId: data.departmentId, status: "OPEN", createdBy: user.id })
        .returning();
      if (!head) throw new Error("Failed to create stocktake");
      await tx.insert(deptMonthlyStocktakeItems).values(
        lines.map((l) => ({
          stocktakeId: head.id,
          productId: l.productId,
          openingQty: round4(l.opening).toFixed(4),
          receivedQty: round4(l.received).toFixed(4),
          usedQty: round4(l.used).toFixed(4),
          returnedQty: round4(l.returned).toFixed(4),
          bookQty: l.book.toFixed(4),
          actualQty: Math.max(0, l.book).toFixed(4),
          varianceQty: "0",
        }))
      );
      await writeAuditLog(tx, {
        actorId: user.id,
        action: "DEPT_STOCKTAKE_OPEN",
        entityType: "DEPT_STOCKTAKE",
        entityId: head.id,
        afterJson: { period: data.periodYyyymm, departmentId: data.departmentId, lineCount: lines.length },
      });
      return head;
    });
    return NextResponse.json({ item: created }, { status: 201 });
  }

  if (data.action === "submit") {
    await assertAnyPermission(user, ["warehouse.dept_nvl.manage"], "Bạn không có quyền ghi nhận kiểm kê.");
    const result = await db.transaction(async (tx) => {
      const st = await lockStocktake(tx, data.stocktakeId, data.version);
      if (!canActForDepartment(user, st.departmentId)) {
        throw new DomainError("Bạn chỉ được kiểm kê NVL của bộ phận mình.", "DEPT_SCOPE_FORBIDDEN", 403);
      }
      if (st.status === "COMPLETED") {
        throw new DomainError("Phiếu kiểm kê đã hoàn tất, không thể sửa.", "INVALID_STATE", 409);
      }
      const dbItems = await tx
        .select()
        .from(deptMonthlyStocktakeItems)
        .where(eq(deptMonthlyStocktakeItems.stocktakeId, st.id));
      const byId = new Map(data.items.map((i) => [i.itemId, i]));
      if (byId.size !== dbItems.length || dbItems.some((i) => !byId.has(i.id))) {
        throw new DomainError("Phải nhập tồn thực tế cho tất cả các dòng của phiếu kiểm kê.", "INCOMPLETE_COUNT", 400);
      }
      const evaluation = evaluateCount(
        dbItems.map((i) => ({
          itemId: i.id,
          bookQty: Number(i.bookQty),
          actualQty: byId.get(i.id)!.actualQty,
          explanation: byId.get(i.id)!.explanation,
        }))
      );
      if (evaluation.missingExplanation.length > 0) {
        throw new DomainError("Dòng có chênh lệch bắt buộc phải ghi giải trình.", "EXPLANATION_REQUIRED", 400);
      }
      for (const line of evaluation.lines) {
        const input = byId.get(line.itemId)!;
        await tx
          .update(deptMonthlyStocktakeItems)
          .set({
            actualQty: round4(input.actualQty).toFixed(4),
            varianceQty: line.varianceQty.toFixed(4),
            explanation: input.explanation?.trim() || null,
            resolutionStatus: line.resolution,
          })
          .where(eq(deptMonthlyStocktakeItems.id, line.itemId));
      }
      const [updated] = await tx
        .update(deptMonthlyStocktakes)
        .set({
          status: evaluation.status,
          submittedBy: user.id,
          submittedAt: new Date(),
          approvedBy: evaluation.status === "COMPLETED" ? user.id : null,
          approvedAt: evaluation.status === "COMPLETED" ? new Date() : null,
          resolutionDecision: null,
          resolutionNote: null,
          version: sql`${deptMonthlyStocktakes.version} + 1`,
          updatedAt: new Date(),
        })
        .where(eq(deptMonthlyStocktakes.id, st.id))
        .returning();
      await writeAuditLog(tx, {
        actorId: user.id,
        action: "DEPT_STOCKTAKE_SUBMIT",
        entityType: "DEPT_STOCKTAKE",
        entityId: st.id,
        beforeJson: { status: st.status },
        afterJson: {
          status: evaluation.status,
          variances: evaluation.lines.filter((l) => l.resolution === "VARIANCE").length,
        },
      });
      return updated;
    });
    return NextResponse.json({ item: result });
  }

  // resolve — manager decides how to handle a discrepancy (maker-checker: not the counter).
  await assertAnyPermission(user, ["warehouse.stocktake.approve"], "Chỉ Quản lý được duyệt xử lý chênh lệch kiểm kê.");
  const resolved = await db.transaction(async (tx) => {
    const st = await lockStocktake(tx, data.stocktakeId, data.version);
    if (st.status !== "DISCREPANCY") {
      throw new DomainError("Chỉ duyệt phiếu kiểm kê đang ở trạng thái Chênh lệch.", "INVALID_STATE", 409);
    }
    if (!user.isAdmin && (st.submittedBy === user.id || st.createdBy === user.id)) {
      throw new DomainError("Người kiểm kê không được tự duyệt chênh lệch của mình.", "MAKER_CHECKER", 403);
    }
    const items = await tx
      .select()
      .from(deptMonthlyStocktakeItems)
      .where(eq(deptMonthlyStocktakeItems.stocktakeId, st.id));

    if (data.decision === "ADJUST") {
      for (const it of items) {
        const variance = Number(it.varianceQty);
        if (Math.abs(variance) <= 0.0001) continue;
        const base = {
          departmentId: st.departmentId,
          productId: it.productId,
          movementType: "STOCKTAKE_ADJUST" as const,
          purpose: "STOCKTAKE",
          refType: "DEPT_STOCKTAKE",
          refId: st.id,
          notes: `Điều chỉnh kiểm kê kỳ ${st.periodYyyymm}: ${it.explanation ?? ""}`.trim(),
          actorId: user.id,
        };
        if (variance > 0) {
          await postDeptMaterialMovement(tx, { ...base, lotCode: "", qtyDelta: variance });
        } else {
          const lotRes = await tx.execute<{ lot_code_norm: string; qty_on_hand: string }>(sql`
            SELECT lot_code_norm, qty_on_hand FROM dept_material_balances
            WHERE department_id = ${st.departmentId} AND product_id = ${it.productId} AND qty_on_hand > 0
            FOR UPDATE
          `);
          const plan = allocateShortage(
            lotRes.rows.map((r) => ({ lotCodeNorm: r.lot_code_norm, qtyOnHand: Number(r.qty_on_hand) })),
            -variance
          );
          if (!plan) {
            throw new DomainError(
              "Tồn sổ hiện tại của bộ phận không đủ để ghi giảm theo kiểm kê (đã phát sinh nghiệp vụ sau khi kiểm). Vui lòng chọn Kiểm lại.",
              "INSUFFICIENT_DEPT_MATERIAL",
              409
            );
          }
          for (const p of plan) await postDeptMaterialMovement(tx, { ...base, lotCode: p.lotCodeNorm, qtyDelta: -p.qty });
        }
        await tx
          .update(deptMonthlyStocktakeItems)
          .set({ resolutionStatus: "ADJUSTED" })
          .where(eq(deptMonthlyStocktakeItems.id, it.id));
      }
    } else {
      await tx
        .update(deptMonthlyStocktakeItems)
        .set({ resolutionStatus: "PENDING" })
        .where(eq(deptMonthlyStocktakeItems.stocktakeId, st.id));
    }

    const [updated] = await tx
      .update(deptMonthlyStocktakes)
      .set({
        status: data.decision === "ADJUST" ? "COMPLETED" : "OPEN",
        approvedBy: data.decision === "ADJUST" ? user.id : null,
        approvedAt: data.decision === "ADJUST" ? new Date() : null,
        resolutionDecision: data.decision,
        resolutionNote: data.note,
        version: sql`${deptMonthlyStocktakes.version} + 1`,
        updatedAt: new Date(),
      })
      .where(eq(deptMonthlyStocktakes.id, st.id))
      .returning();
    await writeAuditLog(tx, {
      actorId: user.id,
      action: data.decision === "ADJUST" ? "DEPT_STOCKTAKE_ADJUST" : "DEPT_STOCKTAKE_RECOUNT",
      entityType: "DEPT_STOCKTAKE",
      entityId: st.id,
      beforeJson: { status: st.status },
      afterJson: { status: updated?.status, decision: data.decision },
      reason: data.note,
    });
    return updated;
  });
  return NextResponse.json({ item: resolved });
}

export const GET = withApi(handleGET);
export const POST = withApi(handlePOST);
