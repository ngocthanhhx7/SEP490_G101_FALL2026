# Danh mục use case hiện hành

Đối chiếu ngày 08/12/2026 với `PWC_Report-3_Software Requirement Specification.docx` ở thư mục gốc ngoài repo. SRS v1.2, change log cuối 03/12/2026. [Nguồn và SHA-256](../references/root-report-baseline.md).

## Quy tắc tra cứu

Mã UC, tên và feature dưới đây trích nguyên văn bảng 42 của DOCX (đếm bảng cấp body từ 1); hàng 1 là tiêu đề. Đây là chỉ mục 98 UC, không phải toàn văn SRS hay bằng chứng triển khai. Đọc mô tả chi tiết trong Report 3 để xác định nghiệp vụ; kiểm tra route/component trong mã nguồn để xác định màn thực tế. Số màn hình trong bảng 44 không phải số UC và không đồng nghĩa số route.

Ví dụ đã đối chiếu mã nguồn: UC-21 ở Admin → Quản lý lương → Hợp đồng (`/admin/payroll`), hợp đồng tuyển mới ở chi tiết hồ sơ ứng viên; UC-31 ở Điều phối ca (`/staff/dispatch`), phần chọn người chăm sóc. Không tự chuyển các UC khác thành route theo tên.

## 98 use case theo Report 3

