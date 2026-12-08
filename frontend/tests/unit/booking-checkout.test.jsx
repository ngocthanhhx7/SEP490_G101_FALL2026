import { useState } from 'react';
import { beforeAll } from '@jest/globals';
import { render, screen, fireEvent, waitFor, cleanup, within, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { BookingCheckoutForm, BookingConfirmation, markBookingSavedToast } from '../../src/pages/public/BookingCheckout.jsx';
import { SessionProvider } from '../../src/contexts/SessionContext.jsx';
import { ApiError } from '../../src/services/api-client.js';
import { mobileRoutes } from '../../src/routes/mobile-route-metadata.js';
beforeAll(() => {
  window.HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
  window.HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
});
afterEach(cleanup);
const service = { id: 'service', name: 'Chăm sóc tại gia', details: { locations: ['HOME'] } };
const quote = { quoteId: 'quote', items: [{ serviceId: 'service', visitCount: 1, servicePolicy: { title: 'Điều kiện dịch vụ', body: 'Synthetic published policy' } }] };
const apiFixture = () => ({ addresses: jest.fn().mockResolvedValue({ data: [{ id: 'address', label: 'Nhà đã xác nhận' }] }),
  checkoutOptions: jest.fn().mockResolvedValue({ data: { facilityAddress: 'Synthetic facility' } }),
  confirm: jest.fn().mockResolvedValue({ id: 'booking' }), booking: jest.fn(), paymentLink: jest.fn() });

test('demo checkout presents the effective one-minute notice from the server', async () => {
  const api = apiFixture();
  api.checkoutOptions.mockResolvedValue({ data: { facilityAddress: 'Synthetic facility',
    bookingLimits: { noticeHours: 2, noticeMinutes: 1 }, paymentWindowMinutes: 1 } });
  render(<MemoryRouter><BookingCheckoutForm quote={quote} services={[service]} api={api} onConfirmed={jest.fn()} /></MemoryRouter>);
  expect(await screen.findByText(/Đặt trước ít nhất 1 phút/)).toBeVisible();
});

test('demo booking toast reflects its saved one-minute payment deadline', async () => {
  const api = apiFixture();
  const createdAt = new Date(Date.now() - 1000);
  api.booking.mockResolvedValue({ id: 'demo-one-minute', state: 'AWAITING_PAYMENT', paymentState: 'UNPAID',
    createdAt: createdAt.toISOString(), paymentDeadlineAt: new Date(createdAt.getTime() + 60000).toISOString(),
    totalVnd: 90000, visits: [] });
  markBookingSavedToast('demo-one-minute');
  render(<MemoryRouter initialEntries={['/services?booking=demo-one-minute']}><BookingConfirmation api={api} /></MemoryRouter>);
  expect(await screen.findByText('Lịch đặt đã được lưu. Vui lòng thanh toán trong 1 phút để xác nhận.')).toBeVisible();
});

test('UC25 alternate checkout demands an explicit multi-location selection and inline responsibility consent', async () => {
  const api = apiFixture();
  const multi = { ...service, details: { locations: ['HOME', 'FACILITY'] } };
  render(<MemoryRouter><BookingCheckoutForm quote={quote} services={[multi]} api={api} onConfirmed={jest.fn()} /></MemoryRouter>);
  const place = await screen.findByLabelText('Địa điểm');
  expect(place).toHaveValue('');
  fireEvent.submit(screen.getByRole('button', { name: 'Xác nhận đặt lịch' }).closest('form'));
  expect(screen.getAllByRole('alert').some(node => node.textContent.includes('Chọn địa điểm cho từng buổi'))).toBe(true);
  fireEvent.change(place, { target: { value: 'HOME' } });
  fireEvent.change(screen.getByLabelText('Bắt đầu (giờ Việt Nam)'), { target: { value: '2098-11-03T09:00' } });
  fireEvent.change(screen.getByLabelText('Địa chỉ đã lưu'), { target: { value: 'address' } });
  fireEvent.submit(screen.getByRole('button', { name: 'Xác nhận đặt lịch' }).closest('form'));
  expect(screen.getAllByRole('alert').some(node => node.textContent.includes('Trường này là bắt buộc.'))).toBe(true);
  expect(api.confirm).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('checkbox', { name: /Chính sách trách nhiệm/ }));
  fireEvent.submit(screen.getByRole('button', { name: 'Xác nhận đặt lịch' }).closest('form'));
  await waitFor(() => expect(api.confirm).toHaveBeenCalledTimes(1));
});

test('UC49 countdown shows remaining time but never declares expiration before backend confirms it', async () => {
  jest.useFakeTimers({ doNotFake: ['setTimeout', 'clearTimeout', 'nextTick', 'queueMicrotask'] });
  jest.setSystemTime(new Date('2026-12-01T01:14:59Z'));
  try {
    const api = apiFixture();
    api.booking.mockResolvedValue({ id: 'clock-order', state: 'AWAITING_PAYMENT', paymentState: 'UNPAID',
      paymentDeadlineAt: '2026-12-01T01:15:00Z', totalVnd: 90000, visits: [] });
    render(<MemoryRouter initialEntries={['/services?booking=clock-order']}><BookingConfirmation api={api} /></MemoryRouter>);
    expect(await screen.findByRole('timer')).toHaveTextContent('00:01');
    act(() => { jest.advanceTimersByTime(1000); });
    expect(screen.getByRole('timer')).toHaveTextContent('00:00');
    expect(screen.queryByText('Lịch đặt chưa được thanh toán trong 15 phút nên không còn được giữ. Vui lòng đặt lại.')).toBeNull();
    act(() => { jest.advanceTimersByTime(5000); });
    await waitFor(() => expect(api.booking.mock.calls.length).toBeGreaterThan(1));
  } finally {
    jest.useRealTimers();
  }
});

test('booking confirmation uses the saved quote and explicit Vietnam schedule, never browser amounts', async () => {
  jest.useFakeTimers({ doNotFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'nextTick', 'queueMicrotask'] });
  jest.setSystemTime(new Date('2026-11-01T00:00:00Z'));
  try {
    const api = apiFixture(), confirmed = jest.fn();
    render(<MemoryRouter><BookingCheckoutForm quote={quote} services={[service]} api={api} onConfirmed={confirmed} /></MemoryRouter>);
    await screen.findByText('Nhà đã xác nhận');
    fireEvent.change(screen.getByLabelText('Bắt đầu (giờ Việt Nam)'), { target: { value: '2026-11-03T09:00' } });
    fireEvent.change(screen.getByLabelText('Địa chỉ đã lưu'), { target: { value: 'address' } });
    fireEvent.click(screen.getByRole('checkbox', { name: /Chính sách trách nhiệm/ }));
    fireEvent.submit(screen.getByText('Xác nhận đặt lịch').closest('form'));
    await waitFor(() => expect(api.confirm).toHaveBeenCalledTimes(1));
    expect(api.confirm.mock.calls[0][0]).toEqual({ quoteId: 'quote', acceptServicePolicies: true,
      visits: [{ itemIndex: 0, startAt: '2026-11-03T09:00:00+07:00', location: 'HOME', addressId: 'address' }] });
    expect(confirmed).toHaveBeenCalledWith({ id: 'booking' });
  } finally {
    jest.useRealTimers();
  }
});

