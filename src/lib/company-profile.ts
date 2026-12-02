export interface CompanyProfile {
  companyNameVi: string;
  companyNameEn: string;
  taxCode: string;
  headOfficeAddress: string;
  factoryAddress: string;
  hotline: string;
  email: string;
  website: string;
  bankAccount: string;
  bankName: string;
  legalRepresentative: string;
  representativeTitle: string;
}

export const DEFAULT_COMPANY_PROFILE: CompanyProfile = {
  companyNameVi: "CÔNG TY TNHH KHOA HỌC LỘC GIANG",
  companyNameEn: "LOC GIANG SCIENCE CO., LTD.",
  taxCode: "0316888999",
  headOfficeAddress: "53 Đường 26, Phường An Lạc, TP. Hồ Chí Minh",
  factoryAddress: "Lô CNOI.I, Đường T5-2, Khu CNOI, KCN Lộc Giang, Tỉnh Tây Ninh",
  hotline: "(+84) 963 160 771",
  email: "info@locgiangscience.com",
  website: "https://locgiangscience.com",
  bankAccount: "102888999666",
  bankName: "Ngân hàng TMCP Ngoại thương Việt Nam (Vietcombank) — CN TP.HCM",
  legalRepresentative: "Ông Nguyễn Văn Giám Đốc",
  representativeTitle: "Giám đốc",
};

export const SYSTEM_ALERT_CATALOG = [
  { code: "CB01_MIN_STOCK", module: "Kho & NVL", label: "Tồn kho xuống dưới mức tối thiểu" },
  { code: "CB02_EXPIRY_SOON", module: "Kho & NVL", label: "NVL / Hóa chất sắp hết hạn sử dụng" },
  { code: "CB05_PO_OVERDUE", module: "Cung ứng", label: "Đơn mua hàng (PO) quá hạn giao NCC" },
  { code: "CB07_PR_PENDING", module: "Cung ứng", label: "Phiếu đề xuất (PR) chờ Quản lý duyệt" },
  { code: "CB10_SO_COMP_PENDING", module: "Kinh doanh", label: "Đơn hàng bù chờ Quản lý phê duyệt" },
  { code: "CB14_LSX_PENDING", module: "Lắp ráp", label: "Lệnh sản xuất (LSX) chờ Quản lý duyệt" },
  { code: "CB19_QC_HANDOVER", module: "QC", label: "Thành phẩm đạt QC chờ bàn giao nhập kho" },
  { code: "CB20_RMA_QC_GATE", module: "QC", label: "Hàng khách trả (RMA) chờ QC kiểm định" },
  { code: "CB21_AR_OVERDUE", module: "Kế toán", label: "Công nợ phải thu khách hàng (AR) quá hạn" },
  { code: "CB22_AP_OVERDUE", module: "Kế toán", label: "Công nợ phải trả NCC (AP) sắp/quá hạn" },
  { code: "CB23_LEGAL_EXPIRY", module: "Pháp chế", label: "Giấy phép TBYT / ISO / Hợp đồng sắp hết hạn" },
  { code: "CB24_DEMO_OVERDUE", module: "Application", label: "Thiết bị Demo quá hạn thu hồi từ KH" },
] as const;
