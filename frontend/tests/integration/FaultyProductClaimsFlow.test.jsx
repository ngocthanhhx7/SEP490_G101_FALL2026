import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { jest } from '@jest/globals';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { SessionProvider } from '../../src/contexts/SessionContext.jsx';
import { ReportFaultyProductDialog } from '../../src/components/product/ReportFaultyProductDialog.jsx';
import { FaultyProductClaimsPage } from '../../src/pages/admin/FaultyProductClaimsPage.jsx';
import { createFaultyProductClaimApi } from '../../src/services/faulty-product-claim-api.js';
import { StockHistoryPanel } from '../../src/components/product/StockHistoryPanel.jsx';

const { HTMLDialogElement } = window;

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = jest.fn(function () { this.setAttribute('open', ''); });
  HTMLDialogElement.prototype.close = jest.fn(function () { this.removeAttribute('open'); });
});

const ORDER_ID = '66a111111111111111111111';
const PRODUCT_ID = '66a222222222222222222222';
const CLAIM_ID = '66a333333333333333333333';
const PHOTO_ID = 'a'.repeat(64);

function withRole(ui, roles, route = '/admin/faulty-product-claims') {
  return render(
    <SessionProvider adapter={{
      getCsrfToken: () => 'csrf-token',
      resolve: async () => ({
        status: 'authenticated',
        user: { id: '66a999999999999999999999', roles },
        csrfToken: 'csrf-token'
      })
    }}>
      <MemoryRouter initialEntries={[route]}>
        <Routes>
          <Route path="/admin/faulty-product-claims" element={ui} />
          <Route path="/customer/product-orders" element={ui} />
        </Routes>
      </MemoryRouter>
    </SessionProvider>
  );
}

test('opens a claim by URL when the claim is outside the first list page', async () => {
  const linkedId = 'f'.repeat(24);
  const linked = { id: linkedId, code: 'KN-0099', orderId: ORDER_ID, orderCode: 'DH-0001',
    orderDeliveredAt: '2026-11-25T03:00:00.000Z', customerName: 'Khách test', productName: 'Hạt khô',
    productCode: 'SP-001', quantity: 1, orderedQuantity: 1, unitPriceVnd: 120000, refundEstimateVnd: 120000,
    problemType: 'FAULTY_PRODUCT', photoIds: [], status: 'WAITING_CHECK', version: 0 };
  const api = { listClaims: jest.fn().mockResolvedValue({ items: [{ ...linked, id: CLAIM_ID, code: 'KN-0001' }],
    counts: { WAITING_CHECK: 2 }, page: 1, limit: 20, total: 2 }),
  getClaim: jest.fn().mockResolvedValue(linked), readAdminPhoto: jest.fn() };
  withRole(<FaultyProductClaimsPage api={api} />, ['SALE_STAFF'],
    `/admin/faulty-product-claims?tab=WAITING_CHECK&claim=${linkedId}`);
  expect(await screen.findByRole('complementary', { name: 'Chi tiết khiếu nại KN-0099' })).toBeVisible();
  expect(api.getClaim).toHaveBeenCalledWith(linkedId, expect.objectContaining({ signal: expect.any(globalThis.AbortSignal) }));
  expect(screen.queryByRole('complementary', { name: 'Chi tiết khiếu nại KN-0001' })).not.toBeInTheDocument();
});

test('reports a missing URL claim rather than opening the first list row', async () => {
  const api = { listClaims: jest.fn().mockResolvedValue({ items: [{ id: CLAIM_ID, code: 'KN-0001', status: 'WAITING_CHECK' }],
    counts: { WAITING_CHECK: 1 }, page: 1, limit: 20, total: 1 }),
  getClaim: jest.fn().mockRejectedValue({ status: 404, code: 'RESOURCE_NOT_FOUND' }) };
  withRole(<FaultyProductClaimsPage api={api} />, ['SALE_STAFF'],
    `/admin/faulty-product-claims?tab=WAITING_CHECK&claim=${'f'.repeat(24)}`);
  expect(await screen.findByRole('alert', { name: 'Không tìm thấy khiếu nại trong đường dẫn' })).toBeVisible();
  expect(screen.queryByRole('complementary', { name: 'Chi tiết khiếu nại KN-0001' })).not.toBeInTheDocument();
});

