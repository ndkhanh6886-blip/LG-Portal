import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth/session";
import { AppShell } from "@/components/layout/AppShell";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const user = await getCurrentUser();
  if (!user) {
    redirect("/login");
  }

  return (
    <AppShell
      user={{
        id: user.id,
        username: user.username,
        fullName: user.fullName,
        isAdmin: user.isAdmin,
        mustChangePassword: user.mustChangePassword,
        primaryDepartmentCode:
          (user.roles.find((r) => r.isPrimary) ?? user.roles[0])?.departmentCode ?? null,
        permissions: Array.from(user.permissions),
        roles: user.roles.map((r) => ({
          roleName: r.roleName,
          departmentName: r.departmentName,
        })),
      }}
    />
  );
}
