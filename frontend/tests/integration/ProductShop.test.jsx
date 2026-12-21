import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { SessionProvider } from '../../src/contexts/SessionContext.jsx';
import { ProductCartProvider } from '../../src/contexts/ProductCartContext.jsx';
import { ProductListPage } from '../../src/pages/public/ProductListPage.jsx';
import { ProductDetailsPage } from '../../src/pages/public/ProductDetailsPage.jsx';
import { PurchasePolicyPage } from '../../src/pages/public/policies/PurchasePolicyPage.jsx';
import { PublicFooter } from '../../src/components/public/PublicFooter.jsx';
import { ShoppingCartPage } from '../../src/pages/customer/ShoppingCartPage.jsx';
import { ProductCheckoutPage } from '../../src/pages/customer/ProductCheckoutPage.jsx';
import { MyProductOrdersPage } from '../../src/pages/customer/MyProductOrdersPage.jsx';

const product = (over = {}) => ({ id: 'p1', code: 'SP-0012', name: 'Thức ăn hạt cho chó trưởng thành, túi 2 kg', category: 'FOOD', petType: 'DOG',
  sellingPrice: 250000, available: 15, inStock: true, photos: [], description: 'Hạt khô dành cho chó trưởng thành.', ...over });
const line = (over = {}) => ({ productId: 'p1', code: 'SP-0012', name: 'Thức ăn hạt cho chó trưởng thành, túi 2 kg', photos: [], unitPrice: 250000,
  quantity: 2, lineTotal: 500000, available: 15, purchasable: true, exceedsAvailable: false, ...over });
const cartOf = (lines) => { const subtotal = lines.reduce((sum, row) => sum + row.lineTotal, 0);
  return { lines, lineCount: lines.length, subtotal, total: subtotal, deliveryFee: 25000, hasUnavailable: lines.some((row) => row.exceedsAvailable || !row.purchasable) }; };
const order = (over = {}) => ({ id: 'o1', code: 'DH-0031', createdAt: '2026-10-28T03:00:00.000Z', receiveMethod: 'DELIVERY', paymentMethod: 'COD', paid: false,
  status: 'HANDED_TO_CARRIER', trackingCode: 'VN7284915603', deliveryAddress: { label: 'Nhà', location: '12 Nguyễn Trãi, Thanh Xuân, Hà Nội', areaCode: 'DISTRICT_THANH_XUAN' },
  lines: [{ productId: 'p1', productCode: 'SP-0012', productName: 'Thức ăn hạt cho chó trưởng thành, túi 2 kg', quantity: 2, unitPrice: 250000, lineTotal: 500000 }],
  subtotal: 500000, shippingFee: 25000, total: 525000, ...over });

function fakeApi(over = {}) {
  return { listProducts: jest.fn().mockResolvedValue({ data: [product()] }), getProduct: jest.fn().mockResolvedValue({ data: product() }),
    getCart: jest.fn().mockResolvedValue({ data: cartOf([]) }), addToCart: jest.fn(), setCartLine: jest.fn(), removeCartLine: jest.fn(), removeCartLines: jest.fn(),
    addresses: jest.fn().mockResolvedValue({ data: [{ id: 'a1', label: 'Nhà', areaOpen: true }] }), placeOrder: jest.fn(), listOrders: jest.fn().mockResolvedValue({ data: [] }), ...over };
}
const customer = { id: 'customer-1', roles: ['CUSTOMER'] };
const loadPurchasePolicyFixture = async () => ({ data: {
  deliveryFeeVnd: 25000, paymentDeadlineHours: 1, pickupDeadlineHours: 72,
  refusalLimit: 2, faultyProductReportDays: 7, ratingWindowDays: 30
} });
function Where() { const location = useLocation(); return <p data-testid="where">{location.pathname}|{location.state?.from ?? ''}|{location.state?.placed ?? ''}</p>; }
function show(api, path, user = customer) {
  const adapter = { resolve: async () => (user ? { status: 'authenticated', user } : { status: 'guest' }), getCsrfToken: () => 'csrf' };
  const view = (currentApi) => <MemoryRouter initialEntries={[path]}><SessionProvider adapter={adapter}><ProductCartProvider api={currentApi}>
    <Routes>
      <Route path="/products" element={<ProductListPage />} />
      <Route path="/products/:productId" element={<><ProductDetailsPage /><PublicFooter /></>} />
      <Route path="/policies/purchase" element={<PurchasePolicyPage loadPolicy={loadPurchasePolicyFixture} />} />
      <Route path="/customer/cart" element={<ShoppingCartPage />} />
      <Route path="/customer/product-checkout" element={<ProductCheckoutPage />} />
      <Route path="/customer/product-orders" element={<><MyProductOrdersPage /><Where /></>} />
      <Route path="/sign-in" element={<Where />} />
    </Routes></ProductCartProvider></SessionProvider></MemoryRouter>;
  const { rerender } = render(view(api));
  return (nextApi) => rerender(view(nextApi));
}

