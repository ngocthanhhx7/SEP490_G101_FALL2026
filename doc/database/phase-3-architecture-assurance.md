# Xác minh kiến trúc database — Phase 3

Đối chiếu Phase 1 `09e82cf1ce890df6ad4d8d8d7a53acbd70af0fcf` và Phase 2 `9007e27405be3fa91d5c9119ddca7df3f4db7e7b`. Phase 2 là baseline của các phép đo bổ sung. Rubric giữ nguyên ở [báo cáo nghiệm thu](database-integrity-acceptance.md). D1b chấm hợp đồng của các aggregate thay đổi, trong khi yêu cầu Phase 3 còn mở rộng việc truy vết ra toàn bộ storage.

## Truy vết 28 dòng chưa đủ chỉ dẫn ở Phase 2

Nối bảng này với [CSV inventory](phase-2-collection-contracts.csv) bằng tên vật lý để xem model, profile và metadata. Dấu “chưa xác minh” dành cho hành vi chưa chứng minh được. Document không còn đường đọc runtime vẫn có thể phục vụ rollback, audit hoặc migration. Unique index chỉ có ý nghĩa trong phạm vi predicate cụ thể.

| Storage | Nguồn quyết định và reader/writer | Cardinality và lifecycle |
| --- | --- | --- |
| airankmodels | Factory đăng ký metadata đời mô hình AI trong bốn profile đầy đủ. Truy theo tên vật lý và tên model chỉ thấy registry và test có consumer. | Unique theo version. Bằng chứng consumer hiện tại ở mức TEST_ONLY. Chưa xác minh consumer ngoài repo hoặc lifecycle dữ liệu đời cũ. [Model](../../backend/src/models/sitter-matching.model.js) |
| airoutingmatrixes | Matching và lịch nhân viên đọc cache; các service matching quản lý kết quả định tuyến. | Unique theo key; cache phái sinh, không phải lịch hay dữ liệu gốc. [Reader](../../backend/src/services/employee-scheduling/employee-schedule.repository.js) · [Matching](../../backend/src/services/sitter-matching/recommendation.service.js) |
| applicantdocumentquotas | Service ảnh riêng thực thi quota ảnh hồ sơ qua factory document. | Một bản ghi cho mỗi khóa quota do service tạo, enforce bằng _id. [Service](../../backend/src/services/private-image.service.js) |
| applicantdocuments | Service ảnh riêng quản lý metadata, byte bên storage provider; role và ownership gate ở đường đọc. | Một metadata document cho mỗi ảnh; owner có thể có nhiều ảnh. [Model](../../backend/src/models/private-image.model.js) · [Routes](../../backend/src/routes/private-image.routes.js) |
| application_mails | Intake enqueue; mail worker claim, gửi qua port và cập nhật; staff đọc lịch sử delivery. | _id là application ID và version; tối đa một mail row cho mỗi lần cập nhật version có enqueue. [Service](../../backend/src/services/applications/application-mail.service.js) |
| bookingchangerequests | Store của booking change xử lý yêu cầu; cancellation, detail và profile correction cũng đọc active request. | Một booking có lịch sử nhiều request; unique theo pendingVisitIds chỉ áp predicate của model. [Store](../../backend/src/services/booking-change/booking-change-store.js) · [Model](../../backend/src/models/booking-change.model.js) |
| earningaccrualoutboxes | Legacy accrual dùng outbox; worker thực thi khi bật legacy và finance. | Một row cho mỗi eventId được enforce. [Service](../../backend/src/services/settlements/earning-accrual.service.js) |
| earningadjustments | Repository legacy ledger; thao tác điều chỉnh qua settlement service. | Một earning có nhiều nguồn, unique earningId/sourceType/sourceReference; không cấp quyền ghi từ báo cáo. [Repository](../../backend/src/services/settlements/mongo-settlement.repository.js) |
| employeevisittravels | Visit-travel ghi và đọc theo assignment; dog-walk và điều chỉnh lịch dùng cùng store. | Theo _id do service tạo; mẫu vị trí có retention theo schema, cần theo dõi TTL metadata. [Visit travel](../../backend/src/services/employee-scheduling/visit-travel.service.js) |
| groomingcounters | Appointment-code đọc và cấp số bằng update atomic. | Một _id cho chuỗi số GR. Có thể có khoảng trống khi transaction nghiệp vụ thất bại. [Service](../../backend/src/services/grooming/grooming-appointment-code.service.js) |
| payrollmonthguards | Guard được employer scheduling, payroll source và grooming chạm trong session. | Một khóa guard theo employee/kỳ như service xây dựng; không dùng như bảng lương. [Scheduling repository](../../backend/src/services/employee-scheduling/employee-schedule.repository.js) |
| productphotos | Admin photo service upsert byte và xóa ảnh hết tham chiếu trong session; catalog đọc blob theo digest. | Một product có nhiều ảnh giới hạn; unique productId/digest; product giữ danh sách digest hiện hành. [Service](../../backend/src/services/product-sales/product-photo.service.js) |
| profileavatars | Avatar service là writer/reader qua auth routes, tách metadata/byte lớn khỏi profile. | _id định danh đối tượng avatar; phiên bản và trạng thái kiểm trong service. [Service](../../backend/src/services/avatar.service.js) |
| publicpolicyversions | Seed policy và các công cụ có thẩm quyền phát hành version; public policy, đăng ký và checkout đọc version phù hợp. | Unique slug/versionId; lịch sử giữ theo version. [Seed](../../backend/scripts/seeds/registration-policies.js) · [Reader](../../backend/src/services/registration-policy.service.js) |
| serviceaudits, servicepriceaudits, systemsettingaudits | Migration đọc legacy và ghi provenance vào version; recovery có thể khôi phục legacy. Các writer runtime không đăng ký các model legacy. | TOOLING_ONLY; so theo định danh audit và version đích. Không tự hợp nhất hoặc drop. [Migration](../../backend/src/services/catalog-audit-migration.service.js) |
| servicepolicyversions | Catalog quản lý policy theo hiệu lực; checkout và danh sách grooming lấy version ứng với thời điểm. | Một service có nhiều version; unique serviceId/version và serviceId/effectiveAt. [Catalog](../../backend/src/routes/service-catalog.routes.js) · [Grooming](../../backend/src/services/grooming/grooming-shop-services.service.js) |
| servicepresentations | TOOLING_ONLY. Migration/retirement đọc copy cũ, dữ liệu hiện hành lấy từ services.presentation. | Unique serviceId trong store cũ. Compatibility và rollback cần đối chiếu trước khi bỏ dữ liệu. [Migration](../../backend/src/services/service-presentation-migration.service.js) |
| settlementevents, settlementoutboxes, settlementtransferclaims | LEGACY_PARTNER. Repository thực hiện thao tác theo quyết định settlement; EMPLOYEE không đăng ký. | Event và outbox unique theo operationId; claim unique kind/reference. Job và tài chính có lifecycle riêng. [Repository](../../backend/src/services/settlements/mongo-settlement.repository.js) |
| sitterapplicationaudits | Intake và review ghi audit; sitter management đọc dữ liệu phù hợp quyền. | Nhiều audit mỗi resource; khóa replay scoped resourceId/idempotencyDigest theo model. [Management reader](../../backend/src/services/sitter-management.service.js) · [Model](../../backend/src/models/sitter-application.model.js) |
| sitterapplicationdownloadquotas | Download của staff chạy qua document intake; bắt buộc check quyền trước cấp quota. | Unique actorId/windowStart; quota theo cửa sổ, không phải chứng từ. [Model](../../backend/src/models/sitter-application.model.js) · [Media routes](../../backend/src/routes/private-image.routes.js) |
| sitterpublicprofileaudits | Sitter public profile service ghi audit; quản lý hiện trạng ở aggregate public profile, không thấy bằng chứng cần đọc audit ở hot path. | Unique userId/version. [Service](../../backend/src/services/sitter-public-profile.service.js) |
| sitterrankmodelreviews | Factory đăng ký model governance trong bốn profile đầy đủ. Truy theo tên vật lý và tên model chỉ thấy registry và test có consumer. | Enforce _id. Chưa chứng minh thêm một unique pair ở cấp model/reviewer hoặc lifecycle dữ liệu đời cũ. [Model](../../backend/src/models/sitter-matching.model.js) |
| useradminaudits | User admin command ghi audit và thay user qua transaction; luồng admin đọc user. | Một user có nhiều audit theo hành động; store không thay thế dữ liệu User. [Routes](../../backend/src/routes/user-admin.routes.js) · [Model](../../backend/src/models/user-admin-audit.model.js) |
| weeklybookingcounters | Legacy accrual dùng cùng transaction trả ordinal theo sitter và tuần. | Unique sitterId/weekKey. EMPLOYEE cấm đăng ký. [Service](../../backend/src/services/settlements/earning-accrual.service.js) |

