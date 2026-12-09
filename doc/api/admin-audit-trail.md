# Centralized Admin Audit Trail (`Nhật ký thao tác`)

## 1. Phase 1 Baseline Summary

Baseline verified on `develop` at commit `0c5314409eab8a04d4d63e6c4454327bc799a7ff`:

| Component | Baseline File & Lines | Observed Limitation |
| --- | --- | --- |
| Access Note Audit Constants | `backend/src/constants/access-note-audit.js:1-6` | Only queried 7 event types (`VisitAccessNotesViewed` + 6 `VISIT_CHANGE_AUDIT_TYPES`) |
| Access Note Audit Service | `backend/src/services/care/access-note-audit.service.js:35-37,102-112,149-159,226-232` | Projected only `users.displayName` (no email), defaulted missing `actorRole` to `PET_SITTER`, omitted `actorRole` on `visitChanges` |
| Access Note Audit Validator | `backend/src/validators/access-note-audit.validator.js:3-4` | Role filter limited to `PET_SITTER` and `STAFF` |
| System Settings History | `backend/src/services/system-settings.service.js:63-79,122-127`, `backend/src/services/pickup/pickup-fee-settings.service.js:70-71` | Returned raw `changedBy` ObjectId, capped at 20/50 items, omitted `BOOKING_SCHEDULE_LIMITS` in combined history |
| Audit UI & Settings Tab | `frontend/src/pages/admin/AuditLogPage.jsx`, `frontend/src/pages/admin/AdminSystemSettingsPage.jsx:890-971` | Split history across two screens, defaulted to 7 days, showed `Actor ID` raw ObjectId, lacked detail Drawer and before/after diffs |

## 2. Event Coverage Matrix (15 Domains)

| Domain | Scope / Key Actions | Source Collection(s) | Status | Notes |
| --- | --- | --- | --- | --- |
| Tài khoản (`ACCOUNTS`) | `USER_CREATED`, `USER_LOCKED`, `USER_UNLOCKED`, `USER_ROLES_CHANGED` | `useradminaudits` | `RECORDED` | Before/after for role & lock/unlock; name correction (`correctName`) updates `User` without a dedicated `UserAdminAudit` row (`PARTIAL`) |
| Liên hệ & xác thực (`ACCOUNTS` / Auth) | `CONTACT_LINKED`, `CONTACT_REPLACED` | `account_contact_audit_events` | `PARTIAL` | Contact links/replacements recorded with OTP transaction; failed login attempts & session revocations are not persisted in an audit collection (`MISSING`) |
| Dịch vụ (`SERVICES`) | `SERVICE_CREATED`, `SERVICE_VERSIONED`, `POLICY_VERSIONED`, `SERVICE_PRICE_VERSIONED`, `WORKFLOW_PUBLISHED`, `WORKFLOW_RETIRED` | `serviceversions`, `servicepolicyversions`, `servicepriceversions`, `serviceworkflowversions` | `RECORDED` | Deduplicated by `changeAudit.eventId`; before/after computed from `(serviceId, version - 1)` |
| Đặt lịch (`DISPATCH_CARE` / `FINANCE`) | `BookingCreated`, `CarePlanFinalized`, `BookingCancelled`, `BookingPaymentExpired` | `financesourceevents`, `employeescheduleevents` | `RECORDED` | Booking creation, care plan finalization, cancellation, payment expiry |
| Điều phối (`DISPATCH_CARE`) | `VisitWithdrawalRequested`, `VisitWithdrawalApproved`, `VisitWithdrawalRejected`, `VisitWithdrawn`, `VisitCancelled`, `VisitCancelledByStaff`, `ScheduleProposed`, `CustomerScheduleConfirmed` | `employeescheduleevents` | `RECORDED` | Preserves recorded `actorRole` without defaulting missing role to `PET_SITTER` |
| Chăm sóc (`DISPATCH_CARE`) | `CareSnapshotAcknowledged`, `CareInstructionsVersioned`, `CareInstructionsAcknowledged`, `VisitHandoverConfirmed`, `VisitStaffClosed` | `employeescheduleevents` | `RECORDED` | Operational care checkpoints; telemetry GPS ticks (`TRAVEL_*`) excluded from audit console |
| Nhân sự & hồ sơ sitter (`HR_SITTER`) | `APPLICATION_SUBMITTED`, `APPLICATION_REVIEW_STARTED`, `APPLICATION_ASSESSMENT_SAVED`, `APPLICATION_DECIDED`, `APPLICATION_VIEWED`, `APPLICATION_DOCUMENT_REQUESTED`, `SITTER_SUSPENDED`, `SITTER_REINSTATED`, `DayOffRequested/Approved/Rejected`, `CapabilityVerified`, `AvailabilityChanged`, `WorkAreasChanged` | `sitterapplicationaudits`, `employeescheduleevents` | `RECORDED` | Captures `actorRoles` at event time; excludes applicant ciphertext & private `storageRef` |
| Sản phẩm & kho (`INVENTORY`) | `STOCK_ADJUSTMENT_INCREASED`, `STOCK_ADJUSTMENT_DECREASED`, `GOODS_RECEIPT_RECORDED` | `stockadjustments`, `goodsreceipts` | `RECORDED` | Before/after stock snapshot on `stockadjustments` when recorded |
| Bán hàng (`INVENTORY` / Orders) | Order cancellations & faulty claim decisions | `productorders`, `faultyproductclaims` | `PARTIAL` | Goods receipts & stock adjustments are in centralized audit; order-level status transitions remain in order records (`MISSING` dedicated order audit adapter) |
| Tài chính (`FINANCE`) | `PaymentVerified`, `PaymentAttemptFailed`, `PaymentReconciliationRequired`, `BookingPaymentExpired`, `INCIDENT_REFUND_DECIDED`, `settlementevents` (when `LEGACY_PARTNER`) | `financesourceevents`, `refunds`, `settlementevents` | `RECORDED` | Distinguishes `INTEGRATION` (`PAYOS`) vs `SYSTEM` (`BookingPaymentExpired`) vs `USER` |
| Khiếu nại (`FINANCE` / `DISPATCH_CARE`) | `INCIDENT_REFUND_DECIDED`, `IncidentSuspensionProposed` | `financesourceevents`, `employeescheduleevents` | `PARTIAL` | Refund decisions & suspension proposals recorded; intermediate complaint notes stay in case records |
| Lương & hợp đồng (`PAYROLL`) | `CONTRACT_READ`, `CONTRACT_RECORDED`, payroll statement/advance/adjustment events | `payrollevents` | `RECORDED` | Excludes private `contractReference`, `transferReference`, `settlementConsentReference` |
| Cấu hình (`SYSTEM`) | `SERVICE_CATALOG_VISIBLE`, `FAULTY_PRODUCT_REPORT_DAYS`, `PICKUP_FEES`, `BOOKING_SCHEDULE_LIMITS` | `systemsettingversions` | `RECORDED` | All 4 keys unified with `(key, version - 1)` before/after & distinct `recordedAt` vs `effectiveAt` |
| Truy cập nhạy cảm (`ACCESS`) | `VisitAccessNotesViewed` (UC-90), `VisitContactViewed`, `APPLICATION_VIEWED`, `APPLICATION_DOCUMENT_REQUESTED`, `CONTRACT_READ` | `employeescheduleevents`, `sitterapplicationaudits`, `payrollevents` | `RECORDED` | UC-90 preserved; home access note text is never stored or returned |
| Tác vụ hệ thống (`SYSTEM` / `INTEGRATION`) | `BookingPaymentExpired`, `VisitWithdrawalRejected` (`actorId: 'SYSTEM'`), `PaymentVerified` (`PAYOS`), initial catalog migration | `financesourceevents`, `employeescheduleevents`, `systemsettingversions` | `RECORDED` | Explicit actor classification (`USER`, `SYSTEM`, `MIGRATION`, `INTEGRATION`, `UNKNOWN`) |

