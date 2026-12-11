# PawWorldCare — UX/UI & Information Architecture Redesign

## 1. Visual Craft & Repository Compliance

1. **Typography Isolation (`AGENTS.md` UI Rule)**:
   - `FC DK Cool Crayon` / `--pwc-font-display` remains strictly confined to `.pwc-customer-typography` (Customer-facing pages).
   - Operational views (`ADMIN`, `STAFF`, `SALE_STAFF`, `PET_SITTER`) and shared operational routes (`/account/*`, `/incidents`, `/notifications`) use `--pwc-font-body` exclusively. Verified by `ManagementTypographyIsolation.test.jsx` + live Chromium CSS audit.
2. **Native `<select>` Without Arrow (`AGENTS.md` UI Rule)**:
   - Every new/updated `<select>` across Quality workspaces (`.pwc-q-select`), Sitter Ranking toolbar (`.ai-models__select`), Visit Board filters (`.visit-board__filters select`), and Visit Board pagination (`.visit-board__pagination select`) suppresses browser native arrows via `appearance: none`, `-webkit-appearance: none`, `-moz-appearance: none`, `background-image: none`, `::-ms-expand { display: none; }`, draws zero custom SVG/pseudo arrows, preserves `<select>` semantics & keyboard focus, and meets `>= 44px` minimum height.
3. **Neutral Surfaces Over Full-Row Yellow Wash (`OPS-02`)**:
   - Replaced `#fffcf3` yellow full-row background in `visit-board.css` with neutral `var(--pwc-surface)` background paired with `4px` semantic left borders and badge severity labels.

## 2. External UX Standards Traceability

| Standard / Pattern | Specific Rule Applied | Implemented In |
| --- | --- | --- |
| **IBM Carbon Data Table** (`UX-01`) | Toolbar search + scoped filters + reset button; 2-line truncated review comments opening full `ReviewDetailDrawer` instead of multi-line row sprawl. | `QualityShared.jsx`, `QualityTables.jsx`, `VisitBoard.jsx` |
| **IBM Carbon Pagination** (`UX-02`) | Anchored bottom pagination bar; explicit total pages for offset-paginated tables (`product-ratings`, `reviews`), Prev/Next cursor stack + `10/20/50` page size for cursor APIs (`visit-board`) without fabricating total counts. | `useVisitBoardCursorPages`, `VisitPaginationBar`, `ProductRatingsTablePanel`, `SitterReviewsTablePanel` |
| **NN/g Information Architecture** (`UX-03`) | Regrouped Admin sidebar into 8 business-task domains (`Tổng quan`, `Đặt lịch & dịch vụ`, `Điều phối & vận hành`, `Chất lượng & phản hồi`, `Nhân sự & khách hàng`, `Bán hàng & kho`, `Tài chính`, `Cấu hình hệ thống`); tailored concise scoped sidebars for `STAFF` and `SALE_STAFF` instead of copying Admin menus; enabled collapsible + searchable sidebar for all 3 internal operational roles with role-scoped collapse persistence. | `AppRoutes.jsx`, `RoleDashboardLayout.jsx`, `MobileAccountHub.jsx` |
| **W3C WCAG 2.2** (`UX-04`) | SC 1.4.10 Reflow across `320px`, `390px`, `768px`, `1024px`, `1440px` without horizontal overflow; SC 2.1.1 keyboard accessibility & tablist/dialog ARIA (`role="tab"`, `aria-selected`, Escape close); SC 2.5.8 `>= 44px` interactive controls; SC 3.3.1 inline validation errors (`role="alert"`, weight sum != 100%, invalid date bounds). | All updated CSS (`quality-workspace.css`, `ai-models.css`, `visit-board.css`, `customer-reviews.css`, `sitter-reviews.css`) and React pages |
