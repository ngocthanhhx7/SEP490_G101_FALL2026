# UC-79 Request Day Off — integration handoff

Source of truth: **PWC Report 3 SRS (2026-12-03)**, pages 263–265 (UC-79), GBR-12/14/21, JOB-02 and grooming GBR-40/45/51/53/30; **Report 4 (2026-12-02)**, page 208; BA confirmation on 2026-11-30.

## Runtime and storage

- Pet Sitter: `/sitter/day-off`. Staff/Admin: `/staff/day-off-requests`.
- Runtime API module: `/api/v1/employee-scheduling/day-off-requests`.
  - `GET /me`: sitter's own 100 latest requests, availability version.
  - `GET /affected-visits?startDate=...&endDate=...`: accepted visits **and each reserved grooming pet**, 12-hour / check-in warning, no customer contact, address or price.
  - `POST /`: sitter submits a required reason and date range with availability version and an idempotency key; creates PENDING.
  - `GET /`, `GET /:id`: Staff/Admin review, counts, affected visits and grooming.
  - `POST /:id/approve`, `POST /:id/reject`: Staff/Admin decision with a new `Idempotency-Key`, CSRF, `expectedVersion`, `expectedAvailabilityVersion` and `staffNote` (required on rejection). Approval additionally requires the `expectedImpactVersion` from the current Staff detail.
  - `POST /:id/withdraw`: owner Pet Sitter only, while PENDING, with CSRF, `expectedVersion` and a new `Idempotency-Key`. Returns WITHDRAWN. The same key and payload replay the recorded result; a different payload or stale version conflicts.
- `EmployeeDayOffRequest` is registered with scheduling models. Provision indexes with the existing employee scheduling deployment provisioning; do not manually create a loose collection lacking indexes.
- The pre-existing `day-off-request.service.js` contains the validation, duplicate-replay and 12-hour guard **for both visits and grooming**; the MongoDB adapter uses scheduling's sitter guard and transaction, with audit records and notifications.
- A pending request **does not** update `EmployeeAvailability.dayOffDates`, confirmed visits, or shop appointments.
- Submission and approval require an active verified contract. Requests affecting more than 100 visits or appointments per bounded read are not silently truncated; Staff review is required.

## Approval and Staff review

- Approval locks the Pet Sitter schedule, **rechecks both visit and spa start times and check-in state** (including appointments booked after submission), changes the request state and approved day-off dates in one transaction, releases ASSIGNED visits through `releaseAssignedVisitForHandover` with handover flags and notifications, and invokes JOB-02's dispatch requeue after commit.
- **A spa under 12 hours away, or with any checked-in pet, blocks both a newly submitted request and Staff approval** with `409 WITHDRAWAL_REQUIRED` / MSG69. Pet Sitter must have Staff reassign or cancel the conflicting spa pet before submitting. The exact 12-hour boundary is allowed when nothing is checked in.
- For future spa appointments over 12 hours away, Staff **approves leave immediately**. There is NO automatic grooming reassignment or cancellation, NO refund performed in leave approval, and paid counter bookings do not block approval. A snapshot of the affected appointment/pet identifiers is retained on the approved request, so Staff can follow the work through later manual reassignment/cancellation.
- With automatic dispatch enabled, JOB-02 retries and escalates released visits under GBR-14. With automatic dispatch disabled, released visits go to Staff's Needs action queue and no automatic invitation is sent.
- All decisions produce app notifications for the Pet Sitter; request creation and approvals notify Staff. A rejection leaves the schedule unchanged.
- Owner withdrawal also leaves the schedule and assignments unchanged and notifies Staff. Work within 12 hours or already checked in must be resolved by Staff; no withdrawal of an approved/rejected request.
- The approval transaction persists the released visit IDs, original time range, service and version in optional `visitImpact`. Staff detail joins those IDs to current visits to show replacement name, assignment status, handover confirmation and current time. Confirmation is based on the existing handover fields, not merely a new sitter ID. For old approvals without a snapshot, recover IDs from the exact `VisitWithdrawn` audit events and identify the original timing as potentially incomplete. No migration or invented handover history.
- Version checks, the decision, availability exclusions, released visits, notifications and command receipt share the transaction. Retry replays the committed decision; the post-commit dispatch worker remains responsible for retrying dispatch. The UI reloads detail after conflicts.
- Absence without an approved request does not remove an assignment. Existing JOB-07/JOB-02 handle late check-in and Needs action under GBR-14/29, with UC-38/39 for Staff handling; UC-79 introduces no new disciplinary or financial penalty.
- Separate Staff/Admin grooming workflow: `/staff/grooming`, also linked from the day-off review; lookup exact `GR-xxxx` appointment code. Staff can manually choose a qualified, available employee **at check-in**, or explicitly mark that they called the customer and cancel only the unserviceable pet without fee. Remaining pets retain their appointment. Customer receives in-app notice at cancellation.

