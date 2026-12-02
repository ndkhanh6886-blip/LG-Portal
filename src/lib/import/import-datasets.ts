export type ImportDatasetKey =
  | "products"
  | "customers"
  | "suppliers"
  | "partner_contacts"
  | "supplier_products"
  | "bom"
  | "opening_stock"
  | "calibration_instruments";

export interface ImportColumnDef {
  key: string;
  header: string;
  required: boolean;
  example: string;
  notes: string;
  width?: number;
}

export interface ImportDatasetDef {
  key: ImportDatasetKey;
  label: string;
  category: string;
  description: string;
  fileName: string;
  columns: ImportColumnDef[];
  sampleRows: Record<string, string | number>[];
}

export const IMPORT_DATASETS: ImportDatasetDef[] = [
  {
    key: "products",
    label: "Hàng hóa / Thiết bị / NVL / Dịch vụ",
    category: "Danh mục",
    description:
      "Thêm mới hoặc cập nhật hàng loạt thiết bị thành phẩm, linh kiện NVL, máy Demo, hàng OEM và dịch vụ theo mã SKU.",
    fileName: "Mau_Nhap_HangHoa_LocGiang.xlsx",
    columns: [
      { key: "sku", header: "Mã SKU*", required: true, example: "FG-LG-PCR96", notes: "Mã duy nhất (tự động viết hoa). Nếu đã có sẽ cập nhật thông tin.", width: 20 },
      { key: "name", header: "Tên sản phẩm / NVL*", required: true, example: "Máy Real-time PCR LG-PCR96", notes: "Tên đầy đủ hiển thị trên báo giá & chứng từ.", width: 34 },
      { key: "itemGroup", header: "Nhóm hàng*", required: true, example: "FINISHED_GOOD", notes: "Chỉ nhận: NVL | FINISHED_GOOD | OEM | DEMO | RD_EQUIPMENT | SERVICE", width: 18 },
      { key: "unit", header: "Đơn vị tính", required: false, example: "Máy", notes: "Mặc định: Cái", width: 14 },
      { key: "minStockQty", header: "Tồn tối thiểu", required: false, example: "2", notes: "Số >= 0 để hệ thống cảnh báo thiếu tồn kho.", width: 15 },
      { key: "defaultPrice", header: "Đơn giá mặc định (VNĐ)", required: false, example: "185000000", notes: "Số >= 0, không cần dấu phẩy.", width: 22 },
      { key: "requiresLotSerial", header: "Quản lý Lot/Serial (CO/KHONG)", required: false, example: "CO", notes: "Nhập CO hoặc KHONG. Bắt buộc CO với thiết bị y tế/NVL theo lô.", width: 26 },
      { key: "manufacturer", header: "Hãng sản xuất", required: false, example: "Lộc Giang Science", notes: "Tùy chọn, dùng in Báo giá/SO/CQ.", width: 22 },
      { key: "originCountry", header: "Xuất xứ", required: false, example: "Việt Nam", notes: "Tùy chọn.", width: 16 },
      { key: "warrantyMonths", header: "Bảo hành (tháng)", required: false, example: "12", notes: "Số nguyên >= 0 (mặc định 12).", width: 18 },
      { key: "specs", header: "Thông số kỹ thuật", required: false, example: "96 giếng, 5 kênh màu FAM/HEX/ROX/CY5", notes: "Hiển thị trên Báo giá A4 và Hợp đồng.", width: 34 },
      { key: "standardAccessories", header: "Phụ kiện tiêu chuẩn", required: false, example: "Dây nguồn, HDSD, USB phần mềm", notes: "Danh sách phụ kiện đi kèm máy.", width: 30 },
    ],
    sampleRows: [
      {
        sku: "FG-LG-CENT15K",
        name: "Máy ly tâm lạnh tốc độ cao LG-15K",
        itemGroup: "FINISHED_GOOD",
        unit: "Máy",
        minStockQty: 2,
        defaultPrice: 95000000,
        requiresLotSerial: "CO",
        manufacturer: "Lộc Giang Science",
        originCountry: "Việt Nam",
        warrantyMonths: 18,
        specs: "Tốc độ tối đa 15.000 rpm, buồng lạnh -20°C đến 40°C",
        standardAccessories: "Rotor 24x1.5ml, dây nguồn, HDSD tiếng Việt",
      },
      {
        sku: "NVL-SENSOR-PT100",
        name: "Cảm biến nhiệt độ chính xác cao PT100",
        itemGroup: "NVL",
        unit: "Cái",
        minStockQty: 50,
        defaultPrice: 450000,
        requiresLotSerial: "CO",
        manufacturer: "Heraeus",
        originCountry: "Đức",
        warrantyMonths: 12,
        specs: "Độ chính xác ±0.05°C, dải đo -50 đến 250°C",
        standardAccessories: "",
      },
    ],
  },
  {
    key: "customers",
    label: "Danh sách Khách hàng (Bệnh viện / Lab)",
    category: "Đối tác",
    description:
      "Nhập hàng loạt khách hàng (Bệnh viện, Viện nghiên cứu, Trung tâm xét nghiệm) kèm thông tin người liên hệ chính.",
    fileName: "Mau_Nhap_KhachHang_LocGiang.xlsx",
    columns: [
      { key: "code", header: "Mã KH*", required: true, example: "KH-BV115", notes: "Mã khách hàng duy nhất (tự viết hoa). Trùng mã sẽ cập nhật.", width: 18 },
      { key: "name", header: "Tên khách hàng*", required: true, example: "Bệnh viện Nhân dân 115", notes: "Tên đầy đủ xuất hóa đơn/hợp đồng.", width: 34 },
      { key: "taxCode", header: "Mã số thuế", required: false, example: "0301999888", notes: "MST doanh nghiệp / đơn vị.", width: 18 },
      { key: "address", header: "Địa chỉ", required: false, example: "527 Sư Vạn Hạnh, Q.10, TP.HCM", notes: "Địa chỉ trụ sở / giao hàng.", width: 36 },
      { key: "paymentTermDays", header: "Hạn thanh toán (ngày)", required: false, example: "30", notes: "Số nguyên >= 0 (mặc định 30).", width: 20 },
      { key: "contactName", header: "Người liên hệ chính", required: false, example: "ThS. Nguyễn Văn Minh", notes: "Tự động lưu vào danh bạ người liên hệ.", width: 24 },
      { key: "contactPosition", header: "Chức vụ", required: false, example: "Trưởng khoa Xét nghiệm", notes: "Chức vụ người liên hệ chính.", width: 22 },
      { key: "contactPhone", header: "SĐT liên hệ", required: false, example: "0909123456", notes: "Số điện thoại.", width: 18 },
      { key: "contactEmail", header: "Email liên hệ", required: false, example: "minh.nv@bv115.vn", notes: "Email hợp lệ.", width: 26 },
    ],
    sampleRows: [
      {
        code: "KH-BV115",
        name: "Bệnh viện Nhân dân 115 — Khoa Xét nghiệm",
        taxCode: "0301999888",
        address: "527 Sư Vạn Hạnh, P.12, Q.10, TP.HCM",
        paymentTermDays: 30,
        contactName: "ThS. Nguyễn Văn Minh",
        contactPosition: "Trưởng khoa Xét nghiệm",
        contactPhone: "0909123456",
        contactEmail: "minh.nv@bv115.vn",
      },
    ],
  },
  {
    key: "suppliers",
    label: "Danh sách Nhà cung cấp & Gia công (NCC)",
    category: "Đối tác",
    description:
      "Nhập hàng loạt Nhà cung cấp nguyên vật liệu, linh kiện OEM và đối tác gia công cơ khí/PCBA.",
    fileName: "Mau_Nhap_NhaCungCap_LocGiang.xlsx",
    columns: [
      { key: "code", header: "Mã NCC*", required: true, example: "NCC-CNC-SAIGON", notes: "Mã NCC duy nhất (tự viết hoa). Trùng mã sẽ cập nhật.", width: 20 },
      { key: "name", header: "Tên nhà cung cấp*", required: true, example: "Công ty TNHH Cơ khí Chính xác Sài Gòn", notes: "Tên đầy đủ của NCC.", width: 34 },
      { key: "taxCode", header: "Mã số thuế", required: false, example: "0312345678", notes: "MST nhà cung cấp.", width: 18 },
      { key: "address", header: "Địa chỉ", required: false, example: "KCN Tân Bình, Q. Tân Phú, TP.HCM", notes: "Địa chỉ xưởng/văn phòng.", width: 34 },
      { key: "paymentTermDays", header: "Hạn thanh toán (ngày)", required: false, example: "30", notes: "Số nguyên >= 0 (mặc định 30).", width: 20 },
      { key: "contactName", header: "Người liên hệ chính", required: false, example: "Trần Quốc Bảo", notes: "Tự động lưu vào danh bạ người liên hệ.", width: 24 },
      { key: "contactPhone", header: "SĐT liên hệ", required: false, example: "0918765432", notes: "Số điện thoại.", width: 18 },
      { key: "contactEmail", header: "Email liên hệ", required: false, example: "bao.tq@cncsaigon.vn", notes: "Email báo giá / đặt hàng.", width: 26 },
    ],
    sampleRows: [
      {
        code: "NCC-CNC-SAIGON",
        name: "Công ty TNHH Cơ khí Chính xác Sài Gòn",
        taxCode: "0312345678",
        address: "Lô II-3 KCN Tân Bình, TP.HCM",
        paymentTermDays: 30,
        contactName: "Trần Quốc Bảo",
        contactPhone: "0918765432",
        contactEmail: "bao.tq@cncsaigon.vn",
      },
    ],
  },
  {
    key: "partner_contacts",
    label: "Danh bạ Người liên hệ (KH & NCC)",
    category: "Đối tác",
    description:
      "Nhập nhiều người liên hệ cho từng Khách hàng hoặc Nhà cung cấp đã có trong hệ thống.",
    fileName: "Mau_Nhap_NguoiLienHe_LocGiang.xlsx",
    columns: [
      { key: "partnerCode", header: "Mã đối tác (KH/NCC)*", required: true, example: "KH-BVCHORAY", notes: "Mã KH hoặc NCC đã tồn tại trên hệ thống.", width: 22 },
      { key: "fullName", header: "Họ tên người liên hệ*", required: true, example: "CN. Lê Thị Thu Hà", notes: "Họ tên đầy đủ.", width: 26 },
      { key: "position", header: "Chức vụ / Phòng ban", required: false, example: "Phụ trách Vật tư Thiết bị", notes: "VD: Trưởng khoa, Kế toán, Mua hàng...", width: 24 },
      { key: "phone", header: "Số điện thoại", required: false, example: "0908555666", notes: "Số điện thoại liên hệ.", width: 18 },
      { key: "email", header: "Email", required: false, example: "ha.ltt@choray.vn", notes: "Địa chỉ email.", width: 26 },
      { key: "isPrimary", header: "Liên hệ chính (CO/KHONG)", required: false, example: "KHONG", notes: "Nhập CO hoặc KHONG.", width: 22 },
      { key: "notes", header: "Ghi chú", required: false, example: "Phụ trách tiếp nhận hàng & lịch lắp đặt", notes: "Ghi chú thêm.", width: 32 },
    ],
    sampleRows: [
      {
        partnerCode: "KH-BVCHORAY",
        fullName: "CN. Lê Thị Thu Hà",
        position: "Phòng Vật tư Trang thiết bị Y tế",
        phone: "0908555666",
        email: "ha.ltt@choray.vn",
        isPrimary: "KHONG",
        notes: "Liên hệ khi giao hàng và làm hồ sơ nghiệm thu",
      },
    ],
  },
  {
    key: "supplier_products",
    label: "Bảng giá NVL & Gia công theo NCC",
    category: "Cung ứng",
    description:
      "Gán danh sách mã NVL/linh kiện mà từng Nhà cung cấp cung ứng hoặc nhận gia công kèm đơn giá, Lead time & MOQ.",
    fileName: "Mau_Nhap_BangGiaNCC_LocGiang.xlsx",
    columns: [
      { key: "supplierCode", header: "Mã NCC*", required: true, example: "NCC-THERMO-VN", notes: "Mã NCC đã tồn tại trên hệ thống.", width: 20 },
      { key: "productSku", header: "Mã SKU NVL / Linh kiện*", required: true, example: "NVL-PELTIER-96", notes: "Mã SKU đã tồn tại trong Danh mục.", width: 24 },
      { key: "supplyMode", header: "Hình thức*", required: true, example: "SUPPLY_NVL", notes: "Chỉ nhận: SUPPLY_NVL (Cung cấp NVL) hoặc SUBCONTRACT (Gia công).", width: 18 },
      { key: "unitPrice", header: "Đơn giá (VNĐ)", required: false, example: "1850000", notes: "Số >= 0.", width: 18 },
      { key: "leadTimeDays", header: "Lead time (ngày)", required: false, example: "10", notes: "Thời gian giao hàng dự kiến (số nguyên >= 0).", width: 18 },
      { key: "moq", header: "SL đặt tối thiểu (MOQ)", required: false, example: "5", notes: "Số > 0 (mặc định 1).", width: 20 },
      { key: "notes", header: "Ghi chú", required: false, example: "Báo giá Q4/2026, giao tại kho Tây Ninh", notes: "Điều kiện giao hàng / chất lượng.", width: 32 },
    ],
    sampleRows: [
      {
        supplierCode: "NCC-THERMO-VN",
        productSku: "NVL-PELTIER-96",
        supplyMode: "SUPPLY_NVL",
        unitPrice: 1850000,
        leadTimeDays: 10,
        moq: 5,
        notes: "Kèm COA theo từng lô nhập",
      },
    ],
  },
  {
    key: "bom",
    label: "Định mức Nguyên vật liệu sản xuất (BOM)",
    category: "Sản xuất & MRP",
    description:
      "Nhập đồng loạt cấu trúc BOM (Thành phẩm cha → các linh kiện NVL con, định mức, hao hụt, nguồn cung ứng).",
    fileName: "Mau_Nhap_BOM_LocGiang.xlsx",
    columns: [
      { key: "parentSku", header: "SKU Thành phẩm cha*", required: true, example: "FG-LG-PCR96", notes: "Mã SKU thành phẩm đã tồn tại.", width: 22 },
      { key: "bomVersion", header: "Phiên bản BOM", required: false, example: "V1", notes: "Mặc định: V1.", width: 16 },
      { key: "componentSku", header: "SKU Linh kiện / NVL con*", required: true, example: "NVL-PELTIER-96", notes: "Mã SKU linh kiện con đã tồn tại (khác SKU cha).", width: 24 },
      { key: "qtyPerUnit", header: "Định mức / 1 SP*", required: true, example: "1", notes: "Số > 0.", width: 18 },
      { key: "scrapRatePct", header: "Tỷ lệ hao hụt (%)", required: false, example: "2", notes: "Số từ 0 đến 100 (mặc định 0).", width: 18 },
      { key: "supplySource", header: "Nguồn cung ứng", required: false, example: "PURCHASE", notes: "Chỉ nhận: PURCHASE | IN_HOUSE | SUBCONTRACT (mặc định PURCHASE).", width: 18 },
      { key: "subcontractorCode", header: "Mã NCC gia công", required: false, example: "", notes: "Tùy chọn, dùng khi nguồn là SUBCONTRACT.", width: 20 },
      { key: "unitProcessingFee", header: "Phí gia công/đv (VNĐ)", required: false, example: "0", notes: "Số >= 0.", width: 20 },
      { key: "notes", header: "Ghi chú", required: false, example: "Khối gia nhiệt Peltier chính", notes: "Ghi chú kỹ thuật.", width: 28 },
    ],
    sampleRows: [
      {
        parentSku: "FG-LG-PCR96",
        bomVersion: "V1",
        componentSku: "NVL-PELTIER-96",
        qtyPerUnit: 1,
        scrapRatePct: 2,
        supplySource: "PURCHASE",
        subcontractorCode: "",
        unitProcessingFee: 0,
        notes: "Khối nhiệt 96 giếng chuẩn",
      },
    ],
  },
  {
    key: "opening_stock",
    label: "Tồn kho đầu kỳ (Kho tổng theo Lot/Serial)",
    category: "Kho & NVL",
    description:
      "Nhập số dư tồn kho đầu kỳ vào Sổ cái Kho tổng (ACID, tự động kiểm tra quy tắc Lot/Serial CB20).",
    fileName: "Mau_Nhap_TonKhoDauKy_LocGiang.xlsx",
    columns: [
      { key: "productSku", header: "Mã SKU*", required: true, example: "NVL-PELTIER-96", notes: "Mã SKU đã tồn tại trong hệ thống.", width: 22 },
      { key: "locationCode", header: "Mã Kho / Vị trí*", required: true, example: "WH-TN", notes: "Mã kho đã có (VD: WH-HCM, WH-TN, WH-DEMO).", width: 18 },
      { key: "qty", header: "Số lượng nhập đầu kỳ*", required: true, example: "25", notes: "Số > 0.", width: 22 },
      { key: "lotCode", header: "Số LOT", required: false, example: "LOT-INIT-2612", notes: "Bắt buộc có Lot hoặc Serial nếu mã hàng bật quản lý Lot/Serial.", width: 20 },
      { key: "serialNo", header: "Số Serial", required: false, example: "", notes: "Dùng cho thành phẩm/máy móc quản lý theo từng Serial.", width: 22 },
      { key: "expiryDate", header: "Hạn sử dụng (YYYY-MM-DD)", required: false, example: "2028-12-31", notes: "Định dạng YYYY-MM-DD (để trống nếu không có HSD).", width: 24 },
      { key: "notes", header: "Ghi chú", required: false, example: "Kiểm kê tồn kho đầu kỳ chuyển hệ thống", notes: "Lưu vào Sổ cái kho.", width: 32 },
    ],
    sampleRows: [
      {
        productSku: "NVL-PELTIER-96",
        locationCode: "WH-TN",
        qty: 25,
        lotCode: "LOT-INIT-2612",
        serialNo: "",
        expiryDate: "",
        notes: "Tồn kho đầu kỳ nhà máy Tây Ninh",
      },
    ],
  },
  {
    key: "calibration_instruments",
    label: "Thiết bị đo & Lịch hiệu chuẩn (ISO 13485 7.6)",
    category: "QC & ISO 13485",
    description:
      "Nhập danh sách thiết bị đo lường kiểm định (nhiệt kế chuẩn, thiết bị đo an toàn điện...) và hạn hiệu chuẩn.",
    fileName: "Mau_Nhap_HieuChuanThietBiDo_LocGiang.xlsx",
    columns: [
      { key: "code", header: "Mã thiết bị đo*", required: true, example: "CAL-TEMP-01", notes: "Mã duy nhất (tự viết hoa). Trùng mã sẽ cập nhật.", width: 18 },
      { key: "name", header: "Tên thiết bị đo*", required: true, example: "Nhiệt kế chuẩn hồng ngoại & tiếp xúc Fluke", notes: "Tên thiết bị đo kiểm.", width: 34 },
      { key: "model", header: "Model", required: false, example: "Fluke 52 II", notes: "Model nhà sản xuất.", width: 18 },
      { key: "serialNo", header: "Số Serial*", required: true, example: "FLK-52II-8891", notes: "Số Serial in trên máy đo.", width: 20 },
      { key: "measurementRange", header: "Dải đo", required: false, example: "-200°C đến 1372°C (±0.05%)", notes: "Dải đo & sai số chuẩn.", width: 26 },
      { key: "calibrationCertNo", header: "Số GCN hiệu chuẩn", required: false, example: "QUATEST3-2026-0881", notes: "Số giấy chứng nhận hiệu chuẩn.", width: 22 },
      { key: "calibrationLab", header: "Đơn vị hiệu chuẩn", required: false, example: "QUATEST 3", notes: "Trung tâm hiệu chuẩn (ISO/IEC 17025).", width: 22 },
      { key: "lastCalibratedDate", header: "Ngày HC gần nhất (YYYY-MM-DD)", required: false, example: "2026-06-15", notes: "Định dạng YYYY-MM-DD.", width: 26 },
      { key: "nextCalibrationDate", header: "Hạn HC kế tiếp* (YYYY-MM-DD)", required: true, example: "2027-06-15", notes: "Bắt buộc, định dạng YYYY-MM-DD.", width: 26 },
      { key: "locationName", header: "Vị trí sử dụng", required: false, example: "Phòng QC Nhà máy Tây Ninh", notes: "Nơi lưu giữ & sử dụng.", width: 26 },
      { key: "notes", header: "Ghi chú", required: false, example: "Dùng kiểm định sai số nhiệt Block PCR", notes: "Ghi chú thêm.", width: 30 },
    ],
    sampleRows: [
      {
        code: "CAL-TEMP-01",
        name: "Nhiệt kế tiếp xúc độ chính xác cao Fluke 52 II",
        model: "Fluke 52 II",
        serialNo: "FLK-52II-8891",
        measurementRange: "-200°C đến 1372°C",
        calibrationCertNo: "QUATEST3-2026-0881",
        calibrationLab: "QUATEST 3",
        lastCalibratedDate: "2026-06-15",
        nextCalibrationDate: "2027-06-15",
        locationName: "Phòng QC Nhà máy Tây Ninh",
        notes: "Dùng đo kiểm sai số nhiệt máy PCR",
      },
    ],
  },
];

export function getImportDataset(key: string): ImportDatasetDef | null {
  return IMPORT_DATASETS.find((d) => d.key === key) ?? null;
}
