# Tài liệu tham chiếu

## Báo cáo gốc để đối chiếu hiện hành

Ưu tiên các tệp báo cáo trong thư mục gốc **Đồ Án Tốt Nghiệp**, bên ngoài repository. [Baseline báo cáo gốc](root-report-baseline.md) ghi nguồn và phiên bản đã kiểm tra; [danh mục UC hiện hành](../requirements/current-use-case-catalog.md) đối chiếu Report 3 SRS v1.2, change log cuối 03/12/2026 (98 UC; 85 màn hình).

- `PWC_Report-1_Project Introduction.docx`: giới thiệu và phạm vi dự án.
- `PWC_Report-2_Project Management Plan.docx`: kế hoạch và quy trình quản lý.
- `PWC_Report-3_Software Requirement Specification.docx`: nguồn chuẩn để tra yêu cầu, mã UC và danh mục màn hình.
- `PWC_Report 4_Software_Design_Specification.pdf`: thiết kế hệ thống để đối chiếu với yêu cầu và mã nguồn.
- `PWC_Report-5.0_Test_Documentation.docx`: tài liệu kiểm thử.
- `PWC_Report-5.1_Unit Test.xlsx`, `PWC_Report-5.2_Integration Test.xlsx`, `PWC_Report-5.3_System_Test_FRs.xlsx`, `PWC_Report-5.4_System_Test_NFRs.xlsx`, `PWC_Report-5.5_Acceptance_Test_Scripts.xlsx`: các bộ ca kiểm thử tương ứng.

Việc liệt kê nguồn không có nghĩa toàn bộ nội dung hoặc kết quả kiểm thử đã được xác nhận. Khi có khác biệt, ghi rõ báo cáo, phiên bản và locator; không đổi mã UC theo số thứ tự đơn thuần. Không sao chép các tệp báo cáo nhị phân vào repo trong đợt đồng bộ này.

## Baseline khởi tạo ngày 03/10/2026

Cấu trúc repository và quy ước ban đầu được đối chiếu với hai tài liệu do Leader cung cấp ngày 03/10/2026:

1. `Report_1_Project_Introduction_PawWorldCare_SEP490_G101_V1.0_EN.docx`: tên dự án, phạm vi dịch vụ, vai trò và các nhóm chức năng.
2. `Report_2_Project_Plan_PawWorldCare_SEP490_G101_V1.0.docx`: công nghệ React/Node.js/Express/MongoDB, trách nhiệm nhóm và mục 5.2 Source Code Management.

Các nguồn khởi tạo này được quản lý trong khu vực báo cáo của nhóm trên Google Drive. Baseline lịch sử chỉ ghi nhận nguồn tham chiếu; không thay thế các báo cáo gốc hiện hành ở trên và không công bố lại nội dung đầy đủ hoặc tệp gốc.

## Nghiên cứu sản phẩm tham chiếu

- [Đối chiếu Rover và HouseBuddy (P49-A)](rover-housebuddy-benchmark.md): nguồn Rover chính thức, kiểm tra tĩnh mã HouseBuddy, quy tắc PWC, đề xuất và câu hỏi còn mở.
- [P37 project plan and source synchronization](p37-project-plan-source-sync-v1.md): snapshot lịch sử ngày 15/10/2026, dùng namespace UC của nguồn tại mốc đó.

Quy ước commit sử dụng [Conventional Commits 1.0.0](https://www.conventionalcommits.org/en/v1.0.0/). Hướng dẫn bảo vệ nhánh tham chiếu [GitHub protected branches](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches).
