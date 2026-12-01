# UC-58 — Checklist khi lịch grooming tại cửa hàng không hiện giờ

## Giờ hẹn

- [ ] Kiểm tra bản triển khai bật `GROOMING_BOOKING_ENABLED=true` và `AUTH_ENABLED=true`, kết nối đúng MongoDB và đã provision collection/index grooming. `GET /api/v1/grooming/options` cần phiên khách hợp lệ. `POST /api/v1/grooming/slots` cần thêm CSRF và Origin hợp lệ. Cờ tắt trả 404. Lỗi quyền hoặc dữ liệu trả mã lỗi riêng. Cấu hình `BOOKING_FACILITY_ADDRESS` để xác nhận lịch sau khi chọn giờ.
- [ ] Từ tài khoản khách, thử một bé đang hoạt động thuộc tài khoản đó và một dịch vụ còn nhận đặt. Danh mục phải hiển thị. Dịch vụ cần thuộc Vệ sinh hoặc Làm đẹp, có địa điểm `FACILITY`, thời lượng, phiên bản đang hoạt động, chính sách đã công bố, giá và quy tắc giá đã duyệt có hiệu lực, cùng loài của bé trong danh sách hỗ trợ. Form loại bé được đánh dấu có cắn/cào khỏi luồng online và khóa thao tác khi tài khoản còn khoản spa chưa thanh toán.
- [ ] Chọn ngày trong cửa sổ 7 ngày tính từ hôm nay theo UTC+7. Giờ bắt đầu tròn giờ và cách hiện tại ít nhất 60 phút. Mỗi bé phải có ít nhất một người phù hợp cho giờ đầu để giờ đó xuất hiện.
- [ ] Kiểm tra tài khoản nhân viên là `PET_SITTER`, đang hoạt động và không gắn cờ `synthetic`. Trạng thái sitter, hồ sơ năng lực và lịch làm việc cũng phải đang hoạt động. Năng lực cần bao gồm **mọi** dịch vụ đã chọn cho bé, đúng loài, cân nặng trong giới hạn, `maxPets >= 1` và chấp nhận toàn bộ đặc điểm của bé.
- [ ] Kiểm tra hợp đồng `FULL_TIME`, chưa bị thay thế, đã ký trước hoặc đúng thời điểm kiểm tra, đã xác minh và có hiệu lực suốt giờ phục vụ. Kiểm tra phiên bản lịch có hiệu lực với địa điểm `SHOP` đủ che trọn giờ. Ca cũ thiếu địa điểm được hiểu là `HOME`. Kiểm tra ngày nghỉ trong cả lịch làm việc và hồ sơ năng lực.
- [ ] Kiểm tra lịch tại nhà cùng ngày, kể cả lịch đã hoàn thành hoặc ngoài giờ đang xem. Kiểm tra lịch chặn đã xác nhận và giữ chỗ chưa hết hạn. Tính số phút làm việc đã ghi nhận cộng lượt mới, tối đa 480 phút/ngày và tối đa `weeklyMinutes` theo hợp đồng.
- [ ] Đọc kết quả `slots`. Mảng rỗng nghĩa là không giờ nào qua được bước lọc giờ đầu. `FULL` nghĩa là giờ vẫn hiện nhưng không đủ người rảnh cho toàn bộ thời lượng. Các dịch vụ của một bé chạy nối tiếp, các bé chạy song song và mỗi bé cần một nhân viên riêng. `PET_ALREADY_BOOKED` nghĩa là chính bé đó đã có lịch grooming chồng giờ. Lỗi giới hạn dữ liệu roster/lịch sử hiện là lỗi tải, ví dụ `GROOMING_ROSTER_REVIEW_REQUIRED`.

## Khoảng cách đón

- [ ] Nếu khách chưa ghim được địa chỉ, kiểm tra `MAPS_ENABLED=true`, `MAPS_SEARCH_PROVIDER=vietmap` và `VIETMAP_REST_API_KEY` phía backend. Thử tìm rồi chọn một kết quả để xác nhận tọa độ. Nếu bản đồ nhúng không hiển thị, kiểm tra thêm `VIETMAP_TILEMAP_KEY` của tuyến render.
- [ ] Nếu khách đã có địa chỉ, kiểm tra bản ghi đang hoạt động, thuộc khách, chưa ẩn, có `pointConfirmedAt` và tọa độ `[kinh độ, vĩ độ]` hợp lệ. Địa chỉ thiếu điểm hoặc chưa xác nhận trả 422 `ADDRESS_CONFIRMATION_REQUIRED`.
- [ ] Kiểm tra `BOOKING_FACILITY_COORDINATES` là mảng JSON theo thứ tự `[kinh độ, vĩ độ]`. Kiểm tra chính sách `PICKUP_FEES` đã có hiệu lực, dải phí liên tục từ 0 đến `maxKm`.
- [ ] Kiểm tra backend gọi được OSRM nội bộ qua `AI_ROUTING_URL`. UC-58 đọc tuyến ô tô `route/v1/driving`, cần kết quả `Ok` và khoảng cách tính bằng mét. Thiếu tọa độ cửa hàng, thiếu biểu phí đang hiệu lực, OSRM lỗi hoặc không tìm được đường đều có thể trả 503 `PICKUP_DISTANCE_UNAVAILABLE`. Khi đường đi vượt `maxKm`, API trả 200 với `allowed: false`. API báo giá cho điểm đã lưu chạy độc lập với cờ tìm địa chỉ Vietmap và `AI_ENABLED`. Form UC-58 đọc `pickupMapEnabled` từ options để khóa lựa chọn đón nếu `MAPS_ENABLED` tắt. Khách vẫn có thể tự đưa bé đến.

## Đối chiếu tại máy cục bộ

Với một nhân viên đủ điều kiện và ca `SHOP` 09:00–12:00, API cho đặt 09:00, 10:00, 11:00. Bỏ lần lượt các điều kiện tài khoản, năng lực, hợp đồng, lịch SHOP, ngày nghỉ hoặc hạ trần tuần dưới một giờ đều trả `slots: []`. Lịch tại nhà cùng ngày hoặc lịch chặn phủ hết ca cũng cho mảng rỗng. Giữ chỗ grooming làm giờ tương ứng thành `FULL`. Một lịch chồng giờ của chính bé trả `PET_ALREADY_BOOKED`. Khi các lịch grooming trước đó đã dùng hết trần ngày, cả ba giờ vẫn hiện dưới dạng `FULL`.

MongoDB dùng replica set riêng. OSRM giả lập trả 2,5 km và biểu phí mẫu tính ra 30.000 ₫. Đã kiểm tra độc lập các trường hợp thiếu URL OSRM, tọa độ, xác nhận địa chỉ và biểu phí, cùng trường hợp Vietmap trả lỗi hoặc thiếu khóa. Kết quả này dùng dữ liệu thử và phản hồi provider giả lập.

Tham chiếu mã nguồn và cấu hình. [API và cờ](../../backend/src/routes/grooming.routes.js), [lọc giờ](../../backend/src/services/grooming/grooming-slots.service.js), [ca SHOP](../../backend/src/services/grooming/shop-shift-source.service.js), [tính phí đón](../../backend/src/services/counter-booking/counter-pickup.service.js), [tìm địa chỉ](../../backend/src/services/maps/location-search.service.js), [cấu hình EC2](ec2-environment-guide.md).