test('unknown booking acknowledgement retains the same payload and key while schedule fields are frozen', async () => {
  jest.useFakeTimers({ doNotFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'nextTick', 'queueMicrotask'] });
  jest.setSystemTime(new Date('2026-11-01T00:00:00Z'));
  try {
    const api = apiFixture(); api.confirm.mockRejectedValueOnce({ code: 'TIMEOUT' });
    render(<MemoryRouter><BookingCheckoutForm quote={quote} services={[service]} api={api} onConfirmed={jest.fn()} /></MemoryRouter>);
    await screen.findByText('Nhà đã xác nhận');
    fireEvent.change(screen.getByLabelText('Bắt đầu (giờ Việt Nam)'), { target: { value: '2026-11-03T09:00' } });
    fireEvent.change(screen.getByLabelText('Địa chỉ đã lưu'), { target: { value: 'address' } });
    fireEvent.click(screen.getByRole('checkbox', { name: /Chính sách trách nhiệm/ }));
    fireEvent.submit(screen.getByText('Xác nhận đặt lịch').closest('form'));
    await screen.findByText('Xác nhận lại'); expect(screen.getByLabelText('Bắt đầu (giờ Việt Nam)')).toBeDisabled();
    fireEvent.submit(screen.getByText('Xác nhận lại').closest('form'));
    await waitFor(() => expect(api.confirm).toHaveBeenCalledTimes(2));
    expect(api.confirm.mock.calls[0]).toEqual(api.confirm.mock.calls[1]);
  } finally {
    jest.useRealTimers();
  }
});

