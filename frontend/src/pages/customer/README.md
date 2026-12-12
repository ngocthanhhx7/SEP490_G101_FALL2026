# Customer pages

Customer-owned profile, service-address, pet and booking presentation belongs here.
Shared transport belongs in `../../services`; backend enforces ownership.

`PetOnboardingWizard` owns the eight-phase create-only presentation: identity,
local photo preview, breed/age, weight, daily care, contacts, health choice, review.
`usePetCreation` retains independent idempotent create/photo attempts: no writes
before review, no second pet after a photo failure. Existing profile edits retain
the grouped editor. `PetCareFields` shares care status controls with both flows;
`PetVaccinations` displays bounded vaccine/date rows and keeps the existing
owner-declared note contract via `utils/pet-vaccinations.js`. No medical inference
or migration is performed. Health import retains consent and explicit review.

`CustomerBookingsPage` is the single Customer service-order entry on desktop and
mobile (`/account/bookings`): owner-scoped order history, upcoming-care summary,
date/group filters, shop grooming appointments (with cancellation), pet names from
saved checkout snapshots, and a payOS CTA only for server-eligible prepay bookings.
The former desktop `/customer` care dashboard now redirects to this order page;
`MobileCareHome` remains the separate mobile home tab with a next-visit preview.
`CustomerDashboardPage` remains available as a reusable legacy presentation but
is no longer a separate Customer navigation destination.
`CustomerProfilePage` shares the versioned personal profile form across Customer,
Pet Sitter, Admin, Staff and Sale Staff. The adapter selects the role-specific API. Verified contacts
are masked by default, can be revealed individually through an owner-scoped no-store read, and are managed through the embedded OTP contact-change flow. Account navigation/layout
belongs in layouts and routes; see the Customer account UI plan under doc/ui-ux.

## Current runtime

- `CustomerCarePage` serves `/account/pets`, `/account/pets/:petId` and
  `/account/addresses` using `customer-care-api.js` and shared `/pet-care` data
  consumed by checkout/matching. Create/edit/archive commands retain operation
  keys after uncertain responses and edits/archives check expected versions.
- Pet intake includes breed, species-specific traits, weight, approximate age,
  sex and known/unknown/not-provided care notes. These are owner declarations,
  not verified medical records. Confirmation resets during edits.
- Address intake uses `AddressSearch` and `VietmapView`, work areas, full address,
  coordinates, explicit pin confirmation and private access notes. Changing
  location/area/pin resets confirmation. Owner management uses
  `/pet-care/addresses/manage`; the matching list stays minimal.
- `CustomerBookingsPage` reads owner-scoped `/bookings` across all states with
  cursor pagination and server-side group/date filters; details open the existing
  checkout confirmation, and
  `visit-schedule/VisitSchedulePage.jsx` serves `/account/bookings/:bookingId/visits`
  (`UC-28`) using the same owner-scoped booking details read.
  `/account/notifications` uses durable notifications and read receipts.
- `BookingPaymentAction` is shared by list cards (including mobile) and the detail
  price panel. It reuses the checkout `paymentLink` command with an idempotency key,
  validates the HTTPS payOS URL and blocks uncertain retries until read refresh.
  Only the backend-verified booking state can confirm successful payment;
  POSTPAY, already-paid and expired bookings have no prepay button.
  UC-49 uses a responsive payment summary with saved visit prices, separate
  multi-visit and tier discounts, original total and original payment deadline.
  PayOS return/cancel redirects reopen the owner-scoped booking with
  `view=payment`; the browser never confirms payment. Missing snapshot fields
  remain unknown rather than being recalculated from current policies.
  The payment summary uses available content width for its column layout.
  On narrow layouts the bill and payment action precede the schedule;
  schedules above three visits use a native disclosure with all saved visit
  dates and amounts still available. The payment notice is inline rather
  than covering the mobile screen.
