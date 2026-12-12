import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { SessionProvider } from '../../src/contexts/SessionContext.jsx';
import { PriceBreakdown } from '../../src/components/common/PriceBreakdown.jsx';
import { PaymentReceiptModal } from '../../src/components/common/PaymentReceiptModal.jsx';
import { BillingDocumentsPage } from '../../src/pages/admin/BillingDocumentsPage.jsx';
import { CustomerGroomingDetailDialog } from '../../src/components/grooming/CustomerGroomingDetailDialog.jsx';

function sessionAdapter(role = 'ADMIN') {
  return {
    resolve: async () => ({
      status: 'authenticated',
      user: { id: 'user-1', roles: [role], displayName: 'Nhân viên kiểm thử' }
    })
  };
}

const sampleReceiptDoc = {
  sourceType: 'GROOMING',
  sourceId: 'g'.repeat(24),
  receiptNumber: 'PT-GR-0901',
  referenceCode: 'GR-0901',
  executionWorkflow: 'GROOMING',
  serviceLocation: 'FACILITY',
  bookingChannel: 'COUNTER',
  occurredAt: '2026-12-09T03:00:00.000Z',
  customer: { name: 'Nguyễn Minh An', phoneMasked: '***678' },
  pets: ['Milo'],
  lineItems: {
    baseVnd: 200000,
    surchargeVnd: 0,
    grossVnd: 200000,
    comboDiscountVnd: 0,
    tierDiscountVnd: 10000,
    pickupFeeVnd: 20000,
    orderFeeVnd: 0,
    postCheckInSurchargeVnd: 30000,
    agreedSurcharges: [{ petName: 'Milo', label: 'Gỡ rối lông dày', reason: 'Rối nhiều vùng cổ', amountVnd: 30000 }],
    totalVnd: 240000
  },
  summary: {
    totalServiceValueVnd: 240000,
    totalCollectedVnd: 240000,
    totalRefundedVnd: 0,
    remainingDueVnd: 0,
    tipVnd: 0
  },
  paymentStatus: 'PAID',
  payments: [
    {
      paymentId: 'pay-1',
      method: 'COUNTER_CASH',
      amountVnd: 210000,
      paidAt: '2026-12-09T02:00:00.000Z',
      transactionReference: 'CASH-210'
    },
    {
      paymentId: 'pay-2',
      method: 'VIETQR',
      amountVnd: 30000,
      paidAt: '2026-12-09T04:15:00.000Z',
      transactionReference: 'VQR-030'
    }
  ],
  refunds: [],
  invoice: {
    status: 'PENDING_PROVIDER_CONFIG',
    providerConfigured: false,
    explanation: 'Chưa cấu hình nhà cung cấp hóa đơn điện tử.'
  },
  legalDisclaimer: 'PHIẾU XÁC NHẬN THANH TOÁN — KHÔNG PHẢI HÓA ĐƠN ĐIỆN TỬ / HÓA ĐƠN THUẾ'
};

