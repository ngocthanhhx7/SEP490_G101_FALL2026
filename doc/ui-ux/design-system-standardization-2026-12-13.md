# Chuẩn hóa Design System & Ma trận kiểm phủ Route đa vai trò (13/12/2026)

Tài liệu này ghi nhận kết quả rà soát toàn hệ thống giao diện PawWorldCare trên các vai trò (`ADMIN`, `STAFF`, `SALE_STAFF`, `PET_SITTER`, `CUSTOMER`, `GUEST`) và chế độ Mobile PWA (`phoneApp`), trích xuất trực tiếp từ `frontend/src/routes/AppRoutes.jsx` và `frontend/src/routes/PublicPolicyRoutes.jsx`.

## 1. Kiến trúc Design System hợp nhất

### Level 1 — Foundation (`tokens.css`, `base.css`, `fonts.css`)
- **Màu chủ đạo & bề mặt**:
  - `--pwc-primary: #49267d` (hover `#3b1d66`), `--pwc-primary-soft: #eae0f5`, `--pwc-primary-border: #b79ce8` cho khu vực quản trị & vận hành.
  - `--pwc-sun: #ffcb2e` giữ nguyên làm điểm nhấn thương hiệu tại storefront công khai và khu vực Customer.
  - `--pwc-text-primary: #211532`, `--pwc-text-secondary: #667085`, `--pwc-canvas: #f5f6f8`, `--pwc-surface: #ffffff`, `--pwc-border-subtle: #dce0e6`, `--pwc-surface-muted: #f2f4f7`.
  - Màu ngữ nghĩa thống nhất: Thành công `--pwc-success: #216443`, Cảnh báo `--pwc-warning: #705100`, Lỗi `--pwc-error: #a52232`, Thông tin `--pwc-info: #245a9c`.
- **Typography**:
  - Mọi màn hình quản trị, vận hành, Pet Sitter và tài khoản dùng chung chỉ dùng `'Nunito', system-ui, sans-serif` (`--pwc-font-body`).
  - `'FC DK Cool Crayon'` chỉ khai báo tại `.pwc-customer-typography` cho tiêu đề trang trí công khai / Customer.
  - `base.css`: `h1` mặc định dùng `font-weight: 700` (sửa DS-001); `400` chỉ áp dụng trong `.pwc-customer-typography h1`.
  - Token workspace: `H1` `26px/1.3` weight `700` desktop (`22px` mobile `<= 48rem`), `H2` `18px/700`, `H3` `16px/700`, `Body` `14px` (Admin/Staff/Sale Staff) / `16px` (Pet Sitter/Customer).

### Level 2 — Shared Primitives (`components/ui/ui.css`, `Button.jsx`)
- Trong `.pwc-workspace-shell`:
  - Primary Button: nền `#49267d`, chữ `#ffffff`, bo góc `8px`, `min-height: 40px`.
  - Secondary Button: nền `#ffffff`, viền `#dce0e6`, chữ `#211532`.
  - Danger Button: `#a52232`, chữ `#ffffff`.
  - `Button` hỗ trợ thêm `variant="accent"` cho CTA nhấn vàng có chủ đích.
- `<select>` giữ nguyên phần tử native, bỏ mũi tên mặc định bằng `appearance: none` (`-webkit-`, `-moz-`, `::-ms-expand`), `min-height: 44px`.

### Level 3 — Shared Shell & Patterns (`RoleDashboardLayout.jsx`, `role-dashboard-layout.css`, `workspaces.css`, `components/workspace/`)
- Padding vùng nội dung workspace thống nhất: `24px` desktop, `20px` tablet (`<= 64rem`), `16px` mobile (`<= 48rem`).
- Loại bỏ các `max-width` và `margin: auto` cục bộ đẩy lệch lề trái trên các màn quản trị/vận hành (sửa DS-004, DS-005, DS-006, DS-011).
- Tách rõ 3 mẫu điều hướng/lọc chuẩn (`NavigationTabs`, `StatusFilter`, `SegmentedControl`, `StatusBadge`, `PageHeader`).

## 2. Đối chiếu các lỗi DS-001 .. DS-012

