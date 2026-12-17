# Employee Scheduling And Checkout

Implemented demo composition, 30 October 2026. Authentication is mandatory; all mutations need
same-origin CSRF. Versioned mutations also need an `Idempotency-Key`. Unknown acknowledgements
must be reconciled/retried with the original payload and key. Responses are private/no-store.

## Travel And Map Search

Travel requires `VISIT_TRAVEL_ENABLED=true` as well as employee scheduling. Authentication,
CSRF for writes, private/no-store responses and ownership checks are mandatory.

| Method/path under `/api/v1/employee-scheduling` | Input/result |
| --- | --- |
| GET `/travel-visits` | Staff/Admin; current assigned travel-window visits, cursor pagination, 20 per page |
| GET `/visits/:id/travel` | Assigned employee, owning customer or Staff/Admin; latest status and fresh location only |
| POST `/visits/:id/travel` | Assigned employee; action START/STOP/ARRIVED and expectedVersion |
| PUT `/visits/:id/travel/location` | Assigned employee; sessionId, coordinates [lng,lat], accuracyMeters, observedAt |
| POST `/visits/:id/travel/eta` | Authorized viewer; empty object; advisory minutes/source/observedAt/recordedAt/arrivalAt |

Travel transitions use optimistic expectedVersion, not an idempotency ledger. After an uncertain
acknowledgement read the current state before another transition. GPS samples are monotonic per
session; STOP/ARRIVED rotates away the session and removes its coordinates. Rate limits per
account/instance: 120 reads, 20 writes, 2 ETA calculations per minute. No background GPS promise,
care completion, automatic assignment change or financial effect. The window opens 30 minutes
before startAt while the visit is assigned. Check-in or endAt closes it. Freshness is 90 seconds
and maximum accuracy error is 100 m. The owner tracker exposes the journey entry only inside the
window and while travel is enabled. Coordinates require explicit employee sharing.

Live Dog Walk tracking (UC-46) uses the same travel gate and private route middleware.
The assigned sitter explicitly starts sharing after recorded check-in. Only the active
sitter assigned to the visit and the booking's customer can read that walk. Non-walk services and
closed visits have no live view. This is foreground GPS, sampled every five seconds while sharing. Visible customer views poll every three seconds.
The line connects recent samples in view memory only and resets on session changes or stale GPS. Customers see a stale-location message (MSG146) when no recent
location is available. The tracker links to the incident form for the same visit when
the incident runtime is enabled.

| Method/path under `/api/v1/employee-scheduling` | Input/result |
| --- | --- |
| GET `/visits/:id/dog-walk` | Assigned sitter or owning customer; current sharing status, fresh location and `homeCoordinates` while available |
| POST `/visits/:id/dog-walk` | Assigned sitter; action START/STOP and expectedVersion |
| PUT `/visits/:id/dog-walk/location` | Assigned sitter; same sample contract as pre-visit travel |

The walk uses a separate record in the existing expiring travel collection from check-in until
check-out (GBR-41). New updates replace the previous coordinate. Stop clears the coordinate,
and check-out or operational closure deletes the record in the same transaction. The existing
TTL expires unattended records two hours after the later of the scheduled end and sharing start.

Map API `/api/v1/maps/search` accepts POST `{query}` with `MAPS_ENABLED=true`. Configured
Google returns at most five `{label, coordinates}` results. Vietmap returns
`{label, provider:'VIETMAP', refId}` and requires POST `/api/v1/maps/places/resolve`
with `{provider, refId}` for the selected suggestion. Both endpoints share a ten-request budget
per account/minute/instance. Suggestions do not save or confirm customer addresses.
See [provider setup](../deployment/google-goong-maps.md).

## Checkout

Root `/api/v1/checkout`, CUSTOMER only, opt-in `BOOKING_CHECKOUT_ENABLED=true`.

| Method/path | Input and result |
| --- | --- |
| GET `/options` | Previous sitters, configured facility address, booking limits, responsibility policy version, payment window and `recommendationAllowed: false` |
| POST `/availability` | Owned current `quoteId`, one `visit`; UC-25 checks the selected pet's previous sitters and returns current eligibility and safe unavailable reasons |
| POST `/pickup-quotes` | UC-25: owned confirmed `addressId`; returns `allowed`, `distanceMeters`, `distanceKm`, `maxKm`, `policyVersion` and, when allowed, `feeVnd` and tier; unknown distance returns an explicit error |
| POST `/bookings` | Owned `quoteId`, `acceptServicePolicies=true`, `visits` with `itemIndex`, `startAt`, `location`, optional owned `addressId` and `requestedSitterId` |
| GET `/bookings/:id` | Owning customer's persisted booking, customer visit presentation and pending schedule proposals |
| POST `/bookings/:id/payment-link` | Server-owned amount/order reference; provider URL or explicit provider/reconciliation error |

