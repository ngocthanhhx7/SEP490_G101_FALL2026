# Chuyển xếp hạng Pet Sitter sang M2

Quyết định ngày 20/12/2026 áp dụng M2-survey-v2-89 cho mọi tài khoản khi tạo xếp hạng mới. Xem [công thức](m2-matching.md) và [đối chứng ngoại tuyến](m2-simulation.md). Chỉ số trên lưới giả lập không dự báo kết quả triển khai.

## Hợp đồng

- `airankingpolicies` giữ phiên bản số duy nhất, trạng thái, thời điểm hiệu lực, nguồn duyệt và trọng số. Dòng mới ghi thêm `algorithm` và đủ bảy trọng số chính xác. Không đổi tên collection, validator Mongo, index hoặc TTL. Khi có M2 được duyệt và có hiệu lực, repository ưu tiên policy đó kể cả khi lệnh ghi v1 kết thúc muộn. Không mở chỉnh sửa, mô phỏng năm biến hay khôi phục policy cũ qua Admin khi M2 đang hoạt động.
- Luồng điều phối và đề xuất dùng cùng [phiên chấm điểm](../../backend/src/services/sitter-matching/m2-runtime.js). Sau kiểm tra điều kiện và chèn lịch, worker nhận ma trận cục bộ mã hóa điểm bằng chỉ số. Không chuyển ID thật, tọa độ, biến môi trường hoặc thông tin liên lạc sang worker. Tối đa hai worker mỗi tiến trình, bốn yêu cầu chờ mỗi phiên, giới hạn thời gian tính 2.500 ms bên trong ngân sách điều phối hiện có. Đây là giới hạn kỹ thuật, chưa phải cam kết độ trễ. Hết ngân sách hoặc quá tải không dùng điểm một phần. Không chấm lại bằng v1.
- H thử ba kịch bản trên lịch thật. C dùng 32 tình huống thời gian tổng hợp, cùng điểm đến, dịch vụ và kỹ năng đang xét, sau kiểm tra năng lực. Đây là giả định hẹp hơn lưới nhiều điểm của runner. C đo khả năng giữ chỗ tại điểm này, không mô tả nhu cầu toàn vùng. Không gọi thêm dịch vụ tuyến cho 32 mẫu. Không dùng dữ liệu tài chính.
- `PWC_MATCH_FEATURES_V2` có bảy khóa. Mỗi lời mời chỉ lưu bằng chứng riêng của người được mời. Bản ghi đã lưu của v1 vẫn đọc với năm khóa. Không tính lại ca đã mời, đổi hợp đồng, cấp nơi làm việc, gán điểm GPS, tạo lượt chăm sóc, đánh giá hoặc lời mời. Dữ liệu tuyến có thể được bổ sung qua cache hiện hữu với hạn dùng hiện hữu.
- Nguồn vùng là đăng ký hoạt động trong `employeeavailabilities`, giờ làm từ `employeeavailabilityrevisions` có hiệu lực. Thiếu điểm xuất phát trong ngày phải khai báo trong lịch của người chăm sóc. Người chỉ đủ điều kiện mời thủ công có thể chưa đủ dữ liệu tính điểm. Tách biệt tài khoản demo với đơn thật.

## Chuyển đổi và quay lui

1. Xác nhận SHA đã duyệt, CI, policy hiện hành, lịch sử phiên bản, cấu hình và metadata. Sao lưu mã hóa, xác minh khóa và khôi phục vào replica set cô lập. Chạy provision hai lần, kiểm tra dữ liệu gốc trước khi thử chuyển đổi. Không dùng seed để ghi đè dữ liệu đã có.
2. Dùng [rolloutM2](../../backend/src/services/sitter-matching/m2-rollout.js) với kết nối Mongoose của đúng môi trường, tắt autoCreate và autoIndex. `expectedVersion` là phiên bản cao nhất trước chuyển đổi. Thử `check`, `activate`, `activate` lặp và `retire` trên bản sao. Xác nhận v1 lại được chọn sau khi retire. Chỉ kết nối CLI bảo trì, không có endpoint thay đổi policy M2.
3. Sau khi bản tương thích phục vụ traffic và bản cũ đã dừng, kiểm tra lại `check` rồi chạy `activate` trong giao dịch, xác nhận repository trả M2 cùng bảy trọng số. Kiểm tra luồng xếp hạng với dữ liệu đã xác minh và trạng thái UI. Dừng nếu có thay đổi policy ngoài dự kiến. Không sửa hồ sơ bị thiếu thông tin để ép có điểm.
4. Nếu cần quay lui, chạy `retire` với cùng phiên bản kỳ vọng trước khi chuyển ứng dụng cũ trở lại, kiểm tra phiên bản trước đã hiệu lực. Dòng M2 giữ trạng thái RETIRED. Triển khai lại dùng phiên bản cao nhất mới làm mốc, tạo dòng mới. Nếu có phiên bản xen ngang thì kiểm tra lịch sử và xử lý xung đột trước thay vì ghi đè.

## Kiểm thử

Chạy `npm test -- 'm2-|dispatch-explainable-ranking|sitter-ranking-management|operational-ranker'` từ backend và `npm test -- m2-live` từ frontend. Kiểm tra Admin chỉ đọc, Staff có bảy dòng cộng đúng tổng, lịch sử năm dòng, quyền Customer, đồng hạng, thiếu tuyến, quá tải, mời đồng thời và không tự giao ca.
