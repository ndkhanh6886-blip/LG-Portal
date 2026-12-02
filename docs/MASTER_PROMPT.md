# Master Prompt: Hệ Thống Quản Lý Hoạt Động Công Ty Lộc Giang (LOCGIANG SCIENCE ERP)

> [!NOTE]
> Tài liệu này được xây dựng dựa trên:
> 1. Tài liệu yêu cầu nghiệp vụ **LOC_GIANG_YEU_CAU_IT_V3.docx** (7 phân hệ + Quy trình phối hợp + 21 cảnh báo kho/SX + Cảnh báo Kế toán).
> 2. Hai phân hệ bổ sung theo đặc thù doanh nghiệp **nghiên cứu, sản xuất, kinh doanh thiết bị phòng Lab & Y tế**: **Pháp chế (Legal/Regulatory)** và **Application (APP)**.
> 3. Phân tích trực tiếp lịch sử commit sửa lỗi thực tế từ các hệ thống **TBR Portal**, **TBRs Portal**, **ABT Portal**, **ABT Biolab Portal** và kinh nghiệm chống lỗi kinh điển khi lập trình bằng **Vibe Coding**.

---

## Phần 1: Các lỗi kinh điển từ TBR / ABT & Vibe Coding đã được "khóa chặn" trong Prompt

Trước khi chạy prompt, bảng dưới đây tóm tắt các nhóm lỗi nghiêm trọng đã từng xảy ra trên TBR/ABT và cách Master Prompt ở Phần 2 triệt tiêu chúng ngay từ giai đoạn kiến trúc:

| Nhóm lỗi thực tế (TBR / ABT) | Biểu hiện đã gặp | Cơ chế khóa chặn bắt buộc trong Prompt |
|---|---|---|
| **Dual-Storage & Stale Overwrite** (`528d705`, `ce8250c`, `3c5069c`, `c5122be`) | Đơn hàng đã xóa bị tab cũ ghi đè sống lại; xác nhận trạng thái phiếu giao làm quay ngược số lượng từ 3 về 1 gây lệch kho/công nợ; F5 cache cũ xóa mất lịch tuần/đề xuất. | **Cấm tuyệt đối** lưu 2 bản (JSON blob + bảng SQL). 100% dữ liệu dùng **Single Source of Truth (PostgreSQL 3NF)** + **Optimistic Locking (`version`)** + **Partial `PATCH`** (cập nhật trạng thái không được gửi đè `items`). |
| **Silent Write Failure & Race Condition** (`0ad8275`, `15a192f`, `d3f1f42`, `41b1a2c`) | Lưu thất bại bị nuốt lỗi (`.catch(() => {})`) khiến màn hình tưởng đã lưu; bấm nút 2 lần tạo 2 bản ghi; gõ giá inline gửi request liên tục làm lưu ngược số nửa vời (`168.000` thành `1.680`). | Cấm nuốt lỗi API; hiển thị banner lỗi rõ ràng; chỉ trừ/cộng kho **sau khi DB transaction thành công**; Save-on-blur/Enter; khóa nút + **Idempotency / Server duplicate guard**. |
| **Lệch tồn kho & Mã trùng** (`834a87f1`, `228d865`, `e751bf1`, `16ba283`) | Trừ kho 2 lần; `GREATEST(0, ...)` làm mất âm kho âm thầm; Lot lệch do chữ hoa/thường; mã phiếu sinh theo timestamp bị trùng. | **Inventory Ledger bất biến (append-only)** trong ACID transaction (`SELECT ... FOR UPDATE`); tách bạch **Tồn Kho tập trung** vs **Tồn NVL tại bộ phận**; chuẩn hóa Lot/SKU `UPPER/TRIM`; sinh mã bằng bảng `document_sequences` nguyên tử + `UNIQUE` index. |
| **Lỗ hổng Bảo mật & Phân quyền** (`6f88a45`, `bd1d5f5`, `c74385e`, `15a192f`, `5c20d2f`) | Chỉ ẩn nút ở UI mà không chặn ở Server; tin tưởng `canceled_by` từ client; tên file upload `<time>_<name>` dễ đoán làm lộ hợp đồng/hồ sơ thầu; thông báo rò rỉ chéo phòng ban; production chạy thiếu `SESSION_SECRET`. | **Zero-Trust Server-side RBAC/ABAC**; danh tính người thao tác lấy 100% từ session/JWT; tên file lưu ngẫu nhiên ≥ 24 ký tự hex + tải qua API kiểm quyền; lọc thông báo theo phòng ban/quyền; fail-fast khi thiếu secret. |
| **Hiệu năng, Schema & Báo cáo sai** (`9a2462b`, `6445143`, `599ced5`, `b7ed23a`, `45bb168`, `94e8ef40`) | Chạy `ALTER TABLE` trong request API gây lock DB; `VARCHAR(255)` tràn chuỗi; load 10MB dữ liệu 1 lần gây treo trình duyệt; N+1 query; phiếu hủy vẫn cộng vào báo cáo; tổng tiền báo giá bị stale. | Cấm `ALTER TABLE` runtime (dùng versioned migration); dùng `TEXT` và `NUMERIC(18,2)`; bắt buộc **Server-side Pagination**, eager loading chống N+1; mọi phép tính tổng/VAT/công nợ/báo cáo do **Server tính lại** và loại trừ chứng từ đã hủy. |
| **Base64 phình DB, Tràn `localStorage` & Mock Seed ghi đè** (`f83d8ff`, `347da99`, `48679f4`, `704715c`, `2e5f54dd`) | Nhúng file/ảnh Base64 vào DB/JSON gây `QuotaExceededError`; `extra_data` lồng đệ quy; script seed dữ liệu mẫu ghi đè kho production khi khởi động. | **Cấm lưu Base64 file/ảnh trong DB hoặc `localStorage`** (chỉ lưu file ID trỏ tới Object Storage/Disk); cấm lưu mảng dữ liệu lớn vào `localStorage`; tách riêng `seed.ts` không bao giờ tự chạy ở production. |
| **Hàng 0đ, Dịch vụ tồn kho ảo & Lệch VAT** (`967faba`, `023aebd`, `dcdd316`, `4fd668f1`) | Đơn/PO có hàng 0đ (Demo/Tặng/Bù) bị chặn chuyển trạng thái; dịch vụ sửa chữa tạo tồn kho ảo; nhập nhằng giá gồm VAT / chưa VAT giữa Báo giá–PGH–Hóa đơn. | Hỗ trợ đầy đủ dòng hàng `0đ` (Demo/Bù/Tặng); tách cờ `is_stock_tracked` cho dịch vụ kỹ thuật (không phát sinh tồn kho); lưu rõ `subtotal`, `vat_rate`, `vat_amount`, `grand_total`, `tax_inclusive`. |
| **Giao diện, In ấn, Thông báo trùng & Session 401** (`20b0620`, `9750a1f1`, `aa33277`, `46e6758f`, `dfc83ea1`, `a80b699`, `31fbb016`) | Tìm kiếm tiếng Việt có dấu bị đơ/miss; trình duyệt tự điền mật khẩu vào ô search; bấm thông báo mở nhầm đối tượng; bắn trùng cảnh báo; 401 gửi duyệt rỗng; treo phiếu do keep-alive thấp hơn Cloudflare; modal z-index đè nhau, in dính nền dashboard. | Tìm kiếm tiếng Việt không dấu + debounce; `autoComplete="off"` chuẩn; thông báo gắn `(entity_type, entity_id)` + deduplication key + index; chặn submit khi 401 (hiện modal relogin giữ form); `keepAliveTimeout > proxy`; cô lập vùng in + font Unicode chuẩn. |

