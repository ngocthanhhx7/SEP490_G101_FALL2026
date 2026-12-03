# Kiểm kê và hợp đồng lưu trữ Phase 2

Mốc source của liên kết là `09e82cf1ce890df6ad4d8d8d7a53acbd70af0fcf`. Phép đo metadata chạy trên candidate Phase 2 còn local, gồm điều chỉnh hợp đồng storage tier theo cổng job; JSON ghi hash cây backend/src thực tế `fed7cdc7454d3132d6551134819b6ad56f3a4793112baf1ee78d8c6d65d0dae6`. Báo cáo cũ lấy `51ac5dada08cdc509b333a60e110c5255b1e0679` làm mốc kiểm toán. Nhánh develop tại lúc đối chiếu là `66e811c40ff2e20c6da67f3465b53a7e2fd33223`. Kết quả trên MongoDB 8.0.34, Mongoose 9.11.4, replica set một node dùng một lần. Không kết nối database đang vận hành.

[Collection Inventory CSV](phase-2-collection-contracts.csv) có 121 tên vật lý từ tập kiểm kê audit đối chiếu với khai báo/gate hiện hành. `productratings` là phần thêm duy nhất so với 120 dòng audit và xuất hiện trước Phase 2. Mỗi dòng có tên physical/model, factory, gate, cột đăng ký/manifest/materialize, BSON type nhận diện từ model, khóa/index quan sát được, nguồn và phạm vi kiểm chứng. Cột `reader_candidates` và `writer_candidates` dẫn đến những chỗ mã nguồn gọi phương thức query/write qua tên vật lý, tên model hoặc alias cục bộ nhận diện được, có giới hạn tám tệp mỗi cột. Chúng hỗ trợ truy vết chứ chưa chứng minh mọi alias hay quyền ghi. `relationship_candidates` liệt kê trường định danh; MongoDB không cưỡng chế foreign key. Các link schema/runtime được ghim SHA, giữ vị trí gần nhất từ so sánh hai cây mã nguồn. Xem ma trận dưới đây cho quyền quyết định, vòng đời và mối quan hệ.

## Mức bằng chứng và profile

| Fixture | Comp. | Catalog | Model đăng ký | Manifest lúc composition | Collection đã provision |
| --- | --- | --- | ---: | ---: | ---: |
| employee-minimal | EMPLOYEE | legacy | 6 | 6 | 6 |
| employee-legacy | EMPLOYEE | legacy | 80 | 91 | 91 |
| employee-target | EMPLOYEE | target | 81 | 90 | 90 |
| legacy-partner-target | LEGACY_PARTNER | target | 100 | 109 | 109 |
| employee-target-media | EMPLOYEE | target | 83 | 92 | 92 |

- **DECLARED** gồm model/discriminator, native contract, hoặc tham chiếu có chủ đích trong source (kể cả tooling và guard cũ). Nhà cung cấp/gates có thể giữ collection nằm ngoài runtime.
- **COMPOSED** gồm model thực sự được đăng ký khi chạy `createApp` hoặc native store có trong manifest profile. Số model lớn hơn số collection khi discriminator dùng chung collection. Worker và writer lazy dùng cột gate và path; phép đo không gọi handler.
- **MATERIALIZED_IN_TEST** gồm 111 collection khác nhau có metadata thực sau provision trên năm fixture. Năm profile độc lập, không cộng các hàng để ra tổng. 10 tên chưa hiện diện gồm `account_contact_audit_events` (writer lazy), `serviceworkflowversions` (native writer, tooling provision riêng), `groomingcommands` và `groomingslots` (guard legacy), bốn audit/presentation store cũ, và hai marker tooling.
- Fixture tối thiểu giữ auth ở mặc định false và không bật commerce/finance. Bốn fixture còn lại bật cổng nghiệp vụ trong runner, gồm finance/scheduling/grooming, checkout/quầy, commerce, AI và tier job. Profile media dùng cấu hình placeholder và port chặn I/O. Không khởi chạy HTTP, worker hoặc provider; không đo acceptance bên thứ ba.
- Kiểm tra metadata đều `READY` theo manifest hiện có, không có critical hay warning theo manifest. Mỗi fixture tính cả index đối soát thực. Bốn store tier xuất hiện trong manifest khi bật job, đồng nhất với provision. Các validator không khai báo được trả về unasserted.
- Với profile đầy đủ, deploy provision ban đầu dừng ở `BOOKING_READ_STORAGE_NOT_READY`. Runner dùng chính [preflight/digest booking owner](../../backend/src/services/booking-read-storage.service.js), provision index đã có hợp đồng và chạy lại. Đây là trình tự hai bước hiện hành, không thêm index trong runtime và không thay đổi assertion.

