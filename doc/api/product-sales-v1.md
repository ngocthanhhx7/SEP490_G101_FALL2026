# Product sales API v1 (Customer shop and order handling)

Customer-facing shop for dog/cat food and accessories (catalog, cart and product orders) plus the order management screen for Admin and Sale Staff that prepares, ships and hands over those orders. Source: R3 FE-21..FE-23, the Order Management screen, GBR-02 and GBR-35. Off unless `PRODUCT_SALES_ENABLED=true`, and it needs `AUTH_ENABLED=true`.

## Scope and limits

Included: public catalog, Customer cart, order placement with stock reservation, order history. Receive methods are `DELIVERY` (paid on delivery, `COD`) and `PICKUP` (paid at the shop, `PAY_AT_SHOP`).

This release includes online order handling, Product/Supplier Management, Goods Receipt and Stock List. Admin and Sale Staff share permitted sales operations; catalog/supplier management remains Admin-only. Online payment and membership discounts require their separate release/approval gates; Counter Sale is integrated through its reviewed dependent PR.

Eligible deliveries use the demo tariff of 25,000 VND from `constants/product-fields.js`. Admin-configured tariffs by area are tracked separately under UC-23. Money is integer VND.

## Endpoints

All responses use the common `{ data, meta }` envelope; errors use `{ error: { code, message, ... }, meta }`. Writes need the session CSRF token. Cart and order routes need a signed-in **Customer without an operational role**.

| Method and path | Access | Purpose |
| --- | --- | --- |
| `GET /api/v1/products` | public | Shown products. Query: `search`, `category` (`FOOD`/`ACCESSORY`), `petType` (`DOG`/`CAT`), `limit` (1-50) |
| `GET /api/v1/products/:productId` | public | One Shown product with full `description` and `soldQuantity`; Hidden or unknown ids return 404 |
| `GET /api/v1/product-cart` | Customer | Cart with `available`, `purchasable`, `exceedsAvailable` per line, `subtotal`, goods-only `total`, and the demo `deliveryFee` tariff |
| `GET /api/v1/pet-care/addresses` | Customer | Existing saved-address list. Checkout matches each `areaCode` to the current coverage catalog |
| `GET /api/v1/pet-care/catalog` | Signed in | Existing catalog. Checkout uses `workAreas` for the Admin's active delivery areas |
| `POST /api/v1/product-cart/lines` | Customer | `{ productId, quantity }` adds to the existing quantity |
| `PATCH /api/v1/product-cart/lines/:productId` | Customer | `{ quantity }` sets the quantity |
| `DELETE /api/v1/product-cart/lines/:productId` | Customer | Removes the line; removing an absent line succeeds |
| `POST /api/v1/product-cart/lines/remove` | Customer | `{ productIds: [...] }` removes 1–30 distinct product IDs from the owner's cart atomically and returns the full recalculated cart; absent IDs are ignored |
| `POST /api/v1/product-orders` | Customer | Places the order from the cart. Needs `Idempotency-Key`. Body: `{ receiveMethod, paymentMethod, addressId? }` |
| `GET /api/v1/product-orders` | Customer | The caller's orders excluding counter sales, newest first. Optional query parameters are `search`, `date`, `status`, `page` and `limit` (see below). |
| `GET /api/v1/product-orders/:orderId` | Customer | One of the caller's orders; another Customer's id is a 404 |

Delivery needs the `addressId` of one of the caller's active addresses and accepts `COD` or `PREPAID`. The order service checks the Admin's current coverage before reserving stock. A closed or outside area returns `422 ADDRESS_OUT_OF_SERVICE_AREA` (MSG18). That response creates no order and holds no stock. A missing address returns `422 ADDRESS_REQUIRED` (MSG101). Pickup needs no address and accepts `PAY_AT_SHOP` or `PREPAID`.

**UC-63 order history** — `GET /api/v1/product-orders` combines all supplied filters before pagination.

| Parameter | Accepted value and matching rule |
| --- | --- |
| `search` | Case-insensitive literal substring of the order code (`code`) or any product name saved on the order (`lines.productName`). The server normalizes to NFC, collapses whitespace and trims the result. At most 100 UTF-16 code units after normalization. An empty result disables this filter. |
| `date` | A valid calendar date in `YYYY-MM-DD`. Matches `createdAt` from midnight in Vietnam (UTC+07:00), inclusive, to the next midnight, exclusive. For example, `2026-12-02` covers `2026-12-01T17:00:00Z` up to but excluding `2026-12-02T17:00:00Z`. |
| `status` | One exact value from `PLACED`, `HANDED_TO_CARRIER`, `DELIVERED`, `BEING_RETURNED`, `RETURNED`, `READY`, `PICKED_UP`, `CANCELLED`. Omit for all statuses. |
| `page`, `limit` | Decimal integers. Page 1–100000 (default 1), limit 1–50 (default 20). |

For example, `GET /api/v1/product-orders?search=DH-01&date=2026-12-02&status=PLACED&page=1&limit=20`
returns `200` with `data` containing `{ items, page, limit, total }`. The total counts
all matching orders. No matches give `items: []` and `total: 0`.

Expect `422 VALIDATION_FAILED` for unknown or repeated parameters, invalid pagination,
an invalid or empty date or status, or a search that exceeds the limit or still
contains control characters (U+0000–U+001F or U+007F) after normalization.

UC-56's supplemental `soldQuantity` is a nonnegative count of units in current
DELIVERED/PICKED_UP online orders (including legacy online channel) and paid
COMPLETED counter orders. It is a gross fulfilled-unit statistic, not net
revenue: partial faulty-product refunds do not subtract units. Cancelled,
returning, returned and unfinished orders are excluded. The list DTO is unchanged.

Customers whose recorded refusals exceed `PRODUCT_REFUSAL_LIMIT` (default `2`) must order with `PREPAID`. Both `COD` and `PAY_AT_SHOP` return `409 PRODUCT_ORDER_PREPAY_REQUIRED` (MSG60 at checkout).

Checkout applies the cart's `deliveryFee` tariff only to a delivery address in an active area. The delivery quote uses area membership independently of map pin confirmation. Pickup, a missing address and an unserved address have no fee in the preview. The placed order carries the authoritative `subtotal`, `shippingFee`, `total` and each line's price at the time of ordering.

## Order handling (Admin and Sale Staff)

