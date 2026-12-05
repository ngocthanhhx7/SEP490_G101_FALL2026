# UC-25 — nghiệm thu giao diện và các nhánh lỗi PR #719

- Source: `103759ff548f4152f1d65b36f758cf857f22f623`. Frontend production build `index-BfIqC3fo.css` / `index-ChEVbXsD.js`.
- Thời điểm kiểm tra: 05/12/2026, giờ Việt Nam. Role Customer đã đăng nhập thủ công trên môi trường thử nghiệm riêng `127.0.0.1:4495`.
- Chrome 1440px và 390px; backend thật, MongoMemoryReplSet cô lập; tài khoản, thú cưng, địa chỉ, khoảng cách, giá và payment adapter đều là fixture tổng hợp. Không gọi payOS thật, không dùng dữ liệu VPS. Các ảnh chụp từ browser đang chạy bản build; JSON là kết quả kiểm tra DOM và đọc lại backend của fixture.

| Kịch bản | Desktop | Mobile | Bằng chứng |
| --- | --- | --- | --- |
| Panel thú cưng, hồ sơ, số buổi, địa chỉ theo mẫu; yêu cầu chăm sóc tùy chọn nằm ngoài panel | Đạt | Đạt | [Desktop](desktop-02-panel.png), [mobile](mobile-02-panel.png), [kết quả](layout-results.json) |
| Lịch và tóm tắt giá; dropdown mở, dấu check | Đạt | Đạt | [Desktop](desktop-01-layout.png), [mobile](mobile-01-layout.png), [dropdown desktop](desktop-03-dropdown.png), [dropdown mobile](mobile-03-dropdown.png) |
| FACILITY có đón/trả; hiển thị khoảng cách và phí | Đạt | Đạt | [Desktop](desktop-04-facility-pickup.png), [mobile](mobile-04-facility-pickup.png) |
| Phí pickup đổi khi xác nhận; không lưu đơn sai, lấy lại phí và xác nhận | Đạt | Có test tự động | [Lỗi](desktop-05-pickup-changed.png), [giá mới](desktop-06-pickup-requoted.png), [kết quả lỗi](pickup-change-result.json), [đọc booking](facility-confirm-result.json) |
| Không xác định khoảng cách pickup; không lưu khi lỗi, cho bỏ pickup | Có test tự động | Đạt | [Lỗi](mobile-05-pickup-distance-unavailable.png), [bỏ pickup](mobile-06-facility-without-pickup.png), [đọc booking](mobile-facility-result.json) |
| MSG153 đổi giá, không lưu trước khi xác nhận lại | Đạt | Đạt | [Desktop](desktop-10-msg153-reconfirm.png), [mobile](mobile-10-msg153-reconfirm.png), [đọc booking](msg153-results.json) |
| MSG162 sitter không đủ năng lực, đổi lịch hoặc vẫn đặt; không gửi offer trước thanh toán | Đạt | Đạt | [Desktop](desktop-13-msg162-consent-dialog.png), [mobile](mobile-13-msg162-consent-dialog.png), [desktop readback](msg162-desktop-before-payment.json), [mobile readback](msg162-mobile-before-payment.json) |
| MSG162 sau thanh toán giả lập: vào Staff, không gửi offer sai | Quan sát backend như bên dưới | Chưa chạy adapter sau thanh toán | Xem kết quả console ghi nhận bên dưới |

## Kết quả nghiệp vụ

