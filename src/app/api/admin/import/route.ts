import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  calibrationInstruments,
  locations,
  partnerContacts,
  partners,
  productBomItems,
  productBoms,
  products,
  supplierProducts,
} from "@/db/schema";
import { requireAuth } from "@/lib/auth/rbac";
import { writeAuditLog } from "@/lib/audit";
import { postWarehouseMovement } from "@/lib/inventory/ledger.service";
import { normalizeCode, removeVietnameseTones } from "@/lib/text";
import {
  getImportDataset,
  parseExcelRows,
  type ImportDatasetKey,
} from "@/lib/import/excel-templates";

const MAX_EXCEL_BYTES = 10 * 1024 * 1024; // 10MB
const VALID_ITEM_GROUPS = new Set([
  "NVL",
  "FINISHED_GOOD",
  "OEM",
  "DEMO",
  "RD_EQUIPMENT",
  "SERVICE",
]);
const VALID_SUPPLY_MODES = new Set(["SUPPLY_NVL", "SUBCONTRACT"]);
const VALID_BOM_SOURCES = new Set(["PURCHASE", "IN_HOUSE", "SUBCONTRACT"]);
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function parseBoolVi(val: string | undefined, fallback: boolean): boolean {
  const norm = removeVietnameseTones(val ?? "").toUpperCase();
  if (!norm) return fallback;
  if (["CO", "YES", "TRUE", "1", "Y", "X"].includes(norm)) return true;
  if (["KHONG", "NO", "FALSE", "0", "N"].includes(norm)) return false;
  return fallback;
}