## BA-confirmed accounting and pickup policy

- **Online spa bookings do not prepay**. Customers pay at the shop when collecting their pets (GBR-40). Staff cancellation has no money to return for those unpaid appointments.
- **Paid counter bookings (cash/VietQR):** when Staff cancels an individual pet, allocate the original tier discount proportionally and record that pet's actual paid net price in the existing `refunds` accounting collection. `state=RECORDED`, `disposition=ACCOUNTING_REFUND`; accountancy transfers funds **outside** PWC (GBR-30/51). No payOS reversal, no Admin approval for these no-charge shop cancellations. The sum of recorded refunds cannot exceed the paid amount.
- **Pickup fee (GBR-53):** only record a pickup fee refund when all pets have been cancelled and Staff confirms that pickup has **not departed**. If any pet still proceeds or pickup has departed, keep the pickup fee. The Staff confirmation is audited on the appointment; any recorded `dispatchedAt`/`pickedUpAt` evidence blocks a contradictory non-departure claim. The current grooming model has no production pickup departure event writer, so this manual confirmation remains operational evidence pending that integration.
- **Surcharge:** collected on hand-back, not refunded for an unstarted cancelled pet. **No change of spa time**; customer may book another appointment.
- Staff grooming routes (`GROOMING_BOOKING_ENABLED=true`):
  - `GET /api/v1/grooming/staff/appointments?code=GR-xxxx`, `GET /staff/appointments/:id`, `GET /staff/appointments/:id/refunds`.
  - `GET /staff/appointments/:id/pets/:petId/candidates`, `POST /staff/appointments/:id/pets/:petId/assign`: check-in only, full qualification and employee guard.
  - `POST /staff/appointments/:id/pets/:petId/cancel`: Staff confirms customer call and a reason, cancels only the selected pet, notifies the customer and writes accounting refund records if paid.
- **Pending counter checkout safety:** An `AWAITING_PAYMENT` counter VietQR appointment owns a separate payment intent. Staff must use the existing counter checkout cancel/reconcile command first; UC-79 manual grooming cancellation fails with `COUNTER_CHECKOUT_CANCEL_REQUIRED` instead of changing just the appointment and leaving the pending provider payment live. This exception concerns an unresolved counter payment intent, **not** ordinary unpaid online grooming or paid counter grooming; neither blocks leave approval.
- **Remaining UC boundaries:** the repository's UC-58 grooming booking module does not yet implement its *separate* full shop check-in, service execution or pickup dispatch state changes (these are tracked as TODO in grooming integration tests). UC-79 adds Staff resolution commands operating against the canonical `CHECKED_IN` state, but does **not** pretend to implement the entire shop check-in/payment lifecycle or accounting bank-transfer verification.

## Verification

- Frontend: day-off panel/review unit tests, lint, Vite build.
- Backend: existing day-off service unit tests, scheduling regression tests and integration cases for pending/replay, visit release, Staff rejection, 12-hour/checked-in shop guards, Staff approval without spa mutation, separate manual per-pet cancellation, paid counter accounting refunds, multi-pet behavior, pickup fee and groomer selection at check-in.
- Use an isolated MongoDB replica set for integration tests. Never run destructive test fixtures on a live database.
