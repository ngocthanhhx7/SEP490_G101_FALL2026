# UC-76 — Browser evidence for PR #716

- Source nghiệm thu: [6721d638](https://github.com/ngocthanhhx7/SEP490_G101_FALL2026/commit/6721d6389539367951fc2e67e4dce52b1b47392c).
- Ngày: 04/12/2026. Chrome đăng nhập Admin thực tế qua UI; frontend build và backend đúng source; MongoDB replica set cô lập, dữ liệu tổng hợp, không chuyển tiền thật.
- [PR #716](https://github.com/ngocthanhhx7/SEP490_G101_FALL2026/pull/716) · [CI source 6/6](https://github.com/ngocthanhhx7/SEP490_G101_FALL2026/actions/runs/47303984120).
- Harness local: node uc76-e2e-real.cjs; node uc76-e2e-continue.cjs; node uc76-e2e-permissions.cjs. Thao tác browser thật, đọc lại phản hồi API; không mock API hay inject phiên. Harness và script demo không được commit.
- Bằng chứng liên quan đến source 6721d638. Commit tài liệu chỉ bổ sung evidence; CI phải chạy lại trên head mới.

| Kiểm tra | Bằng chứng |
| --- | --- |
| Kiểm tra trước lập phiếu, bắt buộc đối chiếu KPI/tạm ứng | [Ảnh](01-review-required.png) |
| Bản nháp đã đối chiếu lại sau đổi nguồn | [Ảnh](02-reviewed.png) |
| Hủy phiếu tháng 10 để thay đổi nguồn | [Ảnh](03-source-change-october-void.png), [API](source-change-october.json) |
| Chặn lưu bản nháp cũ, không thêm phiếu | [Kết quả assertion](stale-rejected.json), [bảng vẫn có 2 phiếu](04-source-changed-rejected.png) |
| Lập phiếu tháng 11 | [Ảnh](05-prepared.png), [PREPARED v0](prepared-for-void.json) |
| Duyệt | [Ảnh](06-approved.png), [APPROVED v1](approved-for-void.json) |
| Hủy chưa chi | [Ảnh](07-voided.png), [VOIDED v2](voided.json) |
| Lập lại cùng kỳ, duyệt | [PREPARED v0](prepared-for-payment.json), [Ảnh duyệt](08-approved-for-payment.png), [APPROVED v1](approved-for-payment.json) |
| Ghi nhận chi trả | [Ảnh](09-paid.png), [PAID v2](paid.json) |
| Danh sách cuối | [Ảnh](10-final-table.png), [Ảnh xác nhận phiên Admin](11-admin-final.png), [API](final-statements.json) |
| Quyền Admin/Guest | [Kết quả 6 API: 200/401](permissions-admin-guest.json) |
| Select workspace sau đăng nhập tại 390/1440 px | [390 px](12-select-workspace-390.png), [1440 px](12-select-workspace-1440.png), [Đo appearance/focus](layout-authenticated.json) |

## Đối chiếu nghiệp vụ

Baseline gồm 2 phiếu ([JSON](baseline.json)). Sau khi hủy phiếu tháng 10 đã duyệt chưa chi, nguồn hoa hồng và phân bổ tạm ứng đổi; bản nháp cũ trả PAYROLL_SOURCE_CHANGED, không phát sinh phiếu. Assertion được lưu riêng; ảnh bảng sau khi bị chặn không chụp trực tiếp dòng thông báo lỗi. Bản nháp sau đối chiếu: gross 11.800.000 đồng, bảo hiểm 1.050.000 đồng, tạm ứng đối trừ 2.000.000 đồng, thực nhận 8.750.000 đồng.

Hai vòng đời phiếu tháng 11 đã hoàn tất trên UI: PREPARED v0 -> APPROVED v1 -> VOIDED v2; lập lại PREPARED v0 -> APPROVED v1 -> PAID v2. Cả hai trạng thái cuối được xác nhận bằng API, mã giao dịch là dữ liệu tổng hợp, không thực hiện chuyển tiền thật.

Workspace select tại 390 và 1440 CSS px: computed appearance none, focus true, outline solid, document không tràn ngang. Đây là kiểm tra layout/select sau đăng nhập, không phải nghiệm thu đầy đủ luồng nghiệp vụ mobile. Chưa hoàn tất riêng kiểm tra dialog mobile bằng phiên thật; kiểm tra dialog trước đó dùng fixture.

Phân quyền Admin và Guest đã xác nhận bằng API thực trên browser. Ngày 04/12/2026 đã nghiệm thu thêm Staff trên cùng môi trường source 6721d638: đăng nhập UI thật, /api/v1/me trả 200 với roles=[STAFF], [trang Staff](14-staff-dashboard.png) (không đánh giá dữ liệu dashboard ngoài UC-76), [mở /admin/payroll bị chặn](15-staff-denied.png), không render form và bảng lương; 6 API GET overview/employees/statements/advances/adjustments/contracts trả 403 FORBIDDEN, không có data ([kết quả](permissions-staff.json)). Lệnh local: node uc76-e2e-staff.cjs. Không inject phiên. Backend integration đã kiểm tra quyền Pet Sitter; chưa nghiệm thu phiên browser Pet Sitter riêng. Không đánh dấu POST hoặc role Pet Sitter đã nghiệm thu browser.

Chỉ chứa dữ liệu tổng hợp và kết quả kiểm thử. Không chứa OTP, token, dữ liệu khách hàng thật, .env hoặc build output.