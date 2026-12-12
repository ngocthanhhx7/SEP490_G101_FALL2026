# Test & Browser Verification Evidence — Booking Flow, Care Instructions & Calendar

**Branch:** `feature/booking-care-calendar-redesign`
**Base Commit Reviewed:** `34f75d73bfb26ba4362d33aa8e985fa2b616f435` (`origin/develop`)
**Verification Environment:** Local isolated worktree (`C:/Users/nguye/.codex/worktrees/booking-care-calendar/SEP490_G101_FALL2026`), Node `v24.22.1`, disposable in-memory MongoDB `8.0.34` (`MongoMemoryReplSet`, Mongoose `9.13.2`), production frontend bundle built with `vite build` (`dist/`), real Chrome via `chrome-devtools-mcp`.
**Production / VPS Status:** Untouched (zero production logins, mutations, or real payOS transactions executed).

---

## 1. Automated Static, Schema, Build & Unit/Integration Suites

| Check | Command / Scope | Observed Result |
| --- | --- | --- |
| Package architecture check | `npm --prefix backend run check:architecture` | Exit `0` — `Package architecture check passed` |
| Backend ESLint | `npm --prefix backend run lint` | Exit `0` (`eslint src scripts tests eslint.config.js jest.config.js`) |
| Storage schema contract verification | `node backend/scripts/database/inventory-storage-profiles.js --verify` | Exit `0` — `verification.passed: true`, `drift: []` |
| Backend Jest (11 affected suites) | `npm --prefix backend test -- --maxWorkers=1 tests/integration/booking-checkout.test.js tests/integration/visit-care-instructions.test.js tests/integration/grooming-booking.test.js tests/integration/customer-care-runtime.test.js tests/integration/fe13-care-instructions-handover.test.js tests/unit/care-instructions.service.test.js tests/integration/grooming-appointments.test.js tests/integration/counter-sale.test.js tests/integration/booking-details.test.js tests/integration/fe14-care-execution.test.js tests/integration/billing-documents-and-counter-breakdown.test.js` | **PASS** (`11 passed, 11 total`; `424 passed, 48 pre-existing todo, 472 total`, `0 failed`) |
| Frontend ESLint | `npm --prefix frontend run lint` | Exit `0` (`eslint src tests`) |
| Frontend Full Jest Run | `npm --prefix frontend test` (`--runInBand`) | Initial full run: `292 passed, 2 failed, 294 total` (`2963 passed, 6 failed, 2969 total`). Failures diagnosed cleanly: (1) `uc49-payment-summary.test.jsx` asserted legacy single-visit promo label `'Giảm nhiều buổi (1%)'` instead of `'Ưu đãi đặt lịch (1%)'`; (2) pre-existing time-sensitive fixture `sitter-visit-withdrawal.test.jsx` (`startAt = '2026-12-11T23:30:00Z'`) omitted `serverNow` on `assignedVisitSummary`. |
| Targeted Re-run of Fixed Frontend Suites | `npm --prefix frontend test -- tests/unit/uc49-payment-summary.test.jsx tests/unit/sitter-visit-withdrawal.test.jsx` | **PASS** (`2 passed, 2 total`; `10 passed, 10 total`) |
| Frontend Production Build | `npm --prefix frontend run build` | Exit `0` (`✓ 2670 modules transformed`, `dist/` built cleanly) |
| Read-only Synthetic DB Bounds Audit | Disposable replica set (`28 Cầu Giấy, Hà Nội`, `Phường Buôn Ma Thuột, Đắk Lắk`, spoofed Hanoi coordinates + Đắk Lắk text) | Hanoi `-> true`; Đắk Lắk `-> false`; Spoofed Hanoi `[105.81, 21.02]` + Đắk Lắk text `-> false` |

> **Full Frontend CI Parity:** Full `294/294` frontend Jest execution runs on GitHub Actions `frontend` workflow job on the PR head commit alongside sharded `backend (1/2)` and `backend (2/2)` suites.

---

## 2. Live API Negative Security & Authorization Checks (`chrome-devtools-mcp` / Same-Origin `fetch`)

