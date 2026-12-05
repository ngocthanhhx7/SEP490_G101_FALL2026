# UC79 — Nghiệm thu trình duyệt PR #720

Ngày 05/12/2026 (giờ Việt Nam). Đối chiếu R3 trang 263–265, GBR-21 và R4 mục 8.10; xem hợp đồng triển khai tại [UC79 integration](../../../..//deployment/uc79-day-off-integration.md).

## Môi trường và phiên bản

- Chromium desktop 1440 px và mobile giả lập 390 px; ba phiên đăng nhập thủ công Pet Sitter, Staff và Admin, xác nhận API /api/v1/me trả 200 đúng vai trò.
- Backend thật, frontend production build, MongoMemoryReplSet riêng ở loopback, tài khoản và dữ liệu tổng hợp. Không dùng VPS, provider production, dữ liệu khách thật hoặc thanh toán thật.
- Source nghiệp vụ ban đầu: `b5e900c456dbdf13ec09d24e130dddd427c75bcc`. Các ảnh không bắt đầu bằng final- và [results.json](results.json) thuộc source này. Nghiệm thu phát hiện thiếu metadata và lối vào UC79 trên mobile.
- Source sau sửa mobile: `25d20aa20eafca8ab0ef3fd4da82f8af1d90e4e1`. Build index-BkVxg-bV.js / index-DO8poWNY.css. Các ảnh final-* và [final-ui-results.json](final-ui-results.json), [final-flow-results.json](final-flow-results.json) thuộc source này. Thay đổi chỉ thêm metadata và link UC79 cùng test/docs, không đổi nghiệp vụ backend.

## Kết quả browser trên bản cuối

| Kịch bản | Kết quả quan sát | Evidence |
| --- | --- | --- |
| Mobile vào Xin nghỉ từ Tài khoản, tiêu đề và Back | PASS, 390/390 px | [Lối vào](final-mobile-account.png), [tiêu đề](final-mobile-title.png) |
| Tab từ ngày bắt đầu sang nút lịch | PASS, focus-visible | [Focus](final-mobile-focus.png) |
| Thiếu lý do | Chặn gửi, lịch không đổi | [Ảnh](final-required-reason.png) |
| Pet Sitter gửi/rút PENDING | PENDING rồi WITHDRAWN; lịch không đổi | [Gửi](final-mobile-pending.png), [rút](final-mobile-withdrawn.png), [Staff đọc lại](final-mobile-staff-withdrawn.png) |
| Admin xem tác động và duyệt | APPROVED, thêm ngày nghỉ, ca SCHEDULED, sitterId null, handoverRequired true | [Tác động](final-approve-impact.png), [bàn giao](final-approve-result.png) |
| Staff dùng phiên bản lịch cũ | Từ chối thao tác; version 2 → 3 sau duyệt của Admin; đơn cũ vẫn PENDING | [Ảnh](final-stale-version.png) |
| Staff từ chối thiếu ghi chú, sau đó gửi và mất phản hồi | Chặn thiếu ghi chú; server lưu REJECTED; UI retry cùng thao tác, lịch không đổi | [Chưa rõ kết quả](final-retry-uncertain.png), [kết quả](final-rejection-result.png) |
| Ca dưới 12 giờ | MSG69, khóa gửi đơn và khóa duyệt | [Sitter](final-near-term-sitter.png), [Staff](final-near-term-staff.png) |
| Ca đã check-in | MSG69, khóa gửi đơn và khóa duyệt | [Sitter](final-checked-in-sitter.png), [Staff](final-checked-in-staff.png) |
| Hợp đồng hết hiệu lực | Không gửi được, không tạo đơn, lịch không đổi | [Ảnh](final-expired-contract.png) |
| Quyền sở hữu danh sách | Staff thấy đơn của sitter khác; Pet Sitter không thấy đơn đó | [Staff](final-other-owner-staff.png), [Sitter](final-other-owner-sitter.png) |

Các lượt gửi/rút, duyệt/từ chối và stale version sử dụng API thật qua UI; readback đối chiếu dữ liệu trước/sau. Ca biên được seed riêng vào đúng MongoMemoryReplSet của fixture (kiểm tra định danh fixture/visit/contract), sau đó xóa dữ liệu bổ sung và khôi phục hợp đồng. Ca check-in dùng dữ liệu tổng hợp có thời điểm tương lai để tách điều kiện check-in khỏi mốc 12 giờ. Đơn PENDING cho ca biên được seed để kiểm tra khóa duyệt độc lập với khóa gửi.

Mô phỏng mất phản hồi bằng Chromium CDP Fetch: ngắt một response thành công sau khi server thực sự commit quyết định; xác nhận server đã REJECTED, bấm kiểm tra lại cùng thao tác và so sánh lịch trước/sau. Không giả lập kết quả quyết định của backend.

## Kiểm thử tự động

- Backend 4 suites, 259/259 PASS trên b5e900c4: employee-scheduling, day-off-request.service, report5-functions/day-off-request, grooming-appointments; lint/architecture PASS. Backend không thay đổi ở 25d20aa2.
- Frontend bản cuối 5 suites, 64/64 PASS: PhoneAppShell, day-off-request-panel, day-off-review-page, staff-grooming-resolution, SitterAvailabilityPage; lint/build PASS. Build có cảnh báo bundle lớn. Test bổ sung xác nhận tiêu đề, Back và lối vào chỉ dành cho Pet Sitter.
- CI của source b5e900c4 đạt 6/6 trước lần bổ sung; CI head mới cần chạy lại.

## Giới hạn

- Browser dùng Chromium CDP, một số thao tác DOM click/change, Tab qua CDP; không phải thiết bị mobile vật lý. Bảng lịch sử có cuộn ngang nội bộ; viewport không tràn ngang. Ảnh cũ giữ nguyên lỗi tiêu đề mobile để minh bạch quá trình sửa.
- Auto-dispatch tắt trong fixture: sau duyệt xác minh ca được giải phóng và AWAITING_REPLACEMENT, không tuyên bố sitter thay thế đã nhận/xác nhận bàn giao trên browser. Gửi offer, các trạng thái bàn giao tiếp theo, grooming và tấn công thao tác rút đơn khác chủ được kiểm thử tự động ở backend; browser kiểm tra quyền đọc/danh sách và luồng chủ sở hữu, không gửi lệnh rút đơn khác chủ.
- Không thay đổi cơ chế phân công, thanh toán, chính sách hay dữ liệu VPS. Không commit script runner, secrets hoặc build artifacts. Reviewer độc lập quyết định việc chấp nhận evidence và merge.