test('ReportFaultyProductDialog blocks expired order with MSG61 and submits valid report with photo', async () => {
  const order = {
    id: ORDER_ID,
    code: 'DH-0001',
    status: 'DELIVERED',
    lines: [{ productId: PRODUCT_ID, productName: 'Hạt khô cao cấp', quantity: 2, unitPrice: 120000 }]
  };

  // Expired order -> MSG61
  const expiredApi = {
    getEligibility: jest.fn().mockResolvedValue({
      eligible: false,
      reason: 'CLAIM_DEADLINE_PASSED',
      deadlineDate: '10/11/2026'
    }),
    submitClaim: jest.fn()
  };
  const { unmount } = render(
    <ReportFaultyProductDialog open order={order} claimApi={expiredApi} imageApi={{ upload: jest.fn() }} onClose={() => {}} />
  );
  expect(await screen.findByText('Thời hạn báo lỗi của đơn này đã hết vào ngày 10/11/2026.')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Gửi báo lỗi' })).not.toBeInTheDocument();
  unmount();

  // Eligible order -> upload photo & submit
  const claimApi = {
    getEligibility: jest.fn().mockResolvedValue({ eligible: true, deadlineDate: '30/11/2026' }),
    submitClaim: jest.fn().mockResolvedValue({ id: CLAIM_ID, code: 'KN-0001' })
  };
  const imageApi = { upload: jest.fn().mockResolvedValue({ id: PHOTO_ID, state: 'READY' }) };
  const onSubmitted = jest.fn();

  render(
    <ReportFaultyProductDialog open order={order} claimApi={claimApi} imageApi={imageApi} onClose={() => {}} onSubmitted={onSubmitted} />
  );
  expect(await screen.findByRole('button', { name: 'Gửi báo lỗi' })).toBeInTheDocument();
  // No changed-mind option
  expect(screen.queryByText(/đổi ý/i)).not.toBeInTheDocument();

  const fileInput = screen.getByLabelText('Ảnh sản phẩm');
  const file = new globalThis.File([new Uint8Array([0xff, 0xd8, 0xff])], 'faulty.jpg', { type: 'image/jpeg' });
  fireEvent.change(fileInput, { target: { files: [file] } });
  fireEvent.click(screen.getByRole('button', { name: 'Gửi báo lỗi' }));

  await waitFor(() => expect(claimApi.submitClaim).toHaveBeenCalledTimes(1));
  expect(onSubmitted).toHaveBeenCalledWith({ id: CLAIM_ID, code: 'KN-0001' });
});

test('ReportFaultyProductDialog has one Close button, shows max quantity per product, consistent required marks, photo preview/removal, and validation errors with focus', async () => {
  globalThis.URL.createObjectURL = jest.fn(file => `blob:${file.name}`);
  globalThis.URL.revokeObjectURL = jest.fn();
  const SECOND_PRODUCT_ID = '66a222222222222222222223';
  const order = {
    id: ORDER_ID,
    code: 'DH-0002',
    status: 'DELIVERED',
    lines: [
      { productId: PRODUCT_ID, productName: 'Hạt khô cao cấp', quantity: 2, unitPrice: 120000 },
      { productId: SECOND_PRODUCT_ID, productName: 'Pate cá hồi', quantity: 5, unitPrice: 35000 }
    ]
  };
  const claimApi = {
    getEligibility: jest.fn().mockResolvedValue({ eligible: true, deadlineDate: '30/12/2026' }),
    submitClaim: jest.fn()
  };
  const imageApi = { upload: jest.fn().mockResolvedValue({ id: PHOTO_ID, state: 'READY' }) };
  const onClose = jest.fn();

  render(
    <ReportFaultyProductDialog open order={order} claimApi={claimApi} imageApi={imageApi} onClose={onClose} />
  );
  const submitBtn = await screen.findByRole('button', { name: 'Gửi báo lỗi' });

  // Only one Close button (top header), and Escape triggers onClose.
  expect(screen.getAllByRole('button', { name: 'Đóng' })).toHaveLength(1);
  const dialog = screen.getByRole('dialog');
  fireEvent(dialog, new window.Event('cancel', { cancelable: true }));
  expect(onClose).toHaveBeenCalledTimes(1);

  // Consistent required markers + screen reader text for all 4 required fields.
  expect(dialog.querySelectorAll('.pwc-faulty-required')).toHaveLength(4);
  expect(screen.getAllByText('(bắt buộc)')).toHaveLength(4);

  // Quantity limit displays next to input and updates when switching product.
  const qtyInput = screen.getByLabelText(/Số lượng/);
  expect(screen.getByText('Tối đa 2')).toBeInTheDocument();
  expect(qtyInput).toHaveAttribute('min', '1');
  expect(qtyInput).toHaveAttribute('max', '2');

  fireEvent.change(screen.getByLabelText(/Sản phẩm/), { target: { value: SECOND_PRODUCT_ID } });
  expect(screen.getByText('Tối đa 5')).toBeInTheDocument();
  expect(qtyInput).toHaveAttribute('max', '5');

  fireEvent.change(screen.getByLabelText(/Sản phẩm/), { target: { value: PRODUCT_ID } });
  expect(screen.getByText('Tối đa 2')).toBeInTheDocument();

  // Submitting with empty quantity shows MSG01 and focuses quantity input.
  fireEvent.change(qtyInput, { target: { value: '' } });
  fireEvent.click(submitBtn);
  expect(screen.getByText('Trường này là bắt buộc.')).toBeInTheDocument();
  expect(qtyInput).toHaveFocus();
  expect(claimApi.submitClaim).not.toHaveBeenCalled();

  // Entering out-of-range quantity (> ordered) shows range error below input and focuses it.
  fireEvent.change(qtyInput, { target: { value: '3' } });
  fireEvent.click(submitBtn);
  expect(screen.getByText('Số lượng phải từ 1 đến 2.')).toBeInTheDocument();
  expect(qtyInput).toHaveFocus();

  // Valid quantity but no photo shows photo error and focuses photo input.
  fireEvent.change(qtyInput, { target: { value: '2' } });
  fireEvent.click(submitBtn);
  expect(screen.getByText('Vui lòng tải lên ít nhất một ảnh.')).toBeInTheDocument();
  const fileInput = screen.getByLabelText(/Ảnh sản phẩm/);
  expect(fileInput).toHaveFocus();

  // Wrong image format shows error below photo area.
  const badFile = new globalThis.File(['not-an-image'], 'receipt.pdf', { type: 'application/pdf' });
  fireEvent.change(fileInput, { target: { files: [badFile] } });
  expect(screen.getByText('Chọn ảnh JPG hoặc PNG không quá 5 MB.')).toBeInTheDocument();
  expect(screen.getByText('Đã chọn 0 ảnh')).toBeInTheDocument();

  // Selecting valid images displays thumbnails, count, and per-photo remove buttons.
  const img1 = new globalThis.File([new Uint8Array([0xff, 0xd8, 0xff])], 'box-1.jpg', { type: 'image/jpeg' });
  const img2 = new globalThis.File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'box-2.png', { type: 'image/png' });
  fireEvent.change(fileInput, { target: { files: [img1, img2] } });
  expect(screen.getByText('Đã chọn 2 ảnh')).toBeInTheDocument();
  expect(screen.getByRole('img', { name: 'box-1.jpg' })).toHaveAttribute('src', 'blob:box-1.jpg');
  expect(screen.getByRole('img', { name: 'box-2.png' })).toHaveAttribute('src', 'blob:box-2.png');

  fireEvent.click(screen.getByRole('button', { name: 'Bỏ ảnh box-1.jpg' }));
  expect(screen.getByText('Đã chọn 1 ảnh')).toBeInTheDocument();
  expect(screen.queryByRole('img', { name: 'box-1.jpg' })).not.toBeInTheDocument();
  expect(screen.getByRole('img', { name: 'box-2.png' })).toBeInTheDocument();

  // Backend upload error (e.g. > 4 MP) displays directly below photo area.
  imageApi.upload.mockRejectedValueOnce({
    code: 'IMAGE_DIMENSIONS_EXCEEDED',
    status: 422,
    fieldErrors: { documents: 'Ảnh vượt 4 megapixel. Hãy giảm kích thước ảnh.' }
  });
  fireEvent.click(submitBtn);
  expect(await screen.findByText('Ảnh vượt 4 megapixel. Hãy giảm kích thước ảnh.')).toBeInTheDocument();
  expect(fileInput).toHaveFocus();

  // Backend 422 fieldErrors (e.g. remaining quantity exceeded) display under quantity input and focus it.
  claimApi.submitClaim.mockRejectedValueOnce({
    code: 'VALIDATION_FAILED',
    status: 422,
    fieldErrors: { quantity: 'Số lượng còn có thể báo lỗi là 1.' }
  });
  fireEvent.click(submitBtn);
  expect(await screen.findByText('Số lượng còn có thể báo lỗi là 1.')).toBeInTheDocument();
  expect(qtyInput).toHaveFocus();
});

