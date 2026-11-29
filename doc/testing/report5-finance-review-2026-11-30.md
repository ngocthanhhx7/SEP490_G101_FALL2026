# Report 5: hồi quy hai lỗi tài chính của PR #574

Ngày kiểm tra: 30/11/2026. Phạm vi: sửa hai yêu cầu review trên nhánh
`feature/report5-defect-fixes`, tiếp nối baseline `2188e889`.

## Căn cứ và thay đổi

- Mọi quyết định REFUND báo hàng lỗi phải nằm trong tiền đã thu của đơn sau
  giảm giá, trừ khoản hoàn đánh dấu trên đơn, khoản hoàn báo hàng lỗi đã duyệt
  và quyết định tiền của complaint. Đơn COD được JOB-04 đánh dấu DELIVERED
  nhưng `paid=false` có basis bằng 0. Bỏ điều kiện `complaintVnd > 0`; giữ
  order guard và cap trong cùng transaction. Khi từ chối, rollback cả guard,
  claim, version và thông báo.
- Theo [quyết định tài chính đã lưu](../requirements/p51-financial-contract-v1.md),
  callback nhận tại hoặc sau deadline phải vào đối soát. Thời gian giao dịch
  do provider ký không thay thế quy tắc này. Service và MongoDB repository
  cùng kiểm tra `receivedAt`; sửa kỳ vọng PWC-UT-002 theo quyết định đã có.

## Bằng chứng tái hiện và hồi quy

Trước khi sửa source, chạy 11 ca trọng tâm: 7 thất bại, 4 đạt. Trong đó:

- HTTP duyệt hoàn COD chưa thu, đơn có giảm giá, đơn đã hoàn qua faulty claim
  hoặc đơn đã đánh dấu hoàn đều nhận 200 thay vì 422 khi chưa có complaint.
- Callback muộn có `transactionDateTime` trước hạn vẫn trả PAYMENT_VERIFIED;
  gọi trực tiếp repository với MARK_PAID cũng trả APPLIED.

Sau sửa, cùng 11 ca đạt. Bộ chạy mở rộng sau đó có thêm biên deadline
trước/đúng/sau 1 ms và hai quyết định hoàn đồng thời, bao gồm:

- Cap bằng đúng tiền còn lại được duyệt; vượt cap trả REFUND_CAP_EXCEEDED.
- Đối chiếu toàn bộ claim/order và số thông báo trước/sau yêu cầu bị từ chối.
- Cộng khoản hoàn từ cả ba luồng; hai yêu cầu hoàn đồng thời chỉ một được duyệt.
- JOB-03 chưa chạy: chỉ lưu một receipt đối soát, intent/visits không đổi;
  worker chạy sau đó không giải phóng lịch khi còn receipt chưa đối soát.
- JOB-03 đã chạy: booking vẫn PAYMENT_EXPIRED, intent/visits không đổi;
  booking thay thế đặt được cùng lịch và không bị callback cũ ảnh hưởng.
- Replay callback không tạo thêm receipt; không sinh PaymentVerified hay dispatch.
- Repository độc lập từ chối quyết định MARK_PAID đến muộn.

## Kiểm tra đã chạy

Backend dùng Jest ESM và MongoDB replica set riêng do mongodb-memory-server
khởi tạo; không dùng DB demo. Provider/media dùng fixture tổng hợp.

Lệnh từ repository root:

```powershell
$testFiles = @(
  'backend/tests/integration/faulty-product-claims.test.js'
  'backend/tests/integration/booking-checkout.test.js'
  'backend/tests/integration/product-order-management.test.js'
  'backend/tests/integration/product-order-prepay.test.js'
  'backend/tests/integration/product-order-customer-cancel.test.js'
  'backend/tests/integration/fe16-payment-processing.test.js'
  'backend/tests/integration/fe18-ratings-complaints.test.js'
  'backend/tests/integration/st-cas-07-complaints.test.js'
  'backend/tests/unit/payos-payment-webhook.service.test.js'
  'backend/tests/unit/booking-payment-expiry-worker.test.js'
  'backend/tests/unit/complaint.service.test.js'
  'backend/tests/unit/report5-functions/payment-handle-webhook.test.js'
  'backend/tests/unit/report5-functions/booking-cancellation-paid-basis.test.js'
  'backend/tests/unit/r51-complete/product-order-expiry-cod.test.js'
)
node --experimental-vm-modules backend/node_modules/jest/bin/jest.js --config backend/jest.config.js --runInBand --runTestsByPath @testFiles
```

Kết quả: **14 suite đạt, 237 test Passed, 48 TODO có sẵn**, không có test Failed.
Các TODO không được tính là đã kiểm thử.

Frontend chạy `npm test -- --runTestsByPath` với booking-checkout,
checkout-public-confirmation, FaultyProductClaimsFlow, ProductOrderPayment,
ProductOrderManagement, ComplaintManagementPage và MyProductOrdersCancel:
**7 suite, 83 test đạt**.

`npm run check:architecture` ở backend, `npm run lint` ở cả hai package,
`npm run build` ở frontend và `git diff --check` đều đạt. Vite vẫn cảnh báo
chunk lớn hơn 500 kB. Log/JSON cục bộ ở `tmp/report5-finance-review/` được ignore.

Đây là bằng chứng của tác giả trên source sửa lỗi, không phải approval độc lập.
Chưa chạy thanh toán payOS thật hoặc kiểm thử trình duyệt với provider thật.
Không thay đổi schema, cấu hình môi trường, danh mục chính sách hay DB demo.
Reviewer cần kiểm tra head cuối và Leader thực hiện merge theo quy trình.

## Sửa bổ sung khi review cuối

Đăng ký PHONE chỉ bắt đầu khi SMS_ENABLED=true; khi SMS chưa bật, API trả SMS_UNAVAILABLE trước OTP và giao diện giữ thông tin nhập, hướng dẫn dùng email. Giữ khả năng xác minh challenge đã cấp và luồng đăng nhập hiện hành.

Giữ biên GBR-09 của develop: chênh lệch tối đa 30 ngày lịch Việt Nam, 01/12 đến 31/12 hợp lệ, đến 01/01 bị từ chối. Backend và frontend dùng cùng biên; giờ kết thúc độc quyền lúc nửa đêm không chiếm ngày sau. Không tự thay chính sách ngày cuối trong PR sửa defect này.
