import { auditLogs } from "@/db/schema";
import type { DbClient, DbTransaction } from "@/db";

export interface AuditEntryInput {
  actorId: string | null;
  action: string;
  entityType: string;
  entityId: string;
  beforeJson?: unknown;
  afterJson?: unknown;
  reason?: string;
  ipAddress?: string | null;
  userAgent?: string | null;
}

/**
 * Append-only audit writer. Never expose update or delete operations on audit_logs.
 */
export async function writeAuditLog(
  executor: DbClient | DbTransaction,
  entry: AuditEntryInput
): Promise<void> {
  await executor.insert(auditLogs).values({
    actorId: entry.actorId,
    action: entry.action,
    entityType: entry.entityType,
    entityId: entry.entityId,
    beforeJson: entry.beforeJson ?? null,
    afterJson: entry.afterJson ?? null,
    reason: entry.reason ?? null,
    ipAddress: entry.ipAddress ?? null,
    userAgent: entry.userAgent ?? null,
  });
}
