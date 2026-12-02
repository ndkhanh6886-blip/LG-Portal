import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { legalContracts, partners } from "@/db/schema";
import { requireAuth } from "@/lib/auth/rbac";
import { nextDocumentCode } from "@/lib/sequence";
import { writeAuditLog } from "@/lib/audit";
import { getFilesByEntityIds } from "@/lib/files/attach-map";
import { withApi } from "@/lib/http";

const createContractSchema = z.object({
  contractType: z.enum([
    "SALES_CONTRACT",
    "SUPPLIER_CONTRACT",
    "FRAMEWORK",
    "NDA",
    "BID_DOSSIER",
    "GUARANTEE",
    "CORPORATE_LICENSE",
  ]),
  title: z.string().trim().min(3, "Tiêu đề hợp đồng/hồ sơ phải có ít nhất 3 ký tự."),
  partnerId: z.string().uuid().optional().nullable(),
  effectiveDate: z.string().optional().nullable(),
  expiryDate: z.string().optional().nullable(),
  isConfidential: z.boolean().default(true),
  notes: z.string().optional().nullable(),
});

async function handleGET() {
  const auth = await requireAuth("legal.contract.read");
  if ("errorResponse" in auth) return auth.errorResponse;

  const items = await db
    .select({
      id: legalContracts.id,
      code: legalContracts.code,
      contractType: legalContracts.contractType,
      title: legalContracts.title,
      partnerId: legalContracts.partnerId,
      partnerName: partners.name,
      effectiveDate: legalContracts.effectiveDate,
      expiryDate: legalContracts.expiryDate,
      reviewStatus: legalContracts.reviewStatus,
      isConfidential: legalContracts.isConfidential,
      notes: legalContracts.notes,
      version: legalContracts.version,
      createdAt: legalContracts.createdAt,
    })
    .from(legalContracts)
    .leftJoin(partners, eq(legalContracts.partnerId, partners.id))
    .orderBy(desc(legalContracts.createdAt))
    .limit(100);

  const fileMap = await getFilesByEntityIds("LEGAL_CONTRACT", items.map((i) => i.id));
  return NextResponse.json({
    items: items.map((i) => ({ ...i, files: fileMap.get(i.id) ?? [] })),
  });
}

async function handlePOST(req: NextRequest) {
  const auth = await requireAuth("legal.contract.write");
  if ("errorResponse" in auth) return auth.errorResponse;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Dữ liệu JSON không hợp lệ." }, { status: 400 });
  }

  const parsed = createContractSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Dữ liệu hợp đồng không hợp lệ." },
      { status: 400 }
    );
  }

  const data = parsed.data;
  const created = await db.transaction(async (tx) => {
    const code = await nextDocumentCode(tx, "LEG");
    const [contract] = await tx
      .insert(legalContracts)
      .values({
        code,
        contractType: data.contractType,
        title: data.title,
        partnerId: data.partnerId ?? null,
        effectiveDate: data.effectiveDate ?? null,
        expiryDate: data.expiryDate ?? null,
        reviewStatus: "PENDING_LEGAL",
        isConfidential: data.isConfidential,
        notes: data.notes ?? null,
        createdBy: auth.user.id,
        updatedBy: auth.user.id,
      })
      .returning();

    if (!contract) throw new Error("Failed to create legal contract");

    await writeAuditLog(tx, {
      actorId: auth.user.id,
      action: "LEGAL_CONTRACT_CREATE",
      entityType: "LEGAL_CONTRACT",
      entityId: contract.id,
      afterJson: { code: contract.code, contractType: contract.contractType, isConfidential: contract.isConfidential },
    });
    return contract;
  });

  return NextResponse.json({ item: created }, { status: 201 });
}

export const GET = withApi(handleGET);
export const POST = withApi(handlePOST);
