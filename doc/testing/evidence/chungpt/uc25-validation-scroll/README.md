# UC25 — Cuộn đến trường lỗi khi xem báo giá

- Chỉ bật điều hướng lỗi trên giao diện singlePetLayout (UC25).
- Khi submit không hợp lệ, focus trường lỗi và cuộn đến vùng nhìn thấy. Với
  ngày giờ hoặc địa điểm của buổi khác, chọn đúng buổi trước khi focus.
- Số buổi quá giới hạn vẫn bị chặn lấy báo giá; lỗi hiển thị ngay cạnh trường.
  Các lỗi có thể sửa được không còn vô hiệu hóa nút xem báo giá; nợ grooming
  và các trạng thái đang xử lý vẫn giữ chặn như trước. Không bỏ validation.
- Native constraint validation giữ nguyên; lỗi count=0 cũng được cuộn đúng.
- Chrome thật với API fixture: 15/15 ca PASS, 5 ca ở mỗi width 1440/390/320.
  results.json ghi vị trí cuộn trước/sau, kích thước viewport và focus.
  15 ảnh là bằng chứng browser fixture, không phải E2E backend thật.
- Jest: 6 suites, 140/140 PASS (gồm UC25, lịch dùng chung, UC29 và grooming).
  ESLint và Vite build PASS.
- Không sửa ba component lịch dùng chung, không sửa backend/DB/API.
