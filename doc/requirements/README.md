# Requirements — Paw World Care

Thư mục lưu bản phân tích yêu cầu, crosswalk và bản bổ khuyết có version để review. Không lưu toàn văn báo cáo nội bộ, dữ liệu khách hàng hoặc cấu hình AI cục bộ. Tài liệu yêu cầu không chứng minh ứng dụng đã chạy.

## Nguồn yêu cầu hiện hành

Ưu tiên `PWC_Report-3_Software Requirement Specification.docx` trong thư mục gốc **Đồ Án Tốt Nghiệp**, bên ngoài repository. Bản đã đối chiếu là SRS v1.2, change log cuối 03/12/2026; bảng 42 liệt kê 98 UC và bảng 44 liệt kê 85 màn hình (số bảng tính từ 1). Tra mã/tên tại [danh mục UC hiện hành](current-use-case-catalog.md), và xem [baseline báo cáo gốc](../references/root-report-baseline.md) để xác định đúng nguồn. Report 4 và mã nguồn được dùng để đối chiếu thiết kế, đường dẫn và hành vi thực tế; bản thân danh mục UC không chứng minh tính năng đã được triển khai.

## Đối chiếu lịch sử P00/P37

P00 ngày 14/10/2026 do Nguyễn Ngọc Thành phụ trách theo chỉ định người dùng:

- [Kiểm kê nguồn và crosswalk 66 UC / 70 WBS v1.0](p00-source-crosswalk-v1.md).
- [Bổ khuyết UC/WBS, dependency, estimate và lịch v1.0](p00-amendments-v1.md).
- [Quyết định, thuật ngữ, màn hình và gate v1.0](p00-decisions-screens-v1.md).
- [Bàn giao và bằng chứng kiểm tra P00](p00-handoff.md).

Các bản v1.0 ghi nhận snapshot của phiên 14/10/2026: draft cục bộ để review, chưa cập nhật DOCX/XLSX trên Drive tại thời điểm đó. Nguồn SRS được đọc trong phiên ấy có change log cuối 09/10; yêu cầu người dùng 14/10 là delta riêng. Mã UC workbook 08/10 và SRS 09/10 thuộc các namespace lịch sử, không phải danh mục UC hiện hành; không gộp chúng hoặc đổi số hàng loạt khi chưa đối chiếu theo tên nghiệp vụ.

Tại thời điểm P00, các tệp `doc/implementation-prompts/` có sẵn trước đó là công việc chưa commit của người dùng; P00 không ghi đè hoặc stage các tệp này. Bộ P00 chứa bảng kiểm kê và bản bổ khuyết riêng, có thể review độc lập. Đây là mô tả lịch sử của phiên P00, không xác nhận trạng thái Git hiện tại.

P50-A — Dog/cat intake requirements and field dictionary:
- [Từ điển trường hồ sơ chó/mèo P50-A v1.0](p50-dog-cat-pet-profile-field-dictionary-v1.md) — draft for P01/P15; no schema or implementation claim.

P51-A — Financial cancellation and settlement contracts:

- [Hợp đồng tài chính và quyết định P51 v1.0](p51-financial-contract-v1.md): phương án đã được người dùng duyệt và chi tiết còn mở, trạng thái, tiền và quyền.
- [Bàn giao P51](p51-handoff.md): phạm vi, dependency, checks tài liệu và gate implementation.
- [API/events/acceptance](../api/p51-financial-api-v1.md) và [data/ledger](../database/p51-financial-ledger-v1.md): đề xuất kỹ thuật cho P01, chưa có runtime.

P37-A bổ sung [crosswalk SRS/UC và trạng thái thực thi v1.0](p37-srs-uc-synchronization-v1.md). Đây là bản audit lịch sử ngày 15/10/2026; mã UC và trạng thái thực thi phản ánh mốc đó, chưa tuyên bố nguồn Drive đã được sửa.

- [Bộ quy tắc chọn Pet Sitter, tính điểm và xếp lịch v1](pwc-sitter-matching-scheduling-rules-v1.md): đề xuất ngày 17/10/2026; gồm điều kiện bắt buộc, điểm 100, ETA/chèn tuyến, offer/assignment, quyền địa chỉ và tiêu chí nghiệm thu. Chưa phải policy được xuất bản hoặc xác nhận runtime đã triển khai.
