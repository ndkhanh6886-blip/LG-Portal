import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { and, asc, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { calibrationInstruments } from "@/db/schema";
import { requireAuth } from "@/lib/auth/rbac";
import { nextDocumentCode } from "@/lib/sequence";
import { computeCalibrationStatus } from "@/lib/qms/iso13485-rules";
import { getFilesByEntityIds } from "@/lib/files/attach-map";
import { writeAuditLog } from "@/lib/audit";

const createInstrumentSchema = z.object({
  name: z.string().trim().min(2, "Tên thiết bị đo lường là bắt buộc."),
  model: z.string().trim().max(120).optional().nullable(),
  serialNo: z.string().trim().min(1, "Số Serial thiết bị đo là bắt buộc.").max(80),
  measurementRange: z.string().trim().max(160).optional().nullable(),
  calibrationCertNo: z.string().trim().max(120).optional().nullable(),
  calibrationLab: z.string().trim().max(160).optional().nullable(),
  lastCalibratedDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
  nextCalibrationDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Ngày hiệu chuẩn tiếp theo là bắt buộc."),
  locationName: z.string().trim().max(120).optional().nullable(),
  notes: z.string().trim().optional().nullable(),
});

const patchInstrumentSchema = z.object({
  id: z.string().uuid(),
  version: z.number().int().min(1),
  action: z.enum(["recalibrate", "out_of_service", "restore"]),
  calibrationCertNo: z.string().trim().optional().nullable(),
  calibrationLab: z.string().trim().optional().nullable(),
  lastCalibratedDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
  nextCalibrationDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
  notes: z.string().trim().optional().nullable(),
});

export async function GET() {
  const auth = await requireAuth("qc.inspection.read");
  if ("errorResponse" in auth) return auth.errorResponse;

  const rows = await db
    .select()
    .from(calibrationInstruments)
    .orderBy(asc(calibrationInstruments.nextCalibrationDate))
    .limit(100);

  const fileMap = await getFilesByEntityIds("CAL_CERT", rows.map((r) => r.id));
  return NextResponse.json({
    items: rows.map((r) => ({
      ...r,
      computedStatus:
        r.status === "OUT_OF_SERVICE"
          ? "OUT_OF_SERVICE"
          : computeCalibrationStatus(r.nextCalibrationDate),
      files: fileMap.get(r.id) ?? [],
    })),
  });
}

export async function POST(req: NextRequest) {
  const auth = await requireAuth("qc.inspection.write");
  if ("errorResponse" in auth) return auth.errorResponse;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Dữ liệu JSON không hợp lệ." }, { status: 400 });
  }

  const parsed = createInstrumentSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Dữ liệu thiết bị đo không hợp lệ." },
      { status: 400 }
    );
  }

  const d = parsed.data;
  const created = await db.transaction(async (tx) => {
    const code = await nextDocumentCode(tx, "CAL");
    const status = computeCalibrationStatus(d.nextCalibrationDate);
    const [inst] = await tx
      .insert(calibrationInstruments)
      .values({
        code,
        name: d.name,
        model: d.model ?? null,
        serialNo: d.serialNo.toUpperCase(),
        measurementRange: d.measurementRange ?? null,
        calibrationCertNo: d.calibrationCertNo ?? null,
        calibrationLab: d.calibrationLab ?? null,
        lastCalibratedDate: d.lastCalibratedDate ?? null,
        nextCalibrationDate: d.nextCalibrationDate,
        locationName: d.locationName ?? "Phòng QC / Lab Nhà máy Tây Ninh",
        status,
        notes: d.notes ?? null,
        createdBy: auth.user.id,
      })
      .returning();

    if (inst) {
      await writeAuditLog(tx, {
        actorId: auth.user.id,
        action: "CALIBRATION_INSTRUMENT_CREATE",
        entityType: "CALIBRATION_INSTRUMENT",
        entityId: inst.id,
        afterJson: { code: inst.code, serialNo: inst.serialNo, nextCalibrationDate: inst.nextCalibrationDate },
      });
    }
    return inst;
  });

  return NextResponse.json({ item: created }, { status: 201 });
}

export async function PATCH(req: NextRequest) {
  const auth = await requireAuth("qc.inspection.write");
  if ("errorResponse" in auth) return auth.errorResponse;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Dữ liệu JSON không hợp lệ." }, { status: 400 });
  }

  const parsed = patchInstrumentSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Yêu cầu cập nhật hiệu chuẩn không hợp lệ." }, { status: 400 });
  }

  const d = parsed.data;
  const updateSet: Record<string, unknown> = {
    updatedAt: new Date(),
    version: sql`${calibrationInstruments.version} + 1`,
  };
  if (d.action === "out_of_service") {
    updateSet.status = "OUT_OF_SERVICE";
    if (d.notes) updateSet.notes = d.notes;
  } else if (d.action === "recalibrate" && d.nextCalibrationDate) {
    updateSet.status = computeCalibrationStatus(d.nextCalibrationDate);
    updateSet.nextCalibrationDate = d.nextCalibrationDate;
    if (d.lastCalibratedDate) updateSet.lastCalibratedDate = d.lastCalibratedDate;
    if (d.calibrationCertNo) updateSet.calibrationCertNo = d.calibrationCertNo;
    if (d.calibrationLab) updateSet.calibrationLab = d.calibrationLab;
  } else if (d.action === "restore") {
    updateSet.status = "VALID";
  }

  const [updated] = await db
    .update(calibrationInstruments)
    .set(updateSet)
    .where(and(eq(calibrationInstruments.id, d.id), eq(calibrationInstruments.version, d.version)))
    .returning();

  if (!updated) {
    return NextResponse.json({ error: "Thiết bị đo vừa bị thay đổi (409 Conflict)." }, { status: 409 });
  }

  await writeAuditLog(db, {
    actorId: auth.user.id,
    action: `CALIBRATION_${d.action.toUpperCase()}`,
    entityType: "CALIBRATION_INSTRUMENT",
    entityId: d.id,
    afterJson: { status: updated.status, nextCalibrationDate: updated.nextCalibrationDate },
  });

  return NextResponse.json({ item: updated });
}
