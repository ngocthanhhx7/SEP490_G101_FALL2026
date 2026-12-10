# UC25 — Authenticated browser E2E

Run: 2026-12-10. Application commit `fe8ecbdd`, rebased onto develop `7c47eb08`.
Isolated loopback demo at port 4523, actual frontend build, backend and local in-memory MongoDB. Customer authentication through the fixture login flow. No production providers, real payments or existing demo data were changed.

## Results

| Viewport | Booking ID | Visits (Vietnam time) | API status | Booking state | Total |
| --- | --- | --- | --- | --- | ---: |
| Desktop 1440 | `6b1a1883a12e429110ad1229` | 15/12/2026 09:15 and 11:15 | 200 | AWAITING_PAYMENT | 235,200 VND |
| Mobile 390 | `6b1a18c1a12e429110ad1232` | 18/12/2026 09:15 and 11:15 | 200 | AWAITING_PAYMENT | 259,200 VND |

Both browser scenarios entered visits, rejected an insufficient notice and an overlapping visit, deleted and restored a draft visit, requested the real backend quote, reviewed the sitter and confirmation steps, checked care consent, submitted the booking and read it back from the checkout API. The first mobile attempt was rejected by the existing pet-schedule conflict guard; the retry used a non-conflicting date and succeeded. Both saved bookings contain two HOME visits; both remain UNPAID with PREPAY mode. No payment was initiated.

- `desktop-calendar-delete.png`, `mobile-calendar-delete.png`: draft visit removal and undo control.
- `*-01-price.png`: pricing step; `*-02-sitter.png`: sitter step; `*-03-confirm.png`: final review; `*-04-payment.png`: created booking awaiting payment.
- `results.json`: actual read-back results and viewport metrics (no horizontal overflow).

## Regression checks (including PR #869 review fixes)

- Frontend: full `npm test` run on 2026-12-10 after the review fixes: 291/291 suites and 2,956/2,956 tests passed, exit code 0, 328.06 s.
- Review-specific rerun: 74/74 tests across `uc25-single-pet-layout.test.jsx` and `service-booking.test.jsx`. The delete/undo and final-payload test took 1,071 ms with scoped DOM queries and the original 5,000 ms timeout. The legacy test now exercises the new edit/delete controls, focus on the invalid 61-visit count and no quote API call.
- Backend checkout integration: 86/86 tests in the dedicated suite.
- ESLint and Vite production build: pass. Jest reports React act warnings; Vite reports a large-chunk warning.
- Separate browser fixture evidence: 45 screenshots at 1440/390/320 px for short visits, draft deletion/undo, long schedule pagination and validation focus. These fixture scenarios are not authenticated backend E2E.

Scope: authenticated E2E verifies the HOME booking flow through booking creation, not real payment, production deployment, all location variants or a full-repository test run.