`HANDLE_ORDERS` grants Admin and Sale Staff access to list, read and process orders at `/api/v1/admin/product-orders` when `PRODUCT_SALES_ENABLED=true`. `CANCEL_ONLINE_ORDERS` grants cancellation to Admin only. Other signed-in roles receive 403 and unauthenticated requests receive 401. Writes need the session CSRF token and take no `Idempotency-Key`: every step is guarded by the order's current status and version, so repeating a step answers `409 ORDER_STATE_CONFLICT` instead of applying twice.

| Method and path | Purpose |
| --- | --- |
| `GET /api/v1/admin/product-orders` | Orders for the Order Management screen. Query: `tab` (`PREPARE` = `PLACED` except prepaid orders not paid yet, which only `ALL` lists (UC-64), `AWAITING_PICKUP` = `READY`, `IN_TRANSIT` = `HANDED_TO_CARRIER`, `RETURNING` = `BEING_RETURNED`, `ALL`), `search` (order code prefix, part of the customer name case-insensitively, or the customer's whole phone number as `0912345678`, `0912 345 678`, `84912345678` or `+84912345678`; a part of a number matches nothing), `limit` (1-50). Response: `{ items, counts }`, `counts` holding the size of every tab. `PREPARE` and `AWAITING_PICKUP` list oldest first, the others newest first. Each item is the Customer order DTO plus `customer: { id, displayName, phone }` (`phone` is the customer's verified number as `0912345678`, or `null`) and `updatedAt`. The order management DTO includes the phone for Admin and Sale Staff. Order management items also carry `deliveredAt`, `carrierReturnReason`, `returnReason`, `returnNote`, `returnedAt` and `refundMarked` (all `null`/`false` until set) and `resellableQuantity` on each line (`null` until the return is confirmed); none of these is in the Customer DTO |
| `GET /api/v1/admin/product-orders/:orderId` | One order, any customer |
| `POST .../:orderId/hand-to-carrier` | Delivery order `PLACED` to `HANDED_TO_CARRIER`. Body `{ trackingCode }` (3-64 of letters, digits, `.`, `_`, `-`; trimmed). Missing or blank is `422 TRACKING_CODE_REQUIRED` (MSG103) |
| `POST .../:orderId/mark-ready` | Pickup order `PLACED` to `READY`, stores the pickup deadline from this action and notifies the customer of it in-app. No stock change |
| `POST .../:orderId/record-payment` | Pickup order in `PLACED` or `READY`, not yet paid: sets `paid` (money taken at the shop) |
| `POST .../:orderId/hand-to-customer` | Pickup order `READY` to `PICKED_UP`. An unpaid order is `409 ORDER_NOT_PAID` (MSG105) |
| `POST .../:orderId/mark-delivered` | Delivery order `HANDED_TO_CARRIER` to `DELIVERED`, sets `deliveredAt`. A cash-on-delivery order becomes `paid`; an advance payment (`PREPAID`) is left as it was. No stock change |
| `POST .../:orderId/mark-returning` | Delivery order `HANDED_TO_CARRIER` to `BEING_RETURNED`. Body `{ carrierReason }` (required, trimmed, at most 300 characters, no control characters; missing is `422 VALIDATION_FAILED`, R3 has no message for it). No stock change |
| `POST .../:orderId/confirm-returned` | `BEING_RETURNED` to `RETURNED`, once. Body `{ reason, note?, lines }`: `reason` is `CUSTOMER_REFUSED`, `CARRIER_UNDELIVERABLE` or `SHOP_FAULT`; `note` at most 500 characters; `lines` holds every line of the order exactly once as `{ productId, resellableQuantity }`. A quantity that is not a whole number from 0 to the ordered quantity is `422 RESELLABLE_QUANTITY_INVALID` (MSG104) and nothing changes. Only the resellable quantity is added back to `stockOnHand`. `CUSTOMER_REFUSED` also writes one `ProductCustomerRefusal` record in the same transaction. A paid `PREPAID` order is marked `refundMarked`; accounting pays the refund outside PWC |
| `POST .../:orderId/cancel` | Admin only. Order in `PLACED` or `READY` to `CANCELLED`. A cancelled online pickup with recorded `PAY_AT_SHOP` collection (cash or verified VietQR) is listed for accounting at the stored order total. This also applies to customer cancellations allowed in `PLACED`. The amount is an obligation paid outside Paw World Care. |

Any other combination of receive method and status is `409 ORDER_STATE_CONFLICT` with the current `status`. The step bodies other than `hand-to-carrier` must be empty. The customer sees the new status and the tracking code through `GET /api/v1/product-orders`.

Phone numbers are stored encrypted with a keyed lookup hash (the same contact keys as sign-in), so the search is an exact match on the whole number and the number is decrypted for the order management response. The backend needs `CONTACT_LOOKUP_SECRET` and `CONTACT_ENCRYPTION_KEY`, which authentication already requires.

JOB-04 cancels ready pickup orders at or after their stored deadline when the worker is enabled. It skips orders without a deadline and paid `PAY_AT_SHOP` orders. Cancellation releases held stock, records one `NOT_COLLECTED` refusal and notifies the customer in-app. A paid `PREPAID` pickup is marked for refund. Expiry of unpaid advance payments, placement of advance-payment orders and refunds themselves are outside the current shop flow.

## Sale Staff Dashboard (UC-94)

`GET /api/v1/dashboards/sale-staff` is available to `SALE_STAFF` under
`PRODUCT_SALES_ENABLED=true` and `AUTH_ENABLED=true`. Guest requests receive
401 and other signed-in roles receive 403. The route returns
`Cache-Control: private, no-store`.

The `data` object retains `counts: { PREPARE, AWAITING_PICKUP, RETURNING, LOW_STOCK, CLAIMS_TO_CHECK }`
and adds `actionQueue` (up to 10 online orders or faulty-product claims), `lowStockItems`
(up to 10 products), and `lowStockThreshold`. Each action has `id`, `kind`, `code`,
`status`, `createdAt`, `updatedAt`, `pickupDeadlineAt`, and `isOverdue`; kinds are
`ORDER_PREPARE`, `ORDER_PICKUP`, `ORDER_RETURN`, and `CLAIM_CHECK`. Only READY orders
with `pickupDeadlineAt` strictly before the read time are overdue. READY orders
come first by deadline, then returning orders and uninspected claims by their
respective update/submission times, then placed orders. A missing pickup deadline
sorts after dated READY orders. `updatedAt` for returning orders is a reference,
not a dedicated timestamp of the transition into `BEING_RETURNED`.
`lowStockItems` use the Stock List availability expression and include `id`, `code`,
`name`, `stockOnHand`, `quantityHeld`, and `available`. Backend DTOs contain no UI
labels or route URLs; the Sale Staff page maps them to the existing management views.
The order counts and the prepare queue use the same tab filters as the Order Management list
and are independent of search and pagination; `LOW_STOCK` uses the same
available-stock expression and threshold as Stock List (UC-71), including out-of-stock
products. Before the first order or product, all counts are zero even if MongoDB
has yet to create the collections.
A count query failure returns `503 SALES_DASHBOARD_SOURCE_UNAVAILABLE`.
Disabling product sales yields `404 RESOURCE_NOT_FOUND`.

