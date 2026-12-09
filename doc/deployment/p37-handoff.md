# P37 handoff — Đồng bộ SRS, SDS, sơ đồ và truy vết

> **Nguồn lịch sử:** Nội dung, mã UC và kết quả kiểm tra bên dưới thuộc mốc/nguồn ghi trong tài liệu này, không mặc nhiên là đặc tả hoặc trạng thái hiện tại. Khi tra mã UC hiện hành, dùng [danh mục từ Report 3 ở thư mục gốc](../requirements/current-use-case-catalog.md); đối chiếu theo tên nghiệp vụ, không đổi số hàng loạt.

**Ngày:** 15/10/2026 (Asia/Saigon)
**Trạng thái:** `DOCUMENT_SYNC_READY_WITH_INTEGRATION_GATES`

## Phạm vi đã chuẩn bị

- P37-A: [SRS/UC/EXT crosswalk](../requirements/p37-srs-uc-synchronization-v1.md), gồm đủ UC-01…UC-66 và EXT-01…EXT-28.
- P37-B: [SDS/API/diagram synchronization](../architecture/p37-sds-api-diagram-synchronization-v1.md), phân biệt module đã mount và module export chờ P34.
- P37-C: [test traceability/evidence](../testing/p37-traceability-evidence-v1.md), ghi kết quả lint/test thật và các QA gate còn mở.
- P37-D: [WBS/source synchronization](../references/p37-project-plan-source-sync-v1.md), ownership, dependency, estimate delta và thứ tự patch Drive.

## Kiểm tra thực tế

| Phần | Kết quả |
| --- | --- |
| Backend lint | PASS |
| Backend tests | PASS — 48 suites / 472 tests |
| Frontend lint | PASS |
| Frontend tests | PASS — 52 suites / 378 tests |
| Markdown relative links, trailing whitespace trên tệp P37 | PASS |

Chưa thực hiện provider delivery, staging/load, thiết bị thật, Figma review hoặc full end-to-end. Fixture và memory database chỉ chứng minh các contract đã được test.

## Quyết định và dependency mở

- P34 cần register các route export-only và wiring repository thật.
- P01/P51 cần chốt FIN-01…08 trước khi gọi booking/payment/refund/settlement đã verified.
- Provider SMTP/eSMS/payOS/private media, approved policy content và Figma frame IDs còn thiếu.
- P36/P38 cần tiếp tục kiểm tra device, performance, UAT và các negative/race/deadline cases trong ma trận P37-C.

## Git và attribution

P37-D được cô lập trong worktree và nhánh eature/p37-d-project-plan-wbs-and-source-management-synchronization; các thay đổi ngoài phạm vi P37 trong workspace P36 vẫn được giữ nguyên. Trạng thái commit, review và merge được xác nhận trên PR #79; phần handoff này không suy diễn approval hoặc tích hợp từ fixture. P37-A, P37-B và P37-C đã vào develop trước khi P37-D được rebase.
