# Employment contracts and payroll

`contract-directory.service.js` provides the private Admin UC-21 list. Each result
uses one server time for status, counts and the 20-row page. Full verified phone
numbers use the contact lookup key. The response contains the contract summary
and excludes contact details. Contract replacement records `endsOn` as the last
Vietnam calendar day and `endsAt` as the exclusive boundary in the same payroll
transaction as the new version. The directory, sitter detail and sitter payroll
also derive the display day from the next signed version when it shortens a
legacy contract. Earlier stored end dates are preserved. This read needs no
history migration.

UC-75 own payroll returns the Vietnam request month and bounded owned original
statement references/periods for the adjustment page. The lookup uses existing
statement IDs, an employee ownership predicate and an allowlisted projection.
No stored amount, index, policy, cursor scope or mutation changes.

`commission-source.service.js` excludes unresolved case/refund booking credits
from commission, carries unclaimed released credits to a later period and checks
statement sources again at approval/payment. Complaint and completion writers
touch the same employee guard as payroll decisions. Base/allowance and immutable
paid statements are preserved. `VOID_UNPAID` requires Admin reason and an explicit
no-payment attestation before releasing claims from an approved unpaid statement.
See the [storage profile and hold plan](../../../../doc/database/employee-storage-profile-2026-11-08.md).

`employment-document.service.js` owns encrypted immutable application contracts,
Admin issue/sign attestations and transactional activation into EmploymentContract.
It receives the existing contact crypto port; no new secret/environment variable.
New contract saves accept only `Nam`, `Nữ`, or `Khác` for gender (Unicode NFC,
case and surrounding spaces normalized). Invalid values return HTTP 422,
`VALIDATION_FAILED`, `error.fields.gender: INVALID_GENDER` in the HTTP envelope. Legacy unsigned
documents with an invalid gender must be corrected in a new revision before
issue/sign; encrypted historical terms and hashes are never rewritten.
Signed/activated historical documents remain readable and printable unchanged.
`payroll-draft.service.js` derives contractual calendars, fixed salary/allowance and
verified service-credit previews, retaining explicit attendance/statutory evidence.
Its employee directory selects latest version through the existing employee/version
index, retaining the 200-employee guard before role filtering. No new index or
effective-date interpretation is introduced by this traversal optimization.
`payroll.service.js` rechecks the source hash inside preparation and retains
approval/payment/adjustment state machines. Care hours are not attendance.

See [legal scope and acceptance](../../../../doc/testing/employment-contract-payroll-2026-11-05.md).

Minimum-hours v2 documents have no fixed weekdays. Full-month automatic salary uses the agreed monthly base/allowance regardless of availability; partial months or unpaid exceptions require verified advanced attendance. The 52/12 normalized ratio cancels for full-month pay and never prices unpaid time. Legacy signed fixed calendars remain readable and unchanged.

UC-76 month-closing automatic drafts expose a review state. When completed work
exists, Admin supplies the approved KPI target and explicit serious-violation
assessment. When outstanding paid advances are due, Admin confirms the verified
agreements before the outstanding amounts enter the draft. Legacy evidence or
installment exceptions use the existing advanced assessment path. The original
calculator, employee guard, source claims, unique transfer claims and command
replay remain authoritative. Both preflight and transaction re-preview reject
an incomplete review or changed source hash. No bank/provider is invoked.
`payroll-advance-balances.js` derives balances from paid advances and allocation
snapshots on non-voided statements (including reservations), with bounded reads
and explicit failure on inconsistent legacy allocations. No new balance field,
collection or index is stored.

Admin payroll list filters (employee ID, month, status) are applied before signed
cursor pagination. Default query scope remains unchanged; adjustments use their
request month, advances the request month, statements the payroll month.

`employment-prefill.service.js` supplies allowlisted applicant particulars and the current Admin profile/verified contacts for editable draft hints. Company legal identity/authority is never inferred from an Admin name. Hints are available only through the private Admin contract read; a saved draft always wins and immutable signed terms are unchanged. Missing historical originals stay missing with an explicit warning.
For new applications, the encrypted applicant snapshot also supplies gender, residence, identity issue date and issuer alongside date of birth and identity number. Older applications without these values show a warning and require Admin to check the paper document and fill the missing contract fields.

Admin `overview` aggregates persisted statement states and pending advance counts. Awaiting-payment VND includes only APPROVED statements; PAID and PREPARED amounts are excluded. Unsafe integer reports fail closed. Admin history joins bounded display names without changing immutable statement names or the owner projection.

The private document read also returns the latest non-superseded operational contract effective date for its employee/document pair. Date corrections are shown separately; encrypted signed terms, their hash and the printable original remain unchanged.

`employee-code.service.js` centralizes `employeeCode` formatting (`NV-<YYYY>-<6 digits>`), atomic sequence allocation via `EmploymentDocumentCounter` (`_id: 'employment'`), per-sitter code resolution (reusing prior contract or latest `EmploymentDocument` codes so a pet sitter keeps one code across renewals), and active-contract code lookup for Admin/Staff operational views. `employee-code-backfill.service.js` backs `scripts/database/backfill-employee-codes.js` with dry-run inspection and idempotent transactional backfill for legacy contracts missing `employeeCode`.