### UC-25 website checkout (R3 2026-12-03)

The online quote, availability and checkout require one pet and one service
per booking, with up to 60 visits. The published locations determine which
of HOME, OUTDOOR and FACILITY can be used for each visit; no default HOME is
inferred. HOME/OUTDOOR require an owned confirmed address in an open service
area. FACILITY uses the configured server-side facility address and rejects
a visit-level `addressId`. The proposed FACILITY scope in PR #719 is supported
by R3 UC-25 normal flow step 4 (p. 136) and Screen 7.1.1 (p. 246), subject
to review of the earlier 2026-12-01 HOME/OUTDOOR decision. Shop grooming
(Vệ sinh/Làm đẹp) remains UC-58, and UC-96 counter rules are unchanged.

Legacy availability requests may still include `directory: true, page`;
they do not expand the result beyond the selected pet's previous sitters.
The response includes `sitters`, `nextPage: null`, `complete: true` and
a status; a previous sitter is not an eligible invitee merely because
they appear in this response.

Only FACILITY visits may carry optional
`pickup: {addressId, policyVersion, expectedFeeVnd}`. The server recalculates
the road distance and approved round-trip fee; it does not trust the client
amount. The pickup preview can return `allowed: false` when the address is
too far. R3 UC-25 alternative step 4.1 (p. 137) allows a shop visit without
pickup when it is too far (MSG172) or the distance cannot be determined
(MSG173). Checkout rejects stale pickup quotes (409 `PICKUP_QUOTE_CHANGED`),
excessive distance (422 `PICKUP_DISTANCE_EXCEEDED`), or unavailable distance
(503 `PICKUP_DISTANCE_UNAVAILABLE`) before saving, with a visit-indexed
`lineFields[index].pickup` reason. The client may requote or remove pickup
and explicitly confirm again. Unstructured transport errors still require
idempotent reconciliation.

The checkout body includes versioned `careInstructionsConsent: {petId,
petVersion}` (UC-40), optional pre-checkout `careInstructions` (`{pets, tasks,
homeAccessNote, confirmed: true}`), and responsibility policy consent; optional
`visits[].careRequirements` is separate from the pet-profile instructions.
Custom customer tasks inside `careInstructions.tasks` are strictly optional
(`required: false`); submitting `required: true` on non-reserved custom task IDs
is rejected with `422 VALIDATION_FAILED`, and medication directives return
`422 MEDICATION_TASK_NOT_ALLOWED`. When `careInstructions` contains notes or
custom tasks, `confirmed: true` is enforced (`422 CARE_INSTRUCTIONS_CONSENT_REQUIRED`),
persisting `visit.careInstructions` v1 atomically in the checkout transaction
before payment (`homeAccessNote` is cleared when all visit locations are
`FACILITY` without pickup). Addresses outside Hanoi operational bounds or
contradicting Hanoi `areaCode` return `422 ADDRESS_OUT_OF_SERVICE_AREA`.
`GET /options` also exposes `serverNow` for server-clock cutoff synchronization,
while optional `careNote` (<=500 chars, medication-guarded) is accepted for
Shop Grooming (`UC-58`) and Counter Checkout (`UC-96`, tagged with
`source: 'COUNTER_STAFF_ASSISTED'` and `confirmedBy: counter.staffId`).
A stale quote returns 409 `QUOTE_CHANGED` (MSG153); the customer must review a
fresh total and reconfirm before anything is saved. For a previous sitter
who cannot take a visit, 409 `SITTER_AVAILABILITY_CONSENT_REQUIRED` (MSG162)
identifies affected request indexes. Explicit
`visits[].acceptUnavailableSitter: true` on reviewable visits records the
consent, not eligibility. Those visits need Staff review after verified
payment; no automatic offer or direct replacement bypasses customer consent.
Non-reviewable errors remain blocking. New UC-25 bookings are PREPAY;
invitations cannot begin before verified full payment.

