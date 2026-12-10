# Route composition

Admin's Cửa hàng group exposes Tồn kho after Nhập hàng. `/admin/stock` composes a
per-account page with the read-only stock transport under the existing Admin guard.
Điều chỉnh tồn kho follows Tồn kho and composes `/admin/stock-adjustments` with
an account-scoped adjustment API using the existing CSRF source and Admin guard.

Route manifests and role/session guards belong here. `PublicPolicyRoutes.jsx` exports the public policy route fragment; pages export presentation components. `AppRoutes.jsx` keys the private layout by account ID so a same-role account switch resets child state. Do not move HTTP transport or domain calculations into route components.

Operational menu entries include explicit group labels, independent of Customer's
account menu. Admin keeps the Admin navigation when opening authorized Staff
dispatch/profile-review routes. This shell choice does not grant server permissions.

Booking and Customer account routes require the single CUSTOMER role.
Operational accounts enter their own workspace; malformed multi-role sessions
fail closed. Login return paths are validated by utils/role-access.js. Operational
sessions opening the public storefront return to their workspace; anonymous
visitors retain public browsing and must sign in before booking.

The shop catalog (`/products`, `/products/:productId`) is public inside the public layout. Cart, checkout and product orders (`/customer/cart`, `/customer/product-checkout`, `/customer/product-orders`) require a Customer. `ProductCartProvider` (in `contexts/`) loads the signed-in Customer's cart for the header badge; guests and operational roles never load it. `loginDestination` lets a Customer return to `/products/:id` after signing in.

`/admin/counter-sale` nằm trong Admin guard, menu Bán tại quầy ngay sau Đơn hàng sản phẩm trong nhóm Bán hàng. Wrapper key theo account, ghép transport bằng CSRF session hiện có; không cấp quyền Staff/Customer qua shell.

Customer navigation exposes product history under Mua sắm. `/customer/product-orders` stays Customer-protected and uses the account workspace, preserving checkout and notification deep links.

`/account/bookings/:bookingId` is Customer-only, uses the account workspace and keeps the service-order navigation active. It loads the owner-checked checkout read API by route ID; the legacy checkout confirmation query remains compatible.

Admin and Sale Staff share the order management route at `/admin/product-orders`.
Sale Staff uses its own menu and lands on `/sale-staff/dashboard` after sign-in.
Order Management tab links (`/admin/product-orders?tab=...`) remain valid login return paths.
`/staff/bookings/:bookingId` uses the existing Staff/Admin account workspace and opens read-only booking details.

`/staff/complaints` and `/admin/complaints` mount Complaint Management in the respective workspaces. Their session guards exclude Sale Staff. The optional `complaint` query parameter selects a case directly.

Admin and Sale Staff also share `/admin/counter-sale`, `/admin/goods-receipts` and `/admin/stock`; product/supplier management and stock adjustments remain Admin-only.

Incident report/list/detail routes compose account-scoped adapters with current CSRF. Care workflow monitoring stays in the existing Staff dispatch board; workflowId opens the task review dialog.

UC-79 registers `/sitter/day-off` as a compact account detail route, titled
“Ngày nghỉ của tôi”, reachable from the Pet Sitter account hub under work setup.
The Back link returns to the account hub. The existing role guard is unchanged.

Admin sidebar navigation (`ADMIN_NAVIGATION`) consolidates personal account/security/notification destinations into `AvatarMenu` in the workspace header and organizes the 26 operational destinations into standalone `Tổng quan` plus 7 collapsible groups (`Dịch vụ`, `Vận hành dịch vụ`, `Nhân sự & người dùng`, `Bán hàng`, `Sản phẩm & kho`, `Tài chính`, `Hệ thống`) with a dedicated `Dịch vụ` section and search keywords. Non-Admin role navigation menus keep their existing flat group structure.