- FACILITY desktop: khoảng cách fixture 2 km, phí 20.000đ, tổng 168.500đ. Khi fixture đổi lên 4 km, checkout trả lỗi phí đổi, số booking giữ 0; chọn lại địa chỉ cho phí 30.000đ, tổng 178.500đ. Sau xác nhận lại, booking ở `AWAITING_PAYMENT/UNPAID`; visit `FACILITY` lưu 4.000 m, 30.000đ và 0 offer. Ảnh bước 2, 3 và chờ thanh toán: [07](desktop-07-facility-sitter.png), [08](desktop-08-facility-confirm.png), [09](desktop-09-facility-awaiting-payment.png).
- FACILITY mobile: sau báo giá ban đầu, fixture trả khoảng cách không xác định khi checkout; số booking không tăng (1). Khách chọn tiếp tục không đón/trả, xác nhận lại tổng 148.500đ, số booking tăng thành 2. Readback xác nhận visit FACILITY, pickup null và 0 offer. Phí pickup không được lưu ở cấp quote khi không sử dụng pickup; assertion ban đầu đòi trường phí bằng 0 đã được kiểm tra lại với trường vắng mặt. [Xác nhận](mobile-07-facility-confirm.png), [chờ thanh toán](mobile-08-facility-awaiting-payment.png).
- MSG153 desktop: 118.800đ → 138.600đ; booking count 2 → 2 → 3. Mobile: 138.600đ → 158.400đ; count 3 → 3 → 4. Cả hai chỉ tạo booking sau khi khách xác nhận lại, giá lưu đúng tổng mới. [Desktop chờ thanh toán](desktop-11-msg153-awaiting-payment.png), [mobile chờ thanh toán](mobile-11-msg153-awaiting-payment.png).
- MSG162 desktop: sitter từng chăm pet nhưng thiếu capability. [Bước chọn](desktop-12-msg162-preferred-sitter.png), modal hiện lý do; count 4 giữ nguyên trước consent. Chọn Vẫn đặt: count 5, [chờ thanh toán](desktop-14-msg162-awaiting-payment.png). Mobile: modal count 5, Đổi ngày giờ giữ 5, Vẫn đặt tạo booking thứ 6; [bước chọn](mobile-12-msg162-preferred-sitter.png), [chờ thanh toán](mobile-14-msg162-awaiting-payment.png). Hai booking ghi consent, review reason `SERVICE_CAPABILITY_REQUIRED`, queue rỗng và offer 0 trước thanh toán.

### Quan sát backend MSG162 desktop sau adapter thanh toán giả lập

Booking tổng hợp `6b1307115cc8ef6e47c6f59d`; console từ lần chạy fixture trả `PAYMENT_VERIFIED`. Readback ngay sau đó: `state: DISPATCH_PENDING`, `paymentState: PAID`, `amount: 158400`; ca `6b1307115cc8ef6e47c6f59f` vẫn `SCHEDULED`, consent true, review `DIRECTED_SCHEDULE_REVIEW_REQUIRED / SERVICE_CAPABILITY_REQUIRED`, queue `[NEEDS_STAFF]`, offers 0. `DISPATCH_PENDING` là enum backend sau trả tiền và được UI ánh xạ thành “Đã xác nhận” (xem [booking-presentation](../../../../../frontend/src/utils/booking-presentation.js)); assertion ban đầu kỳ vọng nhầm enum CONFIRMED nên kết thúc lỗi sau khi console đã in readback. Không ghi nhận đây là một runner PASS hoàn chỉnh. Adapter mô phỏng xác minh webhook, không phải kiểm tra chữ ký hay giao dịch payOS thật. Ảnh/JSON hậu thanh toán riêng không thu được; không thay bằng ảnh giả. Mobile mới nghiệm thu tới AWAITING_PAYMENT.

## Kiểm thử source mới

- 89/89 test ở 3 suites: `uc25-single-pet-layout.test.jsx`, `service-booking.test.jsx`, `booking-checkout.test.jsx`. Test kiểm tra thứ tự panel trên hai chế độ, field chăm sóc bên ngoài panel nhưng vẫn gửi payload, một pet/booking và các nhánh checkout. Fixture browser chỉ có hai chó, trạng thái pet không phù hợp được test bằng unit test (không có ảnh trạng thái disabled).
- `npm run lint` frontend, `npm run build` frontend, `npm run check:architecture` backend và `git diff --check`: đạt. Vite vẫn có cảnh báo bundle lớn; không thay giá hoặc backend.
- Các test backend của source nghiệp vụ không đổi đã được ghi ở [evidence trước](../README.md); reviewer cần xác nhận độc lập phạm vi FACILITY và phần nghiệm thu sau thanh toán còn thiếu.
