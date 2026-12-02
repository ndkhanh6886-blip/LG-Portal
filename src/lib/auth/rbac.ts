import { NextResponse } from "next/server";
import { getCurrentUser, type AuthenticatedUser } from "./session";
import { writeAuditLog } from "@/lib/audit";
import { db } from "@/db";
import { DomainError } from "@/lib/http";

export function hasPermission(user: AuthenticatedUser, permissionCode: string): boolean {
  return user.isAdmin || user.permissions.has(permissionCode);
}

export function hasAnyPermission(user: AuthenticatedUser, permissionCodes: string[]): boolean {
  return permissionCodes.some((p) => hasPermission(user, p));
}

/**
 * Throws 403 (and writes an ACCESS_DENIED audit row) unless the user holds at least one of the
 * given permissions. Use for per-action checks inside handlers that serve several actions.
 */
export async function assertAnyPermission(
  user: AuthenticatedUser,
  permissionCodes: string[],
  message = "Bạn không có quyền thực hiện thao tác này.",
  meta?: { entityType?: string; entityId?: string }
): Promise<void> {
  if (hasAnyPermission(user, permissionCodes)) return;
  await writeAuditLog(db, {
    actorId: user.id,
    action: "ACCESS_DENIED",
    entityType: meta?.entityType ?? "PERMISSION",
    entityId: meta?.entityId ?? permissionCodes.join("|"),
    reason: `Missing any of: ${permissionCodes.join(", ")}`,
  });
  throw new DomainError(message, "FORBIDDEN", 403);
}

/** Department codes whose data the user may operate on (BOD/Admin see every department). */
export function canActForDepartment(user: AuthenticatedUser, departmentId: string): boolean {
  return user.isAdmin || user.departmentCodes.has("BOD") || user.departmentIds.has(departmentId);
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
  meta?: {
    entityType?: string;
    entityId?: string;
    ipAddress?: string | null;
    /** Only the change-password endpoint may be used while a password change is pending. */
    allowPendingPasswordChange?: boolean;
  }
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

  if (user.mustChangePassword && !meta?.allowPendingPasswordChange) {
    return {
      errorResponse: NextResponse.json(
        {
          error: "Bạn phải đổi mật khẩu tạm trước khi sử dụng hệ thống.",
          code: "PASSWORD_CHANGE_REQUIRED",
        },
        { status: 403 }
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
