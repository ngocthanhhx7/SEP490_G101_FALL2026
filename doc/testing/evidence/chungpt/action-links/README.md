# Đồng bộ hyperlink thao tác thành nút

Source: `d2c0a0e4ce5bdacc379e64cb09a0c3b7ffa95ae3`, base develop `fd4e197386c8ef846351e4bba1d9d5f7a48833f6`.

Ngày nghiệm thu: 08/12/2026. Build Vite từ source trên, bundle `index-CqPJH9An.js`. Evidence cũ được thay bằng ảnh Chrome chụp lại trên bản sửa cuối. Chrome desktop 1440px và mobile viewport 390/320px (giả lập, không phải thiết bị vật lý).

## Đối chiếu nghiệp vụ và review

- R3 (03/12/2026), trang 245–256: UC25 một pet mỗi booking; Booking Details giữ snapshot, quyền và thao tác; UC28 mở lịch cùng booking; Customer Dashboard mobile mở danh sách đơn chờ thanh toán theo bộ lọc. Trang 151 và 310: UC49 giữ PREPAY 15 phút và xác nhận thanh toán qua backend.
- R4, mục II.7.2, II.7.4, II.7.5, II.7.10, II.9.3 (trang 189, 191, 196, 215): giữ các luồng create/read booking, ownership, payment verification và versioned care instructions. Không đổi API, nghiệp vụ hay schema.
- Giải quyết xung đột BookingCheckout và hai test liên quan sau PR740; giữ vị trí Google Maps dưới dòng Địa chỉ trong BookingDetailsContent. Khi đồng bộ develop mới hơn, giữ luồng chọn dịch vụ /booking, thông báo lỗi và đích Back hiện hành; bổ sung M36B trong mobile shell để Back về danh mục dịch vụ như desktop. Không phục hồi link nguồn ảnh sản phẩm đã được develop loại bỏ.

## Browser evidence

| Màn / thao tác | Desktop | Mobile 390 | Mobile 320 |
| --- | --- | --- | --- |
| Booking Details / Google Maps dưới Địa chỉ | [Ảnh](BookingDetails-1440.png) | [Ảnh](BookingDetails-390.png) | [Ảnh](BookingDetails-320.png) |
| UC28 / Visit Schedule, Back | [Ảnh](VisitSchedule-1440.png) | [Ảnh](VisitSchedule-390.png) | [Ảnh](VisitSchedule-320.png) |
| UC06 / Xem tất cả dịch vụ | [Ảnh](UC06-1440.png) | — | — |
| UC25 / Back về chi tiết dịch vụ | [Ảnh](UC25-1440.png) | [Ảnh](UC25-390.png) | [Ảnh](UC25-320.png) |
| UC25 / chọn dịch vụ, Back về danh mục | [Ảnh](UC25-picker-1440.png) | [Ảnh](UC25-picker-390.png) | [Ảnh](UC25-picker-320.png) |
| UC56 / Chưa có đánh giá | [Ảnh](UC56-1440.png) | [Ảnh](UC56-390.png) | [Ảnh](UC56-320.png) |
| UC61 / Tiếp tục mua sắm | [Ảnh](UC61-1440.png) | [Ảnh](UC61-390.png) | [Ảnh](UC61-320.png) |
| Customer mobile / đơn đang chờ thanh toán | — | [Ảnh](MobileHome-390.png) | [Ảnh](MobileHome-320.png) |

[Kết quả kiểm tra browser](final-browser-results.json): 25/25 kiểm tra đạt (21 ảnh và 4 lần điều hướng Back bằng DOM click). Nút hiển thị cao 44 CSS px, có viền, không gạch chân; không tràn ngang toàn trang tại các viewport kiểm tra. Google Maps chỉ có một lần dưới Địa chỉ, không trùng ở cuối, giữ target/rel/referrerPolicy. Back cấp trang được ẩn trên mobile tại các màn được kiểm tra; Back header của UC28 và /booking trả đúng đích.

Fixture HTTP chỉ đọc, dữ liệu tổng hợp, không kết nối MongoDB, không gọi provider thật hoặc thanh toán. Một số endpoint không được giả lập (liệt kê trong JSON); phần tải setup booking và điều kiện đổi giờ có thể hiện lỗi tải trong ảnh. Evidence UC25 xác nhận điều hướng/hiển thị Back, không phải đặt lịch end-to-end. Các trạng thái nghiệp vụ có điều kiện chưa được browser fixture bao phủ vẫn được kiểm tra bằng integration/unit tests; không tuyên bố E2E toàn bộ 18 UC.

## Kiểm thử tự động

- ESLint: PASS, chạy lại sau sửa cuối.
- Jest: đợt 30 suite có 463/464 test đạt, một assertion cũ đòi link nguồn ảnh sản phẩm trái với develop mới. Đã sửa assertion; chạy lại ProductShop, ServiceBookingEntry và PhoneAppShell trên source cuối: 3/3 suite, 74/74 test PASS (thêm 1 regression test M36B). Tổng hợp hai lượt bao phủ 30 suite, không tính là một lượt chạy full suite sạch duy nhất.
- Vite production build: PASS; có cảnh báo kích thước chunk.
- Backend `npm run check:architecture`: PASS.
- `git diff --check`: PASS; không có thay đổi backend trong diff so với base develop.

Navigation giữ anchor semantics, href/to, router state, target và metadata mobile. Menu/footer, card, nguồn tham chiếu còn tồn tại và điều khoản nội dung không áp dụng class nút toàn cục. Không tạo collection, không thay đổi DB/VPS/pricing.