| Mã lỗi | Nguyên nhân cũ trong mã nguồn | Cách xử lý chuẩn hóa |
| --- | --- | --- |
| DS-001 | `styles/base.css`: `h1` mặc định `font-weight: 400` | Đổi `h1` mặc định sang `700`, giữ `400` riêng trong `.pwc-customer-typography h1` |
| DS-002 | `styles/workspaces.css`: `.workspace-page-heading h1` dùng `800 26px` riêng | Chuẩn hóa về `700 var(--pwc-ws-h1-size)/var(--pwc-ws-h1-line)` |
| DS-003 | `pages/admin/service-areas.css`: `h1` dùng `clamp(1.65rem, 3vw, 2.15rem)` weight `800` | Đưa về `var(--pwc-ws-h1-size)` (`26px`) weight `700` |
| DS-004 | `pages/admin/service-areas.css`: `max-width: 75rem; margin: auto` | Gỡ `max-width` và `padding` dư, căn thẳng lề workspace |
| DS-005 | `pages/staff/day-off-review.css`: `max-width: 78rem; margin-inline: auto; padding: 1.5rem` | Gỡ `max-width` / `padding` tự thân để theo shell chung |
| DS-006 | `pages/admin/faulty-product-claims.css`: `max-width: 1180px; margin: 0 auto` | Gỡ `max-width` / `padding` tự thân |
| DS-007 | `pages/admin/faulty-product-claims.css`: tab active dùng `var(--pwc-primary, #1f6f54)` (xanh lá) | Định nghĩa `--pwc-primary: #49267d` và chuẩn hóa `.faulty-claims__tab.is-active` sang `#eae0f5` / `#49267d` |
| DS-008 | `components/ui/ui.css`: Primary button mặc định vàng trong cả workspace quản trị | Scope `.pwc-workspace-shell .pwc-button--primary` sang tím `#49267d`, giữ vàng cho storefront & Customer |
| DS-009 | `pages/staff/day-off-review.css`: button/tab override riêng `750` và `border-radius` | Áp dụng `.pwc-status-filters` / `.pwc-status-filter` |
| DS-010 | `layouts/role-dashboard-layout.css`: `28px` padding, token bán phần | Chuẩn hóa padding `24px`/`20px`/`16px`, typography contract và `data-role` |
| DS-011 | Nhiều CSS trang tự đặt `max-width`, `padding`, `h1` riêng | Gỡ giới hạn chiều rộng và H1 cục bộ trên toàn bộ trang Admin/Staff/Sitter |
| DS-012 | Trộn lẫn tab underline, pill, segmented control | Tách rõ `.pwc-nav-tabs`, `.pwc-status-filters`, `.pwc-segmented`, `.pwc-badge` |

## 3. Ma trận kiểm phủ toàn bộ Route (`Route Coverage Matrix`)

