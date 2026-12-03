# Nghiệm thu tối ưu tính toàn vẹn database

- GitHub main dùng để đối chiếu `51ac5dada08cdc509b333a60e110c5255b1e0679`.
- Baseline thực hiện là develop `66e811c40ff2e20c6da67f3465b53a7e2fd33223`.
- Chỉ dùng mã nguồn và MongoDB replica set dùng một lần với fixtures tổng hợp. Production readiness, dữ liệu và SLA chưa đánh giá.

## Thang nghiệm thu

Chấm từng mục theo điều kiện cố định dưới đây. Mỗi mục chỉ nhận đủ điểm khi PASS. FAIL là có bằng chứng không đạt, UNKNOWN là thiếu bằng chứng, BLOCKED là có điều kiện ngoài phạm vi chưa được giải quyết. N/A cần lý do được thống nhất trước và không quy đổi điểm lên mẫu số 100.

| Mục | Điều kiện PASS và bằng chứng cần lưu | Điểm |
| --- | --- | ---: |
| D1a | Bản đồ domain, collection, factory và trạng thái runtime đối chiếu source base | 5 |
| D1b | Hợp đồng các aggregate thay đổi có source of truth, khóa, cardinality và kiểu ID | 5 |
| D1c | Reader/writer đúng layer, quyền và phạm vi sở hữu được giải thích | 5 |
| D2a | F1–F5 có kết luận theo policy và các đường ghi/đọc bị ảnh hưởng | 8 |
| D2b | Các thao tác tranh chấp kiểm tra invariant trong transaction, session và guard thống nhất | 7 |
| D2c | Replay, dedup, giới hạn hoàn tiền và thứ tự side effect được giữ | 5 |
| D3a | Kiểm bảo toàn tổng VND, làm tròn và snapshot thời điểm giao dịch | 7 |
| D3b | Dữ liệu đời cũ và mặc định được phân tích, có regression ở đường đọc/ghi | 5 |
| D3c | Version và định danh vật lý giữ đúng mục đích, có cách quay lại an toàn | 3 |
| D4a | Query shape đối chiếu index, projection và điều kiện lọc hiện có | 5 |
| D4b | Validator, provision, readiness và migration hoặc lý do không cần migration được xác minh | 5 |
| R1a | Fixture lỗi/legacy được phát hiện đúng, có bản hợp lệ làm đối chứng | 5 |
| R1b | Postcheck bảo toàn lịch sử, BSON và tiền sau sửa/rehearsal | 5 |
| R2a | Regression theo nghiệp vụ F1–F5, có lỗi chính và biến thể liên quan | 7 |
| R2b | Hai session độc lập cạnh tranh, có kiểm tra trạng thái cuối | 4 |
| R2c | Retry, lỗi giữa các bước ghi và rollback được thử | 4 |
| R3a | Có baseline/candidate cùng topology, dataset và execution stats | 5 |
| R3b | Có số liệu latency, throughput và đánh đổi đọc/ghi trong phạm vi thay đổi | 5 |
| R4a | Luồng trình duyệt liên quan trên candidate đúng vai trò, có kết quả thực tế | 3 |
| R4b | Quy trình phục hồi được diễn tập và reviewer độc lập xác nhận evidence | 2 |

Tổng thiết kế/mã nguồn 60, tổng thực nghiệm 40. Mức 95 yêu cầu toàn bộ gate bắt buộc đạt, không có P0/P1 đã xác nhận còn mở, không còn UNKNOWN/BLOCKED thuộc phạm vi công bố và reviewer độc lập xác nhận.

## F5. Hợp đồng kiểm công nợ grooming

`groomingappointments` thuộc grooming runtime, provision qua [grooming storage](../../backend/src/services/grooming/grooming-storage.service.js). Mỗi appointment có `_id` và `customerId` ObjectId, mã và idempotency receipt có index riêng, danh sách thú cưng nhúng. Giá chốt lưu trong `pricing.totalVnd`, các khoản đã ghi trong `payment.amountVnd` hoặc lịch sử counter `prepaid.amountVnd`. Phụ thu chỉ cộng khi có xác nhận. Staff grooming cập nhật giao trả và khoản thu. Checkout, hồ sơ tier và công nợ ở Staff là các reader. Các trạng thái đóng không thu phí, đã hủy hoặc no-show không tạo khoản phải trả theo logic này.

