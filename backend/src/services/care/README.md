# Care instructions and handover

UC-44: `visit-care-instructions.service.js` khoá các việc trong
`snapshots.serviceTasks` cùng `pet-condition`; tên và cờ bắt buộc lấy từ bản sao
chốt lúc đặt, kể cả việc dịch vụ không bắt buộc. Buổi cũ hoặc dịch vụ chưa có
việc giữ `service-scope` rồi `pet-condition`. Mã `service-*` hay `pet-condition`
không thuộc danh sách khoá của buổi bị từ chối với `VALIDATION_FAILED`.
Khách chỉ bổ sung việc, tổng số sau khi khôi phục việc khoá không quá 30.
Áp dụng cho buổi sau chỉ sao chép việc khách thêm; từng buổi giữ bản sao dịch
vụ riêng. Lưu hướng dẫn cập nhật checklist dẫn xuất nhưng không ghi đè
`snapshots.serviceTasks`. Với VERSIONED, `additionalCareChecklist` loại toàn
bộ việc khoá, giữ quy trình và danh sách việc khách dặn thêm tách biệt.

`assigned-care.service.js` reads immutable checkout care snapshots for the
current active assigned employee. When projecting `pets`, it enriches each
entry in memory with `breedName` resolved from `Pet` and `PetBreed` without
altering `visit.snapshots.care` or its snapshot version digest. It stores an acknowledgement bound to employee
and snapshot hash. Pet Sitters can read home access notes only when assigned to an
`ASSIGNED` or `IN_PROGRESS` visit of an active booking, after a replacement has
confirmed the handover, from one hour before the visit until check-out. The
acknowledgement is not required to read the notes; it still gates check-in.
The scheduled end alone does not revoke access.
Staff and Admins must supply a current handling context from the board or dispatch detail.
The note read and role-specific access event share a transaction. Events never include note contents.
It does not rebuild legacy visits from mutable owner profiles. Owner
declarations remain unverified medical information. This read/acknowledgement
runtime does not replace the legacy instruction-revision adapter below.

`visit-handover.service.js` owns UC-41 for the assigned replacement. It reads the
checkout care snapshot, prior visit summaries, and full earlier completed Care
Reports (UC-45 via `visit-care-report.service.js`, shared with booking details)
only while handover confirmation is still pending and before check-in; access
ends immediately once handover is confirmed, the sitter is removed, or check-in
occurs. It records handover and care acknowledgements in one versioned,
idempotent scheduling transaction.
`visit-handover-policy.service.js` owns the shared flag/reset and urgent-replacement
rules. Entry-note authorization stays in the existing private route.

This folder owns the P26 business boundaries for WBS-035 and WBS-036:

- `care-instructions.service.js` validates Customer instruction revisions, the
  server-side two-hour cutoff, versioned Sitter acknowledgements, and the
  access-note window from one hour before the visit until check-out.
- `handover.service.js` confirms a replacement assignment only after the
  replacement has acknowledged the current instruction version.

Both services require a `runForVisitActor` repository port. The adapter must
perform ownership checks, CAS, idempotency, audit/outbox writes, access
capability revocation and handover persistence in one transaction. P01 owns the
Visit/Assignment DTO and persistence schema; P34 owns route registration and
runtime composition. Until those adapters are supplied, the module is
`INTEGRATION_PENDING`; unit doubles do not prove a live API or MongoDB flow.

Private home access notes are never part of a broad booking projection. The
adapter must return them only to the assigned sitter in the server-authorized
window and after a required handover.

`visit-evidence-access.service.js` permits the owning Customer to read a private photo only when the media binding, visit evidence reference, image owner/digest/kind and booking ownership agree. It also permits the assigned replacement Pet Sitter of a later pending handover visit in the same active booking (before handover confirmation and check-in) to read customer-visible evidence of earlier completed visits. Existing image-owner access remains; unbound uploads, applicant documents and other Customers/Admin/Staff receive no new access. All lookups use existing primary IDs and bounded timeouts.

Service Workflow owns bounded Service draft/publication and immutable per-Visit tasks. `service-workflow.service.js` handles Admin publication/history; `workflow-snapshot.service.js` captures and projects immutable definitions; `visit-workflow.service.js` owns CAS task writes, named-slot binding, phase gates and reasoned Staff retry. It reuses employee commands/events and care media; only immutable version history has its own store. See [API](../../../../doc/api/service-workflows.md) and [storage plan](../../../../doc/database/service-workflow-plan.md).

Bulk care-instruction updates carry the selected visit's version and the exact
IDs/versions of the later visits shown to the customer. A changed target or
crossed two-hour cutoff requires a fresh view and confirmation before writes.
Each target keeps the locked task labels from its own visit snapshot.
Bulk UC-40 revisions apply only to later eligible visits with the same set of
pet IDs; the server rejects a mismatched target list or a foreign pet ID.
Medication notes remain informational (LI-03); explicit administration task
wording is rejected by the input validator. Free-text validation is not clinical
or semantic verification of every possible instruction.

For a visit with a published workflow, the execution checklist contains only
customer-added tasks. Checkout verifies their required items along with the
published workflow gates. A replacement sitter sees the additional tasks before
the handover acknowledgement applies to the current instruction version.

`assigned-care.service.js` records successful opens of nonempty home access notes
as `VisitAccessNotesViewed` in existing scheduling events with `actorRole`
(`PET_SITTER`, while schema enum reserves `STAFF` and `ADMIN`), rejecting reads
before the one-hour window, before confirmed handover, or once `checkOutAt` is
recorded. `access-note-audit.service.js` lists the newest-first event metadata
for Admin with `search` (booking code, customer name, or accessor name),
inclusive Vietnam-date `from`/`to`, `role` (`PET_SITTER` including legacy rows
without `actorRole`, or `STAFF`), `visitId`, `cursor`, and `kind`. No note text
is written to the event or returned by the audit reader, and no update/delete
endpoints are exposed.

Audit display resolves the actor name, customer name, and current visit/booking
context by ID. When `search` is supplied, `access-note-audit.service.js` joins
`visits`, `bookings`, and `users` inside MongoDB aggregation before applying
`$limit: limit + 1` so cursor pagination never truncates candidates. Explicit
`bookingCode`/`code` values are preserved, and bookings without one format as
`#<last8Upper>` consistently with customer/staff booking views. The event
remains the source of who opened, with what role, and when.
