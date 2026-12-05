# UC-87 — Customer-only ratings (GBR-48)

Ngày kiểm tra: 05/12/2026. Base develop: `307a63bd59ac8a330d99bd7718208135131ef14e`.
Source: `edbe804e599be6c7ee22fa2058af94b21b5d8b2a`. SHA-256 của diff source so với base được lưu trong [results.json](results.json). Build frontend: index-CC0iLgOX.js, index-U5Th-ibk.css.

## Phạm vi

R3 trang 316–317, GBR-48 trang 421; R4 mục 15.5 trang 268. Chỉ Customer đánh giá Pet Sitter, một lần/booking/sitter, trong 7 ngày từ kết thúc booking. Loại route/controller và UI/adapter đánh giá ngược; direct import service cũ từ chối 403 mà không gọi repository/policy. Không đổi giao diện Customer, schema, index, migration, collection hoặc dữ liệu VPS. Giữ các bản ghi lịch sử và bộ lọc điểm công khai.

## Kiểm thử tự động

- Backend lint và npm run check:architecture: PASS.
- Backend: 10 suite review/complaint/profile/directory/tracker, 84 test PASS; 26 TODO ngoài các test UC87-03/05/06/07 đã đồng bộ.
- Mongo integration: employee-scheduling.test.js --testNamePattern='UC87|nobody can be rated' — 3 PASS, 131 skipped theo bộ lọc. Kiểm tra deadline, Work done/No service, concurrent submit, một đánh giá mỗi booking/sitter, profile/list ngay sau ghi.
- Frontend lint và build: PASS (cảnh báo chunk >500 kB). 6 suite liên quan (booking-sitter-ratings, review-api, VisitReviewAndComplaintPages, CustomerBookingDetailRoute, CustomerBookingDetailVisitTracker, App): 50 PASS.
- Không tuyên bố toàn bộ suite dự án PASS; lần gọi npm test thứ hai nhận tham số không đúng, đã dừng và chạy lại đúng bộ lọc trên.

## Browser acceptance

| Viewport | Panel | Dialog | Lưu | Directory |
| --- | --- | --- | --- | --- |
| 1440 × 1000 | [Ảnh](1440-01-panel.png) | [Ảnh](1440-02-dialog.png) | [Ảnh](1440-03-saved.png) | [4.0 / 5, 1 đánh giá](1440-04-directory.png) |
| 390 × 844 | [Ảnh](390-01-panel.png) | [Ảnh](390-02-dialog.png) | [Ảnh](390-03-saved.png) | [4.5 / 5, 2 đánh giá](390-04-directory.png) |
| 320 × 844 | [Ảnh](320-01-panel.png) | [Ảnh](320-02-dialog.png) | [Ảnh](320-03-saved.png) | [4.0 / 5, 3 đánh giá](320-04-directory.png) |

[Hồ sơ Pet Sitter sau cả ba đánh giá](1440-05-sitter-profile.png): 4 / 5, 3 đánh giá, 6 buổi đã làm. [JSON kết quả](results.json) ghi nguồn, kích thước thực, API và dữ liệu đọc lại.

- Mỗi booking có hai buổi hoàn thành cùng sitter và một buổi huỷ. UI có một nút đánh giá; gửi thiếu sao không ghi dữ liệu; sau lưu và reload không còn nút.
- Gửi đánh giá lần hai qua visit hoàn thành khác của cùng booking trả 409 REVIEW_ALREADY_EXISTS. Visit bị huỷ trả 409 VISIT_NOT_ELIGIBLE.
- Khách khác chủ booking: 404; PET_SITTER gọi rating của Customer: 403; API đánh giá ngược đã bỏ: 404.
- Điểm sao 4, 5, 3 lần lượt lưu PUBLISHED trong reviews; danh sách cập nhật 4.0, 4.5, 4.0; profile cuối cùng 4.0.
- Kiểm tra tên collection trước/sau: 85 → 85, tập tên giống hệt.

Môi trường: frontend build và backend runtime từ worktree UC87 hiện tại, MongoMemoryReplSet 8.0.34 cô lập trên loopback, dùng các collection/index đã có trong source, các tài khoản/booking/visit tổng hợp. Session thật của ứng dụng được cấp qua helper local-only (không kiểm thử OTP). Không gọi VPS, provider thanh toán, email/SMS. Trạng thái thanh toán trong fixture là dữ liệu giả lập; không phải giao dịch thật. Chromium emulation và DOM click, không phải thiết bị vật lý. Helper/fixture nằm ngoài source và không commit.