For UC-87 (GBR-24/48), the owner booking read includes `ratingDeadlineAt`,
`ratedSitterIds` and `ratingSitterVisits`: bounded eligible visit references
with `id`, `sitterId`, `sitterName`, `version`, `customerVisitId`, dates and
service label. These are separate from operational `careShifts`. An Admin-verified
Work done closure counts; unresolved closure blocks readiness and verified No
service is not a rateable visit. The client groups references by sitter and
distinct booked visit. The review write still rechecks ownership, terminal
booking, seven-day deadline, immutable completion credit, version and uniqueness;
the projection does not grant permission to write.

The existing owner-scoped visit tracker (`GET /api/v1/bookings/:bookingId/visits/:visitId/tracker`)
returns assigned sitter summary fields (`name`, `rating`, `reviewCount`, `completedVisitsCount`,
`hasAvatar`) and approved assigned sitter `profile` (`bio`, `areas`, `experience`, and
`recentRatings` — at most ten, newest first, each containing only `rating`, `createdAt`, `comment`).
Unpublished or non-role-scoped review comments and reviewer identity are not exposed.
When `hasAvatar` is `true`, the booking owner may read the assigned sitter's avatar bytes through
`GET /api/v1/bookings/:bookingId/visits/:visitId/sitter-avatar` (`image/jpeg`,
`Cache-Control: private, no-store`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`);
unauthenticated callers receive `401`, and other customers, Staff/Admin, unassigned or cancelled
visits, and missing avatars return `404` without exposing any public media URL.
As a UC-87/UC-72 UX extension,
GET `/api/v1/sitters` optionally includes `recentRatings` in individual rows
only when the authenticated Customer owns a booking with a current eligible
assigned visit for that sitter. The same three-field, ten-row contract applies;
absence means no detail permission/source, while an empty array means no eligible
recent reviews. Other viewers retain aggregate-only data. No arbitrary sitter
detail endpoint or cursor change is added.

Quotes cannot be reused. Checkout revalidates owned pets, current price/service/policy versions,
consent, address and overlap before saving one immutable customer/payment snapshot. Service
amounts after combo are allocated exactly across visits using largest remainders. The employee
commission basis excludes order fees and is distinct from the customer payment total.
At-home visit availability and new checkout require at least 120 minutes of lead time on the server.
Exactly 120 minutes is accepted. A shorter otherwise valid at-home time returns 422
HOME_BOOKING_NOTICE_REQUIRED. Existing bookings and change requests follow their own rules.
Multi-visit and multi-day stays require verified full prepayment within fifteen minutes.
Browser redirects are not payment evidence; late callbacks require reconciliation and cannot
revive expired unpaid bookings. Payment link creation uncertainty does not create a second link.

## Scheduling

Root `/api/v1/employee-scheduling`, opt-in `EMPLOYEE_SCHEDULING_ENABLED=true`.

| Method/path | Role and purpose |
| --- | --- |
| GET/PUT `/availability` | PET_SITTER, own recurring windows and shared expectedVersion; optional `areas` on PUT saves the area selection atomically with the weekly revision (area changes apply immediately). Read registrationContract includes shopHoursAllowed based on verified contract and grooming capability. |
| GET `/calendar` | PET_SITTER, own fromLocalDate/toLocalDate, maximum 31 days |
| GET/PUT `/work-areas` | PET_SITTER, own operational area codes, shared expectedVersion |
| GET `/offers`, `/offers/:id`, `/assignments` | PET_SITTER, own bounded lists/detail; optional cursor and limit. Assignment lists additionally accept inclusive `fromDate`/`toDate` (`YYYY-MM-DD`, Vietnam local date), exact `areaCode`, and `state` (`ASSIGNED`, `IN_PROGRESS`, `COMPLETED`, `WITHDRAWN` or `CANCELLED`). Offers include `serverNow` (on list) and `pets[].previouslyCared` for pets the sitter previously completed care for. Assignments include `canWithdraw` for eligible visits. |
| GET `/visits/:id/withdrawal-options` | PET_SITTER, own accepted visit before check-in. Returns server time, visit version, reason codes and `EARLY` or `LATE`. |
| POST `/visits/:id/withdrawals` | PET_SITTER, CSRF and `Idempotency-Key`. Takes `expectedVersion`, `expectedMode`, `reasonCode` and optional `note` (up to 1,000 characters). Returns the saved version and `reviewRequired: true` for new requests. |
| POST `/offers/:id/acceptances`, `/declines` | PET_SITTER, expectedVersion, explicit response |
| GET `/dispatch` | STAFF/ADMIN, next 50 eligible operational visits and pending invitation/review status, plus up to 50 active `withdrawalRequests`. |
| POST `/visits/:id/invitations` | STAFF/ADMIN, expectedVersion and optional sitterId |
| GET `/visits/:id/candidates` | STAFF/ADMIN, startAt with timezone and optional areaCode; bounded eligible names/IDs or aggregate rejection counts; 6 requests per minute/account/instance |
| POST `/visits/:id/schedule-proposals` | STAFF/ADMIN after escalation, expectedVersion, alternative startAt, optional sitterId and areaCode; directed employee cannot be replaced |
| GET `/proposals/:id` | Owning CUSTOMER only |
| POST `/proposals/:id/confirmation` | Owning CUSTOMER, expectedVersion and selectedSlot; atomically changes operational time and creates invitation |
| GET `/care-plans` | STAFF/ADMIN, bounded plan queue |
| POST `/care-plans/:id/preview`, `/finalization` | STAFF/ADMIN, expectedVersion and shiftMinutes (60..480) |

Separate pages are `/sitter/work-areas`, `/sitter/availability`, `/sitter/invitations`,
and `/staff/dispatch`. Staff proposals are not customer consent. The proposal page is
`/account/schedule-proposals/:proposalId`; the owning booking links to it.

Invitations last up to fifteen minutes, never beyond shift start. They do not assign work.
Acceptance rechecks signed contract coverage, approved account/capabilities, pet snapshot,
areas, effective recurring windows, approved leave, overlap, contractual weekly hours,
eight ordinary hours/day and fresh route/buffer evidence. Directed invitations cannot
substitute a different employee. Missing evidence requires Staff review. Ordinary work hour
checks do not authorize overtime or replace attendance/payroll assessment.

Checkout automatically finalizes the care plan in its transaction; Staff approval is
not a prerequisite. The worker recovers compatible legacy orders at NEEDS_REVIEW.
UC-82 uses the 12-hour boundary to indicate urgency and rechecks it when saving.
Every request keeps the assignment and records `VisitWithdrawalRequested`.
Staff/Admin review it at `GET /visits/:id/withdrawal-review` and submit a reason
and version to `POST /visits/:id/withdrawal-decisions` with CSRF and an operation key.
Rejection keeps the assignment. `GET /assignments` only returns visits still linked
to the requesting sitter. Without a state filter it includes `ASSIGNED`, `IN_PROGRESS`,
`COMPLETED` and `CANCELLED` visits. A pending request remains visible. After approval the
visit leaves the former sitter's list, so the UI omits the legacy `WITHDRAWN`
filter. Approval releases the visit for handover and
dispatch, where the former sitter is excluded. A replacement for a
customer-directed booking follows the existing customer confirmation flow. A
pending directed withdrawal returns `DIRECTED_WITHDRAWAL_CONSENT_REQUIRED`
(409) for direct reassignment. Staff release the visit, then propose a
replacement for the customer to confirm.
A changed mode or version returns 409. An out-of-scope visit returns 404.
An exact retry replays the committed result.

The owner, sitter and active Staff/Admin receive in-app notifications for
withdrawal requests and outcomes. Customer cancellations also notify any sitter
with an open invitation to the affected visit. These events queue email for
each recipient with a verified email when the delivery worker is enabled.
Admin can read newest-first Home Access Notes audit rows via
`GET /access-note-audit` with optional `search` (display booking code including
explicit `bookingCode`/`code`, derived `#XXXXXXXX` with or without `#`, full
24-hex booking ID, customer name, or accessor name, up to 100 chars; filtered
in database aggregation before pagination), inclusive Vietnam-date `from`/`to`
(`YYYY-MM-DD`, `from <= to`), `role` (`PET_SITTER` — including legacy rows
without `actorRole` — or `STAFF`), `visitId`, `cursor`, and `limit` (1–50). Each
row returns `actorRole`, `actorName`, `customer` (`{ id, displayName }`),
`booking` (`{ id, code }` with explicit code or `#<last8Upper>`), `visit`, and
`openedAt`, and never returns Home Access Notes content; no update or delete
endpoint exists. Admin can also read withdrawal/cancellation audit rows via
`GET /access-note-audit?kind=visitChanges`. Both endpoints remain preserved for
UC-90 backwards compatibility alongside the centralized Admin audit endpoints
(`GET /api/v1/admin/audit-events`, `/facets`, `/:eventId`; see
[admin-audit-trail.md](admin-audit-trail.md)).

