import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, jest, test, expect } from '@jest/globals';
import { StaffGroomingHandBackPanel } from '../../src/pages/staff/StaffGroomingHandBackPanel.jsx';
import { ApiError } from '../../src/services/api-client.js';
import { createGroomingStaffApi } from '../../src/services/grooming-staff-api.js';

jest.mock('qrcode', () => ({
  __esModule: true,
  default: { toDataURL: jest.fn().mockResolvedValue('data:image/png;base64,AAAA') },
  toDataURL: jest.fn().mockResolvedValue('data:image/png;base64,AAAA')
}));

const appId = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const petReadyId = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const petStoppedId = 'cccccccccccccccccccccccc';
const sitterId = '111111111111111111111111';

function expectDescribedBy(control, description) {
  expect(description.id).not.toBe('');
  expect((control.getAttribute('aria-describedby') ?? '').split(/\s+/u)).toContain(description.id);
}

describe('UC-60 Leader review: QR lifecycle', () => {
  beforeEach(() => jest.useFakeTimers({ now: new Date('2026-12-12T03:00:00.000Z') }));
  afterEach(() => jest.useRealTimers());

  function pendingSummary(overrides = {}) {
    return buildSummary({
      allPetsHandedBack: true, canCompleteHandBack: true, canHandBackUnpaid: true,
      hasPendingVietQr: true,
      activeVietQr: {
        intentId: 'intent-review', state: 'PENDING', linkState: 'READY',
        amountVnd: 130000, billAmountVnd: 130000, tipVnd: 0,
        qrCode: 'synthetic-qr', expiresAt: new Date(Date.now() + 1000).toISOString()
      },
      ...overrides
    });
  }

  test('expiry refreshes summary and unlocks both close buttons while server clock is behind, with bounded retries', async () => {
    const summary = pendingSummary();
    const api = { handBackSummary: jest.fn().mockResolvedValue(summary) };
    const view = render(<StaffGroomingHandBackPanel record={{ id: appId, version: 3 }} api={api} />);
    await act(async () => {});
    const complete = screen.getByRole('button', { name: 'Trả thú và đóng lịch hẹn' });
    const unpaid = screen.getByRole('button', { name: 'Trả thú, ghi nợ' });
    expect(complete).toBeDisabled();
    expect(unpaid).toBeDisabled();
    await act(async () => { jest.advanceTimersByTime(1000); });
    expect(api.handBackSummary).toHaveBeenCalledTimes(2);
    expect(complete).toBeEnabled();
    expect(unpaid).toBeEnabled();
    for (let retry = 0; retry < 3; retry += 1) {
      await act(async () => { jest.advanceTimersByTime(3000); });
    }
    expect(api.handBackSummary).toHaveBeenCalledTimes(5);
    await act(async () => { jest.advanceTimersByTime(12000); });
    expect(api.handBackSummary).toHaveBeenCalledTimes(5);
    view.unmount();
  });

  test('tip-only expiry refreshes automatically even while the cash tab is selected', async () => {
    const summary = pendingSummary({
      ...tipOnlySummary(), hasPendingVietQr: true,
      activeVietQr: {
        intentId: 'tip-intent', state: 'PENDING', linkState: 'READY',
        amountVnd: 50000, billAmountVnd: 0, tipVnd: 50000,
        expiresAt: new Date(Date.now() + 1000).toISOString()
      }
    });
    const api = { handBackSummary: jest.fn().mockResolvedValueOnce(summary)
      .mockResolvedValue({ ...summary, hasPendingVietQr: false }) };
    const view = render(<StaffGroomingHandBackPanel record={{ id: appId, version: 3 }} api={api} />);
    await act(async () => {});
    expect(screen.getByRole('tab', { name: 'Tiền mặt' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('button', { name: 'Trả thú và đóng lịch hẹn' })).toBeDisabled();
    await act(async () => { jest.advanceTimersByTime(1000); });
    expect(api.handBackSummary).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('button', { name: 'Trả thú và đóng lịch hẹn' })).toBeEnabled();
    await act(async () => { jest.advanceTimersByTime(12000); });
    expect(api.handBackSummary).toHaveBeenCalledTimes(2);
    view.unmount();
  });

  test('cancelling a pending QR sends expectedVersion once on double click and refreshes the summary', async () => {
    let finish;
    const summary = pendingSummary();
    const api = {
      handBackSummary: jest.fn().mockResolvedValueOnce(summary)
        .mockResolvedValue({ ...summary, version: 4, hasPendingVietQr: false,
          activeVietQr: { ...summary.activeVietQr, state: 'CANCELLED' } }),
      cancelVietQrPayment: jest.fn().mockReturnValue(new Promise(resolve => { finish = resolve; }))
    };
    const view = render(<StaffGroomingHandBackPanel record={{ id: appId, version: 3 }} api={api} />);
    await act(async () => {});
    fireEvent.click(screen.getByRole('tab', { name: 'VietQR' }));
    const cancel = screen.getByRole('button', { name: 'Huỷ mã VietQR' });
    fireEvent.click(cancel);
    expect(cancel).toBeDisabled();
    expect(cancel).toHaveTextContent('Đang huỷ mã VietQR…');
    fireEvent.click(cancel);
    expect(api.cancelVietQrPayment).toHaveBeenCalledTimes(1);
    expect(api.cancelVietQrPayment).toHaveBeenCalledWith(appId, { expectedVersion: 3 });
    await act(async () => { finish({ state: 'CANCELLED', version: 4 }); });
    expect(api.handBackSummary).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('button', { name: 'Huỷ mã VietQR' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Trả thú và đóng lịch hẹn' })).toBeEnabled();
    view.unmount();
  });

  test('already expired QR with hasPendingVietQr false does not trigger redundant summary refreshes on mount', async () => {
    const summary = pendingSummary({
      hasPendingVietQr: false,
      activeVietQr: {
        ...pendingSummary().activeVietQr,
        expiresAt: new Date(Date.now() - 60000).toISOString()
      }
    });
    const api = { handBackSummary: jest.fn().mockResolvedValue(summary) };
    const view = render(<StaffGroomingHandBackPanel record={{ id: appId, version: 3 }} api={api} />);
    await act(async () => {});
    expect(api.handBackSummary).toHaveBeenCalledTimes(1);
    await act(async () => { jest.advanceTimersByTime(12000); });
    expect(api.handBackSummary).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Trả thú và đóng lịch hẹn' })).toBeEnabled();
    view.unmount();
  });

  test.each([
    [
      'MSG32 502',
      new ApiError('GROOMING_VIETQR_UNAVAILABLE', 502),
      'Thanh toán VietQR không thành công. Vui lòng thử lại hoặc đổi sang tiền mặt.'
    ],
    [
      'COMMAND_PENDING 409',
      new ApiError('COMMAND_PENDING', 409),
      'Mã VietQR đang được tạo, vui lòng thử lại sau giây lát.'
    ]
  ])('QR creation error %s refreshes summary version and preserves payment inputs for retry', async (_label, failure, expectedAlert) => {
    const initial = buildSummary();
    const refreshed = {
      ...initial,
      version: 4,
      hasPendingVietQr: false,
      activeVietQr: { intentId: 'intent-failed', state: 'CANCELLED', linkState: 'FAILED', qrCode: null }
    };
    const api = {
      handBackSummary: jest.fn().mockResolvedValueOnce(initial).mockResolvedValue(refreshed),
      createVietQrPayment: jest.fn().mockRejectedValueOnce(failure).mockResolvedValue({ state: 'PENDING' })
    };
    const view = render(<StaffGroomingHandBackPanel record={{ id: appId, version: 3 }} api={api} />);
    await act(async () => {});
    fireEvent.change(screen.getByLabelText(/Số tiền thu cho lịch/), { target: { value: '100.000' } });
    fireEvent.change(screen.getByLabelText(/Tip \(/), { target: { value: '20.000' } });
    fireEvent.click(screen.getByRole('tab', { name: 'VietQR' }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Tạo mã VietQR/ })); });
    expect(api.handBackSummary).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('alert')).toHaveTextContent(expectedAlert);
    expect(view.container.textContent).not.toContain(failure.code);
    expect(screen.getByLabelText(/Số tiền thu cho lịch/)).toHaveValue('100.000');
    expect(screen.getByLabelText(/Tip \(/)).toHaveValue('20.000');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Thử lại VietQR' })); });
    expect(api.createVietQrPayment).toHaveBeenLastCalledWith(appId, {
      expectedVersion: 4, amountVnd: 100000, tipVnd: 20000
    }, expect.any(String));
    view.unmount();
  });

  test('CREATING intent shows progress and cancellation without displaying a QR image or checkout link', async () => {
    const summary = pendingSummary({ activeVietQr: {
      ...pendingSummary().activeVietQr, linkState: 'CREATING',
      checkoutUrl: 'https://pay.payos.vn/web/unpublished', qrCode: null
    } });
    const api = { handBackSummary: jest.fn().mockResolvedValue(summary) };
    const view = render(<StaffGroomingHandBackPanel record={{ id: appId, version: 3 }} api={api} />);
    await act(async () => {});
    fireEvent.click(screen.getByRole('tab', { name: 'VietQR' }));
    expect(screen.getByRole('status')).toHaveTextContent('Đang tạo mã…');
    expect(screen.queryByAltText('Mã VietQR thanh toán tại cửa hàng')).toBeNull();
    expect(screen.queryByRole('link', { name: 'Mở trang thanh toán VietQR' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Huỷ mã VietQR' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Trả thú và đóng lịch hẹn' })).toBeDisabled();
    view.unmount();
  });
});

test('UC-60 QR cancellation transport posts expectedVersion to the staff cancellation route', async () => {
  const result = { appointmentId: appId, intentId: 'intent-cancel', state: 'CANCELLED', version: 4 };
  const request = jest.fn().mockResolvedValue({ data: result });
  const api = createGroomingStaffApi(request, { privateImages: {} });
  expect(await api.cancelVietQrPayment(appId, { expectedVersion: 3 })).toEqual(result);
  expect(request).toHaveBeenCalledWith(`/grooming/staff/appointments/${appId}/payments/vietqr/cancel`, {
    method: 'POST', body: { expectedVersion: 3 }
  });
});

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
    canTakeTipOnly: false,
    hasPendingVietQr: false,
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
    tips: [{ tipId: 't1', amountVnd: 20000, method: 'CASH', paidAt: '2026-12-03T11:00:00Z' }]
  });

  const api = {
    handBackSummary: jest.fn()
      .mockResolvedValueOnce(buildSummary())
      .mockResolvedValue(paidSummary),
    recordCashPayment: jest.fn().mockResolvedValue({ changeVnd: 50000, amountVnd: 130000, tipVnd: 20000, messageCode: 'MSG139' }),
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
  fireEvent.change(screen.getByLabelText(/Tip \(/), { target: { value: '20000' } });
  fireEvent.change(screen.getByLabelText(/Khách đưa/), { target: { value: '200000' } });
  expect(screen.getByText('50.000 đ')).toBeVisible();

  fireEvent.click(screen.getByRole('button', { name: 'Xác nhận thu tiền mặt' }));
  await waitFor(() => expect(api.recordCashPayment).toHaveBeenCalledWith(appId, {
    expectedVersion: 3,
    amountVnd: 130000,
    cashGivenVnd: 200000,
    tipVnd: 20000,
  }));
  expect(onUpdated).toHaveBeenCalledWith('Đã ghi nhận thanh toán 150.000 đ. Có thể trả thú. Tiền thối lại: 50.000 đ.');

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
    createVietQrPayment: jest.fn().mockRejectedValue(new ApiError('GROOMING_VIETQR_UNAVAILABLE', 502)),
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
  expect(await screen.findByText('Trường này là bắt buộc.')).toBeVisible();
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

test('UC-60 VietQR displays total including tip and invalidates stale QR when tip changes', async () => {
  const qrWithTipSummary = buildSummary({
    activeVietQr: {
      intentId: 'intent-1',
      orderCode: '6910201888',
      state: 'PENDING',
      amountVnd: 150000,
      billAmountVnd: 130000,
      tipVnd: 20000,
      qrCode: '00020101021238570010A000000727012700069704220113691020188854061500006304ABCD',
      checkoutUrl: 'https://pay.payos.vn/web/demo6910201888',
      expiresAt: new Date(Date.now() + 10 * 60000).toISOString(),
      failureCode: null
    }
  });
  const api = {
    handBackSummary: jest.fn().mockResolvedValue(qrWithTipSummary),
    createVietQrPayment: jest.fn().mockResolvedValue({
      intentId: 'intent-2', orderCode: '6910201999', state: 'PENDING',
      amountVnd: 160000, billAmountVnd: 130000, tipVnd: 30000
    })
  };

  const { container } = render(
    <StaffGroomingHandBackPanel record={{ id: appId, version: 3 }} api={api} busy={false} onUpdated={jest.fn()} onError={jest.fn()} />
  );

  // Initial load hydrates Tip = 20000 from the existing PENDING VietQR -> QR shows 150.000 đ (gồm tip 20.000 đ) and QR image is visible immediately.
  expect(await screen.findByLabelText(/Tip \(/)).toHaveValue('20000');
  fireEvent.click(screen.getByRole('tab', { name: 'VietQR' }));
  expect(await screen.findByAltText('Mã VietQR thanh toán tại cửa hàng')).toBeVisible();
  expect(screen.getByText(/Số tiền thanh toán: 150\.000 đ \(gồm tip 20\.000 đ\)/)).toBeVisible();

  // Change Tip to 30000 -> old QR image & link MUST hide immediately; staff must regenerate for 160.000 đ.
  fireEvent.change(screen.getByLabelText(/Tip \(/), { target: { value: '30000' } });
  expect(screen.queryByAltText('Mã VietQR thanh toán tại cửa hàng')).toBeNull();
  expect(screen.queryByRole('link', { name: 'Mở trang thanh toán VietQR' })).toBeNull();
  expect(screen.getByRole('status')).toHaveTextContent(/Không dùng mã cũ/);

  fireEvent.click(screen.getByRole('button', { name: /Tạo lại mã mới \(160\.000 đ\)/ }));
  await waitFor(() => expect(api.createVietQrPayment).toHaveBeenCalledWith(
    appId,
    { expectedVersion: 3, amountVnd: 130000, tipVnd: 30000 },
    expect.any(String)
  ));
  expect(container.textContent).not.toMatch(/\b(GBR-\d+|UC-\d+|MSG\d+)\b/);
});

test('UC-60 PR696 [P1]: shows clear Vietnamese notice when late VietQR payment for an old QR code was recorded for refund with zero R3 codes', async () => {
  const api = {
    handBackSummary: jest.fn().mockResolvedValue(buildSummary({
      reconciliationPayments: [{
        paymentId: 'pay-reconcile-1',
        amountVnd: 164000,
        currency: 'VND',
        providerTransactionReference: 'TX-OLD-164K',
        reconcileReason: 'INTENT_CANCELLED_REPLACED',
        lateRefundId: 'grooming-vietqr-refund:abc'
      }],
      refunds: [{
        id: 'grooming-vietqr-refund:abc',
        kind: 'VIETQR_OVERPAYMENT',
        sourceType: 'PAYOS_LATE_PAYMENT',
        amountVnd: 164000,
        state: 'RECORDED',
        providerTransactionReference: 'TX-OLD-164K'
      }]
    }))
  };

  const { container } = render(
    <StaffGroomingHandBackPanel record={{ id: appId, version: 3 }} api={api} busy={false} onUpdated={jest.fn()} onError={jest.fn()} />
  );

  expect(await screen.findByRole('status')).toHaveTextContent(
    'Có tiền VietQR về cho mã cũ: đã ghi hoàn 164.000 đ (mã giao dịch TX-OLD-164K).'
  );
  expect(container.textContent).not.toMatch(/\b(GBR-\d+|UC-\d+|MSG\d+)\b/);
});

test('UC-60 PR696 [P3]: tip remains labelled and focusable without any recipient selector', async () => {
  const api = { handBackSummary: jest.fn().mockResolvedValue(buildSummary()) };
  render(<StaffGroomingHandBackPanel record={{ id: appId, version: 3 }} api={api} />);
  const input = await screen.findByLabelText('Tip (không bắt buộc, không tính vào nợ)');
  input.focus();
  expect(input).toHaveFocus();
  fireEvent.change(input, { target: { value: '20000' } });
  expect(input).toHaveValue('20000');
  expect(screen.queryByRole('combobox')).toBeNull();
  expect(screen.queryByLabelText('Người chăm sóc nhận tip')).toBeNull();
});

function tipOnlySummary(overrides = {}) {
  return buildSummary({
    createdChannel: 'COUNTER',
    canTakePayment: false,
    canTakeTipOnly: true,
    canCompleteHandBack: true,
    allPetsHandedBack: true,
    payable: { ...buildSummary().payable, prepaidAppliedVnd: 130000, remainingDueVnd: 0 },
    ...overrides
  });
}

test.each(['CASH', 'VIETQR'])('UC-60 legacy HANDED_BACK_PAID debt permits %s collection without showing or sending a stale tip', async method => {
  const summary = buildSummary({
    status: 'HANDED_BACK_PAID',
    handedBackAt: '2026-12-11T03:00:00.000Z',
    allPetsHandedBack: true,
    canTakePayment: true,
    activeVietQr: {
      state: 'PENDING', amountVnd: 150000, billAmountVnd: 130000, tipVnd: 20000,
      expiresAt: new Date(Date.now() + 600000).toISOString()
    }
  });
  const api = {
    handBackSummary: jest.fn().mockResolvedValue(summary),
    recordCashPayment: jest.fn().mockResolvedValue({ amountVnd: 130000, tipVnd: 0, changeVnd: 0 }),
    createVietQrPayment: jest.fn().mockResolvedValue({ state: 'PENDING' })
  };
  render(<StaffGroomingHandBackPanel record={{ id: appId, version: 3 }} api={api} />);
  expect(await screen.findByLabelText(/Số tiền thu cho lịch/)).toHaveValue('130000');
  expect(screen.getByLabelText(/Khách đưa/)).toBeVisible();
  expect(screen.queryByLabelText(/Tip \(/)).toBeNull();
  if (method === 'CASH') {
    fireEvent.change(screen.getByLabelText(/Khách đưa/), { target: { value: '130000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận thu tiền mặt' }));
    await waitFor(() => expect(api.recordCashPayment).toHaveBeenCalledWith(appId, {
      expectedVersion: 3, amountVnd: 130000, cashGivenVnd: 130000, tipVnd: 0
    }));
  } else {
    fireEvent.click(screen.getByRole('tab', { name: 'VietQR' }));
    fireEvent.click(screen.getByRole('button', { name: /Tạo lại mã mới \(130\.000 đ\)/ }));
    await waitFor(() => expect(api.createVietQrPayment).toHaveBeenCalledWith(appId, {
      expectedVersion: 3, amountVnd: 130000, tipVnd: 0
    }, expect.any(String)));
  }
});

test('UC-60 tip-only cash keeps bill read-only at zero, requires tip, sends no recipient and includes amount in MSG139', async () => {
  const api = {
    handBackSummary: jest.fn().mockResolvedValue(tipOnlySummary()),
    recordCashPayment: jest.fn().mockResolvedValue({ amountVnd: 0, tipVnd: 50000, changeVnd: 0 })
  };
  const onUpdated = jest.fn();
  render(<StaffGroomingHandBackPanel record={{ id: appId, version: 3 }} api={api} onUpdated={onUpdated} />);
  const bill = await screen.findByLabelText(/Số tiền thu cho lịch/);
  expect(bill).toHaveValue('0');
  expect(bill).toHaveAttribute('type', 'text');
  expect(bill).toHaveAttribute('inputmode', 'numeric');
  expect(bill).toHaveAttribute('readonly');
  const tipOnlyHint = screen.getByText(/Lịch đã trả đủ — chỉ thu tip nếu khách muốn/);
  expect(tipOnlyHint).toBeVisible();
  expectDescribedBy(bill, tipOnlyHint);
  expectDescribedBy(screen.getByLabelText(/Tip \(/), tipOnlyHint);
  expectDescribedBy(screen.getByLabelText(/Khách đưa/), tipOnlyHint);
  const submit = screen.getByRole('button', { name: 'Xác nhận thu tiền mặt' });
  expect(submit).toBeDisabled();
  fireEvent.change(screen.getByLabelText(/Tip \(/), { target: { value: '50000' } });
  fireEvent.change(screen.getByLabelText(/Khách đưa/), { target: { value: '50000' } });
  fireEvent.click(submit);
  await waitFor(() => expect(api.recordCashPayment).toHaveBeenCalledWith(appId, {
    expectedVersion: 3, amountVnd: 0, tipVnd: 50000, cashGivenVnd: 50000
  }));
  expect(api.recordCashPayment.mock.calls[0][1]).not.toHaveProperty('tipSitterId');
  await waitFor(() => expect(onUpdated).toHaveBeenCalledWith('Đã ghi nhận thanh toán 50.000 đ. Có thể trả thú.'));
});

test('UC-60 tip-only VietQR disables zero-tip creation and sends only tip with zero bill', async () => {
  const api = {
    handBackSummary: jest.fn().mockResolvedValue(tipOnlySummary()),
    createVietQrPayment: jest.fn().mockResolvedValue({ state: 'PENDING' })
  };
  render(<StaffGroomingHandBackPanel record={{ id: appId, version: 3 }} api={api} />);
  fireEvent.click(await screen.findByRole('tab', { name: 'VietQR' }));
  expect(screen.getByRole('button', { name: /Tạo mã VietQR/ })).toBeDisabled();
  fireEvent.change(screen.getByLabelText(/Tip \(/), { target: { value: '50000' } });
  fireEvent.click(screen.getByRole('button', { name: /Tạo mã VietQR/ }));
  await waitFor(() => expect(api.createVietQrPayment).toHaveBeenCalledWith(appId, {
    expectedVersion: 3, amountVnd: 0, tipVnd: 50000
  }, expect.any(String)));
});

test('UC-60 X1: debt cannot submit zero bill with tip through cash or VietQR', async () => {
  const api = {
    handBackSummary: jest.fn().mockResolvedValue(buildSummary()),
    recordCashPayment: jest.fn(), createVietQrPayment: jest.fn()
  };
  render(<StaffGroomingHandBackPanel record={{ id: appId, version: 3 }} api={api} />);
  const bill = await screen.findByLabelText(/Số tiền thu cho lịch/);
  expect(bill).toHaveAttribute('type', 'text');
  expect(bill).toHaveAttribute('inputmode', 'numeric');
  fireEvent.change(bill, { target: { value: '0' } });
  fireEvent.change(screen.getByLabelText(/Tip \(/), { target: { value: '50000' } });
  const validation = screen.getByText('Lịch còn nợ — số tiền thu cho lịch phải lớn hơn 0 (tip đi kèm lần thu này)');
  expect(validation).toBeVisible();
  expectDescribedBy(bill, validation);
  expectDescribedBy(screen.getByLabelText(/Tip \(/), validation);
  expectDescribedBy(screen.getByLabelText(/Khách đưa/), validation);
  const cashSubmit = screen.getByRole('button', { name: 'Xác nhận thu tiền mặt' });
  expect(cashSubmit).toBeDisabled();
  fireEvent.click(cashSubmit);
  fireEvent.click(screen.getByRole('tab', { name: 'VietQR' }));
  const createQr = screen.getByRole('button', { name: /Tạo mã VietQR/ });
  expect(createQr).toBeDisabled();
  fireEvent.click(createQr);
  expect(api.recordCashPayment).not.toHaveBeenCalled();
  expect(api.createVietQrPayment).not.toHaveBeenCalled();
});

test.each([
  ['100.000', '200.000', 'CASH'],
  ['100,000', '200,000', 'CASH'],
  ['100000', '200000', 'CASH'],
  ['100.000', '200.000', 'VIETQR'],
  ['100,000', '200,000', 'VIETQR'],
  ['100000', '200000', 'VIETQR']
])('UC-60 normalizes bill/tip %s and cash %s consistently for %s without changing integer VND', async (amountText, cashText, method) => {
  const api = {
    handBackSummary: jest.fn().mockResolvedValue(buildSummary()),
    recordCashPayment: jest.fn().mockResolvedValue({ amountVnd: 100000, tipVnd: 100000, changeVnd: 0 }),
    createVietQrPayment: jest.fn().mockResolvedValue({ state: 'PENDING' })
  };
  render(<StaffGroomingHandBackPanel record={{ id: appId, version: 3 }} api={api} />);
  const bill = await screen.findByLabelText(/Số tiền thu cho lịch/);
  expect(bill).toHaveAttribute('type', 'text');
  expect(bill).toHaveAttribute('inputmode', 'numeric');
  fireEvent.change(bill, { target: { value: amountText } });
  fireEvent.change(screen.getByLabelText(/Tip \(/), { target: { value: amountText } });
  fireEvent.change(screen.getByLabelText(/Khách đưa/), { target: { value: cashText } });
  expect(screen.getByText('Tổng cần thu (gồm tip):')).toHaveTextContent('200.000 đ');
  if (method === 'CASH') {
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận thu tiền mặt' }));
    await waitFor(() => expect(api.recordCashPayment).toHaveBeenCalledWith(appId, {
      expectedVersion: 3, amountVnd: 100000, tipVnd: 100000, cashGivenVnd: 200000
    }));
  } else {
    fireEvent.click(screen.getByRole('tab', { name: 'VietQR' }));
    fireEvent.click(screen.getByRole('button', { name: /Tạo mã VietQR \(200\.000 đ, gồm tip 100\.000 đ\)/ }));
    await waitFor(() => expect(api.createVietQrPayment).toHaveBeenCalledWith(appId, {
      expectedVersion: 3, amountVnd: 100000, tipVnd: 100000
    }, expect.any(String)));
  }
});

test('UC-60 over-due amount stays unclamped, explains the maximum accessibly and disables both payment methods', async () => {
  const api = {
    handBackSummary: jest.fn().mockResolvedValue(buildSummary()),
    recordCashPayment: jest.fn(), createVietQrPayment: jest.fn()
  };
  render(<StaffGroomingHandBackPanel record={{ id: appId, version: 3 }} api={api} />);
  const bill = await screen.findByLabelText(/Số tiền thu cho lịch/);
  fireEvent.change(bill, { target: { value: '130.001' } });
  expect(bill).toHaveValue('130.001');
  const validation = screen.getByText('Không vượt quá 130.000 đ');
  expect(validation).toBeVisible();
  expectDescribedBy(bill, validation);
  expectDescribedBy(screen.getByLabelText(/Tip \(/), validation);
  expectDescribedBy(screen.getByLabelText(/Khách đưa/), validation);
  const cashSubmit = screen.getByRole('button', { name: 'Xác nhận thu tiền mặt' });
  expect(cashSubmit).toBeDisabled();
  fireEvent.click(cashSubmit);
  fireEvent.click(screen.getByRole('tab', { name: 'VietQR' }));
  const createQr = screen.getByRole('button', { name: /Tạo mã VietQR/ });
  expect(createQr).toBeDisabled();
  fireEvent.click(createQr);
  expect(api.recordCashPayment).not.toHaveBeenCalled();
  expect(api.createVietQrPayment).not.toHaveBeenCalled();
  fireEvent.change(bill, { target: { value: '100.000' } });
  expect(screen.queryByText('Không vượt quá 130.000 đ')).toBeNull();
  expect(screen.getByRole('button', { name: /Tạo mã VietQR/ })).toBeEnabled();
});

test('UC-60 X2: pending VietQR disables both close actions and confirmation already open', async () => {
  const initial = buildSummary({
    allPetsHandedBack: true, canCompleteHandBack: true,
    activeVietQr: {
      state: 'PENDING', amountVnd: 130000, billAmountVnd: 130000, tipVnd: 0, qrCode: 'test-qr',
      expiresAt: new Date(Date.now() + 600000).toISOString()
    }
  });
  const api = { handBackSummary: jest.fn().mockResolvedValue(initial), handBackUnpaid: jest.fn(), completeHandBack: jest.fn() };
  render(<StaffGroomingHandBackPanel record={{ id: appId, version: 3 }} api={api} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Trả thú, ghi nợ' }));
  expect(screen.getByRole('button', { name: /Xác nhận trả thú, ghi nợ/ })).toBeEnabled();
  fireEvent.click(screen.getByRole('tab', { name: 'VietQR' }));
  // The same appointment is refreshed while the debt form is open.
  api.handBackSummary.mockResolvedValue({ ...initial, hasPendingVietQr: true });
  fireEvent.click(screen.getByRole('button', { name: 'Kiểm tra thanh toán' }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Trả thú, ghi nợ' })).toBeDisabled());
  expect(screen.getByRole('button', { name: 'Trả thú và đóng lịch hẹn' })).toBeDisabled();
  expect(screen.getByRole('button', { name: /Xác nhận trả thú, ghi nợ/ })).toBeDisabled();
  expect(screen.getByText(/Còn mã VietQR đang chờ/)).toBeVisible();
  expect(api.handBackUnpaid).not.toHaveBeenCalled();
  expect(api.completeHandBack).not.toHaveBeenCalled();
});

test('UC-60 X4: cash sends expectedVersion and disables double submission while busy', async () => {
  let finish;
  const api = {
    handBackSummary: jest.fn().mockResolvedValue(buildSummary()),
    recordCashPayment: jest.fn().mockReturnValue(new Promise(resolve => { finish = resolve; }))
  };
  render(<StaffGroomingHandBackPanel record={{ id: appId, version: 3 }} api={api} />);
  fireEvent.change(await screen.findByLabelText(/Khách đưa/), { target: { value: '130000' } });
  const submit = screen.getByRole('button', { name: 'Xác nhận thu tiền mặt' });
  fireEvent.click(submit);
  expect(submit).toBeDisabled();
  fireEvent.click(submit);
  expect(api.recordCashPayment).toHaveBeenCalledTimes(1);
  expect(api.recordCashPayment).toHaveBeenCalledWith(appId, {
    expectedVersion: 3, amountVnd: 130000, tipVnd: 0, cashGivenVnd: 130000
  });
  finish({ amountVnd: 130000, tipVnd: 0, changeVnd: 0 });
  await waitFor(() => expect(submit).toBeEnabled());
});

test('UC-60 X2: tip-only pending QR blocks an otherwise eligible paid hand-back', async () => {
  const api = {
    handBackSummary: jest.fn().mockResolvedValue(tipOnlySummary({ hasPendingVietQr: true })),
    completeHandBack: jest.fn()
  };
  render(<StaffGroomingHandBackPanel record={{ id: appId, version: 3 }} api={api} />);
  const close = await screen.findByRole('button', { name: 'Trả thú và đóng lịch hẹn' });
  expect(close).toBeDisabled();
  fireEvent.click(close);
  expect(api.completeHandBack).not.toHaveBeenCalled();
});

test('UC-60 paid VietQR confirmation displays MSG139 with the total including tip', async () => {
  const api = {
    handBackSummary: jest.fn().mockResolvedValue(buildSummary({
      activeVietQr: { state: 'PAID', amountVnd: 150000, billAmountVnd: 130000, tipVnd: 20000 }
    }))
  };
  render(<StaffGroomingHandBackPanel record={{ id: appId, version: 3 }} api={api} />);
  fireEvent.click(await screen.findByRole('tab', { name: 'VietQR' }));
  expect(screen.getByText('Đã ghi nhận thanh toán 150.000 đ. Có thể trả thú.')).toBeVisible();
});

test('ST3-25 (ST-GRM-10): unpaid hand-back confirmation displays MSG161 with remaining unpaid amount and uses noValidate with inline MSG01', async () => {
  const readyUnpaidSummary = buildSummary({
    allPetsHandedBack: true,
    canHandBackUnpaid: true,
    pets: buildSummary().pets.map(p => ({ ...p, handedBack: true }))
  });
  const api = {
    handBackSummary: jest.fn().mockResolvedValue(readyUnpaidSummary),
    handBackUnpaid: jest.fn().mockResolvedValue({ status: 'NOT_PAID', messageCode: 'MSG161' })
  };

  const { container } = render(
    <StaffGroomingHandBackPanel record={{ id: appId, version: 3 }} api={api} busy={false} onUpdated={jest.fn()} onError={jest.fn()} />
  );

  fireEvent.click(await screen.findByRole('button', { name: 'Trả thú, ghi nợ' }));
  expect(screen.getByText(
    'Trả thú khi còn 130.000 đ chưa thanh toán? Khách không thể đặt lịch mới cho đến khi thanh toán đủ.'
  )).toBeVisible();
  const unpaidForm = container.querySelector('.staff-grooming__unpaid-form');
  expect(unpaidForm).toHaveAttribute('novalidate');
  fireEvent.click(screen.getByRole('button', { name: /Xác nhận trả thú, ghi nợ/ }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Trường này là bắt buộc.');
  expect(container.textContent).not.toMatch(/\b(GBR-\d+|UC-\d+|MSG\d+)\b/);
});

test('IT-N21 (IT-FE22-UC60-05): failed activeVietQr auto-opens VietQR tab with visible MSG32 and allows retry or switching to cash', async () => {
  const failedSummary = buildSummary({
    activeVietQr: {
      intentId: 'intent-failed-1',
      orderCode: '6910201777',
      state: 'FAILED',
      amountVnd: 130000,
      billAmountVnd: 130000,
      tipVnd: 0,
      qrCode: null,
      checkoutUrl: null,
      expiresAt: null,
      failureCode: 'MSG32'
    }
  });
  const pendingSummary = buildSummary({
    activeVietQr: {
      intentId: 'intent-retry-2',
      orderCode: '6910201888',
      state: 'PENDING',
      amountVnd: 130000,
      billAmountVnd: 130000,
      tipVnd: 0,
      qrCode: '00020101021238570010A000000727012700069704220113691020188854061300006304ABCD',
      checkoutUrl: 'https://pay.payos.vn/web/demo6910201888',
      expiresAt: new Date(Date.now() + 10 * 60000).toISOString(),
      failureCode: null
    }
  });
  const api = {
    handBackSummary: jest.fn()
      .mockResolvedValueOnce(failedSummary)
      .mockResolvedValueOnce(pendingSummary),
    createVietQrPayment: jest.fn().mockResolvedValue({ intentId: 'intent-retry-2', state: 'PENDING' })
  };

  render(
    <StaffGroomingHandBackPanel record={{ id: appId, version: 3 }} api={api} busy={false} onUpdated={jest.fn()} onError={jest.fn()} />
  );

  // Immediately visible without clicking VietQR tab first.
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Thanh toán VietQR không thành công. Vui lòng thử lại hoặc đổi sang tiền mặt.'
  );
  expect(screen.getByRole('tab', { name: 'VietQR' })).toHaveAttribute('aria-selected', 'true');
  expect(screen.getByRole('button', { name: 'Thử tạo lại mã VietQR' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Đổi sang tiền mặt' })).toBeVisible();

  // Retry VietQR creates a new code.
  fireEvent.click(screen.getByRole('button', { name: 'Thử tạo lại mã VietQR' }));
  await waitFor(() => expect(api.createVietQrPayment).toHaveBeenCalledTimes(1));
  expect(await screen.findByAltText('Mã VietQR thanh toán tại cửa hàng')).toBeVisible();

  // Switching to cash stays on cash tab.
  fireEvent.click(screen.getByRole('button', { name: 'Đổi sang tiền mặt' }));
  expect(screen.getByRole('tab', { name: 'Tiền mặt' })).toHaveAttribute('aria-selected', 'true');
});

test('IT-N21 (IT-FE22-UC60-05): cancelled payOS return hides stale QR, shows single MSG32 alert, and clears cancel flag on retry or switch to cash', async () => {
  const pendingSummary = buildSummary({
    activeVietQr: {
      intentId: 'intent-pending-1',
      orderCode: '6910201555',
      state: 'PENDING',
      amountVnd: 130000,
      billAmountVnd: 130000,
      tipVnd: 0,
      qrCode: '00020101021238570010A000000727012700069704220113691020155554061300006304ABCD',
      checkoutUrl: 'https://pay.payos.vn/web/demo6910201555',
      expiresAt: new Date(Date.now() + 10 * 60000).toISOString(),
      failureCode: null
    }
  });
  const api = {
    handBackSummary: jest.fn().mockResolvedValue(pendingSummary),
    createVietQrPayment: jest.fn().mockResolvedValue({ intentId: 'intent-pending-2', state: 'PENDING' })
  };
  const onClearCancel = jest.fn();

  render(
    <StaffGroomingHandBackPanel
      record={{ id: appId, version: 3 }}
      api={api}
      busy={false}
      paymentCancelled
      onClearCancel={onClearCancel}
      onUpdated={jest.fn()}
      onError={jest.fn()}
    />
  );

  const alerts = await screen.findAllByRole('alert');
  expect(alerts).toHaveLength(1);
  expect(alerts[0]).toHaveTextContent(
    'Thanh toán VietQR không thành công. Vui lòng thử lại hoặc đổi sang tiền mặt.'
  );
  expect(screen.queryByAltText('Mã VietQR thanh toán tại cửa hàng')).toBeNull();

  fireEvent.click(screen.getByRole('button', { name: 'Đổi sang tiền mặt' }));
  expect(onClearCancel).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('tab', { name: 'Tiền mặt' })).toHaveAttribute('aria-selected', 'true');
});

describe('UC-60 Report 3 (12/12): MSG209, single-pet pretick, and 5-second VietQR polling', () => {
  function singlePetSummary(overrides = {}) {
    return buildSummary({
      allPetsHandedBack: false,
      canCompleteHandBack: false,
      canHandBackUnpaid: false,
      payable: { ...buildSummary().payable, prepaidAppliedVnd: 130000, remainingDueVnd: 0 },
      canTakePayment: false,
      canTakeTipOnly: true,
      pets: [buildSummary().pets[0]],
      ...overrides
    });
  }

  test('MSG209: cash debt collection shows MSG209 without hand-back copy and keeps change note', async () => {
    const notPaid = buildSummary({
      status: 'NOT_PAID',
      handedBackAt: '2026-12-11T03:00:00.000Z',
      allPetsHandedBack: true,
      pets: buildSummary().pets.map(p => ({ ...p, handedBack: true }))
    });
    const api = {
      handBackSummary: jest.fn().mockResolvedValue(notPaid),
      recordCashPayment: jest.fn().mockResolvedValue({
        amountVnd: 130000, tipVnd: 0, changeVnd: 20000, messageCode: 'MSG209'
      })
    };
    const onUpdated = jest.fn();
    render(<StaffGroomingHandBackPanel record={{ id: appId, version: 3 }} api={api} onUpdated={onUpdated} />);
    fireEvent.change(await screen.findByLabelText(/Khách đưa/), { target: { value: '150000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận thu tiền mặt' }));
    await waitFor(() => expect(onUpdated).toHaveBeenCalledWith(
      'Đã ghi nhận thanh toán 130.000 đ. Tiền thối lại: 20.000 đ.'
    ));
    expect(onUpdated.mock.calls[0][0]).not.toContain('Có thể trả thú');
  });

  test('MSG209: paid VietQR box in Not paid debt view shows MSG209 without hand-back copy', async () => {
    const notPaidWithPaidQr = buildSummary({
      status: 'NOT_PAID',
      handedBackAt: '2026-12-11T03:00:00.000Z',
      allPetsHandedBack: true,
      activeVietQr: { state: 'PAID', amountVnd: 80000, billAmountVnd: 80000, tipVnd: 0 }
    });
    const api = { handBackSummary: jest.fn().mockResolvedValue(notPaidWithPaidQr) };
    render(<StaffGroomingHandBackPanel record={{ id: appId, version: 3 }} api={api} />);
    fireEvent.click(await screen.findByRole('tab', { name: 'VietQR' }));
    const pill = screen.getByText('Đã ghi nhận thanh toán 80.000 đ.');
    expect(pill).toBeVisible();
    expect(pill.textContent).not.toContain('Có thể trả thú');
  });

  test('single-pet pre-ticked appointment closes in one completeHandBack call with handedBackPetIds and ignores rapid double click', async () => {
    let finishClose;
    const api = {
      handBackSummary: jest.fn().mockResolvedValue(singlePetSummary()),
      markPetHandedBack: jest.fn(),
      completeHandBack: jest.fn().mockReturnValue(new Promise(resolve => { finishClose = resolve; }))
    };
    const onUpdated = jest.fn();
    render(<StaffGroomingHandBackPanel record={{ id: appId, version: 3 }} api={api} onUpdated={onUpdated} />);
    const checkbox = await screen.findByRole('checkbox');
    expect(checkbox).toBeChecked();
    const closeBtn = screen.getByRole('button', { name: 'Trả thú và đóng lịch hẹn' });
    expect(closeBtn).toBeEnabled();

    fireEvent.click(closeBtn);
    fireEvent.click(closeBtn);
    expect(api.completeHandBack).toHaveBeenCalledTimes(1);
    expect(api.markPetHandedBack).not.toHaveBeenCalled();
    expect(api.completeHandBack).toHaveBeenCalledWith(appId, {
      expectedVersion: 3,
      handedBackPetIds: [petReadyId]
    });

    finishClose({ status: 'HANDED_BACK_PAID', version: 4, messageCode: 'MSG140' });
    await waitFor(() => expect(onUpdated).toHaveBeenCalledWith('Đã trả thú và đóng lịch hẹn.'));
    expect(api.markPetHandedBack).not.toHaveBeenCalled();
  });

  test('single-pet pre-tick applies to a single STOPPED pet and unticking disables close without calling API', async () => {
    const stoppedSingle = singlePetSummary({
      canTakeTipOnly: false,
      payable: { ...buildSummary().payable, readyPetCount: 0, grossTotalVnd: 0, prepaidAppliedVnd: 0, remainingDueVnd: 0 },
      pets: [buildSummary().pets[1]]
    });
    const api = {
      handBackSummary: jest.fn().mockResolvedValue(stoppedSingle),
      markPetHandedBack: jest.fn(),
      completeHandBack: jest.fn()
    };
    render(<StaffGroomingHandBackPanel record={{ id: appId, version: 3 }} api={api} />);
    const checkbox = await screen.findByRole('checkbox');
    const closeBtn = screen.getByRole('button', { name: 'Trả thú và đóng lịch hẹn' });
    expect(checkbox).toBeChecked();
    expect(closeBtn).toBeEnabled();

    fireEvent.click(checkbox);
    expect(checkbox).not.toBeChecked();
    expect(closeBtn).toBeDisabled();
    expect(api.markPetHandedBack).not.toHaveBeenCalled();
    expect(api.completeHandBack).not.toHaveBeenCalled();
  });

  test('two-pet appointment does not pre-tick hand-back checkboxes', async () => {
    const twoPetPaid = buildSummary({
      allPetsHandedBack: false,
      canCompleteHandBack: false,
      payable: { ...buildSummary().payable, prepaidAppliedVnd: 130000, remainingDueVnd: 0 },
      canTakePayment: false,
      canTakeTipOnly: true
    });
    const api = { handBackSummary: jest.fn().mockResolvedValue(twoPetPaid) };
    render(<StaffGroomingHandBackPanel record={{ id: appId, version: 3 }} api={api} />);
    const checkboxes = await screen.findAllByRole('checkbox');
    expect(checkboxes).toHaveLength(2);
    for (const box of checkboxes) expect(box).not.toBeChecked();
    expect(screen.getByRole('button', { name: 'Trả thú và đóng lịch hẹn' })).toBeDisabled();
  });

  test('single-pet transient completeHandBack failure refreshes version and retry succeeds with handedBackPetIds without calling markPetHandedBack', async () => {
    const v3 = singlePetSummary({ version: 3 });
    const v4 = singlePetSummary({ version: 4 });
    const closed = singlePetSummary({
      version: 5,
      status: 'HANDED_BACK_PAID',
      handedBackAt: '2026-12-12T03:05:00.000Z',
      allPetsHandedBack: true,
      canTakeTipOnly: false,
      pets: [{ ...v3.pets[0], handedBack: true }]
    });
    const api = {
      handBackSummary: jest.fn()
        .mockResolvedValueOnce(v3)
        .mockResolvedValueOnce(v4)
        .mockResolvedValue(closed),
      markPetHandedBack: jest.fn(),
      completeHandBack: jest.fn()
        .mockRejectedValueOnce(new ApiError('SERVICE_UNAVAILABLE', 503))
        .mockResolvedValueOnce({ status: 'HANDED_BACK_PAID', version: 5, messageCode: 'MSG140' })
    };
    const onError = jest.fn();
    const onUpdated = jest.fn();
    const { container } = render(<StaffGroomingHandBackPanel record={{ id: appId, version: 3 }} api={api} onError={onError} onUpdated={onUpdated} />);
    const closeBtn = await screen.findByRole('button', { name: 'Trả thú và đóng lịch hẹn' });

    fireEvent.click(closeBtn);
    await waitFor(() => expect(api.handBackSummary).toHaveBeenCalledTimes(2));
    expect(onError).toHaveBeenCalledWith('Không thể đóng lịch hẹn.');
    expect(screen.getByRole('alert')).toHaveTextContent('Không thể đóng lịch hẹn.');
    expect(container.textContent).not.toContain('SERVICE_UNAVAILABLE');
    expect(api.completeHandBack).toHaveBeenNthCalledWith(1, appId, {
      expectedVersion: 3,
      handedBackPetIds: [petReadyId]
    });

    fireEvent.click(closeBtn);
    await waitFor(() => expect(api.completeHandBack).toHaveBeenCalledTimes(2));
    expect(api.completeHandBack).toHaveBeenNthCalledWith(2, appId, {
      expectedVersion: 4,
      handedBackPetIds: [petReadyId]
    });
    expect(onUpdated).toHaveBeenCalledWith('Đã trả thú và đóng lịch hẹn.');
    expect(api.markPetHandedBack).not.toHaveBeenCalled();
  });

  test('single-pet lost response after server already closed notifies parent without duplicate status badge and hides close button', async () => {
    const open = singlePetSummary({ version: 3 });
    const closed = singlePetSummary({
      version: 4,
      status: 'HANDED_BACK_PAID',
      handedBackAt: '2026-12-12T03:05:00.000Z',
      allPetsHandedBack: true,
      canTakeTipOnly: false,
      pets: [{ ...open.pets[0], handedBack: true }]
    });
    const api = {
      handBackSummary: jest.fn().mockResolvedValueOnce(open).mockResolvedValue(closed),
      markPetHandedBack: jest.fn(),
      completeHandBack: jest.fn().mockRejectedValue(new ApiError('NETWORK_ERROR', 0))
    };
    const onUpdated = jest.fn();
    render(<StaffGroomingHandBackPanel record={{ id: appId, version: 3 }} api={api} onError={jest.fn()} onUpdated={onUpdated} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Trả thú và đóng lịch hẹn' }));
    await waitFor(() => expect(api.handBackSummary).toHaveBeenCalledTimes(2));
    expect(onUpdated).toHaveBeenCalledTimes(1);
    expect(onUpdated).toHaveBeenCalledWith();
    expect(screen.queryByText('Đã trả thú & thu tiền')).toBeNull();
    expect(screen.queryByText('Đóng không thu tiền')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Trả thú và đóng lịch hẹn' })).toBeNull();
    expect(api.markPetHandedBack).not.toHaveBeenCalled();
  });

  test('single-pet already handed back on server closes without sending handedBackPetIds', async () => {
    const alreadyHandedBack = singlePetSummary({
      allPetsHandedBack: true,
      canCompleteHandBack: true,
      pets: [{ ...buildSummary().pets[0], handedBack: true, handedBackAt: '2026-12-12T02:55:00.000Z' }]
    });
    const api = {
      handBackSummary: jest.fn().mockResolvedValue(alreadyHandedBack),
      markPetHandedBack: jest.fn(),
      completeHandBack: jest.fn().mockResolvedValue({ status: 'HANDED_BACK_PAID', version: 4, messageCode: 'MSG140' })
    };
    render(<StaffGroomingHandBackPanel record={{ id: appId, version: 3 }} api={api} onUpdated={jest.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Trả thú và đóng lịch hẹn' }));
    await waitFor(() => expect(api.completeHandBack).toHaveBeenCalledTimes(1));
    expect(api.completeHandBack).toHaveBeenCalledWith(appId, { expectedVersion: 3 });
    expect(api.markPetHandedBack).not.toHaveBeenCalled();
  });

  test('single-pet unpaid hand-back sends handedBackPetIds in one call and retries cleanly after transient error', async () => {
    const singleUnpaidV3 = singlePetSummary({
      version: 3,
      canTakePayment: true,
      canTakeTipOnly: false,
      payable: buildSummary().payable
    });
    const singleUnpaidV4 = { ...singleUnpaidV3, version: 4 };
    const api = {
      handBackSummary: jest.fn()
        .mockResolvedValueOnce(singleUnpaidV3)
        .mockResolvedValueOnce(singleUnpaidV4)
        .mockResolvedValue({ ...singleUnpaidV4, version: 5, status: 'NOT_PAID', handedBackAt: '2026-12-12T03:05:00.000Z' }),
      markPetHandedBack: jest.fn(),
      handBackUnpaid: jest.fn()
        .mockRejectedValueOnce(new ApiError('SERVICE_UNAVAILABLE', 503))
        .mockResolvedValueOnce({ status: 'NOT_PAID', version: 5, messageCode: 'MSG161' })
    };
    const onUpdated = jest.fn();
    const { container } = render(<StaffGroomingHandBackPanel record={{ id: appId, version: 3 }} api={api} onError={jest.fn()} onUpdated={onUpdated} />);
    const unpaidBtn = await screen.findByRole('button', { name: 'Trả thú, ghi nợ' });
    expect(unpaidBtn).toBeEnabled();
    fireEvent.click(unpaidBtn);
    fireEvent.change(screen.getByLabelText(/Lý do khách chưa thanh toán/), {
      target: { value: 'Khách hẹn chuyển khoản tối nay.' }
    });
    const confirmBtn = screen.getByRole('button', { name: /Xác nhận trả thú, ghi nợ/ });

    fireEvent.click(confirmBtn);
    await waitFor(() => expect(api.handBackSummary).toHaveBeenCalledTimes(2));
    expect(screen.getByRole('alert')).toHaveTextContent('Không ghi nhận được trạng thái Chưa trả.');
    expect(container.textContent).not.toContain('SERVICE_UNAVAILABLE');
    expect(screen.getByLabelText(/Lý do khách chưa thanh toán/)).toHaveValue('Khách hẹn chuyển khoản tối nay.');
    expect(api.handBackUnpaid).toHaveBeenNthCalledWith(1, appId, {
      reason: 'Khách hẹn chuyển khoản tối nay.',
      expectedVersion: 3,
      handedBackPetIds: [petReadyId]
    });

    fireEvent.click(confirmBtn);
    await waitFor(() => expect(api.handBackUnpaid).toHaveBeenCalledTimes(2));
    expect(api.handBackUnpaid).toHaveBeenNthCalledWith(2, appId, {
      reason: 'Khách hẹn chuyển khoản tối nay.',
      expectedVersion: 4,
      handedBackPetIds: [petReadyId]
    });
    expect(onUpdated).toHaveBeenCalledWith(expect.stringContaining('Đã trả thú và chuyển lịch sang Chưa trả.'));
    expect(api.markPetHandedBack).not.toHaveBeenCalled();
  });

  describe('5-second VietQR auto-polling', () => {
    beforeEach(() => jest.useFakeTimers({ now: new Date('2026-12-12T03:00:00.000Z') }));
    afterEach(() => jest.useRealTimers());

    function pendingLongSummary(overrides = {}) {
      return buildSummary({
        hasPendingVietQr: true,
        activeVietQr: {
          intentId: 'intent-poll-1', state: 'PENDING', linkState: 'READY',
          amountVnd: 130000, billAmountVnd: 130000, tipVnd: 0,
          qrCode: 'synthetic-poll-qr', expiresAt: new Date(Date.now() + 15 * 60_000).toISOString()
        },
        ...overrides
      });
    }

    test('polls summary every 5 seconds while VietQR is pending and preserves Tip and Cash inputs', async () => {
      const api = { handBackSummary: jest.fn().mockResolvedValue(pendingLongSummary()) };
      const view = render(<StaffGroomingHandBackPanel record={{ id: appId, version: 3 }} api={api} />);
      await act(async () => {});
      expect(api.handBackSummary).toHaveBeenCalledTimes(1);

      fireEvent.change(screen.getByLabelText(/Tip \(/), { target: { value: '25000' } });
      fireEvent.change(screen.getByLabelText(/Khách đưa/), { target: { value: '200000' } });

      await act(async () => { jest.advanceTimersByTime(5000); });
      expect(api.handBackSummary).toHaveBeenCalledTimes(2);
      expect(screen.getByLabelText(/Tip \(/)).toHaveValue('25000');
      expect(screen.getByLabelText(/Khách đưa/)).toHaveValue('200000');

      await act(async () => { jest.advanceTimersByTime(5000); });
      expect(api.handBackSummary).toHaveBeenCalledTimes(3);
      expect(screen.getByLabelText(/Tip \(/)).toHaveValue('25000');
      expect(screen.getByLabelText(/Khách đưa/)).toHaveValue('200000');
      view.unmount();
    });

    test.each([
      ['CHECKED_IN', false, 'Đã ghi nhận thanh toán 130.000 đ. Có thể trả thú.'],
      ['NOT_PAID', true, 'Đã ghi nhận thanh toán 130.000 đ.']
    ])('stops polling when VietQR transitions to PAID on %s and announces message once', async (status, isDebt, expectedMessage) => {
      const pending = pendingLongSummary({
        status,
        handedBackAt: isDebt ? '2026-12-11T03:00:00.000Z' : null
      });
      const paid = buildSummary({
        status: isDebt ? 'HANDED_BACK_PAID' : 'CHECKED_IN',
        handedBackAt: isDebt ? '2026-12-11T03:00:00.000Z' : null,
        canTakePayment: false,
        canTakeTipOnly: !isDebt,
        hasPendingVietQr: false,
        payable: { ...buildSummary().payable, paidVnd: 130000, remainingDueVnd: 0 },
        activeVietQr: {
          intentId: 'intent-poll-1', state: 'PAID', linkState: 'READY',
          amountVnd: 130000, billAmountVnd: 130000, tipVnd: 0
        }
      });
      const api = {
        handBackSummary: jest.fn()
          .mockResolvedValueOnce(pending)
          .mockResolvedValue(paid)
      };
      const onUpdated = jest.fn();
      const view = render(<StaffGroomingHandBackPanel record={{ id: appId, version: 3 }} api={api} onUpdated={onUpdated} />);
      await act(async () => {});
      expect(onUpdated).not.toHaveBeenCalled();

      await act(async () => { jest.advanceTimersByTime(5000); });
      expect(api.handBackSummary).toHaveBeenCalledTimes(2);
      expect(onUpdated).toHaveBeenCalledTimes(1);
      expect(onUpdated).toHaveBeenCalledWith(expectedMessage);
      expect(screen.getByText(expectedMessage)).toBeVisible();

      await act(async () => { jest.advanceTimersByTime(15000); });
      expect(api.handBackSummary).toHaveBeenCalledTimes(2);
      expect(onUpdated).toHaveBeenCalledTimes(1);
      view.unmount();
    });

    test('stops polling after unmount', async () => {
      const api = { handBackSummary: jest.fn().mockResolvedValue(pendingLongSummary()) };
      const view = render(<StaffGroomingHandBackPanel record={{ id: appId, version: 3 }} api={api} />);
      await act(async () => {});
      expect(api.handBackSummary).toHaveBeenCalledTimes(1);
      view.unmount();
      await act(async () => { jest.advanceTimersByTime(15000); });
      expect(api.handBackSummary).toHaveBeenCalledTimes(1);
    });

    test('skips overlapping poll ticks when a previous summary request is slower than 5 seconds', async () => {
      let resolveSlow;
      const summary = pendingLongSummary();
      const api = {
        handBackSummary: jest.fn()
          .mockResolvedValueOnce(summary)
          .mockImplementationOnce(() => new Promise(resolve => { resolveSlow = resolve; }))
          .mockResolvedValue(summary)
      };
      const view = render(<StaffGroomingHandBackPanel record={{ id: appId, version: 3 }} api={api} />);
      await act(async () => {});
      expect(api.handBackSummary).toHaveBeenCalledTimes(1);

      await act(async () => { jest.advanceTimersByTime(5000); });
      expect(api.handBackSummary).toHaveBeenCalledTimes(2);

      // Next 5s tick arrives while call #2 is still in flight -> must NOT overlap.
      await act(async () => { jest.advanceTimersByTime(5000); });
      expect(api.handBackSummary).toHaveBeenCalledTimes(2);

      await act(async () => { resolveSlow(summary); });
      await act(async () => { jest.advanceTimersByTime(5000); });
      expect(api.handBackSummary).toHaveBeenCalledTimes(3);
      view.unmount();
    });

    test('does not poll periodically when there is no pending VietQR', async () => {
      const api = { handBackSummary: jest.fn().mockResolvedValue(buildSummary({ hasPendingVietQr: false })) };
      const view = render(<StaffGroomingHandBackPanel record={{ id: appId, version: 3 }} api={api} />);
      await act(async () => {});
      expect(api.handBackSummary).toHaveBeenCalledTimes(1);
      await act(async () => { jest.advanceTimersByTime(20000); });
      expect(api.handBackSummary).toHaveBeenCalledTimes(1);
      view.unmount();
    });
  });

  describe('ST-GRM-21: second VietQR code for remaining balance', () => {
    function partialPaidSummary(overrides = {}) {
      return buildSummary({
        version: 4,
        outstandingAmountVnd: 60000,
        canTakePayment: true,
        canTakeTipOnly: false,
        hasPendingVietQr: false,
        payable: {
          valid: true,
          readyPetCount: 1,
          serviceSubtotalVnd: 110000,
          surchargeVnd: 0,
          tierDiscountVnd: 0,
          pickupFeeVnd: 0,
          tipVnd: 0,
          grossTotalVnd: 110000,
          prepaidAppliedVnd: 0,
          paidVnd: 50000,
          remainingDueVnd: 60000
        },
        shopPayments: [
          { paymentId: 'vietqr:111111', method: 'VIETQR', amountVnd: 50000, tipVnd: 0, paidAt: '2026-12-13T09:00:00Z' }
        ],
        activeVietQr: {
          intentId: 'intent-paid-1',
          orderCode: '111111',
          state: 'PAID',
          linkState: 'READY',
          amountVnd: 50000,
          billAmountVnd: 50000,
          tipVnd: 0,
          qrCode: 'synthetic-qr-1',
          checkoutUrl: 'https://pay.payos.vn/web/demo111111',
          expiresAt: new Date(Date.now() + 10 * 60000).toISOString(),
          failureCode: null
        },
        ...overrides
      });
    }

    test('shows Create VietQR button for remaining balance when latest VietQR is PAID and remainingDueVnd > 0', async () => {
      const firstPaid = partialPaidSummary();
      const secondPending = partialPaidSummary({
        version: 5,
        hasPendingVietQr: true,
        activeVietQr: {
          intentId: 'intent-pending-2',
          orderCode: '222222',
          state: 'PENDING',
          linkState: 'READY',
          amountVnd: 60000,
          billAmountVnd: 60000,
          tipVnd: 0,
          qrCode: 'synthetic-qr-2',
          checkoutUrl: 'https://pay.payos.vn/web/demo222222',
          expiresAt: new Date(Date.now() + 10 * 60000).toISOString(),
          failureCode: null
        }
      });
      const api = {
        handBackSummary: jest.fn()
          .mockResolvedValueOnce(firstPaid)
          .mockResolvedValue(secondPending),
        createVietQrPayment: jest.fn().mockResolvedValue({
          intentId: 'intent-pending-2', orderCode: '222222', state: 'PENDING',
          amountVnd: 60000, billAmountVnd: 60000, tipVnd: 0
        })
      };

      const { container } = render(
        <StaffGroomingHandBackPanel record={{ id: appId, version: 4 }} api={api} busy={false} onUpdated={jest.fn()} onError={jest.fn()} />
      );

      const billInput = await screen.findByLabelText(/Số tiền thu cho lịch/);
      expect(billInput).toHaveValue('60000');

      fireEvent.click(screen.getByRole('tab', { name: 'VietQR' }));
      expect(screen.getByText('Đã ghi nhận thanh toán 50.000 đ. Có thể trả thú.')).toBeVisible();
      const createBtn = screen.getByRole('button', { name: 'Tạo mã VietQR (60.000 đ)' });
      expect(createBtn).toBeVisible();
      expect(createBtn).toBeEnabled();

      // Amount above remaining balance disables creating a new VietQR code.
      fireEvent.change(billInput, { target: { value: '60001' } });
      expect(screen.getByText('Không vượt quá 60.000 đ')).toBeVisible();
      expect(screen.getByRole('button', { name: 'Tạo mã VietQR (60.001 đ)' })).toBeDisabled();
      fireEvent.click(screen.getByRole('button', { name: 'Tạo mã VietQR (60.001 đ)' }));
      expect(api.createVietQrPayment).not.toHaveBeenCalled();

      // Restoring exact remaining balance creates the second VietQR code and renders it.
      fireEvent.change(billInput, { target: { value: '60000' } });
      fireEvent.click(screen.getByRole('button', { name: 'Tạo mã VietQR (60.000 đ)' }));
      await waitFor(() => expect(api.createVietQrPayment).toHaveBeenCalledWith(
        appId,
        { expectedVersion: 4, amountVnd: 60000, tipVnd: 0 },
        expect.any(String)
      ));
      expect(await screen.findByAltText('Mã VietQR thanh toán tại cửa hàng')).toBeVisible();
      expect(screen.getByText(/Số tiền thanh toán: 60\.000 đ/)).toBeVisible();
      expect(screen.queryByRole('button', { name: /^Tạo mã VietQR/ })).toBeNull();
      expect(container.textContent).not.toMatch(/\b(GBR-\d+|UC-\d+|MSG\d+)\b/);
    });

    test('hides Create VietQR button once the second VietQR pays the balance in full', async () => {
      const fullyPaid = partialPaidSummary({
        version: 6,
        outstandingAmountVnd: 0,
        canTakePayment: false,
        canTakeTipOnly: true,
        payable: {
          valid: true,
          readyPetCount: 1,
          serviceSubtotalVnd: 110000,
          surchargeVnd: 0,
          tierDiscountVnd: 0,
          pickupFeeVnd: 0,
          tipVnd: 0,
          grossTotalVnd: 110000,
          prepaidAppliedVnd: 0,
          paidVnd: 110000,
          remainingDueVnd: 0
        },
        shopPayments: [
          { paymentId: 'vietqr:111111', method: 'VIETQR', amountVnd: 50000, tipVnd: 0, paidAt: '2026-12-13T09:00:00Z' },
          { paymentId: 'vietqr:222222', method: 'VIETQR', amountVnd: 60000, tipVnd: 0, paidAt: '2026-12-13T09:05:00Z' }
        ],
        activeVietQr: {
          intentId: 'intent-paid-2',
          orderCode: '222222',
          state: 'PAID',
          linkState: 'READY',
          amountVnd: 60000,
          billAmountVnd: 60000,
          tipVnd: 0,
          qrCode: 'synthetic-qr-2',
          checkoutUrl: 'https://pay.payos.vn/web/demo222222',
          expiresAt: new Date(Date.now() + 10 * 60000).toISOString(),
          failureCode: null
        }
      });
      const api = { handBackSummary: jest.fn().mockResolvedValue(fullyPaid) };

      const { container } = render(
        <StaffGroomingHandBackPanel record={{ id: appId, version: 6 }} api={api} busy={false} onUpdated={jest.fn()} onError={jest.fn()} />
      );

      fireEvent.click(await screen.findByRole('tab', { name: 'VietQR' }));
      expect(screen.getByText('Đã ghi nhận thanh toán 60.000 đ. Có thể trả thú.')).toBeVisible();
      expect(screen.queryByRole('button', { name: /Tạo mã VietQR/ })).toBeNull();
      expect(container.textContent).not.toMatch(/\b(GBR-\d+|UC-\d+|MSG\d+)\b/);
    });
  });
});

describe('UC-60 hand-back API error messages (real ApiError)', () => {
  function pendingCancelSummary(overrides = {}) {
    return buildSummary({
      hasPendingVietQr: true,
      activeVietQr: {
        intentId: 'intent-cancel-err',
        state: 'PENDING',
        linkState: 'READY',
        amountVnd: 130000,
        billAmountVnd: 130000,
        tipVnd: 0,
        qrCode: 'synthetic-qr',
        expiresAt: new Date(Date.now() + 10 * 60000).toISOString()
      },
      ...overrides
    });
  }

  test('cancel VietQR with GROOMING_VIETQR_UNAVAILABLE (502) shows MSG32 without raw code', async () => {
    const api = {
      handBackSummary: jest.fn().mockResolvedValue(pendingCancelSummary()),
      cancelVietQrPayment: jest.fn().mockRejectedValue(new ApiError('GROOMING_VIETQR_UNAVAILABLE', 502))
    };
    const { container } = render(<StaffGroomingHandBackPanel record={{ id: appId, version: 3 }} api={api} />);
    fireEvent.click(await screen.findByRole('tab', { name: 'VietQR' }));
    fireEvent.click(screen.getByRole('button', { name: 'Huỷ mã VietQR' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Thanh toán VietQR không thành công. Vui lòng thử lại hoặc đổi sang tiền mặt.'
    );
    expect(container.textContent).not.toContain('GROOMING_VIETQR_UNAVAILABLE');
  });

  test('cancel VietQR with GROOMING_VIETQR_ALREADY_PAID (409) shows Vietnamese guidance without raw code', async () => {
    const api = {
      handBackSummary: jest.fn().mockResolvedValue(pendingCancelSummary()),
      cancelVietQrPayment: jest.fn().mockRejectedValue(new ApiError('GROOMING_VIETQR_ALREADY_PAID', 409))
    };
    const { container } = render(<StaffGroomingHandBackPanel record={{ id: appId, version: 3 }} api={api} />);
    fireEvent.click(await screen.findByRole('tab', { name: 'VietQR' }));
    fireEvent.click(screen.getByRole('button', { name: 'Huỷ mã VietQR' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Khách đã thanh toán mã này. Bấm Kiểm tra thanh toán.'
    );
    expect(container.textContent).not.toContain('GROOMING_VIETQR_ALREADY_PAID');
  });

  test('cancel VietQR with COMMAND_PENDING (409) shows Vietnamese wait message without raw code', async () => {
    const api = {
      handBackSummary: jest.fn().mockResolvedValue(pendingCancelSummary({
        activeVietQr: {
          ...pendingCancelSummary().activeVietQr,
          linkState: 'CREATING',
          qrCode: null
        }
      })),
      cancelVietQrPayment: jest.fn().mockRejectedValue(new ApiError('COMMAND_PENDING', 409))
    };
    const { container } = render(<StaffGroomingHandBackPanel record={{ id: appId, version: 3 }} api={api} />);
    fireEvent.click(await screen.findByRole('tab', { name: 'VietQR' }));
    fireEvent.click(screen.getByRole('button', { name: 'Huỷ mã VietQR' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Mã VietQR đang được tạo, vui lòng thử lại sau giây lát.'
    );
    expect(container.textContent).not.toContain('COMMAND_PENDING');
  });

  test('create VietQR with FIXTURE_PAYMENT_SIMULATED_ONLY (409) shows Vietnamese message without raw code', async () => {
    const api = {
      handBackSummary: jest.fn().mockResolvedValue(buildSummary()),
      createVietQrPayment: jest.fn().mockRejectedValue(new ApiError('FIXTURE_PAYMENT_SIMULATED_ONLY', 409))
    };
    const { container } = render(<StaffGroomingHandBackPanel record={{ id: appId, version: 3 }} api={api} />);
    fireEvent.click(await screen.findByRole('tab', { name: 'VietQR' }));
    fireEvent.click(screen.getByRole('button', { name: /Tạo mã VietQR/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Giao dịch mô phỏng không tạo mã VietQR PayOS thật.'
    );
    expect(container.textContent).not.toContain('FIXTURE_PAYMENT_SIMULATED_ONLY');
  });

  test('completeHandBack with SERVICE_UNAVAILABLE (503) shows Vietnamese fallback without raw code', async () => {
    const readyToClose = buildSummary({
      allPetsHandedBack: true,
      canCompleteHandBack: true,
      canTakePayment: false,
      canTakeTipOnly: true,
      payable: { ...buildSummary().payable, paidVnd: 130000, remainingDueVnd: 0 },
      pets: buildSummary().pets.map(p => ({ ...p, handedBack: true }))
    });
    const api = {
      handBackSummary: jest.fn().mockResolvedValue(readyToClose),
      completeHandBack: jest.fn().mockRejectedValue(new ApiError('SERVICE_UNAVAILABLE', 503))
    };
    const onError = jest.fn();
    const { container } = render(<StaffGroomingHandBackPanel record={{ id: appId, version: 3 }} api={api} onError={onError} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Trả thú và đóng lịch hẹn' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Không thể đóng lịch hẹn.');
    expect(onError).toHaveBeenCalledWith('Không thể đóng lịch hẹn.');
    expect(container.textContent).not.toContain('SERVICE_UNAVAILABLE');
  });

  test('handBackUnpaid with SERVICE_UNAVAILABLE (503) shows Vietnamese fallback and preserves entered reason', async () => {
    const readyUnpaid = buildSummary({
      allPetsHandedBack: true,
      canHandBackUnpaid: true,
      pets: buildSummary().pets.map(p => ({ ...p, handedBack: true }))
    });
    const api = {
      handBackSummary: jest.fn().mockResolvedValue(readyUnpaid),
      handBackUnpaid: jest.fn().mockRejectedValue(new ApiError('SERVICE_UNAVAILABLE', 503))
    };
    const onError = jest.fn();
    const { container } = render(<StaffGroomingHandBackPanel record={{ id: appId, version: 3 }} api={api} onError={onError} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Trả thú, ghi nợ' }));
    const reasonField = screen.getByLabelText(/Lý do khách chưa thanh toán/);
    fireEvent.change(reasonField, { target: { value: 'Khách hẹn chuyển khoản trong ngày.' } });
    fireEvent.click(screen.getByRole('button', { name: /Xác nhận trả thú, ghi nợ/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Không ghi nhận được trạng thái Chưa trả.');
    expect(onError).toHaveBeenCalledWith('Không ghi nhận được trạng thái Chưa trả.');
    expect(reasonField).toHaveValue('Khách hẹn chuyển khoản trong ngày.');
    expect(container.textContent).not.toContain('SERVICE_UNAVAILABLE');
  });

  test('recordCashPayment with VERSION_CONFLICT (409) shows Vietnamese conflict message without raw code', async () => {
    const api = {
      handBackSummary: jest.fn().mockResolvedValue(buildSummary()),
      recordCashPayment: jest.fn().mockRejectedValue(new ApiError('VERSION_CONFLICT', 409))
    };
    const { container } = render(<StaffGroomingHandBackPanel record={{ id: appId, version: 3 }} api={api} />);
    fireEvent.change(await screen.findByLabelText(/Khách đưa/), { target: { value: '130000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận thu tiền mặt' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Lịch hẹn vừa thay đổi. Vui lòng tải lại lịch và kiểm tra trước khi thao tác lại.'
    );
    expect(container.textContent).not.toContain('VERSION_CONFLICT');
  });
});
