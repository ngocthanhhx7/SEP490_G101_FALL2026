# Nghiệm thu giao diện điện thoại ngày 14/12/2026

Nhánh `feature/mobile-app-experience`, nền `1cf113fa`. Phạm vi gồm điều hướng, đánh giá, khiếu nại, đăng nhập, xin nghỉ, cảnh báo đặt lịch và hướng dẫn khi thiếu checklist.

## Dữ liệu và cách kiểm tra

Trên Edge Windows, mở màn đánh giá của khách hàng, màn hiệu suất Pet Sitter và lịch sử xin nghỉ. Thay phản hồi GET tương ứng trong trình duyệt bằng dữ liệu tổng hợp. Lần lượt dùng danh sách rỗng, một mục thiếu trường tùy chọn, năm mục đầy đủ, nội dung nhiều dòng có chuỗi liền 168 ký tự và danh sách dài. Không gửi các mục giả lập tới API ghi.

- [Đánh giá đã gửi, 390 px](customer-complete-submitted-390.png). Kiểm tra cả sản phẩm và người chăm sóc. Nếu chỉ có sản phẩm, lọc Pet Sitter phải hướng dẫn chọn Tất cả để xem lại danh sách.
- [Hiệu suất, 390 px](sitter-many-page3-390.png). Với 43 đánh giá, trang 3 còn 3 mục. Lọc 5 sao trở về trang đầu với 9 mục. Khi thiếu mã đơn, không hiện ID buổi thay thế.
- [Nghỉ nhiều ngày, 320 px](leave-complete-list-320.png). Nút rút đơn nằm trong thẻ chờ duyệt. Kiểm tra thêm trạng thái đã duyệt, bị từ chối và đã rút.

Đo 29 trạng thái ở 320, 360, 390, 412, 430, 768, 1024, 1280, 1440 và 1920 px. Không ghi nhận tràn ngang tài liệu. Biểu đồ 30 ngày cuộn trong khung riêng. Khi đổi lên 1024 px, con trỏ đi qua chuông làm bảng thông báo che ba nút. Di chuyển chuột ra ngoài đóng bảng và chọn Tất cả khôi phục đúng một mục.

## Kiểm tra qua API demo

- Edge và giả lập Android 36.1 dùng dữ liệu demo cục bộ. Đăng nhập Customer và Pet Sitter, mở thông báo đến đúng đơn mua và lịch sử nghỉ. Trên Edge, yêu cầu nghỉ ngày 21/12 được tạo và rút thành công, tải lại vẫn hiện đã rút. Rút ngày có xung đột trả 409 và giữ trạng thái chờ duyệt.
- Với ca đang làm thiếu checklist, chuyển giữa Chăm sóc và Check-out. Cả hai hướng dẫn liên hệ điều phối, không báo đã lưu hoặc yêu cầu lưu việc không có. Check-out vẫn bị khóa.
- Khi chưa công bố chính sách trách nhiệm, cảnh báo xuất hiện từ bước chọn lịch. Quay lại giữ ngày đã chọn, xác nhận bị khóa. Với chính sách mẫu trên MongoDB tạm riêng, tạo báo giá và đơn thành công qua UI đến bước thanh toán. Không chuyển tiền.
- Thử lại sau lỗi mạng ở hai màn đánh giá trả 200. Kiểm tra điều hướng về tài khoản khi mở trực tiếp khiếu nại. Đường về đơn mua có bộ lọc được kiểm tra bằng PhoneAppShell.

## Kiểm tra mã và giới hạn

Chạy trong frontend với `npm run lint`, `node node_modules/jest/bin/jest.js --maxWorkers=3 --testTimeout=20000` (301 bộ, 3.287 ca đạt) và `npm run build`. Chạy `npm run check:architecture` trong backend. Các kiểm tra này đạt.

Trước release cần thử trên Android và iOS thật, bao gồm quyền camera, GPS và push màn hình khóa. Demo báo thông báo thiết bị chưa khả dụng. Các kiểm tra trên không xác nhận thanh toán thật hoặc ca hoàn thành với nhà cung cấp bên ngoài.