Baseline đọc tối đa 201 document có `handedBackAt` theo khách rồi trả 503 khi có hơn 200 kết quả, kể cả đã thu đủ. Cần dùng cùng điều kiện công nợ với danh sách Staff và giới hạn kết quả sau khi lọc. Query theo `customerId`, lọc ngày giao trả/trạng thái và phép tính phụ thu, chỉ trả `_id`, giới hạn 1, không sort, giữ session của caller. Với lịch sử đã thu đủ, server vẫn phải kiểm tra các document liên quan. Index `{ customerId: 1, 'slot.startAt': -1 }` hiện có hỗ trợ giới hạn theo chủ sở hữu. Bằng chứng thực nghiệm cần đo cả lịch sử đã thu đủ và khoản nợ nằm sau bản ghi thứ 201; chưa có lý do thêm index hoặc balance materialized.


## Kết quả đối chiếu và regression

| Finding | Trạng thái ở baseline | Candidate và kiểm thử cô lập |
| --- | --- | --- |
| F1 Boarding | STILL_PRESENT. Ba ca cùng sao chép giá gốc, dẫn đến phí 270.000 ₫ và hoàn 30.000 ₫ trên khoản thu 300.000 ₫. | [Tính phí hủy](../../backend/src/services/booking-proposals/booking-cancellation.service.js) dùng giá buổi thương mại để phân bổ phí cho ca, giữ ngưỡng 24 giờ và điều kiện đã nhận. Fixture gốc còn phí 90.000 ₫ và hoàn 210.000 ₫. Có ca hủy một phần, dữ liệu cũ, phụ thu, làm tròn và khoản hoàn trước. |
| F2 Đơn nhận tại shop | STILL_PRESENT. Hủy sau khi đã ghi thu tại shop bỏ sót nghĩa vụ hoàn. | [Chuyển trạng thái đơn](../../backend/src/services/product-sales/product-order-transition.js) dùng khoản đã thu, giữ marker hiện hữu và cập nhật tồn trong transaction. Regression gồm tiền mặt, VietQR giả lập, đơn chưa thu, quyền, retry và lỗi giữa các bước ghi. |
| F3 Trùng lịch thú cưng | STILL_PRESENT. Reader ở hai domain chưa cùng kiểm lịch của một pet trong transaction. | [Reader dùng chung](../../backend/src/services/pet-schedule-occupancy.service.js) đọc `visits` và `groomingappointments` theo BSON ObjectId hoặc chuỗi, dùng khoảng nửa mở và giờ thực của từng pet. Các đường ghi dùng guard pet. Đã thử đặt hai thứ tự, checkout tại quầy, yêu cầu song song, hủy rồi đặt lại và duyệt đổi lịch. |
| F4 Hàng lỗi có giảm giá | STILL_PRESENT. Tính gross vượt cap net. Owner chốt hoàn theo phần thực thu và ghi bồi thường riêng. | [Quyết định khiếu nại](../../backend/src/services/product-sales/faulty-product-claim.service.js) dựa trên dòng hàng lúc mua, cộng phần giảm giá vào khoản bồi thường và áp cap cho phần hoàn. Có test đơn nhiều dòng, một phần số lượng, giá lẻ, cap, request lặp và dữ liệu cũ không đủ căn cứ. |
| F5 Lịch sử grooming | STILL_PRESENT. Hơn 200 lịch đã trả đủ vẫn có thể trả 503. | [Regression MongoDB](../../backend/tests/integration/grooming-payment-history.test.js) thử 201/1.000 lịch, khoản phụ thu còn thiếu, khách khác, trạng thái hủy và tiền string/Decimal128 sai kiểu. |

## Hợp đồng cho các thay đổi còn lại

