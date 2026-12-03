# Lệnh phát hành từ bằng chứng đã kiểm tra

`backend/scripts/deployment/release-reviewed.sh` là lệnh tiện ích cho EC2,
dùng lại `activate-release.py` để build, chạy storage provisioner, khởi tạo slot
ứng viên, kiểm readiness, chuyển Caddy và giữ slot cũ để quay lui. Script không
thay thế review, CI, tạo backup hoặc nghiệm thu provider.

## Cài đặt sau review

Cài cả hai file từ SHA đã review. Giữ file thật `.env`, Mongo volume và thư mục
backup ngoài artifact. Không tải script từ nhánh đang sửa rồi chạy bằng root.

```sh
sudo install -d -o root -g root -m 0755 /opt/pawworldcare/bin
sudo install -o root -g root -m 0755 release-reviewed.sh /opt/pawworldcare/bin/release-reviewed.sh
sudo install -o root -g root -m 0644 release-reviewed.py /opt/pawworldcare/bin/release-reviewed.py
sudo install -d -o root -g root -m 0700 /opt/pawworldcare/shared/release-approvals
```

Artifact đã được giải nén và kiểm tra tại `releases/FULL_SHA`. Lệnh không tự tải
GitHub, không tự giải nén hoặc tin tưởng thư mục upload do tài khoản thường có
thể ghi. Chuyển archive, manifest và proof sang vị trí do root sở hữu dưới
`/opt/pawworldcare` trước khi gọi. Mọi thư mục cha phải do root sở hữu và không
cho group/world ghi. File proof phải có quyền `0600`; không lưu vào repository.

```sh
sudo /opt/pawworldcare/bin/release-reviewed.sh --check FULL_REVIEWED_MAIN_SHA
sudo /opt/pawworldcare/bin/release-reviewed.sh --activate FULL_REVIEWED_MAIN_SHA
```

`--check` chỉ đọc metadata Mongo thông qua container đang chạy. Nó không tạo
collection/index hay đổi traffic. Cả hai chế độ từ chối nếu đã có tiến trình
phát hành giữ `shared/deploy.lock`. Kiểm tra expected-current và `.env` diễn ra
sau khi giữ khóa; activator được import và gọi `main()` để tránh tự khóa lần hai.

## Proof riêng cho từng SHA

Operator tạo `shared/release-approvals/FULL_SHA.json` sau khi kiểm tra GitHub
và phục hồi backup. Đây là attestation tin cậy của operator root, không phải
chứng thực mật mã của GitHub. Không chép các cờ `true` từ mẫu khi chưa kiểm tra.
`reviewedMain.verifiedAt` là lần đối chiếu mới nhất, không phải thời điểm ban đầu
người review bấm approve. SHA, CI và approval phải còn hợp lệ lúc đối chiếu.
Timestamp dùng Unix giây UTC; bằng chứng review và backup phải không quá 1 giờ.

Cấu trúc bắt buộc (các giá trị dưới đây là mô tả, phải thay bằng bằng chứng thật):

```json
{
  "schemaVersion": 1,
  "revision": "FULL_REVIEWED_MAIN_SHA",
  "reviewedMain": {
    "revision": "FULL_REVIEWED_MAIN_SHA",
    "base": "main",
    "ci": "SUCCESS",
    "independentApproval": true,
    "verifiedAt": 0
  },
  "expectedCurrent": {
    "revision": "CURRENT_FULL_SHA",
    "slot": "blue",
    "port": 3000,
    "container": "pwc-api-blue"
  },
  "env": { "sha256": "SHA256", "stamp": "inode:mtime_ns:size" },
  "archive": { "path": "/opt/pawworldcare/shared/release-inputs/release.tar.gz", "sha256": "SHA256" },
  "manifest": { "path": "/opt/pawworldcare/shared/release-inputs/manifest.json", "sha256": "SHA256" },
  "backup": {
    "path": "/opt/pawworldcare/backups/release/mongodb.archive.gz.enc",
    "sha256": "SHA256",
    "wrappedKeyPath": "/opt/pawworldcare/backups/release/mongodb.archive.key",
    "wrappedKeySha256": "SHA256",
    "createdAt": 0,
    "encrypted": true,
    "keyRecoveryVerified": true
  },
  "rehearsal": {
    "revision": "FULL_REVIEWED_MAIN_SHA",
    "backupSha256": "SAME_ENCRYPTED_BACKUP_SHA256",
    "wrappedKeySha256": "SAME_WRAPPED_KEY_SHA256",
    "restored": true,
    "provisionedTwice": true,
    "currentMetadataSha256": "SHA256",
    "targetMetadataSha256": "SHA256",
    "addedIndexes": []
  }
}
```

