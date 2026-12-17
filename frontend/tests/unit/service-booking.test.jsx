import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { BookingFlow } from '../../src/pages/public/ServiceBookingPage.jsx';

const service = { id: 'service', name: 'Chăm sóc tại nhà', code: 'home-care', species: ['DOG'], price: { unitLabel: 'tiếng' }, details: { locations: ['HOME'], durationMinutes: 60 } };
const quote = {
  quoteId: 'quote', totalVnd: 120000, baseVnd: 120000, surchargeVnd: 0, discountVnd: 0, orderFeeVnd: 0,
  expiresAt: '2099-01-01T00:00:00Z', paymentMode: 'POSTPAY', items: [{ servicePolicy: { title: 'Điều kiện chăm sóc', body: 'Phạm vi đã công bố' } }]
};

function fixture() {
  return {
    pets: jest.fn(async () => ({ data: [{ id: 'pet', name: 'Milo', species: 'DOG', weightKg: 4 }] })),
    addresses: jest.fn(async () => ({ data: [{ id: 'address', label: 'Nhà đã xác nhận' }] })),
    checkoutOptions: jest.fn(async () => ({ data: { recommendationAllowed: false, sitters: [] } })),
    quote: jest.fn(async () => quote),
    availability: jest.fn(async () => ({ sitters: [{ id: 'sitter', displayName: 'Sitter từng chăm', eligible: true, unavailableReason: null }], complete: true, nextPage: null })),
    confirm: jest.fn(async () => ({ id: 'booking' }))
  };
}

beforeEach(() => {
  window.HTMLDialogElement.prototype.showModal = jest.fn(function () { this.setAttribute('open', ''); });
  window.HTMLDialogElement.prototype.close = jest.fn(function () { this.removeAttribute('open'); });
});

test.each([15, 60])('UC25 uses compact calendar labels only for short visits (%i minutes)', async durationMinutes => {
  const api = fixture();
  const entry = { ...service, price: { unitLabel: 'lần' }, details: { ...service.details, durationMinutes } };
  const { container } = render(<MemoryRouter><BookingFlow service={entry} api={api} onBooked={jest.fn()} singlePetLayout fixedVisitDuration /></MemoryRouter>);
  await screen.findByText('Thú cưng và lịch chăm sóc');
  const flow = container.querySelector('.booking-flow--single-pet');
  expect(flow).not.toBeNull();
  if (durationMinutes === 15) expect(flow).toHaveAttribute('data-short-visits', 'true');
  else expect(flow).not.toHaveAttribute('data-short-visits');
});

