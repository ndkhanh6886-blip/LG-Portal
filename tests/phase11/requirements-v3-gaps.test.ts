import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  allocateShortage,
  bookQty,
  daysToMonthEnd,
  effectiveUsage,
  evaluateCount,
  isValidPeriod,
  periodBounds,
  previousPeriod,
} from "@/lib/warehouse/stocktake";
import {
  DEFAULT_ALERT_THRESHOLDS,
  addDays,
  monthWindow,
  normalizeAlertThresholds,
} from "@/lib/alerts/thresholds";
import { SWEEP_ALERT_CODES } from "@/lib/alerts/alert-engine";
import { alertDepartmentScope, visibleAlertEntityTypes } from "@/lib/alerts/visibility";
import { parseDateRange } from "@/lib/report";
import { DomainError } from "@/lib/http";
import type { AuthenticatedUser } from "@/lib/auth/session";

function makeUser(overrides: Partial<AuthenticatedUser>): AuthenticatedUser {
  return {
    id: "00000000-0000-4000-8000-000000000001",
    username: "tester",
    email: "tester@example.test",
    fullName: "Test User",
    roles: [],
    permissions: new Set<string>(),
    departmentIds: new Set<string>(),
    departmentCodes: new Set<string>(),
    isAdmin: false,
    mustChangePassword: false,
    ...overrides,
  };
}

describe("V3 mục 3 — Kiểm kê tháng NVL tại bộ phận", () => {
  it("tồn sổ = đầu kỳ + nhận − sử dụng − hoàn trả (ví dụ minh họa trong yêu cầu)", () => {
    // RD: nhận 50, dùng 15 → còn 35 phải hoàn trả; QC: nhận 10, dùng 2 → còn 8.
    expect(bookQty({ opening: 0, received: 50, used: 15, returned: 0, adjusted: 0 })).toBe(35);
    expect(bookQty({ opening: 0, received: 10, used: 2, returned: 8, adjusted: 0 })).toBe(0);
    expect(bookQty({ opening: 5, received: 0, used: 1, returned: 0, adjusted: -1 })).toBe(3);
  });

  it("chênh lệch bắt buộc giải trình; khớp sổ → hoàn tất", () => {
    const ok = evaluateCount([{ itemId: "a", bookQty: 35, actualQty: 35 }]);
    expect(ok.status).toBe("COMPLETED");
    expect(ok.missingExplanation).toHaveLength(0);

    const bad = evaluateCount([
      { itemId: "a", bookQty: 35, actualQty: 33 },
      { itemId: "b", bookQty: 8, actualQty: 9, explanation: "Đếm sót lần trước" },
    ]);
    expect(bad.status).toBe("DISCREPANCY");
    expect(bad.missingExplanation).toEqual(["a"]);
    expect(bad.lines.find((l) => l.itemId === "a")?.varianceQty).toBe(-2);
  });

  it("ghi giảm chênh lệch phân bổ qua các lot, không để lot âm", () => {
    const plan = allocateShortage(
      [
        { lotCodeNorm: "L1", qtyOnHand: 1 },
        { lotCodeNorm: "L2", qtyOnHand: 4 },
      ],
      3
    );
    expect(plan).toEqual([{ lotCodeNorm: "L2", qty: 3 }]);
    expect(allocateShortage([{ lotCodeNorm: "", qtyOnHand: 1 }], 2)).toBeNull();
  });

  it("điều chỉnh ghi nhận sử dụng giữ lịch sử: số đang ghi nhận = gốc trừ các lần điều chỉnh", () => {
    // Ghi nhận dùng 10 (delta −10), sau đó điều chỉnh trả lại 3 (delta +3) → đang ghi nhận 7.
    expect(effectiveUsage(-10, [3])).toBe(7);
    expect(effectiveUsage(-10, [3, -1])).toBe(8);
  });

  it("kỳ YYYYMM, kỳ trước và mốc thời gian theo giờ Việt Nam", () => {
    expect(isValidPeriod("202612")).toBe(true);
    expect(isValidPeriod("202613")).toBe(false);
    expect(previousPeriod("202601")).toBe("202512");
    const { start, end } = periodBounds("202612");
    expect(start.toISOString()).toBe("2026-11-30T17:00:00.000Z");
    expect(end.toISOString()).toBe("2026-12-31T17:00:00.000Z");
    expect(daysToMonthEnd("2026-02-26")).toBe(2);
  });
});

