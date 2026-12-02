import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { legalContracts } from "@/db/schema";
import { requireAuth } from "@/lib/auth/rbac";
import { writeAuditLog } from "@/lib/audit";
import { withApi } from "@/lib/http";

const patchContractSchema = z.object({
  version: z.number().int().min(1),
  action: z.enum(["approve_legal", "request_revision", "mark_signed", "terminate"]),
  notes: z.string().optional().nullable(),
});

const ACTION_STATUS: Record<string, string> = {
  approve_legal: "LEGAL_APPROVED",
  request_revision: "REVISION_REQUIRED",
  mark_signed: "SIGNED",
  terminate: "TERMINATED",
};

async function handlePATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth("legal.contract.write");
  if ("errorResponse" in auth) return auth.errorResponse;

  const { id } = await context.params;
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Dữ liệu JSON không hợp lệ." }, { status: 400 });
  }

  const parsed = patchContractSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Yêu cầu không hợp lệ." }, { status: 400 });
  }

  const nextStatus = ACTION_STATUS[parsed.data.action]!;
  const [updated] = await db
    .update(legalContracts)
    .set({
      reviewStatus: nextStatus,
      reviewedBy: auth.user.id,
      reviewedAt: new Date(),
      notes: parsed.data.notes ?? undefined,
      updatedBy: auth.user.id,
      updatedAt: new Date(),
      version: sql`${legalContracts.version} + 1`,
    })
    .where(and(eq(legalContracts.id, id), eq(legalContracts.version, parsed.data.version)))
    .returning();

  if (!updated) {
    return NextResponse.json({ error: "Hợp đồng vừa bị thay đổi (409 Conflict)." }, { status: 409 });
  }

  await writeAuditLog(db, {
    actorId: auth.user.id,
    action: `LEGAL_CONTRACT_${parsed.data.action.toUpperCase()}`,
    entityType: "LEGAL_CONTRACT",
    entityId: id,
    afterJson: { reviewStatus: updated.reviewStatus },
  });

  return NextResponse.json({ item: updated });
}

export const PATCH = withApi(handlePATCH);
