# PawWorldCare — Phase 0 Baseline Audit

- **Primary Repository**: `https://github.com/ngocthanhhx7/SEP490_G101_FALL2026`
- **Active Branch / Feature Worktree**: `feature/quality-ranking-ops-redesign` branched from `origin/develop` at `279f547fed24913dc793f23a8642192799ef78fe`
- **Production Reference (`origin/main`)**: `61ab5ba2f7e7c7b0bad67dedcd498fcacda19aeb`
- **Production Read-only Check**: `https://pawworldvn.shop/ready` -> HTTP `200` (`{"data":{"status":"ready"}}`, verified 2026-12-11)
- **Baseline Checks in Worktree**:
  - `npm --prefix backend run check:architecture` -> `Package architecture check passed`
  - `node backend/scripts/database/inventory-storage-profiles.js --verify` -> `passed: true, drift: []`

## 1. Verified Architecture & Module Inventory

### 1.1 Reviews & Quality Management
- **Sitter / Visit Review Model**: `backend/src/models/customer-review.model.js` (`CustomerVisitReview` -> collection `reviews`, `CustomerReviewCommand`)
  - Unique index `{ visitId: 1, direction: 1 }` and partial unique index `{ bookingId: 1, sitterId: 1, direction: 1 }` (`direction: 'CUSTOMER_TO_SITTER'`).
- **Sitter Review Repository**: `backend/src/services/reviews/mongo-customer-review.repository.js`
  - `getReview({ actor, reviewId })`: checks `['STAFF', 'ADMIN']` or `row.customerId === actor.userId`; **defect (`REV-04`)**: does not allow `PET_SITTER` self-read (`row.sitterId === actor.userId`) even though `review.service.js` lines 403–407 has a `PET_SITTER` branch.
  - `createReview(value)`: runs inside MongoDB transaction (`uow.run`), verifies whole booking terminal state, `PayrollServiceCredit`, `FinanceSourceEvent` (`BookingCompleted`), 7-day rating window (`RATING_WINDOW_MS`), prevents `counterProfileHidden` visits, creates `CustomerVisitReview` + `SitterVisitOutcome` atomically (`OUTCOME_RECONCILIATION_REQUIRED` if outcome already exists for `visitId`), sets `trainingEligible: false`.
- **Sitter Review Routes**: `backend/src/routes/review.routes.js` (mounted at `/api/v1/reviews` via `customer-read-runtime.js` -> `auth.router`)
  - `POST /visits/:visitId`, `POST /visits/:visitId/rating`, `POST /visits/:visitId/ratings`, `POST /` (`CUSTOMER`, CSRF)
  - `GET /:reviewId` (`CUSTOMER`, `STAFF` only — missing `ADMIN` and `PET_SITTER`)
  - Missing endpoints for Customer review history (`GET /my`), Pet Sitter received reviews (`GET /sitter/me`), Staff/Admin sitter review list (`GET /admin`), and Quality overview analytics (`GET /quality-overview`).
- **Retired Reverse Rating Service**: `backend/src/services/reviews/sitter-review.service.js` — fail-closed `403 FORBIDDEN` (`GBR-48` forbids Sitter-to-Customer rating). Must remain fail-closed.
- **Product Rating Service**: `backend/src/services/product-sales/product-rating.service.js` + `backend/src/models/product.model.js` (`ProductRating` -> collection `productratings`)
  - Unique index `{ orderId: 1, productId: 1 }` (`GBR-54`).
  - `submit`: enforces `channel !== 'COUNTER'` (`ratingCounterOrderNotAllowed`), `customerId` ownership, `PRODUCT_RATING_ELIGIBLE_ORDER_STATUSES` + `deliveredAt`, 30-day window (`PRODUCT_RATING_WINDOW_MS`).
  - `listAdmin`, `hide`, `show`: currently restricted to `PRODUCT_PERMISSIONS.MODERATE_PRODUCT_RATINGS` (`['ADMIN']`); lacks `from`/`to` date filters, `orderCode` search, and aggregated summary payload; `SALE_STAFF` has no read-only product rating access.
- **Frontend Review UI**:
  - `frontend/src/pages/admin/AdminProductRatingsPage.jsx` (`/admin/product-ratings`): only manages product ratings (no Overview analytics, no Pet Sitter reviews tab, no date filter, no detail drawer, inline long comment rows).
  - `frontend/src/pages/customer/BookingSitterRatings.jsx`: returns `null` when rating deadline expires or all sitters have been rated — hiding submitted review history from the booking page.
  - Missing Customer `/account/reviews`, Pet Sitter `/sitter/reviews`, Staff `/staff/reviews`, and Sale Staff `/sale-staff/product-ratings`.