## Mười tên không materialize trong hợp năm profile

| Tên vật lý | Khai báo / runtime | Lý do vắng, lifecycle |
| --- | --- | --- |
| account_contact_audit_events | Raw, lazy writer của thay đổi contact | Fixture chỉ compose/provision. Audit event ghi khi link/thay/thu hồi contact theo đường auth. [Writer](../../backend/src/services/contact-change-audit.service.js) |
| serviceworkflowversions | Model phục vụ provisioning; runtime workflow thao tác raw | Có deployment provision riêng. Publish/read cần workflow storage, năm profile inventory không chạy provisioner riêng. [Deploy](../../backend/scripts/deployment/provision-workflows.js) · [Consume](../../backend/src/services/care/service-workflow.service.js) |
| groomingcommands | Legacy guard | Grooming provisioner kiểm dữ liệu cũ còn tồn tại. Command receipt hiện nằm trong appointment. [Provision](../../backend/src/services/grooming/grooming-storage.service.js) |
| groomingslots | Legacy guard | Provisioner kiểm legacy, appointment và cấu trúc scheduling hiện quản lý occupancy. [Provision](../../backend/src/services/grooming/grooming-storage.service.js) |
| serviceaudits | TOOLING_ONLY | Provenance hiện lưu cùng version; chỉ explicit legacy catalog migration. |
| servicepriceaudits | TOOLING_ONLY | Audit giá đời cũ, đối chiếu history và rollback qua catalog migration. |
| systemsettingaudits | TOOLING_ONLY | Audit cài đặt đời cũ, không thuộc registry runtime. |
| servicepresentations | TOOLING_ONLY | Metadata presentation đã nhúng vào service, giữ bản cũ cho migration/retirement. |
| catalogprovisioningruns | TOOLING_ONLY | Marker công cụ khởi tạo catalog, không tự chạy khi provision runtime. |
| demopopulationruns | TOOLING_ONLY | Marker đợt seed demo, không phải dữ liệu nghiệp vụ của tài khoản thật. |

