import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { SessionProvider } from '../../src/contexts/SessionContext.jsx';
import { RefundProcessingPage } from '../../src/pages/admin/RefundProcessingPage.jsx';
import { AppRoutes } from '../../src/routes/AppRoutes.jsx';

const bookingId = 'b'.repeat(24);
const pendingItem = {
  id: 'case-100',
  code: 'KN-100000000001',
  kind: 'COMPLAINT',
  state: 'OPEN',
  scope: 'VISIT',
  version: 1,
  bookingId,
  customer: { displayName: 'Trần Thị Lan', phone: '0912345678' },
  booking: { id: bookingId, code: 'BK-0099', serviceName: 'Chăm sóc tại nhà' },
  evidenceRefs: [],
  proposal: {
    status: 'PENDING',
    amountVnd: 150000,
    reason: 'Thú cưng chưa được chải lông đầy đủ.',
    createdAt: '2026-11-24T03:00:00Z',
    createdByName: 'Nguyễn Staff',
    evidenceRefs: []
  },
  billing: {
    status: 'AVAILABLE',
    basis: 'ISSUED',
    basisAmountVnd: 300000,
    approvedTotalVnd: 50000,
    remainingVnd: 250000,
    paidInFull: true
  }
};

const session = role => ({
  getCsrfToken: () => 'synthetic-csrf',
  resolve: async () => ({ status: 'authenticated', user: { id: 'admin-1', roles: [role] } })
});

function createApi(detail = pendingItem) {
  return {
    refundProposals: jest.fn(async ({ status } = {}) => ({
      data: {
        items: status === 'DECIDED' ? [] : [pendingItem],
        proposalCounts: { PENDING: 1, DECIDED: 0 },
        nextCursor: null
      }
    })),
    refundProposal: jest.fn(async () => ({ data: detail })),
    decideRefund: jest.fn(async () => ({
      data: {
        state: 'RESOLVED',
        messageCode: 'MSG134',
        complaint: { ...detail, state: 'RESOLVED', version: 2, moneyDecision: { outcome: 'APPROVE', amountVnd: 150000 } }
      }
    }))
  };
}

function show(api, path = '/admin/refunds') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <SessionProvider adapter={session('ADMIN')}>
        <RefundProcessingPage api={api} />
      </SessionProvider>
    </MemoryRouter>
  );
}

test('UC-51 ST-CAS-10 shows proposal tabs, billing breakdown, approves and lowers amount with MSG134 and blocks over cap (MSG44)', async () => {
  const api = createApi();
  show(api);

  expect(await screen.findByRole('heading', { name: 'Hoàn tiền' })).toBeVisible();
  expect(await screen.findByRole('tab', { name: 'Chờ duyệt (1)' })).toBeVisible();
  expect(screen.getByRole('tab', { name: 'Đã quyết (0)' })).toBeVisible();
  expect(await screen.findByRole('heading', { name: pendingItem.code })).toBeVisible();
  expect(screen.getByText(/^300\.000\s*₫$/)).toBeVisible();
  expect(screen.getByText(/^50\.000\s*₫$/)).toBeVisible();
  expect(screen.getByText(/^250\.000\s*₫$/)).toBeVisible();
  expect(screen.getByText(/Nguyễn Staff/)).toBeVisible();
  expect(screen.getByText(/kế toán Paw World chi trả ngoài hệ thống/)).toBeVisible();

  // Over proposed amount blocked
  const amountInput = screen.getByLabelText(/Số tiền duyệt/);
  fireEvent.change(amountInput, { target: { value: '160000' } });
  fireEvent.click(screen.getByRole('button', { name: 'Duyệt' }));
  expect(screen.getByText(/không được vượt quá số tiền nhân viên đề xuất/)).toBeVisible();
  expect(api.decideRefund).not.toHaveBeenCalled();

  // Lower amount to 120,000 -> sends REDUCE and shows MSG134
  fireEvent.change(amountInput, { target: { value: '120000' } });
  fireEvent.click(screen.getByRole('button', { name: 'Duyệt' }));
  expect(await screen.findByText(/Đã duyệt số tiền hoàn/)).toBeVisible();
  expect(api.decideRefund).toHaveBeenCalledWith(expect.objectContaining({
    complaintId: pendingItem.id,
    expectedVersion: 1,
    outcome: 'REDUCE',
    amountVnd: 120000
  }));
});

