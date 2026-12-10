# UC25 — nghiệm thu dropdown không có mũi tên

- Source: [a10fb0b1](https://github.com/ngocthanhhx7/SEP490_G101_FALL2026/commit/a10fb0b18a60d8fc1ba6aa0a4e0b0f86f840273a); production build index-DLNB83qd.css / index-CorJ9Syf.js.
- Ngày 05/12/2026, giờ Việt Nam; phiên Customer đăng nhập thủ công, /api/v1/me trả 200 và CUSTOMER. Runtime 127.0.0.1:4495, MongoMemoryReplSet mới, dữ liệu tổng hợp, không dùng VPS hay provider thật.
- Chrome viewport 1440px và 390px. Đo CSS thực tế bằng getComputedStyle; thao tác click/change DOM và keydown mô phỏng, không phải phím vật lý hoặc mobile thật. Các lần phát phím qua CDP ban đầu không hoàn tất, nên không ghi nhận Enter hoặc native keyboard selection là browser PASS. Unit test kiểm tra riêng keyboard của listbox, bao gồm focus và Escape. Không thay đổi CSS để tạo ảnh.

| Kiểm tra | Desktop | Mobile |
| --- | --- | --- |
| Dropdown đóng, không có chevron | [Ảnh](desktop-01-home-closed.png) | [Ảnh](mobile-01-home-closed.png) |
| Dropdown mở, giữ dấu check và focus | [Ảnh](desktop-02-pet-open.png) | [Ảnh](mobile-02-pet-open.png) |
| Chọn địa chỉ đón trả, không có mũi tên native | [Ảnh](desktop-04-pickup.png) | [Ảnh](mobile-04-pickup.png) |

## Kết quả

- Cả hai viewport: pseudo-element ::after content = none, background-image = none, transform = none; trigger không có SVG, aria-expanded chuyển đúng trạng thái. Giữ label và aria-haspopup=listbox.
- ArrowDown mở listbox, End chuyển focus từ Milo sang Miu, click chọn Miu, Escape đóng và trả focus về trigger; click chọn lại Milo. Outline focus của option hiển thị solid 2.4px. Dấu check chỉ ở option đã chọn.
- Select địa chỉ HOME và địa chỉ pickup FACILITY: appearance = none, background-image = none, chiều cao 46.3125px; chọn Nhà demo qua change event thành công, giữ focus. Pickup đọc báo giá 2 km / 20.000đ từ fixture.
- Trigger đạt ít nhất 44px; các viewport không tràn ngang (1440/1425, 390/390). Không có select địa điểm nhiều lựa chọn trên hai dịch vụ cố định HOME và FACILITY của fixture; rule CSS áp dụng cho mọi select trong booking-compose. Không tạo booking mới trong đợt này.
- [JSON kết quả DOM/CSS](results.json). 6 ảnh chụp trực tiếp từ browser; ảnh pickup mobile chụp lại viewport sau khi scroll đến select để tránh sticky header che nội dung. Không commit harness local.

## Regression

Frontend 100/100 qua uc25-single-pet-layout, service-booking, booking-checkout, shop-grooming; backend booking-checkout 70/70; frontend lint/build, backend architecture và git diff --check đạt. Build có cảnh báo kích thước bundle như trước.

Chỉ sửa CSS ở UC25, không sửa flow nghiệp vụ hoặc dữ liệu. MSG162 hậu thanh toán giả lập vẫn có giới hạn nghiệm thu ghi ở [evidence trước](../layout-review/README.md); đợt này không thực hiện thanh toán.
