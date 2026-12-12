# Persistence models

`service-version.model.js` giữ `ServiceVersion.tasks` trong collection
`serviceversions`: tối đa 15 việc theo `SERVICE_TASK_LIMITS`, mỗi việc có mã
`service-task-<n>` duy nhất trong phiên bản, nhãn đã trim dài 1–200 ký tự và
`required` boolean. `service-catalog.service.js` là writer, sinh mã và tạo phiên
bản mới khi Admin sửa; cả mảng và từng trường con bất biến qua Mongoose.
Guard trước `save` từ chối document đã lưu bị sửa `tasks`, gồm push/splice
hoặc thay trực tiếp phần tử mà thuộc tính immutable của mảng không chặn.
Phiên bản cũ thiếu `tasks` được đọc như `[]`, không migration. Admin đọc đủ mã;
danh mục công khai chỉ xuất nhãn và cờ bắt buộc.

Checkout chốt bản sao `{ itemId, label, required }` vào
`visits.snapshots.serviceTasks`, gắn với `snapshots.serviceVersion`. Các reader
hướng dẫn chăm sóc lấy bản sao này làm nguồn khoá việc; `checklistItems` và
`checklistItemIds` là dữ liệu dẫn xuất, có thể đổi khi khách thêm việc. Writer
hướng dẫn không ghi đè `serviceTasks`; buổi đã đặt không cập nhật theo danh mục
mới. Collection `visits` dùng raw driver với native validator chỉ kiểm các
counter, nên nhận trường snapshot mới mà không đổi schema, index hay tên
collection. Giới hạn mảng do validator/model danh mục và service hướng dẫn
thực thi, không phải ràng buộc mới của native validator.

SitterApplication retains the existing collection and primary contact fields.
Its private encrypted applicant particulars contain document gender, residence, identity number, issue date and issuer for contract draft hints. These values are not added as plaintext model fields or exposed in the Admin application list/detail.
Guest intake adds encrypted phone/lookup fields and a sparse unique multikey
`activePendingContactKeys` index for both pending contacts. Approval/rejection
releases these pending keys; no account contact is marked VERIFIED until OTP.
The deployment index command provisions the additive index before rollout;
runtime does not backfill historical applications or replace native validators.

`product.model.js` also registers `StockAdjustment` in `stockadjustments`: immutable
DC number/code, product and recorder snapshots, type, quantity, reason, optional
before/after/held stock snapshots, note, reference voucher code, timestamps
and private idempotency key/fingerprint. Legacy records without snapshot/note/reference
fields remain compatible and readable. Unique indexes guard code, number and
recorder/key; creation/id and product/creation/id indexes support lists/history.
Its separate `ProductCounter` key is `STOCK_ADJUSTMENT`. Provision these indexes
through the existing deployment index command; runtime startup does not migrate data.

User keeps the existing `roles` array field with exactly one supported role.
`user-role.storage.js` declares the same narrow native users validator; new
collections receive it through schema.collectionOptions. Existing validators are
not replaced at startup. Historical audit role snapshots remain unchanged.
See the [single-role migration/rollback plan](../../../doc/architecture/single-account-role-2026-11-09.md).

`raw-operational.storage.js` declares narrow native counter contracts for six raw
stores and versioned current payment/tax receipt shapes. Missing/null historical
counters and unmarked history remain compatible; refunds has no asserted native
contract. Existing validators are never overwritten by ordinary provisioning.
See the [staged validation plan](../../../doc/database/raw-operational-validation-2026-11-08.md).

`reference-catalog.model.js` provides the active typed PetBreed/PetTrait store.
`petCareModels(connection)` defaults to the target in production; explicitly supplying
`{ referenceCatalog: 'target' }` returns kind-scoped Mongoose discriminators in
`reference_catalog`. IDs and per-kind code uniqueness remain stable. The internal
kind is hidden from ordinary query projections. Connection source is locked by
`reference-catalog-source.js`; conflicting factories/registry leaks fail closed.
The target replaces the generic active/code index with a BREED-only partial index
on active/species/name; it still has exactly three indexes including `_id_`.
`reference-catalog.storage.js` declares its native strict/error validator and
indexes. Production runtime/seed/deployment share the target default; development
and tests retain `legacy` unless explicitly selected. Production `legacy` is
reserved for controlled compatibility tooling, not normal provisioning.
See [cutover plan](../../../doc/database/reference-catalog-cutover-2026-11-08.md).

`concurrency-guard.field.js` describes existing raw transaction guards on User,
Pet, CustomerAddress, SitterStatus and SitterMatchingProfile. Fields are optional,
hidden and nonnegative safe integers, with no default, index or backfill. Do not
remove these parent writes: eligibility changes must conflict with guarded work.
See [guard schema plan](../../../doc/database/concurrency-guard-schema-2026-11-08.md).