## Product Management (Admin)

Who may manage products is `MANAGE_PRODUCTS` in `backend/src/constants/product-permissions.js` (today Admin only). Mounted at `/api/v1/admin/products`, behind the same `PRODUCT_SALES_ENABLED` flag. A Customer, a Sitter or anonymous caller gets 403 or 401. Writes need the session CSRF token and take no `Idempotency-Key`: an edit matches the `version` the Admin saw, so a second save of the same screen is `409 VERSION_CONFLICT` instead of applying twice. There is no delete: a product is only shown or hidden.

| Method and path | Purpose |
| --- | --- |
| `GET /api/v1/admin/products` | Every product, hidden ones too, by code. Query: `search` (a part of the name or of the code, case-insensitive), `category` (`FOOD`/`ACCESSORY`), `petType` (`DOG`/`CAT`), `page` (from 1), `limit` (1-50, default 20). Response: `{ items, page, limit, total }`; a page past the end is an empty `items` with the real `total` |
| `GET /api/v1/admin/products/:productId` | One product, hidden or shown |
| `POST /api/v1/admin/products` | Creates a product. Body: `name` (1-200), `category`, `petType`, `sellingPrice`, `description` (optional, at most 4000). Answers `201`. The code `SP-0001`..`SP-9999` is given by the system in the same transaction as the insert and never changes; the product is saved **Hidden** with stock 0 |
| `PATCH /api/v1/admin/products/:productId` | Edits the sent fields only: `name`, `category`, `petType`, `sellingPrice`, `description`, `visible`. Body must carry `version` and at least one change. The code and the stock cannot be sent (422) |

`sellingPrice` is a whole number of VND above 0 and at most 100,000,000, sent as a number or as text (`250000` or `250.000`). Anything else is `422 VALIDATION_FAILED` with `error.fields.sellingPrice = "WHOLE_NUMBER"` (MSG113); above the limit it is `"TOO_LARGE"`, which is not MSG113. A missing name, category or pet type is `error.fields.<field> = "REQUIRED"` (MSG01); `TOO_LONG` and `INVALID` are the other reasons. Every wrong field is reported in one answer.

The Admin product has no stock fields. `version` there is `detailsVersion`, the version of the details (name, price, description, visibility), which is separate from the product's stock `version` because every order or return moves the stock version; products created before it existed count as 0. Editing a product changes neither stock nor orders already placed (AC-10, AC-12): an order keeps the code, name and price it was placed with.

New errors: `VERSION_CONFLICT` (409, none in R3) and `PRODUCT_CODES_EXHAUSTED` (409, none in R3, after `SP-9999`).

### Paged lists

Admin products additionally return `summary: { total, visible, hidden, outOfStock }`
for all non-deleted products, independently of search/page filters. Out of stock
means `stockOnHand - quantityHeld <= 0`.

### Product deletion

`DELETE /api/v1/admin/products/:productId` takes `{ version, reason }`, with Admin
session/CSRF. Reason must contain 20–1,000 trimmed NFC characters without control
characters. Any order history (all statuses), on-hand stock or held quantity
blocks deletion with `409 PRODUCT_DELETE_BLOCKED` and `hasOrders` / `hasStock`.
Hiding through the existing PATCH remains available. Successful deletion returns
`{ id, deleted: true }`, retains the code and actor/reason/time audit in MongoDB,
and excludes the product from active lists, edits, photo reads/writes and shopping.
It never removes order/supplier references or image blobs. This user-approved
extension supersedes the original hide-only scope; see
[verification and rules](../testing/product-management-lifecycle-2026-11-05.md).

`page` and `limit` are parsed by `validators/pagination.validator.js` and read by `services/pagination.service.js` (`PAGE_LIMITS` in `constants/pagination.js`: 20 by default, 50 at most, D-216). Supplier Management and Stock List use it. The frontend `Pagination` component shows "Hiển thị a–b trên N" with Trước/Sau.

### Product photos

Admin can upload JPEG/PNG/WebP (5 MiB and 4 million pixels at most), replace or
remove photos. Save a new product first. A gallery holds at most five photos;
the first is the cover. All mutations require the usual Admin session/CSRF plus
`X-Product-Version` matching the Admin DTO's `version`.

| Method and path | Purpose |
| --- | --- |
| `POST /api/v1/admin/products/:productId/photos` | Append one image; raw image body with its MIME `Content-Type` |
| `PUT /api/v1/admin/products/:productId/photos/:photoIndex` | Replace one zero-based gallery slot; raw image body |
| `DELETE /api/v1/admin/products/:productId/photos/:photoIndex` | Remove one slot after UI confirmation |
| `GET /api/v1/admin/products/:productId/photos/:digest` | Read a stored photo, including hidden products; Admin only |
| `GET /api/v1/products/:productId/photos/:digest` | Public image bytes only while the product is shown and still references that image |

Writes return the updated Admin product. `409 VERSION_CONFLICT` means reload;
after a lost/uncertain response the UI requires reload before another mutation.
Do not blindly repeat an append with a new version. Invalid bytes, MIME mismatch,
animation, oversized dimensions and duplicate photos are refused. Oversized bodies
return 413. Mutation rate and in-flight parsing/decoding are bounded.

Backend normalizes to metadata-free WebP, at most 1600 px per side/1 MiB stored.
Binary data, hash, dimensions and uploader are stored in MongoDB `productphotos`;
`products.photos` stores same-origin URLs. Upload/reference/version changes and
removal of unused product-owned blobs are transactional. Price, stock, holds,
visibility and placed-order snapshots are untouched. No caller-provided URL,
filesystem path or remote image download is accepted. Static catalog photos stay
on disk when detached. Image readers use `no-store` and `nosniff`; hiding a product
also closes its public image URLs. Product backups include these MongoDB images;
no writable release directory, new provider gate or environment variable is needed.

