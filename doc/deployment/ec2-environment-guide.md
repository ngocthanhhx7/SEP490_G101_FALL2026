# Cấu hình môi trường trên EC2

Frontend và backend chạy trên EC2; Cloudflare quản lý DNS/proxy HTTPS. File thật
ở `/opt/pawworldcare/shared/.env`, ngoài thư mục release, chỉ root đọc/ghi.
Không chép toàn bộ `.env.example` đè lên file này vì sẽ mất khóa và mật khẩu đang dùng.

## Mở và sửa file

Trong PowerShell trên máy Windows:

```powershell
ssh -i "$env:USERPROFILE\.ssh\pawworldcare-ec2.pem" ec2-user@ec2-54-79-81-209.ap-southeast-2.compute.amazonaws.com
```

Sau khi vào EC2:

```bash
sudo nano /opt/pawworldcare/shared/.env
```

Trong Nano, dùng mũi tên đến dòng cần sửa; Home/End đến đầu/cuối dòng.
Ctrl+W tìm tên biến rồi Enter. Sửa giá trị bên phải dấu `=`; không thêm dòng trùng tên.
Dán vào terminal bằng Ctrl+Shift+V hoặc chuột phải tùy ứng dụng.
Ctrl+O, Enter để lưu; Ctrl+X để thoát.

File được Docker đọc bằng `--env-file`: mỗi dòng `TEN_BIEN=gia_tri`, không thêm
`export`, không bọc giá trị trong dấu nháy. Không gửi ảnh màn hình chứa secrets.
Giữ nguyên `MONGO_URI`, `MONGO_DB`, các khóa OTP/session/contact đang có.

## Điền các dòng đang trống

| Biến | Giá trị cần điền |
| --- | --- |
| `CONTACT_INBOX_EMAIL` | Email thật nhóm kiểm soát để nhận form liên hệ. Không cần giống SMTP sender, nhưng phải nhận thư được. Để trống nếu chưa chọn inbox. |
| `AI_ENABLED` | Giữ `false` đến khi release có module gợi ý sitter được review và kiểm thử. Backend vẫn tự tính giá; bật AI không chuyển việc tính tiền sang AI. |
| `AI_ROUTING_URL` | URL dịch vụ OSRM tin cậy đã triển khai, theo hợp đồng backend. Đây không phải domain frontend, R2 hay API key AI. Chưa có dịch vụ thì để trống; không tự điền public demo. |
| `R2_ENABLED` | Giữ `false` khi mới điền credentials; chỉ bật sau các gate trong runbook R2. |
| `R2_ACCOUNT_ID` | Account ID Cloudflare hiển thị ở R2 Overview, 32 ký tự hex; không phải Zone ID của domain. |
| `R2_BUCKET` | Tên chính xác của bucket đã tạo, ví dụ `pwc-private-production`. |
| `R2_ACCESS_KEY_ID` | Access Key ID trong kết quả tạo R2 API token, không phải chuỗi API Token. |
| `R2_SECRET_ACCESS_KEY` | Secret Access Key đi kèm, chỉ hiển thị lúc tạo; chỉ dán trực tiếp trên VPS. |
| `R2_MAX_IMAGES_PER_USER` | `20` để dùng giới hạn mặc định. |
| `R2_PUBLIC_BASE_URL` | Adapter private mới không dùng biến này. Có thể để trống; không bật public URL để điền vào đây. |
| `EMAIL_TIMEOUT_MS` | Giữ `10000` (10 giây). |
| `EMAIL_MAX_ATTEMPTS` | Giữ `2`. |
| `SPEEDSMS_ACCESS_TOKEN` | Token API của SpeedSMS, chỉ lưu ở backend hoặc secret store của host. |
| `SPEEDSMS_SANDBOX` | Đặt `false` trên EC2. Chế độ `true` chỉ chạy với MongoDB local dành cho phát triển. |
| `SPEEDSMS_SENDER` | Để trống nếu tài khoản dùng Brandname chung. Điền đúng Brandname riêng đã được SpeedSMS duyệt nếu có. |
| `SPEEDSMS_OTP_TEMPLATE` | Mẫu ASCII có đúng một `{code}`, phù hợp tuyến gửi đã được cấp. |
| `SMS_ENABLED` | Để `false` cho đến khi release SpeedSMS và quyền gửi đã sẵn sàng. `true` cho phép gửi SMS thật. [Cách đổi cấu hình](p12-sms-runbook.md) |

`CONTACT_INBOX_EMAIL` còn cần `EMAIL_ENABLED=true` và SMTP hợp lệ. Chỉ điền
địa chỉ nhận không tự kích hoạt SMTP. Không đổi `EMAIL_FROM` sang địa chỉ chưa
được nhà cung cấp cho phép gửi.

