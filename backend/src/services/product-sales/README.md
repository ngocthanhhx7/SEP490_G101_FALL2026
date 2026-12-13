# Product sales pricing

The Sale Staff dashboard reads bounded online-order and faulty-claim work queues
beside the existing tab counts. READY pickup deadlines determine urgency; a
returning order uses its last update only as a reference until a dedicated return
transition timestamp exists. The low-stock preview uses `createStockLowFilters` with
the same configured threshold (`LOW_STOCK_THRESHOLD`) as Stock List. The prepare
queue and every To prepare count use `productOrderTabFilter('PREPARE')`, which leaves
out prepaid orders that are not paid yet (UC-64).
No dashboard read changes order, claim or stock state.

`product-order-pricing.js` calculates totals in integer VND. It floors the
discount for each unit before applying quantity. Shipping is added after the
discount. Public catalog reads continue to expose the selling price.

UC-61 bulk removal accepts only a bounded list of distinct product IDs. It
removes matching lines from the authenticated Customer's cart in one transaction
and returns the existing priced cart projection. Missing lines are a no-op;
the operation does not hold or release stock, place orders or change pricing.

`product-pricing-eligibility.service.js` reads the stored tier, current approved
policy, refusal count and stored booking overdue state. A missing or unapproved
policy gives a zero discount. `PRODUCT_REFUSAL_LIMIT` defaults to 2. Counts
above the limit require prepayment online and suppress the tier discount at the
cash counter. This module reads overdue state and does not generate it.

`product-customer-price.service.js` projects an authenticated customer's price
for a public catalog item. Cart and counter previews share the pricing rules.
Order creation recomputes pricing in the transaction and stores the tier,
policy version and unit discounts. Later reads and cash collection use the
stored totals.

UC-56 detail reads additionally aggregate completed quantities from existing
ProductOrder lines, matching the product ObjectId before and after unwind.
The existing `lines.productId` multikey index supports the initial lookup.
This is a read-only gross fulfilled-unit statistic (DELIVERED/PICKED_UP online
or paid COMPLETED counter); no order, stock, payment, rating or schema mutation,
no new index/collection. Partial faulty-item refunds do not reduce this count.
Only the aggregate integer is public; individual orders remain private.

Online delivery validates the saved address against the current service-area
catalog. The order transaction rechecks coverage before it holds stock. The
cart exposes the flat demo tariff for checkout. Checkout matches saved addresses
to the active catalog before applying the tariff.

## Prepaid orders (payOS)

A delivery is paid through payOS in advance (`PREPAID`) or on delivery (`COD`); a
pick-up in advance or at the shop (`PAY_AT_SHOP`). A customer over the refusal
limit may only pay in advance. A prepaid order is placed unpaid, holds its
quantities and is due `PRODUCT_PAYMENT_DEADLINE_HOURS` (default 1) after it was
placed. `product-order-payment.service.js` makes the payOS link; every link has
its own payOS order code, kept in `payment.providerReferences` of the order. The
payOS webhook finds the order by that code, and `product-order-receipt.service.js`
marks it paid once, keeping the receipt in `payment.receipts`; money that cannot
be placed (a cancelled order, a wrong amount) is kept there as a reconciliation
receipt and never reopens the order. Dedupe uses the shared finance command and
event collections; no collection was added. An unpaid prepaid order cannot be
prepared, handed to the carrier or marked ready. A paid prepaid order that is
cancelled or returned gets `refundMarked` and `refundAmountVnd` (GBR-37): the
whole amount, or the price of the goods when the customer refused them without a
reason. PWC does not call payOS to refund; accounting pays outside the system.

When an Admin or customer cancels an eligible online pickup paid at the shop,
the order's settled `paid` state records collection of the full stored total.
This covers both cash collection and verified VietQR. The cancellation records
the accounting obligation on the order in the same transaction as the stock
release. A previously recorded obligation is kept. The accounting entry does
not initiate a payment or confirm a transfer.

## Counter VietQR (payOS)

Counter orders (`channel: 'COUNTER'`, `status: 'AWAITING_PAYMENT'`) reuse the same
payOS payment-link and webhook path. `createCounterLink` reserves a payOS order code
in `payment.providerReferences` with a 15-minute `payment.linkExpiresAt` (separate
from online `paymentDeadlineAt`). A verified webhook transitions the order to `PAID`
with `paymentMethod: 'COUNTER_VIETQR'` and records the receipt once in
`payment.receipts` without sending an online-order notification. Before recording
cash on an order with a provider reference, the service verifies the provider
state. Confirmed unpaid orders can switch to cash. A partial payment, unavailable
lookup or unresolved receipt pauses cash collection. Late transfers after cash
collection remain available for reconciliation.

Unpaid `PAY_AT_SHOP` pick-up orders in `READY` (UC-67 branch 4.1) reuse the same
link creation (`createPickupShopLink`), webhook receipt and settler flow while
keeping `paymentMethod: 'PAY_AT_SHOP'` and storing VietQR receipts in
`payment.receipts`.

## Delivery completion

