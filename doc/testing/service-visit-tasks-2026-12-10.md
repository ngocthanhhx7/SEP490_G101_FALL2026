# Issue #857 — Việc trong mỗi buổi của dịch vụ

## Bổ sung: giữ việc khi cập nhật thiếu `tasks`

Khi body cập nhật không có khoá `tasks`, phiên bản mới giữ nguyên việc của
phiên bản mới nhất trong transaction, kể cả phiên bản chưa có hiệu lực.
Gửi `tasks: []` mới xoá hết việc. Hai integration test xác nhận cả response,
dữ liệu phiên bản mới và các phiên bản cũ không đổi.

Sau bổ sung này, integration `service-catalog.test.js` đạt 19/19 tests;
backend lint và architecture đều exit 0. Kết quả full suite bên dưới là
của lượt trước bổ sung này, không chạy lại toàn bộ suite cho thay đổi nhỏ này.
Lượt test trong sandbox lỗi `Error: spawn EPERM` (0 tests), chạy lại với
quyền tạo tiến trình con đạt. Lệnh inventory đầu gọi nhầm từ root lỗi
`Cannot find module '.../scripts/database/inventory-storage-profiles.js'`;
đã chuyển sang thư mục backend để kiểm tra lại và đạt exit 0.
`git diff --check` sau bổ sung cũng đạt exit 0.

Ngày kiểm tra: 10/12/2026, múi giờ Asia/Saigon. Nhánh:
`feature/857-service-visit-tasks`, baseline
`cb914e947c720883f78fafb6eb78b4ef1aeb44dd`. Candidate là working tree chưa
commit. Bằng chứng dưới đây dùng fixture tổng hợp và MongoDB disposable;
không thao tác production, không đọc giá trị `.env`, không commit/push/mở PR.
Runtime kiểm tra thực tế: Node.js 24.21.0, npm 11.19.0; manifest yêu cầu
Node.js 24.22.1 và npm 11.19.1. Chưa xác nhận kết quả trên đúng hai phiên bản
được pin trong manifest.
Inventory trước khôi phục dependency ghi Mongoose 9.11.4; sau `npm ci`
Mongoose là 9.13.2 đúng manifest. Các lượt kiểm tra cuối dùng bộ dependency
đã khôi phục này; inventory chạy MongoDB 8.0.34 disposable.
Frontend đã đối chiếu React 19.3.0, Vite 8.3.4 và Jest 30.5.2 đúng manifest;
không cài lại dependency frontend.

## Hành vi và hợp đồng dữ liệu

Admin đặt tối đa 15 việc, nhãn trim dài 1–200 ký tự, mỗi việc có `required`
boolean. `SERVICE_TASK_LIMITS` giữ giới hạn backend; frontend có hằng tương
ứng. Server sinh `service-task-<n>` duy nhất trong từng `ServiceVersion`.
Sửa danh mục tạo phiên bản mới; Mongoose khoá cả mảng và trường con.
Danh mục công khai chỉ xuất `label` và `required`.
Trang chi tiết dịch vụ (bố cục catalog mới) hiện mục "Việc trong mỗi buổi" ngay
sau phạm vi dịch vụ khi dịch vụ có việc, có nơi thực hiện ngoài cửa hàng và
chưa có bước `EXECUTION` trong quy trình chăm sóc; có bước đó thì phần quy
trình chăm sóc thay thế, không có việc thì không hiện mục này.

Checkout chốt `snapshots.serviceTasks` từ phiên bản được kiểm tra tại thời
điểm đặt. Checklist gồm việc dịch vụ theo thứ tự, `pet-condition`, rồi việc
khách thêm. `checklistItemIds` chỉ gồm việc bắt buộc. Khách không thể đổi tên,
cờ bắt buộc hoặc xoá việc khoá: service khôi phục chúng từ `serviceTasks`,
không lấy `checklistItems` đã được ghi lại làm nguồn khoá. Mã dành riêng không
thuộc buổi trả `422 VALIDATION_FAILED`; câu chỉ dẫn dùng thuốc được kiểm bằng
hàm thuần dùng chung `isMedicationTask`.

Tổng checklist tối đa 30 việc sau khi khôi phục việc khoá. Áp dụng cho buổi
sau chỉ sao chép việc khách thêm; mỗi buổi giữ danh sách dịch vụ riêng. Các
việc dịch vụ tuỳ chọn giữ `required: false`. VERSIONED tiếp tục thực hiện
quy trình đã chốt; `additionalCareChecklist` loại việc dịch vụ và
`pet-condition` khỏi danh sách việc khách dặn thêm.

