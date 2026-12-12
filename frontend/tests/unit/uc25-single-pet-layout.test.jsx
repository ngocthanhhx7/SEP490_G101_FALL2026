import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { BookingFlow } from '../../src/pages/public/ServiceBookingPage.jsx';
import { BookingPetDropdown } from '../../src/pages/public/BookingPetDropdown.jsx';

const pets = [
  { id: 'milo', name: 'Milo', species: 'DOG', weightKg: 8, version: 2, careProfile: { feeding: { status: 'KNOWN', value: 'Ăn hạt' } } },
  { id: 'miu', name: 'Miu', species: 'DOG', weightKg: 4, version: 3 },
  { id: 'bong', name: 'Bông', species: 'CAT', weightKg: 3, version: 1 }
];
const service = { id: 'vet', name: 'Đưa thú cưng đến lịch hẹn thú y', code: 'vet-escort', species: ['DOG'],
  price: { unitLabel: 'lượt' }, details: { locations: ['HOME'], durationMinutes: 60 } };
const amount = 150000;
function fixture() {
  return {
    pets: jest.fn(async () => ({ data: pets })),
    addresses: jest.fn(async () => ({ data: [{ id: 'address', label: 'Nhà demo', served: true, areaLabel: 'Khu vực Cầu Giấy' }] })),
    checkoutOptions: jest.fn(async () => ({ data: { responsibilityPolicyVersionId: 'policy-v1', bookingLimits: { noticeHours: 2, maxSpanDays: 30 }, paymentWindowMinutes: 15 } })),
    quote: jest.fn(async ([selection]) => {
      const baseVnd = amount * selection.visitCount, surchargeVnd = 15000 * selection.visitCount;
      const discountVnd = 1500 * selection.visitCount, gross = baseVnd + surchargeVnd;
      return { quoteId: 'quote-' + selection.petIds[0], baseVnd, surchargeVnd, discountVnd, comboBps: 100,
        totalVnd: gross - discountVnd, tierDiscountVnd: 0, tier: { code: 'MEMBER', discountBps: 0 },
        expiresAt: '2099-01-01T00:00:00Z', items: [{ serviceId: service.id, visitCount: selection.visitCount, subtotalVnd: gross,
          lines: [{ code: 'BASE', amountVnd: baseVnd }, { code: 'DOG_MEDIUM', label: 'Phụ phí cân nặng', amountVnd: surchargeVnd, bps: 1000 }] }] };
    }),
    availability: jest.fn(async () => ({ sitters: [], complete: true })),
    confirm: jest.fn(async () => ({ id: 'booking', state: 'AWAITING_PAYMENT' })),
    confirmBatch: jest.fn()
  };
}
function show(api, mobile = false, onBooked = jest.fn(), bookingService = service) {
  return render(<MemoryRouter><BookingFlow api={api} service={bookingService} onBooked={onBooked}
    requireResponsibilityPolicy fixedVisitDuration requireCareConfirmation singlePetLayout mobile={mobile} /></MemoryRouter>);
}
const petButton = () => screen.getByRole('button', { name: /^Thú cưng/ });
async function choosePet(name) {
  fireEvent.click(await screen.findByRole('button', { name: /^Thú cưng/ }));
  fireEvent.click(screen.getByRole('option', { name }));
}
function addVisit(date, time) {
  const direct = screen.getByText('Nhập ngày giờ trực tiếp').closest('details');
  if (!direct.open) fireEvent.click(direct.querySelector('summary'));
  fireEvent.change(screen.getByLabelText('Ngày', { exact: true }), { target: { value: date } });
  fireEvent.change(screen.getByLabelText('Giờ bắt đầu'), { target: { value: time } });
  fireEvent.click(screen.getByRole('button', { name: 'Thêm buổi' }));
}

