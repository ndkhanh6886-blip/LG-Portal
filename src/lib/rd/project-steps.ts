/** R&D 10-step Stage-Gate definitions (shared by API routes and tests). */
export const RD_10_STEPS = [
  {
    stepNo: 1,
    stepName: "Đề xuất sản phẩm (User Needs)",
    ownerRole: "SALES",
    requiresFile: false,
    deliverableHint: "Nhu cầu thị trường, thông số mục tiêu, đối thủ cạnh tranh.",
  },
  {
    stepNo: 2,
    stepName: "Đánh giá tính khả thi (APP)",
    ownerRole: "APP",
    requiresFile: false,
    deliverableHint: "Kết luận khả thi ứng dụng phòng Lab/lâm sàng & kỹ thuật.",
  },
  {
    stepNo: 3,
    stepName: "Lập kế hoạch nghiên cứu (Design Plan)",
    ownerRole: "RD_MANAGER",
    requiresFile: true,
    deliverableHint: "BẮT BUỘC đính kèm file Kế hoạch nghiên cứu (ngân sách, timeline, nhân sự).",
  },
  {
    stepNo: 4,
    stepName: "Gate Review #1: Duyệt kế hoạch",
    ownerRole: "MANAGER",
    requiresFile: false,
    deliverableHint: "Quản lý / BGĐ đánh giá phê duyệt hoặc yêu cầu chỉnh sửa lùi về B3.",
  },
  {
    stepNo: 5,
    stepName: "Thiết kế (Design Input & Output)",
    ownerRole: "RD",
    requiresFile: true,
    deliverableHint: "BẮT BUỘC đính kèm bản vẽ cơ khí, sơ đồ mạch điện, đặc tả firmware.",
  },
  {
    stepNo: 6,
    stepName: "Báo cáo Lý thuyết & Rủi ro (ISO 14971)",
    ownerRole: "RD",
    requiresFile: true,
    deliverableHint: "BẮT BUỘC đính kèm Báo cáo lý thuyết & phân tích rủi ro FMEA.",
  },
  {
    stepNo: 7,
    stepName: "Đề xuất NVL thử nghiệm (PR)",
    ownerRole: "PROCUREMENT",
    requiresFile: false,
    deliverableHint: "Ghi nhận mã PR mua NVL/linh kiện mẫu thử liên kết Cung ứng.",
  },
  {
    stepNo: 8,
    stepName: "Thực nghiệm mẫu thử (Verification)",
    ownerRole: "RD",
    requiresFile: true,
    deliverableHint: "BẮT BUỘC đính kèm kết quả đo kiểm xác minh mẫu thử (Prototype Verification).",
  },
  {
    stepNo: 9,
    stepName: "Báo cáo Thẩm định (Validation)",
    ownerRole: "RD",
    requiresFile: true,
    deliverableHint: "BẮT BUỘC đính kèm Báo cáo thẩm định thực nghiệm trên mẫu thực / phòng Lab.",
  },
  {
    stepNo: 10,
    stepName: "Tổng kết & Chuyển giao (Design Transfer)",
    ownerRole: "RD_MANAGER",
    requiresFile: false,
    deliverableHint:
      "BẮT BUỘC hoàn tất 5 hạng mục DMR chuyển giao sang Lắp ráp, QC, Pháp chế, Kinh doanh & APP.",
  },
] as const;
