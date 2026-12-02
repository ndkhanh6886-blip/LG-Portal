import "dotenv/config";
import crypto from "node:crypto";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, it, expect } from "vitest";

/**
 * E2E for the V3 gaps closed in phase 11: monthly department stocktake (maker-checker), usage
 * corrections with history, Excel / date filters on Kho–Lắp ráp–RD–QC, and the extended alert sweep.
 * Requires the QA server (`next dev -p 3011`) and the QA seed users.
 */
const BASE_URL = process.env.QA_BASE_URL ?? "http://127.0.0.1:3011";

async function api<T = Record<string, unknown>>(
  path: string,
  opts: { method?: string; cookie?: string; json?: unknown } = {}
): Promise<{ status: number; body: T; contentType: string | null }> {
  const headers: Record<string, string> = {};
  if (opts.cookie) headers["cookie"] = opts.cookie;
  if (opts.json !== undefined) headers["content-type"] = "application/json";
  const res = await fetch(`${BASE_URL}${path}`, {
    method: opts.method ?? "GET",
    headers,
    body: opts.json !== undefined ? JSON.stringify(opts.json) : undefined,
  });
  const contentType = res.headers.get("content-type");
  if (contentType?.includes("spreadsheetml")) {
    const buf = Buffer.from(await res.arrayBuffer());
    return { status: res.status, body: { size: buf.length, zip: buf.subarray(0, 2).toString() } as T, contentType };
  }
  const text = await res.text();
  let parsed: unknown = {};
  try {
    parsed = text ? JSON.parse(text) : {};
  } catch {
    parsed = { raw: text };
  }
  return { status: res.status, body: parsed as T, contentType };
}

