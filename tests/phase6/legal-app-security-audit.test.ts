import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { afterAll, describe, it, expect } from "vitest";
import { pool } from "@/db";
import { runAlertEvaluationSweep } from "@/lib/alerts/alert-engine";

function listFilesRecursive(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...listFilesRecursive(full));
    } else if (/\.(ts|tsx)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

describe("Phase 6 — Final Security, Anti-Vibe-Coding & Engineering Rules Audit", () => {
  const srcDir = path.resolve(process.cwd(), "src");
  const allSrcFiles = listFilesRecursive(srcDir);

  afterAll(async () => {
    await pool.end();
  });

  it("has ZERO runtime ALTER TABLE, ZERO GREATEST(0 stock masking, and ZERO dual-storage app_storage", () => {
    for (const f of allSrcFiles) {
      const raw = fs.readFileSync(f, "utf8");
      const codeOnly = raw.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
      expect(codeOnly, `Runtime ALTER TABLE found in ${f}`).not.toMatch(/ALTER\s+TABLE/i);
      expect(codeOnly, `GREATEST(0 stock masking found in ${f}`).not.toMatch(/GREATEST\s*\(\s*0/i);
      expect(codeOnly, `Dual-storage app_storage found in ${f}`).not.toMatch(/\bapp_storage\b/i);
    }
  });

  it("has ZERO silent write failure .catch(() => {}) in UI components", () => {
    const compFiles = listFilesRecursive(path.join(srcDir, "components"));
    for (const f of compFiles) {
      const text = fs.readFileSync(f, "utf8");
      expect(text, `Silent .catch(() => {}) found in ${f}`).not.toMatch(/\.catch\(\s*\(\)\s*=>\s*\{\s*\}\s*\)/);
    }
  });

  it("enforces Server-side requireAuth() on 100% of business API routes", () => {
    const apiFiles = listFilesRecursive(path.join(srcDir, "app", "api"));
    const publicAuthRoutes = new Set(["login", "logout", "me"]);
    for (const f of apiFiles) {
      const norm = f.replace(/\\/g, "/");
      const isPublicAuth = Array.from(publicAuthRoutes).some((r) =>
        norm.endsWith(`/api/auth/${r}/route.ts`)
      );
      if (isPublicAuth) continue;
      const text = fs.readFileSync(f, "utf8");
      expect(text, `Missing requireAuth() in ${norm}`).toContain("requireAuth(");
    }
  });

  it("executes full Alert Engine evaluation sweep cleanly against live PostgreSQL", async () => {
    const res = await runAlertEvaluationSweep();
    expect(res.evaluatedAt).toBeTruthy();
    expect(res.activeCount).toBeGreaterThanOrEqual(0);
  });
});