`product-order-transition.js` provides the shared guarded order transition and
`HANDED_TO_CARRIER -> DELIVERED` helper used by Sale Staff (`markDelivered`,
`deliveredBy: 'STAFF'`), Customer confirmation (`confirmReceived`,
`deliveredBy: 'CUSTOMER'`) and JOB-04 (`autoDeliverShippedOrders`,
`deliveredBy: 'SYSTEM'`, 7 days after `handedToCarrierAt`). Customer and Sale
Staff confirmation record cash on delivery as paid. JOB-04 confirms delivery
only. Sale Staff can then use `markDelivered` to record carrier collection
without overwriting the existing delivery confirmation. JOB-04 skips legacy
in-transit orders without `handedToCarrierAt`.

## Faulty product claims

`faulty-product-claim.service.js` handles post-delivery/pick-up faulty or
wrong-product claims within the `FAULTY_PRODUCT_REPORT_DAYS` window (default 7
days), Sale Staff inspection, Admin exchange/refund/reject decisions, and single-step
`EXCHANGE_SENT` stock deduction without creating `StockAdjustment`.
`stock-history.service.js` merges `EXCHANGE_SENT` claims as `FAULTY_EXCHANGE`
entries alongside goods receipts and stock adjustments.

Each accepted claim saves the applied settings version, day count and deadline
alongside its order delivery date. Version 0 denotes the built-in seven-day
default. Staff see the saved snapshot on the claim. The current setting governs
new submissions. Historical claims without a saved snapshot stay readable.

The `faultyproductclaims` collection owns the independent claim lifecycle and
permits several product-line claims against one order. This keeps global Staff
queues and per-product exchange history directly queryable across orders. Stock
history reads the same claim that records the exchange and its stock deduction.

| Query | Compound index |
| --- | --- |
| Staff queue filtered by status, newest first | `status: 1, createdAt: -1, _id: -1` |
| Product stock history filtered to sent exchanges, newest first | `productId: 1, status: 1, exchangeSentAt: -1, _id: -1` |
| Submission quantity check for one purchased line | `orderId: 1, productId: 1, status: 1` |

New submissions serialize on the affected order and count existing claims for
the purchased line inside the transaction. For a refund decision, the claimed
quantity is multiplied by the net unit price on the purchased order line.
The same decision records the unit discount times the claimed quantity as a
separate `compensationAmountVnd`. Both are accounting obligations paid outside PWC.
The order line freezes the original quantities, unit prices and rounded discounts.
An order with an unresolvable legacy payment basis needs reconciliation. A prior
approved decision keeps its recorded amount without retroactive reclassification.

`product-order-refund-totals.service.js`
reads approved faulty-product refunds and complaint decisions so both writers
enforce the remaining paid-order refund cap under the same order guard.
Every REFUND decision applies this cap, including the first faulty-item refund
with no complaint. The basis is the collected order total after discounts (zero
until `paid === true`), less marked order refunds, approved faulty-item refunds
and complaint money decisions. Compensation is excluded from this paid-order cap.
A rejected decision rolls back the order guard
and leaves the claim state/version unchanged.
Pending, approved and fulfilled
claims count against the purchased quantity. A rejected claim releases its
quantity. Apply the additive claim index on `orderId, productId, status` as part
of product storage provisioning. Customer and staff claim photos use the
existing private image admission limit and private storage configuration.
Customer claim responses use an allowlisted view of the submitted claim and its
outcome. Inspection and decision notes, staff identities, and inventory controls
are available only through the staff endpoints.

Sale Staff record the inspection and mark an approved replacement as sent.
Admin record the exchange, refund or rejection decision. Both roles can read
claims and their photos. `GET /api/v1/admin/product-orders/refunds`
(`listOrderRefunds` in `product-order-management.service.js`) aggregates
recorded online-order refunds across cancelled/returned prepaid orders
(`refundMarked: true`), approved faulty-product claim refunds
(`status: 'REFUND_APPROVED'`, including COD orders), and approved order
complaint refunds (`cases` with `kind: 'COMPLAINT'`, `orderId` and positive
`moneyDecision.amountVnd`). Totals, `$unionWith` merging, stable global
sorting (`recordedAt`, `sourceId`, `kind` descending) and `$skip`/`$limit`
pagination run inside MongoDB with per-source `$limit`, and full order, claim,
complaint and customer documents are hydrated only for the returned page.

## Product ratings (GBR-54, UC-97, UC-98)

`product-rating.service.js` manages customer product ratings for delivered
(`DELIVERED`) and picked-up (`PICKED_UP`) online orders within 30 days of
`deliveredAt`. Counter orders (`channel: 'COUNTER'`), other customers' orders,
ineligible statuses, expired windows and repeat submissions are rejected; the
database unique index `{ orderId: 1, productId: 1 }` rejects concurrent
duplicates with `PRODUCT_RATING_ALREADY_SUBMITTED` (`MSG185`). Ratings cannot
be edited or deleted.

Public product catalog reads (`product-catalog.service.js`) and
`GET /api/v1/products/:productId/ratings` count and display `SHOWN` ratings
only, return shortened customer names (`shortenCustomerName`, e.g.
`Nguyễn V. A.`) and never expose full names, customer IDs or order codes.
Admin moderation (`GET /api/v1/admin/product-ratings`, `hide`, `show`) is
Admin-only, requires a non-empty hide reason (`MSG01`, max 500 chars), records
the moderating Admin and timestamp, and never notifies the customer.
Sale Staff receives only SHOWN product ratings with masked customer identity.
Explicit HIDDEN filters return 403. Lists, totals and response rates share this scope.
