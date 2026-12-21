# Sitter pages

`HandoverConfirmationPage.jsx` is the UC-41 route for the assigned replacement.
The visit and assignment views link to it while handover is pending.

`VisitAccessNote.jsx` shows the home access notes (Ghi chú vào nhà) right below
the address in the `SitterVisitPage.jsx` header, separate from the care
instructions in `AssignedCare.jsx`. Only the open or retry action calls the
access-notes API; the result stays in memory and is dropped when the visit, the
care version, the handover state or the access window changes. The notes open
from one hour before the visit until check-out, after the handover when one is
required; acknowledging the care profile gates check-in only, not the notes.

The mounted employee invitation screen composes `AssignedCare.jsx` for active
assignments. Private care lives only in memory and is discarded on close/reload;
entry notes require server authorization and close at check-out. Legacy P24/P26
modules described below still require their separate revision/handover wiring.

`VisitExecution.jsx` composes the assigned-sitter execution read, private JPG/PNG
uploads, versioned check-in, checklist and check-out commands. Upload acknowledgement
and command keys are retained across uncertain retries. Skipped work requires a reason;
completion still requires the backend's time, evidence, checklist and booking gates.
The UI does not declare payroll, payment or model-training eligibility.

The desktop and mobile dashboards link to earnings and the pay statement
section of the shared payroll workspace.
UC-75 uses a compact statement list with one expanded statement and at most one
print portal. Only saved amounts are shown; missing legacy fields remain unknown,
and unpaid or voided statements are not labelled as received salary. Advance
field hints use the server's Vietnam request month and preserve server authority
over cap, consent, quota, role and state. The three tabs and owner-only history
remain available even when a verified contract ends.

This folder owns Sitter-facing availability settings and related page modules. `SitterAvailabilityPage` edits recurring local working-hour intervals and renders safe request states. Work-area and day-off modules are separate components so each P18 work item can be reviewed independently.

P18 components use the P04 controls and accept API ports as props. They do not register routes, decide permissions, own shared DTO/schema, or provide persistence. P34 owns route/API adapter wiring; P01 owns the Availability schema and DTO. Until those integrations are available, fixture-driven component tests do not establish a live Sitter flow.

- P24 adds `SitterAssignmentsPage.jsx` and `SitterVisitDetailsPage.jsx` with bounded offer/visit projections, deadline decisions, private-note window messaging, and operational withdrawal feedback. Their API adapter is `src/services/sitter-operations-api.js`.
- The pages intentionally accept an injected adapter and do not register routes here. P34 must connect the adapter to the authenticated runtime and add `/sitter/assignments` and `/sitter/visits/:visitId` routes.
- Offers omit private contact data. The assigned summary displays the service address and, from check-in opening until the scheduled end or earlier checkout, a call button for the active booking address. It never substitutes a profile phone. Access notes are fetched only through the explicit window-authorized endpoint. `INTEGRATION_PENDING`: route registration, Mongo repository, scheduler/provider wiring and handover command remain external dependencies.

`SitterVisitCarePage` is the P26 / WBS-036 handover-facing screen. It requires
the Sitter to acknowledge the current care-instruction version and asks the
server for access notes only in the allowed window. Replacement handover is a
server command; the page never grants access from a local flag. Route and live
Visit/Assignment wiring remain `INTEGRATION_PENDING` under P34/P01.

GBR-48 / UC-87 allows Customers to rate Pet Sitters from Booking Details only.
The Sitter workspace does not provide a Customer rating page or rating adapter.

The Pet Sitter workspace does not link to complaint content. Complaint access
belongs to the Customer who submitted it and Staff/Admin handling the case.

`EmployeeInvitationsPage.jsx` opens `VisitWithdrawalDialog.jsx` from Ca đã nhận. The server supplies the urgency and version. All requests await Staff/Admin review while the visit remains assigned. The dialog keeps the same key when retrying an uncertain submission.

`SitterDayOriginForm` lets an approved employee select a map pin and same-day outward/return availability for automatic dispatch. Shared transport stays in employee-scheduling-api; unknown outcomes retain the original operation payload/key.

`SitterWorkAreasPanel` preserves historical registrations beyond the old 20-code reader limit; active wards and retained closed choices use province/search filters and bounded pages. Only database-enabled areas can be newly registered.

The invitation workspace uses compact tables for pending offers, assignments and lazy-loaded invitation history. Only assignment details mount private care, evidence previews and execution controls. A server-synchronized clock disables early/expired evidence submission before upload. The shared photo preview supports selected files, authenticated bound images, zoom-dialog viewing, cancellation and blob cleanup.

`VisitWorkflowExecution.jsx` renders immutable server tasks with a desktop side-by-side step list (`260–300 px`) and a mobile step-picker drawer, multi-pet/`Cả buổi` filters, persistent per-task unsaved drafts across step/stage switches, task-type-driven inputs, per-Pet slot counts, private photo capture/preview/retry, safety-critical banners, and explicit blocked escalation. `VisitExecution.jsx` organizes the visit into three accessible stages (`CHECK_IN`, `EXECUTION`, `CHECK_OUT`) with keyboard arrow-key tab navigation, explicit missing-condition checklists, early-handover jump links, and check-in/check-out evidence isolation while keeping legacy checklists compatible. `SitterVisitPage.jsx` displays the Vietnam time range, customer display name and service area label (when active), pet summary with breed and `careProfile` allergy/health/handling alerts, persistent header address and directions across `ASSIGNED` and `IN_PROGRESS`, explicit disabled Check-in reasons (`aria-describedby`) or live next-step guidance, shared `Notice`/`Button` error retries, and the R3-aligned `"Rút khỏi buổi"` (disabled with guidance once the visit start time is reached) / disabled `"Đã gửi yêu cầu"` footer state.

## Web and PWA workspace

SitterSchedulePage and MobileSitterHome share SitterVisitCard for service,
Vietnam local time, pet names and status, using the authenticated dashboard
projection. The schedule route preserves its day and cursor when returning from a visit.
Mobile Account exposes private profile, public profile moderation and work setup
as separate groups. SitterAvailabilityPage uses the existing bounded 31-day response.
Schedule, origin and area writes keep their API contracts. Invitations retain the existing table and command handlers with a
stacked layout on small screens.

The availability screen displays server-reported intervals on a week timeline
and shows the status for the selected date. The recurring editor adds a draft
interval when a time cell is selected. Selecting a draft block opens its time
inputs, and copying to empty weekdays stages intervals without replacing
already configured days. The existing save command validates the draft.

`SitterShopShiftBanner.jsx` displays the signed-in Pet Sitter's shop shifts and assigned grooming pet counts on desktop (`SitterDashboardPage.jsx`) and mobile (`MobileSitterHome.jsx`) dashboards with a direct link to `/sitter/grooming-work`. `SitterGroomingWorkPage.jsx` implements R3 22.3.1 (UC-91) Grooming Work using `services/grooming-sitter-api.js`: shop shift summary, assigned pet cards, Start (`Bắt đầu`), Ready (`Xong, sẵn sàng`), Safety Stop (`Dừng vì nguy hiểm` with required reason saved to Pet Profile), and Pet Profile grooming notes (`Lưu ghi chú`).

`SitterSchedule.jsx` shows waiting offers from My Assignments and the signed-in sitter's Vietnam-day schedule on desktop and mobile. Links open the specific invitation or visit. Selection and ordering live in `utils/sitter-dashboard.js`.

VisitExecution exposes DogWalkPanel for eligible in-progress walks. The sitter must explicitly start GPS sharing.

Mobile invitations separate pending offers from accepted visits and collapse assignment filters.