## Supplier Management (Admin)

Who may manage suppliers is `MANAGE_SUPPLIERS` in `backend/src/constants/product-permissions.js` (today Admin only). Mounted at `/api/v1/admin/suppliers`, behind the same `PRODUCT_SALES_ENABLED` flag. A Customer, Staff, Sitter or anonymous caller gets 403 or 401. Writes need the session CSRF token and take no `Idempotency-Key`: every change matches the `version` the Admin saw, so a second save of the same screen is `409 VERSION_CONFLICT` instead of applying twice. A supplier is never deleted, only stopped.

| Method and path | Purpose |
| --- | --- |
| `GET /api/v1/admin/suppliers` | Suppliers by name in Vietnamese letter order (D, then Đ, then E; a, ă, â; MongoDB collation `vi`), then by id. Query: `status` (`ACTIVE` = Đang hợp tác, `STOPPED` = Ngừng hợp tác, `ALL`; default `ALL`), `page`, `limit` (1-50, default 20). Response: `{ items, page, limit, total, counts }`, `counts` holding the size of every tab (`ACTIVE`, `STOPPED`, `ALL`). An item is `{ id, name, contactName, phone, email, status, productCount, version, updatedAt }` |
| `GET /api/v1/admin/suppliers/:supplierId` | One supplier, plus `products`: `{ id, code, name, visible }` of every product it supplies (hidden ones too), in the order the Admin put them |
| `POST /api/v1/admin/suppliers` | Adds a supplier (201, always `ACTIVE`). Body: `name`, `contactName`, `phone`, `email`, `productIds`; only `name` and a phone or an email are needed |
| `PATCH /api/v1/admin/suppliers/:supplierId` | Edits the sent fields only. Body must carry `version` and at least one change. A stopped supplier can be edited too |
| `POST .../:supplierId/stop` | `ACTIVE` to `STOPPED`. Body `{ version }` |
| `POST .../:supplierId/resume` | `STOPPED` to `ACTIVE`. Body `{ version }` |

Rules (R3 AC-30). Every wrong field is reported in one `422 VALIDATION_FAILED` answer, as `error.fields.<field> = <reason>`:

| Field | Rule | Reason, R3 message |
| --- | --- | --- |
| `name` | needed, at most 200 characters; characters that show nothing (Unicode format characters such as zero-width spaces, the byte-order mark and soft hyphens) are dropped, then spaces trimmed and collapsed, so a name of only such characters is `REQUIRED` | `REQUIRED` (MSG01), `TOO_LONG`, `INVALID` |
| `name` | not used by another supplier, **stopped ones included**: `409 SUPPLIER_NAME_TAKEN` (MSG116) | see below |
| `phone` | ten digits starting with 0, or an eleven-digit landline starting with 02; a leading `+84` stands for the 0. Spaces, dots, hyphens and brackets are dropped and the domestic form is saved (`+84 28 3812 3456` is saved as `02838123456`). `84` without `+`, `+84` followed by 0 and anything else are refused. Landlines and `+84` were allowed by the project owner on 2026-12-10; R3 MSG03 still says ten digits | `INVALID` (MSG03) |
| `email` | a valid address of at most 254 characters | `INVALID` (MSG02) |
| `phone` and `email` | at least one of them. Judged on what would be saved, so an edit may clear one but not both | `CONTACT_REQUIRED` on both fields (MSG125); not reported when the phone or email given was itself wrong |
| `contactName` | optional, at most 100 characters; characters that show nothing are dropped as for `name` | `TOO_LONG`, `INVALID` |
| `productIds` | at most 200 products, repeats saved once; every one must be in the catalog, hidden or not: `422 PRODUCT_NOT_FOUND` with `productIds` of the missing ones | `TOO_MANY`, `INVALID` |

Two names are the same when they match after the **name key** (`utils/supplier-name.js`): characters that show nothing left out, spaces trimmed and collapsed, one letter case, and the tone mark in `oa`, `oe`, `uy` written in one place (`Hoà` = `Hòa`, `Hoè` = `Hòe`, `Thuỷ` = `Thủy`). Letters and diacritics otherwise count, so `Mai` and `Mãi` are different names. The key is saved with the supplier under a unique index, so two Admins saving the same name at once cannot both succeed. A supplier keeps its name after it stops.

Suppliers saved before characters that show nothing were left out of the key keep the name and key they were saved with; no data is rewritten. Their name holds such a character, so a create or rename also compares the new name with those names by the current key and answers MSG116 on a match. An edit that sends such a supplier's name back unchanged (the form sends every field) moves it to the current key; if another supplier the old rules allowed holds that key already, the name and the old key stay as they were and the other fields are saved. Neither supplier is merged or removed.

Stopping and resuming only change `status` and `version`; the supplier, its products and its history stay. A step that does not fit the state (stopping a stopped supplier, resuming an active one) is `409 SUPPLIER_STATE_CONFLICT` with the current `status`.

The products of a supplier are a record only. **Nothing limits a goods receipt to them**: R3 does not say so, and the Goods Receipt screen must not add that rule. That screen will take only suppliers that are `ACTIVE` when a new receipt is made (AC-30, AC-31); receipts already made are not touched by stopping a supplier.

New errors (none has an R3 message except MSG116): `SUPPLIER_NAME_TAKEN` (409, MSG116), `SUPPLIER_STATE_CONFLICT` (409), `PRODUCT_NOT_FOUND` (422), and `VERSION_CONFLICT` (409) as for products.

## Goods Receipt (Admin)

Who may record a goods receipt is `RECORD_GOODS_RECEIPTS` in `backend/src/constants/product-permissions.js` (Admin and Sale Staff, D-221). Mounted at `/api/v1/admin/goods-receipts`, behind the same `PRODUCT_SALES_ENABLED` flag. A Customer, Staff, Sitter or anonymous caller gets 403 or 401. The suppliers and products this screen reads are part of the same permission, so a Sale Staff will not need `MANAGE_SUPPLIERS` or `MANAGE_PRODUCTS`. A receipt is **never edited or deleted**: there is no PATCH or DELETE. A delivery that arrives later is a new receipt.