## Lấy thông tin R2 trên Cloudflare

1. Vào **Storage & databases → R2 → Overview → Create bucket**.
   Chọn tên riêng cho môi trường; Automatic/Asia Pacific và Standard phù hợp
   cấu hình hiện tại. Không chọn jurisdiction riêng vì adapter đang dùng endpoint mặc định.
2. Giữ **Public Development URL (r2.dev)** tắt và chưa thêm Custom Domain.
   Cấu hình hiện tại phục vụ ảnh qua backend có kiểm tra owner, không phát URL public.
3. Quay lại Overview, tìm **Account Details → API Tokens → Manage**.
   Chọn Create Account API token hoặc Create User API token theo quyền tài khoản.
4. Chọn **Object Read & Write → Apply to specific buckets only**, chọn đúng
   bucket này rồi tạo token. Không cấp quyền quản trị toàn tài khoản.
5. Sao chép **Access Key ID**, **Secret Access Key** vào hai biến tương ứng
   trong Nano. Lưu secret trong kho mật khẩu riêng; Cloudflare không cho xem lại.
6. Lấy Account ID ở Overview và điền tên bucket. Không đưa token vào frontend/VITE.
7. Lưu file, giữ `R2_ENABLED=false`. Điền đủ cấu hình chưa phải bằng chứng
   PUT/GET, quyền riêng tư hoặc bộ nhớ đã đạt yêu cầu.

