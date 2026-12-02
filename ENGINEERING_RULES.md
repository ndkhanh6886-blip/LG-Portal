# ENGINEERING RULES — LOC GIANG SCIENCE ERP (`locgiang-portal`)

> **BẮT BUỘC ĐỌC TRƯỚC KHI VIẾT HOẶC SỬA BẤT KỲ DÒNG CODE NÀO.**
> Mọi quy tắc dưới đây được đúc kết từ các sự cố production thực tế (TBR/TBRs/ABT/ABT-Biolab) và yêu cầu nghiệp vụ của Công ty TNHH Khoa học Lộc Giang. Vi phạm bất kỳ quy tắc nào coi như **KHÔNG ĐẠT**.

---

## 1. Kiến trúc Dữ liệu & Chống Lệch Dữ liệu (Single Source of Truth)
1. **Cấm Dual-Storage**: 100% dữ liệu nghiệp vụ lưu trong các bảng quan hệ PostgreSQL chuẩn hóa (3NF). Tuyệt đối không tạo bảng JSON blob (`app_storage`) hoặc lưu danh sách nghiệp vụ vào `localStorage` để ghi đè ngược lên server.
2. **Optimistic Locking bắt buộc**: Mọi bảng chứng từ chính phải có `version INTEGER NOT NULL DEFAULT 1` và `updated_at TIMESTAMPTZ`. Mọi API cập nhật kiểm tra `WHERE id = $1 AND version = $2` và trả về **HTTP 409 Conflict** nếu lệch phiên bản.
3. **Partial `PATCH` tách bạch**: Thao tác đổi trạng thái (duyệt, xác nhận giao, đổi ngày) tuyệt đối không nhận hoặc ghi đè lại mảng `items` từ màn hình.
4. **Cấm nuốt lỗi (`Zero Silent Failures`)**: Cấm `.catch(() => {})`. Mọi lỗi 4xx/5xx/mất mạng phải báo rõ ràng trên UI và rollback trạng thái tạm. Cấm Optimistic UI cho tồn kho, công nợ, phê duyệt.
5. **Chống gửi trùng (Idempotency)**: Khóa nút submit khi đang gửi (`isSubmitting`) + hỗ trợ `Idempotency-Key` hoặc server duplicate guard. Cấm gọi API lưu toàn bộ danh sách trên từng phím gõ (`onChange`); chỉ lưu khi bấm Lưu / Enter / `onBlur`.

## 2. Cơ sở Dữ liệu, Tồn kho & Toàn vẹn Nghiệp vụ
1. **Inventory Ledger bất biến (Append-Only)**: Mọi biến động tồn kho chạy trong ACID transaction (`SELECT ... FOR UPDATE`), `CHECK (quantity >= 0)`, **cấm `GREATEST(0, ...)`** che giấu âm kho.
2. **Tách bạch 2 sổ tồn kho**:
   - **Kho tập trung** (`warehouse_stock_ledger` / `warehouse_stock_balances`): giảm khi Kho xác nhận xuất (`PG`), tăng khi Kho xác nhận nhập (`PN`).
   - **NVL tại Bộ phận** (`dept_material_ledger` / `dept_material_balances` cho Lắp ráp, RD, QC): ghi nhận sử dụng tại bộ phận **KHÔNG bao giờ giảm tồn Kho tập trung lần thứ hai**. Khi hoàn trả cuối tháng được Kho xác nhận `PN Hoàn trả NVL`, **cộng dồn trực tiếp vào tồn Kho tập trung**.
3. **Chuẩn hóa mã & Sinh mã nguyên tử**:
   - SKU và Lot/Serial chuẩn hóa `UPPER(TRIM(...))` + unique index.
   - Mã chứng từ (`QT`, `SO`, `PO`, `PR`, `PN`, `PG`, `LSX`, `QC`, `RET`, `INV`, `PAY`, `LEG`, `APP`) sinh từ bảng `document_sequences` bằng `INSERT ... ON CONFLICT DO UPDATE` nguyên tử + `UNIQUE` index.