test('checkout accepts only confirmed unavailable visits and reuses the last command after a timeout', async () => {
  const api = apiFixture();
  api.availability = jest.fn(async ({ visit }) => ({ sitters: [{ id: 'sitter', displayName: 'Sitter đã chăm',
    eligible: !visit.startAt.startsWith('2098-11-03'), unavailableReason: 'DAY_OFF' }] }));
  api.confirm.mockRejectedValueOnce({ status: 409, code: 'SITTER_AVAILABILITY_CONSENT_REQUIRED', lineFields: {
    1: { acceptUnavailableSitter: 'SLOT_UNAVAILABLE' }
  } }).mockRejectedValueOnce({ code: 'TIMEOUT' });
  const multiQuote = { ...quote, items: [{ ...quote.items[0], visitCount: 2 }] };
  render(<MemoryRouter><BookingCheckoutForm quote={multiQuote} services={[service]} api={api} onConfirmed={jest.fn()} /></MemoryRouter>);
  await screen.findAllByText('Nhà đã xác nhận');
  screen.getAllByLabelText('Bắt đầu (giờ Việt Nam)').forEach((el, i) => fireEvent.change(el, { target: { value: `2098-11-0${i + 3}T09:00` } }));
  screen.getAllByLabelText('Địa chỉ đã lưu').forEach(el => fireEvent.change(el, { target: { value: 'address' } }));
  (await screen.findAllByLabelText('Người chăm sóc mong muốn')).forEach(el => fireEvent.change(el, { target: { value: 'sitter' } }));
  fireEvent.click(screen.getByRole('checkbox', { name: /Chính sách trách nhiệm/ }));
  fireEvent.submit(screen.getByText('Xác nhận đặt lịch').closest('form'));
  const first = await screen.findByRole('dialog');
  expect(first).toHaveTextContent('Buổi 1');
  expect(first).not.toHaveTextContent('Buổi 2');
  expect(api.confirm).not.toHaveBeenCalled();
  fireEvent.click(within(first).getByRole('button', { name: 'Vẫn đặt' }));
  await screen.findByText(/Buổi 2 \(2098/);
  const [initialBody, initialKey] = api.confirm.mock.calls[0];
  expect(initialBody.visits[0].acceptUnavailableSitter).toBe(true);
  expect(initialBody.visits[1]).not.toHaveProperty('acceptUnavailableSitter');
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Vẫn đặt' }));
  await screen.findByText('Xác nhận lại');
  const [updatedBody, updatedKey] = api.confirm.mock.calls[1];
  expect(updatedBody.visits.map(visit => visit.acceptUnavailableSitter)).toEqual([true, true]);
  expect(updatedKey).not.toBe(initialKey);
  fireEvent.submit(screen.getByText('Xác nhận lại').closest('form'));
  await waitFor(() => expect(api.confirm).toHaveBeenCalledTimes(3));
  expect(api.confirm.mock.calls[2]).toEqual([updatedBody, updatedKey]);
});

test('return URL reads actual unpaid state; a disabled provider never creates a fake payment link', async () => {
  const api = apiFixture(); api.booking.mockResolvedValue({ id: 'booking', totalVnd: 120000, state: 'AWAITING_PAYMENT', paymentMode: 'PREPAY', paymentState: 'UNPAID',
    paymentDeadlineAt: '2099-01-01T00:00:00Z', visits: [] });
  api.paymentLink.mockRejectedValue({ code: 'PAYMENT_PROVIDER_UNAVAILABLE' });
  render(<MemoryRouter initialEntries={['/services?booking=booking']}><BookingConfirmation api={api} /></MemoryRouter>);
  await screen.findByText('Chờ thanh toán trước'); fireEvent.click(screen.getByText('Thanh toán qua payOS'));
  await screen.findByText(/Chưa thể mở trang thanh toán lúc này/);
  expect(screen.queryByRole('link', { name: 'Thanh toán qua payOS' })).toBeNull(); expect(api.booking).toHaveBeenCalledWith('booking', expect.any(Object));
});

test('expired booking has no payment command and displays MSG67', async () => {
  const api = apiFixture(); api.booking.mockResolvedValue({ id: 'booking', totalVnd: 120000, state: 'PAYMENT_EXPIRED', paymentState: 'UNPAID', paymentDeadlineAt: '2020-01-01', visits: [] });
  render(<MemoryRouter initialEntries={['/services?booking=booking']}><BookingConfirmation api={api} /></MemoryRouter>);
  await screen.findByText('Hết hạn thanh toán');
  expect(screen.getByText('Lịch đặt chưa được thanh toán trong 15 phút nên không còn được giữ. Vui lòng đặt lại.')).toBeVisible();
  expect(screen.queryByRole('link', { name: 'Thanh toán qua payOS' })).toBeNull();
});

test('ST-BKG-02 shows MSG31 toast once on paid return and does not replay on reload', async () => {
  window.sessionStorage.clear();
  const api = apiFixture();
  api.booking.mockResolvedValue({ id: 'booking-paid', totalVnd: 120000, state: 'DISPATCH_PENDING', paymentState: 'PAID', visits: [] });
  const { unmount } = render(<MemoryRouter initialEntries={['/account/bookings/booking-paid?payment=returned']}>
    <BookingConfirmation api={api} bookingId="booking-paid" />
  </MemoryRouter>);
  expect(await screen.findByText('Đã nhận thanh toán. Cảm ơn bạn!')).toBeVisible();
  expect(screen.queryByText(/MSG31|MSG32|MSG33/)).toBeNull();
  unmount();
  render(<MemoryRouter initialEntries={['/account/bookings/booking-paid?payment=returned']}>
    <BookingConfirmation api={api} bookingId="booking-paid" />
  </MemoryRouter>);
  await screen.findByText('Đã thanh toán');
  expect(screen.queryByText('Đã nhận thanh toán. Cảm ơn bạn!')).toBeNull();
});

test('ST-BKG-02 shows pending confirmation notice when returned from payOS before webhook completes', async () => {
  window.sessionStorage.clear();
  const api = apiFixture();
  api.booking.mockResolvedValue({ id: 'booking-pending', totalVnd: 120000, state: 'AWAITING_PAYMENT', paymentMode: 'PREPAY', paymentState: 'UNPAID', paymentDeadlineAt: '2099-01-01T00:00:00Z', visits: [] });
  render(<MemoryRouter initialEntries={['/account/bookings/booking-pending?payment=returned']}>
    <BookingConfirmation api={api} bookingId="booking-pending" />
  </MemoryRouter>);
  expect(await screen.findByText('Đang chờ xác nhận thanh toán từ payOS. Nếu bạn vừa thanh toán, hãy bấm cập nhật trạng thái đơn sau ít giây.')).toBeVisible();
  expect(screen.queryByText('Đã nhận thanh toán. Cảm ơn bạn!')).toBeNull();
});

test('ST-BKG-16 shows inline MSG32 without code suffix on cancelled return and keeps payment button usable', async () => {
  window.sessionStorage.clear();
  const api = apiFixture();
  api.booking.mockResolvedValue({ id: 'booking-cancel', totalVnd: 120000, state: 'AWAITING_PAYMENT', paymentMode: 'PREPAY', paymentState: 'UNPAID', paymentDeadlineAt: '2099-01-01T00:00:00Z', visits: [] });
  render(<MemoryRouter initialEntries={['/account/bookings/booking-cancel?payment=cancelled']}>
    <BookingConfirmation api={api} bookingId="booking-cancel" />
  </MemoryRouter>);
  expect(await screen.findByText('Thanh toán chưa thành công. Vui lòng thử lại.')).toBeVisible();
  expect(screen.queryByText(/\(MSG32\)|\(MSG33\)/)).toBeNull();
  expect(screen.getByRole('button', { name: 'Thanh toán qua payOS' })).toBeEnabled();
});

test('recommended checkout freezes the selected service schedule and carries only the match reference', async () => {
  const api = apiFixture();
  const recommendation = { matchId: 'match', requestedSitterId: 'sitter', displayName: 'Sitter đã chọn', addressId: 'address', startAt: '2026-11-03T02:00:00Z' };
  render(<MemoryRouter><BookingCheckoutForm quote={quote} services={[service]} api={api} onConfirmed={jest.fn()} recommendation={recommendation} /></MemoryRouter>);
  await screen.findByText('Nhà đã xác nhận');
  expect(screen.getByLabelText('Bắt đầu (giờ Việt Nam)')).toHaveAttribute('readonly');
  expect(screen.getByLabelText('Địa chỉ đã lưu')).toBeDisabled();
  expect(screen.getByLabelText('Địa chỉ đã lưu')).toHaveValue('address');
  fireEvent.click(screen.getByRole('checkbox', { name: /Chính sách trách nhiệm/ }));
  fireEvent.submit(screen.getByText('Xác nhận đặt lịch').closest('form'));
  await waitFor(() => expect(api.confirm).toHaveBeenCalledTimes(1));
  expect(api.confirm.mock.calls[0][0].visits).toEqual([{ itemIndex: 0, location: 'HOME', addressId: 'address', startAt: recommendation.startAt, requestedSitterId: 'sitter', matchId: 'match' }]);
});


test('explicit account detail id loads the owned order and presents recognizable service and pet names', async () => {
  const api = apiFixture(); api.booking.mockResolvedValue({ id: 'saved-order', state: 'DISPATCH_PENDING', totalVnd: 120000,
    visits: [{ id: 'visit', serviceName: 'Cắt móng', petNames: ['Milo'], startAt: '2026-11-12T02:00:00Z', location: 'HOME', serviceAddress: 'Địa chỉ đã đặt' }], careShifts: [], scheduleProposals: [] });
  render(<MemoryRouter><BookingConfirmation api={api} bookingId="saved-order" /></MemoryRouter>);
  expect(await screen.findByRole('heading', { name: 'Cắt móng' })).toBeVisible();
  expect(screen.getByText('Buổi 1 · Milo')).toBeVisible();
  expect(screen.getByText('Đã xác nhận')).toBeVisible();
  expect(api.booking).toHaveBeenCalledWith('saved-order', expect.any(Object));
});

test('ST-BKG-21: empty address link points to /account/addresses and sitter recommendations mobile route M16 is hidden', async () => {
  const api = apiFixture();
  api.addresses.mockResolvedValue({ data: [] });
  render(<MemoryRouter><BookingCheckoutForm quote={quote} services={[service]} api={api} onConfirmed={jest.fn()} /></MemoryRouter>);
  const link = await screen.findByRole('link', { name: 'Thêm địa chỉ chăm sóc' });
  expect(link).toHaveAttribute('href', '/account/addresses');
  expect(mobileRoutes.some(row => row.path === '/account/sitter-recommendations' || row.id === 'M16')).toBe(false);
});

test('ST-BKG-12: allows 01/12 08:00 to 31/12 18:00 and blocks 01/12 08:00 to 01/01 07:00 with MSG20', async () => {
  jest.useFakeTimers({ doNotFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'nextTick', 'queueMicrotask'] });
  jest.setSystemTime(new Date('2026-11-30T00:00:00Z'));
  try {
    const api = apiFixture(), confirmed = jest.fn();
    const twoVisitQuote = { ...quote, items: [{ ...quote.items[0], visitCount: 2, durationMinutes: 60 }] };
    render(<MemoryRouter><BookingCheckoutForm quote={twoVisitQuote} services={[service]} api={api} onConfirmed={confirmed} /></MemoryRouter>);
    await screen.findAllByText('Nhà đã xác nhận');
    const startInputs = screen.getAllByLabelText('Bắt đầu (giờ Việt Nam)');
    screen.getAllByLabelText('Địa chỉ đã lưu').forEach(el => fireEvent.change(el, { target: { value: 'address' } }));
    fireEvent.click(screen.getByRole('checkbox', { name: /Chính sách trách nhiệm/ }));

    fireEvent.change(startInputs[0], { target: { value: '2026-12-01T08:00' } });
    fireEvent.change(startInputs[1], { target: { value: '2027-01-01T07:00' } });
    fireEvent.submit(screen.getByText('Xác nhận đặt lịch').closest('form'));
    expect(await screen.findByText('Một lịch đặt kéo dài tối đa 30 ngày.')).toBeVisible();
    expect(api.confirm).not.toHaveBeenCalled();

    fireEvent.change(startInputs[1], { target: { value: '2026-12-31T18:00' } });
    fireEvent.submit(screen.getByText('Xác nhận đặt lịch').closest('form'));
    await waitFor(() => expect(api.confirm).toHaveBeenCalledTimes(1));
    expect(api.confirm.mock.calls[0][0].visits.map(v => v.startAt)).toEqual([
      '2026-12-01T08:00:00+07:00',
      '2026-12-31T18:00:00+07:00'
    ]);
    expect(confirmed).toHaveBeenCalledWith({ id: 'booking' });
  } finally {
    jest.useRealTimers();
  }
});

