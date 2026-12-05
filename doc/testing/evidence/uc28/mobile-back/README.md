# UC-28 — Mobile Back navigation

Ngày nghiệm thu: 05/12/2026.
Source: `93b5d14913713462d8f049190dee3959e9466f7f`; base develop: `fe4bbf9c`.

## Phạm vi

R3 trang 60 (UC-26/27/28), R4 mục 7.5 trang 191: Customer xem lịch từng buổi của booking. Route M12B thiếu parent động nên Back về /account. Bản sửa đưa Back về chi tiết cùng booking (UC-27), không đổi nội dung lịch, tab, quyền truy cập hoặc backend.

## Kiểm tra

- Trước sửa: PhoneAppShell.test.jsx — 3 regression test thất bại đúng lỗi Back, 9 test đạt.
- Sau sửa: 6 integration suites (PhoneAppShell, VisitSchedulePage, CustomerBookingDetailRoute, CustomerBookingDetailVisitTracker, CustomerBookingPaymentAction, CustomerBookingsPage) — 49/49 test đạt, chạy Jest với --runInBand --silent --runTestsByPath.
- Frontend: npm run lint và npm run build đạt; build có cảnh báo kích thước chunk >500 kB.
- Backend: npm run check:architecture đạt. Không sửa backend; không chạy toàn bộ backend suite trong lượt này.

## Evidence trình duyệt

| Viewport | Kiểm tra | Ảnh |
| --- | --- | --- |
| 390 × 844 | Mở UC28 trực tiếp, click Back về UC27 cùng booking ID, giữ tab Đơn chăm sóc | [Trước](390-01-schedule.png), [Sau](390-02-detail.png) |
| 320 × 844 | Tương tự, giữ đúng booking và tab | [Trước](320-01-schedule.png), [Sau](320-02-detail.png) |
| 1440 × 1000 | Lịch hiển thị đúng, Back desktop có href đúng, không có mobile header | [Desktop](1440-01-schedule.png) |

Hai viewport mobile đều có scrollWidth bằng viewport (390/320 px) tại màn lịch, hiển thị hai buổi. Kết quả đo và URL thực tế: [results.json](results.json).

## Môi trường và giới hạn

Chromium giả lập viewport mobile, click DOM (không phải thiết bị vật lý hoặc kiểm thử bàn phím). Desktop kiểm tra href, chưa click Back. Frontend production build từ source trên (index-CRPjuRQE.css, index-BDF4RQ4-.js), phục vụ qua preview chỉ đọc trên loopback 4498, dùng backend fixture tổng hợp cô lập đã có trên 4495; không phải E2E toàn stack cùng SHA. Customer đã đăng nhập, /api/v1/me trả HTTP 200 và role CUSTOMER. Booking demo có hai buổi; thông báo xác nhận thanh toán trong ảnh phản ánh dữ liệu adapter giả lập trước đó, không chứng minh giao dịch payOS thật. Không thay đổi booking, gọi provider thật, sử dụng VPS hay dữ liệu khách thật.
