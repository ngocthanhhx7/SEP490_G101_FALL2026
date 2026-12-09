# Tài liệu dự án

Tài liệu kỹ thuật và quy trình dùng chung của Paw World Care được quản lý tại `doc/`.

Khi đối chiếu yêu cầu, ưu tiên các báo cáo trong thư mục gốc **Đồ Án Tốt Nghiệp**, bên ngoài repository. [Baseline báo cáo gốc](references/root-report-baseline.md) ghi tên tệp, phiên bản và nguồn đã kiểm tra. [Danh mục UC hiện hành](requirements/current-use-case-catalog.md) được đối chiếu với Report 3 SRS v1.2, change log cuối 03/12/2026: 98 UC và 85 màn hình. Report 4 dùng để đối chiếu thiết kế; mã nguồn dùng để xác minh màn hình và hành vi thực tế.

Các crosswalk P00/P37 và bằng chứng kiểm thử cũ là snapshot theo mốc nguồn ghi trong từng tài liệu. Không dùng mã UC trong các snapshot đó thay cho danh mục hiện hành, hoặc suy ra trạng thái tích hợp hiện tại từ kết quả kiểm tra lịch sử.

| Thư mục | Nội dung |
| --- | --- |
| [source-code-management](source-code-management/README.md) | Gitflow, commit, review, quy ước đặt tên và cấu hình GitHub |
| `requirements/` | SRS, user stories, use cases, tiêu chí chấp nhận và truy vết yêu cầu |
| `architecture/` | Thiết kế tổng thể, sơ đồ thành phần và quyết định kiến trúc |
| `api/` | Hợp đồng API, OpenAPI và hướng dẫn tích hợp |
| `database/` | Thiết kế collections, quan hệ, indexes và từ điển dữ liệu |
| `ui-ux/` | Luồng màn hình, wireframe và tham chiếu thiết kế |
| `testing/` | Kế hoạch, test cases và báo cáo kiểm thử |
| `deployment/` | Hướng dẫn cài đặt, biến môi trường, triển khai và khôi phục |
| `meetings/` | Biên bản họp và quyết định của nhóm |
| [reports](reports/README.md) | Quy ước lưu các bản báo cáo được chọn để bàn giao |
| [references](references/README.md) | Danh mục tài liệu tham chiếu |

Tên thư mục dùng tiếng Anh dạng `kebab-case`; tài liệu có thể viết bằng tiếng Việt hoặc tiếng Anh theo đối tượng đọc. Tài liệu Markdown dùng tên mô tả rõ nội dung, ví dụ `booking-workflow.md`; biên bản họp dùng `YYYY-MM-DD-topic.md`.

Báo cáo chính thức tiếp tục quản lý trên Google Drive theo Report 2. Chỉ thêm bản xuất đã được nhóm chọn vào Git khi có yêu cầu; giữ phiên bản và lịch sử cập nhật của báo cáo. Không lưu dữ liệu khách hàng, thông tin truy cập hoặc secret trong tài liệu.
