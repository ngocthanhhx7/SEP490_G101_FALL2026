# Payroll components

EmploymentContractEditor prepares an application-scoped encrypted contract through
services/employment-document-api.js. EmploymentContractPrint owns the printable
Vietnamese template; PrintDocument renders only the selected document at print.
AutomaticPayrollForm previews source-derived salary, requiring explicit evidence
for attendance and statutory exceptions. PayrollDetails presents printable
statements; printing never changes payment or signature state. Unknown writes
retain original body/key; no private terms are persisted in browser storage.
The automatic preview and saved statement share the R3 breakdown row order and
display the amounts returned by payroll.
SitterPayStatement is the employee-only UC-75 disclosure and print component.
It uses the same row order, marks missing amounts explicitly, and distinguishes
unpaid/paid/voided totals. The parent workspace owns the single print selection;
Admin's existing PayrollStatement and command forms retain their behavior.

Template v2 shows only the approved minimum 40/20 weekly hours and self-registration terms; no weekday/daily-hour inputs. Rendering preserves historical v1 document wording. Minimum-only automatic salary supports full months without invented calendars; exceptions need verified advanced reconciliation.

The contract editor prefers saved terms, then private profile prefill, then safe generic defaults. Admin can edit suggestions; resource refresh does not overwrite mounted uncontrolled inputs. Prefill hints never sign/issue/save by themselves and are not stored in browser storage.
Applicant document particulars entered during registration prefill the corresponding contract fields. Admin still checks the source document before issuing a printable contract; saved and signed revisions keep their own immutable terms.

`EmployeeContractForm` starts from the applicant's work preference in sitter
details and after employee lookup in Payroll Admin. The Admin can select the
type of the signed contract before saving.

Field validation reports safe field names/reasons only (no entered values). The
editor retains inputs, links errors to their controls and allows a watermarked
DRAFT print for checking; printing never issues, signs or activates a contract.

After a command result, focus moves to the field-error summary or status notice,
so feedback is visible even when submit sits below a long form. Error links focus
their corresponding input without changing the route hash or dropping entries.

Gender is a required selection (`Nam`, `Nữ`, `Khác`) with no default inference.
For an INTERVIEW application with missing gender or residence, Admin can enter only
the missing contract values after checking the source document; populated values
remain read-only. The backend validates the saved terms before a draft is created.
Legacy invalid unsigned terms show a warning and require a new revision before
issue, print or sign. Signed historical content remains unchanged. The API also
validates gender independently of the browser and returns a localized field error.
UC-76 automatic source drafts expose the server review state, KPI assessment and
paid advance balance rows, then re-preview after Admin confirms the evidence.
`AdminPayStatement` displays the immutable statement and prints only the selected
record. Unknown amounts are not rendered as zero in Admin statement snapshots.
