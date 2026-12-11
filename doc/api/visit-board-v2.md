# Operational visit board

Staff/Admin only, authenticated private no-store responses. Existing CSRF and
Idempotency-Key requirements apply to decisions. Customer and sitter cannot read
operational lists, private contact directories or decision screens.

- `GET /api/v1/employee-scheduling/visit-board`: `tab=needs-action|all`, optional
  `search` (2–50 characters), `areaCode`, `reason`, `fromDate` (`YYYY-MM-DD`),
  `toDate` (`YYYY-MM-DD`), `limit` (integer `10..50`, default `50`), `cursor`.
  Both tabs return up to `limit` rows, `nextCursor`, `hasMore`, `asOf` and exact
  unfiltered Needs action counts. `tab=needs-action` merges visit attention items (`visits`) and pending
  customer booking change requests (`bookingchangerequests`, reason
  `BOOKING_CHANGE_PENDING`, with `itemKind: "BOOKING_CHANGE"`,
  `bookingChangeRequestId`, `changeScope`, `changeVisitCount`, `expiresAt`,
  ordered by time remaining to the approval deadline `min(oldStartAt) - 6h`,
  excluding expired or fully cancelled requests). Both sources use the shared
  keyset order `(__at, __order, startAt, _id)` and existing indexes so cursor
  pagination across pages neither duplicates nor omits rows. `tab=all` returns
  visits from 00:00 Vietnam time today (or filtered by `fromDate`/`toDate`, or
  past visits when searching), includes
  `pendingInvitationCount` on `SCHEDULED` visits for active offers, and supports
  `reason=BOOKING_CHANGE_PENDING`. Cursors bind actor/tab/limit/search/area/reason/fromDate/toDate and
  reference time; expire after 15 minutes. Refresh to include newly actionable
  work. No per-reason 500-row truncation or 20-person search truncation. Query
  deadline failures are errors, never silently partial lists. Each visit row on
  `tab=needs-action` includes `staffCancelReasons` listing the cancellation
  reason codes allowed for its current state.
- `GET /api/v1/employee-scheduling/visits/:id/dispatch`: authoritative scoped
  detail for a scheduled dispatch visit, independent of the first queue page.
  Ineligible booking/payment states are unavailable; read does not assign anyone.
- `GET /api/v1/employee-scheduling/visits/:id/withdrawal-review`: current pending
  withdrawal details and visit version. `requiresCustomerConfirmation` is true for
  customer-directed visits. A stale or closed request returns 409.
- `POST /api/v1/employee-scheduling/visits/:id/withdrawal-decisions`: body contains
  `expectedVersion`, `decision` (`RELEASE` or `REJECT`), and mandatory `reason`
  (maximum 1000 characters). Same-key replay returns its committed result;
  different content conflicts. Check-in/concurrent decisions conflict atomically.
- `POST /api/v1/employee-scheduling/visits/:id/staff-cancellations`: Staff/Admin
  only, CSRF and `Idempotency-Key`. Body contains `expectedVersion`, `reasonCode`
  (`NO_SITTER_12H`, `NO_SITTER_URGENT`, `SITTER_NO_SHOW_30M`,
  `CANNOT_ENTER_CUSTOMER_FAULT`, or `CANNOT_ENTER_NOT_CUSTOMER_FAULT`),
  mandatory `customerMessage` (returns 422 `MSG01` when blank), and optional
  `incidentId` (required for the two `CANNOT_ENTER_*` reasons on an unresolved
  `ACCESS` incident for the same visit). Rejects non-matching reasons with 422
  and checked-in/non-cancellable visits with 409. Applies 30% pre-discount fee
  only for `CANNOT_ENTER_CUSTOMER_FAULT` (`MSG165`); all other valid reasons
  cancel at no charge (`MSG133`) without clawing back combo discounts on
  remaining visits, cap total booking refunds at paid minus prior refunds
  (GBR-30), record zero sitter earnings (GBR-31), revoke open offers, reconcile
  pending booking changes, append to incident timeline when linked, and notify
  the customer plus the assigned or invited sitter. Staff/Admin reads on
  `GET /api/v1/cases/:id` additionally include `visit`, `customer`,
  `canCancelVisit`, and `visitCancelled`.

Release removes the current assignment, records the previous employee for
handover/replacement, revokes pending offers and returns to dispatch. A directed
booking retains the named employee until an explicit customer-confirmed
replacement; no implicit alternative or customer cancellation. Reject keeps the
assignment. Neither decision changes prices, taxes, payments or employee base
wages. Operational decisions/events/notifications use existing collections.