4. **Hàng hóa đặc thù & VAT**:
   - Một NVL chỉ có 1 mã duy nhất; Hàng Demo có mã riêng (cấm nhập lẫn mã thương mại).
   - Hỗ trợ dòng hàng giá `0đ` (Demo/Bù/Tặng); dùng cờ `is_stock_tracked` để dịch vụ kỹ thuật không tạo tồn kho ảo.
   - Tách rõ `subtotal`, `vat_rate`, `vat_amount`, `grand_total`, `tax_inclusive` (`NUMERIC(18,2)`). Dùng `TEXT` cho mô tả dài.
5. **Quy tắc cứng đã chốt của Lộc Giang**:
   - Thẩm quyền duyệt `PR` và `Lệnh sản xuất (LSX)`: **Quản lý**.
   - **Kho KHÔNG được chỉnh sửa `PG`** sau khi phát hành.
   - **Hàng khách trả (`PN Khách trả`)**: Bắt buộc đi qua **QC đánh giá chất lượng TRƯỚC khi nhập kho**; chỉ phần `Đạt` mới được lập `PN Khách trả` và Kho xác nhận cộng dồn vào tồn khả dụng.
   - Không xóa cứng chứng từ đã phát sinh liên kết; chứng từ đã hủy luôn bị loại trừ khỏi tồn kho, công nợ và báo cáo.
6. **Migration & Seed an toàn**: Cấm chạy `ALTER TABLE`/DDL trong request API hoặc startup nhiều worker. Tách riêng `seed` script, tuyệt đối không tự chạy trên production.

## 3. Bảo mật & Lưu trữ File (Zero-Trust)
1. **Server-side RBAC + ABAC**: Kiểm tra quyền 100% ở Backend; hỗ trợ kiêm nhiệm (Union permissions) và phân tách dữ liệu theo phòng ban (Data Scoping).
2. **Never Trust Client Identity**: `created_by`, `updated_by`, `approved_by`, `confirmed_by`, `canceled_by` lấy 100% từ session/JWT đã xác thực trên Server.
3. **Secrets & Session**: Argon2id/bcrypt (cost ≥ 12); HttpOnly + Secure + SameSite cookies; **fail-fast** nếu thiếu `SESSION_SECRET` (≥ 32 bytes) hoặc `DATABASE_URL` ở production.
4. **File Upload & Base64 Ban**:
   - **Cấm lưu Base64 file/ảnh** trong DB hoặc `localStorage`.
   - Lưu file ngoài webroot / Object Storage với tên ngẫu nhiên `<uuid_v4>_<random_24_hex>.<ext>`, kiểm tra MIME + magic bytes + dung lượng, tải qua **authenticated download API có kiểm tra quyền theo chứng từ cha**.
5. **Immutable Audit Trail**: Mọi thao tác quan trọng ghi vào `audit_logs` (append-only, không có API sửa/xóa).

## 4. Giao diện, Thông báo, In ấn & Vận hành
1. **Server-side Pagination & chống N+1**: Mặc định 20–50 dòng/trang, eager-loading, không trả payload hàng chục MB.
2. **UI/UX chuẩn tiếng Việt**: Tìm kiếm không dấu (accent-insensitive) + debounce 300ms; `autoComplete="off"` chặn autofill vào ô search; quản lý `z-index` modal sạch; tương phản WCAG AA cả Light & Dark Mode.
3. **Xử lý 401 & ChunkLoadError**: Gặp 401 hiện modal đăng nhập lại giữ nguyên form (không gửi duyệt rỗng); có Error Boundary tự hồi phục `ChunkLoadError`.
4. **In ấn & Export**: Cô lập vùng in (không in dính dashboard); chờ `decode()` logo trước khi in; font Unicode tiếng Việt chuẩn cho PDF; số/ngày đúng định dạng trong Excel; múi giờ chuẩn `Asia/Ho_Chi_Minh (UTC+7)`.
5. **Thông báo & Keep-Alive**: Thông báo gắn `(entity_type, entity_id)`, có index `(user_id, is_read, created_at DESC)`, Alert Engine dùng deduplication key; HTTP `keepAliveTimeout` ≥ 75s (cao hơn Nginx/Cloudflare).
