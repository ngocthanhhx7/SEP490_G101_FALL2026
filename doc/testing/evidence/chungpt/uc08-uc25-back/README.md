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
- Lượt Jest 9 suite: 124/128 test đạt; 4 test mobile cần xác định nút
  trong header thay vì query cả DOM (Jest không áp dụng CSS ẩn Back).
- Sau sửa selector, chạy lại ServiceCatalogRedesign và ServiceBackLink:
  2/2 suite, 17/17 test PASS. Không tuyên bố đây là một lượt 9 suite sạch.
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
UC25 đã qua kiểm thử tự động nhưng lượt Chrome chưa nghiệm thu được vì
route yêu cầu phiên Customer; không tính UC25 browser hoặc toàn bộ
E2E là PASS. Không thực hiện giao dịch hoặc thay đổi dữ liệu nghiệp vụ.

Rà soát GitHub trước commit: develop trùng base trên; PR mở #839 không
trùng các file sửa. MobileAppShell là file dùng chung, thay đổi giới hạn
ba route nói trên. Kết quả không bảo đảm các thay đổi tương lai không
phát sinh conflict.
