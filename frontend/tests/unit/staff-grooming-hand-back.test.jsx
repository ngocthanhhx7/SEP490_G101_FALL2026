import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { jest, test, expect } from '@jest/globals';
import { StaffGroomingHandBackPanel } from '../../src/pages/staff/StaffGroomingHandBackPanel.jsx';

jest.mock('qrcode', () => ({
  __esModule: true,
  default: { toDataURL: jest.fn().mockResolvedValue('data:image/png;base64,AAAA') },
  toDataURL: jest.fn().mockResolvedValue('data:image/png;base64,AAAA')
}));

const appId = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const petReadyId = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const petStoppedId = 'cccccccccccccccccccccccc';
const sitterId = '111111111111111111111111';

function buildSummary(overrides = {}) {
  return {
    appointmentId: appId,
    code: 'GR-0201',
    status: 'CHECKED_IN',
    version: 3,
    createdChannel: 'ONLINE',
    handedBackAt: null,
    closedAt: null,
    unpaidReason: null,
    outstandingAmountVnd: 130000,
    allPetsFinished: true,
    allPetsHandedBack: false,
    canTakePayment: true,
    canCompleteHandBack: false,
    canHandBackUnpaid: false,
    canMarkDelivered: false,
    payable: {
      valid: true,
      readyPetCount: 1,
      serviceSubtotalVnd: 110000,
      surchargeVnd: 20000,
      tierDiscountVnd: 0,
      pickupFeeVnd: 0,
      tipVnd: 0,
      grossTotalVnd: 130000,
      prepaidAppliedVnd: 0,
      paidVnd: 0,
      remainingDueVnd: 130000
    },
    tier: { code: null, discountBps: 0, discountBlockedReason: null },
    pickup: null,
    pets: [
      {
        id: petReadyId,
        name: 'Milo',
        status: 'READY',
        services: ['Tắm và vệ sinh thú cưng'],
        finalPriceVnd: 110000,
        surchargeLabel: 'Lông rối',
        surchargeVnd: 20000,
        surchargeConsent: true,
        assignedSitterId: sitterId,
        assignedSitterName: 'Nguyễn Đức Anh',
        handedBack: false,
        handedBackAt: null,
        stopReason: null
      },
      {
        id: petStoppedId,
        name: 'Bơ',
        status: 'STOPPED',
        services: ['Cắt tỉa lông'],
        finalPriceVnd: 220000,
        surchargeLabel: null,
        surchargeVnd: 0,
        surchargeConsent: null,
        assignedSitterId: sitterId,
        assignedSitterName: 'Nguyễn Đức Anh',
        handedBack: false,
        handedBackAt: null,
        stopReason: 'Bé hoảng sợ khi sấy'
      }
    ],
    eligibleTipSitters: [{ id: sitterId, name: 'Nguyễn Đức Anh' }],
    shopPayments: [],
    tips: [],
    activeVietQr: null,
    refunds: [],
    ...overrides
  };
}

