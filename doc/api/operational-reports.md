# UC-89: Operational and Financial Reports

GET /api/v1/admin/operational-reports — active Admin session only, private no-store.
No financial mutation, provider call, or calculation from current pricing.

Query: from/to (inclusive Vietnam calendar dates, both supplied or both omitted,
default last seven days including today), tab (bookings, visits, payments,
refunds; default payments), limit (1–50, default 20), cursor (signed, bound to
Admin, dates, tab and limit). Maximum range is 366 days as a technical bound.
Invalid input returns 422.

Response data: from, to, tab, asOf, sourceVersion, counts, totals, items,
nextCursor. Counts and totals cover the entire selected period; items cover
only the selected page. Rows use stable descending timestamp/id ordering.
Each read is a new snapshot, not a frozen multi-page export. Source mutations
between pages can change counts; reload starts at page one.

Sources: bookings.createdAt; current visits.startAt (excluding SUPERSEDED);
groomingappointments.slot.startAt; payments.receivedAt, failed payment
intents.failedAt, groomingappointments.payment.paidAt; refunds.recordedAt or
approved decision timestamp. Counter basket receipts use counterTotalVnd once,
not the allocated receiptMoney for each booking. Shop payments use the recorded
amount less any counter prepaid portion, with recorded tip included.
Verified late receipts with recorded refunds and verified counter cash fallback
receipts awaiting reconciliation are shown as paid/reconciliation.
Other reconciliation events are shown separately, not treated as successful
payments. Product-order records, pending intents and unapproved/rejected/
replaced refunds are excluded from financial totals.

Refund totals represent recorded accounting refunds/approved refunds, not
necessarily completed bank transfers. Missing collections or invalid included
financial amounts return 503, never fabricated zero. Optional missing row
fields are null. Only allowlisted report fields and display names are returned;
no payment credentials, private care records or raw provider messages.

Verification: backend/tests/integration/fe20-operational-reports.test.js;
frontend/tests/integration/OperationalReportsPage.test.jsx.
