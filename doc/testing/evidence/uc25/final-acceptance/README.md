# UC25 — nghiệm thu browser và hậu thanh toán

- Ngày 05/12/2026 (giờ Việt Nam).
- SHA được kiểm tra: `d40088ddeee8a44388305f465d3d4ed83a03176a`. Bản build index-Cw_yjORo.css / index-BwY_-1D8.js, cùng source UI của bộ dropdown-affordance-review.
- Customer đăng nhập thủ công, Chromium desktop 1440px và mobile giả lập 390px. Backend thật, MongoMemoryReplSet cô lập, dữ liệu tổng hợp. Không sử dụng VPS hay thực hiện giao dịch tài chính thật.
- Browser runner dùng thao tác DOM mô phỏng. Adapter thanh toán fixture gọi service tạo intent, xử lý webhook tổng hợp và JOB-02, không gọi payOS thật, không chứng minh tích hợp chữ ký/checkout live. Ảnh là UI thực tế sau khi đọc lại trạng thái backend.

| Kịch bản | Desktop | Mobile |
| --- | --- | --- |
| Hai buổi HOME, chặn dưới 2 giờ và trùng giờ; báo giá, ghi chú | [Giá](desktop-01-price.png) | [Giá](mobile-01-price.png) |
| Paw World sắp xếp | [Sitter](desktop-02-sitter.png) | [Sitter](mobile-02-sitter.png) |
| UC40 thiếu xác nhận bị chặn; xác nhận hướng dẫn và trách nhiệm | [Xác nhận](desktop-03-confirm.png) | [Xác nhận](mobile-03-confirm.png) |
| Lưu booking PREPAY, chưa offer | [Chờ thanh toán](desktop-04-payment.png) | [Chờ thanh toán](mobile-04-payment.png) |
| SYSTEM sau thanh toán giả lập | [Đã xác nhận](desktop-system-paid.png) | [Đã xác nhận](mobile-system-paid.png) |
| MSG162, chưa đồng ý thì chưa lưu | [Modal](desktop-directed-consent.png) | [Modal](mobile-directed-consent.png) |
| MSG162, đồng ý và chờ thanh toán | [Chờ thanh toán](desktop-directed-unpaid.png) | [Chờ thanh toán](mobile-directed-unpaid.png) |
| MSG162 sau thanh toán giả lập | [Đã xác nhận](desktop-directed-paid.png) | [Đã xác nhận](mobile-directed-paid.png) |

## Đọc lại dữ liệu
- [normal-results.json](normal-results.json): hai booking độc lập, mỗi booking hai ca HOME; 235.200đ, PREPAY/AWAITING_PAYMENT/UNPAID, 0 offer. Đã kiểm tra thiếu thời gian báo trước, trùng buổi và thiếu consent UC40.
- [payment-results.json](payment-results.json): bốn lượt thanh toán fixture trả PAYMENT_VERIFIED; backend chuyển DISPATCH_PENDING/PAID, số tiền không đổi, UI hiện Đã xác nhận. Hai booking SYSTEM sử dụng fixture chỉ có một sitter thiếu capability; do đó các ca vào NEEDS_STAFF (không phải nghiệm thu browser gửi offer thành công). Hai booking DIRECT 118.800đ/đơn có consent và SERVICE_CAPABILITY_REQUIRED; trước thanh toán queue trống, sau thanh toán NEEDS_STAFF, 0 offer. Runner hoàn thành exit 0. Đây là bổ sung thực tế cho giới hạn hậu thanh toán của bộ layout-review cũ.

## Hồi quy và phạm vi nghiệm thu
- Frontend toàn bộ: 264 suites / 2.520 test đạt, exit 0; còn cảnh báo React act ở một số test. Backend: 13 suites / 325 test đạt, exit 0 (booking-checkout, employee-scheduling, directed-sitter-directory, booking-notification-jobs, pickup-fee-settings, visit-pickup, customer-tier, booking-checkout-input, booking-payment-expiry-worker, payos-payment-webhook.service, payos.provider, public-service-pricing, report5-functions/validate-pricing-policy).
- Lint hai package, architecture và build frontend đã đạt ở source UI ac18783b; d40088dd chỉ thêm evidence. Vite có cảnh báo bundle lớn.
- Đối chiếu R3 trang 136–137, 245–247 và R4 mục 7.2: quy tắc một pet, lead time, span, tối đa 60 buổi, trùng lịch, consent, chính sách, pricing, prior sitter, JOB-02/JOB-03 được kiểm tra bằng các test liên quan. JOB-03 hết hạn, callback muộn, provider lỗi/không chắc chắn và gửi offer cho sitter đủ điều kiện được kiểm tra tự động ở backend, không phải E2E provider live.
- FACILITY/pickup, MSG153 và MSG162 đổi ngày đã có ảnh và JSON browser ở [layout-review](../layout-review/README.md) trên source 103759ff. Giữ đúng phiên bản evidence; không ghi các ảnh cũ là kết quả chạy lại trên d40088dd. UI dropdown và select được nghiệm thu 1440/390/320 ở [dropdown-affordance-review](../dropdown-affordance-review/README.md). Không tuyên bố tất cả nhánh ngoại lệ đã được thao tác trên browser bản cuối.
- Không thay đổi code nghiệp vụ, DB VPS, chính sách, enum hoặc provider production.