test('ST-BKG-02 and ST-BKG-16 display Đã xác nhận with dispatch subtitle for paid DISPATCH_PENDING bookings', async () => {
  window.sessionStorage.clear();
  const api = apiFixture();
  api.booking
    .mockResolvedValueOnce({ id: 'booking-retry', totalVnd: 120000, state: 'AWAITING_PAYMENT', paymentMode: 'PREPAY', paymentState: 'UNPAID', paymentDeadlineAt: '2099-01-01T00:00:00Z', visits: [] })
    .mockResolvedValueOnce({ id: 'booking-retry', totalVnd: 120000, state: 'DISPATCH_PENDING', paymentState: 'PAID', visits: [] });
  render(<MemoryRouter initialEntries={['/account/bookings/booking-retry?payment=cancelled']}>
    <BookingConfirmation api={api} bookingId="booking-retry" />
  </MemoryRouter>);
  expect(await screen.findByText('Thanh toán chưa thành công. Vui lòng thử lại.')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Cập nhật trạng thái đơn' }));
  expect(await screen.findByText('Đã xác nhận')).toBeVisible();
  expect(screen.getByText('PawWorld đang gửi lời mời. Bạn sẽ được thông báo khi sitter nhận ca.')).toBeVisible();
  expect(screen.queryByText('Chờ người chăm sóc')).not.toBeInTheDocument();
});

test('ST-BKG-11 validates home visit under 2 hours in BookingCheckoutForm with MSG19 under date/time field and maps server error', async () => {
  jest.useFakeTimers({ doNotFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'nextTick', 'queueMicrotask'] });
  jest.setSystemTime(new Date('2026-11-28T03:00:00Z'));
  try {
    const api = apiFixture();
    api.confirm.mockRejectedValueOnce({ code: 'HOME_BOOKING_NOTICE_REQUIRED', status: 422 });
    render(<MemoryRouter><BookingCheckoutForm quote={quote} services={[service]} api={api} onConfirmed={jest.fn()} /></MemoryRouter>);
    await screen.findByText('Nhà đã xác nhận');
    const startInput = screen.getByLabelText('Bắt đầu (giờ Việt Nam)');
    expect(startInput).not.toHaveAttribute('min');
    fireEvent.change(startInput, { target: { value: '2026-11-28T11:00' } });
    fireEvent.change(screen.getByLabelText('Địa chỉ đã lưu'), { target: { value: 'address' } });
    fireEvent.click(screen.getByRole('checkbox', { name: /Chính sách trách nhiệm/ }));
    fireEvent.submit(screen.getByText('Xác nhận đặt lịch').closest('form'));
    const fieldContainer = startInput.closest('.pwc-booking-daytime');
    expect(within(fieldContainer).getByText('Vui lòng đặt lịch trước ít nhất 2 giờ.')).toBeVisible();
    expect(api.confirm).not.toHaveBeenCalled();

    fireEvent.change(startInput, { target: { value: '2026-11-28T12:30' } });
    fireEvent.submit(screen.getByText('Xác nhận đặt lịch').closest('form'));
    expect(await within(fieldContainer).findByText('Vui lòng đặt lịch trước ít nhất 2 giờ.')).toBeVisible();
  } finally {
    jest.useRealTimers();
  }
});

test('A1 / GBR-09: non-HOME visit in BookingCheckoutForm enforces 2-hour notice with MSG19 under date/time and maps BOOKING_NOTICE_REQUIRED', async () => {
  jest.useFakeTimers({ doNotFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'nextTick', 'queueMicrotask'] });
  jest.setSystemTime(new Date('2026-11-28T03:00:00Z'));
  try {
    const api = apiFixture(), confirmed = jest.fn();
    api.confirm
      .mockRejectedValueOnce({ code: 'BOOKING_NOTICE_REQUIRED', status: 422, lineFields: { 0: { startAt: 'BOOKING_NOTICE_REQUIRED' } } })
      .mockResolvedValueOnce({ id: 'booking' });
    const outdoorService = { id: 'dog-walking', name: 'Dắt chó đi dạo', details: { locations: ['OUTDOOR'] } };
    const outdoorQuote = {
      quoteId: 'quote-outdoor', paymentMode: 'PREPAY',
      items: [{ serviceId: 'dog-walking', visitCount: 1, durationMinutes: 30, servicePolicy: { title: 'Điều kiện dịch vụ', body: 'Synthetic published policy' } }]
    };
    render(<MemoryRouter><BookingCheckoutForm quote={outdoorQuote} services={[outdoorService]} api={api} onConfirmed={confirmed} /></MemoryRouter>);
    await screen.findByText('Nhà đã xác nhận');
    const startInput = screen.getByLabelText('Bắt đầu (giờ Việt Nam)');
    fireEvent.change(startInput, { target: { value: '2026-11-28T11:00' } });
    fireEvent.change(screen.getByLabelText('Địa chỉ đã lưu'), { target: { value: 'address' } });
    fireEvent.click(screen.getByRole('checkbox', { name: /Chính sách trách nhiệm/ }));
    fireEvent.submit(screen.getByText('Xác nhận đặt lịch').closest('form'));
    const fieldContainer = startInput.closest('.pwc-booking-daytime');
    expect(within(fieldContainer).getByText('Vui lòng đặt lịch trước ít nhất 2 giờ.')).toBeVisible();
    expect(api.confirm).not.toHaveBeenCalled();

    fireEvent.change(startInput, { target: { value: '2026-11-28T12:00' } });
    fireEvent.submit(screen.getByText('Xác nhận đặt lịch').closest('form'));
    expect(await within(fieldContainer).findByText('Vui lòng đặt lịch trước ít nhất 2 giờ.')).toBeVisible();

    fireEvent.change(startInput, { target: { value: '2026-11-28T12:30' } });
    fireEvent.submit(screen.getByText('Xác nhận đặt lịch').closest('form'));
    await waitFor(() => expect(api.confirm).toHaveBeenCalledTimes(2));
    expect(confirmed).toHaveBeenCalledWith({ id: 'booking' });
  } finally {
    jest.useRealTimers();
  }
});

