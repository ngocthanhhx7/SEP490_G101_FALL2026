# Phát hành chính sách tài khoản và xác thực OTP

[Bản nội dung v3](../../backend/data/policies/account-otp-policy-v3.md) phục vụ
cả trang chính sách trên website và hai URL HTML công khai dành cho bên duyệt.
Hai cách hiển thị đọc cùng phiên bản từ catalogue. Bản v3 mô tả dữ liệu chuyển cho ViHAT khi dùng SMS OTP để đăng ký,
đăng nhập, đổi số điện thoại và tra cứu hồ sơ. Bản v2 giữ lại để đối chiếu
biên nhận cũ.

## Trước khi công bố

- Xác nhận nội dung, mục đích xử lý, bên nhận dữ liệu, thời hạn lưu theo từng
  nhóm dữ liệu và cách xử lý yêu cầu của người dùng với chủ dự án. Đối chiếu
  [Luật Bảo vệ dữ liệu cá nhân](https://vanban.chinhphu.vn/?docid=214590&pageid=27160)
  và [Nghị định hướng dẫn](https://vanban.chinhphu.vn/default.aspx?docid=216387&pageid=27160).
- Đối chiếu thông báo chuyển dữ liệu cho ViHAT và bên giao SMS với
  [mục 11.2 chính sách eOTP](https://eotp.com.vn/privacy).
- Xem trước hai bản và gửi `approvalHash` cho chủ dự án duyệt. Review GitHub
  xác nhận thay đổi kỹ thuật. Bằng chứng công bố cần phê duyệt nội dung khớp
  với hash.

```sh
cd backend
node scripts/seeds/registration-policies.js --account-eotp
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
  OTP điện thoại cho đăng ký, đăng nhập, đổi số và tra cứu hồ sơ dùng eOTP.
  Tra cứu trả cùng thời hạn và ngân sách thử mã cho mã hồ sơ đúng hoặc
  không tồn tại. Tra cứu dành tối đa 4 giây cho provider và trả phản hồi
  sau tối thiểu 4,5 giây khi eOTP bật. eOTP xác nhận mã điện thoại còn hiệu lực. Challenge
  cũ và OTP email tiếp tục dùng digest hiện có. Timeout lúc xác minh có thể đã
  tiêu thụ mã ở eOTP. Nếu mã hết hiệu lực, yêu cầu mã mới qua ứng dụng.
- Callback delivery là tùy chọn. Luồng này chỉ gọi API send và verify,
  vì vậy chưa cần cấu hình callback URL hay dùng `EOTP_CALLBACK_SECRET`.
- Thay đổi DB chỉ thêm một trường hợp lệ vào challenge ngắn hạn. Dùng cùng
  collection, unique index và TTL. Khi diễn tập release, xác nhận bản ghi
  cũ còn đọc được, index/TTL giữ nguyên và các challenge được tạo trên DB
  cô lập hết hạn theo chính sách. Không cần backfill hoặc thao tác DDL.
- Trước cutover, công bố v3 với hash đã duyệt, xác nhận cấu hình mã sáu chữ số,
  hạn mức, kênh SMS và giao tin thử tới người nhận đã cho phép. Kích hoạt
  bản main đã review với EOTP_ENABLED=true và EOTP_SANDBOX=false. Giữ bản
  sao mã hóa hoặc quyền root-only của cấu hình cũ để quay về release trước
  nếu cần. Xóa biến eSMS khỏi env đang phục vụ sau khi cutover xác minh đạt.
  Khoá cũ được lưu riêng trong thời hạn rollback đã thỏa thuận.
  [Hướng dẫn môi trường EC2](ec2-environment-guide.md)
