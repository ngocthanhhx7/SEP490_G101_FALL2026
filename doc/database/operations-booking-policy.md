# Tra cứu sự cố, nhật ký mở ghi chú và cấu hình lịch mới

- Danh sách sự cố dùng projection và phạm vi hiện có của `cases`.
- Lượt mở ghi chú được cấp quyền ghi một sự kiện tối giản vào `employeescheduleevents` trong giao dịch hiện có. Event chỉ giữ mã buổi, người mở và thời điểm; lịch sử cũ không có bằng chứng sẽ không được suy diễn. Tra cứu dùng cursor ObjectId, giới hạn trang và thời gian truy vấn. Index hiện có sắp theo sitter nên không hỗ trợ thứ tự toàn cục; một partial index chỉ chứa event mở ghi chú phục vụ đọc xuyên sitter.
- Cấu hình giới hạn tạo lịch dùng phiên bản bất biến trong `systemsettingversions`. Cùng key, hai trường số được thay đổi đồng thời, tái sử dụng unique index key/version và key/effectiveAt. Giá trị mặc định giữ hành vi hiện có. Xác nhận và tra cứu khả dụng đọc phiên bản hiện hành, lịch đã xác nhận giữ dữ liệu cũ. Chính sách thanh toán, hủy, hoàn tiền và điều phối tiếp tục dùng các nguồn chuyên trách.
- Triển khai theo bước cộng thêm. Xác nhận index cùng dữ liệu synthetic, kiểm tra native provenance validator nhận action mới trước khi mở ghi cấu hình trên môi trường đã cài validator cũ. Không cần backfill hay thay đổi TTL. Khi triển khai production, dùng quy trình backup/restore và rollback bản phát hành hiện có; các phiên bản cấu hình và audit đã ghi cần được giữ. Nếu quay về mã cũ, giới hạn tạo lịch trở về mặc định của mã cũ cho tới khi triển khai lại.

## Đối chiếu dữ liệu

Kiểm tra chỉ đọc trên VPS 30/11/2026: kho sự kiện có 205 document; hai index hiện hữu là `_id` và `type, sitterId, at`. Kho sự cố có index `_id` và `bookingId`. Validator đang chạy của `systemsettingversions` chỉ chấp nhận `SERVICE_CATALOG_VISIBILITY_CHANGED`. Vì vậy cần cài thêm index qua bước provision lịch và cập nhật enum native trên bản sao phục hồi trước khi phát hành chính sách mới. Chỉ bổ sung `BOOKING_SCHEDULE_LIMITS_CHANGED` vào validator hiện hành, giữ các điều kiện, chế độ kiểm tra và enum đã được duyệt; phép đọc hoặc khởi động ứng dụng không chạy `collMod`. Nếu quay lại mã cũ, giữ enum mở rộng để hồ sơ cấu hình đã ghi vẫn hợp lệ.

Thử nghiệm độc lập trên 5.000 sự kiện mẫu cho thấy trang chung đọc 26 khóa cho 25 kết quả và một mục báo còn trang. Lọc một buổi hiếm có thể đọc cả 5.000 khóa để trả 5 kết quả. Truy vấn có giới hạn thời gian 3 giây. Chưa bổ sung index thứ hai cho mã buổi vì tải hiện tại thấp; cần đo lại khi khối lượng nhật ký tăng.

Tên người mở, mã đơn, dịch vụ, tên thú cưng và giờ hẹn hiện tại được đọc theo các ID của trang đang xem (tối đa 50). Các truy vấn dùng index `_id` có sẵn và chỉ lấy trường cần hiển thị. Sự kiện gốc không nhúng dữ liệu thông tin hồ sơ.
