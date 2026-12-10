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