- `bookings` sở hữu giá buổi thương mại và payment context. `visits` dùng `bookingId` để tham chiếu booking và `customerVisitId` để gom nhiều ca của một buổi. Checkout online/quầy ghi snapshot và phần net từng ca. Hủy booking đọc các giá đã lưu và dùng CAS luồng hiện tại để ghi chuyển trạng thái và khoản hoàn. Dữ liệu lịch sử không đủ để khôi phục cơ sở phí trả 409 trước khi ghi.
- `productorders` sở hữu số tiền đã thu, dòng hàng và nghĩa vụ hoàn do hủy đơn. `faultyproductclaims` tham chiếu đơn, khách và sản phẩm bằng ObjectId. Claim giữ giá/giảm giá theo dòng hàng và quyết định của Admin. Các writer cho claim và khiếu nại đơn dùng cùng version guard của đơn khi tính cap. Trường bồi thường thêm tùy chọn, không đòi ghi lại quyết định cũ. Xem [API bán hàng](../api/product-sales-v1.md).
- `pets` sở hữu định danh và guard cho cả hai đường giữ lịch. Trạng thái giải phóng slot lấy từ store nghiệp vụ. `visits` là raw store. `groomingappointments` có nhiều pet nhúng, mỗi pet có thời lượng hoặc khung phân công riêng. Index multikey mới dùng cho truy vấn theo pet và `endAt`, giữ `startAt` và trạng thái làm điều kiện kiểm tra tiếp. Index không áp uniqueness và giữ các index hiện hữu.

## Kết quả kiểm tra

- 14 integration suites, 636 kiểm thử đạt và 34 TODO trên replica set MongoDB 8.0.34. Lượt bổ sung bao phủ checkout, Staff grooming, finance writer, prepay/management và storage contract inspection. Backend unit đạt 3.173 kiểm thử trên toàn bộ 347 suite sau khi cập nhật mock cho truy vấn mới. Frontend đạt toàn bộ 2.458 kiểm thử trên 259 suite, lint và build đạt. Build vẫn cảnh báo bundle lớn.
- Browser thực Chromium qua Playwright 1.64.1, một tab cô lập, MongoDB 8.0.34 dùng một lần, tài khoản và OTP giả lập. Đã chạy source runtime của candidate và SPA build từ cùng worktree. Guest mở trang Admin bị chuyển sang đăng nhập. Không có provider thật.
- Trên localhost:4393, Customer ở 1280 × 850 dùng bàn phím mở hộp thoại hủy đơn nhận tại cửa hàng đã thu tiền, xác nhận và nhận trạng thái CANCELLED. Admin thấy DH-BROWSER-2 với khoản 100.000 ₫ cần hoàn trên trang Hoàn tiền. Duyệt hồ sơ hàng lỗi cho thấy 90.000 ₫ tiền hoàn và 10.000 ₫ bồi thường trong mục Đã xử lý. Customer hủy boarding cũ sau khi xác minh preview phí 90.000 ₫ và hoàn 210.000 ₫.
- Trên localhost:4395, Customer chọn ca grooming 09:00 hợp lệ cho thú cưng có lịch chăm sóc tại nhà cùng thời điểm. Yêu cầu đặt bị trả 409 VISIT_SCHEDULE_OVERLAP. Hai lượt kiểm tra công nợ ở 1280 × 850 và 390 × 844 đều hiện thông báo và khóa form khi thiếu tiền, rồi mở lại form khi 1.000 lịch đã trả đủ. Lượt 4395 dừng ở bước kiểm tra lại hàng đợi hoàn của Admin. Hàng đợi và duyệt bồi thường đã được xác minh trong lượt hoàn chỉnh ở 4393 với cùng mã runtime và bản build SPA.
- Reviewer kỹ thuật độc lập đọc diff, chạy architecture checker và 12 test chọn lọc qua năm integration suite, tất cả đạt. Reviewer đề nghị dùng trạng thái chuẩn trong fixture F5. Đã đổi fixture và benchmark sang HANDED_BACK_PAID và CHECKED_IN nếu còn thiếu, chạy lại test F5 và benchmark thành công. Đây là kết quả review kỹ thuật local, chưa có approval GitHub.

## Benchmark và provision