## Quyết định kiến trúc

- **KEEP_AS_IS — identity, catalogue, notification và media.** Contact, session và media có quyền ghi và vòng đời khác User. Policy version độc lập với tài liệu catalog hiện hành. Không gộp notification event dedupe vào tài khoản. Media gắn với owner/visit nhưng byte và metadata có retention khác nhau.
- **KEEP_AS_IS + STRENGTHEN_INVARIANT — booking, lịch và payroll.** Booking giữ giá đã chốt; Visit có thời gian, trạng thái, nhân viên và nguồn. Trong phép ánh xạ `Visit(visitId, bookingId, customerId)`, nếu `bookingId → customerId` đúng theo quyền sở hữu thì có phụ thuộc bắc cầu qua bookingId. Giữ bản sao owner để phục vụ truy vấn, kiểm lệch bằng audit. Trùng lịch giữ guard trên Pet và kiểm lúc commit. Credits phân biệt nguồn hoàn thành với statement định kỳ.
- **STRENGTHEN_VALIDATION — payment/refund.** Finance giữ unique partial theo nghiệp vụ, bao gồm predicate state và kiểu bank reference. Không biến read index sang unique hoặc bỏ đọc receipt đang đối soát. Kiểm tiếp drift của metadata trước mở HTTP.
- **KEEP_AS_IS — commerce, tồn và review.** Order line giữ giá tại thời điểm giao dịch, item inventory giữ tồn hiện hành. Đối chiếu số giữ với đơn mở bằng audit. Product rating unique theo orderId/productId, customer review là ranh giới khác. Bồi thường F4 đã được owner xác nhận ngày 03/12/2026 và lưu riêng với refund theo approved decisions.
- **DEFER_WITH_REASON — archive, retention và DDL chưa có nhu cầu rõ.** Không thêm workflow storage vào mọi profile chỉ để census khớp 121. Cần telemetry về write contention, mức lớn document và frequency theo domain trước khi đổi retention hoặc gom collection.

## Profile và hợp đồng các aggregate thay đổi

[Ma trận Phase 3](phase-3-storage-profiles.csv) giữ 121 tên khai báo. Mỗi cột profile ghi R cho model đã đăng ký lúc composition, C cho store nằm trong manifest lúc composition và P cho collection materialize sau provision. Ô trống ghi nhận không quan sát thấy ở cả ba bước trong profile đó. Hai bảng catalog và mười trường hợp vắng ở trên mô tả gate và lý do. Tập kỳ vọng C và tập thực tế P trùng theo tên trong từng profile, lần lượt 6, 91, 90, 109 và 92. Cả năm báo READY. Hợp các tập P là 111 tên. Bốn store tier chỉ xuất hiện ở bốn profile có job. Không chạy worker, provider hay provision workflow riêng trong phép kiểm kê.

