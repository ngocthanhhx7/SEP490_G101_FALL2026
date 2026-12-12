# Admin pages

`ServiceWorkspacePage.jsx` cho Admin cấu hình “Việc trong mỗi buổi”, cờ bắt buộc và lỗi từng dòng; kiểu hiển thị riêng nằm trong `service-visit-tasks.css`. Danh sách gửi vào phiên bản dịch vụ, còn snapshot và khoá việc của buổi do backend quản lý.

`PayrollContractDirectory.jsx` renders UC-21 in the contract section of
`EmployeePayrollAdminPage.jsx` beside its form on wide screens and above it on
narrow screens. It uses the Admin payroll
API for status totals, search, employment type and pagination. An acknowledged
contract save refreshes the current list.

`InventoryManagementPage.jsx` unifies Stock List, Global Transaction History, and contextual Product Detail / Stock Adjustment / Transaction Inspection inside one operational workspace at `/admin/stock` (`inventory-management.css`), using clean Nunito typography, 4 interactive KPI cards, multi-filter/sort toolbar, full-width table / mobile cards, single right-side slide-over drawer, direction-compatible adjustment validation, `expectedVersion` conflict handling, and `"Cần đối soát"` audit badges for legacy incompatible records. `StockListPage.jsx` re-exports/wraps `InventoryManagementPage` for compatibility, `StockAdjustmentPage.jsx` remains a compatibility fallback using the floating `ProductCombobox` and `AdjustmentPreview`, and `/admin/stock-adjustments` redirects Admins to `/admin/stock?action=adjust` while staying denied for Sale Staff.

`StockAdjustmentPage.jsx` renders the compatibility stock adjustment view: one product selected
through the floating `ProductCombobox`, authoritative stock outputs, unselected default direction,
direction-filtered reasons, 3-row `AdjustmentPreview` and immutable paged records. Saves
keep a stable command key until content changes; success retains product/type and
clears quantity/reason.

`StockListPage.jsx` delegates to `InventoryManagementPage.jsx`.

Service price history uses bounded cursor pages with first/previous/next/reload.
Service changes and acknowledged saves reset to the first page; stale history
cannot supply a write version. A version conflict refreshes without retrying POST.

Approved employee payroll offers `VOID_UNPAID` only after an explicit no-payment
attestation and reason. This preserves the old breakdown, releases source claims
server-side and lets Admin prepare salary again while disputed booking commission
remains held. Paid statements use the existing separate reconciliation workflow.

UC-76 exposes grouped payroll sections, private employee/month/status filters
with reset cursors, and responsive row cards for statement/advance/adjustment
tables. The advanced assessment selects employees and outstanding paid advances
by reference, retaining the original payload on an uncertain acknowledgement.
The Admin statement detail uses stored amounts, Vietnam inclusive display dates
and a single selected print portal; payment recording explicitly acknowledges
an external transfer. UC-21's contract form remains a separate section.

Product Management includes a separate `ProductImageManager` after saving the
product, placed inside the form between "Mô tả" and the "Hiện trên trang Sản phẩm"
switch (D-249; its buttons are `type="button"` and never submit the form).
Save pending text changes before gallery edits. Upload, replacement and
confirmed removal return the updated product version; unknown acknowledgements
require reload. Image bytes live in MongoDB and hidden photos use the Admin reader.

`UserRolesDialog` adds versioned, reasoned role decisions from the User row menu
and account detail dialog. It confirms before submission, reconciles uncertain responses
through reload and refreshes the account list after acknowledgement. Admins cannot
change their own roles. Pet Sitter access stays in application/status review.
The dialog now selects one radio role, replacing membership rather than adding
checkbox roles. Pet Sitter accounts show a read-only role and link to application
management. Mixed/invalid legacy data requires reload; it never selects a role
by privilege priority. User rows and account details show a single role label.

`ServiceWorkspacePage` is the composed `/admin/services` route: searchable,
filtered, sorted and paginated catalog table with current effective prices.
Service edits/archive, price history, combo revisions and policy publication
open contextual dialogs. `/admin/service-prices` redirects here. Legacy editors
remain compatibility components. Catalog pagination currently runs over the
existing admin catalog response; User pagination remains server cursor based.
`AdminUsersPage embedded` omits its standalone chrome inside the shared shell.
`AdminAccountNameForm` edits personnel names in the account detail dialog and
uses the server version the Admin saw. The dialog reloads details and the
directory after a confirmed save. `CreateStaffAccountDialog` opens from
`AdminUsersPage` to create `STAFF` and `SALE_STAFF` accounts (`POST /api/v1/users/staff`)
with unverified email and phone contacts (each verified on first OTP login).

