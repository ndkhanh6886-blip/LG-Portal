import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  generateStorageKey,
  resolvePrivateFilePath,
  sanitizeOriginalFileName,
  validateFileBuffer,
} from "@/lib/file-security";
import { canAccessFileAttachment, hasPermission } from "@/lib/auth/rbac";
import type { AuthenticatedUser } from "@/lib/auth/session";
import {
  DEPARTMENTS_SEED,
  LOCATIONS_SEED,
  ROLE_PERMISSION_MATRIX,
} from "@/lib/auth/permissions-catalog";
import { checkRateLimit, resetRateLimit } from "@/lib/rate-limit";
import { getVietnamPeriodYymm } from "@/lib/sequence";

function makeUser(overrides: Partial<AuthenticatedUser>): AuthenticatedUser {
  return {
    id: "00000000-0000-4000-8000-000000000001",
    username: "tester",
    email: "tester@locgiangscience.com",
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

describe("Phase 1 — File Upload Security (No Base64, Random 24-hex, Magic Bytes, Path Traversal)", () => {
  it("generates unguessable storage keys with UUID + 24 random hex chars", () => {
    const k1 = generateStorageKey("pdf");
    const k2 = generateStorageKey("pdf");
    expect(k1).not.toBe(k2);
    expect(k1).toMatch(/^[a-f0-9-]{36}_[a-f0-9]{24}\.pdf$/);
  });

  it("blocks path traversal in storage keys", () => {
    expect(() => resolvePrivateFilePath("../secret.pdf")).toThrow();
    expect(() => resolvePrivateFilePath("..\\secret.pdf")).toThrow();
    expect(() => resolvePrivateFilePath("simple.pdf")).toThrow();
  });

  it("validates PDF magic bytes and rejects forged MIME types", () => {
    const validPdf = Buffer.from([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]);
    const fakePdf = Buffer.from("<html><script>alert(1)</script></html>");
    expect(validateFileBuffer(validPdf, "application/pdf")).toEqual({ ok: true, ext: "pdf" });
    expect(validateFileBuffer(fakePdf, "application/pdf").ok).toBe(false);
    expect(validateFileBuffer(validPdf, "application/x-msdownload").ok).toBe(false);
  });

  it("sanitizes dangerous characters from original filenames", () => {
    expect(sanitizeOriginalFileName("../../hop-dong<1>.pdf")).toBe("hop-dong_1_.pdf");
  });
});

describe("Phase 1 — RBAC & ABAC Matrix (9 Departments, Concurrent Appointments, Confidential Files)", () => {
  it("includes all 9 operational departments + BOD and both HCMC & Tay Ninh locations", () => {
    const deptCodes = DEPARTMENTS_SEED.map((d) => d.code);
    expect(deptCodes).toEqual(
      expect.arrayContaining([
        "SALES",
        "PROCUREMENT",
        "WAREHOUSE",
        "ASSEMBLY",
        "RD",
        "QC",
        "ACCOUNTING",
        "LEGAL",
        "APP",
        "BOD",
      ])
    );
    const locCodes = LOCATIONS_SEED.map((l) => l.code);
    expect(locCodes).toEqual(["HO_HCMC", "FAC_TAYNINH"]);
  });

  it("enforces confirmed Loc Giang rules: only MANAGER/BOD/ADMIN approve PR & LSX, Warehouse cannot cancel/edit issued PG", () => {
    expect(ROLE_PERMISSION_MATRIX.MANAGER?.permissions).toContain("procurement.pr.approve");
    expect(ROLE_PERMISSION_MATRIX.MANAGER?.permissions).toContain("assembly.lsx.approve");
    expect(ROLE_PERMISSION_MATRIX.SALES_STAFF?.permissions).not.toContain("procurement.pr.approve");
    expect(ROLE_PERMISSION_MATRIX.ASSEMBLY_STAFF?.permissions).not.toContain("assembly.lsx.approve");
    expect(ROLE_PERMISSION_MATRIX.WAREHOUSE_KEEPER?.permissions).not.toContain("warehouse.pg.cancel");
  });

  it("blocks SALES user from downloading LEGAL_CONFIDENTIAL or FINANCE_CONFIDENTIAL files", () => {
    const salesUser = makeUser({
      permissions: new Set(ROLE_PERMISSION_MATRIX.SALES_STAFF?.permissions ?? []),
      departmentIds: new Set(["dept-sales"]),
      departmentCodes: new Set(["SALES"]),
    });

    expect(
      canAccessFileAttachment(salesUser, {
        accessScope: "LEGAL_CONFIDENTIAL",
        departmentId: "dept-legal",
        uploadedBy: "other-user",
      })
    ).toBe(false);

    expect(
      canAccessFileAttachment(salesUser, {
        accessScope: "FINANCE_CONFIDENTIAL",
        departmentId: "dept-accounting",
        uploadedBy: "other-user",
      })
    ).toBe(false);
  });

  it("allows concurrent appointment (kiêm nhiệm) union permissions", () => {
    const unionPerms = new Set([
      ...(ROLE_PERMISSION_MATRIX.SALES_STAFF?.permissions ?? []),
      ...(ROLE_PERMISSION_MATRIX.APP_ENGINEER?.permissions ?? []),
    ]);
    const dualUser = makeUser({ permissions: unionPerms });
    expect(hasPermission(dualUser, "sales.so.write")).toBe(true);
    expect(hasPermission(dualUser, "app.ticket.execute")).toBe(true);
    expect(hasPermission(dualUser, "legal.file.download")).toBe(false);
  });
});

describe("Phase 1 — Rate Limit, Vietnam Timezone & Generated SQL Migration Constraints", () => {
  it("enforces login rate limiting", () => {
    resetRateLimit("test-ip");
    for (let i = 0; i < 3; i++) {
      expect(checkRateLimit("test-ip", 3, 60_000).allowed).toBe(true);
    }
    expect(checkRateLimit("test-ip", 3, 60_000).allowed).toBe(false);
  });

  it("formats Vietnam YYMM period consistently", () => {
    const period = getVietnamPeriodYymm(new Date("2026-12-01T18:00:00Z")); // 2026-12-02 01:00 UTC+7
    expect(period).toBe("2612");
  });

  it("generated SQL migration contains hard DB constraints (CHECK >= 0, UPPER/TRIM UNIQUE, RMA QC, partial alert dedup)", () => {
    const drizzleDir = path.resolve(process.cwd(), "drizzle");
    const sqlFiles = fs.readdirSync(drizzleDir).filter((f) => f.endsWith(".sql"));
    expect(sqlFiles.length).toBeGreaterThanOrEqual(1);

    const sqlText = fs.readFileSync(path.join(drizzleDir, sqlFiles[0]!), "utf8");
    expect(sqlText).toContain("CREATE TABLE \"rma_qc_inspections\"");
    expect(sqlText).toContain("CREATE TABLE \"warehouse_stock_ledger\"");
    expect(sqlText).toContain("CREATE TABLE \"dept_material_ledger\"");
    expect(sqlText).toContain("CREATE TABLE \"document_sequences\"");
    expect(sqlText).toContain("CREATE TABLE \"audit_logs\"");
    expect(sqlText).toContain("CREATE TABLE \"legal_product_registrations\"");
    expect(sqlText).toContain("CREATE TABLE \"app_tickets\"");
    expect(sqlText).toContain("wh_stock_qty_on_hand_non_neg_chk");
    expect(sqlText).toContain("dept_mat_qty_non_neg_chk");
    expect(sqlText).toContain("UPPER(TRIM(\"sku\"))");
    expect(sqlText).toContain("alerts_active_dedup_uq");
  });
});
