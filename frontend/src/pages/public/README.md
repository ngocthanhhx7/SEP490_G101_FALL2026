# Public pages

`SignInPage` opens the shared native `Dialog` when login returns
`REGISTRATION_REQUIRED`, before asking for OTP. The popup links to `/register`
and can close to edit the contact. Verification/resend use the same popup if
the verified contact was replaced after the first send.

`ServiceBookingPage.jsx` owns the selected-service flow at `/booking/:serviceId`:
owned pets, confirmed address and per-visit schedule, system dispatch or explicit
employee selection, then a deterministic quote/consent/checkout confirmation.
Directed availability uses the backend's employee eligibility checks for every
visit, and confirmation rechecks them transactionally. Optional MATCH snapshots
prioritize advisory invitations; they never reserve or assign an employee.
Private draft fields stay in memory; uncertain confirmation retains its key/body.
The selected-service flow uses `BookingScheduleReview` on sitter selection and
confirmation: the first three chronological visits are visible by default,
with five visits per page on expansion. End times use the existing booking
duration and Vietnam time zone; confirmation retains per-visit location and
pickup details. Paging only changes presentation, never the submitted schedule.
UC25 uses private `UC25BookingDateTime`, `UC25WeekCalendar` and
`UC25CalendarTimeline` variants so the shared calendar consumers remain untouched.
The draft event exposes separate edit/remove buttons; removal updates the matching
visit/location/pickup and invalidates pricing. Immediate undo restores that visit
with a new pickup identity; subsequent draft edits clear undo. The last removal
leaves one empty slot for validation. No payment or API behavior changes.
Login uses role-specific workspaces and a validated authorized return path;
Customer defaults to Home. Guests can submit a sitter application with both
email and phone; account creation follows Admin approval. Catalogue and detail booking actions open
the selected-service route, not the login screen.

`SitterApplicationPage` collects Full-time/Part-time preference and previews
selected private images locally through `ApplicationImagePreview`. Blob URLs are
released when files change or the preview unmounts; selecting/viewing a file does
not upload it. Images are limited to JPG/PNG, 5 MB and 4 megapixel. Submission
errors identify the affected field/file and preserve input for correction.
The public application and pending owner editor share `ApplicationIdentityChoice`.
Both require one portrait and either the front and back of a CCCD or the
information page of a passport. Only the selected set is submitted.
The form also collects gender, residence, identity number, issue date and issuer from the applicant's document. The owned pending application editor can correct these values before review; the contract editor receives them as private editable hints. Historical applications can leave missing hints for Admin to fill.

`BookingCheckout.jsx` imports shared component-specific `booking-checkout.css`
so the same controls render in catalog and recommendation flows. Customer
completion ratings remain separate from public profile moderation.

PhoneHomePage reuses the responsive HomePage sections inside the mobile shell, with the same catalog and public footer. HomePage implements Figma 280:7416 using local exported images/icons and FC DK Cool Crayon, Nunito and the Figma navigation/wordmark fonts. The header and footer use their dedicated supplied frames; the old embedded shopping header is not used.

ServiceListPage reads `q`, `species`, `category`, `location`, `sort`, `page` and `shown` query parameters so header search, footer service links, filters and Back navigation preserve state. Desktop renders a 3-column (2-column at narrower widths) card grid with a 232px sidebar, breadcrumb, category chips, top search, result count, sorting control and numbered pagination; Mobile PWA renders a compact header flow with direct search, category chips, horizontal cards, load-more, filter bottom sheet and booking method selector (`service-catalog/`). Only published catalog entries carry real prices and service-detail actions. The empty/error/skeleton states remain explicit; illustrative care cards do not create unpublished offers.

`ServiceAreasPage` filters published area names locally by the entered characters. Search is case-insensitive but accent-sensitive (`á` differs from `a`, `đ` differs from `d`); multiple whitespace-separated terms can appear in any order. Shared area descriptions and misspelling guesses do not affect matches.

ProductListPage continues using `CatalogLayout` with the shared sidebar controls in `styles/catalog-layout.css` without regression. Its MSG99 toast uses a secondary Button rendered as a router Link to the existing cart, with a 44px touch target and visible keyboard focus; the shared toast and other pages remain unchanged.

The catalog uses photo cards, price badges, server-owned scope lists and detail links. `utils/service-visuals.js` (with a compatibility re-export at `pages/public/service-visuals.js`) gives each of the 13 demo service codes and vet-escort its own local photograph, shared by list cards, Home and detail pages; name/species fallbacks remain for other published services. Photo sources and licenses are recorded in `public/assets/services/credits.json` and `credits.html`. Editable prices come from the API. Header label: Dịch vụ. `frontend/index.html` explicitly selects the PawWorld paw SVG favicon.