P10 owns the account directory and its account detail dialog. The user list uses
server filters, signed cursor pagination, masked verified contacts, and lazy
account photos with an initials fallback. Row avatars and “Xem chi tiết” open the
same dialog. The dialog reads the existing profile fields from `GET /api/v1/users/:id`.
“Hiện liên hệ” fetches one user's current contacts on demand from
`GET /api/v1/users/:id/contacts`. Pending verification is labeled and replaced
contacts are omitted. These responses and the account photo route
`GET /api/v1/avatars/admin/users/:userId/content` require an Admin session and are
private, no-store. Lock decisions require a reason and display success only after
the API acknowledges the new state.

The page requires an authenticated `ADMIN` session and the `/api/v1/users` API. Its header avatar opens on hover, keyboard focus or activation and links to the signed-in user's `/account` page and logout action. `SessionProvider` delegates logout and CSRF access to the injected session adapter. OTP login and adapter provisioning remain P06 integration work.

P17 contributes three Admin pages in separate WBS branches: the service catalog editor (WBS-019), service price history (WBS-020), and system settings (WBS-021). Each page adds effective-dated records with actor audit; write success appears only after the API acknowledges the request. Staff can read published policy, price, and configuration information; Admin can change these versions. `AdminSystemSettingsPage.jsx` organizes these settings into three tabs (`Cấu hình chung`, Admin-only `Phí đón thú` with inline auto-synced tiers, and `Lịch sử thay đổi`) using pure helpers in `utils/system-settings-format.js`.

The integrated service workspace uses the P17 catalog/price APIs and is registered
in AppRoutes. Legacy standalone editors remain for compatibility. Shared P04
controls/tokens and the public brand establish its visual conventions; the
workspace plan records the current design references and acceptance criteria.

P22 owns `StaffVisitBoardPage.jsx` and `staff-visit-board.css`: a Staff/Admin operational board with Vietnam calendar filters, bounded cursor pages, a visit detail panel, no-sitter slot proposals and guarded manual assignment commands. It uses the shared P04 controls and the session/API client; Customer/Sitter do not fetch this board. Pending Customer choice and unknown network outcomes remain pending. P34 owns registration in the P48 shell and the real repository wiring. The page is PROVISIONAL without a supplied P22 Figma frame. See [P22 integration handoff](../../../../doc/deployment/p22-visit-board-handoff.md).

`ApplicationDocumentDialog` previews authenticated document blobs in the Admin
workspace, cancels stale reads and revokes object URLs. Provider errors render a
notice/retry rather than an external XML response. Application review actions
follow PENDING -> UNDER_REVIEW -> INTERVIEW -> APPROVED/REJECTED; final decisions
are available only in INTERVIEW and rechecked by the backend. The progress strip
uses recorded audit timestamps, never inferred completion of missing stages.
Email queue state is visible separately from the application state.

The Admin review page saves four checks before interview. During interview it
records the call time in Vietnam, the outcome and the optional `interviewNote`
("Ghi chú"), keeping the application at `INTERVIEW` with MSG51 until an explicit
decision is submitted. The approval button requires saved checks, a passed
interview with a call time, and contract verification.

`ProductOrderManagementPage` is the `/admin/product-orders` screen for Admin and Sale Staff to process shop orders:
tabs with counts (to prepare, awaiting pickup, in transit, returning, all), selectable through the `tab` query parameter,
plus a direct `order` query parameter that fetches the exact order even when it is outside the current list page,
search by order code, customer name or the customer's whole phone number (the phone is also shown in the order detail), and the next step for the selected order (tracking code and
hand to carrier, mark ready, record payment, hand to customer, mark delivered, mark being returned with the carrier's reason, confirm a returned order with the reason and the resellable quantity of each line). The phone shows as `0912 345 678`. The backend decides what
is allowed and moves the stock; the page shows its answer and reloads after a conflict.

`FaultyProductClaimsPage` similarly resolves a direct `claim` query parameter
through the existing detail endpoint. An inaccessible or missing record shows an
explicit read error instead of selecting the first row.
Refund decisions show the collected amount to refund and any compensation as
separate accounting amounts. A claim with an unresolved order-line basis shows
the reconciliation message returned by the server.

