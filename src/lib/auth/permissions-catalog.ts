export interface PermissionDef {
  code: string;
  module: string;
  description: string;
}

export const PERMISSIONS_CATALOG: PermissionDef[] = [
  // Catalog
  { code: "catalog.product.read", module: "catalog", description: "Xem danh mục hàng hóa" },
  { code: "catalog.product.write", module: "catalog", description: "Tạo/sửa danh mục hàng hóa" },
  { code: "catalog.partner.read", module: "catalog", description: "Xem khách hàng & NCC" },
  { code: "catalog.partner.write", module: "catalog", description: "Tạo/sửa khách hàng & NCC" },

  // Sales
  { code: "sales.qt.read", module: "sales", description: "Xem báo giá (QT)" },
  { code: "sales.qt.write", module: "sales", description: "Tạo/sửa/nhân đôi báo giá" },
  { code: "sales.so.read", module: "sales", description: "Xem đơn hàng (SO)" },
  { code: "sales.so.write", module: "sales", description: "Tạo/sửa đơn hàng (SO)" },
  { code: "sales.so.approve", module: "sales", description: "Duyệt đơn hàng bù / demo / ngoại lệ" },

  // Procurement
  { code: "procurement.pr.read", module: "procurement", description: "Xem phiếu đề xuất (PR)" },
  { code: "procurement.pr.write", module: "procurement", description: "Lập phiếu đề xuất (PR)" },
  { code: "procurement.pr.approve", module: "procurement", description: "Quản lý duyệt PR" },
  { code: "procurement.po.read", module: "procurement", description: "Xem đơn mua hàng (PO)" },
  { code: "procurement.po.write", module: "procurement", description: "Lập/sửa/nhân đôi PO" },
  { code: "procurement.po.approve", module: "procurement", description: "Quản lý duyệt PO" },

  // Warehouse
  { code: "warehouse.stock.read", module: "warehouse", description: "Xem tồn kho & sổ cái" },
  { code: "warehouse.pn.create", module: "warehouse", description: "Lập phiếu nhập kho (PN)" },
  { code: "warehouse.pn.confirm", module: "warehouse", description: "Kho xác nhận thực nhập (cộng tồn)" },
  { code: "warehouse.pg.create", module: "warehouse", description: "Lập & phát hành phiếu xuất (PG)" },
  { code: "warehouse.pg.cancel", module: "warehouse", description: "Hủy PG có thẩm quyền (Quản lý/Admin)" },
  { code: "warehouse.dept_nvl.manage", module: "warehouse", description: "Tiếp nhận, sử dụng, kiểm kê, hoàn trả NVL tại phòng" },
  { code: "warehouse.stocktake.approve", module: "warehouse", description: "Quản lý duyệt chênh lệch kiểm kê" },

  // Assembly & Production
  { code: "assembly.lsx.read", module: "assembly", description: "Xem lệnh sản xuất (LSX)" },
  { code: "assembly.lsx.write", module: "assembly", description: "Lập & cập nhật tiến độ lắp ráp" },
  { code: "assembly.lsx.approve", module: "assembly", description: "Quản lý duyệt lệnh sản xuất (LSX)" },

  // R&D
  { code: "rd.project.read", module: "rd", description: "Xem đề tài R&D" },
  { code: "rd.project.write", module: "rd", description: "Thực hiện & báo cáo R&D" },
  { code: "rd.project.approve", module: "rd", description: "Quản lý duyệt kế hoạch R&D" },

  // QC
  { code: "qc.inspection.read", module: "qc", description: "Xem hồ sơ QC" },
  { code: "qc.inspection.write", module: "qc", description: "Ghi nhận kết quả QC thành phẩm & RMA trước nhập kho" },
  { code: "qc.pn.handover", module: "qc", description: "Bàn giao PN sản xuất / Demo / RMA đạt QC cho Kho" },

  // Accounting
  { code: "accounting.invoice.read", module: "accounting", description: "Xem hóa đơn" },
  { code: "accounting.invoice.write", module: "accounting", description: "Xuất/điều chỉnh hóa đơn theo PGH" },
  { code: "accounting.debt.read", module: "accounting", description: "Xem công nợ KH/NCC (có scoping theo quyền)" },
  { code: "accounting.debt.read_all", module: "accounting", description: "Xem toàn bộ công nợ công ty" },
  { code: "accounting.payment.write", module: "accounting", description: "Ghi nhận & xác nhận thanh toán" },

  // Legal (Pháp chế)
  { code: "legal.registry.read", module: "legal", description: "Xem trạng thái pháp lý TBYT" },
  { code: "legal.registry.write", module: "legal", description: "Quản lý hồ sơ pháp lý TBYT / ISO / CO-CQ" },
  { code: "legal.contract.read", module: "legal", description: "Xem hợp đồng & hồ sơ thầu" },
  { code: "legal.contract.write", module: "legal", description: "Rà soát & phê duyệt pháp lý hợp đồng" },
  { code: "legal.file.download", module: "legal", description: "Tải file mật của Pháp chế" },

  // Application (APP)
  { code: "app.ticket.read", module: "app", description: "Xem phiếu Demo & Xử lý sự cố" },
  { code: "app.ticket.propose", module: "app", description: "Đề xuất Demo / Sự cố (Bước 1)" },
  { code: "app.ticket.execute", module: "app", description: "Lập kế hoạch, triển khai & báo cáo (APP)" },
  { code: "app.ticket.approve", module: "app", description: "Quản lý duyệt kế hoạch Demo / Sự cố" },
  { code: "app.feasibility.write", module: "app", description: "APP đánh giá tính khả thi R&D (Bước 2)" },

  // Admin & Audit
  { code: "admin.users.manage", module: "admin", description: "Quản lý tài khoản & phân quyền" },
  { code: "admin.settings.manage", module: "admin", description: "Cấu hình hệ thống & cảnh báo" },
  { code: "admin.audit.read", module: "admin", description: "Xem nhật ký kiểm toán" },
];