function parseNumber(val: string | undefined, fallback: number): number | null {
  const cleaned = (val ?? "").replace(/,/g, "").trim();
  if (!cleaned) return fallback;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

interface PreviewRow {
  rowNo: number;
  status: "VALID" | "ERROR";
  action: "INSERT" | "UPDATE" | "POST";
  summary: string;
  error?: string;
}

export async function POST(req: NextRequest) {
  const auth = await requireAuth("admin.users.manage");
  if ("errorResponse" in auth) return auth.errorResponse;

  let formData: FormData;
  try {
    formData = await req.formData();
  } catch {
    return NextResponse.json({ error: "Dữ liệu form tải lên không hợp lệ." }, { status: 400 });
  }

  const typeRaw = String(formData.get("type") ?? "").trim();
  const mode = String(formData.get("mode") ?? "preview").trim();
  const file = formData.get("file");

  const def = getImportDataset(typeRaw);
  if (!def) {
    return NextResponse.json({ error: "Loại dữ liệu nhập không hợp lệ." }, { status: 400 });
  }
  if (mode !== "preview" && mode !== "commit") {
    return NextResponse.json({ error: "Chế độ xử lý phải là preview hoặc commit." }, { status: 400 });
  }
  if (!(file instanceof File)) {
    return NextResponse.json({ error: "Vui lòng chọn hoặc kéo thả file Excel (.xlsx)." }, { status: 400 });
  }
  if (!file.name.toLowerCase().endsWith(".xlsx")) {
    return NextResponse.json(
      { error: "Chỉ hỗ trợ định dạng Excel chuẩn (.xlsx). Vui lòng tải biểu mẫu .xlsx từ hệ thống." },
      { status: 400 }
    );
  }
  if (file.size > MAX_EXCEL_BYTES) {
    return NextResponse.json({ error: "Dung lượng file vượt quá giới hạn 10MB." }, { status: 400 });
  }

  const buffer = Buffer.from(await file.arrayBuffer());
  let parsed: Awaited<ReturnType<typeof parseExcelRows>>;
  try {
    parsed = await parseExcelRows(buffer, def.key as ImportDatasetKey);
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? `Không thể đọc file Excel: ${err.message}`
            : "File Excel bị lỗi cấu trúc.",
      },
      { status: 400 }
    );
  }

  if (parsed.missingRequiredHeaders.length > 0) {
    return NextResponse.json(
      {
        error: `File Excel thiếu các cột bắt buộc: ${parsed.missingRequiredHeaders.join(", ")}. Vui lòng dùng đúng biểu mẫu tải từ hệ thống.`,
      },
      { status: 400 }
    );
  }

  if (parsed.rows.length === 0) {
    return NextResponse.json(
      { error: "File Excel không có dòng dữ liệu nào (Sheet DuLieuNhap đang trống)." },
      { status: 400 }
    );
  }

  // Preload reference lookup tables
  const [allProducts, allPartners, allLocations, allCalInst] = await Promise.all([
    db
      .select({
        id: products.id,
        sku: products.sku,
        name: products.name,
        isStockTracked: products.isStockTracked,
        requiresLotSerial: products.requiresLotSerial,
      })
      .from(products),
    db
      .select({
        id: partners.id,
        code: partners.code,
        partnerType: partners.partnerType,
        name: partners.name,
      })
      .from(partners),
    db.select({ id: locations.id, code: locations.code, name: locations.name }).from(locations),
    db.select({ id: calibrationInstruments.id, code: calibrationInstruments.code }).from(calibrationInstruments),
  ]);

  const productBySku = new Map(allProducts.map((p) => [normalizeCode(p.sku), p]));
  const partnerByCode = new Map(allPartners.map((p) => [normalizeCode(p.code), p]));
  const locationByCode = new Map(allLocations.map((l) => [normalizeCode(l.code), l]));
  const calByCode = new Map(allCalInst.map((c) => [normalizeCode(c.code), c]));

  const previewRows: PreviewRow[] = [];
  // Track validated normalized payloads for commit
  const validatedPayloads: Array<{ rowNo: number; action: "INSERT" | "UPDATE" | "POST"; payload: Record<string, unknown> }> = [];

  for (const { rowNo, data } of parsed.rows) {
    if (def.key === "products") {
      const sku = normalizeCode(data.sku);
      const name = (data.name ?? "").trim();
      const itemGroup = normalizeCode(data.itemGroup);
      const minStockQty = parseNumber(data.minStockQty, 0);
      const defaultPrice = parseNumber(data.defaultPrice, 0);
      const warrantyMonths = parseNumber(data.warrantyMonths, 12);
      if (!sku) {
        previewRows.push({ rowNo, status: "ERROR", action: "INSERT", summary: "(Thiếu SKU)", error: "Thiếu Mã SKU bắt buộc." });
        continue;
      }
      if (!name) {
        previewRows.push({ rowNo, status: "ERROR", action: "INSERT", summary: sku, error: "Thiếu Tên sản phẩm / NVL." });
        continue;
      }
      if (!VALID_ITEM_GROUPS.has(itemGroup)) {
        previewRows.push({
          rowNo,
          status: "ERROR",
          action: "INSERT",
          summary: `${sku} — ${name}`,
          error: `Nhóm hàng "${itemGroup}" không hợp lệ. Chỉ nhận: NVL, FINISHED_GOOD, OEM, DEMO, RD_EQUIPMENT, SERVICE.`,
        });
        continue;
      }
      if (minStockQty === null || minStockQty < 0 || defaultPrice === null || defaultPrice < 0 || warrantyMonths === null || warrantyMonths < 0) {
        previewRows.push({
          rowNo,
          status: "ERROR",
          action: "INSERT",
          summary: `${sku} — ${name}`,
          error: "Tồn tối thiểu, Đơn giá và Bảo hành phải là số >= 0.",
        });
        continue;
      }
      const existing = productBySku.get(sku);
      const action = existing ? "UPDATE" : "INSERT";
      previewRows.push({
        rowNo,
        status: "VALID",
        action,
        summary: `${sku} — ${name} (${itemGroup})`,
      });
      validatedPayloads.push({
        rowNo,
        action,
        payload: {
          existingId: existing?.id ?? null,
          sku,
          name,
          itemGroup,
          unit: (data.unit ?? "").trim() || "Cái",
          minStockQty: String(minStockQty),
          defaultPrice: String(defaultPrice),
          isStockTracked: itemGroup !== "SERVICE",
          requiresLotSerial: parseBoolVi(data.requiresLotSerial, itemGroup !== "SERVICE"),
          manufacturer: (data.manufacturer ?? "").trim() || null,
          originCountry: (data.originCountry ?? "").trim() || null,
          warrantyMonths: Math.trunc(warrantyMonths),
          specs: (data.specs ?? "").trim() || null,
          standardAccessories: (data.standardAccessories ?? "").trim() || null,
        },
      });
    } else if (def.key === "customers" || def.key === "suppliers") {
      const code = normalizeCode(data.code);
      const name = (data.name ?? "").trim();
      const paymentTermDays = parseNumber(data.paymentTermDays, 30);
      if (!code || !name) {
        previewRows.push({
          rowNo,
          status: "ERROR",
          action: "INSERT",
          summary: code || name || "(Trống)",
          error: "Thiếu Mã hoặc Tên đối tác bắt buộc.",
        });
        continue;
      }
      if (paymentTermDays === null || paymentTermDays < 0) {
        previewRows.push({ rowNo, status: "ERROR", action: "INSERT", summary: `${code} — ${name}`, error: "Hạn thanh toán phải là số >= 0." });
        continue;
      }
      const existing = partnerByCode.get(code);
      const action = existing ? "UPDATE" : "INSERT";
      previewRows.push({
        rowNo,
        status: "VALID",
        action,
        summary: `${code} — ${name}${data.contactName ? ` (LH: ${data.contactName})` : ""}`,
      });
      validatedPayloads.push({
        rowNo,
        action,
        payload: {
          existingId: existing?.id ?? null,
          existingType: existing?.partnerType ?? null,
          partnerType: def.key === "customers" ? "CUSTOMER" : "SUPPLIER",
          code,
          name,
          taxCode: (data.taxCode ?? "").trim() || null,
          address: (data.address ?? "").trim() || null,
          paymentTermDays: Math.trunc(paymentTermDays),
          contactName: (data.contactName ?? "").trim() || null,
          contactPosition: (data.contactPosition ?? "").trim() || null,
          contactPhone: (data.contactPhone ?? "").trim() || null,
          contactEmail: (data.contactEmail ?? "").trim() || null,
        },
      });
    } else if (def.key === "partner_contacts") {
      const partnerCode = normalizeCode(data.partnerCode);
      const fullName = (data.fullName ?? "").trim();
      const partner = partnerByCode.get(partnerCode);
      if (!partnerCode || !partner) {
        previewRows.push({
          rowNo,
          status: "ERROR",
          action: "INSERT",
          summary: `${partnerCode || "(Trống)"} — ${fullName}`,
          error: `Không tìm thấy đối tác mã "${partnerCode}" trong hệ thống. Hãy nhập Khách hàng/NCC trước.`,
        });
        continue;
      }
      if (!fullName) {
        previewRows.push({ rowNo, status: "ERROR", action: "INSERT", summary: partnerCode, error: "Thiếu Họ tên người liên hệ." });
        continue;
      }
      previewRows.push({
        rowNo,
        status: "VALID",
        action: "INSERT",
        summary: `${partnerCode} → ${fullName}${data.position ? ` (${data.position})` : ""}`,
      });
      validatedPayloads.push({
        rowNo,
        action: "INSERT",
        payload: {
          partnerId: partner.id,
          fullName,
          position: (data.position ?? "").trim() || null,
          phone: (data.phone ?? "").trim() || null,
          email: (data.email ?? "").trim() || null,
          isPrimary: parseBoolVi(data.isPrimary, false),
          notes: (data.notes ?? "").trim() || null,
        },
      });
    } else if (def.key === "supplier_products") {
      const supplierCode = normalizeCode(data.supplierCode);
      const productSku = normalizeCode(data.productSku);
      const supplyMode = normalizeCode(data.supplyMode) || "SUPPLY_NVL";
      const unitPrice = parseNumber(data.unitPrice, 0);
      const leadTimeDays = parseNumber(data.leadTimeDays, 7);
      const moq = parseNumber(data.moq, 1);

      const supplier = partnerByCode.get(supplierCode);
      const prod = productBySku.get(productSku);
      if (!supplier) {
        previewRows.push({ rowNo, status: "ERROR", action: "INSERT", summary: `${supplierCode} / ${productSku}`, error: `Không tìm thấy NCC mã "${supplierCode}".` });
        continue;
      }
      if (!prod) {
        previewRows.push({ rowNo, status: "ERROR", action: "INSERT", summary: `${supplierCode} / ${productSku}`, error: `Không tìm thấy mã SKU "${productSku}".` });
        continue;
      }
      if (!VALID_SUPPLY_MODES.has(supplyMode)) {
        previewRows.push({ rowNo, status: "ERROR", action: "INSERT", summary: `${supplierCode} / ${productSku}`, error: `Hình thức "${supplyMode}" không hợp lệ (chỉ nhận SUPPLY_NVL hoặc SUBCONTRACT).` });
        continue;
      }
      if (unitPrice === null || unitPrice < 0 || leadTimeDays === null || leadTimeDays < 0 || moq === null || moq <= 0) {
        previewRows.push({ rowNo, status: "ERROR", action: "INSERT", summary: `${supplierCode} / ${productSku}`, error: "Đơn giá (>=0), Lead time (>=0), MOQ (>0) không hợp lệ." });
        continue;
      }
      previewRows.push({
        rowNo,
        status: "VALID",
        action: "UPDATE",
        summary: `${supplierCode} → ${productSku} (${supplyMode}, ${unitPrice.toLocaleString("vi-VN")} đ)`,
      });
      validatedPayloads.push({
        rowNo,
        action: "UPDATE",
        payload: {
          supplierId: supplier.id,
          productId: prod.id,
          supplyMode,
          unitPrice: String(unitPrice),
          leadTimeDays: Math.trunc(leadTimeDays),
          moq: String(moq),
          notes: (data.notes ?? "").trim() || null,
        },
      });
    } else if (def.key === "bom") {
      const parentSku = normalizeCode(data.parentSku);
      const componentSku = normalizeCode(data.componentSku);
      const bomVersion = (data.bomVersion ?? "").trim() || "V1";
      const qtyPerUnit = parseNumber(data.qtyPerUnit, 0);
      const scrapRatePct = parseNumber(data.scrapRatePct, 0);
      const supplySource = normalizeCode(data.supplySource) || "PURCHASE";
      const subcontractorCode = normalizeCode(data.subcontractorCode);
      const unitProcessingFee = parseNumber(data.unitProcessingFee, 0);

      const parent = productBySku.get(parentSku);
      const comp = productBySku.get(componentSku);
      if (!parent) {
        previewRows.push({ rowNo, status: "ERROR", action: "INSERT", summary: `${parentSku} → ${componentSku}`, error: `Không tìm thấy SKU thành phẩm cha "${parentSku}".` });
        continue;
      }
      if (!comp) {
        previewRows.push({ rowNo, status: "ERROR", action: "INSERT", summary: `${parentSku} → ${componentSku}`, error: `Không tìm thấy SKU linh kiện con "${componentSku}".` });
        continue;
      }
      if (parent.id === comp.id) {
        previewRows.push({ rowNo, status: "ERROR", action: "INSERT", summary: `${parentSku} → ${componentSku}`, error: "SKU linh kiện con không được trùng SKU thành phẩm cha." });
        continue;
      }
      if (qtyPerUnit === null || qtyPerUnit <= 0 || scrapRatePct === null || scrapRatePct < 0 || scrapRatePct > 100 || unitProcessingFee === null || unitProcessingFee < 0) {
        previewRows.push({ rowNo, status: "ERROR", action: "INSERT", summary: `${parentSku} → ${componentSku}`, error: "Định mức (>0), Hao hụt (0..100%) hoặc Phí gia công (>=0) không hợp lệ." });
        continue;
      }
      if (!VALID_BOM_SOURCES.has(supplySource)) {
        previewRows.push({ rowNo, status: "ERROR", action: "INSERT", summary: `${parentSku} → ${componentSku}`, error: `Nguồn cung ứng "${supplySource}" không hợp lệ (PURCHASE | IN_HOUSE | SUBCONTRACT).` });
        continue;
      }
      let subId: string | null = null;
      if (subcontractorCode) {
        const sub = partnerByCode.get(subcontractorCode);
        if (!sub) {
          previewRows.push({ rowNo, status: "ERROR", action: "INSERT", summary: `${parentSku} → ${componentSku}`, error: `Không tìm thấy mã NCC gia công "${subcontractorCode}".` });
          continue;
        }
        subId = sub.id;
      }
      previewRows.push({
        rowNo,
        status: "VALID",
        action: "UPDATE",
        summary: `${parentSku} (${bomVersion}) ← ${componentSku} × ${qtyPerUnit} (${supplySource})`,
      });
      validatedPayloads.push({
        rowNo,
        action: "UPDATE",
        payload: {
          parentId: parent.id,
          bomVersion,
          componentId: comp.id,
          qtyPerUnit: String(qtyPerUnit),
          scrapRatePct: String(scrapRatePct),
          supplySource,
          defaultSubcontractorId: subId,
          unitProcessingFee: String(unitProcessingFee),
          notes: (data.notes ?? "").trim() || null,
        },
      });
    } else if (def.key === "opening_stock") {
      const productSku = normalizeCode(data.productSku);
      const locationCode = normalizeCode(data.locationCode);
      const qty = parseNumber(data.qty, 0);
      const lotCode = normalizeCode(data.lotCode);
      const serialNo = normalizeCode(data.serialNo);
      const expiryDate = (data.expiryDate ?? "").trim();

      const prod = productBySku.get(productSku);
      const loc = locationByCode.get(locationCode);
      if (!prod) {
        previewRows.push({ rowNo, status: "ERROR", action: "POST", summary: `${productSku} @ ${locationCode}`, error: `Không tìm thấy mã SKU "${productSku}".` });
        continue;
      }
      if (!prod.isStockTracked) {
        previewRows.push({ rowNo, status: "ERROR", action: "POST", summary: `${productSku}`, error: `Mã "${productSku}" là Dịch vụ (không quản lý tồn kho).` });
        continue;
      }
      if (!loc) {
        previewRows.push({ rowNo, status: "ERROR", action: "POST", summary: `${productSku} @ ${locationCode}`, error: `Không tìm thấy Mã Kho "${locationCode}" (VD hợp lệ: ${allLocations.map((l) => l.code).join(", ")}).` });
        continue;
      }
      if (qty === null || qty <= 0) {
        previewRows.push({ rowNo, status: "ERROR", action: "POST", summary: `${productSku} @ ${locationCode}`, error: "Số lượng nhập đầu kỳ phải > 0." });
        continue;
      }
      if (prod.requiresLotSerial && !lotCode && !serialNo) {
        previewRows.push({ rowNo, status: "ERROR", action: "POST", summary: `${productSku} @ ${locationCode}`, error: `CB20: Mã hàng ${productSku} bắt buộc có Số LOT hoặc Số Serial.` });
        continue;
      }
      if (expiryDate && !ISO_DATE_RE.test(expiryDate)) {
        previewRows.push({ rowNo, status: "ERROR", action: "POST", summary: `${productSku} @ ${locationCode}`, error: "Hạn sử dụng phải có định dạng YYYY-MM-DD." });
        continue;
      }
      previewRows.push({
        rowNo,
        status: "VALID",
        action: "POST",
        summary: `+${qty} ${productSku} → ${locationCode}${lotCode ? ` • LOT: ${lotCode}` : ""}${serialNo ? ` • SN: ${serialNo}` : ""}`,
      });
      validatedPayloads.push({
        rowNo,
        action: "POST",
        payload: {
          productId: prod.id,
          locationId: loc.id,
          qty,
          lotCode: lotCode || null,
          serialNo: serialNo || null,
          expiryDate: expiryDate || null,
          notes: (data.notes ?? "").trim() || "Nhập tồn kho đầu kỳ từ Excel",
        },
      });
    } else if (def.key === "calibration_instruments") {
      const code = normalizeCode(data.code);
      const name = (data.name ?? "").trim();
      const serialNo = (data.serialNo ?? "").trim();
      const lastCalibratedDate = (data.lastCalibratedDate ?? "").trim();
      const nextCalibrationDate = (data.nextCalibrationDate ?? "").trim();

      if (!code || !name || !serialNo || !nextCalibrationDate) {
        previewRows.push({
          rowNo,
          status: "ERROR",
          action: "INSERT",
          summary: `${code || "(Trống)"} — ${name}`,
          error: "Thiếu Mã thiết bị đo, Tên, Số Serial hoặc Hạn hiệu chuẩn kế tiếp.",
        });
        continue;
      }
      if (!ISO_DATE_RE.test(nextCalibrationDate) || (lastCalibratedDate && !ISO_DATE_RE.test(lastCalibratedDate))) {
        previewRows.push({
          rowNo,
          status: "ERROR",
          action: "INSERT",
          summary: `${code} — ${name}`,
          error: "Ngày hiệu chuẩn phải có định dạng YYYY-MM-DD.",
        });
        continue;
      }
      const existing = calByCode.get(code);
      const action = existing ? "UPDATE" : "INSERT";
      previewRows.push({
        rowNo,
        status: "VALID",
        action,
        summary: `${code} — ${name} (SN: ${serialNo}, Hạn HC: ${nextCalibrationDate})`,
      });
      validatedPayloads.push({
        rowNo,
        action,
        payload: {
          existingId: existing?.id ?? null,
          code,
          name,
          model: (data.model ?? "").trim() || null,
          serialNo,
          measurementRange: (data.measurementRange ?? "").trim() || null,
          calibrationCertNo: (data.calibrationCertNo ?? "").trim() || null,
          calibrationLab: (data.calibrationLab ?? "").trim() || null,
          lastCalibratedDate: lastCalibratedDate || null,
          nextCalibrationDate,
          locationName: (data.locationName ?? "").trim() || null,
          notes: (data.notes ?? "").trim() || null,
        },
      });
    }
  }

  const validCount = previewRows.filter((r) => r.status === "VALID").length;
  const errorCount = previewRows.length - validCount;

  if (mode === "preview") {
    return NextResponse.json({
      dataset: def.key,
      datasetLabel: def.label,
      fileName: file.name,
      totalRows: previewRows.length,
      validCount,
      errorCount,
      previewRows,
    });
  }

  if (errorCount > 0) {
    return NextResponse.json(
      {
        error: `Có ${errorCount} dòng dữ liệu bị lỗi. Vui lòng sửa lỗi trong file Excel và tải lên lại trước khi xác nhận nhập.`,
        totalRows: previewRows.length,
        validCount,
        errorCount,
        previewRows,
      },
      { status: 400 }
    );
  }

  // ACID Commit Transaction
  const batchId = randomUUID();
  let insertedCount = 0;
  let updatedCount = 0;

  await db.transaction(async (tx) => {
    for (const item of validatedPayloads) {
      const p = item.payload;
      if (def.key === "products") {
        if (p.existingId) {
          await tx
            .update(products)
            .set({
              name: p.name as string,
              nameUnaccent: removeVietnameseTones(p.name as string),
              itemGroup: p.itemGroup as string,
              unit: p.unit as string,
              minStockQty: p.minStockQty as string,
              defaultPrice: p.defaultPrice as string,
              isStockTracked: p.isStockTracked as boolean,
              requiresLotSerial: p.requiresLotSerial as boolean,
              manufacturer: p.manufacturer as string | null,
              originCountry: p.originCountry as string | null,
              warrantyMonths: p.warrantyMonths as number,
              specs: p.specs as string | null,
              standardAccessories: p.standardAccessories as string | null,
              updatedBy: auth.user.id,
              updatedAt: new Date(),
              version: sql`${products.version} + 1`,
            })
            .where(eq(products.id, p.existingId as string));
          updatedCount++;
        } else {
          await tx.insert(products).values({
            sku: p.sku as string,
            name: p.name as string,
            nameUnaccent: removeVietnameseTones(p.name as string),
            itemGroup: p.itemGroup as string,
            unit: p.unit as string,
            minStockQty: p.minStockQty as string,
            defaultPrice: p.defaultPrice as string,
            isStockTracked: p.isStockTracked as boolean,
            requiresLotSerial: p.requiresLotSerial as boolean,
            manufacturer: p.manufacturer as string | null,
            originCountry: p.originCountry as string | null,
            warrantyMonths: p.warrantyMonths as number,
            specs: p.specs as string | null,
            standardAccessories: p.standardAccessories as string | null,
            createdBy: auth.user.id,
            updatedBy: auth.user.id,
          });
          insertedCount++;
        }
      } else if (def.key === "customers" || def.key === "suppliers") {
        let partnerId = p.existingId as string | null;
        if (partnerId) {
          const nextType =
            p.existingType && p.existingType !== p.partnerType ? "BOTH" : (p.partnerType as string);
          await tx
            .update(partners)
            .set({
              name: p.name as string,
              nameUnaccent: removeVietnameseTones(p.name as string),
              partnerType: nextType,
              taxCode: p.taxCode as string | null,
              address: p.address as string | null,
              paymentTermDays: p.paymentTermDays as number,
              contactName: (p.contactName as string | null) ?? undefined,
              contactPhone: (p.contactPhone as string | null) ?? undefined,
              contactEmail: (p.contactEmail as string | null) ?? undefined,
              updatedBy: auth.user.id,
              updatedAt: new Date(),
              version: sql`${partners.version} + 1`,
            })
            .where(eq(partners.id, partnerId));
          updatedCount++;
        } else {
          const [created] = await tx
            .insert(partners)
            .values({
              code: p.code as string,
              partnerType: p.partnerType as string,
              name: p.name as string,
              nameUnaccent: removeVietnameseTones(p.name as string),
              taxCode: p.taxCode as string | null,
              address: p.address as string | null,
              paymentTermDays: p.paymentTermDays as number,
              contactName: p.contactName as string | null,
              contactPhone: p.contactPhone as string | null,
              contactEmail: p.contactEmail as string | null,
              createdBy: auth.user.id,
              updatedBy: auth.user.id,
            })
            .returning({ id: partners.id });
          if (!created) throw new Error("Failed to insert partner during Excel import");
          partnerId = created.id;
          insertedCount++;
        }
        if (partnerId && p.contactName) {
          await tx.insert(partnerContacts).values({
            partnerId,
            fullName: p.contactName as string,
            position: p.contactPosition as string | null,
            phone: p.contactPhone as string | null,
            email: p.contactEmail as string | null,
            isPrimary: true,
          });
        }
      } else if (def.key === "partner_contacts") {
        await tx.insert(partnerContacts).values({
          partnerId: p.partnerId as string,
          fullName: p.fullName as string,
          position: p.position as string | null,
          phone: p.phone as string | null,
          email: p.email as string | null,
          isPrimary: p.isPrimary as boolean,
          notes: p.notes as string | null,
        });
        insertedCount++;
      } else if (def.key === "supplier_products") {
        await tx
          .insert(supplierProducts)
          .values({
            supplierId: p.supplierId as string,
            productId: p.productId as string,
            supplyMode: p.supplyMode as string,
            unitPrice: p.unitPrice as string,
            leadTimeDays: p.leadTimeDays as number,
            moq: p.moq as string,
            notes: p.notes as string | null,
          })
          .onConflictDoUpdate({
            target: [supplierProducts.supplierId, supplierProducts.productId, supplierProducts.supplyMode],
            set: {
              unitPrice: p.unitPrice as string,
              leadTimeDays: p.leadTimeDays as number,
              moq: p.moq as string,
              notes: p.notes as string | null,
            },
          });
        updatedCount++;
      } else if (def.key === "bom") {
        const parentId = p.parentId as string;
        let [bomHeader] = await tx
          .select({ id: productBoms.id })
          .from(productBoms)
          .where(and(eq(productBoms.productId, parentId), eq(productBoms.isActive, true)))
          .limit(1);
        if (!bomHeader) {
          const [createdBom] = await tx
            .insert(productBoms)
            .values({
              productId: parentId,
              bomVersion: p.bomVersion as string,
              isActive: true,
              createdBy: auth.user.id,
              updatedBy: auth.user.id,
            })
            .returning({ id: productBoms.id });
          if (!createdBom) throw new Error("Failed to create BOM header during Excel import");
          bomHeader = createdBom;
        }
        if (!bomHeader) throw new Error("Missing BOM header");
        await tx
          .insert(productBomItems)
          .values({
            bomId: bomHeader.id,
            componentProductId: p.componentId as string,
            qtyPerUnit: p.qtyPerUnit as string,
            scrapRatePct: p.scrapRatePct as string,
            supplySource: p.supplySource as string,
            defaultSubcontractorId: p.defaultSubcontractorId as string | null,
            unitProcessingFee: p.unitProcessingFee as string,
            notes: p.notes as string | null,
          })
          .onConflictDoUpdate({
            target: [productBomItems.bomId, productBomItems.componentProductId],
            set: {
              qtyPerUnit: p.qtyPerUnit as string,
              scrapRatePct: p.scrapRatePct as string,
              supplySource: p.supplySource as string,
              defaultSubcontractorId: p.defaultSubcontractorId as string | null,
              unitProcessingFee: p.unitProcessingFee as string,
              notes: p.notes as string | null,
            },
          });
        updatedCount++;
      } else if (def.key === "opening_stock") {
        await postWarehouseMovement(tx, {
          productId: p.productId as string,
          locationId: p.locationId as string,
          lotCode: p.lotCode as string | null,
          serialNo: p.serialNo as string | null,
          expiryDate: p.expiryDate as string | null,
          movementType: "ADJUST_INVENTORY",
          qtyDelta: p.qty as number,
          refType: "EXCEL_OPENING_STOCK",
          refId: batchId,
          notes: p.notes as string,
          actorId: auth.user.id,
        });
        insertedCount++;
      } else if (def.key === "calibration_instruments") {
        if (p.existingId) {
          await tx
            .update(calibrationInstruments)
            .set({
              name: p.name as string,
              model: p.model as string | null,
              serialNo: p.serialNo as string,
              measurementRange: p.measurementRange as string | null,
              calibrationCertNo: p.calibrationCertNo as string | null,
              calibrationLab: p.calibrationLab as string | null,
              lastCalibratedDate: p.lastCalibratedDate as string | null,
              nextCalibrationDate: p.nextCalibrationDate as string,
              locationName: p.locationName as string | null,
              notes: p.notes as string | null,
              updatedAt: new Date(),
              version: sql`${calibrationInstruments.version} + 1`,
            })
            .where(eq(calibrationInstruments.id, p.existingId as string));
          updatedCount++;
        } else {
          await tx.insert(calibrationInstruments).values({
            code: p.code as string,
            name: p.name as string,
            model: p.model as string | null,
            serialNo: p.serialNo as string,
            measurementRange: p.measurementRange as string | null,
            calibrationCertNo: p.calibrationCertNo as string | null,
            calibrationLab: p.calibrationLab as string | null,
            lastCalibratedDate: p.lastCalibratedDate as string | null,
            nextCalibrationDate: p.nextCalibrationDate as string,
            locationName: p.locationName as string | null,
            notes: p.notes as string | null,
            createdBy: auth.user.id,
          });
          insertedCount++;
        }
      }
    }

    await writeAuditLog(tx, {
      actorId: auth.user.id,
      action: "BULK_EXCEL_IMPORT",
      entityType: def.key.toUpperCase(),
      entityId: batchId,
      afterJson: {
        fileName: file.name,
        totalRows: validatedPayloads.length,
        insertedCount,
        updatedCount,
      },
    });
  });

  return NextResponse.json({
    ok: true,
    dataset: def.key,
    datasetLabel: def.label,
    importedCount: validatedPayloads.length,
    insertedCount,
    updatedCount,
  });
}