### 1.2 Sitter Ranking & Matching
- **Policy & Outcome Models**: `backend/src/models/sitter-matching.model.js`
  - `SitterRankingPolicy` (`airankingpolicies`): `version` (unique), `status` (`DRAFT` | `APPROVED` | `RETIRED`), `effectiveAt`, `approvedBy`, `approvedAt`, `approvalSource`, `weights` (`fit`, `travel`, `quality`, `reliability`, `workload`), `reason`.
  - `SitterVisitOutcome` (`aivisitoutcomes`): `visitId` (unique), `sitterId`, `serviceId`, `petIds`, `species`, `occurredAt`, `resolution` (`COMPLETED` | `SITTER_FAULT` | `EXCUSED`), `rating`, `onTime`, `verifiedBy`, `sourceRef`, `provenance`.
  - Writers verified via `git grep`: only `mongo-customer-review.repository.js` (review transaction) and `management.service.js` (`POST /admin/outcomes`).
- **Scoring Service**: `backend/src/services/sitter-matching/scoring.service.js`
  - `DEFAULT_WEIGHTS = { fit: 30, travel: 25, quality: 20, reliability: 15, workload: 10 }`.
  - Exact normalized formulas (`0..1`):
    - `E = min(1, similarVisits / 20)`, `H = min(1, min(historyCounts) / 5)`, `F = (20*E + 10*H) / 30`
    - `T = max(0, 1 - extraTravelMinutes / 60)`
    - `A = (45 + ratingSum) / (10 + ratingCount)`, `Q = (A - 1) / 4`
    - `C = (19 + completed) / (20 + completed + faults)`, `P = (9 + onTime) / (10 + onTime + late)`, `R = 0.6*C + 0.4*P`
    - `W = max(0, 1 - busyMinutes / 480)`
  - `score = round(rawScore * 10) / 10`.
  - `confidence = (completed >= 20 && ratingCount >= 10) ? 'ESTABLISHED' : 'LIMITED_HISTORY'`.
- **Management & Routes**: `backend/src/routes/sitter-recommendations.routes.js` (`/api/v1/ai`), `management.service.js`
  - Currently only exposes `GET /admin/status` and `POST /admin/ranking-policies` (plus `PUT /admin/sitters/:userId`, `POST /admin/schedule-blocks`, `POST /admin/outcomes`). Missing policy history list, draft-to-approved transition, rollback-via-new-version, read-only simulation sandbox, and operational KPI/data-quality analytics.
- **Frontend UI**: `frontend/src/pages/admin/SitterRankingPolicyPage.jsx` + `frontend/src/services/sitter-ranking-policy-api.js`
  - Currently 31 lines: only calls `api.status()` and renders 5 weights + "Tải lại trạng thái".

### 1.3 Operations Management (Visit Board)
- **Backend**: `backend/src/services/employee-scheduling/needs-action.service.js`, `visit-board-query.service.js`, `needs-action.validator.js`
  - Already supports HMAC-signed keyset cursor pagination (`(__at, __order, startAt, _id)`), `tab=needs-action|all`, `search` (2–50 chars), `areaCode`, `reason`, `visitId`, up to `PAGE_SIZE = 50`.
  - Missing: configurable `limit` (e.g. 10/20/50) and date range filters (`fromDate`, `toDate`).
  - Note on overdue visits: `visit-board-query.service.js` intentionally surfaces `SCHEDULED` visits with `startAt <= now + 24h` (`NO_SITTER_24H`) and unchecked-in `ASSIGNED` visits (`NOT_CHECKED_IN_30M`) from `visits` without auto-closing them — preserving operational truth until Staff resolves or cancels via `staff-cancellations` or `closures`.
- **Frontend**: `frontend/src/hooks/useVisitBoardPages.js`, `VisitBoard.jsx`, `NeedsActionTable.jsx`, `AllVisitsTable.jsx`, `EmployeeDispatchPage.jsx`
  - **Root cause (`OPS-01`..`OPS-03`)**: `useVisitBoardPages.js` appends `extra.items` onto `first.items` via `loadMore()`, causing the table to grow unboundedly instead of paginating cleanly with Previous/Next pages (`20/trang`); `tab === 'today'` in `EmployeeDispatchPage.jsx` uses a static 50-row slice (`today.items`) without pagination; URL query params do not persist filters on tab switch; urgent rows apply full-row yellow background `#fffcf3`.

### 1.4 Navigation & Information Architecture
- `frontend/src/routes/AppRoutes.jsx` (lines 315–640) & `frontend/src/layouts/RoleDashboardLayout.jsx`:
  - `ADMIN_NAVIGATION` mixes technical/module groupings (`Dịch vụ` contains both catalog pricing and `Trọng số gợi ý sitter`; `Bán hàng` mixes orders, ratings, claims, and counter POS; `Tài chính` contains general operational `Báo cáo`; `Điều phối ca` vs `Lịch ca` ambiguous).
  - `collapsibleNavigation` and `searchableNavigation` are enabled only for `ADMIN`, not `STAFF` or `SALE_STAFF`.
  - Missing navigation links for Customer (`/account/reviews`), Pet Sitter (`/sitter/reviews`), Staff (`/staff/reviews`), Sale Staff (`/sale-staff/product-ratings`).
