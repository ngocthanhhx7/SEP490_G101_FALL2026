# UC09 / UC56 — Purchase policy Back navigation

Ngày nghiệm thu: 05/12/2026. Base develop: 307a63bd. Source commit: e1284f5673b3b294e5f22e496531a17d21bebff5.

## Phạm vi

Link xem chính sách mua hàng đầy đủ từ chi tiết sản phẩm truyền product ID qua router state. Trang chính sách hiển thị Quay lại và trở về đúng sản phẩm; header mobile dùng cùng đích. Footer, truy cập trực tiếp và link checkout giữ Tất cả chính sách. Không đổi nội dung chính sách, API, quyền hay database.

## Kiểm thử

- Frontend npm run lint: PASS.
- Jest --runInBand --silent --runTestsByPath: ProductShop, PublicPolicies, PhoneAppShell, ProductTierCheckout, PublicShell, MobileCatalogHome — 109/109 tests PASS, 6/6 suites. Bao gồm Guest/Customer, nguồn không hợp lệ, đường vào từ footer và header mobile.
- Frontend npm run build: PASS (cảnh báo chunk >500 kB).
- Backend npm run check:architecture: PASS; backend không thay đổi.
- Chromium 1440, 390, 320 px: mở chính sách từ sản phẩm, reload, quay đúng sản phẩm, mở từ footer, về danh sách chính sách, truy cập trực tiếp. Mobile cũng kiểm tra click header Back. Dùng hai product ID riêng biệt; không tràn ngang.

| Viewport | Chi tiết ban đầu | Từ sản phẩm | Quay lại đúng sản phẩm | Từ footer |
| --- | --- | --- | --- | --- |
| 1440 × 1000 | [Ảnh](1440-01-product.png) | [Ảnh](1440-02-product-policy.png) | [Ảnh](1440-03-returned-product.png) | [Ảnh](1440-04-footer-policy.png) |
| 390 × 844 | [Ảnh](390-01-product.png) | [Ảnh](390-02-product-policy.png) | [Ảnh](390-03-returned-product.png) | [Ảnh](390-04-footer-policy.png) |
| 320 × 844 | [Ảnh](320-01-product.png) | [Ảnh](320-02-product-policy.png) | [Ảnh](320-03-returned-product.png) | [Ảnh](320-04-footer-policy.png) |

[JSON kết quả](results.json).

Môi trường: frontend production build từ source trên, preview loopback 4501, product HTTP fixture tổng hợp chỉ đọc với Guest; chính sách mua hàng đọc API backend demo cô lập sẵn có 4495. Browser dùng DOM click và viewport emulation, không phải thiết bị vật lý. Customer được kiểm tra bằng integration test. Không phải full-stack E2E sản phẩm; không tạo database/collection, không mua hàng hoặc gọi provider thật. Chưa chạy toàn bộ suite dự án.
