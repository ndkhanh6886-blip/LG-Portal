import "dotenv/config";
import crypto from "node:crypto";
import { afterAll, describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { computeDebtState } from "@/lib/accounting/debt-calc";
import { db, pool } from "@/db";
import { alerts } from "@/db/schema";

describe("Phase 5 — Independent Payment/Overdue States, Aging & Alert Deduplication", () => {
  const dedupKey = `TEST_DEDUP:${crypto.randomBytes(4).toString("hex")}`;

  afterAll(async () => {
    await db.delete(alerts).where(eq(alerts.dedupKey, dedupKey));
    await pool.end();
  });

  it("keeps paymentStatus=PARTIAL and overdueStatus=OVERDUE independent when 70% paid and 30% past due", () => {
    const res = computeDebtState({
      totalObligation: 100_000_000,
      paidAmount: 70_000_000,
      dueDate: "2026-11-15",
      todayStr: "2026-12-02",
    });
    expect(res.paymentStatus).toBe("PARTIAL");
    expect(res.overdueStatus).toBe("OVERDUE");
    expect(res.remainingAmount).toBe(30_000_000);
    expect(res.overdueAmount).toBe(30_000_000);
    expect(res.overdueDays).toBe(17);
    expect(res.agingBucket).toBe("1_30");
  });

  it("clears overdue when remaining reaches 0 (PAID)", () => {
    const res = computeDebtState({
      totalObligation: 50_000_000,
      paidAmount: 50_000_000,
      dueDate: "2026-10-01",
      todayStr: "2026-12-02",
    });
    expect(res.paymentStatus).toBe("PAID");
    expect(res.overdueStatus).toBe("NOT_DUE");
    expect(res.remainingAmount).toBe(0);
    expect(res.overdueDays).toBe(0);
  });

  it("detects DUE_SOON and DUE_TODAY accurately", () => {
    const soon = computeDebtState({
      totalObligation: 10_000_000,
      paidAmount: 0,
      dueDate: "2026-12-07",
      todayStr: "2026-12-02",
      dueSoonDays: 7,
    });
    expect(soon.overdueStatus).toBe("DUE_SOON");

    const today = computeDebtState({
      totalObligation: 10_000_000,
      paidAmount: 0,
      dueDate: "2026-12-02",
      todayStr: "2026-12-02",
    });
    expect(today.overdueStatus).toBe("DUE_TODAY");
  });

  it("prevents duplicate ACTIVE alerts via PostgreSQL partial unique index alerts_active_dedup_uq", async () => {
    const entityId = crypto.randomUUID();
    const first = await db
      .insert(alerts)
      .values({
        alertCode: "CB01",
        dedupKey,
        severity: "WARNING",
        title: "Test Alert",
        message: "First",
        entityType: "PRODUCT",
        entityId,
        status: "ACTIVE",
      })
      .onConflictDoNothing()
      .returning();
    expect(first.length).toBe(1);

    const dup = await db
      .insert(alerts)
      .values({
        alertCode: "CB01",
        dedupKey,
        severity: "WARNING",
        title: "Test Alert",
        message: "Duplicate should be ignored",
        entityType: "PRODUCT",
        entityId,
        status: "ACTIVE",
      })
      .onConflictDoNothing()
      .returning();
    expect(dup.length).toBe(0);
  });
});