| Aggregate | Nguồn quyết định, reader và writer | Khóa, kiểu ID và cardinality có giới hạn |
| --- | --- | --- |
| Booking / Visit / Pet | Checkout ghi giá đã chốt và visit. Cancellation sở hữu quyết định hủy. Scheduling và grooming phối hợp qua guard trên pet. Booking detail, customer list và payroll đọc theo vai trò. [Checkout](../../backend/src/services/booking-proposals/booking-checkout.service.js) · [Cancellation](../../backend/src/services/booking-proposals/booking-cancellation.service.js) · [Occupancy](../../backend/src/services/pet-schedule-occupancy.service.js) | Booking và visit hiện hành có _id ObjectId. Nhiều visit mang cùng bookingId, với visitIds ở booking và customerVisitId gom ca của buổi thương mại. Reader occupancy hỗ trợ pet ID ObjectId và chuỗi. Guard và kiểm tra trong session cưỡng chế không chồng lịch; index petIds/endAt phục vụ đọc. |
| Payment / PaymentIntent / Refund | Webhook PAYOS và đường quầy ghi theo quyết định thanh toán. Booking detail, finance và tier đọc các khoản xác minh. Cancellation, billing của complaint và late payment ghi nghĩa vụ hoàn. [Webhook repository](../../backend/src/services/providers/payos/mongo-payment-webhook.repository.js) · [Refund](../../backend/src/services/refunds/refund.service.js) · [Provision](../../backend/src/services/settlements/source-provisioning.js) | Booking/intent hiện hành liên kết qua ObjectId, receipt legacy có shape khác và late record có thể vắng booking. Nhiều intent cho một booking, providerReference unique. Một receipt VERIFIED mỗi booking theo partial index; event key theo provider/event ID và verified bank key theo provider/reference. Một booking có nhiều nguồn refund; cancellation dùng khóa chuỗi theo visit và refund quầy trễ có khóa unique theo receipt/ref thỏa predicate. |
| Case / TaxAssessment / Finance media | Complaint và incident có repository ghi riêng vào case; finance/payroll đọc trạng thái để giữ tiền. Admin xác nhận assessment qua booking finance, guard booking và ghi event cùng session. Finance đọc assessment CONFIRMED. [Complaint](../../backend/src/services/complaints/mongo-complaint.repository.js) · [Incident](../../backend/src/services/incidents/mongo-incident.repository.js) · [Finance writer](../../backend/src/services/settlements/booking-finance-source.service.js) · [Finance reader](../../backend/src/services/settlements/mongo-earning-sources.repository.js) · [Binding model](../../backend/src/models/finance-source.model.js) | Tax dùng ObjectId và có tối đa một assessment CONFIRMED mỗi booking. Case có _id chuỗi cho complaint, ObjectId cho incident và index bookingId nonunique. Binding có unique visitId/kind cho mọi dòng. Scope legacy về liên kết case và cách phân biệt booking/receipt alias trong dữ liệu đời cũ vẫn chưa có ma trận đầy đủ. |
| Product / Order / FaultyClaim | Product quản lý on-hand và held. Checkout và quầy tạo đơn; transition ghi hủy và nghĩa vụ hoàn, claim service ghi quyết định Admin. Khoản thực thu và dòng snapshot lấy từ đơn. [Models](../../backend/src/models/product.model.js) · [Order transition](../../backend/src/services/product-sales/product-order-transition.js) · [Faulty claim](../../backend/src/services/product-sales/faulty-product-claim.service.js) | Quan hệ order/product/customer dùng ObjectId. Order độc lập theo code, customer/idempotencyKey và kênh quầy theo creator/idempotencyKey. Claim nhiều dòng theo order/product và quantity guard của order; replay theo customer/key. Model lưu riêng refund và compensation. |
| Grooming / công nợ | Appointment giữ pets, thời gian và giá chốt. Checkout đọc công nợ qua chung điều kiện với Staff scan. Staff cập nhật giao trả và khoản thu. [Provision](../../backend/src/services/grooming/grooming-storage.service.js) · [Công nợ](../../backend/src/services/grooming/grooming-unpaid.service.js) | _id, customerId và petId dùng ObjectId ở schema. Nhiều appointment cho customer; danh sách pet được nhúng có giới hạn. Công nợ lấy từ khoản thu theo trạng thái và phụ thu đã xác nhận, giữ nguyên session và chỉ tìm một khoản thiếu. |
| Customer tier | Job sử dụng dữ liệu giao dịch và policy để tạo kết quả tạm, materialize tier. Profile và checkout đọc mức hiện hành; writer chỉ áp khi lease/fence, policy và trạng thái run còn phù hợp. [Repository](../../backend/src/services/mongo-customer-tier.repository.js) · [Provision](../../backend/src/services/customer-tier-storage.service.js) | Tier _id là ObjectId customer. Policy singleton _id current. Run theo khóa ngày và lease singleton. Kết quả unique runId/customerId với TTL expiresAt; một customer có thể xuất hiện ở nhiều run. |
| Booking changes / notifications | Service change quản lý yêu cầu, đổi lịch và ghi thông báo. Cancellation kiểm tra yêu cầu có liên quan. Notification worker đọc phần đã enqueue; notification document được upsert cùng session nghiệp vụ. [Change model](../../backend/src/models/booking-change.model.js) · [Change service](../../backend/src/services/booking-change/booking-change.service.js) · [Notification writer](../../backend/src/services/notifications/domain-notifications.service.js) | Booking và customer là ObjectId. PENDING change giữ khóa multikey trên pendingVisitIds chuỗi. Một event có thể nhiều recipient, khóa upsert notification là digest event/recipient/role. |

## Quyết định index và phạm vi phép đo

**Lịch sắp tới — DEFERRED_WITH_EVIDENCE.** Giữ index đang provision. Benchmark thực chạy service với customer filter, cursor, projection/limit và lookup visit mô tả trong [catalog truy vấn](phase-2-query-catalog.md). Ở tier lớn, prototype giảm inner documents/keys từ 2.616/2.616 xuống 21/1.069 ở Phase 2 và thêm 5.398.528 byte. Phase 2 cũng ghi p95 ghi hotspot thuần 199,05 → 325,60 ms. Compound hiện tại đã mang lại lợi ích đọc ở phân bố đã đo. Partial index theo state cần chứng minh đầy đủ các nhánh eligible và thay đổi query/pagination cần chứng minh giữ DTO/cursor khi có lịch phát sinh. Chưa benchmark hai biến thể này. Lượt hỗn hợp giữ tiêu chí Phase 2 về đúng DTO/cursor, kết quả đủ và giảm inner scan, chưa có ngân sách ghi production được xác định.