test('A3 / ST-BKG-41: shows MSG22 toast once right after saving an AWAITING_PAYMENT booking and does not replay on reopen', async () => {
  window.sessionStorage.clear();
  const api = apiFixture();
  api.booking.mockResolvedValue({
    id: 'booking-saved', totalVnd: 120000, state: 'AWAITING_PAYMENT', paymentMode: 'PREPAY', paymentState: 'UNPAID',
    paymentDeadlineAt: '2099-01-01T00:00:00Z', visits: []
  });
  markBookingSavedToast('booking-saved');
  const { unmount } = render(<MemoryRouter initialEntries={['/account/bookings/booking-saved']}>
    <BookingConfirmation api={api} bookingId="booking-saved" />
  </MemoryRouter>);
  const toast = await screen.findByText('Lịch đặt đã được lưu. Vui lòng thanh toán trong 15 phút để xác nhận.');
  expect(toast).toBeVisible();
  expect(toast.closest('.pwc-booking-toast')).toHaveAttribute('role', 'status');
  unmount();

  render(<MemoryRouter initialEntries={['/account/bookings/booking-saved']}>
    <BookingConfirmation api={api} bookingId="booking-saved" />
  </MemoryRouter>);
  await screen.findByText('Chờ thanh toán trước');
  expect(screen.queryByText('Lịch đặt đã được lưu. Vui lòng thanh toán trong 15 phút để xác nhận.')).toBeNull();
});

test.each([
  ['reopened without saved flag', false, '/account/bookings/b1', { id: 'b1', totalVnd: 120000, state: 'AWAITING_PAYMENT', paymentState: 'UNPAID', paymentDeadlineAt: '2099-01-01T00:00:00Z', visits: [] }],
  ['already PAID', true, '/account/bookings/b2', { id: 'b2', totalVnd: 120000, state: 'DISPATCH_PENDING', paymentState: 'PAID', paymentDeadlineAt: '2099-01-01T00:00:00Z', visits: [] }],
  ['PAYMENT_EXPIRED', true, '/account/bookings/b3', { id: 'b3', totalVnd: 120000, state: 'PAYMENT_EXPIRED', paymentState: 'UNPAID', paymentDeadlineAt: '2020-01-01T00:00:00Z', visits: [] }],
  ['payment=returned', true, '/account/bookings/b4?payment=returned', { id: 'b4', totalVnd: 120000, state: 'AWAITING_PAYMENT', paymentState: 'UNPAID', paymentDeadlineAt: '2099-01-01T00:00:00Z', visits: [] }],
  ['payment=cancelled', true, '/account/bookings/b5?payment=cancelled', { id: 'b5', totalVnd: 120000, state: 'AWAITING_PAYMENT', paymentState: 'UNPAID', paymentDeadlineAt: '2099-01-01T00:00:00Z', visits: [] }]
])('A3 / ST-BKG-41: does not show MSG22 toast when %s', async (_label, setFlag, route, booking) => {
  window.sessionStorage.clear();
  const api = apiFixture();
  api.booking.mockResolvedValue(booking);
  if (setFlag) markBookingSavedToast(booking.id);
  render(<MemoryRouter initialEntries={[route]}>
    <BookingConfirmation api={api} bookingId={booking.id} />
  </MemoryRouter>);
  await screen.findByText(`Mã tra cứu: #${booking.id.slice(-8).toUpperCase()}`);
  expect(screen.getByText(`Mã tra cứu: #${booking.id.slice(-8).toUpperCase()}`)).toHaveAttribute('title', booking.id);
  expect(screen.queryByText('Lịch đặt đã được lưu. Vui lòng thanh toán trong 15 phút để xác nhận.')).toBeNull();
});

test('a changed booking span refreshes options and shows the limit reported by checkout', async () => {
  const api = apiFixture();
  api.checkoutOptions.mockResolvedValueOnce({ data: { bookingLimits: { noticeHours: 2, maxSpanDays: 30 } } })
    .mockResolvedValue({ data: { bookingLimits: { noticeHours: 2, maxSpanDays: 2 } } });
  api.confirm.mockRejectedValueOnce({ status: 422, code: 'MSG20', maxSpanDays: 2 });
  const twoVisits = { ...quote, items: [{ ...quote.items[0], visitCount: 2 }] };
  render(<MemoryRouter><BookingCheckoutForm quote={twoVisits} services={[service]} api={api} onConfirmed={jest.fn()} /></MemoryRouter>);
  await screen.findAllByText('Nhà đã xác nhận');
  const starts = screen.getAllByLabelText('Bắt đầu (giờ Việt Nam)');
  fireEvent.change(starts[0], { target: { value: '2098-11-03T09:00' } });
  fireEvent.change(starts[1], { target: { value: '2098-11-06T09:00' } });
  for (const address of screen.getAllByLabelText('Địa chỉ đã lưu')) {
    fireEvent.change(address, { target: { value: 'address' } });
  }
  fireEvent.click(screen.getByRole('checkbox', { name: /Chính sách trách nhiệm/ }));
  fireEvent.submit(screen.getByRole('button', { name: 'Xác nhận đặt lịch' }).closest('form'));
  expect(await screen.findByText('Một lịch đặt kéo dài tối đa 2 ngày.')).toBeVisible();
  await waitFor(() => expect(api.checkoutOptions).toHaveBeenCalledTimes(2));
  expect(api.confirm).toHaveBeenCalledTimes(1);
});

