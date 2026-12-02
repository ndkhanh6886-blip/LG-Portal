import { describe, it, expect, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import type { AuthenticatedUser } from "@/lib/auth/session";
import { validatePasswordPolicy } from "@/lib/auth/session";
import { canActForDepartment } from "@/lib/auth/rbac";
import { LSX_MACHINE, PO_MACHINE, PR_MACHINE, SO_APPROVAL_MACHINE, resolveTransition } from "@/lib/workflow";
import { DomainError, errorToResponse, escapeLike, getClientIp, isUuid, parsePagination, pgErrorCode } from "@/lib/http";
import { validateFileBuffer } from "@/lib/file-security";
import { checkRateLimit, rateLimitKeyCount } from "@/lib/rate-limit";
import { aggregatePgLines } from "@/lib/warehouse/pg.service";
import { canTriggerAlertSweep, visibleAlertEntityTypes } from "@/lib/alerts/visibility";
import { debtScopeCondition } from "@/lib/accounting/scope";
import { proxy } from "@/proxy";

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

function expectDomainError(fn: () => unknown, status: number, code?: string) {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(DomainError);
    expect((err as DomainError).statusCode).toBe(status);
    if (code) expect((err as DomainError).code).toBe(code);
    return;
  }
  throw new Error("expected DomainError");
}

describe("Audit — Workflow state machines", () => {
  it("PO: approve only from DRAFT, cancel never from COMPLETED / CANCELED", () => {
    expect(resolveTransition(PO_MACHINE, "approve", "DRAFT", "PO").to).toBe("APPROVED");
    expectDomainError(() => resolveTransition(PO_MACHINE, "approve", "ORDERED", "PO"), 409, "INVALID_STATE_TRANSITION");
    expectDomainError(() => resolveTransition(PO_MACHINE, "cancel", "COMPLETED", "PO"), 409);
    expectDomainError(() => resolveTransition(PO_MACHINE, "cancel", "CANCELED", "PO"), 409);
    expect(resolveTransition(PO_MACHINE, "mark_ordered", "APPROVED", "PO").to).toBe("ORDERED");
  });

  it("PR: submit -> approve/reject only from SUBMITTED; approval needs procurement.pr.approve", () => {
    expect(resolveTransition(PR_MACHINE, "submit", "REJECTED", "PR").to).toBe("SUBMITTED");
    expectDomainError(() => resolveTransition(PR_MACHINE, "approve", "DRAFT", "PR"), 409);
    expect(PR_MACHINE.approve.permissions).toEqual(["procurement.pr.approve"]);
    expectDomainError(() => resolveTransition(PR_MACHINE, "cancel", "COMPLETED", "PR"), 409);
  });

  it("SO approval only from PENDING; LSX stages cannot be skipped", () => {
    expectDomainError(() => resolveTransition(SO_APPROVAL_MACHINE, "approve", "APPROVED", "SO"), 409);
    expectDomainError(() => resolveTransition(LSX_MACHINE, "mark_assembled", "MECHANICAL", "LSX"), 409);
    expectDomainError(() => resolveTransition(LSX_MACHINE, "cancel", "IN_QC", "LSX"), 409);
    expect(resolveTransition(LSX_MACHINE, "handover_qc", "ASSEMBLED", "LSX").to).toBe("IN_QC");
  });
});