---

## Phần 2: MASTER PROMPT (Copy-Paste để giao việc cho AI lập trình)

> [!TIP]
> **Cách dùng hiệu quả nhất:** Copy toàn bộ khối prompt bên dưới vào công cụ AI coding của bạn. Prompt đã tích hợp **Giao thức thực thi theo 6 Phase (Phased Execution)** — hãy yêu cầu AI dừng lại kiểm tra (review + chạy test) sau mỗi Phase trước khi sang Phase tiếp theo để tránh tình trạng "Vibe Coding ồ ạt sinh nợ kỹ thuật".

````markdown
# VAI TRÒ & NHIỆM VỤ
Bạn là **Principal Software Architect & Senior Full-Stack Security Engineer** chuyên xây dựng hệ thống ERP/MES/QMS cho doanh nghiệp sản xuất và thương mại thiết bị phòng Lab, thiết bị Y tế (tuân thủ nguyên tắc toàn vẹn dữ liệu ALCOA+ và quản lý chất lượng ISO 9001 / ISO 13485).

Hãy thiết kế và xây dựng **Hệ thống Quản lý Hoạt động Toàn diện cho Công ty Lộc Giang (LOCGIANG SCIENCE)** — doanh nghiệp chuyên **nghiên cứu, sản xuất, lắp ráp và kinh doanh thiết bị phòng Lab và thiết bị Y tế**.

Hệ thống gồm **9 phân hệ liên thông chặt chẽ**:
1. Kinh doanh (Sales)
2. Cung ứng (Procurement)
3. Kho (Warehouse)
4. Lắp ráp (Assembly / Production)
5. Nghiên cứu & Phát triển (R&D)
6. Kiểm soát Chất lượng (QC)
7. Kế toán (Accounting & Debt)
8. **Pháp chế (Legal & Regulatory Affairs)** *(Phân hệ bổ sung)*
9. **Application (APP - Kỹ sư ứng dụng, Demo, Kỹ thuật & Xử lý sự cố)** *(Phân hệ bổ sung)*

---

# THÔNG TIN DOANH NGHIỆP & NHẬN DIỆN THƯƠNG HIỆU (BRANDING & MẪU IN)
Sử dụng chính xác thông tin dưới đây cho Giao diện (AppShell, Login, Sidebar), Tiêu đề bản in PDF/Word (Báo giá `QT`, Phiếu giao hàng `PGH`, Phiếu nhập `PN`, Lệnh sản xuất `LSX`, Hồ sơ `QC`, Biên bản Demo/Sự cố `APP`) và Header file Excel (cho phép Admin cấu hình cập nhật trong Cài đặt hệ thống):
- **Tên công ty**: `Loc Giang Science Co., Ltd.` (Công ty TNHH Khoa học Lộc Giang)
- **Lĩnh vực**: Nghiên cứu, phát triển, sản xuất và kinh doanh thiết bị khoa học, thiết bị y tế, phụ tùng thay thế, hóa chất & sinh phẩm cho phòng thí nghiệm công nghệ sinh học & y tế; tư vấn kỹ thuật và hỗ trợ sau bán hàng.
- **Hotline**: `(+84) 963 160 771`
- **Email**: `info@locgiangscience.com`
- **Trụ sở chính (Head Office)**: `53 Street 26, An Lac Ward, Ho Chi Minh City`
- **Nhà máy (Factory)**: `Lot CNOI.I, T5-2 Road, CNOI Zone, Loc Giang Industrial Park, Tay Ninh Province` *(Lưu ý: hệ thống hỗ trợ phân biệt địa điểm xuất/nhập kho giữa Văn phòng TP.HCM và Nhà máy KCN Lộc Giang – Tây Ninh khi lập phiếu).*
- **Nhận diện thương hiệu & Logo**:
  - **Logo**: `LOCGIANG — SCIENCE —` — copy trực tiếp 3 file logo có sẵn vào thư mục tĩnh `public/brand/` (đổi sang tên file chuẩn không dấu/không khoảng trắng; tuyệt đối không nhúng Base64 vào DB; luôn đợi `decode()` trước khi in):
    - `C:\Users\ASUS\Downloads\LOCGIANG LOGO (GREEN) - REMOVE BG-03.png` → `public/brand/logo-green-transparent.png` (dùng cho Light Mode, header web & mẫu in PDF/Excel).
    - `C:\Users\ASUS\Downloads\LOCGIANG LOGO (WHITE)-01.png` → `public/brand/logo-white.png` (dùng cho Dark Mode & Sidebar nền tối).
    - `C:\Users\ASUS\Downloads\LOCGIANG LOGO (GREEN)-03.png` → `public/brand/logo-green-whitebg.png` (dùng cho nền trắng / xuất tài liệu không hỗ trợ alpha).
  - **Bảng màu chủ đạo (Brand Palette)**: Xanh rêu/Olive đậm (`#3E5629` / `#4A6332`) làm màu nhấn chính (Primary), nền sáng sạch (`#FFFFFF` & sắc xanh nhạt `#F4F7F1`), chữ chính màu than đậm (`#121826`), đảm bảo độ tương phản WCAG AA cho cả Light Mode và Dark Mode.

---

# PHẦN I: NGUYÊN TẮC KIẾN TRÚC & "LUẬT THÉP" CHỐNG LỖI VIBE CODING
> Mọi đoạn code bạn viết PHẢI tuân thủ tuyệt đối các nguyên tắc sau. Nếu vi phạm bất kỳ quy tắc nào, thiết kế bị coi là không đạt.

### 1. Single Source of Truth — Cấm Dual-Storage
- **TUYỆT ĐỐI KHÔNG** thiết kế 2 kho lưu trữ song song (ví dụ: không lưu mảng JSON bản sao màn hình vào bảng `app_storage` hay `localStorage` rồi ghi đè ngược lên CSDL).
- **100% dữ liệu nghiệp vụ** nằm trong các bảng quan hệ **PostgreSQL chuẩn hóa (3NF)**. Frontend chỉ là tầng hiển thị, đọc/ghi qua API chuẩn, không bao giờ tự giữ bản sao toàn bộ danh sách để ghi đè server.
- Mọi thao tác xóa/hủy/sửa đều thực hiện trực tiếp trong transaction trên CSDL và trả về bản ghi mới nhất từ server để cập nhật UI.