test('UC-51 ST-CAS-10 rejects proposal requiring reason (MSG01) and shows MSG135 on success', async () => {
  const api = createApi();
  api.decideRefund.mockResolvedValue({
    data: {
      state: 'RESOLVED',
      messageCode: 'MSG135',
      complaint: { ...pendingItem, state: 'RESOLVED', version: 2, moneyDecision: { outcome: 'REJECT', amountVnd: null, reason: 'Không hợp lệ.' } }
    }
  });
  show(api);
  expect(await screen.findByRole('heading', { name: pendingItem.code })).toBeVisible();

  fireEvent.click(screen.getByRole('button', { name: 'Từ chối' }));
  expect(screen.getByText('Trường này là bắt buộc.')).toBeVisible();
  expect(api.decideRefund).not.toHaveBeenCalled();

  fireEvent.change(screen.getByLabelText('Lý do từ chối'), { target: { value: 'Không đủ cơ sở hoàn tiền.' } });
  fireEvent.click(screen.getByRole('button', { name: 'Từ chối' }));
  expect(await screen.findByText('Đã từ chối đề xuất. Nhân viên và khách hàng đã được thông báo.')).toBeVisible();
  expect(api.decideRefund).toHaveBeenCalledWith(expect.objectContaining({
    complaintId: pendingItem.id,
    expectedVersion: 1,
    outcome: 'REJECT',
    reason: 'Không đủ cơ sở hoàn tiền.'
  }));
});

