import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { fileAttachments } from "@/db/schema";

export interface AttachedFileItem {
  id: string;
  entityId: string;
  originalName: string;
  sizeBytes: number;
}

export async function getFilesByEntityIds(
  entityType: string,
  entityIds: string[]
): Promise<Map<string, AttachedFileItem[]>> {
  const map = new Map<string, AttachedFileItem[]>();
  if (entityIds.length === 0) return map;

  const rows = await db
    .select({
      id: fileAttachments.id,
      entityId: fileAttachments.entityId,
      originalName: fileAttachments.originalName,
      sizeBytes: fileAttachments.sizeBytes,
    })
    .from(fileAttachments)
    .where(and(eq(fileAttachments.entityType, entityType), inArray(fileAttachments.entityId, entityIds)));

  for (const r of rows) {
    const arr = map.get(r.entityId) ?? [];
    arr.push(r);
    map.set(r.entityId, arr);
  }
  return map;
}
