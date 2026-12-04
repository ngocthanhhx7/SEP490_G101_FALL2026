# payOS provider adapter

This directory contains the server-only payOS HTTP adapter for P31. `payos.provider.js` loads opt-in configuration, creates signed payment links, verifies signed webhook data, and reads signed payment-link state for reconciliation. It uses Node's built-in `fetch` and `crypto`; credentials must be passed from server configuration and must never be exposed to browser code or logs.

`createPaymentLink` requires a positive safe-integer VND amount, a positive integer order code, a description of at most nine characters (the payOS API notes this limit for some bank accounts), and valid return/cancel URLs. The return URL only tells payOS where to send the browser. It does not confirm payment or change any Paw World Care payment state. `getPaymentLink` returns a signed provider snapshot for reconciliation; WBS-045 owns verified webhook receipt, idempotency, and business-state decisions.

Configuration is opt-in through `PAYOS_ENABLED=true` with `PAYOS_CLIENT_ID`, `PAYOS_API_KEY`, and `PAYOS_CHECKSUM_KEY`. Missing/disabled configuration leaves the provider unavailable. P34 owns runtime wiring and `.env.example` updates.

The webhook also accepts the payment of a prepaid product order. Its payment link is
found by its payOS order code on the order (`kind: 'PRODUCT_ORDER'` in the intent),
the receipt is kept on the order, and the booking rules are unchanged. The
product-order expiry job asks `getPaymentLink` before it cancels an unpaid order and
feeds a paid status to `handleVerifiedPayment`, which uses the same code path.

New raw webhook receipts carry `storageContractVersion=1` for the reviewed native
receipt shape. The marker does not verify signatures or authorize payment; existing
signature/intent/booking guards and reconciliation still decide. Unmarked history
remains compatible, and marked reconciliation retains null/foreign/negative money
evidence. No raw provider envelope is persisted or exposed by this marker.

Booking callbacks received at or after the intent deadline require reconciliation,
even if signed `transactionDateTime` predates the deadline. Both classification
and the MongoDB transaction enforce receipt time, following the stored
[financial decision](../../../../../doc/requirements/p51-financial-contract-v1.md).
Under R3 2026-12-03 GBR-18 / JOB-03, an ordinary online PREPAY booking still
held after its deadline may be confirmed from an independently authenticated
API-02 lookup. The lookup must identify the exact link, order, full VND amount
and one actual transfer reference; the transaction rechecks the held visits,
intent versions and receipts and resolves a matching late receipt in place.
An ambiguous or unavailable lookup defers. The late callback itself remains
reconciliation evidence, not authority to confirm or release a held booking.
If JOB-03 already expired the booking and released visits, a late receipt
never reopens it and records the refund obligation instead. For a still-held
online booking, the PR #706 reviewer requested a terminal path for non-settleable
late receipts (including the CANCELLED / 10,000 VND reproduction). A signed
terminal non-paid API-02 result must bind to the original order/link, and the
sum of distinct verified late webhook amounts must match amountPaid for every
affected intent. Expiry and one RECORDED refund per actual transfer are atomic;
the existing transfer identity prevents replay and no bank transfer is initiated.
An unmatched total, missing receipt, or ambiguous PAID result remains pending
reconciliation, not a successful payment or automatic refund.

Policy basis: R3 revision 03/12/2026, UC-49 (pp. 151–152), GBR-18, JOB-03
(p. 381), API-02 (p. 385), and the PR #706 requested-changes review. The R3
specifies status lookup before expiry, single payment recording, and full
refund of late payment after expiry; it does not specify every split/excess
transfer reconciliation algorithm. The prior P51 contract requires late
callback reconciliation and prohibits reopening expired bookings. The exact
API-02 settlement/terminal receipt interpretation remains subject to explicit
financial policy owner approval before release; the review request is not an
approval of the whole PR. Counter-booking and product-order paths stay separate.

The request fields and API paths follow payOS's [API reference](https://payos.vn/docs/api/), official [Node SDK and sample index](https://payos.vn/docs/sample/), and [Node sample](https://github.com/payOSHQ/payos-demo-nodejs). Signature verification follows payOS's [signature guide](https://payos.vn/docs/tich-hop-webhook/kiem-tra-du-lieu-voi-signature/): HMAC-SHA256 over data keys sorted alphabetically, with null-like values normalized as documented. Unit tests use synthetic credentials and provider responses; no live payOS account or sandbox credentials are available for this worktree.
