import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { and, asc, desc, eq, ilike, inArray, or, sql } from "drizzle-orm";
import { partnerSearchCondition } from "@/lib/search";
import { db } from "@/db";
import { partnerContacts, partners, products, supplierProducts } from "@/db/schema";
import { hasAnyPermission, hasPermission, requireAuth } from "@/lib/auth/rbac";
import { normalizeCode, removeVietnameseTones } from "@/lib/text";
import { writeAuditLog } from "@/lib/audit";
import { parsePagination, pgErrorCode, withApi } from "@/lib/http";

const contactInputSchema = z.object({
  fullName: z.string().trim().min(1, "Tên người liên hệ là bắt buộc."),
  position: z.string().trim().max(120).optional().nullable(),
  phone: z.string().trim().max(40).optional().nullable(),
  email: z.string().trim().max(255).optional().nullable(),
  isPrimary: z.boolean().default(false),
  notes: z.string().trim().optional().nullable(),
});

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
  contacts: z.array(contactInputSchema).optional(),
});

/**
 * Modules whose forms need a customer / supplier dropdown without full partner-catalog access
 * (e.g. Assembly picks the LGC vendor, APP the hospital). They only get id / code / name.
 */
const PARTNER_LOOKUP_PERMISSIONS = [
  "sales.so.read",
  "procurement.po.read",
  "warehouse.stock.read",
  "assembly.lsx.read",
  "qc.inspection.read",
  "accounting.debt.read",
  "legal.registry.read",
  "app.ticket.read",
];

async function handleGET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const lookupOnly = searchParams.get("lookup") === "1";
  const base = await requireAuth();
  if ("errorResponse" in base) return base.errorResponse;
  const fullAccess = hasPermission(base.user, "catalog.partner.read");
  if (!fullAccess && !(lookupOnly && hasAnyPermission(base.user, PARTNER_LOOKUP_PERMISSIONS))) {
    // Re-run the standard check so the 403 is audited exactly like every other endpoint.
    const auth = await requireAuth("catalog.partner.read");
    if ("errorResponse" in auth) return auth.errorResponse;
  }

  const q = (searchParams.get("q") ?? "").trim();
  const partnerType = (searchParams.get("partnerType") ?? "").trim();
  // lookup=1: dropdown mode for forms (up to 2000 rows ordered by code, never truncated at 100).
  const lookup = searchParams.get("lookup") === "1";
  const { page, pageSize } = parsePagination(searchParams, {
    defaultSize: lookup ? 2000 : 30,
    maxSize: lookup ? 2000 : 100,
  });

  const conditions = [eq(partners.isActive, true)];
  if (partnerType === "CUSTOMER") {
    conditions.push(or(eq(partners.partnerType, "CUSTOMER"), eq(partners.partnerType, "BOTH"))!);
  } else if (partnerType === "SUPPLIER") {
    conditions.push(or(eq(partners.partnerType, "SUPPLIER"), eq(partners.partnerType, "BOTH"))!);
  }
  if (q) {
    conditions.push(partnerSearchCondition(q));
  }

  const whereClause = and(...conditions);
  const [countRes] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(partners)
    .where(whereClause);

  const rows = await db
    .select()
    .from(partners)
    .where(whereClause)
    .orderBy(lookup ? asc(partners.code) : desc(partners.createdAt))
    .limit(pageSize)
    .offset((page - 1) * pageSize);

  if (!fullAccess) {
    return NextResponse.json({
      items: rows.map((r) => ({ id: r.id, code: r.code, name: r.name, partnerType: r.partnerType })),
      pagination: {
        page,
        pageSize,
        total: countRes?.total ?? 0,
        totalPages: Math.max(1, Math.ceil((countRes?.total ?? 0) / pageSize)),
      },
    });
  }

  const ids = rows.map((r) => r.id);
  const [contactRows, suppliedRows] =
    ids.length === 0
      ? [[], []]
      : await Promise.all([
          db
            .select()
            .from(partnerContacts)
            .where(inArray(partnerContacts.partnerId, ids))
            .orderBy(desc(partnerContacts.isPrimary), asc(partnerContacts.createdAt)),
          db
            .select({
              id: supplierProducts.id,
              supplierId: supplierProducts.supplierId,
              productId: supplierProducts.productId,
              sku: products.sku,
              productName: products.name,
              unit: products.unit,
              supplyMode: supplierProducts.supplyMode,
              unitPrice: supplierProducts.unitPrice,
              leadTimeDays: supplierProducts.leadTimeDays,
              moq: supplierProducts.moq,
              notes: supplierProducts.notes,
            })
            .from(supplierProducts)
            .innerJoin(products, eq(supplierProducts.productId, products.id))
            .where(inArray(supplierProducts.supplierId, ids))
            .orderBy(asc(products.sku)),
        ]);

  const contactsByPartner = new Map<string, typeof contactRows>();
  for (const c of contactRows) {
    const arr = contactsByPartner.get(c.partnerId) ?? [];
    arr.push(c);
    contactsByPartner.set(c.partnerId, arr);
  }

  const suppliedByPartner = new Map<string, typeof suppliedRows>();
  for (const s of suppliedRows) {
    const arr = suppliedByPartner.get(s.supplierId) ?? [];
    arr.push(s);
    suppliedByPartner.set(s.supplierId, arr);
  }

  return NextResponse.json({
    items: rows.map((r) => ({
      ...r,
      contacts: contactsByPartner.get(r.id) ?? [],
      suppliedItems: suppliedByPartner.get(r.id) ?? [],
    })),
    pagination: {
      page,
      pageSize,
      total: countRes?.total ?? 0,
      totalPages: Math.max(1, Math.ceil((countRes?.total ?? 0) / pageSize)),
    },
  });
}

