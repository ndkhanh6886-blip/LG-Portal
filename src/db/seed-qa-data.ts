import "dotenv/config";
import { eq } from "drizzle-orm";
import { db, pool } from "./index";
import {
  departments,
  locations,
  partners,
  products,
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