**Đối soát — DEFERRED_WITH_EVIDENCE.** Query tra cả VERIFIED và RECONCILIATION_REQUIRED. Index unique hiện hữu chỉ enforce bank reference kiểu string trong VERIFIED, nên không bao phủ query mọi trạng thái. Dùng prototype nonunique trên 12.000 payment, bốn client và 64 mẫu mỗi lượt. p95 miss 32,15 → 2,19 ms, late hit 7,43 → 4,17 ms, verified hit 6,33 → 3,44 ms. Explain hit 2.227/2.223 docs và keys → 1, miss 12.000 → 0. Prototype thêm 245.760 byte, p95 insert 5,06 → 17,17 ms và insert throughput 1.017 → 257 op/s trong lượt này. Fixture kiểm trùng event, trùng bank reference verified ở hai booking và race insert; đối chiếu số ghi hợp lệ và replay ở các đường nghiệp vụ riêng. Phép đo không đi hết transaction callback và side effects. Chưa có căn cứ về tỷ lệ lookup thực tế, phân bố nhà cung cấp hoặc chi phí callback để thêm index mặc định. Không cần migration mới cho hai quyết định.

### Kết quả workload hỗn hợp

Chạy [benchmark lịch](../../backend/scripts/database/benchmark-upcoming-bookings.js) với `--mixed` trên MongoDB 8.0.34, 30.000 booking và 120.000 visit. Mỗi kịch bản có 200 thao tác tổng cộng trên tám client, với tỷ lệ đọc/ghi giả định. Mỗi read đối chiếu page sắp tới. Ghi mô phỏng đổi giờ và tăng version trong transaction, với lựa chọn các visit ngoài page của actor và các session tranh chấp cùng một visit ở hotspot. Đây là phần hẹp của concurrent dispatch. Test nghiệp vụ dùng các service thật ở các suite riêng.

| Đọc/ghi | Đọc p50/p95/p99 ms | Ghi p50/p95/p99 ms | Thành công op/s | Retry / lỗi cuối |
| --- | --- | --- | --- | --- |
| 80/20 | 131,20/178,74/305,35 → 82,34/102,66/114,81 | 28,73/371,82/375,45 → 17,22/35,18/50,83 | 58,79 → 109,45 | 0/0 → 0/0 |
| 50/50 | 132,92/144,51/158,79 → 77,65/86,55/92,84 | 15,14/22,78/25,25 → 16,32/27,96/47,59 | 92,98 → 145,33 | 0/0 → 0/0 |
| 20/80 | 129,84/143,86/146,44 → 77,07/87,17/89,46 | 15,83/33,39/56,46 → 15,78/22,54/28,66 | 191,63 → 268,83 | 0/0 → 0/0 |
| 50/50 hotspot | 139,52/161,01/173,25 → 78,75/101,47/130,43 | 15,23/52,82/66,73 → 17,90/117,28/189,56 | 87,22 → 121,91 | 9/0 → 17/0 |

Lượt đầu có hotspot p95 ghi 52,28 → 46,46 ms nhưng p99 tăng 60,70 → 96,23 ms. Bảng dùng lượt chạy lại sau khi tách luồng mixed khỏi dữ liệu benchmark mặc định. Explain của lượt này vẫn đọc 226 document/key outer, inner đổi từ 2.616/2.616 thành 21/1.069 và không thấy blocking sort/spill outer. CPU/RSS trong JSON của runner là tiến trình Node, chưa đo mongod. Mỗi cặp chạy baseline trước prototype trên máy làm việc, nên cache, tải nền và thứ tự chạy có thể tác động kết quả. Không có lỗi cuối; retry đếm số lần callback chạy lại, không đồng nghĩa số giao dịch thất bại. Số throughput hỗn hợp được đo trực tiếp.

## Readiness và phục hồi

Finance startup xác minh metadata read-only trước HTTP. Hợp đồng unique theo tên, thứ tự key, predicate và options. Index partial gắn vào care-media binding có thể cho lọt bản ghi trùng ở ngoài predicate; yêu cầu full unique áp cả store này. Thử finance bật ở EMPLOYEE và LEGACY_PARTNER, index thiếu, khóa đảo thứ tự, non-unique, partial sai, hidden, collation sai và validator thiếu. Kiểm tra profile tối thiểu, đường unavailable và topology transaction dùng suite runtime/deployment. Metadata không tự sửa lúc khởi động. Việc sửa index drift nằm ở provision có chủ đích sau khi rà các dữ liệu có thể trùng.

| Phạm vi | Bằng chứng restore | Giới hạn |
| --- | --- | --- |
| Finance, booking, commerce | MongoDB 8.0.34 và Database Tools 100.20.1, dump gzip với oplog và restore có oplog replay. So hash BSON/metadata toàn 18 collection. Receipt versioned giữ native validator, unique partial và tham chiếu; snapshot refund/compensation giữ riêng. Pet ID chuỗi vẫn báo trùng lịch. | Đại diện các document đã seed. Không bao phủ mọi case, payment/refund đời cũ hay mô hình provider. |
| Customer tier | Provision cả bốn collection, kiểm TTL và unique kết quả per run/customer. Giữ BSON Long vượt giới hạn integer chính xác của JS, Decimal128, Dates và nested fields trong fixture chẩn đoán. | Chưa thử chạy cả job sau restore hoặc phục hồi lịch sử tier đại diện. |
| Grooming | Giữ code, request receipt, slot và pets nhúng với ObjectId/Dates/mảng; metadata giữ nguyên. Hai lượt provision cả ba nhóm trên bản đã restore không thay đổi snapshot. | Không bao phủ attachment, dịch vụ ngoài MongoDB, backup mã hóa hoặc mục tiêu RPO/RTO của production. |

