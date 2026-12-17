# Layouts

FoundationLayout.jsx owns the public foundation page landmarks and route focus. RoleDashboardLayout.jsx supplies shared dashboard chrome for Customer, Pet Sitter, Staff, Sale Staff and Admin routes.

The role layouts read the existing session context, fail closed for a missing role, and render explicit loading, pending, error, and forbidden states. They do not authenticate a user or grant API access. Admin may use the Staff UX shell where a Staff route allows Admin, matching RequireSession.

P34 owns root/router registration. Consumers should pass real navigationItems ({ key?, label, to, end? }) and a notifications route only after those destinations exist. The layout shows an honest empty state until routes are provided instead of rendering dead links. P08 owns session/logout integration; the avatar logout action stays pending until the session exposes its real logout callback.

Both layouts use the P04 brand logo, fonts, tokens, and Notice component. No shared P04 token/component files are changed here.

Operational roles now use one compact workspace shell with a mobile drawer.
Customer routes use PublicHeader/PublicFooter with grouped vertical account
navigation and an inline expandable mobile menu. Customer-only styling lives in
`customer-account-layout.css`; it does not alter operational role shells.
The common account/notifications route selects the shell for the account’s single role.

Operational navigation items carry a `group` label in the route manifest. The shell
renders visible group headings for work, personnel, finance, system and personal
destinations as appropriate to each role. Customer keeps its separate account layout.
The header omits the redundant workspace text; the sidebar retains the role label.

Customer account navigation links to product-order history. The compact order list links to its detail on the same URL with the selected order and the list page in the query.

`MobileAppShell` adds a shared header and role-aware tabs to compact browsers and the installed PWA.
Routes retain their normal session guards. The notification badge reuses
NotificationContext. Bottom spacing accounts for the system gesture area and
preserves access to sticky pet-editor actions. Compact catalog filters, the service
basket, and selected form editors use native dialogs for focus containment.
`routes/mobile-route-metadata.js` describes titles and active tabs. Back resolves from the
screen parent or a validated source URL. The UC-28 visit schedule (M12B) returns
to the same booking detail, including on a direct link. Compact screens use document scrolling with
safe-area spacing from the shell and an in-flow sticky tab bar. `AppRoutes.jsx`
continues to own permissions and URL compatibility.

Trên thanh web hẹp, nút điều hướng đứng đầu, logo ở cạnh nút và các hành động
tài khoản nằm bên phải. Workspace dùng cùng mốc chiều cao an toàn cho thanh trên,
drawer và nền phủ. Màn PWA có thanh quay lại/tiêu đề theo metadata riêng.

When `collapsibleNavigation` and `searchableNavigation` are enabled (Admin shell), `RoleDashboardLayout` renders a standalone overview destination (`Tổng quan`), accordion group sections (one expanded at a time, auto-expanding the active route's group), explicit group icons, a desktop collapse toggle to an Icon Rail (`68px`) persisted locally, and a live feature search bar (`utils/navigation-search.js`) supporting keyboard navigation and diacritic-insensitive matching.

MobileAppShell keeps schedule navigation accessible on the sitter visit (N02). Leaving the visit stops foreground walk sharing.
