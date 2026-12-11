# PawWorldCare — API, Security & Database Review

## 1. Architecture & Persistence Invariants

- **Layered Package Check**: `npm --prefix backend run check:architecture` passes with zero violations (`routes -> controllers -> services -> models`, no upward imports).
- **Zero Schema/Index Drift**: `node backend/scripts/database/inventory-storage-profiles.js --verify` reports `passed: true, drift: []`. Zero new collections were created; existing collections (`reviews`, `productratings`, `productorders`, `airankingpolicies`, `aivisitoutcomes`, `aisitterprofiles`, `visits`, `bookingchangerequests`) handle all new capabilities using existing indexes.

## 2. New & Updated Endpoints + RBAC / BOLA Controls

| Endpoint | Methods & Roles | Key Security / Ownership / Validation Controls |
| --- | --- | --- |
| `/api/v1/reviews/:reviewId` | `GET` (`CUSTOMER`, `PET_SITTER`, `STAFF`, `ADMIN`) | Fixes `REV-04` BOLA gap: repository `getReview` restricts `CUSTOMER` to `customerId === actor.userId` and `PET_SITTER` to `sitterId === actor.userId`, excludes `counterProfileHidden`, and preserves `STAFF`/`ADMIN` operational access. |
| `/api/v1/reviews/my` | `GET` (`CUSTOMER`) | Server-derives `customerId` from authenticated `actor.userId`, never from query params. |
| `/api/v1/reviews/sitter/me` | `GET` (`PET_SITTER`) | Returns paginated received reviews & star distribution scoped strictly to `actor.userId`; strips/masks private customer details. |
| `/api/v1/reviews/admin` | `GET` (`STAFF`, `ADMIN`) | Paginated sitter review feed supporting star, `from`/`to` date, and search filters over existing fields. |
| `/api/v1/reviews/quality-overview` | `GET` (`STAFF`, `ADMIN`, `SALE_STAFF`) | `SALE_STAFF` receives product summary only (sitter breakdown omitted); `STAFF` receives service/sitter summary only; `ADMIN` receives unified overview. |
| `/api/v1/sale-staff/product-ratings` | `GET` (`ADMIN`, `SALE_STAFF`) | Guarded by `PRODUCT_PERMISSIONS.VIEW_PRODUCT_RATINGS`. Maps DTO cleanly: masks `customerName`, omits `customerId`, and keeps `HIDE`/`SHOW` strictly on `ADMIN` (`MODERATE_PRODUCT_RATINGS`). |
| `/api/v1/admin/product-ratings` | `GET` (`ADMIN`) | Extended with `from`/`to` calendar dates, `orderCode` search, and aggregated star summary without relaxing moderation CSRF/reason rules. |
| `/api/v1/ai/admin/ranking-analytics` | `GET` (`ADMIN`) | Aggregates real `SitterVisitOutcome` (`180d`/`90d` windows) + active `SitterMatchingProfile` coverage; `EXCUSED` excluded from fault rate; distinguishes `0` from `null` (`N/A`). |
| `/api/v1/ai/admin/ranking-policies` | `GET`, `POST` (`ADMIN`) | Lists immutable policy history (`activeVersion`, `nextVersion`); creates `DRAFT` or `APPROVED` policies with exact 100% weight-sum validation (`<= 0.00001`) + CSRF. |
| `/api/v1/ai/admin/ranking-policies/:version/approve` | `POST` (`ADMIN`) | Atomic `DRAFT -> APPROVED` transition (`409` on duplicate/non-draft approval), audited with `approvedBy` and `approvedAt`. |
| `/api/v1/ai/admin/ranking-policies/:version/rollback` | `POST` (`ADMIN`) | Clones historical `:version` weights into a brand-new `APPROVED` policy at `nextVersion` with mandatory `reason`, preserving all historical versions. |
| `/api/v1/ai/admin/ranking-policies/simulate` | `POST` (`ADMIN`) | Read-only route mounted before parameterized `/:version/*` routes; runs `scoreSitter()` without database writes. |
| `/api/v1/employee-scheduling/visit-board` | `GET` (`STAFF`, `ADMIN`) | Validates optional `limit` (`10..50`, default `50`) and `fromDate`/`toDate` (`YYYY-MM-DD`, `+07:00`). Binds `limit`, `fromDate`, `toDate`, `actor`, `tab`, `search`, `areaCode`, `reason` into HMAC-signed cursor so changing filters invalidates prior cursors cleanly (`422`). |
