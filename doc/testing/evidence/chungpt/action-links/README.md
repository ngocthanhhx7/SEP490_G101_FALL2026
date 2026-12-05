# Đồng bộ hyperlink thao tác thành nút

Source: `cdf906054b5e98950fe2210c2531f96eeca6f783`, base develop `2c9a2d69`.

Các ảnh dưới đây được chụp trên bản patch giao diện trước khi fast-forward từ `348b8951` lên `2c9a2d69` (PR735 chỉ thay đổi riêng UC58 và evidence). Patch 27 file không đổi khi fast-forward. Chưa chụp lại browser trên base mới; kiểm thử tự động và build đã chạy lại trên source commit.

- [UC06 desktop — Xem tất cả dịch vụ](UC06-1440.png)
- [UC56 mobile 390px — Chưa có đánh giá](UC56-390.png)
- [UC61 desktop — Tiếp tục mua sắm](UC61-1440.png)

Browser demo trước fast-forward: các action hiển thị được kiểm tra có chiều cao 44 CSS px, viền và không gạch chân; UC25, UC28, UC56, UC61 giữ hành vi ẩn Back cấp trang trên mobile 390/320px. Một số trạng thái điều kiện chỉ kiểm thử DOM/integration; các fixture đọc local không xác nhận E2E backend. Không thay đổi dữ liệu thật hoặc collection.

Kiểm tra lại trên base mới: frontend lint PASS; Jest 28 suite, 432/432 test PASS (bao gồm GroomingBookingPage); production build PASS (cảnh báo kích thước chunk); backend architecture PASS; git diff --check PASS.

Navigation giữ nguyên anchor semantics, href/to, router state, target và metadata mobile. Menu/footer, card, nguồn tham chiếu và điều khoản nội dung không bị áp dụng class nút toàn cục.
