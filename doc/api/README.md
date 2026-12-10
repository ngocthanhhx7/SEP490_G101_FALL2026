# API contracts — Paw World Care

Thư mục chứa hợp đồng REST, DTO/events, quyền và lỗi để review trước triển khai. Tài liệu đề xuất không chứng minh endpoint/provider đang chạy; P01 quản lý chuẩn schema/DTO, P34 quản lý route wiring.

- [P51 financial API/events và acceptance v1.0](p51-financial-api-v1.md): thiết kế cho cancellation, reschedule, payment, refund và weekly settlement; quyết định còn mở được gate rõ.
- [P01 domain DTO/REST/permissions v1](p01-api-permission-contract-v1.md), [entity/state registry](p01-contract-registry-v1.json) và [common JSON Schema](p01-common.schema.json): baseline wire và quyền; chưa có endpoint/runtime, schema không thay domain validation.
- [P42 directed booking proposal](p42-directed-booking-proposal.md): Customer confirmation boundary, slot/version/idempotency contract and integration gates.
- P37-B ghi [SDS/API và sơ đồ đồng bộ](../architecture/p37-sds-api-diagram-synchronization-v1.md), bao gồm phân biệt module đã mount với module export chờ P34.

- [AI v1: báo giá, shortlist sitter và hướng dẫn test](ai-pricing-matching-v1.md).
- [Employee scheduling, checkout and dispatch](employee-scheduling-checkout.md).
- [Google Maps / Goong setup](../deployment/google-goong-maps.md).
- [Product sales API v1: catalog, cart and Customer product orders](product-sales-v1.md).
- [Service photos DB storage & media API](service-photos.md).

## Hồ sơ cá nhân và lịch hẹn

- Customer giữ `GET/PATCH /api/v1/me/profile`. Pet Sitter chỉ dùng `GET/PATCH /api/v1/me/sitter-personal-profile` của chính mình. Admin dùng riêng `GET/PATCH /api/v1/me/admin-personal-profile`. Staff dùng `/api/v1/me/staff-personal-profile`, Sale Staff dùng `/api/v1/me/sale-staff-personal-profile`. Các API đều lấy ID từ phiên hiện tại và yêu cầu đúng vai trò. Thông tin này thuộc `users`, độc lập với hồ sơ nhân sự và hồ sơ giới thiệu.
- Riêng phản hồi của `GET/PATCH /api/v1/me/profile` (vai trò `CUSTOMER`) trả thêm trường chỉ đọc `tier` (UC-11, GBR-42): gồm `code` (`MEMBER` | `SILVER` | `GOLD`, mặc định `MEMBER` khi chưa có bản ghi trong `customer_tiers`), `discountBps` theo chính sách hiện hành, `policyVersion`, `discountBlocked` (đúng khi khách chỉ được trả trước theo GBR-36 hoặc có lịch grooming chưa thanh toán đủ theo GBR-11; vẫn giữ nguyên `code` và `discountBps`) và mảng `tiers` gồm ba hạng kèm ngưỡng 12 tháng (`minSpendVnd`) và `discountBps` đọc từ chính sách `customer_tier_policies` đã phê duyệt. Khi chưa có chính sách đã phê duyệt (vắng hoặc `DRAFT`), `tier` trả `null`. Các route `*-personal-profile` của vai trò khác không trả trường `tier`.
- Hồ sơ trả `familyAndMiddleName`, `givenName`, `birthDate` và `gender` dưới dạng nullable. Ngày sinh là ngày lịch `YYYY-MM-DD`. Giới tính có thể là `MALE`, `FEMALE`, `OTHER`, `UNDISCLOSED` hoặc `null`.
- PATCH dùng CSRF và `expectedVersion`. Cập nhật tên theo cấu trúc gửi cả hai phần và đặt lại `displayName` từ dữ liệu đã xác nhận. Client cũ vẫn có thể gửi `displayName`. Trường tùy chọn bị bỏ qua sẽ giữ nguyên, gửi `null` xóa ngày sinh hoặc giới tính. Dữ liệu cũ không có các trường này vẫn hiển thị tên gốc.
- `GET /api/v1/bookings` báo nguồn thời gian đầu tiên trong `firstVisitSource`. `CURRENT` là giờ từ ca hiện hành và `ORIGINAL` là giờ gốc khi thiếu dữ liệu ca hiện hành.
- `GET /api/v1/staff/bookings?limit=20&search=...&from=YYYY-MM-DD&to=YYYY-MM-DD&state=...&cursor=...` (UC-32, vai trò `STAFF`/`ADMIN`, `Cache-Control: private, no-store`): trả danh sách toàn bộ lịch đặt mới nhất trước (`_id: -1`, bỏ qua bản ghi `counterProfileHidden`), phân trang bằng cursor có ký theo bộ lọc và phiên. Hỗ trợ tìm theo tên khách, số điện thoại khách (qua `CustomerPhoneDirectory` nếu bật khóa liên hệ), mã lịch đặt (`bookingCode`/`code`/hậu tố ID), lọc khoảng ngày chăm sóc theo giờ Việt Nam (`from`..`to` bao gồm ngày `to`) và trạng thái lịch đặt; trả kèm `paymentDeadlineAt` cho đơn chờ thanh toán và `closeReason` cho đơn đóng/hủy/quá hạn. Không trả số điện thoại thô của khách trong danh sách.
- UC-28 unified service orders: `GET /api/v1/bookings?limit=20&group=all|upcoming|payment|ongoing|history&from=YYYY-MM-DD&to=YYYY-MM-DD&cursor=...` luôn lấy Customer từ session. Không gửi `group=all` khi không lọc; `from/to` lọc các ngày `startAt` trong snapshot lúc đặt đơn theo giờ Việt Nam, với giới hạn bao gồm cả ngày `to`. Cursor bị scope theo nhóm và ngày lọc, không dùng lại khi chuyển bộ lọc. Thêm trường read-only `paymentMode`, `paymentState`, `paymentDeadlineAt` cho từng đơn; `petNames` ưu tiên snapshot `pets` và fallback snapshot `care.pets` ở lịch cũ. Không trả dữ liệu thú y riêng tư hoặc sửa quyền sở hữu.
- UI desktop/mobile dùng cùng route `/account/bookings` và cùng `POST /api/v1/checkout/bookings/:id/payment-link` cho đơn trả trước còn hạn, chưa thanh toán và `AWAITING_PAYMENT`. Backend là nguồn quyết định cuối; callback từ payOS không chứng minh đã thanh toán khi webhook chưa xác minh. Không dùng link payment cho POSTPAY hoặc PAYMENT_EXPIRED; nhóm `payment` không thay thế API hóa đơn trả sau.

