# Lưu trữ cấu hình hệ thống (`systemsettingversions`)

## Đánh giá cấu trúc collection

Tất cả các nhóm cấu hình hệ thống (`SERVICE_CATALOG_VISIBLE`, `PICKUP_FEES`, `FAULTY_PRODUCT_REPORT_DAYS`, `BOOKING_SCHEDULE_LIMITS`) dùng chung một collection `systemsettingversions` theo mô hình polymorphic versioned document.

- **Không thêm collection mới**: Các nhóm cấu hình có cùng mẫu truy cập điểm hiệu lực hiện hành (`{ key, effectiveAt: { $lte: now } }`), cùng lịch sử bất biến (`{ key, version }`), cùng cơ chế optimistic concurrency (`expectedVersion`) và cùng chứng từ kiểm toán nhúng `changeAudit`. Tách riêng collection cho từng cấu hình sẽ tạo thêm chỉ mục trùng lặp và nhân đôi mã quản lý phiên bản mà không mang lại lợi ích hiệu năng hay tách biệt vòng đời dữ liệu.
- **Không thêm index mới**: Hai unique index hiện có `{ key: 1, version: 1 }` và `{ key: 1, effectiveAt: 1 }` đáp ứng đầy đủ các truy vấn đọc hiện hành và đọc lịch sử giới hạn:
  - `currentAt`, `currentFaultyProductReportDays`, `pickup.current`: `findOne({ key, effectiveAt: { $lte: at } }).sort({ effectiveAt: -1 }).maxTimeMS(2000)` sử dụng backward `IXSCAN` trên `{ key: 1, effectiveAt: 1 }` và không phát sinh in-memory `SORT` (loại bỏ `version: -1` thừa ở `currentFaultyProductReportDays` vì `(key, effectiveAt)` đã duy nhất).
  - `overview`, `pickup.history`: `find({ key }).sort({ version: -1 }).limit(20|50).maxTimeMS(2000)` sử dụng backward `IXSCAN` trên `{ key: 1, version: 1 }`.

## Nâng cấp cộng thêm cho native validator hiện hữu

Trên môi trường đã cài đặt provenance validator từ đợt cắt chuyển trước (kiểm tra chỉ đọc ghi nhận validator hiện tại của `systemsettingversions` chỉ cho phép `changeAudit.action = 'SERVICE_CATALOG_VISIBILITY_CHANGED'`), thao tác ghi `FAULTY_PRODUCT_REPORT_DAYS_CHANGED`, `PICKUP_FEES_CHANGED` hoặc `BOOKING_SCHEDULE_LIMITS_CHANGED` bị MongoDB từ chối với mã lỗi `121`.

- **Không chạy `collMod` lúc khởi động ứng dụng hoặc khi đọc dữ liệu**: Ứng dụng map mã lỗi `121` thành HTTP `503 SYSTEM_SETTING_STORAGE_NOT_READY` để Admin nhận thông báo rõ ràng thay vì lỗi 500 hoặc sai lệch dữ liệu.
- **Công cụ kiểm tra và nâng cấp cộng thêm**:
  - Service: `backend/src/services/system-setting-storage.service.js` (`inspectSystemSettingValidator`, `upgradeSystemSettingValidator`).
  - Script CLI (mặc định dry-run): `backend/scripts/database/upgrade-system-setting-validator.js`.
  - Lệnh dry-run: `node --env-file-if-exists=.env scripts/database/upgrade-system-setting-validator.js`
  - Lệnh áp dụng (chỉ chạy bằng tài khoản DB có quyền `collMod` sau khi sao lưu và kiểm thử trên bản sao phục hồi):
    `CONFIRMED_SYSTEM_SETTING_DATABASE=<db> node --env-file-if-exists=.env scripts/database/upgrade-system-setting-validator.js --apply`
- **Điều kiện an toàn & rollback**:
  - Chỉ nâng cấp khi validator hiện hữu khớp chính xác schema `catalogProvenanceValidator('system-setting', true)` ngoại trừ `changeAudit.action.enum` là tập con của 4 action hợp lệ (`validationLevel: 'strict'`, `validationAction: 'error'`). Mọi validator lạ hoặc thiếu trường bắt buộc đều bị chặn (`INCOMPATIBLE_VALIDATOR` / `NO_VALIDATOR`).
  - Không thay đổi dữ liệu hoặc index hiện có. Khi cần quay lại mã cũ, giữ nguyên enum mở rộng để các bản ghi cấu hình đã lưu vẫn hợp lệ.
