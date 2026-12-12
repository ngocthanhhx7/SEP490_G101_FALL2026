# Billing Documents, Financial Transparency & Service Booking Architecture (v1)

## 1. Separation of Four Core Operational Dimensions

1. **Booking Channel (`createdChannel`)**: `ONLINE` (customer self-service) vs `COUNTER` (staff/sale-staff assisted walk-in or counter intake without requiring customer login).
2. **Service Location (`serviceLocation`)**: `HOME`, `FACILITY`, `OUTDOOR`.
3. **Execution Workflow (`executionWorkflow`)**: `GROOMING`, `VISIT_BASED`, `PRODUCT_SALE`.
4. **Financial & Document Lifecycle (`paymentState`, `invoiceStatus`)**:
   - Quote / Estimate (`Quote snapshot`)
   - Payment Confirmation Receipt (`Phiếu xác nhận thanh toán` — internal evidence of collected cash/VietQR/refund allocations, printable in 80 mm thermal and A4 formats)
   - Electronic Invoice (`Hóa đơn điện tử` — gated by tax configuration and provider integration; never simulated locally with fake QR/VAT headers).

## 2. Backend Contracts & Endpoints Added/Extended

### 2.1 Billing Documents Hub (`/api/v1/billing-documents`)
- `GET /api/v1/billing-documents`:
  - Query filters: `sourceType` (`ALL | BOOKING | GROOMING | PRODUCT_ORDER`), `channel` (`ALL | ONLINE | COUNTER`), `paymentState`, `invoiceState`, `from`, `to` (Vietnam `+07:00` date bounds), `search`, `page` (`1..200`, default `1`), `limit` (`1..50`, default `30`).
  - Pre-limit filtering & bounded batch scan: pushes channel, date range, payment/invoice predicates, `RECONCILIATION_REQUIRED` target IDs, and text search down to MongoDB before iterating `_id`-sorted cursor batches (`batchSize=200`, `maxScanBatches=25`, `scanTimeBudgetMs=4000`) so older `PAID` records beyond the newest 80 records remain searchable and filterable while `summary` (`totalCollectedVnd`, `totalRefundedVnd`, `netCollectedVnd`, `matchedCount`, `displayedCount`, `truncated`) reflects the full filtered result scope and `pagination` (`page`, `limit`, `total`, `totalPages`) slices the requested page cleanly.
  - RBAC enforcement:
    - `PET_SITTER`: denied (`403 FORBIDDEN`).
    - `CUSTOMER`: owner-scoped only (`booking`/`grooming`/`productOrder` owned by caller).
    - `SALE_STAFF`: counter-channel bookings/grooming and product orders.
    - `STAFF`: service bookings and grooming documents (product orders excluded unless also `SALE_STAFF`/`ADMIN`).
    - `ADMIN`: full access + summary totals.
- `GET /api/v1/billing-documents/:sourceType/:sourceId`:
  - Returns itemized DTO: `receiptNumber`, `referenceCode`, `executionWorkflow`, `serviceLocation`, `createdChannel`, `customer` (masked phone for privacy), `pets`, `lineItems`, `summary` (`baseVnd`, `surchargeVnd`, `grossVnd`, `comboDiscountVnd`, `tierDiscountVnd`, `pickupFeeVnd`, `orderFeeVnd`, `postCheckInSurchargeVnd`, `totalVnd`, `collectedVnd`, `refundedVnd`, `remainingDueVnd`, `tipVnd`), `payments`, `refunds`, honest `invoice` status (`NOT_DUE` / `PENDING_PROVIDER_CONFIG`), and legal disclaimer `PHIẾU XÁC NHẬN THANH TOÁN — KHÔNG PHẢI HÓA ĐƠN ĐIỆN TỬ / HÓA ĐƠN THUẾ`.
  - Cross-customer access returns `404`.
- `POST /api/v1/billing-documents/:sourceType/:sourceId/print-audit`:
  - Records `BILLING_DOCUMENT_PRINTED` into `financesourceevents` with minute-bucket idempotency to avoid duplicate audit rows on rapid re-clicks while capturing format (`thermal-80mm` / `a4`) and actor identity.

### 2.2 Counter Booking Financial Transparency (`/api/v1/counter-bookings`)
- `GET /api/v1/counter-bookings/services` tags services with `executionWorkflow` and `category` for step-by-step category filtering (`Vệ sinh`, `Chăm sóc`).
- `POST /api/v1/counter-bookings/preview` and checkout return itemized totals (`baseVnd`, `surchargeVnd`, `grossVnd`, `comboDiscountVnd`, `tierDiscountVnd`, `pickupFeeVnd`, `orderFeeVnd`, `postCheckInSurchargeVnd`, `totalVnd`, `lineTotalsDigest`) so checkout revalidates not only the grand total but also per-line pricing consistency (FIN-08), while recording `CASH_PAYMENT_RECORDED` audit events and fallback `BK-...` display codes cleanly.

