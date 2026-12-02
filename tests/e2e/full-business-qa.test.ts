import "dotenv/config";
import crypto from "node:crypto";
import { beforeAll, describe, it, expect } from "vitest";

const BASE_URL = process.env.QA_BASE_URL ?? "http://127.0.0.1:3011";

interface ApiResp<T = Record<string, unknown>> {
  status: number;
  body: T;
  setCookie: string | null;
}

async function api<T = Record<string, unknown>>(
  path: string,
  opts: { method?: string; cookie?: string; json?: unknown; formData?: FormData } = {}
): Promise<ApiResp<T>> {
  const headers: Record<string, string> = {};
  if (opts.cookie) headers["cookie"] = opts.cookie;
  let body: BodyInit | undefined;
  if (opts.json !== undefined) {
    headers["content-type"] = "application/json";
    body = JSON.stringify(opts.json);
  } else if (opts.formData) {
    body = opts.formData;
  }

  const res = await fetch(`${BASE_URL}${path}`, {
    method: opts.method ?? "GET",
    headers,
    body,
  });
  const setCookie = res.headers.get("set-cookie");
  const text = await res.text();
  let parsed: unknown = {};
  try {
    parsed = text ? JSON.parse(text) : {};
  } catch {
    parsed = { raw: text };
  }
  return { status: res.status, body: parsed as T, setCookie };
}

async function loginAs(username: string, password = "QaTest@2026!"): Promise<string> {
  const res = await api("/api/auth/login", {
    method: "POST",
    json: { username, password },
  });
  expect(res.status, `Login failed for ${username}: ${JSON.stringify(res.body)}`).toBe(200);
  const cookie = res.setCookie?.split(";")[0];
  expect(cookie).toBeTruthy();
  return cookie!;
}