- `CustomerProfilePage` loads the signed-in user's profile via GET and saves via PATCH
  with CSRF and `expectedVersion`. To reveal one verified contact, the adapter calls
  `GET /api/v1/me/{profilePath}/contacts/{channel}` with `EMAIL` or `PHONE`.
  The role selects `profile`, `sitter-personal-profile`, `admin-personal-profile`,
  `staff-personal-profile` or `sale-staff-personal-profile`. The response contains
  `data.channel` and `data.value` and uses `Cache-Control: private, no-store`.
- The separate
  `CustomerUnpaidBookingsPage` displays unpaid projections/payment intents;
  browser return URLs cannot establish payment success.

Legacy pet/address pages and adapters remain for import compatibility. Their
old `/pets` and `/addresses` contracts are not the current management source.

## Remaining boundaries

`RecommendationCheckout.jsx` bridges supported home-care shortlist selections to
the ordinary quote/checkout API with a MATCH reference. Specialized clinic,
distance and boarding plans retain Staff review. `BookingSitterRatings.jsx` shows one
rating button per pet sitter who finished a visit while the server returns a
`ratingDeadlineAt` for the booking, and opens `VerifiedVisitRating.jsx` in a dialog.
The owner checkout read supplies `ratingSitterVisits` separately from operational
care shifts, including Admin-verified Work done visits (GBR-24/48). The dialog
shows service, booking dates, sitter and distinct booked-visit count, requires
an explicit 1–5 star choice, accepts optional comments and shows MSG138 as a toast
after a confirmed save. That form preserves uncertain retry payloads.

`SitterRecommendationsPage` displays an advisory shortlist from shared owned
pets/confirmed addresses; it never sets prices or sends offers.
`DirectedBookingProposalPage` is mounted at `/account/schedule-proposals/:proposalId`.
It reads an owner-scoped proposal, shows the assigned sitter name when available,
and retains the same slot/key after an uncertain confirmation. Changing the proposal
route clears prior command state. Confirmation creates an invitation, not an assignment.
Booking confirmation shows authoritative care-shift state and check-in/out timestamps.
New checkout care snapshots are accessible
through the assigned employee care endpoints; legacy visits fail unavailable.
See [checks and remaining gates](../../../../doc/testing/care-matching-outcomes-2026-10-30.md).

`ShoppingCartPage`, `ProductCheckoutPage` and `MyProductOrdersPage` cover `/customer/cart`, `/customer/product-checkout` and `/customer/product-orders`. Checkout matches saved addresses to the active areas in the pet-care catalog and applies the cart tariff to eligible deliveries. It labels addresses outside active areas as Ngoài khu vực phục vụ and shows MSG18 below the address field. Placed orders display the backend's amounts. An unchanged order reuses its idempotency key after an uncertain response.

Product-order history is reachable from the Customer account sidebar (Mua sắm) and avatar menu. It uses the account workspace at the existing `/customer/product-orders` URL; list/detail reads remain owner-scoped.

UC-61 cart selection is a temporary deletion-only UI state. The Customer can
select individual lines or all lines and confirm removal in a dialog. The
shared cart provider applies one server-returned cart after a bulk removal;
checkout still uses the entire remaining cart, not selected checkboxes.

Service order history uses recognizable service/pet names, scheduled date/count, server-owned amount and explanatory status. A white detail link beside the status opens `/account/bookings/:bookingId` within the Customer workspace; the detail reuses the saved checkout view, payment/reconciliation, travel and rating behavior. IDs stay secondary lookup references. Missing legacy fields are shown as unknown instead of invented values.

`CustomerCarePage` keeps the route facade and delegates pets to `CustomerPetsPage`; the address workspace stays separate. `CustomerPetForm` groups editable self-reported care notes inside the existing native dialog. Pure draft/status formatting lives in `utils/customer-pet-profile.js`; transport and ownership remain unchanged. See [profile/photo experience](../../../../doc/ui-ux/profile-and-pet-experience-2026-11-09.md).

Pet editing uses four explicit groups with retained draft values; invalid fields reveal their group. The dialog keeps header/actions outside the scrollable form body.

