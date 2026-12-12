# Implementation Plan & Execution Summary

**Branch:** `feature/booking-care-calendar-redesign` (from `origin/develop` `34f75d73bfb26ba4362d33aa8e985fa2b616f435`)
**Worktree:** Isolated worktree; primary repository checkout untouched.

## Workstreams Executed
1. **Phase 1 — Geographic Bounds, Booking Progress & Promo Label Alignment (`BOOK-01`, `BOOK-02`, `BOOK-03`, `UX-01..03`)**
   - `backend/src/utils/service-area-bounds.js`: Coordinate bounding box (`DEFAULT_HANOI_SERVICE_BOUNDS`) & non-Hanoi province contradiction guard across `CITY_HANOI`, `DISTRICT_*`, `HANOI_*`, `HN_*`.
   - Enforced bounds across `pet-care-management.service.js`, `booking-checkout.service.js`, `checkout-availability.service.js`, and `counter-pickup.service.js`.
   - `frontend/src/utils/address-display.js`, `pricing-labels.js`: Unified address formatting and 1-visit promo labeling across all 7 UI components.
   - `frontend/src/components/common/BookingDetailsContent.jsx`, `booking-details.css`, `CustomerBookingDetailPage.jsx`: Fixed unassigned progress step labels (`Tìm người chăm sóc`), excluded `CANCELLED` from completed states, moved booking management controls to `.booking-details__left-col`, fixed back navigation away from `/booking/`, and replaced display font on detail `<h1>`.
2. **Phase 2 — Locking Customer Custom Task Privileges (`CARE-02`, `BR-03..07`)**
   - `backend/src/validators/visit-care-instructions.validator.js` & `backend/src/services/care/visit-care-instructions.service.js`: Rejected non-reserved custom tasks with `required: true`, kept `checklistItemIds` exclusively locked to service workflow tasks, retained medication task rejection (`422 MEDICATION_TASK_NOT_ALLOWED`).
3. **Phase 3 — Pre-Checkout Multi-Modality Care Snapshots & Calendar UX (`CARE-01/03/04`, `BR-01..15`, `CAL-01/02`)**
   - `backend/src/services/booking-proposals/booking-checkout.service.js`, `booking-details.service.js`, `boarding-care-plan.service.js`, `backend/src/validators/booking-checkout.validator.js`: Structured pre-checkout `careInstructions` persisted as v1 snapshot atomically inside checkout transaction; `serverNow` exposed in checkout options; facility access notes suppressed unless pickup is selected.
   - `backend/src/models/grooming-appointment.model.js`, `grooming-booking.{validator,service}.js`, `counter-booking.validator.js`, `counter-checkout.service.js`: Optional `careNote` support for Grooming (UC-58) and Counter Booking (UC-96) with staff attribution and medication guard.
   - `frontend/src/components/care/CareInstructionsEditor.{jsx,css}`, `frontend/src/utils/service-care-prompts.js`, `ServiceBookingPage.jsx`, `BookingCareInstructionsPage.jsx`, `GroomingQuestionsSection.jsx`, `CounterBookingPage.jsx`: Unified care editor/viewer across B1/B3/post-booking/grooming/counter flows.
   - `UC25CalendarTimeline.jsx`, `UC25WeekCalendar.jsx`, `UC25BookingDateTime.jsx`, `RecurringSchedule.jsx`, `week-calendar.css`, `service-booking.css`: 15-min timeline resolution, collapsible mini-month navigator, availability legend, mobile touch slot picker, and `SINGLE`/`FOLLOWING`/`ALL` recurring draft scopes.
4. **Phase 4 — Automated Tests, Read-Only Schema Audit, Browser Verification & PR Review**
   - Updated legacy buggy-behavior assertions in Jest integration/unit suites and added full regression coverage for `BOOK-01..03`, `BR-03..15`, and `CAL-01..02`.
   - Audited schema profiles via `inventory-storage-profiles.js --verify` (`drift: []`) and ran real Chrome browser verification across modalities, roles, and viewports (`320–1920 px`).
