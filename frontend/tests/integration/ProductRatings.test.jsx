import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { SessionProvider } from '../../src/contexts/SessionContext.jsx';
import { ProductCartProvider } from '../../src/contexts/ProductCartContext.jsx';
import { ProductListPage } from '../../src/pages/public/ProductListPage.jsx';
import { ProductDetailsPage } from '../../src/pages/public/ProductDetailsPage.jsx';
import { MyProductOrdersPage } from '../../src/pages/customer/MyProductOrdersPage.jsx';
import { AdminProductRatingsPage } from '../../src/pages/admin/AdminProductRatingsPage.jsx';
import { AppRoutes } from '../../src/routes/AppRoutes.jsx';

if (!window.HTMLDialogElement.prototype.showModal) {
  window.HTMLDialogElement.prototype.showModal = function showModal() { this.open = true; };
}
if (!window.HTMLDialogElement.prototype.close) {
  window.HTMLDialogElement.prototype.close = function close() { this.open = false; };
}

const ratedProduct = {
  id: 'p1',
  code: 'SP-0001',
  name: 'Thức ăn hạt cho chó',
  category: 'FOOD',
  petType: 'DOG',
  sellingPrice: 250000,
  available: 12,
  inStock: true,
  photos: ['/assets/products/sp1.webp'],
  description: 'Thức ăn hạt giàu dinh dưỡng.',
  ratingAverage: 4.6,
  ratingCount: 12
};

const unratedProduct = {
  ...ratedProduct,
  id: 'p2',
  code: 'SP-0002',
  name: 'Vòng cổ chuông cho mèo',
  category: 'ACCESSORY',
  petType: 'CAT',
  sellingPrice: 85000,
  ratingAverage: null,
  ratingCount: 0
};

const deliveredOrder = {
  id: 'a'.repeat(24),
  code: 'DH-0041',
  createdAt: '2026-11-10T03:00:00.000Z',
  deliveredAt: '2026-11-12T06:00:00.000Z',
  deliveredBy: 'STAFF',
  receiveMethod: 'DELIVERY',
  paymentMethod: 'COD',
  paid: true,
  status: 'DELIVERED',
  version: 1,
  deliveryAddress: { label: 'Nhà', location: '12 Nguyễn Trãi, Hà Nội', areaCode: 'DISTRICT_THANH_XUAN' },
  lines: [
    {
      productId: 'p1',
      productCode: 'SP-0001',
      productName: 'Thức ăn hạt cho chó',
      productPhoto: '/assets/products/sp1.webp',
      quantity: 1,
      unitPrice: 250000,
      unitDiscount: 0,
      lineTotal: 250000,
      rated: false,
      canRate: true,
      ratingDeadlineAt: '2026-12-12T06:00:00.000Z'
    },
    {
      productId: 'p2',
      productCode: 'SP-0002',
      productName: 'Vòng cổ chuông cho mèo',
      productPhoto: '/assets/products/sp2.webp',
      quantity: 1,
      unitPrice: 85000,
      unitDiscount: 0,
      lineTotal: 85000,
      rated: true,
      canRate: false,
      ratingDeadlineAt: '2026-12-12T06:00:00.000Z'
    }
  ],
  subtotal: 335000,
  shippingFee: 25000,
  total: 360000
};

function renderShop(api, path, user = null) {
  const adapter = {
    resolve: async () => (user ? { status: 'authenticated', user } : { status: 'guest' }),
    getCsrfToken: () => 'csrf-token'
  };
  return render(
    <MemoryRouter initialEntries={[path]}>
      <SessionProvider adapter={adapter}>
        <ProductCartProvider api={api}>
          <Routes>
            <Route path="/products" element={<ProductListPage />} />
            <Route path="/products/:productId" element={<ProductDetailsPage />} />
            <Route path="/customer/product-orders" element={<MyProductOrdersPage />} />
          </Routes>
        </ProductCartProvider>
      </SessionProvider>
    </MemoryRouter>
  );
}