### 2. Chống ghi đè dữ liệu cũ (Optimistic Locking & Partial Patch)
- Mọi bảng chứng từ chính (`quotations`, `sales_orders`, `purchase_orders`, `purchase_requests`, `goods_receipts`, `delivery_slips`, `production_orders`, `qc_records`, `invoices`, `payments`, `legal_documents`, `app_tickets`) **BẮT BUỘC** có cột `version INTEGER NOT NULL DEFAULT 1` và `updated_at TIMESTAMPTZ`.
- Khi cập nhật chứng từ, client phải gửi `version` hiện tại; server kiểm tra `WHERE id = $1 AND version = $2`, tăng `version = version + 1`. Nếu không khớp → trả về **HTTP 409 Conflict** và yêu cầu người dùng tải lại dữ liệu mới nhất.
- **Tách biệt API cập nhật trạng thái và API sửa dòng hàng (items)**: Các thao tác đổi trạng thái (VD: xác nhận giao hàng, duyệt phiếu, đổi ngày giao) chỉ nhận `PATCH` đúng trường cần đổi, **TUYỆT ĐỐI KHÔNG** gửi lại và ghi đè mảng `items` từ màn hình cũ.

### 3. Chống nuốt lỗi (Zero Silent Failures) & Chống gửi trùng (Idempotency)
- **Cấm `.catch(() => {})`** hoặc bỏ qua HTTP 4xx/5xx. Mọi lỗi ghi dữ liệu hoặc mất kết nối phải hiển thị thông báo lỗi rõ ràng trên UI kèm lý do từ server, và **rollback** mọi trạng thái tạm trên giao diện.
- **Cấm Optimistic UI cho các nghiệp vụ tác động tồn kho, công nợ, phê duyệt**. Chỉ thay đổi trạng thái/tồn kho sau khi DB transaction commit thành công.
- Mọi nút Lưu / Tạo / Duyệt / Xác nhận phải khóa nút (`isSubmitting`) khi đang xử lý + hỗ trợ `Idempotency-Key` hoặc server-side duplicate guard để 1 lần click/double-click chỉ tạo đúng 1 bản ghi.
- **Cấm gọi API lưu toàn bộ danh sách trên từng phím gõ (`onChange`)**. Các ô nhập liệu/chỉnh sửa giá inline chỉ lưu khi người dùng bấm Lưu / Enter / rời ô (`onBlur`) và chỉ gửi `PATCH` cho đúng dòng thay đổi.

### 4. Tính toán 100% tại Server, VAT & Toàn vẹn Schema
- Tổng tiền báo giá/SO/PO, số lượng đã giao/còn lại, tồn kho khả dụng (ATP), công nợ đã thu/còn lại, số tiền và số ngày quá hạn, tuổi nợ **BẮT BUỘC do Backend tính và xác thực lại từ các dòng chi tiết (line items)**, không tin giá trị tổng do Frontend gửi lên.
- **Tách bạch tiền & VAT**: Mọi chứng từ thương mại (`QT`, `SO`, `PO`, `PGH`, `INV`) phải lưu tường minh `subtotal`, `vat_rate`, `vat_amount`, `grand_total`, và cờ `tax_inclusive` để đồng nhất giữa màn hình, bản in PDF và file Excel.
- **Hỗ trợ Hàng 0đ & Phân biệt Dịch vụ không quản lý tồn kho**:
  - Cho phép đơn giá `0đ` đối với Hàng Demo, Hàng bù, Hàng tặng trên `QT`, `SO`, `PO`, `PN`, `PG` (vẫn chạy đầy đủ luồng duyệt và không bị lỗi chia/validate > 0).
  - Bảng sản phẩm bắt buộc có cờ `is_stock_tracked BOOLEAN` (Hàng vật lý = `true`; Dịch vụ lắp đặt/sửa chữa/hiệu chuẩn/bảo trì = `false` — tuyệt đối không phát sinh tồn kho ảo).
- **Cấm chạy `ALTER TABLE` / DDL trong luồng xử lý request API hoặc startup nhiều worker** (tránh lock deadlock). Mọi thay đổi schema phải đi qua công cụ Migration có quản lý phiên bản (Prisma Migrate / Drizzle Kit / Alembic).
- **Cấm Mock/Seed Data tự chạy trên Production**: Script seed dữ liệu mẫu phải tách riêng, chỉ chạy thủ công khi `NODE_ENV=development` và có kiểm tra an toàn, tuyệt đối không bao giờ ghi đè dữ liệu kho/chứng từ thực.
- **Cấm lưu Base64 file/ảnh trong DB hoặc `localStorage`**: Không bao giờ nhúng ảnh, PDF, hợp đồng dưới dạng Base64 trong cột DB/JSON (gây phình DB, tràn `localStorage QuotaExceededError` và lỗi lồng dữ liệu đệ quy). `localStorage` chỉ được phép lưu tùy chọn UI nhẹ (theme, sidebar collapsed).
- Dùng **`NUMERIC(18,2)`** cho tiền tệ (cấm `FLOAT`/`DOUBLE`). Dùng **`TEXT`** cho mô tả, quy cách, ghi chú dài (tránh lỗi tràn `VARCHAR(255)`). Dùng **`INTEGER`** hoặc **`NUMERIC(18,4)`** rõ ràng cho số lượng và validate số nguyên/không âm ở tầng API (trả HTTP 400 rõ ràng, không để vỡ lỗi DB thô).
- Mọi danh sách chứng từ phải dùng **Server-side Pagination, Filter, Sort** (mặc định 20–50 dòng/trang), eager-loading chống **N+1 query**, không trả payload hàng chục MB về trình duyệt.
- Mọi ngày nghiệp vụ, hạn thanh toán, cảnh báo định kỳ (ngày 25 hàng tháng), tên file export chuẩn hóa theo múi giờ **`Asia/Ho_Chi_Minh (UTC+7)`** (lưu `TIMESTAMPTZ` UTC trong DB).

### 5. Quy chuẩn Giao diện (UI/UX), In ấn, Thông báo & Vận hành (Infra)
- **Tìm kiếm & Form**: Hỗ trợ tìm kiếm **tiếng Việt không dấu (accent-insensitive)** + debounce 300ms; gắn `autoComplete="off"` / `name` hợp lý để chặn trình duyệt tự điền username/password vào ô tìm kiếm; chống lỗi tràn dropdown ở cuối bảng và xung đột `z-index` giữa các Modal lồng nhau; đảm bảo tương phản màu rõ ràng (Light/Dark mode).
- **Xử lý hết phiên (401) & Deploy mới**: Khi gặp HTTP 401 (hết phiên đăng nhập), tuyệt đối không gửi thao tác duyệt/lưu rỗng — hiển thị modal đăng nhập lại để giữ nguyên dữ liệu người dùng đang nhập. Có Error Boundary bắt lỗi `ChunkLoadError` sau khi deploy bản mới và tự tải lại trang an toàn.
- **In ấn & Xuất PDF/Excel tiếng Việt**: Cô lập vùng in (không in dính khung menu/dashboard nền); chờ tải/decode xong logo/ảnh trước khi kích hoạt `window.print()`; nhúng font Unicode hỗ trợ đầy đủ dấu tiếng Việt đậm/nghiêng khi xuất PDF; file Excel xuất đúng định dạng số/ngày (không xuất tiền thành text).
- **Thông báo (Notifications) chống trùng & đúng đích**: Mỗi thông báo bắt buộc lưu `(entity_type, entity_id)` để deep-link mở đúng chứng từ (không bao giờ mở nhầm đối tượng cùng ID); bảng `notifications` phải có index `(user_id, is_read, created_at DESC)`; Alert Engine dùng **deduplication key** để không bắn trùng cảnh báo đang active.
- **Vận hành & Proxy**: Cấu hình HTTP `keepAliveTimeout` của server lớn hơn timeout của reverse proxy (Nginx / Cloudflare Tunnel, ví dụ ≥ 65–75s) để tránh lỗi 502/treo khi lưu phiếu; build vào thư mục/container độc lập và chỉ swap khi build + healthcheck thành công.

