# API hỗ trợ khách hàng và danh bạ cửa hàng

Base path `/api/v1/support`. Các phản hồi dùng envelope `{ data, meta }` và `Cache-Control: private, no-store`. Lỗi dùng `{ error, meta }`.

| Phương thức | Đường dẫn | Quyền | Kết quả |
| --- | --- | --- | --- |
| GET | `/directory` | Công khai | `contacts`, `branches`, `aiAvailable`. Danh bạ chưa công bố trả danh sách trống. |
| POST | `/chat` | Guest, Customer cùng origin | Câu trả lời từ kho hướng dẫn và địa chỉ công khai, giới hạn 12 lượt/phút theo IP. |
| GET | `/admin/directory` | Admin | Danh bạ, `version`, `updatedAt`. Phiên bản mặc định là 0. |
| PUT | `/admin/directory` | Admin với CSRF đúng origin | Công bố đồng thời toàn bộ kênh liên hệ và tối đa 12 địa điểm. |

Chat nhận `{ message, previousTopic?, useAi? }`. Tin nhắn giới hạn 500 ký tự UTF-16. Câu trả lời có `topic` (mã hoặc `null`), `title`, `text`, `note` tùy chủ đề, `details` (danh sách địa chỉ/giờ), và `actions: [{ href, label }]` lấy từ kho hướng dẫn. Khi `topic` là `services`, câu trả lời có thể kèm `serviceGroups: [{ label, names }]` gồm tối đa 6 nhóm, mỗi nhóm tối đa 3 tên dịch vụ. Dữ liệu lấy từ cùng nguồn công khai với `/api/v1/services`. `previousTopic` chỉ có tác dụng tham chiếu chủ đề đã biết, ví dụ khi hỏi tiếp “Xem ở đâu?”. `useAi` mặc định tắt. Chat từ phiên vận hành hợp lệ nhận 403. API công khai vẫn truy cập được như Guest.

Danh bạ ghi bằng `{ expectedVersion, contacts, branches }`. Các chuỗi liên hệ để trống nếu chưa công bố. `contacts` nhận `phone, email, zalo, facebook, tiktok, instagram`. Mỗi địa điểm cần `name, address` và có thể thêm `hours, mapUrl`. Tên địa điểm cần khác nhau. Link mạng xã hội và bản đồ dùng HTTPS với hostname cho phép theo từng trường. Khi bỏ một địa điểm trong lần lưu, địa điểm đó rời danh bạ công khai.

| Mã | Trường hợp |
| --- | --- |
| 401 | Chưa xác thực ở API Admin. |
| 403 | Sai vai trò, CSRF không đạt hoặc gọi chat từ origin khác. |
| 409 | Phiên bản đã đổi, kể cả hai phiên cùng công bố lần đầu. |
| 422 | Trường không hợp lệ hoặc vượt giới hạn. |
| 429 | Hết lượt theo IP. |

Danh bạ công khai bỏ metadata quản trị. Bản ghi chỉ lưu tài khoản sửa gần nhất và thời điểm sửa. Số điện thoại/email ở đây là thông tin **công khai của doanh nghiệp**. Hộp thư nhận biểu mẫu liên hệ vẫn được cấu hình riêng phía máy chủ.

Xem [thiết kế và hướng dẫn vận hành](../reports/storefront-support.md) và [ca kiểm thử](../testing/storefront-support.md).
