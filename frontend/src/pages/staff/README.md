# Staff Workspace

The visit board paginates Needs action and All through `useVisitBoardPages`;
filter changes abort stale continuation requests. Selected dispatch visits are
loaded by ID, including rows outside the legacy queue page. Late withdrawal
review is available from the board, legacy request list and notification link;
the dialog freezes uncertain commands and reuses their original key on retry.

`ComplaintManagementPage` (WBS-050) presents the UC-53 list and selected case for
Staff and Admin. `ComplaintManagementForms.jsx` submits resolution or final
decision commands with expected versions. Evidence uses the scoped private
image endpoint. The Admin form is available for escalated cases.

`SitterManagementPage.jsx` presents the UC-74 Staff directory and the existing
Admin operational list. The Staff withdrawal column counts distinct visits
withdrawn or requested for withdrawal in the last 30 days. The API enables
withdrawal sorting when the scheduling event collection is available. The
report period is controlled separately. `SitterManagementDetailPage.jsx` presents application
summary, public profile, capabilities, current contract terms, registered schedule,
paged work history and Admin management history. Shared transport and DTO validation
live in `services/sitter-management-api.js`; pure labels live in
`utils/sitter-management-format.js`.

Admin-only application documents and personal information remain in the existing
application review page. Status commands reuse its versioned audited backend API.
`EmployeeDispatchPage.jsx` hosts the Staff/Admin Visit Board (`VisitBoard.jsx`), Vietnam-day metrics and `Buổi hôm nay` tab, the `DispatchDetailWorkspace` dialog and `StaffTravelMonitor` (shown only when at least one visit is currently traveling).

`EmployeeDispatchPage.jsx` can receive a selected sitter from the route composition;
invitation creation still rechecks authoritative eligibility, payment and the
Customer's directed choice. No page assigns work by itself.

After a confirmed direct assignment, the dispatch dialog closes without reloading
the now-assigned visit's dispatch endpoint; the page keeps the success notice.
Opening a dispatch dialog clears feedback and proposal presentation from the
previous opening. Pending commands retain their operation key and must be
reconciled before another visit can be opened.
If a native dialog close returns Staff to the board while a command is still
pending, trying to open another visit shows an alert beside the retry action.
The alert disappears after reconciliation; retry uses the original operation key.

`DispatchRecoveryPanel` owns alternative-time candidate previews and customer
proposal presentation after escalation. `DispatchDiagnostics` shows aggregate
eligibility failures. Transport remains in `services/employee-scheduling-api.js`;
labels are pure helpers in `utils/dispatch-format.js`. Unknown proposal responses
freeze inputs and reuse the original payload/key. No expired shift is retried.

Dispatch now separates a bounded intervention table, the Vietnam-day visit table and paged travel monitoring. Detail dialogs preserve eligibility and customer-consent recovery. Public profile moderation uses server state filters/cursors, current-profile counts and a focused review dialog; it never exposes applicant documents. Unknown decisions retain the original payload/key and freeze edits.

`DispatchSitterPicker` checks current-time manual/replacement candidates, integrates the explainable candidate table (`DispatchCandidateTable`), factor breakdown side panel/sheet (`DispatchScoreDetailPanel` with a `"Chọn người này"` action and collapsible technical calculation details), and explicit direct-assignment confirmation (`DispatchDirectAssignConfirm`). Selecting a sitter immediately updates the inspected score detail panel; when `0` sitters are eligible, the picker hides the filter bar and detail panel, summarizes rejection reasons, displays `DispatchBlockedList`, and reuses `canProposeDispatchRecovery` (matching `DispatchHistoryTab`) to present the `"Đề xuất lịch hoặc người thay thế"` recovery entry point. When eligible sitters exist, `DispatchBlockedList` starts collapsed, and narrow/stacked viewports collapse filters under `"Lọc & sắp xếp"` and keep card actions labeled `"Xem chi tiết"`. `DispatchDetailWorkspace` hosts the wide 3-tab dialog (`Chọn người chăm sóc`, `Phân tích điều phối` via `DispatchAnalysisTab`, `Lịch sử điều phối` via `DispatchHistoryTab`) so automatic vs manual checks and historical vs live scores remain clearly separated. `SitterCapabilityForm` records verified skills for Admin from the capability tab with a reason and stable operation key. Staff can read the saved skills. Both views display the labels from the reference catalog. Neither component creates assignments or outcomes.