| Method and path | Purpose |
| --- | --- |
| `GET /api/v1/admin/goods-receipts/suppliers` | The suppliers that can be chosen on a new receipt: only those that are `ACTIVE` (Đang hợp tác), in Vietnamese letter order. `{ items: [{ id, name }] }` |
| `GET /api/v1/admin/goods-receipts/products` | Product search for the "Thêm sản phẩm" box: `search` (part of a name or a code, any case, at most 100 characters), `page`, `limit` (at most 10). Products with `deletedAt: null`, hidden ones too (AC-31, D-262): `{ items: [{ id, code, name, visible }], page, limit, total }` |
| `GET /api/v1/admin/goods-receipts` | The 10 newest receipts, newest first (the "Phiếu nhập gần đây" column). No query. `{ items: [{ id, code, supplierName, receivedOn, recordedAt, totalReceived, totalAccepted, totalRejected }] }` |
| `GET /api/v1/admin/goods-receipts/:code` | One receipt by its code, with its lines. The link of a MSG122 notice opens the Goods Receipt page with `?receipt=PN-0012`, and the page reads the receipt through this call. A code that does not exist or has the wrong shape is `404` |
| `POST /api/v1/admin/goods-receipts` | Saves a receipt (201). Needs the session CSRF token and an `Idempotency-Key` (see "Sending a save again"). Body: `supplierId` and `lines`, nothing else |

Each line is `{ productId, quantityReceived, quantityAccepted, rejectReason? }`. The system fills in everything else, so none of it can be sent: the **code**, the **day** (`receivedOn`, today in Vietnam, `YYYY-MM-DD`), the **recorder** (the signed-in user, kept as an id and a name), the **rejected quantity** (`quantityRejected = quantityReceived - quantityAccepted`), the supplier name and the product code and name (copied when the receipt is saved, so a later rename changes neither).

Rules (R3 AC-31). Every wrong field is reported in one `422 VALIDATION_FAILED` answer, as `error.fields` (`supplierId`, `lines`) and `error.lineFields` (by line number from 0, e.g. `{ "0": { "quantityReceived": "INVALID" } }`):

| Field | Rule | Reason, R3 message |
| --- | --- | --- |
| `supplierId` | needed; must be a supplier that is `ACTIVE` when the receipt is saved (AC-30) | `REQUIRED` (MSG01), `INVALID`; `409 SUPPLIER_NOT_ACTIVE` when it has stopped, `422 SUPPLIER_NOT_FOUND` when it does not exist |
| `lines` | at least one, at most 50 | `REQUIRED`, `TOO_MANY`, `INVALID` |
| line `productId` | a product in the catalog, hidden or not, with `deletedAt: null`; rechecked inside the save transaction (AC-31, D-262). Each product once in a receipt. **Nothing limits it to the products the supplier supplies** (R3 does not say so): `422 PRODUCT_NOT_FOUND` with `productIds` lists the missing or deleted ones, with no new error code or MSG | `REQUIRED`, `INVALID`, `DUPLICATE` |
| line `quantityReceived` | a whole number from 1 to 100000 | `INVALID` (MSG113), `TOO_LARGE` |
| line `quantityAccepted` | a whole number from 0 to `quantityReceived`; a missing value is wrong too | `INVALID` (MSG119) |
| line `rejectReason` | needed when `quantityAccepted < quantityReceived`, at most 300 characters; dropped when nothing is rejected | `REQUIRED` (MSG120), `TOO_LONG`, `INVALID` |

Saving is **one transaction**: the receipt, the stock and the notices either all happen or none does. In it, the supplier is checked and touched (`lastReceiptAt`, so a save and a stop of the same supplier take turns; `version` is not changed), the products are read, the next code is handed out, the receipt is inserted, and each line adds `quantityAccepted` to `stockOnHand` (and one to the product `version`, like any stock change; the details version is untouched). A receipt that rejects everything is still saved and leaves the stock as it was. Each line that rejects goods writes one MSG122 notice for every active Admin (see below), in the same transaction.

Codes are `PN-0001`, `PN-0002`, ...: at least four digits and **no upper limit**, so `PN-9999` is followed by `PN-10000`. The code is handed out from a counter that never falls behind the highest `number` in use, inside the saving transaction, so a failed save leaves no gap. The receipt is inserted through the driver after a schema check, because when a Mongoose transaction fails, Mongoose resets the documents it created and, on this strict schema, that reset throws a `StrictModeError` that hides the real error. A duplicate key (`11000`) is caught in the service and answered as `409 RECEIPT_CODE_CONFLICT`; nothing was saved.

**MSG122** is written with the existing notification module: `createDomainNotifications(...).goodsReceiptRejected` in `services/notifications/domain-notifications.service.js` (a new function; the existing ones are unchanged). One notice for each line that rejected goods, for every active Admin (a fixture user is skipped): title "Hàng nhập bị từ chối", message `Phiếu nhập {code}: từ chối {n} {product}. Lý do: {reason}.`, `deepLink` `/admin/goods-receipts?receipt={code}`. The event id is `goods-receipt:{code}:{productId}`, so the same line never writes a second notice. An Admin reads the notices through what the app already has: `GET /api/v1/notifications` (each Admin sees the notices written for them), the bell in the header and the list at `/account/notifications`; opening a notice follows its `deepLink` to the Goods Receipt page. This change adds no notification screen and changes none.

**Sending a save again (D-218, as for orders).** `POST` needs an `Idempotency-Key` header of 8 to 128 characters from `A-Z a-z 0-9 . _ : -`; a missing or wrong key is `422 VALIDATION_FAILED` and nothing is saved. The key belongs to the person who sent it, so two Admins may use the same text. The same key with the same content (supplier and lines, after cleaning) returns the receipt already saved, as a `201` with the same body: no second receipt, the stock is not added again, no second notice, and it does not matter whether the supplier has stopped since. The same key with other content is `409 IDEMPOTENCY_CONFLICT`. A save that was refused (`422`, `409 SUPPLIER_NOT_ACTIVE`, `409 RECEIPT_CODE_CONFLICT`, a failure) keeps nothing, so its key can be used again. Two requests with one key at the same moment save one receipt: the key and the content are looked up inside the transaction, and the request that loses the race is retried by the transaction and then gets the receipt that won. The key and a fingerprint of the content are stored with the receipt (unique per recorder and key) and are never returned. The Goods Receipt page keeps the same key while the form is unchanged, so saving again after a lost answer is safe.

## Stock rule (GBR-35)

