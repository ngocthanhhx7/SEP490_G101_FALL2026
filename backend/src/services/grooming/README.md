# Shop grooming booking (UC-58)

Customer reads options, slots and deterministic quotes, books an appointment,
reads their own appointments (including upcoming ones for the dashboard) and
cancels a booked appointment at no charge until two hours before it starts
(GBR-40). The runtime is explicitly gated by
`GROOMING_BOOKING_ENABLED=true`, authentication, configured shop address and
provisioned storage. Public catalog DTOs expose the runtime capability; the
frontend hides shop booking actions while disabled, retaining eligible home care.

| File | Responsibility |
| --- | --- |
| `grooming.service.js` | Customer authorization, API orchestration and the `pickupMapEnabled` display flag in options. |
| `grooming-shop-services.service.js` | Current FACILITY services in Vệ sinh/Làm đẹp with active version, published policy, price and approved pricing policy. |
| `shop-shift-source.service.js` | Explicit employee-registered SHOP windows, current verified FULL_TIME contract, service/species/weight/trait capability, leave, home/shop/block occupancy and ordinary day/week hours. Legacy windows mean HOME. Bounded roster reads fail explicitly on overflow. |
| `grooming-reservation.service.js` | Distinct employee matching for simultaneous pets, each employee eligible for that pet's complete duration and selected services. Counts per hour alone are insufficient. |
| `grooming-slots.service.js` | Preview hourly start times using the same matching; partial-duration availability cannot create an impossible booking. Final booking rechecks everything. |
| `grooming-pet-occupancy.service.js` | Bounded shop appointment read for listing slot previews. An overflow requires roster review. |
| `grooming-pricing.service.js` | Current approved per-pet/per-service prices in the booking transaction, integer VND and floor tier discount. Common product checkout eligibility supplies approved tier version and holds. No AI pricing or invented surcharge/tax. |
| `grooming-discount-hold.service.js` | Compatibility adapter to common checkout eligibility; no copied financial rule. |
| `grooming-booking.service.js` | Transactional price/ownership recheck, pet guard, shared employee guards, customer cancellation (free until 2 hours before start) and embedded reservation/receipt. Owner-scoped reads hide staff identities, receipts, care evidence and payment internals. |
| `grooming-payable.service.js` | Single authoritative R3 payable calculator (`calculateGroomingPayable`) for shop appointments: sums READY pet prices and agreed surcharges, applies floor tier discount to READY service subtotal (0 when `discountBlockedReason` is set), adds pickup fee, subtracts applied counter prepayment and shop-only `paidVnd` (`remainingDueVnd = max(0, grossTotalVnd - prepaidAppliedVnd - paidVnd)`), excludes STOPPED/CANCELLED pets (0 when no pet is READY), and keeps tips separate (never debt). |
| `grooming-refund.service.js` | Shared counter-prepaid outside-PWC accounting refund helper (`groomingPetRefundPrices`, `recordCounterGroomingRefunds`) used across customer cancellation (>= 2h), staff cancellation, refused surcharge, and safety stop while enforcing paid caps and GBR-53 pickup-fee retention rules. |
| `grooming-surcharge.service.js` | Reads approved non-WEIGHT `PricingPolicy.rules` for a pet's booked shop services and computes deterministic integer VND check-in surcharges using `calculateQuote` (MAX per `exclusiveGroup`, GBR-20). Rejects any surcharge code outside the approved pricing table. |
| `grooming-unpaid.service.js` | GBR-11 shared Customer payment hold, exact MongoDB `$expr` filter (`groomingUnpaidMongoFilter`), and remaining-due calculator (backed by `calculateGroomingPayable`): refuses new home or shop bookings when a handed-back grooming appointment still has an unpaid amount (excluding tip), and filters the Staff `unpaid` (`Chưa trả`) tab before `limit()`. |
| `grooming-no-show.service.js` | GBR-40 fixed rolling 12-month no-show counter (based on `noShow.at`) and MSG160 online-booking limit check (> 2 no-shows blocks online UC-58 only, never counter UC-96). |
| `grooming-pet-notes.service.js` | Shared bounded MongoDB `$slice`/`$size` reader for `Pet.groomingNotes` (latest 5 hot notes for `listWork`/Staff views and newest-first 20/page history reads without loading unbounded arrays). |
| `grooming-staff-resolution.service.js` | Staff Grooming Appointments (R3 22.2.1, UC-59) date/tab list (`today`, `in_progress`, `ready`, multi-day `unpaid`) with derived 9 display statuses, detail lookup with latest 5 pet grooming notes, paginated note history, and check-in surcharge options, 2-hour-lead pickup recording (`Đã đón`, MSG174), per-pet check-in with photos/condition/surcharge consent/sitter assignment (MSG143), pre-start sitter reassignment, scoped check-in photo reads, Staff free cancellation, and 30-minute post-slot no-show recording. Counter-paid no-shows retain the prepayment (including any pickup fee) minus existing grooming refunds in `RECORDED`, `APPROVED`, `TRANSFER_PENDING`, or `PAID` state. Counter-paid no-shows remain paid with zero due. Invalid prior refund amounts or a refund total above the payment block no-show recording for reconciliation. Historical `GROOMING_NO_SHOW` refunds remain visible and count toward the paid cap. |
| `grooming-hand-back.service.js` | Staff Grooming Pick-up and Payment (R3 22.2.2, UC-60): hand-back summary, cash collection with change calculation (MSG139), PayOS VietQR payment intent creation (MSG32 on failure) and idempotent webhook settlement, reconciliation receipt (`payments` `RECONCILIATION_REQUIRED`) + immediate outside-PWC accounting refund (`refunds` `PAYOS_LATE_PAYMENT`) deduplicated by appointment + `providerTransactionReference` when verified PayOS transfers arrive for cancelled/expired/already-paid QR codes, per-sitter tip tracking separate from payroll and debt, per-pet hand-back confirmation, appointment closing (`HANDED_BACK_PAID` / `CLOSED_NO_CHARGE`, MSG140), unpaid debt recording (`NOT_PAID`, MSG161) and settlement from `Chưa trả`, and home delivery confirmation (`Đã trả`, MSG175). |
| `grooming-sitter-work.service.js` | Pet Sitter Grooming Work (R3 22.3.1, UC-91): lists the signed-in sitter's SHOP shifts and only pets assigned to them (with latest 5 notes), paginated pet note history for the assigned sitter, handles Start (`IN_PROGRESS`), Ready (`READY`, MSG144), Safety Stop (`STOPPED`, required reason saved to `Pet.groomingNotes`, immediate counter-prepaid refund, MSG145), idempotent bounded free-text Pet Profile notes (max 5 per pet per open appointment, MSG51), and single idempotent customer pickup notification once all pets finish. |
| `grooming-appointment-code.service.js` | Independent GR sequence; failed transactions may leave harmless gaps. |
| `grooming-storage.service.js` | Explicit additive provisioning of appointments and counters only; runtime does not create indexes. |
| `grooming-demo-seed.service.js` | Development-only synthetic shop fixtures, never production employment evidence. |