Catalog versions own bounded `changeAudit` provenance: eventId, action and
changedFields. Existing version fields own actor/reason/time/version/resource;
no second audit record repeats them. Four version models retain their physical
names and indexes, hide provenance by default and make fields immutable through
Mongoose. Native validators require provenance only after verified migration;
they validate shape, not raw-database immutability. Legacy audit factories remain
for rollback/tooling and are not registered by runtime. See the
[catalog migration plan](../../../doc/database/catalog-audit-storage-plan-2026-11-07.md).

Service stores bounded one-to-one catalog metadata in `presentation`; its arrays
are limited to 50 entries each. `service-presentation.model.js` keeps the legacy
factory for explicit compatibility/migration tooling, but runtime no longer
registers it. Runtime reads and provisioning use only the embedded parent;
legacy registration stops app/deployment composition. Retire the verified old
copies only through the [refinement maintenance plan](../../../doc/database/database-layout-refinement-2026-11-08.md).
Hourly document-view quota has a TTL on `windowStart`: 25 hours (the enforcement
hour plus the owner's approved 24-hour diagnostic window). Access audits and
upload/ownership quota counters retain their existing lifecycle.

`product-photo.model.js` stores bounded normalized WebP bytes in `productphotos`,
separate from lightweight product documents. Product ID/hash is unique; image
references and details versions change transactionally. Mongo backup/restore
includes these blobs; no writable release directory or provider key is required.

`customer-review.model.js` preserves the `reviews` collection, adds a unique
visit/direction constraint and durable command replay. Operational satisfaction
outcomes retain `aivisitoutcomes`; optional private provenance links source
versions without changing legacy imports. Provision through deployment indexes.

Mongoose schemas/indexes and physical collection compatibility belong here. Pet-care, pricing, decision snapshots and sitter matching have separate factories. `platform-data.model.js` combines them only for explicit seed/test setup; runtime matching must not import pricing models. `model-definitions.js` retains legacy collection names, including `airoutingmatrixes`. No upper HTTP/service imports.

SitterApplication's new ownerUserId identifies the authenticated applicant for receipt recovery and same-account role promotion. Immutable policyConsents record the approved versions accepted at submission; existing legacy records retain a null owner and empty consent list. Collection names remain unchanged.

Application document and consent subdocuments disable Mongoose version keys like
their parent. This keeps transaction abort/retry restoration from assigning an
undeclared `__v` under `strict: 'throw'`; domain concurrency uses `version`.

`pet-care.model.js` adds owner-declared care fields, private address access notes
and durable `PetCareCommand` replay without renaming existing collections.
`notification.model.js` defines recipient/role-scoped notifications/event replay.
Provision registered collections/indexes with the explicit deployment command.
`sitter-public-profile.model.js` stores separately submitted public profile content,
its review state/version, immutable command replay results and content-hash audits.
It does not publish application experience or repurpose AI matching profiles.

`application-mail.model.js` owns the new `application_mails` collection. One
record per application/version stores an encrypted verified recipient snapshot,
provider operation id, bounded attempts, lease and safe delivery state. It does
not contain application documents or interview notes. Existing collections are
unchanged; deployment index provisioning registers this model explicitly.

`product.model.js` defines `Product`, `ProductCart`, `ProductOrder`, `ProductCustomerRefusal` (one record per refused order, order id unique; a customer's refusal count is the number of their records) and the `ProductCounter` used for order codes, with default collection names (`products`, `productcarts`, `productorders`, `productcustomerrefusals`, `productcounters`). `ProductOrder` also keeps delivery and return details (`deliveredAt`, `carrierReturnReason`, `returnReason`, `returnNote`, `returnedAt`, `refundMarked`) and each order line the `resellableQuantity` set when a return is confirmed. The new collection is created with the deployment index command. `GoodsReceipt` (collection `goodsreceipts`) is one delivery recorded by the shop: a code (`PN-0001`, no upper limit) and its `number`, the supplier (id and name as it was), the day, the recorder (id and name), the lines (product id, code and name as they were, received, accepted, rejected, reason), the totals, and the `idempotencyKey` and `requestFingerprint` of the save (D-218; unique per recorder and key). It is never edited or deleted, so it has no `version`; its `number` and `code` are unique. `Supplier` (collection `suppliers`) holds a supplier of the shop: name, `nameKey` (the name as compared for uniqueness, under a unique index), contact name, ten-digit phone, email, the `productIds` it supplies, `status` (`ACTIVE`/`STOPPED`) and `version`; it is created with the deployment index command like the other product-sales models. `Product.detailsVersion` guards edits made in Product Management; the stock `version` is separate because every order or return changes stock. `ProductCounter` also holds `PRODUCT_CODE`, the last `SP-xxxx` number. `sellingPrice`, stock and totals are integer VND/units; sellable quantity is derived (`stockOnHand - quantityHeld`). Order lines copy code, name and price at order time. Provision through the deployment index command like other runtime models.

Legacy matching models preserve historical artifact bytes, evidence and review
versions for storage compatibility. The runtime ranker reads the approved
weights from `SitterRankingPolicy`. Employee offers keep private feature snapshots; accepted visits
retain the actual assignee snapshot. Existing collection names remain unchanged.

`employment-document.model.js` adds encrypted immutable application contracts, a
transactional document counter and command replay without renaming legacy payroll
collections. EmploymentContract adds the signed document reference, generated code,
contractual schedule and fixed allowance; PayrollStatement snapshots identity and
reference for print. New collections are created by existing deployment indexing.

EmploymentContract.workScheduleMode SELF_REGISTERED and minimumWeeklyMinutes preserve minimum-hours terms without copying operational availability into a signed contract. Existing fixed schedule records and collection names are unchanged.

SitterApplication.applicantParticularsCiphertext optionally retains submitted DOB/identity under existing AES-GCM protection, select:false. Legacy hashes remain unchanged; no plaintext or invented identity backfill.

SitterApplicationAudit supports APPLICATION_UPDATED, retaining original submission fingerprint separately from versioned owner-edit replay. No collection name changes.

`avatar.model.js` stores bounded JPEG blobs/version/tombstones in `profileavatars` (`user:<userId>`, `pet:<petId>`, and `pet-vaccination:<petId>` for owner-only pet vaccination book photos); User/Pet collection names and projections remain unchanged. Sitter application document types add IDENTITY_FRONT/IDENTITY_BACK/PORTRAIT while preserving legacy IDENTITY.

`ProductOrder` giữ collection `productorders`, thêm channel ONLINE/COUNTER; legacy thiếu channel vẫn đọc như online. Quầy cho phép customerId vắng, snapshot người tạo/tên khách, audit cashPayment, completedAt/cancelledAt, tierDiscount=0. Index unique theo counterCreatedBy/key riêng kênh quầy và index hàng đợi channel/status/date cần provision bằng lệnh deployment hiện có trước writers. Không đổi index customer/key cũ; key quầy được namespace/hash riêng, DH dùng chung ProductCounter.

EmploymentContract adds optional supersededAt/supersededBy/supersededReason metadata for an explicitly corrected erroneous future version. Current-contract selection excludes superseded rows; historical contract IDs/versions remain intact. No index or native validator is changed.

`customer-tier.model.js` identifies the customer tier, policy, run and staged
result collections. The tier document uses the customer account ID as its key.
Goods receipt stock history uses the additive multikey compound index `lines.productId, createdAt descending, _id descending`; it preserves immutable receipts and the existing unique code/number/recorder-operation indexes. Provision explicitly with the reviewed release; runtime reads do not create it.

`user.model.js` embeds the optional hidden (`select: false`) `emergencyContact` subdocument (`name`, `phone`, `relationship`) directly inside the existing `users` collection for one-to-one customer profile reads/updates without adding a separate collection.

`pet-care.model.js` adds additive `vaccinationStatus` (`UNKNOWN` default, `COMPLETE`, `NOT_COMPLETE`) and optional `lastVaccinationDate` (`YYYY-MM-DD`, Vietnam calendar date) fields directly on `Pet` in the existing `pets` collection while preserving `careProfile` entries for legacy records.

`service-workflow-version.model.js` defines only immutable history in serviceworkflowversions, unique serviceId/revision. Bounded draft/current live on services; snapshots/results live on visits. Existing caremediabindings accepts namespaced workflow kinds without changing its primary and visit/kind uniqueness. No execution/task/evidence collection is introduced.


The optional AuthSession Web Push subscription follows the existing session TTL.
Two partial indexes support sole endpoint ownership and worker claims.
See [Web Push storage plan](../../../doc/database/pwa-web-push.md).

`product.model.js` also registers `FaultyProductClaim` in `faultyproductclaims` (`KN-0001` via `ProductCounter` `FAULTY_CLAIM_CODE`): customer faulty/wrong-product claims with private image IDs, Sale Staff inspection notes, Admin exchange/refund/reject decisions, and single-use `EXCHANGE_SENT` audit fields. `SystemSettingVersion` (`system-setting-version.model.js`) adds optional `valueDays` for `FAULTY_PRODUCT_REPORT_DAYS`.

New faulty-product claims can snapshot the order line's `unitDiscountVnd`. An
Admin refund decision persists `refundAmountVnd` and `compensationAmountVnd`
under the existing order and claim guards. Both fields use integer VND. Old
approved claims keep their stored amounts. Older pending claims are checked
against the order line at decision time.

Visit withdrawal requests, reviews and customer cancellations use the existing
`employeescheduleevents` audit history. Each cancelled visit has a row for lookup
by visit ID, while the finance event remains the authoritative booking-cancellation
record. `visit_change_audit_page` indexes only the audit event types and supports
newest-first keyset pages. The original access-note audit and its index remain usable.

The existing `notifications` document owns a visit event's email delivery state.
The worker resolves a current verified email from `contacts`, sends after commit
and stores only the delivery outcome. `visit_email_due` indexes only rows with
pending work or a send lease. Terminal states remove the due time. A stale lease
is marked unknown without re-sending an email whose acceptance is unclear.

`SystemSettingVersion` (`systemsettingversions`) keeps all versioned setting keys
(`SERVICE_CATALOG_VISIBLE`, `PICKUP_FEES`, `FAULTY_PRODUCT_REPORT_DAYS`,
`BOOKING_SCHEDULE_LIMITS`) in one polymorphic collection with no additional
collections or indexes. Point-in-time reads sort by `effectiveAt: -1` alone to
use the existing `{ key: 1, effectiveAt: 1 }` unique index without an in-memory
sort. Legacy databases whose native validator only allows
`SERVICE_CATALOG_VISIBILITY_CHANGED` require an explicit additive enum upgrade
via `upgrade-system-setting-validator.js`; see
[system settings storage](../../../doc/database/system-settings-storage.md).

`SitterApplication` (`sitterapplications` in `sitter-application.model.js`) adds optional `familyAndMiddleName` and `givenName` string fields (`maxlength: 100`) alongside `displayName` so Option 2 split names persist without adding collections or indexes, keeping legacy records intact.

Embedded `Service.presentation` permits Admin-entered locations without a provisioningRunId; serviceversions owns the Admin provenance. Legacy provisioning tooling retains its required run identifier. See [the location entry contract](../../../doc/architecture/service-location-admin-entry.md).

`product.model.js` also registers `ProductRating` in `productratings`: one rating per delivered or picked-up online order line, enforced by the unique compound index `{ orderId: 1, productId: 1 }`. Ratings have lifecycle `SHOWN -> HIDDEN -> SHOWN`; hidden ratings record `hiddenReason`, `hiddenBy`, `hiddenByName` and `hiddenAt`. Compound indexes support public shown ratings and summaries (`{ productId: 1, status: 1, submittedAt: -1, _id: -1 }`), Admin moderation queues (`{ submittedAt: -1, _id: -1 }`, `{ status: 1, rating: 1, submittedAt: -1, _id: -1 }`), and customer order-line lookups (`{ customerId: 1, orderId: 1 }`). Provision via the deployment index command.

`finance-source.model.js` also registers `ComplaintCounter` in `complaintcounters` (`_id: 'complaint-code:<YYMM>'`, integer `value`) for atomic monthly complaint codes (`KN-YYMM-NNN`, Vietnam timezone). `source-provisioning.js` provisions the partial unique index `unique_complaint_code` on `cases` (`{ kind: 1, code: 1 }`, `partialFilterExpression: { kind: 'COMPLAINT', code: { $type: 'string' } }`) so newly created complaints cannot collide while legacy complaints without a stored `code` remain intact.

`identity.model.js` `Contact.state` takes its values from `constants/contact-states.js`. `SECONDARY_UNVERIFIED` (added 2026-12-07) is the second contact given at Customer sign-up; it is outside both unique partial indexes, so several customers may name the same unproven value. The partial index `contact_secondary_claims` (`{ channel: 1, lookupKey: 1, createdAt: -1, _id: -1 }`, `partialFilterExpression: { state: 'SECONDARY_UNVERIFIED' }`) serves the two claim queries: the newest claim on a value at first OTP login (sorted by `createdAt`, `_id`) and releasing the claims on a value (`updateMany` by `channel` and `lookupKey`); releasing an account's own claim uses the `userId` index. `services/secondary-contact-claims.service.js` keeps the invariant that a live claim never exists beside, or older than, a record owning the value: every writer that creates or verifies an owning contact (sign-up, counter, Admin staff accounts, LOGIN, sitter provisioning, contact change including the replaced value) releases the claims, and a claim is first written as `UNVERIFIED` inside its transaction so a concurrent owner conflicts on `contact_active_unique`. The index is additive and is created by the deployment index command; no data migration is needed because the state is new.

OTP supports an optional, hidden eOTP request ID in the existing `otpchallenges`
collection. The OTP service writes it once after provider acceptance. The
existing unique challenge ID lookup and expiry TTL cover both providers.

storefront-directory.model.js uses a fixed public document in storefrontdirectories. The directory service publishes bounded contact channels and branches in a single version-checked write.
