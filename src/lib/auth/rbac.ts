import { NextResponse } from "next/server";
import { getCurrentUser, type AuthenticatedUser } from "./session";
import { writeAuditLog } from "@/lib/audit";
import { db } from "@/db";

export function hasPermission(user: AuthenticatedUser, permissionCode: string): boolean {
  return user.isAdmin || user.permissions.has(permissionCode);
}

export function canAccessFileAttachment(
  user: AuthenticatedUser,
  file: {
    accessScope: string;
    departmentId: string | null;
    uploadedBy: string;
  }
): boolean {
  if (user.isAdmin) return true;
  if (file.accessScope === "PUBLIC_INTERNAL") return true;
  if (file.accessScope === "LEGAL_CONFIDENTIAL") {
    return hasPermission(user, "legal.file.download");
  }
  if (file.accessScope === "FINANCE_CONFIDENTIAL") {
    return (
      hasPermission(user, "accounting.debt.read_all") ||
      hasPermission(user, "accounting.invoice.write")
    );
  }
  if (file.accessScope === "DEPT_ONLY") {
    if (file.uploadedBy === user.id) return true;
    if (file.departmentId && user.departmentIds.has(file.departmentId)) return true;
    return user.departmentCodes.has("BOD");
  }
  return false;
}

export async function requireAuth(
  permissionCode?: string,
  meta?: { entityType?: string; entityId?: string; ipAddress?: string | null }
): Promise<{ user: AuthenticatedUser } | { errorResponse: NextResponse }> {
  const user = await getCurrentUser();
  if (!user) {
    return {
      errorResponse: NextResponse.json(
        { error: "Phiên đăng nhập đã hết hạn hoặc chưa đăng nhập.", code: "UNAUTHORIZED" },
        { status: 401 }
      ),
    };
  }

  if (permissionCode && !hasPermission(user, permissionCode)) {
    await writeAuditLog(db, {
      actorId: user.id,
      action: "ACCESS_DENIED",
      entityType: meta?.entityType ?? "PERMISSION",
      entityId: meta?.entityId ?? permissionCode,
      reason: `Missing required permission: ${permissionCode}`,
      ipAddress: meta?.ipAddress ?? null,
    });
    return {
      errorResponse: NextResponse.json(
        {
          error: "Bạn không có quyền thực hiện thao tác này.",
          code: "FORBIDDEN",
          requiredPermission: permissionCode,
        },
        { status: 403 }
      ),
    };
  }

  return { user };
}
