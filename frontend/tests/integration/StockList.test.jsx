import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation, useNavigationType } from 'react-router-dom';
import { StockListPage } from '../../src/pages/admin/StockListPage.jsx';
import { ApiError } from '../../src/services/api-client.js';

const products = [
  { id: 'p1', code: 'SP-0012', name: 'Hạt cho chó', category: 'FOOD', petType: 'DOG', visible: true, stockOnHand: 254, quantityHeld: 2, available: 252, status: 'IN_STOCK', version: 3 },
  { id: 'p2', code: 'SP-0014', name: 'Hạt cho mèo', category: 'FOOD', petType: 'CAT', visible: true, stockOnHand: 6, quantityHeld: 2, available: 4, status: 'LOW_STOCK', version: 1 },
  { id: 'p3', code: 'SP-0035', name: 'Vòng cổ chuông', category: 'ACCESSORY', petType: 'DOG', visible: false, stockOnHand: 0, quantityHeld: 0, available: 0, status: 'OUT_OF_STOCK', version: 0 }
];
const item = (n, over = {}) => ({
  id: `r${n}`,
  kind: 'GOODS_RECEIPT',
  referenceCode: `PN-000${n}`,
  occurredAt: '2026-11-08T00:00:00Z',
  receivedOn: '2026-11-01',
  supplierName: 'Nhà cung cấp tổng hợp',
  recorderName: 'Synthetic Admin',
  quantityChange: n,
  totalReceived: n,
  totalAccepted: n,
  totalRejected: 0,
  productCode: 'SP-0012',
  productName: 'Hạt cho chó',
  lineCount: 1,
  lines: [{ productId: 'p1', productCode: 'SP-0012', productName: 'Hạt cho chó', quantityReceived: n, quantityAccepted: n, quantityRejected: 0, rejectReason: '' }],
  ...over
});
const pageOf = (data, query) => ({
  data,
  meta: {
    page: { page: query.page ?? 1, limit: query.limit ?? 20, total: 21 },
    counts: { ALL: 21, LOW_STOCK: 2, IN_STOCK: 19, LOW_ONLY: 1, OUT_OF_STOCK: 1 },
    lowStockThreshold: 5
  }
});
function fakeApi(over = {}) {
  return {
    listStock: jest.fn(async query => pageOf(query.search === 'không thấy' ? [] : query.tab === 'LOW_ONLY' ? [products[1]] : products, query)),
    readHistory: jest.fn(async id => ({ product: products.find(p => p.id === id), items: [item(2, { quantityChange: 0 }), item(1)], nextCursor: 'next' })),
    listHistory: jest.fn(async query => ({
      data: [
        {
          id: 'a1', kind: 'STOCK_ADJUSTMENT', adjustmentType: 'INCREASE', referenceCode: 'DC-0001',
          occurredAt: '2026-12-02T03:00:00Z', productId: 'p1', productCode: 'SP-0012', productName: 'Hạt cho chó',
          reason: 'DAMAGED', recorderName: 'Doan Dat Admin', quantityChange: 123,
          stockOnHandBefore: null, stockOnHandAfter: null, quantityHeldSnapshot: null, note: '', referenceVoucherCode: ''
        },
        item(1)
      ],
      meta: { page: { page: query.page ?? 1, limit: query.limit ?? 20, total: 2 } }
    })),
    ...over
  };
}
function fakeAdjustmentApi(over = {}) {
  return {
    listProducts: jest.fn(async () => ({ data: products, meta: { page: { page: 1, limit: 15, total: 3 } } })),
    readProduct: jest.fn(async id => products.find(p => p.id === id) ?? products[0]),
    listAdjustments: jest.fn(async () => ({ data: [], meta: { page: { page: 1, limit: 20, total: 0 } } })),
    createAdjustment: jest.fn(async body => ({
      id: 'adj1', code: 'DC-0002', productId: body.productId, productCode: 'SP-0012', productName: 'Hạt cho chó',
      type: body.type, quantity: body.quantity, quantityChange: body.type === 'INCREASE' ? body.quantity : -body.quantity,
      reason: body.reason, note: body.note ?? '', referenceCode: body.referenceCode ?? '',
      stockOnHandBefore: 254, stockOnHandAfter: 254 - body.quantity, quantityHeldSnapshot: 2,
      recorderId: 'u1', recorderName: 'Admin', recordedAt: '2026-12-05T09:00:00Z'
    })),
    ...over
  };
}
function LocationProbe() {
  const { pathname, search } = useLocation();
  const navigationType = useNavigationType();
  return <output aria-label="Đường dẫn hiện tại" data-navigation-type={navigationType}>{pathname}{search}</output>;
}
const renderPage = (api, path = '/admin/stock', extra = {}) => render(
  <MemoryRouter initialEntries={[path]}>
    <LocationProbe />
    <StockListPage api={api} {...extra} />
  </MemoryRouter>
);