Dispatch details render inside `dispatch-detail/` with dedicated responsive styles in `dispatch-detail.css` (desktop split view, mobile compact cards, zero select/accordion chevrons). `DispatchCandidateList.jsx` remains shared for `StaffReassignPage.jsx`. No eligibility or invitation contract changes are made by presentation.

`StaffBookingsPage.jsx` renders the unified `Tất cả lịch đặt` table at `/staff/bookings` using `services/staff-bookings-api.js` (`GET /api/v1/staff/bookings`), combining `VISIT_BASED` bookings and `GROOMING` appointments with customer/phone/code search, Vietnam-timezone dates, status/workflow/location/channel/payment filters, sorting (`Giờ hẹn` / `Ngày tạo đơn`), cursor pagination, `Phiếu thu` modal actions (`PaymentReceiptModal`), and navigation state into `StaffBookingDetailPage.jsx` or `/staff/grooming?code=...`.
`StaffBookingDetailPage.jsx` reads internal return navigation (`location.state.from` / `fromLabel`, defaulting to Điều phối ca) and passes the booking into `BookingDetailsContent` (visible copyable reference code, `<PriceBreakdown />`, allocated payment history, `Xem & In phiếu thu`, separated `Địa điểm` / `Báo cáo` columns, `Người chăm sóc đã nhận ca` status, and multi-visit progress switcher with verified timestamps).

`visit-board/` holds the Staff visit board used by `EmployeeDispatchPage.jsx`: `VisitBoard.jsx` owns the three tabs (Cần xử lý, Buổi hôm nay, Tất cả buổi), the search box and the area and reason filters; `NeedsActionTable.jsx` and `AllVisitsTable.jsx` render the two lists from `GET /employee-scheduling/visit-board`; `ContactCell.jsx` asks for a phone number only when Staff press Gọi. Pending booking change requests (`BOOKING_CHANGE_PENDING`) and withdrawal requests (`WITHDRAWAL_UNDER_12H`) appear directly as rows in `NeedsActionTable.jsx`, opening `StaffBookingChangeDialog.jsx` ("Xem yêu cầu") and `WithdrawalReviewDialog.jsx` ("Xử lý yêu cầu rút"). Closing a visit reuses `CloseVisitDialog.jsx`. `AllVisitsTable.jsx` shows pending invitation counts (`Đang chờ phản hồi (N lời mời)`) and a `Xem điều phối` button on `SCHEDULED` rows to open `DispatchDetailWorkspace`. A failing board API shows an alert in the Cần xử lý area. Transport is in `services/needs-action-api.js` and labels are pure helpers in `utils/visit-board-format.js`.

`VisitBoardCells.jsx` renders the recorded service, Vietnam time, pet names and location across the board tabs. The booking reference belongs under the customer. `visit-board.css` shows rows as cards when the table panel is narrow.

On a paid counter booking or grooming appointment, the wrong-profile panel confirms the basket and reason, displays the recorded refunds, and lets Staff propose and Admin decide refunds for portions already started.

`StaffGroomingResolutionPage.jsx`, `StaffGroomingDetailPanel.jsx`, `StaffGroomingCheckInForm.jsx` and `StaffGroomingHandBackPanel.jsx` implement `Lịch tại cửa hàng` at `/staff/grooming`: 4 KPI cards, workflow/stage/search filters, `Danh sách` / `Lịch ngày` resource view (merging grooming and facility `VISIT_BASED` bookings via `facilitySchedule`), dynamic tab labeling (`Còn tiền chưa thu` / `Chờ thu tiền`), surcharge reason + consent method + price preview at check-in, role-accurate `COUNTER_CHECKOUT_CANCEL_REQUIRED` guidance, and `PaymentReceiptModal` (`80 mm` / `A4`).

`ShiftSchedulePage.jsx` implements the read-only Shift Schedule (UC-80, R3 9.1.4) for Staff and Admin at `/staff/shift-schedule`: place filter (`Tại nhà`/`Cửa hàng`), location color legend, Monday–Sunday weekly working hours grid for active pet sitters with `Nghỉ` and approved day-off markers, and links to each sitter's profile (UC-72).

`visit-board/AccessNoteButton.jsx` opens a private note on demand from a scoped board row or dispatch detail. The Assign summary uses the existing handover flag without changing assignment commands.