Phiên bản cũ thiếu `tasks` đọc như `[]`. Dịch vụ không có việc giữ nguyên
`service-scope` rồi `pet-condition`. `visits` dùng raw driver và native
validator chỉ kiểm counter, cho phép trường snapshot mới: không đổi native
schema, index, tên collection hoặc viết migration. Bất biến của
`serviceTasks` do writer checkout và việc không ghi đè trong service hướng
dẫn bảo đảm; native validator không tự cưỡng chế tính bất biến.

## Phạm vi và các tệp

Tổng cộng 30 tệp: 15 backend, 14 frontend và báo cáo này.

| Nhóm | Tệp thay đổi hoặc thêm |
| --- | --- |
| Model và validation backend | `backend/src/models/service-version.model.js`; `backend/src/constants/service-tasks.js`; `backend/src/utils/medication-task.js`; `backend/src/validators/service-tasks.validator.js`; `backend/src/validators/visit-care-instructions.validator.js` |
| Nghiệp vụ backend | `backend/src/services/service-catalog.service.js`; `backend/src/services/booking-proposals/booking-checkout.service.js`; `backend/src/services/care/visit-care-instructions.service.js` |
| Test backend | `backend/tests/integration/service-catalog.test.js`; `backend/tests/integration/booking-checkout.test.js`; `backend/tests/integration/visit-care-instructions.test.js`; `backend/tests/unit/service-visit-tasks.test.js` |
| Frontend | `frontend/src/pages/admin/ServiceWorkspacePage.jsx`; `frontend/src/pages/admin/service-visit-tasks.css`; `frontend/src/pages/public/ServiceDetailsPage.jsx`; `frontend/src/pages/customer/BookingCareInstructionsPage.jsx`; `frontend/src/pages/sitter/VisitExecution.jsx`; `frontend/src/services/public-catalog-api.js`; `frontend/src/constants/service-tasks.js` |
| Test frontend | `frontend/tests/integration/ServiceWorkspacePage.test.jsx`; `frontend/tests/integration/PublicServicePages.test.jsx`; `frontend/tests/integration/BookingCareInstructionsFlow.test.jsx`; `frontend/tests/unit/public-catalog-adapter.test.js`; `frontend/tests/unit/visit-execution.test.jsx` (cập nhật sáu assertion nhãn dự phòng) |
| Tài liệu | `backend/src/models/README.md`; `backend/src/validators/README.md`; `backend/src/services/care/README.md`; `frontend/src/constants/README.md`; `frontend/src/pages/admin/README.md`; báo cáo này |

Không sửa `ServiceWorkflowBuilder`, `VisitWorkflowExecution`, logic check-in,
check-out hay ảnh. `VisitExecution` chỉ đổi nhãn dự phòng `pet-condition`.
Đã đọc `BookingVisitReport` và `HandoverConfirmationPage`: hai màn lấy nhãn
từ dữ liệu buổi, không cần sửa. Không đổi seed/demo ngoài fixture test.

## Tiến độ và bằng chứng

- [x] Thực hiện model, catalog, checkout, khoá hướng dẫn và UI.
- [x] Thêm test create/update, snapshot, legacy, chống giả mã, giới hạn,
  optional/required, VERSIONED và thao tác UI.
- [x] Review source và caller; sửa lỗ hổng bất biến ở thuộc tính task con.
- [x] Thêm guard trước `save` cho push/splice/thay phần tử; reviewer đã xác
  nhận ba thao tác bị từ chối trước khi gọi connection.
- [x] Integration guard mảng, sửa quá 15 việc, applyToLater khác snapshot và
  unit cuối đều qua trong lượt focused 4 suites / 131 tests.
- [x] Bổ sung hợp đồng dữ liệu trong README.
- [x] Lint hai package, architecture, build, inventory và whitespace đã có kết quả.
- [x] Frontend full lần hai qua toàn bộ 288 suites / 2878 tests.
- [x] Khôi phục dependency backend theo lockfile, không đổi manifest/lockfile.
- [x] Backend full sau `npm ci` qua 508 suites, 5501 tests passed và 128 todo.
- [x] Backend lint/architecture/inventory trên dependency sau `npm ci` đều qua.

