# UC25 — Xóa buổi ngay trên lịch

Base: `4b27ee8c`. Chỉ áp dụng trong selected-service UC25.
Ba component lịch dùng chung giữ nguyên; lịch riêng tái sử dụng CalendarMonth
và CSS nền, các quy tắc nghiệp vụ và hợp đồng API không thay đổi.

Chrome (BookingFlow thật với API fixture, không phải E2E backend):
- 1440, 390, 320 px: chọn 2 buổi 15 phút, nút × và giờ không chồng nhau,
  không tràn ngang; nút xóa 24×24 px desktop, 44×44 px mobile.
- Xóa bằng CDP mouse event, cập nhật số buổi, hoàn tác, chỉnh không xóa,
  xóa đến buổi cuối và hoàn tác. Mobile dùng viewport emulation.
- 6 ảnh và results.json trong thư mục này.

Regression: 9 suites, 179/180 PASS lượt đầu; ca mixed-location pickup
còn lại thất bại do test dùng selector của màn cũ, đã sửa selector để nhập
ngày giờ qua đúng trường UC25 và chạy riêng PASS. Không tuyên bố một lượt
180/180 hoàn chỉnh. Lint và kiểm tra kiến trúc đạt.