describe('Product List', () => {
  test('validates the price ceiling and sends exclusive preset boundaries in whole VND', async () => {
    const api = fakeApi();
    show(api, '/products', null);
    await screen.findByText('Thức ăn · Chó');
    const max = screen.getByLabelText('Giá tối đa');
    const enter = value => {
      fireEvent.change(max, { target: { value } });
      fireEvent.keyDown(max, { key: 'Enter' });
    };
    enter('100000001');
    expect(screen.getByText(/Nhập giá nguyên/)).toBeVisible();
    expect(api.listProducts).toHaveBeenCalledTimes(1);
    enter('100000000');
    await waitFor(() => expect(api.listProducts.mock.lastCall[0].maxPrice).toBe('100000000'));
    fireEvent.click(screen.getByText('Dưới 100k'));
    await waitFor(() => expect(api.listProducts.mock.lastCall[0].maxPrice).toBe('99999'));
    fireEvent.click(screen.getByText('Trên 300k'));
    await waitFor(() => expect(api.listProducts.mock.lastCall[0].minPrice).toBe('300001'));
  });

  test('UC55 displays category/pet tag on product card without inline description toggles or photo-credits link', async () => {
    const long = 'Mô tả dài của sản phẩm. '.repeat(8);
    const api = fakeApi({ listProducts: jest.fn().mockResolvedValue({ data: [
      product({ description: long }),
      product({ id: 'p2', name: 'Pate', category: 'ACCESSORY', petType: 'CAT', description: 'Mô tả ngắn.' })
    ] }) });
    show(api, '/products', null);
    expect(await screen.findByText('Thức ăn · Chó')).toBeVisible();
    expect(screen.getByText('Phụ kiện · Mèo')).toBeVisible();
    expect(screen.queryByRole('button', { name: /Xem mô tả đầy đủ/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Ảnh minh họa sản phẩm và nguồn ảnh' })).not.toBeInTheDocument();
    expect(api.getProduct).not.toHaveBeenCalled();
  });
  test('quick add on the card requires login for guests and preserves the selected product', async () => {
    const api = fakeApi(); show(api, '/products', null);
    fireEvent.click(await screen.findByRole('button', { name: /Thêm Thức ăn hạt cho chó/ }));
    expect(await screen.findByTestId('where')).toHaveTextContent('/sign-in|/products/p1|');
    expect(api.addToCart).not.toHaveBeenCalled();
  });
  test('quick add reports the confirmed cart update and blocks another add after a lost acknowledgement', async () => {
    const api = fakeApi({ addToCart: jest.fn().mockResolvedValue(cartOf([line({ quantity: 1, lineTotal: 250000 })])) }); show(api, '/products');
    const add = await screen.findByRole('button', { name: /Thêm Thức ăn hạt cho chó/ });
    await waitFor(() => expect(api.getCart).toHaveBeenCalled());
    fireEvent.click(add);
    await waitFor(() => expect(api.addToCart).toHaveBeenCalledWith('p1', 1));
    const cartLink = await screen.findByRole('link', { name: 'Xem giỏ hàng' });
    expect(cartLink).toHaveAttribute('href', '/customer/cart');
    expect(cartLink).toHaveClass('pwc-button', 'pwc-button--secondary', 'pwc-product-list-toast__cart');
    expect(screen.getByRole('status')).toHaveTextContent('Đã thêm sản phẩm vào giỏ hàng.');
    api.addToCart.mockRejectedValueOnce(Object.assign(new Error('lost reply'), { code: 'NETWORK_ERROR', status: 0 }));
    fireEvent.click(add);
    await waitFor(() => expect(add).toBeDisabled());
    expect(await screen.findByText(/Kiểm tra giỏ hàng hoặc tải lại/)).toBeVisible();
    const errorCartLink = screen.getByRole('link', { name: 'Xem giỏ hàng' });
    expect(errorCartLink).toHaveClass('pwc-action-link');
    expect(errorCartLink).toHaveAttribute('href', '/customer/cart');
    expect(screen.queryByText('Đã thêm sản phẩm vào giỏ hàng.')).not.toBeInTheDocument();
    expect(api.addToCart).toHaveBeenCalledTimes(2);
  });
  test('UC55 cart toast CTA navigates to the cart without submitting another add', async () => {
    const addedCart = cartOf([line({ quantity: 1, lineTotal: 250000 })]);
    const api = fakeApi({ addToCart: jest.fn(async () => {
      api.getCart.mockResolvedValue({ data: addedCart });
      return addedCart;
    }) });
    show(api, '/products');
    const add = await screen.findByRole('button', { name: /Thêm Thức ăn hạt cho chó/ });
    await waitFor(() => expect(add).toBeEnabled());
    fireEvent.click(add);
    const cartLink = await screen.findByRole('link', { name: 'Xem giỏ hàng' });
    expect(cartLink).toHaveAttribute('href', '/customer/cart');
    fireEvent.click(cartLink);
    expect(await screen.findByRole('heading', { level: 1, name: /Giỏ hàng của bạn/i })).toBeVisible();
    expect(api.addToCart).toHaveBeenCalledTimes(1);
  });
  test('UC55 MSG99 appears only after confirmed add, and can be dismissed', async () => {
    let resolve;
    const api = fakeApi({ addToCart: jest.fn(() => new Promise(done => { resolve = done; })) });
    show(api, '/products');
    const add = await screen.findByRole('button', { name: /Thêm Thức ăn hạt cho chó/ });
    await waitFor(() => expect(add).toBeEnabled());
    fireEvent.click(add);
    await waitFor(() => expect(api.addToCart).toHaveBeenCalledWith('p1', 1));
    expect(add).toBeDisabled();
    expect(screen.queryByText('Đã thêm sản phẩm vào giỏ hàng.')).not.toBeInTheDocument();
    fireEvent.click(add);
    expect(api.addToCart).toHaveBeenCalledTimes(1);
    resolve(cartOf([line({ quantity: 1, lineTotal: 250000 })]));
    expect(await screen.findByText('Đã thêm sản phẩm vào giỏ hàng.')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Đóng thông báo' }));
    expect(screen.queryByText('Đã thêm sản phẩm vào giỏ hàng.')).not.toBeInTheDocument();
  });
  test('UC55 displays no success for out-of-stock rejection or unknown acknowledgement', async () => {
    const api = fakeApi({ addToCart: jest.fn()
      .mockRejectedValueOnce({ code: 'PRODUCT_OUT_OF_STOCK', status: 409 })
      .mockRejectedValueOnce({ code: 'INVALID_RESPONSE', status: 200 }) });
    show(api, '/products');
    const add = await screen.findByRole('button', { name: /Thêm Thức ăn hạt cho chó/ });
    await waitFor(() => expect(add).toBeEnabled());
    fireEvent.click(add);
    expect(await screen.findByText('Sản phẩm này đã hết hàng.')).toBeVisible();
    expect(screen.queryByText('Đã thêm sản phẩm vào giỏ hàng.')).not.toBeInTheDocument();
    fireEvent.click(add);
    expect(await screen.findByText(/Kiểm tra giỏ hàng hoặc tải lại/)).toBeVisible();
    expect(add).toBeDisabled();
    expect(screen.queryByText('Đã thêm sản phẩm vào giỏ hàng.')).not.toBeInTheDocument();
  });
  test('notification links open the owner-scoped order even when it is outside the current list page', async () => {
    const id = 'a'.repeat(24), api = fakeApi({ getOrder: jest.fn().mockResolvedValue({ data: order({ id, code: 'DH-0099' }) }) });
    show(api, `/customer/product-orders?order=${id}`);
    expect(await screen.findByRole('complementary', { name: 'Chi tiết đơn DH-0099' })).toBeVisible();
    expect(api.getOrder).toHaveBeenCalledWith(id, expect.any(Object));
  });
  test('a pending search preserves a filter selected before the debounce completes', async () => {
    const api = fakeApi();
    show(api, '/products', null);
    await screen.findByRole('link', { name: /^Thức ăn hạt cho chó/ });
    fireEvent.change(screen.getByRole('searchbox', { name: 'Tìm sản phẩm theo tên' }), { target: { value: 'pate' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'Danh mục' }), { target: { value: 'FOOD' } });
    await waitFor(() => expect(api.listProducts).toHaveBeenLastCalledWith({ search: 'pate', category: 'FOOD', petType: '', page: 1 }, expect.any(Object)));
  });
  test('shows each product with price and availability and links to its details', async () => {
    const api = fakeApi({ listProducts: jest.fn().mockResolvedValue({ data: [product(), product({ id: 'p2', code: 'SP-0035', name: 'Vòng cổ có chuông, cỡ M',
      category: 'ACCESSORY', sellingPrice: 60000, available: 0, inStock: false })] }) });
    show(api, '/products', null);
    expect(await screen.findByRole('link', { name: /^Thức ăn hạt cho chó/ })).toBeVisible();
    expect(screen.queryByText('Hiển thị 2 sản phẩm')).not.toBeInTheDocument();
    expect(screen.getByText('250.000 đ')).toBeVisible();
    expect(screen.getByRole('button', { name: /Thêm Thức ăn hạt cho chó/ })).toBeEnabled();
    expect(screen.getByText('Hết hàng')).toBeVisible();
    expect(screen.getByRole('link', { name: /^Thức ăn hạt cho chó/ })).toHaveAttribute('href', '/products/p1');
  });

  test('filters by pet type and searches by name', async () => {
    const api = fakeApi();
    show(api, '/products', null);
    await screen.findByRole('link', { name: /^Thức ăn hạt cho chó/ });
    fireEvent.change(screen.getByRole('combobox', { name: 'Đối tượng' }), { target: { value: 'DOG' } });
    await waitFor(() => expect(api.listProducts).toHaveBeenLastCalledWith({ search: '', category: '', petType: 'DOG', page: 1 }, expect.any(Object)));
    expect(screen.getByRole('combobox', { name: 'Đối tượng' })).toHaveValue('DOG');
    fireEvent.change(screen.getByRole('searchbox', { name: 'Tìm sản phẩm theo tên' }), { target: { value: 'pate' } });
    await waitFor(() => expect(api.listProducts).toHaveBeenLastCalledWith({ search: 'pate', category: '', petType: 'DOG', page: 1 }, expect.any(Object)));
  });

  test('says so when nothing matches and offers a retry on failure', async () => {
    show(fakeApi({ listProducts: jest.fn().mockResolvedValue({ data: [] }) }), '/products', null);
    expect(await screen.findByText('Không tìm thấy sản phẩm nào.')).toBeVisible();
  });

  test('does not present a failed load as an empty shop', async () => {
    const listProducts = jest.fn().mockRejectedValueOnce(Object.assign(new Error('x'), { code: 'NETWORK_ERROR' })).mockResolvedValueOnce({ data: [product()] });
    show(fakeApi({ listProducts }), '/products', null);
    expect(await screen.findByText('Chưa tải được sản phẩm')).toBeVisible();
    expect(screen.queryByText('Không tìm thấy sản phẩm nào.')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Thử lại' }));
    expect(await screen.findByRole('link', { name: /^Thức ăn hạt cho chó/ })).toBeVisible();
  });

  test('sidebar search and dropdowns preserve filters, reset pages and clear keywords', async () => {
    const api = fakeApi();
    show(api, '/products?q=pate&category=FOOD&pet=CAT&page=2', null);
    await screen.findByRole('link', { name: /^Thức ăn hạt cho chó/ });
    const search = screen.getByRole('search');
    expect(within(search).getByRole('combobox', { name: 'Danh mục' })).toHaveValue('FOOD');
    expect(within(search).getByRole('combobox', { name: 'Đối tượng' })).toHaveValue('CAT');
    fireEvent.click(within(search).getByRole('button', { name: 'Xóa từ khóa' }));
    await waitFor(() => expect(api.listProducts).toHaveBeenLastCalledWith({ search: '', category: 'FOOD', petType: 'CAT', page: 1 }, expect.any(Object)));
    fireEvent.click(screen.getByRole('button', { name: 'Xóa bộ lọc' }));
    await waitFor(() => expect(api.listProducts).toHaveBeenLastCalledWith({ search: '', category: '', petType: '', page: 1 }, expect.any(Object)));
    expect(screen.queryByRole('button', { name: 'Xóa bộ lọc' })).not.toBeInTheDocument();
  });
});

describe('Product Details', () => {
  test.each([null, customer])('UC56 purchase policy returns to the exact product for guest/customer (%j)', async user => {
    const id = 'aaaaaaaaaaaaaaaaaaaaaaaa';
    const api = fakeApi({ getProduct: jest.fn().mockResolvedValue({ data: product({ id }) }) });
    show(api, '/products/' + id, user);
    fireEvent.click(await screen.findByRole('link', { name: 'Xem chính sách mua hàng đầy đủ' }));
    expect(await screen.findByRole('heading', { name: 'Chính sách mua hàng', level: 1 })).toBeVisible();
    expect(screen.queryByRole('link', { name: 'Tất cả chính sách' })).not.toBeInTheDocument();
    const back = screen.getByRole('link', { name: 'Quay lại chi tiết sản phẩm' });
    expect(back).toHaveAttribute('href', '/products/' + id);
    fireEvent.click(back);
    expect(await screen.findByRole('heading', { name: /^Thức ăn hạt cho chó/, level: 1 })).toBeVisible();
    expect(api.getProduct).toHaveBeenLastCalledWith(id, expect.any(Object));
    // Even from the same detail screen, the footer is the general policy entry.
    fireEvent.click(screen.getByRole('link', { name: 'Chính sách mua hàng', exact: true }));
    expect(await screen.findByRole('link', { name: 'Tất cả chính sách' })).toHaveAttribute('href', '/policies');
    expect(screen.queryByRole('link', { name: 'Quay lại chi tiết sản phẩm' })).not.toBeInTheDocument();
  });
  test('UC56 displays customer-friendly stock status and sold quantity, and links to the existing purchase policy', async () => {
    const api = fakeApi({ getProduct: jest.fn().mockResolvedValue({ data: product({ available: 35, soldQuantity: 128 }) }) });
    show(api, '/products/p1', null);
    expect(await screen.findByText('Đã bán: 128')).toBeVisible();
    expect(screen.getByText('Còn hàng')).toBeVisible();
    expect(screen.getByText('Sẵn sàng giao hoặc nhận tại cửa hàng')).toBeVisible();
    expect(screen.queryByText(/Khả dụng:/)).not.toBeInTheDocument();
    const policyLink = screen.getByRole('link', { name: 'Xem chính sách mua hàng đầy đủ' });
    expect(policyLink).toHaveAttribute('href', '/policies/purchase');
    expect(policyLink).toHaveClass('pwc-button', 'pwc-button--secondary', 'pwc-product-detail-policy-link');
    expect(screen.getByRole('link', { name: 'Tất cả sản phẩm' })).toHaveClass('pwc-action-link');
    expect(screen.getByRole('heading', { name: 'Chính sách mua hàng' })).toBeVisible();
    expect(screen.queryByRole('link', { name: 'Ảnh minh họa sản phẩm và nguồn ảnh' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Gửi đánh giá' })).not.toBeInTheDocument();
  });
  test('UC56 does not invent a sold count from legacy details without that field', async () => {
    show(fakeApi(), '/products/p1', null);
    await screen.findByRole('heading', { name: /^Thức ăn hạt cho chó/ });
    expect(screen.queryByText(/Đã bán:/)).not.toBeInTheDocument();
  });
  test('locks the add button with the out-of-stock message', async () => {
    show(fakeApi({ getProduct: jest.fn().mockResolvedValue({ data: product({ available: 0, inStock: false }) }) }), '/products/p1');
    expect(await screen.findByText('Sản phẩm này đã hết hàng.')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Thêm vào giỏ hàng' })).toBeDisabled();
  });

  test('D-249 shows the first photo large with a thumbnail row, and a thumbnail changes the large photo', async () => {
    const photos = ['/assets/products/a.webp', '/assets/products/b.webp', '/assets/products/c.webp'];
    show(fakeApi({ getProduct: jest.fn().mockResolvedValue({ data: product({ photos }) }) }), '/products/p1');
    await screen.findByRole('heading', { name: /Thức ăn hạt cho chó/ });
    const large = () => screen.getByAltText('Thức ăn hạt cho chó trưởng thành, túi 2 kg');
    expect(large()).toHaveAttribute('src', photos[0]);
    expect(screen.getByRole('button', { name: 'Xem ảnh 1 của 3' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Xem ảnh 2 của 3' }));
    expect(large()).toHaveAttribute('src', photos[1]);
    expect(screen.getByRole('button', { name: 'Xem ảnh 2 của 3' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Xem ảnh 1 của 3' })).toHaveAttribute('aria-pressed', 'false');
  });

  test('D-249 a product with one photo shows it without a thumbnail row', async () => {
    show(fakeApi({ getProduct: jest.fn().mockResolvedValue({ data: product({ photos: ['/assets/products/a.webp'] }) }) }), '/products/p1');
    await screen.findByRole('heading', { name: /Thức ăn hạt cho chó/ });
    expect(screen.getByAltText('Thức ăn hạt cho chó trưởng thành, túi 2 kg')).toHaveAttribute('src', '/assets/products/a.webp');
    expect(screen.queryByRole('list', { name: 'Ảnh sản phẩm' })).toBeNull();
  });

  test('adds the chosen quantity and confirms with the cart link', async () => {
    const api = fakeApi({ addToCart: jest.fn().mockResolvedValue(cartOf([line({ quantity: 2 })])) });
    show(api, '/products/p1');
    await screen.findByRole('heading', { name: /^Thức ăn hạt cho chó/ });
    fireEvent.click(screen.getByRole('button', { name: 'Tăng số lượng' }));
    fireEvent.click(screen.getByRole('button', { name: 'Thêm vào giỏ hàng' }));
    expect(await screen.findByText(/Đã thêm sản phẩm vào giỏ hàng/)).toBeVisible();
    expect(api.addToCart).toHaveBeenCalledWith('p1', 2);
    const cartLink = screen.getByRole('link', { name: 'Xem giỏ hàng' });
    expect(cartLink).toHaveAttribute('href', '/customer/cart');
    expect(cartLink).toHaveClass('pwc-button', 'pwc-button--secondary', 'pwc-product-detail-toast-cart');
  });

  test.each([2, 100])('AC-13 pressing + at %i sellable units shows MSG58 (D-219)', async (available) => {
    const api = fakeApi({ getProduct: jest.fn().mockResolvedValue({ data: product({ available }) }) });
    show(api, '/products/p1');
    await screen.findByRole('heading', { name: /^Thức ăn hạt cho chó/ });
    const quantity = () => screen.getByRole('status', { name: 'Số lượng' });
    const increase = screen.getByRole('button', { name: 'Tăng số lượng' });
    for (let value = 1; value < available; value++) fireEvent.click(increase);
    expect(quantity()).toHaveTextContent(String(available));
    expect(screen.queryByText(/Vui lòng giảm số lượng/)).not.toBeInTheDocument();
    fireEvent.click(increase);
    expect(screen.getByText('Chỉ còn ' + available + ' sản phẩm. Vui lòng giảm số lượng.')).toBeVisible();
    expect(quantity()).toHaveTextContent(String(available));
    expect(increase).toBeEnabled();
    expect(increase).not.toHaveAttribute('aria-disabled');
    expect(api.addToCart).not.toHaveBeenCalled();
    // The warning is about the old number, so it goes once the customer lowers it.
    fireEvent.click(screen.getByRole('button', { name: 'Giảm số lượng' }));
    expect(screen.queryByText(/Vui lòng giảm số lượng/)).not.toBeInTheDocument();
    expect(quantity()).toHaveTextContent(String(available - 1));
  });

  test('ST-CTR-06 shows MSG58 when the cart already holds remaining stock and the customer presses +', async () => {
    const api = fakeApi({
      getProduct: jest.fn().mockResolvedValue({ data: product({ available: 2 }) }),
      getCart: jest.fn().mockResolvedValue({ data: cartOf([line({ quantity: 2, available: 2 })]) })
    });
    show(api, '/products/p1');
    await screen.findByRole('heading', { name: /^Thức ăn hạt cho chó/ });
    await waitFor(() => expect(api.getCart).toHaveBeenCalled());
    const increase = screen.getByRole('button', { name: 'Tăng số lượng' });
    expect(increase).toBeEnabled();
    fireEvent.click(increase);
    expect(screen.getByRole('alert')).toHaveTextContent('Chỉ còn 2 sản phẩm. Vui lòng giảm số lượng.');
    expect(screen.getByRole('status', { name: 'Số lượng' })).toHaveTextContent('1');
  });

  test('AC-13 shows MSG58 for the only sellable item instead of silently locking +', async () => {
    show(fakeApi({ getProduct: jest.fn().mockResolvedValue({ data: product({ available: 1 }) }) }), '/products/p1');
    await screen.findByRole('heading', { name: /^Thức ăn hạt cho chó/ });
    fireEvent.click(screen.getByRole('button', { name: 'Tăng số lượng' }));
    expect(screen.getByText('Chỉ còn 1 sản phẩm. Vui lòng giảm số lượng.')).toBeVisible();
  });

  test('AC-13 out of stock still locks the stepper and shows only MSG98', async () => {
    show(fakeApi({ getProduct: jest.fn().mockResolvedValue({ data: product({ available: 0, inStock: false }) }) }), '/products/p1');
    expect(await screen.findByText('Sản phẩm này đã hết hàng.')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Tăng số lượng' })).toBeDisabled();
    expect(screen.queryByText(/Chỉ còn/)).not.toBeInTheDocument();
  });

  test('re-reads the stock and shows how many are left when the quantity is too high', async () => {
    const error = Object.assign(new Error('x'), { code: 'PRODUCT_QUANTITY_EXCEEDS_AVAILABLE', status: 409 });
    const api = fakeApi({ addToCart: jest.fn().mockRejectedValue(error) });
    show(api, '/products/p1');
    await screen.findByRole('heading', { name: /^Thức ăn hạt cho chó/ });
    api.getProduct.mockResolvedValue({ data: product({ available: 1 }) });
    fireEvent.click(screen.getByRole('button', { name: 'Thêm vào giỏ hàng' }));
    expect(await screen.findByText('Chỉ còn 1 sản phẩm. Vui lòng giảm số lượng.')).toBeVisible();
  });

  test('sends a guest to sign in and remembers the product page', async () => {
    const api = fakeApi();
    show(api, '/products/p1', null);
    await screen.findByRole('heading', { name: /^Thức ăn hạt cho chó/ });
    fireEvent.click(screen.getByRole('button', { name: 'Thêm vào giỏ hàng' }));
    expect(await screen.findByTestId('where')).toHaveTextContent('/sign-in|/products/p1');
    expect(api.addToCart).not.toHaveBeenCalled();
  });
});

describe('Shopping Cart', () => {
  beforeEach(() => {
    window.HTMLDialogElement.prototype.showModal = jest.fn(function () { this.setAttribute('open', ''); });
    window.HTMLDialogElement.prototype.close = jest.fn(function () { this.removeAttribute('open'); });
  });

  test('explains an empty cart', async () => {
    show(fakeApi(), '/customer/cart');
    expect(await screen.findByText('Giỏ hàng của bạn đang trống. Vui lòng chọn sản phẩm trước.')).toBeVisible();
  });

  test('UC-61 selection affects only deletion, supports cancellation and removes the exact selected IDs', async () => {
    const rows = [line(), line({ productId: 'p2', name: 'Pate', lineTotal: 100000 }), line({ productId: 'p3', name: 'Vòng cổ', lineTotal: 120000 })];
    const api = fakeApi({ getCart: jest.fn().mockResolvedValue({ data: cartOf(rows) }),
      removeCartLines: jest.fn().mockResolvedValue(cartOf([rows[1]])) });
    show(api, '/customer/cart');
    const all = await screen.findByRole('checkbox', { name: 'Chọn tất cả' });
    expect(screen.getByRole('link', { name: 'Tiếp tục mua sắm' })).toHaveClass('pwc-action-link');
    expect(screen.getByRole('link', { name: 'Pate' })).not.toHaveClass('pwc-action-link');
    expect(all).not.toBeChecked();
    expect(screen.getByRole('button', { name: 'Xóa đã chọn (0)' })).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox', { name: /^Chọn Thức ăn/ }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Chọn Vòng cổ' }));
    expect(all).toBePartiallyChecked();
    const summary = screen.getByRole('complementary', { name: 'Tóm tắt giỏ hàng' });
    expect(within(summary).getAllByText('720.000 đ')).toHaveLength(2);
    expect(within(summary).getByRole('link', { name: 'Thanh toán' })).toHaveAttribute('href', '/customer/product-checkout');
    fireEvent.click(screen.getByRole('button', { name: 'Xóa đã chọn (2)' }));
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Hủy' }));
    expect(api.removeCartLines).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Xóa đã chọn (2)' }));
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Xác nhận xóa' }));
    await waitFor(() => expect(api.removeCartLines).toHaveBeenCalledWith(['p1', 'p3']));
    expect(api.removeCartLine).not.toHaveBeenCalled();
    expect(await screen.findByText('1 sản phẩm')).toBeVisible();
    expect(screen.getByRole('checkbox', { name: 'Chọn Pate' })).not.toBeChecked();
    expect(within(summary).getAllByText('100.000 đ')).toHaveLength(2);
  });

  test('UC-61 select all, deselect all and empty-cart MSG100 after confirmed deletion', async () => {
    const api = fakeApi({ getCart: jest.fn().mockResolvedValue({ data: cartOf([line(), line({ productId: 'p2', name: 'Pate' })]) }),
      removeCartLines: jest.fn().mockResolvedValue(cartOf([])) });
    show(api, '/customer/cart');
    const all = await screen.findByRole('checkbox', { name: 'Chọn tất cả' });
    fireEvent.click(all);
    expect(all).toBeChecked();
    fireEvent.click(all);
    expect(screen.getByRole('button', { name: 'Xóa đã chọn (0)' })).toBeDisabled();
    fireEvent.click(all);
    fireEvent.click(screen.getByRole('button', { name: 'Xóa đã chọn (2)' }));
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Xác nhận xóa' }));
    expect(await screen.findByText('Giỏ hàng của bạn đang trống. Vui lòng chọn sản phẩm trước.')).toBeVisible();
    expect(api.removeCartLines).toHaveBeenCalledTimes(1);
  });

  test('UC-61 failed batch reloads cart and never silently deletes other products', async () => {
    const api = fakeApi({ getCart: jest.fn().mockResolvedValue({ data: cartOf([line(), line({ productId: 'p2', name: 'Pate' })]) }),
      removeCartLines: jest.fn().mockRejectedValue({ code: 'NETWORK_ERROR' }) });
    show(api, '/customer/cart');
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Chọn Pate' }));
    fireEvent.click(screen.getByRole('button', { name: 'Xóa đã chọn (1)' }));
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Xác nhận xóa' }));
    await screen.findByRole('alert');
    expect(api.removeCartLines).toHaveBeenCalledWith(['p2']);
    expect(api.removeCartLines).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('checkbox', { name: 'Chọn Pate' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: /^Chọn Thức ăn/ })).not.toBeChecked();
  });

  test('lists lines with totals, changes quantity and removes a line', async () => {
    const api = fakeApi({ getCart: jest.fn().mockResolvedValue({ data: cartOf([line(), line({ productId: 'p3', code: 'SP-0031', name: 'Dây dắt chó, dài 1,2 m',
      unitPrice: 100000, quantity: 1, lineTotal: 100000, available: 9 })]) }),
    setCartLine: jest.fn().mockResolvedValue(cartOf([line({ quantity: 3, lineTotal: 750000 })])),
    removeCartLine: jest.fn().mockResolvedValue(cartOf([])) });
    show(api, '/customer/cart');
    expect(await screen.findByText('2 sản phẩm')).toBeVisible();
    const summary = screen.getByRole('complementary', { name: 'Tóm tắt giỏ hàng' });
    expect(within(summary).getAllByText('600.000 đ')).toHaveLength(2);
    expect(within(summary).getByRole('link', { name: 'Thanh toán' })).toHaveAttribute('href', '/customer/product-checkout');
    fireEvent.click(screen.getAllByRole('button', { name: 'Tăng số lượng' })[0]);
    await waitFor(() => expect(api.setCartLine).toHaveBeenCalledWith('p1', 3));    fireEvent.click(await screen.findByRole('button', { name: /Xoá .* khỏi giỏ hàng/ }));
    await waitFor(() => expect(api.removeCartLine).toHaveBeenCalledWith('p1'));
    expect(await screen.findByText('Giỏ hàng của bạn đang trống. Vui lòng chọn sản phẩm trước.')).toBeVisible();
  });

  test('increments a cart line from 99 to its 100 sellable units', async () => {
    const api = fakeApi({
      getCart: jest.fn().mockResolvedValue({ data: cartOf([line({ quantity: 99, available: 100 })]) }),
      setCartLine: jest.fn().mockResolvedValue(cartOf([line({ quantity: 100, available: 100 })]))
    });
    show(api, '/customer/cart');
    const increase = await screen.findByRole('button', { name: 'Tăng số lượng' });
    fireEvent.click(increase);
    await waitFor(() => expect(api.setCartLine).toHaveBeenCalledWith('p1', 100));
    expect(await screen.findByText('100')).toBeVisible();
    expect(increase).toBeDisabled();
  });

  test('AC-14 keeps + locked at the sellable quantity in the cart, unlike Product Details', async () => {
    show(fakeApi({ getCart: jest.fn().mockResolvedValue({ data: cartOf([line({ quantity: 15, available: 15, lineTotal: 3750000 })]) }) }), '/customer/cart');
    expect(await screen.findByRole('button', { name: 'Tăng số lượng' })).toBeDisabled();
  });

  test('blocks checkout while a line exceeds what can be sold', async () => {
    const api = fakeApi({ getCart: jest.fn().mockResolvedValue({ data: cartOf([line({ quantity: 5, available: 2, exceedsAvailable: true })]) }) });
    show(api, '/customer/cart');
    expect(await screen.findByText('Chỉ còn 2 sản phẩm. Vui lòng giảm số lượng.')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Thanh toán' })).toBeDisabled();
  });
});

describe('Product Checkout', () => {
  const withCart = (over = {}) => fakeApi({ getCart: jest.fn().mockResolvedValue({ data: cartOf([line()]) }), ...over });

  test('asks for an address before a delivery order when there are several and does not call the API', async () => {
    const api = withCart({ addresses: jest.fn().mockResolvedValue({ data: [{ id: 'a1', label: 'Nhà', areaOpen: true }, { id: 'a2', label: 'Văn phòng', areaOpen: true }] }) });
    show(api, '/customer/product-checkout');
    await screen.findByRole('option', { name: 'Văn phòng' });
    expect(screen.getByLabelText('Địa chỉ nhận hàng')).toHaveValue('');
    fireEvent.click(screen.getByRole('button', { name: 'Đặt hàng' }));
    expect(await screen.findByText('Vui lòng chọn địa chỉ nhận hàng.')).toBeVisible();
    expect(api.placeOrder).not.toHaveBeenCalled();
  });

  test('ST-ORD-09 waits for a delayed address before showing the fee and allowing delivery', async () => {
    const addresses = Promise.withResolvers();
    const api = withCart({
      addresses: jest.fn().mockReturnValue(addresses.promise),
      placeOrder: jest.fn().mockResolvedValue(order())
    });
    show(api, '/customer/product-checkout');
    const summary = await screen.findByRole('complementary', { name: 'Đơn hàng của bạn' });
    const submit = within(summary).getByRole('button', { name: 'Đặt hàng' });
    fireEvent.click(submit);
    expect(screen.queryByText('Vui lòng chọn địa chỉ nhận hàng.')).not.toBeInTheDocument();
    expect(submit).toBeDisabled();
    expect(within(summary).queryByText('Phí giao hàng')).not.toBeInTheDocument();
    expect(api.placeOrder).not.toHaveBeenCalled();

    addresses.resolve({ data: [{ id: 'a1', label: 'Nhà', areaOpen: true }] });
    expect(await within(summary).findByText('25.000 đ')).toBeVisible();
    expect(within(summary).getByText('525.000 đ')).toBeVisible();
    expect(screen.getByLabelText('Địa chỉ nhận hàng')).toHaveValue('a1');
    expect(screen.queryByText('Vui lòng chọn địa chỉ nhận hàng.')).not.toBeInTheDocument();
    expect(submit).toBeEnabled();
    fireEvent.click(submit);
    expect(await screen.findByTestId('where')).toHaveTextContent('/customer/product-orders||DH-0031');
    expect(api.placeOrder).toHaveBeenCalledTimes(1);
    expect(api.placeOrder).toHaveBeenCalledWith({ receiveMethod: 'DELIVERY', paymentMethod: 'COD', addressId: 'a1' }, expect.any(String));
  });

  test('ST-ORD-09 clears MSG101 when refreshed addresses auto-select the only valid address', async () => {
    const api = withCart({
      addresses: jest.fn().mockResolvedValue({ data: [] }),
      placeOrder: jest.fn().mockResolvedValue(order())
    });
    const rerender = show(api, '/customer/product-checkout');
    await screen.findByText('Bạn chưa có địa chỉ.', { exact: false });
    const summary = screen.getByRole('complementary', { name: 'Đơn hàng của bạn' });
    fireEvent.click(within(summary).getByRole('button', { name: 'Đặt hàng' }));
    const message = 'Vui lòng chọn địa chỉ nhận hàng.';
    expect(await screen.findByText(message)).toBeVisible();
    expect(api.placeOrder).not.toHaveBeenCalled();

    const addresses = Promise.withResolvers();
    rerender({ ...api, addresses: jest.fn().mockReturnValue(addresses.promise) });
    addresses.resolve({ data: [{ id: 'a1', label: 'Nhà', areaOpen: true }] });
    expect(await screen.findByRole('option', { name: 'Nhà' })).toBeVisible();
    expect(screen.getByLabelText('Địa chỉ nhận hàng')).toHaveValue('a1');
    expect(screen.queryByText(message)).not.toBeInTheDocument();
    expect(within(summary).getByText('25.000 đ')).toBeVisible();
    fireEvent.click(within(summary).getByRole('button', { name: 'Đặt hàng' }));
    expect(await screen.findByTestId('where')).toHaveTextContent('/customer/product-orders||DH-0031');
    expect(api.placeOrder).toHaveBeenCalledTimes(1);
  });

  test('preselects the only saved address so the order can be placed without choosing', async () => {
    const api = withCart({ placeOrder: jest.fn().mockResolvedValue(order()) });
    show(api, '/customer/product-checkout');
    await waitFor(() => expect(screen.getByLabelText('Địa chỉ nhận hàng')).toHaveValue('a1'));
    fireEvent.click(screen.getByRole('button', { name: 'Đặt hàng' }));
    expect(await screen.findByTestId('where')).toHaveTextContent('/customer/product-orders||DH-0031');
    expect(api.placeOrder).toHaveBeenCalledWith({ receiveMethod: 'DELIVERY', paymentMethod: 'COD', addressId: 'a1' }, expect.stringMatching(/^product-order:/));
  });

  test('previews the delivery fee from the cart and places a COD delivery order', async () => {
    const api = withCart({ placeOrder: jest.fn().mockResolvedValue(order()) });
    show(api, '/customer/product-checkout');
    const summary = await screen.findByRole('complementary', { name: 'Đơn hàng của bạn' });
    expect(await within(summary).findByText('25.000 đ')).toBeVisible();
    expect(within(summary).getByText('525.000 đ')).toBeVisible();
    fireEvent.change(await screen.findByLabelText('Địa chỉ nhận hàng'), { target: { value: 'a1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Đặt hàng' }));
    expect(await screen.findByTestId('where')).toHaveTextContent('/customer/product-orders||DH-0031');
    expect(api.placeOrder).toHaveBeenCalledWith({ receiveMethod: 'DELIVERY', paymentMethod: 'COD', addressId: 'a1' }, expect.stringMatching(/^product-order:/));
  });

  test('ST-ORD-09 allows delivery to an open area when the saved address has no confirmed pin', async () => {
    const api = withCart({
      addresses: jest.fn().mockResolvedValue({
        data: [{ id: 'a1', label: 'Nhà Ba Đình', served: false, areaOpen: true, pointConfirmedAt: null }]
      }),
      placeOrder: jest.fn().mockResolvedValue(order())
    });
    show(api, '/customer/product-checkout');
    expect(await screen.findByRole('option', { name: 'Nhà Ba Đình', exact: true })).toBeEnabled();
    expect(screen.queryByText('Rất tiếc, chúng tôi chưa phục vụ địa chỉ này.')).not.toBeInTheDocument();
    expect(screen.getByText('25.000 đ')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Đặt hàng' }));
    expect(await screen.findByTestId('where')).toHaveTextContent('/customer/product-orders||DH-0031');
    expect(api.placeOrder).toHaveBeenCalledWith({ receiveMethod: 'DELIVERY', paymentMethod: 'COD', addressId: 'a1' }, expect.any(String));
  });

  test('pickup needs no address, has no delivery fee and is paid at the shop', async () => {
    const addresses = Promise.withResolvers();
    const api = withCart({
      addresses: jest.fn().mockReturnValue(addresses.promise),
      placeOrder: jest.fn().mockResolvedValue(order({ receiveMethod: 'PICKUP', paymentMethod: 'PAY_AT_SHOP', shippingFee: 0, total: 500000, deliveryAddress: null }))
    });
    show(api, '/customer/product-checkout');
    expect(await screen.findByRole('button', { name: 'Đặt hàng' })).toBeDisabled();
    fireEvent.click(screen.getByLabelText(/Nhận tại cửa hàng/));
    expect(screen.queryByLabelText('Địa chỉ nhận hàng')).not.toBeInTheDocument();
    expect(screen.getByText('Trả tại cửa hàng')).toBeVisible();
    expect(screen.queryByText('Phí giao hàng')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Đặt hàng' }));
    await waitFor(() => expect(api.placeOrder).toHaveBeenCalledWith({ receiveMethod: 'PICKUP', paymentMethod: 'PAY_AT_SHOP' }, expect.any(String)));
  });

  test('reports a stock conflict with the refreshed quantity and creates no order', async () => {
    const error = Object.assign(new Error('x'), { code: 'PRODUCT_QUANTITY_EXCEEDS_AVAILABLE', status: 409 });
    const api = withCart({ placeOrder: jest.fn().mockRejectedValue(error) });
    show(api, '/customer/product-checkout');
    fireEvent.click(await screen.findByLabelText(/Nhận tại cửa hàng/));
    api.getCart.mockResolvedValue({ data: cartOf([line({ quantity: 2, available: 1, exceedsAvailable: true })]) });
    fireEvent.click(screen.getByRole('button', { name: 'Đặt hàng' }));
    expect(await screen.findByText('Chỉ còn 1 sản phẩm. Vui lòng giảm số lượng.')).toBeVisible();
    expect(screen.queryByTestId('where')).not.toBeInTheDocument();
  });

  test('ST-ORD-09 labels a closed saved address and blocks prepaid delivery without a fee or payOS link', async () => {
    const api = withCart({
      addresses: jest.fn().mockResolvedValue({ data: [{ id: 'a1', label: 'Nhà Ba Đình', areaOpen: false }] }),
      createPaymentLink: jest.fn()
    });
    show(api, '/customer/product-checkout');
    const option = await screen.findByRole('option', { name: 'Nhà Ba Đình — Ngoài khu vực phục vụ' });
    expect(option).toBeDisabled();
    const select = screen.getByLabelText('Địa chỉ nhận hàng');
    const summary = screen.getByRole('complementary', { name: 'Đơn hàng của bạn' });
    fireEvent.click(screen.getByLabelText(/Thanh toán trước qua payOS/));
    fireEvent.click(screen.getByRole('button', { name: 'Đặt hàng' }));

    const message = screen.getByText('Rất tiếc, chúng tôi chưa phục vụ địa chỉ này.');
    expect(select.nextElementSibling).toBe(message);
    expect(select).toHaveAccessibleDescription(message.textContent);
    expect(summary).not.toContainElement(message);
    expect(within(summary).queryByText('Phí giao hàng')).not.toBeInTheDocument();
    expect(api.placeOrder).not.toHaveBeenCalled();
    expect(api.createPaymentLink).not.toHaveBeenCalled();
  });

  test('ST-ORD-09 clears the quoted fee and refreshes the address when delivery is refused after checkout loads', async () => {
    const areaError = Object.assign(new Error('area closed'), { code: 'ADDRESS_OUT_OF_SERVICE_AREA', status: 422 });
    const address = { id: 'a1', label: 'Nhà Ba Đình', areaOpen: true };
    const api = withCart({
      addresses: jest.fn().mockResolvedValueOnce({ data: [address] })
        .mockResolvedValue({ data: [{ ...address, areaOpen: false }] }),
      placeOrder: jest.fn().mockRejectedValue(areaError),
      createPaymentLink: jest.fn()
    });
    show(api, '/customer/product-checkout');
    const select = await screen.findByLabelText('Địa chỉ nhận hàng');
    const summary = screen.getByRole('complementary', { name: 'Đơn hàng của bạn' });
    expect(await within(summary).findByText('25.000 đ')).toBeVisible();
    fireEvent.click(screen.getByLabelText(/Thanh toán trước qua payOS/));
    fireEvent.click(screen.getByRole('button', { name: 'Đặt hàng' }));

    const message = await screen.findByText('Rất tiếc, chúng tôi chưa phục vụ địa chỉ này.');
    expect(select.nextElementSibling).toBe(message);
    expect(within(summary).queryByText('Phí giao hàng')).not.toBeInTheDocument();
    expect(await screen.findByRole('option', { name: 'Nhà Ba Đình — Ngoài khu vực phục vụ' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Đặt hàng' })).toBeDisabled();
    expect(api.placeOrder).toHaveBeenCalledTimes(1);
    expect(api.createPaymentLink).not.toHaveBeenCalled();

    api.addresses.mockResolvedValueOnce({ data: [address] });
    fireEvent.click(screen.getByRole('button', { name: 'Tải lại địa chỉ' }));
    expect(await within(summary).findByText('25.000 đ')).toBeVisible();
    expect(screen.queryByText(message.textContent)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Đặt hàng' })).toBeEnabled();
  });

  test('ST-ORD-09 restores the delivery fee and allows ordering when address revalidation reopens the area', async () => {
    const areaError = Object.assign(new Error('area closed'), { code: 'ADDRESS_OUT_OF_SERVICE_AREA', status: 422 });
    const address = { id: 'a1', label: 'Nhà Ba Đình', areaOpen: true };
    const revalidation = Promise.withResolvers();
    const api = withCart({
      addresses: jest.fn().mockResolvedValueOnce({ data: [address] }).mockReturnValueOnce(revalidation.promise),
      placeOrder: jest.fn().mockRejectedValueOnce(areaError).mockResolvedValueOnce(order())
    });
    show(api, '/customer/product-checkout');
    const summary = await screen.findByRole('complementary', { name: 'Đơn hàng của bạn' });
    expect(await within(summary).findByText('25.000 đ')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Đặt hàng' }));
    const message = 'Rất tiếc, chúng tôi chưa phục vụ địa chỉ này.';
    expect(await screen.findByText(message)).toBeVisible();
    expect(screen.getByRole('button', { name: 'Đặt hàng' })).toBeDisabled();
    expect(within(summary).queryByText('Phí giao hàng')).not.toBeInTheDocument();

    revalidation.resolve({ data: [address] });
    expect(await within(summary).findByText('25.000 đ')).toBeVisible();
    expect(within(summary).getByText('525.000 đ')).toBeVisible();
    expect(screen.queryByText(message)).not.toBeInTheDocument();
    const submit = screen.getByRole('button', { name: 'Đặt hàng' });
    expect(submit).toBeEnabled();
    fireEvent.click(submit);

    expect(await screen.findByTestId('where')).toHaveTextContent('/customer/product-orders||DH-0031');
    expect(api.placeOrder).toHaveBeenCalledTimes(2);
    expect(api.placeOrder.mock.calls[1]).toEqual(api.placeOrder.mock.calls[0]);
  });

  test('says a service-area failure plainly', async () => {
    const error = Object.assign(new Error('x'), { code: 'ADDRESS_OUT_OF_SERVICE_AREA', status: 422 });
    const address = { id: 'a1', label: 'Nhà', areaOpen: true };
    const addresses = jest.fn().mockResolvedValueOnce({ data: [address] })
      .mockResolvedValue({ data: [{ ...address, areaOpen: false }] });
    show(withCart({ addresses, placeOrder: jest.fn().mockRejectedValue(error) }), '/customer/product-checkout');
    await screen.findByRole('option', { name: 'Nhà' });
    fireEvent.click(screen.getByRole('button', { name: 'Đặt hàng' }));
    expect(await screen.findByText('Rất tiếc, chúng tôi chưa phục vụ địa chỉ này.')).toBeVisible();
  });

  test('ST-ORD-09 shows MSG101 and MSG18 under the delivery address field, not inside order summary', async () => {
    const error = Object.assign(new Error('x'), { code: 'ADDRESS_OUT_OF_SERVICE_AREA', status: 422 });
    const address = { id: 'a1', label: 'Nhà ngoài vùng', areaOpen: true };
    const otherAddress = { id: 'a2', label: 'Văn phòng', areaOpen: true };
    const api = withCart({
      addresses: jest.fn().mockResolvedValueOnce({ data: [address, otherAddress] })
        .mockResolvedValue({ data: [{ ...address, areaOpen: false }, otherAddress] }),
      placeOrder: jest.fn().mockRejectedValue(error)
    });
    show(api, '/customer/product-checkout');
    const select = await screen.findByLabelText('Địa chỉ nhận hàng');
    const summary = screen.getByLabelText('Đơn hàng của bạn');

    fireEvent.click(screen.getByRole('button', { name: 'Đặt hàng' }));
    const missingErr = document.getElementById('delivery-address-error');
    expect(missingErr).toBeVisible();
    expect(missingErr).toHaveTextContent('Vui lòng chọn địa chỉ nhận hàng.');
    expect(select).toHaveAttribute('aria-invalid', 'true');
    expect(select).toHaveAttribute('aria-describedby', 'delivery-address-error');
    expect(summary).not.toContainElement(missingErr);
    expect(api.placeOrder).not.toHaveBeenCalled();

    fireEvent.change(select, { target: { value: 'a1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Đặt hàng' }));
    await waitFor(() => {
      const areaErr = document.getElementById('delivery-address-error');
      expect(areaErr).toBeVisible();
      expect(areaErr).toHaveTextContent('Rất tiếc, chúng tôi chưa phục vụ địa chỉ này.');
      expect(summary).not.toContainElement(areaErr);
    });
  });

  test('reuses the same operation key when the outcome was uncertain', async () => {
    const timeout = Object.assign(new Error('x'), { code: 'TIMEOUT' });
    const api = withCart({ placeOrder: jest.fn().mockRejectedValueOnce(timeout).mockResolvedValueOnce(order()) });
    show(api, '/customer/product-checkout');
    fireEvent.change(await screen.findByLabelText('Địa chỉ nhận hàng'), { target: { value: 'a1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Đặt hàng' }));
    expect(await screen.findByText(/Chưa nhận được xác nhận đơn hàng/)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Đặt hàng' }));
    await waitFor(() => expect(api.placeOrder).toHaveBeenCalledTimes(2));
    expect(api.placeOrder.mock.calls[1][1]).toBe(api.placeOrder.mock.calls[0][1]);
  });
});

describe('My Orders', () => {
  test('explains that there are no orders yet', async () => {
    show(fakeApi(), '/customer/product-orders');
    expect(await screen.findByText('Bạn chưa có đơn hàng nào.')).toBeVisible();
  });

  test('lists orders, shows the selected order with its tracking code and confirms a fresh order', async () => {
    const delivered = order({ id: 'o2', code: 'DH-0024', status: 'DELIVERED', paid: true, trackingCode: 'VN0000000001' });
    show(fakeApi({ listOrders: jest.fn().mockResolvedValue({ data: [order(), delivered] }) }), '/customer/product-orders');
    expect(await screen.findByRole('complementary', { name: 'Chi tiết đơn DH-0031' })).toHaveTextContent('VN7284915603');
    fireEvent.click(screen.getByRole('button', { name: 'Xem đơn DH-0024' }));
    const detail = await screen.findByRole('complementary', { name: 'Chi tiết đơn DH-0024' });
    expect(detail).toHaveTextContent('Đã giao hàng');
    expect(detail).toHaveTextContent('Đã thanh toán');
    expect(within(detail).getByText('12 Nguyễn Trãi, Thanh Xuân, Hà Nội')).toBeVisible();
  });
});

describe('Catalog Redesign Regressions', () => {
  test('ProductListPage sends pre-pagination price, stock, minRating, sort filters and supports removable filter chips', async () => {
    const api = fakeApi();
    show(api, '/products', null);
    await screen.findByRole('link', { name: /^Thức ăn hạt cho chó/ });
    fireEvent.change(screen.getByLabelText('Sắp xếp'), { target: { value: 'price_asc' } });
    fireEvent.click(screen.getByRole('checkbox', { name: 'Chỉ hiện còn hàng' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Từ 4 sao trở lên' }));
    fireEvent.click(screen.getByRole('button', { name: '100k – 300k' }));
    await waitFor(() => expect(api.listProducts).toHaveBeenLastCalledWith(expect.objectContaining({
      minPrice: '100000', maxPrice: '300000', inStock: true, minRating: '4', sort: 'price_asc'
    }), expect.any(Object)));
    expect(screen.getByRole('button', { name: /Bỏ lọc Chỉ còn hàng/ })).toBeVisible();
    expect(screen.getByRole('button', { name: /Bỏ lọc Từ 4 sao/ })).toBeVisible();
  });

  test('ProductDetailsPage preserves selected quantity across /sign-in redirect and restores clamped ?qty= on return', async () => {
    const api = fakeApi({ getProduct: jest.fn().mockResolvedValue({ data: product({ available: 3 }) }) });
    show(api, '/products/p1', null);
    await screen.findByRole('heading', { name: /^Thức ăn hạt cho chó/ });
    fireEvent.click(screen.getByRole('button', { name: 'Tăng số lượng' }));
    fireEvent.click(screen.getByRole('button', { name: 'Tăng số lượng' }));
    fireEvent.click(screen.getByRole('button', { name: 'Thêm vào giỏ hàng' }));
    expect(await screen.findByTestId('where')).toHaveTextContent('/sign-in|/products/p1?qty=3|');

    show(api, '/products/p1?qty=5', customer);
    await screen.findByRole('heading', { name: /^Thức ăn hạt cho chó/ });
    await waitFor(() => expect(screen.getByRole('status', { name: 'Số lượng' })).toHaveTextContent('3'));
  });

  test('ProductDetailsPage renders verified 5-star breakdown and hides 1-page review pagination', async () => {
    const api = fakeApi({
      getProduct: jest.fn().mockResolvedValue({ data: product({ ratingAverage: 4.7, ratingCount: 3 }) }),
      listProductRatings: jest.fn().mockResolvedValue({
        data: {
          summary: { average: 4.7, count: 3 },
          distribution: { 5: 2, 4: 1, 3: 0, 2: 0, 1: 0 },
          items: [{ id: 'r1', reviewerName: 'Lan', rating: 5, comment: 'Rất tốt', submittedAt: '2026-11-01T00:00:00.000Z' }]
        },
        meta: { page: { page: 1, limit: 10, total: 3 } }
      })
    });
    show(api, '/products/p1', null);
    const breakdown = await screen.findByLabelText('Phân bố đánh giá theo số sao');
    expect(within(breakdown).getByText('5 sao')).toBeVisible();
    expect(within(breakdown).getByText('2')).toBeVisible();
    expect(screen.queryByRole('navigation', { name: /Phân trang/ })).not.toBeInTheDocument();
  });
});