| UC ID | Use case | Feature | Hàng bảng 42 |
| --- | --- | --- | --- |
| UC-01 | Register Account | FE-01 Registration and Authentication | 2 |
| UC-02 | Log In | FE-01 Registration and Authentication | 3 |
| UC-03 | Log Out | FE-01 Registration and Authentication | 4 |
| UC-04 | Change Email or Phone Number | FE-01 Registration and Authentication | 5 |
| UC-05 | Verify OTP | FE-01 Registration and Authentication | 6 |
| UC-06 | View Home Page | FE-02 Public Service Information | 7 |
| UC-07 | View Service List | FE-02 Public Service Information | 8 |
| UC-08 | View Service Details | FE-02 Public Service Information | 9 |
| UC-09 | View Service Areas and Policies | FE-02 Public Service Information | 10 |
| UC-10 | Manage User Accounts | FE-03 User Accounts and Customer Profiles | 11 |
| UC-11 | Update Customer Profile | FE-03 User Accounts and Customer Profiles | 12 |
| UC-12 | Manage Service Addresses | FE-03 User Accounts and Customer Profiles | 13 |
| UC-13 | View Pet List | FE-04 Pet Profiles | 14 |
| UC-14 | Add Pet Profile | FE-04 Pet Profiles | 15 |
| UC-15 | Update Pet Profile | FE-04 Pet Profiles | 16 |
| UC-16 | Submit Sitter Application | FE-05 Pet Sitter Recruitment and Management | 17 |
| UC-17 | View Sitter Applications | FE-05 Pet Sitter Recruitment and Management | 18 |
| UC-18 | Approve or Reject Sitter Application | FE-05 Pet Sitter Recruitment and Management | 19 |
| UC-19 | Suspend or Reinstate Pet Sitter | FE-05 Pet Sitter Recruitment and Management | 20 |
| UC-20 | View Sitter Earnings | FE-05 Pet Sitter Recruitment and Management | 21 |
| UC-21 | Manage Pet Sitter Contracts | FE-05 Pet Sitter Recruitment and Management | 22 |
| UC-22 | Manage Services | FE-06 Service and Policy Management | 23 |
| UC-23 | Configure Service Prices | FE-06 Service and Policy Management | 24 |
| UC-24 | Configure Booking Policies | FE-06 Service and Policy Management | 25 |
| UC-25 | Create Booking | FE-07 Service Booking | 26 |
| UC-26 | View My Bookings | FE-07 Service Booking | 27 |
| UC-27 | View Booking Details | FE-07 Service Booking | 28 |
| UC-28 | View Visit Schedule | FE-08 Multiple-Visit Bookings | 29 |
| UC-29 | Set Working Hours | FE-09 Pet Sitter Availability | 30 |
| UC-30 | View Unassigned Visits | FE-10 Assignment and Conflict Checking | 31 |
| UC-31 | Assign Sitter to Visit | FE-10 Assignment and Conflict Checking | 32 |
| UC-32 | View All Bookings | FE-10 Assignment and Conflict Checking | 33 |
| UC-33 | Monitor Today's Visits | FE-10 Assignment and Conflict Checking | 34 |
| UC-34 | View My Assignments | FE-11 Acceptance and Reassignment | 35 |
| UC-35 | Accept or Decline Visit Offer | FE-11 Acceptance and Reassignment | 36 |
| UC-36 | View Visit Details | FE-11 Acceptance and Reassignment | 37 |
| UC-37 | View Home Access Notes | FE-11 Acceptance and Reassignment | 38 |
| UC-38 | Reassign Sitter | FE-11 Acceptance and Reassignment | 39 |
| UC-39 | Cancel Booking or Visit | FE-12 Booking Changes and Cancellations | 40 |
| UC-40 | Confirm Care Instructions | FE-13 Care Instructions and Handover | 41 |
| UC-41 | Confirm Handover | FE-13 Care Instructions and Handover | 42 |
| UC-42 | Check In | FE-14 Care Execution and Reporting | 43 |
| UC-43 | Check Out | FE-14 Care Execution and Reporting | 44 |
| UC-44 | Complete Visit Checklist | FE-14 Care Execution and Reporting | 45 |
| UC-45 | View Care Report | FE-14 Care Execution and Reporting | 46 |
| UC-46 | View Dog Walk Location | FE-14 Care Execution and Reporting | 47 |
| UC-47 | Report Incident | FE-15 Incident Handling | 48 |
| UC-48 | Resolve Incident | FE-15 Incident Handling | 49 |
| UC-49 | Pay for Booking | FE-16 Payment Processing | 50 |
| UC-50 | View Unpaid Bookings | FE-16 Payment Processing | 51 |
| UC-51 | Process Refund | FE-17 Refund Processing | 52 |
| UC-52 | Submit Complaint | FE-18 Ratings and Complaints | 53 |
| UC-53 | Handle Complaint | FE-18 Ratings and Complaints | 54 |
| UC-54 | View Admin Dashboard | FE-20 Admin Dashboard | 55 |
| UC-55 | Browse Products | FE-21 Product Catalogue | 56 |
| UC-56 | View Product Details | FE-21 Product Catalogue | 57 |
| UC-57 | Manage Products | FE-21 Product Catalogue | 58 |
| UC-58 | Book Grooming Appointment | FE-22 Shop Grooming Appointments | 59 |
| UC-59 | Check In Pet at Shop | FE-22 Shop Grooming Appointments | 60 |
| UC-60 | Hand Back Pet and Take Payment | FE-22 Shop Grooming Appointments | 61 |
| UC-61 | Manage Shopping Cart | FE-23 Online Product Orders and Delivery | 62 |
| UC-62 | Place Product Order | FE-23 Online Product Orders and Delivery | 63 |
| UC-63 | View My Orders | FE-23 Online Product Orders and Delivery | 64 |
| UC-64 | Prepare and Ship Order | FE-23 Online Product Orders and Delivery | 65 |
| UC-65 | Update Delivery Status | FE-23 Online Product Orders and Delivery | 66 |
| UC-66 | Confirm Returned Order | FE-23 Online Product Orders and Delivery | 67 |
| UC-67 | Hand Over Pick-up Order | FE-23 Online Product Orders and Delivery | 68 |
| UC-68 | Sell at Counter | FE-24 Counter Sales | 69 |
| UC-69 | Manage Suppliers | FE-25 Suppliers and Stock | 70 |
| UC-70 | Record Goods Receipt | FE-25 Suppliers and Stock | 71 |
| UC-71 | View Stock | FE-25 Suppliers and Stock | 72 |
| UC-72 | View Sitter Profile | FE-05 Pet Sitter Recruitment and Management | 73 |
| UC-73 | Update Sitter Profile | FE-05 Pet Sitter Recruitment and Management | 74 |
| UC-74 | View Sitter List | FE-05 Pet Sitter Recruitment and Management | 75 |
| UC-75 | Review Pay Statement | FE-05 Pet Sitter Recruitment and Management | 76 |
| UC-76 | Close Pay Statement | FE-05 Pet Sitter Recruitment and Management | 77 |
| UC-77 | View Customer Dashboard | FE-07 Service Booking | 78 |
| UC-78 | Track Visit Status | FE-08 Multiple-Visit Bookings | 79 |
| UC-79 | Request Day Off | FE-09 Pet Sitter Availability | 80 |
| UC-80 | View Shift Schedule | FE-09 Pet Sitter Availability | 81 |
| UC-81 | View Staff Dashboard | FE-10 Assignment and Conflict Checking | 82 |
| UC-82 | Withdraw from Visit | FE-11 Acceptance and Reassignment | 83 |
| UC-83 | View Pet Sitter Dashboard | FE-11 Acceptance and Reassignment | 84 |
| UC-84 | Request Booking Change | FE-12 Booking Changes and Cancellations | 85 |
| UC-85 | Approve Booking Change | FE-12 Booking Changes and Cancellations | 86 |
| UC-86 | View Incidents | FE-15 Incident Handling | 87 |
| UC-87 | Rate Visit | FE-18 Ratings and Complaints | 88 |
| UC-88 | View Notifications | FE-19 Notifications | 89 |
| UC-89 | View Operational Reports | FE-20 Admin Dashboard | 90 |
| UC-90 | View Audit Log | FE-20 Admin Dashboard | 91 |
| UC-91 | Update Grooming Status | FE-22 Shop Grooming Appointments | 92 |
| UC-92 | Report Faulty Product | FE-23 Online Product Orders and Delivery | 93 |
| UC-93 | Handle Faulty Product Claim | FE-23 Online Product Orders and Delivery | 94 |
| UC-94 | View Sale Staff Dashboard | FE-23 Online Product Orders and Delivery | 95 |
| UC-95 | Adjust Stock | FE-25 Suppliers and Stock | 96 |
| UC-96 | Book Service at Counter | FE-24 Counter Sales | 97 |
| UC-97 | Rate Product | FE-18 Ratings and Complaints | 98 |
| UC-98 | Hide Product Rating | FE-18 Ratings and Complaints | 99 |