describe("Audit — Auth & HTTP helpers", () => {
  it("password policy: length, letters + digits, not containing username", () => {
    expect(validatePasswordPolicy("short1", "an")).not.toBeNull();
    expect(validatePasswordPolicy("onlylettersxx", "an")).not.toBeNull();
    expect(validatePasswordPolicy("1234567890123", "an")).not.toBeNull();
    expect(validatePasswordPolicy("nguyenvana2026", "nguyenvana")).not.toBeNull();
    expect(validatePasswordPolicy("LocGiang2026xyz", "tester")).toBeNull();
  });

  it("maps wrapped pg errors (DrizzleQueryError.cause) to 409 instead of 500", async () => {
    const wrapped = Object.assign(new Error("Failed query"), { cause: { code: "23505" } });
    expect(pgErrorCode(wrapped)).toBe("23505");
    expect(errorToResponse(wrapped, "rid").status).toBe(409);
    const check = Object.assign(new Error("Failed query"), { cause: { code: "23514" } });
    expect(errorToResponse(check, "rid").status).toBe(409);
    const unknown = errorToResponse(new Error("boom"), "rid-1");
    expect(unknown.status).toBe(500);
    const body = (await unknown.json()) as { error: string; requestId?: string };
    expect(body.error).not.toContain("boom");
  });

  it("escapes LIKE wildcards and validates UUID / pagination", () => {
    expect(escapeLike("50%_off\\")).toBe("50\\%\\_off\\\\");
    expect(isUuid("not-a-uuid")).toBe(false);
    const { page, pageSize } = parsePagination(new URLSearchParams("page=-3&pageSize=99999"), { maxSize: 100 });
    expect(page).toBe(1);
    expect(pageSize).toBe(100);
  });

  it("client IP ignores spoofed left-most X-Forwarded-For entries", () => {
    const req = new Request("http://x", { headers: { "x-forwarded-for": "6.6.6.6, 10.0.0.7" } });
    expect(getClientIp(req)).toBe("10.0.0.7");
    expect(getClientIp(new Request("http://x"))).toBe("direct");
  });

  it("rate limiter bounds memory by sweeping expired keys", () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-12-02T00:00:00Z"));
      for (let i = 0; i < 50; i++) checkRateLimit(`audit-test-${i}`, 1, 1_000);
      const before = rateLimitKeyCount();
      vi.setSystemTime(new Date("2026-12-02T00:05:00Z"));
      checkRateLimit("audit-test-trigger", 1, 60_000);
      expect(rateLimitKeyCount()).toBeLessThan(before);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("Audit — File upload validation", () => {
  it("rejects XML with DTD / ENTITY (XXE) and non-XML text", () => {
    const xxe = Buffer.from('<?xml version="1.0"?><!DOCTYPE x [<!ENTITY e SYSTEM "file:///etc/passwd">]><x>&e;</x>');
    expect(validateFileBuffer(xxe, "application/xml").ok).toBe(false);
    expect(validateFileBuffer(Buffer.from("hello"), "application/xml").ok).toBe(false);
    expect(validateFileBuffer(Buffer.from("<invoice><total>1</total></invoice>"), "application/xml").ok).toBe(true);
  });

  it("checks WebP RIFF....WEBP signature at offset 8", () => {
    const fake = Buffer.from("RIFF\x00\x00\x00\x00JUNKdata", "binary");
    expect(validateFileBuffer(fake, "image/webp").ok).toBe(false);
    const real = Buffer.from("RIFF\x00\x00\x00\x00WEBPVP8 ", "binary");
    expect(validateFileBuffer(real, "image/webp").ok).toBe(true);
  });
});

describe("Audit — Warehouse PG line aggregation", () => {
  it("merges duplicate product+lot lines so per-line checks cannot be bypassed", () => {
    const pid = "11111111-1111-4111-8111-111111111111";
    const out = aggregatePgLines([
      { productId: pid, lotCode: "lot-a", quantity: 2 },
      { productId: pid, lotCode: " LOT-A ", quantity: 3 },
      { productId: pid, lotCode: "LOT-B", quantity: 1 },
    ]);
    expect(out).toHaveLength(2);
    expect(out.find((l) => l.lotCodeNorm === "LOT-A")?.quantity).toBe(5);
  });
});

describe("Audit — Data scoping", () => {
  it("department ABAC: only members (or admin / BOD) act for a department", () => {
    const deptId = "22222222-2222-4222-8222-222222222222";
    expect(canActForDepartment(makeUser({}), deptId)).toBe(false);
    expect(canActForDepartment(makeUser({ departmentIds: new Set([deptId]) }), deptId)).toBe(true);
    expect(canActForDepartment(makeUser({ isAdmin: true }), deptId)).toBe(true);
  });

  it("alerts are filtered by entity permission; only admin / BOD may sweep", () => {
    const wh = makeUser({ permissions: new Set(["warehouse.stock.read"]) });
    const types = visibleAlertEntityTypes(wh);
    expect(types).toContain("PRODUCT");
    expect(types).not.toContain("DEBT_LEDGER");
    expect(canTriggerAlertSweep(wh)).toBe(false);
    expect(canTriggerAlertSweep(makeUser({ departmentCodes: new Set(["BOD"]) }))).toBe(true);
  });

  it("debt scope: users outside Sales / Procurement / Accounting see nothing", () => {
    expect(debtScopeCondition(makeUser({ isAdmin: true }))).toBeUndefined();
    expect(debtScopeCondition(makeUser({ departmentCodes: new Set(["QC"]) }))).toBeDefined();
  });
});

describe("Audit — Proxy (CSRF origin check & CSP nonce)", () => {
  it("rejects cross-site state-changing API calls, allows same-origin and non-browser clients", () => {
    const evil = new NextRequest("http://erp.local/api/sales/orders", {
      method: "POST",
      headers: { host: "erp.local", origin: "https://evil.example" },
    });
    expect(proxy(evil).status).toBe(403);
    const same = new NextRequest("http://erp.local/api/sales/orders", {
      method: "POST",
      headers: { host: "erp.local", origin: "http://erp.local" },
    });
    expect(proxy(same).status).toBe(200);
    const cli = new NextRequest("http://erp.local/api/sales/orders", { method: "POST", headers: { host: "erp.local" } });
    expect(proxy(cli).status).toBe(200);
  });

  it("pages get a per-request nonce CSP without script 'unsafe-inline'", () => {
    const res = proxy(new NextRequest("http://erp.local/", { headers: { host: "erp.local" } }));
    const csp = res.headers.get("content-security-policy") ?? "";
    expect(csp).toMatch(/script-src 'self' 'nonce-[A-Za-z0-9+/=]+' 'strict-dynamic'/);
    expect(csp).not.toMatch(/script-src[^;]*'unsafe-inline'/);
  });
});

describe("Audit — Source guards (no regressions of fixed defects)", () => {
  const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), "utf8");

  it("no GREATEST(0, ...) masking and no swallowed promise errors in API routes", () => {
    const files = fs
      .readdirSync(path.join(process.cwd(), "src/app/api"), { recursive: true })
      .map(String)
      .filter((f) => f.endsWith(".ts"));
    for (const f of files) {
      const src = read(path.join("src/app/api", f));
      expect(src, f).not.toMatch(/GREATEST\(\s*0/);
      expect(src, f).not.toMatch(/\.catch\(\(\)\s*=>\s*\{\s*\}\)/);
    }
  });

  it("LSX DHR serial rule is always enforced (no client-controlled enforceDhr bypass)", () => {
    const src = read("src/app/api/production/orders/[id]/route.ts");
    expect(src).not.toMatch(/&&\s*enforceDhr/);
    expect(src).toContain("DHR_SERIAL_REQUIRED");
  });

  it("payment confirm locks the debt ledger and blocks overpayment with a 409", () => {
    const src = read("src/app/api/accounting/payments/[id]/confirm/route.ts");
    expect(src).toMatch(/FROM debt_ledgers WHERE id = .* FOR UPDATE/);
    expect(src).toContain("OVERPAYMENT_EXCEEDS_BALANCE");
  });
});
