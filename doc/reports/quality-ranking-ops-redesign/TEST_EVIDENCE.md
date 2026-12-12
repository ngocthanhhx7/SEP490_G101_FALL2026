# PawWorldCare — Test & Browser Verification Evidence

- **Branch**: `feature/quality-ranking-ops-redesign` (base `origin/develop` `279f547fed24913dc793f23a8642192799ef78fe`)
- **Verification Date**: 2026-12-12

## 1. Automated Verification Summary

| Check / Suite | Scope | Result |
| --- | --- | --- |
| `npm --prefix backend run check:architecture` | Package layering rules | Passed (`Package architecture check passed`) |
| `node backend/scripts/database/inventory-storage-profiles.js --verify` | Schema & index drift | Passed (`passed: true, drift: []`) |
| `npm --prefix backend run lint` | Backend ESLint | Passed (`0` errors) |
| `npm --prefix frontend run lint` | Frontend ESLint (post-final CSS fix) | Passed (`0` errors) |
| `npm --prefix frontend run build` | Production Vite build (`dist/`, post-final CSS fix) | Passed (`built in 1.73s`) |
| **Backend Jest (10 suites)** | `score-sitter-golden`, `review.service`, `review-complaint.routes`, `product-rating-validator`, `quality-reviews`, `product-ratings`, `fe18-ratings-complaints`, `sitter-ranking-management`, `ai`, `needs-action-http` | `10 passed, 10 total` (`78 passed, 25 todo`, `103 total` — pre-existing `test.todo` preserved) |
| **Frontend Jest (15 suites)** | `ai-models-page`, `role-dashboard-layout`, `employee-scheduling`, `fe-step3-hooks`, `navigation-search`, `QualityWorkspaces`, `ProductRatings`, `SitterRankingManagement`, `VisitBoard`, `SharedRoutes`, `ManagementTypographyIsolation`, `StaffReassignPage`, `StaffBookingsRoute`, `SaleStaffDashboard`, `StaffDispatchAndIncidents` | `15 passed, 15 total` (`188 passed, 188 total`) |
| **Frontend Jest post-CSS re-run (3 suites)** | `ManagementTypographyIsolation`, `ProductRatings`, `VisitBoard` | `3 passed, 3 total` (`74 passed, 74 total`) |

## 2. Pre-Commit Real Chrome Browser Verification (Playwright + Chrome)

- **Browser Engine**: `Google Chrome` (`C:/Program Files/Google/Chrome/Application/chrome.exe`) via `playwright-core`
- **Environment**: Local isolated Express wrapper serving built `frontend/dist` + `createApp` + `MongoMemoryReplSet` seeded with synthetic 5-role fixtures and real `pwc_session` cookies
- **Evidence Directory (outside Git)**: `C:/Users/nguye/.codex/quality-ranking-ops-evidence/`
  - Report: `browser-report.json`
  - Sample screenshots (`320px`, `390px`, `1440px` per role/route): `admin-_admin_product_ratings-1440.png`, `admin-_admin_sitter_ranking-1440.png`, `admin-_staff_dispatch-320.png`, `staff-_staff_reviews-320.png`, `sale_staff-_sale_staff_product_ratings-390.png`, `customer-_account_reviews-320.png`, `pet_sitter-_sitter_reviews-320.png` (plus all sibling 320/390/1440 captures)

### Observed Matrix Results (`40/40` checks passed, `0` failures)
- **Matrix**: `ADMIN` (`/admin/product-ratings`, `/admin/sitter-ranking`, `/staff/dispatch`), `STAFF` (`/staff/reviews`, `/staff/dispatch`), `SALE_STAFF` (`/sale-staff/product-ratings`), `CUSTOMER` (`/account/reviews`), `PET_SITTER` (`/sitter/reviews`) × 5 viewports (`320x720`, `390x844`, `768x1024`, `1024x768`, `1440x900`).
- **Assertions Verified Per Check**:
  - `overflow === false` (`scrollWidth <= innerWidth + 1` across all 40 viewport checks, including post-fix `1024px` quality tables and `320px`/`390px` dispatch mobile cards)
  - `errors: []` (`0` console errors, `0` uncaught page errors)
  - `badSelects: []` (`appearance: none`, `background-image: none`, height `>= 44px` on all visible `<select>`)
  - `crayonNodes === 0` and `hasCustomerTypoClass === false` on all operational roles (`ADMIN`, `STAFF`, `SALE_STAFF`, `PET_SITTER`)
  - `yellowWashRows === 0` (urgent dispatch rows use neutral surface + `4px` left border)
- **Interactive & RBAC Flows Verified**:
  - `ADMIN`: Quality 3 tabs (`Tổng quan`, `Sản phẩm`, `Pet Sitter`), Sitter Ranking 6 tabs + sum != 100 validation + read-only simulation + policy history, Visit Board cursor pagination (`Trang 1 -> Trang 2 -> Trang 1`).
  - `SALE_STAFF`: Read-only product ratings (`0` moderation `Ẩn` buttons) + denied on `/admin/product-ratings`.
  - `STAFF`: Read-only `/staff/reviews` + denied on `/admin/sitter-ranking`.
  - `CUSTOMER`: Pending (`DH-BROW-101`) & Submitted (`DH-BROW-102`) review tabs + denied on `/staff/reviews`.
  - `PET_SITTER`: Scoped received reviews (`Chăm sóc đúng giờ...`) + denied on `/admin/product-ratings`.
