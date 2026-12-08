# Sitter Management

Staff and Admin use `/admin/sitters` or `/staff/sitters`, with details at
`/:userId`. Customer `/sitters` retains the approved public profile projection.

## Read API

All endpoints require an active authenticated Staff/Admin session and return
`Cache-Control: private, no-store` and `Vary: Cookie`.

| Endpoint | Projection |
| --- | --- |
| `GET /api/v1/sitter-management` | Cursor page, filtered total, area labels |
| `GET /api/v1/sitter-management/reports` | Current population counts, area distribution, period visit states |
| `GET /api/v1/sitter-management/shift-schedule` | Read-only Mon–Sun weekly working hours and approved days off for active sitters (UC-80) |
| `GET /api/v1/sitter-management/:userId` | Operational profile, application summary, capabilities, current contracts, schedule and permitted audit |
| `GET /api/v1/sitter-management/:userId/activity` | Cursor page of assigned visits in the period; no customer address/contact/care notes |

List filters: `search` (literal name or active contract `employeeCode`),
`area` (operational code), `employmentType` (FULL_TIME/PART_TIME/MISSING),
`profileState` (APPROVED/SUBMITTED/REJECTED/MISSING), `source` (ALL/REAL/DEMO).
`GET /api/v1/sitter-management` lists only active pet sitters (`state: ACTIVE` and `status: ACTIVE`, R3 UC-74); passing `status` other than `ACTIVE` returns `422 VALIDATION_FAILED`.
`GET /api/v1/sitter-management/reports` retains optional `status` (`ACTIVE`/`SUSPENDED`/`MISSING`) for summary reporting.
Rows in Admin list, Staff list and sitter detail include `code`: the active contract's `employeeCode` or `null` when missing (never an account ID suffix).
Reports and activity accept `days=7|30|90`, default30, using Vietnam calendar days
through the current day. List/activity accept `limit=1..50`, default20, and signed
`cursor`. Cursors bind actor, filters and target; changing filters resets pagination.
Invalid filters return422; inaccessible/non-sitter targets return404 after the role gate.

Counts cover all matching users with PET_SITTER role, including unpublished profiles
and missing configuration. Legacy synthetic sentinels are excluded; `fixtureKey`
identifies sample records. Real and Demo totals are always separate. Active means
active account and operational status, not proof of availability for a particular job.
Current contracts follow scheduling's latest effective date/version selection.
That selected revision must be signed and unexpired; expired or unsigned newer
revisions cannot silently fall back to an older contract.
Reports count visits by scheduled start in the period and exclude SUPERSEDED; an
unassigned system visit is not attributed to a sitter. No revenue or quality score
is derived from these counts. Missing visit storage is reported as unavailable.

Details expose only operational data. No contact ciphertext, identity keys,
document/storage references, salary amounts, private travel origins or customer
care data are serialized. Only Admin receives the application link/status permission
and the last20 application/status audit events. Published CUSTOMER_TO_SITTER ratings
alone produce the optional rating count/average; comments are never exposed here.
All reads use bounded snapshot queries. Existing collection names are preserved.

## Staff directory (UC-74)

`GET /api/v1/sitter-management?view=staffList` requires Staff or Admin. Both
the default directory and `view=staffList` restrict results to active accounts
with an active sitter status. The Staff page sends `status=ACTIVE`, `limit=20`
and the chosen `sort`. Calls without `view`, including the Admin list, retain
the Admin list DTO while listing active pet sitters only.

- `sort=rating|lateCheckIns|withdrawals`, default `rating`. Values sort
  descending, unknown values last, followed by name and ID for ties.
  Sorting by `withdrawals` returns `422 VALIDATION_FAILED` when the
  `employeescheduleevents` collection is absent.
- `search` matches a literal substring of the name, active contract's
  `employeeCode` or verified phone. Vietnamese local and international mobile
  formats are equivalent. Account ID suffixes are not matched. Phones and their
  ciphertext stay on the server.
- `employmentType`, `area`, `profileState`, `source`, `limit` and `cursor`
  retain their existing validation. The signed Staff cursor is bound to actor,
  filters, sort and the as-of time used for the 30-day window.
- `tabCounts` contains `all`, `partTime` and `fullTime` for the active population,
  before search or other filters. An active sitter without a current contract
  contributes to `all` only. `total` reflects the filtered result.
