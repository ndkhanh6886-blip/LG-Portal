import "dotenv/config";
import { eq } from "drizzle-orm";
import { db, pool } from "./index";
import {
  calibrationInstruments,
  departments,
  locations,
  partners,
  products,
  qcProtocolParameters,
  qcTestProtocols,
  qmsDocuments,
  roles,
  userRoles,
  users,
} from "./schema";
import { hashPassword } from "@/lib/auth/session";
import { removeVietnameseTones } from "@/lib/text";

/**
 * Seeds realistic QA accounts (10 roles + 1 concurrent appointment) and realistic
 * Loc Giang Science Lab & Medical Equipment master data for thorough manual & E2E QA.
 * Dev/QA ONLY — blocked in production.
 */
async function seedQaData() {
  if (process.env.NODE_ENV === "production") {
    throw new Error("SAFETY BLOCK: seed-qa-data.ts MUST NEVER run in production.");
  }

  console.log("Seeding QA accounts (all roles) & Loc Giang Science Lab/Medical test catalog...");

  const deptRows = await db.select().from(departments);
  const roleRows = await db.select().from(roles);
  const locRows = await db.select().from(locations);
  const deptByCode = new Map(deptRows.map((d) => [d.code, d.id]));
  const roleByCode = new Map(roleRows.map((r) => [r.code, r.id]));

  if (deptByCode.size === 0 || roleByCode.size === 0 || locRows.length === 0) {
    throw new Error("Run npm run db:seed:dev before db:seed:qa.");
  }

  const qaPassHash = await hashPassword("QaTest@2026!");

  const qaAccounts: Array<{
    username: string;
    fullName: string;
    assignments: Array<{ role: string; dept: string; primary?: boolean }>;
  }> = [
    {
      username: "qa_manager",
      fullName: "Nguyễn Văn Quản Lý",
      assignments: [{ role: "MANAGER", dept: "BOD", primary: true }],
    },
    {
      username: "qa_bod",
      fullName: "Trần Giám Đốc",
      assignments: [{ role: "BOD", dept: "BOD", primary: true }],
    },
    {
      username: "qa_sales",
      fullName: "Lê Thị Kinh Doanh",
      assignments: [{ role: "SALES_STAFF", dept: "SALES", primary: true }],
    },
    {
      username: "qa_procurement",
      fullName: "Phạm Văn Cung Ứng",
      assignments: [{ role: "PROCUREMENT_STAFF", dept: "PROCUREMENT", primary: true }],
    },
    {
      username: "qa_warehouse",
      fullName: "Hoàng Văn Thủ Kho",
      assignments: [{ role: "WAREHOUSE_KEEPER", dept: "WAREHOUSE", primary: true }],
    },
    {
      username: "qa_assembly",
      fullName: "Vũ Văn Lắp Ráp",
      assignments: [{ role: "ASSEMBLY_STAFF", dept: "ASSEMBLY", primary: true }],
    },
    {
      username: "qa_rd",
      fullName: "Đặng Kỹ Sư R&D",
      assignments: [{ role: "RD_ENGINEER", dept: "RD", primary: true }],
    },
    {
      username: "qa_qc",
      fullName: "Bùi Kỹ Sư QC",
      assignments: [{ role: "QC_ENGINEER", dept: "QC", primary: true }],
    },
    {
      username: "qa_accountant",
      fullName: "Đỗ Thị Kế Toán",
      assignments: [{ role: "ACCOUNTANT", dept: "ACCOUNTING", primary: true }],
    },
    {
      username: "qa_legal",
      fullName: "Ngô Chuyên Viên Pháp Chế",
      assignments: [{ role: "LEGAL_OFFICER", dept: "LEGAL", primary: true }],
    },
    {
      username: "qa_app",
      fullName: "Dương Kỹ Sư Application",
      assignments: [{ role: "APP_ENGINEER", dept: "APP", primary: true }],
    },
    {
      username: "qa_sales_app",
      fullName: "Lý Kiêm Nhiệm KD + APP",
      assignments: [
        { role: "SALES_STAFF", dept: "SALES", primary: true },
        { role: "APP_ENGINEER", dept: "APP", primary: false },
      ],
    },
  ];

  let salesUserId = "";
  for (const acc of qaAccounts) {
    await db
      .insert(users)
      .values({
        username: acc.username,
        email: `${acc.username}@locgiangscience.com`,
        passwordHash: qaPassHash,
        fullName: acc.fullName,
      })
      .onConflictDoNothing();

    const [u] = await db.select().from(users).where(eq(users.username, acc.username)).limit(1);
    if (!u) continue;
    if (acc.username === "qa_sales") salesUserId = u.id;

    for (const asg of acc.assignments) {
      const rId = roleByCode.get(asg.role);
      const dId = deptByCode.get(asg.dept);
      if (rId && dId) {
        await db
          .insert(userRoles)
          .values({
            userId: u.id,
            roleId: rId,
            departmentId: dId,
            isPrimary: Boolean(asg.primary),
          })
          .onConflictDoNothing();
      }
    }
  }

  const [admin] = await db.select().from(users).where(eq(users.username, "admin")).limit(1);
  if (!admin) throw new Error("Admin user missing");

  // Seed realistic Loc Giang Science catalog (all 6 item groups)
  const qaProducts = [
    {
      sku: "NVL-PELTIER-96",
      name: "Mô-đun Peltier 96 giếng cho máy PCR",
      itemGroup: "NVL",
      isStockTracked: true,
      requiresLotSerial: true,
      unit: "Cái",
      minStockQty: "20",
      defaultPrice: "1850000",
    },
    {
      sku: "NVL-SENSOR-PT100",
      name: "Cảm biến nhiệt độ PT100 chuẩn phòng Lab",
      itemGroup: "NVL",
      isStockTracked: true,
      requiresLotSerial: false,
      unit: "Cái",
      minStockQty: "30",
      defaultPrice: "420000",
    },
    {
      sku: "FG-LG-PCR96",
      name: "Máy luân nhiệt Real-time PCR LocGiang LG-PCR96",
      itemGroup: "FINISHED_GOOD",
      isStockTracked: true,
      requiresLotSerial: true,
      unit: "Máy",
      minStockQty: "2",
      defaultPrice: "185000000",
    },
    {
      sku: "DEMO-LG-PCR96",
      name: "Máy Real-time PCR LG-PCR96 (Bản Demo - mã riêng)",
      itemGroup: "DEMO",
      isStockTracked: true,
      requiresLotSerial: true,
      unit: "Máy",
      minStockQty: "1",
      defaultPrice: "0",
    },
    {
      sku: "OEM-CENT-15K",
      name: "Máy ly tâm lạnh tốc độ cao 15000rpm (OEM)",
      itemGroup: "OEM",
      isStockTracked: true,
      requiresLotSerial: true,
      unit: "Máy",
      minStockQty: "1",
      defaultPrice: "92000000",
    },
    {
      sku: "RD-OSCILLOSCOPE",
      name: "Máy hiện sóng số đo mạch điều khiển nhiệt (R&D)",
      itemGroup: "RD_EQUIPMENT",
      isStockTracked: true,
      requiresLotSerial: false,
      unit: "Bộ",
      minStockQty: "0",
      defaultPrice: "15000000",
    },
    {
      sku: "SVC-CALIB-PCR",
      name: "Dịch vụ hiệu chuẩn & bảo trì máy PCR định kỳ",
      itemGroup: "SERVICE",
      isStockTracked: false,
      requiresLotSerial: false,
      unit: "Lần",
      minStockQty: "0",
      defaultPrice: "4500000",
    },
  ];

  for (const p of qaProducts) {
    await db
      .insert(products)
      .values({
        ...p,
        nameUnaccent: removeVietnameseTones(p.name),
        createdBy: admin.id,
        updatedBy: admin.id,
      })
      .onConflictDoNothing();
  }

  // Backfill realistic Equipment Configuration (Specs + Standard Accessories) for A4 Quotations
  const equipSpecs: Array<{
    sku: string;
    manufacturer: string;
    originCountry: string;
    warrantyMonths: number;
    specs: string;
    standardAccessories: string;
  }> = [
    {
      sku: "FG-LG-PCR96",
      manufacturer: "Loc Giang Science Co., Ltd.",
      originCountry: "Việt Nam (Nhà máy KCN Lộc Giang, Tây Ninh)",
      warrantyMonths: 24,
      specs:
        "- Công suất block: 96 giếng × 0.2 ml (tương thích đĩa 96 giếng & ống strip 8)\n- Dải nhiệt độ block: 4.0°C – 99.9°C; Tốc độ gia nhiệt tối đa: 5.0°C/giây\n- Độ chính xác nhiệt độ: ±0.2°C; Độ đồng đều 96 giếng: ≤ ±0.3°C\n- Nắp gia nhiệt (Hot-lid): 105°C ± 1°C chống bay hơi mẫu\n- Kênh huỳnh quang: 4 kênh (FAM, VIC/HEX, ROX, Cy5); Màn hình cảm ứng 7 inch\n- Nguồn điện: 220V / 50Hz; Đạt tiêu chuẩn ISO 13485:2016 & IEC 61010-1",
      standardAccessories:
        "- 01 Máy chính Real-time PCR LG-PCR96 kèm block 96 giếng\n- 01 Dây nguồn chuẩn EU 3 chấu tiếp địa + 02 cầu chì dự phòng\n- 01 USB chứa phần mềm phân tích LG-PCR Suite & Hướng dẫn sử dụng (Tiếng Việt / Anh)\n- 01 Bộ chứng nhận xuất xưởng CO/CQ & Phiếu kết quả kiểm định nhiệt 15 điểm\n- Miễn phí lắp đặt, chạy thử mẫu & đào tạo vận hành trực tiếp tại phòng Lab",
    },
    {
      sku: "DEMO-LG-PCR96",
      manufacturer: "Loc Giang Science Co., Ltd.",
      originCountry: "Việt Nam",
      warrantyMonths: 12,
      specs:
        "- Phiên bản máy Demo tiêu chuẩn 96 giếng × 0.2 ml (LG-PCR96)\n- Dải nhiệt độ: 4.0°C – 99.9°C; Độ chính xác: ±0.25°C\n- Đạt chuẩn an toàn điện IEC 61010-1",
      standardAccessories:
        "- 01 Máy Demo LG-PCR96 kèm vali chống sốc chuyên dụng\n- 01 Dây nguồn + 01 Hộp ống PCR 0.2ml mẫu thử\n- 01 Biên bản bàn giao & thu hồi thiết bị Demo",
    },
    {
      sku: "OEM-CENT-15K",
      manufacturer: "Loc Giang OEM Partner",
      originCountry: "Đức / EU",
      warrantyMonths: 18,
      specs:
        "- Tốc độ ly tâm tối đa: 15.000 rpm (21.380 × g)\n- Dải nhiệt độ làm lạnh: -20°C đến +40°C (duy trì 4°C ở tốc độ tối đa)\n- Độ ồn vận hành: ≤ 60 dB; Khóa liên động nắp an toàn (Interlock)\n- Màn hình LCD hiển thị đồng thời RPM/RCF, nhiệt độ và thời gian",
      standardAccessories:
        "- 01 Máy ly tâm lạnh tốc độ cao 15.000 rpm\n- 01 Rotor góc cố định 24 × 1.5/2.0 ml bằng hợp kim nhôm chống ăn mòn\n- 01 Bộ chuyển đổi (Adapter) cho ống 0.2 ml & 0.5 ml\n- 01 Dây nguồn, khóa mở khẩn cấp & Chứng nhận CO/CQ",
    },
    {
      sku: "SVC-CALIB-PCR",
      manufacturer: "Loc Giang Science Technical Service",
      originCountry: "Việt Nam",
      warrantyMonths: 6,
      specs:
        "- Hiệu chuẩn nhiệt độ đa điểm (15 đầu dò chuẩn MTAS-15 tại 60°C, 72°C, 95°C)\n- Kiểm tra an toàn điện, dòng rò, nắp gia nhiệt & vệ sinh hệ quang học",
      standardAccessories:
        "- 01 Giấy chứng nhận hiệu chuẩn & Báo cáo sai số nhiệt độ trước/sau hiệu chuẩn\n- 01 Tem hiệu chuẩn dán thân máy có hiệu lực 12 tháng",
    },
  ];

  for (const es of equipSpecs) {
    await db
      .update(products)
      .set({
        manufacturer: es.manufacturer,
        originCountry: es.originCountry,
        warrantyMonths: es.warrantyMonths,
        specs: es.specs,
        standardAccessories: es.standardAccessories,
      })
      .where(eq(products.sku, es.sku));
  }

  // Seed realistic Customers & Suppliers
  const qaPartners = [
    {
      code: "KH-BVCHORAY",
      partnerType: "CUSTOMER",
      name: "Bệnh viện Chợ Rẫy — Khoa Sinh học Phân tử",
      taxCode: "0301234567",
      address: "201B Nguyễn Chí Thanh, Quận 5, TP.HCM",
      paymentTermDays: 30,
      assignedSalesId: salesUserId || admin.id,
    },
    {
      code: "KH-PASTEUER",
      partnerType: "CUSTOMER",
      name: "Viện Pasteur TP. Hồ Chí Minh",
      taxCode: "0309876543",
      address: "167 Pasteur, Quận 3, TP.HCM",
      paymentTermDays: 45,
      assignedSalesId: salesUserId || admin.id,
    },
    {
      code: "NCC-THERMO-VN",
      partnerType: "SUPPLIER",
      name: "Công ty TNHH Linh kiện Thiết bị Y tế Thermo VN",
      taxCode: "0105556667",
      address: "KCN VSIP, Bình Dương",
      paymentTermDays: 30,
      assignedSalesId: null,
    },
  ];

  for (const pt of qaPartners) {
    await db
      .insert(partners)
      .values({
        ...pt,
        nameUnaccent: removeVietnameseTones(pt.name),
        createdBy: admin.id,
        updatedBy: admin.id,
      })
      .onConflictDoNothing();
  }

  // Seed Device-Specific QC Protocols (ISO 13485 / IEC 61010-1)
  const seededProducts = await db.select().from(products);
  const prodBySku = new Map(seededProducts.map((p) => [p.sku, p.id]));

  const protocolDefs = [
    {
      sku: "FG-LG-PCR96",
      protocolCode: "QCP-PCR96-01",
      title: "Quy trình kiểm định xuất xưởng Máy PCR 96 giếng LG-PCR96",
      standardRef: "ISO 13485:2016 / IEC 61010-1 / TCCS LG-PCR96",
      parameters: [
        { stageGroup: "HARDWARE", parameterName: "Cách điện & Dòng rò (IEC 61010-1)", testMethod: "Máy đo an toàn điện Fluke ESA615 (1500VAC / 60s)", evalType: "PASS_FAIL", minValue: null, maxValue: null, unit: null, isCritical: true },
        { stageGroup: "HARDWARE", parameterName: "Độ ồn vận hành tối đa", testMethod: "Máy đo độ ồn khoảng cách 1m trong phòng chuẩn", evalType: "NUMERIC_RANGE", minValue: "20", maxValue: "55", unit: "dB", isCritical: false },
        { stageGroup: "HARDWARE", parameterName: "Nhiệt độ nắp gia nhiệt (Hot-lid)", testMethod: "Cảm biến tiếp xúc bề mặt nắp gia nhiệt", evalType: "NUMERIC_RANGE", minValue: "104.0", maxValue: "106.0", unit: "°C", isCritical: true },
        { stageGroup: "SOFTWARE", parameterName: "Phiên bản Firmware & Checksum khớp DMR", testMethod: "Kiểm tra màn hình System Info và log boot", evalType: "PASS_FAIL", minValue: null, maxValue: null, unit: null, isCritical: true },
        { stageGroup: "PERFORMANCE", parameterName: "Sai số độ chính xác nhiệt Block (tại 95°C)", testMethod: "Bộ hiệu chuẩn nhiệt đa kênh MTAS-15 (15 đầu dò)", evalType: "NUMERIC_RANGE", minValue: "0", maxValue: "0.2", unit: "°C", isCritical: true },
        { stageGroup: "PERFORMANCE", parameterName: "Độ đồng đều nhiệt 96 giếng (Uniformity)", testMethod: "Đo chênh lệch Max-Min trên 15 vị trí đại diện sau 30s", evalType: "NUMERIC_RANGE", minValue: "0", maxValue: "0.3", unit: "°C", isCritical: true },
      ],
    },
    {
      sku: "DEMO-LG-PCR96",
      protocolCode: "QCP-PCR96-DEMO",
      title: "Quy trình kiểm định Máy PCR 96 giếng phiên bản Demo",
      standardRef: "ISO 13485:2016 / IEC 61010-1",
      parameters: [
        { stageGroup: "HARDWARE", parameterName: "An toàn điện & Nối đất bảo vệ", testMethod: "Đo điện trở tiếp địa < 0.1 Ω", evalType: "PASS_FAIL", minValue: null, maxValue: null, unit: null, isCritical: true },
        { stageGroup: "HARDWARE", parameterName: "Nhiệt độ nắp gia nhiệt (Hot-lid)", testMethod: "Cảm biến nhiệt tiếp xúc", evalType: "NUMERIC_RANGE", minValue: "104.0", maxValue: "106.0", unit: "°C", isCritical: true },
        { stageGroup: "SOFTWARE", parameterName: "Cài đặt chương trình PCR mẫu & Xuất USB", testMethod: "Chạy thử 5 chu kỳ tiêu chuẩn", evalType: "PASS_FAIL", minValue: null, maxValue: null, unit: null, isCritical: true },
        { stageGroup: "PERFORMANCE", parameterName: "Sai số nhiệt độ Block tại 60°C & 95°C", testMethod: "Đầu dò chuẩn hiệu chuẩn định kỳ", evalType: "NUMERIC_RANGE", minValue: "0", maxValue: "0.25", unit: "°C", isCritical: true },
      ],
    },
    {
      sku: "OEM-CENT-15K",
      protocolCode: "QCP-CENT15K-01",
      title: "Quy trình kiểm định Máy ly tâm lạnh tốc độ cao 15.000 rpm",
      standardRef: "IEC 61010-2-020 / ISO 13485:2016",
      parameters: [
        { stageGroup: "HARDWARE", parameterName: "Khóa liên động nắp an toàn (Interlock)", testMethod: "Thử mở nắp khi Rotor đang quay > 500 rpm", evalType: "PASS_FAIL", minValue: null, maxValue: null, unit: null, isCritical: true },
        { stageGroup: "HARDWARE", parameterName: "Độ ồn & Rung động tại 15.000 rpm", testMethod: "Máy đo độ ồn khoảng cách 1m", evalType: "NUMERIC_RANGE", minValue: "20", maxValue: "60", unit: "dB", isCritical: false },
        { stageGroup: "SOFTWARE", parameterName: "Chuyển đổi RPM / RCF & Hẹn giờ điện tử", testMethod: "Kiểm tra hiển thị LCD và tốc kế quang học", evalType: "PASS_FAIL", minValue: null, maxValue: null, unit: null, isCritical: true },
        { stageGroup: "PERFORMANCE", parameterName: "Nhiệt độ buồng lạnh (cài đặt 4°C sau 15 phút)", testMethod: "Nhiệt kế chuẩn đặt trong rotor lạnh", evalType: "NUMERIC_RANGE", minValue: "3.0", maxValue: "5.0", unit: "°C", isCritical: true },
      ],
    },
  ];

  for (const pd of protocolDefs) {
    const productId = prodBySku.get(pd.sku);
    if (!productId) continue;
    const [existingProto] = await db
      .select()
      .from(qcTestProtocols)
      .where(eq(qcTestProtocols.protocolCode, pd.protocolCode))
      .limit(1);

    let protocolId = existingProto?.id;
    if (!protocolId) {
      const [createdProto] = await db
        .insert(qcTestProtocols)
        .values({
          productId,
          protocolCode: pd.protocolCode,
          protocolVersion: "v1.0",
          title: pd.title,
          standardRef: pd.standardRef,
          isActive: true,
          createdBy: admin.id,
        })
        .returning();
      if (!createdProto) continue;
      protocolId = createdProto.id;
    }

    const existingParams = await db
      .select()
      .from(qcProtocolParameters)
      .where(eq(qcProtocolParameters.protocolId, protocolId));
    if (existingParams.length > 0) continue;

    for (let i = 0; i < pd.parameters.length; i++) {
      const param = pd.parameters[i];
      if (!param) continue;
      await db.insert(qcProtocolParameters).values({
        protocolId,
        stageGroup: param.stageGroup,
        seqNo: i + 1,
        parameterName: param.parameterName,
        testMethod: param.testMethod,
        evalType: param.evalType,
        minValue: param.minValue,
        maxValue: param.maxValue,
        unit: param.unit,
        isCritical: param.isCritical,
      });
    }
  }

  // Seed ISO 13485 Calibration Instruments & Controlled QMS Documents
  const calSeed = [
    {
      code: "CAL-2612-0001",
      name: "Máy đo an toàn điện thiết bị y tế Fluke ESA615",
      model: "Fluke Biomedical ESA615",
      serialNo: "FLK-ESA615-2026A",
      measurementRange: "0 – 250 VAC / Dòng rò 0 – 20 mA / Cách điện 500V",
      calibrationCertNo: "QUATEST3-2026-08812",
      calibrationLab: "Trung tâm Kỹ thuật Tiêu chuẩn Đo lường Chất lượng 3 (QUATEST 3)",
      lastCalibratedDate: "2026-06-15",
      nextCalibrationDate: "2027-06-15",
      locationName: "Phòng QC Nhà máy KCN Lộc Giang, Tây Ninh",
      status: "VALID",
      createdBy: admin.id,
    },
    {
      code: "CAL-2612-0002",
      name: "Bộ hiệu chuẩn nhiệt độ Block PCR 15 kênh MTAS-15",
      model: "DRIFTCON MTAS-15",
      serialNo: "MTAS15-96W-2026",
      measurementRange: "0.0°C – 110.0°C (Độ không đảm bảo đo ±0.03°C)",
      calibrationCertNo: "VMI-2026-04419",
      calibrationLab: "Viện Đo lường Việt Nam (VMI)",
      lastCalibratedDate: "2026-01-10",
      nextCalibrationDate: "2026-12-20",
      locationName: "Phòng QC Nhà máy KCN Lộc Giang, Tây Ninh",
      status: "DUE_SOON",
      createdBy: admin.id,
    },
  ];
  for (const cal of calSeed) {
    await db.insert(calibrationInstruments).values(cal).onConflictDoNothing();
  }

  const pcrProductId = prodBySku.get("FG-LG-PCR96") ?? null;
  const docSeed = [
    {
      docCode: "SOP-QC-001",
      docType: "SOP",
      title: "Quy trình Kiểm soát Chất lượng Đầu vào (IQC), Trong sản xuất (IPQC) & Xuất xưởng (FQC)",
      revision: "Rev 2.0",
      effectiveDate: "2026-01-01",
      nextReviewDate: "2027-01-01",
      status: "EFFECTIVE",
      summary: "Áp dụng theo ISO 13485:2016 Điều khoản 7.4.3 & 8.2.6.",
      approvedBy: admin.id,
      approvedAt: new Date(),
      createdBy: admin.id,
    },
    {
      docCode: "DMR-PCR96-001",
      docType: "DMR",
      title: "Hồ sơ Tổng thể Sản xuất Thiết bị (DMR) — Máy Real-time PCR LG-PCR96",
      revision: "Rev 1.0",
      productId: pcrProductId,
      effectiveDate: "2026-03-01",
      nextReviewDate: "2027-03-01",
      status: "EFFECTIVE",
      summary: "Bao gồm Bản vẽ cơ khí, BOM chuẩn, Firmware v2.4, Quy trình lắp ráp WI & Tiêu chuẩn kiểm định QCP-PCR96-01.",
      approvedBy: admin.id,
      approvedAt: new Date(),
      createdBy: admin.id,
    },
    {
      docCode: "RISK-PCR96-14971",
      docType: "RISK_ISO14971",
      title: "Hồ sơ Quản lý Rủi ro Thiết bị Y tế (ISO 14971) — Máy Real-time PCR LG-PCR96",
      revision: "Rev 1.0",
      productId: pcrProductId,
      effectiveDate: "2026-03-01",
      nextReviewDate: "2027-03-01",
      status: "EFFECTIVE",
      summary: "Đánh giá FMEA an toàn điện IEC 61010-1, quá nhiệt nắp gia nhiệt, sai số quang học & biện pháp giảm thiểu rủi ro.",
      approvedBy: admin.id,
      approvedAt: new Date(),
      createdBy: admin.id,
    },
  ];
  for (const doc of docSeed) {
    await db.insert(qmsDocuments).values(doc).onConflictDoNothing();
  }

  console.log("QA seed completed! All 12 QA role accounts use password: QaTest@2026!");
}

seedQaData()
  .catch((err) => {
    console.error("QA seed failed:", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });
