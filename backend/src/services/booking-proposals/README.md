# Booking proposals

For a dedicated demo deployment, `BOOKING_DEMO_ONE_MINUTE=true` overrides the
effective notice and payOS payment deadline to one minute. The versioned Admin
booking policy and existing bookings are unchanged. The public booking-policy
endpoint and checkout options expose the effective minute values, while the
ordinary API fields remain compatible. Remove the flag and restart to restore
the approved notice and 15-minute payment window. A one-minute payOS deadline
is very short: schedule the first visit several minutes ahead to allow the
redirect and verified webhook to finish before the visit starts. This flag does
not relax sitter availability, working hours, clinic, grooming or reschedule
rules.

`payment-expiry.service.js` is only a compatibility re-export of the canonical
`booking-payment-expiry.service.js`; it has no separate worker or financial path.
JOB-03 runs every 60 seconds (R3 2026-12-03). Never-submitted intents
can expire locally; attempted links require recorded terminal-unpaid evidence
or a signed provider lookup for each attempt. For ordinary online PREPAY bookings still held (`AWAITING_PAYMENT`) after the
15-minute deadline, JOB-03 settles verified API-02 `PAID` evidence once per R3
26.3 and GBR-18 when `orderCode`, `amount`, `amountPaid`, `amountRemaining === 0`,
`paymentLinkId`, and `paidTransaction` (`reference` + full `amountVnd`) all match,
transitioning the booking to `DISPATCH_PENDING` (`paymentState: 'PAID'`) without
sending `MSG67` and treating any subsequent matching webhook as `DUPLICATE`. A
terminal non-paid link with a positive amount received
can expire only after the sum of its distinct verified late webhook receipts
matches that amount exactly. The same transaction records one refund obligation
per transfer for its actual VND amount and releases the booking. Missing,
inconsistent, ambiguous, open or unavailable evidence defers.
No provider means no expiry worker.
The transaction rechecks intent state and provider binding, existing receipts
and visit states. Batches cap attempts and use a stable ID cursor so deferred
bookings cannot starve later bookings. Expiry, visit release, one domain event
and one MSG67 in-app notification commit together. Reads use persisted state.

Checkout stores customer visits and care shifts in chronological sequence. It sorts
whole visit records after eligibility and consent checks, preserving request-indexed
errors, addresses, preferred sitters and price snapshots. Reads also order legacy
customer visits by their effective start times without rewriting saved snapshots.
The original request fingerprint remains unchanged for idempotent retries.

`checkout-availability.service.js` loads an owned current quote and checks
published employees against the shared authoritative contract, capability,
work-area, shift, leave, occupancy and travel rules. Its bounded search is an
availability preview, not a reservation. Directed checkout repeats the guard
within the booking transaction. Checkout automatically creates boarding care shifts
of at most eight hours using the existing exact allocation policy.
System MATCH candidate order is retained as advice for invitation dispatch,
which still rechecks payment, eligibility and acceptance.

Checkout captures owner care declarations and private entry notes separately
from offer summaries. System care-plan splitting preserves the snapshot and
advisory recommendation reference. `match-selection.service.js` binds optional
MATCH references to the owner, returned candidate, exact service/pets/address,
versions and schedule before expiry. It neither calculates prices nor assigns
employees; invitation and acceptance retain authoritative eligibility gates.
Owner booking reads include care-shift state and check-in/out timestamps from the
operational visits. They do not expose evidence image IDs or private care notes.

This folder contains booking-proposal domain exports for P42. The service
accepts repository ports for server-owned booking context, sitter availability,
proposal persistence and atomic offer dispatch. It does not create MongoDB
models or wire the application registry; P01 owns contracts and P34 owns
runtime registration.

`directed-booking-proposal.service.js` re-exports the P42 service while the
legacy P21 import remains available for existing dispatch consumers.

Directed availability accepts optional `directory: true, page` to read every active, publicly approved sitter registered for the quoted service in pages of 20, ordered by published Customer rating descending then stable userId. Unknown ratings sort last. Each row carries authoritative preview eligibility/reason; unsuitable schedules remain visible but cannot be selected. No AI threshold filters this directory. Quote ownership, current pet/address checks and transactional checkout guard remain mandatory.

`booking-details.service.js` builds the read-only booking terms, visit progress and saved price projection for Customer and Staff/Admin. The checkout read keeps its existing owner check. The Staff/Admin read includes only the customer display name.

Booking details resolve saved area codes through a bounded `_id` lookup in the existing service-area registry, including closed historical areas; legacy demo labels remain a fallback. The read never changes checkout snapshots, coverage policy or financial state.

`booking-cancellation.service.js` handles customer preview and transactional cancellation of a whole booking or a single unstarted visit (`startAt > now`) under GBR-15, GBR-17 and GBR-19: late fees (30% of pre-discount visit price when `< 24h` and accepted by a pet sitter), multi-visit combo discount recalculation on remaining visits using the snapshotted `pricingPolicyVersion`, offer revocation, pending booking-change reconciliation, `finalizeExceptionalBooking`, `refunds` (`RECORDED`, `BOOKING_CANCELLATION`) with GBR-30 cap enforcement, in-app sitter notifications, and Admin read listing for booking cancellation refunds.

