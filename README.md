# Loc Giang Science ERP (`locgiang-portal`)

Hệ thống quản lý hoạt động liên thông toàn diện cho **Công ty TNHH Khoa học Lộc Giang (`Loc Giang Science Co., Ltd.`)** — doanh nghiệp nghiên cứu, sản xuất, lắp ráp và kinh doanh thiết bị phòng Lab, thiết bị Y tế, hóa chất & sinh phẩm.

## Thông tin doanh nghiệp
- **Tên công ty**: Loc Giang Science Co., Ltd. (Công ty TNHH Khoa học Lộc Giang)
- **Hotline**: `(+84) 963 160 771`
- **Email**: `info@locgiangscience.com`
- **Head Office**: 53 Street 26, An Lac Ward, Ho Chi Minh City
- **Factory**: Lot CNOI.I, T5-2 Road, CNOI Zone, Loc Giang Industrial Park, Tay Ninh Province

## 9 Phân hệ chức năng
1. **Kinh doanh (Sales)** — QT, SO (đặt/demo/trả/bù), Pipeline 8 bước
2. **Cung ứng (Procurement)** — PR → PO (SX / R&D / OEM)
3. **Kho (Warehouse)** — 5 loại PN, PG khóa sửa sau phát hành, Ledger tồn kho tập trung & NVL tại bộ phận, cảnh báo ngày 25 hàng tháng
4. **Lắp ráp (Assembly)** — Lệnh sản xuất, tự sinh Lot/Serial, Cơ khí / Điện / Hoàn chỉnh
5. **R&D** — Quy trình nghiên cứu 10 bước, quản lý NVL nghiên cứu
6. **QC** — QC Phần cứng / Phần mềm / Hiệu năng, đánh giá chất lượng Hàng khách trả TRƯỚC khi nhập kho
7. **Kế toán (Accounting)** — Hóa đơn theo PGH, Công nợ KH/NCC, thanh toán nhiều lần 1 phần/toàn bộ, tuổi nợ
8. **Pháp chế (Legal & Regulatory)** — Hồ sơ lưu hành TBYT (NĐ 98), ISO 13485/9001, Hợp đồng & Đấu thầu
9. **Application (APP)** — Demo 6 bước, Đánh giá tính khả thi R&D, Xử lý sự cố 6 bước theo Serial, Quản lý thiết bị Demo

## Cấu trúc khởi tạo
```text
locgiang-portal/
├── AGENTS.md                       # Hướng dẫn bắt buộc cho AI Coding Agents
├── ENGINEERING_RULES.md            # Bộ luật kỹ thuật, CSDL & bảo mật bất biến
├── .env.example                    # Mẫu biến môi trường chuẩn
├── docs/
│   ├── MASTER_PROMPT.md            # Master Prompt & lộ trình 6 Phase
│   └── requirements/
│       └── LOC_GIANG_YEU_CAU_IT_V3.docx
└── public/
    └── brand/
        ├── logo-green-transparent.png
        ├── logo-white.png
        └── logo-green-whitebg.png
```

## Bắt đầu Phase 1
Mở thư mục `locgiang-portal` làm active workspace và chạy Phase 1 theo [`docs/MASTER_PROMPT.md`](./docs/MASTER_PROMPT.md) (duyệt ERD + Ma trận phân quyền RBAC 9 phòng ban trước khi viết code).