- [Grooming debt benchmark](../../backend/scripts/database/benchmark-grooming-payment-history.js) chạy 100 mẫu mỗi trường hợp, concurrency 1, trên 1.000 lịch của khách và 10.000 lịch của khách khác. Khi đã trả đủ, baseline trả 503, quét 201 document và p95 3,21 ms. Candidate trả trạng thái đúng, quét 1.000 document và p95 5,69 ms. Khi có một khoản thiếu cũ, candidate trả đúng và explain đọc 1 document, p95 2,11 ms. Đây là sửa tính đúng với chi phí đọc thêm khi lịch sử dài; không có cơ sở nói giảm latency production.
- [Pet overlap benchmark](../../backend/scripts/database/benchmark-pet-overlap.js) giữ cùng query và 24.000 visit / 2.000 pet để đo riêng tác động index. Truy vấn pet không có lịch giảm từ 11.200 document / 11.202 key xuống 0 document / 1 key và p95 từ 61,56 xuống 1,09 ms. Index mới ghi nhận 471.040 byte; p95 của 10 lượt insert batch 100 tăng từ 7,18 lên 9,91 ms. Các index cũ cũng thay đổi kích thước do hoạt động test, nên không gán toàn bộ tăng tổng indexBytes cho index mới.
- Trên release đã duyệt, thao tác index dùng entry point provision hiện có trong [deployment README](../../backend/scripts/deployment/README.md) với đúng cấu hình và backup/restore đã xác minh. Đọc lại metadata để xác nhận tên, thứ tự key và nonunique. Không cần backfill cho field claim tùy chọn hoặc chỉnh lịch sử booking. Nếu quay lại code trước, giữ index bổ sung và các khoản đã duyệt, tránh làm mất khoản bồi thường đã ghi. Đã diễn tập phục hồi lượng nhỏ trên hai database tổng hợp trong replica set dùng một lần. Bản sao BSON của visits, productorders và faultyproductclaims giữ nguyên hash sau hai lần provision. Khoản bồi thường riêng và tra cứu lịch với pet ID kiểu chuỗi vẫn đúng sau khi bỏ index trên bản sao. Reviewer kỹ thuật độc lập chạy lại và xác minh các phép đối chiếu đạt. Chưa diễn tập từ backup production hoặc xác minh quy trình backup mã hóa.

## Trạng thái chấm và bàn giao

R2a và R2b có evidence từ regression và test cạnh tranh. R3a có so sánh cùng môi trường cho hai query. R3b chỉ có workload tuần tự và batch tổng hợp. R4a có bằng chứng trình duyệt cho F1–F5. R4b có diễn tập phục hồi BSON giới hạn trên fixture và reviewer kỹ thuật độc lập đã chạy lại. Xác nhận nghiệm thu tổng thể theo quy trình repository còn mở. D1a còn thiếu kiểm kê toàn bộ collection ở develop mới bằng source; CSV 120 dòng thuộc audit main. Diff main → develop thêm productratings theo cổng PRODUCT_SALES_ENABLED, với unique theo orderId/productId, và mở rộng grooming schema. Phạm vi này chưa dùng để suy ra số collection production. Không xác nhận điểm thiết kế hay tổng 95/100 trước khi hoàn tất các gate này.

Candidate digest (SHA-256 của BASE_SHA và manifest hash từng file đổi, trừ báo cáo này): 9364c9743b6647456d2ef1b3b855679b4d49e0de13ba9b163c492a6cb2da8521.

### Điểm bằng chứng tạm tính của tác giả

| Nhóm | PASS | Chưa có đủ bằng chứng theo rubric | Điểm tạm tính |
| --- | --- | --- | ---: |
| Thiết kế và mã nguồn | D1c, D2a–D2c, D3a–D3c, D4a | D1a–D1b UNKNOWN — inventory develop và hợp đồng đầy đủ từng aggregate. D4b UNKNOWN — chưa xác nhận readiness đầy đủ. | 45/60 |
| Thực nghiệm cô lập | R1a, R2a–R2c, R3a, R4a–R4b | R1b UNKNOWN — chưa có đủ postcheck cho toàn phạm vi. R3b UNKNOWN — kết quả đo tập trung hai query, workload tuần tự. | 30/40 |

Tổng điểm bằng chứng tạm tính 75/100. Số này chưa phải điểm nghiệm thu độc lập. Dữ liệu, readiness và SLA production chưa đánh giá.