| STT | Route | Quyền truy cập | Layout / Shell | Ghi chú chuẩn hóa & Trạng thái |
| --- | --- | --- | --- | --- |
| 1 | `/admin/dashboard` | `ADMIN` | `Workspace(ADMIN)` | Chuẩn hóa H1, căn đáy card, đổi nhãn `"Sự cố và khiếu nại tồn đọng"` & `"Lịch tại cửa hàng hôm nay"` |
| 2 | `/admin/services` (alias `/admin/service-prices`) | `ADMIN` | `Workspace(ADMIN)` | Đồng nhất PageHeader, Primary tím, định dạng ngày `dd/MM/yyyy – dd/MM/yyyy` |
| 3 | `/admin/service-areas` | `ADMIN` | `Workspace(ADMIN)` | Sửa DS-003/DS-004, bỏ pill button & nút vàng, icon `Tải lại` |
| 4 | `/admin/booking-policies` | `ADMIN` | `Workspace(ADMIN)` | Sửa H1 mỏng, `PageHeader` chung, Secondary button có icon lịch sử |
| 5 | `/sale-staff/counter-booking` | `ADMIN`, `SALE_STAFF` | `AccountWorkspace` | Đồng bộ H1, Stepper 4 bước tím/xanh chuẩn, tab tiếp nhận & chip danh mục |
| 6 | `/staff/bookings` | `STAFF`, `ADMIN` | `AccountWorkspace` | Đồng bộ H1, button `+ Đặt dịch vụ` & `Tải lại`, bỏ từ `"grooming"` ở mô tả |
| 7 | `/staff/bookings/:bookingId` | `STAFF`, `ADMIN` | `AccountWorkspace` | Kế thừa typography & button workspace |
| 8 | `/staff/grooming` | `STAFF`, `ADMIN` | `AccountWorkspace` | Tách PageHeader (`+ Tạo lịch`) khỏi `CalendarToolbar` (`Danh sách`/`Lịch ngày` + ngày) |
| 9 | `/staff/dispatch` (alias `/admin/dispatch`) | `STAFF`, `ADMIN` | `AccountWorkspace` | Gỡ `max-width: 1100px`, đồng bộ H1 & `workspace-page-heading` |
| 10 | `/staff/visits/:visitId/reassign` | `STAFF`, `ADMIN` | `AccountWorkspace` | Kế thừa `.pwc-workspace-shell` |
| 11 | `/admin/sitter-ranking` (alias `/admin/ai-models`) | `ADMIN` | `Workspace(ADMIN)` | Gỡ `max-width`, chuyển 6 tab sang `NavigationTabs` cuộn ngang mobile, nút `"Tải lại"` |
| 12 | `/staff/shift-schedule` | `STAFF`, `ADMIN` | `AccountWorkspace` | Giữ chỉ xem, đồng bộ `workspace-page-heading` & bảng |
| 13 | `/staff/day-off-requests` | `STAFF`, `ADMIN` | `AccountWorkspace` | Sửa DS-005/DS-009, đổi tiêu đề `"Duyệt đơn nghỉ phép"`, bỏ `JOB-02` & `"Staff"`/`"spa"` khỏi header |
| 14 | `/incidents` | `CUSTOMER`, `PET_SITTER`, `STAFF`, `ADMIN` | `AccountWorkspace` | Gỡ `max-width: 60rem`, chuẩn hóa `StatusFilter` & toolbar |
| 15 | `/visits/:visitId/incidents/new` | `CUSTOMER`, `PET_SITTER`, `STAFF`, `ADMIN` | `AccountWorkspace` | Giữ form hẹp `.incident-form` dễ đọc, đồng bộ H1 |
| 16 | `/cases/:caseId` | `CUSTOMER`, `PET_SITTER`, `STAFF`, `ADMIN` | `AccountWorkspace` | Đồng bộ H1 & lề trái |
| 17 | `/admin/product-ratings` | `ADMIN` | `Workspace(ADMIN)` | Chuẩn hóa H1, `NavigationTabs` gạch chân, lọc bảng đánh giá |
| 18 | `/staff/reviews` | `STAFF`, `ADMIN` | `AccountWorkspace` | Dùng chung `.pwc-q-workspace` & `NavigationTabs` |
| 19 | `/sale-staff/product-ratings` | `ADMIN`, `SALE_STAFF` | `AccountWorkspace` | Dùng chung `.pwc-q-workspace` & `NavigationTabs` |
| 20 | `/admin/complaints` | `ADMIN` | `Workspace(ADMIN)` | Gỡ `max-width: 74rem`, chuẩn hóa `StatusFilter` |
| 21 | `/staff/complaints` | `STAFF` | `Workspace(STAFF)` | Dùng chung `ComplaintManagementPage` chuẩn hóa |
| 22 | `/admin/faulty-product-claims` | `ADMIN`, `SALE_STAFF` | `AccountWorkspace` | Sửa DS-006/DS-007 (bỏ xanh lá `#1f6f54`), đổi `"Chờ quản trị duyệt"` |
| 23 | `/admin/sitters` & `/admin/sitters/:userId` | `ADMIN` | `Workspace(ADMIN)` | Đổi `"Làm mới"` → `"Tải lại"`, làm rõ nhãn hồ sơ mẫu (Demo) |
| 24 | `/staff/sitters` & `/staff/sitters/:userId` | `STAFF` | `Workspace(STAFF)` | Chuẩn hóa H1, bỏ pill button & tab bo tròn 999px |
| 25 | `/staff/sitter-profiles` | `STAFF`, `ADMIN` | `AccountWorkspace` | Kế thừa `.pwc-workspace-shell` |
| 26 | `/admin/sitter-applications` & `/:applicationId` | `ADMIN` | `Workspace(ADMIN)` | Gỡ `max-width`, chuẩn hóa H1 & nút |
| 27 | `/admin/users` | `ADMIN` | `Workspace(ADMIN)` | Embedded trong `.pwc-workspace-shell` |
| 28 | `/admin/counter-sale` | `ADMIN`, `SALE_STAFF` | `AccountWorkspace` | Đồng bộ H1 `26px/700`, `--shop-green: var(--pwc-primary)` |
| 29 | `/admin/product-orders` | `ADMIN`, `SALE_STAFF` | `AccountWorkspace` | Kế thừa `.pwc-workspace-shell` |
| 30 | `/admin/products` | `ADMIN` | `Workspace(ADMIN)` | Kế thừa `.pwc-workspace-shell` |
| 31 | `/admin/suppliers` | `ADMIN` | `Workspace(ADMIN)` | Kế thừa `.pwc-workspace-shell` |
| 32 | `/admin/goods-receipts` | `ADMIN`, `SALE_STAFF` | `AccountWorkspace` | Kế thừa `.pwc-workspace-shell` |
| 33 | `/admin/stock` (redirect `/admin/stock-adjustments`) | `ADMIN`, `SALE_STAFF` | `AccountWorkspace` | Chuẩn hóa H1 (`26px/700` desktop, `22px` mobile) & nâng chiều cao `<select>` lên `2.75rem` (`44px`) |
| 34 | `/admin/payroll` (aliases `/admin/settlements`, `/admin/settlement-history`) | `ADMIN` | `Workspace(ADMIN)` | Chuẩn hóa H1, submit button dùng `#49267d` |
| 35 | `/admin/refunds` | `ADMIN` | `Workspace(ADMIN)` | Gỡ `max-width: 74rem`, chuẩn hóa tab lọc |
| 36 | `/admin/billing-documents` | `ADMIN`, `STAFF`, `SALE_STAFF` | `AccountWorkspace` | Gỡ `max-width: 1320px`, chuẩn hóa H1 |
| 37 | `/admin/reports` | `ADMIN` | `Workspace(ADMIN)` | Chuẩn hóa active tab/preset sang `#49267d` / `#eae0f5` |
| 38 | `/admin/system-settings` | `ADMIN` | `Workspace(ADMIN)` | Gỡ `max-width: 76rem`, chuẩn hóa H1 |
| 39 | `/admin/audit-log` | `ADMIN` | `Workspace(ADMIN)` | Chuẩn hóa H1 `26px/700` & subtitle |
| 40 | `/staff` | `STAFF` | `Workspace(STAFF)` | Chuẩn hóa từ `RoleOverviewDashboard` |
| 41 | `/sale-staff/dashboard` | `SALE_STAFF` | `Workspace(SALE_STAFF)` | Chuẩn hóa H1 `26px/700` |
| 42 | `/account`, `/account/profile` (redirect `/account/settings`), `/account/notifications` | Mọi role đăng nhập | `AccountWorkspace` | Nunito `var(--pwc-font-body)`, chuẩn hóa `account-settings.css` |
| 43 | `/sitter`, `/sitter/grooming-work`, `/sitter/invitations`, `/sitter/schedule`, `/sitter/availability`, `/sitter/day-off`, `/sitter/work-areas`, `/sitter/reviews`, `/sitter/payroll`, `/sitter/profile`, `/sitter/public-profile`, `/sitter/visits/:visitId`, `/sitter/visits/:visitId/handover` | `PET_SITTER` | `Workspace(PET_SITTER)` / `phoneApp` | Body `16px`, bỏ `max-width` lệch lề trên desktop, chuẩn hóa H1 & vùng chạm `>= 44px` |
| 44 | `/customer`, `/sitters`, `/account/addresses`, `/account/pets`, `/account/pets/:petId`, `/account/bookings`, `/account/bookings/:bookingId`, `/account/bookings/:bookingId/care-instructions`, `/account/bookings/:bookingId/visits`, `/account/bookings/:bookingId/visits/:visitId`, `/account/bookings/:bookingId/complaints/new`, `/account/complaints/:complaintId`, `/account/schedule-proposals/:proposalId`, `/account/reviews`, `/customer/product-orders`, `/customer/cart`, `/customer/product-checkout`, `/booking`, `/booking/:serviceId`, `/grooming-booking` | `CUSTOMER` | `Workspace(CUSTOMER)` / `PublicSiteLayout` / `phoneApp` | Giữ `.pwc-customer-account` & `.pwc-phone-app` CTA vàng |
| 45 | `/`, `/about`, `/contact`, `/services`, `/services/:serviceId`, `/products`, `/products/:productId`, `/service-areas`, `/service-policies`, `/sign-in`, `/register`, `/sitter/apply`, `/sitter/application-status`, `/install`, `/policies`, `/policies/purchase`, `/policies/:slug`, `/policies/:slug/:version`, `*` | `GUEST` (công khai) | `PublicSiteLayout` / `FoundationLayout` / `phoneApp` | Giữ `FC DK Cool Crayon` trong `.pwc-customer-typography`, không breadcrumb ở `/services/:serviceId` |