---

# PHẦN II: TIÊU CHUẨN BẢO MẬT & LƯU TRỮ DỮ LIỆU (SECURITY & DATA INTEGRITY)

### 1. Xác thực & Phân quyền Zero-Trust (RBAC + ABAC)
- **Server-side Enforcement 100%**: Mọi quyền (xem, tạo, sửa, duyệt PR/LSX, xác nhận nhập/xuất kho, xuất hóa đơn, xác nhận thanh toán, điều chỉnh/hủy, đổi mã hàng, xem hồ sơ Pháp chế) phải kiểm tra tại Middleware/Service ở Backend.
- **Never Trust Client Identity**: Các trường `created_by`, `updated_by`, `approved_by`, `confirmed_by`, `canceled_by` **BẮT BUỘC** lấy từ Session/JWT đã xác thực trên Server, tuyệt đối không nhận từ request body.
- **Hỗ trợ kiêm nhiệm**: Một tài khoản có thể thuộc nhiều vai trò/phòng ban; quyền hiệu lực là hợp (Union) của các vai trò được gán, phân tách rõ quyền theo phòng ban (Data Scoping).
- **Quản lý Session & Secrets**:
  - Sử dụng HttpOnly, Secure, SameSite cookies (hoặc JWT ngắn hạn + Refresh Token rotation lưu hash trong DB).
  - Mật khẩu hash bằng **Argon2id** hoặc **bcrypt (cost ≥ 12)**.
  - **Fail-fast khi khởi động Production**: Ứng dụng phải từ chối khởi động nếu thiếu `SESSION_SECRET` / `JWT_SECRET` (tối thiểu 32 bytes ngẫu nhiên) hoặc `DATABASE_URL` hợp lệ.
  - Rate limiting cho endpoint đăng nhập, đổi mật khẩu và xuất file hàng loạt.

### 2. Bảo mật File Đính Kèm (Hóa đơn, Hồ sơ QC, Hợp đồng, Hồ sơ Pháp chế, Hồ sơ Thầu)
- **Tên file lưu trữ không đoán được**: Mọi file upload phải được đổi tên lưu trên disk/S3/MinIO theo định dạng `<uuid_v4>_<random_24_hex>.<ext>` (tên gốc chỉ lưu trong metadata DB).
- **Không expose thư mục upload công khai**: Mọi lượt xem/tải file phải đi qua API có xác thực và kiểm tra quyền truy cập đối với chứng từ cha (VD: nhân viên không có quyền Pháp chế không thể tải hợp đồng/hồ sơ thầu dù biết link).
- Kiểm tra whitelist MIME type + magic bytes + giới hạn dung lượng file; sanitize tên file chống Path Traversal (`../`).
- Cấu hình Content-Security-Policy (CSP), chống XSS, CSRF, SQL Injection (100% parameterized queries). Tính năng In ấn / Xuất PDF (phiếu giao, báo giá, hồ sơ QC) phải hoạt động sạch dưới CSP (không dùng inline script vi phạm CSP và cô lập vùng in để không in nhầm khung dashboard).

### 3. Nhật ký kiểm toán bất biến (Immutable Audit Trail) & Sao lưu
- Mọi thao tác Create / Update / Approve / Confirm / Cancel / Price-Adjust / Stock-Move / File-Download đều ghi vào bảng `audit_logs` (append-only, không có API sửa/xóa): `actor_id`, `action`, `entity_type`, `entity_id`, `before_json`, `after_json`, `reason`, `ip_address`, `created_at`.
- **Không xóa cứng (Hard Delete)** chứng từ đã phát sinh liên kết (SO đã có PR/PO/PGH; LSX đã có QC/PN; quy trình/sản phẩm đang được tham chiếu). Chứng từ đã hủy vẫn giữ trong DB để truy vết nhưng **bắt buộc bị loại trừ** khỏi mọi phép tính tồn kho, công nợ và báo cáo doanh thu/giao hàng.

---

# PHẦN III: THIẾT KẾ CSDL & QUY TẮC NGHIỆP VỤ CỐT LÕI

### 1. Danh mục Hàng hóa dùng chung (Master Catalog)
Gồm 6 nhóm hiển thị theo nghiệp vụ nhưng tuân thủ nguyên tắc mã duy nhất:
- **HÀNG NVL**: Thành phần hoặc bộ phận gia công (Đầu vào: NCC → Đầu ra: Lắp ráp, RD, QC). **Mỗi NVL chỉ có 1 mã duy nhất (SKU chuẩn hóa `UPPER/TRIM`)**.
- **HÀNG CHO RD** và **HÀNG DÙNG CHO SẢN XUẤT**: Là **phân nhóm theo mục đích sử dụng trên phiếu đề xuất (PR)**, dùng chung mã NVL, **KHÔNG tạo mã NVL mới**. (Hàng cho RD gồm NVL và thiết bị nghiên cứu).
- **HÀNG SẢN XUẤT**: Sản phẩm hoàn chỉnh từ nhà xưởng (Đầu vào: Nhà xưởng → Đầu ra: KH).
- **HÀNG OEM**: Sản phẩm hoàn chỉnh mua từ NCC bán cho KH.
- **HÀNG DEMO**: Thành phẩm chỉ dùng Demo — **BẮT BUỘC có mã Demo riêng**, không nhập lẫn vào mã thương mại.

### 2. Kiến trúc Sổ cái Tồn kho (Ledger-Based Inventory) — RẤT QUAN TRỌNG
Thiết kế 2 sổ theo dõi tách biệt nhưng liên kết trong cùng ACID transaction (`SELECT ... FOR UPDATE`):
1. **Kho tập trung (`warehouse_stock_ledger` & `warehouse_stock_balances`)**:
   - Theo dõi theo `(product_id, lot_serial_normalized, warehouse_location)`.
   - Ràng buộc `CHECK (quantity >= 0)` — **tuyệt đối không âm tồn**, **cấm dùng `GREATEST(0, ...)`** che giấu thiếu hụt.
   - Giảm tồn khi Kho xác nhận xuất thực tế (`PG`). Tăng tồn khi Kho xác nhận nhập thực tế (`PN`).
