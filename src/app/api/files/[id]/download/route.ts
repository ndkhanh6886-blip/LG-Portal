import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { fileAttachments } from "@/db/schema";
import { canAccessFileAttachment, requireAuth } from "@/lib/auth/rbac";
import { readPrivateFile } from "@/lib/file-security";
import { writeAuditLog } from "@/lib/audit";
import { DomainError, assertUuidParam, getClientIp, logEvent, withApi } from "@/lib/http";

async function handleGET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth();
  if ("errorResponse" in auth) return auth.errorResponse;

  const id = assertUuidParam((await context.params).id, "tệp");
  const [file] = await db
    .select()
    .from(fileAttachments)
    .where(eq(fileAttachments.id, id))
    .limit(1);

  if (!file) {
    return NextResponse.json({ error: "Không tìm thấy tệp." }, { status: 404 });
  }

  const ip = getClientIp(req);
  if (!canAccessFileAttachment(auth.user, file)) {
    await writeAuditLog(db, {
      actorId: auth.user.id,
      action: "FILE_DOWNLOAD_DENIED",
      entityType: "FILE_ATTACHMENT",
      entityId: file.id,
      reason: `Scope=${file.accessScope}`,
      ipAddress: ip,
    });
    return NextResponse.json(
      { error: "Bạn không có quyền tải tệp bảo mật này." },
      { status: 403 }
    );
  }

  let bytes: Buffer;
  try {
    bytes = await readPrivateFile(file.storageKey);
  } catch (err) {
    logEvent("error", "files.missing_on_disk", {
      fileId: file.id,
      storageKey: file.storageKey,
      message: (err as Error).message,
    });
    throw new DomainError(
      "Tệp đã bị mất trên kho lưu trữ. Vui lòng báo quản trị viên khôi phục từ bản sao lưu.",
      "FILE_MISSING",
      410
    );
  }
  await writeAuditLog(db, {
    actorId: auth.user.id,
    action: "FILE_DOWNLOAD",
    entityType: "FILE_ATTACHMENT",
    entityId: file.id,
    ipAddress: ip,
  });

  return new NextResponse(new Uint8Array(bytes), {
    status: 200,
    headers: {
      "Content-Type": file.mimeType,
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(file.originalName)}`,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
    },
  });
}

export const GET = withApi(handleGET);