Nguồn Cloudflare kiểm tra ngày 29/10/2026:
[S3 setup](https://developers.cloudflare.com/r2/get-started/s3/),
[API credentials](https://developers.cloudflare.com/r2/api/tokens/),
[public buckets](https://developers.cloudflare.com/r2/buckets/public-buckets/).

## Áp dụng cấu hình sau khi sửa

Docker restart đơn thuần không nạp lại `--env-file`. Quy trình hiện tại tạo
container ứng viên từ SHA đã review, kiểm tra readiness rồi chuyển proxy.
Chỉ chạy khi các giá trị phù hợp source của release đang chạy:

```bash
PWC_RELEASE_SHA=$(cat /opt/pawworldcare/current/REVISION)
sudo python3 "/opt/pawworldcare/releases/$PWC_RELEASE_SHA/backend/scripts/deployment/activate-release.py" "$PWC_RELEASE_SHA"
curl --fail --silent --show-error https://api.pawworldvn.shop/health
curl --fail --silent --show-error https://api.pawworldvn.shop/ready
```

Không chạy bước này chỉ để bật R2/SMS của mã đang chờ review: release cũ chưa
chắc hỗ trợ các biến mới. Không thay mã production bằng worktree chưa commit.
Nếu activation lỗi, giữ bằng chứng lỗi đã loại secrets và kiểm tra trạng thái
release/proxy trước khi thử lại. Không xóa Mongo volume hoặc chạy bootstrap lại
để sửa một lỗi provider.

## Bằng chứng lịch sử ngày 29/10/2026

Một lần gửi thật đã được người dùng cho phép: eSMS nhận request với mã `100`,
nhưng truy vấn delivery và dashboard xác nhận **1 thất bại, 0 thành công, phí 0**.
Chi tiết nhà mạng trả về Itel; chưa có mã nguyên nhân của nhà mạng. Không kết
luận sai template hoặc số điện thoại từ dữ liệu này. Không gửi lại tự động.
Nhờ hỗ trợ eSMS tra SMSID/thời điểm/Brandname và route Itel trong kênh riêng;
receipt nằm ngoài repository, không ghi OTP hoặc số nhận vào tài liệu công khai.

Lần thử tiếp theo, với số nhận khác do người dùng chỉ định, đã có delivery thành
công qua Viettel (1 thành công, 0 thất bại, 820 VND) và người dùng xác nhận nhận
được OTP. Bằng chứng của provider cũ chỉ áp dụng cho lượt thử đó. Nghiệm thu SpeedSMS cần lượt xác nhận riêng.

R2 đã qua smoke test trực tiếp từ EC2: PUT 200, GET 200 với SHA256 khớp và
`private, no-store`; DELETE ảnh thử 204. Request S3 không có key trả 400, nên
không dùng riêng kết quả đó để chứng minh mọi cấu hình public access đã tắt.
Nguyên nhân 403 trước đã hết sau khi người dùng chỉnh token/IP filtering. Đây
là kiểm tra provider bằng request ký S3; chưa phải end-to-end API/UI của release mới.

Đọc tiếp [R2 acceptance](aws/r2-private-media.md), [SMS](p12-sms-runbook.md)
và [production](ec2-production.md). UI upload, attachment evidence và retention
vẫn cần công việc riêng; credentials đầy đủ không tự bổ sung những tính năng đó.

## Dùng chung bucket cho ảnh và giấy tờ

Cấu hình mặc định sau bản sửa dùng một bucket private:

```text
pwc-private-production/
  private-images/<id>
  applicant-documents/<id>
```

Giữ nguyên `R2_*` đang có. Bật `SITTER_DOCUMENTS_ENABLED=true` và đặt `SITTER_DOCUMENTS_MAX_FILES_PER_USER=20`. Để trống hoặc bỏ cả bốn biến `SITTER_DOCUMENTS_R2_ACCOUNT_ID`, `SITTER_DOCUMENTS_R2_BUCKET`, `SITTER_DOCUMENTS_R2_ACCESS_KEY_ID`, `SITTER_DOCUMENTS_R2_SECRET_ACCESS_KEY` để kế thừa R2 hiện tại. Không điền một phần: một cấu hình ghi đè chỉ hợp lệ khi đủ cả bốn giá trị. Cấu hình cũ dùng bucket riêng vẫn được hỗ trợ.

Trên local, chỉnh backend/.env và khởi động lại backend. Trên EC2, chỉnh /opt/pawworldcare/shared/.env rồi tạo lại container bằng activate-release.py của SHA main đã review; docker restart không nạp lại env. Không bật public URL cho bucket và không đổi các khóa OTP/session/contact.

Trước khi chuyển bucket ở một môi trường đã có hồ sơ, phải sao chép và kiểm tra các object applicant-documents/ được tham chiếu trước khi đổi cấu hình; không tự xóa bucket cũ. Prefix không thay thế quyền truy cập: các endpoint, kiểm tra owner/Admin, signed URL, collection và quota vẫn riêng.

## Compensation storage profile

`COMPENSATION_PROFILE` defaults to `EMPLOYEE`. Startup disables autoCreate/autoIndex
and checks registered collection plus unique/TTL index metadata; explicit deployment
provisioning owns creation. `LEGACY_PARTNER` is a compatibility profile requiring
its legacy stores and unresolved-policy gates; it must not be used to bypass employee
commission holds. Switching profile needs its own checked release/data plan. The
employee rollout uses the default and does not overwrite the existing `.env`.

## Web Push của PWA

Đặt `WEB_PUSH_ENABLED=false` khi triển khai mã lần đầu. Khi kiểm tra hạ tầng
và bản khôi phục đã đạt, chuẩn bị cặp khóa VAPID P-256 cố định và
`WEB_PUSH_CONTACT` dạng địa chỉ `mailto:`. Chỉ khóa public đi tới trình duyệt.
Cấu hình nằm trong .env dùng chung của EC2. Giữ cặp khóa khi đổi release vì
trình duyệt gắn đăng ký thiết bị với khóa public đã dùng.

Nghiệm thu bằng tài khoản thử. Trên iPhone/iPad 16.4+, mở bằng biểu tượng đã
cài, đăng nhập, vào Thông báo và nhấn Bật thông báo. Trên Android dùng Chrome
và cấp quyền tương ứng. Kiểm tra khi khóa máy và app không mở, nội dung trên
màn hình khóa chỉ có lời nhắc chung, chạm mở trang Thông báo, rồi kiểm tra lại
sau khi tắt thiết bị trong app. Quyền hiển thị trên màn hình khóa và chế độ
Tập trung do hệ điều hành quản lý.

Xem [kế hoạch lưu đăng ký và rollback](../database/pwa-web-push.md).

### Visit withdrawal and cancellation rollout

The existing scheduling event and notification collections hold the visit audit
and per-recipient email delivery state. Existing API calls and records are
compatible. The 12-hour threshold now controls urgency wording. Every new
withdrawal keeps its assignment until a Staff/Admin decision. The existing audit
endpoint accepts an optional `kind=visitChanges` filter. Prior cancellation
records remain in finance history. The new audit category shows cancellations
recorded after rollout and withdrawal events already present.

Before release, take a fresh encrypted backup and restore it into an isolated
replica set. Run the standard deployment storage provisioner there twice. Verify
that only `visit_change_audit_page` and `visit_email_due` are added and the count
of collections and existing records remains stable. Review query plans and
rehearse request/reject/release/cancel with synthetic verified email. Existing
unique/TTL settings and validators require no changes. Once those checks and
reviewed main CI pass, provision the additive indexes before starting the new
slot. Email sending uses the existing `EMAIL_ENABLED` and SMTP settings. Check
the delivery worker with the configured provider before declaring email
acceptance. To roll back, switch back to the previous slot and keep the
compatible indexes and records. Entries that were pending at cutover stay
available for review or delivery when the new slot returns.