## 4. Bằng chứng kiểm tra tự động & trình duyệt

### 4.1. Kiểm tra kiến trúc, lint, build và unit/integration test

| Hạng mục | Lệnh chạy | Kết quả quan sát thực tế |
|---|---|---|
| Kiến trúc package | `npm --prefix backend run check:architecture` | Đạt (`Package architecture check passed`) |
| ESLint frontend | `npm --prefix frontend run lint` | Đạt (`0` lỗi trên `src` và `tests`) |
| Vite production build | `npm --prefix frontend run build` | Đạt (`2670 modules transformed`, `1.58s`) |
| Toàn bộ Jest frontend suite | `npm --prefix frontend test -- --watchAll=false` | Đạt **295/295 suites**, **3045/3045 tests** (gồm suite mới `tests/unit/workspace-design-system.test.jsx`) |
| Vệ sinh diff Git | `git diff --check` | Đạt (chạy trước khi commit) |

### 4.2. Kiểm thử trình duyệt Chromium thực tế (trên `frontend/dist` + phản hồi API mẫu chuẩn envelope `meta.schemaVersion = 1`)

- **Phạm vi kiểm tra**: **209 lượt kiểm tra tuyến đường × vai trò × khung hình** qua Google Chrome headless trên 4 kích thước (`1440×900` desktop, `1024×768` tablet, `390×844` mobile, `320×640` narrow PWA) cho 6 vai trò (`ADMIN`, `STAFF`, `SALE_STAFF`, `PET_SITTER`, `CUSTOMER`, `GUEST`).
- **Kết quả cuối cùng**: **209/209 đạt, 0 lỗi** (`BROWSER AUDIT: 209/209 checks passed, 0 failed`).
- **Các tiêu chí tự động đã xác minh trên từng trang**:
  - Không có `pageerror`, lỗi kiểm tra phiên hay lỗi fallback `ErrorBoundary`.
  - Không có tràn ngang (`overflowX <= 1px`) trên cả desktop, tablet, mobile và PWA `320×640`.
  - Mọi màn hình quản trị/vận hành dùng `.pwc-workspace-shell` đều sử dụng font `Nunito` (không rò rỉ `FC DK Cool Crayon`), trọng số `h1 >= 700`, căn lề trái nhất quán với container `main`.
  - Không còn nút/tab màu xanh fallback `#1f6f54` (`rgb(31, 111, 84)`).
  - Mọi thẻ `<select>` hiển thị có `appearance: none` (không vẽ mũi tên native/tự tạo) và chiều cao tối thiểu `44px`.
  - `/services/:serviceId` không hiển thị breadcrumb.
