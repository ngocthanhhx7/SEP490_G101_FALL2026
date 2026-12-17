# Common components

This folder contains reusable application components that are not part of the P04 design-system controls.

`AddressSearch.jsx` renders configured Google/Vietmap address search and selection with stale-response
protection. It calls the supplied API adapter, does not save/confirm addresses and leaves the
existing manual coordinate form available when the provider is disabled. External Google
navigation links are constructed by `utils/maps.js`, never from provider-controlled URLs.

`VisitTravel.jsx` renders scoped foreground location sharing and manual travel/arrival status.
GPS starts on explicit employee action and stops on panel cleanup. Customer and employee
pages share the component and `services/visit-travel-api.js`. Travel cannot complete care/payment.
DogWalkPanel owns foreground GPS and automatic refresh during a walk. VietmapView uses
walk-marker.js for reduced-motion-aware transitions and an ephemeral trail of sampled points.

## AvatarMenu

AvatarMenu.jsx renders the authenticated user's account trigger and role-aware account options. It derives initials from the real session display name and does not invent an avatar image or identity.

The menu opens on mouse/pen hover and keyboard focus. Its click trigger pins or unpins the menu; touch uses the same click toggle. Leaving the trigger and panel closes an unpinned menu. Escape, outside pointer input, and route changes close it; Escape returns focus to the trigger. The trigger and panel share a pointer boundary, including a transparent bridge so the panel has no hover gap.

The consumer passes the user, the current shell role, and the session's onLogout callback. Until P08 supplies that callback, logout remains visibly disabled and marked pending. A notifications destination is optional; no fake notification count or route is supplied. The menu links to `/account`, `/account/settings` (`Liên hệ & bảo mật`), and `/account/notifications` as applicable and deliberately has no change-password action.

This component is presentation and navigation only. Server-side authorization remains authoritative.

`WorkspaceAnalytics` presents role-scoped server metrics, 7/30/90-day Chart.js
plots and an accessible daily data table. `RowActionMenu` renders a portal menu
with keyboard focus and viewport positioning. `NotificationBell` reads durable
unread counts and refreshes after read receipts and document visibility changes.

`NotificationBell` now renders an accessible hover/click/keyboard preview through
a viewport-positioned portal. `NotificationToast` announces newly discovered unread
records at the top right. Both consume `NotificationContext` under the App session;
it polls the existing owner-scoped API every 30 seconds while visible, listens for
read-receipt events, aborts obsolete requests and resets private state on account or
role changes. Initial history does not produce toasts; unread dots use server counts.
Receipt retries retain the same idempotency key and use the current session CSRF.
The account trigger keeps its hover/click behavior without the decorative chevron.

`PrintDocument` renders selected private print content in a body-level portal.
Print media hides app chrome/layout entirely; normal screens hide the portal. It
never changes the document signature or payment state.

`OperationsWorkspace.jsx` supplies accessible, horizontally scrollable tables, status badges and source-labelled summary cards for dispatch, public profile review, payroll and settlement workspaces. It contains presentation only; missing reports show an em dash. Shared styles live in `styles/operations-workspace.css`.


Customer AvatarMenu distinguishes Đơn chăm sóc from Đơn mua sản phẩm and links the existing protected product-order history route.

`ProfileAvatar` reads protected JPEG content through avatar-api, revokes private blob URLs on cleanup/identity change and ignores stale responses. `AvatarEditor` uses the active SessionContext CSRF provider, local normalized preview and explicit save/remove confirmation. Unknown writes retain the original payload/key; resource-scoped change events refresh the affected photo.

`BookingDetailsContent.jsx` renders the shared read-only terms, visits, status and saved pricing for Customer and Staff/Admin.

`QuotePriceSummary.jsx` renders visit counts, per-visit prices, discounts and the final amount from the same server quote in both booking confirmation forms.
The optional detailed presentation keeps the base amount, aggregate surcharges, discount rates and final amount visible. The aggregate surcharge row uses native details with Xem chi tiết/Thu gọn text, no decorative arrows, and visible keyboard focus. Missing line details never produce invented charges; the authoritative server total remains unchanged.

`VisitEvidencePreview` renders local or authenticated private image blobs with a dialog, abort and URL cleanup. `BookingVisitReport` shows the owning customer the saved care checklist, optional customer note, real check-in/out times and evidence per visit. The customer page supplies its read port. These components do not create public media URLs or infer completion/payment.

`CareProgressSteps` renders provided service/visit stages without inventing timestamps or financial state. Booking and sitter pages supply the current stage from saved operational state.

CareWorkflowReport renders authorized server projections and private evidence. VisitWorkflowReview composes Staff blocked-task retry and incident links inside the existing Visit Board.

`StaffServiceAreas.jsx` renders a compact service-areas cell for Admin/Staff tables: displays at most 2 areas in existing order followed by a `+n khu vực` control. Hovering or focusing on desktop opens a viewport-positioned tooltip with the full list; clicking toggles inline expansion in place (with `Thu gọn`), keeping narrow mobile viewports (390 px) readable without changing server data.
