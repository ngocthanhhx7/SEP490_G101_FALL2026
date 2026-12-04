# UC-25 — nghiệm thu Create Booking

- Source được kiểm tra: `3bb875bfb7a05c9a2ccd1501eeb4380a921ef344`.
- Ngày kiểm tra: 04/12/2026 (giờ Việt Nam).
- Môi trường: frontend production build, backend thật, MongoMemoryReplSet độc lập, dữ liệu Customer/thú cưng/địa chỉ tổng hợp. Đăng nhập qua màn hình OTP demo của dự án. Không dùng VPS, thông tin khách hàng thật hay thanh toán production.
- Chrome headless: desktop 1440px, mobile 390px. Các ảnh và JSON được ghi trực tiếp từ phiên kiểm thử.

| Trường hợp | Desktop | Mobile |
| --- | --- | --- |
| Đăng nhập Customer, chọn một thú cưng và địa chỉ | Pass | Pass |
| Chặn lịch dưới 2 giờ và hai buổi trùng giờ | Pass | Pass |
| Hai buổi, nhập yêu cầu chăm sóc, báo giá chi tiết | Pass | Pass |
| Chặn xác nhận khi thiếu consent UC40; xác nhận chính sách | Pass | Pass |
| API đọc lại booking đã lưu: 2 visits, AWAITING_PAYMENT, UNPAID, PREPAY | Pass | Pass |
| Không tràn ngang ở bước báo giá | Pass | Pass |

`results.json` ghi kết quả API đọc lại booking và kích thước viewport.

Ảnh cho mỗi viewport: `01-price` (báo giá), `02-sitter` (người chăm sóc), `03-confirm` (xem lại), `04-payment` (đơn đã lưu và thời hạn thanh toán).

Kiểm thử tự động trên source: backend 339/339 (15 suites), frontend 143/143 (9 suites); architecture, lint backend/frontend, build frontend và git diff --check đều đạt. Hồi quy counter/grooming có chạy. FACILITY, phí pickup thay đổi/quá xa/không xác định khoảng cách, MSG153 và MSG162 có kiểm thử tự động; không phải các kịch bản browser E2E đã nghiệm thu. Không mở link payOS thật, không xác nhận giao dịch tài chính.

R3 ngày 03/12/2026, UC25 trang 136–137 và Screen 7.1.1 trang 244–247 cho phép địa điểm theo cấu hình, gồm FACILITY phù hợp. README backend ngày 01/12/2026 còn ghi giới hạn HOME/OUTDOOR; cần reviewer xác nhận cách áp dụng R3 mới. Grooming cửa hàng vẫn đi UC58.