`ProductManagementPage` at `/admin/products` uses a full-width paged table, explicit edit/delete actions, MongoDB overview counts and a modal editor including persisted image upload/replacement/removal. New products start hidden. Deletion requires a complete reason, current version, no stock/holds and no historical orders; blocked deletion offers hiding instead. The backend retains deletion audit and code. Unknown write replies require reload. See [product management verification](../../../../doc/testing/product-management-lifecycle-2026-11-05.md).

`SupplierManagementPage` is the `/admin/suppliers` screen (menu group "Cửa hàng", styled via `supplier-management.css`): tabs Đang hợp tác / Ngừng hợp tác / Tất cả with their counts, a paged table with explicit ARIA table roles (clicking any row or "Sửa" opens the supplier; showing formatted 10-digit mobile or 11-digit landline phone or fallback email with a real contact label span; rendered as compact 3-row cards at `<= 40rem` and auto-stepping back when a page becomes empty after status changes) that keeps previous rows visible while refreshing within the same tab via `useApiResource(..., { keepPreviousData: true })`, while showing a loading notice (and hiding stale rows/pagination, preserving tab counts) when switching tabs, and a side form to add or edit one (beside the list at `>= 75rem`; stacked below with scroll and focus on narrow viewports). Unsaved edits prompt a discard confirmation before switching rows, adding a new supplier, or closing the form. Save confirmations display MSG117 in `Toast`, while stopping and resuming display their own status `Toast` messages. The form checks MSG01 (stripping `\p{Cf}` invisible characters), MSG02, supplier mobile/landline/`+84` phone format, and MSG125 (binding email `aria-describedby` to the rendered phone error element) before it sends; the backend checks again and decides MSG116 and field reasons. Ngừng hợp tác asks MSG118 first, Hợp tác lại does not; both are locked while the form has changes that are not saved. The products it supplies are chosen from the catalog with `components/product/ProductPicker.jsx`, hidden products included; the list is a record and does not limit goods receipts.

`GoodsReceiptPage` is the `/admin/goods-receipts` screen (menu group "Cửa hàng", item "Nhập hàng"): the form for a new receipt (supplier, the day and the recorder as read-only, one row per product with Số nhận, Nhận vào kho, the rejected quantity worked out and the reason, the totals) beside "Phiếu nhập gần đây". The form checks MSG113, MSG119 and MSG120 before it sends; the backend checks again, and decides the code, the day, the recorder and the stock. `?receipt=PN-0012` (the link of a MSG122 notice) opens that receipt read only. The draft is kept while a receipt is open. The page keeps one `Idempotency-Key` while the form is unchanged, so saving again after a lost answer cannot make a second receipt (D-218). The products are searched with `components/product/ProductPicker.jsx`'s `ProductSearch`, through the goods receipt API.

`SitterRankingPolicyPage.jsx` shows the active sitter ranking weights at `/admin/sitter-ranking`. The former Admin URL redirects here.

SitterApplicationReviewPage embeds contract preparation/printing/signature
verification before final approval. EmployeePayrollAdminPage defaults to a named
employee/source-derived draft; legacy explicit assessment stays in advanced
reconciliation. Contract and statement printing use a selected body-level portal.

Payroll and settlement workspaces use full-width tables, server-derived reports and focused detail dialogs. Payroll retains automatic source-based preparation and selected payslip printing; legacy/advanced forms are collapsed. Settlement filtering is explicitly limited to the current cursor page. Reports are operational counts and persisted VND totals, never bank balances or proof of transfer. Policy/source gates remain authoritative; unknown commands freeze the modal and retry the original payload/key.

AI Models includes a separate bounded source-readiness audit. It does not train from public research/demo data or automatically promote a model.

`CounterBookingPage.jsx` owns the UC-96 service basket and customer lookup screen.
Facility services default to customer drop-off. A pickup distance failure returns
the basket to drop-off and refreshes the service quote before payment.
`CounterAddressDialog.jsx` reuses the shared `AddressSearch` and `VietmapView` for
new service and pickup addresses. It persists an address through the counter-only
API and selects the returned ID for the current basket; the backend excludes it
from Customer address-management lists. `services/counter-booking-api.js` owns
the related transport.

