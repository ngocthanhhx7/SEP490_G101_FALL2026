# Sửa hiển thị khu vực trên danh sách người chăm sóc

Base develop: `0c5314409eab8a04d4d63e6c4454327bc799a7ff`. Ngày kiểm tra: 09/12/2026.
Source patch SHA-256, tính trên `git diff --binary HEAD -- frontend`: xem [results.json](results.json).
Build: `index-DIYUMzGG.js`.

## Phạm vi

Màn Customer /sitters tái sử dụng StaffServiceAreas (commit e53db43d), hiển thị
hai khu vực đầu, số khu vực còn lại, tooltip desktop và mở rộng/thu gọn.
Tên từ danh mục public service areas được ưu tiên; fallback dùng formatter
khu vực cũ hiện có. Không thay đổi mã khu vực gốc, thứ tự, hợp đồng API,
nghiệp vụ, tìm kiếm, phân trang hoặc hiển thị đánh giá UC87.
Component StaffServiceAreas và màn Staff hiện có không bị sửa.
R3 bản 08/12/2026 mô tả UC74 cho Staff; phạm vi ở đây chỉ là sửa hiển thị
trên màn Customer hiện có, không mở rộng phân quyền theo R3/R4.

## Evidence Chrome

| Viewport | Thu gọn | Mở rộng |
| --- | --- | --- |
| Desktop 1440 | [Ảnh](1440-collapsed.png) | [Ảnh](1440-expanded.png) |
| Mobile 390 | [Ảnh](390-collapsed.png) | [Ảnh](390-expanded.png) |
| Mobile 320 | [Ảnh](320-collapsed.png) | [Ảnh](320-expanded.png) |

[Tooltip desktop](1440-tooltip.png) và [kết quả kiểm tra](results.json).
3/3 viewport đạt với 22 mã vùng: không còn mã kỹ thuật trong nội dung,
hiển thị đúng 2 tên + 20 khu vực, mở đủ danh sách và thu gọn lại.
Nút cao 44 CSS px, không tràn ngang. Disclosure đánh giá vẫn hoạt động.
Desktop kiểm tra hover bằng CDP; các thao tác click qua DOM và mobile là
viewport emulation, không phải thiết bị vật lý.

Fixture HTTP chỉ đọc với dữ liệu tổng hợp, không kết nối MongoDB, không
gọi provider thật. Không có thay đổi backend, schema hay collection.
Đây là kiểm thử trình bày. Kết hợp với integration backend bên dưới để
kiểm tra hồi quy toàn bộ suite UC74 hiện có; chưa có một lượt E2E liên tục
từ trình duyệt qua backend thật cho toàn bộ UC74 hoặc UC87.

## Kiểm thử tự động

- ESLint: PASS.
- Frontend Jest: 8/8 suite, 89/89 test PASS (P28EntryPages,
  P28ProjectionPages, SitterManagement, SitterPublicProfile, PhoneAppShell,
  booking-sitter-ratings, dashboard-projection-api, sitter-area-label).
- Backend Jest: 3/3 suite, 43/43 test PASS (p28-sitter-list,
  p28-read-routes, sitter-management).
- Suite sitter-management: 29/29 test PASS, sử dụng Express thực và
  MongoMemoryReplSet cô lập với các cấu trúc collection đã có trong dự án.
  Bao gồm phân quyền, danh sách đang hoạt động, hợp đồng, phân trang,
  bộ lọc, hồ sơ, lịch làm, ngày nghỉ, đánh giá, rút buổi và đến muộn.
  Không sử dụng database ứng dụng hay VPS.
- Vite production build: PASS, có cảnh báo kích thước chunk.
- Backend architecture: PASS.
