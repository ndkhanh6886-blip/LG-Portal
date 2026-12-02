import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/db";
import { fileAttachments } from "@/db/schema";
import { assertAnyPermission, requireAuth } from "@/lib/auth/rbac";
import {
  deletePrivateFile,
  generateStorageKey,
  sanitizeOriginalFileName,
  savePrivateFile,
  validateFileBuffer,
} from "@/lib/file-security";
import { FILE_ENTITY_RULES, parentEntityExists, resolveDepartmentId } from "@/lib/files/entity-registry";
import { writeAuditLog } from "@/lib/audit";
import { env } from "@/lib/env";
import { DomainError, getClientIp, logEvent, parseOrThrow, withApi } from "@/lib/http";

const uploadMetaSchema = z.object({
  entityType: z.string().min(1).max(64),
  entityId: z.string().uuid("Mã chứng từ đính kèm không hợp lệ."),
});

async function handlePOST(req: NextRequest) {
  const auth = await requireAuth();
  if ("errorResponse" in auth) return auth.errorResponse;

  // Reject oversized bodies before buffering them in memory (multipart overhead allowance: 1 MB).
  const maxBytes = env.MAX_UPLOAD_SIZE_MB * 1024 * 1024;
  const declaredLength = Number(req.headers.get("content-length") ?? "0");
  if (declaredLength > maxBytes + 1024 * 1024) {
    throw new DomainError(`File vượt quá giới hạn ${env.MAX_UPLOAD_SIZE_MB}MB.`, "FILE_TOO_LARGE", 413);
  }

  let formData: FormData;
  try {
    formData = await req.formData();
  } catch {
    throw new DomainError("Dữ liệu tải lên không hợp lệ (multipart/form-data).", "INVALID_MULTIPART", 400);
  }
  const file = formData.get("file");
  if (!(file instanceof File)) {
    throw new DomainError("Thiếu tệp đính kèm.", "MISSING_FILE", 400);
  }

  const meta = parseOrThrow(uploadMetaSchema, {
    entityType: formData.get("entityType"),
    entityId: formData.get("entityId"),
  });

  const rule = FILE_ENTITY_RULES[meta.entityType];
  if (!rule) {
    throw new DomainError(`Loại chứng từ đính kèm không được hỗ trợ: ${meta.entityType}`, "UNKNOWN_ENTITY_TYPE", 400);
  }
  await assertAnyPermission(
    auth.user,
    rule.uploadPermissions,
    `Bạn không có quyền đính kèm tệp vào ${rule.label}.`,
    { entityType: meta.entityType, entityId: meta.entityId }
  );
  if (!(await parentEntityExists(rule, meta.entityId))) {
    throw new DomainError(`Không tìm thấy ${rule.label} để đính kèm tệp.`, "PARENT_NOT_FOUND", 404);
  }

  if (file.size > maxBytes) {
    throw new DomainError(`File vượt quá giới hạn ${env.MAX_UPLOAD_SIZE_MB}MB.`, "FILE_TOO_LARGE", 413);
  }
  const buffer = Buffer.from(await file.arrayBuffer());
  const validation = validateFileBuffer(buffer, file.type);
  if (!validation.ok) {
    throw new DomainError(validation.error, "INVALID_FILE", 400);
  }

  const departmentId = await resolveDepartmentId(rule.departmentCode);
  const storageKey = generateStorageKey(validation.ext);
  const originalName = sanitizeOriginalFileName(file.name);

  await savePrivateFile(storageKey, buffer);
  let record;
  try {
    record = await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(fileAttachments)
        .values({
          storageKey,
          originalName,
          mimeType: file.type,
          sizeBytes: buffer.byteLength,
          entityType: meta.entityType,
          entityId: meta.entityId,
          accessScope: rule.accessScope,
          departmentId,
          uploadedBy: auth.user.id,
        })
        .returning();
      if (!row) throw new Error("Failed to persist file metadata");
      await writeAuditLog(tx, {
        actorId: auth.user.id,
        action: "FILE_UPLOAD",
        entityType: row.entityType,
        entityId: row.entityId,
        afterJson: { fileId: row.id, originalName, accessScope: row.accessScope },
        ipAddress: getClientIp(req),
      });
      return row;
    });
  } catch (err) {
    // Never leave an orphan file on disk when the metadata could not be stored.
    await deletePrivateFile(storageKey).catch((e) =>
      logEvent("error", "files.orphan_cleanup_failed", { storageKey, message: (e as Error).message })
    );
    throw err;
  }

  return NextResponse.json({ file: record }, { status: 201 });
}

export const POST = withApi(handlePOST);