## 3. Architecture & Endpoints

- `GET /api/v1/admin/audit-events`
  - Auth: Active `ADMIN` session (`401` unauthenticated, `403` non-admin / synthetic / locked).
  - Query params: `category` (`ALL|CHANGE|ACCESS|SECURITY|ACCESS_SECURITY`), `module`, `action`, `resource`, `outcome`, `role`, `actorType`, `actorId`, `search`, `from` (`YYYY-MM-DD`), `to` (`YYYY-MM-DD`), `limit` (`1..50`, default `25`), `cursor`.
  - Returns `{ items, nextCursor, partialFailures, meta }` with `Cache-Control: private, no-store`.
- `GET /api/v1/admin/audit-events/facets`
  - Returns filter facets (`categories`, `modules`, `outcomes`, `actorTypes`, `roles`, `resources`, `actionsByModule`).
- `GET /api/v1/admin/audit-events/:eventId`
  - Returns `{ event }` for a single normalized audit event (`404` if not found, `422` if malformed).
- Legacy UC-90 compatibility: `GET /api/v1/employee-scheduling/access-note-audit` remains intact.
- Storage profile invariant: adapters query existing collections read-only via `connection.db.collection(name)` without registering new Mongoose models (`drift: []` across all 5 storage profiles).

## 4. Actor Identity & Privacy

- Batch lookup on `users` and `contacts` (AES-256-GCM decrypted on demand for matched page actors only; never logged or stored plaintext in audit collections).
- Adapter pushdown & bounded multi-batch scanning: `actorType`, `role`, `module`, `outcome`, and `action` filters are pushed down to Mongo queries where indexed/typed, and post-filtered sources continue scanning with source-local cursors across bounded batches (`maxScanBatches = 25`, `scanTimeBudgetMs = 4000`) until `limit + 1` matches are found or the source is exhausted (reporting non-fatal `SOURCE_SCAN_LIMIT` in `partialFailures` if a bounded scan hits its ceiling).
- Email search canonicalizes input (`EMAIL`) and computes `HMAC-SHA256` `lookupKey` via `contactCrypto.lookup` to query `contacts` with `IXSCAN` — never decrypts the full `contacts` collection.
- `account_contact_audit_events` is batch-checked for `CONTACT_REPLACED` (`channel: 'EMAIL'`) occurring after `event.occurredAt` to flag `emailChangedSinceEvent: true`.
- Missing historical `actorRole` remains `null` (`UNKNOWN` in UI) — never fabricated as `PET_SITTER`.

## 5. Benchmark & Explain Verification

Measured on isolated `MongoMemoryReplSet` (`8.0.34`, `synthetic_admin_audit_trail`, 3,100+ synthetic events across `employeescheduleevents` and `useradminaudits` plus 45 users with encrypted `contacts`):
- Initial paginated list (`limit=25`): **21 ms**
- Exact email lookup (`search=thanh.admin@example.com`, `limit=25`): **35 ms**
- `contacts` email lookup `explain('executionStats')`: **`IXSCAN`** (no `COLLSCAN`); `contactCrypto.decrypt()` invoked only for the matched page actor(s) (`1` call vs `45` contacts).
- Storage profile check (`node scripts/database/inventory-storage-profiles.js --verify`): **`passed: true`, `drift: []`** across all 5 storage profiles.