async function reviewBooking({ confirmStep1 = true } = {}) {
  if (confirmStep1) {
    const b1Check = screen.queryByRole('checkbox', { name: /xác nhận hướng dẫn chăm sóc cho lịch này/i });
    if (b1Check && !b1Check.checked) fireEvent.click(b1Check);
  }
  fireEvent.click(screen.getByRole('button', { name: 'Xem báo giá' }));
  await screen.findByText('Sắp xếp người chăm sóc');
  await waitFor(() => expect(screen.getByRole('button', { name: 'Xem lại đơn' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: 'Xem lại đơn' }));
  fireEvent.click(screen.getByRole('checkbox', { name: /Chính sách trách nhiệm/ }));
  const b3Care = screen.queryByRole('checkbox', { name: /đã kiểm tra và xác nhận hướng dẫn/ });
  if (b3Care && !b3Care.checked) fireEvent.click(b3Care);
  fireEvent.click(screen.getByRole('button', { name: 'Xác nhận đặt lịch' }));
}

test.each([false, true])('UC25 MSG153 requires explicit confirmation of the refreshed total (mobile=%s)', async mobile => {
  const api = fixture(), onBooked = jest.fn(), originalQuote = api.quote.getMockImplementation();
  let changed = false;
  api.quote.mockImplementation(async (...args) => {
    const q = await originalQuote(...args);
    return changed ? { ...q, quoteId: 'new-price', baseVnd: q.baseVnd + 20000, totalVnd: q.totalVnd + 20000 } : q;
  });
  api.confirm.mockImplementationOnce(async () => {
    changed = true;
    throw { code: 'QUOTE_CHANGED', status: 409 };
  });
  show(api, mobile, onBooked);
  await choosePet('Milo · Chó · 8 kg');
  fireEvent.change(screen.getByLabelText('Địa chỉ đã xác nhận'), { target: { value: 'address' } });
  addVisit('03/11/2098', '09:15');
  await reviewBooking();
  expect(await screen.findByText(/Tổng trước đó:.*163\.500.*Tổng mới:.*183\.500/)).toBeVisible();
  expect(api.confirm).toHaveBeenCalledTimes(1);
  expect(onBooked).not.toHaveBeenCalled();
  await reviewBooking();
  await waitFor(() => expect(onBooked).toHaveBeenCalledTimes(1));
  expect(api.confirm.mock.calls[1][0]).toMatchObject({ quoteId: 'new-price', acceptServicePolicies: true });
  expect(api.confirm.mock.calls[1][1]).not.toBe(api.confirm.mock.calls[0][1]);
});

test.each([false, true])('UC25 facility pickup fee is rechecked without silently saving a changed amount (mobile=%s)', async mobile => {
  const api = fixture(), onBooked = jest.fn();
  api.addresses.mockResolvedValue({ data: [{ id: 'address', label: 'Nhà demo', served: true, pointConfirmedAt: '2026-12-01' }] });
  api.checkoutOptions.mockResolvedValue({ data: { responsibilityPolicyVersionId: 'policy-v1', facilityAddress: 'Cửa hàng demo', bookingLimits: { noticeHours: 2, maxSpanDays: 30 } } });
  api.pickupQuote = jest.fn().mockResolvedValueOnce({ allowed: true, distanceKm: 3, feeVnd: 20000, policyVersion: 1 })
    .mockResolvedValueOnce({ allowed: true, distanceKm: 3, feeVnd: 30000, policyVersion: 2 });
  api.confirm.mockRejectedValueOnce({ status: 409, code: 'PICKUP_QUOTE_CHANGED', lineFields: { 0: { pickup: 'PICKUP_QUOTE_CHANGED' } } });
  show(api, mobile, onBooked, { ...service, details: { ...service.details, category: 'Chăm sóc', locations: ['FACILITY'] } });
  await choosePet('Milo · Chó · 8 kg');
  addVisit('03/11/2098', '09:15');
  expect(screen.getByRole('link', { name: /Thêm hoặc sửa địa chỉ/ })).toBeVisible();
  fireEvent.click(screen.getByRole('checkbox', { name: /Đón và trả tận nhà/ }));
  fireEvent.change(screen.getByLabelText('Địa chỉ đón'), { target: { value: 'address' } });
  await screen.findByText('Phí đón (cả hai chiều)');
  await reviewBooking();
  await screen.findByText(/Phí đón trả vừa thay đổi/);
  expect(api.confirm).toHaveBeenCalledTimes(1);
  expect(onBooked).not.toHaveBeenCalled();
  expect(screen.getByLabelText('Địa chỉ đón')).toHaveValue('');
  fireEvent.change(screen.getByLabelText('Địa chỉ đón'), { target: { value: 'address' } });
  expect(await screen.findByText(/Tổng trước đó:.*183\.500.*Tổng mới:.*193\.500/)).toBeVisible();
  await reviewBooking();
  await waitFor(() => expect(onBooked).toHaveBeenCalledTimes(1));
  expect(api.confirm.mock.calls[1][0].visits[0]).toMatchObject({ location: 'FACILITY',
    pickup: { addressId: 'address', policyVersion: 2, expectedFeeVnd: 30000 } });
});

test('single pet dropdown communicates choose, change and close without changing its accessible name', () => {
  const select = jest.fn();
  const props = { pets, species: ['DOG'], onChange: select };
  const { rerender } = render(<BookingPetDropdown {...props} value="" />);
  const button = petButton();
  const action = () => button.querySelector('.booking-pet-dropdown__action');
  expect(action()).toHaveTextContent(/^Chọn$/);
  expect(action()).toHaveAttribute('aria-hidden', 'true');
  expect(button).toHaveAccessibleName('Thú cưng Chọn thú cưng');
  fireEvent.click(button);
  expect(action()).toHaveTextContent(/^Đóng$/);
  expect(button.querySelector('svg')).toBeNull();
  fireEvent.click(screen.getByRole('option', { name: 'Milo · Chó · 8 kg' }));
  expect(select).toHaveBeenCalledWith(pets[0]);
  rerender(<BookingPetDropdown {...props} value="milo" />);
  expect(action()).toHaveTextContent(/^Thay đổi$/);
  expect(button).toHaveAccessibleName('Thú cưng Milo · Chó · 8 kg');
  fireEvent.click(button);
  expect(action()).toHaveTextContent(/^Đóng$/);
  expect(screen.getByRole('option', { name: 'Milo · Chó · 8 kg' }).querySelector('svg')).not.toBeNull();
  fireEvent.click(screen.getByRole('option', { name: 'Miu · Chó · 4 kg' }));
  expect(select).toHaveBeenLastCalledWith(pets[1]);
  rerender(<BookingPetDropdown {...props} value="miu" />);
  expect(action()).toHaveTextContent(/^Thay đổi$/);
  expect(button).toHaveAccessibleName('Thú cưng Miu · Chó · 4 kg');
  expect(button).toHaveFocus();
  rerender(<BookingPetDropdown {...props} value="miu" disabled />);
  expect(button).toBeDisabled();
  expect(action()).toHaveTextContent(/^Thay đổi$/);
});

test('single pet listbox supports keyboard, unavailable pets and one selected value', () => {
  const select = jest.fn();
  render(<BookingPetDropdown pets={pets} species={['DOG']} value="milo" onChange={select} />);
  const button = petButton();
  expect(button).toHaveTextContent('Milo · Chó · 8 kg');
  expect(button.querySelector('svg')).toBeNull();
  expect(button).toHaveAttribute('aria-expanded', 'false');
  button.focus();
  fireEvent.keyDown(button, { key: 'ArrowDown' });
  expect(button.querySelector('svg')).toBeNull();
  expect(button).toHaveAttribute('aria-expanded', 'true');
  const list = screen.getByRole('listbox');
  const first = within(list).getByRole('option', { name: 'Milo · Chó · 8 kg' });
  const second = within(list).getByRole('option', { name: 'Miu · Chó · 4 kg' });
  const unavailable = within(list).getByRole('option', { name: /Bông · Mèo · 3 kg/ });
  expect(first).toHaveAttribute('aria-selected', 'true');
  expect(first).toHaveFocus();
  expect(unavailable).toBeDisabled();
  expect(unavailable).toHaveTextContent('Không dùng được cho dịch vụ này');
  fireEvent.keyDown(first, { key: 'End' });
  expect(second).toHaveFocus();
  fireEvent.click(second);
  expect(select).toHaveBeenCalledWith(pets[1]);
  expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  expect(button).toHaveFocus();
  fireEvent.click(button);
  fireEvent.keyDown(screen.getByRole('option', { name: 'Milo · Chó · 8 kg' }), { key: 'Escape' });
  expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  expect(button).toHaveFocus();
  expect(button).toHaveAttribute('aria-expanded', 'false');
});

test.each([false, true])('R3 UC25 uses one pet and creates one prepaid booking (mobile=%s)', async mobile => {
  const api = fixture(), onBooked = jest.fn();
  show(api, mobile, onBooked);
  await choosePet('Milo · Chó · 8 kg');
  await choosePet('Miu · Chó · 4 kg');
  const panel = petButton().closest('.booking-compose__details');
  const fields = [petButton(), screen.getByRole('link', { name: 'Cập nhật hồ sơ chăm sóc' }),
    screen.getByLabelText('Số buổi'), screen.getByLabelText('Địa chỉ đã xác nhận'),
    screen.getByRole('link', { name: 'Thêm hoặc sửa địa chỉ trên bản đồ' })];
  fields.forEach(field => expect(panel).toContainElement(field));
  fields.slice(1).forEach((field, index) => expect(fields[index].compareDocumentPosition(field) & document.defaultView.Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy());
  const addCareBtn = screen.getByRole('button', { name: /Thêm dặn dò riêng/i });
  fireEvent.click(addCareBtn);
  const careField = await screen.findByLabelText(/Dây dắt, điểm đón\/bàn giao/i);
  expect(careField).toBeVisible();
  fireEvent.change(careField, { target: { value: 'Cho bé uống nước' } });
  expect(petButton()).toHaveTextContent('Miu · Chó · 4 kg');
  expect(petButton().querySelector('svg')).toBeNull();
  expect(screen.queryByRole('checkbox', { name: /Milo|Miu/ })).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Địa chỉ đã xác nhận'), { target: { value: 'address' } });
  addVisit('03/11/2098', '09:15');
  const summary = within(screen.getByRole('region', { name: 'Tóm tắt và giá' }));
  expect(summary.getByText('Miu · Chó · 4 kg')).toBeVisible();
  expect(summary.getByText('03/11/2098 09:15 · Tại nhà')).toBeVisible();
  expect((await summary.findByText('Tổng thanh toán')).parentElement).toHaveTextContent('163.500');
  expect(summary.getByText('Phụ phí cân nặng').parentElement).toHaveTextContent('15.000');
  expect(api.quote).toHaveBeenCalledWith([{ serviceId: 'vet', petIds: ['miu'], durationMinutes: 60, visitCount: 1 }], expect.anything());
  expect(screen.queryByText('Xem báo giá và tiếp tục đến bước 2: Người chăm sóc.')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Xem báo giá' })).not.toHaveAttribute('aria-describedby');
  // BR-08: B1 requires care confirmation checkbox to be checked manually (unchecked by default)
  const b1ConfirmBox = screen.getByRole('checkbox', { name: /xác nhận hướng dẫn chăm sóc cho lịch này/i });
  expect(b1ConfirmBox).not.toBeChecked();
  fireEvent.click(screen.getByRole('button', { name: 'Xem báo giá' }));
  expect(screen.getByText(/kiểm tra và xác nhận hướng dẫn chăm sóc/i)).toBeVisible();
  fireEvent.click(b1ConfirmBox);
  expect(b1ConfirmBox).toBeChecked();
  fireEvent.click(screen.getByRole('button', { name: 'Xem báo giá' }));
  await screen.findByText('Sắp xếp người chăm sóc');
  await waitFor(() => expect(screen.getByRole('button', { name: 'Xem lại đơn' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: 'Xem lại đơn' }));
  expect(screen.getByText('Cho bé uống nước')).toBeVisible();
  fireEvent.click(screen.getByRole('checkbox', { name: /Chính sách trách nhiệm/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Xác nhận đặt lịch' }));
  await waitFor(() => expect(onBooked).toHaveBeenCalledWith({ id: 'booking', state: 'AWAITING_PAYMENT' }));
  expect(api.confirm).toHaveBeenCalledTimes(1);
  expect(api.confirm.mock.calls[0][0]).toMatchObject({
    quoteId: 'quote-miu', acceptServicePolicies: true, responsibilityPolicyVersionId: 'policy-v1',
    careInstructionsConsent: { petId: 'miu', petVersion: 3 },
    careInstructions: { pets: [expect.objectContaining({ petId: 'miu', careRequirements: 'Cho bé uống nước' })] },
    visits: [{ startAt: '2098-11-03T02:15:00.000Z', location: 'HOME', addressId: 'address', bookingMode: 'SYSTEM', careRequirements: 'Cho bé uống nước' }]
  });
  expect(api.confirmBatch).not.toHaveBeenCalled();
});

test('direct entry and calendar block edits enforce overlap, span, count and removal', async () => {
  const api = fixture(), { container } = show(api);
  await choosePet('Milo · Chó · 8 kg');
  addVisit('01/01/2000', '09:00');
  expect(screen.getByText('Vui lòng đặt lịch trước ít nhất 2 giờ.')).toBeVisible();
  addVisit('03/11/2098', '09:00');
  addVisit('03/11/2098', '09:30');
  expect(screen.getByText(/trùng giờ chăm sóc/)).toBeVisible();
  expect(screen.getByLabelText('Số buổi')).toHaveValue(1);
  addVisit('04/12/2098', '09:00');
  expect(screen.getByText('Một lịch đặt kéo dài tối đa 30 ngày.')).toBeVisible();
  const slot = (date, index) => container.querySelector(`button[data-date="${date}"][data-index="${index}"]`);
  expect(slot('2098-11-03', 19)).toBeDisabled();
  fireEvent.click(slot('2098-11-03', 20));
  expect(screen.getByLabelText('Số buổi')).toHaveValue(2);
  const events = container.querySelectorAll('.uc25-calendar-event__edit');
  expect(events).toHaveLength(2);
  fireEvent.click(events[0]);
  fireEvent.click(slot('2098-11-03', 24));
  expect(screen.getByLabelText('Số buổi')).toHaveValue(2);
  expect(within(screen.getByRole('region', { name: 'Tóm tắt và giá' })).getByText('03/11/2098 12:00 · Tại nhà')).toBeVisible();
  fireEvent.click(container.querySelector('button.uc25-calendar-event__remove'));
  expect(screen.getByLabelText('Số buổi')).toHaveValue(1);
  fireEvent.click(container.querySelector('button.uc25-calendar-event__remove'));
  expect(container.querySelectorAll('.uc25-calendar-event')).toHaveLength(0);
  expect(screen.getByLabelText('Số buổi')).toHaveValue(1);
  const count = screen.getByLabelText('Số buổi');
  fireEvent.change(count, { target: { value: '61' } });
  expect(screen.getByText('Một lịch đặt có tối đa 60 buổi. Vui lòng rút ngắn lịch.')).toBeVisible();
  const quoteButton = within(container.querySelector('.booking-actions--draft')).getByRole('button', { name: 'Xem báo giá' });
  expect(quoteButton).toBeEnabled();
  fireEvent.click(quoteButton);
  expect(count).toHaveFocus();
  expect(count).toHaveAttribute('aria-invalid', 'true');
  expect(api.quote).not.toHaveBeenCalled();
});
