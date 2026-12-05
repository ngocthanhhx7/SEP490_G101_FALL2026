# UC25 — panel và chữ hành động thay mũi tên

- Source: [ac18783b](https://github.com/ngocthanhhx7/SEP490_G101_FALL2026/commit/ac18783b1c714539d88e7864f916d767d7f9ef56).
- Ngày 05/12/2026, giờ Việt Nam. Production build index-Cw_yjORo.css / index-BwY_-1D8.js; runner kiểm tra browser đã tải đúng asset.
- Customer demo, API /api/v1/me trả HTTP 200 và CUSTOMER tại thời điểm chụp. Backend thật với MongoMemoryReplSet độc lập, dữ liệu tổng hợp; không sử dụng VPS, provider production hoặc thanh toán thật.
- Mục tiêu: panel gọn theo mẫu, chữ Thay đổi màu tím nằm bên phải giá trị trong cùng ô chọn; Chọn khi chưa chọn, Đóng khi mở. Giữ label/value truy cập, dấu check và quy tắc một pet cho mỗi booking. Không khôi phục chevron hoặc mũi tên native.

| Trạng thái | Desktop 1440px | Mobile 390px | Mobile 320px |
| --- | --- | --- | --- |
| Chưa chọn — Chọn | [Ảnh](desktop-01-choose.png) | [Ảnh](mobile-01-choose.png) | [Ảnh](mobile-320-01-choose.png) |
| Đã chọn — Thay đổi | [Ảnh](desktop-02-change.png) | [Ảnh](mobile-02-change.png) | [Ảnh](mobile-320-02-change.png) |
| Mở danh sách — Đóng | [Ảnh](desktop-03-close.png) | [Ảnh](mobile-03-close.png) | [Ảnh](mobile-320-03-close.png) |
| Chọn địa chỉ HOME | [Ảnh](desktop-04-home-address.png) | [Ảnh](mobile-04-home-address.png) | [Ảnh](mobile-320-04-home-address.png) |
| Chọn địa chỉ pickup | [Ảnh](desktop-05-pickup.png) | [Ảnh](mobile-05-pickup.png) | [Ảnh](mobile-320-05-pickup.png) |

## Kết quả

- Runner browser exit 0 ở cả ba viewport. Kiểm tra đủ ba chữ hành động, đổi pet, aria-expanded và aria-haspopup, giữ check ở option được chọn; trigger không có SVG mũi tên hoặc pseudo-element chevron. Các chữ hành động không đè lên giá trị.
- ArrowDown mở, End di chuyển focus, click chọn pet, Escape đóng và trả focus về trigger. Outline option solid 2.4px. Các thao tác dùng DOM click/change và keydown mô phỏng trên Chromium; không phải phím vật lý hay thiết bị mobile thật.
- Select HOME và pickup: appearance = none, background-image = none, cao 44px desktop và 48px mobile; chọn được địa chỉ demo và pickup 2 km / 20.000đ. Fixture không có select nhiều địa điểm; CSS vẫn áp dụng cho mọi select trong booking-compose.
- Scroll width/viewport: 1425/1440, 390/390, 320/320. Màn 320px cho phép tên pet xuống dòng; chuỗi địa chỉ dài có thể bị cắt trong native select khi đóng, không thay đổi giá trị đã chọn. Không tuyên bố khớp từng pixel với ảnh mẫu.
- [JSON kết quả](results.json) ghi đúng source và asset đã kiểm tra. 15 ảnh chụp trực tiếp từ browser, riêng pickup mobile chụp vùng trường liên quan để tránh sticky header. Không commit script runner local.

## Kiểm thử hồi quy

- Frontend 101/101 test (4 suites: service-booking, uc25-single-pet-layout, booking-checkout, shop-grooming).
- Backend booking-checkout 70/70 test. Architecture, lint frontend/backend, frontend build đạt; build vẫn có cảnh báo bundle trên 500 kB.
- Không sửa backend, giá, DB hay chính sách. Đợt browser này chỉ kiểm tra thao tác UI, không tạo booking mới, không thực hiện thanh toán. Giới hạn evidence MSG162 hậu thanh toán giả lập vẫn ghi tại [evidence trước](../layout-review/README.md).