The public `GET /api/v1/products` accepts `page` (starting at 1) and `limit`
(default 20, maximum 50), returning `{ items, page, limit, total }`. Filters remain
applied across pages. Cart quantities must be positive safe integers. Adding
checks the current quantity plus the requested increment against sellable stock
and serializes the cart read/update in a retryable transaction. Setting a line
checks the requested quantity against sellable stock. Either operation accepts
an exact match and rejects a larger quantity with a stock conflict. Both writes
roll back if the resulting cart amount cannot be represented as an exact
integer VND amount (`422 PRODUCT_ORDER_AMOUNT_OUT_OF_RANGE`).
Concurrent order retries with one key return the committed winner even when that
winner already emptied the cart. The frontend discards mutation responses from
an invalidated/different session.

Sellable = `stockOnHand - quantityHeld`; it is computed, not stored. Adding to the cart reserves nothing. Placing an order runs in one transaction: for each line a conditional update reserves the quantity only if `stockOnHand - quantityHeld >= quantity`. If any line fails, no order is created and nothing stays reserved, so two concurrent orders can never reserve more than is sellable. The cart is emptied in the same transaction. Stock is released by Admin order handling, each step in one transaction together with the status change:

- Goods leave the shop (`hand-to-carrier`, `hand-to-customer`): `quantityHeld` and `stockOnHand` both go down by the line quantity.
- Cancelling an order that has not left the shop: only `quantityHeld` goes down; `stockOnHand` is unchanged.
- If a line's held or real stock no longer covers the order (for example it was edited by hand), the step is refused with `409 ORDER_STOCK_MISMATCH` and nothing is changed.

- Confirming a return: only the resellable quantity of each line is added to `stockOnHand` (`quantityHeld` is not touched, the hold was released when the goods left). A line whose product record is gone makes the whole confirmation `409 ORDER_STOCK_MISMATCH` and nothing is saved.

Two Admins acting on the same order cannot both succeed: the status change only matches the status and version that were read.

Replaying the same `Idempotency-Key` with the same body returns the original order without reserving again; the same key with a different body is `409 IDEMPOTENCY_CONFLICT`. Order codes (`DH-0001`) come from an atomic counter; gaps are possible after failed attempts.

## Error codes and R3 messages

| Code | Status | R3 message |
| --- | --- | --- |
| `PRODUCT_QUANTITY_EXCEEDS_AVAILABLE` (`available`) | 409 | MSG58 |
| `PRODUCT_OUT_OF_STOCK` | 409 | MSG98 |
| `CART_EMPTY` | 409 | MSG100 |
| `PRODUCT_ORDER_PREPAY_REQUIRED` | 409 | MSG60 |
| `ADDRESS_REQUIRED` | 422 | MSG101 |
| `ADDRESS_OUT_OF_SERVICE_AREA` | 422 | MSG18 |
| `TRACKING_CODE_REQUIRED` | 422 | MSG103 |
| `ORDER_NOT_PAID` | 409 | MSG105 |
| `ORDER_STATE_CONFLICT` (`status`), `ORDER_STOCK_MISMATCH` | 409 | none |
| `SUPPLIER_NOT_ACTIVE`, `RECEIPT_CODE_CONFLICT` | 409 | none |
| `IDEMPOTENCY_CONFLICT` (a goods receipt key used with other content) | 409 | none |
| `SUPPLIER_NOT_FOUND`, `PRODUCT_NOT_FOUND` | 422 | none |
| `PRODUCT_UNAVAILABLE`, `CART_FULL`, `CART_LINE_NOT_FOUND`, `ADDRESS_NOT_FOUND`, `IDEMPOTENCY_CONFLICT` | 409/404 | none |
| `VALIDATION_FAILED`, `UNAUTHENTICATED`, `FORBIDDEN`, `RESOURCE_NOT_FOUND` | 422/401/403/404 | common |

The API returns codes and English text; the frontend shows the Vietnamese wording. Success messages (MSG59, MSG99, MSG106) and empty-state messages (MSG97, MSG102) are frontend-only.

## Stock List (Admin, UC-71)

All endpoints below are read-only, enabled with the product-sales runtime, and require
`PRODUCT_PERMISSIONS.VIEW_STOCK` (`ADMIN` and `SALE_STAFF`). Guest: `401 UNAUTHENTICATED`;
Customer, Staff and Pet Sitter: `403 FORBIDDEN`; Admin / Sale Staff: 200. Responses use
`Cache-Control: private, no-store`. These reads introduce no new role, setting, environment
variable or stock write.

| Endpoint | Query and result |
| --- | --- |
| `GET /api/v1/admin/stock-levels` | `tab=ALL\|LOW_STOCK\|IN_STOCK\|LOW_ONLY\|OUT_OF_STOCK` (default `ALL`), optional `search` (part of name/code, case-insensitive literal, NFC/whitespace normalized, max 100 characters), `category` (`FOOD`/`ACCESSORY`), `visible` (`true`/`false`), `sort` (`code_asc`/`name_asc`/`stock_asc`/`stock_desc`/`available_asc`/`available_desc`, default `code_asc`), `page` (default 1), `limit` (default 20, max 50). Result `{items,page,limit,total,counts:{ALL,LOW_STOCK,IN_STOCK,LOW_ONLY,OUT_OF_STOCK},lowStockThreshold}`. |
| `GET /api/v1/admin/stock-levels/history` | Cross-voucher inventory transaction log across `GoodsReceipt`, `StockAdjustment` and sent `FaultyProductClaim` exchanges. Query: `kind` (`ALL`/`GOODS_RECEIPT`/`STOCK_ADJUSTMENT`/`ADJUSTMENT_INCREASE`/`ADJUSTMENT_DECREASE`/`FAULTY_EXCHANGE`), `search`, `from`/`to` (inclusive `YYYY-MM-DD` in Vietnam time), `page` (1–50), `limit` (default 20, max 50). Result `{items,page,limit,total}`, newest first (`occurredAt DESC, _id DESC, kind DESC`). |
| `GET /api/v1/admin/stock-levels/:productId/history` | Optional `limit` (default 20, max 50) and signed `cursor`. Result `{product,items,nextCursor}`; null cursor means no more entries. Sort: `createdAt DESC, _id DESC, kind DESC`. |

Each stock product is `{id,code,name,category,petType,visible,stockOnHand,quantityHeld,available,status,version,updatedAt}`.
Hidden products remain included. Deleted products are excluded from list, counts
and history. `available` is computed as on-hand minus held, never persisted.
With the common threshold `{T}` (`LOW_STOCK_THRESHOLD`, default `5`, D-209), status is `OUT_OF_STOCK` at zero or below,
`LOW_STOCK` from one through `{T}`, and `IN_STOCK` from `{T}+1`. `LOW_STOCK` ("Cần bổ sung")
includes `LOW_ONLY` plus `OUT_OF_STOCK` for backward compatibility with Sale Staff dashboard links;
`LOW_ONLY` selects strictly `1..T`, `OUT_OF_STOCK` selects `<= 0`, and `IN_STOCK` selects `> T`.
Global tab counts ignore search, selected tab, category/visibility filters and page.

