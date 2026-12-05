# Product shop components

`StockHistoryPanel` reads mixed history for the selected stock product, displays
receipt `receivedOn` and accepted quantity including +0, and appends signed-cursor pages.
Unmounting or changing requests aborts them and ignores late responses. No order
events appear. Adjustment entries show the lowercase reason, recorder snapshot,
Vietnamese creation day and signed quantity; negative deltas use the existing error token.

`ProductImageManager` previews and confirms Admin gallery uploads/replacements/
removals. It revokes preview URLs, blocks writes during dirty text edits, requires
reload after unknown acknowledgements and never treats a local preview as saved.
Transport stays in `product-management-api.js`; MongoDB owns persisted images.
It shows the photos as a row of small tiles (D-249): the first tile is the cover
(accent border, named "Ảnh đại diện"), replace and delete sit on each tile, and a
dashed "+" tile at the end adds a photo until the product has five. The row is
display only: the choose-file, preview and "Lưu ảnh" steps and every API call are
unchanged, and there is no reordering.

`ProductGallery` is the photo area of Product Details (D-249): the large photo with
a row of up to five thumbnails below it. Pressing a thumbnail changes the large
photo and the chosen thumbnail has the accent border (`aria-pressed`). No photo
shows the brand placeholder and one photo shows no thumbnail row. The chosen photo
is kept by URL, so a changed photo list falls back to the first photo; a photo that
fails to load shows the brand mark. Styles are in `product-gallery.css`.

Reusable pieces of the Customer product shop: `ProductCard`, `ProductPhoto` (photo or brand placeholder), `QuantityStepper`, `OrderStatusBadge`, `OrderReturnDialogs` (the Admin dialogs for sending an order back and confirming a return) and the shared `product-shop.css`. The stylesheet is scoped to `.pwc-shop-*` classes and uses the R3 Figma colours locally; it does not change the shared tokens. Components render backend data only; they never compute stock, price or totals. They do not import pages, layouts or route manifests.

`ProductPicker` lets the Admin choose products from the catalog (search by name or code, hidden products included) and remove them with a cross; it reads the catalog through the Admin product API it is given and keeps nothing itself.

`ProductSearch` is the search box and results of `ProductPicker`, exported for the Goods Receipt page, which adds a product as a row instead of a chip. It takes any product API with `listProducts({ search, limit })`.

`HomeProductPreview` loads published products only when Home's product mode is
selected. `QuantityStepper` uses the maximum supplied by its caller. The online
cart uses sellable stock and the counter panel applies its own sales limit.
`ProductPhoto` falls back to the brand mark for broken images.

`ProductCard` adapts Figma 2:3052: database image/name/description/price, dashed footer and explicit cart button. Guest clicks preserve the product on login; confirmed writes update the shared cart, unknown replies require checking/reloading. Styling stays in product-shop.css without competing legacy card overrides.

UC-55 uses the same card and confirmed cart mutation, with an optional success
callback to the catalogue page's shared Toast. Errors remain on the relevant card.
The catalogue-only responsive grid and square image frames live in
`pages/public/product-list.css`; no product is assigned a replacement photo in React.

UC-55 can opt in to a two-line description preview that expands on activation
when the text actually overflows. The expanded text is the existing public
catalogue summary (up to 240 characters); UC-56 still owns the full detail.
Short descriptions are not controls, and Home keeps its existing card.
Photo credits remain available from Product Details.

`CounterProductTable.jsx` tra/paging/thêm sản phẩm hiện, khoá Hết hàng. `CounterOrderPanel.jsx` hiển thị khách, dòng, totals server và bước tiền mặt, dùng QuantityStepper hiện có. `CounterOpenOrders.jsx` mở lại hàng đợi oldest-first từ backend, có paging. Component nhận API/callback, không tính tiền/tồn hoặc quyết định chuyển trạng thái.

`inventory/` holds the modular components for the unified Inventory Management workspace: `InventorySummaryCards` (4 status KPI filters), `InventoryPagination` (`10/20/50` page sizes and compact navigation), `ProductCombobox` (floating keyboard-accessible SKU/name search overlay with real stock summary and no chevrons), `AdjustmentPreview` (3-row Before / Change / After impact table), `StockAdjustmentDrawerForm` (direction-filtered reasons, conflict detection, uncertain-outcome replay and dirty tracking), `InventoryDetailDrawer` (single right-side contextual drawer switching cleanly across product detail, stock adjustment, and transaction voucher inspection), and `InventoryHistoryTable` (searchable, filterable cross-voucher history with reconciliation flags).