async function handlePOST(req: NextRequest) {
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
    const created = await db.transaction(async (tx) => {
      const [p] = await tx
        .insert(partners)
        .values({
          code: codeNorm,
          partnerType: parsed.data.partnerType,
          name: parsed.data.name,
          nameUnaccent: removeVietnameseTones(parsed.data.name),
          taxCode: parsed.data.taxCode ?? null,
          address: parsed.data.address ?? null,
          contactName: parsed.data.contactName ?? parsed.data.contacts?.[0]?.fullName ?? null,
          contactPhone: parsed.data.contactPhone ?? parsed.data.contacts?.[0]?.phone ?? null,
          contactEmail: parsed.data.contactEmail ?? parsed.data.contacts?.[0]?.email ?? null,
          paymentTermDays: parsed.data.paymentTermDays,
          assignedSalesId: parsed.data.partnerType !== "SUPPLIER" ? auth.user.id : null,
          createdBy: auth.user.id,
          updatedBy: auth.user.id,
        })
        .returning();

      if (!p) throw new Error("Failed to create partner");

      const initialContacts =
        parsed.data.contacts && parsed.data.contacts.length > 0
          ? parsed.data.contacts
          : parsed.data.contactName
            ? [
                {
                  fullName: parsed.data.contactName,
                  position: null,
                  phone: parsed.data.contactPhone ?? null,
                  email: parsed.data.contactEmail ?? null,
                  isPrimary: true,
                  notes: null,
                },
              ]
            : [];

      if (initialContacts.length > 0) {
        await tx.insert(partnerContacts).values(
          initialContacts.map((c, idx) => ({
            partnerId: p.id,
            fullName: c.fullName,
            position: c.position || null,
            phone: c.phone || null,
            email: c.email || null,
            isPrimary: idx === 0 ? true : c.isPrimary,
            notes: c.notes || null,
          }))
        );
      }

      await writeAuditLog(tx, {
        actorId: auth.user.id,
        action: "PARTNER_CREATE",
        entityType: "PARTNER",
        entityId: p.id,
        afterJson: { code: p.code, name: p.name, contactCount: initialContacts.length },
      });

      return p;
    });

    return NextResponse.json({ item: created }, { status: 201 });
  } catch (err: unknown) {
    if (pgErrorCode(err) === "23505") {
      return NextResponse.json(
        { error: `Mã đối tác "${codeNorm}" đã tồn tại.`, code: "DUPLICATE_PARTNER_CODE" },
        { status: 409 }
      );
    }
    throw err;
  }
}

export const GET = withApi(handleGET);
export const POST = withApi(handlePOST);
