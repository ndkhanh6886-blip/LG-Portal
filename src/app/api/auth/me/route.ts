import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth/session";
import { withApi } from "@/lib/http";

async function handleGET() {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ user: null }, { status: 401 });
  }
  return NextResponse.json({
    user: {
      id: user.id,
      username: user.username,
      email: user.email,
      fullName: user.fullName,
      roles: user.roles,
      permissions: Array.from(user.permissions),
      isAdmin: user.isAdmin,
      mustChangePassword: user.mustChangePassword,
    },
  });
}

export const GET = withApi(handleGET);
