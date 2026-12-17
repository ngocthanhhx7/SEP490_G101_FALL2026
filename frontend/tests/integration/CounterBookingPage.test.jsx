import QRCode from 'qrcode';
import { beforeAll } from '@jest/globals';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { CounterBookingPage } from '../../src/pages/admin/CounterBookingPage.jsx';
jest.mock('qrcode', () => ({
  toDataURL: jest.fn(async () => 'data:image/png;base64,c3ludGhldGlj')
}), { virtual: true });
jest.mock('../../src/components/common/VietmapView.jsx', () => ({
  VietmapView: () => <div role="region" aria-label="Bản đồ địa chỉ" />
}));

beforeAll(() => {
  window.HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
  window.HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
});

const customer = {
  id: 'customer-1', displayName: 'T*** T** Lan', tierCode: 'SILVER',
  pets: [
    { id: 'pet-1', name: 'Mít', species: 'DOG', breedName: 'Poodle', weightKg: 6 },
    { id: 'pet-2', name: 'Bơ', species: 'CAT', breedName: 'Anh lông ngắn', weightKg: 4 }
  ],
  addresses: [{ id: 'address-1', label: 'Số 12 thôn Bình Xá, xã Bình Yên, Thạch Thất' }]
};
const catalog = [
  { id: 'svc-1', name: 'Tắm và vệ sinh thú cưng', priceVnd: 100000, locations: ['FACILITY'], spa: true },
  { id: 'svc-2', name: 'Cắt móng', priceVnd: 50000, locations: ['HOME', 'FACILITY'], spa: true },
  { id: 'svc-3', name: 'Chăm sóc tại gia', priceVnd: 120000, locations: ['HOME'], spa: false }
];
const base = () => ({
  catalog: jest.fn().mockResolvedValue(catalog),
  lookup: jest.fn().mockResolvedValue({ customer }),
  createCustomer: jest.fn().mockResolvedValue({ ...customer, id: 'customer-created' }),
  createPet: jest.fn().mockResolvedValue({ id: 'new-pet', name: 'Mướp', species: 'DOG', breedName: 'Poodle', weightKg: 3 }),
  petCatalog: jest.fn().mockResolvedValue({ breeds: [{ code: 'dog-poodle', name: 'Poodle', species: 'DOG' }],
    traits: [], workAreas: [{ code: 'AREA-1', label: 'Quận thử nghiệm' }] }),
  createAddress: jest.fn().mockResolvedValue({ id: 'address-counter', label: 'Tại quầy', areaCode: 'AREA-1',
    pointConfirmedAt: '2026-11-28T04:00:00.000Z' }),
  slots: jest.fn().mockResolvedValue({ slots: ['08:00', '09:00', '10:00'] }),
  pickupQuote: jest.fn().mockResolvedValue({ allowed: true, distanceKm: 6.8, feeVnd: 40000 }),
  preview: jest.fn().mockResolvedValue({
    previewId: 'synthetic-preview', subtotalVnd: 150000, tierDiscountVnd: 7500, pickupFeeVnd: 40000, totalVnd: 182500,
    responsibilityPolicy: { versionId: 'booking-v1', contentHash: 'hash-v1', effectiveAt: '2026-12-01T00:00:00.000Z' }
  }),
  checkout: jest.fn().mockResolvedValue({ paid: true })
});
async function initialize(api = base()) {
  render(<CounterBookingPage api={api} initialDate="2026-11-28" initialPhone="0912345678" />);
  await screen.findByText('Tắm và vệ sinh thú cưng');
  fireEvent.click(screen.getByRole('button', { name: 'Tìm khách' }));
  await screen.findByText(/T\*\*\* T\*\* Lan · hạng Bạc/);
  fireEvent.click(screen.getByRole('checkbox', { name: /Mít/ }));
  return api;
}
test('phone lookup shows only the masked name returned by the API', async () => {
  await initialize();
  expect(screen.queryByText(/Trần Thị Lan/)).not.toBeInTheDocument();
  expect(screen.getByText(/T\*\*\* T\*\* Lan/)).toBeInTheDocument();
});
async function fillCounterAddress(modal) {
  fireEvent.change(within(modal).getByRole('textbox', { name: 'Tên gợi nhớ' }), { target: { value: 'Tại quầy' } });
  fireEvent.change(within(modal).getByRole('combobox', { name: 'Khu vực phục vụ' }), { target: { value: 'AREA-1' } });
  fireEvent.change(within(modal).getByRole('textbox', { name: 'Địa chỉ đầy đủ' }), { target: { value: '12 Đường thử nghiệm' } });
  fireEvent.change(within(modal).getByRole('spinbutton', { name: 'Kinh độ' }), { target: { value: '105.85' } });
  fireEvent.change(within(modal).getByRole('spinbutton', { name: 'Vĩ độ' }), { target: { value: '21.03' } });
  fireEvent.click(within(modal).getByRole('checkbox', { name: /Tôi xác nhận địa chỉ/ }));
  await act(async () => {
    fireEvent.click(within(modal).getByRole('button', { name: 'Lưu địa chỉ cho lịch đặt' }));
  });
}
test('Escape closes the counter address dialog without saving', async () => {
  const api = await initialize();
  fireEvent.click(screen.getAllByRole('button', { name: '+ Thêm' })[2]);
  fireEvent.change(screen.getByRole('combobox', { name: 'Địa chỉ' }), { target: { value: '__new__' } });
  const dialog = await screen.findByRole('dialog', { name: 'Nhập địa chỉ mới' });
  await within(dialog).findByRole('option', { name: 'Quận thử nghiệm' });
  fireEvent(dialog, new window.Event('cancel', { cancelable: true }));
  expect(screen.queryByRole('dialog', { name: 'Nhập địa chỉ mới' })).not.toBeInTheDocument();
  expect(api.createAddress).not.toHaveBeenCalled();
});

