# AGENTS.md — Hướng dẫn cho AI Coding Agents

Trước khi lập kế hoạch, thiết kế hoặc viết bất kỳ dòng code nào trong repository `locgiang-portal`, bạn **BẮT BUỘC** đọc và tuân thủ:

1. [`ENGINEERING_RULES.md`](./ENGINEERING_RULES.md) — Bộ luật kỹ thuật, CSDL, bảo mật và chống lỗi Vibe Coding bất biến.
2. [`docs/MASTER_PROMPT.md`](./docs/MASTER_PROMPT.md) — Đặc tả đầy đủ 9 phân hệ (Kinh doanh, Cung ứng, Kho, Lắp ráp, RD, QC, Kế toán, Pháp chế, Application), thông tin công ty/logo và lộ trình thực thi 6 Phase.
3. [`docs/requirements/LOC_GIANG_YEU_CAU_IT_V3.docx`](./docs/requirements/LOC_GIANG_YEU_CAU_IT_V3.docx) — Tài liệu yêu cầu nghiệp vụ gốc V3.

## Giao thức làm việc bắt buộc
- Làm việc tuần tự theo **6 Phase** định nghĩa trong `docs/MASTER_PROMPT.md`.
- Không code ồ ạt nhiều phase cùng lúc. Sau mỗi Phase, chạy đầy đủ `typecheck`, `migration`, và `unit/integration tests` rồi dừng lại báo cáo để người dùng duyệt trước khi sang Phase tiếp theo.
- Không bao giờ bỏ qua lỗi test hoặc làm yếu các ràng buộc bảo mật/DB (`CHECK`, `UNIQUE`, `version` optimistic locking, Server-side RBAC).
