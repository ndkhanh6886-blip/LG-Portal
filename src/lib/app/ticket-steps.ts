/** Application (APP) 6-step workflow definitions (shared by API routes and tests). */
export const APP_DEMO_6_STEPS = [
  {
    stepNo: 1,
    stepName: "Đề xuất Demo (Kinh doanh)",
    ownerRole: "SALES",
    requiresFile: false,
    deliverableHint: "Nhu cầu khách hàng, thiết bị đề xuất, kỳ vọng kỹ thuật.",
  },
  {
    stepNo: 2,
    stepName: "Lập kế hoạch Demo (APP)",
    ownerRole: "APP",
    requiresFile: false,
    deliverableHint: "Lịch triển khai, địa điểm phòng Lab, Serial máy Demo, vật tư chạy thử & hạn thu hồi.",
  },
  {
    stepNo: 3,
    stepName: "Gate Review: Duyệt kế hoạch (Quản lý)",
    ownerRole: "MANAGER",
    requiresFile: false,
    deliverableHint: "Quản lý / BGĐ phê duyệt kế hoạch Demo hoặc trả về B2 yêu cầu chỉnh sửa.",
  },
  {
    stepNo: 4,
    stepName: "Tiến hành Demo tại hiện trường (APP)",
    ownerRole: "APP",
    requiresFile: true,
    deliverableHint: "BẮT BUỘC tải lên Biên bản giao máy Demo / Ảnh kết quả chạy mẫu có xác nhận KH.",
  },
  {
    stepNo: 5,
    stepName: "Báo cáo sau Demo & Thu hồi máy (APP)",
    ownerRole: "APP",
    requiresFile: true,
    deliverableHint: "BẮT BUỘC tải lên Báo cáo đánh giá sau Demo & xác nhận tình trạng thu hồi thiết bị.",
  },
  {
    stepNo: 6,
    stepName: "Chăm sóc Khách hàng & Chốt bước tiếp (KD)",
    ownerRole: "SALES",
    requiresFile: false,
    deliverableHint: "Ghi nhận phản hồi KH và hành động tiếp theo (lên Báo giá QT / theo dõi thêm).",
  },
] as const;

export const APP_INCIDENT_6_STEPS = [
  {
    stepNo: 1,
    stepName: "Tiếp nhận yêu cầu sự cố (Kinh doanh)",
    ownerRole: "SALES",
    requiresFile: false,
    deliverableHint: "Mô tả hiện tượng lỗi, Số Serial thiết bị, mức độ ảnh hưởng phòng Lab.",
  },
  {
    stepNo: 2,
    stepName: "Lập kế hoạch xử lý & Chẩn đoán (APP)",
    ownerRole: "APP",
    requiresFile: false,
    deliverableHint: "Chẩn đoán sơ bộ, lịch hiện trường, linh kiện dự phòng mang theo.",
  },
  {
    stepNo: 3,
    stepName: "Gate Review: Duyệt kế hoạch xử lý (Quản lý)",
    ownerRole: "MANAGER",
    requiresFile: false,
    deliverableHint: "Quản lý / BGĐ phê duyệt phương án & chi phí hoặc trả về B2 chỉnh sửa.",
  },
  {
    stepNo: 4,
    stepName: "Tiến hành xử lý tại hiện trường (APP)",
    ownerRole: "APP",
    requiresFile: true,
    deliverableHint: "BẮT BUỘC tải lên Biên bản hiện trường / Nghiệm thu khắc phục có chữ ký KH.",
  },
  {
    stepNo: 5,
    stepName: "Báo cáo Nguyên nhân gốc & Kết quả (APP)",
    ownerRole: "APP",
    requiresFile: true,
    deliverableHint: "BẮT BUỘC tải lên Báo cáo Root Cause & khuyến nghị phòng ngừa tái diễn.",
  },
  {
    stepNo: 6,
    stepName: "Chăm sóc Khách hàng sau xử lý (KD)",
    ownerRole: "SALES",
    requiresFile: false,
    deliverableHint: "Xác nhận mức độ hài lòng của KH sau khi thiết bị vận hành ổn định.",
  },
] as const;