Archive SHA-256 `13a429727a4b5259c8f15ef370a3c639a7932653d5d60ebe7c7b97252401a54e`. Không có migration mới phải rollback. Bài diễn tập kiểm tạo mới trên source và provision lại trên DB restore. Các nhóm còn thiếu thử phục hồi gồm notification, media liên kết object storage, catalog version histories, lịch sử payroll và legacy-partner settlement.


## Ma trận audit 38 quy tắc

Số đếm kỳ vọng lấy từ test fixture. Số quan sát lấy từ lượt Phase 2 của cùng fixture và đã được so khớp lại bằng test Phase 3. Mỗi dòng có trạng thái CHECKED trong fixture nhỏ. Những hàng ghi chưa seed chỉ có đối chứng phạm vi hợp lệ. Khóa người dùng mẫu, khoản tiền và dữ liệu cá nhân không nằm trong output audit.

| Invariant | Rule | Đối chứng | Fixture lỗi hoặc thiếu phủ | Kỳ vọng | Quan sát |
| --- | --- | --- | --- | ---: | ---: |
| Pet có owner | `pet_owner_missing` | Owner deactivated còn tồn tại | Owner vắng | 1 | 1 |
| Booking có customer | `booking_customer_missing` | Booking của user đã có | Customer vắng | 1 | 1 |
| Visit có booking cha | `visit_booking_missing` | Visit có booking tồn tại | Booking cha vắng | 1 | 1 |
| Visit trỏ service | `visit_service_missing` | Service inactive còn tồn tại | Chưa seed service vắng | 0 | 0 |
| Visit trỏ employee/sitter | `visit_employee_missing` | Sitter còn tồn tại | Chưa seed sitter vắng | 0 | 0 |
| Visit trỏ pet | `visit_pet_missing` | Chuỗi biểu diễn ObjectId của pet archived | Pet ID vắng | 1 | 1 |
| Owner visit khớp booking | `visit_booking_customer_mismatch` | Visit cùng owner với booking | Visit mang owner khác | 1 | 1 |
| Booking liệt kê visit hiện hành | `visit_missing_from_booking` | Visit có mặt trong booking | Visit active không được booking liệt kê | 1 | 1 |
| Booking chỉ liệt kê visit của mình | `booking_invalid_visit_link` | Visit được liệt kê đúng booking | Visit thiếu hoặc thuộc booking khác | 2 | 2 |
| Quote hiện hành bảo toàn tổng | `booking_quote_money_mismatch` | Quote net và phụ phí đúng | Quote lệch total | 1 | 1 |
| Ca boarding giữ tổng net buổi | `boarding_shift_net_mismatch` | Allocation net đúng | Net ca thấp hơn snapshot buổi | 1 | 1 |
| Receipt hiện hành trỏ booking | `payment_booking_missing` | Booking có thật và receipt PAYOS đời cũ | Chưa seed receipt versioned trỏ booking vắng | 0 | 0 |
| Receipt hiện hành có intent | `payment_intent_missing` | Intent tồn tại | Intent vắng | 1 | 1 |
| Payroll credit trỏ visit | `payroll_credit_visit_missing` | Credit trỏ visit tồn tại | Visit vắng | 1 | 1 |
| Payroll credit từ ca hoàn thành | `payroll_credit_visit_not_completed` | Điều kiện áp dụng theo trạng thái visit | Hai credit trên visit chưa hoàn thành | 2 | 2 |
| Credit chỉ thuộc một statement còn hiệu lực | `payroll_credit_reused_across_statements` | Statement VOIDED tách khỏi phạm vi | Cùng credit trên PREPARED và PAID | 1 | 1 |
| Media trỏ visit | `care_media_visit_missing` | Visit liên kết bằng chuỗi | Visit vắng | 1 | 1 |
| Media trỏ owner | `care_media_owner_missing` | Owner liên kết bằng chuỗi | Chưa seed owner tham chiếu vắng | 0 | 0 |
| Event payment duy nhất theo provider | `payment_duplicate_provider_event` | Legacy vắng event ID nằm ngoài predicate | Event trùng provider | 1 | 1 |
| Bank ref verified duy nhất theo provider | `payment_duplicate_verified_reference` | Receipt ngoài predicate verified | Bank reference verified trùng | 1 | 1 |
| Khóa đặt online thuộc scope | `order_duplicate_online_command` | Đơn không dùng cùng scope/key | Hai đơn cùng khóa online | 1 | 1 |
| Khóa quầy thuộc scope | `order_duplicate_counter_command` | Scope quầy tách độc lập | Hai đơn cùng khóa quầy | 1 | 1 |
| Một payroll credit theo visit | `payroll_duplicate_visit_credit` | Khóa visit khác chỉ xuất hiện một lần | Hai credit cùng visit | 1 | 1 |
| Visit không lặp trong Booking | `booking_duplicate_visit_link` | Danh sách không lặp | Danh sách chứa ID lặp | 1 | 1 |
| Payment version hiện hành giữ contract | `payment_versioned_schema` | Thanh toán đời cũ không gắn version | Bản versioned sai BSON money | 1 | 1 |
| Đơn hàng có trạng thái được hỗ trợ | `order_invalid_status` | Trạng thái hợp lệ | Chưa seed trạng thái lạ | 0 | 0 |
| Tổng VND đơn đúng snapshot | `order_money_mismatch` | Dòng hàng và các khoản đúng tổng | Tổng đơn lệch | 1 | 1 |
| Refund đơn không vượt thực thu | `order_refund_exceeds_paid_total` | Đơn không có refund marker nằm ngoài predicate | Refund đơn vượt số đã thu | 1 | 1 |
| Tổng mọi nguồn refund giữ cap chung | `order_total_refund_exceeds_paid_total` | Bồi thường tách khỏi cap phần hoàn | Hai đơn bị vượt bởi refund tổng hợp | 2 | 2 |
| Claim hàng lỗi tách hoàn và bồi thường | `faulty_claim_split_mismatch` | 90.000 hoàn và 10.000 bồi thường | Quyết định có phần tách không khớp | 1 | 1 |
| Tồn giữ không âm, không vượt tồn khả dụng | `product_invalid_stock_balance` | Tồn integer và held trong giới hạn | Held lớn hơn on hand hoặc Decimal128 | 2 | 2 |
| Tồn giữ khớp đơn mở | `product_hold_mismatch_with_open_orders` | Đơn hủy không giữ tồn | Có held nhưng không đủ dòng đơn mở | 2 | 2 |
| Số pet grooming trong giới hạn | `grooming_pet_count_outside_contract` | Appointment có pet | Appointment không có pet | 1 | 1 |
| Phiên vượt thời hạn được quan sát | `sessions_expired_observation` | ExpiresAt ở tương lai | ExpiresAt đã qua; TTL observation | 1 | 1 |
| Khoảng thời gian visit hợp lệ | `visit_invalid_interval` | Khoảng có end sau start | Khoảng đảo ngược | 1 | 1 |
| Pet không có lịch home chồng | `home_pet_overlap` | Lịch nối biên và lịch superseded | Hai visit active cùng pet chồng nhau | 2 | 2 |
| Nhân viên không có lịch home chồng | `home_employee_overlap` | Ca liền kề | Hai visit active cùng sitter chồng nhau | 2 | 2 |
| Home và grooming không giữ cùng pet | `grooming_home_pet_overlap` | Pet đã release hoặc assignment ngoài giờ | Grooming trùng cùng pet với lịch home | 1 | 1 |