## Đọc chính sách

- UC-08: `GET /api/v1/services?workflowFor=<serviceId>` thêm `pricingDetails` chỉ cho dịch vụ đang được xem, gồm `approvedPricing` (rules, groupStrategy, maxSurchargeBps, comboPerVisitBps, comboMaxBps, groomingSizes), `tierRates`, `pickupFees`, `pickupConfigured` và `facilityAddress`. Không trả metadata phê duyệt hoặc thông tin khách hàng; cấu hình chưa duyệt hoặc không khả dụng trả null. Giá cuối cùng do luồng booking xác định. API danh sách không có tham số giữ nguyên DTO.
- `GET /api/v1/public/purchase-policy` (UC-09, public, read-only, no-store) trả `deliveryFeeVnd`, `paymentDeadlineHours`, `pickupDeadlineHours`, `refusalLimit`, `faultyProductReportDays`, `ratingWindowDays` từ các nguồn nghiệp vụ hiện hành. Không trả thông tin người cấu hình, lịch sử hoặc bản nháp; không thay đổi giá hay điều kiện đặt hàng.

- `GET /api/v1/public/public-policies` trả các phiên bản hiện hành có đủ dấu vết phê duyệt. Danh sách rỗng trả 200. Khi kho chính sách không khả dụng vì thiếu kết nối cấu hình, API trả 503.
- `GET /api/v1/public/public-policies/:slug/:version` trả bản đã đến ngày hiệu lực và có dấu vết phê duyệt, kể cả bản đã lưu trữ. `archived` và `currentVersionId` mô tả quan hệ với bản hiện hành. Phiên bản nháp, chưa đến ngày hiệu lực hoặc không tồn tại trả 404 `POLICY_VERSION_NOT_FOUND`.
- `GET /api/v1/checkout/bookings/:bookingId` giữ kiểm tra quyền chủ lịch. `details.servicePolicies` chứa phiên bản, tiêu đề, nội dung và số buổi theo bản chụp lúc chấp thuận. Lịch cũ thiếu bản chụp trả mảng rỗng.
