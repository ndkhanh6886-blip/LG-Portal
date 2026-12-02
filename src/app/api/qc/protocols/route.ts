import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { products, qcProtocolParameters, qcTestProtocols } from "@/db/schema";
import { requireAuth } from "@/lib/auth/rbac";
import { writeAuditLog } from "@/lib/audit";
import { withApi } from "@/lib/http";

const paramSchema = z.object({
  stageGroup: z.enum(["HARDWARE", "SOFTWARE", "PERFORMANCE"]),
  parameterName: z.string().trim().min(1),
  testMethod: z.string().trim().min(1),
  evalType: z.enum(["NUMERIC_RANGE", "PASS_FAIL"]).default("NUMERIC_RANGE"),
  minValue: z.coerce.number().optional().nullable(),
  maxValue: z.coerce.number().optional().nullable(),
  unit: z.string().max(32).default(""),
  isCritical: z.boolean().default(true),
});

const upsertProtocolSchema = z.object({
  productId: z.string().uuid(),
  protocolCode: z.string().trim().min(2).max(64),
  protocolVersion: z.string().trim().min(1).max(24).default("V1.0"),
  title: z.string().trim().min(3),
  standardRef: z.string().trim().default("ISO 13485:2016 / IEC 61010-1"),
  parameters: z.array(paramSchema).min(1, "Tiêu chuẩn kiểm định cần ít nhất 1 chỉ tiêu đo."),
});

async function handleGET(req: NextRequest) {
  const auth = await requireAuth("qc.inspection.read");
  if ("errorResponse" in auth) return auth.errorResponse;

  const { searchParams } = new URL(req.url);
  const productId = (searchParams.get("productId") ?? "").trim();

  const protocols = await db
    .select({
      id: qcTestProtocols.id,
      productId: qcTestProtocols.productId,
      sku: products.sku,
      productName: products.name,
      protocolCode: qcTestProtocols.protocolCode,
      protocolVersion: qcTestProtocols.protocolVersion,
      title: qcTestProtocols.title,
      standardRef: qcTestProtocols.standardRef,
      createdAt: qcTestProtocols.createdAt,
    })
    .from(qcTestProtocols)
    .innerJoin(products, eq(qcTestProtocols.productId, products.id))
    .where(
      productId
        ? and(eq(qcTestProtocols.isActive, true), eq(qcTestProtocols.productId, productId))
        : eq(qcTestProtocols.isActive, true)
    )
    .orderBy(desc(qcTestProtocols.createdAt));

  const ids = protocols.map((p) => p.id);
  const params =
    ids.length === 0
      ? []
      : await db
          .select()
          .from(qcProtocolParameters)
          .where(inArray(qcProtocolParameters.protocolId, ids))
          .orderBy(asc(qcProtocolParameters.seqNo));

  const paramsByProto = new Map<string, typeof params>();
  for (const p of params) {
    const arr = paramsByProto.get(p.protocolId) ?? [];
    arr.push(p);
    paramsByProto.set(p.protocolId, arr);
  }

  return NextResponse.json({
    items: protocols.map((p) => ({ ...p, parameters: paramsByProto.get(p.id) ?? [] })),
  });
}

async function handlePOST(req: NextRequest) {
  const auth = await requireAuth("qc.inspection.write");
  if ("errorResponse" in auth) return auth.errorResponse;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Dữ liệu JSON không hợp lệ." }, { status: 400 });
  }

  const parsed = upsertProtocolSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Dữ liệu tiêu chuẩn QC không hợp lệ." },
      { status: 400 }
    );
  }

  const data = parsed.data;
  const saved = await db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(qcTestProtocols)
      .where(and(eq(qcTestProtocols.productId, data.productId), eq(qcTestProtocols.isActive, true)))
      .limit(1);

    let protocolId: string;
    if (existing) {
      protocolId = existing.id;
      await tx
        .update(qcTestProtocols)
        .set({
          protocolCode: data.protocolCode,
          protocolVersion: data.protocolVersion,
          title: data.title,
          standardRef: data.standardRef,
        })
        .where(eq(qcTestProtocols.id, existing.id));
      await tx.delete(qcProtocolParameters).where(eq(qcProtocolParameters.protocolId, existing.id));
    } else {
      const [created] = await tx
        .insert(qcTestProtocols)
        .values({
          productId: data.productId,
          protocolCode: data.protocolCode,
          protocolVersion: data.protocolVersion,
          title: data.title,
          standardRef: data.standardRef,
          createdBy: auth.user.id,
        })
        .returning();
      protocolId = created!.id;
    }

    await tx.insert(qcProtocolParameters).values(
      data.parameters.map((p, idx) => ({
        protocolId,
        seqNo: idx + 1,
        stageGroup: p.stageGroup,
        parameterName: p.parameterName,
        testMethod: p.testMethod,
        evalType: p.evalType,
        minValue: p.minValue !== null && p.minValue !== undefined ? p.minValue.toFixed(4) : null,
        maxValue: p.maxValue !== null && p.maxValue !== undefined ? p.maxValue.toFixed(4) : null,
        unit: p.unit,
        isCritical: p.isCritical,
      }))
    );

    await writeAuditLog(tx, {
      actorId: auth.user.id,
      action: "QC_PROTOCOL_UPSERT",
      entityType: "QC_TEST_PROTOCOL",
      entityId: protocolId,
      afterJson: { protocolCode: data.protocolCode, paramCount: data.parameters.length },
    });
    return { id: protocolId };
  });

  return NextResponse.json({ item: saved }, { status: 201 });
}

export const GET = withApi(handleGET);
export const POST = withApi(handlePOST);
