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

R3 ngày 03/12/2026, UC25 trang 136–137 và Screen 7.1.1 trang 245–247 cho phép địa điểm theo cấu hình, gồm FACILITY phù hợp. Trích UC25 bước 4 (trang 136): “at home, at the shop or outdoor”; “pick-up and return at home for a visit at the shop if wanted”. Bước 4.1 (trang 137): “The visit at the shop is booked without pick-up (GBR-53).” Screen 7.1.1 (trang 246): “A service with no place set cannot be booked”. Phạm vi đề xuất thay đổi so với quyết định HOME/OUTDOOR ngày 01/12 đã được ghi rõ trong [README backend](../../../../backend/src/services/booking-proposals/README.md), [README frontend](../../../../frontend/src/utils/README.md) và [hợp đồng checkout API](../../../api/employee-scheduling-checkout.md), chờ reviewer xác nhận. Grooming cửa hàng vẫn đi UC58; không đổi UC96.

## Bổ sung nghiệm thu review PR #719 — 05/12/2026 (giờ Việt Nam)

Source mới: [103759ff](https://github.com/ngocthanhhx7/SEP490_G101_FALL2026/commit/103759ff548f4152f1d65b36f758cf857f22f623).
Xem [ảnh và kết quả browser mới](layout-review/README.md). Bộ ảnh cũ ở trên
vẫn là kết quả của source 3bb875bf, không được gán lại cho bản mới.

## Nghiệm thu quy chuẩn dropdown — 05/12/2026

Source [a10fb0b1](https://github.com/ngocthanhhx7/SEP490_G101_FALL2026/commit/a10fb0b18a60d8fc1ba6aa0a4e0b0f86f840273a): bỏ chevron đóng/mở và ẩn mũi tên select native. Xem [ảnh và kết quả đo CSS trên browser desktop/mobile](dropdown-review/README.md). Evidence nghiệp vụ trước đó vẫn ghi đúng source cũ.

## Nghiệm thu chữ hành động và panel gọn — 05/12/2026

Source [ac18783b](https://github.com/ngocthanhhx7/SEP490_G101_FALL2026/commit/ac18783b1c714539d88e7864f916d767d7f9ef56): giữ panel thú cưng/địa chỉ gọn theo mẫu, dùng Chọn / Thay đổi / Đóng thay mũi tên. Xem [15 ảnh browser, kết quả và giới hạn kiểm thử](dropdown-affordance-review/README.md). Các bộ evidence trước vẫn thuộc đúng source đã ghi.

## Nghiệm thu bổ sung luồng chính và hậu thanh toán giả lập — 05/12/2026

Source [d40088dd](https://github.com/ngocthanhhx7/SEP490_G101_FALL2026/commit/d40088ddeee8a44388305f465d3d4ed83a03176a): [ảnh desktop/mobile, readback trước/sau thanh toán, kết quả hồi quy và giới hạn](final-acceptance/README.md). Bốn lượt SYSTEM/MSG162 xác minh thanh toán giả lập thành công; không phải giao dịch payOS thật.