Fixture Phase 3 có 12.000 pet. Một orphan nằm trong 1.000 dòng đầu, một orphan sau 10.000 dòng. Cả hai cap trả TRUNCATED và một finding, số dòng không đổi. Booking vắng trả NOT_AVAILABLE. Đối chứng concurrent write giữ cùng snapshot giữa hai quy tắc. Lượt trên fixture không suy ra chi phí trên toàn bộ dữ liệu production.

Audit giới hạn 1.000 dòng mặc định, tối đa 10.000 theo thứ tự _id, ngân sách mặc định 1.500 ms mỗi aggregation và 30 giây toàn lượt. Timeout trả UNAVAILABLE hoặc BUDGET_EXHAUSTED theo ngân sách. Một số quy tắc chỉ áp vào phiên bản/quy ước BSON có điều kiện, nên CHECKED với số đếm 0 chỉ phản ánh predicate và phạm vi mẫu. Các shape lịch sử chưa hỗ trợ cần đối chiếu bằng rule riêng trước khi dùng báo cáo để quyết định sửa dữ liệu. Các nguồn đang có lịch sử nghi vấn cần kiểm theo dữ liệu gốc và policy thời điểm đó.

## Nghiệm thu và scorecard

| Rubric | Phase 1 | Phase 2 | Phase 3 | Trạng thái và bằng chứng Phase 3 | Rủi ro còn lại |
| --- | ---: | ---: | ---: | --- | --- |
| D1a | 0 | 5 | 5 | PASS. Ma trận và năm profile qua verifier. | Lazy writes ngoài phép kiểm kê. |
| D1b | 0 | 0 | 0 | UNKNOWN. Đã ghi hợp đồng các aggregate chính và truy thêm 28 dòng. | Chưa đủ hợp đồng khóa/kiểu ID và cardinality cho các nhánh alias booking/receipt, case và quan hệ legacy có ảnh hưởng. |
| D1c | 5 | 5 | 5 | PASS. Source trace và kiểm quyền trên runtime fixture. | Quyền/provider live ngoài phạm vi phép thử. |
| D2a | 8 | 8 | 8 | PASS. Giữ quyết định F1–F5 và regression. | Chính sách trên tập dữ liệu lịch sử cần đối chiếu riêng. |
| D2b | 7 | 7 | 7 | PASS. Guard, session và suite lịch/checkout. | Ghi cạnh tranh production chưa định lượng. |
| D2c | 5 | 5 | 5 | PASS. Duplicate event/reference và tập regression hoàn tiền. | Provider thật chưa xác minh. |
| D3a | 7 | 7 | 7 | PASS. Giá, allocation, refund và bồi thường được xác định theo snapshot. | Chưa đối chiếu sổ production. |
| D3b | 5 | 5 | 5 | PASS. Hợp đồng điều kiện, các fixture legacy và ID trộn trong phạm vi chạy. | Các shape chưa biết trong dữ liệu đang vận hành. |
| D3c | 3 | 3 | 3 | PASS. Giữ tên vật lý và version; hai prototype nằm ngoài runtime. | Retention hoặc destructive DDL cần quyết định riêng. |
| D4a | 5 | 5 | 5 | PASS. Query catalog, explain và quyết định index. | Chưa có production query mix. |
| D4b | 0 | 5 | 5 | PASS. Readiness strict hơn, cả hai profile finance, restore và validator. | Preflight trên đích release còn mở. |
| R1a | 5 | 5 | 5 | PASS. 38 rule, fixture giới hạn và snapshot. | Năm rule chưa có mẫu lỗi dương tính và shape bị loại chưa định lượng. |
| R1b | 0 | 5 | 5 | PASS. Snapshot BSON/metadata và VND sau restore. | Chưa thử dữ liệu/backup thật. |
| R2a | 7 | 7 | 7 | PASS. Regression nghiệp vụ và Chromium. | Browser hiện đại diện vai trò Guest/Customer/Admin, các đường F3 tranh chấp dùng integration. |
| R2b | 4 | 4 | 4 | PASS. Session độc lập, kiểm trạng thái cuối. | Chưa đo toàn bộ concurrent dispatch. |
| R2c | 4 | 4 | 4 | PASS. Giữ regression retry/rollback và late receipt. | Chưa thử lỗi provider live. |
| R3a | 5 | 5 | 5 | PASS. Hai biến thể cùng topology/dataset có explain. | Một máy, thứ tự chạy cố định. |
| R3b | 0 | 5 | 5 | PASS. Hỗn hợp p50/p95/p99, throughput và retry. | Chưa có ngân sách ghi hoặc SLA thật. |
| R4a | 3 | 3 | 3 | PASS. Chromium Playwright một tab, SPA và readiness endpoint từ candidate. | Luồng live sử dụng OTP/provider riêng vẫn còn gate. |
| R4b | 2 | 2 | 2 | PASS. Reviewer chạy lại archive restore 18 collection. | RPO/RTO và backup mã hóa thật vẫn còn gate. |
| **Tổng** | **75** | **95** | **95** | **Điểm bằng chứng cô lập** | **Full-scope gate mở vì D1b UNKNOWN.** |

