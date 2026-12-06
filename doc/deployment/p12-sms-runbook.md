# P12 · Gửi OTP qua SpeedSMS

SpeedSMS nhận lệnh gửi mã OTP do backend tạo. Các quy tắc xác minh, thời hạn, giới hạn gửi và kênh đăng nhập của dự án được giữ nguyên. Backend gửi HTTPS POST JSON đến SpeedSMS và xác thực bằng HTTP Basic với API Access Token. [Tài liệu API](https://speedsms.vn/sms-api/) · [Lấy API Access Token](https://speedsms.vn/sms-api-service/)

## Đổi cấu hình .env

Chỉnh `backend/.env` ở local. Trên EC2, chỉ đổi `/opt/pawworldcare/shared/.env` cùng lúc đưa bản đã review có SpeedSMS lên máy, theo [quy trình EC2](ec2-environment-guide.md).

1. Xóa `ESMS_API_KEY`, `ESMS_SECRET_KEY`, `ESMS_BRANDNAME`, `ESMS_OTP_TEMPLATE` và `ESMS_SANDBOX`. Nếu có biến phục vụ script cũ, xóa thêm `ESMS_TEST_PHONE` và `ESMS_TEST_RECEIPT`.
2. Giữ `SMS_ENABLED` và `SMS_TIMEOUT_MS`. Bắt đầu với `SMS_ENABLED=false`. Điền token từ SpeedSMS Connect, mục **Settings → Profile**.
3. Để trống `SPEEDSMS_SENDER` để backend chọn `sms_type=4`, tuyến Brandname chung do SpeedSMS cấp cho tài khoản. Nếu có Brandname riêng đã được duyệt, điền đúng tên đó để chọn `sms_type=3`. Xác nhận với SpeedSMS tài khoản được dùng tuyến OTP và mẫu tương ứng trước khi bật. [Dịch vụ OTP](https://speedsms.vn/sms-otp-service/)
4. Sau khi cấu hình và quyền gửi đã sẵn sàng, đặt `SMS_ENABLED=true` và khởi động lại backend local. Trên EC2, tạo container mới qua quy trình release được duyệt để nạp env. Giữ nguyên các biến SMTP, khóa OTP, session và contact.

```dotenv
SMS_ENABLED=false
SPEEDSMS_ACCESS_TOKEN=token_tu_dashboard
SPEEDSMS_SENDER=
SPEEDSMS_OTP_TEMPLATE=Ma xac nhan cua ban la {code}
SMS_TIMEOUT_MS=10000
```

Mẫu phải có đúng một `{code}`. Backend ghép mã vào template trên server. Token chỉ lưu trong file env riêng hoặc secret store. Adapter không cung cấp biến tương đương sandbox cũ. Kiểm thử offline dùng HTTP giả lập. Demo coursework dùng OTP email mô phỏng.

## Kiểm gửi và bảo toàn luồng xác thực

- Test tự động kiểm URL, Basic auth, JSON, tuyến chung và riêng, trạng thái lỗi và phản hồi có số bị lọc. Một phản hồi `ACCEPTED` chỉ xác nhận SpeedSMS đã nhận tin để xử lý.
- Khi được phép gửi đúng một SMS thật đến số thử đã chấp thuận, đặt `SPEEDSMS_TEST_PHONE` trong môi trường riêng và chạy `node --env-file-if-exists=.env scripts/test-speedsms.js --live` từ thư mục `backend`. Đối chiếu giao nhận trên máy nhận hoặc dashboard. Script chỉ kiểm vận chuyển SMS, còn các luồng auth dùng endpoint hiện hành.
- Adapter chặn redirect, giới hạn thời gian và gộp lời gọi đồng thời cùng operation trong tiến trình. SpeedSMS chưa công bố khóa chống trùng cho API này. Gửi timeout hoặc lỗi máy chủ có kết quả chưa chắc chắn và không tự retry. Tra cứu dashboard trước khi quyết định gửi lại.