test('ReportFaultyProductDialog keeps real select controls without native arrow and preserves focus and keyboard use', async () => {
  const claimApi = {
    getEligibility: jest.fn().mockResolvedValue({ eligible: true, deadlineDate: '2026-12-02', reportDays: 7, policyVersion: 2 }),
    submitClaim: jest.fn()
  };
  const order = {
    id: ORDER_ID,
    code: 'DH-0001',
    lines: [
      { productId: PRODUCT_ID, productName: 'Hạt khô cao cấp', quantity: 2 },
      { productId: '66a222222222222222222299', productName: 'Pate cá hồi', quantity: 5 }
    ]
  };
  render(<ReportFaultyProductDialog open order={order} claimApi={claimApi} imageApi={{ upload: jest.fn() }} onClose={jest.fn()} onSubmitted={jest.fn()} />);

  const productSelect = await screen.findByLabelText(/Sản phẩm/);
  const problemSelect = screen.getByLabelText(/Vấn đề/);
  for (const select of [productSelect, problemSelect]) {
    expect(select.tagName).toBe('SELECT');
    expect(select.closest('.pwc-faulty-form')).not.toBeNull();
    select.focus();
    expect(document.activeElement).toBe(select);
  }
  fireEvent.change(productSelect, { target: { value: '66a222222222222222222299' } });
  expect(productSelect).toHaveValue('66a222222222222222222299');
  fireEvent.change(problemSelect, { target: { value: 'WRONG_PRODUCT' } });
  expect(problemSelect).toHaveValue('WRONG_PRODUCT');

  const css = readFileSync(join(globalThis.process.cwd(), 'src/components/product/product-shop.css'), 'utf8');
  const selectRule = css.match(/\.pwc-faulty-form\s+select\s*\{([^}]*)\}/);
  expect(selectRule).not.toBeNull();
  const declarations = selectRule[1];
  expect(declarations).toMatch(/\bmin-height\s*:\s*44px\b/);
  expect(declarations).toMatch(/\bappearance\s*:\s*none\b/);
  expect(declarations).toMatch(/-webkit-appearance\s*:\s*none\b/);
  expect(declarations).toMatch(/-moz-appearance\s*:\s*none\b/);
  expect(declarations).toMatch(/\bbackground-image\s*:\s*none\b/);
  expect(declarations).not.toMatch(/url\s*\(|linear-gradient|conic-gradient|data:image/i);
  expect(css).toMatch(/\.pwc-faulty-form\s+select::-ms-expand\s*\{[^}]*display\s*:\s*none/i);
  expect(css).toMatch(/\.pwc-faulty-form\s+select:focus-visible\s*\{[^}]*outline\s*:/i);
  expect(css).not.toMatch(/\.pwc-faulty-form[^}]*select\s*::(?:before|after)/i);
});

