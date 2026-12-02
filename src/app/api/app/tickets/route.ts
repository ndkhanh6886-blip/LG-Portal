import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { appTickets, partners, products } from "@/db/schema";
import { requireAuth } from "@/lib/auth/rbac";
import { nextDocumentCode } from "@/lib/sequence";
import { writeAuditLog } from "@/lib/audit";

const createTicketSchema = z.object({
  ticketType: z.enum(["DEMO_6_STEPS", "INCIDENT_6_STEPS", "INSTALLATION_TRAINING"]),
  partnerId: z.string().uuid(),
  salesOrderId: z.string().uuid().optional().nullable(),
  demoProductId: z.string().uuid().optional().nullable(),
  deviceSerialNo: z.string().max(80).optional().nullable(),
  demoReturnDueDate: z.string().optional().nullable(),
  reportSummary: z.string().optional().nullable(),
});

export async function GET(req: NextRequest) {
  const auth = await requireAuth("app.ticket.read");
  if ("errorResponse" in auth) return auth.errorResponse;

  const { searchParams } = new URL(req.url);
  const ticketType = (searchParams.get("ticketType") ?? "").trim();

  const items = await db
    .select({
      id: appTickets.id,
      code: appTickets.code,
      ticketType: appTickets.ticketType,
      partnerId: appTickets.partnerId,
      partnerName: partners.name,
      demoProductId: appTickets.demoProductId,
      demoProductSku: products.sku,
      demoProductName: products.name,
      deviceSerialNo: appTickets.deviceSerialNo,
      demoReturnDueDate: appTickets.demoReturnDueDate,
      currentStep: appTickets.currentStep,
      status: appTickets.status,
      reportSummary: appTickets.reportSummary,
      version: appTickets.version,
      createdAt: appTickets.createdAt,
    })
    .from(appTickets)
    .innerJoin(partners, eq(appTickets.partnerId, partners.id))
    .leftJoin(products, eq(appTickets.demoProductId, products.id))
    .where(ticketType ? eq(appTickets.ticketType, ticketType) : undefined)
    .orderBy(desc(appTickets.createdAt))
    .limit(100);

  return NextResponse.json({ items });
}

export async function POST(req: NextRequest) {
  const auth = await requireAuth("app.ticket.propose");
  if ("errorResponse" in auth) return auth.errorResponse;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Dữ liệu JSON không hợp lệ." }, { status: 400 });
  }

  const parsed = createTicketSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Dữ liệu phiếu Application không hợp lệ." },
      { status: 400 }
    );
  }

  const data = parsed.data;
  const created = await db.transaction(async (tx) => {
    const code = await nextDocumentCode(tx, "APP");
    const [ticket] = await tx
      .insert(appTickets)
      .values({
        code,
        ticketType: data.ticketType,
        partnerId: data.partnerId,
        salesOrderId: data.salesOrderId ?? null,
        demoProductId: data.demoProductId ?? null,
        deviceSerialNo: data.deviceSerialNo ?? null,
        demoReturnDueDate: data.demoReturnDueDate ?? null,
        currentStep: 1,
        status: "PROPOSED",
        reportSummary: data.reportSummary ?? null,
        createdBy: auth.user.id,
        updatedBy: auth.user.id,
      })
      .returning();

    if (!ticket) throw new Error("Failed to create APP ticket");

    await writeAuditLog(tx, {
      actorId: auth.user.id,
      action: "APP_TICKET_CREATE",
      entityType: "APP_TICKET",
      entityId: ticket.id,
      afterJson: { code: ticket.code, ticketType: ticket.ticketType },
    });
    return ticket;
  });

  return NextResponse.json({ item: created }, { status: 201 });
}