`CounterSalePage.jsx` ghép Tra sản phẩm, Đơn tại quầy và Đơn chưa xong; URL `?order=<id>` mở lại đơn trên máy khác. `counter-sale.css` dùng token sẵn có, không đổi theme. Sau tạo khoá dòng/khách; unpaid có thu tiền/huỷ, paid có hoàn tất, terminal có tạo đơn mới. UI chỉ hiện totals/audit tiền backend trả.
`ServiceAreasPage` configures global home-care coverage with province/child paging, explicit selection/reason/confirmation and uncertain-result replay. It does not activate every child when a province is selected.

`ServiceWorkflowBuilder.jsx` renders a dedicated two-pane workflow editor inside `workflow-editor-dialog` (with `workflow-builder/` components: `WorkflowStepNavigator`, `WorkflowStepEditor`, `PhotoSlotEditor`, `WorkflowFieldEditor`, `WorkflowActionBar`, `WorkflowPreview`, `WorkflowVersionHistory`, `WorkflowConfirmModal`, and `service-workflow-builder.css`), preserving `useSchedulingCommand`, `expectedVersion`, `Idempotency-Key`, pending retry, keyboard ordering, photo/field IDs, confirmation modals for publication/retirement/step-deletion/unsaved-close, and mobile two-screen PWA editing while leaving other workspace dialogs and Pet Sitter execution styles unchanged. Transport lives in `service-workflow-api` and pure validation helpers live in `utils/service-workflow-validation.js`.

`BookingPolicyPage` provides Admin control of the booking notice and maximum
Vietnam calendar-day span for new website care bookings. `AuditLogPage` (menu
item `Nhật ký truy cập`) lets Admins inspect newest-first, read-only Home Access
Notes access history filtered by free-text search (booking code, customer name,
accessor name), inclusive Vietnam dates (last 7 days by default), and role
(`PET_SITTER`/`STAFF`), displaying MSG136 when empty, while retaining the
`Hủy lịch và rút buổi` view. Transport is in `services/operations-admin-api.js`.
See [storage and rollout](../../../../doc/database/operations-booking-policy.md).

`ServiceLocationsEditor` opens from the service row action menu, reads the current catalog version, saves allowed locations with a reason, and reconciles uncertain writes through a fresh read before allowing another mutation. `ServiceSurchargeEditor` opens from the Admin row action menu ("Phụ phí bảng giá") to read and update versioned weight and pet-trait surcharge rules for a priced service via `/api/v1/pricing/services/:serviceId/policy` and `/rules`.

`OperationalReportsPage` implements UC-89 at `/admin/reports` for Admin desktop.
It uses the four report tabs, inclusive Vietnam dates, source totals, and
signed cursor navigation. No charts, mutations, product-order revenue or
separate mobile layout are introduced.

`AdminProductRatingsPage.jsx` at `/admin/product-ratings` (Admin-only, menu group "Bán hàng", item "Đánh giá sản phẩm") implements R3 UC-98: filters by product name/code, star rating (1–5), and status (All/Shown/Hidden); renders a read-only newest-first paged table (20 per page) with full customer names and hidden metadata (reason, hiding Admin, hidden time), showing MSG186 inside the table when empty; lets Admin hide a shown rating with a mandatory reason (MSG01, max 500 chars) or restore a hidden rating, displaying MSG187 without notifying the customer. Transport lives in `services/product-rating-admin-api.js`.

`CounterBookingPage.jsx` implements the redesigned 4-step counter intake and service booking workspace under `Vận hành dịch vụ` (`/sale-staff/counter-booking`): existing customer lookup vs walk-in new customer intake without login, category-filtered scrollable service catalog, prerequisite-gated shop slots, shared `<PriceBreakdown />`, and post-checkout completion receipt (`<PaymentReceiptModal />`).

`BillingDocumentsPage.jsx` serves `/admin/billing-documents` (menu group `Tài chính` -> `Hóa đơn & chứng từ`, role-scoped for `ADMIN`, `SALE_STAFF`, and `STAFF`) to search/filter payment confirmation receipts across `BOOKING`, `GROOMING`, and `PRODUCT_ORDER`, display honest e-invoice readiness badges, and open `<PaymentReceiptModal />` (`thermal-80mm` and `a4` print/PDF with print-audit logging).

StorefrontDirectorySettings.jsx is the Admin-only contact and location tab. It edits the public directory with a version check and shows a reload action on conflicts.
