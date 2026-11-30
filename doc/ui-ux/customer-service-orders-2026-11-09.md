# Đơn chăm sóc dễ nhận biết

Quyết định ngày 09/11/2026 theo phản hồi và ảnh của chủ dự án.

## Vấn đề và căn cứ UX

Mã MongoDB dài đang là tiêu đề duy nhất; tên dịch vụ nằm dưới, thiếu thú cưng/lịch và nút chi tiết khó nhận biết. Liên kết `/services?booking=...` mở danh mục, không render đơn nên khách không xem được chi tiết.

NN/g khuyến nghị cung cấp ngữ cảnh để người dùng nhận ra nội dung thay vì phải nhớ mã: [Memory Recognition and Recall](https://www.nngroup.com/articles/recognition-and-recall/). Hướng dẫn [Status Trackers and Progress Updates](https://www.nngroup.com/articles/status-tracker-progress-update/) nhấn mạnh khả năng tự xem tiến độ giao sản phẩm/dịch vụ. Đây là nghiên cứu UX tham khảo; không phải bằng chứng nghiên cứu trực tiếp khách hàng PawWorld.

Áp dụng: tên dịch vụ làm tiêu đề; thêm tên thú cưng, lịch đã đặt, số buổi và tổng tiền từ máy chủ. Mã tra cứu là thông tin phụ. Trạng thái có mô tả bước tiếp theo, không chỉ màu sắc. Nút link Xem chi tiết nền trắng có viền, cùng hàng và chiều cao với nhãn trạng thái, có focus bàn phím và nhãn phân biệt từng đơn. Mobile tự xuống hàng khi cần.

## Trang chi tiết và dữ liệu

Route Customer-only `/account/bookings/:bookingId` mở trong account shell và giữ menu Đơn chăm sóc active. Trang có nút về danh sách, thông tin đơn, lịch từng buổi và thú cưng, người chăm sóc đã nhận ca, tiến độ thực hiện, trạng thái thanh toán và các thao tác hiện có (thanh toán, đề xuất lịch, theo dõi, đánh giá) khi đúng điều kiện. Không tạo lịch sử tiến độ hoặc người chăm sóc giả khi chưa có dữ liệu.

API list bổ sung projection từ snapshot đã lưu; không đổi index, thứ tự cursor, ownership hay dữ liệu lịch sử. Detail đọc tên thú cưng trong snapshot và tên sitter đã phân công qua `_id`; không trả liên hệ, hồ sơ ứng tuyển, private access notes hoặc chi tiết y tế. Không tính lại tiền, trạng thái thanh toán hoặc sửa điều kiện provider. Trường thiếu ở đơn cũ hiện hướng dẫn xem chi tiết/chưa có thông tin.

Không có migration hoặc DDL. Giữ tương thích query xác nhận sau checkout. Chỉ triển khai reviewed main sau CI và review độc lập; rollback source không yêu cầu restore dữ liệu. Browser verification chưa thực hiện vì Work settings tắt local browser; kiểm thử tự động không thay thế nghiệm thu trực quan.

## Cập nhật giao diện UC-28 (30/11/2026, local preview)

Thống nhất hai mục sidebar "Chăm sóc của bạn" và "Đơn chăm sóc" thành một mục **Đơn chăm sóc** ở `/account/bookings`. Màn desktop `/customer` chuyển hướng đến danh sách thống nhất, màn mobile giữ `/customer` làm Trang chủ riêng. Mobile `/account/bookings` không còn thay đổi giữa lịch buổi và danh sách đơn theo `?view=orders`; liên kết cũ vẫn mở đúng danh sách đơn. Mobile tab "Lịch hẹn" được đổi nhãn "Đơn chăm sóc".

Trang mới tái sử dụng tổng quan buổi sắp tới, số đơn còn hạn trả trước, lịch grooming kèm hủy đặt hẹn, và danh sách booking có tên dịch vụ, thú cưng, ngày, số buổi, tổng tiền, trạng thái, xem chi tiết. Lọc nhóm (`all`, `upcoming`, `payment`, `ongoing`, `history`) và khoảng ngày qua backend trước khi phân trang; ngày lọc ở đây là snapshot lịch lúc đặt, không phải lịch thay đổi sau điều phối. Tên pet đọc snapshot lúc booking, fallback `care.pets` cho lịch cũ; không suy đoán nếu thiếu.

Thanh toán trả trước dùng chung `BookingPaymentAction` ở cả card danh sách và giá/chi tiết, chỉ hiện khi `paymentMode=PREPAY`, `state=AWAITING_PAYMENT`, `paymentState=UNPAID` và deadline còn hạn. Dùng lệnh payOS hiện có và Idempotency-Key; không xác nhận thanh toán bằng query return URL. Chưa triển khai thanh toán trả sau từ danh sách khi hóa đơn chưa có backend. Đã kiểm tra runtime local desktop/mobile không tràn ngang và có tên pet trong toàn bộ các card của tài khoản test; không chạy giao dịch payOS thật vì cơ sở dữ liệu local không có booking trả trước còn hạn.
