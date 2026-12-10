# UC89 — nghiệm thu sửa hai P2 về thanh toán grooming

- Source: [a5b003ab](https://github.com/ngocthanhhx7/SEP490_G101_FALL2026/commit/a5b003ab39253d99e739d3e97e038655f8535d25), đã đồng bộ develop fe4bbf9c.
- Ngày nghiệm thu: 05/12/2026 (giờ Việt Nam); Chrome desktop 1440px, role Admin đăng nhập thủ công. GET /api/v1/me trả 200 và roles ADMIN.
- Runtime local, MongoMemoryReplSet mới; không dùng dữ liệu VPS hoặc provider thật. Tiền mặt nhiều lần và tip được ghi bằng `createGroomingHandBack().recordCashPayment` của UC60 trên fixture pet READY; counter prepaid, receipt VietQR thành công và receipt đến muộn dùng shape tổng hợp theo hợp đồng lưu trữ hiện hành. Không khẳng định đã giao dịch qua payOS thật.
- Browser dùng màn /admin/reports và API thật (không mock response). Các khoảng ngày ISO được kiểm tra ở cả UI và API. Native date input trong Chrome dùng MM/DD/YYYY theo locale máy; JSON lưu YYYY-MM-DD và bảng hiển thị ngày theo giờ Việt Nam.

| Khoảng ngày (Việt Nam) | Dòng thu | Đã thu (VND) | Tip (VND) | Hoàn ghi nhận (VND) | Ảnh |
| --- | ---: | ---: | ---: | ---: | --- |
| 02/12 | 2 | 500000 | 0 | 0 | [Ngày 02](01-dec02.png) |
| 04/12 | 6 | 940000 | 170000 | 10000 | [Ngày 04](02-dec04.png) |
| 02–04/12 | 8 | 1440000 | 170000 | 10000 | [Tổng quan](03-dec02-to-dec04.png), [đủ 8 dòng](04-all-eight-rows.png) |

## Đối chiếu yêu cầu reviewer

| Fixture | Kỳ vọng và kết quả browser/API |
| --- | --- |
| GR-UC60-MULTI | 300000 ngày 02/12, 100000 ngày 04/12; 2 dòng riêng, tổng 400000 khi chọn cả kỳ; không gán tổng vào ngày mới nhất |
| GR-UC60-TIP | Dịch vụ 300000 + tip 50000 = 350000, tip chỉ tính một lần |
| GR-UC60-LARGE-TIP | Dịch vụ 10000 + tip 50000 = 60000, không lỗi khi tip lớn hơn dịch vụ |
| GR-UC60-PREPAID / basket-uc96 | Trả trước 200000 ngày 02/12; thu thêm dịch vụ 50000 + tip 20000 = 70000 ngày 04/12; tổng 270000, không cộng lại prepaid |
| GR-UC60-QR | Receipt 350000 gồm tip 50000 và receipt đến muộn riêng 10000 cần đối soát; hoàn ghi nhận 10000; không gộp hai khoản |

Toàn bộ 3 kịch bản chạy thành công, từng mã tham chiếu, số tiền, tip, số dòng
và tổng thu/hoàn trên DOM khớp API; không tràn ngang ở viewport 1440.
[JSON kết quả](results.json) chứa dữ liệu trả về và số liệu đọc từ DOM, không chứa thông tin phiên bí mật.
Lần chạy đầu assertion so chuỗi đơn vị tiền bị PowerShell chuyển ký tự đ thành ?;
đã đổi sang so giá trị số và chạy lại thành công, không sửa source ứng dụng.

## Regression

- Backend `fe20-operational-reports.test.js`: 37/37 (9 test mới, gồm gọi writer UC60 thật, lọc từng ngày, tip lớn hơn dịch vụ, counter prepaid, phân trang, legacy và kiểm tra receipt trùng trên fixture tương thích).
- Backend `grooming-appointments.test.js` và `customer-tier.test.js`: 109/109.
- Frontend `OperationalReportsPage.test.jsx`: 15/15; lint backend/frontend, architecture và frontend build đạt.
- Kiểm tra mirror receipt payOS trùng reference là test tương thích trên collection test, không phải bản ghi do writer UC60 mới tạo; validator hiện hành không cho VERIFIED payOS không có bookingId. Browser dùng dữ liệu hợp lệ với validator, không tắt validator.
- R3 03/12 trang 331, R4 mục 16.6: báo cáo Admin dạng bảng, theo ngày ghi tiền, gồm tip shop. Không thay đổi UI, UC60 writer, tier, giá hay cấu hình production. Không commit script demo.