| Lệnh kiểm tra cuối | Kết quả |
| --- | --- |
| Backend `npm run lint` | Exit 0 trên dependency cuối sau `npm ci` |
| Backend `npm test` | Exit 0; 508/508 suites qua, 5501 tests passed + 128 todo / 5629 total, 1235,512 giây; chạy sau `npm ci` và frontend full đã kết thúc |
| Backend `npm run check:architecture` | Exit 0 trên dependency cuối sau `npm ci` |
| `node scripts/database/inventory-storage-profiles.js --verify` | Exit 0; `verification.passed: true`, `drift: []`; Mongoose 9.13.2 / MongoDB 8.0.34 disposable, source/README cuối ổn định |
| Frontend `npm run lint` | Lượt cuối sau cập nhật assertion nhãn exit 0 |
| Frontend `npm test` | Exit 0; 288 suites / 2878 tests qua trong 364,03 giây ở lượt full lần hai chạy riêng; không sửa source từ lượt focused cuối |
| Frontend `npm run build -- --config vite.service-tasks-check.config.mjs --configLoader native` | Exit 0; 2640 modules, 5,55 giây; cảnh báo chunk lớn hơn 500 kB |
| `git diff --check` | Lượt cuối exit 0 |

Build dùng config tạm tương đương với `envDir: false` để không đọc `.env`;
config đã xoá sau kiểm tra. Chưa chạy và không ghi nhận nghiệm thu UI trên
trình duyệt thật.

Các phép kiểm tra tập trung bổ sung:

| Phạm vi | Kết quả |
| --- | --- |
| Backend focused cuối: service-catalog, booking-checkout, visit-care-instructions, service-visit-tasks | Exit 0; 4 suites / 131 tests qua trong 65,198 giây; gồm guard mảng, sửa quá 15 việc và applyToLater khác snapshot |
| Reviewer: `node --experimental-vm-modules node_modules/jest/bin/jest.js --runInBand --selectProjects unit --runTestsByPath tests/unit/service-visit-tasks.test.js` | Exit 0; 1 suite / 9 tests qua |
| Reviewer: hydrate document, push/splice/thay phần tử, gọi `save({ validateBeforeSave: false })` không connection | Cả ba bị chặn bởi guard với lỗi `Không được sửa việc trong phiên bản dịch vụ đã lưu.`; integration cuối cũng qua |
| Frontend focused: ServiceWorkspacePage, PublicServicePages, BookingCareInstructionsFlow, public-catalog-adapter | 4 suites / 43 tests qua trong 14,084 giây; trước assertion bổ sung payload optional cuối |
| Frontend focused sau sửa payload optional và test adapter | Exit 0; 2 suites / 17 tests qua trong 8,47 giây |
| Frontend `npm test -- --runTestsByPath tests/unit/visit-execution.test.jsx tests/integration/SitterAvailabilityPage.test.jsx tests/integration/PetOnboardingWizard.test.jsx tests/unit/admin-price-history.test.jsx` | Exit 0; cả 4 suites / 53 tests qua trong 20,072 giây |

## Các lượt lỗi và cách xử lý

Kết quả các lượt trước được giữ để phân biệt với kết quả cuối bên trên:

| Lượt | Kết quả lúc chạy |
| --- | --- |
| Backend full lần đầu | Exit 1 sau 956,301 giây: 71 suites qua / 437 suites lỗi, tổng 508; 1214 tests qua / 7 todo, tổng 1221. Runner mất dependency `@babel/code-frame` |
| Backend `npm ci --ignore-scripts` | Exit 0; cài 512 packages trong 14 giây theo lockfile; không đổi manifest/lockfile |
| Frontend full lần đầu | Exit 1; 284 suites qua / 4 suites lỗi, 2871 tests qua / 7 tests lỗi, tổng 288 suites / 2878 tests trong 770,832 giây |
| Frontend retry visit-execution + SitterAvailabilityPage khi full còn chạy | Exit 1; 1 suite qua / 1 lỗi, 42 tests qua / 2 lỗi trong 77,854 giây; availability timeout |

Các lỗi môi trường đã gặp:

```text
Jest worker: Error: spawn EPERM (0 tests chạy trong lượt npm test focused)
Build lần đầu: externalize-deps / spawn EPERM
Inventory lần đầu: spawnSync git EPERM
Inventory lượt kiểm lại: Error: Source changed during inventory
```

Lỗi lint đã sửa:

```text
backend/tests/integration/service-catalog.test.js
  232:17  error  '_code' is assigned a value but never used  no-unused-vars
✖ 1 problem (1 error, 0 warnings)
```

