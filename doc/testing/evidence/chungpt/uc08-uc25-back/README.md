# Nghiệm thu nút Quay lại UC08 và UC25

Base develop: `0c5314409eab8a04d4d63e6c4454327bc799a7ff`.
Build: `index-Dv9eMq3K.js`. Ngày kiểm tra: 09/12/2026.

## Phạm vi

UC08 thêm nút Quay lại; UC25 thay nút Chi tiết dịch vụ/Danh mục dịch vụ
bằng Quay lại. Dùng lịch sử router nếu có, fallback về danh mục hoặc
chi tiết dịch vụ khi mở trực tiếp. Mobile shell chỉ đổi ba route
M35, M36, M36B; các route khác giữ nguyên hành vi. Không thay đổi API,
nghiệp vụ, backend, schema, collection hoặc VPS.

## Kiểm tra tự động

- Lint, Vite build, architecture: PASS (build có cảnh báo kích thước chunk).
- Chạy lại trên commit `7aec5b2e`: 9/9 Jest suite, 137/137 test PASS
  (ServiceBackLink, PublicServicePages, ServiceBookingEntry,
  ServiceCatalogRedesign, ShopGroomingEntryPoints, PhoneAppShell,
  RoleAccessFlow, service-booking, MobileCatalogHome).
- Các test bao phủ route Back, fallback, lọc danh mục, khôi phục vị trí
  cuộn theo cơ chế hiện có, booking entry và hồi quy mobile shell.

## Evidence Chrome

| Màn UC08 | Desktop | Mobile 390 | Mobile 320 |
| --- | --- | --- | --- |
| Cắt móng | [Ảnh](UC08-1440.png) | [Ảnh](UC08-390.png) | [Ảnh](UC08-320.png) |
| Cắt tỉa lông | [Ảnh](UC08-hair-1440.png) | [Ảnh](UC08-hair-390.png) | [Ảnh](UC08-hair-320.png) |

[Kết quả browser](browser-results.json): 3/3 viewport đạt, chỉ một
nút Back hiển thị, trả đúng danh mục có query, kiểm tra bằng Chrome
thật (viewport emulation, DOM click). Sử dụng API demo local đang chạy.

| Màn UC25 | Desktop 1440×900 | Mobile 390×844 | Mobile 320×844 |
| --- | --- | --- | --- |
| `/booking` | [Ảnh](UC25-picker-1440.png) | [Ảnh](UC25-picker-390.png) | [Ảnh](UC25-picker-320.png) |
| `/booking/:serviceId` | [Ảnh](UC25-selected-1440.png) | [Ảnh](UC25-selected-390.png) | [Ảnh](UC25-selected-320.png) |

[Kết quả UC25](uc25-browser-results.json): Chrome chạy build trên commit
`7aec5b2e` với backend demo Express/Mongo cô lập đang chạy, phiên Customer
đăng nhập qua giao diện (API `/me` xác nhận role CUSTOMER). Cả 3 viewport PASS:

- Danh mục có query → chi tiết → đặt dịch vụ → Back về chi tiết → Back về danh mục đúng query.
- Mở trực tiếp `/booking` (idx 0) → Back về `/services`.
- Mở trực tiếp `/booking/:serviceId` (idx 0) → Back về chi tiết → danh mục, không lặp.
- Một nút Back hiển thị, cao 44 px desktop và 48 px ở header mobile; không tràn ngang document.

Giới hạn: Chrome viewport emulation và DOM click, không phải thiết bị vật lý.
Không gửi đơn mới, không thanh toán, không thay đổi dữ liệu nghiệp vụ; không
tuyên bố full E2E đặt lịch/thanh toán. Lưu ý không chặn của reviewer về hai
entry trùng nhau sau khi đặt lịch rồi Back từ M12 chưa được xử lý trong đợt
bổ sung evidence này.

Rà soát GitHub trước commit: develop trùng base trên; PR mở #839 không
trùng các file sửa. MobileAppShell là file dùng chung, thay đổi giới hạn
ba route nói trên. Kết quả không bảo đảm các thay đổi tương lai không
phát sinh conflict.
