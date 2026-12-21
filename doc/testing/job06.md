# CR-01 · JOB-06

## Kế hoạch thay đổi dữ liệu

Nguồn chuẩn vẫn là visits. Thêm sitterdayplans, mỗi người/ngày Việt Nam có tối đa một bản ghi _id, vừa là yêu cầu xử lý vừa là kết quả tạm. Không lưu địa chỉ hay tọa độ. Chỉ trả thêm travelMinutes (phút từ buổi trước) cho chính sitter khi lịch khớp nguồn. Thiếu dữ liệu thì dùng thứ tự startAt, _id. Không sửa giờ, quyền nhận việc, phí hay trạng thái buổi.

Ghi yêu cầu trong giao dịch nhận hoặc hủy, thay mã yêu cầu và bỏ kết quả cũ. Worker đọc tối đa 51 buổi theo index sitterId/state/startAt/endAt, gọi provider ngoài giao dịch, chỉ ghi nếu mã yêu cầu còn khớp. Giới hạn 50 buổi theo giới hạn định tuyến. Index từng phần cho hàng chờ dueAt, TTL expiresAt sau khi kết thúc ngày. Không đổi index, TTL, unique hay validator hiện có.

Trước phát hành cần sao lưu có mã hóa, thử khôi phục cô lập, chạy provisionEmployeeScheduling hai lần trên bản sao và so sánh dữ liệu, index và kế hoạch truy vấn. Provision bổ sung trước khi chuyển traffic. Không backfill lịch sử. Lịch cũ chưa có kết quả vẫn dùng giờ đặt cho đến thay đổi tiếp theo. Nếu lỗi chuyển về bản trước, giữ collection bổ sung để TTL dọn. Kiểm tra lịch sau rollback trước khi bật lại.

## Kiểm thử

Dữ liệu giả trên replica set riêng. DVO-01 nhận B giữa A và C. DVO-02 hủy B, tính trực tiếp A đến C. DVO-03 thiếu tọa độ, không công bố lịch. DVO-04 giữ lần tính trước ở provider cho đến khi lần mới đã ghi rồi kiểm tra lại kết quả. Đối chiếu /sitter và /sitter/schedule. Phút di chuyển là ước tính, không phải dữ liệu giao thông trực tiếp.

## Migration triển khai riêng

Dùng image của main đã duyệt và connectDatabase(loadConfig()) (autoCreate và autoIndex tắt). Gọi provisionDailyTravel(connection) trong scheduling-storage.service.js để kiểm tra. Sau backup, khôi phục thử và kiểm tra khóa, gọi lại với { apply: true } hai lần. Chỉ thêm sitterdayplans với _id_, dueAt_1 từng phần và expiresAt_1 TTL 0. Kiểm tra ready và so sánh metadata với bản sao. Dừng nếu khác. Chụp lại backup, phục hồi và đối chiếu metadata sau migration cho release-reviewed.sh. Không bỏ qua verify_plan.