async function loginAs(username: string, password = "QaTest@2026!"): Promise<string> {
  const res = await fetch(`${BASE_URL}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username, password }),
  });
  expect(res.status, `Login failed for ${username}`).toBe(200);
  return res.headers.get("set-cookie")!.split(";")[0]!;
}

function currentPeriodVn(): string {
  const s = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Ho_Chi_Minh" }).format(new Date());
  return s.slice(0, 4) + s.slice(5, 7);
}

describe("V3 gaps E2E — kiểm kê tháng, điều chỉnh sử dụng, Excel, cảnh báo", () => {
  const cookies: Record<string, string> = {};
  const tag = crypto.randomBytes(3).toString("hex").toUpperCase();
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  let hoLocId = "";
  let rdDeptId = "";
  let nvlProductId = "";

  beforeAll(async () => {
    cookies.admin = await loginAs("admin", "LocGiang@2026!");
    for (const u of ["qa_manager", "qa_warehouse", "qa_rd", "qa_procurement", "qa_sales"]) cookies[u] = await loginAs(u);

    const meta = await api<{ locations: Array<{ id: string; code: string }>; departments: Array<{ id: string; code: string }> }>(
      "/api/catalog/locations",
      { cookie: cookies.admin }
    );
    hoLocId = meta.body.locations.find((l) => l.code === "HO_HCMC")!.id;
    rdDeptId = meta.body.departments.find((d) => d.code === "RD")!.id;
    const prodRes = await api<{ items: Array<{ id: string; sku: string }> }>("/api/catalog/products?pageSize=100", {
      cookie: cookies.admin,
    });
    nvlProductId = prodRes.body.items.find((p) => p.sku === "NVL-PELTIER-96")!.id;

    // The stocktake is unique per (period, department): clear this period's RD stocktake from earlier QA runs.
    await pool.query(`DELETE FROM dept_monthly_stocktakes WHERE department_id = $1 AND period_yyyymm = $2`, [
      rdDeptId,
      currentPeriodVn(),
    ]);
  });

  afterAll(async () => {
    await pool.end();
  });

  it("NVL tại bộ phận: nhận PG → ghi nhận sử dụng → điều chỉnh có lịch sử → kiểm kê → Quản lý duyệt chênh lệch", async () => {
    // Stock in 6 units of a dedicated lot, then issue them to RD against an approved PR.
    const lot = `QA-STK-${tag}`;
    const pn = await api<{ item: { id: string; version: number } }>("/api/warehouse/receipts", {
      method: "POST",
      cookie: cookies.qa_warehouse,
      json: {
        receiptType: "PO_NVL_OEM",
        locationId: hoLocId,
        receiptDate: "2026-12-02",
        items: [{ productId: nvlProductId, lotCode: lot, quantity: 6, unitCost: 1000 }],
      },
    });
    expect(pn.status, JSON.stringify(pn.body)).toBe(201);
    const conf = await api(`/api/warehouse/receipts/${pn.body.item.id}/confirm`, {
      method: "POST",
      cookie: cookies.qa_warehouse,
      json: { version: pn.body.item.version },
    });
    expect(conf.status, JSON.stringify(conf.body)).toBe(200);

    const pr = await api<{ item: { id: string; version: number } }>("/api/procurement/requests", {
      method: "POST",
      cookie: cookies.qa_rd,
      json: { departmentId: rdDeptId, purpose: "RD", items: [{ productId: nvlProductId, requestedQty: 6 }] },
    });
    expect(pr.status).toBe(201);
    const appr = await api(`/api/procurement/requests/${pr.body.item.id}`, {
      method: "PATCH",
      cookie: cookies.qa_manager,
      json: { action: "approve", version: pr.body.item.version },
    });
    expect(appr.status).toBe(200);
    const pg = await api<{ item: { id: string } }>("/api/warehouse/slips", {
      method: "POST",
      cookie: cookies.qa_warehouse,
      json: {
        slipType: "PR_DEPT_ISSUE",
        locationId: hoLocId,
        purchaseRequestId: pr.body.item.id,
        targetDepartmentId: rdDeptId,
        deliveryDate: "2026-12-02",
        items: [{ productId: nvlProductId, lotCode: lot, quantity: 6 }],
      },
    });
    expect(pg.status, JSON.stringify(pg.body)).toBe(201);
    const recv = await api("/api/warehouse/dept-materials", {
      method: "POST",
      cookie: cookies.qa_rd,
      json: { action: "receive_pg", deliverySlipId: pg.body.item.id },
    });
    expect(recv.status, JSON.stringify(recv.body)).toBe(200);

    // Usage 4, then corrected to 3 — the original entry is kept, a USAGE_ADJUST entry is appended.
    const used = await api("/api/warehouse/dept-materials", {
      method: "POST",
      cookie: cookies.qa_rd,
      json: { action: "consume", departmentId: rdDeptId, productId: nvlProductId, lotCode: lot, quantity: 4, purpose: "RD", projectRef: `DA-${tag}` },
    });
    expect(used.status, JSON.stringify(used.body)).toBe(200);

    const history = await api<{ items: Array<{ id: string; movementType: string; projectRef: string | null; effectiveUsedQty: number | null }> }>(
      `/api/warehouse/dept-materials?view=ledger&departmentId=${rdDeptId}&productId=${nvlProductId}`,
      { cookie: cookies.qa_rd }
    );
    expect(history.status).toBe(200);
    const usage = history.body.items.find((r) => r.movementType === "CONSUME_USAGE" && r.projectRef === `DA-${tag}`)!;
    expect(usage.effectiveUsedQty).toBe(4);

    const noReason = await api("/api/warehouse/dept-materials", {
      method: "POST",
      cookie: cookies.qa_rd,
      json: { action: "adjust_usage", departmentId: rdDeptId, ledgerEntryId: usage.id, correctedQuantity: 3, reason: "" },
    });
    expect(noReason.status).toBe(400);
    const adj = await api<{ usedQtyBefore: number; usedQtyAfter: number }>("/api/warehouse/dept-materials", {
      method: "POST",
      cookie: cookies.qa_rd,
      json: { action: "adjust_usage", departmentId: rdDeptId, ledgerEntryId: usage.id, correctedQuantity: 3, reason: "Ghi nhầm số lượng" },
    });
    expect(adj.status, JSON.stringify(adj.body)).toBe(200);
    expect(adj.body).toMatchObject({ usedQtyBefore: 4, usedQtyAfter: 3 });

    // Stocktake: RD opens, counts one unit less than book without explanation → 400; with → DISCREPANCY.
    const opened = await api<{ item: { id: string } }>("/api/warehouse/stocktakes", {
      method: "POST",
      cookie: cookies.qa_rd,
      json: { action: "open", departmentId: rdDeptId, periodYyyymm: currentPeriodVn() },
    });
    expect(opened.status, JSON.stringify(opened.body)).toBe(201);
    const dup = await api("/api/warehouse/stocktakes", {
      method: "POST",
      cookie: cookies.qa_rd,
      json: { action: "open", departmentId: rdDeptId, periodYyyymm: currentPeriodVn() },
    });
    expect(dup.status).toBe(409);

    type St = { id: string; status: string; version: number; lines: Array<{ id: string; sku: string; bookQty: string }> };
    const list = await api<{ items: St[] }>(`/api/warehouse/stocktakes?departmentId=${rdDeptId}`, { cookie: cookies.qa_rd });
    const st = list.body.items.find((s) => s.id === opened.body.item.id)!;
    expect(st.status).toBe("OPEN");
    const line = st.lines.find((l) => l.sku === "NVL-PELTIER-96")!;
    const book = Number(line.bookQty);
    expect(book).toBeGreaterThanOrEqual(3);

    const counts = (explain: string | null) =>
      st.lines.map((l) => ({
        itemId: l.id,
        actualQty: l.id === line.id ? book - 1 : Number(l.bookQty),
        explanation: l.id === line.id ? explain : null,
      }));
    const missing = await api("/api/warehouse/stocktakes", {
      method: "POST",
      cookie: cookies.qa_rd,
      json: { action: "submit", stocktakeId: st.id, version: st.version, items: counts(null) },
    });
    expect(missing.status).toBe(400);
    const submitted = await api<{ item: { status: string; version: number } }>("/api/warehouse/stocktakes", {
      method: "POST",
      cookie: cookies.qa_rd,
      json: { action: "submit", stocktakeId: st.id, version: st.version, items: counts("Hỏng 1 cái khi thử nghiệm") },
    });
    expect(submitted.status, JSON.stringify(submitted.body)).toBe(200);
    expect(submitted.body.item.status).toBe("DISCREPANCY");

    // RD engineer cannot approve; the manager (not the counter) approves the adjustment.
    const selfApprove = await api("/api/warehouse/stocktakes", {
      method: "POST",
      cookie: cookies.qa_rd,
      json: { action: "resolve", stocktakeId: st.id, version: submitted.body.item.version, decision: "ADJUST", note: "Tự duyệt" },
    });
    expect(selfApprove.status).toBe(403);

    const balBefore = await api<{ items: Array<{ productId: string; departmentId: string; qtyOnHand: string }> }>(
      `/api/warehouse/dept-materials?departmentId=${rdDeptId}`,
      { cookie: cookies.qa_rd }
    );
    const sumBal = (b: typeof balBefore) =>
      b.body.items.filter((x) => x.productId === nvlProductId).reduce((s, x) => s + Number(x.qtyOnHand), 0);
    const before = sumBal(balBefore);

    const resolved = await api<{ item: { status: string } }>("/api/warehouse/stocktakes", {
      method: "POST",
      cookie: cookies.qa_manager,
      json: { action: "resolve", stocktakeId: st.id, version: submitted.body.item.version, decision: "ADJUST", note: "Duyệt ghi giảm 1 do hỏng" },
    });
    expect(resolved.status, JSON.stringify(resolved.body)).toBe(200);
    expect(resolved.body.item.status).toBe("COMPLETED");

    const balAfter = await api<{ items: Array<{ productId: string; departmentId: string; qtyOnHand: string }> }>(
      `/api/warehouse/dept-materials?departmentId=${rdDeptId}`,
      { cookie: cookies.qa_rd }
    );
    expect(sumBal(balAfter)).toBeCloseTo(before - 1, 4);
  });

  it("Lọc thời gian + đối tác và xuất Excel ở Kho, Lắp ráp, RD, QC, kiểm kê", async () => {
    const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Ho_Chi_Minh" }).format(new Date());
    const filtered = await api<{ items: unknown[] }>(`/api/warehouse/receipts?fromDate=2000-01-01&toDate=2000-01-02`, {
      cookie: cookies.qa_warehouse,
    });
    expect(filtered.status).toBe(200);
    expect(filtered.body.items).toHaveLength(0);
    const bad = await api(`/api/warehouse/slips?fromDate=2026-02-31`, { cookie: cookies.qa_warehouse });
    expect(bad.status).toBe(400);

    const exports: Array<[string, string]> = [
      [`/api/warehouse/receipts?format=xlsx&toDate=${today}`, cookies.qa_warehouse!],
      [`/api/warehouse/slips?format=xlsx&fromDate=2026-01-01`, cookies.qa_warehouse!],
      [`/api/warehouse/dept-materials?format=xlsx`, cookies.qa_warehouse!],
      [`/api/warehouse/dept-materials?view=ledger&format=xlsx`, cookies.qa_rd!],
      [`/api/warehouse/stocktakes?format=xlsx`, cookies.qa_warehouse!],
      [`/api/production/orders?format=xlsx&fromDate=2026-01-01`, cookies.admin!],
      [`/api/qc/inspections?format=xlsx`, cookies.admin!],
      [`/api/rd/projects?format=xlsx&toDate=${today}`, cookies.qa_rd!],
    ];
    for (const [url, cookie] of exports) {
      const r = await api<{ size: number; zip: string }>(url, { cookie });
      expect(r.status, url).toBe(200);
      expect(r.contentType, url).toContain("spreadsheetml");
      expect(r.body.zip, url).toBe("PK");
    }
  });

  it("Quét cảnh báo: chuyển cấp, cảnh báo theo phòng chỉ đến đúng phòng, cấu hình ngưỡng có kiểm soát", async () => {
    const sweep = await api<{ escalatedCount: number; skipped: boolean }>("/api/alerts", {
      method: "POST",
      cookie: cookies.admin,
    });
    expect(sweep.status).toBe(200);
    expect(typeof sweep.body.escalatedCount).toBe("number");

    const rdAlerts = await api<{ items: Array<{ alertCode: string; departmentId: string | null }> }>("/api/alerts", {
      cookie: cookies.qa_rd,
    });
    expect(rdAlerts.status).toBe(200);
    for (const a of rdAlerts.body.items) {
      expect(a.departmentId === null || a.departmentId === rdDeptId, a.alertCode).toBe(true);
    }

    const forbidden = await api("/api/admin/settings", { cookie: cookies.qa_rd });
    expect(forbidden.status).toBe(403);
    const settings = await api<{ alertThresholds: Record<string, unknown> }>("/api/admin/settings", { cookie: cookies.admin });
    expect(settings.status).toBe(200);
    expect(settings.body.alertThresholds.monthlyInventoryAlertDay).toBeDefined();
    const invalid = await api("/api/admin/settings", {
      method: "PUT",
      cookie: cookies.admin,
      json: { alertThresholds: { ...settings.body.alertThresholds, monthlyInventoryAlertDay: 40 } },
    });
    expect(invalid.status).toBe(400);
    const saved = await api("/api/admin/settings", {
      method: "PUT",
      cookie: cookies.admin,
      json: { alertThresholds: settings.body.alertThresholds },
    });
    expect(saved.status).toBe(200);
  });
});
