# Release Readiness Assessment — Booking, Care Instructions & Calendar

**Target PR Base:** `develop` (`34f75d73bfb26ba4362d33aa8e985fa2b616f435`)
**Feature Branch:** `feature/booking-care-calendar-redesign`
**Reviewer Assignment:** Independent code review by **Nguyễn Hữu Anh Nhật (`anhnhat432`)**; merge authority by **Nguyễn Ngọc Thành (`ngocthanhhx7`)**.
**Scope Type:** Application + Data/Validation + UI/UX changes across Online Booking (`HOME`, `FACILITY`, `OUTDOOR`), Grooming (`UC-58`), Counter Booking (`UC-96`), Post-Booking Care Instructions, Booking Detail Projections, and Calendar UX.

---

## 1. Go / No-Go Summary for Merge to `develop`

| Gate | Status | Evidence / Condition |
| --- | --- | --- |
| Release blocker `BOOK-02` (out-of-area address & coordinate/province contradiction guard) | **PASS** | Server-side Hanoi bounding box & non-Hanoi province contradiction check active on saved addresses, checkout/availability quotes, and counter pickups (`422 ADDRESS_OUT_OF_SERVICE_AREA`); verified in unit/integration tests (`booking-checkout.test.js`), read-only synthetic DB audit, and live Chrome API check. |
| Security boundary `CARE-02` (prevent Customer escalation to `required: true` tasks) | **PASS** | Rejected with `422 VALIDATION_FAILED` at validator and service layers across checkout and post-booking updates; `checklistItemIds` restricted to Admin-locked service workflow tasks; verified in `visit-care-instructions.test.js` + live Chrome API checks. |
| Care instructions lifecycle (`BR-01`..`BR-15`) | **PASS** | B1 inline editor, unchecked consent + `careSignature` invalidation, B3 Check Answers `"Chỉnh sửa"` return, atomic v1 snapshot on checkout before payment, post-booking `mode="view"` default (`BR-12`), Grooming/Counter optional `careNote`, and 1h sitter home access reveal verified in unit/integration suites and real Chrome. |
| State accuracy (`BOOK-01`) & Promo copy alignment (`BOOK-03`) | **PASS** | Unassigned step highlights `"Tìm người chăm sóc"`; `CANCELLED` excluded from completed states; 1-visit promo label reads `"Ưu đãi đặt lịch"` consistently across all 7 UI surfaces. |
| Calendar UX (`CAL-01/02`) & Responsive `AGENTS.md` UI rules | **PASS** | Verified in Chrome across `320`, `390`, `768`, `1440`, `1920 px` (`overflowPx <= 0`), zero native `<select>` arrows (`appearance: none`), and `--pwc-font-body` (`Nunito`) preserved across management/detail/payment/counter views. |
| Schema compatibility (`inventory-storage-profiles.js --verify`) | **PASS** | `verification.passed: true`, `drift: []`; zero new collections; additive optional `pets[].careNote` string field (`maxlength: 500`) on `GroomingAppointment`. |
| GitHub CI (`scope`, `backend-quality`, `backend (1/2)`, `backend (2/2)`, `frontend`, `application`) & Independent Review | **PENDING CI/REVIEW** | Must complete green on the pushed PR head SHA before merge to `develop`. |

---

## 2. Production Deployment Caveats (Post-`develop` Merge)

1. Merging into `develop` integrates these changes for staging/team validation and does **not** directly deploy production (`https://pawworldvn.shop/`).
2. Before any future promotion to `main` / EC2 production:
   - Execute full release pipeline (`main` PR + independent review + artifact checksum + Mongo backup/restore rehearsal per `doc/deployment/ec2-environment-guide.md`).
   - Run read-only audit query against production `customeraddresses` to identify any historical non-Hanoi coordinates paired with Hanoi `areaCode` (existing bookings stay untouched/readable via `formatBookingAddress`, while new checkout attempts with non-Hanoi addresses will cleanly return `422 ADDRESS_OUT_OF_SERVICE_AREA`).
   - Keep external provider flags governed independently; this PR introduces no new provider dependencies or secrets.
