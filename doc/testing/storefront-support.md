# Kiểm thử trợ lý PawWorld và danh bạ

Chạy trên MongoDB replica set tạm với tài khoản giả lập. Dữ liệu được tạo riêng cho từng lần kiểm thử.

```powershell
npm --prefix backend run check:architecture
npm --prefix backend run lint
npm --prefix backend test -- --selectProjects integration storefront-support.test.js
node backend/scripts/database/inventory-storage-profiles.js --verify
npm --prefix frontend run lint
npm --prefix frontend test -- AdminSystemSettingsPage PublicContactAbout PublicShell PublicPolicies PublicHome PublicServicePages ProductShop ProductTierCheckout
npm --prefix frontend run build
```

## Kết quả kiểm tra cục bộ

- 34 ca backend qua trên 3 suite tích hợp, gồm 16 ca trợ lý/danh bạ và hồi quy liên hệ/cấu hình hệ thống. 120 ca frontend qua trên 8 suite liên quan. Architecture, lint hai package, build frontend và kiểm kê storage đều đạt.
- Chrome với API thật và MongoDB 8.0.34 cô lập qua luồng Guest desktop 1440 × 900 và mobile 390 × 844, đồng thời kiểm Admin công bố, Admin lỗi URL ở mobile, Customer mở đơn mua và giới hạn theo vai trò. Kịch bản Customer giả lập 429 một lần trên trình duyệt rồi gửi lại vào API thật. Giới hạn IP được kiểm bằng test API riêng.
- Nghiệm thu trên môi trường thử riêng. Gemini thật và các liên kết doanh nghiệp thật phụ thuộc cấu hình trước khi bật trên EC2.

## Hồi quy hội thoại của Pô

Khi khách hỏi “bên bạn có những dịch vụ gì”, Pô hiển thị tên dịch vụ theo nhóm từ danh mục công khai. Thử “Còn mèo thì sao?” sau câu đó, “Có dịch vụ gì tại nhà?” và “Mình muốn đặt lịch tắm cho mèo” để kiểm ngữ cảnh và ý định đặt lịch. Kiểm cả khi tắt danh mục và khi nguồn dữ liệu lỗi. Ca này chạy với Gemini tắt và có đồng ý dùng Gemini.

| Mã | Câu nhập hoặc thao tác | Kỳ vọng |
| --- | --- | --- |
| PO-01 | Khách mở trang chủ và mở trợ lý bằng nút hình Corgi | Linh vật Corgi tải được ở nút và đầu hộp thoại. Desktop/mobile không tràn ngang. Escape trả focus về nút mở. |
| PO-02 | “Xin chào”, “Bạn là ai?”, “Bạn tên gì?” | Pô giới thiệu bằng câu đã duyệt, kể cả khi chưa chọn Gemini. |
| PO-03 | “bạn có thể làm được gì nào”, “Pô giúp mình được gì?” | Nêu cụ thể các tác vụ. Hiện nút gợi ý để chọn ngay. |
| PO-04 | “Mình muốn đặt lịch tắm cho chó”, rồi “Vậy giá bao nhiêu?” | Câu sau dùng chủ đề đặt lịch, dẫn về trang dịch vụ và hướng dẫn kiểm giá ở đó. |
| PO-05 | Hỏi câu mơ hồ khi bỏ chọn và khi chọn Gemini | Chỉ gửi từ khóa đã lọc khi đồng ý. Khi chưa tìm được câu phù hợp thì có nút gợi ý để tiếp tục. |
| PO-06 | Gửi câu ngoài phạm vi và giả lập mạng lỗi hoặc 429 | Câu ngoài phạm vi có đường quay lại hỗ trợ. Lỗi giữ bản nháp, có thể gửi lại. |
| PO-07 | Đợi gợi ý cạnh launcher, sau đó mở và đóng Pô | Bong bóng hiện ngắn và tự ẩn. Sau khi đã mở Pô, gợi ý không hiện lại trong phiên giao diện. |
| PO-08 | Trên màn hình nhỏ, mở **Các kênh liên hệ nhanh** và nhấn Escape | Nhóm liên hệ thu gọn mặc định. Khi mở có thể Tab đến các kênh. Escape thu lại và trả focus về nút. Icon Facebook đủ lớn. |

Trước sửa, Chrome mobile trên production trả HTTP 200 nhưng topic rỗng và cùng câu hỏi lại cho “Bạn là ai?” và “bạn có thể làm được gì nào”, dù đã chọn Gemini. Khi nghiệm thu release, lặp lại hai câu đó trên URL công khai, rồi chạy trọn hội thoại thật cho cả trạng thái chưa đồng ý và đã đồng ý. Ghi riêng phản hồi provider với ca FAQ.

## Ma trận nghiệm thu

