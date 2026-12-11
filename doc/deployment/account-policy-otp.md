# Phát hành chính sách tài khoản và xác thực OTP

[Bản nội dung v2](../../backend/data/policies/account-otp-policy-v2.md) phục vụ
cả trang chính sách trên website và hai URL HTML công khai dành cho bên duyệt.
Hai cách hiển thị đọc cùng phiên bản từ catalogue. Bản v2 mô tả đăng ký, đăng
nhập qua email và SMS, cùng dữ liệu người dùng thực tế cung cấp khi đăng ký.

## Trước khi công bố

- Xác nhận nội dung, mục đích xử lý, bên nhận dữ liệu, thời hạn lưu theo từng
  nhóm dữ liệu và cách xử lý yêu cầu của người dùng với chủ dự án. Đối chiếu
  [Luật Bảo vệ dữ liệu cá nhân](https://vanban.chinhphu.vn/?docid=214590&pageid=27160)
  và [Nghị định hướng dẫn](https://vanban.chinhphu.vn/default.aspx?docid=216387&pageid=27160).
- SMS hiện gửi qua eSMS. Trước khi chuyển sang eOTP, cập nhật nội dung thông
  báo để phản ánh đúng ViHAT và bên giao tin theo kênh thực tế. Xem
  [mục 11.2 chính sách eOTP](https://eotp.com.vn/privacy).
- Xem trước hai bản và gửi `approvalHash` cho chủ dự án duyệt. Review GitHub
  xác nhận thay đổi kỹ thuật. Bằng chứng công bố cần phê duyệt nội dung khớp
  với hash.

```sh
cd backend
node scripts/seeds/registration-policies.js --account-otp
```

Sau khi đã chạy thử trên MongoDB cô lập và có phê duyệt nội dung, dùng
`--apply --approved-policy-hash=<hash đã được chủ dự án duyệt>` trên bản phát
hành và môi trường đã xác minh. Công bố tạo hai phiên bản mới cùng lúc. Nếu
đã tồn tại đúng hai phiên bản và nội dung thì lần chạy sau giữ nguyên. Bản cũ
và các biên nhận đồng ý vẫn được giữ để đối chiếu.

Kiểm tra ở chế độ khách. Catalogue, `/policies/privacy`, `/policies/terms` và
`/api/v1/public/legal/privacy`, `/api/v1/public/legal/terms` phải cùng hiển
thị bản mới, kể cả HTML khi tắt JavaScript. Kiểm tra trang đăng ký nhận phiên
bản hiện hành và từ chối consent cũ. Việc cập nhật nội dung không thay đổi
điều kiện duyệt loại dự án của eOTP.

## Thử tích hợp eOTP và chuyển provider

- Dùng `EOTP_ENABLED=true`, `EOTP_SANDBOX=true` và cặp khóa trong
  `backend/.env` trên môi trường cô lập. Backend đặt `sandbox: true` và
  chỉ gửi tới số thử của nhà cung cấp. Phản hồi sandbox có mã riêng cho
  từng lượt. Mã cố định của Chế độ thử trên cổng eOTP áp dụng khi gọi
  ngoài API sandbox. [Tài liệu API eOTP](https://eotp.com.vn/app/docs#sandbox)
- eOTP ghi nhận yêu cầu trước khi giao tin. Backend lưu mã yêu cầu trên
  challenge đã có, giữ giới hạn gửi và thử mã, xác minh qua eOTP ngoài
  Mongo transaction rồi kiểm tra lại challenge khi tiêu thụ và cấp phiên.
  Đăng ký, đăng nhập và đổi số điện thoại có thể dùng eOTP. Tra cứu hồ sơ
  giữ cơ chế OTP hiện tại để mã hồ sơ đúng và không tồn tại có cùng thời
  hạn và cách giới hạn số lần thử. Challenge eSMS/Email cũ tiếp tục dùng
  digest hiện có. OTP hết hạn theo
  mốc sớm hơn giữa eOTP và Paw World Care. Timeout lúc xác minh có thể đã
  tiêu thụ mã ở eOTP. Nếu mã hết hiệu lực, yêu cầu mã mới qua ứng dụng.
- Callback delivery là tùy chọn. Luồng này chỉ gọi API send và verify,
  vì vậy chưa cần cấu hình callback URL hay dùng `EOTP_CALLBACK_SECRET`.
- Thay đổi DB chỉ thêm một trường hợp lệ vào challenge ngắn hạn. Dùng cùng
  collection, unique index và TTL. Khi diễn tập release, xác nhận bản ghi
  cũ còn đọc được, index/TTL giữ nguyên và các challenge được tạo trên DB
  cô lập hết hạn theo chính sách. Không cần backfill hoặc thao tác DDL.
- Giữ eOTP tắt trên EC2 cho đến khi có chính sách đã công bố và một lần
  giao SMS thật được người nhận cho phép và xác nhận. Kiểm tra eOTP đặt mã
  sáu chữ số, hạn mức, số dư và cấu hình SMS. Khi đủ điều kiện, dùng bản
  main đã review và đặt `EOTP_SANDBOX=false`. Để quay về eSMS, đặt
  `EOTP_ENABLED=false` với eSMS vẫn cấu hình, tạo lại container và yêu cầu
  mã mới cho challenge eOTP còn hiệu lực. [Hướng dẫn môi trường EC2](ec2-environment-guide.md)
