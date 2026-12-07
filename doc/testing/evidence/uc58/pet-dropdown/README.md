# UC-58 — Dropdown chọn nhiều thú cưng

- Source: `9f0e0a10706fbcca177110bcd679fb1b60a4bb46`, base `348b8951` (develop).
- Ngày kiểm tra: 05/12/2026. Customer demo, Chrome, viewport emulation.
- Dữ liệu tổng hợp qua HTTP fixture local; hai thú cưng demo, 20 thú cưng giả lập riêng trong tab để kiểm tra cuộn. Không gửi lệnh đặt lịch thật, không tạo collection hoặc thay đổi database.

## Kết quả

| Kích thước / tình huống | Dịch chuyển tối đa khi mở dropdown | Bằng chứng |
| --- | --- | --- |
| 1440 px | 0 px | [Đóng](1440-closed.png), [Mở](1440-open.png) |
| 390 px | 0 px | [Đóng](390-closed.png), [Mở](390-open.png) |
| 320 px | 0 px | [Đóng](320-closed.png), [Mở](320-open.png) |
| 320 px, 20 thú cưng | 0 px; cuộn trong menu | [Ảnh](320-20-pets-scroll.png) |
| Chọn hai thú, báo giá, bỏ chọn một thú | PASS | [Ảnh báo giá](1440-two-pets-price.png) |

Số liệu từ bounding rect của các bước, bảng giá và trigger khi mở/đóng, lưu tại [results.json](results.json). Escape đưa focus về trigger ở cả ba viewport. Kiểm tra trình duyệt bằng CDP, không phải thiết bị cảm ứng vật lý.

## Kiểm tra tự động

- Frontend ESLint: PASS.
- Jest: 7 suite, 102/102 test PASS (`GroomingBookingPage`, `ShopGroomingEntryPoints`, `GroomingCustomerCancel`, `grooming-booking-api`, `grooming-booking-utils`, `shop-grooming`, `uc25-single-pet-layout`).
- `npm run build`: PASS; cảnh báo kích thước chunk.
- Backend `npm run check:architecture`: PASS. Không thay đổi backend, không chạy luồng ghi dữ liệu thật.

Kiểm thử này xác nhận thay đổi giao diện và các hồi quy có liên quan; không thay thế nghiệm thu E2E grooming với backend thật, nhân sự SHOP hoặc thanh toán.