test('shows 4 KPI cards, full-width table without idle side panel, opens contextual detail drawer and loads more history', async () => {
  const api = fakeApi();
  renderPage(api);
  expect(within(await screen.findByRole('table')).getByText('SP-0012')).toBeVisible();
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Tất cả (21)' })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByRole('button', { name: 'Cần bổ sung (2)' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Sắp hết (1)' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Hết hàng (1)' })).toBeVisible();

  fireEvent.click(screen.getByRole('button', { name: 'Chi tiết Hạt cho chó' }));
  const dialog = await screen.findByRole('dialog');
  expect(await within(dialog).findByText('+0')).toBeVisible();
  api.readHistory.mockResolvedValueOnce({ product: products[0], items: [item(0)], nextCursor: null });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Xem thêm' }));
  expect(await within(dialog).findByText('PN-0000')).toBeVisible();
  expect(api.readHistory.mock.calls.at(-1)[1].cursor).toBe('next');

  fireEvent.keyDown(document, { key: 'Escape' });
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
});

test('supports KPI filter, category/visibility/sort, page size 10/20/50, search clear and preserves filters across tab switches', async () => {
  const api = fakeApi();
  renderPage(api);
  await screen.findByRole('table');

  fireEvent.change(screen.getByLabelText('Danh mục'), { target: { value: 'FOOD' } });
  fireEvent.change(screen.getByLabelText('Trạng thái hiển thị'), { target: { value: 'true' } });
  fireEvent.change(screen.getByLabelText('Sắp xếp'), { target: { value: 'available_asc' } });
  fireEvent.change(await screen.findByLabelText('Số dòng mỗi trang'), { target: { value: '10' } });

  await waitFor(() => expect(api.listStock.mock.calls.at(-1)[0]).toMatchObject({
    category: 'FOOD', visible: 'true', sort: 'available_asc', limit: 10
  }));

  fireEvent.click(screen.getByRole('tab', { name: 'Lịch sử giao dịch' }));
  const historyTable = await screen.findByRole('table');
  expect(within(historyTable).getByText('DC-0001')).toBeVisible();
  expect(within(historyTable).getByText('Cần đối soát')).toBeVisible();

  fireEvent.click(screen.getByRole('tab', { name: 'Danh sách tồn kho' }));
  expect(screen.getByLabelText('Danh mục')).toHaveValue('FOOD');
  expect(screen.getByLabelText('Sắp xếp')).toHaveValue('available_asc');

  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'không thấy' } });
  expect(await screen.findByText('Không tìm thấy sản phẩm nào.')).toBeVisible();
  const resetButtons = screen.getAllByRole('button', { name: 'Xóa bộ lọc' });
  fireEvent.click(resetButtons[resetButtons.length - 1]);
  expect(within(await screen.findByRole('table')).getByText('SP-0012')).toBeVisible();
});