test('FaultyProductClaimsPage enforces MSG107 for Sale Staff, MSG108/MSG109, and handles insufficient stock fallback to refund', async () => {
  const baseClaim = {
    id: CLAIM_ID,
    code: 'KN-0001',
    orderId: ORDER_ID,
    orderCode: 'DH-0001',
    orderDeliveredAt: '2026-11-25T03:00:00.000Z',
    reportPolicy: { version: 2, days: 7, deadlineAt: '2026-12-02T03:00:00.000Z' },
    customerName: 'Khách 01',
    customerPhone: '0912345678',
    productId: PRODUCT_ID,
    productCode: 'SP-001',
    productName: 'Hạt khô cao cấp',
    orderedQuantity: 2,
    unitPriceVnd: 120000,
    quantity: 2,
    refundEstimateVnd: 240000,
    problemType: 'FAULTY_PRODUCT',
    description: 'Rách bao bì',
    photoIds: [],
    status: 'WAITING_CHECK',
    version: 0,
    createdAt: '2026-11-26T04:00:00.000Z',
    productAvailable: 0,
    canSendExchange: false
  };

  // Sale Staff flow: empty inspection -> MSG107, then valid -> MSG108
  const saleApi = {
    listClaims: jest.fn().mockResolvedValue({
      items: [baseClaim],
      counts: { WAITING_CHECK: 1, WAITING_ADMIN: 0, DONE: 0 },
      page: 1,
      limit: 20,
      total: 1
    }),
    inspectClaim: jest.fn().mockResolvedValue({ ...baseClaim, status: 'WAITING_ADMIN', version: 1 }),
    readAdminPhoto: jest.fn()
  };
  const { unmount } = withRole(<FaultyProductClaimsPage api={saleApi} />, ['SALE_STAFF']);
  expect(await screen.findByRole('heading', { name: /KN-0001/ })).toBeInTheDocument();
  expect(screen.getByText(/02\/12\/2026.*7 ngày · Bản 2/)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Gửi Admin duyệt' }));
  expect(await screen.findByText('Vui lòng ghi kết quả kiểm tra.')).toBeInTheDocument();
  expect(saleApi.inspectClaim).not.toHaveBeenCalled();

  fireEvent.change(screen.getByLabelText(/Kết quả kiểm tra/i), { target: { value: 'Đúng sản phẩm bị rách' } });
  fireEvent.click(screen.getByRole('button', { name: 'Gửi Admin duyệt' }));
  await waitFor(() => expect(saleApi.inspectClaim).toHaveBeenCalledTimes(1));
  expect(await screen.findByText('Đã gửi khiếu nại cho Admin.')).toBeInTheDocument();
  unmount();

  // Admin flow on EXCHANGE_APPROVED without stock: Exchange sent button hidden, switch to refund available -> MSG109
  const approvedRefund = { ...baseClaim, status: 'REFUND_APPROVED', decision: 'REFUND',
    refundAmountVnd: 220000, compensationAmountVnd: 20000, version: 3 };
  const claimsPage = { counts: { WAITING_CHECK: 0, WAITING_ADMIN: 0, DONE: 1 }, page: 1, limit: 20, total: 1 };
  const adminApi = {
    listClaims: jest.fn().mockResolvedValue({ ...claimsPage, items: [approvedRefund] })
      .mockResolvedValueOnce({ ...claimsPage, items: [
        { ...baseClaim, status: 'EXCHANGE_APPROVED', decision: 'EXCHANGE', version: 2, productAvailable: 0, canSendExchange: false }
      ] }),
    decideClaim: jest.fn().mockResolvedValue(approvedRefund),
    readAdminPhoto: jest.fn()
  };
  withRole(<FaultyProductClaimsPage api={adminApi} />, ['ADMIN'], '/admin/faulty-product-claims?tab=DONE');
  expect(await screen.findByText('Chờ gửi hàng đổi')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Đã gửi hàng đổi' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /Chuyển sang duyệt hoàn tiền/i }));
  await waitFor(() => expect(adminApi.decideClaim).toHaveBeenCalledWith(CLAIM_ID, expect.objectContaining({ decision: 'REFUND' })));
  expect(await screen.findByText('Đã lưu quyết định. Khách đã được báo.')).toBeInTheDocument();
  expect(await screen.findByText(/Duyệt hoàn tiền 220\.000/)).toBeInTheDocument();
  expect(screen.getByText(/Bồi thường đã duyệt 20\.000/)).toBeInTheDocument();
});

test.each([
  ['WAITING_CHECK', 'WAITING_CHECK', 'Gửi Admin duyệt'],
  ['EXCHANGE_APPROVED', 'DONE', 'Đã gửi hàng đổi']
])('Admin can view a %s claim without its Sale Staff action', async (status, tab, action) => {
  const api = {
    listClaims: jest.fn().mockResolvedValue({ items: [{ id: CLAIM_ID, code: 'KN-0001', status,
      quantity: 1, productAvailable: 5, canSendExchange: true }], total: 1 })
  };
  withRole(<FaultyProductClaimsPage api={api} />, ['ADMIN'], `/admin/faulty-product-claims?tab=${tab}`);
  expect(await screen.findByRole('heading', { name: /KN-0001/ })).toBeVisible();
  expect(screen.queryByRole('button', { name: action })).not.toBeInTheDocument();
});

test('staff loads only the selected claim photo and can retry when private media is busy', async () => {
  globalThis.URL.createObjectURL = jest.fn(() => 'blob:claim-photo');
  globalThis.URL.revokeObjectURL = jest.fn();
  const claim = { id: CLAIM_ID, code: 'KN-0001', orderCode: 'DH-0001',
    productName: 'Hạt khô', status: 'WAITING_CHECK', photoIds: [PHOTO_ID, 'b'.repeat(64), 'c'.repeat(64)] };
  const fetchImpl = jest.fn()
    .mockResolvedValueOnce({ ok: false, status: 503, json: async () => ({ error: { code: 'MEDIA_BUSY' } }) })
    .mockResolvedValue({ ok: true, blob: async () => new globalThis.Blob(['synthetic'], { type: 'image/png' }) });
  const api = {
    listClaims: jest.fn().mockResolvedValue({ items: [claim], total: 1 }),
    readAdminPhoto: createFaultyProductClaimApi({ fetchImpl }).readAdminPhoto
  };
  const { unmount } = withRole(<FaultyProductClaimsPage api={api} />, ['SALE_STAFF']);
  await screen.findByRole('heading', { name: /KN-0001/ });
  expect(fetchImpl).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Ảnh 2' }));
  expect(await screen.findByText('Dịch vụ ảnh đang bận.')).toBeVisible();
  expect(fetchImpl).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: 'Tải lại ảnh' }));
  expect(await screen.findByRole('img', { name: 'Ảnh khiếu nại 2' })).toBeVisible();
  expect(fetchImpl.mock.calls.map(([url]) => url)).toEqual([
    expect.stringContaining('b'.repeat(64)), expect.stringContaining('b'.repeat(64))
  ]);
  unmount();
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:claim-photo');
});

test('StockHistoryPanel renders FAULTY_EXCHANGE stock history line with claim code and negative delta', async () => {
  const product = { id: PRODUCT_ID, code: 'SP-001', name: 'Hạt khô cao cấp', stockOnHand: 3, quantityHeld: 1, available: 2 };
  const api = {
    readHistory: jest.fn().mockResolvedValue({
      product,
      items: [{
        id: CLAIM_ID,
        kind: 'FAULTY_EXCHANGE',
        referenceCode: 'KN-0001',
        occurredAt: '2026-11-27T04:00:00.000Z',
        recorderName: 'Sale Staff 01',
        quantityChange: -2
      }],
      nextCursor: null
    })
  };
  render(<StockHistoryPanel product={product} api={api} />);
  expect(await screen.findByText(/Đổi hàng lỗi · KN-0001/)).toBeInTheDocument();
  expect(screen.getByText('Sale Staff 01')).toBeInTheDocument();
});