export const DEPARTMENTS_SEED = [
  { code: "SALES", name: "Kinh doanh" },
  { code: "PROCUREMENT", name: "Cung ứng" },
  { code: "WAREHOUSE", name: "Kho" },
  { code: "ASSEMBLY", name: "Lắp ráp" },
  { code: "RD", name: "Nghiên cứu & Phát triển (R&D)" },
  { code: "QC", name: "Kiểm soát Chất lượng (QC)" },
  { code: "ACCOUNTING", name: "Kế toán" },
  { code: "LEGAL", name: "Pháp chế" },
  { code: "APP", name: "Application (APP)" },
  { code: "BOD", name: "Ban Giám Đốc" },
] as const;

export const LOCATIONS_SEED = [
  {
    code: "HO_HCMC",
    name: "Trụ sở chính (An Lạc, TP.HCM)",
    address: "53 Street 26, An Lac Ward, Ho Chi Minh City",
    locationType: "HEAD_OFFICE",
  },
  {
    code: "FAC_TAYNINH",
    name: "Nhà máy KCN Lộc Giang (Tây Ninh)",
    address: "Lot CNOI.I, T5-2 Road, CNOI Zone, Loc Giang Industrial Park, Tay Ninh Province",
    locationType: "FACTORY",
  },
] as const;