test('UC-27 Booking Details omits refresh button, bottom maps link, bottom careShifts and VisitTravel while keeping them on non-Details fallback and UC-49', async () => {
  const api = apiFixture();
  api.travel = jest.fn().mockResolvedValue({ data: { available: true, status: 'ON_THE_WAY' } });
  const paidCancelled = {
    id: 'booking-cancelled-paid',
    state: 'CANCELLED',
    paymentMode: 'PREPAY',
    paymentState: 'PAID',
    totalVnd: 167580,
    visits: [{
      id: 'v1',
      serviceName: 'Dắt chó đi dạo',
      petNames: ['Gạo'],
      startAt: '2026-12-02T03:00:00.000Z',
      location: 'OUTDOOR',
      serviceAddress: '28 Thái Hà, Đống Đa, Hà Nội'
    }],
    careShifts: [
      {
        id: 's1',
        serviceName: 'Dắt chó đi dạo',
        sitterName: 'Lê Hoàng An',
        state: 'COMPLETED',
        checkInAt: '2026-12-02T03:01:00.000Z',
        checkOutAt: '2026-12-02T03:30:00.000Z'
      },
      {
        id: 's2',
        serviceName: 'Dắt chó đi dạo',
        sitterName: 'Lê Hoàng An',
        state: 'ASSIGNED',
        startAt: '2026-12-03T03:00:00.000Z',
        endAt: '2026-12-03T03:30:00.000Z'
      }
    ],
    details: {
      consentAt: '2026-12-01T05:00:00.000Z',
      terms: [{ serviceName: 'Dắt chó đi dạo', petNames: ['Gạo'], serviceAddress: '28 Thái Hà, Đống Đa, Hà Nội', careRequirements: [] }],
      visits: [{ id: 'v1', startAt: '2026-12-02T03:00:00.000Z', endAt: '2026-12-02T03:30:00.000Z', state: 'CANCELLED', sitterName: 'Lê Hoàng An', location: 'OUTDOOR' }],
      price: { visitCount: 1, visitPricesVnd: [90000], discountVnd: 0, totalVnd: 90000 },
      refunds: []
    }
  };
  api.booking.mockResolvedValue(paidCancelled);

  const DummyDetails = () => <div data-testid="dummy-details">Chi tiết</div>;
  const { unmount } = render(
    <MemoryRouter initialEntries={['/account/bookings/booking-cancelled-paid']}>
      <BookingConfirmation api={api} bookingId="booking-cancelled-paid" Details={DummyDetails} />
    </MemoryRouter>
  );

  await screen.findByTestId('dummy-details');
  expect(screen.queryByText('Thanh toán đã được payOS xác nhận. Lịch đặt đã được xác nhận.')).toBeNull();
  expect(screen.queryByRole('link', { name: 'Chi tiết lịch đặt' })).toBeNull();
  expect(screen.queryByRole('button', { name: /Cập nhật trạng thái/ })).toBeNull();
  expect(screen.queryByRole('link', { name: 'Chỉ đường bằng Google Maps' })).toBeNull();
  expect(screen.queryByText('Đã hoàn tất ca')).toBeNull();
  expect(screen.queryByText('Người chăm sóc đã nhận ca')).toBeNull();
  expect(screen.queryByText(/Bắt đầu: 02\/12\/2026/)).toBeNull();
  expect(screen.queryByText(/Hoàn tất: 02\/12\/2026/)).toBeNull();
  expect(api.travel).not.toHaveBeenCalled();
  unmount();

  api.booking.mockResolvedValue({
    ...paidCancelled,
    id: 'booking-uc49-pay',
    state: 'AWAITING_PAYMENT',
    paymentState: 'UNPAID',
    paymentDeadlineAt: '2099-01-01T00:00:00.000Z'
  });
  const { unmount: unmountPayment } = render(
    <MemoryRouter initialEntries={['/account/bookings/booking-uc49-pay?view=payment']}>
      <BookingConfirmation api={api} bookingId="booking-uc49-pay" Details={DummyDetails} paymentView />
    </MemoryRouter>
  );
  expect(await screen.findByRole('button', { name: 'Cập nhật trạng thái đơn' })).toBeVisible();
  unmountPayment();

  api.booking.mockResolvedValue({ ...paidCancelled, id: 'booking-paid-active', state: 'DISPATCH_PENDING' });
  render(
    <MemoryRouter initialEntries={['/services?booking=booking-paid-active']}>
      <BookingConfirmation api={api} bookingId="booking-paid-active" />
    </MemoryRouter>
  );
  expect(await screen.findByText('Thanh toán đã được payOS xác nhận. Lịch đặt đã được xác nhận.')).toBeVisible();
  expect(screen.getByRole('link', { name: 'Chi tiết lịch đặt' })).toHaveAttribute('href', '/account/bookings/booking-paid-active');
  expect(screen.getByRole('link', { name: 'Chi tiết lịch đặt' })).toHaveClass('pwc-action-link');
  expect(screen.getByRole('link', { name: 'Chỉ đường bằng Google Maps' })).toHaveClass('pwc-action-link');
  expect(screen.getByRole('link', { name: 'Chỉ đường bằng Google Maps' })).toHaveAttribute('target', '_blank');
  expect(screen.getByRole('button', { name: 'Cập nhật trạng thái đơn' })).toHaveTextContent('Cập nhật trạng thái');
  expect(screen.getByText('Bắt đầu: 02/12/2026 10:01')).toBeVisible();
  expect(screen.getByText('Hoàn tất: 02/12/2026 10:30')).toBeVisible();
  expect(screen.queryByText(/10:01:00|10:30:00/)).toBeNull();
});