| Case | Endpoint & Payload | Expected | Observed HTTP & Error Code |
| --- | --- | --- | --- |
| Custom task `required: true` during checkout | `POST /api/v1/checkout/bookings` (`careInstructions.customTasks: [{ label, required: true }]`) | Reject `422` | **`422 VALIDATION_FAILED`** (`"Invalid fields"`) |
| Custom task `required: true` on care-instructions update | `PUT /api/v1/checkout/bookings/:id/visits/:visitId/care-instructions` (`customTasks: [{ label, required: true }]`) | Reject `422` | **`422 VALIDATION_FAILED`** (`"Unsupported fields in care instructions"`) |
| Out-of-bounds Đắk Lắk address saved with Hanoi `areaCode` | `POST /api/v1/pet-care/addresses` (`coordinates: [108.0378, 12.6667]`, `areaCode: 'DISTRICT_CAU_GIAY'`) | Reject `422` | **`422 ADDRESS_OUT_OF_SERVICE_AREA`** (`"Địa chỉ hoặc vị trí bản đồ nằm ngoài khu vực Hà Nội đang phục vụ."`) |
| Customer accessing Staff booking endpoint | `GET /api/v1/staff/bookings/:id` under Customer session | Reject `403` | **`403 FORBIDDEN`** (`"Action is not permitted"`) |
| Pet Sitter accessing Customer care-instructions management endpoint | `GET /api/v1/checkout/bookings/:id/care-instructions` under Pet Sitter session | Reject `403` | **`403 FORBIDDEN`** (`"FORBIDDEN"`) |

---

## 3. Real Chrome Multi-Role, Multi-Modality & Multi-Viewport Verification

Verification accounts used synthetic council demo fixtures (`customer@demo.pawworld.example`, `pet-sitter@demo.pawworld.example`, `staff@demo.pawworld.example`, `sale-staff@demo.pawworld.example`; OTP omitted from report per security rules). Verified PNG screenshots are stored outside the repository under `C:/Users/nguye/.codex/booking-care-calendar-evidence/`.

| Role & Modality | URL / Flow Checked | Viewports (`overflowPx <= 0`) | Key Observed Results & UI Rules (`AGENTS.md`) | Local Evidence PNG |
| --- | --- | --- | --- | --- |
| Customer — Detail (`BOOK-01/02/03`, `UX-01..03`) | `/account/bookings/:id` (unassigned PAID booking `#3C0AA8F3` with Đắk Lắk legacy fixture) | `1440x900` (`-15px`), `320x640` (`0px`) | Step 2 shows `"Tìm người chăm sóc"` (not `"Đã nhận ca"`); address displays Đắk Lắk cleanly without contradictory `(Hà Nội)`; 1-visit promo reads `"Ưu đãi đặt lịch"`; H1 uses `Nunito, system-ui, sans-serif` (no `FC DK Cool Crayon`). | `01-customer-booking-detail-desktop-1440.png`, `02-customer-booking-detail-mobile-320.png` |
| Customer — Post-booking Care (`BR-12`, `BR-03`) | `/account/bookings/:id/care-instructions` | `1440x900` (`-15px`) | Opens in read-only summary (`Phiên bản 1`), showing Admin locked tasks as `"Bắt buộc theo dịch vụ"` separately from `"Không bắt buộc"` notes; `"Cập nhật hướng dẫn"` opens edit mode with zero editable `"Bắt buộc"` toggle. | `03-customer-care-instructions-view-1440.png`, `04-customer-care-instructions-edit-1440.png` |
| Customer — Online `HOME` (`CARE-01/03`, `CAL-01/02`) | `/booking/:homeServiceId` (B1 -> B2 -> B3 -> Checkout -> `/account/bookings/:id` Payment) | `320x640` (`0px`), `390x844` (`0px`), `768x1024` (`-15px`), `1440x900` (`-15px`), `1920x1080` (`-15px`) | Collapsible mini-month (`"Ẩn lịch tháng"` / `"Lịch tháng"`), availability disclaimer legend, recurring modal (`SINGLE`/`FOLLOWING`/`ALL` scopes & `appearance: none`), B1 `CareInstructionsEditor` + unchecked consent + `BR-09` invalidation on edit, B3 Check Answers `"Chỉnh sửa"` return (`BR-10`), atomic v1 snapshot visible pre-payment (`BR-11`). Fixed two bugs surfaced in Chrome: scoped `--calendar-*` vars in `week-calendar.css` to `.pwc-calendar-mobile-slots` (fixing transparent mobile active day background) and updated `UC25BookingDateTime.jsx` visibility when crossing breakpoints. | `05-booking-b1-initial-desktop-1440.png`, `06-booking-b1-care-editor-desktop-1440.png`, `07-booking-b1-recurring-modal-1440.png`, `08-booking-b1-mobile-390-fixed.png`, `09-booking-b3-check-answers-1440.png`, `10-booking-payment-detail-1440.png` |
| Customer — Online `FACILITY` non-grooming | `/booking/:boardingServiceId` (*Nhà nghỉ thú cưng*) | `1440x900` (`-15px`) | B1 renders care section cleanly; `"Ghi chú vào nhà"` field suppressed (`false`) while pickup/dropoff is off. | Verified via live Chrome DOM check |
| Customer — Online `OUTDOOR` | `/booking/:walkingServiceId` (*Dắt chó đi dạo*) | `1440x900` (`-15px`) | Tailored outdoor/walking care prompt rendered cleanly without irrelevant home feeding prompts. | Verified via live Chrome DOM check |
| Customer — Shop Grooming (`FACILITY` UC-58) | `/grooming-booking?serviceId=:id` (*Cắt tỉa lông*) | `1440x900` (`-15px`) | Step 2 shows optional `"Dặn dò chăm sóc riêng cho Milo (không bắt buộc)"` below safety questions without altering pricing. | `11-grooming-uc58-care-note-1440.png` |
| Pet Sitter — Assigned Care (`BR-13/15`) | `/sitter`, `/sitter/invitations`, `/sitter/visits/:visitId` | `1440x900` (`0px` / `-15px`) | Nunito body font (zero `FC DK Cool Crayon`), displays `careInstructions` v1 & custom task pill (`"Không bắt buộc"` vs service `"Bắt buộc"`), `"Xem ghi chú vào nhà"` reveals protected access note (`#1234`) within active window. | `12-sitter-dashboard-1440.png`, `13-sitter-assigned-care-1440.png` |
| Staff — Operations Booking Detail (`BOOK-01/02/03`) | `/staff/bookings/:unassignedId` & `/staff/bookings/:assignedId` | `1440x900` (`-15px`) | Unassigned shows `"Tìm người chăm sóc"`; assigned multi-visit shows Visit 1 `"Người chăm sóc đã nhận ca"` and Visit 2 (`CANCELLED`) distinctly as `"Đã huỷ"` (never completed); Nunito body font; zero contradictory `(Hà Nội)`. | Verified via live Chrome DOM check (`notifications` poll prevented MCP idle screenshot on Staff shell) |
| Sale Staff — Counter Booking (`UC-96`) | `/sale-staff/counter-booking` (phone lookup `0912345678`) | `1440x900` (`-15px`), `390x844` (`0px`) | Optional `"Dặn dò chăm sóc thêm theo khách (không bắt buộc)"` present; all `<select>` controls compute `appearance: none` (zero dropdown arrows); Nunito body font; zero horizontal overflow. | Verified via live Chrome DOM check |