export const ROLE_PERMISSION_MATRIX: Record<string, { name: string; permissions: string[] }> = {
  ADMIN: {
    name: "Quản trị hệ thống",
    permissions: PERMISSIONS_CATALOG.map((p) => p.code),
  },
  BOD: {
    name: "Ban Giám Đốc",
    permissions: [
      "catalog.product.read",
      "catalog.partner.read",
      "sales.qt.read",
      "sales.so.read",
      "sales.so.approve",
      "procurement.pr.read",
      "procurement.pr.approve",
      "procurement.po.read",
      "procurement.po.approve",
      "warehouse.stock.read",
      "warehouse.stocktake.approve",
      "assembly.lsx.read",
      "assembly.lsx.approve",
      "rd.project.read",
      "rd.project.approve",
      "qc.inspection.read",
      "accounting.invoice.read",
      "accounting.debt.read",
      "accounting.debt.read_all",
      "legal.registry.read",
      "legal.contract.read",
      "legal.file.download",
      "app.ticket.read",
      "app.ticket.approve",
      "admin.audit.read",
    ],
  },
  MANAGER: {
    name: "Quản lý (Duyệt PR, LSX, PO, Kế hoạch APP)",
    permissions: [
      "catalog.product.read",
      "catalog.product.write",
      "catalog.partner.read",
      "sales.qt.read",
      "sales.so.read",
      "sales.so.approve",
      "procurement.pr.read",
      "procurement.pr.write",
      "procurement.pr.approve",
      "procurement.po.read",
      "procurement.po.approve",
      "warehouse.stock.read",
      "warehouse.pg.cancel",
      "warehouse.stocktake.approve",
      "assembly.lsx.read",
      "assembly.lsx.approve",
      "rd.project.read",
      "rd.project.approve",
      "qc.inspection.read",
      "accounting.debt.read",
      "legal.registry.read",
      "app.ticket.read",
      "app.ticket.approve",
      "admin.audit.read",
    ],
  },
  SALES_STAFF: {
    name: "Nhân viên Kinh doanh",
    permissions: [
      "catalog.product.read",
      "catalog.partner.read",
      "catalog.partner.write",
      "sales.qt.read",
      "sales.qt.write",
      "sales.so.read",
      "sales.so.write",
      "procurement.pr.read",
      "procurement.pr.write",
      "warehouse.stock.read",
      "accounting.debt.read",
      "legal.registry.read",
      "app.ticket.read",
      "app.ticket.propose",
    ],
  },
  PROCUREMENT_STAFF: {
    name: "Nhân viên Cung ứng",
    permissions: [
      "catalog.product.read",
      "catalog.partner.read",
      "catalog.partner.write",
      "procurement.pr.read",
      "procurement.po.read",
      "procurement.po.write",
      "warehouse.stock.read",
      "accounting.debt.read",
      "legal.registry.read",
    ],
  },
  WAREHOUSE_KEEPER: {
    name: "Thủ kho",
    permissions: [
      "catalog.product.read",
      "catalog.product.write",
      "catalog.partner.read",
      "sales.so.read",
      "procurement.pr.read",
      "procurement.po.read",
      "warehouse.stock.read",
      "warehouse.pn.create",
      "warehouse.pn.confirm",
      "warehouse.pg.create",
      "assembly.lsx.read",
      "qc.inspection.read",
      "app.ticket.read",
    ],
  },
  ASSEMBLY_STAFF: {
    name: "Kỹ thuật Lắp ráp",
    permissions: [
      "catalog.product.read",
      "sales.so.read",
      "procurement.pr.read",
      "procurement.pr.write",
      "procurement.po.read",
      "warehouse.dept_nvl.manage",
      "assembly.lsx.read",
      "assembly.lsx.write",
      "qc.inspection.read",
    ],
  },
  RD_ENGINEER: {
    name: "Kỹ sư R&D",
    permissions: [
      "catalog.product.read",
      "procurement.pr.read",
      "procurement.pr.write",
      "procurement.po.read",
      "warehouse.dept_nvl.manage",
      "assembly.lsx.read",
      "assembly.lsx.write",
      "rd.project.read",
      "rd.project.write",
      "legal.registry.read",
    ],
  },
  QC_ENGINEER: {
    name: "Kỹ sư QC",
    permissions: [
      "catalog.product.read",
      "sales.so.read",
      "procurement.pr.read",
      "procurement.pr.write",
      "warehouse.stock.read",
      "warehouse.dept_nvl.manage",
      "assembly.lsx.read",
      "qc.inspection.read",
      "qc.inspection.write",
      "qc.pn.handover",
      "legal.registry.read",
    ],
  },
  ACCOUNTANT: {
    name: "Kế toán",
    permissions: [
      "catalog.product.read",
      "catalog.partner.read",
      "sales.so.read",
      "procurement.po.read",
      "warehouse.stock.read",
      "accounting.invoice.read",
      "accounting.invoice.write",
      "accounting.debt.read",
      "accounting.debt.read_all",
      "accounting.payment.write",
      "legal.contract.read",
    ],
  },
  LEGAL_OFFICER: {
    name: "Chuyên viên Pháp chế",
    permissions: [
      "catalog.product.read",
      "catalog.partner.read",
      "sales.so.read",
      "procurement.po.read",
      "legal.registry.read",
      "legal.registry.write",
      "legal.contract.read",
      "legal.contract.write",
      "legal.file.download",
    ],
  },
  APP_ENGINEER: {
    name: "Kỹ sư Application (APP)",
    permissions: [
      "catalog.product.read",
      "catalog.partner.read",
      "sales.so.read",
      "procurement.pr.read",
      "procurement.pr.write",
      "warehouse.stock.read",
      "rd.project.read",
      "qc.inspection.read",
      "legal.registry.read",
      "app.ticket.read",
      "app.ticket.propose",
      "app.ticket.execute",
      "app.feasibility.write",
    ],
  },
};