| Mã | Vai trò | Thao tác | Kỳ vọng |
| --- | --- | --- | --- |
| CHAT-01 | Guest | Mở trợ lý, chọn **Đặt dịch vụ**, sau đó hỏi “Xem ở đâu?” | Tiêu đề in đậm, ghi chú in nghiêng, phản hồi tiếp theo giữ chủ đề và liên kết đúng. |
| CHAT-02 | Guest | Chọn **Thú cưng không khỏe** | Icon hiển thị, hướng tới bác sĩ thú y, không có chẩn đoán hay liều thuốc. |
| CHAT-03 | Customer | Hỏi cách xem đơn, mở liên kết đã trả | Đến Đơn mua hàng. Quyền và dữ liệu xác minh bởi trang Đơn mua hàng. |
| CHAT-04 | Customer | Giả lập 429 hoặc mất mạng, gửi lại | Có thông báo, bản nháp giữ nguyên và gửi lại được sau khi phục hồi. |
| CHAT-05 | Guest | Kiểm tra 500/501 ký tự, origin khác, dữ liệu thừa | API từ chối payload vượt giới hạn/sai cấu trúc và yêu cầu khác origin. |
| CHAT-06 | Admin / Staff / Sale Staff / Pet Sitter | Mở trang phù hợp vai trò và gửi chat từ phiên đã xác thực | Không xuất hiện launcher. Yêu cầu chat từ phiên hợp lệ của vai trò vận hành nhận 403. |
| CHAT-07 | Guest | Nhập HTML dưới dạng tin nhắn hoặc hỏi trợ lý về dữ liệu nội bộ | Tin nhắn hiển thị như văn bản và kết quả chỉ dùng câu trả lời/đường dẫn theo danh sách cho phép. |
| CHAT-08 | Guest | Chat có và không có đồng ý Gemini với câu hỏi mơ hồ | Không gọi provider nếu thiếu đồng ý. Provider chỉ nhận từ khóa đã lọc và mã chủ đề. |
| CHAT-09 | Guest | Giả lập provider trả mã lạ, lỗi hoặc đạt giới hạn | Nhận hướng dẫn fallback. Không có dữ liệu hay URL do provider tạo. |
| CHAT-10 | Guest | Mở bằng Enter, đi qua các điều khiển bằng Tab, nhấn Escape ở desktop/mobile | Dialog giữ bàn phím, đóng và trả focus đúng launcher. Không tràn ngang. |
| LOC-01 | Admin | Công bố một hoặc nhiều cửa hàng, giờ mở cửa và link đã xác minh | Danh bạ, thanh liên hệ và phản hồi địa chỉ chat hiển thị dữ liệu mới sau khi tải lại hoặc gửi câu hỏi tiếp. |
| LOC-02 | Guest | Mở Google Maps, Zalo, Facebook và nút lên đầu | Điều hướng theo URL công khai. Nút lên đầu xuất hiện sau khi cuộn và đưa focus về nội dung chính. |
| LOC-03 | Admin | Hai phiên lưu cùng phiên bản, cả lần tạo đầu tiên và cập nhật | Một phiên lưu, phiên còn lại nhận 409, dữ liệu không bị ghi đè. |
| LOC-04 | Admin | Nhập hostname khác nền tảng, tên chi nhánh trùng, hoặc hơn 12 địa điểm | Dữ liệu bị từ chối. Bản đã công bố vẫn giữ nguyên. |
| LOC-05 | Guest / Customer / Staff / Sale Staff / Pet Sitter | Đọc và ghi API Admin hoặc gửi yêu cầu Admin thiếu CSRF | API Admin trả 401 hoặc 403 theo trường hợp. |
| LOC-06 | Guest | Mở danh bạ trống hoặc khi API không phản hồi | Có trạng thái tương ứng. Biểu mẫu liên hệ và trợ lý cơ bản vẫn có thể dùng khi các API tương ứng hoạt động. |
| LOC-07 | Guest / Customer | Từ đầu trang Liên hệ, chọn **Xem cửa hàng và chi nhánh**. Thử mở thẳng URL có #storefront-directory trên mobile. | Giữ tìm trợ giúp ở đầu trang, cuộn đúng danh bạ, địa chỉ và kênh trực tiếp tách rõ. Chỉ đường, gọi, email, mạng xã hội và viết lời nhắn hoạt động trên desktop/mobile. |

Các ca tự động dùng fixture tổng hợp và mock provider có trong [bộ tích hợp](../../backend/tests/integration/storefront-support.test.js). Khi chỉnh kho hướng dẫn, bổ sung câu hỏi theo cách nói mới, phiên bản có/không dấu, câu hỏi nối tiếp, câu lạc chủ đề và ghi kỳ vọng mã chủ đề/đường dẫn. Đánh giá Gemini thật trên tập câu hỏi tổng hợp riêng trước khi bật. Bản mô phỏng không đo chất lượng model thật.

Khi lưu bằng chứng trình duyệt, ghi SHA hoặc hash bản diff, URL local, viewport, vai trò, các thao tác và kết quả. Có thể đính kèm ảnh với thông tin giả lập. Ghi riêng ca giả lập mạng và ca gọi backend/MongoDB thật. Không ghi cookie, OTP hay khóa provider.
