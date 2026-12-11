# Trợ lý PawWorld và địa chỉ cửa hàng

## Phạm vi và thao tác

- Guest và Customer mở **Hỏi PawWorld** trên trang công khai hoặc khu vực khách hàng tương ứng. Chọn câu hỏi gợi ý hoặc nhập tiếng Việt. Trợ lý trả tiêu đề đậm, ghi chú nghiêng, biểu tượng, chi tiết có cấu trúc và liên kết dạng nút. Escape đóng trợ lý. Nút **Cuộc trò chuyện mới** xóa phiên đang xem.
- Admin mở **Cấu hình hệ thống → Liên hệ và cửa hàng**. Nhập điện thoại, email, Zalo, Facebook, TikTok và Instagram công khai. Thêm mỗi cửa hàng hoặc chi nhánh với tên, địa chỉ, giờ và Google Maps nếu có. **Lưu và công bố** cập nhật đồng thời. Khi hệ thống báo bản mới, Admin có thể tải bản đã công bố rồi áp dụng lại chỉnh sửa.
- Trang **Liên hệ** hiển thị danh bạ và nút chỉ đường. Thanh bên cung cấp gọi điện, Zalo, Facebook, địa chỉ cửa hàng và nút lên đầu khi đã cuộn. Footer lấy các mạng xã hội từ danh bạ đã công bố. Thanh toán nhận tại cửa hàng có đường dẫn tham khảo danh bạ. Lựa chọn điểm nhận, phân tồn kho theo chi nhánh và lịch phục vụ theo chi nhánh thuộc các hợp đồng nghiệp vụ khác.
- Nội dung khởi tạo có đặt dịch vụ, xem lịch hẹn, mua sản phẩm, xem đơn, chính sách đổi trả/báo lỗi, địa chỉ và giờ mở cửa, liên hệ, thêm hồ sơ thú cưng và hướng dẫn liên hệ bác sĩ thú y. Cập nhật nội dung trong [kho hướng dẫn](../../backend/src/services/support/support-knowledge.js) cùng ca kiểm thử tương ứng.

## Luồng xử lý và giới hạn

1. Express xác minh origin, phiên nếu có, giới hạn theo IP và kiểm tra cấu trúc JSON. Dữ liệu danh bạ cần quyền Admin và CSRF. Tin nhắn là văn bản thuần, dài tối đa 500 ký tự.
2. Backend chuẩn hóa tiếng Việt có dấu/không dấu, tìm chủ đề trong kho nhỏ đã kiểm soát và nhận diện câu hỏi tiếp theo dựa trên chủ đề ngay trước đó. Guest và Customer đều sử dụng các trang nghiệp vụ hiện có để thực hiện tác vụ. Trợ lý cung cấp hướng dẫn, điều hướng và địa chỉ có sẵn.
3. Khi phiên bản triển khai đã bật Gemini và người dùng chọn đồng ý, yêu cầu mơ hồ có ít nhất hai từ thuộc danh sách hỗ trợ mới được gửi qua Gemini. Backend gửi tối đa 40 từ khóa thuộc danh sách này và một mã chủ đề đã xác minh. Nội dung tin nhắn gốc, ID tài khoản, dữ liệu thú cưng và địa chỉ cửa hàng không vào payload provider. Từ khóa vẫn có thể phản ánh điều người dùng đang quan tâm.
4. Backend chỉ nhận một mã chủ đề hợp lệ từ provider. Tiêu đề, nội dung và hành động được dựng lại từ kho nội dung. Khi provider lỗi, hết hạn mức hoặc chưa có chủ đề phù hợp, trợ lý xin thông tin rõ hơn hoặc dẫn tới Liên hệ. Trợ lý không có quyền tra hồ sơ riêng hay gọi công cụ ghi dữ liệu. Nội dung thú y dừng ở hướng liên hệ bác sĩ, tránh chẩn đoán hoặc kê thuốc.
5. Frontend dùng phần tử ngữ nghĩa `strong`, `em`, danh sách và liên kết nội bộ được duyệt. Văn bản từ người dùng và tên cửa hàng được React xử lý như text. Tối đa 8 lượt hoàn tất lưu trong bộ nhớ giao diện. Phiên đăng nhập đổi, trang tải lại hoặc chọn cuộc trò chuyện mới sẽ mất đoạn hội thoại. Backend không ghi transcript. Log provider chỉ ghi kết quả phân loại và thời gian.

Kho hướng dẫn nhỏ có truy hồi theo cụm từ và mã chủ đề. Bản này có thể cập nhật trực tiếp theo thay đổi về cách dùng website. Những câu hỏi cá nhân, chính sách chi tiết và giá hiện tại được chuyển đến màn hình nghiệp vụ có dữ liệu nguồn. Cách giới hạn quyền và đầu ra bám theo các hướng dẫn phòng prompt injection, xử lý đầu ra và kiểm soát tài nguyên. [OWASP GenAI Security](https://genai.owasp.org/llmrisk/llm01-prompt-injection/)

## Dữ liệu và phát hành

- MongoDB lưu một tài liệu `_id: "public"` trong `storefrontdirectories`. Đọc trực tiếp bằng index `_id`. Ghi dùng compare-and-set theo `_id` và `version`, write concern majority, giới hạn tối đa 12 địa điểm. Trước lần công bố đầu tiên, kho trống. Không cần backfill.
- Provision trên bản phục hồi cô lập qua quy trình deploy hiện có. So khớp manifest storage, thử tạo/cập nhật/xung đột với dữ liệu giả và kiểm tra bản rollback có thể đọc các collection cũ. Khi rollback mã, giữ collection danh bạ để lần triển khai sau có thể dùng lại phần công bố đã lưu.
- Chat cơ bản chạy khi chưa cấu hình Gemini. Provider tùy chọn dùng `SUPPORT_GEMINI_ENABLED`, `SUPPORT_GEMINI_MODEL`, `SUPPORT_GEMINI_API_KEY`. Dùng key chuyên biệt trên backend và model Gemini đã xác minh hỗ trợ structured JSON. Khi bật, bộ phân loại có deadline 4,5 giây, tối đa 2 lượt đồng thời và 60 lượt mỗi giờ cố định theo tiến trình. Giới hạn theo tiến trình đặt lại khi khởi động, cần thiết lập quota/budget phía provider khi chạy thực tế. [Gemini generateContent](https://ai.google.dev/api/generate-content)
- Trước khi bật Gemini trên EC2, xác nhận quota, dùng câu hỏi giả lập để đo chất lượng và thời gian, xác minh payload từ khóa, kiểm 401/429/timeout và bản trả về rỗng. Khi cần ngắt riêng provider, đặt `SUPPORT_GEMINI_ENABLED=false` và kích hoạt release theo quy trình EC2. Theo dõi mã lỗi provider, độ trễ, tỷ lệ câu trả lời theo hướng dẫn và tần suất fallback qua ca kiểm thử.

Xem [hợp đồng API](../api/storefront-support.md), [ca kiểm thử](../testing/storefront-support.md) và [hướng dẫn môi trường EC2](../deployment/ec2-environment-guide.md).
