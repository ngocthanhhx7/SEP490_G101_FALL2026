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

    // Submit without selecting stars -> MSG01
    fireEvent.click(within(dialog).getByRole('button', { name: 'Gửi đánh giá' }));
    expect(await within(dialog).findByText('Vui lòng nhập thông tin này.')).toBeVisible();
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

    // Filter status -> empty -> MSG186 inside table
    fireEvent.change(screen.getByLabelText('Số sao'), { target: { value: '1' } });
    expect(await screen.findByText('Không có đánh giá nào khớp với bộ lọc.')).toBeVisible();

    // Clear filter back to rows
    fireEvent.click(screen.getByRole('button', { name: 'Xóa bộ lọc' }));
    await screen.findByText('Nguyễn Văn An');

    // Click "Ẩn" -> empty reason -> MSG01 -> fill reason -> MSG187
    fireEvent.click(screen.getByRole('button', { name: 'Ẩn' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Ẩn đánh giá' }));
    expect(await within(dialog).findByText('Vui lòng nhập thông tin này.')).toBeVisible();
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
      expect(await screen.findByRole('heading', { name: 'Đánh giá sản phẩm' })).toBeVisible();
      expect(screen.getByRole('link', { name: 'Đánh giá sản phẩm' })).toHaveAttribute('href', '/admin/product-ratings');
    } finally {
      globalThis.fetch = previousFetch;
    }
  });
});