Staff can send an explicit invitation after escalation or add a new eligible sitter during a pending system-selected round.
An additional invitation preserves the existing deadlines and rejects a sitter already invited for the same visit.
GET /dispatch exposes dispatchState SYSTEM_SEARCHING/AWAITING_RESPONSE/NEEDS_STAFF and pendingInvitationCount.
The scoped Staff/Admin visit detail includes the most recent automatic ranking, nullable scores and optional factor points,
plus the current invitation states. Legacy invitations without captured scores still show the recipient and state.

Boarding retains the original customer stay/price/combo count and is finalized into continuous
unassigned care shifts <=8 hours. Commission basis is allocated by shift duration; actual
attendance is recorded by check-in/out. Employees can start accepted shifts while future shifts
await dispatch. Moving a single boarding shift is rejected: whole-stay changes need review/requote.

`EMPLOYEE_DISPATCH_AGENT_ENABLED=true` starts the runtime worker. It resumes from persisted
visits/offers after restart; pending/declined/expired offers are not repeatedly sent to the same
candidate automatically. Directed bookings retain the requested sitter; unavailability,
decline or expiry escalates to Staff for a customer-confirmed replacement proposal.
System-selected visits invite the first five eligible, untried sitters together with
any ties at the fifth raw score. When a visit is created or returned, the opening
round invites all eligible sitters if there are one to four. If nobody can take the
visit or fewer than five untried sitters remain after a round, the worker sends the
visit to Staff. Declined and expired sitters stay excluded from automatic offers
across returns. The fallback uses the same batch rules without fabricating points.
Dispatch waits until the current round has no live offer before starting another automatic round.
The bounded search still checks up to 100 employees with four concurrent checks.
Automatic and explicit Staff invitations have a two-hour deadline, or 30 minutes
when the visit starts within 24 hours, capped by the visit start. Existing offers
and offers from customer-confirmed reschedules keep their persisted deadlines.
Automatic selection requires declared
daily origins and route feasibility, including return before the origin's availableUntil.
MATCH advice keeps its original score >=60 rule; operational route ordering can invite
eligible newcomers without fabricating scores or verified history. It is not a trained
quality prediction. The first accepted invitation revokes the others transactionally.
When no eligible untried candidate and no live invitation remain, the transaction records
DispatchReviewRequired and an in-app message for each active Staff/Admin, once per episode.
A single decline does not notify operators while the system can continue.
Staff may explicitly reinvite someone who declined or let the offer expire. The
manual picker lists eligible sitters by ascending weekly work minutes and hides
sitters with an open offer for that visit. A visit starting within 24 hours stays in
Needs action during automatic offers. An open, explicitly addressed Staff offer
temporarily removes it from that list, and the invitation result includes the sitter's
display name and persisted reply deadline. Optional advisory ranking cannot bypass
eligibility or create assignments. HouseBuddy was a read-only reference for the
two-screen workflow, not a source of its contract/edit-frequency policies.

