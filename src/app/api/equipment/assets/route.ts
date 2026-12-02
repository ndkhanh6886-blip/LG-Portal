import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { asc, desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { departments, internalAssets, users } from "@/db/schema";
import { requireAuth } from "@/lib/auth/rbac";
import { writeAuditLog } from "@/lib/audit";
import { normalizeCode } from "@/lib/text";

const createAssetSchema = z.object({
  assetCode: z.string().trim().min(2).max(48),
  name: z.string().trim().min(2),
  category: z
    .enum(["RD_EQUIPMENT", "PRODUCTION_MACHINE", "JIG_TOOLING", "LAB_INSTRUMENT", "FACILITY"])
    .default("PRODUCTION_MACHINE"),
  model: z.string().trim().max(120).optional().nullable(),
  serialNo: z.string().trim().max(80).optional().nullable(),
  manufacturer: z.string().trim().max(160).optional().nullable(),
  departmentId: z.string().uuid().optional().nullable(),
  custodianId: z.string().uuid().optional().nullable(),
  locationName: z.string().trim().max(160).optional().nullable(),
  purchaseDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
  warrantyUntil: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
  maintenanceCycleMonths: z.coerce.number().int().min(0).default(6),
  lastMaintenanceDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
  nextMaintenanceDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
  status: z.enum(["ACTIVE", "UNDER_MAINTENANCE", "BROKEN_LOCKED", "RETIRED"]).default("ACTIVE"),
  notes: z.string().trim().optional().nullable(),
});

export async function GET() {
  const auth = await requireAuth("catalog.product.read");
  if ("errorResponse" in auth) return auth.errorResponse;

  const [rows, deptOpts, userOpts] = await Promise.all([
    db
      .select({
        id: internalAssets.id,
        assetCode: internalAssets.assetCode,
        name: internalAssets.name,
        category: internalAssets.category,
        model: internalAssets.model,
        serialNo: internalAssets.serialNo,
        manufacturer: internalAssets.manufacturer,
        departmentId: internalAssets.departmentId,
        departmentCode: departments.code,
        departmentName: departments.name,
        custodianId: internalAssets.custodianId,
        custodianName: users.fullName,
        locationName: internalAssets.locationName,
        purchaseDate: internalAssets.purchaseDate,
        warrantyUntil: internalAssets.warrantyUntil,
        maintenanceCycleMonths: internalAssets.maintenanceCycleMonths,
        lastMaintenanceDate: internalAssets.lastMaintenanceDate,
        nextMaintenanceDate: internalAssets.nextMaintenanceDate,
        status: internalAssets.status,
        notes: internalAssets.notes,
        version: internalAssets.version,
        createdAt: internalAssets.createdAt,
      })
      .from(internalAssets)
      .leftJoin(departments, eq(internalAssets.departmentId, departments.id))
      .leftJoin(users, eq(internalAssets.custodianId, users.id))
      .orderBy(desc(internalAssets.createdAt)),
    db
      .select({ id: departments.id, code: departments.code, name: departments.name })
      .from(departments)
      .orderBy(asc(departments.code)),
    db
      .select({ id: users.id, fullName: users.fullName, username: users.username })
      .from(users)
      .where(eq(users.isActive, true))
      .orderBy(asc(users.fullName)),
  ]);

  return NextResponse.json({
    items: rows,
    departments: deptOpts,
    users: userOpts,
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

  const parsed = createAssetSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Dữ liệu thiết bị nội bộ không hợp lệ." },
      { status: 400 }
    );
  }

  const d = parsed.data;
  const codeNorm = normalizeCode(d.assetCode);

  try {
    const [created] = await db
      .insert(internalAssets)
      .values({
        assetCode: codeNorm,
        name: d.name,
        category: d.category,
        model: d.model ?? null,
        serialNo: d.serialNo ? normalizeCode(d.serialNo) : null,
        manufacturer: d.manufacturer ?? null,
        departmentId: d.departmentId ?? null,
        custodianId: d.custodianId ?? null,
        locationName: d.locationName ?? null,
        purchaseDate: d.purchaseDate ?? null,
        warrantyUntil: d.warrantyUntil ?? null,
        maintenanceCycleMonths: d.maintenanceCycleMonths,
        lastMaintenanceDate: d.lastMaintenanceDate ?? null,
        nextMaintenanceDate: d.nextMaintenanceDate ?? null,
        status: d.status,
        notes: d.notes ?? null,
        createdBy: auth.user.id,
      })
      .returning();

    if (created) {
      await writeAuditLog(db, {
        actorId: auth.user.id,
        action: "INTERNAL_ASSET_CREATE",
        entityType: "INTERNAL_ASSET",
        entityId: created.id,
        afterJson: { assetCode: created.assetCode, name: created.name, category: created.category },
      });
    }

    return NextResponse.json({ item: created }, { status: 201 });
  } catch (err: unknown) {
    if ((err as { code?: string })?.code === "23505") {
      return NextResponse.json(
        { error: `Mã thiết bị nội bộ "${codeNorm}" đã tồn tại.` },
        { status: 409 }
      );
    }
    throw err;
  }
}
