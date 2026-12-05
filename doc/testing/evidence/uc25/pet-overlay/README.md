# UC-25 — Pet dropdown overlay

Ngày 05/12/2026. Base develop: 307a63bd. Source commit: 598fd17aceef25fe8c9938e42aab010682a9dffc.

## Phạm vi

Danh sách chọn thú cưng nổi ngay dưới trigger, đè lên phần nội dung bên dưới mà không làm giãn panel hoặc dịch chuyển các trường. Giữ nguyên quy tắc một thú cưng/booking (GBR-20), thao tác Chọn/Thay đổi/Đóng, đánh dấu thú cưng đang chọn và xử lý bàn phím. Chỉ thay đổi frontend và tài liệu, không đổi API, chính sách giá hay collection.

## Kiểm tra

- Frontend npm run lint: PASS.
- Jest --runInBand --silent --runTestsByPath tests/unit/uc25-single-pet-layout.test.jsx: 9/9 PASS.
- Frontend npm run build: PASS (cảnh báo chunk >500 kB).
- Browser: mở/đóng, đổi thú cưng, Escape trả focus về trigger. Đo tọa độ/kích thước trigger, help text, panel, nút hồ sơ, vùng địa chỉ/số buổi, lịch và tóm tắt trước/sau khi mở. Độ dịch chuyển tối đa 0 px ở cả ba viewport; menu absolute, cùng bề rộng trigger, không tràn ngang.

| Viewport | Đóng | Mở |
| --- | --- | --- |
| 1440 × 1000 | [Ảnh](1440-closed.png) | [Ảnh](1440-open.png) |
| 390 × 844 | [Ảnh](390-closed.png) | [Ảnh](390-open.png) |
| 320 × 844 | [Ảnh](320-closed.png) | [Ảnh](320-open.png) |

[JSON phép đo](results.json).

Môi trường: build frontend từ source nêu trên, preview 4500 qua backend demo cô lập sẵn có 4495. Customer /api/v1/me trả 200. Chromium emulation, DOM click có elementFromPoint hit-test, Escape tổng hợp; không phải thiết bị vật lý. Script CDP ban đầu timeout, lần kiểm tra sau hoàn tất cả ba viewport. Chỉ nghiệm thu UI, không submit booking, không thanh toán, không tạo collection hay tác động VPS. Chưa chạy toàn bộ suite dự án.