`CITY_HANOI` and `DISTRICT_HAI_BA_TRUNG` are demo operational coverage codes, not a current legal
administrative boundary registry. A registered city covers its configured child zones. New
customer addresses select from the same catalog. Existing legacy area codes need verified
mapping before employee dispatch; no silent migration changes private customer addresses.

## Maps And Storage

POST `/api/v1/maps/search`, authenticated roles and CSRF, body `{ "query": "..." }`.
Opt-in `MAPS_ENABLED=true`. Returns configured Google/Vietmap suggestions; saving an address still requires
explicit owner confirmation. See [provider setup and live-check limitations](../deployment/google-goong-maps.md).

Run `node scripts/migrations/employee-scheduling-storage.js` to preview the additive storage plan.
The script's guarded `--apply` is for an explicitly selected non-production development database.
Finance source and payroll migrations are separate prerequisites. Runtime does not delete
collections or provision missing indexes; synthetic tests use isolated Mongo replica sets.

## Dispatch recovery (4 November 2026)

`GET /dispatch` also returns `workAreas` and stored aggregate `diagnostics` for
failed automatic searches. Rejection counts contain no employee identities or
private schedule/origin information. Candidate previews are current read-only
checks, not reservations or historical eligibility evidence. Changing form input
invalidates the preview; proposal creation, customer confirmation and offer
acceptance all recheck current facts.

