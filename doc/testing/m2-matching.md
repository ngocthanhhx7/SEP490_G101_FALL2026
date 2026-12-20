# Đối chiếu điểm người chăm sóc M2

**Phạm vi của runner là ngoại tuyến.** Bản vận hành sau quyết định ngày 20/12 dùng [M2 và quy trình chuyển đổi](m2-live.md). Các mô tả v1 bên dưới ghi lại mốc đối chứng ban đầu. Trong `backend/`, chạy `npm run matching:replay` để xem PWC và thêm `-- --shadow` để tính M2 cạnh PWC. Bỏ cờ để tắt. Chạy `npm run --silent matching:simulate -- 32` cho hai kịch bản mời. Xem [kết quả và giới hạn](m2-simulation.md) và [runner](../../backend/scripts/m2/README.md). Không cần cấu hình môi trường.

## Phạm vi và đường gọi

- Vận hành đi từ `employee-scheduling.routes` qua điều phối, `operational-ranker`, `repository.ranking()`, `cachedMatrix`, `planInsertion` và `scoreSitter`. Điểm bằng nhau trong 1e-9 cùng hạng, ưu tiên ít phút tăng, rating, số hoàn thành rồi thứ tự đầu vào. Đường `recommendation.service` dùng điểm thô, phút tăng, phút bận và mã người, đánh số thứ tự liên tiếp. Quyền xem, thời hạn snapshot và kiểm tra tại lúc mời, nhận, giao ca vẫn ở luồng hiện hữu.
- `pet-care.validator`, model, management, ranking analytics và seed giữ năm khóa. Admin và Staff chỉ mô phỏng năm yếu tố, `dispatch-format` và API gợi ý khách kiểm tra số dòng. Không đưa báo cáo hoặc chính sách M2 vào API, trang Customer hay màn hình chỉnh trọng số.
- [Replay](../../backend/src/services/sitter-matching/m2-replay.js) nhận dữ liệu đã lọc tại thời điểm quyết định, lấy policy qua repository được truyền vào và kiểm tra năm khóa. CLI dùng repository tổng hợp với seed 30/25/20/15/10. Không suy ra cấu hình thật. Khi tái hiện lịch sử phải truyền repository đại diện đúng thời điểm đó. Snapshot `m2-offline-1` chứa một yêu cầu, ngày, vùng, phiên bản nhu cầu, danh sách điểm, ma trận phút có hướng, kỹ năng, thời điểm, ứng viên kèm lịch và thống kê. Chỉ dùng mã tổng hợp. Không chuyển đổi snapshot cũ. Báo cáo dùng fingerprint, số thứ tự ứng viên và mã lý do. Thời gian chạy thay đổi giữa các lần đo.
- Sau lọc kỹ năng và chèn lịch, [bộ tính lịch](../../backend/src/services/sitter-matching/m2-schedule.js) đánh giá H và C, [bộ điểm](../../backend/src/services/sitter-matching/m2-scoring.js) xếp hạng riêng. Thiếu dữ liệu hoặc quá ngân sách thì bỏ so sánh, giữ PWC. Ma trận chỉ tra trong bộ nhớ. Không gọi OSRM hay nhà cung cấp thương mại trong vòng lặp. Không có worker cách ly được nối vào HTTP. Cờ CLI chỉ điều khiển runner.

## Công thức

| Yếu tố | Cách tính và nguồn |
| --- | --- |
| F | E = min(1, số buổi tương tự / 20), K = min(1, lịch sử ít nhất trong các pet / 5). Lab dùng (2E+K)/3 như v1. Survey dùng (211E+129K)/340. |
| T | max(0, 1 − max(0, tuyến sau − tuyến trước)/60). Tuyến gồm đệm và bàn giao. 60 là mốc điểm, 45 là giới hạn từng chặng. |
| Q | ((45 + tổng sao)/(10 + số đánh giá) − 1)/4. Prior 10 đánh giá 4,5 sao kế thừa. |
| R | L = (19 + hoàn thành)/(20 + hoàn thành + lỗi), P = (9 + đúng giờ)/(10 + đúng giờ + trễ). Lab dùng 0,6L + 0,4P như v1. Survey dùng (203L+141P)/344. |
| W | max(0, 1 − bận sau chèn/480). Vòng lặp cộng phục vụ, nghỉ, tuyến, đệm và bàn giao. Không cộng khoảng trống dù lời giải thích v1 có nhắc chờ. |
| H | Trung bình ba chỉ báo lịch còn khả thi khi nhân ETA 1,4, tăng từng VISIT 10 phút và kết hợp hai thay đổi. Q20 chỉ đo tầm quan trọng. |
| C | exp(−5 × max(0, V trước − V sau)). V là số lần chèn độc lập thành công chia tổng mẫu, gồm cả mẫu thiếu kỹ năng trong mẫu số. Từ 20/32 xuống 16/32 cho 0,53526143. Đây là đại diện cá nhân, Q11 hỏi về cả đội. |

