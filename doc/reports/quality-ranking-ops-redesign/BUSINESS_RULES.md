# PawWorldCare — Business Rules & BA Decision Gates

- **Repository**: `https://github.com/ngocthanhhx7/SEP490_G101_FALL2026`
- **Branch**: `feature/quality-ranking-ops-redesign` (branched from `origin/develop` at `279f547fed24913dc793f23a8642192799ef78fe`)
- **Last Verified**: 2026-12-12

## 1. Enforced Domain Rules (Preserved & Implemented)

| Rule ID | Domain | Source Reference | Implemented Constraint & Code Evidence |
| --- | --- | --- | --- |
| `GBR-48` / `UC-87` | Customer -> Pet Sitter Review | `backend/src/models/customer-review.model.js`, `mongo-customer-review.repository.js`, `review.service.js` | One rating per `visitId` (`{ visitId: 1, direction: 1 }` unique) and one rating per `(bookingId, sitterId)` (`{ bookingId: 1, sitterId: 1, direction: 1 }` partial unique when `direction === 'CUSTOMER_TO_SITTER'`). Submitted within 7 days (`RATING_WINDOW_MS`) after terminal booking completion. Excludes `counterProfileHidden` bookings. |
| `GBR-48` (No Reverse Rating) | Pet Sitter -> Customer | `backend/src/services/reviews/sitter-review.service.js` | Retired and fail-closed (`403 FORBIDDEN`) on every write path. Pet Sitters can read anonymized/scoped feedback received on their own visits (`/api/v1/reviews/sitter/me`, `/api/v1/reviews/:reviewId` fixed via `REV-04`), never edit, delete, or rate customers back. |
| `GBR-54` / `UC-97` | Online Product Rating | `backend/src/models/product.model.js`, `product-rating.service.js` | Unique `{ orderId: 1, productId: 1 }` (`ProductRating` -> `productratings`). Requires customer ownership, eligible online order status (`deliveredAt` present), 30-day window (`PRODUCT_RATING_WINDOW_MS`), and blocks counter channel (`ratingCounterOrderNotAllowed`). Submitted ratings cannot be edited by customers under current SRS. |
| `UC-98` | Product Rating Moderation | `backend/src/constants/product-permissions.js`, `product-rating.service.js` | Only `ADMIN` holds `PRODUCT_PERMISSIONS.MODERATE_PRODUCT_RATINGS` (Hide with mandatory `reason`, Restore to `SHOWN`). Admin never edits customer star rating or comment text. |
| `REV-05` Scope Split | Role-Scoped Quality Read | `review.routes.js`, `product-sales.routes.js`, `AppRoutes.jsx` | `ADMIN` accesses unified Quality Overview + Product Moderation + Sitter Reviews (`/admin/product-ratings`). `STAFF` accesses read-only service/sitter quality overview & reviews (`/staff/reviews`). `SALE_STAFF` holds `VIEW_PRODUCT_RATINGS` for read-only product ratings (`/api/v1/sale-staff/product-ratings`, `/sale-staff/product-ratings`) with masked customer identity (`customerName` redacted, `customerId` omitted). |
| `GBR-30` / `GBR-31` | Operations Dispatch & Cancellation | `needs-action.service.js`, `staff-visit-cancellation.js`, `doc/api/visit-board-v2.md` | Staff/Admin operational board does not auto-close overdue visits silently; surfaces reasons cleanly with manual release/cancel/closure flows and atomic concurrency (`expectedVersion`). |
| `RANK-POLICY` | Sitter Recommendation Governance | `doc/requirements/pwc-sitter-matching-scheduling-rules-v1.md`, `management.service.js`, `scoring.service.js` | Hard constraints (active profile, contract/skill/pet/area eligibility, schedule conflicts, OSRM/VietMap travel availability) run before soft 5-factor scoring. Weights must sum to `100` (`tolerance <= 0.00001`). Every policy change creates an immutable new version (`DRAFT` -> `APPROVED`), and rollback clones weights into a new `APPROVED` version while keeping history intact. |

## 2. Explicit Distinction: Products vs Services vs Pet Sitters vs Operations

1. **Product Rating (`ProductRating`)**: Evaluates purchased catalog goods (quality, packaging, fit) linked to `(orderId, productId)`.
2. **Pet Sitter Rating (`CustomerVisitReview`)**: Evaluates sitter care skill, attitude, communication, and execution on a completed home/care `visitId`, atomically writing `SitterVisitOutcome` (`aivisitoutcomes`) inside a MongoDB transaction.
3. **Operational Workflow Review & Complaints**: `WorkflowProgress` (`visitWorkflow`), `WithdrawalReview`, and `ComplaintManagement` remain distinct operational/dispute entities; receiving a 1-star review does not auto-hide the review or bypass complaint intake.

## 3. Requirements Gated Pending Formal BA / SRS Sign-Off (`DOCUMENTED_GATED`)

To avoid breaking existing SRS constraints (`UC-87`, `UC-97`, `GBR-48`, `GBR-54`) or violating unique DB indexes without an approved product change, the following requested extensions are formally specified here with security & schema guardrails, awaiting BA sign-off before implementation:

1. **`REV-03` — Counter / In-Store Product & Grooming Feedback**:
   - **Current Guard**: `product-rating.service.js` throws `ratingCounterOrderNotAllowed` on `channel === 'COUNTER'`, and `mongo-customer-review.repository.js` excludes `counterProfileHidden` bookings.
   - **Proposed Design (when approved)**: Never disable `counterProfileHidden` globally or auto-create placeholder `CUSTOMER` accounts from raw phone numbers. Instead:
     - Issue a single-use cryptographic receipt/QR review token scoped to `(sourceType, sourceId, expiresAt)` with limited validity.
     - For Staff-assisted tablet/POS capture (`captureMethod: 'STAFF_ASSISTED'`), require explicit customer confirmation, allow skip without impacting pet handover/checkout (`Square POS` benchmark), and audit `submittedBy` separately from customer opinion.
2. **`REV-06` — Independent `SERVICE_VISIT` Target vs `SITTER` Rating**:
   - **Current Guard**: `CustomerVisitReview` enforces `{ visitId: 1, direction: 1 }` unique index and triggers `SitterVisitOutcome` creation (`visitId` unique) in the same transaction.
   - **Proposed Schema Evolution (when approved)**: Introduce `targetType: 'SITTER' | 'SERVICE_VISIT'` in `reviews` and migrate unique index to `{ visitId: 1, direction: 1, targetType: 1 }`, keeping `SitterVisitOutcome` (`Q` factor in sitter ranking) decoupled from facility/reception feedback on `SERVICE_VISIT`.
3. **Customer Post-Submit Review Editing**:
   - **Current Guard**: Disallowed by `UC-97` (`ProductRating` duplicate check) and `UC-87` (`CustomerVisitReview` unique index).
   - **Proposed Policy (when approved)**: Bound edits to a short grace window (e.g. 24h), preserve `editHistory[]` audit trail, and trigger re-reconciliation of `SitterVisitOutcome` if `rating` changes.
