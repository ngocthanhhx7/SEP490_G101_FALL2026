# M2 ngoại tuyến

Chạy trong `backend/` với Node theo manifest. Không cần thông tin đăng nhập, MongoDB hay dịch vụ tuyến.

- `npm run matching:replay` chạy một yêu cầu từ `fixture.js` qua bộ chuyển đổi snapshot trong `replay.js`. Thêm `-- --shadow` để so sánh với M2. Bỏ tùy chọn để trở lại báo cáo baseline.
- `npm run --silent matching:simulate -- 32` dùng `simulate.js` để tổng hợp 32 ngày. Mặc định 8 ngày. `simulation.js` xếp hạng, mô phỏng phản hồi, chèn từng ca và kiểm tra lại lịch cuối ngày.
- `npm test -- --runTestsByPath tests/unit/m2-simulation.test.js` kiểm tra giả định mô phỏng và hồi quy.

Các lệnh chỉ in kết quả ra stdout. Cờ CLI không thay đổi máy chủ. Xem [thiết kế và kết quả mô phỏng](../../../doc/testing/m2-simulation.md).
