# P28 pages

`OperationalDashboard` now composes Admin/Staff/Sitter overview analytics, queue
metrics and bounded visit pages with date filters. Customer retains a public
site/account composition without operational charts. Both representations use
the existing authoritative projection adapters and session ownership boundaries.
The overview visit table requests numeric `page` and uses the same shared
`Pagination` controls as Service List, including first/last, page numbers and
previous/next. Page switches scroll to the top after React updates the page,
matching Service List. Submitting new date/limit filters resets to page 1.

ProjectionPage renders bounded, private, read-only DTOs with P04 tokens and controls.
Role-specific entry pages use session authorization and reset reads on account changes.
`useApiResource` cancels obsolete reads and handles loading/pending/forbidden/error.
Success with no rows renders empty while preserving real count metrics. Page cursors
are sent back unchanged by legacy cursor-based projections; the overview table uses
numeric `page` and a server-provided `total`. Errors clear private rows; no browser persistence or fixtures
are imported into application code. API adapters use same-origin `/api/v1` cookies.

P34 must mount entry pages inside P48 RoleDashboardLayout (header, sidebar/drawer,
avatar). Route registration and navigation are intentionally a separate integration
change. Suggested paths: `/customer/dashboard`, `/sitter/dashboard`, `/staff/dashboard`,
`/admin/dashboard`, `/sitter/earnings`, `/sitter/profile`, `/customer/sitters`, `/admin/payroll`.
The sitter list does not claim availability or auto-create a booking. Payroll is Admin
only and all financial commands remain in P41. Visuals are PROVISIONAL without Figma.

UC-87: the sitter directory renders a scoped rating disclosure component. Only
rows containing the server-authorized recentRatings field can expand anonymous
stars, date and comment; the shared projection preserves search and pagination.
Expansion resets with a new snapshot or account, and no reviews are persisted.

The Customer sitter directory opts into compact service areas using the existing
StaffServiceAreas component and public service-area catalog. Current labels take
priority over the legacy label formatter; unknown codes are not shown as names.
The optional area renderer does not change other projection pages or rating data.

`SaleStaffDashboardPage` is the Sale Staff overview (UC-94). Five compact task
counts retain their existing tab links. A bounded action queue opens individual
online orders and faulty-product claims through their detail query parameters;
the target pages fetch a requested record independently of list pagination.
A second bounded table shows low-stock product availability using the backend's
current shared threshold. The dashboard reads on entry, shows actual zero counts,
and provides a retry when the read fails. It does not infer revenue or a claim
inspection deadline from the customer submission deadline.

`RoleOverviewDashboard` renders the R3 UC-81 Staff Dashboard and UC-54 Admin
Dashboard without charts: today's operational counts, Admin's monthly service
revenue and product sales (with units), direct "Xem danh sách" links per tile,
and the separate read-only "Mở hơn 3 ngày" list (GBR-26) with manual reload.