test('UC-51 exposes Hoàn tiền in Admin menu at /admin/refunds and blocks Staff', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = jest.fn(async () => ({
    status: 200, ok: true,
    json: async () => ({ data: { items: [], proposalCounts: { PENDING: 0, DECIDED: 0 }, nextCursor: null } })
  }));
  try {
    const { unmount } = render(
      <MemoryRouter initialEntries={['/admin/refunds']}>
        <SessionProvider adapter={session('ADMIN')}>
          <AppRoutes />
        </SessionProvider>
      </MemoryRouter>
    );
    expect(await screen.findByRole('link', { name: 'Hoàn tiền' })).toHaveAttribute('href', '/admin/refunds');
    expect(await screen.findByRole('heading', { name: 'Hoàn tiền' })).toBeVisible();
    unmount();

    render(
      <MemoryRouter initialEntries={['/admin/refunds']}>
        <SessionProvider adapter={session('STAFF')}>
          <AppRoutes />
        </SessionProvider>
      </MemoryRouter>
    );
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Không có quyền truy cập' })).toBeVisible());
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('UC-39 ST-BKG-30 shows Hoàn tiền lịch đặt tab with recorded booking cancellation refunds', async () => {
  const api = {
    ...createApi(),
    bookingRefunds: jest.fn(async () => ({
      data: {
        total: 1,
        items: [{
          id: 'cancel:' + '1'.repeat(24),
          bookingId,
          visitId: '1'.repeat(24),
          sourceType: 'BOOKING_CANCELLATION',
          state: 'RECORDED',
          amountVnd: 114000,
          lateFeeVnd: 0,
          comboDiscountAdjustmentVnd: 2400,
          reason: 'Thay đổi kế hoạch',
          recordedAt: '2026-11-26T02:05:00.000Z',
          customer: { id: 'cust-1', displayName: 'Trần Thị Lan' },
          booking: { id: bookingId, state: 'DISPATCH_PENDING', serviceName: 'Chăm sóc tại gia', paidTotalVnd: 349200 },
          visit: { id: '1'.repeat(24), startAt: '2026-11-28T02:00:00.000Z', endAt: '2026-11-28T03:00:00.000Z', state: 'CANCELLED' }
        }]
      }
    }))
  };
  show(api);

  fireEvent.click(await screen.findByRole('tab', { name: /Hoàn tiền lịch đặt/ }));
  expect(await screen.findByRole('heading', { name: 'Chăm sóc tại gia' })).toBeVisible();
  expect(screen.getByText(/^114\.000\s*₫$/)).toBeVisible();
  expect(screen.getByText(/2\.400/)).toBeVisible();
  expect(screen.getByText('Thay đổi kế hoạch')).toBeVisible();
  expect(api.bookingRefunds).toHaveBeenCalledTimes(1);
});

test('ST-ORD-10 shows Hoàn tiền đơn hàng tab using productSalesApi.listOrderRefunds', async () => {
  const api = createApi();
  const productSalesApi = {
    listOrderRefunds: jest.fn(async () => ({
      data: {
        total: 1,
        items: [{
          id: 'c'.repeat(24),
          code: 'DH-2026-0099',
          status: 'CANCELLED',
          receiveMethod: 'DELIVERY',
          paymentMethod: 'PREPAID',
          paid: true,
          subtotal: 150000,
          shippingFee: 25000,
          total: 175000,
          refundMarked: true,
          refundAmountVnd: 175000,
          cancelledAt: '2026-11-26T02:10:00.000Z',
          customer: { id: 'cust-1', displayName: 'Trần Thị Lan', phone: '0912345678' },
          lines: []
        }]
      }
    }))
  };

  render(
    <MemoryRouter initialEntries={['/admin/refunds']}>
      <SessionProvider adapter={session('ADMIN')}>
        <RefundProcessingPage api={api} productSalesApi={productSalesApi} />
      </SessionProvider>
    </MemoryRouter>
  );

  fireEvent.click(await screen.findByRole('tab', { name: /Hoàn tiền đơn hàng/ }));
  expect(await screen.findByRole('heading', { name: 'Đơn DH-2026-0099' })).toBeVisible();
  expect(screen.getAllByText(/175\.000\s*₫/).length).toBeGreaterThanOrEqual(1);
  expect(screen.getByText('Đã huỷ')).toBeVisible();
  expect(productSalesApi.listOrderRefunds).toHaveBeenCalledTimes(1);
});

test('UC-51 ST-CAS-04 shows incident refund proposals with Sự cố source label and links to /cases/:id', async () => {
  const incidentItem = {
    ...pendingItem,
    id: 'a'.repeat(24),
    code: 'SC-AAAAAAAAAAAA',
    kind: 'INCIDENT',
    state: 'UNDER_REVIEW',
    proposal: {
      ...pendingItem.proposal,
      amountVnd: 200000,
      reason: 'Chi phí khám thú y'
    }
  };
  const api = {
    refundProposals: jest.fn(async () => ({
      data: { items: [incidentItem], proposalCounts: { PENDING: 1, DECIDED: 0 }, nextCursor: null }
    })),
    refundProposal: jest.fn(async () => ({ data: incidentItem })),
    decideRefund: jest.fn(async () => ({
      data: { state: 'RESOLVED', messageCode: 'MSG134', complaint: { ...incidentItem, state: 'RESOLVED', version: 2, moneyDecision: { outcome: 'REDUCE', amountVnd: 150000 } } }
    }))
  };
  show(api);
  expect(await screen.findByRole('heading', { name: 'SC-AAAAAAAAAAAA' })).toBeVisible();
  expect(screen.getAllByText(/Sự cố/).length).toBeGreaterThan(0);
  expect(screen.getByRole('link', { name: 'Xem sự cố' })).toHaveAttribute('href', `/cases/${incidentItem.id}`);
});

test('TN-UC33-04: accounting can identify the full refund for a no-service visit', async () => {
  const api = { ...createApi(), bookingRefunds: jest.fn(async () => ({
    data: { total: 1, items: [{ id: 'no-service-1', bookingId, sourceType: 'VISIT_NO_SERVICE',
      state: 'RECORDED', amountVnd: 81_000, reason: 'Buổi chăm sóc không diễn ra.' }] }
  })) };
  show(api);
  fireEvent.click(await screen.findByRole('tab', { name: /Hoàn tiền lịch đặt/ }));
  expect(await screen.findByRole('heading', { name: 'Hoàn tiền buổi Không làm' })).toBeVisible();
  expect(screen.getByText(/^81\.000\s*₫$/)).toBeVisible();
  expect(screen.getByText('Buổi chăm sóc không diễn ra.')).toBeVisible();
  expect(screen.queryByText(/Huỷ miễn phí|\bGBR-\d+/)).not.toBeInTheDocument();
});

test('accounting can identify a late payOS refund for a counter order with no visit booking', async () => {
  const api = { ...createApi(), bookingRefunds: jest.fn(async () => ({
    data: { total: 1, items: [{
      id: 'late-1', bookingId: null, counterReceiptId: 'synthetic-counter-1', sourceType: 'PAYOS_LATE_PAYMENT',
      providerTransactionReference: 'synthetic-bank-1', state: 'RECORDED', amountVnd: 140000,
      reason: 'Thanh toán payOS đến sau hạn.', customer: { displayName: 'Khách kiểm thử' }
    }] }
  })) };
  show(api);
  fireEvent.click(await screen.findByRole('tab', { name: /Hoàn tiền lịch đặt/ }));
  expect(await screen.findByRole('heading', { name: 'Hoàn tiền payOS đến sau hạn' })).toBeVisible();
  expect(screen.getByText('synthetic-bank-1')).toBeVisible();
  expect(screen.getByText(/^140\.000\s*₫$/)).toBeVisible();
  expect(screen.getByText(/hoàn đủ khoản đã nhận/)).toBeVisible();
});

test('BOOK10 renders simulated fixture badge, validates transfer fields, submits reconciliation and updates state to PAID', async () => {
  let currentState = 'RECORDED';
  let currentVersion = 0;
  let recordedTransfer = null;
  const refundItem = () => ({
    id: 'cancel:' + '2'.repeat(24),
    bookingId,
    visitId: '2'.repeat(24),
    sourceType: 'BOOKING_CANCELLATION',
    state: currentState,
    version: currentVersion,
    simulated: true,
    transfer: recordedTransfer,
    amountVnd: 150000,
    lateFeeVnd: 0,
    comboDiscountAdjustmentVnd: 0,
    reason: 'Huỷ mô phỏng BOOK10',
    recordedAt: '2024-12-06T03:05:00.000Z',
    customer: { id: 'cust-fixture-1', displayName: 'Trần Hải Đăng' },
    booking: { id: bookingId, state: 'CANCELLED', serviceName: 'Chăm sóc tại nhà', paidTotalVnd: 150000 }
  });
  const api = {
    ...createApi(),
    bookingRefunds: jest.fn(async () => ({ data: { total: 1, items: [refundItem()] } })),
    recordBookingRefundTransfer: jest.fn(async (cmd) => {
      currentState = 'PAID';
      currentVersion = 1;
      recordedTransfer = {
        outcome: cmd.outcome,
        amountVnd: cmd.amountVnd,
        reference: cmd.transferReference,
        evidenceReference: cmd.evidenceReference,
        paidAt: cmd.paidAt
      };
      return { status: 200, pending: false, data: { id: cmd.refundId, status: 'PAID', version: 1, transfer: recordedTransfer } };
    })
  };
  show(api);
  fireEvent.click(await screen.findByRole('tab', { name: /Hoàn tiền lịch đặt/ }));
  expect(await screen.findByText('Dữ liệu mô phỏng đồ án')).toBeVisible();

  const refInput = screen.getByLabelText('Mã giao dịch chuyển khoản');
  fireEvent.change(refInput, { target: { value: 'BANK-NON-SIM' } });
  fireEvent.click(screen.getByRole('button', { name: 'Ghi nhận đối soát hoàn tiền' }));
  expect(await screen.findByText(/bắt đầu bằng COURSEWORK_SIMULATION_ONLY:/i)).toBeVisible();
  expect(api.recordBookingRefundTransfer).not.toHaveBeenCalled();

  fireEvent.change(refInput, { target: { value: 'COURSEWORK_SIMULATION_ONLY:refund:book10-test' } });
  fireEvent.change(screen.getByLabelText('Mã chứng từ / sao kê'), { target: { value: 'stmt-book10-001' } });
  const paidAtField = screen.getByLabelText('Thời điểm chuyển khoản (giờ Việt Nam)');
  fireEvent.change(paidAtField, { target: { value: '2024-12-06T10:04' } });
  fireEvent.click(screen.getByRole('button', { name: 'Ghi nhận đối soát hoàn tiền' }));
  expect(await screen.findByText(/không được trước lúc ghi nhận/)).toBeVisible();
  expect(api.recordBookingRefundTransfer).not.toHaveBeenCalled();
  fireEvent.change(paidAtField, { target: { value: '2024-12-06T10:05' } });
  fireEvent.click(screen.getByRole('button', { name: 'Ghi nhận đối soát hoàn tiền' }));

  expect(await screen.findByText('Đã ghi nhận chứng từ chi trả hoàn tiền.')).toBeVisible();
  expect(api.recordBookingRefundTransfer).toHaveBeenCalledWith(expect.objectContaining({
    refundId: 'cancel:' + '2'.repeat(24),
    expectedVersion: 0,
    outcome: 'CONFIRMED',
    amountVnd: 150000,
    transferReference: 'COURSEWORK_SIMULATION_ONLY:refund:book10-test',
    paidAt: '2024-12-06T03:05:00.000Z', evidenceReference: 'stmt-book10-001'
  }));
  expect(await screen.findAllByText('Đã chi trả hoàn tiền')).toHaveLength(2);
});

test('IT-N20 (IT-FE17-UC51-16 & IT-FE17-UC51-17): Hoàn tiền đơn hàng displays approved faulty product claim refunds (including COD) and approved order complaint refunds with tab count', async () => {
  const api = createApi();
  const productSalesApi = {
    listOrderRefunds: jest.fn(async () => ({
      data: {
        total: 2,
        items: [
          {
            id: 'd'.repeat(24),
            refundSource: 'FAULTY_PRODUCT_CLAIM',
            sourceId: 'd'.repeat(24),
            sourceCode: 'KL-0008',
            orderId: 'e'.repeat(24),
            code: 'DH-2026-0108',
            status: 'DELIVERED',
            receiveMethod: 'DELIVERY',
            paymentMethod: 'COD',
            paid: true,
            subtotal: 240000,
            shippingFee: 25000,
            total: 265000,
            productName: 'Hạt dinh dưỡng hữu cơ',
            quantity: 1,
            refundMarked: true,
            refundAmountVnd: 120000,
            recordedAt: '2026-12-06T09:15:00.000Z',
            customer: { id: 'cust-1', displayName: 'Trần Thu Thảo', phone: '0912345678' },
            lines: []
          },
          {
            id: 'f'.repeat(24),
            refundSource: 'ORDER_COMPLAINT',
            sourceId: 'f'.repeat(24),
            sourceCode: 'KN-2612-0003',
            orderId: '1'.repeat(24),
            code: 'DH-2026-0109',
            status: 'DELIVERED',
            receiveMethod: 'DELIVERY',
            paymentMethod: 'PREPAID',
            paid: true,
            subtotal: 180000,
            shippingFee: 25000,
            total: 205000,
            refundMarked: true,
            refundAmountVnd: 150000,
            recordedAt: '2026-12-06T08:30:00.000Z',
            customer: { id: 'cust-2', displayName: 'Lê Minh Khôi', phone: '0987654321' },
            lines: []
          }
        ]
      }
    }))
  };

  render(
    <MemoryRouter initialEntries={['/admin/refunds']}>
      <SessionProvider adapter={session('ADMIN')}>
        <RefundProcessingPage api={api} productSalesApi={productSalesApi} />
      </SessionProvider>
    </MemoryRouter>
  );

  fireEvent.click(await screen.findByRole('tab', { name: /Hoàn tiền đơn hàng/ }));
  expect(await screen.findByRole('tab', { name: 'Hoàn tiền đơn hàng (2)' })).toBeVisible();

  // First item: Faulty product claim refund (COD)
  expect(await screen.findByRole('heading', { name: 'Khiếu nại sản phẩm lỗi KL-0008' })).toBeVisible();
  expect(screen.getAllByText(/DH-2026-0108/).length).toBeGreaterThanOrEqual(1);
  expect(screen.getByText(/Hạt dinh dưỡng hữu cơ/)).toBeVisible();
  expect(screen.getAllByText(/120\.000\s*₫/).length).toBeGreaterThanOrEqual(1);

  // Switch to second item: Order complaint refund
  fireEvent.click(screen.getByRole('button', { name: /KN-2612-0003/ }));
  expect(await screen.findByRole('heading', { name: 'Khiếu nại đơn hàng KN-2612-0003' })).toBeVisible();
  expect(screen.getAllByText(/DH-2026-0109/).length).toBeGreaterThanOrEqual(1);
  expect(screen.getAllByText(/150\.000\s*₫/).length).toBeGreaterThanOrEqual(1);
});