PetRecordImport presents untrusted Gemini suggestions with excerpts, editable fields, per-field opt-in and explicit confirmation; applying only modifies the draft, existing pet save handles ownership/version checks.

`PetProfileDetails` presents the owned pet photo/identity, daily care, health and support notes using existing careProfile statuses. Contextual edit buttons select the matching form group; the AI entry opens the existing consent/review/draft workflow. Photo controls use the existing AvatarEditor in a separate dialog. No health verification, derived vaccine validity, additional persistence or public sharing is inferred from this presentation.


`ComplaintSubmitPage` uses the Customer-only booking route and the Complaints eligibility API. `CustomerBookingDetailPage` owns the Overdue status and deadline from the booking response. It uses the optional `visitActions` prop on the shared checkout confirmation to show status and actions on the booked visit rows, or one action above the list for eligible all-cancelled bookings. Eligibility links each care visit to its booked row through `customerVisitId` when present. The form and complaint history share one route, including result notifications that select a complaint via the `complaint` query. Complaint eligibility and history never override the booking's payment state or deadline.

`CustomerBookingDetailPage.jsx` uses the shared read-only booking detail while retaining the existing checkout confirmation actions and owner-scoped transport.

Submission and objection preserve body/key and freeze edits after uncertain replies. Shared detail uses operational IDs and legacy customerVisitId for complaint actions.

`GroomingBookingPage.jsx` is the Customer-only shop grooming booking page (route `/grooming-booking`, optional `?serviceId=` preselects a service for each pet that offers it). It shows three steps (pets and services, one set of questions per pet, hourly slot) and a final-price panel with the tier discount. Step 1 uses an overlay multi-select pet dropdown; opening it does not reflow the steps, and selected pets retain their own service choices below it. The page loads options, the customer's pets, slots and quotes through `services/grooming-booking-api.js`; state, request ordering and the Idempotency-Key per request live in `hooks/useGroomingBooking.js`, and the sections in `components/grooming/`. A pet that bites or scratches is shown the call-the-shop message (MSG63) in place and leaves slots, price and booking. A full slot is greyed out, a taken slot shows MSG64 and reloads the slots, and a created appointment shows MSG65. The sentences for a changed price or a pet that already has an appointment come from the API reply. Shop services are recognized by the category names Vệ sinh and Làm đẹp (`utils/shop-grooming.js`). The pickup card defaults to customer drop-off and collection at the shop. When available, opting in shows confirmed addresses and the pickup quote. The form switches back to drop-off when the pickup distance cannot be quoted or is out of range. The price panel explains why confirmation is disabled.

For UC-58, the questions show per-pet completion, and the price panel lists all unfinished confirmation requirements. An empty or fully occupied roster is distinguished from loading or request failure. Slot and quote results are bound to the current request and revision; confirmation never uses availability or pricing from an outdated selection. A customer may reload an empty slot list after the shop roster changes. Phones retain all the same fields and controls in a single-column layout with compact cards, wrapping price labels and touch-sized options.

`BookingChangeDialog` uses the Customer booking-change options on Booking Details. It offers one visit or the remaining eligible visits of the booking, shows near visits that keep their old time, and uses the same request body and key when retrying an uncertain submission. Boarding and visits below the lead-time threshold follow server eligibility. Transport is in `services/booking-change-api.js`.

`BookingCareInstructionsPage` (UC-40) retains the desktop visit list and uses a
compact visit picker on mobile. It shows the selected service, time and sitter,
and lists eligible same-pet later visits before confirmation. The server
validates the two-hour cutoff, versions and ownership; an uncertain save must
be refreshed before another confirmation.

`CustomerBookingsPage.jsx` loads all shop grooming appointments (`upcoming: false`) alongside visit-based bookings, filters grooming items consistently with the active group filter (`all`/`upcoming`/`ongoing`/`payment`/`history`), and opens `CustomerGroomingDetailDialog` (`Thanh toán`, `Tiến độ`, `Chứng từ` with `<PriceBreakdown />`, surcharge approval evidence, payment/refund history, honest e-invoice state, and `<PaymentReceiptModal />`).
