# UX & Design Specification — Booking, Care Instructions & Calendar

## 1. Referenced Standards & Verification Status
All external guidelines referenced during design review were checked directly via HTTP fetch on `2026-12-12`:

| Standard / Reference URL | Fetch Status | Key Pattern Applied to PawWorldCare |
| --- | --- | --- |
| https://support.google.com/calendar/answer/11608416 | `200 OK` | Day/week grid clarity, short-duration event readability (`min-height: 24px` + inline time), collapsible navigation controls. |
| https://support.google.com/calendar/answer/10729749 | `200 OK` | Notification / reminder clarity around upcoming appointment lead times (aligns UI schedule hints to server-clock 2h cutoff). |
| https://support.google.com/calendar/answer/37115 | `200 OK` | Recurring event draft modification scope: apply to *single occurrence*, *this & following*, or *all* occurrences in draft before checkout. |
| https://support.google.com/calendar/answer/11423292 | `200 OK` | Appointment Schedules distinction between general open window vs confirmed booking capacity & buffer validation. |
| https://design-system.service.gov.uk/patterns/check-answers/ | `200 OK` | Step 3 *Check Answers* review cards displaying confirmed summary from Step 1 alongside targeted `"Chỉnh sửa"` actions back to Step 1 without losing data. |
| https://designsystem.gov.scot/patterns/check-answers | `200 OK` | Grouped summary rows separating section confirmation (care instructions) from legal policy agreement checkboxes. |
| https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/examples/datepicker-dialog/ | `200 OK` | Keyboard-navigable calendar buttons, explicit `aria-label` / `aria-pressed` / `aria-current="date"`, 44px touch targets. |
| https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/ | `200 OK` | Native `<dialog>` focus management and Escape-to-cancel on recurring schedule modal (`RecurringSchedule.jsx`). |
| https://www.w3.org/TR/WCAG22/ | `200 OK` | Criterion `3.3.4` Error Prevention (explicit summary + review + re-confirm on state invalidation), non-color status indicators, 44px targets (`2.5.8`), zoom/responsive layout (`320–1920 px`). |
| https://support.rover.com/hc/en-us/articles/206195383-How-do-I-add-edit-or-delete-a-pet-profile | **`403 Forbidden`** | **Not retrieved (anti-bot/origin HTTP 403 block). Per integrity rules, no contents from this page were relied upon or fabricated.** |

## 2. Architecture Decisions Across Modalities
1. **Online Booking (`HOME`, `FACILITY`, `OUTDOOR` via `ServiceBookingPage.jsx`)**:
   - Retains the proven 3-step structure (*B1 Thú cưng và lịch* → *B2 Người chăm sóc* → *B3 Xác nhận*).
   - B1 integrates `"Thêm dặn dò riêng"` / `"Chỉnh sửa dặn dò"` launching `CareInstructionsEditor` tailored by `resolveServiceCarePrompts(serviceName, location)` plus an explicit, unchecked-by-default care confirmation checkbox.
   - B3 displays a clean Check Answers card showing confirmed profile & private notes with a `"Chỉnh sửa"` button returning directly to B1 and preserving all chosen dates, locations, pickup options, and preferred sitter.
2. **Shop Grooming (`FACILITY` UC-58 via `GroomingBookingPage.jsx`)**:
   - Preserves mandatory behavioral/skin safety triage (`GroomingQuestionsSection.jsx`) and adds optional per-pet `"Dặn dò chăm sóc riêng (không bắt buộc)"` saved on `GroomingAppointment.pets[].careNote`.
   - Excludes `careNote` from `quotePets` so optional instructions never distort server pricing (`BR-06`).
3. **Counter Booking (`UC-96` Sale Staff / Admin via `CounterBookingPage.jsx`)**:
   - Adds optional `"Dặn dò chăm sóc thêm theo khách (không bắt buộc)"` passed via `counterBookingInput.careNote`, recorded with `confirmedBy: staffId` and `source: 'COUNTER_STAFF_ASSISTED'`.
   - Applies unified `formatBookingAddress` across pickup and service address `<select>` elements and `comboDiscountLabel` on counter price breakdown.
4. **Calendar Redesign (`CAL-01`, `CAL-02`)**:
   - **Desktop (`>= 768 px`):** 96-row 15-min slot intervals for short services (`<= 20 min`, preserving `[data-index="0..47"]` at `:00`/`:30` slots alongside `[data-slot="0..95"]`), collapsible mini-month toggle (`"Ẩn lịch tháng"` / `"Lịch tháng"`), Vietnam time current-time line, readable `24px+` event height without hiding time labels, and explicit availability caveat explaining that selectable slots have not yet confirmed a specific sitter.
   - **Mobile (`< 768 px`):** Touch-first Day Strip + 15-min/30-min Slot Grid (`min-height: 44px`) shown by default (`compact={mobile}`), with `"Mở lịch tuần"` toggle for full timeline inspection when desired.
   - **Recurring Drafts:** Supports `SINGLE`, `FOLLOWING`, and `ALL` scopes when editing an existing multi-visit draft.
5. **UI Compliance (`AGENTS.md`)**:
   - Zero native `<select>` dropdown arrows across all booking, care, calendar, grooming, and counter pages (`appearance: none`, `-webkit-appearance: none`, `-moz-appearance: none`, `::-ms-expand { display: none }`, `min-height: 44px`).
   - Action links styled as buttons (`pwc-button`, `booking-details__maps-button`, `booking-care-panel__edit-link`) with descriptive accessible names; `customer-booking-detail` headings standardized on `--pwc-font-body`.
