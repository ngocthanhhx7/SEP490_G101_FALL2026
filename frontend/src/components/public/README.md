# Public site components

`PublicHeader` and `PublicFooter` adapt Figma nodes 278:33 and 277:7308 to the current care and shopping context. The header links to Home, products, services, About and Contact. Search passes a query to the service catalog. Guests see sign-in/register; authenticated users reuse P48 AvatarMenu with hover, click pinning and the real session logout callback. Customers can open their product cart.

The fourth footer column contains policy links, replacing newsletter signup as requested. Facebook/TikTok/Instagram remain visual marks until official destination URLs are provided. The brand tagline covers care and shopping.

UC-06 (R3 03/12/2026) adds the purchase-policy link to `/policies/purchase`. The existing public policy reader shows its unpublished state until the purchase-policy content and publication source are implemented in UC-09; no draft copy is published by the footer.

The complete Home is in `pages/public/HomePage.jsx`. Catalog data and prices remain server-owned. Static service illustrations link to catalog exploration and are distinguished from bookable published offers; the supplied community stories are marked illustrative.

`CatalogLayout` shares the collapsible filter sidebar and results column for product listings (`ProductListPage`). Service catalog presentation lives under `service-catalog/` (`ServiceSearch`, `CategoryChips`, `ServiceFilters`, `DesktopServiceCard`, `MobileServiceCard`, `ServicePrice`, `BookingCTA`, `BookingMethodSelector`). Pages own their filter state and data; these components only arrange and present content.

Header cart entry is visible for guests too. Customer cart data is fetched only under the Customer session; the protected route preserves the login destination. Authenticated shopping notifications reuse the shared bell/preview.