### 2.3 Unified Facility Schedule & Grooming Financial Evidence (`/api/v1/grooming`)
- `GET /api/v1/grooming/staff/facility-schedule`:
  - Aggregates all `FACILITY` work across both `groomingappointments` (`GROOMING`) and `bookings` (`VISIT_BASED`) on a Vietnam local day without mutating either underlying collection.
  - Supports `date`, `workflow`, `stage` (`WAITING | IN_PROGRESS | READY | COMPLETED`), `search`, and `limit`, returning KPI counts, resource lanes, and unified items.
- Check-in surcharge evidence (`POST /api/v1/grooming/staff/appointments/:id/check-in`):
  - Enforces strict pinned pricing policy lookup (`PRICING_POLICY_UNAVAILABLE` rather than silent fallback to newer prices), stores `surchargeReason`, `surchargeConsentMethod`, `surchargeBeforeVnd`, `surchargeAfterVnd`, `surchargePolicyVersion`, `surchargePriceVersion`, `surchargeConsentAt`, `surchargeConsentRecordedBy`, and logs `SURCHARGE_CONFIRMED` and `CASH_PAYMENT_RECORDED` audit events.
- Customer grooming reads include `payable`, `shopPayments`, `refunds`, and `invoiceStatus`, and `listAppointments` supports `upcoming=false` so customers can review completed history and receipts alongside upcoming visits.

#### UC-60 VietQR creation, summary and cancellation

All Staff payment endpoints require an active `STAFF` or `ADMIN` session; mutations
also require CSRF. Amounts are integer VND. Cash collection (`POST /api/v1/grooming/staff/appointments/:id/payments/cash`)
and VietQR webhook settlement return `messageCode: MSG139 | MSG209` (`MSG209` when collecting remaining debt on a `NOT_PAID` or already handed-back appointment; `MSG139` during the `CHECKED_IN` hand-back window). `POST /api/v1/grooming/staff/appointments/:id/payments/vietqr`
keeps the existing `Idempotency-Key` and optional `expectedVersion`, `amountVnd`,
`tipVnd` body. The intent and provider reference are committed before requesting a
payOS link. A key still being created returns `409 COMMAND_PENDING`; a failed
provider request returns `502 GROOMING_VIETQR_UNAVAILABLE` with `messageCode: MSG32`
and retains its cancelled intent for late-payment reconciliation. Clients refresh
the summary after a creation error because the reservation advances the appointment
version.

`GET /api/v1/grooming/staff/appointments/:id/hand-back-summary` adds
`activeVietQr.linkState` (`CREATING`, `READY`, `FAILED`, or `null` for legacy
intents). `hasPendingVietQr` includes unexpired `PENDING / CREATING` intents even
when no `qrCode` is available yet.

`POST /api/v1/grooming/staff/appointments/:id/payments/vietqr/cancel` accepts only
`{ expectedVersion }`; missing/invalid version returns `422 VALIDATION_FAILED`
with `details.field: expectedVersion`. A successful response uses the normal
`{ data, meta }` envelope and includes `appointmentId`, `intentId`, `state` and the
new appointment `version`. It cancels the latest pending intent after confirming
payOS has not received money. A paid link returns 409 with
“Khách đã thanh toán mã này. Bấm Kiểm tra thanh toán.” Provider lookup/cancellation
failure returns MSG32 and keeps the intent pending; stale appointment versions
return `409 VERSION_CONFLICT`. Confirmed cancellations retain the provider reference
with `cancelReason: STAFF_CANCELLED`, so later money is reconciled and refunded in
full once. Cancellation does not alter the appointment's payable balance or tips.

### 2.4 Unified Staff All-Bookings & Itemized Detail (`/api/v1/staff/bookings`)
- `GET /api/v1/staff/bookings` accepts optional `workflow`, `location`, `channel`, `paymentState` (`PAID | PARTIAL | UNPAID | AWAITING_PAYMENT | NO_CHARGE`), and `sortBy` (`startAt | createdAt`) to merge `VISIT_BASED` bookings and `GROOMING` appointments cleanly.
- `GET /api/v1/staff/bookings/:id` and `booking-details.service.js` return itemized `baseVnd`, `surchargeVnd`, `grossVnd`, `discountVnd`, `tierDiscountVnd`, `pickupFeeVnd`, `orderFeeVnd`, `createdChannel`, visit `assignedAt`/`acceptedAt`, and deduplicated allocated `payments[]` (never double-counting basket totals across split counter bookings).

## 3. Compliance & E-Invoice Provider Gate

- No tax rate (0%, 8%, 10%) or VAT invoice template is hardcoded without verified business registration and e-invoice provider credentials under Decree 254/2026/NĐ-CP & Circular 91/2026/TT-BTC.
- When e-invoice provider configuration is inactive, all UI surfaces and API DTOs report `invoice.status = 'NOT_DUE'` or `'PENDING_PROVIDER_CONFIG'` transparently and restrict printout titles to `PHIẾU XÁC NHẬN THANH TOÁN`.