[Repository](../../backend/src/services/sitter-matching/matching.repository.js) lọc cùng dịch vụ, 180 ngày cho kinh nghiệm, lịch sử hoàn thành và rating, 90 ngày cho độ tin cậy, loại EXCUSED, chỉ xét lỗi đã đối soát. Từ chối mời không bị phạt. Khi nhiều loài cùng ít buổi nhất, sort ổn định chọn loài đầu tiên. Đổi thứ tự pet có thể đổi thống kê. [Hồi quy](../../backend/tests/unit/m2-replay.test.js) giữ hành vi này.

Theo thứ tự F/T/Q/R/W/H/C, Lab dùng 25/20/18/14/8/10/5. M2-survey-v2-89 nhân tổng có trọng số 104/86/78/75/33/47/18 với 100/441. Bảy dòng FTR TQW QRH RWC WHF HCT CFQ trên 63 phiếu rõ tạo 441 lượt. Phân tích phụ 141/118/106/94/48/58/27 trên 592 lượt tách riêng. Không cộng câu 2 hoặc 11. Câu 5 và 6 dùng 22/26/16/13/8 và 19/23/22/14/8 nhân lần lượt 4/3/2/1/0 rồi chia 340 và 344, bỏ chưa rõ. Đây là tỷ trọng lựa chọn, chưa xác nhận hiệu quả thực tế.

MainOnly thay trọng số ngoài của Lab. E15 chỉ đổi mẫu số E của Survey. NoH và NoC bỏ đúng một hạng tử rồi chia 394 và 423 tương ứng. Xếp theo điểm thô, chia phần mười còn thiếu theo phần dư lớn nhất để các điểm hiển thị cộng đúng tổng.

## Lịch, mẫu và giới hạn

Dùng lại [timeline](../../backend/src/services/sitter-matching/scheduling.service.js) ở Asia/Ho_Chi_Minh, giữ mốc đầu cuối và giờ bắt đầu, điểm kết thúc khác điểm đến và giờ nghỉ. Nhân ETA thô một lần trước kiểm tra 45 phút, làm tròn lên và cộng max(10, ceil(20% ETA)) nếu khác điểm. Sandbox dùng đệm cố định 10 khi ETA làm tròn khác 0, có thể khác khi hai điểm khác nhau có ETA 0. Bàn giao 15 phút sau mỗi VISIT. Giới hạn phục vụ 360, bận 480, liên tục 240, nghỉ ít nhất 30 phút để đặt lại bộ đếm.

Seed theo phiên bản mẫu, ngày địa phương, vùng và phiên bản nhu cầu. Chọn điểm và kỹ năng từ danh sách đã sắp, giờ 08–16 cách 15 phút, thời lượng giả lập 30/60/90 theo 30/50/20%. Duration45 thử 30/45/60/90 theo 14/9/23/8 trên 54 lựa chọn. Không coi đây là nhu cầu thực. So sánh 8, 32, 128 và bộ 32 độc lập, mặc định 32. Cache tối đa 512 kết quả trước theo người, kỹ năng, hồ sơ, lịch, thời điểm, phiên bản ma trận và bộ mẫu. Sau chèn luôn tính lại. Thiếu tuyến dừng tại lỗi đầu tiên, không tính là bất khả thi.

Trước khi cân nhắc chạy thật cần tập ngoài mẫu được phép, chia theo thời gian, đánh giá riêng người mới, chỉ dùng kết quả đã xác minh của người thực sự nhận. Cần duyệt ngưỡng giảm ca và độ trễ, phiên bản policy, worker giới hạn tài nguyên, API và snapshot tách phiên bản. Khi đó chạy song song trước, tắt worker và giữ v1 nếu lỗi. Không có migration, ghi cơ sở dữ liệu, thay đổi tài chính hay triển khai trong đợt này.
