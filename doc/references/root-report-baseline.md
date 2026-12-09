# Baseline báo cáo gốc

## Nguồn chuẩn

Theo yêu cầu của người dùng, nguồn đối chiếu là các file Report 1–5 trong thư mục cha `Đồ Án Tốt Nghiệp`, bên ngoài `SEP490_G101_FALL2026/`. Không lấy bản phân tích cũ trong `doc/` thay thế báo cáo gốc. Không sao chép báo cáo nhị phân vào repo.

Report 1 xác định phạm vi, Report 2 kế hoạch/quy trình, Report 3 yêu cầu và mã UC, Report 4 thiết kế, Report 5 tài liệu/ca kiểm thử. Nếu chúng lệch nhau, ghi rõ nguồn và locator; không tự sửa luật nghiệp vụ trong code.

## Nguồn đã nhận diện ngày 08/12/2026

SHA-256 khóa đúng bytes được kiểm tra, không dựa vào ngày sửa file. Việc ghi hash không có nghĩa đã audit toàn bộ nội dung.

| Tệp tại thư mục gốc | Bytes | SHA-256 |
| --- | --- | --- |
| PWC_Report 4_Software_Design_Specification.pdf | 31452309 | `9dcdb288bd53316e40b47b05459b94e51b7dd43a33aaa1fbcc7073ede56af0c7` |
| PWC_Report-1_Project Introduction.docx | 3688235 | `0c1e69502773e91562534cdd9c4804aaf83f6a5df73ba99891103e65f65f5eff` |
| PWC_Report-2_Project Management Plan.docx | 1123708 | `3a6d18f53364ff33fb1cefc8567ffd3b50fe4a145922c4be84f190a417e2204c` |
| PWC_Report-3_Software Requirement Specification.docx | 38889882 | `d4dd48c47c76164761ef466ff7bae7f954d3d184454046b77b499167b86af8e7` |
| PWC_Report-5.0_Test_Documentation.docx | 64477 | `44f8f6ef74180533c210155e0f91ad217a89d9e9de648ba24e2c2ecca781182d` |
| PWC_Report-5.1_Unit Test.xlsx | 1635507 | `b19b50cb8fbcad0ff733ee5675b275da9c85d51bcc2be994a312ebb9acef941e` |
| PWC_Report-5.2_Integration Test.xlsx | 1839080 | `0656ddccb90af8d74f5eae1e8e9560cd2476580bedf19b8d8f11c9ecf0580286` |
| PWC_Report-5.3_System_Test_FRs.xlsx | 116096 | `5fa89376079be27bdaa03b4285e784582bd9fc7d4ec2c0a66da72628908a2d3f` |
| PWC_Report-5.4_System_Test_NFRs.xlsx | 19645 | `229ab2da971ef29fa8cc86c14e3ba8f4c92b9f42075c3959f1999721820595e6` |
| PWC_Report-5.5_Acceptance_Test_Scripts.xlsx | 14835 | `d54dff03ff4d55dfb61de85697c3b1ce5e01dda467bd0af4fb75736d04b87188` |

## Phạm vi đồng bộ lần này

Đã đọc XML của Report 3: bảng change log (bảng 1), danh mục 98 UC (bảng 42), danh mục 85 mục màn hình (bảng 44). Change log cuối 03/12/2026 ghi v1.2, bổ sung UC-97 Rate Product và UC-98 Hide Product Rating. Locator đếm bảng cấp body từ 1, không phải số trang hoặc bảng lồng.

[Danh mục hiện hành](../requirements/current-use-case-catalog.md) chép đúng mã/tên/feature và nối mã lịch sử bằng tên khớp hoàn toàn. Các tài liệu P00/P37, handoff và QA tháng 10 giữ bằng chứng lịch sử nhưng được ghi rõ không dùng mã cũ làm mã hiện hành.

Bản SDS trong `doc/reports/report4/` là snapshot ngày 06/11 với 95 UC; không thể gọi là bản đồng bộ đầy đủ với SRS 98 UC. UC-96, UC-97, UC-98 không có trong registry 95 UC đó. Không thêm diagram hoặc gán trạng thái triển khai khi chưa đối chiếu thiết kế và mã nguồn.

Chưa đối chiếu toàn văn nội dung Report 1/2/4/5 hoặc từng test case Excel trong đợt này; chỉ nhận diện và ghi hash các nguồn đó. Chưa xác minh lại các kết quả kiểm thử hay production. Vì vậy đây là đồng bộ nguồn, danh mục UC/màn hình và phân biệt snapshot; không phải xác nhận toàn bộ tài liệu kỹ thuật đã khớp mọi quy tắc của báo cáo mới.
