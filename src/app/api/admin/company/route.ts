import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { systemSettings } from "@/db/schema";
import { requireAuth } from "@/lib/auth/rbac";
import { DEFAULT_COMPANY_PROFILE, type CompanyProfile } from "@/lib/company-profile";
import { writeAuditLog } from "@/lib/audit";

const companySchema = z.object({
  companyNameVi: z.string().trim().min(2),
  companyNameEn: z.string().trim().min(2),
  taxCode: z.string().trim().min(5),
  headOfficeAddress: z.string().trim().min(5),
  factoryAddress: z.string().trim().min(5),
  hotline: z.string().trim().min(5),
  email: z.string().trim().email(),
  website: z.string().trim().optional().default(""),
  bankAccount: z.string().trim().optional().default(""),
  bankName: z.string().trim().optional().default(""),
  legalRepresentative: z.string().trim().min(2),
  representativeTitle: z.string().trim().min(2),
});

export async function GET() {
  const auth = await requireAuth();
  if ("errorResponse" in auth) return auth.errorResponse;

  const [row] = await db
    .select()
    .from(systemSettings)
    .where(eq(systemSettings.key, "company_profile"))
    .limit(1);

  const profile: CompanyProfile = {
    ...DEFAULT_COMPANY_PROFILE,
    ...((row?.valueJson as Partial<CompanyProfile> | undefined) ?? {}),
  };

  return NextResponse.json({ profile });
}

export async function PUT(req: NextRequest) {
  const auth = await requireAuth();
  if ("errorResponse" in auth) return auth.errorResponse;

  if (!auth.user.isAdmin && !auth.user.permissions.has("admin.settings.manage")) {
    return NextResponse.json(
      { error: "Chỉ Quản trị hệ thống / BGĐ mới có quyền cập nhật thông tin Công ty." },
      { status: 403 }
    );
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Dữ liệu JSON không hợp lệ." }, { status: 400 });
  }

  const parsed = companySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Thông tin công ty không hợp lệ." },
      { status: 400 }
    );
  }

  await db
    .insert(systemSettings)
    .values({
      key: "company_profile",
      valueJson: parsed.data,
      description: "Thông tin pháp nhân & ngân hàng dùng cho toàn bộ biểu mẫu in A4",
      updatedBy: auth.user.id,
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: systemSettings.key,
      set: {
        valueJson: parsed.data,
        updatedBy: auth.user.id,
        updatedAt: new Date(),
      },
    });

  await writeAuditLog(db, {
    actorId: auth.user.id,
    action: "COMPANY_PROFILE_UPDATE",
    entityType: "SYSTEM_SETTING",
    entityId: "company_profile",
    afterJson: parsed.data,
  });

  return NextResponse.json({ profile: parsed.data });
}
