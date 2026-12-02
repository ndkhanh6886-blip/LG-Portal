import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/db";
import { fileAttachments } from "@/db/schema";
import { requireAuth } from "@/lib/auth/rbac";
import {
  generateStorageKey,
  sanitizeOriginalFileName,
  savePrivateFile,
  validateFileBuffer,
} from "@/lib/file-security";
import { writeAuditLog } from "@/lib/audit";

const uploadMetaSchema = z.object({
  entityType: z.string().min(1).max(64),
  entityId: z.string().uuid(),
  accessScope: z
    .enum(["PUBLIC_INTERNAL", "DEPT_ONLY", "LEGAL_CONFIDENTIAL", "FINANCE_CONFIDENTIAL"])
    .default("DEPT_ONLY"),
  departmentId: z.string().uuid().optional(),
});

export async function POST(req: NextRequest) {
  const auth = await requireAuth();
  if ("errorResponse" in auth) return auth.errorResponse;

  const formData = await req.formData();
  const file = formData.get("file");
  if (!(file instanceof File)) {
    return NextResponse.json({ error: "Thiếu tệp đính kèm." }, { status: 400 });
  }

  const metaParsed = uploadMetaSchema.safeParse({
    entityType: formData.get("entityType"),
    entityId: formData.get("entityId"),
    accessScope: formData.get("accessScope") ?? "DEPT_ONLY",
    departmentId: formData.get("departmentId") || undefined,
  });

  if (!metaParsed.success) {
    return NextResponse.json(
      { error: "Metadata tệp không hợp lệ.", details: metaParsed.error.flatten() },
      { status: 400 }
    );
  }

  const buffer = Buffer.from(await file.arrayBuffer());
  const validation = validateFileBuffer(buffer, file.type);
  if (!validation.ok) {
    return NextResponse.json({ error: validation.error }, { status: 400 });
  }

  const storageKey = generateStorageKey(validation.ext);
  const originalName = sanitizeOriginalFileName(file.name);
  await savePrivateFile(storageKey, buffer);

  const [record] = await db
    .insert(fileAttachments)
    .values({
      storageKey,
      originalName,
      mimeType: file.type,
      sizeBytes: buffer.byteLength,
      entityType: metaParsed.data.entityType,
      entityId: metaParsed.data.entityId,
      accessScope: metaParsed.data.accessScope,
      departmentId: metaParsed.data.departmentId ?? null,
      uploadedBy: auth.user.id,
    })
    .returning();

  if (record) {
    await writeAuditLog(db, {
      actorId: auth.user.id,
      action: "FILE_UPLOAD",
      entityType: record.entityType,
      entityId: record.entityId,
      afterJson: { fileId: record.id, originalName, accessScope: record.accessScope },
      ipAddress: req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null,
    });
  }

  return NextResponse.json({ file: record }, { status: 201 });
}