Boarding cancellation reconciles the checkout customer visit against all its
operational shifts, including shifts already cancelled. It allocates the rounded
commercial fee by pre-discount shift shares, then applies the existing notice and
assignment conditions to each selected shift. Combo eligibility counts the parent
customer visit once and retains its count after a partial shift cancellation.
Legacy shift snapshots and their existing paid net allocations remain the source
for each shift's paid basis. A missing or inconsistent split requires reconciliation
before preview or commit can produce refund amounts.

GBR-09 allows up to 30 Vietnam calendar days between the first and last occupied
day. For example, 01/12 to 31/12 is allowed, and 01/12 to 01/01 fails with
`MSG20`. Both checkout and rescheduling use `booking-span-policy.js` with the
service duration of each visit. An exclusive end at midnight does not occupy
the next day.
The booking quote and checkout apply the approved, versioned customer-tier
discount and retain an immutable snapshot with integer-VND allocation.

GBR-17 requires PREPAY for every newly created checkout booking, including
one-visit bookings. Every order creates a payOS intent with the original
15-minute deadline and stays out of dispatch until verified payment.
`booking-payment-expiry.service.js` is JOB-03: it examines a bounded batch.
Its `_id`-ordered scan cursor advances between 50-booking batches and wraps
after the final eligible booking. Deferred bookings remain in the eligible
set and are retried in subsequent scan cycles; a large first page waiting on
payOS cannot starve later expired bookings. The existing MongoDB `_id` index
supports deterministic pagination without adding a new collection or index.
An expired order can be finalized when *each* payOS intent is independently
safe: a pending intent without any submission marker was never sent; a
replaced `CANCELLED` intent with recorded terminal payOS evidence is already
reconciled; all other attempted or legacy intents require a fresh authenticated
payOS terminal-unpaid result. This covers a cancelled old link followed by a
new pending intent that the Customer never opened. The service checks intent
state, version, provider reference, money and submission markers again inside
the guarded expiry transaction. Verified payments and unresolved receipts block
expiry except for the exact terminal late-receipt reconciliation described above.
An already expired booking is never reopened; late payments arriving after
`PAYMENT_EXPIRED` record one full refund obligation. Incomplete or mismatched
PAID evidence, missing or ambiguous evidence defers expiry
rather than inferring payment failure from a payOS 404.

`paymentLink` preserves `linkRequestedAt` when payOS reports a missing link. A `CREATING`
intent is still in flight and returns `COMMAND_PENDING` on a concurrent retry:
the original POST may complete after the status lookup. Once the first request
has actually failed and the intent is `RECONCILIATION_REQUIRED`, a confirmed
missing-link response permits one atomic compare-and-set claim back to `CREATING`, retaining the
submission marker and original provider order code. A racing retry cannot
create another link or make JOB-03 misclassify the intent as never submitted.

A link-creation claim with no published URL or provider link ID becomes eligible
for recovery after 60 seconds, beyond the configured payOS HTTP timeout. A
retry first looks up the original order code. The payOS business response
`101` (missing payment code) permits a retry with the same code before the
original deadline. After it, JOB-03 can close a stale unpublished claim
on the same response, provided the intent and booking still
match and no verified or unresolved receipt exists. A response can publish
a URL only if the original claim still owns a pending intent before expiry.

`booking-policy.service.js` owns the versioned schedule limits for new website
checkout and availability. The checkout stores the applied policy version in its
snapshot. Counter booking, changes to existing bookings and financial policy keep
their own business rules.

UC-25 scope in PR #719 (R3 revision 2026-12-03): general online booking follows
the current Admin-selected locations of active, published services, instead of
a service-code whitelist. The 2026-12-01 decision limited this to HOME/OUTDOOR;
the proposed revision also admits FACILITY for non-grooming services. R3 UC-25
normal flow step 4 (p. 136) specifies “at home, at the shop or outdoor” and
optional pick-up and return for a shop visit (GBR-52/53). Screen 7.1.1 (p. 246)
requires configured per-visit locations and rejects services with none. The
scope revision remains subject to independent PR review.

Shop grooming in the Vệ sinh/Làm đẹp categories keeps its dedicated UC-58
flow. FACILITY describes a visit location, not the UC-96 counter channel.
For UC-25, the server resolves the facility address and rechecks any optional
pickup quote against the approved policy and road distance before persisting.
An unavailable or changed pickup can be removed or requoted; it must not
silently change the confirmed amount. See the [checkout API contract](../../../../doc/api/employee-scheduling-checkout.md).
Published duration is rechecked; approved PER_DAY/PER_KM quantities and
prices remain unchanged. Existing published-visit pricing for home-care,
dog-walking and vet-escort remains compatible. No collection or index is introduced.

Website multi-pet selection is a convenience for independent one-pet bookings
(GBR-20), not multi-pet pricing. `POST /checkout/booking-batches` accepts 2–10
ordinary checkout bodies with distinct owned pet/quote pairs and confirmed care
profile versions. One outer transaction writes every booking, its own PREPAY
intent and the batch idempotency receipt, or none. Each quote is for one service
and one pet; combo and tier discounts remain per booking. Each booking keeps
its own payment deadline and payOS link, cancellation and dispatch lifecycle;
there is no shared online payment or new collection. Availability preview also
checks existing visit overlap; confirmation still performs the authoritative
transactional check.