Chạy lại từ `backend/` với Node đã pin và dependency cài sẵn.

```bash
node scripts/database/inventory-storage-profiles.js > phase-2-storage-metadata.json
```

Runner tự tạo replica set cục bộ và không nhận URI/flags. JSON ghi metadata, flags, model fields, index keys/options và kết quả kiểm tra; lưu output ngoài cây Git. [Inventory runner](../../backend/scripts/database/inventory-storage-profiles.js) dùng [composition](../../backend/src/app.js), [provision](../../backend/src/services/deployment-storage.service.js), [manifest](../../backend/src/services/storage-contract-inspection.service.js) và [runtime worker wiring](../../backend/src/runtime.js).

## Ownership và quan hệ

| Miền | Nguồn ghi chuẩn và khóa | Quan hệ / snapshots / vòng đời | Đường đọc và quyết định |
| --- | --- | --- | --- |
| Identity / Contacts | Auth, OTP và quản trị user. `users._id` làm danh tính; `contacts` có unique theo phạm vi định danh đã chuẩn hóa; audit event dùng eventId. | User 1:N contact/session. Link/replace và audit có transaction; OTP/session hết hạn theo TTL. Role là invariant user, audit ghi thay đổi. | Session/auth và owner-directory đọc tài khoản; giữ contact đã mã hóa trong store riêng để bảo toàn quyền đọc. [Identity](../../backend/src/models/identity.model.js), [audit](../../backend/src/services/contact-change-audit.service.js) |
| Pet / địa chỉ / tham chiếu | Pet Care quản lý `pets` và `customeraddresses` theo owner; command replay ngăn ghi lặp. Catalog tham chiếu riêng, target một collection dùng discriminator và cần gate cutover. | User 1:N pet/địa chỉ. Booking/visit ghi snapshot tại lúc đặt để giữ lịch sử dù master archive/chỉnh sửa. String/ObjectId cũ cần tương thích trong query. | Checkout, matching và detail tra master/address theo quyền; snapshot lịch sử phục vụ booking. [Pet Care model](../../backend/src/models/pet-care.model.js), [catalog gate](../../backend/src/models/reference-catalog-source.js) |
| Danh mục / pricing / workflows | Catalog quản lý `services` và version có khóa scoped theo service/effective date; PricingPolicy và SystemSettingVersion phục vụ quyết định theo phiên bản. Workflow publish ghi lịch sử revision riêng. | Dữ liệu presentation nhúng trong service; audit/presentation store cũ chỉ phục vụ công cụ. Workflow định nghĩa version tách khỏi kết quả thực hiện. | Catalog public và checkout dùng version hợp lệ; workflow service kiểm đủ index/collections trước publish. [Catalog runtime](../../backend/src/routes/service-catalog-runtime.js), [workflow](../../backend/src/services/care/service-workflow.service.js) |
| Booking / visits / thay đổi | Checkout ghi booking aggregate và ca, visit có khóa booking/source; các flow hủy/đổi lịch sở hữu trạng thái có guard. | Booking 1:N visit, một customer visit có nhiều ca vận hành. `visitIds` phục vụ lookup, `visits.bookingId` là quan hệ ngược, cần audit hai chiều. Giá là snapshot; care instructions có version và được chỉnh theo quy trình. | Customer list có cursor theo owner, nhân viên đọc visit theo khung giờ, checkout/đổi lịch kiểm overlap trong transaction. [Checkout](../../backend/src/services/booking-proposals/booking-checkout.service.js), [đổi lịch](../../backend/src/services/booking-change/booking-change.service.js) |
| Scheduling / Grooming | Scheduling command/event có guards theo tài nguyên, các offer thuộc visit. Grooming ghi appointment nhúng danh sách pet và trạng thái giao nhận; code/command key độc lập. | Employee 1:N availability/revision/offers; pet có thể xuất hiện nhiều appointment khác giờ. Overlap appointment/visits kiểm trước ghi; pending state giải phóng chỗ theo nghiệp vụ. | Các reader lịch theo khoảng ngày và state, kiểm công nợ grooming theo tiền đã ghi và state. Guard cũ `groomingcommands`/`groomingslots` không được mở lại. [Scheduling](../../backend/src/services/employee-scheduling/scheduling-storage.service.js), [grooming](../../backend/src/models/grooming-appointment.model.js) |
| Tài chính / thanh toán / refund | Finance sources ghi intent, receipt, case, refund, event và command. Conserved allocation, số tiền VND nguyên, đúng nguồn và idempotency key. | Một nguồn có thể nhiều quyết định có kiểm cap, nhưng receipt verified cho một nghiệp vụ cần unique theo hợp đồng. `RECORDED` mô tả nghĩa vụ. Refund/compensation được ghi riêng khi policy áp dụng. | Reconciliation/collection kiểm ref và trạng thái; routine UI không tính lại số tiền có thẩm quyền. [Finance provision](../../backend/src/services/settlements/source-provisioning.js), [native validation](../../backend/src/models/raw-operational.storage.js) |
| Employment / payroll / legacy partner | Employment contracts và payroll ghi nguồn, claim, credit, period statement, adjustment và command/event. Legacy Partner có store riêng với guard profile. | 1:N contract versions/employee; source claim ngăn cùng source vào payroll hai lần. Snapshot/period giữ căn cứ lịch sử. Legacy payout không đồng sở hữu employee payroll. | Admin/payroll tra kỳ, nguồn và người làm. EMPLOYEE không đăng ký earning/settlement legacy, trong khi profile LEGACY_PARTNER có thêm 19 collection trong phép thử. [Payroll model](../../backend/src/models/payroll.model.js), [profile](../../backend/src/config/storage-profile.js) |
| Commerce / stock | Product và supplier là master; ghi tồn qua nghiệp vụ stock, goods receipt và order. ProductOrder giữ line snapshot, cash/receipt states. | Customer 1:N order, order nhúng các line (có giá chiết khấu lúc mua). Faulty claim tham chiếu dòng hàng và giữ quyết định kế toán; ProductRating unique trên orderId/productId. | Search/read summary, cart, checkout và review; race stock phải dùng state/version và kiểm lại tồn. [Product model](../../backend/src/models/product.model.js), [đơn hàng](../../backend/src/services/product-sales/product-order.service.js) |
| Review / Notification / Media | Customer review/command, notification/event dedupe, media/document/quota là những aggregate khác chủ ghi. | Review tham chiếu hoạt động/đối tượng. Notification là triển khai communication theo policy. Media metadata theo owner, liên kết visit trong `caremediabindings`. | Owner-scoped feed, review scores, private media routing theo role/gate; link dùng hợp đồng session và bucket riêng. [Review model](../../backend/src/models/customer-review.model.js), [media binding](../../backend/src/models/finance-source.model.js) |
| AI, Tier / background | AI matching chỉ sở hữu policy xếp hạng, feature profiles, routing cache và kết quả được phép. Tier dùng policy version, run lease/fence và result staging. | Routing matrix/bản gợi ý có TTL theo hợp đồng; ranking không can thiệp vào pricing. Tier là projection, có căn cứ lần chạy và policy đã duyệt. | Matching lấy profile/calendars; checkout và hồ sơ đọc tier projection. Tier job đọc source và ghi bounded range, tránh đồng sở hữu order. [Matching](../../backend/src/models/sitter-matching.model.js), [tier repository](../../backend/src/services/mongo-customer-tier.repository.js) |
| Tooling / bootstrap | Marker catalog và demo chỉ writer provisioning, không phải thực thể nghiệp vụ. | Store legacy/guard được giữ theo recovery plan. | Xóa/merge cần evidence cắt reader/writer và retention theo từng store. [Deployment storage](../../backend/src/services/deployment-storage.service.js) |