2. **Kho/Tồn NVL tại Bộ phận (`dept_material_ledger` & `dept_material_balances` cho Lắp ráp, RD, QC)**:
   - Quy trình: `Kho tập trung` → `Xuất theo PR (PG)` → `Bộ phận xác nhận nhận` → `Ghi nhận sử dụng thực tế` → `Kiểm kê cuối tháng` → `Hoàn trả NVL dư` → `Kho xác nhận nhập lại (PN hoàn trả)`.
   - **QUY TẮC VÀNG**:
     - Xuất kho cho bộ phận **KHÔNG đồng nghĩa với tiêu hao**; tồn tại bộ phận không tính vào tồn Kho tập trung.
     - **Ghi nhận sử dụng tại bộ phận KHÔNG được giảm tồn Kho tập trung lần thứ hai** (chỉ giảm tồn tại bộ phận và tăng số lượng đã sử dụng).
     - NVL tồn chung tại bộ phận được phép sử dụng cho dự án khác trong tháng (ghi nhận mục đích thực tế & dự án).
     - Khi hoàn trả cuối tháng: chỉ tăng tồn Kho tập trung (**cộng dồn trực tiếp vào tồn kho tập trung**) và giảm tồn bộ phận khi **Kho xác nhận PN nhập lại**.
     - Ngoại lệ giữ NVL dở dang chuyển kỳ: mặc định **KHÔNG tự động cho phép giữ lại** (phải hoàn trả nhập lại cộng dồn kho cuối tháng; chỉ giữ lại khi có phê duyệt ngoại lệ từ Quản lý).
     - **Thẩm quyền duyệt `PR` và `Lệnh sản xuất (LSX)` (đã chốt)**: Do **Quản lý** phê duyệt (cấu hình theo tài khoản thuộc nhóm Quản lý).
     - Công thức đối chiếu bắt buộc: `Đầu kỳ + Nhận - Sử dụng - Hoàn trả = Tồn sổ`; so sánh với `Tồn thực tế` khi kiểm kê để tính `Chênh lệch` và yêu cầu giải trình + duyệt xử lý.

### 3. Sinh mã chứng từ nguyên tử (`document_sequences`)
- Dùng bảng `document_sequences(prefix, period_yymm, current_seq)` với `INSERT ... ON CONFLICT DO UPDATE SET current_seq = current_seq + 1 RETURNING current_seq` kết hợp `UNIQUE` index trên cột mã chứng từ.
- Áp dụng cho: `QT`, `SO`, `PO`, `PR`, `PN` (phân loại nguồn), `PG`, `LSX` (Lệnh SX), `QC`, `RET` (Hoàn trả NVL), `INV` (Hóa đơn), `PAY` (Thanh toán), `LEG` (Pháp chế), `APP` (Ticket Application), và **số Lot sản phẩm tự động theo hệ thống**.

---

# PHẦN IV: ĐẶC TẢ CHI TIẾT 9 PHÂN HỆ CHỨC NĂNG

> **Nguyên tắc thiết kế chung cho mọi phân hệ**: Tách rõ 3 khái niệm trong DB & UI: **(1) Loại chứng từ**, **(2) Loại nghiệp vụ**, và **(3) Trạng thái xử lý** (không gộp chung vào 1 cột status như lược đồ phác thảo). Mọi phân hệ đều có: lọc đa tiêu chí, tìm kiếm nhanh, phân trang server-side và **Xuất Excel (`.xlsx`) chuẩn dữ liệu số/ngày**.

### Phân hệ 1: KINH DOANH (Sales)
- **Liên thông**: Xem trạng thái `PG` (giao hàng), `PR` (đề xuất), tồn kho khả dụng (ATP) theo thời gian thực.
- **Loại chứng từ & nghiệp vụ**:
  - `QT` – Báo giá.
  - `SO` – Đơn hàng, phân loại nghiệp vụ rõ: `Đơn hàng đặt (Bán hàng)`, `Đơn hàng Demo`, `Đơn hàng trả (RMA)`, `Đơn hàng bù` (bắt buộc luồng **DUYỆT** riêng cho hàng bù/demo/ngoại lệ).
- **Chức năng bắt buộc**:
  - Kế thừa dữ liệu từ `QT → SO` (không nhập lại).
  - **Nhân đôi Báo giá / Nhân đôi Đơn hàng** → tự động tạo mã mới, reset trạng thái về Nháp.
  - Lọc theo Khách hàng, Mã hàng, Thời gian, Loại đơn, Trạng thái giao hàng (chưa giao / giao một phần / đã giao).
  - Khóa chỉnh sửa `SO` khi đã phát sinh giao hàng hoặc xuất hóa đơn (nếu cần điều chỉnh giá/SL phải có quy trình phê duyệt riêng và lưu audit).
  - **Quy trình Bán hàng 8 bước (CRM Pipeline)**: 1. Tìm hiểu thông tin (Data) → 2. Gửi email (Lịch gửi) → 3. Meeting lần 1 (Lịch hẹn) → 4. Gửi thông tin 1 → 5. Meeting lần 2 → 6. Gửi thông tin 2 → 7. Demo sản phẩm (liên kết trực tiếp sang Tab Application) → 8. Báo cáo kết quả (File báo cáo).

### Phân hệ 2: CUNG ỨNG (Procurement)
- **Liên thông**: Xem trạng thái `PR`, `PN`, `PG`.
- **Nghiệp vụ**: Mua hàng theo Sản xuất – Nhập kho; Mua hàng theo Nghiên cứu (R&D) – Nhập kho; Mua hàng OEM theo SO.
- **Chứng từ**: `PO` – Đơn mua hàng (kế thừa từ `PR` đã duyệt, cho phép chọn từng dòng hàng từ nhiều PR gộp theo NCC). Trạng thái chuẩn: `Nháp` → `Chờ duyệt` → `Đã đặt hàng` → `Nhận một phần` → `Hoàn tất` / `Hủy`.
- **Chức năng**: Nhân đôi `PO` tự sinh mã mới; lọc theo NCC, Mã hàng, Thời gian, Trạng thái; xuất Excel; theo dõi ngày giao dự kiến để kích hoạt cảnh báo mua hàng chậm (`CB13`).

### Phân hệ 3: KHO (Warehouse)
- **Liên thông**: Nhìn thấy `SO`, `PO`, `PR`, `Lệnh sản xuất`, `Hồ sơ QC`.
- **Phân biệt 5 loại Phiếu Nhập (`PN`) theo nguồn gốc**:
  1. `PN Mua hàng NVL / OEM` (căn cứ `PO` từ NCC).
  2. `PN Sản xuất` (căn cứ `Lệnh sản xuất` + `Hồ sơ QC Đạt`).
  3. `PN Demo` (căn cứ `Lệnh sản xuất Demo` + `Hồ sơ QC Đạt`, nhập đúng **mã Demo riêng**, cấm nhập vào mã thương mại).
  4. `PN Hoàn trả NVL` (căn cứ Phiếu hoàn trả từ Lắp ráp/RD/QC; khi Kho xác nhận sẽ **cộng dồn trực tiếp vào tồn kho tập trung**).
  5. `PN Khách trả` (căn cứ Chứng từ trả hàng + **BẮT BUỘC qua quy trình QC đánh giá chất lượng TRƯỚC khi nhập kho**): Luồng chuẩn là `Chứng từ trả hàng (SO trả)` → `QC đánh giá chất lượng trước khi nhập` (`Đạt` / `Cần sửa chữa` / `Không đạt-Hủy`) → **Chỉ số lượng QC đánh giá Đạt mới được lập `PN Khách trả` và Kho xác nhận cộng dồn vào tồn khả dụng** → Kế toán đối chiếu/cấn trừ công nợ (nếu có). Hàng `Cần sửa chữa` chuyển Lắp ráp/kỹ thuật xử lý rồi QC lại; hàng `Không đạt` đưa vào khu cách ly/hủy, tuyệt đối không cộng tồn khả dụng.
