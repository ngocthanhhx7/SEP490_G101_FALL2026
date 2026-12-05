# Missing checkout and completion review

Owner clarification, 16 November 2026: reminders assist the assigned employee;
time passing never proves completion or attendance. The monitor runs independently
of automatic dispatch whenever employee scheduling is enabled.

## Timing and delivery

- Five minutes before the scheduled end: remind the assigned sitter to finish
  the actual work, report and checkout evidence.
- Fifteen minutes after the end without checkout: remind the sitter again.
- Two hours after the end: mark `COMPLETION_REVIEW_REQUIRED` (Cần xác minh kết thúc)
  and notify the sitter, active Staff and Admin.

Each phase persists one bounded marker on the existing visit and writes its
existing scheduling event and in-app notifications in the same transaction.
Workers recheck state and the scheduled end before writing. Restarts, visit
version changes and concurrent workers cannot duplicate a phase. Processing is
bounded to 100 visits per phase per minute, ordered by end/id; delivered visits
are excluded so later batches progress. No additional collection or TTL is used.
The additive `state/endAt/_id` index supports the scan. Release must inspect its
explain plan on a restored database before provisioning; runtime does not create it.

Sitter notifications link to `/sitter/invitations?visitId=...`; the owned execution
endpoint opens the visit directly, independently of assignment pagination.
Staff/Admin notifications open their dispatch workspace with `closureId`.

## Operational close and factual verification

`POST /employee-scheduling/visits/:id/closures` remains Staff/Admin, CSRF protected,
version checked and durably idempotent. It requires an actual check-in, missing
checkout, at least two hours past the scheduled end and a reason. Both presence
and absence of a check-in photo now produce `STAFF_CLOSED`, pending verification.
Neither proves a performed service or authorizes a free charge, lost salary or refund.
The immutable original check-in/photo facts and missing checkout are preserved.

`GET /employee-scheduling/visits/:id/closure` (Staff/Admin only) reads either an
overdue active visit or a closed visit. In addition to `hasCheckInPhoto`, it
returns `checkInPhotoMediaId` (private 64-hex media ID or `null`) and `checklist`
(saved checklist/workflow items with `itemId`, `label`, `status` and optional
`reason`, or `[]` when none were saved). No public image URL is returned; the
check-in photo is read only through the authenticated private image endpoint
(`GET /api/v1/private-images/:id/content`, `Cache-Control: private, no-store`),
with closure access restricted to Staff and Admin. `closable-visits` includes
unverified closed visits. The legacy panel shows at most 50 oldest rows; direct
notification links address other rows, and the Visit Board supplies queue
pagination in its dependent change.

`POST /employee-scheduling/visits/:id/closure-verifications` is Admin only, with
CSRF, current account checks, expected version and idempotency. Required fields:
`expectedVersion`, `outcome`. Optional fields: `reason`, `evidenceReference`,
`reportsComplete` (when supplied, they are still validated: non-blank `reason` up
to 1000 characters, non-blank `evidenceReference` up to 160 characters, and
boolean `reportsComplete`). Outcomes:

- `SERVICE_PERFORMED`: also requires `actualEndedAt` (UTC ISO timestamp). Actual
  end cannot precede check-in, exceed 24 hours after it or lie in the future. The
  Admin form labels Vietnam time (`dd/MM/yyyy HH:mm`) and converts it explicitly;
  it never pre-fills a guessed end from the schedule. `reportsComplete` is
  optional and defaults to `false` when omitted, because a Staff-closed visit has
  no check-out and therefore no care report submitted (GBR-31 requires all care
  reports submitted for the monthly bonus).
- `NO_SERVICE`: accepts no `actualEndedAt` or `reportsComplete`. It records a
  factual conclusion; for paid bookings, it records one idempotent
  `ACCOUNTING_REFUND` entry using the Staff closure `reason` when Admin omits
  `reason`. When unpaid or when remaining verified payment cannot cover the visit,
  it marks `FINANCIAL_RECONCILIATION_REQUIRED`.

When provided, `evidenceReference` identifies material the Admin checked and is
not a claim of automated validation of an external telephone call or document.
The verification records actor (`byUserId`), timestamp (`at`), `outcome`, and any
supplied optional fields in the existing visit and scheduling audit. Conflicting
conclusions serialize; an uncertain response retries the same frozen payload/key.
Verification is immutable through this API.

## Parent booking, payroll and financial gates

Closing a visit touches the parent booking's version/finance guard in the same
transaction as other visit writers. A booking with active siblings remains active.
When every sibling is terminal, a mix or Staff closure produces `CLOSED`, never
normal `COMPLETED`. The last normal checkout also finalizes a mixed booking.

Unverified Staff closures create no service credit. After all terminal work has
been verified, `SERVICE_PERFORMED` visits create one existing immutable
`PayrollServiceCredit` per visit using its authoritative price snapshot, verified
`actualEndedAt`, and verified actor/timestamp (`byUserId`, `at`) without requiring
`evidenceReference`; no fake checkout is written. The approved payroll policy
calculates commission downstream. Omitted `reportsComplete` is stored as `false`
for KPI and monthly-bonus purposes. Base salary is not forfeited.

Paid `NO_SERVICE` visits record one `ACCOUNTING_REFUND` entry for accounting
handling without inferring bank events; unpaid/under-covered `NO_SERVICE` or mixed
cancelled/no-service work remains `FINANCIAL_RECONCILIATION_REQUIRED` and holds
service commission, including already prepared unpaid statements, through the
existing commission-source guard. Billing/refund provider availability and
approved financial resolution remain separate gates; operational closure does not
enable an unavailable provider or declare financial reconciliation complete.

Existing collection names, command receipts and unique credit-per-visit index are
preserved. Additive visit/booking fields need no destructive migration. Release
requires a fresh backup/restore rehearsal; rollback retains additive evidence and
indexes and must never delete verification or financial audit rows.