test('new counter-only address can be attached to a home service', async () => {
  const api = await initialize();
  fireEvent.click(screen.getAllByRole('button', { name: '+ Thêm' })[2]);
  fireEvent.change(screen.getByRole('combobox', { name: 'Địa chỉ' }), { target: { value: '__new__' } });
  const modal = await screen.findByRole('dialog', { name: 'Nhập địa chỉ mới' });
  await within(modal).findByRole('option', { name: 'Quận thử nghiệm' });
  await fillCounterAddress(modal);
  await waitFor(() => expect(api.createAddress).toHaveBeenCalledWith(customer.id,
    expect.objectContaining({ pointConfirmed: true, coordinates: [105.85, 21.03], areaCode: 'AREA-1' }),
    expect.any(String)));
  await waitFor(() => expect(screen.getByRole('combobox', { name: 'Địa chỉ' })).toHaveValue('address-counter'));
});
test('new counter-only address can be selected for pickup', async () => {
  const api = await initialize();
  fireEvent.click(screen.getAllByRole('button', { name: '+ Thêm' })[0]);
  fireEvent.click(screen.getByRole('radio', { name: /đón và trả tận nhà/i }));
  fireEvent.change(screen.getByRole('combobox', { name: 'Địa chỉ đón' }), { target: { value: '__new__' } });
  const modal = await screen.findByRole('dialog', { name: 'Nhập địa chỉ mới' });
  await within(modal).findByRole('option', { name: 'Quận thử nghiệm' });
  await fillCounterAddress(modal);
  await waitFor(() => expect(screen.getByRole('combobox', { name: 'Địa chỉ đón' })).toHaveValue('address-counter'));
  await waitFor(() => expect(api.pickupQuote).toHaveBeenCalledWith({
    customerId: customer.id, addressId: 'address-counter'
  }));
});
test('counter booking mockup: search customer, pick pet, add services and choose pickup', async () => {
  const api = await initialize();
  fireEvent.click(screen.getAllByRole('button', { name: '+ Thêm' })[0]);
  fireEvent.click(screen.getAllByRole('button', { name: '+ Thêm' })[0]);
  fireEvent.change(screen.getByRole('combobox', { name: 'Nơi làm Cắt móng' }), { target: { value: 'FACILITY' } });
  fireEvent.change(screen.getByRole('combobox', { name: /Có cắn hoặc cào khi bị giữ không/ }), { target: { value: 'YES' } });
  fireEvent.change(screen.getByRole('combobox', { name: /Có bệnh da hoặc vết thương không/ }), { target: { value: 'NO' } });
  expect(screen.getByRole('heading', { name: 'Giỏ dịch vụ' })).toBeInTheDocument();
  expect(screen.getByText('2 dịch vụ')).toBeInTheDocument();
  expect(screen.getAllByTestId('counter-booking-cart-line')).toHaveLength(2);
  fireEvent.click(screen.getByRole('radio', { name: /đón và trả tận nhà/i }));
  fireEvent.change(screen.getByRole('combobox', { name: 'Địa chỉ đón' }), { target: { value: 'address-1' } });
  await waitFor(() => expect(api.pickupQuote).toHaveBeenCalledWith({ customerId: customer.id, addressId: 'address-1' }));
  expect(await screen.findByText('6,8 km')).toBeInTheDocument();
  await waitFor(() => expect(screen.getByRole('button', { name: 'Đã nhận đủ tiền mặt · Đặt lịch' })).toBeEnabled());
  fireEvent.click(screen.getByRole('checkbox', { name: /Khách đồng ý chính sách trách nhiệm/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Đã nhận đủ tiền mặt · Đặt lịch' }));
  await waitFor(() => expect(api.checkout).toHaveBeenCalledTimes(1));
  expect(api.checkout.mock.calls[0][0]).toEqual({
    previewId: 'synthetic-preview',
    acceptResponsibilityPolicy: true,
    responsibilityPolicyVersionId: 'booking-v1',
    responsibilityPolicyContentHash: 'hash-v1'
  });
  expect(api.preview.mock.calls.at(-1)[0]).toMatchObject({
    customerId: customer.id, petIds: ['pet-1'], paymentMethod: 'COUNTER_CASH',
    pickup: { enabled: true, addressId: 'address-1' }
  });
  expect(await screen.findByText(/Đã đặt lịch và thu tiền/)).toBeInTheDocument();
  expect(screen.getByText('0 dịch vụ')).toBeInTheDocument();
});

test('VietQR keeps cart and both pending orders until verified or cancelled', async () => {
  const api = base();
  api.checkout.mockResolvedValue({ status: 'PENDING', paid: false, receiptId: 'a'.repeat(64),
    checkoutUrl: 'https://pay.payos.vn/web/synthetic-counter' });
  api.cancelPayment = jest.fn().mockResolvedValue({ status: 'CANCELLED' });
  await initialize(api);
  fireEvent.click(screen.getAllByRole('button', { name: '+ Thêm' })[0]);
  fireEvent.change(screen.getByRole('combobox', { name: /Có cắn hoặc cào khi bị giữ không/ }),
    { target: { value: 'NO' } });
  fireEvent.change(screen.getByRole('combobox', { name: /Có bệnh da hoặc vết thương không/ }),
    { target: { value: 'NO' } });
  fireEvent.click(screen.getByRole('radio', { name: 'VietQR' }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Tạo mã VietQR' })).toBeEnabled());
  fireEvent.click(screen.getByRole('checkbox', { name: /Khách đồng ý chính sách trách nhiệm/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Tạo mã VietQR' }));
  expect(await screen.findByText('Đã giữ chỗ trong 15 phút. Đang chờ payOS xác nhận thanh toán.')).toBeInTheDocument();
  expect(screen.getByText('1 dịch vụ')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Tạo mã VietQR' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Huỷ VietQR' }));
  await waitFor(() => expect(api.cancelPayment).toHaveBeenCalledWith('a'.repeat(64)));
  expect(await screen.findByText('Đã huỷ mã VietQR và nhả chỗ. Giỏ dịch vụ được giữ nguyên.')).toBeInTheDocument();
  expect(screen.getByText('1 dịch vụ')).toBeInTheDocument();
});
test('cannot take money without backend quote and verified slots', async () => {
  const api = base();
  api.slots.mockRejectedValue({ status: 404 });
  api.preview.mockRejectedValue({ status: 404 });
  await initialize(api);
  fireEvent.click(screen.getAllByRole('button', { name: '+ Thêm' })[0]);
  expect(screen.getByRole('button', { name: 'Đã nhận đủ tiền mặt · Đặt lịch' })).toBeDisabled();
  expect(api.checkout).not.toHaveBeenCalled();
  expect(screen.getByText(/Chưa xác minh được khung giờ/)).toBeInTheDocument();
});
test('new phone reveals customer creation form with exact message', async () => {
  const api = base();
  api.lookup.mockResolvedValue({ customer: null });
  render(<CounterBookingPage api={api} initialPhone="0912345678" />);
  fireEvent.click(screen.getByRole('button', { name: 'Tìm khách' }));
  expect(await screen.findByText('Chưa có khách hàng dùng số này. Nhập họ và tên đệm cùng tên để tạo hồ sơ khách.')).toBeInTheDocument();
  fireEvent.change(screen.getByRole('textbox', { name: 'Họ và tên đệm' }), { target: { value: 'Nguyễn Văn' } });
  fireEvent.change(screen.getByRole('textbox', { name: 'Tên' }), { target: { value: 'Khách' } });
  fireEvent.click(screen.getByRole('button', { name: 'Tạo hồ sơ khách' }));
  await waitFor(() => expect(api.createCustomer).toHaveBeenCalledWith({
    phone: '0912345678',
    familyAndMiddleName: 'Nguyễn Văn',
    givenName: 'Khách',
    displayName: 'Nguyễn Văn Khách'
  }));
});
test.each([
  ['distance is unavailable', 'Hiện chưa thể đưa đón. Vui lòng mang thú cưng đến cửa hàng hoặc thử lại sau.'],
  ['address is out of range', 'Địa chỉ này cách cửa hàng 12,2 km, quá 10 km. Không thể đón tận nhà; vui lòng mang thú cưng đến cửa hàng.']
])('counter pickup falls back to drop-off when %s', async (scenario, message) => {
  const api = base();
  if (scenario === 'distance is unavailable') {
    api.pickupQuote.mockRejectedValueOnce({ status: 503, code: 'PICKUP_DISTANCE_UNAVAILABLE' });
  } else {
    api.pickupQuote.mockResolvedValueOnce({ allowed: false, distanceKm: 12.2, maxKm: 10 });
  }
  api.preview.mockImplementation(async input => ({
    previewId: input.pickup.enabled ? 'with-pickup' : 'without-pickup',
    subtotalVnd: 100000, pickupFeeVnd: input.pickup.enabled ? 40000 : 0, totalVnd: input.pickup.enabled ? 140000 : 100000
  }));
  await initialize(api);
  fireEvent.click(screen.getAllByRole('button', { name: '+ Thêm' })[0]);
  fireEvent.change(screen.getByRole('combobox', { name: /Có cắn hoặc cào khi bị giữ không/ }), { target: { value: 'NO' } });
  fireEvent.change(screen.getByRole('combobox', { name: /Có bệnh da hoặc vết thương không/ }), { target: { value: 'NO' } });

  const self = screen.getByRole('radio', { name: 'Khách tự mang bé đến cửa hàng' });
  const pickup = screen.getByRole('radio', { name: /đón và trả tận nhà/i });
  const checkout = screen.getByRole('button', { name: 'Đã nhận đủ tiền mặt · Đặt lịch' });
  expect(self).toBeChecked();
  expect(pickup).not.toBeChecked();
  expect(api.pickupQuote).not.toHaveBeenCalled();
  await waitFor(() => expect(checkout).toBeEnabled());

  fireEvent.click(pickup);
  fireEvent.change(screen.getByRole('combobox', { name: 'Địa chỉ đón' }), { target: { value: 'address-1' } });
  const notice = await screen.findByRole('status', { name: message });
  expect(notice).toHaveClass('pwc-notice--warning');
  expect(self).toBeChecked();
  expect(pickup).toBeDisabled();
  expect(pickup).toHaveAccessibleDescription(message);
  expect(screen.queryByRole('combobox', { name: 'Địa chỉ đón' })).not.toBeInTheDocument();
  expect(screen.queryByText('Phí đón (cả hai chiều)')).not.toBeInTheDocument();
  await waitFor(() => expect(checkout).toBeEnabled());
  expect(api.preview.mock.calls.at(-1)[0].pickup).toEqual({ enabled: false });

  if (scenario === 'distance is unavailable') {
    fireEvent.click(within(notice).getByRole('button', { name: 'Thử lại' }));
    await waitFor(() => expect(api.pickupQuote).toHaveBeenCalledTimes(2));
    expect(await screen.findByText('Phí đón (cả hai chiều)')).toBeInTheDocument();
    await waitFor(() => expect(checkout).toBeEnabled());
    expect(pickup).toBeChecked();
    fireEvent.click(self);
    expect(screen.queryByText('Phí đón (cả hai chiều)')).not.toBeInTheDocument();
    await waitFor(() => expect(checkout).toBeEnabled());
  }

  fireEvent.click(screen.getByRole('checkbox', { name: /Khách đồng ý chính sách trách nhiệm/ }));
  fireEvent.click(checkout);
  await waitFor(() => expect(api.checkout.mock.calls[0][0]).toEqual({ previewId: 'without-pickup', acceptResponsibilityPolicy: true }));
});
test.each(['preview', 'checkout'])('counter pickup can fall back after a distance recheck in %s', async stage => {
  const api = base();
  const distanceError = { status: 503, code: 'PICKUP_DISTANCE_UNAVAILABLE' };
  api.preview.mockImplementation(async ({ pickup }) => {
    if (stage === 'preview' && pickup.enabled) throw distanceError;
    return { previewId: pickup.enabled ? 'with-pickup' : 'without-pickup', totalVnd: pickup.enabled ? 140000 : 100000 };
  });
  if (stage === 'checkout') api.checkout.mockRejectedValueOnce(distanceError);
  await initialize(api);
  fireEvent.click(screen.getAllByRole('button', { name: '+ Thêm' })[0]);
  fireEvent.change(screen.getByRole('combobox', { name: /Có cắn hoặc cào khi bị giữ không/ }), { target: { value: 'NO' } });
  fireEvent.change(screen.getByRole('combobox', { name: /Có bệnh da hoặc vết thương không/ }), { target: { value: 'NO' } });
  const checkout = screen.getByRole('button', { name: 'Đã nhận đủ tiền mặt · Đặt lịch' });
  fireEvent.click(screen.getByRole('radio', { name: /đón và trả tận nhà/i }));
  fireEvent.change(screen.getByRole('combobox', { name: 'Địa chỉ đón' }), { target: { value: 'address-1' } });
  fireEvent.click(screen.getByRole('checkbox', { name: /Khách đồng ý chính sách trách nhiệm/ }));
  if (stage === 'checkout') {
    await waitFor(() => expect(checkout).toBeEnabled());
    fireEvent.click(checkout);
  }
  expect(await screen.findByRole('status', { name: 'Hiện chưa thể đưa đón. Vui lòng mang thú cưng đến cửa hàng hoặc thử lại sau.' })).toBeVisible();
  expect(screen.getByRole('radio', { name: 'Khách tự mang bé đến cửa hàng' })).toBeChecked();
  await waitFor(() => expect(checkout).toBeEnabled());
  expect(api.checkout).toHaveBeenCalledTimes(stage === 'checkout' ? 1 : 0);
  fireEvent.click(checkout);
  await waitFor(() => expect(api.checkout.mock.calls.at(-1)[0]).toEqual({ previewId: 'without-pickup', acceptResponsibilityPolicy: true }));
  if (stage === 'checkout') expect(api.checkout.mock.calls[0][1]).not.toBe(api.checkout.mock.calls[1][1]);
});

test('cart removes one selected service without affecting others', async () => {
  await initialize();
  fireEvent.click(screen.getAllByRole('button', { name: '+ Thêm' })[0]);
  fireEvent.click(screen.getAllByRole('button', { name: '+ Thêm' })[0]);
  const rows = screen.getAllByTestId('counter-booking-cart-line');
  fireEvent.click(within(rows[0]).getByRole('button', { name: /Bỏ Tắm và vệ sinh thú cưng/ }));
  expect(screen.getByText('1 dịch vụ')).toBeInTheDocument();
  expect(screen.getAllByTestId('counter-booking-cart-line')).toHaveLength(1);
});
test('new pet uses the existing breed catalog and confirms care needs before the backend write', async () => {
  const api = await initialize();
  fireEvent.click(screen.getByRole('button', { name: /Thêm thú cưng/ }));
  const modal = await screen.findByRole('dialog', { name: 'Thêm thú cưng' });
  await within(modal).findByRole('option', { name: 'Poodle' });
  fireEvent.change(within(modal).getByRole('textbox', { name: 'Tên thú cưng' }), { target: { value: 'Mướp' } });
  fireEvent.change(within(modal).getByRole('combobox', { name: 'Giống' }), { target: { value: 'dog-poodle' } });
  fireEvent.change(within(modal).getByRole('spinbutton', { name: 'Cân nặng (kg)' }), { target: { value: '3' } });
  expect(within(modal).getByRole('button', { name: 'Lưu thú cưng' })).toBeDisabled();
  fireEvent.click(within(modal).getByRole('checkbox', { name: 'Đã xác nhận nhu cầu chăm sóc' }));
  fireEvent.click(within(modal).getByRole('button', { name: 'Lưu thú cưng' }));
  await waitFor(() => expect(api.createPet).toHaveBeenCalledWith(customer.id, {
    name: 'Mướp', species: 'DOG', breedCode: 'dog-poodle',
    draftId: expect.stringMatching(/^[a-f0-9-]{36}$/), traits: [], weightKg: 3, careNeedsConfirmed: true
  }));
});
test('date fields in slot section and cart display dd/mm/yyyy', async () => {
  await initialize();
  expect(screen.getByRole('textbox', { name: 'Chọn ngày làm dịch vụ' })).toHaveValue('28/11/2026');
  const serviceButtons = screen.getAllByRole('button', { name: '+ Thêm' });
  fireEvent.click(serviceButtons[2]);
  const visitDate = screen.getByRole('textbox', { name: 'Ngày buổi 1' });
  expect(visitDate).toHaveAttribute('placeholder', 'dd/mm/yyyy');
  fireEvent.change(visitDate, { target: { value: '29/11/2026' } });
  expect(visitDate).toHaveValue('29/11/2026');
});

test('UC-96 T9 places MSG18 directly below the rejected service address', async () => {
  const api = base();
  api.preview.mockRejectedValue({ status: 422, code: 'ADDRESS_OUT_OF_SERVICE_AREA', fields: { addressId: 'address-1' } });
  await initialize(api);
  fireEvent.click(screen.getAllByRole('button', { name: '+ Thêm' })[2]);
  const line = screen.getByTestId('counter-booking-cart-line');
  const address = within(line).getByRole('combobox', { name: 'Địa chỉ' });
  fireEvent.change(address, { target: { value: 'address-1' } });
  fireEvent.change(within(line).getByLabelText('Giờ buổi 1'), { target: { value: '14:00' } });
  const message = await within(line).findByText('Rất tiếc, chúng tôi chưa phục vụ địa chỉ này.');
  expect(address).toHaveAttribute('aria-describedby', message.id);
  expect(screen.getByRole('button', { name: 'Đã nhận đủ tiền mặt · Đặt lịch' })).toBeDisabled();
});

test.each(['FAILED', 'CANCELLED', 'EXPIRED'])('UC-96 T12 shows MSG32 for a %s VietQR and allows cash', async status => {
  const api = base();
  api.checkout.mockResolvedValue({ status: 'PENDING', paid: false, receiptId: 'b'.repeat(64),
    checkoutUrl: 'https://pay.payos.vn/web/synthetic-counter' });
  api.paymentStatus = jest.fn().mockResolvedValue({ status });
  await initialize(api);
  fireEvent.click(screen.getAllByRole('button', { name: '+ Thêm' })[0]);
  fireEvent.change(screen.getByRole('combobox', { name: /Có cắn hoặc cào khi bị giữ không/ }), { target: { value: 'NO' } });
  fireEvent.change(screen.getByRole('combobox', { name: /Có bệnh da hoặc vết thương không/ }), { target: { value: 'NO' } });
  fireEvent.click(screen.getByRole('radio', { name: 'VietQR' }));
  const qr = screen.getByRole('button', { name: 'Tạo mã VietQR' });
  await waitFor(() => expect(qr).toBeEnabled());
  fireEvent.click(screen.getByRole('checkbox', { name: /Khách đồng ý chính sách trách nhiệm/ }));
  fireEvent.click(qr);
  fireEvent.click(await screen.findByRole('button', { name: 'Kiểm tra thanh toán VietQR' }));
  expect(await screen.findByText('Thanh toán chưa thành công. Vui lòng thử lại.')).toBeInTheDocument();
  expect(screen.queryByRole('link', { name: 'Mở trang thanh toán VietQR' })).not.toBeInTheDocument();
  await waitFor(() => expect(qr).toBeEnabled());
  fireEvent.click(screen.getByRole('radio', { name: 'Tiền mặt' }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Đã nhận đủ tiền mặt · Đặt lịch' })).toBeEnabled());
});

test('UC-96 T11 draws provider QR text locally with the cart amount and countdown', async () => {
  const api = base();
  const clock = jest.spyOn(Date, 'now').mockReturnValue(new Date('2026-11-28T03:00:00Z').getTime());
  const qrCode = 'synthetic-vietqr-provider-data';
  api.lookup.mockResolvedValue({ customer: { ...customer, pets: [
    { ...customer.pets[0], breedName: undefined, breedCode: 'dog-mixed' },
    { ...customer.pets[1], breedName: undefined, breedCode: 'legacy-cat-code' }
  ] } });
  api.petCatalog.mockResolvedValue({ breeds: [{ code: 'dog-mixed', name: 'Chó lai / chưa xác định', species: 'DOG' }] });
  api.checkout.mockResolvedValue({ status: 'PENDING', paid: false, receiptId: 'a'.repeat(64), qrCode,
    totalVnd: 182500, expiresAt: '2026-11-28T03:15:00Z', checkoutUrl: 'https://pay.payos.vn/web/synthetic-counter' });
  api.paymentStatus = jest.fn().mockResolvedValue({ status: 'PROCESSING' });
  try {
    await initialize(api);
    fireEvent.click(screen.getAllByRole('button', { name: '+ Thêm' })[0]);
    fireEvent.change(screen.getByRole('combobox', { name: /Có cắn hoặc cào khi bị giữ không/ }), { target: { value: 'NO' } });
    fireEvent.change(screen.getByRole('combobox', { name: /Có bệnh da hoặc vết thương không/ }), { target: { value: 'NO' } });
    fireEvent.click(screen.getByRole('radio', { name: 'VietQR' }));
    const button = screen.getByRole('button', { name: 'Tạo mã VietQR' });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(screen.getByRole('checkbox', { name: /Khách đồng ý chính sách trách nhiệm/ }));
    fireEvent.click(button);
    expect(await screen.findByRole('img', { name: 'Mã VietQR thanh toán tại quầy' })).toHaveAttribute('src', 'data:image/png;base64,c3ludGhldGlj');
    expect(QRCode.toDataURL).toHaveBeenCalledWith(qrCode, expect.any(Object));
    expect(screen.getByText('15:00')).toBeVisible();
    expect(screen.getAllByText(/Chó lai \/ chưa xác định/)).toHaveLength(2);
    expect(screen.queryByText(/dog-mixed|legacy-cat-code/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Kiểm tra thanh toán VietQR' })).toHaveClass('pwc-button--primary');
    expect(screen.getByRole('button', { name: 'Huỷ VietQR' })).toHaveClass('pwc-button--secondary');
    expect(within(screen.getByRole('region', { name: 'Thanh toán VietQR' })).getByText(/182[.\s]500/)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Kiểm tra thanh toán VietQR' }));
    await waitFor(() => expect(screen.queryByRole('img', { name: /Mã VietQR/ })).not.toBeInTheDocument());
  } finally {
    clock.mockRestore();
  }
});

test('UC-96 T13 keeps the old QR out of view and requires explicit cash confirmation after reconciliation', async () => {
  const api = base();
  api.checkout.mockResolvedValueOnce({ status: 'PENDING', paid: false, receiptId: 'c'.repeat(64),
    checkoutUrl: 'https://pay.payos.vn/web/synthetic-counter' });
  api.cancelPayment = jest.fn().mockResolvedValue({ status: 'CANCELLED', reconciliationRequired: true });
  api.paymentStatus = jest.fn().mockResolvedValue({ status: 'CANCELLED', vietQrReceived: true });
  await initialize(api);
  fireEvent.click(screen.getAllByRole('button', { name: '+ Thêm' })[0]);
  fireEvent.change(screen.getByRole('combobox', { name: /Có cắn hoặc cào khi bị giữ không/ }), { target: { value: 'NO' } });
  fireEvent.change(screen.getByRole('combobox', { name: /Có bệnh da hoặc vết thương không/ }), { target: { value: 'NO' } });
  fireEvent.click(screen.getByRole('radio', { name: 'VietQR' }));
  const qr = screen.getByRole('button', { name: 'Tạo mã VietQR' });
  await waitFor(() => expect(qr).toBeEnabled());
  fireEvent.click(screen.getByRole('checkbox', { name: /Khách đồng ý chính sách trách nhiệm/ }));
  fireEvent.click(qr);
  fireEvent.click(await screen.findByRole('button', { name: 'Đổi sang tiền mặt' }));
  expect(api.cancelPayment).toHaveBeenCalledWith('c'.repeat(64), { switchToCash: true });
  expect(await screen.findByText(/Mã VietQR cũ chờ đối soát/)).toBeVisible();
  expect(await screen.findByText('Đã nhận chuyển khoản VietQR cho mã cũ. Nếu thu tiền mặt, khoản chuyển khoản sẽ được ghi hoàn cho kế toán.')).toBeVisible();
  expect(api.paymentStatus).toHaveBeenCalledWith('c'.repeat(64));
  expect(screen.queryByRole('link', { name: 'Mở trang thanh toán VietQR' })).not.toBeInTheDocument();
  expect(screen.getByRole('radio', { name: 'VietQR' })).toBeDisabled();
  const cash = screen.getByRole('button', { name: 'Đã nhận đủ tiền mặt · Đặt lịch' });
  await waitFor(() => expect(cash).toBeEnabled());
  expect(api.checkout).toHaveBeenCalledTimes(1);
  fireEvent.click(cash);
  expect(await screen.findByText(/Đã đặt lịch và thu tiền/)).toBeVisible();
  expect(screen.queryByText(/Đã nhận chuyển khoản VietQR cho mã cũ/)).not.toBeInTheDocument();
  expect(api.checkout).toHaveBeenCalledTimes(2);
});

test('ST-BKG-57 shows MSG172 with both distance and max km when preview recheck rejects pickup distance', async () => {
  const api = base();
  api.preview.mockImplementation(async ({ pickup }) => {
    if (pickup.enabled) {
      throw { status: 422, code: 'PICKUP_DISTANCE_EXCEEDED', distanceKm: 11.4, maxKm: 8 };
    }
    return { previewId: 'without-pickup', subtotalVnd: 100000, tierDiscountVnd: 0, pickupFeeVnd: 0, totalVnd: 100000 };
  });
  await initialize(api);
  fireEvent.click(screen.getAllByRole('button', { name: '+ Thêm' })[0]);
  fireEvent.change(screen.getByRole('combobox', { name: /Có cắn hoặc cào khi bị giữ không/ }), { target: { value: 'NO' } });
  fireEvent.change(screen.getByRole('combobox', { name: /Có bệnh da hoặc vết thương không/ }), { target: { value: 'NO' } });
  fireEvent.click(screen.getByRole('radio', { name: /đón và trả tận nhà/i }));
  fireEvent.change(screen.getByRole('combobox', { name: 'Địa chỉ đón' }), { target: { value: 'address-1' } });
  const expected = 'Địa chỉ này cách cửa hàng 11,4 km, quá 8 km. Không thể đón tận nhà; vui lòng mang thú cưng đến cửa hàng.';
  expect(await screen.findByRole('status', { name: expected })).toBeVisible();
});

test('ST3-25 / UC-96 shows MSG21 when customer has an unpaid grooming appointment', async () => {
  const api = base();
  api.preview.mockRejectedValue({ status: 409, code: 'GROOMING_PAYMENT_OUTSTANDING' });
  await initialize(api);
  fireEvent.click(screen.getAllByRole('button', { name: '+ Thêm' })[0]);
  fireEvent.change(screen.getByRole('combobox', { name: /Có cắn hoặc cào khi bị giữ không/ }), { target: { value: 'NO' } });
  fireEvent.change(screen.getByRole('combobox', { name: /Có bệnh da hoặc vết thương không/ }), { target: { value: 'NO' } });
  expect(await screen.findByText('Bạn còn khoản chưa thanh toán cho lịch chăm sóc tại cửa hàng. Vui lòng thanh toán tại cửa hàng trước khi đặt lịch mới.')).toBeVisible();
});

test('CounterBookingPage uses noValidate and inline MSG01 on phone lookup, new customer, and add pet forms', async () => {
  const api = base();
  api.lookup.mockResolvedValueOnce({ customer: null }).mockResolvedValueOnce({ customer });
  render(<CounterBookingPage api={api} initialDate="2026-11-28" initialPhone="" />);
  await screen.findByText('Tắm và vệ sinh thú cưng');

  // Form 1: customer phone search
  const phoneInput = screen.getByLabelText('Số điện thoại');
  const lookupForm = phoneInput.closest('form');
  expect(lookupForm).toHaveAttribute('novalidate');
  fireEvent.click(screen.getByRole('button', { name: 'Tìm khách' }));
  const phoneError = await screen.findByText('Trường này là bắt buộc.');
  expect(phoneInput).toHaveAttribute('aria-invalid', 'true');
  expect(phoneInput).toHaveAttribute('aria-describedby', phoneError.id);
  expect(api.lookup).not.toHaveBeenCalled();

  // Form 2: create new customer
  fireEvent.change(phoneInput, { target: { value: '0912345678' } });
  fireEvent.click(screen.getByRole('button', { name: 'Tìm khách' }));
  const familyInput = await screen.findByLabelText('Họ và tên đệm');
  const givenInput = screen.getByLabelText('Tên');
  const createCustomerForm = familyInput.closest('form');
  expect(createCustomerForm).toHaveAttribute('novalidate');
  fireEvent.click(screen.getByRole('button', { name: 'Tạo hồ sơ khách' }));
  const nameErrors = await within(createCustomerForm).findAllByText('Trường này là bắt buộc.');
  expect(nameErrors).toHaveLength(2);
  expect(familyInput).toHaveAttribute('aria-invalid', 'true');
  expect(givenInput).toHaveAttribute('aria-invalid', 'true');
  expect(api.createCustomer).not.toHaveBeenCalled();

  // Form 3: add pet dialog
  fireEvent.click(screen.getByRole('button', { name: 'Tìm khách' }));
  await screen.findByText(/T\*\*\* T\*\* Lan/);
  fireEvent.click(screen.getByRole('button', { name: /Thêm thú cưng/ }));
  const modal = await screen.findByRole('dialog', { name: 'Thêm thú cưng' });
  const petForm = modal.querySelector('form');
  expect(petForm).toHaveAttribute('novalidate');
  fireEvent.click(within(modal).getByRole('checkbox', { name: 'Đã xác nhận nhu cầu chăm sóc' }));
  fireEvent.click(within(modal).getByRole('button', { name: 'Lưu thú cưng' }));
  const petErrors = await within(modal).findAllByText('Trường này là bắt buộc.');
  expect(petErrors).toHaveLength(3);
  expect(within(modal).getByRole('textbox', { name: 'Tên thú cưng' })).toHaveAttribute('aria-invalid', 'true');
  expect(within(modal).getByRole('combobox', { name: 'Giống' })).toHaveAttribute('aria-invalid', 'true');
  expect(within(modal).getByRole('spinbutton', { name: 'Cân nặng (kg)' })).toHaveAttribute('aria-invalid', 'true');
  expect(api.createPet).not.toHaveBeenCalled();
});

test('ST-BKG-56: CounterBookingPage requires responsibility policy tick before Cash or VietQR checkout, opens /policies/booking in new tab, and shows generic error on 409', async () => {
  const api = base();
  api.checkout
    .mockRejectedValueOnce({ status: 409, code: 'RESPONSIBILITY_POLICY_UNAVAILABLE' })
    .mockResolvedValueOnce({ status: 'PAID', paid: true });
  const { container } = render(<CounterBookingPage api={api} initialDate="2026-11-28" initialPhone="0912345678" />);
  await screen.findByText('Tắm và vệ sinh thú cưng');
  fireEvent.click(screen.getByRole('button', { name: 'Tìm khách' }));
  await screen.findByText(/T\*\*\* T\*\* Lan · hạng Bạc/);
  fireEvent.click(screen.getByRole('checkbox', { name: /Mít/ }));
  fireEvent.click(screen.getAllByRole('button', { name: '+ Thêm' })[0]);
  fireEvent.change(screen.getByRole('combobox', { name: /Có cắn hoặc cào khi bị giữ không/ }), { target: { value: 'NO' } });
  fireEvent.change(screen.getByRole('combobox', { name: /Có bệnh da hoặc vết thương không/ }), { target: { value: 'NO' } });

  const checkbox = screen.getByRole('checkbox', { name: 'Khách đồng ý chính sách trách nhiệm' });
  expect(checkbox).not.toBeChecked();
  const policyLink = screen.getByRole('link', { name: 'chính sách trách nhiệm' });
  expect(policyLink).toHaveAttribute('href', '/policies/booking');
  expect(policyLink).toHaveAttribute('target', '_blank');
  expect(container.textContent).not.toMatch(/\b(GBR-\d+|UC-\d+|MSG\d+)\b/);

  // Unticked + Cash -> blocked with inline MSG01 under checkbox.
  const cashButton = screen.getByRole('button', { name: 'Đã nhận đủ tiền mặt · Đặt lịch' });
  await waitFor(() => expect(cashButton).toBeEnabled());
  fireEvent.click(cashButton);
  const errorNode = await screen.findByText('Trường này là bắt buộc.');
  expect(checkbox).toHaveAttribute('aria-invalid', 'true');
  expect(checkbox).toHaveAttribute('aria-describedby', errorNode.id);
  expect(api.checkout).not.toHaveBeenCalled();

  // Unticked + VietQR -> still blocked without calling API.
  fireEvent.click(screen.getByRole('radio', { name: 'VietQR' }));
  const qrButton = screen.getByRole('button', { name: 'Tạo mã VietQR' });
  await waitFor(() => expect(qrButton).toBeEnabled());
  fireEvent.click(qrButton);
  expect(api.checkout).not.toHaveBeenCalled();

  // Tick checkbox -> clears MSG01; backend 409 RESPONSIBILITY_POLICY_UNAVAILABLE unchecks and shows shared policy error.
  fireEvent.click(checkbox);
  expect(screen.queryByText('Trường này là bắt buộc.')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('radio', { name: 'Tiền mặt' }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Đã nhận đủ tiền mặt · Đặt lịch' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: 'Đã nhận đủ tiền mặt · Đặt lịch' }));
  expect(await screen.findByText('Chính sách trách nhiệm chưa được xuất bản. Bạn chưa thể xác nhận đặt lịch.')).toBeVisible();
  expect(checkbox).not.toBeChecked();
  expect(screen.getByText('1 dịch vụ')).toBeInTheDocument();
  expect(api.checkout).toHaveBeenCalledWith({
    previewId: 'synthetic-preview',
    acceptResponsibilityPolicy: true,
    responsibilityPolicyVersionId: 'booking-v1',
    responsibilityPolicyContentHash: 'hash-v1'
  }, expect.any(String));

  // Re-ticking and succeeding checkout clears cart and resets checkbox.
  fireEvent.click(checkbox);
  fireEvent.click(screen.getByRole('button', { name: 'Đã nhận đủ tiền mặt · Đặt lịch' }));
  expect(await screen.findByText(/Đã đặt lịch và thu tiền/)).toBeVisible();
  expect(screen.getByRole('checkbox', { name: 'Khách đồng ý chính sách trách nhiệm' })).not.toBeChecked();
});

test('ST-BKG-56: 409 RESPONSIBILITY_POLICY_CHANGED unchecks consent, refreshes preview to V2, and re-submits with V2 identity and fresh idempotency key', async () => {
  const api = base();
  api.preview
    .mockResolvedValueOnce({
      previewId: 'preview-v1', subtotalVnd: 150000, tierDiscountVnd: 7500, pickupFeeVnd: 0, totalVnd: 142500,
      responsibilityPolicy: { versionId: 'booking-v1', contentHash: 'hash-v1', effectiveAt: '2026-12-01T00:00:00.000Z' }
    })
    .mockResolvedValue({
      previewId: 'preview-v2', subtotalVnd: 150000, tierDiscountVnd: 7500, pickupFeeVnd: 0, totalVnd: 142500,
      responsibilityPolicy: { versionId: 'booking-v2', contentHash: 'hash-v2', effectiveAt: '2026-12-08T00:00:00.000Z' }
    });
  api.checkout
    .mockRejectedValueOnce({ status: 409, code: 'RESPONSIBILITY_POLICY_CHANGED' })
    .mockResolvedValueOnce({ status: 'PAID', paid: true });

  await initialize(api);
  fireEvent.click(screen.getAllByRole('button', { name: '+ Thêm' })[0]);
  fireEvent.change(screen.getByRole('combobox', { name: /Có cắn hoặc cào khi bị giữ không/ }), { target: { value: 'NO' } });
  fireEvent.change(screen.getByRole('combobox', { name: /Có bệnh da hoặc vết thương không/ }), { target: { value: 'NO' } });

  const cashButton = screen.getByRole('button', { name: 'Đã nhận đủ tiền mặt · Đặt lịch' });
  await waitFor(() => expect(cashButton).toBeEnabled());
  const checkbox = screen.getByRole('checkbox', { name: 'Khách đồng ý chính sách trách nhiệm' });
  fireEvent.click(checkbox);
  fireEvent.click(cashButton);

  expect(await screen.findByText('Chính sách trách nhiệm đã thay đổi. Vui lòng đọc và xác nhận lại.')).toBeVisible();
  await waitFor(() => expect(api.preview).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(cashButton).toBeEnabled());
  expect(checkbox).not.toBeChecked();

  // Re-confirm with V2 policy identity.
  fireEvent.click(checkbox);
  fireEvent.click(cashButton);
  expect(await screen.findByText(/Đã đặt lịch và thu tiền/)).toBeVisible();
  expect(api.checkout).toHaveBeenCalledTimes(2);
  expect(api.checkout.mock.calls[0][0]).toEqual({
    previewId: 'preview-v1', acceptResponsibilityPolicy: true,
    responsibilityPolicyVersionId: 'booking-v1', responsibilityPolicyContentHash: 'hash-v1'
  });
  expect(api.checkout.mock.calls[1][0]).toEqual({
    previewId: 'preview-v2', acceptResponsibilityPolicy: true,
    responsibilityPolicyVersionId: 'booking-v2', responsibilityPolicyContentHash: 'hash-v2'
  });
  expect(api.checkout.mock.calls[1][1]).not.toBe(api.checkout.mock.calls[0][1]);
});

test('ST-BKG-56: 409 RESPONSIBILITY_POLICY_CHANGED blocks paying at stale preview total and shows updated total and time slot before re-consent', async () => {
  const api = base();
  let resolveRefreshedPreview;
  api.slots
    .mockResolvedValueOnce({ slots: ['09:00', '10:00'] })
    .mockResolvedValue({ slots: ['10:00', '11:00'] });
  api.preview
    .mockResolvedValueOnce({
      previewId: 'preview-stale-v1', subtotalVnd: 150000, tierDiscountVnd: 7500, pickupFeeVnd: 40000, totalVnd: 182500,
      responsibilityPolicy: { versionId: 'booking-v1', contentHash: 'hash-v1', effectiveAt: '2026-12-01T00:00:00.000Z' }
    })
    .mockImplementationOnce(() => new Promise(resolve => { resolveRefreshedPreview = resolve; }));
  api.checkout
    .mockRejectedValueOnce({ status: 409, code: 'RESPONSIBILITY_POLICY_CHANGED' })
    .mockResolvedValueOnce({ status: 'PAID', paid: true });

  await initialize(api);
  fireEvent.click(screen.getAllByRole('button', { name: '+ Thêm' })[0]);
  fireEvent.change(screen.getByRole('combobox', { name: /Có cắn hoặc cào khi bị giữ không/ }), { target: { value: 'NO' } });
  fireEvent.change(screen.getByRole('combobox', { name: /Có bệnh da hoặc vết thương không/ }), { target: { value: 'NO' } });

  const cashButton = screen.getByRole('button', { name: 'Đã nhận đủ tiền mặt · Đặt lịch' });
  await waitFor(() => expect(cashButton).toBeEnabled());
  expect(screen.getByText('182.500 đ')).toBeVisible();

  const checkbox = screen.getByRole('checkbox', { name: 'Khách đồng ý chính sách trách nhiệm' });
  fireEvent.click(checkbox);
  fireEvent.click(cashButton);

  // While the refreshed preview is still loading, stale preview is cleared and payment cannot be triggered.
  await waitFor(() => expect(api.checkout).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(resolveRefreshedPreview).toBeDefined());
  expect(cashButton).toBeDisabled();
  expect(checkbox).toBeDisabled();
  expect(checkbox).not.toBeChecked();

  // Resolve refreshed preview with updated total (210.000 đ), shifted slot (10:00), and V2 policy.
  await act(async () => {
    resolveRefreshedPreview({
      previewId: 'preview-fresh-v2', subtotalVnd: 180000, tierDiscountVnd: 10000, pickupFeeVnd: 40000, totalVnd: 210000,
      responsibilityPolicy: { versionId: 'booking-v2', contentHash: 'hash-v2', effectiveAt: '2026-12-08T00:00:00.000Z' }
    });
  });

  await waitFor(() => expect(cashButton).toBeEnabled());
  expect(checkbox).toBeEnabled();
  expect(checkbox).not.toBeChecked();
  expect(screen.getByText('210.000 đ')).toBeVisible();
  expect(screen.getByRole('alert')).toHaveTextContent(
    'Chính sách trách nhiệm đã thay đổi. Vui lòng đọc và xác nhận lại. Tổng tiền mới là 210.000 đ (trước đó 182.500 đ), khung giờ mới là 10:00 (trước đó 09:00).'
  );

  // Staff cannot submit without re-ticking after seeing the updated price/slot.
  fireEvent.click(cashButton);
  expect(api.checkout).toHaveBeenCalledTimes(1);

  // Re-tick and submit -> uses fresh previewId and V2 policy identity, never stale preview-stale-v1.
  fireEvent.click(checkbox);
  fireEvent.click(cashButton);
  expect(await screen.findByText(/Đã đặt lịch và thu tiền/)).toBeVisible();
  expect(api.checkout).toHaveBeenCalledTimes(2);
  expect(api.checkout.mock.calls[1][0]).toEqual({
    previewId: 'preview-fresh-v2',
    acceptResponsibilityPolicy: true,
    responsibilityPolicyVersionId: 'booking-v2',
    responsibilityPolicyContentHash: 'hash-v2'
  });
});

test('GBR-10: CounterBookingPage always displays saved area for "12 phố Huế, Hai Bà Trưng" in visit and pickup address selectors', async () => {
  const api = base();
  api.lookup.mockResolvedValue({
    customer: {
      ...customer,
      addresses: [
        {
          id: 'address-hue',
          label: 'Nhà phố Huế',
          location: '12 phố Huế, Hai Bà Trưng',
          areaName: 'Hà Nội',
          areaCode: 'DISTRICT_HAI_BA_TRUNG'
        }
      ]
    }
  });
  await initialize(api);
  // Add home-care service and check visit address selector
  const addButtons = screen.getAllByRole('button', { name: '+ Thêm' });
  fireEvent.click(addButtons[0]); // Spa (FACILITY) for pickup selector
  fireEvent.click(addButtons[1]); // Home service for home address selector
  const homeSelect = screen.getByLabelText('Địa chỉ');
  expect(within(homeSelect).getByRole('option', { name: 'Nhà phố Huế — 12 phố Huế, Hai Bà Trưng (Hà Nội)' })).toBeInTheDocument();

  // Enable pickup and check pickup address selector
  fireEvent.click(screen.getByRole('radio', { name: /đón và trả tận nhà/i }));
  const pickupSelect = screen.getByRole('combobox', { name: 'Địa chỉ đón' });
  expect(within(pickupSelect).getByRole('option', { name: 'Nhà phố Huế — 12 phố Huế, Hai Bà Trưng (Hà Nội)' })).toBeInTheDocument();
});