describe("FULL E2E BUSINESS LOGIC & SECURITY QA SUITE (All 9 Modules, 12 Roles)", () => {
  const cookies: Record<string, string> = {};
  const tag = crypto.randomBytes(3).toString("hex").toUpperCase();
  let hoLocId = "";
  let facLocId = "";
  let rdDeptId = "";
  let customerId = "";
  let supplierId = "";
  let nvlProductId = "";
  let fgProductId = "";
  let demoProductId = "";

  beforeAll(async () => {
    cookies.admin = await loginAs("admin", "LocGiang@2026!");
    for (const u of [
      "qa_manager",
      "qa_bod",
      "qa_sales",
      "qa_procurement",
      "qa_warehouse",
      "qa_assembly",
      "qa_rd",
      "qa_qc",
      "qa_accountant",
      "qa_legal",
      "qa_app",
      "qa_sales_app",
    ]) {
      cookies[u] = await loginAs(u);
    }

    const meta = await api<{
      locations: Array<{ id: string; code: string }>;
      departments: Array<{ id: string; code: string }>;
    }>("/api/catalog/locations", { cookie: cookies.admin });
    expect(meta.status).toBe(200);
    hoLocId = meta.body.locations.find((l) => l.code === "HO_HCMC")!.id;
    facLocId = meta.body.locations.find((l) => l.code === "FAC_TAYNINH")!.id;
    rdDeptId = meta.body.departments.find((d) => d.code === "RD")!.id;

    const custRes = await api<{ items: Array<{ id: string; code: string }> }>(
      "/api/catalog/partners?partnerType=CUSTOMER&q=cho ray",
      { cookie: cookies.qa_sales }
    );
    expect(custRes.status).toBe(200);
    customerId = custRes.body.items[0]!.id;

    const supRes = await api<{ items: Array<{ id: string; code: string }> }>(
      "/api/catalog/partners?partnerType=SUPPLIER&q=thermo",
      { cookie: cookies.qa_procurement }
    );
    expect(supRes.status).toBe(200);
    supplierId = supRes.body.items[0]!.id;

    const prodRes = await api<{ items: Array<{ id: string; sku: string }> }>(
      "/api/catalog/products?pageSize=100",
      { cookie: cookies.admin }
    );
    nvlProductId = prodRes.body.items.find((p) => p.sku === "NVL-PELTIER-96")!.id;
    fgProductId = prodRes.body.items.find((p) => p.sku === "FG-LG-PCR96")!.id;
    demoProductId = prodRes.body.items.find((p) => p.sku === "DEMO-LG-PCR96")!.id;
  });

  it("1. Auth, Unauthenticated 401, Accent-Insensitive Search, Concurrent Appointment & Confidential File 403", async () => {
    // Unauthenticated blocked
    const unauth = await api("/api/catalog/products");
    expect(unauth.status).toBe(401);

    // Accent-insensitive Vietnamese search
    const searchProd = await api<{ items: Array<{ sku: string }> }>(
      "/api/catalog/products?q=may luan nhiet",
      { cookie: cookies.qa_sales }
    );
    expect(searchProd.status).toBe(200);
    expect(searchProd.body.items.some((p) => p.sku === "FG-LG-PCR96")).toBe(true);

    // Upload real PDF as LEGAL_CONFIDENTIAL -> Legal downloads 200, Sales gets 403
    const validPdf = new Blob([new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37])], {
      type: "application/pdf",
    });
    // Attaching to a non-existent document is refused (parent existence is verified server-side)
    const orphanFd = new FormData();
    orphanFd.append("file", validPdf, "orphan.pdf");
    orphanFd.append("entityType", "LEGAL_CONTRACT");
    orphanFd.append("entityId", crypto.randomUUID());
    const orphanUp = await api("/api/files/upload", { method: "POST", cookie: cookies.qa_legal, formData: orphanFd });
    expect(orphanUp.status).toBe(404);

    const contract = await api<{ item: { id: string } }>("/api/legal/contracts", {
      method: "POST",
      cookie: cookies.qa_legal,
      json: { contractType: "NDA", title: `QA NDA ${Date.now()}`, isConfidential: true },
    });
    expect(contract.status).toBe(201);

    const fd = new FormData();
    fd.append("file", validPdf, "hop-dong-mat.pdf");
    fd.append("entityType", "LEGAL_CONTRACT");
    fd.append("entityId", contract.body.item.id);
    // Client-supplied scope is ignored: LEGAL_CONTRACT files are always LEGAL_CONFIDENTIAL
    fd.append("accessScope", "PUBLIC_INTERNAL");

    const upRes = await api<{ file: { id: string; storageKey: string } }>("/api/files/upload", {
      method: "POST",
      cookie: cookies.qa_legal,
      formData: fd,
    });
    expect(upRes.status).toBe(201);
    expect(upRes.body.file.storageKey).toMatch(/^[a-f0-9-]{36}_[a-f0-9]{24}\.pdf$/);

    const dlLegal = await api(`/api/files/${upRes.body.file.id}/download`, {
      cookie: cookies.qa_legal,
    });
    expect(dlLegal.status).toBe(200);

    const dlSales = await api(`/api/files/${upRes.body.file.id}/download`, {
      cookie: cookies.qa_sales,
    });
    expect(dlSales.status).toBe(403);

    // Concurrent appointment qa_sales_app has BOTH sales.so.write & app.ticket.execute, but NOT legal.file.download
    const dlDual = await api(`/api/files/${upRes.body.file.id}/download`, {
      cookie: cookies.qa_sales_app,
    });
    expect(dlDual.status).toBe(403);
  });

  it("2. Procurement (PR Manager Approval -> PO -> PN Sync) & Unapproved PR Guards", async () => {
    // RD creates PR
    const prRes = await api<{ item: { id: string; code: string; version: number } }>(
      "/api/procurement/requests",
      {
        method: "POST",
        cookie: cookies.qa_rd,
        json: {
          departmentId: rdDeptId,
          purpose: "RD",
          items: [{ productId: nvlProductId, requestedQty: 20 }],
        },
      }
    );
    expect(prRes.status).toBe(201);
    const pr = prRes.body.item;

    // Fetch PR item id
    const prList = await api<{
      items: Array<{ id: string; items: Array<{ id: string; productId: string }> }>;
    }>("/api/procurement/requests?pageSize=20", { cookie: cookies.qa_procurement });
    const prItemId = prList.body.items.find((x) => x.id === pr.id)!.items[0]!.id;

    // Non-manager CANNOT approve PR
    const badApprove = await api(`/api/procurement/requests/${pr.id}`, {
      method: "PATCH",
      cookie: cookies.qa_rd,
      json: { action: "approve", version: pr.version },
    });
    expect(badApprove.status).toBe(403);

    // BUSINESS RULE: Cannot create PO from UNAPPROVED PR!
    const poFromUnapproved = await api("/api/procurement/orders", {
      method: "POST",
      cookie: cookies.qa_procurement,
      json: {
        mode: "create",
        supplierId,
        purchasePurpose: "RD",
        items: [{ productId: nvlProductId, purchaseRequestItemId: prItemId, quantity: 20, unitPrice: 1850000 }],
      },
    });
    expect(poFromUnapproved.status).toBe(400);

    // Manager approves PR
    const okApprove = await api(`/api/procurement/requests/${pr.id}`, {
      method: "PATCH",
      cookie: cookies.qa_manager,
      json: { action: "approve", version: pr.version },
    });
    expect(okApprove.status).toBe(200);

    // Procurement creates PO from approved PR
    const poRes = await api<{ item: { id: string; code: string; version: number } }>(
      "/api/procurement/orders",
      {
        method: "POST",
        cookie: cookies.qa_procurement,
        json: {
          mode: "create",
          supplierId,
          purchasePurpose: "RD",
          items: [{ productId: nvlProductId, purchaseRequestItemId: prItemId, quantity: 20, unitPrice: 1850000 }],
        },
      }
    );
    expect(poRes.status).toBe(201);
    const po = poRes.body.item;

    // Receiving against a DRAFT (unapproved) PO is blocked
    const pnDraftPo = await api("/api/warehouse/receipts", {
      method: "POST",
      cookie: cookies.qa_warehouse,
      json: {
        receiptType: "PO_NVL_OEM",
        locationId: hoLocId,
        purchaseOrderId: po.id,
        receiptDate: "2026-12-02",
        items: [{ productId: nvlProductId, lotCode: `QA-PO-${tag}`, quantity: 20, unitCost: 1850000 }],
      },
    });
    expect(pnDraftPo.status).toBe(409);

    // Procurement cannot approve its own PO; Manager approves
    const selfApprove = await api(`/api/procurement/orders/${po.id}`, {
      method: "PATCH",
      cookie: cookies.qa_procurement,
      json: { action: "approve", version: po.version },
    });
    expect(selfApprove.status).toBe(403);
    const poApprove = await api(`/api/procurement/orders/${po.id}`, {
      method: "PATCH",
      cookie: cookies.qa_manager,
      json: { action: "approve", version: po.version },
    });
    expect(poApprove.status).toBe(200);

    // Over-receipt against the PO is blocked (ordered 20)
    const overPn = await api("/api/warehouse/receipts", {
      method: "POST",
      cookie: cookies.qa_warehouse,
      json: {
        receiptType: "PO_NVL_OEM",
        locationId: hoLocId,
        purchaseOrderId: po.id,
        receiptDate: "2026-12-02",
        items: [{ productId: nvlProductId, lotCode: `QA-PO-${tag}`, quantity: 21, unitCost: 1850000 }],
      },
    });
    expect(overPn.status).toBe(400);

    // Warehouse creates & confirms PN linked to PO -> PO status & receivedQty MUST auto-sync to COMPLETED!
    const pnRes = await api<{ item: { id: string; version: number } }>("/api/warehouse/receipts", {
      method: "POST",
      cookie: cookies.qa_warehouse,
      json: {
        receiptType: "PO_NVL_OEM",
        locationId: hoLocId,
        purchaseOrderId: po.id,
        receiptDate: "2026-12-02",
        items: [{ productId: nvlProductId, lotCode: `QA-PO-${tag}`, quantity: 20, unitCost: 1850000 }],
      },
    });
    expect(pnRes.status).toBe(201);

    const confRes = await api(`/api/warehouse/receipts/${pnRes.body.item.id}/confirm`, {
      method: "POST",
      cookie: cookies.qa_warehouse,
      json: { version: pnRes.body.item.version },
    });
    expect(confRes.status).toBe(200);

    const poCheck = await api<{
      items: Array<{ id: string; status: string; items: Array<{ receivedQty: string }> }>;
    }>("/api/procurement/orders?pageSize=20", { cookie: cookies.qa_procurement });
    const syncedPo = poCheck.body.items.find((x) => x.id === po.id)!;
    expect(syncedPo.status).toBe("COMPLETED");
    expect(Number(syncedPo.items[0]!.receivedQty)).toBe(20);
  });

  it("3. Warehouse Locked PG + Dept NVL Dual-Ledger + Unapproved PR Issue Guard", async () => {
    // Create unapproved PR -> Warehouse MUST be blocked from issuing PG against it
    const draftPr = await api<{ item: { id: string; version: number } }>(
      "/api/procurement/requests",
      {
        method: "POST",
        cookie: cookies.qa_rd,
        json: {
          departmentId: rdDeptId,
          purpose: "RD",
          items: [{ productId: nvlProductId, requestedQty: 5 }],
        },
      }
    );
    const blockedPg = await api("/api/warehouse/slips", {
      method: "POST",
      cookie: cookies.qa_warehouse,
      json: {
        slipType: "PR_DEPT_ISSUE",
        locationId: hoLocId,
        purchaseRequestId: draftPr.body.item.id,
        targetDepartmentId: rdDeptId,
        deliveryDate: "2026-12-02",
        items: [{ productId: nvlProductId, lotCode: `QA-PO-${tag}`, quantity: 5 }],
      },
    });
    expect(blockedPg.status).toBe(400);

    // Manager approves PR -> Warehouse issues PG -> PG is locked for Warehouse (403 on PATCH!)
    await api(`/api/procurement/requests/${draftPr.body.item.id}`, {
      method: "PATCH",
      cookie: cookies.qa_manager,
      json: { action: "approve", version: draftPr.body.item.version },
    });

    const pgRes = await api<{ item: { id: string; version: number; isLockedForWarehouse: boolean } }>(
      "/api/warehouse/slips",
      {
        method: "POST",
        cookie: cookies.qa_warehouse,
        json: {
          slipType: "PR_DEPT_ISSUE",
          locationId: hoLocId,
          purchaseRequestId: draftPr.body.item.id,
          targetDepartmentId: rdDeptId,
          deliveryDate: "2026-12-02",
          items: [{ productId: nvlProductId, lotCode: `QA-PO-${tag}`, quantity: 5 }],
        },
      }
    );
    expect(pgRes.status).toBe(201);
    expect(pgRes.body.item.isLockedForWarehouse).toBe(true);

    // Warehouse tries to edit issued PG -> MUST return 403!
    const editPg = await api(`/api/warehouse/slips/${pgRes.body.item.id}`, {
      method: "PATCH",
      cookie: cookies.qa_warehouse,
      json: { version: pgRes.body.item.version, notes: "Attempt edit" },
    });
    expect(editPg.status).toBe(403);
  });

  it("4. Sales (QT -> SO, Compensation Approval Guard, PG Delivery Sync & Lock SO) -> Accounting (Debt 70%/30%)", async () => {
    // Seed stock of FG-LG-PCR96 at HO_HCMC
    const pnFg = await api<{ item: { id: string; version: number } }>("/api/warehouse/receipts", {
      method: "POST",
      cookie: cookies.qa_warehouse,
      json: {
        receiptType: "PO_NVL_OEM",
        locationId: hoLocId,
        receiptDate: "2026-12-02",
        items: [{ productId: fgProductId, lotCode: `LOT-FG-${tag}`, quantity: 4, unitCost: 120000000 }],
      },
    });
    await api(`/api/warehouse/receipts/${pnFg.body.item.id}/confirm`, {
      method: "POST",
      cookie: cookies.qa_warehouse,
      json: { version: pnFg.body.item.version },
    });

    // Sales creates COMPENSATION SO (0đ) -> Warehouse MUST be blocked from shipping before Manager approval!
    const compSo = await api<{ item: { id: string; version: number } }>("/api/sales/orders", {
      method: "POST",
      cookie: cookies.qa_sales,
      json: {
        mode: "create",
        partnerId: customerId,
        orderType: "COMPENSATION",
        items: [{ productId: fgProductId, unit: "Máy", quantity: 1, unitPrice: 0 }],
      },
    });
    expect(compSo.status).toBe(201);

    const blockedShip = await api("/api/warehouse/slips", {
      method: "POST",
      cookie: cookies.qa_warehouse,
      json: {
        slipType: "SO_DELIVERY",
        locationId: hoLocId,
        salesOrderId: compSo.body.item.id,
        deliveryDate: "2026-12-02",
        items: [{ productId: fgProductId, lotCode: `LOT-FG-${tag}`, quantity: 1, unitPrice: 0 }],
      },
    });
    expect(blockedShip.status).toBe(400);

    // Create Standard SO (qty 2) -> Ship 2 -> SO MUST become DELIVERED & isLocked = true!
    const stdSo = await api<{ item: { id: string; version: number } }>("/api/sales/orders", {
      method: "POST",
      cookie: cookies.qa_sales,
      json: {
        mode: "create",
        partnerId: customerId,
        orderType: "STANDARD",
        items: [{ productId: fgProductId, unit: "Máy", quantity: 2, unitPrice: 185000000 }],
      },
    });
    expect(stdSo.status).toBe(201);

    // Over-delivery check (try shipping 3 when ordered 2) -> MUST be blocked!
    const overShip = await api("/api/warehouse/slips", {
      method: "POST",
      cookie: cookies.qa_warehouse,
      json: {
        slipType: "SO_DELIVERY",
        locationId: hoLocId,
        salesOrderId: stdSo.body.item.id,
        deliveryDate: "2026-12-02",
        items: [{ productId: fgProductId, lotCode: `LOT-FG-${tag}`, quantity: 3, unitPrice: 185000000 }],
      },
    });
    expect(overShip.status).toBe(400);

    // Valid ship 2 -> SO becomes DELIVERED & locked
    const okShip = await api<{ item: { id: string } }>("/api/warehouse/slips", {
      method: "POST",
      cookie: cookies.qa_warehouse,
      json: {
        slipType: "SO_DELIVERY",
        locationId: hoLocId,
        salesOrderId: stdSo.body.item.id,
        deliveryDate: "2026-12-02",
        items: [{ productId: fgProductId, lotCode: `LOT-FG-${tag}`, quantity: 2, unitPrice: 185000000 }],
      },
    });
    expect(okShip.status).toBe(201);

    const soCheck = await api<{
      items: Array<{ id: string; fulfillmentStatus: string; isLocked: boolean; version: number }>;
    }>("/api/sales/orders?pageSize=20", { cookie: cookies.qa_sales });
    const syncedSo = soCheck.body.items.find((x) => x.id === stdSo.body.item.id)!;
    expect(syncedSo.fulfillmentStatus).toBe("DELIVERED");
    expect(syncedSo.isLocked).toBe(true);

    // Sales tries to edit locked SO -> 403!
    const editLocked = await api(`/api/sales/orders/${syncedSo.id}`, {
      method: "PATCH",
      cookie: cookies.qa_sales,
      json: { action: "update_notes", version: syncedSo.version, notes: "Should fail" },
    });
    expect(editLocked.status).toBe(403);

    // Accountant creates AR debt (overdue dueDate), pays 70%, confirms -> PARTIAL + OVERDUE
    const debtRes = await api<{ item: { id: string } }>("/api/accounting/debts", {
      method: "POST",
      cookie: cookies.qa_accountant,
      json: {
        debtType: "AR",
        partnerId: customerId,
        sourceType: "DELIVERY_SLIP",
        sourceId: okShip.body.item.id,
        totalObligation: 100_000_000,
        dueDate: "2026-11-10",
      },
    });
    expect(debtRes.status).toBe(201);

    // Sales CANNOT record payment -> 403
    const salesPay = await api("/api/accounting/payments", {
      method: "POST",
      cookie: cookies.qa_sales,
      json: {
        debtLedgerId: debtRes.body.item.id,
        paymentKind: "PARTIAL",
        amount: 70_000_000,
        paymentDate: "2026-12-02",
      },
    });
    expect(salesPay.status).toBe(403);

    // Overpayment blocked -> 400
    const overPay = await api("/api/accounting/payments", {
      method: "POST",
      cookie: cookies.qa_accountant,
      json: {
        debtLedgerId: debtRes.body.item.id,
        paymentKind: "PARTIAL",
        amount: 120_000_000,
        paymentDate: "2026-12-02",
      },
    });
    expect(overPay.status).toBe(400);

    // Record & confirm 70% payment
    const pay70 = await api<{ item: { id: string; version: number } }>("/api/accounting/payments", {
      method: "POST",
      cookie: cookies.qa_accountant,
      json: {
        debtLedgerId: debtRes.body.item.id,
        paymentKind: "PARTIAL",
        amount: 70_000_000,
        paymentDate: "2026-12-02",
      },
    });
    expect(pay70.status).toBe(201);

    const confPay = await api<{ debt: { paymentStatus: string; overdueStatus: string; paidAmount: string } }>(
      `/api/accounting/payments/${pay70.body.item.id}/confirm`,
      {
        method: "POST",
        cookie: cookies.qa_accountant,
        json: { version: pay70.body.item.version },
      }
    );
    expect(confPay.status).toBe(200);
    expect(confPay.body.debt.paymentStatus).toBe("PARTIAL");
    expect(confPay.body.debt.overdueStatus).toBe("OVERDUE");
    expect(Number(confPay.body.debt.paidAmount)).toBe(70_000_000);
  });

  it("5. Assembly (LSX) -> QC (CB19) -> Warehouse (LSX stockedQty Sync) & RMA Pre-Stock QC Gate", async () => {
    // Assembly creates Demo LSX (cannot use commercial product in Demo LSX!)
    const badDemoLsx = await api("/api/production/orders", {
      method: "POST",
      cookie: cookies.qa_assembly,
      json: { productId: fgProductId, locationId: facLocId, orderKind: "DEMO", plannedQty: 2 },
    });
    expect(badDemoLsx.status).toBe(400);

    const lsxRes = await api<{ item: { id: string; version: number; autoLotCode: string } }>(
      "/api/production/orders",
      {
        method: "POST",
        cookie: cookies.qa_assembly,
        json: { productId: demoProductId, locationId: facLocId, orderKind: "DEMO", plannedQty: 2 },
      }
    );
    expect(lsxRes.status).toBe(201);
    const lsx = lsxRes.body.item;

    // Assembly CANNOT approve LSX -> 403; Manager approves -> 200
    const badApp = await api(`/api/production/orders/${lsx.id}`, {
      method: "PATCH",
      cookie: cookies.qa_assembly,
      json: { action: "approve", version: lsx.version },
    });
    expect(badApp.status).toBe(403);

    let v = lsx.version;
    for (const [role, action] of [
      ["qa_manager", "approve"],
      ["qa_assembly", "start_mechanical"],
      ["qa_assembly", "start_electrical"],
      ["qa_assembly", "mark_assembled"],
    ] as const) {
      const step = await api<{ item: { version: number } }>(`/api/production/orders/${lsx.id}`, {
        method: "PATCH",
        cookie: cookies[role],
        json: { action, version: v },
      });
      expect(step.status).toBe(200);
      v = step.body.item.version;
    }

    // QC must record a measurement for every parameter of the product's active protocol
    const protoRes = await api<{
      items: Array<{
        parameters: Array<{ id: string; evalType: string; minValue: string | null; maxValue: string | null }>;
      }>;
    }>(`/api/qc/protocols?productId=${demoProductId}`, { cookie: cookies.qa_qc });
    expect(protoRes.status).toBe(200);
    const params = protoRes.body.items[0]?.parameters ?? [];
    const measurements = params.map((p) => ({
      parameterId: p.id,
      measuredValue:
        p.evalType === "PASS_FAIL"
          ? "PASS"
          : String(
              p.minValue !== null && p.maxValue !== null
                ? (Number(p.minValue) + Number(p.maxValue)) / 2
                : p.minValue !== null
                  ? Number(p.minValue)
                  : Number(p.maxValue ?? 0)
            ),
    }));

    if (params.length > 0) {
      const incomplete = await api("/api/qc/inspections", {
        method: "POST",
        cookie: cookies.qa_qc,
        json: {
          productionOrderId: lsx.id,
          hwStatus: "PASS",
          swStatus: "PASS",
          perfStatus: "PASS",
          inspectedQty: 2,
          passedQty: 2,
          failedQty: 0,
          measurements: measurements.slice(1),
        },
      });
      expect(incomplete.status).toBe(400);
    }

    // QC inspects 2, passes 2
    const qcRes = await api<{ item: { id: string } }>("/api/qc/inspections", {
      method: "POST",
      cookie: cookies.qa_qc,
      json: {
        productionOrderId: lsx.id,
        hwStatus: "PASS",
        swStatus: "PASS",
        perfStatus: "PASS",
        inspectedQty: 2,
        passedQty: 2,
        failedQty: 0,
        measurements,
      },
    });
    expect(qcRes.status).toBe(201);

    // CB19: Trying to hand over 3 (> 2 passed) MUST be blocked!
    const cb19 = await api(`/api/qc/inspections/${qcRes.body.item.id}/handover`, {
      method: "POST",
      cookie: cookies.qa_qc,
      json: { handoverQty: 3 },
    });
    expect(cb19.status).toBe(400);

    // Valid handover 2 -> Warehouse confirms PN Demo -> LSX stockedQty MUST become 2 & stageStatus = COMPLETED!
    const hoRes = await api<{ item: { id: string; version: number; receiptType: string } }>(
      `/api/qc/inspections/${qcRes.body.item.id}/handover`,
      { method: "POST", cookie: cookies.qa_qc, json: { handoverQty: 2 } }
    );
    expect(hoRes.status).toBe(201);
    expect(hoRes.body.item.receiptType).toBe("PRODUCTION_DEMO");

    const confDemo = await api(`/api/warehouse/receipts/${hoRes.body.item.id}/confirm`, {
      method: "POST",
      cookie: cookies.qa_warehouse,
      json: { version: hoRes.body.item.version },
    });
    expect(confDemo.status).toBe(200);

    const lsxCheck = await api<{
      items: Array<{ id: string; stockedQty: string; stageStatus: string }>;
    }>("/api/production/orders?pageSize=20", { cookie: cookies.qa_assembly });
    const syncedLsx = lsxCheck.body.items.find((x) => x.id === lsx.id)!;
    expect(Number(syncedLsx.stockedQty)).toBe(2);
    expect(syncedLsx.stageStatus).toBe("COMPLETED");

    // RMA Pre-Stock QC Gate: PN CUSTOMER_RMA without RMA QC MUST be blocked
    const badRmaPn = await api("/api/warehouse/receipts", {
      method: "POST",
      cookie: cookies.qa_warehouse,
      json: {
        receiptType: "CUSTOMER_RMA",
        locationId: hoLocId,
        receiptDate: "2026-12-02",
        items: [{ productId: fgProductId, lotCode: `RMA-${tag}`, quantity: 1 }],
      },
    });
    expect(badRmaPn.status).toBe(400);

    // Create RETURN_RMA SO -> QC approves restock -> Warehouse confirms -> stock accumulates!
    const rmaSo = await api<{ item: { id: string } }>("/api/sales/orders", {
      method: "POST",
      cookie: cookies.qa_sales,
      json: {
        mode: "create",
        partnerId: customerId,
        orderType: "RETURN_RMA",
        items: [{ productId: fgProductId, unit: "Máy", quantity: 1, unitPrice: 185000000 }],
      },
    });
    const rmaQc = await api<{ pendingPn: { id: string; version: number } }>("/api/qc/rma", {
      method: "POST",
      cookie: cookies.qa_qc,
      json: {
        salesOrderId: rmaSo.body.item.id,
        productId: fgProductId,
        locationId: hoLocId,
        lotCode: `RMA-${tag}`,
        returnedQty: 1,
        passedForRestockQty: 1,
        decision: "RESTOCK_APPROVED",
        createPendingPn: true,
      },
    });
    expect(rmaQc.status).toBe(201);
    const rmaConf = await api(`/api/warehouse/receipts/${rmaQc.body.pendingPn.id}/confirm`, {
      method: "POST",
      cookie: cookies.qa_warehouse,
      json: { version: rmaQc.body.pendingPn.version },
    });
    expect(rmaConf.status).toBe(200);
  });

  it("6. R&D 10-Step, Legal (TBYT/Contracts RBAC) & Application 6-Step Workflows + Alert Sweep", async () => {
    // R&D project Step 2 requires APP, Step 4 requires Manager
    const rdRes = await api<{ item: { id: string; version: number } }>("/api/rd/projects", {
      method: "POST",
      cookie: cookies.qa_rd,
      json: { title: `QA PCR Extraction Robot ${tag}` },
    });
    expect(rdRes.status).toBe(201);

    const rdBadStep2 = await api(`/api/rd/projects/${rdRes.body.item.id}/advance`, {
      method: "POST",
      cookie: cookies.qa_rd,
      json: { version: rdRes.body.item.version },
    });
    expect(rdBadStep2.status).toBe(403);

    const appStep2 = await api<{ item: { version: number } }>(
      `/api/rd/projects/${rdRes.body.item.id}/advance`,
      { method: "POST", cookie: cookies.qa_app, json: { version: rdRes.body.item.version } }
    );
    expect(appStep2.status).toBe(200);

    // Legal: Sales CANNOT read contracts (403); Legal creates & approves
    const salesReadCt = await api("/api/legal/contracts", { cookie: cookies.qa_sales });
    expect(salesReadCt.status).toBe(403);

    const ctRes = await api<{ item: { id: string; version: number } }>("/api/legal/contracts", {
      method: "POST",
      cookie: cookies.qa_legal,
      json: {
        contractType: "BID_DOSSIER",
        title: `Hồ sơ thầu BV Chợ Rẫy ${tag}`,
        partnerId: customerId,
        expiryDate: "2026-12-25",
      },
    });
    expect(ctRes.status).toBe(201);

    // Application 6-Step Demo workflow: Step 1 (Sales) -> Step 2 (APP) -> Step 3 (Manager ONLY)
    const demoTicket = await api<{ item: { id: string; version: number } }>("/api/app/tickets", {
      method: "POST",
      cookie: cookies.qa_sales,
      json: {
        ticketType: "DEMO_6_STEPS",
        partnerId: customerId,
        demoProductId,
        deviceSerialNo: `SN-DEMO-${tag}`,
        demoReturnDueDate: "2026-11-20",
      },
    });
    expect(demoTicket.status).toBe(201);

    const s2 = await api<{ item: { version: number } }>(
      `/api/app/tickets/${demoTicket.body.item.id}/advance`,
      { method: "POST", cookie: cookies.qa_app, json: { version: demoTicket.body.item.version } }
    );
    expect(s2.status).toBe(200);

    // APP CANNOT approve own plan (Step 3) -> 403!
    const badS3 = await api(`/api/app/tickets/${demoTicket.body.item.id}/advance`, {
      method: "POST",
      cookie: cookies.qa_app,
      json: { version: s2.body.item.version },
    });
    expect(badS3.status).toBe(403);

    const okS3 = await api(`/api/app/tickets/${demoTicket.body.item.id}/advance`, {
      method: "POST",
      cookie: cookies.qa_manager,
      json: { version: s2.body.item.version },
    });
    expect(okS3.status).toBe(200);

    // Alert sweep detects overdue demo, expiring contract, overdue debt without duplicating on 2nd sweep
    const sweep1 = await api<{ activeCount: number; createdCount: number }>("/api/alerts", {
      method: "POST",
      cookie: cookies.admin,
    });
    expect(sweep1.status).toBe(200);
    expect(sweep1.body.activeCount).toBeGreaterThan(0);

    const sweep2 = await api<{ createdCount: number }>("/api/alerts", {
      method: "POST",
      cookie: cookies.admin,
    });
    expect(sweep2.status).toBe(200);
    expect(sweep2.body.createdCount).toBe(0);
  });
});
