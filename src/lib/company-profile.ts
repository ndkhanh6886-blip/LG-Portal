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

/**
 * Every alert code the alert engine (src/lib/alerts/alert-engine.ts) can emit. Personal notification
 * preferences are keyed by these exact codes, so this list must stay in sync with the engine.
 */
export const SYSTEM_ALERT_CATALOG = [
  { code: "CB01", module: "Kho & NVL", label: "Tồn kho dưới định mức tối thiểu" },
  { code: "CB02", module: "Kho & NVL", label: "Thiếu NVL để đáp ứng Phiếu đề xuất (PR)" },
  { code: "CB03", module: "Cung ứng", label: "Phiếu đề xuất (PR) quá hạn xử lý" },
  { code: "CB04", module: "Kho & NVL", label: "Bộ phận chưa xác nhận nhận NVL theo PG" },
  { code: "CB05", module: "Cung ứng", label: "Đề xuất bổ sung khi bộ phận còn NVL" },
  { code: "CB06", module: "Kho & NVL", label: "Bộ phận chưa cập nhật sử dụng NVL" },
  { code: "CB07", module: "Kho & NVL", label: "NVL / Hóa chất sắp hoặc đã hết hạn dùng" },
  { code: "CB08", module: "Kho & NVL", label: "Đến kỳ kiểm kê NVL tháng" },
  { code: "CB09", module: "Kho & NVL", label: "Bộ phận chưa kiểm kê NVL trong kỳ" },
  { code: "CB10", module: "Kho & NVL", label: "Chênh lệch kiểm kê NVL chờ Quản lý duyệt" },
  { code: "CB11", module: "Kho & NVL", label: "Bộ phận còn NVL dư chưa hoàn trả" },
  { code: "CB12", module: "Kho & NVL", label: "Phiếu hoàn trả NVL chưa được Kho nhập lại" },
  { code: "CB13", module: "Cung ứng", label: "Đơn mua hàng (PO) quá hạn giao" },
  { code: "CB14", module: "Kho & NVL", label: "Quá hạn kiểm kê cuối tháng" },
  { code: "CB16", module: "QC", label: "Lắp ráp hoàn chỉnh nhưng chưa QC" },
  { code: "CB17", module: "Kho & NVL", label: "Thành phẩm đạt QC chưa lập PN sản xuất" },
  { code: "CB18", module: "Kho & NVL", label: "Phiếu nhập chờ Kho xác nhận" },
  { code: "CB19", module: "QC", label: "Nhập kho vượt số lượng đạt QC" },
  { code: "CB20", module: "Kho & NVL", label: "Thiếu truy xuất Lot / Serial" },
  { code: "CB21", module: "Lắp ráp", label: "Lệnh sản xuất (LSX) chưa hoàn tất" },
  { code: "ACC_OVERDUE_AR", module: "Kế toán", label: "Công nợ phải thu (AR) quá hạn" },
  { code: "ACC_OVERDUE_AP", module: "Kế toán", label: "Công nợ phải trả NCC (AP) quá hạn" },
  { code: "ACC_DUE_SOON_AR", module: "Kế toán", label: "Công nợ phải thu sắp đến hạn" },
  { code: "ACC_DUE_SOON_AP", module: "Kế toán", label: "Công nợ phải trả sắp đến hạn" },
  { code: "ACC_MISSING_DUE_DATE", module: "Kế toán", label: "Công nợ thiếu hạn thanh toán" },
  { code: "ACC_UNCONFIRMED_PAYMENT", module: "Kế toán", label: "Chứng từ thanh toán chờ xác nhận" },
  { code: "ACC_INVOICE_MISMATCH", module: "Kế toán", label: "Sai lệch giá trị hóa đơn" },
  { code: "LEG_REG_EXPIRING", module: "Pháp chế", label: "Giấy phép TBYT / ISO / CO-CQ sắp hết hạn" },
  { code: "LEG_CONTRACT_EXPIRING", module: "Pháp chế", label: "Hợp đồng / NDA sắp hết hạn" },
  { code: "APP_DEMO_OVERDUE", module: "Application", label: "Thiết bị Demo quá hạn thu hồi" },
] as const;