Manifest dùng định dạng đang được quy trình đóng gói sử dụng:
`revision`, `release` (map đường dẫn tương đối trong artifact → SHA256),
`runtime` (map đường dẫn tương đối trong `/app` → SHA256). Mọi checksum runtime
phải có cùng checksum ở `release["backend/" + path]`. Thư mục release phải có
đúng tập file manifest, không có symlink, `.env*`, `node_modules` hoặc thư mục
Git/AI. Docker dependencies được build từ lockfile trong image, không đóng gói
vào artifact. Header `Salted__` xác nhận định dạng file backup OpenSSL đã mã hóa;
chỉ có phục hồi riêng và kiểm khóa thật mới chứng minh backup dùng được.

## MongoDB và gate trước chuyển traffic

Metadata có dạng map `collectionName → {options, indexes}`; `indexes` là map
`indexName → toàn bộ document listIndexes`. Hàm `metadata_digest()` trong helper
chuẩn hóa JSON UTF-8 với `sort_keys=True`, `separators=(',', ':')`. Trước khi hash,
mỗi `definition.key` được chuyển thành danh sách cặp theo thứ tự ban đầu để
giữ đúng ý nghĩa compound index. Dùng đúng helper này khi tạo proof; không tự
hash output shell hoặc thay thuật toán chuẩn hóa.

Trước activation, metadata live phải trùng bản baseline đã phục hồi. Sau
`ensure-indexes.js` nhưng trước `start-web.py`, helper kiểm checksum runtime
ứng viên, toàn bộ metadata, `.env` và plan. Collection và options không được
đổi; mọi index cũ phải giữ nguyên định nghĩa, unique/TTL/partial và thứ tự key.
Chỉ cho phép index mới đã ghi chính xác trong `addedIndexes`, mỗi phần tử gồm
`{"collection": "tên collection có sẵn", "definition": {"name": "tên index", "key": {}, "v": 2}}`.
Ghi cả các trường `unique`, `partialFilterExpression` hoặc `expireAfterSeconds`
nếu có. Ví dụ index refund unique partial phải lấy nguyên định nghĩa từ kết
quả rehearsal, không chỉ ghi tên. Không thêm collection vì tiện triển khai.
Thay đổi collection/validator/index cũ cần kế hoạch migration riêng và wrapper
được review lại; lệnh này cố ý từ chối các thay đổi đó.

Sau chuyển traffic, helper kiểm trạng thái SHA, môi trường, metadata và `/ready`
qua TLS tại origin. Trước activation, helper giữ bản sao config Caddy đang chạy
trong bộ nhớ. Nếu thất bại, khởi động slot trước, đợi `/ready`, khôi phục config
cục bộ rồi reload container `pwc-web`, khôi phục symlink/state và dừng ứng viên,
sau đó kiểm TLS origin. Nếu TLS vẫn lỗi chung cho cả hai bản, metadata đã chỉ
đúng slot trước và lệnh báo cần phục hồi thủ công. Rollback không gọi lại API lấy IP Cloudflare hoặc chạy
`start-web.py`, nên không phụ thuộc mạng bên ngoài để khôi phục traffic. Index bổ sung đã
tạo được giữ nguyên, không tự xóa DDL hay phục hồi đè database đang nhận ghi.
Nếu rollback tự lỗi, dừng và xử lý theo runbook; không tuyên bố hệ thống đã hồi
phục chỉ từ exit code chung. Giữ log riêng, không đưa `.env`, URI hay khóa vào chat.

Sau lệnh thành công vẫn kiểm frontend assets/PWA qua Cloudflare, các API/quyền
liên quan và luồng trình duyệt đã thống nhất. `/ready` không chứng minh SMS,
payOS, R2 hoặc thay đổi nghiệp vụ đã được nghiệm thu.
