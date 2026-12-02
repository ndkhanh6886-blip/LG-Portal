import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { and, desc, eq, ilike, or, sql } from "drizzle-orm";
import { db } from "@/db";
import { partners } from "@/db/schema";
import { requireAuth } from "@/lib/auth/rbac";
import { normalizeCode, removeVietnameseTones } from "@/lib/text";
import { writeAuditLog } from "@/lib/audit";

const createPartnerSchema = z.object({
  code: z.string().trim().min(1, "Mã đối tác là bắt buộc.").max(48),
  partnerType: z.enum(["CUSTOMER", "SUPPLIER", "BOTH"]),
  name: z.string().trim().min(1, "Tên đối tác là bắt buộc."),
  taxCode: z.string().trim().max(32).optional().nullable(),
  address: z.string().trim().optional().nullable(),
  contactName: z.string().trim().optional().nullable(),
  contactPhone: z.string().trim().max(32).optional().nullable(),
  contactEmail: z.string().trim().max(255).optional().nullable(),
  paymentTermDays: z.coerce.number().int().min(0).max(365).default(30),
});

export async function GET(req: NextRequest) {
  const auth = await requireAuth("catalog.partner.read");
  if ("errorResponse" in auth) return auth.errorResponse;

  const { searchParams } = new URL(req.url);
  const q = (searchParams.get("q") ?? "").trim();
  const partnerType = (searchParams.get("partnerType") ?? "").trim();
  const page = Math.max(1, Number(searchParams.get("page") ?? 1));
  const pageSize = Math.min(100, Math.max(1, Number(searchParams.get("pageSize") ?? 30)));

  const conditions = [eq(partners.isActive, true)];
  if (partnerType === "CUSTOMER") {
    conditions.push(or(eq(partners.partnerType, "CUSTOMER"), eq(partners.partnerType, "BOTH"))!);
  } else if (partnerType === "SUPPLIER") {
    conditions.push(or(eq(partners.partnerType, "SUPPLIER"), eq(partners.partnerType, "BOTH"))!);
  }
  if (q) {
    const qNorm = removeVietnameseTones(q);
    conditions.push(
      or(
        ilike(partners.code, `%${q}%`),
        ilike(partners.name, `%${q}%`),
        ilike(partners.nameUnaccent, `%${qNorm}%`),
        ilike(partners.taxCode, `%${q}%`)
      )!
    );
  }

  const whereClause = and(...conditions);
  const [countRes] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(partners)
    .where(whereClause);

  const items = await db
    .select()
    .from(partners)
    .where(whereClause)
    .orderBy(desc(partners.createdAt))
    .limit(pageSize)
    .offset((page - 1) * pageSize);

  return NextResponse.json({
    items,
    pagination: {
      page,
      pageSize,
      total: countRes?.total ?? 0,
      totalPages: Math.max(1, Math.ceil((countRes?.total ?? 0) / pageSize)),
    },
  });
}

export async function POST(req: NextRequest) {
  const auth = await requireAuth("catalog.partner.write");
  if ("errorResponse" in auth) return auth.errorResponse;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Dữ liệu JSON không hợp lệ." }, { status: 400 });
  }

  const parsed = createPartnerSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Dữ liệu đối tác không hợp lệ." },
      { status: 400 }
    );
  }

  const codeNorm = normalizeCode(parsed.data.code);
  try {
    const [created] = await db
      .insert(partners)
      .values({
        code: codeNorm,
        partnerType: parsed.data.partnerType,
        name: parsed.data.name,
        nameUnaccent: removeVietnameseTones(parsed.data.name),
        taxCode: parsed.data.taxCode ?? null,
        address: parsed.data.address ?? null,
        contactName: parsed.data.contactName ?? null,
        contactPhone: parsed.data.contactPhone ?? null,
        contactEmail: parsed.data.contactEmail ?? null,
        paymentTermDays: parsed.data.paymentTermDays,
        assignedSalesId: parsed.data.partnerType !== "SUPPLIER" ? auth.user.id : null,
        createdBy: auth.user.id,
        updatedBy: auth.user.id,
      })
      .returning();

    if (created) {
      await writeAuditLog(db, {
        actorId: auth.user.id,
        action: "PARTNER_CREATE",
        entityType: "PARTNER",
        entityId: created.id,
        afterJson: created,
      });
    }
    return NextResponse.json({ item: created }, { status: 201 });
  } catch (err: unknown) {
    if ((err as { code?: string })?.code === "23505") {
      return NextResponse.json(
        { error: `Mã đối tác "${codeNorm}" đã tồn tại.`, code: "DUPLICATE_PARTNER_CODE" },
        { status: 409 }
      );
    }
    throw err;
  }
}
