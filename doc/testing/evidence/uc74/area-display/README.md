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
Đây là kiểm thử trình bày; không phải E2E qua backend. Kết quả bổ sung
trên backend thật được tách riêng ở phần dưới.

## Bổ sung nghiệm thu Chrome qua backend thật (09/12/2026)

Build `index-DIYUMzGG.js` của commit `f8039194`, Vite preview local
4524 chuyển API đến Express/MongoDB demo cô lập đang chạy ở 4521.
Dùng phiên CUSTOMER và STAFF đăng nhập qua giao diện, xác nhận vai trò
bằng `/api/v1/me`. Không mock HTTP, không ghi dữ liệu nghiệp vụ,
không khởi động lại demo; danh mục collection báo 89 → 89.

### Màn Customer `/sitters` — phạm vi thay đổi của PR

| Viewport | Danh sách | Đánh giá |
| --- | --- | --- |
| 1440×900 | [Ảnh](real-customer-1440-list.png) | [Ảnh](real-customer-1440-reviews.png) |
| 390×844 | [Ảnh](real-customer-390-list.png) | [Ảnh](real-customer-390-reviews.png) |
| 320×844 | [Ảnh](real-customer-320-list.png) | [Ảnh](real-customer-320-reviews.png) |

[JSON](real-customer-results.json): 3/3 viewport PASS. Đọc danh sách
và danh mục 21 khu vực từ API thật; hai sitter đều hiện tên tiếng Việt
Khu vực Hai Bà Trưng, 4,4/5 (5 đánh giá), không lộ mã và không tràn ngang.
Tìm tên, mở/thu gọn nhận xét hoạt động ở cả ba viewport.

### Màn Staff `/staff/sitters` — UC74 theo R3

| Viewport | Danh sách | Bán thời gian | Không khớp | Hồ sơ | Lịch làm |
| --- | --- | --- | --- | --- | --- |
| 1440×900 | [Ảnh](real-staff-1440-list.png) | [Ảnh](real-staff-1440-parttime.png) | [Ảnh](real-staff-1440-empty.png) | [Ảnh](real-staff-1440-profile.png) | [Ảnh](real-staff-1440-schedule.png) |
| 390×844 | [Ảnh](real-staff-390-list.png) | [Ảnh](real-staff-390-parttime.png) | [Ảnh](real-staff-390-empty.png) | [Ảnh](real-staff-390-profile.png) | [Ảnh](real-staff-390-schedule.png) |
| 320×844 | [Ảnh](real-staff-320-list.png) | [Ảnh](real-staff-320-parttime.png) | [Ảnh](real-staff-320-empty.png) | [Ảnh](real-staff-320-profile.png) | [Ảnh](real-staff-320-schedule.png) |

[JSON](real-staff-results.json): 3/3 viewport PASS luồng liên tục
danh sách → tab bán/toàn thời gian → tìm tên/không khớp → lọc khu vực →
sắp xếp theo đánh giá/rút buổi/đến muộn → mở hồ sơ → đọc năng lực/hợp đồng,
lịch làm và lịch sử công việc → trở lại danh sách. Đối chiếu hàng hiển thị
với dữ liệu API, mã nhân viên, hợp đồng, khu vực, giờ làm, ngày nghỉ,
đánh giá và hai cột thống kê 30 ngày.

[Kiểm tra bổ sung](real-extra-checks.json): tìm mã nhân viên trên UI;
lọc khu vực không khớp ra danh sách rỗng; xác nhận trình duyệt phát request
đúng tham số area/search/sort; phân trang cursor API limit=1 đi qua hai
bản ghi khác nhau và hết trang; phiên Customer gọi Staff API bị từ chối 403.

### Giới hạn và phạm vi kết luận

21 ảnh mới và 3 JSON là evidence backend thật. Dữ liệu demo chỉ có hai
sitter, mỗi người một khu vực, cùng rating và số lượt rút/đến muộn bằng 0.
Vì vậy chưa kiểm tra E2E nhiều khu vực/tooltip với Mongo thật, nhiều trang
trên UI, thứ tự khi chỉ số khác nhau, ngày nghỉ có dữ liệu, tìm số điện thoại,
hoặc lệnh lưu xác minh năng lực của Admin. Các ca nhiều khu vực và tooltip
đã có ảnh fixture phía trên; phân trang cursor thật kiểm tra ở API;
ca nghiệp vụ bổ sung thuộc integration suite bên dưới. Không tuyên bố toàn bộ
nhánh và trường hợp UC74/UC87 đã E2E. Đây là nghiệm thu các luồng đọc có dữ
liệu, không thay đổi source hay dữ liệu; mobile là Chrome emulation.
Hai lưu ý không chặn về mã lạ/rỗng lặp và giữ focus trong component dùng chung
được giữ nguyên để tránh mở rộng phạm vi thay đổi.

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