Receipt history entries in per-product history remain `{id,kind:'GOODS_RECEIPT',referenceCode,occurredAt,receivedOn,
supplierName,quantityChange}` (and global history adds `recorderName`, `totalReceived`, `totalAccepted`, `totalRejected`, `productCode`, `productName`, `lineCount`, `lines`). `quantityChange` is the accepted
quantity, including zero. `receivedOn` is the displayed receiving day;
`occurredAt` is the receipt creation timestamp used for ordering.
Adjustment entries include `{id,kind:'STOCK_ADJUSTMENT',adjustmentType,referenceCode,occurredAt,reason,
recorderName,quantityChange,stockOnHandBefore,stockOnHandAfter,quantityHeldSnapshot,note,referenceVoucherCode}` (with legacy records returning `null` for snapshot fields and `''` for `note`/`referenceVoucherCode`). Orders are not history events.

Cursors use the existing session token secret and shared signed-cursor utility
(15-minute expiry), bound to actor and product. Positions include kind to break ties
across collections; legacy positions without kind mean `GOODS_RECEIPT`.
A missing/deleted product returns
`404 RESOURCE_NOT_FOUND`; malformed IDs, unsupported query keys, invalid bounds,
tampered/expired/wrong-context cursors return `422 VALIDATION_FAILED`.
Empty search results use existing frontend MSG97; other failures use the shared
generic retry wording. Admin enters through Sản phẩm & kho → Quản lý tồn kho at `/admin/stock`;
Sale Staff enters through Bán hàng → Tồn kho at `/admin/stock` (read-only).

## Stock Adjustment (Admin, UC-95)

Enabled with product sales. All endpoints require `PRODUCT_PERMISSIONS.ADJUST_STOCK`
(Admin only, never Sale Staff): guest 401; Customer, Staff, Sale Staff and Pet Sitter 403.
Responses are private/no-store. POST additionally requires session CSRF and an
`Idempotency-Key` using the existing 8–128 character command-key rules.

| Endpoint | Input and result |
| --- | --- |
| `GET /api/v1/admin/stock-adjustments/products` | Optional literal case-insensitive name/code `search` (NFC/whitespace normalized, max 100), `page` (1), `limit` (20, max 50). `{items:[{id,code,name,category,petType,visible,stockOnHand,quantityHeld,available,version,updatedAt}],page,limit,total}`, code/id ascending. Includes hidden products, excludes deleted products. |
| `GET /api/v1/admin/stock-adjustments/products/:productId` | `{id,code,name,category,petType,visible,stockOnHand,quantityHeld,available,version,updatedAt}`. Available is calculated by the backend. Missing/deleted: 404 RESOURCE_NOT_FOUND. |
| `GET /api/v1/admin/stock-adjustments` | `page`/`limit` as above. `{items,page,limit,total}`, createdAt/id descending; includes snapshots of products deleted later. |
| `POST /api/v1/admin/stock-adjustments` | Allowed fields `{productId,type,quantity,reason,note?,referenceCode?,expectedVersion?}`; 201 with the saved adjustment, including replay. |

Type is `INCREASE` or `DECREASE`; quantity is an integer from 1 to the technical
limit 100000 (the same bound as receipt quantities). Reason is required and validated
against direction compatibility (`STOCK_ADJUSTMENT_REASONS_BY_TYPE`):
- `DECREASE` allows `DAMAGED`, `LOST`, `INTERNAL_USE`, `RECEIPT_CORRECTION`, `ADJUSTMENT_CORRECTION`.
- `INCREASE` allows `RECEIPT_CORRECTION`, `ADJUSTMENT_CORRECTION` (incompatible combinations such as `INCREASE` + `DAMAGED` return `422 VALIDATION_FAILED` with `fields.reason = "INCOMPATIBLE_WITH_TYPE"`).
Optional `note` (max 500 chars), optional `referenceCode` (`PN-xxxx` or `DC-xxxx`), and optional `expectedVersion` (nonnegative integer) are validated server-side. Unknown fields and malformed values return `422 VALIDATION_FAILED`
with `fields`. Technical overflow uses `fields.quantity: TOO_LARGE`.

An adjustment is `{id,code,productId,productCode,productName,type,quantity,
quantityChange,reason,note,referenceCode,stockOnHandBefore,stockOnHandAfter,quantityHeldSnapshot,recorderId,recorderName,recordedAt}`. Product/recorder names
are snapshots. Historical records created before snapshot/compatibility enforcement remain immutable and readable; the UI flags legacy incompatible records (e.g., `INCREASE` with `DAMAGED`) with `"Cần đối soát"` and supports creating a compensating adjustment referencing the original voucher. The private key/fingerprint are never returned. `DC-0001` grows past
four digits, backed by the separate `STOCK_ADJUSTMENT` ProductCounter key.

GBR-50: one transaction rechecks the active Admin, nondeleted product and optional
`expectedVersion`, conditionally changes `stockOnHand`, increments stock `version`, allocates the code and inserts
the immutable record/replay key plus before/after stock snapshots. It never changes `quantityHeld`, `detailsVersion`
or orders. A decrease requires `stockOnHand - quantityHeld >= quantity` in the update,
so concurrent decreases or an order hold cannot overdraw availability. Failure rolls
back stock and counter. Missing/deleted product at save is `422 PRODUCT_NOT_FOUND`
with `productIds`, matching receipt saves. Excess decrease is
`409 STOCK_ADJUSTMENT_EXCEEDS_AVAILABLE` with `{available,stockOnHand,quantityHeld,version}` for MSG123:
“Số giảm không được lớn hơn số có thể bán ({n}).” A stale `expectedVersion` when
available stock still suffices returns `409 STOCK_VERSION_CONFLICT` with `{available,stockOnHand,quantityHeld,version}`
so the Admin reloads and confirms the updated quantities before saving.

Same actor/key/content returns the original record without applying stock twice,
even if the product was deleted later. Changed content with that key is
409 IDEMPOTENCY_CONFLICT. Unique-key races are retried within a bounded limit;
an unresolved code race returns 409 STOCK_ADJUSTMENT_CODE_CONFLICT and the same
command may be retried. No failed command consumes a number. There are no PATCH,
PUT or DELETE routes for adjustments.