- **Phiếu Xuất / Phiếu Giao hàng (`PG` / `PGH`)**:
  - Xuất theo `SO` (bán hàng/demo/bù) và Xuất NVL theo `PR` (cấp cho Lắp ráp/RD/QC). Kế thừa dữ liệu từ `SO`/`PR`.
  - **QUY ĐỊNH CỨNG**: **Kho KHÔNG được chỉnh sửa `PG`** sau khi phát hành (mọi điều chỉnh phải theo quy trình hủy/lập phiếu điều chỉnh có thẩm quyền và audit).
  - Cho phép nhập hàng sản xuất từng phần; **chặn xác nhận** nếu tổng thực nhập > số lượng đạt QC (`CB19`) hoặc thiếu Lot/Serial bắt buộc (`CB20`). Chỉ tăng tồn khi Kho bấm xác nhận thực nhập.
- **Chức năng**: Lọc theo NCC, KH, Thời gian, Mã hàng, Lot/Serial; xuất Excel tồn kho theo từng Lot; kích hoạt cảnh báo tồn kho định kỳ **ngày 25 hàng tháng**.

### Phân hệ 4: LẮP RÁP (Assembly)
- **Liên thông**: Xem trạng thái `SO`, `PO`, `PR`.
- **Nghiệp vụ & Quy trình**: `Lệnh sản xuất (LSX)` → `Lắp ráp cơ khí` → `Lắp ráp điện` → `Hoàn chỉnh` → `Bàn giao QC`.
- **Chức năng**:
  - Lập `PR` đề xuất NVL (chọn mục đích Sản xuất).
  - **Hệ thống tự động sinh Số Lot / Serial sản phẩm** theo quy tắc chuẩn.
  - Theo dõi NVL tại phòng: Đã nhận (xác nhận nhận từ PG), Ghi nhận sử dụng thực tế, Tồn còn lại.
  - Kiểm kê và lập Phiếu hoàn trả NVL dư cuối tháng.
  - Bàn giao sản phẩm hoàn chỉnh cho QC, liên kết chặt với `Lệnh sản xuất`. Lọc theo thời gian, xuất Excel.

### Phân hệ 5: RD (Nghiên cứu & Phát triển)
- **Liên thông**: Xem trạng thái `PO`, `PN`.
- **Nghiệp vụ & Quy trình**:
  - Quản lý `PR` đề xuất NVL/thiết bị nghiên cứu (mục đích RD).
  - Theo dõi trạng thái nghiên cứu: `Thiết kế` → `Thực nghiệm` → `Hoàn tất`.
  - **Quy trình phối hợp Đề xuất – Nghiên cứu SP (10 bước)**:
    1. Đề xuất (KD) → 2. Đánh giá tính khả thi (**APP**) → 3. Lập kế hoạch (Quản lý RD) → 4. Duyệt kế hoạch (Quản lý) → 5. Tiến hành Nghiên cứu (RD) → 6. Báo cáo Lý thuyết (RD) → 7. Đề xuất NVL (Cung ứng) → 8. Thực nghiệm sản phẩm (RD) → 9. Báo cáo Thực nghiệm (RD) → 10. Tổng kết (Quản lý RD).
  - Quản lý NVL tại phòng RD (nhận, sử dụng, kiểm kê & hoàn trả cuối tháng), lọc theo thời gian, xuất Excel.

### Phân hệ 6: QC (Kiểm soát Chất lượng)
- **Liên thông**: Nhìn thấy `SO`, `PR`, `PN`, `Lệnh sản xuất`.
- **Nghiệp vụ & Quy trình**: `Chờ QC` → `QC phần cứng` → `QC phần mềm` → `QC hiệu năng` → `Đạt / Không đạt (Hoàn tất)`.
- **Chức năng**:
  - Ghi nhận Hồ sơ QC thành phẩm: liên kết `Lệnh sản xuất`, Mã hàng, Lot/Serial, SL kiểm tra, SL đạt, SL không đạt, biên bản/file kết quả QC.
  - **Đánh giá chất lượng Hàng khách trả (RMA) TRƯỚC khi nhập kho**: tiếp nhận phiếu trả hàng từ KD/Kho, kiểm tra đánh giá tình trạng (`Đạt` / `Cần sửa chữa` / `Không đạt-Hủy`) và chỉ cho phép chuyển sang lập `PN Khách trả` nhập cộng dồn kho đối với phần `Đạt`.
  - Chỉ **số lượng Đạt QC** mới được phép lập/bàn giao `PN Sản xuất`, `PN Demo` hoặc `PN Khách trả` để Kho xác nhận nhập.
  - Quản lý NVL phục vụ QC (nhận, sử dụng, kiểm kê & hoàn trả cuối tháng).
  - Cảnh báo sản phẩm hoàn chỉnh chưa QC (`CB16`), đạt QC chưa lập PN (`CB17`), PN chưa được Kho xác nhận (`CB18`). Lọc theo thời gian, xuất Excel.

### Phân hệ 7: KẾ TOÁN (Accounting & Debt)
- **Liên thông**: Xem đối chiếu `SO / PGH` và `PO / PN`.
- **Xuất hóa đơn theo PGH**:
  - Kế thừa dữ liệu `PGH` và `SO`; lưu Số hóa đơn, Ngày hóa đơn, Giá trị, File hóa đơn (PDF/XML), tra cứu 2 chiều.
  - Trạng thái hóa đơn: `Chưa xuất` / `Đã xuất` / `Điều chỉnh` / `Thay thế`.
  - Cảnh báo chưa xuất khi đến thời điểm phải lập hóa đơn và cảnh báo sai lệch giá trị giữa Hóa đơn và PGH/SO.
- **Theo dõi Công nợ**:
  - **Công nợ Khách hàng (theo PGH)**: Mã/Tên KH, SO, PGH, ngày giao, số/ngày hóa đơn, giá trị phải thu, điều khoản & hạn thanh toán, đã thu, còn phải thu, số tiền & số ngày quá hạn, lịch sử thu tiền.
  - **Công nợ NCC (theo PO)**: Mã/Tên NCC, PO, ngày đặt, giá trị PO, **PN thực nhận**, số/ngày hóa đơn, **nghĩa vụ phải trả thực tế** (KHÔNG mặc định toàn bộ giá trị PO là công nợ phải trả; đối chiếu thực nhận & điều khoản), thanh toán trước (tạm ứng) theo dõi đối chiếu riêng, đã trả, còn phải trả, số tiền & số ngày quá hạn.
- **Quản lý Thanh toán**:
  - Cho phép thanh toán **một phần** (nhập số tiền) hoặc **toàn bộ** (tự điền số dư). Một PGH/PO được thanh toán nhiều lần.
  - **Chỉ cập nhật số dư sau khi Kế toán xác nhận**. Không ghi đè lần thanh toán trước; chặn thanh toán vượt số dư trong nghiệp vụ thông thường; thanh toán một phần **không làm thay đổi hạn thanh toán**; tự động hoàn tất khi số dư = 0.
  - **Hai trạng thái độc lập**:
    - Trạng thái thanh toán: `Chưa thanh toán` / `Một phần` / `Hoàn tất`.
    - Trạng thái thời hạn: `Chưa đến hạn` / `Sắp đến hạn` / `Đến hạn` / `Quá hạn`. *(Ví dụ: đã trả 70% nhưng 30% còn lại quá hạn thì vẫn hiển thị và cảnh báo quá hạn trên phần 30% còn lại)*.