- **Các lỗi thực tế được phát hiện qua kiểm thử trình duyệt & ảnh chụp, sau đó đã sửa triệt để và chạy lại**:
  1. `/admin/stock`: ba thẻ `<select>` (`Danh mục`, `Trạng thái hiển thị`, `Sắp xếp`) có chiều cao `40px` (`2.5rem`) thay vì `44px`, và tiêu đề `h1` trên mobile chưa co về `22px` → đã sửa trong `frontend/src/pages/admin/inventory-management.css`.
  2. `/admin/services`: thẻ `<select>` `Số dòng mỗi nhóm` chưa áp dụng style điều khiển đồng bộ → đã chuẩn hóa `.workspace-page-size select` trong `frontend/src/styles/workspaces.css`.
  3. `/staff/grooming`: nhãn chân danh sách vẫn còn cụm `"lịch grooming"` → đã đổi sang `"lịch tại cửa hàng"` trong `frontend/src/pages/staff/StaffGroomingResolutionPage.jsx` (cập nhật đồng bộ `frontend/tests/unit/staff-grooming-resolution.test.jsx`).
  4. `/staff/dispatch`: ba nút lọc (`Cần xử lý`, `Buổi hôm nay`, `Tất cả buổi`) còn dùng bo tròn `999px` khác với `StatusFilter` (`8px` + `#eae0f5`/`#49267d`) → đã chuẩn hóa trong `frontend/src/pages/staff/visit-board/visit-board.css`.
