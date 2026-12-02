import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { fileAttachments } from "@/db/schema";
import { canAccessFileAttachment, requireAuth } from "@/lib/auth/rbac";
import { readPrivateFile } from "@/lib/file-security";
import { writeAuditLog } from "@/lib/audit";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth();
  if ("errorResponse" in auth) return auth.errorResponse;

  const { id } = await context.params;
  const [file] = await db
    .select()
    .from(fileAttachments)
    .where(eq(fileAttachments.id, id))
    .limit(1);

  if (!file) {
    return NextResponse.json({ error: "Không tìm thấy tệp." }, { status: 404 });
  }

  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null;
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

  const bytes = await readPrivateFile(file.storageKey);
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