- **Báo cáo & Phân quyền**: Báo cáo công nợ theo PGH, PO, KH, NCC, tuổi nợ (Aging), lịch sử thu/chi, tình trạng hóa đơn; xuất Excel. KD/Cung ứng chỉ xem công nợ thuộc phạm vi của mình (read-only); BGĐ xem tổng hợp; Kế toán xác nhận & khóa chứng từ (không tự ý sửa/xóa chứng từ đã xác nhận).

### Phân hệ 8: PHÁP CHẾ (Legal & Regulatory Affairs) — *Tab mới*
Thiết kế chuyên biệt cho doanh nghiệp nghiên cứu, sản xuất & kinh doanh **thiết bị phòng Lab và Y tế**:
- **1. Hồ sơ Pháp lý Thiết bị Y tế & Phòng Lab (Regulatory Registry)**:
  - Quản lý danh mục giấy phép gắn với từng `product_id` (mã sản phẩm sản xuất/OEM):
    - Phân loại TBYT (Loại A, B, C, D theo Nghị định 98/2021/NĐ-CP & 07/2023/NĐ-CP).
    - Số công bố tiêu chuẩn áp dụng / Số đăng ký lưu hành (ĐKLH) Bộ Y tế / Sở Y tế.
    - Chứng nhận hệ thống chất lượng & sản phẩm: ISO 13485, ISO 9001, CFS (Lưu hành tự do), CE/FDA, CO/CQ, Giấy kiểm định/hiệu chuẩn thiết bị đo lường.
  - Theo dõi ngày cấp, ngày hết hạn, cơ quan cấp, phiên bản tài liệu, file PDF đính kèm bảo mật.
  - **Liên thông nghiệp vụ**: Hiển thị trạng thái pháp lý (Hợp lệ / Sắp hết hạn / Hết hạn / Chưa công bố) ngay khi Kinh doanh lên Báo giá/SO hoặc tham gia thầu.
- **2. Quản lý Hợp đồng & Hồ sơ Đấu thầu**:
  - Hợp đồng kinh tế (KH/NCC), Hợp đồng nguyên tắc, NDA, Thỏa thuận bảo hành/chuyển giao, Hồ sơ mời thầu/dự thầu (HSMT/HSDT), Bảo lãnh dự thầu/thực hiện hợp đồng.
  - Luồng rà soát & phê duyệt pháp lý: `Nháp` → `Chờ Pháp chế rà soát` → `Yêu cầu chỉnh sửa` → `Đã duyệt pháp lý` → `Đã ký` → `Hết hiệu lực / Thanh lý`.
  - Liên kết 2 chiều với `SO` / `PO` / `Khách hàng` / `NCC`.
- **3. Hồ sơ Pháp lý Doanh nghiệp & Cảnh báo tự động**:
  - Giấy phép ĐKKD, Giấy chứng nhận đủ điều kiện sản xuất/mua bán TBYT, PCCC, Môi trường, Sở hữu trí tuệ (nhãn hiệu, sáng chế từ R&D).
  - Cảnh báo tự động trước hạn 90 / 60 / 30 ngày (cấu hình được) cho giấy phép lưu hành, chứng chỉ ISO, hợp đồng sắp hết hạn, bảo lãnh sắp đáo hạn.
  - Phân quyền chặt chẽ: Tài liệu mật/hợp đồng/hồ sơ thầu chỉ người có quyền Pháp chế/BGĐ hoặc chủ sở hữu hợp đồng được xem và tải file.

### Phân hệ 9: APPLICATION (APP — Kỹ sư Ứng dụng) — *Tab mới*
Hiện thực hóa đầy đủ vai trò của bộ phận **APP** trong các quy trình phối hợp (Mục 7 V3) và hỗ trợ kỹ thuật thiết bị Lab/Y tế:
- **1. Quản lý Quy trình Demo Sản phẩm (6 bước chuẩn)**:
  - `1. Đề xuất (KD)` → `2. Lập kế hoạch (APP)` → `3. Duyệt kế hoạch (Quản lý)` → `4. Tiến hành Demo (APP)` → `5. Báo cáo sau Demo (APP)` → `6. Chăm sóc KH (KD)`.
  - Liên kết trực tiếp với **Đơn hàng Demo (`SO` loại Demo)** và **Kho hàng Demo** (theo dõi thiết bị mã Demo + Lot/Serial nào đang mang đi Demo ở khách hàng nào, ngày mượn, hạn thu hồi, tình trạng máy khi trả).
- **2. Đánh giá Tính khả thi Sản phẩm (Liên thông R&D & Kinh doanh)**:
  - Tiếp nhận yêu cầu từ Bước 1 của Quy trình Nghiên cứu SP (KD đề xuất) → APP lập phiếu Đánh giá tính khả thi (yêu cầu kỹ thuật, ứng dụng phòng Lab/lâm sàng, đối thủ, khuyến nghị Đạt/Không đạt) → Chuyển bước sang Quản lý RD lập kế hoạch.
- **3. Quản lý Lắp đặt, Đào tạo & Xử lý Sự cố (6 bước chuẩn)**:
  - `1. Đề xuất / Tiếp nhận sự cố (KD)` → `2. Lập kế hoạch (APP)` → `3. Duyệt kế hoạch (Quản lý)` → `4. Tiến hành xử lý (APP)` → `5. Báo cáo kết quả (APP)` → `6. Chăm sóc KH (KD)`.
  - Truy xuất theo **Số Serial thiết bị** đã giao cho KH (liên kết `SO` / `PGH` / `Hồ sơ QC` / Thời hạn bảo hành), ghi nhận nguyên nhân lỗi, linh kiện thay thế (liên kết tạo `PR` hoặc `SO hàng bù` nếu cần), biên bản nghiệm thu/bàn giao ký số hoặc đính kèm file.
- **4. Thư viện Tài liệu Kỹ thuật & Lịch công tác APP**:
  - Lưu trữ Application Notes, User Manual, SOP vận hành, tài liệu đào tạo gắn theo mã sản phẩm.
  - Lịch triển khai Demo / Lắp đặt / Xử lý sự cố theo kỹ sư APP (tránh trùng lịch thiết bị Demo và nhân sự).

---

# PHẦN V: HỆ THỐNG CẢNH BÁO TỰ ĐỘNG (ALERT ENGINE)
Tuân thủ nguyên tắc **CB15**: Cảnh báo **KHÔNG tự thay đổi tồn kho**, duy trì trạng thái Active đến khi nghiệp vụ được xử lý hợp lệ, liên kết trực tiếp đến chứng từ gốc, lưu lịch sử, hỗ trợ cấu hình ngưỡng/thời hạn và **tự động chuyển cấp (escalation)** lên Trưởng phòng / BGĐ khi quá hạn.