The unified Inventory Management workspace at `/admin/stock` combines the Stock List,
Global Transaction History tab, and contextual Product Detail / Stock Adjustment /
Transaction Detail Drawer (`?action=adjust` opens the adjustment drawer directly,
and legacy `/admin/stock-adjustments` redirects Admins to `/admin/stock?action=adjust`).
The adjustment drawer starts with no direction preselected, filters reasons by
selected direction, keeps the save button disabled until all required inputs are
valid, renders a 3-row Before / Change / After preview (`Tồn thực tế`, `Đang giữ`,
`Có thể bán`), locks inputs on uncertain replies with the same command key, and
refreshes stock counts and history immediately on acknowledgement.

## Demo data

`npm run seed:products` prints the planned products (dry run). `npm run seed:products -- --apply` writes them to a development database only (`*_dev`, not production) and never overwrites an existing product. Nine synthetic products: eight Shown and `SP-0036` Hidden. Stock of `SP-0016`, `SP-0021` and `SP-0037` are sample numbers. Registered models get their collections and indexes from the normal deployment index command.

## Product order pagination and notifications (2026-11-05)

Customer and Admin order lists accept page (default 1) and limit (default 20, max 50), returning items/page/limit/total. Owner/role/search/tab filters apply before paging. Admin status counts remain global. Product placement and status/payment transitions write IN_APP notifications transactionally, deduplicated by order/version/recipient. Customer links select the owned order; active Admins receive new-order alerts. No SMS/email is enabled. See [Figma pagination and shopping verification](../testing/figma-pagination-shopping-2026-11-05.md).

Sale Staff uses the same protected Goods Receipt and Stock List endpoints and shared workspace routes as Admin; it cannot manage products/suppliers or perform stock adjustment. This integrates the existing D-221 permission intent when the single SALE_STAFF role becomes available.

## Counter Sale (UC-68)

Mọi endpoint dưới `/api/v1/admin/counter-orders` cần session ACTIVE và quyền SELL_AT_COUNTER (ADMIN hoặc SALE_STAFF). Không đăng nhập 401, role khác 403; Cache-Control private, no-store; mọi POST cần CSRF. Không dùng giỏ Customer hoặc provider/env mới.

| Method/path | Input | Kết quả |
| --- | --- | --- |
| GET `/products` | search tên/mã ≤100, page, limit | items id/code/name/sellingPrice/available, page/limit/total; chỉ visible/chưa xoá |
| POST `/customer-lookups` | contact ≤254 ký tự | customer id/displayName hoặc null, không trả contact/hạng |
| POST `/previews` | lines productId/quantity, cho phép rỗng | lines giá/thành tiền/available, subtotal/tierDiscount/shippingFee/total; chỉ đọc |
| POST `/` | lines 1–30, quantity 1–99, optional customerId; Idempotency-Key 8–128 | 201 AWAITING_PAYMENT, giữ hàng atomic, giá chốt lúc tạo |
| GET `/` | page20/max50 | AWAITING_PAYMENT/PAID cho Admin/Sale Staff, oldest createdAt/_id trước |
| GET `/:orderId` | ObjectId | đơn quầy kể cả terminal; online ID 404 |
| POST `/:orderId/record-cash` | body rỗng | đủ total một lần, PAID/paid=true; audit amount/receivedAt/receivedBy |
| POST `/:orderId/complete` | body rỗng | chỉ PAID; COMPLETED, trừ quantityHeld và stockOnHand |
| POST `/:orderId/cancel` | body rỗng | chỉ AWAITING_PAYMENT chưa paid; CANCELLED, chỉ giải phóng quantityHeld |

Tìm khớp đủ mobile Việt Nam bằng normalizer hiện có (0/84/+84 và dấu phân cách, tối đa 32 ký tự); email trim/lowercase. Chỉ Contact VERIFIED, User ACTIVE có CUSTOMER. Không thấy là null/MSG110, vẫn bán ẩn danh. Kiểm lại khách lúc tạo, không còn khả dụng trả 422 COUNTER_CUSTOMER_UNAVAILABLE. Không phản chiếu contact vào log/DTO.

Đơn dùng collection/mã DH chung, channel/receiveMethod COUNTER, paymentMethod COUNTER_CASH, customer có thể null và tên được snapshot. `shippingFee` bằng 0. `tierDiscount` tính theo chính sách hạng đã duyệt. Mức giảm bằng 0 khi đơn không gắn khách, chính sách chưa duyệt, khách vượt giới hạn từ chối hoặc có lịch đặt quá hạn. DTO thêm createdBy, cashPayment hoặc null, completedAt/cancelledAt; không trả key/fingerprint. Backend tính integer VND, không nhận giá/total/status. UI khoá dòng/khách sau create; muốn sửa thì huỷ đơn chưa trả rồi tạo mới.

Create dùng actor-scoped key nội bộ `counter/<sha256>`, unique index counterCreatedBy/idempotencyKey riêng channel; fingerprint gồm actor/khách/lines đã sort. Cùng nội dung/key trả cùng đơn, đổi quantity/khách trả 409 IDEMPOTENCY_CONFLICT. Key raw online không chứa `/`, tránh trùng namespace. DH cấp atomic ngoài transaction, có thể có khoảng trống.

Giữ hàng bằng conditional update stockOnHand-quantityHeld>=quantity và insert cùng transaction; một dòng hỏng rollback tất cả. Online/quầy tranh hàng không giữ vượt. Thiếu trả 409 PRODUCT_QUANTITY_EXCEEDS_AVAILABLE với productId/available (kể cả 0, MSG58); hidden/deleted/missing trả PRODUCT_UNAVAILABLE. Thu tiền không đổi kho. Guard channel/status/paid/version và replay cùng bước không lặp audit/stock. Hoàn tất trước trả là ORDER_NOT_PAID/MSG105, sai bước ORDER_STATE_CONFLICT, kho không khớp ORDER_STOCK_MISMATCH và rollback.

Quầy bị loại khỏi list/search/detail/count và mọi mutation của Order Management/My Orders. Legacy online thiếu channel vẫn hoạt động. Chưa có VietQR, hạng/giảm%, in hoá đơn, tự huỷ JOB-04 hoặc notification online cho quầy. Draft trong memory; recovery dành cho đơn đã lưu. Deployment cần provision hai index additive mới trước writers bằng lệnh hiện có; không xoá index customer/key, đổi collection hoặc backfill legacy.
