import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { appTickets, appTicketSteps, fileAttachments, partners, products } from "@/db/schema";
import { requireAuth } from "@/lib/auth/rbac";
import { nextDocumentCode } from "@/lib/sequence";
import { writeAuditLog } from "@/lib/audit";
import { APP_DEMO_6_STEPS, APP_INCIDENT_6_STEPS } from "@/lib/app/ticket-steps";
import { withApi } from "@/lib/http";



const APP_INSTALLATION_6_STEPS = [
  {
    stepNo: 1,
    stepName: "Yêu cầu Lắp đặt & Đào tạo vận hành (Kinh doanh)",
    ownerRole: "SALES",
    requiresFile: false,
    deliverableHint: "Thông tin khách hàng, Thiết bị, Số Serial bàn giao, ngày dự kiến lắp đặt & số lượng học viên đào tạo.",
  },
  {
    stepNo: 2,
    stepName: "Khảo sát mặt bằng & Lập kế hoạch lắp đặt (APP)",
    ownerRole: "APP",
    requiresFile: false,
    deliverableHint: "Kiểm tra điều kiện nguồn điện/môi trường phòng Lab, danh mục phụ kiện/vật tư chuẩn bị, lịch trình & KTV phụ trách.",
  },
  {
    stepNo: 3,
    stepName: "Gate Review: Duyệt kế hoạch lắp đặt (Quản lý)",
    ownerRole: "MANAGER",
    requiresFile: false,
    deliverableHint: "Quản lý / BGĐ phê duyệt kế hoạch lắp đặt & công tác hoặc trả về B2 yêu cầu bổ sung.",
  },
  {
    stepNo: 4,
    stepName: "Tiến hành Lắp đặt, IQ/OQ & Đào tạo vận hành (APP)",
    ownerRole: "APP",
    requiresFile: true,
    deliverableHint: "BẮT BUỘC tải lên Biên bản Lắp đặt & Bàn giao thiết bị (IQ/OQ) có chữ ký xác nhận của Khách hàng.",
  },
  {
    stepNo: 5,
    stepName: "Báo cáo Nghiệm thu, Chạy mẫu PQ & Danh sách đào tạo (APP)",
    ownerRole: "APP",
    requiresFile: true,
    deliverableHint: "BẮT BUỘC tải lên Báo cáo nghiệm thu chạy mẫu thực tế (PQ) & Danh sách học viên đã được đào tạo vận hành.",
  },
  {
    stepNo: 6,
    stepName: "Chăm sóc sau lắp đặt & Kích hoạt bảo hành (KD)",
    ownerRole: "SALES",
    requiresFile: false,
    deliverableHint: "Xác nhận thiết bị vận hành ổn định tại phòng Lab và chốt mốc kích hoạt bảo hành theo Số Serial.",
  },
] as const;

function getStepDefs(ticketType: string) {
  if (ticketType === "DEMO_6_STEPS") return APP_DEMO_6_STEPS;
  if (ticketType === "INSTALLATION_TRAINING") return APP_INSTALLATION_6_STEPS;
  return APP_INCIDENT_6_STEPS;
}

const createTicketSchema = z.object({
  ticketType: z.enum(["DEMO_6_STEPS", "INCIDENT_6_STEPS", "INSTALLATION_TRAINING"]),
  partnerId: z.string().uuid(),
  salesOrderId: z.string().uuid().optional().nullable(),
  demoProductId: z.string().uuid().optional().nullable(),
  deviceSerialNo: z.string().max(80).optional().nullable(),
  demoReturnDueDate: z.string().optional().nullable(),
  reportSummary: z.string().optional().nullable(),
});

async function handleGET(req: NextRequest) {
  const auth = await requireAuth("app.ticket.read");
  if ("errorResponse" in auth) return auth.errorResponse;

  const { searchParams } = new URL(req.url);
  const ticketType = (searchParams.get("ticketType") ?? "").trim();

  const tickets = await db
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

  const ticketIds = tickets.map((t) => t.id);
  let steps =
    ticketIds.length === 0
      ? []
      : await db
          .select()
          .from(appTicketSteps)
          .where(inArray(appTicketSteps.ticketId, ticketIds))
          .orderBy(asc(appTicketSteps.stepNo));

  // Lazily ensure legacy tickets (created before Phase 9) have their 6 step rows
  const existingTicketIds = new Set(steps.map((s) => s.ticketId));
  const missingTickets = tickets.filter((t) => !existingTicketIds.has(t.id));
  if (missingTickets.length > 0) {
    for (const t of missingTickets) {
      const defs = getStepDefs(t.ticketType);
      await db
        .insert(appTicketSteps)
        .values(
          defs.map((d) => ({
            ticketId: t.id,
            stepNo: d.stepNo,
            stepName: d.stepName,
            ownerRole: d.ownerRole,
            status: d.stepNo <= t.currentStep ? "COMPLETED" : "PENDING",
            reviewDecision: d.stepNo <= t.currentStep ? "APPROVED" : "PENDING",
            summary: d.stepNo === 1 ? t.reportSummary : null,
          }))
        )
        .onConflictDoNothing();
    }
    steps = await db
      .select()
      .from(appTicketSteps)
      .where(inArray(appTicketSteps.ticketId, ticketIds))
      .orderBy(asc(appTicketSteps.stepNo));
  }

  const stepIds = steps.map((s) => s.id);
  const files =
    stepIds.length === 0
      ? []
      : await db
          .select({
            id: fileAttachments.id,
            entityId: fileAttachments.entityId,
            originalName: fileAttachments.originalName,
            sizeBytes: fileAttachments.sizeBytes,
          })
          .from(fileAttachments)
          .where(
            and(
              eq(fileAttachments.entityType, "APP_TICKET_STEP"),
              inArray(fileAttachments.entityId, stepIds)
            )
          );

  const filesByStep = new Map<string, typeof files>();
  for (const f of files) {
    const arr = filesByStep.get(f.entityId) ?? [];
    arr.push(f);
    filesByStep.set(f.entityId, arr);
  }

  const stepsByTicket = new Map<string, Array<(typeof steps)[number] & { files: typeof files }>>();
  for (const s of steps) {
    const arr = stepsByTicket.get(s.ticketId) ?? [];
    arr.push({ ...s, files: filesByStep.get(s.id) ?? [] });
    stepsByTicket.set(s.ticketId, arr);
  }

  return NextResponse.json({
    items: tickets.map((t) => ({ ...t, steps: stepsByTicket.get(t.id) ?? [] })),
    demoStepDefinitions: APP_DEMO_6_STEPS,
    incidentStepDefinitions: APP_INCIDENT_6_STEPS,
    installationStepDefinitions: APP_INSTALLATION_6_STEPS,
  });
}

async function handlePOST(req: NextRequest) {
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
  const defs = getStepDefs(data.ticketType);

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

    await tx.insert(appTicketSteps).values(
      defs.map((d) => ({
        ticketId: ticket.id,
        stepNo: d.stepNo,
        stepName: d.stepName,
        ownerRole: d.ownerRole,
        status: d.stepNo === 1 ? "COMPLETED" : "PENDING",
        reviewDecision: d.stepNo === 1 ? "APPROVED" : "PENDING",
        completedBy: d.stepNo === 1 ? auth.user.id : null,
        completedAt: d.stepNo === 1 ? new Date() : null,
        summary: d.stepNo === 1 ? (data.reportSummary ?? "Khởi tạo đề xuất") : null,
      }))
    );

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

export const GET = withApi(handleGET);
export const POST = withApi(handlePOST);
