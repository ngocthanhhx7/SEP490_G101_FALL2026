# Pure UI helpers

`stock-format.js` formats integer stock quantities and signed history deltas, including
+0. It performs no availability or status calculation. Receipt days reuse `formatDay`.

`stock-adjustment-validation.js` checks required form values and calculates only the
local stock preview; backend transactions remain authoritative. `stock-adjustment-format.js`
formats Unicode minus deltas and lowercase reason labels without changing receipt +0.

`role-access.js` accepts exactly one account role (including the legacy scalar
adapter shape). Mixed/duplicate roles fail closed; they are not normalized by
privilege priority. ADMIN retains the existing STAFF-operation permission rule.

`product-photo.js` maps generated product-photo URLs to the Admin reader for hidden
product previews. Static assets keep their paths; this is URL formatting only.

Reusable pure formatting and data helpers belong here, including `catalog-format.js`. They do not fetch APIs or import services, pages, contexts or components. Keep domain/financial authority in backend services; UI formatting cannot determine the amount charged.

`product-format.js` formats integer VND and order dates and maps backend error codes to the R3 messages in `constants/product-messages.js`. It also reads a price typed as `250000` or `250.000` (`parsePriceInput`) and shows a saved one the same way (`formatPriceInput`); the backend checks it again. It does not calculate money.

`supplier-validation.js` mirrors the supplier rules for the form (10-digit mobile starting with 0, 11-digit landline starting with 02, or `+84` form with spaces, dots, hyphens and parentheses dropped; 10-digit `4-3-3` and 11-digit `3-4-4` phone display formatting; stripping invisible Unicode format chars `\p{Cf}` from names; email shape; a phone or an email needed) so mistakes show before sending; the backend checks them again.

`counter-sale-format.js` định dạng giờ nhận tiền theo Asia/Ho_Chi_Minh, không phụ thuộc timezone máy. Tiền VND dùng product-format.js; MSG110/111/112 ở constants, không tính totals tại UI.
`goods-receipt-validation.js` mirrors the goods receipt rules for the form (a whole quantity from 1, a quantity taken in from 0 to the quantity received, a reason where goods are rejected) and works out the rejected quantity, so mistakes show before sending; the backend checks them again.

`booking-presentation.js` owns shared Customer-readable booking labels, status explanations and Vietnam date/VND formatting. Unknown states remain explicit; formatting does not change server status, payment or totals.

`shop-grooming.js` recognizes shop grooming services (location `FACILITY` and category Vệ sinh or Làm đẹp) and returns the booking buttons for a service. `grooming-booking.js` holds the pure helpers of the grooming booking page: date and appointment labels, the seven-day window, and which pets and answers go into slots, price and booking. `grooming-staff-format.js` formats Vietnam date/time, phone, compact VND, pet summary and customer intake declarations for the Staff Grooming Appointments screen without calling APIs or computing money. `grooming-hand-back-errors.js` maps API error codes and statuses from Staff Grooming Hand-Back & Payment actions to approved Vietnamese messages in `constants/grooming-messages.js` without reading raw `failure.message`.

`system-settings-format.js` owns pure formatting, pickup distance tier normalization/auto-sync/validation, faulty product claim window validation, unified history merging, and Vietnamese API error mapping for Admin System Settings without calling APIs.

`navigation-search.js` owns pure diacritic-insensitive navigation filtering, keyword matching, active path resolution, and sequential group organization for collapsible workspace shells without importing React or services.

`person-name.js` owns pure Option 2 name normalization, composition (`familyAndMiddleName` + `givenName`), legacy single-string display-name splitting for pre-fill, `getDisplayInitials` (extracting letter-only avatar initials while ignoring parenthetical tags like `(Demo)`), and client-side structured name validation matching backend rules.

`dispatch-format.js` owns pure dispatch labels, `canProposeDispatchRecovery` (shared between the recovery tab and empty picker state), `formatDispatchDateTime`, `formatDispatchTimeRange`, `formatPetSummary`, `formatLocationLabel`, `summarizeBlockedReasons`, and `summarizeCandidateStrengths` (using display-only thresholds in `STRENGTH_DISPLAY_THRESHOLDS` grounded in verified history without affecting ranking).

`birth-date.js` owns pure DD/MM/YYYY birth-date typing format and parsing (real calendar date from 1900, not after today in Asia/Ho_Chi_Minh) for registration without calling APIs. Messages: empty MSG01, wrong format or impossible day "Ngày sinh không hợp lệ.", after today "Ngày sinh không được sau ngày hôm nay."

`service-workflow-validation.js` mirrors service workflow draft/publication constraints (step/photo-slot/field limits, phase ordering, safety/skip compatibility, and species/location branch coverage) and formats workflow applicability and Vietnam timestamps without calling APIs.

UC-25 (PR #719, R3 2026-12-03, pp. 136 and 246): online entry points use
Admin-published HOME/OUTDOOR locations and FACILITY for non-grooming services,
instead of the HOME/OUTDOOR-only scope recorded on 2026-12-01. A service with
no supported location cannot enter general online booking. FACILITY grooming
(Vệ sinh/Làm đẹp) retains UC-58; this does not change UC-96 counter booking.
The backend remains authoritative for published location, duration, pickup
eligibility and approved prices. The scope revision is subject to PR review.

`calendar-date.js` also provides pure Vietnam-timezone (`Asia/Ho_Chi_Minh`) time and range formatters (`formatVietnamTime`, `formatVietnamTimeDate`, `formatVietnamTimeRange`) used across sitter visit and care views without network or state side effects.

`ranking-factors.js` distinguishes M2 seven-factor breakdowns from historic five-factor policies. Display and simulation use the weights returned by the API.

`mailbox.js` validates email syntax and length for contact fields before submission.