Phase 3 tăng độ chặt của mã readiness và thêm kiểm thử drift/cap, bằng chứng workload, census và khôi phục. Các mục này đã có điểm ở Phase 2 nên không cộng lại.

Playwright chạy SPA tại localhost:4399 với Guest, Customer và Admin tổng hợp. Desktop 1280 × 850 và mobile 390 × 844 cho kiểm công nợ. Đã thử chuyển hướng khách chưa đăng nhập, hủy đơn nhận tại shop bằng bàn phím, hàng đợi hoàn 100.000 VND, boarding phí 90.000 VND và hoàn 210.000 VND, duyệt hàng lỗi hoàn 90.000 VND và bồi thường 10.000 VND. Lượt guest độc lập 1280 × 850 tại 127.0.0.1:54642 kiểm index payment hidden và media partial đều làm kết nối HTTP bị từ chối, rồi /ready trả HTTP 200 sau khi khôi phục index.

Backend unit đã đạt 3.173 bài. Lượt integration nghiệp vụ đạt 326 bài trên 11 suite. Lượt readiness/profile cuối đạt 34 bài trên 4 suite. Architecture checker, lint backend và frontend build đạt. Build cảnh báo bundle lớn có sẵn. Reviewer tái hiện index partial trong fixture media, xác nhận bản sửa khôi phục uniqueness và chạy lại 10 bài kiểm chọn lọc cùng inventory/restore.

## Rủi ro và gate release

| Gate | Trạng thái | Bằng chứng còn yêu cầu |
| --- | --- | --- |
| Hồ sơ thiết kế và test cô lập | Có thể đưa candidate ra review | D1b vẫn UNKNOWN. Phải đóng inventory các đường legacy còn thiếu để chấm đủ phạm vi đã công bố. |
| GitHub review | Còn mở | Reviewer độc lập trên SHA đưa lên PR và phê duyệt theo repo. Review kỹ thuật local là bằng chứng đính kèm. |
| Dữ liệu và startup production | Còn mở | Phép đọc được phép trên target để kiểm index, validator và topology; guard mới có thể từ chối metadata drift mà code cũ chấp nhận. Đối chiếu duplicate/orphan thực theo cutoff, quyền và policy dữ liệu. |
| Provider và đối soát | Còn mở | Callback, replay, thanh toán/refund kế toán, email/push và luồng media trên môi trường được duyệt. |
| Khôi phục production | Còn mở | Backup mã hóa, RPO/RTO, kế hoạch phục hồi và thử restore được phê duyệt. |
| Hiệu năng/SLA | Còn mở | Tỷ lệ read/write thật, hotspot, phân bố reference, chi phí CPU/I/O và query p95/p99 trên workload đại diện. |
| Phát hành | Còn mở | Kế hoạch deployment, smoke test sau deploy và phê duyệt Project Leader trên reviewed main SHA. |