test('UC25 selected-service layout can remove and undo visits directly without changing the final payload', async () => {
  const api = fixture();
  api.availability.mockResolvedValue({ sitters: [], complete: true });
  const entry = { ...service, name: 'Cắt móng', price: { unitLabel: 'lượt' }, details: { ...service.details, durationMinutes: 15 } };
  const { container } = render(<MemoryRouter><BookingFlow service={entry} api={api} onBooked={jest.fn()} singlePetLayout fixedVisitDuration /></MemoryRouter>);
  await waitFor(() => expect(container.querySelector('.booking-pet-fields')).not.toBeNull());
  const petFields = within(container.querySelector('.booking-pet-fields'));
  fireEvent.click(petFields.getByRole('button', { name: /Thú cưng.*Chọn thú cưng/ }));
  fireEvent.click(petFields.getByRole('option', { name: /Milo/ }));
  const visitFields = within(container.querySelector('.booking-visit-fields'));
  fireEvent.change(visitFields.getByLabelText('Địa chỉ đã xác nhận'), { target: { value: 'address' } });
  const count = visitFields.getByLabelText('Số buổi');
  const calendar = () => within(container.querySelector('.uc25-booking-calendar'));
  const summary = () => within(container.querySelector('.uc25-calendar-summary'));
  const quoteAction = () => within(container.querySelector('.booking-actions--draft')).getByRole('button', { name: 'Xem báo giá' });
  const addVisit = (date, time) => {
    const details = container.querySelector('.pwc-booking-daytime__direct');
    if (!details.open) fireEvent.click(details.querySelector('summary'));
    const direct = within(details);
    fireEvent.change(direct.getByPlaceholderText('dd/mm/yyyy'), { target: { value: date } });
    fireEvent.change(direct.getByLabelText('Giờ bắt đầu'), { target: { value: time } });
    fireEvent.click(direct.getByRole('button', { name: 'Thêm buổi' }));
  };
  // The weekly grid contains hundreds of slot buttons; query only a matching
  // event's remove control instead of computing accessible names for the grid.
  const remove = (label) => fireEvent.click(calendar().getByLabelText(label, { selector: 'button.uc25-calendar-event__remove' }));
  const undo = () => fireEvent.click(summary().getByRole('button', { name: 'Hoàn tác' }));
  addVisit('04/11/2098', '10:00');
  addVisit('03/11/2098', '09:00');
  expect(count).toHaveValue(2);
  expect(container.querySelector('.booking-schedule-footer')).not.toBeInTheDocument();
  remove(/Xóa buổi 1.*10:00–10:15/);
  expect(count).toHaveValue(1);
  expect(summary().getByText('Đã chọn 1 buổi chăm sóc')).toBeVisible();
  expect(calendar().queryByTitle('10:00–10:15 · Buổi 1')).not.toBeInTheDocument();
  undo();
  expect(count).toHaveValue(2);
  remove(/Xóa buổi 2.*09:00–09:15/);
  expect(count).toHaveValue(1);
  remove(/Xóa buổi 1.*10:00–10:15/);
  expect(summary().getByText('Đã chọn 0 buổi chăm sóc')).toBeVisible();
  fireEvent.click(quoteAction());
  expect(calendar().getByText(/Buổi 1\. Chọn ngày và giờ bắt đầu/)).toBeVisible();
  expect(screen.queryByText('Sắp xếp người chăm sóc')).not.toBeInTheDocument();
  undo();
  expect(summary().getByText('Đã chọn 1 buổi chăm sóc')).toBeVisible();
  addVisit('03/11/2098', '09:00');
  const next = quoteAction();
  await waitFor(() => expect(next).toBeEnabled());
  fireEvent.click(next);
  await screen.findByText('Sắp xếp người chăm sóc');
  const verifySchedule = () => {
    const summary = within(screen.getByRole('region', { name: 'Lịch đã chọn' }));
    const visits = summary.getAllByRole('listitem');
    expect(visits).toHaveLength(2);
    expect(visits[0]).toHaveTextContent('03/11/2098');
    expect(visits[0]).toHaveTextContent('09:00 – 09:15');
    expect(visits[1]).toHaveTextContent('04/11/2098');
    expect(visits[1]).toHaveTextContent('10:00 – 10:15');
    return visits;
  };
  verifySchedule();
  fireEvent.click(screen.getByRole('button', { name: 'Xem lại đơn' }));
  verifySchedule().forEach(visit => expect(visit).toHaveTextContent('Tại nhà · Nhà đã xác nhận'));
  fireEvent.click(screen.getByRole('checkbox', { name: /Chính sách trách nhiệm/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Xác nhận đặt lịch' }));
  await waitFor(() => expect(api.confirm).toHaveBeenCalledTimes(1));
  expect(api.confirm.mock.calls[0][0].visits.map(visit => visit.startAt)).toEqual(['2098-11-03T02:00:00.000Z', '2098-11-04T03:00:00.000Z']);
});

test.each([false, true])('UC25 focuses the failing field and the correct missing visit on quote submit (mobile=%s)', async mobile => {
  const api = fixture();
  const { container } = render(<MemoryRouter><BookingFlow service={service} api={api} onBooked={jest.fn()} singlePetLayout fixedVisitDuration mobile={mobile} /></MemoryRouter>);
  const pet = await screen.findByRole('button', { name: /Thú cưng.*Chọn thú cưng/ });
  const quoteButton = screen.getByRole('button', { name: 'Xem báo giá' });
  const count = container.querySelector('[data-uc25-error="count"]');
  const address = container.querySelector('[data-uc25-error="address"]');
  fireEvent.click(quoteButton);
  expect(pet).toHaveFocus();
  fireEvent.click(pet);
  fireEvent.click(screen.getByRole('option', { name: /Milo/ }));
  fireEvent.click(quoteButton);
  expect(address).toHaveFocus();
  fireEvent.change(address, { target: { value: 'address' } });
  fireEvent.change(count, { target: { value: '2' } });
  fireEvent.click(screen.getByText('Nhập ngày giờ trực tiếp'));
  fireEvent.change(screen.getByPlaceholderText('dd/mm/yyyy'), { target: { value: '03/11/2098' } });
  fireEvent.change(screen.getByLabelText('Giờ bắt đầu'), { target: { value: '09:00' } });
  fireEvent.click(screen.getByRole('button', { name: 'Thêm buổi' }));
  fireEvent.click(quoteButton);
  expect(screen.getByLabelText('Buổi cần chỉnh')).toHaveValue('1');
  expect(screen.getByText('Buổi 2. Chọn ngày và giờ bắt đầu.')).toHaveFocus();
  fireEvent.change(count, { target: { value: '61' } });
  fireEvent.click(quoteButton);
  expect(count).toHaveFocus();
  expect(count).toHaveAttribute('aria-invalid', 'true');
  expect(api.quote).not.toHaveBeenCalled();
  fireEvent.change(count, { target: { value: '0' } });
  fireEvent.invalid(count);
  expect(count).toHaveFocus();
  expect(screen.getByText('Vui lòng nhập số buổi hợp lệ.')).toBeVisible();
});

test('UC25 quote submit focuses the location of another visit and then pickup errors', async () => {
  const api = fixture();
  const entry = { ...service, details: { ...service.details, locations: ['HOME', 'FACILITY'] } };
  api.checkoutOptions.mockResolvedValue({ data: { facilityAddress: 'PWC cơ sở', sitters: [] } });
  api.pickupQuote = jest.fn();
  const { container } = render(<MemoryRouter><BookingFlow service={entry} api={api} onBooked={jest.fn()} singlePetLayout fixedVisitDuration /></MemoryRouter>);
  fireEvent.click(await screen.findByRole('button', { name: /Thú cưng.*Chọn thú cưng/ }));
  fireEvent.click(screen.getByRole('option', { name: /Milo/ }));
  fireEvent.change(container.querySelector('[data-uc25-error="count"]'), { target: { value: '2' } });
  fireEvent.change(container.querySelector('[data-uc25-error="location"]'), { target: { value: 'FACILITY' } });
  fireEvent.click(screen.getByRole('button', { name: 'Xem báo giá' }));
  expect(screen.getByLabelText('Buổi cần chỉnh')).toHaveValue('1');
  expect(container.querySelector('[data-uc25-error="location"]')).toHaveFocus();
  fireEvent.change(container.querySelector('[data-uc25-error="location"]'), { target: { value: 'FACILITY' } });
  fireEvent.change(screen.getByLabelText('Buổi cần chỉnh'), { target: { value: '0' } });
  fireEvent.click(screen.getByRole('checkbox', { name: /Đón và trả tận nhà/ }));
  fireEvent.change(screen.getByLabelText('Buổi cần chỉnh'), { target: { value: '1' } });
  fireEvent.click(screen.getByRole('button', { name: 'Xem báo giá' }));
  expect(screen.getByLabelText('Buổi cần chỉnh')).toHaveValue('0');
  expect(screen.getByLabelText('Địa chỉ đón')).toHaveFocus();
  expect(api.quote).not.toHaveBeenCalled();
});

test('shared calendar keeps the original controls and has no UC25 delete buttons', async () => {
  const api = fixture();
  render(<MemoryRouter><BookingFlow service={service} api={api} onBooked={jest.fn()} /></MemoryRouter>);
  await screen.findByText('Thú cưng và lịch chăm sóc');
  fireEvent.change(screen.getByLabelText('Số buổi'), { target: { value: '2' } });
  expect(screen.getByRole('button', { name: 'Bỏ buổi này' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Chỉnh buổi tiếp theo' })).toBeVisible();
  expect(screen.queryByRole('button', { name: /^Xóa buổi/ })).not.toBeInTheDocument();
});

test('UC25 undo restores the correct facility pickup and does not attach it to the home visit', async () => {
  const api = fixture();
  const entry = { ...service, price: { unitLabel: 'lượt' }, details: { locations: ['HOME', 'FACILITY'], durationMinutes: 15 } };
  api.checkoutOptions.mockResolvedValue({ data: { facilityAddress: 'PWC cơ sở', sitters: [] } });
  api.addresses.mockResolvedValue({ data: [{ id: 'address', label: 'Nhà đã xác nhận', served: true, pointConfirmedAt: '2026-11-01T00:00:00Z' }] });
  api.pickupQuote = jest.fn().mockResolvedValue({ allowed: true, policyVersion: 5, distanceKm: 3.5, feeVnd: 25000 });
  api.availability.mockResolvedValue({ sitters: [], complete: true });
  render(<MemoryRouter><BookingFlow service={entry} api={api} onBooked={jest.fn()} singlePetLayout fixedVisitDuration /></MemoryRouter>);
  fireEvent.click(await screen.findByRole('button', { name: /Thú cưng.*Chọn thú cưng/ }));
  fireEvent.click(screen.getByRole('option', { name: /Milo/ }));
  fireEvent.change(screen.getByLabelText('Số buổi'), { target: { value: '2' } });
  fireEvent.change(screen.getByLabelText('Địa điểm buổi 1'), { target: { value: 'FACILITY' } });
  fireEvent.click(screen.getByRole('checkbox', { name: /Đón và trả tận nhà/ }));
  fireEvent.change(screen.getByLabelText('Địa chỉ đón'), { target: { value: 'address' } });
  await waitFor(() => expect(screen.getByText('3,5 km')).toBeVisible());
  fireEvent.change(screen.getByPlaceholderText('dd/mm/yyyy'), { target: { value: '03/11/2098' } });
  fireEvent.change(screen.getByLabelText('Giờ bắt đầu'), { target: { value: '09:00' } });
  fireEvent.click(screen.getByRole('button', { name: 'Thêm buổi' }));
  fireEvent.change(screen.getByLabelText('Buổi cần chỉnh'), { target: { value: '1' } });
  fireEvent.change(screen.getByLabelText('Địa điểm buổi 2'), { target: { value: 'HOME' } });
  fireEvent.change(screen.getByLabelText('Địa chỉ đã xác nhận'), { target: { value: 'address' } });
  fireEvent.change(screen.getByPlaceholderText('dd/mm/yyyy'), { target: { value: '04/11/2098' } });
  fireEvent.change(screen.getByLabelText('Giờ bắt đầu'), { target: { value: '10:00' } });
  fireEvent.click(screen.getByRole('button', { name: 'Thêm buổi' }));
  fireEvent.click(screen.getByRole('button', { name: /Xóa buổi 1.*09:00–09:15/ }));
  expect(screen.getByLabelText('Số buổi')).toHaveValue(1);
  expect(screen.queryByRole('checkbox', { name: /Đón và trả tận nhà/ })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Hoàn tác' }));
  expect(screen.getByLabelText('Số buổi')).toHaveValue(2);
  fireEvent.click(screen.getByRole('button', { name: 'Xem báo giá' }));
  await screen.findByText('Sắp xếp người chăm sóc');
  fireEvent.click(screen.getByRole('button', { name: 'Xem lại đơn' }));
  expect(screen.getByText(/Đón và trả tận nhà: Nhà đã xác nhận/)).toBeVisible();
  fireEvent.click(screen.getByRole('checkbox', { name: /Chính sách trách nhiệm/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Xác nhận đặt lịch' }));
  await waitFor(() => expect(api.confirm).toHaveBeenCalledTimes(1));
  const sent = api.confirm.mock.calls[0][0].visits;
  expect(sent[0]).toMatchObject({ location: 'FACILITY', startAt: '2098-11-03T02:00:00.000Z', pickup: { addressId: 'address', policyVersion: 5, expectedFeeVnd: 25000 } });
  expect(sent[1]).toMatchObject({ location: 'HOME', startAt: '2098-11-04T03:00:00.000Z', addressId: 'address' });
  expect(sent[1].pickup).toBeUndefined();
});

test('UC25 preloads UC40 care notes and persists amended instructions with the chosen visit', async () => {
  const api = fixture();
  api.pets.mockResolvedValue({ data: [{ id: 'pet', name: 'Milo', species: 'DOG', weightKg: 4,
    careProfile: { feeding: { status: 'KNOWN', value: 'Cho ăn lúc 9 giờ' } } }] });
  render(<MemoryRouter><BookingFlow service={service} api={api} onBooked={jest.fn()} /></MemoryRouter>);
  fireEvent.click(await screen.findByLabelText('Milo · 4 kg'));
  const guidance = screen.getByLabelText(/Hướng dẫn chăm sóc \(điền sẵn từ hồ sơ bé/);
  expect(guidance).toHaveValue('Thức ăn, lượng và giờ cho ăn: Cho ăn lúc 9 giờ');
  fireEvent.change(guidance, { target: { value: 'Cho ăn đúng 9 giờ; gọi chủ nếu bỏ ăn.' } });
  fireEvent.change(screen.getByLabelText('Địa chỉ đã xác nhận'), { target: { value: 'address' } });
  fireEvent.change(screen.getByLabelText('Buổi 1 (giờ Việt Nam)'), { target: { value: '2098-11-03T09:00' } });
  fireEvent.submit(screen.getByText('Xem báo giá').closest('form'));
  await screen.findByText('Sắp xếp người chăm sóc');
  await reviewAndConfirm();
  await waitFor(() => expect(api.confirm).toHaveBeenCalledTimes(1));
  expect(api.confirm.mock.calls[0][0].visits[0].careRequirements).toBe('Cho ăn đúng 9 giờ; gọi chủ nếu bỏ ăn.');
});

test('UC25 serializes mixed facility pickup and home visits with their own dates, locations and pickup fee', async () => {
  const api = fixture();
  const mixed = { ...service, name: 'Chăm sóc tại nhà hoặc cơ sở', details: { ...service.details, locations: ['HOME', 'FACILITY'] } };
  api.addresses.mockResolvedValue({ data: [{ id: 'address', label: 'Nhà đã xác nhận', served: true,
    pointConfirmedAt: '2026-11-01T00:00:00Z' }] });
  api.checkoutOptions.mockResolvedValue({ data: { facilityAddress: 'PWC cơ sở', sitters: [] } });
  api.pickupQuote = jest.fn().mockResolvedValue({ allowed: true, policyVersion: 5, distanceKm: 3.5, feeVnd: 25000 });
  render(<MemoryRouter><BookingFlow service={mixed} api={api} onBooked={jest.fn()} /></MemoryRouter>);
  fireEvent.click(await screen.findByLabelText('Milo · 4 kg'));
  fireEvent.change(screen.getByLabelText('Số buổi'), { target: { value: '2' } });
  expect(screen.getByLabelText('Địa điểm buổi 1')).toHaveValue('');
  fireEvent.change(screen.getByLabelText('Địa điểm buổi 1'), { target: { value: 'FACILITY' } });
  fireEvent.click(screen.getByRole('checkbox', { name: /Đón và trả tận nhà/ }));
  fireEvent.change(screen.getByLabelText('Địa chỉ đón'), { target: { value: 'address' } });
  await waitFor(() => expect(screen.getByText('3,5 km')).toBeVisible());
  fireEvent.change(screen.getByLabelText('Buổi 1 (giờ Việt Nam)'), { target: { value: '2098-11-03T09:00' } });
  fireEvent.click(screen.getByRole('button', { name: 'Chỉnh buổi tiếp theo' }));
  fireEvent.change(screen.getByLabelText('Địa điểm buổi 2'), { target: { value: 'HOME' } });
  fireEvent.change(screen.getByLabelText('Địa chỉ đã xác nhận'), { target: { value: 'address' } });
  fireEvent.change(screen.getByLabelText('Buổi 2 (giờ Việt Nam)'), { target: { value: '2098-11-04T09:00' } });
  fireEvent.submit(screen.getByText('Xem báo giá').closest('form'));
  await screen.findByText('Sắp xếp người chăm sóc');
  fireEvent.click(screen.getByText('Xem lại đơn'));
  expect(screen.getByText('Phí đón và trả tận nhà (theo khoảng cách)')).toBeVisible();
  expect(screen.getByText('Tổng thanh toán').parentElement).toHaveTextContent('145.000');
  expect(screen.getByText(/^Báo giá đến/)).not.toHaveTextContent(/₫/);
  fireEvent.click(screen.getByRole('checkbox', { name: /Chính sách trách nhiệm/ }));
  fireEvent.submit(screen.getByRole('button', { name: 'Xác nhận đặt lịch' }).closest('form'));
  await waitFor(() => expect(api.confirm).toHaveBeenCalledTimes(1));
  const sent = api.confirm.mock.calls[0][0].visits;
  expect(sent.map(({ startAt, location }) => ({ startAt, location }))).toEqual([
    { startAt: '2098-11-03T02:00:00.000Z', location: 'FACILITY' },
    { startAt: '2098-11-04T02:00:00.000Z', location: 'HOME' }
  ]);
  expect(sent[0].pickup).toEqual({ addressId: 'address', policyVersion: 5, expectedFeeVnd: 25000 });
  expect(sent[1].addressId).toBe('address');
  expect(sent[1].pickup).toBeUndefined();
});

test.each([
  ['first', 2, 0],
  ['middle', 3, 1]
])('UC25 ignores a deferred pickup quote after removing the %s visit', async (_position, count, removedIndex) => {
  const api = fixture();
  const facility = { ...service, details: { ...service.details, category: 'Chăm sóc', locations: ['FACILITY'] } };
  api.checkoutOptions.mockResolvedValue({ data: { facilityAddress: 'PWC cơ sở', sitters: [] } });
  api.addresses.mockResolvedValue({ data: [{
    id: 'address', label: 'Địa chỉ A', served: true, pointConfirmedAt: '2026-11-01T00:00:00Z'
  }] });
  let resolveQuote;
  api.pickupQuote = jest.fn(() => new Promise(resolve => { resolveQuote = resolve; }));
  render(<MemoryRouter><BookingFlow service={facility} api={api} onBooked={jest.fn()} /></MemoryRouter>);
  fireEvent.click(await screen.findByLabelText('Milo · 4 kg'));
  fireEvent.change(screen.getByLabelText('Số buổi'), { target: { value: String(count) } });
  for (let index = 0; index < count; index++) {
    fireEvent.change(screen.getByLabelText('Buổi cần chỉnh'), { target: { value: String(index) } });
    fireEvent.change(screen.getByLabelText(`Buổi ${index + 1} (giờ Việt Nam)`), {
      target: { value: `2098-11-0${index + 3}T09:00` }
    });
  }
  fireEvent.change(screen.getByLabelText('Buổi cần chỉnh'), { target: { value: String(removedIndex) } });
  fireEvent.click(screen.getByRole('checkbox', { name: /Đón và trả tận nhà/ }));
  fireEvent.change(screen.getByLabelText('Địa chỉ đón'), { target: { value: 'address' } });
  expect(api.pickupQuote).toHaveBeenCalledTimes(1);

  fireEvent.click(screen.getByRole('button', { name: 'Bỏ buổi này' }));
  expect(api.pickupQuote.mock.calls[0][1].signal.aborted).toBe(true);
  // Simulate a transport that still fulfills even after its AbortSignal was aborted.
  await act(async () => {
    resolveQuote({ allowed: true, policyVersion: 5, distanceKm: 3.5, feeVnd: 25000 });
  });
  expect(screen.getByRole('checkbox', { name: /Đón và trả tận nhà/ })).not.toBeChecked();
  expect(screen.queryByText('3,5 km')).not.toBeInTheDocument();
  fireEvent.submit(screen.getByText('Xem báo giá').closest('form'));
  await screen.findByText('Sắp xếp người chăm sóc');
  fireEvent.click(screen.getByText('Xem lại đơn'));
  expect(screen.getByText('Tổng thanh toán').parentElement).toHaveTextContent('120.000');
  fireEvent.click(screen.getByRole('checkbox', { name: /Chính sách trách nhiệm/ }));
  fireEvent.submit(screen.getByRole('button', { name: 'Xác nhận đặt lịch' }).closest('form'));
  await waitFor(() => expect(api.confirm).toHaveBeenCalledTimes(1));
  const visits = api.confirm.mock.calls[0][0].visits;
  expect(visits).toHaveLength(count - 1);
  expect(visits.every(visit => visit.location === 'FACILITY' && !Object.hasOwn(visit, 'pickup'))).toBe(true);
  expect(visits.map(visit => visit.startAt)).toEqual(Array.from({ length: count }, (_, index) =>
    `2098-11-0${index + 3}T02:00:00.000Z`).filter((_, index) => index !== removedIndex));
});

async function chooseSchedule(api, onBooked = jest.fn(), selectedService = service) {
  render(<MemoryRouter><BookingFlow service={selectedService} api={api} onBooked={onBooked} /></MemoryRouter>);
  fireEvent.click(await screen.findByLabelText('Milo · 4 kg'));
  fireEvent.change(screen.getByLabelText('Địa chỉ đã xác nhận'), { target: { value: 'address' } });
  fireEvent.change(screen.getByLabelText('Buổi 1 (giờ Việt Nam)'), { target: { value: '2098-11-03T09:00' } });
  fireEvent.submit(screen.getByText('Xem báo giá').closest('form'));
  await screen.findByText('Sắp xếp người chăm sóc');
}

async function reviewAndConfirm() {
  fireEvent.click(screen.getByText('Xem lại đơn'));
  fireEvent.click(screen.getByRole('checkbox', { name: /Chính sách trách nhiệm/ }));
  fireEvent.submit(screen.getByText('Xác nhận đặt lịch', { selector: 'button' }).closest('form'));
}

test.each([
  ['same day', '2098-11-03T20:30', '2098-11-03T20:00'],
  ['different days', '2098-11-05T09:00', '2098-11-03T09:00']
])('numbers visits chronologically before review and checks availability in that order: %s', async (_label, later, earlier) => {
  const api = fixture();
  api.availability.mockResolvedValue({ sitters: [], complete: true });
  const nailService = { ...service, name: 'Cắt móng', price: { unitLabel: 'lượt' }, details: { ...service.details, durationMinutes: 30 } };
  render(<MemoryRouter><BookingFlow service={nailService} api={api} onBooked={jest.fn()} /></MemoryRouter>);
  fireEvent.click(await screen.findByLabelText('Milo · 4 kg'));
  fireEvent.change(screen.getByLabelText('Địa chỉ đã xác nhận'), { target: { value: 'address' } });
  fireEvent.change(screen.getByLabelText('Số buổi'), { target: { value: '2' } });
  fireEvent.change(screen.getByLabelText('Buổi 1 (giờ Việt Nam)'), { target: { value: later } });
  fireEvent.click(screen.getByRole('button', { name: 'Chỉnh buổi tiếp theo' }));
  fireEvent.change(screen.getByLabelText('Buổi 2 (giờ Việt Nam)'), { target: { value: earlier } });
  fireEvent.submit(screen.getByText('Xem báo giá').closest('form'));
  await screen.findByText('Sắp xếp người chăm sóc');
  await waitFor(() => expect(api.availability).toHaveBeenCalledTimes(2));
  const expected = [earlier, later].map(value => new Date(value + '+07:00').toISOString());
  expect(api.availability.mock.calls.map(([body]) => body.visit.startAt)).toEqual(expected);
  fireEvent.click(screen.getByText('Xem lại đơn'));
  const labels = screen.getAllByText(/^Buổi \d+:/).map(row => row.textContent);
  const localLabel = value => `${value.slice(8, 10)}/${value.slice(5, 7)}/${value.slice(0, 4)} ${value.slice(11, 16)}`;
  expect(labels).toEqual([
    expect.stringContaining(`Buổi 1: ${localLabel(earlier)}`),
    expect.stringContaining(`Buổi 2: ${localLabel(later)}`)
  ]);
  fireEvent.click(screen.getByRole('checkbox', { name: /Chính sách trách nhiệm/ }));
  fireEvent.submit(screen.getByText('Xác nhận đặt lịch', { selector: 'button' }).closest('form'));
  await waitFor(() => expect(api.confirm).toHaveBeenCalledTimes(1));
  expect(api.confirm.mock.calls[0][0].visits.map(row => row.startAt)).toEqual(expected);
});

test('pending setup stays recoverable instead of rendering incomplete customer data', async () => {
  const api = fixture(); api.addresses.mockResolvedValue({ pending: true, data: null });
  render(<MemoryRouter><BookingFlow service={service} api={api} onBooked={jest.fn()} /></MemoryRouter>);
  expect(await screen.findByRole('alert')).toHaveTextContent('Chưa tải được thông tin đặt lịch.');
  expect(screen.queryByText('Xem báo giá')).not.toBeInTheDocument();
});

test.each(['DAY_OFF', 'WORK_AREA_MISMATCH'])('a reversed schedule keeps %s consent on the correct chronological visit', async reason => {
  const api = fixture();
  api.availability.mockImplementation(async ({ visit }) => ({ sitters: [{ id: 'sitter', displayName: 'Sitter từng chăm',
    eligible: !visit.startAt.startsWith('2098-11-05'), unavailableReason: reason }], complete: true }));
  render(<MemoryRouter><BookingFlow service={service} api={api} onBooked={jest.fn()} /></MemoryRouter>);
  fireEvent.click(await screen.findByLabelText('Milo · 4 kg'));
  fireEvent.change(screen.getByLabelText('Địa chỉ đã xác nhận'), { target: { value: 'address' } });
  fireEvent.change(screen.getByLabelText('Số buổi'), { target: { value: '2' } });
  fireEvent.change(screen.getByLabelText('Buổi 1 (giờ Việt Nam)'), { target: { value: '2098-11-05T09:00' } });
  fireEvent.click(screen.getByRole('button', { name: 'Chỉnh buổi tiếp theo' }));
  fireEvent.change(screen.getByLabelText('Buổi 2 (giờ Việt Nam)'), { target: { value: '2098-11-03T09:00' } });
  fireEvent.submit(screen.getByText('Xem báo giá').closest('form'));
  fireEvent.click(await screen.findByRole('radio', { name: /Sitter từng chăm/ }));
  await reviewAndConfirm();
  const dialog = await screen.findByRole('dialog');
  expect(dialog).toHaveTextContent('không rảnh vào Buổi 2');
  expect(dialog).toHaveTextContent('Nhân viên sẽ đề xuất người chăm sóc khác cho các buổi này.');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Vẫn đặt' }));
  await waitFor(() => expect(api.confirm).toHaveBeenCalledTimes(1));
  const confirmed = api.confirm.mock.calls[0][0].visits;
  expect(confirmed[0]).toMatchObject({ startAt: '2098-11-03T02:00:00.000Z', requestedSitterId: 'sitter' });
  expect(confirmed[0]).not.toHaveProperty('acceptUnavailableSitter');
  expect(confirmed[1]).toMatchObject({ startAt: '2098-11-05T02:00:00.000Z', requestedSitterId: 'sitter', acceptUnavailableSitter: true });
});

test('sorting reversed visits does not allow overlapping care times', async () => {
  const api = fixture();
  render(<MemoryRouter><BookingFlow service={service} api={api} onBooked={jest.fn()} /></MemoryRouter>);
  fireEvent.click(await screen.findByLabelText('Milo · 4 kg'));
  fireEvent.change(screen.getByLabelText('Địa chỉ đã xác nhận'), { target: { value: 'address' } });
  fireEvent.change(screen.getByLabelText('Số buổi'), { target: { value: '2' } });
  fireEvent.change(screen.getByLabelText('Buổi 1 (giờ Việt Nam)'), { target: { value: '2098-11-03T20:30' } });
  fireEvent.click(screen.getByRole('button', { name: 'Chỉnh buổi tiếp theo' }));
  fireEvent.change(screen.getByLabelText('Buổi 2 (giờ Việt Nam)'), { target: { value: '2098-11-03T20:00' } });
  fireEvent.submit(screen.getByText('Xem báo giá').closest('form'));
  expect(screen.getByRole('alert')).toHaveTextContent('trùng giờ chăm sóc');
  expect(api.quote).not.toHaveBeenCalled();
  expect(api.confirm).not.toHaveBeenCalled();
});

test.each(['PRICING_REVIEW_REQUIRED', 'SURCHARGE_REVIEW_REQUIRED'])('MSG177 names the pet when quote returns %s', async code => {
  const api = fixture(); api.quote.mockRejectedValue({ code, status: 409 });
  render(<MemoryRouter><BookingFlow service={service} api={api} onBooked={jest.fn()} /></MemoryRouter>);
  fireEvent.click(await screen.findByLabelText('Milo · 4 kg'));
  fireEvent.change(screen.getByLabelText('Địa chỉ đã xác nhận'), { target: { value: 'address' } });
  fireEvent.change(screen.getByLabelText('Buổi 1 (giờ Việt Nam)'), { target: { value: '2098-11-03T09:00' } });
  fireEvent.submit(screen.getByText('Xem báo giá').closest('form'));
  expect(await screen.findByRole('alert')).toHaveTextContent('Chúng tôi chưa thể báo giá online cho Milo. Vui lòng liên hệ Paw World để được báo giá trước khi đặt lịch.');
  expect(screen.getByLabelText('Milo · 4 kg')).toBeChecked();
  expect(api.confirm).not.toHaveBeenCalled();
});

test('system booking creates the selected service schedule without a preferred sitter when customer has no prior sitters', async () => {
  const api = fixture(), booked = jest.fn();
  api.availability.mockResolvedValue({ sitters: [], complete: true, nextPage: null });
  await chooseSchedule(api, booked);
  await screen.findByText(/Paw World sẽ tự sắp xếp người chăm sóc phù hợp/);
  expect(screen.queryByText('Người chăm sóc mong muốn')).not.toBeInTheDocument();
  expect(screen.queryByText(/Chỉ định pet sitter/i)).not.toBeInTheDocument();
  expect(screen.queryByText('Xem gợi ý cho lịch này')).not.toBeInTheDocument();
  await reviewAndConfirm();
  await waitFor(() => expect(booked).toHaveBeenCalledWith({ id: 'booking' }));
  expect(api.quote).toHaveBeenCalledWith([{ serviceId: 'service', petIds: ['pet'], durationMinutes: 60, visitCount: 1 }]);
  expect(api.confirm.mock.calls[0][0]).toEqual({
    quoteId: 'quote', acceptServicePolicies: true,
    visits: [{ itemIndex: 0, location: 'HOME', addressId: 'address', startAt: '2098-11-03T02:00:00.000Z', bookingMode: 'SYSTEM' }]
  });
});

test('ST-BKG-21: preferred sitter picker shows only previous sitters under Người chăm sóc mong muốn and retains command on timeout', async () => {
  const api = fixture(); api.confirm.mockRejectedValueOnce({ code: 'TIMEOUT' });
  await chooseSchedule(api);
  expect(await screen.findByText('Người chăm sóc mong muốn')).toBeVisible();
  expect(screen.queryByText(/Chỉ định pet sitter/i)).not.toBeInTheDocument();
  fireEvent.click(await screen.findByRole('radio', { name: /Sitter từng chăm/ }));
  await reviewAndConfirm();
  await screen.findByText('Kiểm tra lại đơn');
  fireEvent.submit(screen.getByText('Kiểm tra lại đơn').closest('form'));
  await waitFor(() => expect(api.confirm).toHaveBeenCalledTimes(2));
  expect(api.confirm.mock.calls[0]).toEqual(api.confirm.mock.calls[1]);
  expect(api.confirm.mock.calls[0][0].visits[0]).toMatchObject({ bookingMode: 'DIRECT', requestedSitterId: 'sitter' });
});

test('ST-BKG-21 / GBR-12: unavailable preferred sitter triggers MSG162 allowing change dates or book anyway', async () => {
  const api = fixture(), booked = jest.fn();
  api.availability
    .mockResolvedValueOnce({ sitters: [{ id: 'sitter1', displayName: 'sitter_01', eligible: false, unavailableReason: 'OUTSIDE_WORKING_HOURS' }], complete: true })
    .mockResolvedValueOnce({ sitters: [{ id: 'sitter1', displayName: 'sitter_01', eligible: true, unavailableReason: null }], complete: true });
  render(<MemoryRouter><BookingFlow service={service} api={api} onBooked={booked} /></MemoryRouter>);
  fireEvent.click(await screen.findByLabelText('Milo · 4 kg'));
  fireEvent.change(screen.getByLabelText('Địa chỉ đã xác nhận'), { target: { value: 'address' } });
  fireEvent.change(screen.getByLabelText('Số buổi'), { target: { value: '2' } });
  fireEvent.change(screen.getByLabelText('Buổi 1 (giờ Việt Nam)'), { target: { value: '2098-11-03T09:00' } });
  fireEvent.click(screen.getByRole('button', { name: 'Chỉnh buổi tiếp theo' }));
  fireEvent.change(screen.getByLabelText('Buổi 2 (giờ Việt Nam)'), { target: { value: '2098-11-04T09:00' } });
  fireEvent.submit(screen.getByText('Xem báo giá').closest('form'));
  await screen.findByText('Người chăm sóc mong muốn');

  const radio = await screen.findByRole('radio', { name: /sitter_01/ });
  expect(radio).not.toBeDisabled();
  fireEvent.click(radio);
  await reviewAndConfirm();

  const dialog = await screen.findByRole('dialog');
  expect(dialog).toHaveTextContent('sitter_01 không rảnh vào Buổi 1');
  expect(api.confirm).not.toHaveBeenCalled();

  fireEvent.click(within(dialog).getByRole('button', { name: 'Vẫn đặt' }));
  await waitFor(() => expect(api.confirm).toHaveBeenCalledTimes(1));
  expect(api.confirm.mock.calls[0][0].visits).toEqual([
    expect.objectContaining({ bookingMode: 'DIRECT', requestedSitterId: 'sitter1', acceptUnavailableSitter: true }),
    expect.objectContaining({ bookingMode: 'DIRECT', requestedSitterId: 'sitter1' })
  ]);
  expect(api.confirm.mock.calls[0][0].visits[1]).not.toHaveProperty('acceptUnavailableSitter');
  expect(booked).toHaveBeenCalledWith({ id: 'booking' });
});

test('pricing review names the missing care traits without clearing the owned pet selection', async () => {
  const api = fixture(); api.quote.mockRejectedValue({ code: 'PRICING_REVIEW_REQUIRED', status: 409, fieldErrors: { petTraits: 'Đặc điểm chưa có quy tắc giá được duyệt: Cần làm quen chậm, Cần hỗ trợ lồng vận chuyển.' } });
  render(<MemoryRouter><BookingFlow service={service} api={api} onBooked={jest.fn()} /></MemoryRouter>);
  fireEvent.click(await screen.findByLabelText('Milo · 4 kg'));
  fireEvent.change(screen.getByLabelText('Địa chỉ đã xác nhận'), { target: { value: 'address' } });
  fireEvent.change(screen.getByLabelText('Buổi 1 (giờ Việt Nam)'), { target: { value: '2098-11-03T09:00' } });
  fireEvent.submit(screen.getByText('Xem báo giá').closest('form'));
  expect(await screen.findByRole('alert')).toHaveTextContent('Cần làm quen chậm, Cần hỗ trợ lồng vận chuyển');
  expect(screen.getByLabelText('Milo · 4 kg')).toBeChecked(); expect(api.confirm).not.toHaveBeenCalled();
});

test('extended play does not display redundant duration copy in the pet selector', async () => {
  const api = fixture(); api.pets.mockResolvedValue({ data: [{ id: 'pet', name: 'Milo', species: 'DOG', weightKg: 4, traits: ['extended-play'] }] });
  render(<MemoryRouter><BookingFlow service={service} api={api} onBooked={jest.fn()} /></MemoryRouter>);
  fireEvent.click(await screen.findByLabelText('Milo · 4 kg'));
  expect(screen.queryByText(/Thời gian chơi cùng bé nằm trong/)).not.toBeInTheDocument();
});

test.each(['ngày', 'km'])('pet selector omits extended-play duration copy for service unit %s', async unitLabel => {
  const api = fixture(); api.pets.mockResolvedValue({ data: [{ id: 'pet', name: 'Milo', species: 'DOG', weightKg: 4, traits: ['extended-play'] }] });
  render(<MemoryRouter><BookingFlow service={{ ...service, price: { unitLabel }, details: { locations: ['HOME'] } }} api={api} onBooked={jest.fn()} /></MemoryRouter>);
  fireEvent.click(await screen.findByLabelText('Milo · 4 kg'));
  expect(screen.queryByText(/Thời gian chơi cùng bé nằm trong/)).not.toBeInTheDocument();
});

test('boarding arranges shifts through PawWorld without calling sitter availability', async () => {
  const api = fixture();
  await chooseSchedule(api, jest.fn(), { ...service, price: { unitLabel: 'ngày' } });
  await reviewAndConfirm(); await waitFor(() => expect(api.confirm).toHaveBeenCalled());
  expect(api.confirm.mock.calls[0][0].visits[0]).toMatchObject({ bookingMode: 'SYSTEM' });
  expect(api.confirm.mock.calls[0][0].visits[0]).not.toHaveProperty('requestedSitterId');
  expect(api.availability).not.toHaveBeenCalled();
});

test('chooses separate times across weeks and returns to the right visit when a date is incomplete', async () => {
  const api = fixture();
  api.availability.mockResolvedValue({ sitters: [], complete: true });
  render(<MemoryRouter><BookingFlow service={service} api={api} onBooked={jest.fn()} /></MemoryRouter>);
  fireEvent.click(await screen.findByLabelText('Milo · 4 kg'));
  fireEvent.change(screen.getByLabelText('Địa chỉ đã xác nhận'), { target: { value: 'address' } });
  fireEvent.change(screen.getByLabelText('Số buổi'), { target: { value: '2' } });
  fireEvent.change(screen.getByLabelText('Buổi 1 (giờ Việt Nam)'), { target: { value: '2098-11-03T09:00' } });
  fireEvent.click(screen.getByRole('button', { name: 'Tuần sau' }));
  fireEvent.click(within(screen.getByRole('group', { name: 'Các ngày trong tuần' })).getByRole('button', { name: /10 tháng 11, 2098/ }));
  fireEvent.click(screen.getByRole('button', { name: /10\/11, 10:00/ }));
  expect(screen.getByLabelText('Buổi 1 (giờ Việt Nam)')).toHaveValue('10/11/2098 10:00');
  expect(screen.getByTitle('10:00–11:00 · Buổi 1')).toBeVisible();
  fireEvent.submit(screen.getByText('Xem báo giá').closest('form'));
  expect(screen.getByRole('alert')).toHaveTextContent('Buổi 2');
  expect(screen.getByLabelText('Buổi 2 (giờ Việt Nam)')).toHaveValue('');
  fireEvent.change(screen.getByLabelText('Buổi 2 (giờ Việt Nam)'), { target: { value: '2098-11-11T14:00' } });
  fireEvent.submit(screen.getByText('Xem báo giá').closest('form'));
  await screen.findByText('Sắp xếp người chăm sóc');
  await reviewAndConfirm();
  await waitFor(() => expect(api.confirm).toHaveBeenCalled());
  expect(api.confirm.mock.calls[0][0].visits.map(row => row.startAt)).toEqual([
    '2098-11-10T03:00:00.000Z', '2098-11-11T07:00:00.000Z'
  ]);
});

test('weekly recurrence within 30 days supports removing one visit before confirming', async () => {
  const api = fixture();
  api.availability.mockResolvedValue({ sitters: [], complete: true });
  render(<MemoryRouter><BookingFlow service={service} api={api} onBooked={jest.fn()} /></MemoryRouter>);
  fireEvent.click(await screen.findByLabelText('Milo · 4 kg'));
  fireEvent.change(screen.getByLabelText('Địa chỉ đã xác nhận'), { target: { value: 'address' } });
  fireEvent.click(screen.getByText('Tạo lịch lặp theo tuần'));
  fireEvent.change(screen.getByLabelText('Ngày bắt đầu'), { target: { value: '2098-01-31' } });
  fireEvent.change(screen.getByLabelText('Giờ chăm sóc'), { target: { value: '10:15' } });
  fireEvent.change(screen.getByLabelText('Số buổi lặp'), { target: { value: '3' } });
  expect(screen.queryByRole('radio', { name: /Hằng tháng/ })).not.toBeInTheDocument();
  fireEvent.click(screen.getByText('Dùng lịch này'));
  fireEvent.change(screen.getByLabelText('Buổi cần chỉnh'), { target: { value: '1' } });
  fireEvent.click(screen.getByText('Bỏ buổi này'));
  fireEvent.submit(screen.getByText('Xem báo giá').closest('form'));
  await screen.findByText('Sắp xếp người chăm sóc');
  expect(api.quote.mock.calls[0][0][0].visitCount).toBe(2);
  await reviewAndConfirm();
  await waitFor(() => expect(api.confirm).toHaveBeenCalled());
  expect(api.confirm.mock.calls[0][0].visits.map(row => row.startAt)).toEqual(['2098-01-31T03:15:00.000Z', '2098-02-14T03:15:00.000Z']);
});

test('ST-BKG-12 shows MSG20 message when confirm rejects a booking longer than 30 days', async () => {
  const api = fixture();
  api.confirm.mockRejectedValueOnce({ status: 422, code: 'MSG20' });
  await chooseSchedule(api);
  await reviewAndConfirm();
  expect(await screen.findByText('Một lịch đặt kéo dài tối đa 30 ngày.')).toBeVisible();
});

test('ST-BKG-01: the confirmation lists visits, price per visit, both discounts and the total', async () => {
  const api = fixture();
  api.quote.mockResolvedValue({ ...quote, baseVnd: 200000, discountVnd: 4000, tierDiscountVnd: 0, totalVnd: 196000,
    tier: { code: 'MEMBER' }, items: [{ ...quote.items[0], serviceId: 'service', visitCount: 2, subtotalVnd: 196000 }] });
  await chooseSchedule(api);
  fireEvent.click(screen.getByText('Xem lại đơn'));
  const line = label => screen.getByText(label, { selector: 'dt' }).parentElement;
  expect(line('Chăm sóc tại nhà · 2 buổi · Giá một buổi')).toHaveTextContent('98.000 ₫');
  expect(line('Giảm nhiều buổi')).toHaveTextContent('− 4.000 ₫');
  expect(line('Giảm giá hạng Member')).toHaveTextContent('− 0 ₫');
  expect(line('Tổng thanh toán')).toHaveTextContent('196.000 ₫');
  expect(screen.queryByText('Phí bậc giá')).not.toBeInTheDocument();
});

test('ST-BKG-14: an address outside the service area cannot be used and says why', async () => {
  const api = fixture();
  api.addresses.mockResolvedValue({ data: [
    { id: 'address', label: 'Nhà đã xác nhận', served: true },
    { id: 'far', label: 'Nhà ngoài vùng', served: false, pointConfirmedAt: '2026-11-01T00:00:00Z' },
    { id: 'draft', label: 'Nhà chưa ghim', served: false }
  ] });
  render(<MemoryRouter><BookingFlow service={service} api={api} onBooked={jest.fn()} /></MemoryRouter>);
  await screen.findByLabelText('Milo · 4 kg');
  expect(screen.getByRole('option', { name: 'Nhà ngoài vùng — Chưa phục vụ' })).toBeDisabled();
  expect(screen.getByRole('option', { name: 'Nhà chưa ghim — Chưa xác nhận vị trí' })).toBeDisabled();
  expect(screen.getByText('Nhà ngoài vùng: Rất tiếc, chúng tôi chưa phục vụ địa chỉ này.')).toBeVisible();
  expect(screen.queryByText(/Nhà chưa ghim: Rất tiếc/)).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Địa chỉ đã xác nhận'), { target: { value: 'far' } });
  expect(screen.getByRole('button', { name: 'Xem báo giá' })).toBeDisabled();
});

test('UC25 explains missing confirmed addresses and advances after a valid address is available', async () => {
  const api = fixture();
  api.addresses.mockResolvedValue({ data: [] });
  render(<MemoryRouter><BookingFlow service={service} api={api} onBooked={jest.fn()} /></MemoryRouter>);
  fireEvent.click(await screen.findByLabelText('Milo · 4 kg'));
  fireEvent.change(screen.getByLabelText('Buổi 1 (giờ Việt Nam)'), { target: { value: '03/11/2098 09:00' } });
  const button = screen.getByRole('button', { name: 'Xem báo giá' });
  expect(button).toBeDisabled();
  expect(button).toHaveAccessibleDescription(/chưa có địa chỉ đã xác nhận/);
  api.addresses.mockResolvedValue({ data: [{ id: 'address', label: 'Nhà mới', served: true }] });
  fireEvent.focus(window);
  await screen.findByRole('option', { name: 'Nhà mới' });
  fireEvent.change(screen.getByLabelText('Địa chỉ đã xác nhận'), { target: { value: 'address' } });
  expect(screen.getByLabelText('Buổi 1 (giờ Việt Nam)')).toHaveValue('03/11/2098 09:00');
  fireEvent.click(screen.getByRole('button', { name: 'Xem báo giá' }));
  expect(await screen.findByRole('heading', { name: 'Sắp xếp người chăm sóc' })).toBeVisible();
  expect(api.availability).toHaveBeenCalledWith(expect.objectContaining({ visit: expect.objectContaining({ startAt: '2098-11-03T02:00:00.000Z', addressId: 'address' }) }));
});

test('ST-BKG-14: a refused service area is explained when the booking is confirmed', async () => {
  const api = fixture(); api.confirm.mockRejectedValue({ code: 'ADDRESS_OUT_OF_SERVICE_AREA', status: 422 });
  await chooseSchedule(api);
  await reviewAndConfirm();
  expect(await screen.findByRole('alert')).toHaveTextContent('Rất tiếc, chúng tôi chưa phục vụ địa chỉ này.');
});

const debtText = 'Bạn còn khoản chưa thanh toán cho lịch chăm sóc tại cửa hàng. Vui lòng thanh toán tại cửa hàng trước khi đặt lịch mới.';

test('ST-BKG-14: unpaid grooming is shown above the form and the booking cannot be confirmed', async () => {
  const api = fixture();
  api.checkoutOptions.mockResolvedValue({ data: { sitters: [], groomingPaymentOutstanding: true, responsibilityPolicyVersionId: null } });
  render(<MemoryRouter><BookingFlow service={service} api={api} onBooked={jest.fn()} /></MemoryRouter>);
  expect(await screen.findByRole('alert')).toHaveTextContent(debtText);
  expect(screen.getByText(/Chính sách trách nhiệm chưa được xuất bản/)).toBeVisible();
  expect(screen.queryByText(/Bạn vẫn có thể xem báo giá/)).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Xem báo giá' })).toBeDisabled();
  expect(api.quote).not.toHaveBeenCalled();
  expect(api.confirm).not.toHaveBeenCalled();
});

test('ST-BKG-14: a grooming debt found at confirmation shows the same message and blocks retries', async () => {
  const api = fixture(); api.confirm.mockRejectedValue({ code: 'GROOMING_PAYMENT_OUTSTANDING', status: 409 });
  await chooseSchedule(api);
  await reviewAndConfirm();
  const alert = await screen.findByRole('alert');
  expect(alert).toHaveTextContent(debtText);
  await waitFor(() => expect(screen.getByRole('button', { name: 'Xác nhận đặt lịch' })).toBeDisabled());
  expect(screen.getAllByRole('alert')).toHaveLength(1);
});

test('ST-BKG-11 shows MSG19 under the date/time field when home booking is less than 2 hours ahead and maps server error', async () => {
  jest.useFakeTimers({ doNotFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'nextTick', 'queueMicrotask'] });
  jest.setSystemTime(new Date('2026-11-28T03:00:00Z'));
  try {
    const api = fixture();
    api.confirm.mockRejectedValueOnce({ code: 'HOME_BOOKING_NOTICE_REQUIRED', status: 422 });
    render(<MemoryRouter><BookingFlow service={service} api={api} onBooked={jest.fn()} /></MemoryRouter>);
    fireEvent.click(await screen.findByLabelText('Milo · 4 kg'));
    fireEvent.change(screen.getByLabelText('Địa chỉ đã xác nhận'), { target: { value: 'address' } });
    const startInput = screen.getByLabelText('Buổi 1 (giờ Việt Nam)');
    expect(startInput).not.toHaveAttribute('min');
    fireEvent.change(startInput, { target: { value: '2026-11-28T11:00' } });
    const timeInput = screen.getByLabelText(/Chọn giờ khác trong ngày/);
    expect(timeInput).not.toHaveAttribute('min');
    fireEvent.submit(screen.getByText('Xem báo giá').closest('form'));
    const fieldContainer = startInput.closest('.pwc-booking-daytime');
    expect(within(fieldContainer).getByText('Vui lòng đặt lịch trước ít nhất 2 giờ.')).toBeVisible();
    expect(api.quote).not.toHaveBeenCalled();

    fireEvent.change(startInput, { target: { value: '2026-11-28T12:30' } });
    fireEvent.submit(screen.getByText('Xem báo giá').closest('form'));
    await screen.findByText('Sắp xếp người chăm sóc');
    await reviewAndConfirm();
    const resumedInput = await screen.findByLabelText('Buổi 1 (giờ Việt Nam)');
    expect(within(resumedInput.closest('.pwc-booking-daytime')).getByText('Vui lòng đặt lịch trước ít nhất 2 giờ.')).toBeVisible();
  } finally {
    jest.useRealTimers();
  }
});

test('MSG19 from the server stays on the rejected visit when switching visits', async () => {
  const api = fixture();
  api.confirm.mockRejectedValueOnce({ code: 'HOME_BOOKING_NOTICE_REQUIRED', status: 422,
    lineFields: { 1: { startAt: 'HOME_BOOKING_NOTICE_REQUIRED' } } });
  render(<MemoryRouter><BookingFlow service={service} api={api} onBooked={jest.fn()} /></MemoryRouter>);
  fireEvent.click(await screen.findByLabelText('Milo · 4 kg'));
  fireEvent.change(screen.getByLabelText('Địa chỉ đã xác nhận'), { target: { value: 'address' } });
  fireEvent.change(screen.getByLabelText('Số buổi'), { target: { value: '2' } });
  fireEvent.change(screen.getByLabelText('Buổi 1 (giờ Việt Nam)'), { target: { value: '2098-11-03T09:00' } });
  fireEvent.click(screen.getByRole('button', { name: 'Chỉnh buổi tiếp theo' }));
  fireEvent.change(screen.getByLabelText('Buổi 2 (giờ Việt Nam)'), { target: { value: '2098-11-04T09:00' } });
  fireEvent.submit(screen.getByText('Xem báo giá').closest('form'));
  await screen.findByText('Sắp xếp người chăm sóc');
  await reviewAndConfirm();

  const rejected = await screen.findByLabelText('Buổi 2 (giờ Việt Nam)');
  const message = 'Vui lòng đặt lịch trước ít nhất 2 giờ.';
  expect(within(rejected.closest('.pwc-booking-daytime')).getByText(message)).toBeVisible();
  fireEvent.change(screen.getByRole('combobox', { name: /Buổi cần chỉnh/i }), { target: { value: '0' } });
  expect(screen.getByLabelText('Buổi 1 (giờ Việt Nam)')).toHaveAttribute('aria-invalid', 'false');
  expect(screen.queryByText(message)).not.toBeInTheDocument();
});

test('A1 / GBR-09: non-HOME services show 2h hint, block under 2 hours with MSG19 under date/time, allow >= 2 hours, and map BOOKING_NOTICE_REQUIRED', async () => {
  jest.useFakeTimers({ doNotFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'nextTick', 'queueMicrotask'] });
  jest.setSystemTime(new Date('2026-11-28T03:00:00Z'));
  try {
    const api = fixture();
    api.confirm.mockRejectedValueOnce({ code: 'BOOKING_NOTICE_REQUIRED', status: 422,
      lineFields: { 0: { startAt: 'BOOKING_NOTICE_REQUIRED' } } });
    const outdoorService = {
      id: 'dog-walking', name: 'Dắt chó đi dạo', code: 'dog-walking', species: ['DOG'],
      price: { unitLabel: 'lượt' }, details: { locations: ['OUTDOOR'], durationMinutes: 30 }
    };
    const { unmount } = render(<MemoryRouter><BookingFlow service={outdoorService} api={api} onBooked={jest.fn()} /></MemoryRouter>);
    fireEvent.click(await screen.findByLabelText('Milo · 4 kg'));
    expect(screen.getByText('Giờ Việt Nam · Đặt trước ít nhất 2 giờ.')).toBeVisible();
    fireEvent.change(screen.getByLabelText('Địa chỉ đã xác nhận'), { target: { value: 'address' } });
    const startInput = screen.getByLabelText('Buổi 1 (giờ Việt Nam)');
    fireEvent.change(startInput, { target: { value: '2026-11-28T11:00' } });
    fireEvent.submit(screen.getByText('Xem báo giá').closest('form'));
    const fieldContainer = startInput.closest('.pwc-booking-daytime');
    expect(within(fieldContainer).getByText('Vui lòng đặt lịch trước ít nhất 2 giờ.')).toBeVisible();
    expect(api.quote).not.toHaveBeenCalled();

    fireEvent.change(startInput, { target: { value: '2026-11-28T12:00' } });
    fireEvent.submit(screen.getByText('Xem báo giá').closest('form'));
    await screen.findByText('Sắp xếp người chăm sóc');
    expect(api.quote).toHaveBeenCalledTimes(1);
    await reviewAndConfirm();
    const resumedInput = await screen.findByLabelText('Buổi 1 (giờ Việt Nam)');
    expect(within(resumedInput.closest('.pwc-booking-daytime')).getByText('Vui lòng đặt lịch trước ít nhất 2 giờ.')).toBeVisible();
    unmount();

    const facilityApi = fixture();
    facilityApi.checkoutOptions.mockResolvedValue({ data: { facilityAddress: '123 Cửa hàng', sitters: [] } });
    const facilityService = {
      id: 'health-check', name: 'Kiểm tra sức khỏe cơ bản', code: 'basic-health-check', species: ['DOG'],
      price: { unitLabel: 'lượt' }, details: { category: 'Chăm sóc', locations: ['FACILITY'], durationMinutes: 30 }
    };
    render(<MemoryRouter><BookingFlow service={facilityService} api={facilityApi} onBooked={jest.fn()} /></MemoryRouter>);
    fireEvent.click(await screen.findByLabelText('Milo · 4 kg'));
    expect(screen.getByText('Giờ Việt Nam · Đặt trước ít nhất 2 giờ.')).toBeVisible();
    const facilityStart = screen.getByLabelText('Buổi 1 (giờ Việt Nam)');
    fireEvent.change(facilityStart, { target: { value: '2026-11-28T11:59' } });
    fireEvent.submit(screen.getByText('Xem báo giá').closest('form'));
    expect(within(facilityStart.closest('.pwc-booking-daytime')).getByText('Vui lòng đặt lịch trước ít nhất 2 giờ.')).toBeVisible();
    expect(facilityApi.quote).not.toHaveBeenCalled();

    fireEvent.change(facilityStart, { target: { value: '2026-11-28T12:00' } });
    fireEvent.submit(screen.getByText('Xem báo giá').closest('form'));
    await screen.findByText('Sắp xếp người chăm sóc');
    expect(facilityApi.quote).toHaveBeenCalledTimes(1);
  } finally {
    jest.useRealTimers();
  }
});

test('A2 / GBR-20 / ST-BKG-41: selects only one pet with checkboxes and shows MSG01 under pet fieldset when missing', async () => {
  const api = fixture();
  api.pets.mockResolvedValue({
    data: [
      { id: 'milo', name: 'Milo', species: 'DOG', weightKg: 4 },
      { id: 'mimi', name: 'Mimi', species: 'DOG', weightKg: 3 }
    ]
  });
  render(<MemoryRouter><BookingFlow service={service} api={api} onBooked={jest.fn()} /></MemoryRouter>);
  const milo = await screen.findByRole('checkbox', { name: 'Milo · 4 kg' });
  const mimi = screen.getByRole('checkbox', { name: 'Mimi · 3 kg' });
  fireEvent.change(screen.getByLabelText('Địa chỉ đã xác nhận'), { target: { value: 'address' } });
  fireEvent.change(screen.getByLabelText('Buổi 1 (giờ Việt Nam)'), { target: { value: '2098-11-03T09:00' } });
  fireEvent.submit(screen.getByText('Xem báo giá').closest('form'));

  const petFieldset = milo.closest('fieldset');
  expect(within(petFieldset).getByRole('alert')).toHaveTextContent('Trường này là bắt buộc.');
  expect(api.quote).not.toHaveBeenCalled();

  fireEvent.click(milo);
  expect(milo).toBeChecked();
  expect(mimi).not.toBeChecked();
  expect(within(petFieldset).queryByText('Trường này là bắt buộc.')).not.toBeInTheDocument();

  fireEvent.click(mimi);
  expect(mimi).toBeChecked();
  expect(milo).not.toBeChecked();
  fireEvent.click(mimi);
  expect(mimi).not.toBeChecked();
  fireEvent.submit(screen.getByText('Xem báo giá').closest('form'));
  expect(within(petFieldset).getByRole('alert')).toHaveTextContent('Trường này là bắt buộc.');
  fireEvent.click(mimi);

  fireEvent.submit(screen.getByText('Xem báo giá').closest('form'));
  await screen.findByText('Sắp xếp người chăm sóc');
  expect(api.quote).toHaveBeenCalledWith([{ serviceId: 'service', petIds: ['mimi'], durationMinutes: 60, visitCount: 1 }]);
});

test('shows incompatible pets, service areas and only asks for place when there is a choice', async () => {
  const api = fixture();
  api.pets.mockResolvedValue({ data: [
    { id: 'pet', name: 'Milo', species: 'DOG', weightKg: 4 },
    { id: 'cat', name: 'Miu', species: 'CAT', weightKg: 3 }
  ] });
  api.addresses.mockResolvedValue({ data: [{ id: 'address', label: 'Nhà', served: true, areaLabel: 'Phường Bạch Mai' }] });
  render(<MemoryRouter><BookingFlow service={service} api={api} onBooked={jest.fn()} /></MemoryRouter>);
  expect(await screen.findByRole('checkbox', { name: /Miu.*không phù hợp/i })).toBeDisabled();
  expect(screen.getByRole('checkbox', { name: 'Milo · 4 kg' })).toBeEnabled();
  expect(screen.getByRole('option', { name: 'Nhà — Phường Bạch Mai' })).toBeVisible();
  expect(screen.queryByLabelText(/Địa điểm/)).not.toBeInTheDocument();
  const visitFields = screen.getByLabelText('Số buổi').closest('.booking-visit-fields__row');
  expect(visitFields).toContainElement(screen.getByLabelText('Địa chỉ đã xác nhận'));
});

test('shows pet and address navigation as separate booking action buttons without changing destinations', async () => {
  const api = fixture();
  api.pets.mockResolvedValue({ data: [] });
  render(<MemoryRouter><BookingFlow service={service} api={api} onBooked={jest.fn()} /></MemoryRouter>);
  const addPet = await screen.findByRole('link', { name: 'Thêm thú cưng' });
  expect(addPet.closest('.booking-pet-empty')).toContainElement(addPet);
  expect(addPet.previousElementSibling).toHaveTextContent('Chưa có hồ sơ chó phù hợp.');
  for (const [name, href] of [
    ['Thêm thú cưng', '/account/pets'],
    ['Cập nhật hồ sơ chăm sóc', '/account/pets'],
    ['Thêm hoặc sửa địa chỉ trên bản đồ', '/account/addresses']
  ]) {
    const link = screen.getByRole('link', { name });
    expect(link).toHaveClass('booking-detail-link');
    expect(link).toHaveAttribute('href', href);
    expect(link).toHaveAttribute('target', '_blank');
  }
});

test('refreshes pets and addresses automatically on return to the booking tab without losing the schedule', async () => {
  const api = fixture();
  render(<MemoryRouter><BookingFlow service={service} api={api} onBooked={jest.fn()} requireCareConfirmation /></MemoryRouter>);
  fireEvent.click(await screen.findByLabelText('Milo · 4 kg'));
  fireEvent.change(screen.getByLabelText('Địa chỉ đã xác nhận'), { target: { value: 'address' } });
  fireEvent.change(screen.getByLabelText('Buổi 1 (giờ Việt Nam)'), { target: { value: '2098-11-03T09:00' } });
  api.pets.mockResolvedValue({ data: [{ id: 'pet', name: 'Milo', species: 'DOG', weightKg: 5, version: 2 }] });
  api.addresses.mockResolvedValue({ data: [{ id: 'address', label: 'Nhà mới', version: 2, served: true }] });
  await act(async () => {
    fireEvent.focus(window);
    fireEvent(document, new window.Event('visibilitychange'));
  });
  expect(await screen.findByLabelText('Milo · 5 kg')).toBeChecked();
  expect(screen.getByRole('option', { name: 'Nhà mới' }).selected).toBe(true);
  expect(screen.getByLabelText('Buổi 1 (giờ Việt Nam)')).toHaveValue('03/11/2098 09:00');
  expect(api.pets).toHaveBeenCalledTimes(2);
  expect(api.addresses).toHaveBeenCalledTimes(2);
  api.pets.mockResolvedValue({ data: [] });
  api.addresses.mockResolvedValue({ data: [] });
  fireEvent.focus(window);
  await screen.findByText('Chưa có hồ sơ chó phù hợp.');
  expect(screen.getByLabelText('Địa chỉ đã xác nhận')).toHaveValue('');
  expect(screen.getByRole('button', { name: 'Xem báo giá' })).toBeDisabled();
});

test('returns to the draft if a selected pet changes after the quote', async () => {
  const api = fixture();
  await chooseSchedule(api);
  await screen.findByRole('button', { name: 'Xem lại đơn' });
  await waitFor(() => expect(screen.getByRole('button', { name: 'Xem lại đơn' })).toBeEnabled());
  api.pets.mockResolvedValue({ data: [{ id: 'pet', name: 'Milo', species: 'DOG', weightKg: 6, version: 2 }] });
  fireEvent.focus(window);
  expect(await screen.findByLabelText('Milo · 6 kg')).toBeChecked();
  expect(screen.queryByRole('button', { name: 'Xem lại đơn' })).not.toBeInTheDocument();
  expect(screen.getByLabelText('Buổi 1 (giờ Việt Nam)')).toHaveValue('03/11/2098 09:00');
  expect(api.confirm).not.toHaveBeenCalled();
});

test('MSG150 is shown beneath the schedule for the visit count and in the repeat preview', async () => {
  const api = fixture();
  render(<MemoryRouter><BookingFlow service={service} api={api} onBooked={jest.fn()} /></MemoryRouter>);
  fireEvent.click(await screen.findByLabelText('Milo · 4 kg'));
  const count = screen.getByLabelText('Số buổi');
  expect(count.closest('fieldset')).toHaveClass('booking-fields');
  expect(count).not.toHaveAttribute('max');
  const message = 'Một lịch đặt có tối đa 60 buổi. Vui lòng rút ngắn lịch.';
  fireEvent.change(count, { target: { value: '61' } });
  expect(count).toHaveAttribute('aria-invalid', 'true');
  expect(within(screen.getByRole('group', { name: 'Lịch chăm sóc' })).getByRole('alert')).toHaveTextContent(message);
  fireEvent.submit(screen.getByRole('button', { name: 'Xem báo giá' }).closest('form'));
  expect(api.quote).not.toHaveBeenCalled();
  fireEvent.change(count, { target: { value: '1' } });
  expect(screen.queryByText(message)).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Tạo lịch lặp theo tuần' }));
  const dialog = screen.getByRole('dialog');
  const repeatCount = within(dialog).getByLabelText('Số buổi lặp');
  fireEvent.change(repeatCount, { target: { value: '0' } });
  expect(within(dialog).getByText('Chọn từ 1 đến 60 buổi.')).toBeVisible();
  fireEvent.change(repeatCount, { target: { value: '61' } });
  expect(within(dialog).getByText(message)).toBeVisible();
  expect(within(dialog).getByRole('button', { name: 'Dùng lịch này' })).toBeDisabled();
});

test('MSG68 returns to the top of the form and names the pet with a saved conflict', async () => {
  const api = fixture();
  api.confirm.mockRejectedValueOnce({ code: 'VISIT_SCHEDULE_OVERLAP', status: 409, fieldErrors: { petName: 'Milo' } });
  await chooseSchedule(api);
  await reviewAndConfirm();
  const alert = await screen.findByRole('alert');
  const form = screen.getByRole('button', { name: 'Xem báo giá' }).closest('form');
  expect(alert).toHaveTextContent('Milo đã có lịch đặt vào thời gian này.');
  expect(form.firstElementChild).toBe(alert);
  expect(screen.getByLabelText('Milo · 4 kg')).toBeChecked();
});

test.each(['exceeded', 'error'])('facility checkout can continue without pickup after pickup status %s', async status => {
  const api = fixture();
  const facility = { ...service, details: { ...service.details, category: 'Chăm sóc', locations: ['FACILITY'] } };
  api.checkoutOptions.mockResolvedValue({ data: { facilityAddress: 'PWC cơ sở', sitters: [] } });
  api.addresses.mockResolvedValue({ data: [{ id: 'address', label: 'Nhà', served: true,
    pointConfirmedAt: '2026-11-01T00:00:00Z' }] });
  api.pickupQuote = status === 'error' ? jest.fn().mockRejectedValue(new Error('NoRoute'))
    : jest.fn().mockResolvedValue({ allowed: false, distanceKm: 12, maxKm: 10 });
  render(<MemoryRouter><BookingFlow service={facility} api={api} onBooked={jest.fn()} /></MemoryRouter>);
  fireEvent.click(await screen.findByLabelText('Milo · 4 kg'));
  expect(screen.getByText('PWC cơ sở')).toBeVisible();
  const checkbox = screen.getByRole('checkbox', { name: /Đón và trả tận nhà/ });
  fireEvent.click(checkbox);
  fireEvent.change(screen.getByLabelText('Địa chỉ đón'), { target: { value: 'address' } });
  const skip = await screen.findByRole('button', { name: 'Tiếp tục không đón/trả' });
  expect(screen.getByRole('button', { name: 'Xem báo giá' })).toBeDisabled();
  fireEvent.click(skip);
  expect(checkbox).not.toBeChecked();
  fireEvent.change(screen.getByLabelText('Buổi 1 (giờ Việt Nam)'), { target: { value: '2098-11-03T09:00' } });
  fireEvent.submit(screen.getByRole('button', { name: 'Xem báo giá' }).closest('form'));
  await screen.findByText('Sắp xếp người chăm sóc');
  await reviewAndConfirm();
  await waitFor(() => expect(api.confirm).toHaveBeenCalledTimes(1));
  expect(api.confirm.mock.calls[0][0].visits[0]).toMatchObject({ location: 'FACILITY' });
  expect(api.confirm.mock.calls[0][0].visits[0]).not.toHaveProperty('pickup');
});

test('UC25 disables policy consent and booking confirmation while the public policy is unpublished', async () => {
  const api = fixture();
  api.checkoutOptions.mockResolvedValue({ data: { responsibilityPolicyVersionId: null } });
  await chooseSchedule(api);
  expect(screen.getByText(/Chính sách trách nhiệm chưa được xuất bản/)).toBeVisible();
  fireEvent.click(screen.getByText('Xem lại đơn'));
  expect(screen.getAllByText(/Chính sách trách nhiệm chưa được xuất bản/)).toHaveLength(1);
  expect(screen.getByRole('checkbox', { name: /Chính sách trách nhiệm/ })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Xác nhận đặt lịch' })).toBeDisabled();
  expect(screen.getByRole('alert')).toHaveTextContent('Chính sách trách nhiệm chưa được xuất bản.');
  expect(api.confirm).not.toHaveBeenCalled();
});

test('updates visit totals inline when a complete schedule changes before review', async () => {
  const api = fixture();
  api.quote.mockImplementation(async ([selection]) => {
    const visitCount = selection.visitCount;
    const subtotalVnd = visitCount * 120000;
    return { ...quote, baseVnd: subtotalVnd, totalVnd: subtotalVnd, items: [{ serviceId: service.id, visitCount, subtotalVnd }] };
  });
  render(<MemoryRouter><BookingFlow service={service} api={api} onBooked={jest.fn()} /></MemoryRouter>);
  fireEvent.click(await screen.findByLabelText('Milo · 4 kg'));
  fireEvent.change(screen.getByLabelText('Địa chỉ đã xác nhận'), { target: { value: 'address' } });
  fireEvent.change(screen.getByLabelText('Buổi 1 (giờ Việt Nam)'), { target: { value: '2098-11-03T09:00' } });
  const summary = screen.getByRole('region', { name: 'Tóm tắt và giá' });
  expect(await within(summary).findByText('Tổng thanh toán')).toBeVisible();
  expect(within(summary).getAllByText('120.000 ₫').length).toBeGreaterThan(0);
  fireEvent.change(screen.getByLabelText('Số buổi'), { target: { value: '2' } });
  expect(within(summary).queryByText('Tổng thanh toán')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Chỉnh buổi tiếp theo' }));
  fireEvent.change(screen.getByLabelText('Buổi 2 (giờ Việt Nam)'), { target: { value: '2098-11-04T09:00' } });
  expect((await within(summary).findByText('Tổng thanh toán')).parentElement).toHaveTextContent('240.000 ₫');
  fireEvent.click(screen.getByRole('button', { name: 'Xem báo giá' }));
  await screen.findByText('Sắp xếp người chăm sóc');
  expect(api.quote).toHaveBeenCalledTimes(2);
});

test.each([false, true])('UC25 displays the server price breakdown in draft and confirmation (mobile=%s)', async mobile => {
  const api = fixture();
  api.quote.mockResolvedValue({ ...quote, baseVnd: 200000, surchargeVnd: 40000, discountVnd: 2000, comboBps: 100,
    subtotalVnd: 238000, tierDiscountVnd: 0, tier: { code: 'MEMBER', discountBps: 0 }, totalVnd: 238000,
    items: [{ ...quote.items[0], serviceId: service.id, visitCount: 1, subtotalVnd: 240000, lines: [
      { code: 'BASE', amountVnd: 200000, explanation: '1 lượt × 200000 VND/lượt.' },
      { code: 'WEIGHT', label: 'Phụ phí cân nặng', amountVnd: 10000, basisVnd: 200000, bps: 500, explanation: 'Theo khoảng cân nặng của bé.' },
      { code: 'TRAIT', label: 'Cần tiếp cận chậm', amountVnd: 30000, basisVnd: 200000, bps: 1500, explanation: 'Nhóm BEHAVIOUR_HEALTH: chỉ áp dụng mức cao nhất trong nhóm.' },
      { code: 'ORDER_VALUE_TIER', amountVnd: 0, bps: 0, explanation: 'Không phải phụ phí thú cưng.' }
    ] }] });
  render(<MemoryRouter><BookingFlow service={service} api={api} onBooked={jest.fn()} allowMultiplePets fixedVisitDuration requireCareConfirmation mobile={mobile} /></MemoryRouter>);
  fireEvent.click(await screen.findByLabelText('Milo · 4 kg'));
  const summary = screen.getByRole('region', { name: 'Tóm tắt và giá' });
  const checkBreakdown = scope => {
    expect(scope.getByText('Giá cơ bản').parentElement).toHaveTextContent('200.000');
    const disclosure = scope.getByText('Tổng phụ phí thú cưng').closest('details');
    const trigger = disclosure.querySelector('summary');
    expect(trigger).toHaveTextContent('40.000');
    expect(trigger.querySelector('.booking-disclosure-action--closed')).toHaveTextContent('Xem chi tiết');
    expect(trigger.querySelector('.booking-disclosure-action--open')).toHaveTextContent('Thu gọn');
    expect(trigger).not.toHaveTextContent(/[▴▾▸]/);
    expect(disclosure).not.toHaveAttribute('open');
    expect(scope.getByText('Tổng thanh toán').parentElement).toHaveTextContent('238.000');
    trigger.focus();
    fireEvent.click(trigger);
    expect(disclosure).toHaveAttribute('open');
    expect(trigger).toHaveFocus();
    expect(scope.getByText('Phụ phí cân nặng').parentElement).toHaveTextContent('10.000');
    expect(scope.getByText('Cần tiếp cận chậm').parentElement).toHaveTextContent('30.000');
    expect(scope.getByText('5%')).toBeVisible();
    expect(scope.getByText('15%')).toBeVisible();
    expect(scope.queryByText('Milo · Chó · 4 kg')).not.toBeInTheDocument();
    expect(scope.queryByText(/BEHAVIOUR_HEALTH/)).not.toBeInTheDocument();
    expect(scope.queryByText(/200\.000 ₫ ×/)).not.toBeInTheDocument();
    expect(scope.getByText('Ưu đãi đặt lịch (1%)').parentElement).toHaveTextContent('2.000');
    expect(scope.getByText('Giảm giá hạng Member (0%)').parentElement).toHaveTextContent('0 ₫');
    expect(scope.getByText('Tổng số tiền được giảm').parentElement).toHaveTextContent('2.000');
    expect(scope.getByText('Tổng thanh toán').parentElement).toHaveTextContent('238.000');
    expect(scope.queryByText('Không phải phụ phí thú cưng.')).not.toBeInTheDocument();
    fireEvent.click(trigger);
    expect(disclosure).not.toHaveAttribute('open');
    expect(scope.getByText('Tổng thanh toán')).toBeVisible();
  };
  await within(summary).findByText('Tổng thanh toán');
  checkBreakdown(within(summary));
  fireEvent.change(screen.getByLabelText('Địa chỉ đã xác nhận'), { target: { value: 'address' } });
  fireEvent.change(screen.getByLabelText('Buổi 1 (giờ Việt Nam)'), { target: { value: '2098-11-03T09:00' } });
  fireEvent.click(screen.getByRole('button', { name: 'Xem báo giá' }));
  await screen.findByText('Sắp xếp người chăm sóc');
  fireEvent.click(screen.getByRole('button', { name: 'Xem lại đơn' }));
  checkBreakdown(screen);
  expect(api.confirm).not.toHaveBeenCalled();
});

test.each([false, true])('UC25 selects several pets, requotes separately, and submits independent bookings (mobile=%s)', async mobile => {
  const api = fixture(), onBooked = jest.fn();
  api.pets.mockResolvedValue({ data: [
    { id: 'pet', name: 'Milo', species: 'DOG', weightKg: 4, version: 2 },
    { id: 'mimi', name: 'Mimi', species: 'DOG', weightKg: 6, version: 3 }
  ] });
  api.quote.mockImplementation(async ([selection]) => {
    const id = selection.petIds[0], baseVnd = 120000 * selection.visitCount;
    const surchargeVnd = id === 'mimi' ? 10000 * selection.visitCount : 0;
    const discountVnd = baseVnd * selection.visitCount / 100;
    const totalVnd = baseVnd + surchargeVnd - discountVnd;
    return { ...quote, quoteId: `quote-${id}`, baseVnd, surchargeVnd, discountVnd, tierDiscountVnd: 0, totalVnd,
      items: [{ serviceId: service.id, visitCount: selection.visitCount, subtotalVnd: baseVnd + surchargeVnd,
        lines: surchargeVnd ? [{ code: 'WEIGHT', label: 'Phụ phí cân nặng', amountVnd: surchargeVnd }] : [] }] };
  });
  api.confirmBatch = jest.fn(async () => ({ bookings: [{ id: 'b1' }, { id: 'b2' }] }));
  render(<MemoryRouter><BookingFlow service={service} api={api} onBooked={onBooked} allowMultiplePets requireCareConfirmation fixedVisitDuration mobile={mobile} /></MemoryRouter>);
  const milo = await screen.findByRole('checkbox', { name: 'Milo · 4 kg' });
  const mimi = screen.getByRole('checkbox', { name: 'Mimi · 6 kg' });
  fireEvent.click(milo);
  fireEvent.click(mimi);
  expect(milo).toBeChecked(); expect(mimi).toBeChecked();
  expect(screen.getByRole('link', { name: 'Cập nhật hồ sơ chăm sóc' })).toHaveAttribute('target', '_blank');
  const summary = screen.getByRole('region', { name: 'Tóm tắt và giá' });
  expect((await within(summary).findByText('Tổng tiền tất cả lịch đặt')).parentElement).toHaveTextContent('247.600');
  const checkPetDetails = scope => {
    let trigger, card;
    if (mobile) {
      expect(scope.queryByRole('table')).not.toBeInTheDocument();
      card = scope.getByText('Mimi', { selector: 'strong' }).closest('details');
      trigger = card.querySelector('summary');
      expect(trigger.querySelector('.booking-disclosure-action--closed')).toHaveTextContent('Xem chi tiết');
      expect(trigger.querySelector('.booking-disclosure-action--open')).toHaveTextContent('Thu gọn');
      expect(card).not.toHaveAttribute('open');
    } else {
      expect(scope.getByRole('table', { name: 'Giá từng thú cưng' })).toBeVisible();
      trigger = scope.getByRole('button', { name: 'Xem chi tiết giá Mimi' });
      expect(trigger).toHaveTextContent('Xem chi tiết');
      expect(trigger).toHaveAttribute('aria-expanded', 'false');
    }
    expect(trigger).not.toHaveTextContent(/[▴▾▸]/);
    trigger.focus();
    fireEvent.click(trigger);
    expect(trigger).toHaveFocus();
    if (mobile) expect(card).toHaveAttribute('open');
    else {
      expect(trigger).toHaveAttribute('aria-expanded', 'true');
      expect(trigger).toHaveTextContent('Thu gọn');
    }
    const petScope = mobile ? within(card) : scope;
    expect(petScope.getByText('Giá một buổi', { exact: false })).toBeVisible();
    const surcharge = petScope.getByText('Tổng phụ phí thú cưng').closest('details');
    const surchargeTrigger = surcharge.querySelector('summary');
    fireEvent.click(surchargeTrigger);
    expect(surcharge).toHaveAttribute('open');
    expect(petScope.getByText('Phụ phí cân nặng').parentElement).toHaveTextContent('10.000');
    fireEvent.click(surchargeTrigger);
    expect(surcharge).not.toHaveAttribute('open');
    trigger.focus();
    fireEvent.click(trigger);
    expect(trigger).toHaveFocus();
    if (mobile) expect(card).not.toHaveAttribute('open');
    else {
      expect(trigger).toHaveAttribute('aria-expanded', 'false');
      expect(trigger).toHaveTextContent('Xem chi tiết');
      expect(scope.queryByText('Giá một buổi', { exact: false })).not.toBeInTheDocument();
    }
    expect(scope.getByText('Tổng tiền tất cả lịch đặt').parentElement).toHaveTextContent('247.600');
  };
  checkPetDetails(within(summary));
  expect(api.confirmBatch).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('Địa chỉ đã xác nhận'), { target: { value: 'address' } });
  fireEvent.change(screen.getByLabelText('Buổi 1 (giờ Việt Nam)'), { target: { value: '2098-11-03T09:00' } });
  expect((await within(summary).findByText('Tổng tiền tất cả lịch đặt')).parentElement).toHaveTextContent('247.600');
  fireEvent.click(mimi);
  expect(within(summary).queryByText('Tổng tiền tất cả lịch đặt')).not.toBeInTheDocument();
  expect((await within(summary).findByText('Tổng thanh toán')).parentElement).toHaveTextContent('118.800');
  fireEvent.click(mimi);
  await within(summary).findByText('Tổng tiền tất cả lịch đặt');
  expect(api.quote.mock.calls.every(([items]) => items.length === 1 && items[0].petIds.length === 1)).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Xem báo giá' }));
  await screen.findByText('Sắp xếp người chăm sóc');
  await waitFor(() => expect(screen.getByRole('button', { name: 'Xem lại đơn' })).toBeEnabled());
  expect(api.availability.mock.calls.map(([body]) => body.quoteId)).toEqual(['quote-pet', 'quote-mimi']);
  const groups = screen.getAllByRole('group');
  const first = groups.find(group => group.textContent.includes('Milo'));
  const second = groups.find(group => group.textContent.includes('Mimi'));
  fireEvent.click(within(first).getByRole('radio', { name: /Sitter từng chăm/ }));
  expect(within(second).getByRole('radio', { name: /Sitter từng chăm/ })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Xem lại đơn' }));
  checkPetDetails(screen);
  fireEvent.click(screen.getByRole('checkbox', { name: /xác nhận hướng dẫn chăm sóc của tất cả/ }));
  fireEvent.click(screen.getByRole('checkbox', { name: /Chính sách trách nhiệm/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Xác nhận đặt lịch' }));
  await waitFor(() => expect(onBooked).toHaveBeenCalledWith({ bookings: [{ id: 'b1' }, { id: 'b2' }] }));
  const [bodies] = api.confirmBatch.mock.calls[0];
  expect(bodies.map(body => body.careInstructionsConsent)).toEqual([{ petId: 'pet', petVersion: 2 }, { petId: 'mimi', petVersion: 3 }]);
  expect(bodies.map(body => body.visits[0].requestedSitterId)).toEqual(['sitter', undefined]);
  expect(api.confirm).not.toHaveBeenCalled();
});
test('UC25 paginates pet prices while keeping the totals of every selected pet', async () => {
  const api = fixture();
  const pets = Array.from({ length: 7 }, (_, index) => ({ id: `pet-${index}`, name: `Bé ${index + 1}`, species: 'DOG', weightKg: 4 }));
  api.pets.mockResolvedValue({ data: pets });
  api.quote.mockImplementation(async ([selection]) => ({ ...quote, quoteId: `quote-${selection.petIds[0]}`,
    baseVnd: 120000, surchargeVnd: 10000, discountVnd: 1200, tierDiscountVnd: 0, totalVnd: 128800,
    items: [{ serviceId: service.id, visitCount: 1, subtotalVnd: 130000 }] }));
  render(<MemoryRouter><BookingFlow service={service} api={api} onBooked={jest.fn()} allowMultiplePets requireCareConfirmation fixedVisitDuration /></MemoryRouter>);
  await screen.findByLabelText('Bé 1 · 4 kg');
  for (const pet of pets) fireEvent.click(screen.getByLabelText(`${pet.name} · 4 kg`));
  const summary = screen.getByRole('region', { name: 'Tóm tắt và giá' });
  const table = await within(summary).findByRole('table', { name: 'Giá từng thú cưng' });
  expect(within(table).getAllByRole('rowheader')).toHaveLength(5);
  expect(within(table).queryByRole('rowheader', { name: 'Bé 6' })).not.toBeInTheDocument();
  expect(within(summary).getByText('Tổng tiền tất cả lịch đặt').parentElement).toHaveTextContent('901.600');
  expect(within(summary).getByText('Tổng phụ phí').parentElement).toHaveTextContent('70.000');
  fireEvent.click(within(summary).getByRole('button', { name: 'Xem chi tiết giá Bé 1' }));
  expect(within(table).getByText('Giá một buổi', { exact: false })).toBeVisible();
  fireEvent.click(within(summary).getByRole('button', { name: 'Trang báo giá sau' }));
  expect(within(table).getAllByRole('rowheader')).toHaveLength(2);
  expect(within(table).getByRole('rowheader', { name: 'Bé 6' })).toBeVisible();
  expect(within(table).queryByText('Giá một buổi', { exact: false })).not.toBeInTheDocument();
  expect(within(summary).getByText('Tổng tiền tất cả lịch đặt').parentElement).toHaveTextContent('901.600');
  expect(within(summary).getByRole('button', { name: 'Trang báo giá sau' })).toBeDisabled();
  fireEvent.click(within(summary).getByRole('button', { name: 'Trang báo giá trước' }));
  expect(within(table).getAllByRole('rowheader')).toHaveLength(5);
  expect(api.confirm).not.toHaveBeenCalled();
});

test.each([
  ['CHECKOUT_QUOTE_EXPIRED', 'Báo giá đã hết hạn'],
  ['CHECKOUT_ADDRESS_UNAVAILABLE', 'Địa chỉ đã chọn không còn khả dụng']
])('availability error %s returns to the right part of the retained draft', async (code, message) => {
  const api = fixture();
  api.availability.mockRejectedValueOnce({ code });
  render(<MemoryRouter><BookingFlow service={service} api={api} onBooked={jest.fn()} /></MemoryRouter>);
  fireEvent.click(await screen.findByLabelText('Milo · 4 kg'));
  fireEvent.change(screen.getByLabelText('Địa chỉ đã xác nhận'), { target: { value: 'address' } });
  fireEvent.change(screen.getByLabelText('Buổi 1 (giờ Việt Nam)'), { target: { value: '2098-11-03T09:00' } });
  fireEvent.click(screen.getByRole('button', { name: 'Xem báo giá' }));
  expect(await screen.findByText(new RegExp(message))).toBeVisible();
  expect(screen.getByLabelText('Milo · 4 kg')).toBeChecked();
  expect(screen.getByLabelText('Buổi 1 (giờ Việt Nam)')).toHaveValue('03/11/2098 09:00');
  expect(screen.getByLabelText('Địa chỉ đã xác nhận')).toHaveValue(code === 'CHECKOUT_ADDRESS_UNAVAILABLE' ? '' : 'address');
});
test('a temporary sitter lookup failure still allows system booking', async () => {
  const api = fixture();
  api.availability.mockRejectedValueOnce({ code: 'SCHEDULING_UNAVAILABLE', status: 503 });
  await chooseSchedule(api);
  expect(await screen.findByText(/Chưa tra được người chăm sóc/)).toBeVisible();
  await reviewAndConfirm();
  await waitFor(() => expect(api.confirm).toHaveBeenCalledTimes(1));
  expect(api.confirm.mock.calls[0][0].visits[0].bookingMode).toBe('SYSTEM');
});

test('R25-17 uses the published dog-walking duration with no quantity control in online checkout', async () => {
  const api = fixture();
  const walk = { ...service, code: 'dog-walking', name: 'Dắt chó đi dạo', price: { unitLabel: '30 phút' },
    details: { locations: ['OUTDOOR'], durationMinutes: 30 } };
  render(<MemoryRouter><BookingFlow service={walk} api={api} onBooked={jest.fn()} fixedVisitDuration /></MemoryRouter>);
  fireEvent.click(await screen.findByLabelText('Milo · 4 kg'));
  const serviceSummary = screen.getByText(/30 phút mỗi buổi/, { selector: 'p' });
  expect(serviceSummary).toHaveTextContent('Dịch vụ: Dắt chó đi dạo · 30 phút mỗi buổi');
  expect(serviceSummary.closest('fieldset')).toBeNull();
  expect(screen.queryByLabelText(/Số đơn vị mỗi lượt/)).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Địa chỉ đã xác nhận'), { target: { value: 'address' } });
  fireEvent.change(screen.getByLabelText('Buổi 1 (giờ Việt Nam)'), { target: { value: '2098-11-03T09:00' } });
  fireEvent.submit(screen.getByRole('button', { name: 'Xem báo giá' }).closest('form'));
  await screen.findByText('Sắp xếp người chăm sóc');
  expect(api.quote).toHaveBeenCalledWith([{ serviceId: service.id, petIds: ['pet'], durationMinutes: 30, visitCount: 1 }]);
});

test('confirms the shown pet profile version before saving, with an empty optional request', async () => {
  const api = fixture();
  api.pets.mockResolvedValue({ data: [{ id: 'pet', name: 'Milo', species: 'DOG', weightKg: 4, version: 7,
    careProfile: { feeding: { status: 'KNOWN', value: 'Ăn lúc 9 giờ' } } }] });
  render(<MemoryRouter><BookingFlow service={service} api={api} onBooked={jest.fn()} requireCareConfirmation /></MemoryRouter>);
  fireEvent.click(await screen.findByLabelText('Milo · 4 kg'));
  expect(screen.queryByLabelText('Yêu cầu chăm sóc thêm (không bắt buộc)')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Tải lại hồ sơ' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Tải lại địa chỉ' })).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Địa chỉ đã xác nhận'), { target: { value: 'address' } });
  fireEvent.change(screen.getByLabelText('Buổi 1 (giờ Việt Nam)'), { target: { value: '2098-11-03T09:00' } });
  fireEvent.click(screen.getByRole('button', { name: 'Xem báo giá' }));
  await screen.findByText('Sắp xếp người chăm sóc');
  await reviewAndConfirm();
  expect(screen.getByRole('alert')).toHaveTextContent('Xác nhận hướng dẫn chăm sóc trước khi đặt lịch.');
  expect(screen.getByText(/Ăn lúc 9 giờ/)).toBeVisible();
  expect(api.confirm).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('checkbox', { name: /đã kiểm tra và xác nhận hướng dẫn/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Xác nhận đặt lịch' }));
  await waitFor(() => expect(api.confirm).toHaveBeenCalledTimes(1));
  expect(api.confirm.mock.calls[0][0].careInstructionsConsent).toEqual({ petId: 'pet', petVersion: 7 });
  expect(api.confirm.mock.calls[0][0].visits[0]).not.toHaveProperty('careRequirements');
});


test.each([['km', 'Khoảng cách mỗi lượt (km)', '2.5'], ['ngày', 'Số ngày mỗi lượt', '3']])(
  'online fixed duration preserves the %s billing quantity control', async (unitLabel, label, quantity) => {
    const api = fixture();
    const entry = {...service, code:'custom-service', price:{unitLabel},details:{locations:['HOME'],durationMinutes:45}};
    render(<MemoryRouter><BookingFlow service={entry} api={api} onBooked={jest.fn()} fixedVisitDuration /></MemoryRouter>);
    fireEvent.click(await screen.findByLabelText('Milo · 4 kg'));
    const field=screen.getByLabelText(label);
    fireEvent.change(field,{target:{value:quantity}});
    expect(field).toHaveValue(Number(quantity));
    expect(screen.getByText(/45 phút mỗi buổi/,{selector:'p'})).toBeVisible();
  });

test('IT-N11 (IT-CBK-02): availability 422 ADDRESS_OUT_OF_SERVICE_AREA returns to address field with red MSG18 and stops checkout', async () => {
  const api = fixture();
  const onBooked = jest.fn();
  api.availability.mockRejectedValueOnce({ code: 'ADDRESS_OUT_OF_SERVICE_AREA', status: 422 });
  render(<MemoryRouter><BookingFlow service={service} api={api} onBooked={onBooked} /></MemoryRouter>);
  fireEvent.click(await screen.findByLabelText('Milo · 4 kg'));
  fireEvent.change(screen.getByLabelText('Địa chỉ đã xác nhận'), { target: { value: 'address' } });
  fireEvent.change(screen.getByLabelText('Buổi 1 (giờ Việt Nam)'), { target: { value: '2098-11-03T09:00' } });
  fireEvent.click(screen.getByRole('button', { name: 'Xem báo giá' }));

  const addressSelect = await screen.findByLabelText('Địa chỉ đã xác nhận');
  await waitFor(() => expect(addressSelect).toHaveAttribute('aria-invalid', 'true'));
  expect(addressSelect).toHaveAttribute('aria-describedby', 'booking-address-error');
  expect(addressSelect).toHaveValue('');
  const inlineError = document.getElementById('booking-address-error');
  expect(inlineError).toBeVisible();
  expect(inlineError).toHaveClass('booking-error');
  expect(inlineError).toHaveTextContent('Rất tiếc, chúng tôi chưa phục vụ địa chỉ này.');
  expect(screen.queryByRole('heading', { name: 'Sắp xếp người chăm sóc' })).toBeNull();
  expect(api.confirm).not.toHaveBeenCalled();
  expect(onBooked).not.toHaveBeenCalled();
});

test('IT-N11 (IT-CBK-02): confirm 422 ADDRESS_OUT_OF_SERVICE_AREA returns to address field with red MSG18 and stops payment', async () => {
  const api = fixture();
  const onBooked = jest.fn();
  api.confirm.mockRejectedValueOnce({ code: 'ADDRESS_OUT_OF_SERVICE_AREA', status: 422 });
  await chooseSchedule(api, onBooked);
  await reviewAndConfirm();

  const addressSelect = await screen.findByLabelText('Địa chỉ đã xác nhận');
  await waitFor(() => expect(addressSelect).toHaveAttribute('aria-invalid', 'true'));
  expect(addressSelect).toHaveAttribute('aria-describedby', 'booking-address-error');
  expect(addressSelect).toHaveValue('');
  const inlineError = document.getElementById('booking-address-error');
  expect(inlineError).toBeVisible();
  expect(inlineError).toHaveClass('booking-error');
  expect(inlineError).toHaveTextContent('Rất tiếc, chúng tôi chưa phục vụ địa chỉ này.');
  expect(onBooked).not.toHaveBeenCalled();
});