describe('Product List & Product Details ratings (UC-55, UC-56)', () => {
  test('Product List shows average + count on rated card and nothing on unrated card', async () => {
    const api = {
      listProducts: jest.fn().mockResolvedValue({ data: [ratedProduct, unratedProduct], meta: {} }),
      getCart: jest.fn().mockResolvedValue({ data: { lines: [], lineCount: 0, subtotal: 0, total: 0, deliveryFee: 25000, hasUnavailable: false } })
    };
    renderShop(api, '/products', null);
    const ratedTitle = await screen.findByRole('link', { name: 'Thức ăn hạt cho chó' });
    const ratedCard = ratedTitle.closest('article');
    expect(within(ratedCard).getByText('4,6')).toBeVisible();
    expect(within(ratedCard).getByText('(12 đánh giá)')).toBeVisible();

    const unratedCard = screen.getByRole('link', { name: 'Vòng cổ chuông cho mèo' }).closest('article');
    expect(within(unratedCard).queryByText(/đánh giá/i)).not.toBeInTheDocument();
  });

  test('Product Details shows summary under title and paginated shown ratings with shortened name for guest', async () => {
    const api = {
      getProduct: jest.fn().mockResolvedValue({ data: ratedProduct }),
      listProductRatings: jest.fn().mockResolvedValue({
        data: {
          summary: { average: 4.6, count: 12 },
          items: [
            { id: 'r1', reviewerName: 'Nguyễn V. A.', rating: 5, comment: 'Hạt thơm ngon', submittedAt: '2026-11-24T08:00:00.000Z' }
          ]
        },
        meta: { page: { page: 1, limit: 10, total: 12 } }
      }),
      getCart: jest.fn().mockResolvedValue({ data: { lines: [], lineCount: 0, subtotal: 0, total: 0, deliveryFee: 25000, hasUnavailable: false } })
    };
    renderShop(api, '/products/p1', null);
    expect(await screen.findByText('4,6')).toBeVisible();
    expect(screen.getByText('(12 đánh giá)')).toBeVisible();
    expect(screen.getByRole('heading', { name: 'Đánh giá của khách hàng' })).toBeVisible();
    expect(await screen.findByText('Nguyễn V. A.')).toBeVisible();
    expect(screen.getByText('Hạt thơm ngon')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Trang 2' })).toBeVisible();
  });

  test('UC56 rating pagination anchors scrolling to the rating heading during and after loading', async () => {
    let resolveNext;
    const first = { data: { summary: { average: 4.6, count: 12 }, items: [
      { id: 'r1', reviewerName: 'Khách A.', rating: 5, comment: 'Trang đầu', submittedAt: '2026-11-24T08:00:00.000Z' }
    ] }, meta: { page: { page: 1, limit: 10, total: 12 } } };
    const api = {
      getProduct: jest.fn().mockResolvedValue({ data: ratedProduct }),
      listProductRatings: jest.fn().mockResolvedValueOnce(first).mockImplementationOnce(() =>
        new Promise(resolve => { resolveNext = resolve; })),
      getCart: jest.fn().mockResolvedValue({ data: { lines: [], lineCount: 0, subtotal: 0, total: 0, deliveryFee: 25000, hasUnavailable: false } })
    };
    renderShop(api, '/products/p1', null);
    const next = await screen.findByRole('button', { name: 'Trang 2' });
    const heading = screen.getByRole('heading', { name: 'Đánh giá của khách hàng' });
    const section = heading.closest('section');
    heading.scrollIntoView = jest.fn();
    jest.spyOn(section, 'getBoundingClientRect').mockReturnValue({ height: 900 });
    fireEvent.click(next);
    expect(heading).toHaveFocus();
    await screen.findByText('Đang tải đánh giá…');
    expect(section.style.minHeight).toBe('900px');
    expect(heading.scrollIntoView).toHaveBeenCalledWith({ block: 'start', behavior: 'instant' });
    await waitFor(() => expect(api.listProductRatings).toHaveBeenCalledWith('p1', { page: 2, limit: 10 }, expect.anything()));
    const before = heading.scrollIntoView.mock.calls.length;
    resolveNext({ data: { ...first.data, items: [{ ...first.data.items[0], id: 'r2', comment: 'Trang tiếp theo' }] },
      meta: { page: { page: 2, limit: 10, total: 12 } } });
    expect(await screen.findByText('Trang tiếp theo')).toBeVisible();
    expect(section.style.minHeight).toBe('');
    expect(heading.scrollIntoView.mock.calls.length).toBeGreaterThan(before);
    expect(screen.getByRole('button', { name: 'Trang 2' })).toHaveAttribute('aria-current', 'page');
  });

  test('UC56 retries a failed ratings read without collapsing the product detail or requesting a page scroll', async () => {
    const api = {
      getProduct: jest.fn().mockResolvedValue({ data: ratedProduct }),
      listProductRatings: jest.fn().mockRejectedValueOnce({ status: 503, code: 'HTTP_ERROR' })
        .mockResolvedValueOnce({ data: { summary: { average: 4.6, count: 12 }, items: [
          { id: 'r1', reviewerName: 'Khách A.', rating: 5, comment: 'Đã tải lại đánh giá', submittedAt: '2026-11-24T08:00:00.000Z' }
        ] }, meta: { page: { page: 1, limit: 10, total: 12 } } }),
      getCart: jest.fn().mockResolvedValue({ data: { lines: [], lineCount: 0, subtotal: 0, total: 0, deliveryFee: 25000, hasUnavailable: false } })
    };
    renderShop(api, '/products/p1', null);
    expect(await screen.findByText('Chưa tải được đánh giá')).toBeVisible();
    const heading = screen.getByRole('heading', { name: 'Đánh giá của khách hàng' });
    heading.scrollIntoView = jest.fn();
    fireEvent.click(screen.getByRole('button', { name: 'Thử lại' }));
    expect(await screen.findByText('Đã tải lại đánh giá')).toBeVisible();
    expect(screen.getByRole('heading', { name: ratedProduct.name })).toBeVisible();
    expect(heading.scrollIntoView).not.toHaveBeenCalled();
    expect(api.getProduct).toHaveBeenCalledTimes(1);
  });

  test('Product Details shows "Chưa có đánh giá" when product has no ratings', async () => {
    const api = {
      getProduct: jest.fn().mockResolvedValue({ data: unratedProduct }),
      listProductRatings: jest.fn().mockResolvedValue({
        data: { summary: { average: null, count: 0 }, items: [] },
        meta: { page: { page: 1, limit: 10, total: 0 } }
      }),
      getCart: jest.fn().mockResolvedValue({ data: { lines: [], lineCount: 0, subtotal: 0, total: 0, deliveryFee: 25000, hasUnavailable: false } })
    };
    renderShop(api, '/products/p2', null);
    await screen.findByRole('heading', { name: 'Vòng cổ chuông cho mèo' });
    expect(await screen.findAllByText('Chưa có đánh giá')).toHaveLength(2);
    const ratingLink = screen.getByRole('link', { name: 'Chưa có đánh giá' });
    expect(ratingLink).toHaveClass('pwc-action-link');
    expect(ratingLink).toHaveAttribute('href', '#product-ratings-title');
  });
});

describe('My Orders Rate Product dialog (UC-97)', () => {
  test('validates MSG01, submits rating with MSG184, and switches button to Đã đánh giá', async () => {
    const afterRated = {
      ...deliveredOrder,
      lines: deliveredOrder.lines.map((line) => (line.productId === 'p1' ? { ...line, rated: true, canRate: false } : line))
    };
    const api = {
      listOrders: jest.fn()
        .mockResolvedValueOnce({ data: [deliveredOrder], meta: { page: { page: 1, limit: 20, total: 1 } } })
        .mockResolvedValueOnce({ data: [afterRated], meta: { page: { page: 1, limit: 20, total: 1 } } }),
      submitProductRating: jest.fn().mockResolvedValue({ id: 'r1', productId: 'p1', rating: 5 }),
      getCart: jest.fn().mockResolvedValue({ data: { lines: [], lineCount: 0, subtotal: 0, total: 0, deliveryFee: 25000, hasUnavailable: false } })
    };
    renderShop(api, '/customer/product-orders', { id: 'c1', roles: ['CUSTOMER'], displayName: 'Nguyễn Văn An' });

    const rateButton = await screen.findByRole('button', { name: 'Đánh giá' });
    expect(screen.getByText('Đã đánh giá')).toBeVisible();
    fireEvent.click(rateButton);

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Thức ăn hạt cho chó')).toBeVisible();
    expect(within(dialog).getByText(/Mã đơn: DH-0041/)).toBeVisible();
    expect(within(dialog).getByText('0/500 ký tự')).toBeVisible();

    // Submit without selecting stars -> MSG01 (ST3-38 / ST-ORD-20)
    fireEvent.click(within(dialog).getByRole('button', { name: 'Gửi đánh giá' }));
    expect(await within(dialog).findByText('Trường này là bắt buộc.')).toBeVisible();
    expect(api.submitProductRating).not.toHaveBeenCalled();

    // Select 5 stars + comment -> submit -> MSG184
    fireEvent.click(within(dialog).getByRole('radio', { name: '5 sao' }));
    fireEvent.change(within(dialog).getByLabelText(/Nhận xét/), { target: { value: 'Sản phẩm rất tốt!' } });
    expect(within(dialog).getByText('17/500 ký tự')).toBeVisible();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Gửi đánh giá' }));

    await waitFor(() => expect(api.submitProductRating).toHaveBeenCalledWith(deliveredOrder.id, {
      productId: 'p1',
      rating: 5,
      comment: 'Sản phẩm rất tốt!'
    }));
    expect(await screen.findByText('Cảm ơn bạn. Đánh giá cho Thức ăn hạt cho chó đã được lưu.')).toBeVisible();
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Đánh giá' })).not.toBeInTheDocument());
    expect(screen.getAllByText('Đã đánh giá')).toHaveLength(2);
  });

  test('shows MSG185 when backend rejects duplicate or expired rating', async () => {
    const api = {
      listOrders: jest.fn().mockResolvedValue({ data: [deliveredOrder], meta: { page: { page: 1, limit: 20, total: 1 } } }),
      submitProductRating: jest.fn().mockRejectedValue(Object.assign(new Error('dup'), { code: 'PRODUCT_RATING_ALREADY_SUBMITTED', status: 409 })),
      getCart: jest.fn().mockResolvedValue({ data: { lines: [], lineCount: 0, subtotal: 0, total: 0, deliveryFee: 25000, hasUnavailable: false } })
    };
    renderShop(api, '/customer/product-orders', { id: 'c1', roles: ['CUSTOMER'] });

    fireEvent.click(await screen.findByRole('button', { name: 'Đánh giá' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('radio', { name: '4 sao' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Gửi đánh giá' }));

    expect(await screen.findByText('Sản phẩm này không thể đánh giá nữa: bạn đã đánh giá hoặc đã quá hạn đánh giá.')).toBeVisible();
  });

  test('supports native radio group keyboard navigation (single Tab stop, Space, ArrowRight, ArrowLeft)', async () => {
    const api = {
      listOrders: jest.fn().mockResolvedValue({ data: [deliveredOrder], meta: { page: { page: 1, limit: 20, total: 1 } } }),
      submitProductRating: jest.fn().mockResolvedValue({ id: 'r1', productId: 'p1', rating: 2 }),
      getCart: jest.fn().mockResolvedValue({ data: { lines: [], lineCount: 0, subtotal: 0, total: 0, deliveryFee: 25000, hasUnavailable: false } })
    };
    renderShop(api, '/customer/product-orders', { id: 'c1', roles: ['CUSTOMER'], displayName: 'Nguyễn Văn An' });

    fireEvent.click(await screen.findByRole('button', { name: 'Đánh giá' }));
    const dialog = await screen.findByRole('dialog');
    const group = within(dialog).getByRole('radiogroup', { name: 'Mức hài lòng' });
    const radios = within(group).getAllByRole('radio');
    expect(radios).toHaveLength(5);

    const names = new Set(radios.map((radio) => radio.getAttribute('name')));
    expect(names.size).toBe(1);
    expect([...names][0]).toBeTruthy();
    radios.forEach((radio, index) => {
      expect(radio.tagName).toBe('INPUT');
      expect(radio).toHaveAttribute('type', 'radio');
      expect(radio).toHaveAttribute('value', String(index + 1));
      expect(radio).toBeRequired();
      expect(radio).not.toHaveAttribute('tabindex');
      expect(radio).toHaveAccessibleName(`${index + 1} sao`);
      expect(radio).not.toBeChecked();
    });

    // Helper matching native browser Tab-stop semantics: a radio group with one shared name is a single Tab stop.
    const form = dialog.querySelector('form');
    const getNativeTabStops = () => {
      const seenRadioGroups = new Set();
      return [...form.querySelectorAll('input, textarea, select, button')].filter((el) => {
        if (el.disabled || el.tabIndex < 0) return false;
        if (el.tagName === 'INPUT' && el.type === 'radio' && el.name) {
          if (seenRadioGroups.has(el.name)) return false;
          const groupRadios = [...form.querySelectorAll(`input[type="radio"][name="${el.name}"]`)].filter((r) => !r.disabled);
          const target = groupRadios.find((r) => r.checked) || groupRadios[0];
          if (el !== target) return false;
          seenRadioGroups.add(el.name);
        }
        return true;
      });
    };

    // Before selection: Tab enters the radio group once at "1 sao", next Tab stop is the comment textarea.
    const initialStops = getNativeTabStops();
    expect(initialStops).toEqual([radios[0], within(dialog).getByLabelText(/Nhận xét/)]);

    // Tab into the group -> Space selects "1 sao" and displays "1/5 sao".
    initialStops[0].focus();
    expect(radios[0]).toHaveFocus();
    fireEvent.keyDown(radios[0], { key: ' ' });
    expect(radios[0]).toBeChecked();
    expect(within(dialog).getByText('1/5 sao')).toBeVisible();

    // ArrowRight moves focus and selection to 2 sao then 3 sao; ArrowLeft moves back to 2 sao.
    fireEvent.keyDown(radios[0], { key: 'ArrowRight' });
    expect(radios[1]).toHaveFocus();
    expect(radios[1]).toBeChecked();
    expect(within(dialog).getByText('2/5 sao')).toBeVisible();

    fireEvent.keyDown(radios[1], { key: 'ArrowRight' });
    expect(radios[2]).toHaveFocus();
    expect(radios[2]).toBeChecked();
    expect(within(dialog).getByText('3/5 sao')).toBeVisible();

    fireEvent.keyDown(radios[2], { key: 'ArrowLeft' });
    expect(radios[1]).toHaveFocus();
    expect(radios[1]).toBeChecked();
    expect(within(dialog).getByText('2/5 sao')).toBeVisible();

    // After selection: radio group still exposes only a single Tab stop (the checked radio) before textarea.
    expect(getNativeTabStops()).toEqual([radios[1], within(dialog).getByLabelText(/Nhận xét/)]);
  });
});

describe('Admin Product Ratings screen & route guard (UC-98)', () => {
  const shownRow = {
    id: 'r1',
    submittedAt: '2026-11-24T08:00:00.000Z',
    productCode: 'SP-0001',
    productName: 'Thức ăn hạt cho chó',
    orderCode: 'DH-0041',
    customerName: 'Nguyễn Văn An',
    rating: 5,
    comment: 'Rất hài lòng',
    status: 'SHOWN',
    hiddenReason: null,
    hiddenByName: null,
    hiddenAt: null
  };
  const hiddenRow = {
    id: 'r2',
    submittedAt: '2026-11-23T08:00:00.000Z',
    productCode: 'SP-0002',
    productName: 'Vòng cổ chuông cho mèo',
    orderCode: 'DH-0040',
    customerName: 'Trần Thị Mai Linh',
    rating: 2,
    comment: 'Quảng cáo shop khác 0912345678',
    status: 'HIDDEN',
    hiddenReason: 'Chứa số điện thoại và quảng cáo',
    hiddenByName: 'Quản Trị Viên',
    hiddenAt: '2026-11-24T09:30:00.000Z'
  };

  test('renders full names, hidden metadata, MSG186 when empty, enforces MSG01 on hide, and shows MSG187 on hide/show', async () => {
    const adminApi = {
      listRatings: jest.fn()
        .mockResolvedValueOnce({ data: { items: [shownRow, hiddenRow], total: 2 }, meta: { page: { page: 1, limit: 20, total: 2 } } })
        .mockResolvedValueOnce({ data: { items: [], total: 0 }, meta: { page: { page: 1, limit: 20, total: 0 } } })
        .mockResolvedValue({ data: { items: [shownRow, hiddenRow], total: 2 }, meta: { page: { page: 1, limit: 20, total: 2 } } }),
      hideRating: jest.fn().mockResolvedValue({ ...shownRow, status: 'HIDDEN', hiddenReason: 'Spam', hiddenByName: 'Quản Trị Viên', hiddenAt: '2026-11-25T10:00:00.000Z' }),
      showRating: jest.fn().mockResolvedValue({ ...hiddenRow, status: 'SHOWN', hiddenReason: null, hiddenByName: null, hiddenAt: null })
    };

    render(<AdminProductRatingsPage api={adminApi} />);
    expect(await screen.findByText('Nguyễn Văn An')).toBeVisible();
    expect(screen.getByText('Trần Thị Mai Linh')).toBeVisible();
    expect(screen.getByText(/Chứa số điện thoại và quảng cáo/)).toBeVisible();
    expect(screen.getByText(/Quản Trị Viên/)).toBeVisible();

    // Filter selects keep native <select>, accessible labels, and keyboard/change selection
    const ratingSelect = screen.getByRole('combobox', { name: 'Số sao' });
    const statusSelect = screen.getByRole('combobox', { name: 'Trạng thái' });
    expect(ratingSelect.tagName).toBe('SELECT');
    expect(statusSelect.tagName).toBe('SELECT');
    ratingSelect.focus();
    expect(ratingSelect).toHaveFocus();

    // Filter status -> empty -> MSG186 inside table
    fireEvent.change(ratingSelect, { target: { value: '1' } });
    expect(ratingSelect).toHaveValue('1');
    expect(await screen.findByText('Không có đánh giá nào khớp với bộ lọc.')).toBeVisible();
    fireEvent.change(statusSelect, { target: { value: 'HIDDEN' } });
    expect(statusSelect).toHaveValue('HIDDEN');

    // Clear filter back to rows
    fireEvent.click(screen.getByRole('button', { name: 'Xóa bộ lọc' }));
    await screen.findByText('Nguyễn Văn An');

    // Click "Ẩn" -> empty reason -> MSG01 (ST3-39 / ST-ORD-22) -> fill reason -> MSG187
    fireEvent.click(screen.getByRole('button', { name: 'Ẩn' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Ẩn đánh giá' }));
    expect(await within(dialog).findByText('Trường này là bắt buộc.')).toBeVisible();
    expect(adminApi.hideRating).not.toHaveBeenCalled();

    fireEvent.change(within(dialog).getByLabelText(/Lý do ẩn/), { target: { value: 'Chứa từ ngữ không phù hợp' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Ẩn đánh giá' }));
    await waitFor(() => expect(adminApi.hideRating).toHaveBeenCalledWith('r1', { reason: 'Chứa từ ngữ không phù hợp' }));
    expect(await screen.findByText('Đánh giá đã được ẩn.')).toBeVisible();

    // Click "Hiện lại" -> MSG187
    fireEvent.click(screen.getByRole('button', { name: 'Hiện lại' }));
    await waitFor(() => expect(adminApi.showRating).toHaveBeenCalledWith('r2'));
    expect(await screen.findByText('Đánh giá đã được hiện lại.')).toBeVisible();
  });

  test('only Admin can access /admin/product-ratings route and menu item', async () => {
    const previousFetch = globalThis.fetch;
    globalThis.fetch = jest.fn(async (url) => ({
      status: 200,
      ok: true,
      json: async () => ({
        data: String(url).includes('/admin/product-ratings')
          ? { items: [], page: 1, limit: 20, total: 0 }
          : { items: [], unreadCount: 0 },
        meta: { schemaVersion: 1 }
      })
    }));
    try {
      const saleStaffAdapter = {
        resolve: async () => ({ status: 'authenticated', user: { id: 's1', roles: ['SALE_STAFF'], displayName: 'Nhân viên' } }),
        getCsrfToken: () => 'csrf'
      };
      const { unmount } = render(
        <MemoryRouter initialEntries={['/admin/product-ratings']}>
          <SessionProvider adapter={saleStaffAdapter}>
            <AppRoutes />
          </SessionProvider>
        </MemoryRouter>
      );
      expect(await screen.findByText('Không có quyền truy cập')).toBeVisible();
      unmount();

      const adminAdapter = {
        resolve: async () => ({ status: 'authenticated', user: { id: 'a1', roles: ['ADMIN'], displayName: 'Admin' } }),
        getCsrfToken: () => 'csrf'
      };
      render(
        <MemoryRouter initialEntries={['/admin/product-ratings']}>
          <SessionProvider adapter={adminAdapter}>
            <AppRoutes />
          </SessionProvider>
        </MemoryRouter>
      );
      expect(await screen.findByRole('heading', { name: 'Đánh giá & chất lượng' })).toBeVisible();
      expect(screen.getByRole('link', { name: 'Đánh giá & chất lượng' })).toHaveAttribute('href', '/admin/product-ratings');
    } finally {
      globalThis.fetch = previousFetch;
    }
  });
});