---

## 4. Known Verification Limitations & Deferred Items

- **External Reference HTTP Check:** `https://support.rover.com/hc/en-us/articles/206195383-How-do-I-add-edit-or-delete-a-pet-profile` returned **`403 Forbidden`** during HTTP fetch on `2026-12-12`; all 9 W3C/GOV.UK/Google Calendar sources returned `200 OK`.
- **Production / VPS (`https://pawworldvn.shop/`):** Not mutated and not deployed by this change set; production release remains gated by independent PR review, green CI, and standard main release procedures.
- **Full Backend Shards (`backend (1/2)`, `backend (2/2)`) & Full Frontend Suite Re-run (`294/294`):** Executed on GitHub Actions CI (`quality.yml`):
  - Initial PR #900 commit (`efc66a680d6d668b8f5777d4fcdcc0feee0e6452`): `scope`, `backend-quality`, and `frontend` (full 294 suites + lint + build) passed; `backend (1/2)` and `backend (2/2)` identified 3 regressions (`ai.test.js` leaking `location` on non-management `listAddresses`, `employee-scheduling.test.js` `ST-BKG-43` stripping required workflow items in `additionalCareChecklist`, and legacy `service-visit-tasks.test.js` fixture asserting `required: true` on `custom-task-1`).
  - Fix verification re-run (`npm --prefix backend run check:architecture`, `npm --prefix backend run lint`, and `npm --prefix backend test -- --maxWorkers=1 tests/integration/ai.test.js tests/unit/service-visit-tasks.test.js tests/integration/employee-scheduling.test.js tests/integration/visit-care-instructions.test.js tests/integration/booking-checkout.test.js`): **`5 passed, 5 total` suites (`272 passed, 272 total`)**.
  - Chrome post-fix spot-check (`1440x900`, Customer): `GET /api/v1/pet-care/addresses` returns `200` with `hasLocationField: false`, `hasPointField: false`, `served: true`, `outOfServiceBounds: false`, while B1 `"Địa chỉ đã xác nhận"` `<select>` renders `"Nhà Cầu Giấy — Khu vực Cầu Giấy"` with `appearance: none` and `overflowPx: -15`.