test('UC-27 Booking Details auto-refreshes every 30s while visible, pauses when hidden, refreshes immediately on return, prevents overlapping fetches and cleans up on unmount', async () => {
  jest.useFakeTimers({ doNotFake: ['setTimeout', 'clearTimeout', 'nextTick', 'queueMicrotask'] });
  const originalVisibility = Object.getOwnPropertyDescriptor(document, 'visibilityState');
  let visibility = 'visible';
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
  try {
    const api = apiFixture();
    let resolveSlow = null;
    const baseBooking = {
      id: 'booking-live',
      state: 'DISPATCH_PENDING',
      paymentMode: 'PREPAY',
      paymentState: 'PAID',
      totalVnd: 167580,
      visits: [],
      careShifts: [],
      details: {
        consentAt: '2026-12-01T05:00:00.000Z',
        terms: [{ serviceName: 'Dắt chó đi dạo', petNames: ['Bơ'], serviceAddress: '28 Thái Hà', careRequirements: [] }],
        visits: [{ id: 'v1', startAt: '2026-12-10T03:00:00.000Z', endAt: '2026-12-10T03:30:00.000Z', state: 'SCHEDULED', sitterName: null }],
        price: { visitCount: 1, visitPricesVnd: [90000], discountVnd: 0, totalVnd: 90000 },
        refunds: []
      }
    };
    api.booking
      .mockResolvedValueOnce(baseBooking)
      .mockImplementationOnce(() => new Promise(resolve => { resolveSlow = resolve; }))
      .mockResolvedValue({
        ...baseBooking,
        state: 'ASSIGNED',
        details: {
          ...baseBooking.details,
          visits: [{ ...baseBooking.details.visits[0], state: 'ASSIGNED', sitterName: 'Lê Hoàng An' }]
        }
      });

    const DummyDetails = ({ booking }) => <div data-testid="live-status">{booking.details.visits[0].sitterName ?? 'Chưa phân công'}</div>;
    const { unmount } = render(
      <MemoryRouter initialEntries={['/account/bookings/booking-live']}>
        <BookingConfirmation api={api} bookingId="booking-live" Details={DummyDetails} />
      </MemoryRouter>
    );

    expect(await screen.findByTestId('live-status')).toHaveTextContent('Chưa phân công');
    expect(api.booking).toHaveBeenCalledTimes(1);

    await act(async () => { jest.advanceTimersByTime(30000); });
    expect(api.booking).toHaveBeenCalledTimes(2);
    expect(screen.queryByText('Đang tải đơn…')).toBeNull();
    expect(screen.getByTestId('live-status')).toHaveTextContent('Chưa phân công');

    // No overlapping request while call #2 is still pending.
    await act(async () => { jest.advanceTimersByTime(30000); });
    expect(api.booking).toHaveBeenCalledTimes(2);
    await act(async () => {
      document.dispatchEvent(new window.Event('visibilitychange'));
    });
    expect(api.booking).toHaveBeenCalledTimes(2);

    await act(async () => {
      resolveSlow(baseBooking);
      await Promise.resolve();
    });

    // Tab hidden stops polling.
    visibility = 'hidden';
    await act(async () => {
      document.dispatchEvent(new window.Event('visibilitychange'));
      jest.advanceTimersByTime(90000);
    });
    expect(api.booking).toHaveBeenCalledTimes(2);

    // Returning to visible tab refreshes immediately and updates silently.
    visibility = 'visible';
    await act(async () => {
      document.dispatchEvent(new window.Event('visibilitychange'));
      await Promise.resolve();
    });
    expect(api.booking).toHaveBeenCalledTimes(3);
    expect(screen.getByTestId('live-status')).toHaveTextContent('Lê Hoàng An');
    expect(screen.queryByText('Đang tải đơn…')).toBeNull();

    // Unmount cleans up timers and visibility listener.
    unmount();
    await act(async () => {
      jest.advanceTimersByTime(60000);
      document.dispatchEvent(new window.Event('visibilitychange'));
    });
    expect(api.booking).toHaveBeenCalledTimes(3);
  } finally {
    if (originalVisibility) Object.defineProperty(document, 'visibilityState', originalVisibility);
    else delete document.visibilityState;
    jest.useRealTimers();
  }
});

test('UC-27 silent refresh keeps existing data on screen, never shows loading screen, and preserves open dialogs and user input', async () => {
  jest.useFakeTimers({ doNotFake: ['setTimeout', 'clearTimeout', 'nextTick', 'queueMicrotask'] });
  const originalVisibility = Object.getOwnPropertyDescriptor(document, 'visibilityState');
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
  try {
    const api = apiFixture();
    let resolveNext = null;
    const initial = {
      id: 'booking-dialog',
      state: 'DISPATCH_PENDING',
      paymentMode: 'PREPAY',
      paymentState: 'PAID',
      totalVnd: 90000,
      visits: [],
      careShifts: [],
      details: {
        consentAt: '2026-12-01T05:00:00.000Z',
        terms: [{ serviceName: 'Dắt chó đi dạo', petNames: ['Bơ'], serviceAddress: '28 Thái Hà', careRequirements: [] }],
        visits: [{ id: 'v1', startAt: '2026-12-10T03:00:00.000Z', endAt: '2026-12-10T03:30:00.000Z', state: 'SCHEDULED', sitterName: null }],
        price: { visitCount: 1, visitPricesVnd: [90000], discountVnd: 0, totalVnd: 90000 },
        refunds: []
      }
    };
    api.booking
      .mockResolvedValueOnce(initial)
      .mockImplementationOnce(() => new Promise(resolve => { resolveNext = resolve; }))
      .mockRejectedValueOnce(new Error('network blip'));

    function StatefulDetails({ booking }) {
      const [open, setOpen] = useState(false);
      const [note, setNote] = useState('');
      return <div>
        <span data-testid="sitter-cell">{booking.details.visits[0].sitterName ?? 'Chưa phân công'}</span>
        <button type="button" onClick={() => setOpen(true)}>Mở hộp thoại</button>
        {open && <div role="dialog" aria-label="Hộp thoại đang mở">
          <input aria-label="Ghi chú thử" value={note} onChange={event => setNote(event.target.value)} />
        </div>}
      </div>;
    }

    render(
      <MemoryRouter initialEntries={['/account/bookings/booking-dialog']}>
        <BookingConfirmation api={api} bookingId="booking-dialog" Details={StatefulDetails} />
      </MemoryRouter>
    );

    expect(await screen.findByTestId('sitter-cell')).toHaveTextContent('Chưa phân công');
    fireEvent.click(screen.getByRole('button', { name: 'Mở hộp thoại' }));
    const input = screen.getByLabelText('Ghi chú thử');
    fireEvent.change(input, { target: { value: 'Đang nhập dở' } });

    await act(async () => { jest.advanceTimersByTime(30000); });
    expect(screen.queryByText('Đang tải đơn…')).toBeNull();
    expect(screen.getByRole('dialog', { name: 'Hộp thoại đang mở' })).toBeVisible();
    expect(screen.getByLabelText('Ghi chú thử')).toHaveValue('Đang nhập dở');

    await act(async () => {
      resolveNext({
        ...initial,
        state: 'ASSIGNED',
        details: {
          ...initial.details,
          visits: [{ ...initial.details.visits[0], state: 'ASSIGNED', sitterName: 'Lê Hoàng An' }]
        }
      });
      await Promise.resolve();
    });
    expect(screen.getByTestId('sitter-cell')).toHaveTextContent('Lê Hoàng An');
    expect(screen.getByRole('dialog', { name: 'Hộp thoại đang mở' })).toBeVisible();
    expect(screen.getByLabelText('Ghi chú thử')).toHaveValue('Đang nhập dở');

    // Transient silent refresh failure keeps current data visible.
    await act(async () => {
      jest.advanceTimersByTime(30000);
      await Promise.resolve();
    });
    expect(screen.getByTestId('sitter-cell')).toHaveTextContent('Lê Hoàng An');
    expect(screen.queryByText('Chưa tải được đơn.')).toBeNull();
  } finally {
    if (originalVisibility) Object.defineProperty(document, 'visibilityState', originalVisibility);
    else delete document.visibilityState;
    jest.useRealTimers();
  }
});

