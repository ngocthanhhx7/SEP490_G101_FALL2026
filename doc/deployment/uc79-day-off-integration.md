# UC-79 Request Day Off — integration handoff

Source of truth: **PWC Report 3 SRS v1.2**, pages 252–254 (UC-79), GBR-12/14/21, JOB-02 and grooming GBR-40/45.

## Runtime and storage

- Pet Sitter: `/sitter/day-off`. Staff/Admin: `/staff/day-off-requests`.
- Runtime API module: `/api/v1/employee-scheduling/day-off-requests`.
  - `GET /me`: sitter's own 100 latest requests, availability version.
  - `GET /affected-visits?startDate=...&endDate=...`: accepted visit preview, 12-hour warning, no customer address.
  - `POST /`: sitter submits a required reason and date range with availability version and an idempotency key; creates PENDING.
  - `GET /`, `GET /:id`: Staff/Admin review, counts, affected visits and grooming.
  - `POST /:id/approve`, `POST /:id/reject`: Staff/Admin decision, rejecting requires note.
- `EmployeeDayOffRequest` is registered with scheduling models. Provision indexes with the existing employee scheduling deployment provisioning; do not manually create a loose collection lacking indexes.
- The pre-existing `day-off-request.service.js` contains the validation, duplicate-replay and 12-hour guard; the MongoDB adapter uses scheduling's sitter guard and transaction, with audit records and notifications.
- A pending request **does not** update `EmployeeAvailability.dayOffDates`, confirmed visits, or shop appointments.

## Approval and Staff review

- Approval locks the Pet Sitter schedule, checks for in-progress visits, changes the request state and approved day-off dates in one transaction, releases ASSIGNED visits through `releaseAssignedVisitForHandover` with handover flags and notifications, and invokes JOB-02's dispatch requeue after commit.
- The dispatch worker is responsible for retrying work and deciding when GBR-14 requires Staff's Needs action. Do not mark all approved visits as Needs action just because the day-off was approved.
- All decisions produce app notifications for the Pet Sitter; request creation and approvals notify Staff. A rejection leaves the schedule unchanged.
- Shop grooming: when a qualified alternative is available, reserve the replacement. If no coverage exists, a provably unpaid non-counter appointment is cancelled without charge and the customer notified.

## Unresolved grooming/payment integration gate

**Not production complete for prepaid/counter grooming.** This repository does not yet provide a reconciled grooming-refund/counter-checkout reversal adapter in the day-off workflow. If a paid or counter shop appointment cannot be covered, approval returns `409 GROOMING_REFUND_REVIEW_REQUIRED`, preserves the pending request and leaves both payment and appointment unchanged. This protects the customer from a false “free cancellation”. A follow-up must integrate a real refund/reversal transaction, payment audit and customer notice before approval of those cases. The actual groomer assignment/check-in workflow also needs end-to-end verification once shop check-in is implemented.

## Verification

- Frontend: day-off panel/review unit tests, lint, Vite build.
- Backend: existing day-off service unit tests, scheduling regression tests and integration cases for pending/replay, visit release, review/approval, Staff rejection, 12-hour guard, unpaid shop cancellation and paid/counter fail-closed.
- Use an isolated MongoDB replica set for integration tests. Never run destructive test fixtures on a live database.