## Đối chiếu mã lịch sử theo tên

Bảng này nối tên nghiệp vụ của P00 với danh mục hiện tại; không khẳng định mô tả, quyền hay quy tắc vẫn giống nhau. Không thay số hàng loạt trong kết quả kiểm thử, diagram hoặc namespace workbook. Tên không khớp hoàn toàn được giữ là chưa ánh xạ, không suy đoán UC thay thế.

| Tên tại P00 | SRS 09/10 | Workbook 08/10 | SRS gốc hiện tại |
| --- | --- | --- | --- |
| Register Account | UC-01 | UC-01 | UC-01 |
| Log In | UC-02 | UC-02 | UC-02 |
| Log Out | UC-03 | UC-03 | UC-03 |
| Change Email or Phone Number | UC-04 | UC-04 | UC-04 |
| Verify OTP | UC-05 | UC-05 | UC-05 |
| View Home Page | UC-06 | UC-06 | UC-06 |
| View Service List | UC-07 | UC-07 | UC-07 |
| View Service Details | UC-08 | UC-08 | UC-08 |
| View Service Areas and Policies | UC-09 | UC-09 | UC-09 |
| Manage User Accounts | UC-10 | UC-11 | UC-10 |
| Update Customer Profile | UC-11 | UC-12 | UC-11 |
| Manage Service Addresses | UC-12 | UC-13 | UC-12 |
| View Pet List | UC-13 | UC-14 | UC-13 |
| Add Pet Profile | UC-14 | UC-15 | UC-14 |
| Update Pet Profile | UC-15 | UC-16 | UC-15 |
| Submit Sitter Application | UC-16 | UC-17 | UC-16 |
| View Sitter Applications | UC-17 | UC-18 | UC-17 |
| Approve or Reject Sitter Application | UC-18 | UC-19 | UC-18 |
| Suspend or Reinstate Pet Sitter | UC-19 | UC-20 | UC-19 |
| View Sitter Profile | UC-20 | UC-21 | UC-72 |
| Update Sitter Profile | UC-21 | UC-22 | UC-73 |
| View Sitter List | UC-22 | UC-23 | UC-74 |
| View Sitter Earnings | UC-23 | UC-24 | UC-20 |
| Manage Services | UC-24 | UC-25 | UC-22 |
| Configure Service Prices | UC-25 | UC-26 | UC-23 |
| Configure Booking Policies | UC-26 | UC-27 | UC-24 |
| Create Booking | UC-27 | UC-28 | UC-25 |
| View My Bookings | UC-28 | UC-29 | UC-26 |
| View Booking Details | UC-29 | UC-30 | UC-27 |
| View Customer Dashboard | UC-30 | UC-31 | UC-77 |
| View Visit Schedule | UC-31 | UC-32 | UC-28 |
| Track Visit Status | UC-32 | UC-33 | UC-78 |
| Set Working Hours | UC-33 | UC-34 | UC-29 |
| Request Day Off | UC-34 | UC-35 | UC-79 |
| View Unassigned Visits | UC-35 | UC-36 | UC-30 |
| Assign Sitter to Visit | UC-36 | UC-37 | UC-31 |
| View All Bookings | UC-37 | UC-38 | UC-32 |
| Monitor Today's Visits | UC-38 | UC-39 | UC-33 |
| View Staff Dashboard | UC-39 | UC-40 | UC-81 |
| View My Assignments | UC-40 | UC-41 | UC-34 |
| Accept or Decline Visit Offer | UC-41 | UC-42 | UC-35 |
| View Visit Details | UC-42 | UC-43 | UC-36 |
| View Home Access Notes | UC-43 | UC-44 | UC-37 |
| Withdraw from Visit | UC-44 | UC-45 | UC-82 |
| Reassign Sitter | UC-45 | UC-46 | UC-38 |
| View Pet Sitter Dashboard | UC-46 | UC-47 | UC-83 |
| Request Booking Change | UC-47 | UC-48 | UC-84 |
| Approve Booking Change | UC-48 | UC-49 | UC-85 |
| Cancel Booking or Visit | UC-49 | UC-50 | UC-39 |
| Confirm Care Instructions | UC-50 | UC-51 | UC-40 |
| Confirm Handover | UC-51 | UC-52 | UC-41 |
| Check In | UC-52 | UC-53 | UC-42 |
| Check Out | UC-53 | UC-53 | UC-43 |
| Complete Visit Checklist | UC-54 | UC-54 | UC-44 |
| View Care Report | UC-55 | UC-55 | UC-45 |
| Report Incident | UC-56 | UC-56 | UC-47 |
| View Incidents | UC-57 | UC-57 | UC-86 |
| Resolve Incident | UC-58 | UC-58 | UC-48 |
| Pay for Booking | UC-59 | UC-59 | UC-49 |
| View Unpaid Bookings | UC-60 | UC-60 | UC-50 |
| Process Refund | UC-61 | UC-61 | UC-51 |
| Rate Visit | UC-62 | UC-62 | UC-87 |
| Submit Complaint | UC-63 | UC-63 | UC-52 |
| Handle Complaint | UC-64 | UC-64 | UC-53 |
| View Notifications | UC-65 | UC-65 | UC-88 |
| View Admin Dashboard | UC-66 | UC-66 | UC-54 |

