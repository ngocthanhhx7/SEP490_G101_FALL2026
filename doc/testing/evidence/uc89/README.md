# UC-89 — Browser evidence for PR #718

- Source đã nghiệm thu: [90515b01](https://github.com/ngocthanhhx7/SEP490_G101_FALL2026/commit/90515b019c462eab2bdc82086819c360747c57c1).
- Ngày kiểm thử: 04/12/2026. Chrome desktop sau đăng nhập Admin bằng UI; MongoDB replica set cô lập, dữ liệu tổng hợp, provider thật tắt.
- [PR #718](https://github.com/ngocthanhhx7/SEP490_G101_FALL2026/pull/718) · [CI source 6/6](https://github.com/ngocthanhhx7/SEP490_G101_FALL2026/actions/runs/47301355356) · [Kết quả đo JSON](results.json).
- Lệnh local (tại package tương ứng): backend npm test -- --runTestsByPath tests/integration/fe20-operational-reports.test.js tests/integration/p28-runtime-routes.test.js (30/30); frontend npm test -- --silent --runTestsByPath tests/integration/OperationalReportsPage.test.jsx tests/integration/StaffBookingDetailRoute.test.jsx (22/22).
- Browser: node uc89-e2e-real.cjs (local harness, không commit script demo; dùng API và giao diện thật, không mock response, không inject phiên).

| Kiểm tra | Ảnh bằng chứng |
| --- | --- |
| Desktop 1280 px | [Ảnh](desktop-1280.png) |
| Desktop 1440 px | [Ảnh](desktop-1440.png) |
| Desktop 1920 px | [Ảnh](desktop-1920.png) |
| Lịch đặt | [Trang 1](tab-bookings.png), [Trang 2](page2-bookings.png) |
| Buổi chăm sóc | [Trang 1](tab-visits.png), [Trang 2](page2-visits.png) |
| Thanh toán | [Trang 1](tab-payments.png), [Trang 2](page2-payments.png) |
| Hoàn tiền | [Ảnh](tab-refunds.png) |
| Khoảng ngày không có dữ liệu | [Ảnh](empty-custom-period.png) |
| Keyboard/focus | [Ảnh](keyboard-focus.png) |
| Lỗi tải do chặn request báo cáo trong Chromium | [Ảnh](network-load-error.png) |
| Thử lại thành công | [Ảnh](retry-success.png) |

Tổng hợp: 26 lịch đặt, 26 buổi, 5 lịch cửa hàng; thu 5.250.000 đồng gồm tip 20.000 đồng; hoàn ghi nhận 135.000 đồng. 27 dòng thanh toán, 4 thất bại. Chi tiết bộ lọc và đo layout tại results.json.

Phân quyền ngoài Admin: integration backend/frontend kiểm tra Staff, Sale Staff, Pet Sitter, Customer. Browser role ngoài Admin chưa nghiệm thu bằng phiên đăng nhập thật tại thời điểm lưu bộ ảnh này.

Evidence được bổ sung trong cùng PR theo yêu cầu review. Commit evidence chỉ thêm tài liệu và ảnh, không thay đổi source/runtime, dependency hoặc cấu hình CI. CI phải chạy lại trên head mới; không suy diễn kết quả của head cũ thành kết quả của head mới. Không chứa dữ liệu thật, OTP, token hoặc thông tin liên hệ cá nhân.

## Nghiệm thu hai P2 của review — 05/12/2026

Bản sửa `a5b003ab39253d99e739d3e97e038655f8535d25` đã được nghiệm thu
trên Chrome bằng phiên Admin đăng nhập thủ công và MongoDB replica set cô lập.
Xem [kết quả đối chiếu từng khoản thu và ảnh browser mới](uc60-receipts-review/README.md).
Bộ ảnh ngày 04/12 ở trên vẫn thuộc source cũ, không phải evidence của bản sửa.