`PublicServiceCards` and `service-cards.css` retain the Home page three-card service preview (`HomePage.jsx`), while `/services` (`ServiceListPage.jsx`) uses `DesktopServiceCard` and `MobileServiceCard` with unified `BookingCTA` and `BookingMethodSelector` without affecting Home or Products. Descriptions on Desktop catalog cards clamp cleanly while complete scope remains on the detail page.

`ServiceDetailsPage` renders the public service template. It uses the existing
catalog response and the published customer-visible steps in `ServiceCareWorkflow`.
Both booking entry points share `bookingActions`. The price section shows the
active catalog unit price and the selected service's approved read-only weight,
trait, multi-visit, tier, grooming size and pickup details in `ServicePriceDetails`.
Missing configurations remain explicitly unavailable; booking computes the personalized
quote. Customer-visible execution steps supply the standard activities. The separate service-benefits and policy sections are omitted on desktop
and mobile; safety notices, service scope and the published care workflow remain.
Legacy pricing prose is not displayed. `service-detail.css` is scoped to the
detail template. Service details and the selected-service booking page use
`ServiceBackLink` for Quay lại: return through the current router history when
available, otherwise fall back to the catalog (detail) or selected service
(booking). The mobile app shell uses the same behavior and hides page-level
Back controls. Existing catalog query and scroll restoration is preserved.
The "Dịch vụ khác" links use published catalog entries and mark the current service.
UC-09 has two public pages: `/service-areas` lists published open area names in a compact multi-column grid without repeating boilerplate descriptions, while `/service-policies` displays the five R3 booking policy blocks using numbers from `GET /api/v1/service-areas/booking-policy`, reads the responsibility text from `GET /api/v1/public/public-policies` (slug `booking`), and links to `/services`.
The separate `/policies/purchase` page displays the five R3 purchase rules from current operational configuration. The `/policies` library continues to serve approved legal documents.
The service policies page shows the standard error state without hidden fallback numbers when the public booking policy endpoint fails or returns incomplete limits.

PublicSiteLayout handles cross-route Home anchors and focus. Responsive checks cover desktop and 320/390px widths; role dashboards keep their own layout.

AboutPage adapts Figma 2:2724 to dog/cat care, the product storefront and the current five-member project team, without nutrition, donation or partner claims. ContactPage adapts the supplied help/contact references: searchable FAQs, category filters, expandable answers and a consented email form with optional phone. Messages use the same-origin contact API, retain input on failure and confirm only SMTP acceptance. The recipient comes from server configuration; no unrelated reference-brand contact details are copied. No contact data is saved to browser storage.

`ContactPage` owns FAQ filters and the responsive page layout. `ContactMessageForm` owns field presentation and form state. The wide card and phone dialog share the same draft and submission state when the viewport changes.

SignInPage adapts Figma 2:5284 to the existing OTP flow. Email and SMS use the session adapter; Vietnamese local phone numbers are normalized to +84 before submission. sign-in.css owns all login styling, while auth-public.css retains registration/application styling. Header/footer remain owned by PublicSiteLayout. The registration link opens /register; social/password sign-in is outside this OTP flow. See [verification](../../../../doc/testing/login-email-sms-refresh.md).

RegistrationPage owns role choice and progression within the shared public header/footer. CustomerRegistrationPage runs three phases inside the card: basic information (structured name, DD/MM/YYYY birth date, gender), contacts (both email and phone plus the OTP channel; the OTP request is blocked until registration policies load) and OTP verification with policy consent. The OTP request also sends the other contact so its format and ownership (MSG05) are checked before a code is sent; the verification sends birth date, gender and that second contact (`registrationProfile`). Server field error codes are shown under their field on the phase that owns it. `registration/` holds the shared `RegistrationStepper` and the customer phase views. SitterApplicationPage opens after loading a guest intake capability, without account registration or email OTP first. The form is split into three phases (personal details, desired work, documents and consent); a validation or server field error returns to the phase that owns the field. It collects both email and phone, uses the dedicated applicant-document upload adapter, policy consent and server receipts. Switching roles keeps the public layout. The application-status route also uses PublicSiteLayout. See [registration flow](../../../../doc/testing/registration-sitter-flow.md).

The signed-in apply entry opens the status page for the owner's open
application. During cooldown, the form shows MSG38 with the server-formatted
Vietnam date. Refresh checks the server's canReapply flag before restoring the
form. Public OTP status provides a reapplication link when its server projection
permits it.

`ProductListPage.jsx` and `ProductDetailsPage.jsx` are the public shop at `/products` and `/products/:productId`. Filters live in the URL (`q`, `category`, `pet`); only Shown products are returned by the API. A guest pressing "Thêm vào giỏ hàng" is sent to sign-in and returns to the product page. Out-of-stock products lock the button (MSG98). Pressing + when the quantity already equals what can be sold shows MSG58 and the number does not go up (D-219; `QuantityStepper` `onLimit`); the cart still locks + at that quantity. A quantity above what can be sold when adding re-reads the product and shows MSG58 with the current number. Product Details shows the photos through `ProductGallery` (D-249): the large photo with a thumbnail row below it when the product has two or more photos, the single photo alone, or the brand placeholder when it has none. Product List and the cart keep showing the first photo.

