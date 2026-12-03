# Service catalog UI components

Reusable presentation components for `/services` (`ServiceListPage`) across Desktop and Mobile PWA viewports.

- `DesktopServiceCard.jsx`: vertical 16:10 photo card with category badge, clickable title, species, 2-line description, location/duration facts, `ServicePrice`, and `BookingCTA`.
- `MobileServiceCard.jsx`: compact horizontal card with square thumbnail, category, wrapping title, species/duration/location, optional catalog description, and separate price/action rows.
- `ServicePrice.jsx`: reference price (Giá tham khảo) display on both card layouts, separating the API-provided VND amount from secondary billing unit (`/ lần`, `/ 30 phút`, `/ km`, `/ tiếng`, `/ ngày`).
- `BookingCTA.jsx` & `BookingMethodSelector.jsx`: always offers one explicit `Xem chi tiết` link; `Đặt dịch vụ` navigates directly when `bookingActions` returns one route, opens a dialog (Desktop) or bottom sheet (Mobile PWA) when multiple routes exist, and is omitted when booking is closed.
- `ServiceSearch.jsx`, `CategoryChips.jsx`, `ServiceFilters.jsx`: direct search bar, catalog-derived category chips, 232px Desktop filter sidebar, Mobile filter bottom sheet, and removable applied filter pills.
- `ServiceThumbnail.jsx` & `service-catalog-helpers.js`: eager thumbnail loading with fallback state and pure filtering/sorting helpers.