- Rows include the current contract's `employeeCode` as `code`, or `null` when
  the active contract has no `employeeCode` or no active contract exists (the
  UI shows `Chưa có mã` instead of an account ID suffix). `workingWindows` shows the
  effective self-registered weekly revision for both contract types. A missing
  `workLocation` means home care, and `SHOP` means work at the shop. `rating`
  is the mean of published customer
  ratings. `lateCheckIns` counts actual check-ins more than five minutes after
  the scheduled start, from `asOf - 30 days` through `asOf`.
- `withdrawals` counts distinct visits per sitter with a `VisitWithdrawn` or
  `VisitWithdrawalRequested` scheduling event from `asOf - 30 days` through
  `asOf`, inclusive, based on the event's `at`. With the collection present,
  `withdrawalsAvailable` is true and sitters without matching events have a
  count of zero. An absent collection returns `withdrawalsAvailable: false`
  and `withdrawals: null`.
- `approvedLeave: null` and `shift: null` are retained for older clients. The
  separate reports endpoint retains its own period.

## Commands And Navigation

Admin verifies work capability with `PUT /api/v1/sitter-management/:userId/capability`.
The command requires a live Admin session, CSRF, an idempotency key and the expected
capability version. Staff can read the verified capability and receive 403 on the
command. The detail response includes catalog labels for saved trait codes.
Entries marked `selectable: false` supply a label for display only.

Admin suspension/reinstatement reuses
`POST /api/v1/applications/:applicationId/sitter-status`: CSRF, reason,
expected status version, stable idempotency key and transactional audit remain
mandatory. An uncertain response freezes the payload for an identical retry.
Application documents stay behind the existing Admin application view and media gates.

Pending public profile review supports `?userId=` on its existing Staff queue,
with target-bound cursor context. Review still rejects self-review and stale versions.
Dispatch links retain the selected sitter in `?sitterId=` and send it as the existing
invitation command's optional `sitterId`. The backend rechecks eligibility and
occupancy, approved care plan, verified payment and directed-customer restriction;
neither the directory nor an AI score reserves or assigns a slot.

AI threshold60 remains unchanged. No verified outcome, rating, employment claim,
payment or assignment is fabricated by this module.

### Staff directory query bounds

Global metric ordering scans the snapshot through a Mongo cursor in batches of 100 and retains only the best `limit + 1` candidates after each batch. Contact and metric reads remain scoped to each batch. Exact filtered totals/tab counts and signed metric cursor semantics are preserved; the implementation does not enrich only the first page and misrepresent the global order. Queries have a 5-second server deadline; a scan exceeding the 8-second processing budget fails explicitly (`503 SITTER_LIST_TIMEOUT`) instead of returning a partial leaderboard. No new store, index, plaintext phone tokens or materialized metrics cache is introduced.


## Hồ sơ Sitter tự quản lý (UC-73)

Sitter đang hoạt động có thể cập nhật phần giới thiệu và kinh nghiệm từ trang
hồ sơ của mình. Khi lưu thành công, nội dung mới được công bố cho khách ngay
theo quyết định ngày 28/11/2026. Cập nhật lưu lịch sử và không gắn người duyệt
Staff/Admin. Luồng nộp và duyệt hồ sơ công khai cũ vẫn phục vụ các hồ sơ đã
được đưa vào luồng đó. Gửi lại cùng khóa và nội dung trả biên nhận ban đầu
khi Sitter vẫn đủ quyền.

## Shift Schedule (UC-80)

`GET /api/v1/sitter-management/shift-schedule` requires Staff or Admin and is
read-only. Optional query parameters: `workLocation` (`HOME` or `SHOP`) and
`weekStart` (`YYYY-MM-DD`, defaults to the current week's Monday in
`Asia/Ho_Chi_Minh`). Returns `asOf`, `weekStart`, `weekEnd`, `workLocation`,
`days` (7 entries from Monday to Sunday), and `items` (active sitters with
`id`, `code`, `displayName`, `employmentType`, `workingWindows` resolved per
calendar day from the latest availability revision with `effectiveFrom <= day`
in `Asia/Ho_Chi_Minh` at `00:00 +07:00` and normalized with explicit
`HOME`/`SHOP` `workLocation`, and `approvedDaysOff` within that week).
