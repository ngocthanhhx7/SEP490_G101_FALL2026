# UC-11 và UC-15 — Kiểm tra hồ sơ và tuổi thú cưng

Ngày 12/12/2026, nhánh `feature/uc11-customer-profile`, phiên bản `8bd50a15830ad3982f6bd2b864b0e47e5624076c` (PR #868).

## UC-11 — Đối chiếu bản đã thử

Báo cáo trước khi push ghi nhận `/account/profile` dùng `index-Do9Re6dY.js` trên Chrome 158.0.8127.108 headless, Windows, ở 1440 × 1000 và 390 × 844. Chạy `npm.cmd run build` trong `frontend/` trên phiên bản trên bằng Vite 8.3.4 thành công và tạo cùng tên bundle có hash. Lần này chỉ đối chiếu bundle, chưa chạy lại luồng profile hoặc xác minh backend của lần trước.

## UC-15 — Customer sửa thú cưng có tuổi 0 từ dữ liệu cũ

Chạy `CustomerPetsPage` trên Windows bằng ChatGPT in-app browser (không hiển thị phiên bản engine), Vite local tại `127.0.0.1:5174`. Fixture tạm giả lập phiên Customer và API trong bộ nhớ. Mỗi ca bắt đầu với thú cưng Mây, `ageMonths: 0`, `version: 3`. Sau khi sửa, chọn xác nhận thông tin rồi bấm “Lưu thú cưng”.

| Thao tác | Kết quả thực tế ở cả hai viewport | 1440 × 1000 | 390 × 844 giả lập |
| --- | --- | --- | --- |
| Chỉ đổi tên thành Mây mới, giữ nguyên trường tuổi | Hiện “Đã lưu thú cưng.” và thẻ Mây mới ghi “0 tháng tuổi”. API nhận đúng một lần lưu với `ageMonths: 0`. | Đạt | Đạt |
| Xóa tuổi rồi nhập lại `0` | Hiện “Tuổi ước tính phải ít nhất 1 tháng và không vượt quá 600 tháng.” ngay dưới trường tuổi. Trường nhận focus và có `aria-invalid=true`. Không gọi API lưu. | Đạt | Đạt |

Kết quả xác minh UI và dữ liệu gửi tới API giả lập. Chưa kiểm tra ghi dữ liệu vào MongoDB thật.

Chạy trong `frontend/` với các ca hồi quy ở [CustomerCarePage.test.jsx](../../frontend/tests/integration/CustomerCarePage.test.jsx) và [CustomerProfilePage.test.jsx](../../frontend/tests/integration/CustomerProfilePage.test.jsx), cả 2 suite đạt, 70/70 tests đạt.

```powershell
npm.cmd test -- --runTestsByPath tests/integration/CustomerCarePage.test.jsx tests/integration/CustomerProfilePage.test.jsx --silent
```