test('Admin row Adjust opens Drawer with unselected direction, filtered reasons, live 3-row preview, conflict and dirty guard; Sale Staff has no adjust actions', async () => {
  const api = fakeApi();
  const adjApi = fakeAdjustmentApi();
  const { unmount } = renderPage(api, '/admin/stock', { adjustmentApi: adjApi, canAdjust: true });
  await screen.findByRole('table');

  fireEvent.click(screen.getByRole('button', { name: 'Điều chỉnh Hạt cho chó' }));
  const dialog = await screen.findByRole('dialog');
  await waitFor(() => expect(within(dialog).getByLabelText('Tồn thực tế')).toHaveTextContent('254'));

  const submitBtn = within(dialog).getByRole('button', { name: 'Xác nhận điều chỉnh' });
  expect(submitBtn).toBeDisabled();
  expect(within(dialog).getByRole('radio', { name: /Giảm tồn/ })).not.toBeChecked();
  expect(within(dialog).getByRole('radio', { name: /Tăng tồn/ })).not.toBeChecked();

  fireEvent.click(within(dialog).getByRole('radio', { name: /Tăng tồn/ }));
  expect(within(dialog).queryByRole('radio', { name: /Hàng hỏng/ })).not.toBeInTheDocument();
  expect(within(dialog).getByRole('radio', { name: /Phiếu nhập ghi sai/ })).toBeVisible();

  fireEvent.click(within(dialog).getByRole('radio', { name: /Giảm tồn/ }));
  expect(within(dialog).getByRole('radio', { name: /Hàng hỏng/ })).toBeVisible();
  fireEvent.change(within(dialog).getByLabelText(/Số lượng điều chỉnh/), { target: { value: '5' } });
  fireEvent.click(within(dialog).getByRole('radio', { name: /Hàng hỏng/ }));

  const preview = within(dialog).getByRole('region', { name: 'Dự kiến sau điều chỉnh' });
  expect(within(preview).getByText('249')).toBeVisible();
  expect(within(preview).getByText('247')).toBeVisible();
  expect(submitBtn).toBeEnabled();

  // Closing dirty form asks confirmation
  fireEvent.click(within(dialog).getByRole('button', { name: 'Hủy' }));
  expect(within(dialog).getByText(/Bạn có dữ liệu điều chỉnh chưa lưu/)).toBeVisible();
  fireEvent.click(within(dialog).getByRole('button', { name: 'Tiếp tục chỉnh sửa' }));

  // Version conflict updates stock snapshot and informs Admin
  adjApi.createAdjustment.mockRejectedValueOnce(new ApiError('STOCK_VERSION_CONFLICT', 409, {
    stockOnHand: 250, quantityHeld: 2, available: 248, version: 4
  }));
  fireEvent.click(submitBtn);
  expect(await within(dialog).findByText(/Tồn kho sản phẩm vừa thay đổi/)).toBeVisible();

  // Save succeeds and refreshes list & history
  fireEvent.click(submitBtn);
  expect(await screen.findByText('Phiếu điều chỉnh DC-0002 đã được lưu.')).toBeVisible();
  expect(await screen.findByRole('table')).toBeInTheDocument();
  expect(adjApi.createAdjustment).toHaveBeenCalledTimes(2);
  unmount();

  // Sale Staff has read-only access with zero adjustment controls
  renderPage(fakeApi(), '/admin/stock', { adjustmentApi: null, canAdjust: false });
  await screen.findByRole('table');
  expect(screen.queryByRole('button', { name: /Điều chỉnh/ })).not.toBeInTheDocument();
});

test.each([
  ['/admin/stock?tab=LOW_STOCK', 'LOW_STOCK', 'Cần bổ sung (2)'],
  ['/admin/stock?tab=UNKNOWN', 'ALL', 'Tất cả (21)'],
  ['/admin/stock', 'ALL', 'Tất cả (21)']
])('UC-71 reads initial tab query %s and falls back to ALL when absent or invalid', async (path, expectedTab, expectedButton) => {
  const api = fakeApi();
  renderPage(api, path);
  expect(await screen.findByRole('button', { name: expectedButton })).toHaveAttribute('aria-pressed', 'true');
  expect(api.listStock.mock.calls[0][0]).toMatchObject({ tab: expectedTab, page: 1 });
});

test('UC-71 updates the tab query parameter via REPLACE while preserving other query parameters', async () => {
  const api = fakeApi();
  renderPage(api, '/admin/stock?tab=LOW_STOCK&example=1');
  const allTab = await screen.findByRole('button', { name: 'Tất cả (21)' });
  fireEvent.click(allTab);
  const location = screen.getByLabelText('Đường dẫn hiện tại');
  expect(location).toHaveTextContent('/admin/stock?tab=ALL&example=1');
  expect(location).toHaveAttribute('data-navigation-type', 'REPLACE');
});

test('shows the common failure and can retry list and history', async () => {
  const api = fakeApi({
    listStock: jest.fn().mockRejectedValueOnce(new Error('network')).mockImplementation(query => Promise.resolve(pageOf(products, query)))
  });
  renderPage(api);
  expect(await screen.findByText('Chưa thể hoàn tất. Vui lòng thử lại sau.')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Thử lại' }));
  api.readHistory.mockRejectedValueOnce(new Error('network'));
  fireEvent.click(await screen.findByRole('button', { name: 'Chi tiết Hạt cho chó' }));
  const dialog = await screen.findByRole('dialog');
  expect(await within(dialog).findByText('Chưa thể hoàn tất. Vui lòng thử lại sau.')).toBeVisible();
  fireEvent.click(within(dialog).getByRole('button', { name: 'Thử lại' }));
  expect(await within(dialog).findByText('PN-0002')).toBeVisible();
});