describe("V3 mục 6 & 8 — Cảnh báo tự động", () => {
  it("bao phủ đủ CB01–CB21 (trừ CB15 là nguyên tắc chung) và cảnh báo Kế toán", () => {
    for (let i = 1; i <= 21; i++) {
      const code = `CB${String(i).padStart(2, "0")}`;
      if (code === "CB15") continue;
      expect(SWEEP_ALERT_CODES, code).toContain(code);
    }
    for (const c of ["ACC_OVERDUE_AR", "ACC_OVERDUE_AP", "ACC_DUE_SOON_AR", "ACC_DUE_SOON_AP", "ACC_MISSING_DUE_DATE"]) {
      expect(SWEEP_ALERT_CODES).toContain(c);
    }
  });

  it("CB15: alert engine không ghi vào bảng tồn kho", () => {
    const src = fs.readFileSync(path.join(process.cwd(), "src/lib/alerts/alert-engine.ts"), "utf8");
    expect(src).not.toMatch(/update\((warehouseStockBalances|deptMaterialBalances)\)/);
    expect(src).not.toMatch(/(UPDATE|INSERT INTO)\s+(warehouse_stock_balances|dept_material_balances)/i);
    expect(src).not.toMatch(/postWarehouseMovement|postDeptMaterialMovement/);
  });

  it("ngày 25 hằng tháng là mặc định; ngưỡng cấu hình được, giá trị sai quay về mặc định", () => {
    expect(DEFAULT_ALERT_THRESHOLDS.monthlyInventoryAlertDay).toBe(25);
    const t = normalizeAlertThresholds({ monthlyInventoryAlertDay: 20, escalateAfterDays: "abc", extra: 1 });
    expect(t.monthlyInventoryAlertDay).toBe(20);
    expect(t.escalateAfterDays).toBe(DEFAULT_ALERT_THRESHOLDS.escalateAfterDays);
  });

  it("cửa sổ cuối tháng: CB08 từ ngày 25, CB09 khi còn ≤ 2 ngày", () => {
    const t = DEFAULT_ALERT_THRESHOLDS;
    expect(monthWindow("2026-12-10", t)).toEqual({ stocktakeDue: false, stocktakeUrgent: false, returnDue: false });
    expect(monthWindow("2026-12-25", t)).toEqual({ stocktakeDue: true, stocktakeUrgent: false, returnDue: true });
    expect(monthWindow("2026-12-30", t).stocktakeUrgent).toBe(true);
    // Tháng 2: còn 5 ngày (23/02) đã nhắc kiểm kê dù chưa tới ngày 25.
    expect(monthWindow("2026-02-23", t).stocktakeDue).toBe(true);
    expect(addDays("2026-12-30", 3)).toBe("2027-01-02");
  });

  it("người nhận: cảnh báo theo phòng chỉ hiện cho phòng đó, Kho / BGĐ / Admin thấy tất cả", () => {
    const rdDept = "33333333-3333-4333-8333-333333333333";
    const rd = makeUser({
      permissions: new Set(["warehouse.dept_nvl.manage", "procurement.pr.write"]),
      departmentIds: new Set([rdDept]),
    });
    expect(alertDepartmentScope(rd)).toEqual([rdDept]);
    expect(visibleAlertEntityTypes(rd)).toEqual(
      expect.arrayContaining(["DEPARTMENT", "DEPT_STOCKTAKE", "DEPT_RETURN_REQUEST", "PURCHASE_REQUEST"])
    );
    expect(alertDepartmentScope(makeUser({ permissions: new Set(["warehouse.stock.read"]) }))).toBeNull();
    expect(alertDepartmentScope(makeUser({ departmentCodes: new Set(["BOD"]) }))).toBeNull();
  });
});

describe("V3 mục 2 — Lọc theo thời gian & xuất Excel", () => {
  it("lọc ngày theo lịch Việt Nam, đảo khi nhập ngược, chặn ngày sai", () => {
    const r = parseDateRange(new URLSearchParams("fromDate=2026-12-01&toDate=2026-12-31"));
    expect(r.from?.toISOString()).toBe("2026-11-30T17:00:00.000Z");
    expect(r.to?.toISOString()).toBe("2026-12-31T16:59:59.999Z");
    const swapped = parseDateRange(new URLSearchParams("fromDate=2026-12-31&toDate=2026-12-01"));
    expect(swapped.fromDate).toBe("2026-12-01");
    expect(() => parseDateRange(new URLSearchParams("fromDate=2026-02-31"))).toThrow(DomainError);
  });

  it("các phân hệ Kho, Lắp ráp, RD, QC đều có xuất Excel và lọc thời gian", () => {
    const routes = [
      "src/app/api/warehouse/receipts/route.ts",
      "src/app/api/warehouse/slips/route.ts",
      "src/app/api/warehouse/dept-materials/route.ts",
      "src/app/api/warehouse/stocktakes/route.ts",
      "src/app/api/production/orders/route.ts",
      "src/app/api/qc/inspections/route.ts",
      "src/app/api/rd/projects/route.ts",
    ];
    for (const r of routes) {
      const src = fs.readFileSync(path.join(process.cwd(), r), "utf8");
      expect(src, r).toContain("xlsxResponse(");
      if (!r.endsWith("stocktakes/route.ts")) expect(src, r).toContain("parseDateRange(");
    }
  });

  it("CB20: Kho bị chặn xác nhận PN thiếu Lot/Serial bắt buộc", () => {
    const src = fs.readFileSync(path.join(process.cwd(), "src/app/api/warehouse/receipts/[id]/confirm/route.ts"), "utf8");
    expect(src).toContain("CB20_MISSING_LOT_SERIAL");
  });
});
