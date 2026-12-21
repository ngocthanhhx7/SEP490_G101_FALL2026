# Backend — Paw World Care

Xem [quy trình phát hành chính sách tài khoản và OTP](../doc/deployment/account-policy-otp.md)
khi cập nhật nội dung dùng chung cho trang chính sách và các URL HTML công khai.

Các SOP hiện hành và căn cứ theo từng dịch vụ ở [care workflow sources](../doc/care-workflow-sources.md).
`src/constants/service-workflow-drafts.js` chứa 15 mẫu và URL nguồn theo bước;
`services/care/catalog-workflows.service.js` lập kế hoạch/publish qua domain service,
không ghi đè nội dung Admin. Operator `scripts/deployment/provision-workflows.js`
mặc định dry-run; chỉ apply với plan hash, Admin hiện hữu và gate release/backup/restore.
Không có startup seed, collection nguồn riêng hoặc backfill lượt cũ.
`GET /api/v1/services?workflowFor=<id>` trả các bước cho khách xem của phiên bản
đang công bố nếu dịch vụ xuất hiện trong danh mục. Truy vấn thêm dùng `services._id`.

Counter Sale (UC-68) dùng `/api/v1/admin/counter-orders`, chỉ Admin với session/CSRF hiện có. Hằng/giới hạn ở `src/constants/counter-sale-fields.js`, input ở `src/validators/counter-sale.validator.js`; route chỉ ghép controller và services. Xem [hợp đồng API](../doc/api/product-sales-v1.md#counter-sale-uc-68). Test gồm `tests/integration/counter-sale.test.js` và `tests/unit/counter-sale-validator.test.js`. Không cần biến môi trường hoặc provider mới.
Stock List (UC-71) adds read-only Admin stock/history endpoints composed in
`src/routes/product-sales.routes.js`. `src/constants/product-permissions.js` owns
`VIEW_STOCK`; `src/constants/stock-list-fields.js` owns tab keys and the default of the
common low-stock threshold, which `LOW_STOCK_THRESHOLD` sets (D-209). Domain queries stay in `src/services/product-sales/stock-list.service.js`;
stock writes belong to the separate adjustment service below.
`tests/integration/stock-list.test.js` covers AC-32/AC-34, threshold boundaries,
hidden/deleted products, actual order holds, search/paging, receipt projection/day/order,
scoped cursors and unchanged persistence after reads. `tests/unit/stock-list-validators.test.js`
checks filters, bounds and decoded cursor positions. Run them through `npm test`.

Stock Adjustment (UC-95) uses `ADJUST_STOCK` (Admin only), the immutable
`StockAdjustment` model and `/api/v1/admin/stock-adjustments`. Its service commits
the stock update, DC counter and command replay record together without changing
holds or orders. `stock-history.service.js` merges receipt and adjustment history.
`stock-adjustment-fields.js` owns types, reasons and technical bounds;
`tests/integration/stock-adjustment.test.js` and
`tests/unit/stock-adjustment-validators.test.js` cover AC-33/AC-34, concurrency,
rollback, replay, hidden/deleted products, required fields and merged cursors.

Nền Express/Mongoose ESM được khởi tạo ở P02. Node24.22.1/npm11.19.1/Express5.3.0/Mongoose9.11.2 theo [ADR P01](../doc/architecture/p01-runtime-adr-v1.md); dependency dùng phiên bản exact trong manifest/lockfile. User chọn MongoDB Atlas cho runtime, Mongo8.0 replica-set family; isolated tests dùng mongod thật8.0.34. P34 đăng ký auth/OTP khi `AUTH_ENABLED=true`; P07 cung cấp Customer registration UI và runtime REGISTER handler. Booking/payment/care và provider credentials thật vẫn chưa hoàn tất.

## Demo Catalogue

Để mở ứng dụng với tài khoản kiểm thử cho giảng viên và hội đồng, xem [demo năm vai trò](../doc/testing/council-demo-accounts.md).

`GET /api/v1/service-areas` exposes the same demo operational zones as employee
scheduling through `public-service-areas.service.js`. Disabled scheduling returns
`available: false` and an empty list. This catalog is not a ward-boundary registry
or a guarantee that a particular address/time has an available sitter.

HTTP error semantics and safe frontend feedback are documented in
[API errors](../doc/api/http-errors.md). Auth validation uses the error envelope;
account lock is disclosed only after a valid OTP. Checkout reserves each pet's
time across bookings in the same transaction as its shared pet write guard.
Pet/address archive refuses unfinished visits and retains historical snapshots.

The owner-authorized [Hanoi sample population](../doc/testing/hanoi-demo-population-2026-10-30.md)
is provisioned by `scripts/deployment/provision-hanoi-demo.js` after reviewed release,
backup and explicit database confirmation. It creates labelled coursework profiles,
sample contracts and schedules, never contacts, payments or verified outcomes.

Assigned care, recommendation checkout and verified satisfaction collection use
the existing authenticated runtime. See [integration evidence](../doc/testing/care-matching-outcomes-2026-10-30.md).

`node scripts/seeds/demo-services.js` previews the13 sheet offerings; `--apply` only targets
a non-production `*_dev` database. See [approved rules](../doc/requirements/demo-service-catalog-2026-10-30.md).
Customer/CSRF-protected `POST /api/v1/pricing/basket-quotes` validates owned pets and snapshots
one combo/order fee across all rows. An estimate does not create bookings or collect payment.

Reviewed production releases can run `scripts/deployment/provision-demo-catalog.js`.
It defaults to dry-run; `--apply` requires `CONFIRMED_CATALOG_KEY` and
`CONFIRMED_CATALOG_DATABASE` matching the approved catalog and configured database.
Take a backup first. The provisioning service preserves Admin versions and historical
snapshots, records its run and is idempotent; it creates no users or contracts.

The opt-in [checkout and employee scheduling API](../doc/api/employee-scheduling-checkout.md)
composes quote-to-booking snapshots, fifteen-minute prepay intents, care-plan finalization,
self-registered areas/shifts, durable invitations and customer-confirmed directed rescheduling.
`src/services/employee-scheduling/` owns these employee adapters; `jobs/employee-dispatch.job.js`
owns worker lifecycle. Provision storage before enabling the documented flags.
`src/services/maps/` owns Google/Vietmap address search; commercial route adapters remain in
`sitter-matching/`. See [Google Maps / Vietmap configuration](../doc/deployment/google-goong-maps.md).

## Chạy và kiểm tra

Từ backend, npm ci --ignore-scripts; điền URI Atlas và MONGO_DB trong .env local rồi npm start (npm run dev cho watch). Config thiếu/sai dừng trước listen. Không commit .env hoặc bất kỳ .env.* ở bất kỳ depth nào; chỉ .env.example chứa placeholders được push. Không force-add env hoặc đưa credential thật vào example.

```powershell
npm run lint
npm run test:unit
npm run test:integration
```

Jest uses `tests/unit/setup.js` and `tests/integration/setup.js` to apply the
10-second unit and 180-second integration deadlines in each test environment.
The root-only `testTimeout` option does not apply inside a multi-project entry;
Mongo startup and unreachable-database checks must use the integration deadline.

GET /health chỉ liveness process/HTTP; GET /ready cần DB connected+ping,503 khi draining/mất DB. Readiness không chứng minh full provider/business flow. Auth routes chỉ mount khi được bật tường minh; REGISTER uses the transactional P07 handler when auth is enabled. Source JS không transpile nên không có build script giả. Jest ESM VM Modules có warning; integration dùng MongoDB replica set riêng, không đụng DB hiện có của user.

## Trách nhiệm

Employee payroll is composed at `/api/v1/payroll` when authentication is enabled. Services in
`src/services/payroll/` own approved gross contract terms, immutable service credits, salary
assessments and advance/payment audit. `models/payroll.model.js` owns persistence; explicit storage
provisioning is `scripts/migrations/payroll-storage.js`. See
[approved employee policy](../doc/requirements/employee-payroll-2026-10-30.md). Legacy partner
earning/settlement history must not be used as employee wages.

Approved payroll corrections live in `payroll/payroll-adjustment.service.js`; the
[adjustment API](../doc/api/employee-payroll-adjustments.md) records separate supplements and
agreed reconciliations with immutable original statements and shared transfer-reference claims.

P22 exports a scoped operational board service and [visit board router](src/routes/visit-board.routes.js) for P34 composition. It uses the P21 eligibility evaluator inside the guarded mutation callback. The repository must implement the real transaction/eligibility/day guards, CAS and atomic audit/outbox; synthetic tests do not supply production storage. No global registry/runtime/manifest is changed. See [P22 handoff](../doc/deployment/p22-visit-board-handoff.md) and [integration proposal](../doc/api/p22-visit-board-integration-proposal.md).

| Đường dẫn | Nội dung |
| --- | --- |
| src/server.js, runtime.js, app.js | Startup, lifecycle và app factory; validate/connect trước listen |
| src/config/ | Env validation, Mongoose topology/connect, fail-closed ports, provider composition |
| src/routes/ | Module registry/health/auth; P16 applications and P17 catalog/price/settings exports await P34 registration; auth/OTP only mount when enabled |
| src/middlewares/ | Request ID, safe errors, session/role gates; Admin kế thừa Staff, không Customer |
| src/validators/ | Domain validator entry point; schema/object auth do modules/P01 |
| src/controllers/ | HTTP orchestration mỏng |
| src/services/providers/payos/ | payOS provider boundary and isolated webhook receipt processing; signature verification and atomic receipt/state/outbox writes use injected ports; route wiring remains separate |
| src/services/ | Health/readiness, unit-of-work, synthetic seed, P06 OTP/session/contact crypto, P07 transactional Customer registration, P10 account filters/decisions, P16 application/review and Sitter status, P17 catalog/price/settings; P11 SMTP, eOTP for PHONE OTP |
| src/models/ | P06 User/identity records, P10 account decision audit; P16 Applicant, Sitter status, private documents and audit/quota; P17 immutable service/policy, price and setting versions/audit |
| src/constants/, src/jobs/ | Placeholder cho constants/jobs thực |
| scripts/seeds/ | Admin LOCKED synthetic, unique/idempotent, không credentials/login |
| scripts/migrations/ | Placeholder; chưa rollout migration/index production |
| tests/unit/ | Controlled DB/session doubles, config/errors/ports/roles/limiter/registry |
| tests/integration/ | Isolated Mongo tests for runtime, auth/registration and P16 application lifecycle; providers use explicit test adapters |
| tests/fixtures/ | Placeholder; code tests chỉ synthetic |

The isolated payOS webhook service accepts the WBS-044 verifier and a repository port. The repository
port must deduplicate the verified receipt and atomically commit the payment or reconciliation state
together with one `PaymentVerified` or `PaymentReconciliationRequired` outbox event. A provider
`transactionDateTime` without an offset is retained as the original string until payOS timezone
semantics are confirmed; it is not converted using the host timezone.

route → middleware/validator → controller → service → model. Role gate không thay object ownership/serializer/CSRF/authEpoch server. P10 mounts `/api/v1/users` only when authentication is enabled; list/detail/decision routes require Admin and writes require CSRF. Search, role/state filters, signed cursor pagination and masked contact projections run on the server. Lock/unlock increments `authEpoch`, revokes sessions and appends an audit record in the same transaction. `AUTH_ENABLED=false`, `EMAIL_ENABLED=false` and `EOTP_ENABLED=false` are defaults. When OTP is enabled without a configured provider, contact delivery remains fail-closed. Nodemailer only creates a transport after email is enabled; app startup does not send email/SMS. There is no durable outbox/business lock/financial calculation, and payment/saved state is not faked.

Seed chỉ NODE_ENV=development, ALLOW_DEV_ADMIN_SEED=true và database *_dev rồi npm run seed:admin. Mặc định false; không seed Atlas thật chỉ để kiểm tra kết nối. Fixture không active/Contact/password/OTP/session; không đóng AUTH-BOOTSTRAP Admin thật. [Runbook](../doc/deployment/p02-backend-runbook.md), [handoff](../doc/deployment/p02-handoff.md) và [P01 API](../doc/api/p01-api-permission-contract-v1.md) ghi gates và checks.

P16 keeps Sitter operational suspension separate from `User.state`, so suspension preserves authentication and history access. P21 must check `SitterStatus` before creating an offer. Private owner image upload/read is now an opt-in runtime module: it requires `AUTH_ENABLED=true` and a validated `R2_ENABLED=true` configuration, keeps objects private, verifies decoded PNG/JPEG bytes, binds retries to an owner-scoped idempotency key, and enforces a Mongo-backed per-user quota. The route admits four requests, while Sharp processing is limited to one concurrent decode; each body/output is capped at 5 MiB and decoded pixels at 4 million. It is intentionally separate from applicant documents, care evidence and public images; those workflows still require their own authorization and retention contracts. See [the R2 runbook](../doc/deployment/aws/r2-private-media.md). Admin mutation remains fail-closed until the session adapter supplies CSRF.

P11 dùng SMTP theo lựa chọn của user. [Runbook email](../doc/deployment/p11-email-runbook.md) ghi env, kết quả nội bộ, retry và giới hạn delivery. Runtime dùng Nodemailer 10.1.1; `EMAIL_ENABLED=false` giữ provider fail-closed. eOTP xác minh OTP điện thoại qua API server. Luồng email tiếp tục dùng SMTP. [Runbook OTP](../doc/deployment/account-policy-otp.md) ghi cấu hình, kiểm thử và các bước phát hành.

P17's service catalog (WBS-019), service price (WBS-020), and system settings (WBS-021) modules are exported from their route files for P34 composition. P34 must provide the service existence, active-price, and catalog-visibility ports and register the modules; none changes app.js or the shared route registry. Service, policy, price, and setting changes use immutable effective-dated versions with an actor and audit record. Prices are nonnegative safe integer VND values; fractional values are rejected without a rounding calculation. Catalog visibility defaults to disabled. The catalog exports a booking snapshot for new bookings to copy and never updates existing bookings. Real booking integration remains pending.

P42 exports `createDirectedBookingProposalService` from
`src/services/booking-proposals/directed-booking-proposal.service.js` and the
Customer-only `createDirectedProposalRouter` from
`src/routes/directed-proposal.routes.js`. Proposal creation reads availability
through an injected port and stores a pending Customer confirmation; the
confirm command uses an expected version, idempotency key, expiry check and an
atomic repository command before creating a pending sitter offer. The route is
export-only so P34 can wire the real booking, payment and offer repositories;
fixtures do not prove that integration. Multi-visit prepay must report a
verified payment before the offer command is allowed.


Public contact form: `POST /api/v1/contact/messages` sends a consented request to the server-configured `CONTACT_INBOX_EMAIL`, through the existing SMTP system-email adapter. Set the real inbox in local deployment configuration and enable/configure `EMAIL_ENABLED` and SMTP. It never uses a visitor-supplied destination, sends an automatic reply or stores submissions in MongoDB. Three attempts/IP/hour and same-origin checks apply; missing configuration fails closed. A 202 response means SMTP acceptance, not guaranteed mailbox delivery. Unknown delivery outcomes are reported separately to avoid automatic resend. See `doc/deployment/public-figma-alignment-handoff.md`.

Service catalog runtime: createApp mounts the existing catalog, price and visibility modules against MongoDB. See doc/deployment/service-catalog-live-handoff.md. For the owner-authorized initial three services, run node --env-file-if-exists=.env scripts/seeds/service-catalog.js (dry run), adding --apply to provision once; later Admin changes are preserved. This offline migration does not create an Admin account.


## Customer care runtime

`services/sitter-management.service.js` owns Staff/Admin sitter directory filters,
snapshot reports and operational details at `/api/v1/sitter-management`. It preserves
legacy collections, excludes private documents/contacts/locations/payroll amounts,
and separates coursework fixtures from real profiles. Existing application commands
remain responsible for audited Admin suspension/reinstatement. See
[API contract](../doc/api/sitter-management.md).

Pet/address management, booking history and durable notifications are composed
in runtime. See [Customer flow checks and release gates](../doc/testing/customer-flow-completion-2026-10-30.md)
for APIs, storage provisioning and remaining care/AI integration boundaries.

## Đăng ký email và phiên ghi nhớ

Xem [luồng đăng ký, chính sách được duyệt và giới hạn tiếp nhận hồ sơ](../doc/testing/p34-registration-email-and-session.md). Đăng ký dùng OTP email; đăng nhập hỗ trợ OTP email và SMS cho liên hệ đã xác minh. SMS cần provider phía server được cấu hình và bật. Xem [kiểm tra giao diện và luồng đăng nhập](../doc/testing/login-email-sms-refresh.md). Tùy chọn ghi nhớ dành cho Customer/Pet Sitter tối đa 30 ngày; đăng xuất thu hồi phiên phía server.


## Báo giá backend và gợi ý sitter

Trạng thái dữ liệu, nhãn hài lòng đã chốt và kế hoạch nối nguồn nghiệp vụ:
[AI real data 30/10/2026](../doc/testing/ai-real-data-2026-10-30.md).
Offline collection/quarantine, OSM audit và training có provenance nằm ở
[scripts/ai](scripts/ai/README.md); không chạy từ Express startup.


Matching tại src/services/sitter-matching bật bằng AI_ENABLED=true (cần auth); pricing tại src/services/pricing độc lập với AI. Xem [API, MongoDB local, seeds và cách test](../doc/api/ai-pricing-matching-v1.md). Dữ liệu giống/traits do script seeds/ai.js nạp tường minh, không tự seed khi server chạy. Node 24.22.1/npm11.19.1; local Mongo8.0.34 replica-set tại27018, không ảnh hưởng Mongo8.2 tại27017.

## Tiếp nhận hồ sơ Pet Sitter

Runtime đã mount sitter-applications khi auth bật. Nộp hồ sơ yêu cầu phiên Customer, CSRF, email đã xác minh thuộc phiên, ảnh READY thuộc cùng owner và consent terms/privacy được kiểm tra trong transaction. Hồ sơ mới lưu ownerUserId; Admin duyệt nâng quyền cùng user và tăng authEpoch. Giấy tờ dùng applicant-documents với tiền tố applicant-documents/ và collection/quota riêng trong bucket R2 dùng chung (JPG/PNG, 5 MB, quota 20 ảnh/tài khoản); SITTER_DOCUMENTS_ENABLED chưa bật thì intake báo chưa mở. Khi bật, mặc định kế thừa R2_*; bốn biến SITTER_DOCUMENTS_R2_* chỉ dùng khi cần ghi đè đầy đủ cho cấu hình cũ. Không tự seed policy, tạo tài khoản hay bật provider. Xem [bằng chứng và giới hạn](../doc/testing/registration-sitter-flow.md).

## Product sales

Customer shop (catalog, cart, product orders) is off unless `PRODUCT_SALES_ENABLED=true` with `AUTH_ENABLED=true`. `npm run seed:products` remains the original nine-product development fixture. The reviewed deployment command `scripts/deployment/provision-storefront-catalog.js` adds those nine plus 20 owner-supplied legacy sample products without replacing existing records. It requires explicit catalog/database confirmation for apply, after backup. Admin and Sale Staff can handle delivery, returns, pickup and payment recording. Cancellation requires Admin. Online payment and tier discounts are outside the current shop flow. See [product sales API](../doc/api/product-sales-v1.md) and [storefront plan](../doc/ui-ux/storefront-integration-2026-11-04.md).

Home-care coverage is managed through Admin service areas and a versioned source registry. See [coverage contract and rollout](../doc/api/home-care-coverage.md).

Service Workflow extends Services, checkout snapshots, Sitter execution, private media, Customer reports and Staff monitoring. Read [API](../doc/api/service-workflows.md) and [storage plan](../doc/database/service-workflow-plan.md). Development history provisioning and 13 DRAFT seed proposals are explicit; no production migration/publication occurs at startup.

JOB-06 dùng services/employee-scheduling/daily-travel.service.js để tính lịch ngày, lưu vào sitterdayplans và kiểm tra lại nguồn trước khi hiển thị. Xem [quy trình JOB-06](../doc/testing/job06.md).
