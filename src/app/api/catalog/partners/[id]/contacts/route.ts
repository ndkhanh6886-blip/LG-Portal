import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { partnerContacts, partners } from "@/db/schema";
import { requireAuth } from "@/lib/auth/rbac";
import { writeAuditLog } from "@/lib/audit";

const addContactSchema = z.object({
  fullName: z.string().trim().min(1, "Họ tên người liên hệ là bắt buộc."),
  position: z.string().trim().max(120).optional().nullable(),
  phone: z.string().trim().max(40).optional().nullable(),
  email: z.string().trim().max(255).optional().nullable(),
  isPrimary: z.boolean().default(false),
  notes: z.string().trim().optional().nullable(),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth("catalog.partner.write");
  if ("errorResponse" in auth) return auth.errorResponse;

  const { id: partnerId } = await context.params;
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Dữ liệu JSON không hợp lệ." }, { status: 400 });
  }

  const parsed = addContactSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Dữ liệu người liên hệ không hợp lệ." },
      { status: 400 }
    );
  }

  const [partner] = await db.select().from(partners).where(eq(partners.id, partnerId)).limit(1);
  if (!partner) {
    return NextResponse.json({ error: "Không tìm thấy khách hàng / đối tác." }, { status: 404 });
  }

  const data = parsed.data;
  const created = await db.transaction(async (tx) => {
    if (data.isPrimary) {
      await tx
        .update(partnerContacts)
        .set({ isPrimary: false })
        .where(eq(partnerContacts.partnerId, partnerId));
    }

    const [contact] = await tx
      .insert(partnerContacts)
      .values({
        partnerId,
        fullName: data.fullName,
        position: data.position || null,
        phone: data.phone || null,
        email: data.email || null,
        isPrimary: data.isPrimary,
        notes: data.notes || null,
      })
      .returning();

    if (data.isPrimary) {
      await tx
        .update(partners)
        .set({
          contactName: data.fullName,
          contactPhone: data.phone || null,
          contactEmail: data.email || null,
          updatedBy: auth.user.id,
          updatedAt: new Date(),
        })
        .where(eq(partners.id, partnerId));
    }

    await writeAuditLog(tx, {
      actorId: auth.user.id,
      action: "PARTNER_CONTACT_ADD",
      entityType: "PARTNER",
      entityId: partnerId,
      afterJson: { fullName: data.fullName, position: data.position, phone: data.phone },
    });

    return contact;
  });

  return NextResponse.json({ item: created }, { status: 201 });
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth("catalog.partner.write");
  if ("errorResponse" in auth) return auth.errorResponse;

  const { id: partnerId } = await context.params;
  const { searchParams } = new URL(req.url);
  const contactId = (searchParams.get("contactId") ?? "").trim();
  if (!contactId) {
    return NextResponse.json({ error: "Thiếu contactId." }, { status: 400 });
  }

  await db
    .delete(partnerContacts)
    .where(and(eq(partnerContacts.id, contactId), eq(partnerContacts.partnerId, partnerId)));

  await writeAuditLog(db, {
    actorId: auth.user.id,
    action: "PARTNER_CONTACT_DELETE",
    entityType: "PARTNER",
    entityId: partnerId,
    afterJson: { deletedContactId: contactId },
  });

  return NextResponse.json({ ok: true });
}