Triển khai đầy đủ:
1. **Nhóm Kho, NVL & Sản xuất (CB01 – CB21)**:
   - `CB01` Tồn dưới định mức (Kho, Cung ứng) | `CB02` Thiếu NVL vượt tồn khả dụng (Kho, Cung ứng, Phòng đề xuất) | `CB03` PR quá hạn xử lý | `CB04` Đã xuất nhưng phòng chưa xác nhận nhận | `CB05` Đề xuất bổ sung khi phòng vẫn còn tồn NVL cùng mã | `CB06` Quá hạn cập nhật sử dụng NVL | `CB07` NVL sắp hết hạn dùng | `CB08` Đến kỳ kiểm kê (mặc định trước cuối tháng 5 ngày, cấu hình được) | `CB09` Chưa kiểm kê (trước cuối tháng 2 ngày & khi đến hạn) | `CB10` Chênh lệch kiểm kê | `CB11` Chưa hoàn trả NVL dư cuối tháng | `CB12` Phiếu hoàn trả chưa được Kho xác nhận nhập lại | `CB13` PO mua hàng chậm quá hạn giao | `CB14` Quá hạn cuối tháng còn nghiệp vụ treo (Trưởng phòng, BGĐ) | `CB16` Lắp ráp hoàn tất chưa QC | `CB17` Đạt QC chưa lập PN sản xuất | `CB18` Đã lập PN chưa Kho xác nhận | `CB19` Chặn xác nhận vượt SL đạt QC | `CB20` Chặn xác nhận thiếu Lot/Serial bắt buộc | `CB21` LSX chưa đủ kế hoạch khi đến hạn.
   - **Cảnh báo định kỳ tồn kho**: Tự động chạy vào **ngày 25 hàng tháng** (cấu hình được).
2. **Nhóm Kế toán**: Chưa xuất hóa đơn; Sai lệch giá trị hóa đơn vs chứng từ; KH sắp đến hạn / đến hạn / quá hạn; NCC sắp đến hạn / đến hạn / quá hạn; Công nợ thiếu hạn thanh toán; Thanh toán đã ghi nhận nhưng chưa xác nhận.
3. **Nhóm Pháp chế & Application**: Giấy phép lưu hành TBYT / Chứng chỉ ISO / Hợp đồng sắp hết hạn (90/60/30 ngày); Thiết bị Demo quá hạn thu hồi; Ticket sự cố quá SLA xử lý.

---

# PHẦN VI: CÔNG NGHỆ ĐỀ XUẤT & GIAO THỨC THỰC THI THEO PHASE

### Tech Stack khuyến nghị (Ưu tiên an toàn kiểu dữ liệu & bảo mật)
- **Backend**: NestJS (TypeScript strict) hoặc Next.js Route Handlers + Service Layer tách bạch hoàn toàn (hoặc FastAPI + SQLAlchemy 2.0 + Pydantic v2).
- **Database**: **PostgreSQL 16+** với Prisma hoặc Drizzle ORM (100% versioned migrations, strict foreign keys, check constraints, partial unique indexes).
- **Frontend**: Next.js (App Router) + TypeScript strict + Tailwind CSS + TanStack Query (cấu hình `refetchOnWindowFocus` hợp lý, không dùng cache cũ để ghi đè server).
- **Background Jobs (Alert Engine)**: BullMQ / Cron Worker chạy định kỳ kiểm tra cảnh báo và gửi thông báo theo đúng phạm vi phòng ban.
- **File Storage**: S3 / MinIO (hoặc thư mục ngoài webroot) với tên file ngẫu nhiên và signed/authenticated download API.

### GIAO THỨC THỰC THI BẮT BUỘC (KHÔNG CODE Ồ ẠT 1 LẦN)
Hãy làm việc tuần tự theo **6 Phase**. Sau mỗi Phase, **DỪNG LẠI**, trình bày kết quả, chạy lệnh kiểm thử (`typecheck`, `migration`, `unit/integration tests`) và chờ tôi xác nhận trước khi sang Phase tiếp theo:

- **Phase 1 — Kiến trúc, CSDL & Bảo mật nền tảng**:
  - Tạo file **`ENGINEERING_RULES.md`** (hoặc `AGENTS.md`) ngay tại thư mục gốc dự án chứa toàn bộ "Luật thép" ở Phần I & II để mọi phiên làm việc sau luôn tuân thủ, không bị trôi context.
  - Thiết kế ERD chi tiết + file Migration PostgreSQL cho toàn bộ 9 phân hệ (bao gồm `document_sequences`, `audit_logs`, `warehouse_stock_ledger`, `dept_material_ledger`, `version` locking, `CHECK`/`UNIQUE` constraints).
  - Xây dựng Auth (Argon2id/bcrypt, HttpOnly session, fail-fast secret), RBAC/ABAC kiêm nhiệm, Upload file bảo mật (cấm Base64), và cấu trúc AppShell.
- **Phase 2 — Danh mục dùng chung, Kho & Quản lý NVL Bộ phận**:
  - Master Catalog (1 mã NVL duy nhất, mã Demo riêng), Inventory Ledger ACID, Xuất kho PG (khóa sửa sau phát hành), Nhập kho 5 loại PN, Tiếp nhận/Sử dụng/Kiểm kê/Hoàn trả NVL tại bộ phận.
  - Viết Integration Tests chứng minh: không âm tồn, ghi nhận sử dụng không giảm tồn kho lần 2, concurrent outbound không race condition, optimistic lock trả 409.
- **Phase 3 — Kinh doanh & Cung ứng**:
  - QT, SO (đặt/demo/trả/bù + duyệt), nhân đôi chứng từ, khóa SO khi đã giao/hóa đơn, Pipeline bán hàng 8 bước, PR → PO (SX/RD/OEM), xuất Excel chuẩn.
- **Phase 4 — Lắp ráp, R&D & QC**:
  - Lệnh sản xuất, tự sinh Lot/Serial, Lắp ráp cơ khí/điện/hoàn chỉnh, Quy trình R&D 10 bước, Hồ sơ QC (phần cứng/phần mềm/hiệu năng), cổng chặn CB19/CB20 khi bàn giao PN sản xuất/Demo cho Kho.
- **Phase 5 — Kế toán & Hệ thống Cảnh báo tự động**:
  - Hóa đơn theo PGH, Công nợ KH (PGH) & NCC (PO đối chiếu PN), thanh toán nhiều lần 1 phần/toàn bộ, trạng thái thanh toán & thời hạn độc lập, báo cáo tuổi nợ, Alert Engine (CB01–CB21 + ngày 25 hàng tháng + Kế toán).
- **Phase 6 — Tab Pháp chế, Tab Application & Kiểm định Bảo mật/Toàn vẹn (Security Audit)**:
  - Hoàn thiện Tab Pháp chế (Hồ sơ TBYT NĐ 98, Hợp đồng/Thầu, Cảnh báo hạn) & Tab Application (Demo 6 bước, Đánh giá khả thi R&D, Xử lý sự cố 6 bước theo Serial, Quản lý máy Demo).
  - Chạy toàn bộ bộ test kiểm định: phân quyền chéo phòng ban (403), chặn giả mạo `actor_id`, tải file trái phép (403), test tải lớn/phân trang, kiểm tra không có silent write failure.

**Bắt đầu ngay từ Phase 1**: Trước khi viết code, hãy trình bày **Đề xuất thiết kế ERD (danh sách bảng + quan hệ + ràng buộc khóa/CHECK quan trọng)** và **Ma trận phân quyền RBAC cho 9 phòng ban** để tôi duyệt.
````