## 85 mục màn hình theo Report 3

Trích tên/feature từ bảng 44; đây là tên trong đặc tả, có thể được ghép thành tab, modal hoặc khu vực trong cùng route của sản phẩm.

| STT nguồn | Screen Name | Feature |
| --- | --- | --- |
| 1 | Customer Registration | FE-01 Registration and Authentication |
| 2 | Login / Logout | FE-01 Registration and Authentication |
| 3 | Change Email or Phone Number | FE-01 Registration and Authentication |
| 4 | OTP Verification | FE-01 Registration and Authentication |
| 5 | Home Page | FE-02 Public Service Information |
| 6 | Service List | FE-02 Public Service Information |
| 7 | Service Details | FE-02 Public Service Information |
| 8 | Service Areas and Policies | FE-02 Public Service Information |
| 9 | Account Settings | FE-03 User Accounts and Customer Profiles |
| 10 | User List | FE-03 User Accounts and Customer Profiles |
| 11 | User Details | FE-03 User Accounts and Customer Profiles |
| 12 | Customer Profile | FE-03 User Accounts and Customer Profiles |
| 13 | Service Addresses and Home Access | FE-03 User Accounts and Customer Profiles |
| 14 | Pet List | FE-04 Pet Profiles |
| 15 | Pet Details | FE-04 Pet Profiles |
| 16 | Pet Sitter Application Form | FE-05 Pet Sitter Recruitment and Management |
| 17 | Pet Sitter Application List | FE-05 Pet Sitter Recruitment and Management |
| 18 | Pet Sitter Application Review | FE-05 Pet Sitter Recruitment and Management |
| 19 | Pet Sitter Earnings | FE-05 Pet Sitter Recruitment and Management |
| 20 | Pet Sitter Profile | FE-05 Pet Sitter Recruitment and Management |
| 21 | Pet Sitter List | FE-05 Pet Sitter Recruitment and Management |
| 22 | Pet Sitter Contracts | FE-05 Pet Sitter Recruitment and Management |
| 23 | Pay Period Statement | FE-05 Pet Sitter Recruitment and Management |
| 24 | Service Management | FE-06 Service and Policy Management |
| 25 | Service Price Configuration | FE-06 Service and Policy Management |
| 26 | System Settings | FE-06 Service and Policy Management |
| 27 | Create Booking | FE-07 Service Booking |
| 28 | Booking List | FE-07 Service Booking |
| 29 | Booking Details | FE-07 Service Booking |
| 30 | Customer Dashboard | FE-07 Service Booking |
| 31 | Visit Schedule | FE-08 Multiple-Visit Bookings |
| 32 | Visit Status Tracker | FE-08 Multiple-Visit Bookings |
| 33 | Working Hours Calendar | FE-09 Pet Sitter Availability |
| 34 | Day Off Request | FE-09 Pet Sitter Availability |
| 35 | Shift Schedule | FE-09 Pet Sitter Availability |
| 36 | Visit Board | FE-10 Assignment and Conflict Checking |
| 37 | Assign Pet Sitter | FE-10 Assignment and Conflict Checking |
| 38 | Staff Dashboard | FE-10 Assignment and Conflict Checking |
| 39 | My Assignments | FE-11 Acceptance and Reassignment |
| 40 | Reassign Pet Sitter | FE-11 Acceptance and Reassignment |
| 41 | Visit Details (Pet Sitter) | FE-11 Acceptance and Reassignment |
| 42 | Withdraw from Visit | FE-11 Acceptance and Reassignment |
| 43 | Pet Sitter Dashboard | FE-11 Acceptance and Reassignment |
| 44 | Request Booking Change | FE-12 Booking Changes and Cancellations |
| 45 | Cancel Booking / Visit | FE-12 Booking Changes and Cancellations |
| 46 | Visit Care Instructions | FE-13 Care Instructions and Handover |
| 47 | Handover Confirmation | FE-13 Care Instructions and Handover |
| 48 | Visit Check-in / Check-out | FE-14 Care Execution and Reporting |
| 49 | Visit Checklist and Photos | FE-14 Care Execution and Reporting |
| 50 | Care Report | FE-14 Care Execution and Reporting |
| 51 | Dog Walk Live Location | FE-14 Care Execution and Reporting |
| 52 | Report Incident | FE-15 Incident Handling |
| 53 | Incident List | FE-15 Incident Handling |
| 54 | Incident Details and Resolution | FE-15 Incident Handling |
| 55 | Booking Payment | FE-16 Payment Processing |
| 56 | Unpaid Bookings | FE-16 Payment Processing |
| 57 | Refund Processing | FE-17 Refund Processing |
| 58 | Rate Visit | FE-18 Ratings and Complaints |
| 59 | Submit Complaint | FE-18 Ratings and Complaints |
| 60 | Complaint Management | FE-18 Ratings and Complaints |
| 61 | Rate Product | FE-18 Ratings and Complaints |
| 62 | Product Ratings | FE-18 Ratings and Complaints |
| 63 | Notification Center | FE-19 Notifications |
| 64 | Admin Dashboard | FE-20 Admin Dashboard |
| 65 | Operational and Financial Reports | FE-20 Admin Dashboard |
| 66 | Audit Log | FE-20 Admin Dashboard |
| 67 | Product List | FE-21 Product Catalogue |
| 68 | Product Details | FE-21 Product Catalogue |
| 69 | Product Management | FE-21 Product Catalogue |
| 70 | Grooming Booking | FE-22 Shop Grooming Appointments |
| 71 | Grooming Appointments | FE-22 Shop Grooming Appointments |
| 72 | Grooming Work | FE-22 Shop Grooming Appointments |
| 73 | Grooming Pick-up and Payment | FE-22 Shop Grooming Appointments |
| 74 | Shopping Cart | FE-23 Online Product Orders and Delivery |
| 75 | Product Checkout | FE-23 Online Product Orders and Delivery |
| 76 | My Orders | FE-23 Online Product Orders and Delivery |
| 77 | Order Management | FE-23 Online Product Orders and Delivery |
| 78 | Faulty Product Claims | FE-23 Online Product Orders and Delivery |
| 79 | Sale Staff Dashboard | FE-23 Online Product Orders and Delivery |
| 80 | Counter Sale | FE-24 Counter Sales |
| 81 | Counter Booking | FE-24 Counter Sales |
| 82 | Supplier Management | FE-25 Suppliers and Stock |
| 83 | Goods Receipt | FE-25 Suppliers and Stock |
| 84 | Stock List | FE-25 Suppliers and Stock |
| 85 | Stock Adjustment | FE-25 Suppliers and Stock |