The storefront also keeps `page` in the URL and uses server pagination. Home
switches its existing three-card service section to `HomeProductPreview` only
when Products is selected. Shared storefront styling lives in `styles/storefront.css`.
Inherited product images and their source hashes are in `public/assets/products/credits.json`;
no old checkout fees, ratings or sales figures are copied.

UC-56 uses its own compact detail layout in `product-detail.css`: capped square
hero and gallery, readable body-font product title, narrower desktop image
column, stacked mobile sections and touch-sized actions. Purchase policy links
reuse UC-09; rating and stock information remains visible without changing
the shared storefront styles.

Service and product lists share `CatalogLayout`: a desktop sidebar and a compact filter dialog. Service filters use published categories/species/locations and base-price sorting; product filters use the API-supported category/pet type and preserve URL pagination/search. Home benefits cover both care and shopping without nutrition or provider promises.

application-status/ApplicantWorkspacePage owns the authenticated application workspace and pending editor; registration routes existing active applicants here. Receipt-code verification is optional collapsed guest fallback, not a second challenge for signed-in owners.

Directed booking automatically opens the service-registered sitter directory, sorted by public Customer rating; newcomers remain visible at the end. Load-more retains prior selections. Sitters failing any visit’s eligibility are visible with disabled radios and a reason. Customers with completed care history use direct selection; recommendations remain available only before their first completed care visit, according to server-owned checkout options.

`PhoneHomePage` is the Guest landing on compact browsers and installed PWA viewports. It links to existing service, booking, pet, shop and account flows.
Wide viewports keep `HomePage`.
On compact screens, `ServiceBasket` opens in a dialog and separates quote editing
from selecting a time and address for each visit. `BookingCheckoutForm` owns
confirmation and replays the same command when the server result is uncertain.

The booking calendar shows a Monday-first Vietnam-local time grid with a month
navigator on wide screens and a single-day timeline on phones. In the UC-25
single-pet layout, a free cell adds a visit; selecting a visit block or the visit
selector enters edit mode, and a subsequent free cell moves that visit. Direct
entry adds a visit using a Vietnamese date and a start time. The draft checks
notice, span, overlapping visits and the 60-visit limit before adding/moving;
availability and checkout still validate the authoritative schedule. Other
calendar callers retain their existing behavior.

BookingFlow numbers visits from earliest to latest after validating the draft,
before availability and confirmation. The availability request and its unavailable
visit labels use that same ordered schedule; selecting times never changes their
values. Overlapping visits still require correction before requesting a quote.
The website manual date/time field displays `dd/mm/yyyy HH:mm` independently
of browser locale; it validates actual calendar dates and keeps Vietnam-local
ISO values for API conversion. The step-one action explains why it is blocked
when no confirmed address in an open service area exists, and directs the
customer to the address management link. Valid drafts continue to sitter review.

The customer UC-25 route uses the single-pet layout (R3 03/12/2026, GBR-20):
one pet for each booking, with another booking required for a different pet.
The accessible pet dropdown shows incompatible pets disabled with an explanation.
Its trigger uses the text actions Chọn, Thay đổi and Đóng instead of arrows;
the accessible label/value, keyboard handling and selected-option check remain
unchanged. The options overlay is anchored to the trigger and does not move
the help text, address or other booking fields when opened or closed.
Native selects in the same panel also keep their arrows hidden.
The step-one pet/address panel follows the compact reference layout (pet,
care-profile link, visit count, confirmed address, address-management link).
Optional care requirements remain editable in a separate disclosure outside the
panel; they are preserved in the existing draft and checkout payload.
The draft summary presents the schedule and current server quote side by side,
including base price, applied surcharge lines, per-visit price, both discounts
and the total; phones stack these sections. No pricing rules are evaluated in
the browser. A changed quote returns the customer to the draft to review the
new price before confirming again. The historical batch-capable BookingFlow
compatibility path is not enabled by the customer UC-25 route.
The phone layout stacks visit fields, keeps touch-sized controls and uses the
same validation messages and date format as desktop. The selected service is
fixed on both layouts.
The preferred-sitter list is restricted to people who previously cared for the
chosen pet. Confirmation includes the selected profile version and responsibility
policy, uses the original single-booking checkout endpoint, and replays the same
key/body when uncertain. Returning from the pet/address management tab
refreshes setup and invalidates changed selected profiles and quotes.

ContactPage consumes the public storefront directory, including configured locations and directions. The directory anchor is available on a cold navigation.
