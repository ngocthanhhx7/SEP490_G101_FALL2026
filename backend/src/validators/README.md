# Input validators

`service-tasks.validator.js` kiểm `tasks` tuỳ chọn của dịch vụ: tối đa 15 việc,
nhãn đã trim dài 1–200 ký tự, `required` boolean và không nhận mã việc do client
đặt. Lỗi theo dòng nằm ở `fieldErrors["tasks.<index>.label"]`.
Hàm thuần `utils/medication-task.js:isMedicationTask` dùng chung quy tắc LI-03
cho danh mục và hướng dẫn chăm sóc, trả `MEDICATION_TASK_NOT_ALLOWED` với câu
chỉ dẫn dùng thuốc. Việc khoá được miễn kiểm câu chữ ở DTO hướng dẫn; service
phải xác thực mã thuộc snapshot của buổi trước khi nhận dữ liệu.

`stock-list.validator.js` checks stock tab/search/page filters and bounded history
cursor queries. Decoded history positions are validated before entering model queries.
History kind is optional for legacy receipt cursors and restricted to known sources.

`stock-adjustment.validator.js` checks product ID, adjustment type, positive integer
quantity within the technical bound and one of four required reasons. Unknown body
keys are refused. It also parses paged records and bounded product search; stock
eligibility and available quantities remain service decisions.

Pure DTO checks and primitive validation live here. No HTTP response handling, database reads or service imports. Domain services decide eligibility, pricing and scheduling; validators reject malformed input including impossible calendar dates.

`service-price-history.validator.js` validates only limit (20 default/50 max) and
an owner-bound UTC effective-time cursor. It introduces no price-write policy.

`pagination.validator.js` parses `page` and `limit` (whole numbers, 20 by default, 50 at most) for any paged Admin list. `product-management.validator.js` checks the Product Management query and bodies: it reads a price as a number or as `250000` / `250.000`, collects every wrong field with its reason (`REQUIRED`, `INVALID`, `TOO_LONG`, `WHOLE_NUMBER`, `TOO_LARGE`) and refuses the code, the stock and any unknown key.

`supplier-management.validator.js` checks the Supplier Management query and bodies: name and contact name (characters that show nothing, such as zero-width spaces, dropped first), a phone of ten digits or an eleven-digit landline starting with 02 (spaces, dots, hyphens and brackets dropped; `+84` saved as 0), email and product ids. It collects every wrong field with its reason (`REQUIRED`, `INVALID`, `TOO_LONG`, `TOO_MANY`, `CONTACT_REQUIRED`) and works out the name key with `utils/supplier-name.js`.

`goods-receipt.validator.js` checks the Goods Receipt query and body: the supplier, at most 50 lines, and for each line the product (each once), the quantity received (MSG113), the quantity taken in (MSG119) and the reason for rejected goods (MSG120). It collects every wrong field and line with its reason and works out the rejected quantity, so the client never sends it.

Employment contract validation returns all incorrect fields under error.fields,
including dates, identities, regional wage and signing evidence; no private input
values are reflected. Existing 422 codes and domain guards remain authoritative.

`counter-sale.validator.js` chặn field lạ, sản phẩm lặp, quantity ngoài 1–99, quá 30 dòng, search quá 100, contact quá 254 ký tự. Preview cho phép draft rỗng; create cần ít nhất một dòng. Chuẩn hoá/tra liên hệ và kiểm Customer còn hoạt động thuộc service.

`sitter-capability.validator.js` bounds verified skill DTOs; `sitter-origin.validator.js` checks an employee day pin and same-day future interval. Authorization, contracts and concurrency stay in services.

`sitter-application-assessment.validator.js` validates both revisions, the four explicit booleans, zoned interview call time, interview outcome and optional `interviewNote` (`normalizeInterviewNote`, trimming whitespace to `null` and capping at 2000 characters; shared with decision handling).

`service-workflow.validator.js` bounds step/slot/field definitions, rejects unknown client fields, enforces publish branch coverage and prohibits unsafe skip rules. Applicability uses only enumerated values.

`customer-registration.validator.js` checks the Customer registration OTP request and verification (UC-01, three-phase form): name parts (MSG01/MSG12), birth date (MSG01, `BIRTH_DATE_INVALID` incl. before 1900, `BIRTH_DATE_FUTURE` in Vietnam time), gender, email (MSG02), phone (MSG03: ten digits starting with 0, or the same number with +84), the second contact on the other channel, the OTP format and policy consent. It reports every wrong field at once as codes under `error.fieldErrors`; contact ownership (MSG05) stays in the OTP service.

`sitter-application-intake.validator.js` checks the Pet Sitter application fields before the service runs its own guards, and reports every wrong field at once with the Vietnamese text shown under it (MSG01/MSG02/MSG03, dates, identity, limits). The age (MSG39), ownership (MSG37/MSG40) and files (MSG49) stay in the service.
