import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { legalProductRegistrations, products } from "@/db/schema";
import { requireAuth } from "@/lib/auth/rbac";
import { nextDocumentCode } from "@/lib/sequence";
import { getTodayVietnamDateStr } from "@/lib/accounting/debt-calc";
import { writeAuditLog } from "@/lib/audit";
import { getFilesByEntityIds } from "@/lib/files/attach-map";
import { withApi } from "@/lib/http";

const createRegSchema = z.object({
  productId: z.string().uuid(),
  regType: z.enum([
    "CLASSIFICATION_ABCD",
    "CIRCULATION_LICENSE",
    "STANDARD_DECLARATION",
    "ISO_13485",
    "ISO_9001",
    "CFS",
    "CO_CQ",
    "CALIBRATION",
  ]),
  deviceClass: z.enum(["A", "B", "C", "D", "NA"]).default("NA"),
  licenseNumber: z.string().trim().min(1, "Số giấy phép / chứng nhận là bắt buộc.").max(120),
  issuingAuthority: z.string().optional().nullable(),
  issueDate: z.string().optional().nullable(),
  expiryDate: z.string().optional().nullable(),
  notes: z.string().optional().nullable(),
});

function computeExpiryStatus(expiryDate: string | null): "VALID" | "EXPIRING_SOON" | "EXPIRED" {
  if (!expiryDate) return "VALID";
  const todayMs = Date.parse(`${getTodayVietnamDateStr()}T00:00:00Z`);
  const expMs = Date.parse(`${expiryDate}T00:00:00Z`);
  const daysLeft = Math.floor((expMs - todayMs) / (24 * 60 * 60 * 1000));
  if (daysLeft < 0) return "EXPIRED";
  if (daysLeft <= 90) return "EXPIRING_SOON";
  return "VALID";
}

async function handleGET() {
  const auth = await requireAuth("legal.registry.read");
  if ("errorResponse" in auth) return auth.errorResponse;

  const rows = await db
    .select({
      id: legalProductRegistrations.id,
      code: legalProductRegistrations.code,
      productId: legalProductRegistrations.productId,
      sku: products.sku,
      productName: products.name,
      regType: legalProductRegistrations.regType,
      deviceClass: legalProductRegistrations.deviceClass,
      licenseNumber: legalProductRegistrations.licenseNumber,
      issuingAuthority: legalProductRegistrations.issuingAuthority,
      issueDate: legalProductRegistrations.issueDate,
      expiryDate: legalProductRegistrations.expiryDate,
      notes: legalProductRegistrations.notes,
      version: legalProductRegistrations.version,
      createdAt: legalProductRegistrations.createdAt,
    })
    .from(legalProductRegistrations)
    .innerJoin(products, eq(legalProductRegistrations.productId, products.id))
    .orderBy(desc(legalProductRegistrations.createdAt))
    .limit(100);

  const fileMap = await getFilesByEntityIds("LEGAL_REG", rows.map((r) => r.id));
  return NextResponse.json({
    items: rows.map((r) => ({
      ...r,
      status: computeExpiryStatus(r.expiryDate),
      files: fileMap.get(r.id) ?? [],
    })),
  });
}

async function handlePOST(req: NextRequest) {
  const auth = await requireAuth("legal.registry.write");
  if ("errorResponse" in auth) return auth.errorResponse;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Dữ liệu JSON không hợp lệ." }, { status: 400 });
  }

  const parsed = createRegSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Dữ liệu hồ sơ pháp lý không hợp lệ." },
      { status: 400 }
    );
  }

  const data = parsed.data;
  const status = computeExpiryStatus(data.expiryDate ?? null);

  const created = await db.transaction(async (tx) => {
    const code = await nextDocumentCode(tx, "LEG");
    const [reg] = await tx
      .insert(legalProductRegistrations)
      .values({
        code,
        productId: data.productId,
        regType: data.regType,
        deviceClass: data.deviceClass,
        licenseNumber: data.licenseNumber,
        issuingAuthority: data.issuingAuthority ?? null,
        issueDate: data.issueDate ?? null,
        expiryDate: data.expiryDate ?? null,
        status,
        notes: data.notes ?? null,
        createdBy: auth.user.id,
        updatedBy: auth.user.id,
      })
      .returning();

    if (!reg) throw new Error("Failed to create legal registration");

    await writeAuditLog(tx, {
      actorId: auth.user.id,
      action: "LEGAL_REG_CREATE",
      entityType: "LEGAL_PRODUCT_REGISTRATION",
      entityId: reg.id,
      afterJson: { code: reg.code, regType: reg.regType, licenseNumber: reg.licenseNumber },
    });
    return reg;
  });

  return NextResponse.json({ item: created }, { status: 201 });
}

export const GET = withApi(handleGET);
export const POST = withApi(handlePOST);