System recovery requires an eligible nominated sitter. Optional `areaCode` may
only keep the current code or refine a HOME visit to a direct child area in the
operational catalog. Staff cannot relocate the saved pin or choose another
unrelated district. Customer proposal projections show `areaCode`, `areaLabel`
and `previousAreaCode` before consent. Existing customer/financial/address
snapshots remain immutable. Confirmation atomically changes operational time/area,
revokes old pending offers and creates a pending invitation. It does not assign
a sitter. System-origin/route requirements remain in effect on acceptance.
The confirmed nominee becomes the operational `requestedSitterId`, so automatic
replenishment cannot replace the employee the customer just confirmed. This does
not rewrite the original checkout booking-mode snapshot or assign the employee.

An overdue shift returns `SHIFT_START_REACHED` for invitation commands. Staff
must use customer-confirmed recovery, rather than retrying a time in the past.
Boarding stays continue to require whole-stay review. AI MATCH threshold and
verified training-data requirements are unchanged.

Customer AI recommendation requests return `CUSTOMER_CARE_HISTORY_EXISTS` after an owned care visit is COMPLETED. Product purchases and uncompleted visits do not count. The manual directory does not use AI thresholds; unavailable employees remain visible but cannot bypass checkout eligibility. See [selection policy](../architecture/directed-sitter-selection-2026-11-09.md).

## Employee readiness and current-time manual preview

- Staff/Admin `GET /api/v1/employee-scheduling/visits/:id/candidates?startAt=...&mode=MANUAL` checks the unchanged booked time/area using manual-invitation eligibility. Response adds bounded `blocked: [{sitterId, displayName, reason}]` and diagnostics; eligible `items` retain their existing shape. Names/reasons stay private to operations. No reservation or assignment is created. Omitting mode retains automatic origin-route checks, including alternative-time recovery.
- Staff/Admin `PUT /api/v1/sitter-management/:userId/capability` accepts exactly expectedVersion, serviceIds, species, allowedTraits, maxPets, maxWeightKg, active and reason, plus Idempotency-Key and CSRF. Requires current active approved employment and a signed effective contract. Existing calendar/day origins are preserved; CAS/idempotent audit records the decision. Returns userId/version. Detail adds serviceCatalog, traitCatalog, capabilities.version and permissions.manageCapability.
- Pet Sitter `GET /api/v1/employee-scheduling/day-origins` returns own version/capabilityReady/items. PUT accepts expectedVersion, localDate, coordinates [lng,lat], availableFrom and availableUntil with CSRF/Idempotency-Key. The interval must stay within the same Vietnam calendar day, end in the future and start within 31 days. Entries are bounded to 31 current/future dates. No foreign employee ID is accepted. The shared capability version prevents stale capability/origin overwrites.

These commands create neither employment acceptance nor ratings/outcomes/payments. Real first-job regression coverage is synthetic; live employees still accept their own invitations.

### Customer consent for replacing a directed sitter

After escalation, `GET /visits/:id/candidates?startAt=...&mode=REPLACEMENT` previews alternatives using the existing bounded eligibility scan. Keeping the current time/area uses manual eligibility; another time retains origin-route checks. This read never creates an offer. `MANUAL` and omitted mode retain their original nominee constraint.

Staff sends the existing schedule proposal with the replacement `sitterId` (the booked time may be kept). The additive optional `previousSitterId` records the original nominee; owner-scoped reads return allowlisted previous/replacement display names. Old proposals without that field retain their original same-sitter confirmation contract. No new collection, index, TTL or backfill is required.

Customer confirmation checks ownership, expiry, proposal/visit versions, previous nominee, payment and authoritative eligibility. It atomically repins the visit and creates an offer. Staff invitation and automatic dispatch cannot bypass this consent for withdrawal, decline, expiry or ineligibility. The replacement must still accept, and existing handover/occupancy checks remain. Original checkout and price snapshots stay unchanged.
