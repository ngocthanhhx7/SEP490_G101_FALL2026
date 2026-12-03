# Kiểm toán tính toàn vẹn dữ liệu

Phase 2 tiếp nối [nghiệm thu F1–F5](database-integrity-acceptance.md). Chế độ mới của công cụ [audit-layout](../../backend/scripts/database/audit-layout.js) chạy [các kiểm tra dữ liệu](../../backend/src/services/data-integrity-inspection.service.js) chỉ đọc và trả số liệu tổng hợp. Bản chạy kiểm tra dùng MongoDB 8.0.34 replica set do test tạo với fixture tổng hợp. Kết quả áp dụng cho fixture này.

## Chạy lại

Từ thư mục backend, chạy phép kiểm chứng sau để test tự tạo và dọn replica set. Lệnh không cần file môi trường của dự án hoặc một Mongo URI có sẵn.

~~~powershell
npm test -- --runTestsByPath tests/integration/data-integrity-inspection.test.js
~~~

Trong môi trường kiểm toán đã được cấp quyền, lệnh dưới sử dụng cấu hình database của backend. Chỉ cung cấp URI của đích đã xác minh với quyền đọc. Chế độ này chạy trong một snapshot session, không dựng ứng dụng hoặc gọi provider.

~~~powershell
node scripts/database/audit-layout.js --integrity
~~~

Mỗi quy tắc đọc tối đa 1.000 bản ghi nguồn theo thứ tự _id mặc định, với một dòng dùng để phát hiện vượt giới hạn. Mỗi aggregation đặt cả maxTimeMS và timeoutMS tối đa 1.500 ms, không bật ghi tạm ra đĩa. Toàn lượt có ngân sách mặc định 30 giây, tính cả lượt metadata chỉ truy những tên collection đã khai báo. Thời gian end session và lập output nằm ngoài ngân sách truy vấn. Các quan hệ dùng phép so khớp khóa phía server và các lookup tổng hợp dùng chung timeout của lệnh. Tên collection được đọc từ metadata trước khi lấy snapshot dữ liệu. Việc tạo hoặc xóa collection đồng thời cần được kiểm tra lại bằng chế độ layout. [MongoDB 8.0 lookup](https://www.mongodb.com/docs/v8.0/reference/operator/aggregation/lookup/) · [Giới hạn aggregation MongoDB 8.0](https://www.mongodb.com/docs/v8.0/core/aggregation-pipeline-limits)

- CHECKED ghi số document nguồn đã lấy vào phạm vi và số document hoặc nhóm trùng bị phát hiện.
- TRUNCATED chỉ phản ánh phần mẫu, gồm các nhóm trùng nhìn thấy trong mẫu. Số affected bằng 0 trong trạng thái này chưa kết luận được phần dữ liệu còn lại.
- NOT_AVAILABLE cho biết collection bắt buộc của quy tắc chưa có. UNAVAILABLE ghi mã lỗi số khi truy vấn không chạy được. BUDGET_EXHAUSTED ghi những mục chưa được chạy khi hết ngân sách.
- Các mục loại observation là chỉ dấu vận hành. Phiên đã hết hạn có thể còn tồn tại trong thời gian chờ TTL và ứng dụng vẫn phải từ chối dùng phiên đó.

Output chỉ có số đếm, định danh quy tắc và tên collection. Mã lỗi dừng ở giá trị số. Luồng audit chỉ đọc.

## Phạm vi đã thực nghiệm

| Nhóm | Đối tượng đã kiểm tra | Fixture và đối chứng |
| --- | --- | --- |
| Tham chiếu | Pet → owner, booking → customer, visit → booking/service/employee/pet, liên kết hai chiều booking ↔ visit, PAYOS đã xác minh phiên bản hiện hành → booking/intent, payroll credit → visit, care media → visit/owner | Bản ghi mồ côi, visit trỏ chủ sở hữu khác với booking, liên kết thiếu hoặc nhầm. Chủ bị deactivated và pet archived còn tồn tại vẫn là tham chiếu hợp lệ. Pet lịch sử lưu ID dạng chuỗi được so khớp trong phạm vi tương thích đã có. |
| Uniqueness và schema | Event và bank reference của payment, khóa idempotency online/quầy theo scope, credit cùng visit, credit dùng lại trên statement còn hiệu lực, danh sách visit lặp, payment validator có sẵn, enum đơn hàng, khoảng lịch, số pet grooming | Trùng thật và scope tách biệt, statement VOIDED, payment PAYOS cũ không gắn storage version, trường hợp số tiền string ở bản ghi hiện hành. |
| Tài chính | Quote có checkout policy hiện hành, tổng net ca boarding theo care plan đã ghi phiên bản allocation, số tiền đơn hàng, tổng nghĩa vụ hoàn từ đơn/complaint/hàng lỗi và tách phần bồi thường | Quote và ca không bảo toàn net, refund tổng vượt thực thu. Ví dụ refund 90.000 VND và bồi thường 10.000 VND theo [quyết định Phase 1](database-integrity-acceptance.md) được lưu và kiểm riêng. Đọc trạng thái ghi nhận theo nghiệp vụ, không suy ra đã chi tiền. Claim lịch sử thiếu trường phân loại không bị quy về công thức mới. |
| Lịch và phân công | Khoảng lịch lỗi, overlap home care theo pet và nhân viên, giao cắt home care ↔ grooming theo thời lượng từng pet hoặc assignment window | Cùng pet có hai lịch thực sự chồng nhau, grooming chồng lịch nhà theo ID pet kiểu chuỗi. Ca nối tiếp ở biên, pet tại shop đã được giải phóng và lịch superseded là đối chứng. |
| Tồn kho | Số lượng âm hoặc BSON sai, số giữ vượt tồn, chênh số giữ với dòng của đơn online PLACED/READY và đơn quầy còn mở | Đơn hủy không góp số giữ, đơn online và quầy cùng sản phẩm cho kết quả tổng đúng, số giữ không có đơn bị báo lệch. |
| Retention và kích thước | Số pet tối đa theo schema grooming, phiên hết hạn theo thời điểm cố định | Appointment không có pet bị báo vi phạm shape. Phiên hết hạn chỉ ghi observation. TTL provision kiểm riêng bằng chế độ metadata. |

Lượt kiểm trên fixture có 38 quy tắc hoàn thành. Có 33 quy tắc trả số đếm khác 0 theo đúng fixture, gồm quan sát phiên theo TTL. Các phép kiểm và đối chứng nằm trong [integration suite](../../backend/tests/integration/data-integrity-inspection.test.js). Suite khẳng định số lượng cho từng quy tắc đang bật, theo dõi nguồn và bảng phụ được giữ nguyên ở mức byte BSON, đảm bảo giá trị đánh dấu không xuất hiện trong report, và kiểm tra giới hạn mẫu. Test cũng đưa một lệnh ghi từ session khác vào giữa hai quy tắc. Cùng cuộc audit vẫn thấy snapshot cũ. Khi chạy lại, cả hai quy tắc thấy dữ liệu đã cập nhật.

Các mục tiếp theo gồm đối chiếu availability theo chính sách của từng nhân viên, vòng đời offers và reservations, đối soát tồn với chứng từ kho lịch sử, kiểm các snapshot tài chính theo bản gốc và rà retention theo toàn bộ profile.