test('UC-60 StaffGroomingHandBackPanel computes cash change, records tip + payment, requires every pet handed back, and leaks zero R3 rule codes', async () => {
  const paidSummary = buildSummary({
    version: 4,
    allPetsHandedBack: true,
    canTakePayment: false,
    canCompleteHandBack: true,
    outstandingAmountVnd: 0,
    payable: {
      valid: true, readyPetCount: 1, serviceSubtotalVnd: 110000, surchargeVnd: 20000,
      tierDiscountVnd: 0, pickupFeeVnd: 0, tipVnd: 20000, grossTotalVnd: 130000,
      prepaidAppliedVnd: 0, paidVnd: 130000, remainingDueVnd: 0
    },
    pets: buildSummary().pets.map(p => ({ ...p, handedBack: true })),
    shopPayments: [{ paymentId: 'p1', method: 'CASH', amountVnd: 130000, tipVnd: 20000, changeVnd: 50000, paidAt: '2026-12-03T11:00:00Z' }],
    tips: [{ tipId: 't1', sitterId, sitterName: 'Nguyễn Đức Anh', amountVnd: 20000, method: 'CASH', paidAt: '2026-12-03T11:00:00Z' }]
  });

  const api = {
    handBackSummary: jest.fn()
      .mockResolvedValueOnce(buildSummary())
      .mockResolvedValue(paidSummary),
    recordCashPayment: jest.fn().mockResolvedValue({ changeVnd: 50000, messageCode: 'MSG139' }),
    markPetHandedBack: jest.fn().mockResolvedValue({ handedBack: true }),
    completeHandBack: jest.fn().mockResolvedValue({ status: 'HANDED_BACK_PAID', messageCode: 'MSG140' })
  };
  const onUpdated = jest.fn();

  const { container } = render(
    <StaffGroomingHandBackPanel record={{ id: appId, version: 3 }} api={api} busy={false} onUpdated={onUpdated} onError={jest.fn()} />
  );

  expect(await screen.findByText('Trả thú và thu tiền')).toBeVisible();
  expect(screen.getByText('Không tính tiền cho bé này')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Trả thú và đóng lịch hẹn' })).toBeDisabled();
  expect(container.textContent).not.toMatch(/\b(GBR-\d+|UC-\d+|MSG\d+)\b/);

  // Enter tip 20,000 and cash given 200,000 -> total 150,000, change 50,000.
  fireEvent.change(screen.getByLabelText(/Tip cho người chăm sóc/), { target: { value: '20000' } });
  fireEvent.change(screen.getByLabelText(/Khách đưa/), { target: { value: '200000' } });
  expect(screen.getByText('50.000 đ')).toBeVisible();

  fireEvent.click(screen.getByRole('button', { name: 'Xác nhận thu tiền mặt' }));
  await waitFor(() => expect(api.recordCashPayment).toHaveBeenCalledWith(appId, {
    expectedVersion: 3,
    amountVnd: 130000,
    cashGivenVnd: 200000,
    tipVnd: 20000,
    tipSitterId: sitterId
  }));
  expect(onUpdated).toHaveBeenCalledWith(expect.stringContaining('Đã ghi nhận thanh toán.'));

  // Now complete hand-back once paid & all pets handed back.
  const closeBtn = await screen.findByRole('button', { name: 'Trả thú và đóng lịch hẹn' });
  expect(closeBtn).toBeEnabled();
  fireEvent.click(closeBtn);
  await waitFor(() => expect(api.completeHandBack).toHaveBeenCalledWith(appId, { expectedVersion: 4 }));
  expect(onUpdated).toHaveBeenCalledWith('Đã trả thú và đóng lịch hẹn.');
  expect(container.textContent).not.toMatch(/\b(GBR-\d+|UC-\d+|MSG\d+)\b/);
});

test('UC-60 handles VietQR failure with retry/switch to cash, unpaid hand-back reason validation, and home delivery confirmation with zero R3 codes', async () => {
  const readyUnpaidSummary = buildSummary({
    allPetsHandedBack: true,
    canHandBackUnpaid: true,
    canMarkDelivered: true,
    pickup: { addressText: '128 Kim Mã, Ba Đình', feeVnd: 30000, pickedUpAt: '2026-12-03T08:30:00Z', deliveredAt: null },
    pets: buildSummary().pets.map(p => ({ ...p, handedBack: true }))
  });
  const api = {
    handBackSummary: jest.fn().mockResolvedValue(readyUnpaidSummary),
    createVietQrPayment: jest.fn().mockRejectedValue(new Error('payOS unavailable')),
    handBackUnpaid: jest.fn().mockResolvedValue({ status: 'NOT_PAID', messageCode: 'MSG161' }),
    markDelivered: jest.fn().mockResolvedValue({ petNames: 'Milo, Bơ', messageCode: 'MSG175' })
  };
  const onUpdated = jest.fn();

  const { container } = render(
    <StaffGroomingHandBackPanel record={{ id: appId, version: 3 }} api={api} busy={false} onUpdated={onUpdated} onError={jest.fn()} />
  );

  // Switch to VietQR and trigger failure -> MSG32 copy + retry & switch buttons.
  fireEvent.click(await screen.findByRole('tab', { name: 'VietQR' }));
  fireEvent.click(screen.getByRole('button', { name: /Tạo mã VietQR/ }));
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Thanh toán VietQR không thành công. Vui lòng thử lại hoặc đổi sang tiền mặt.'
  );
  expect(screen.getByRole('button', { name: 'Đổi sang tiền mặt' })).toBeVisible();

  // Open Trả thú, ghi nợ -> blank reason shows MSG01, valid reason submits.
  fireEvent.click(screen.getByRole('button', { name: 'Trả thú, ghi nợ' }));
  fireEvent.click(screen.getByRole('button', { name: /Xác nhận trả thú, ghi nợ/ }));
  expect(await screen.findByText('Vui lòng nhập thông tin này.')).toBeVisible();
  expect(api.handBackUnpaid).not.toHaveBeenCalled();

  fireEvent.change(screen.getByLabelText(/Lý do khách chưa thanh toán/), {
    target: { value: 'Khách quên ví, hẹn chuyển khoản trong ngày.' }
  });
  fireEvent.click(screen.getByRole('button', { name: /Xác nhận trả thú, ghi nợ/ }));
  await waitFor(() => expect(api.handBackUnpaid).toHaveBeenCalledWith(appId, {
    reason: 'Khách quên ví, hẹn chuyển khoản trong ngày.',
    expectedVersion: 3
  }));

  // Confirm home delivery -> MSG175.
  fireEvent.click(screen.getByRole('button', { name: 'Đã trả' }));
  await waitFor(() => expect(api.markDelivered).toHaveBeenCalledWith(appId, { expectedVersion: 3 }));
  expect(onUpdated).toHaveBeenCalledWith('Milo, Bơ đã được trả về nhà.');
  expect(container.textContent).not.toMatch(/\b(GBR-\d+|UC-\d+|MSG\d+)\b/);
});