```mermaid
flowchart LR
  Identity[Users and contacts] --> Pet[Pets and addresses]
  Identity --> Catalog[Catalog versions]
  Pet --> Booking[Bookings]
  Catalog --> Booking
  Booking --> Visit[Operational visits]
  Booking --> Finance[Payment intents, receipts and refunds]
  Visit --> Work[Assignment and employee schedules]
  Pet --> Groom[Grooming appointments]
  Work --> Groom
  Visit -. occupancy guard .-> Groom
  Visit --> Payroll[Payroll sources and statements]
  Visit --> Review[Reviews and media bindings]
  Identity --> Order[Product orders]
  Stock[Products, receipts and stock adjustments] --> Order
  Order --> Claims[Faulty claims and product ratings]
  Order --> Tier[Tier projection]
  Booking --> Tier
  Work --> Matching[Matching and routing cache]
  Booking --> Notification[Notifications and delivery]
  Payroll -. COMPENSATION_PROFILE .-> Legacy[Legacy partner stores]
```

## Quyết định thiết kế

- **Giữ nhúng order lines và checkout snapshots.** Quan hệ quan sát được là Order → phiên bản giá tại lúc mua và (Order, line) → số lượng, giá bán, khoản giảm được phân bổ. Đưa giá tại thời điểm mua về master sẽ biến cập nhật catalog thành thay đổi lịch sử. Hợp đồng writer authoritative cần guard và kiểm trước/sau; việc triển khai dùng các aggregate hiện có. [Order model](../../backend/src/models/product.model.js)
- **Giữ profile và lớp reference catalog đã chọn.** `userId` xác định tài khoản nội bộ, `(contactChannel, contactLookupKey)` có scope và predicates theo status. Các quan hệ độc lập này không khuyến khích nhúng session/OTP vào user vì TTL và quyền ghi khác nhau. Customer data đã archive vẫn có thể là reference hợp lệ. [Identity model](../../backend/src/models/identity.model.js)
- **Giữ một khóa trùng lịch tại điểm ghi.** Pet → owner là phụ thuộc của master, nhưng visit cần owner tường minh để index/role đọc đúng scope. Điều này tạo dư thừa hiện hành cần audit matching `booking.customerId` và `visit.customerId`. Khi không có shadow/backfill, tự hợp nhất owner fields sẽ thay đổi cardinality read path. [Shared occupancy](../../backend/src/services/pet-schedule-occupancy.service.js)
- **Đối chiếu storage theo gate.** Phase 2 đưa bốn store tier vào manifest với cổng job hiện có; giữ cùng source index cho provision và inspect. Workflow versions chỉ provision qua CLI development. Mở rộng runtime assertion ngay sẽ làm thay đổi điều kiện khởi động của workflow, nên báo rõ phần chưa materialize và giữ gate hiện hành. [Manifest](../../backend/src/services/storage-contract-inspection.service.js), [Tier storage](../../backend/src/services/customer-tier-storage.service.js), [workflow provisioning](../../backend/scripts/migrations/service-workflow-storage.js)
- **Cần audit metadata, không suy quan hệ logic từ số collection.** DTO snapshot, cache, event/idempotency, audit, live master và projection khác nhau về ownership/retention. Không có bằng chứng cho migration drop/merge rộng; nếu thử sau này, cần đối chiếu readers/writers và rehearsal rollback theo từng miền. [Engineering rules](database-engineering-rules.md)

## Phạm vi còn mở

Census bao phủ tập 121 tên hiện biết và mối liên hệ với 5 profile. Một số model factory được gọi lazy theo workflow, nên snapshot composition phải được đọc cùng với cột đường dẫn. 28 dòng còn thiếu ít nhất một trong hai loại reader/writer hint, gồm store cũ hoặc tooling không có cả hai loại thao tác runtime. Cardinality/giới hạn mảng nội bộ, đầy đủ readers/writers qua alias động, TTL policy cho những store không có index TTL, và BSON properties native ngoài contract được assert chưa được chứng minh hết. Mô tả domain dùng mã nguồn, không suy diễn một trường định danh là foreign key hoặc cho điểm readiness production từ việc fixture `READY`.