describe('PriceBreakdown, PaymentReceiptModal, BillingDocumentsPage & CustomerGroomingDetailDialog', () => {
  test('PriceBreakdown displays full itemized price components in VND without merging discounts', () => {
    render(
      <PriceBreakdown
        breakdown={{
          baseVnd: 300000,
          surchargeVnd: 50000,
          grossVnd: 350000,
          comboDiscountVnd: 35000,
          tierDiscountVnd: 15000,
          tierCode: 'SILVER',
          pickupFeeVnd: 25000,
          orderFeeVnd: 10000,
          postCheckInSurchargeVnd: 40000,
          agreedSurcharges: [{ label: 'Milo: Gỡ rối', amountVnd: 40000 }],
          totalVnd: 375000
        }}
        collectedVnd={300000}
        refundedVnd={0}
        remainingDueVnd={75000}
        tipVnd={20000}
      />
    );

    expect(screen.getAllByText('300.000 đ').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText('50.000 đ')).toBeVisible();
    expect(screen.getByText('−35.000 đ')).toBeVisible();
    expect(screen.getByText('−15.000 đ')).toBeVisible();
    expect(screen.getByText(/SILVER/)).toBeVisible();
    expect(screen.getByText('375.000 đ')).toBeVisible();
    expect(screen.getByText('75.000 đ')).toBeVisible();
    expect(screen.getByText('Tiền tip cho nhân viên chăm sóc (tách riêng công nợ)')).toBeVisible();
  });

  test('PaymentReceiptModal renders 80mm/A4 print modes, legal disclaimer, and records print audit on print', async () => {
    const api = {
      read: jest.fn().mockResolvedValue(sampleReceiptDoc),
      recordPrintAudit: jest.fn().mockResolvedValue({ recorded: true })
    };
    const origPrint = window.print;
    window.print = jest.fn();

    render(
      <SessionProvider adapter={sessionAdapter('SALE_STAFF')}>
        <PaymentReceiptModal
          open
          onClose={jest.fn()}
          sourceType="GROOMING"
          sourceId={'g'.repeat(24)}
          api={api}
          title="Phiếu thu GR-0901"
        />
      </SessionProvider>
    );

    const receipts = await screen.findAllByText('PT-GR-0901');
    expect(receipts.length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText(/KHÔNG PHẢI HÓA ĐƠN ĐIỆN TỬ \/ HÓA ĐƠN THUẾ/).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('240.000 đ').length).toBeGreaterThanOrEqual(1);

    fireEvent.click(screen.getByRole('tab', { name: 'Khổ nhiệt 80 mm' }));
    expect(document.querySelector('.pwc-receipt-sheet--thermal')).not.toBeNull();

    fireEvent.click(screen.getByRole('tab', { name: 'Khổ A4 / Lưu PDF' }));
    expect(document.querySelector('.pwc-receipt-sheet--a4')).not.toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /In phiếu \/ Lưu PDF/ }));
    await waitFor(() => expect(api.recordPrintAudit).toHaveBeenCalledWith('GROOMING', 'g'.repeat(24), 'A4'));
    expect(window.print).toHaveBeenCalled();

    window.print = origPrint;
  });

  test.each(['CUSTOMER', 'ADMIN'])('PaymentReceiptModal shows tip-only and mixed payment row amounts for %s', async role => {
    const api = {
      read: jest.fn().mockResolvedValue({
        ...sampleReceiptDoc,
        payments: [
          { paymentId: 'tip-only', method: 'CASH', amountVnd: 0, tipVnd: 50000 },
          { paymentId: 'mixed', method: 'VIETQR', amountVnd: 30000, tipVnd: 20000 }
        ]
      })
    };
    render(<SessionProvider adapter={sessionAdapter(role)}>
      <PaymentReceiptModal open onClose={jest.fn()} sourceType="GROOMING" sourceId={'g'.repeat(24)} api={api} />
    </SessionProvider>);
    expect((await screen.findAllByText('0 đ + tip 50.000 đ')).length).toBeGreaterThan(0);
    expect(screen.getAllByText('30.000 đ + tip 20.000 đ').length).toBeGreaterThan(0);
    expect(screen.getAllByText(/· Tip: 50\.000 đ/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/· Tip: 20\.000 đ/).length).toBeGreaterThan(0);
  });

  test('BillingDocumentsPage filters documents, shows honest e-invoice badges, and opens receipt modal', async () => {
    const api = {
      list: jest.fn().mockResolvedValue({
        items: [
          {
            sourceType: 'GROOMING',
            sourceId: 'g'.repeat(24),
            receiptNumber: 'PT-GR-0901',
            referenceCode: 'GR-0901',
            title: 'Cắt tỉa lông (Milo)',
            customerName: 'Nguyễn Minh An',
            serviceLocation: 'FACILITY',
            executionWorkflow: 'GROOMING',
            bookingChannel: 'COUNTER',
            occurredAt: '2026-12-09T03:00:00.000Z',
            totalServiceValueVnd: 240000,
            collectedVnd: 240000,
            remainingDueVnd: 0,
            paymentStatus: 'PAID',
            invoiceStatus: 'PENDING_PROVIDER_CONFIG'
          }
        ],
        summary: {
          totalCollectedVnd: 240000,
          totalRefundedVnd: 0,
          netCollectedVnd: 240000,
          reconciliationCount: 0,
          pendingInvoiceCount: 1,
          matchedCount: 95,
          truncated: true
        },
        pagination: {
          page: 1,
          limit: 20,
          total: 95,
          totalPages: 5
        }
      }),
      read: jest.fn().mockResolvedValue(sampleReceiptDoc),
      recordPrintAudit: jest.fn().mockResolvedValue({ recorded: true })
    };

    render(
      <SessionProvider adapter={sessionAdapter('ADMIN')}>
        <BillingDocumentsPage api={api} />
      </SessionProvider>
    );

    expect(await screen.findByRole('heading', { name: 'Hóa đơn & chứng từ' })).toBeVisible();
    expect(await screen.findByText('GR-0901')).toBeVisible();
    expect(screen.getByText('Chờ cấu hình ĐT')).toBeVisible();
    expect(screen.getByText(/Trang 1\/5 — đang hiển thị 1 \/ 95 chứng từ mới nhất/)).toBeVisible();
    expect(screen.getByText(/Phạm vi quét lịch sử đã chạm ngưỡng tối đa/)).toBeVisible();
    expect(screen.getByText('Hiển thị 1–20 trên 95 chứng từ')).toBeVisible();
    expect(api.list).toHaveBeenCalledWith(expect.objectContaining({ page: 1, limit: 20 }), expect.any(Object));

    const table = screen.getByRole('table');
    fireEvent.click(within(table).getByRole('button', { name: 'Xem & In phiếu' }));
    const modals = await screen.findAllByRole('dialog');
    expect(within(modals[0]).getAllByText('PT-GR-0901').length).toBeGreaterThanOrEqual(1);
    expect(api.read).toHaveBeenCalledWith('GROOMING', 'g'.repeat(24), expect.any(Object));
    fireEvent.click(within(modals[0]).getByRole('button', { name: 'Đóng' }));

    api.list.mockResolvedValueOnce({
      items: [
        {
          sourceType: 'BOOKING',
          sourceId: 'b'.repeat(24),
          receiptNumber: 'PT-BK-0902',
          referenceCode: 'BK-0902',
          title: 'Tắm vệ sinh',
          customerName: 'Trần Văn Bình',
          serviceLocation: 'HOME',
          executionWorkflow: 'VISIT_BASED',
          bookingChannel: 'ONLINE',
          occurredAt: '2026-12-09T01:00:00.000Z',
          totalServiceValueVnd: 150000,
          collectedVnd: 150000,
          remainingDueVnd: 0,
          paymentStatus: 'PAID',
          invoiceStatus: 'PENDING_PROVIDER_CONFIG'
        }
      ],
      summary: { totalCollectedVnd: 240000, totalRefundedVnd: 0, netCollectedVnd: 240000, reconciliationCount: 0, pendingInvoiceCount: 1, matchedCount: 95, truncated: false },
      pagination: { page: 2, limit: 20, total: 95, totalPages: 5 }
    });
    fireEvent.click(screen.getByRole('button', { name: 'Trang 2' }));
    expect(await screen.findByText('BK-0902')).toBeVisible();
    expect(screen.getByText('Hiển thị 21–40 trên 95 chứng từ')).toBeVisible();
    expect(api.list).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2, limit: 20 }), expect.any(Object));

    api.list.mockResolvedValueOnce({
      items: [],
      summary: { totalCollectedVnd: 0, totalRefundedVnd: 0, netCollectedVnd: 0, reconciliationCount: 0, pendingInvoiceCount: 0, matchedCount: 0, truncated: true },
      pagination: { page: 1, limit: 20, total: 0, totalPages: 1 }
    });
    fireEvent.change(screen.getByLabelText('Trạng thái thu tiền'), { target: { value: 'PAID' } });
    expect(await screen.findByText(/Không có chứng từ nào khớp với bộ lọc hiện tại/)).toBeVisible();
    expect(api.list).toHaveBeenLastCalledWith(expect.objectContaining({ page: 1, limit: 20, paymentState: 'PAID' }), expect.any(Object));
    expect(screen.getByText(/Phạm vi quét lịch sử đã chạm ngưỡng tối đa/)).toBeVisible();
  });

  test('CustomerGroomingDetailDialog renders Payment, Progress, and Documents tabs with real calculateGroomingPayable shape', async () => {
    const appointment = {
      id: 'g'.repeat(24),
      code: 'GR-0901',
      status: 'HANDED_BACK_PAID',
      statusLabel: 'Đã hoàn thành',
      slot: { localDate: '2026-12-09', startLocalTime: '10:00', startAt: '2026-12-09T03:00:00.000Z' },
      pricing: { subtotalVnd: 200000, tierDiscountVnd: 10000, pickupFeeVnd: 20000, totalVnd: 210000 },
      tier: { code: 'SILVER', discountBps: 500 },
      payable: {
        valid: true,
        readyPetCount: 1,
        serviceSubtotalVnd: 200000,
        surchargeVnd: 30000,
        tierDiscountVnd: 10000,
        pickupFeeVnd: 20000,
        gratuityVnd: 15000,
        grossTotalVnd: 240000,
        prepaidAppliedVnd: 210000,
        paidVnd: 30000,
        remainingDueVnd: 0
      },
      pets: [
        {
          petId: 'p'.repeat(24),
          name: 'Milo',
          status: 'READY',
          services: [{ name: 'Cắt tỉa lông' }],
          assignedSitterName: 'Lê Minh Tuấn',
          surchargeVnd: 30000,
          surchargeLabel: 'Gỡ rối lông dày',
          surchargeConsent: true,
          surchargeConsentMethod: 'COUNTER_IN_PERSON',
          surchargeBeforeVnd: 200000,
          surchargeAfterVnd: 230000,
          surchargeReason: 'Lông rối nhiều ở cổ',
          surchargeConsentAt: '2026-12-09T03:05:00.000Z'
        }
      ],
      shopPayments: [
        { entryId: 'p1', method: 'COUNTER_CASH', amountVnd: 210000, gratuityVnd: 0, paidAt: '2026-12-09T02:00:00.000Z', providerTransactionReference: 'CASH-1' },
        { entryId: 'p2', method: 'VIETQR', amountVnd: 30000, gratuityVnd: 15000, paidAt: '2026-12-09T04:10:00.000Z', providerTransactionReference: 'VQR-2' }
      ],
      refunds: [],
      invoiceStatus: 'PENDING_PROVIDER_CONFIG',
      checkedInAt: '2026-12-09T03:02:00.000Z'
    };

    render(<CustomerGroomingDetailDialog open appointment={appointment} onClose={jest.fn()} />);

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getAllByText('240.000 đ').length).toBeGreaterThanOrEqual(2);
    expect(within(dialog).getByText('15.000 đ')).toBeVisible();
    expect(within(dialog).getByText(/Lông rối nhiều ở cổ/)).toBeVisible();
    expect(within(dialog).getByText('200.000 đ → 230.000 đ', { exact: false })).toBeVisible();
    expect(within(dialog).getByText(/Trực tiếp tại quầy/)).toBeVisible();

    fireEvent.click(within(dialog).getByRole('tab', { name: 'Tiến độ' }));
    expect(within(dialog).getByText('Milo')).toBeVisible();
    expect(within(dialog).getByText(/Lê Minh Tuấn/)).toBeVisible();
    expect(within(dialog).getByText('Check-in tại cửa hàng:')).toBeVisible();

    fireEvent.click(within(dialog).getByRole('tab', { name: 'Chứng từ' }));
    expect(within(dialog).getByRole('button', { name: 'Xem & In phiếu thu' })).toBeVisible();
    expect(within(dialog).getByText(/chưa kích hoạt kết nối nhà cung cấp hóa đơn điện tử/i)).toBeVisible();
  });

  test('CustomerGroomingDetailDialog shows non-zero remaining due for unpaid BOOKED grooming when readyPetCount is 0', () => {
    const unpaidBooked = {
      id: 'h'.repeat(24),
      code: 'GR-0902',
      status: 'BOOKED',
      slot: { localDate: '2026-12-10', startLocalTime: '09:00', startAt: '2026-12-10T02:00:00.000Z' },
      pricing: { subtotalVnd: 150000, tierDiscountVnd: 0, pickupFeeVnd: 0, totalVnd: 150000 },
      payable: {
        valid: true,
        readyPetCount: 0,
        serviceSubtotalVnd: 0,
        surchargeVnd: 0,
        tierDiscountVnd: 0,
        pickupFeeVnd: 0,
        gratuityVnd: 0,
        grossTotalVnd: 0,
        prepaidAppliedVnd: 0,
        paidVnd: 0,
        remainingDueVnd: 0
      },
      pets: [{ petId: 'p'.repeat(24), name: 'Miu', status: 'BOOKED', services: [{ name: 'Tắm' }] }],
      shopPayments: [],
      refunds: [],
      invoiceStatus: 'NOT_DUE'
    };

    render(<CustomerGroomingDetailDialog open appointment={unpaidBooked} onClose={jest.fn()} />);
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('Còn phải thanh toán')).toBeVisible();
    expect(within(dialog).getAllByText('150.000 đ').length).toBeGreaterThanOrEqual(2);
  });
});