test.each(['CANCELLED', 'PAYMENT_EXPIRED', 'CLOSED', 'COMPLETED'])(
  'UC-27 Booking Details does not auto-refresh terminal booking state %s',
  async terminalState => {
    jest.useFakeTimers({ doNotFake: ['setTimeout', 'clearTimeout', 'nextTick', 'queueMicrotask'] });
    const originalVisibility = Object.getOwnPropertyDescriptor(document, 'visibilityState');
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
    try {
      const api = apiFixture();
      api.booking.mockResolvedValue({
        id: `booking-${terminalState}`,
        state: terminalState,
        paymentMode: 'PREPAY',
        paymentState: terminalState === 'PAYMENT_EXPIRED' ? 'UNPAID' : 'PAID',
        totalVnd: 90000,
        visits: [],
        careShifts: [],
        details: {
          consentAt: '2026-12-01T05:00:00.000Z',
          terms: [{ serviceName: 'Dắt chó đi dạo', petNames: ['Bơ'], careRequirements: [] }],
          visits: [],
          price: { visitCount: 1, visitPricesVnd: [90000], discountVnd: 0, totalVnd: 90000 },
          refunds: []
        }
      });
      const DummyDetails = () => <div data-testid="terminal-details">{terminalState}</div>;
      render(
        <MemoryRouter initialEntries={[`/account/bookings/booking-${terminalState}`]}>
          <BookingConfirmation api={api} bookingId={`booking-${terminalState}`} Details={DummyDetails} />
        </MemoryRouter>
      );

      expect(await screen.findByTestId('terminal-details')).toHaveTextContent(terminalState);
      expect(api.booking).toHaveBeenCalledTimes(1);

      await act(async () => {
        jest.advanceTimersByTime(90000);
        document.dispatchEvent(new window.Event('visibilitychange'));
      });
      expect(api.booking).toHaveBeenCalledTimes(1);
    } finally {
      if (originalVisibility) Object.defineProperty(document, 'visibilityState', originalVisibility);
      else delete document.visibilityState;
      jest.useRealTimers();
    }
  }
);

test('does not show or mark paid toast when first opening a CANCELLED PAID booking, while keeping it for active paid bookings', async () => {
  window.sessionStorage.clear();
  const api = apiFixture();
  api.booking.mockResolvedValueOnce({
    id: 'booking-cancelled-toast',
    state: 'CANCELLED',
    paymentMode: 'PREPAY',
    paymentState: 'PAID',
    totalVnd: 167580,
    visits: []
  });
  const { unmount } = render(
    <MemoryRouter initialEntries={['/account/bookings/booking-cancelled-toast']}>
      <BookingConfirmation api={api} bookingId="booking-cancelled-toast" />
    </MemoryRouter>
  );
  await screen.findByText('Đã hủy');
  await act(async () => {});
  expect(screen.queryByText('Đã nhận thanh toán. Cảm ơn bạn!')).toBeNull();
  expect(window.sessionStorage.getItem('pwc:booking-paid-toast:booking-cancelled-toast')).toBeNull();
  unmount();

  api.booking.mockResolvedValueOnce({
    id: 'booking-active-toast',
    state: 'DISPATCH_PENDING',
    paymentMode: 'PREPAY',
    paymentState: 'PAID',
    totalVnd: 167580,
    visits: []
  });
  render(
    <MemoryRouter initialEntries={['/account/bookings/booking-active-toast']}>
      <BookingConfirmation api={api} bookingId="booking-active-toast" />
    </MemoryRouter>
  );
  expect(await screen.findByText('Đã nhận thanh toán. Cảm ơn bạn!')).toBeVisible();
  expect(window.sessionStorage.getItem('pwc:booking-paid-toast:booking-active-toast')).toBe('1');
});

test('IT-N02 BookingCheckout renders full-page MSG15 without booking chrome or retry when signed-in customer receives 404', async () => {
  const api = apiFixture();
  api.booking.mockRejectedValueOnce(new ApiError('RESOURCE_NOT_FOUND', 404));
  render(
    <MemoryRouter initialEntries={['/account/bookings/foreign-booking']}>
      <SessionProvider adapter={{
        getCsrfToken: () => 'csrf',
        resolve: async () => ({ status: 'authenticated', user: { id: 'cust-1', roles: ['CUSTOMER'] } })
      }}>
        <BookingConfirmation api={api} bookingId="foreign-booking" />
      </SessionProvider>
    </MemoryRouter>
  );

  expect(await screen.findByText('Bạn không có quyền mở trang này.')).toBeVisible();
  const backLink = screen.getByRole('link', { name: 'Quay lại danh sách đơn chăm sóc' });
  expect(backLink).toHaveAttribute('href', '/account/bookings');
  expect(backLink).toHaveClass('pwc-button', 'pwc-button--secondary');
  expect(screen.queryByRole('heading', { name: 'Thanh toán lịch đặt' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Tải lại đơn' })).not.toBeInTheDocument();
  expect(screen.queryByText(/Mã tra cứu/)).not.toBeInTheDocument();
});

test('BookingPaymentSummary displays unified #XXXXXXXX booking code with full id in title', async () => {
  const api = apiFixture();
  const bookingId = '6b047c55e0b45d5aa4513c88';
  api.booking.mockResolvedValue({
    id: bookingId,
    state: 'AWAITING_PAYMENT',
    paymentMode: 'PREPAY',
    paymentState: 'UNPAID',
    paymentDeadlineAt: '2099-01-01T00:00:00Z',
    totalVnd: 150000,
    visits: [],
    details: { terms: [], visits: [], price: { visitCount: 1, totalVnd: 150000 }, refunds: [] }
  });
  render(
    <MemoryRouter initialEntries={[`/account/bookings/${bookingId}?view=payment`]}>
      <BookingConfirmation api={api} bookingId={bookingId} />
    </MemoryRouter>
  );
  const code = await screen.findByText('#A4513C88');
  expect(code).toHaveAttribute('title', bookingId);
});