Only two new collections are justified: `groomingappointments` owns at most ten
embedded pets, each reserved employee and a single immutable idempotency receipt;
`groomingcounters` owns the independent appointment sequence. An hourly held count
would duplicate these reservations, and a separate one-to-one command would
duplicate the bounded receipt. Unique code and receipt-key indexes protect replay.
Existing employee/pet guards serialize competing home/shop work, window removal,
capability reduction and contract changes. Source collection names are preserved;
there is no live drop or destructive migration. See the
[storage and rollout contract](../../../../doc/api/grooming-reservations.md).
Confirmation and staff reassignment use the shared pet occupancy reader under
`Pet.bookingGuard`. They check visits and each pet's own appointment interval
through both online and counter entry points. Late reassignment uses its actual
service window when it extends past the booked slot.

Without authoritative shop coordinates/travel evidence, an employee with a home
visit on the same local day is excluded from shop reservations. This is an explicit
travel-verification gate; the system does not assume zero travel or invent a point.

UC-58 ends at BOOKED. Shop check-in, service execution, staff cancellation/release
and payment require their respective use cases and must recheck reserved employee
eligibility. This change does not claim these future actions are operational.
Released pets and terminal appointments cease occupying time through the canonical
appointment states; no second counter must be repaired. The initial receipt remains
unchanged for an old command replay even if the appointment later evolves.

Additional financial, schedule, and audit capabilities in this module:
- `GET /api/v1/grooming/staff/facility-schedule` merges `GROOMING` appointments and `FACILITY` `VISIT_BASED` bookings read-only for the `Lịch tại cửa hàng` dashboard without collapsing underlying collections.
- `grooming-surcharge.service.js` fails closed (`PRICING_POLICY_UNAVAILABLE`) when a pinned pricing policy/version is missing instead of substituting newer rules, and check-in persists surcharge consent evidence (`surchargeReason`, `surchargeConsentMethod`, `surchargeBeforeVnd`, `surchargeAfterVnd`, policy/price versions, actor) and writes `SURCHARGE_CONFIRMED` / `CASH_PAYMENT_RECORDED` audit events.
- Customer appointment views include `payable`, `shopPayments`, `refunds`, and honest `invoiceStatus` (`NOT_DUE` / `PENDING_PROVIDER_CONFIG`). See `doc/api/billing-documents-and-service-booking-v1.md`.