Lượt backend focused đầu đạt 3 suites / 118 tests. Lượt có thêm guard đạt
128 tests qua / 3 lỗi. Ba regression guard mảng ban đầu gọi `save()` trên fixture hydrate và gặp
validation thuộc tính mặc định trước khi tới hook đang kiểm:

```text
ServiceVersion validation failed:
description: Path `description` is immutable and strict mode is set to throw.,
species: Path `species` is immutable and strict mode is set to throw.
```

Các case này đổi sang `save({ validateBeforeSave: false })` để đo chính guard
trước save và xác minh bản ghi không đổi; không đổi source để làm test qua.

Lỗi frontend full:

```text
SitterAvailabilityPage.test.jsx:124
  announces a 202 response as pending instead of success
  Exceeded timeout of 5000 ms for a test.

PetOnboardingWizard.test.jsx:36
  photo is asked after name/sex; review creates pet once and retries uncertain photo with its same key
  Exceeded timeout of 5000 ms for a test.

admin-price-history.test.jsx:27
  Unable to find an element with the text: /Phiên bản 3 ·/.

visit-execution.test.jsx:33,62,114,209
  Unable to find a label with the text of: Kiểm tra tình trạng thú cưng
```

Sáu assertion trong bốn test VisitExecution đã cập nhật theo nhãn mới
`Ghi nhận tình trạng thú cưng sau chăm sóc`; suite riêng đã qua. Ba suite
còn lại ngoài phần source thay đổi không sửa source hoặc test và đều qua
trong lượt kiểm lại cuối cùng. Lượt retry ghép hai suite khi full
còn chạy phát sinh hai timeout ở `SitterAvailabilityPage.test.jsx:197`
(weekly cap FULL_TIME/PART_TIME). Lượt cuối kiểm lại cả bốn suite đạt 53/53
tests sau khi backend full dừng. Sau đó chạy toàn bộ frontend lần hai riêng
và đạt 288/288 suites, 2878/2878 tests trong 364,03 giây. PowerShell bọc stderr
bằng `NativeCommandError` khi redirect log, nhưng `$LASTEXITCODE` là 0 và
Jest báo toàn bộ qua; đây không phải lỗi test của lượt cuối.

Lỗi backend full bắt đầu ở `p28-operational-dashboards`, sau đó xuất hiện
trên hàng loạt suite:

```text
ENOENT: no such file or directory, open 'backend/node_modules/@babel/code-frame/lib/index.js'
Cannot find module '@babel/code-frame' from 'node_modules/jest-message-util/build/index.js'
```

Thư mục dependency `@babel` không còn trong môi trường tại thời điểm kiểm.
Manifest và lockfile không thay đổi. Lượt lỗi này không chứng minh 437
suite có lỗi nghiệp vụ. Đã khôi phục dependency bằng `npm ci --ignore-scripts`
và chạy lại full backend thành công: 508 suites, 5501 tests passed và 128 todo.
Focused cuối đã qua trước khi dependency mất. Lệnh cài báo engine thực tế lệch manifest
như đầu báo cáo và audit 24 mục (20 moderate, 1 high, 3 critical); không chạy
`audit fix` hoặc đổi dependency ngoài phạm vi.

Reviewer chạy lại unit bằng `--runInBand` thành công; inventory chạy lại với
quyền thực thi được duyệt thành công ở lượt đầu. Lượt inventory tiếp theo
trùng thời điểm cập nhật README nên báo source thay đổi; đã giữ source/README
ổn định và chạy lại thành công. Các lượt lỗi trên không được tính là
test qua. Cả hai lượt full cuối chạy tuần tự đã kết thúc thành công; 128
backend todo không được tính là test đã thực hiện.

## Quyết định trong phiên làm việc

Giữ bản sao riêng vì checklist hướng dẫn là dữ liệu có thể cập nhật. Review
phát hiện immutable trên mảng chưa chặn sửa thuộc tính subdocument, nên áp
`immutableCatalogVersion` cả cho `taskSchema` và thêm regression. Push/splice
và thay phần tử trực tiếp còn cần guard trước `save` trên document đã lưu;
guard này được bổ sung và kiểm riêng bằng thao tác thật trên Mongoose. Cùng một
regex thuốc được tách thành hàm thuần để hai validator không lệch quy tắc.
Không bổ sung migration hoặc thay đổi quy trình thực hiện khi các writer và
reader hiện tại đã nhận được snapshot mới. Các kiểm tra tổng hợp không thay
thế nghiệm thu provider hoặc production.
