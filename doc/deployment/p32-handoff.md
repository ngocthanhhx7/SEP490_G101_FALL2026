# P32 handoff — Refund and financial adjustments

> **Nguồn lịch sử:** Nội dung, mã UC và kết quả kiểm tra bên dưới thuộc mốc/nguồn ghi trong tài liệu này, không mặc nhiên là đặc tả hoặc trạng thái hiện tại. Khi tra mã UC hiện hành, dùng [danh mục từ Report 3 ở thư mục gốc](../requirements/current-use-case-catalog.md); đối chiếu theo tên nghiệp vụ, không đổi số hàng loạt.

**Work item:** WBS-046 — Refund Processing
**Related UC:** UC-61
**Date:** 14 October 2026 (Asia/Ho_Chi_Minh)
**Branch:** `feature/wbs-046-refund-processing`
**Base:** `develop`

## Delivered scope

- Backend refund state machine for Staff proposals and Admin approve/reject and off-system transfer reconciliation.
- Refund proposals and approvals validate positive safe-integer VND and compare to an injected remaining-capacity port. Approval rechecks the amount and reserves it atomically through the repository adapter.
- Approval is `APPROVED`, never `PAID`. Only an exact manually confirmed transfer with reference, evidence reference, and paid timestamp transitions to `PAID`. Unknown and mismatched transfers remain pending with capacity reserved. Confirmed failure before uncertainty releases the reservation through a separate ledger entry; uncertain transfers cannot release it without reconciliation.
- The service accepts no payOS/bank client. Ledger and event writes are append-only repository operations in the same unit of work as refund state and idempotency record.
- Staff and Admin pages accept injected API/data and render access denied, pending, empty, loading, error, and success states. Route registration and the live read adapter remain with P34.

## Decisions and dependencies

The service fails closed unless its capacity port reports a ready, decision-free capacity bucket. It does not calculate cancellation retention, visit allocation, discounts, rounding, sitter-caused cancellation, or post-payout debt. The relevant open decisions are FIN-02-ALLOC, FIN-02-ROUND, FIN-06-CAUSE, FIN-07-POSTPAY, plus any source-specific P01 decisions. Server adapters must derive the amount from verified net collections and prior adjustments; proposal input never establishes capacity.

P01/P34 must supply the MongoDB model/repositories, real transaction wiring, atomic capacity reservation shared with settlement, unique actor/operation/idempotency indexes, durable immutable audit/ledger/event storage, source authorization, list/read API and route registration. A fixture or isolated repository adapter is not production integration. Actual transfer records must be based on externally checked evidence; there is no automated payout.

## Files and ownership

- `backend/src/services/refunds/`: refund state machine and repository integration contract.
- `backend/src/routes/refunds.routes.js`: Staff and Admin endpoints, exported but not mounted.
- `backend/tests/unit/refund.service.test.js`, `backend/tests/unit/refunds.routes.test.js`: unit/route contract checks with synthetic repositories and sessions.
- `frontend/src/pages/staff/refunds/`, `frontend/src/pages/admin/refunds/`: pages and folder responsibilities.
- `frontend/src/pages/financial/`: shared refund presentation styles.
- `frontend/src/services/refunds-api.js`: injected request adapter.
- `frontend/tests/`: adapter and component contract checks with synthetic API responses.

## Validation and status

Run the configured backend lint, unit tests and integration tests, plus frontend lint, unit tests and build/test checks. Record the actual results in the work-item PR before review. No Figma or production provider evidence is part of this package; runtime integration remains `INTEGRATION_PENDING` until P01/P34 connect real transactional repositories, routes, authenticated session data and the refund list API.

## Git handoff

Assigned contributor/author and PR creator: Nguyễn Ngọc Thành (`thanh`). Assigned reviewer: Phạm Thành Chung (`chung`). Final merger: Nguyễn Ngọc Thành. The reviewer approval remains a separate, real review of the latest PR head; it is not implied by the assignment. Record the actual author/committer identity, GitHub actor, commit SHA, PR URL, review/check results and merge state when known.

Implementation commit: `812e8a68ebcc1c1ab3e4331b4ebf4b85b96af7c3`, authored and committed by Nguyễn Ngọc Thành (`thanh`), pushed by `ngocthanhhx7`. The branch was then synchronized with `origin/develop`; the latest synchronization head is merge commit `eb8825a` with `origin/develop` at `89a5689`.
PR: [#38](https://github.com/ngocthanhhx7/SEP490_G101_FALL2026/pull/38), head `feature/wbs-046-refund-processing`, base `develop`.
Reviewer request for `Chunggrizzy11` is recorded on the PR; the reviewer session was verified with repository write access and a verified email. At handoff the PR is open and pending review; no approval or merge has been recorded, and GitHub reports no check runs. P32-specific backend tests pass (2 suites/16 tests); frontend lint, tests (34 suites/291 tests) and build pass. Full backend lint passes; the full suite has 32 passing suites/331 passing tests and 6 pre-existing authentication failures in `tests/integration/sitter-applications.test.js`, reproduced on clean `origin/develop` and outside P32.
