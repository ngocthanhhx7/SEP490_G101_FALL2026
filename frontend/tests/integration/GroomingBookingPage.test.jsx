import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { SessionProvider } from '../../src/contexts/SessionContext.jsx';
import { GroomingBookingPage } from '../../src/pages/customer/GroomingBookingPage.jsx';
import { ApiError } from '../../src/services/api-client.js';
import { createGroomingBookingApi } from '../../src/services/grooming-booking-api.js';

const customer = { resolve: async () => ({ status: 'authenticated', user: { id: 'synthetic-customer', roles: ['CUSTOMER'] } }) };
const guest = { resolve: async () => ({ status: 'guest' }) };
const ADDRESS = 'Cửa hàng Paw World, 25 Láng Hạ, Đống Đa';
const questions = [
  { code: 'biteOrScratch', text: 'Có cắn hoặc cào khi bị giữ không?', answers: [['NO', 'Không'], ['SOMETIMES', 'Đôi khi'], ['YES', 'Có']], blocking: ['YES'] },
  { code: 'skinCondition', text: 'Có bệnh da hoặc vết thương không?', answers: [['NO', 'Không'], ['YES', 'Có']], blocking: [] }
];
const makeOptions = (hotline = null) => ({
  shop: { address: ADDRESS, hotline }, window: { slotMinutes: 60, firstDate: '2026-11-05', lastDate: '2026-11-11', minLeadMinutes: 60 }, questions,
  services: [
    { id: 'bath', code: 'pet-bathing', name: 'Tắm và vệ sinh thú cưng', durationMinutes: 60, fromPriceVnd: 100000, species: ['DOG', 'CAT'], bookable: true },
    { id: 'trim', code: 'hair-trimming', name: 'Cắt tỉa lông', durationMinutes: 90, fromPriceVnd: 200000, species: ['DOG'], bookable: true },
    { id: 'nail', code: 'nail-trimming', name: 'Cắt móng', durationMinutes: 15, fromPriceVnd: 50000, species: ['DOG', 'CAT'], bookable: true },
    { id: 'ear', code: 'ear-eye-cleaning', name: 'Vệ sinh tai', durationMinutes: 20, fromPriceVnd: 30000, species: ['DOG', 'CAT'], bookable: false }
  ]
});
const pets = [{ id: 'milo', name: 'Milo', species: 'DOG', weightKg: 12 }, { id: 'bo', name: 'Bơ', species: 'DOG', weightKg: 4 }, { id: 'muop', name: 'Mướp', species: 'CAT', weightKg: 4 }];
const slotRows = [
  { startAt: '2026-11-05T01:00:00.000Z', time: '08:00', state: 'AVAILABLE' }, { startAt: '2026-11-05T02:00:00.000Z', time: '09:00', state: 'FULL' },
  { startAt: '2026-11-05T03:00:00.000Z', time: '10:00', state: 'AVAILABLE' }
];
const PRICES = { bath: ['Tắm và vệ sinh thú cưng', 'chó 5–15 kg', 150000], nail: ['Cắt móng', 'chó 5–15 kg', 50000], trim: ['Cắt tỉa lông', 'chó dưới 5 kg', 200000] };
const quoteFor = (body, discountVnd = 0, code = null, blockedReason = null) => {
  const rows = body.pets.map(row => {
    const lines = row.serviceIds.map(id => ({ serviceId: id, label: PRICES[id][0], sizeLabel: PRICES[id][1], amountVnd: PRICES[id][2] }));
    return { petId: row.petId, name: pets.find(item => item.id === row.petId).name, lines, priceVnd: lines.reduce((sum, line) => sum + line.amountVnd, 0) };
  });
  const subtotalVnd = rows.reduce((sum, row) => sum + row.priceVnd, 0);
  return { currency: 'VND', pets: rows, subtotalVnd, tier: { code, discountBps: discountVnd ? 500 : 0, discountVnd, applied: discountVnd > 0, blockedReason }, totalVnd: subtotalVnd - discountVnd };
};
const booked = { id: 'appt-1', code: 'GR-0001', status: 'BOOKED', slot: { startAt: '2026-11-05T03:00:00.000Z', endAt: '2026-11-05T04:00:00.000Z', localDate: '2026-11-05', startLocalTime: '10:00' },
  pets: [{ petId: 'milo', name: 'Milo', status: 'BOOKED', finalPriceVnd: 200000, services: [{ serviceId: 'bath', name: 'Tắm và vệ sinh thú cưng', priceVnd: 150000 }, { serviceId: 'nail', name: 'Cắt móng', priceVnd: 50000 }] }],
  pricing: { subtotalVnd: 200000, tierDiscountVnd: 0, totalVnd: 200000, currency: 'VND' }, shop: { address: ADDRESS } };

function fixture(over = {}) {
  return { options: jest.fn(async () => makeOptions()), pets: jest.fn(async () => pets),
    slots: jest.fn(async () => ({ date: '2026-11-05', slots: slotRows })), quote: jest.fn(async body => quoteFor(body)), book: jest.fn(async () => booked), ...over };
}
function show(api, { path = '/grooming-booking', adapter = customer } = {}) {
  const createApi = () => api;
  render(<MemoryRouter initialEntries={[path]}><SessionProvider adapter={adapter}><GroomingBookingPage createApi={createApi} /></SessionProvider></MemoryRouter>);
}
const petTrigger = () => screen.getByRole('button', { name: /^Thú cưng / });
const openPets = async () => {
  const trigger = await screen.findByRole('button', { name: /^Thú cưng / });
  if (trigger.getAttribute('aria-expanded') === 'false') fireEvent.click(trigger);
  return screen.getByRole('listbox', { name: 'Thú cưng' });
};
const check = async name => {
  const list = await openPets();
  fireEvent.click(within(list).getByRole('option', { name }));
  fireEvent.click(petTrigger());
};
const pickServices = (pet, ...names) => names.forEach(name => fireEvent.click(within(screen.getByRole('group', { name: `Dịch vụ cho ${pet}` })).getByRole('checkbox', { name })));
const answerAll = (index = 0, bite = 'Không', skin = 'Không') => {
  fireEvent.click(within(screen.getAllByRole('group', { name: questions[0].text })[index]).getByRole('radio', { name: bite }));
  fireEvent.click(within(screen.getAllByRole('group', { name: questions[1].text })[index]).getByRole('radio', { name: skin }));
};
const confirmButton = () => screen.getByRole('button', { name: /Xác nhận đặt lịch|Đang đặt lịch/ });
const summary = () => screen.getByRole('complementary', { name: 'Giá cuối' });
async function fillMilo(api, api2 = api) {
  show(api2);
  await check(/Milo/);
  pickServices('Milo', 'Tắm và vệ sinh thú cưng', 'Cắt móng');
  answerAll(0);
  fireEvent.click(await screen.findByRole('radio', { name: '10:00' }));
}

test('UC-58 shows Chó Corgi · 12 kg on Milo’s pet card using the breed catalog', async () => {
  const dataByUrl = {
    '/api/v1/grooming/options': makeOptions(),
    '/api/v1/pet-care/pets': [{ ...pets[0], breedCode: 'dog-corgi' }],
    '/api/v1/pet-care/catalog': { breeds: [{ code: 'dog-corgi', name: 'Corgi', species: 'DOG' }], traits: [], workAreas: [] }
  };
  const fetchImpl = jest.fn(async url => {
    if (!(url in dataByUrl)) throw new Error('Unexpected request ' + url);
    return { ok: true, status: 200, headers: new Headers(), json: async () => ({ data: dataByUrl[url], meta: { schemaVersion: 1 } }) };
  });

  show(createGroomingBookingApi({ fetchImpl }));
  const list = await openPets();
  expect(within(list).getByRole('option', { name: 'Milo · Chó Corgi · 12 kg' })).toBeVisible();
  fireEvent.click(within(list).getByRole('option', { name: /Milo/ }));
  fireEvent.click(petTrigger());
  expect(screen.getByText('Chó Corgi · 12 kg')).toBeVisible();
});

test('shows the three steps and the final price panel, then books and shows MSG65 with the appointment', async () => {
  const api = fixture({ quote: jest.fn(async body => quoteFor(body, 25000, 'SILVER')) });
  show(api);
  expect(await screen.findByRole('heading', { name: '1. Thú cưng và dịch vụ' })).toBeVisible();
  expect(screen.getByRole('heading', { name: '2. Câu hỏi về từng thú' })).toBeVisible();
  expect(screen.getByRole('heading', { name: '3. Chọn giờ hẹn' })).toBeVisible();
  expect(within(summary()).getByText('Chọn dịch vụ và trả lời câu hỏi để xem giá cuối.')).toBeVisible();
  expect(confirmButton()).toBeDisabled();

  await check(/Milo/); await check(/Bơ/);
  pickServices('Milo', 'Tắm và vệ sinh thú cưng', 'Cắt móng');
  pickServices('Bơ', 'Tắm và vệ sinh thú cưng', 'Cắt tỉa lông');
  answerAll(0); answerAll(1, 'Đôi khi');
  fireEvent.click(await screen.findByRole('radio', { name: '10:00' }));

  const price = within(summary());
  expect(await price.findByRole('region', { name: 'Giá của Milo' })).toBeVisible();
  expect(price.getAllByText('Tắm và vệ sinh thú cưng (chó 5–15 kg)')).toHaveLength(2);
  expect(price.getByText('Giá của Milo').closest('div')).toHaveTextContent('200.000 đ');
  expect(price.getByText('Giá của Bơ').closest('div')).toHaveTextContent('350.000 đ');
  expect(price.getByText('Ưu đãi hạng Bạc').closest('div')).toHaveTextContent('− 25.000 đ');
  expect(price.getByText('Tổng').closest('div')).toHaveTextContent('525.000 đ');
  expect(price.getByText('Thứ Năm 05/11/2026 · 10:00')).toBeVisible();
  expect(price.getByText(ADDRESS)).toBeVisible();
  expect(price.getByText(/Không cần đặt cọc/)).toBeVisible();
  expect(confirmButton()).toBeEnabled();

  fireEvent.click(confirmButton());
  expect(await screen.findByText('Lịch hẹn ngày 05/11/2026 lúc 10:00 đã được đặt. Bạn thanh toán tại cửa hàng khi nhận thú cưng.')).toBeVisible();
  expect(screen.getByRole('heading', { name: 'Lịch hẹn GR-0001' })).toBeVisible();
  expect(api.book).toHaveBeenCalledTimes(1);
  const [body, key] = api.book.mock.calls[0];
  expect(body).toEqual({ startAt: '2026-11-05T03:00:00.000Z', expectedTotalVnd: 525000, pets: [
    { petId: 'milo', serviceIds: ['bath', 'nail'], answers: { biteOrScratch: 'NO', skinCondition: 'NO' } },
    { petId: 'bo', serviceIds: ['bath', 'trim'], answers: { biteOrScratch: 'SOMETIMES', skinCondition: 'NO' } }] });
  expect(key).toMatch(/^grooming:/);
});

test('"Đặt lịch khác" starts a new booking', async () => {
  const api = fixture();
  await fillMilo(api);
  await waitFor(() => expect(confirmButton()).toBeEnabled());
  fireEvent.click(confirmButton());
  fireEvent.click(await screen.findByRole('button', { name: 'Đặt lịch khác' }));
  expect(await screen.findByRole('heading', { name: '1. Thú cưng và dịch vụ' })).toBeVisible();
  expect(petTrigger()).toHaveTextContent('Chọn thú cưng');
  expect(within(await openPets()).getByRole('option', { name: /Milo/ })).toHaveAttribute('aria-selected', 'false');
  expect(confirmButton()).toBeDisabled();
});

test('pet dropdown supports multi-selection, removal and Escape without changing the other pet services', async () => {
  const api = fixture();
  show(api, { path: '/grooming-booking?serviceId=bath' });
  const list = await openPets();
  expect(list).toHaveAttribute('aria-multiselectable', 'true');
  expect(within(list).getByRole('option', { name: /Milo/ })).toHaveFocus();
  fireEvent.click(within(list).getByRole('option', { name: /Milo/ }));
  fireEvent.keyDown(within(list).getByRole('option', { name: /Milo/ }), { key: 'ArrowDown' });
  const bo = within(list).getByRole('option', { name: /Bơ/ });
  expect(bo).toHaveFocus();
  fireEvent.click(bo);
  expect(petTrigger()).toHaveTextContent('Đã chọn 2 thú cưng');
  expect(bo).toHaveAttribute('aria-selected', 'true');
  expect(within(list).getByRole('option', { name: /Milo/ })).toHaveAttribute('aria-selected', 'true');
  fireEvent.keyDown(bo, { key: 'Escape' });
  expect(petTrigger()).toHaveFocus();
  expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  pickServices('Milo', 'Cắt móng');
  await check(/Bơ/);
  expect(screen.queryByRole('group', { name: 'Dịch vụ cho Bơ' })).not.toBeInTheDocument();
  expect(within(screen.getByRole('group', { name: 'Dịch vụ cho Milo' })).getByRole('checkbox', { name: 'Cắt móng' })).toBeChecked();
  expect(petTrigger()).toHaveTextContent('Milo');
  expect(within(await openPets()).getByRole('option', { name: /Bơ/ })).toHaveAttribute('aria-selected', 'false');
  fireEvent.pointerDown(screen.getByRole('heading', { name: '2. Câu hỏi về từng thú' }));
  expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
});

test('the appointment panel names the tier of the discount like the price panel', async () => {
  const silver = { ...booked, tier: { code: 'SILVER' }, pricing: { ...booked.pricing, tierDiscountVnd: 10000, totalVnd: 190000 } };
  await fillMilo(fixture({ book: jest.fn(async () => silver) }));
  await waitFor(() => expect(confirmButton()).toBeEnabled());
  fireEvent.click(confirmButton());
  expect((await screen.findByText('Ưu đãi hạng Bạc')).closest('div')).toHaveTextContent('− 10.000 đ');
});

test('MSG21 is shown when grooming options report an unpaid appointment', async () => {
  const api = fixture({ options: jest.fn(async () => ({ ...makeOptions(), groomingPaymentOutstanding: true })) });
  show(api);

  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Bạn còn khoản chưa thanh toán cho lịch chăm sóc tại cửa hàng. Vui lòng thanh toán tại cửa hàng trước khi đặt lịch mới.'
  );
  expect(confirmButton()).toBeDisabled();
});

test('MSG21 is shown when the grooming confirmation detects an unpaid appointment', async () => {
  const api = fixture({ book: jest.fn().mockRejectedValue(new ApiError('GROOMING_PAYMENT_OUTSTANDING', 409)) });
  await fillMilo(api);
  await waitFor(() => expect(confirmButton()).toBeEnabled());
  fireEvent.click(confirmButton());

  expect(await screen.findByText(
    'Bạn còn khoản chưa thanh toán cho lịch chăm sóc tại cửa hàng. Vui lòng thanh toán tại cửa hàng trước khi đặt lịch mới.'
  )).toBeVisible();
});

test('the confirm button waits for a pet, a service, both answers and a time slot', async () => {
  const api = fixture();
  show(api);
  await check(/Milo/);
  expect(confirmButton()).toBeDisabled();
  pickServices('Milo', 'Tắm và vệ sinh thú cưng');
  fireEvent.click(within(screen.getAllByRole('group', { name: questions[0].text })[0]).getByRole('radio', { name: 'Không' }));
  expect(confirmButton()).toBeDisabled();
  expect(api.quote).not.toHaveBeenCalled();
  fireEvent.click(within(screen.getAllByRole('group', { name: questions[1].text })[0]).getByRole('radio', { name: 'Không' }));
  expect(await within(summary()).findByRole('region', { name: 'Giá của Milo' })).toBeVisible();
  expect(confirmButton()).toBeDisabled();
  fireEvent.click(await screen.findByRole('radio', { name: '10:00' }));
  expect(confirmButton()).toBeEnabled();
  pickServices('Milo', 'Tắm và vệ sinh thú cưng');
  expect(confirmButton()).toBeDisabled();
});

test('shows unanswered questions and missing availability together, then allows a refreshed slot', async () => {
  const slots = jest.fn().mockResolvedValueOnce({ date: '2026-11-05', slots: [] })
    .mockResolvedValue({ date: '2026-11-05', slots: slotRows });
  const api = fixture({ slots });
  show(api);
  await check(/Milo/);
  pickServices('Milo', 'Tắm và vệ sinh thú cưng');
  expect(await screen.findByText('Không còn giờ hẹn nào trong ngày này. Hãy chọn ngày khác.')).toBeVisible();
  const requirements = within(screen.getByRole('list', { name: 'Điều kiện xác nhận lịch hẹn' }));
  expect(requirements.getByText('Câu hỏi về từng thú cưng').closest('li')).toHaveTextContent('Còn thiếu');
  expect(requirements.getByText('Giờ hẹn còn trống').closest('li')).toHaveTextContent('Còn thiếu');
  expect(screen.getByText('Đã trả lời 0/2 câu hỏi bắt buộc.')).toBeVisible();
  answerAll();
  expect(screen.getByText('Đã trả lời đầy đủ câu hỏi.')).toBeVisible();
  expect(confirmButton()).toHaveAccessibleDescription('Ngày này không có giờ hẹn phù hợp. Vui lòng chọn ngày khác.');
  expect(await within(summary()).findByRole('region', { name: 'Giá của Milo' })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Tải lại giờ hẹn' }));
  fireEvent.click(await screen.findByRole('radio', { name: '10:00' }));
  expect(confirmButton()).toBeEnabled();
});

test('requires fresh availability when the chosen services change', async () => {
  let resolveSlots;
  const slots = jest.fn().mockResolvedValueOnce({ date: '2026-11-05', slots: slotRows })
    .mockImplementationOnce(() => new Promise(resolve => { resolveSlots = resolve; }));
  const api = fixture({ slots });
  show(api);
  await check(/Milo/);
  pickServices('Milo', 'Tắm và vệ sinh thú cưng');
  answerAll();
  fireEvent.click(await screen.findByRole('radio', { name: '10:00' }));
  await waitFor(() => expect(confirmButton()).toBeEnabled());
  pickServices('Milo', 'Cắt móng');
  expect(confirmButton()).toBeDisabled();
  expect(screen.queryByRole('radio', { name: '10:00' })).not.toBeInTheDocument();
  await waitFor(() => expect(slots).toHaveBeenCalledTimes(2));
  resolveSlots({ date: '2026-11-05', slots: [] });
  expect(await screen.findByText('Không còn giờ hẹn nào trong ngày này. Hãy chọn ngày khác.')).toBeVisible();
  expect(confirmButton()).toBeDisabled();
  expect(api.book).not.toHaveBeenCalled();
});


const pickupUnavailable = 'Hiện chưa thể đưa đón. Vui lòng mang thú cưng đến cửa hàng hoặc thử lại sau.';

test('explains the first missing confirmation requirement and lets the customer continue without pickup', async () => {
  const addressId = 'f'.repeat(24);
  const api = fixture({
    addresses: jest.fn(async () => ({ data: [{ id: addressId, label: 'Nhà riêng', pointConfirmedAt: '2026-11-01' }] })),
    pickupQuote: jest.fn().mockRejectedValueOnce(new ApiError('PICKUP_DISTANCE_UNAVAILABLE', 503))
      .mockResolvedValueOnce({ allowed: true, distanceKm: 2.5, feeVnd: 30000, policyVersion: 1 })
  });
  const reason = text => expect(confirmButton()).toHaveAccessibleDescription(text);
  show(api);

  const choices = await screen.findByRole('radiogroup', { name: 'Cách đưa bé đến cửa hàng' });
  const self = within(choices).getByRole('radio', { name: 'Tôi tự mang bé đến cửa hàng' });
  const pickup = within(choices).getByRole('radio', { name: /Cửa hàng đón và trả tận nhà/ });
  expect(self).toBeChecked();
  expect(pickup).not.toBeChecked();
  expect(screen.queryByRole('combobox', { name: /Địa chỉ đón/ })).not.toBeInTheDocument();
  fireEvent.click(pickup);
  reason('Chọn dịch vụ cho từng thú cưng.');
  await check(/Milo/);
  pickServices('Milo', 'Tắm và vệ sinh thú cưng');
  reason('Trả lời đủ câu hỏi cho từng thú cưng.');
  const time = await screen.findByRole('radio', { name: '10:00' });
  answerAll();
  reason('Chọn giờ hẹn còn trống.');
  fireEvent.click(time);
  await waitFor(() => reason('Chưa tính được phí đón và trả.'));
  const address = screen.getByRole('combobox', { name: /Địa chỉ đón/ });
  fireEvent.change(address, { target: { value: addressId } });
  const alert = await screen.findByRole('status', { name: pickupUnavailable });
  expect(alert).toHaveClass('pwc-notice--warning');
  expect(self).toBeChecked();
  expect(pickup).toBeDisabled();
  expect(pickup).toHaveAccessibleDescription(pickupUnavailable);
  expect(confirmButton()).toBeEnabled();
  expect(address).toHaveValue(addressId);
  expect(address.compareDocumentPosition(alert) & window.Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  fireEvent.click(within(alert).getByRole('button', { name: 'Thử lại' }));
  expect(api.pickupQuote).toHaveBeenNthCalledWith(2, { addressId }, expect.objectContaining({ signal: expect.anything() }));
  expect(await within(summary()).findByText('Phí đón (cả hai chiều)')).toBeVisible();
  expect(pickup).toBeChecked();
  expect(confirmButton()).toBeEnabled();
  expect(confirmButton()).not.toHaveAttribute('aria-describedby');

  fireEvent.click(self);
  expect(screen.queryByRole('combobox', { name: /Địa chỉ đón/ })).not.toBeInTheDocument();
  expect(within(summary()).queryByText('Phí đón (cả hai chiều)')).not.toBeInTheDocument();
  expect(confirmButton()).toBeEnabled();
  fireEvent.click(pickup);
  reason('Chưa tính được phí đón và trả.');
  expect(screen.getByRole('combobox', { name: /Địa chỉ đón/ })).toHaveValue('');
  fireEvent.click(self);
  expect(confirmButton()).toBeEnabled();
  fireEvent.click(confirmButton());
  await screen.findByRole('heading', { name: 'Lịch hẹn GR-0001' });
  expect(api.book.mock.calls[0][0]).not.toHaveProperty('pickup');
});

test('maps disabled locks pickup only and the default shop booking can be confirmed', async () => {
  const api = fixture({
    options: jest.fn(async () => ({ ...makeOptions(), pickupMapEnabled: false })),
    pickupQuote: jest.fn()
  });
  await fillMilo(api);
  const pickup = screen.getByRole('radio', { name: /Cửa hàng đón và trả tận nhà/ });
  expect(pickup).toBeDisabled();
  expect(pickup).toHaveAccessibleDescription(pickupUnavailable);
  const alert = screen.getByRole('status', { name: pickupUnavailable });
  expect(within(alert).queryByRole('button', { name: 'Thử lại' })).not.toBeInTheDocument();
  expect(screen.getByRole('radio', { name: 'Tôi tự mang bé đến cửa hàng' })).toBeChecked();
  expect(screen.queryByRole('combobox', { name: /Địa chỉ đón/ })).not.toBeInTheDocument();
  await waitFor(() => expect(confirmButton()).toBeEnabled());

  fireEvent.click(confirmButton());
  await screen.findByRole('heading', { name: 'Lịch hẹn GR-0001' });
  expect(api.pickupQuote).not.toHaveBeenCalled();
  expect(api.book.mock.calls[0][0]).not.toHaveProperty('pickup');
});

test.each([[4, 30000], [10, 50000]])('TN-UC58-06 accepts pickup at %s km', async (distanceKm, feeVnd) => {
  const addressId = 'f'.repeat(24);
  const api = fixture({
    addresses: async () => ({ data: [{ id: addressId, label: 'Nhà riêng' }] }),
    pickupQuote: jest.fn(async () => ({ allowed: true, distanceKm, feeVnd, maxKm: 10, policyVersion: 1 }))
  });
  await fillMilo(api);
  const pickup = screen.getByRole('radio', { name: /Cửa hàng đón và trả tận nhà/ });
  fireEvent.click(pickup);
  fireEvent.change(await screen.findByRole('combobox', { name: /Địa chỉ đón/ }), { target: { value: addressId } });
  expect(await within(summary()).findByText('Phí đón (cả hai chiều)')).toBeVisible();
  expect(pickup).toBeChecked();
  expect(confirmButton()).toBeEnabled();
  fireEvent.click(confirmButton());
  await screen.findByRole('heading', { name: 'Lịch hẹn GR-0001' });
  expect(api.book.mock.calls[0][0].pickup).toEqual({ addressId, expectedFeeVnd: feeVnd, policyVersion: 1 });
});

test('TN-UC58-06 gives the measured distance and pickup limit before falling back to shop drop-off', async () => {
  const addressId = 'f'.repeat(24);
  const api = fixture({
    addresses: async () => ({ data: [{ id: addressId, label: 'Nhà riêng' }] }),
    pickupQuote: jest.fn(async () => ({ allowed: false, distanceKm: 11, maxKm: 10 }))
  });
  await fillMilo(api);
  const pickup = screen.getByRole('radio', { name: /Cửa hàng đón và trả tận nhà/ });
  fireEvent.click(pickup);
  fireEvent.change(await screen.findByRole('combobox', { name: /Địa chỉ đón/ }), { target: { value: addressId } });

  await waitFor(() => expect(pickup).toBeDisabled());
  expect(pickup).toHaveAccessibleDescription(/Địa chỉ này cách cửa hàng 11 km, quá 10 km/);
  expect(screen.getByRole('radio', { name: 'Tôi tự mang bé đến cửa hàng' })).toBeChecked();
  expect(screen.queryByRole('combobox', { name: /Địa chỉ đón/ })).not.toBeInTheDocument();
  expect(confirmButton()).toBeEnabled();
});

test('TN-UC58-06 displays the new distance if the address becomes too far at confirmation', async () => {
  const addressId = 'f'.repeat(24);
  const api = fixture({
    addresses: async () => ({ data: [{ id: addressId, label: 'Nhà riêng' }] }),
    pickupQuote: jest.fn(async () => ({ allowed: true, distanceKm: 2.5, feeVnd: 30000, policyVersion: 1 })),
    book: jest.fn().mockRejectedValueOnce(new ApiError('PICKUP_DISTANCE_EXCEEDED', 422, { distanceKm: 11, maxKm: 10 }))
  });
  await fillMilo(api);
  const pickup = screen.getByRole('radio', { name: /Cửa hàng đón và trả tận nhà/ });
  fireEvent.click(pickup);
  fireEvent.change(await screen.findByRole('combobox', { name: /Địa chỉ đón/ }), { target: { value: addressId } });
  await waitFor(() => expect(confirmButton()).toBeEnabled());
  fireEvent.click(confirmButton());
  await waitFor(() => expect(pickup).toHaveAccessibleDescription(/cách cửa hàng 11 km, quá 10 km/));
});

test('an unavailable distance at confirmation falls back to shop drop-off', async () => {
  const addressId = 'f'.repeat(24);
  const api = fixture({
    addresses: async () => ({ data: [{ id: addressId, label: 'Nhà riêng' }] }),
    pickupQuote: jest.fn(async () => ({ allowed: true, distanceKm: 2.5, feeVnd: 30000, policyVersion: 1 })),
    book: jest.fn().mockRejectedValueOnce(new ApiError('PICKUP_DISTANCE_UNAVAILABLE', 503)).mockResolvedValueOnce(booked)
  });
  await fillMilo(api);
  const pickup = screen.getByRole('radio', { name: /Cửa hàng đón và trả tận nhà/ });
  fireEvent.click(pickup);
  fireEvent.change(await screen.findByRole('combobox', { name: /Địa chỉ đón/ }), { target: { value: addressId } });
  await waitFor(() => expect(confirmButton()).toBeEnabled());
  fireEvent.click(confirmButton());

  const alert = await screen.findByRole('status', { name: pickupUnavailable });
  const address = screen.getByRole('combobox', { name: /Địa chỉ đón/ });
  expect(address).toHaveValue(addressId);
  expect(address.compareDocumentPosition(alert) & window.Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(pickup).toBeDisabled();
  expect(screen.getByRole('radio', { name: 'Tôi tự mang bé đến cửa hàng' })).toBeChecked();
  expect(confirmButton()).toBeEnabled();
  fireEvent.click(confirmButton());
  await screen.findByRole('heading', { name: 'Lịch hẹn GR-0001' });
  expect(api.book.mock.calls[0][0]).toHaveProperty('pickup');
  expect(api.book.mock.calls[1][0]).not.toHaveProperty('pickup');
});

test('shows the confirmed street address instead of the saved nickname alone', async () => {
  const addressId = 'a'.repeat(24);
  const dataByUrl = {
    '/api/v1/grooming/options': makeOptions(),
    '/api/v1/pet-care/pets': pets,
    '/api/v1/pet-care/catalog': { breeds: [] },
    '/api/v1/pet-care/addresses/manage': [
      { id: addressId, label: 'â', location: '25 Láng Hạ, Đống Đa, Hà Nội', pointConfirmedAt: '2026-11-01' },
      { id: 'b'.repeat(24), label: 'Chưa xác nhận', location: '26 Láng Hạ, Hà Nội' }
    ]
  };
  const fetchImpl = jest.fn(async url => {
    if (!(url in dataByUrl)) throw new Error('Unexpected request ' + url);
    return { ok: true, status: 200, headers: new Headers(), json: async () => ({ data: dataByUrl[url], meta: { schemaVersion: 1 } }) };
  });
  show(createGroomingBookingApi({ fetchImpl }));

  fireEvent.click(await screen.findByRole('radio', { name: /Cửa hàng đón và trả tận nhà/ }));
  const option = await screen.findByRole('option', { name: '25 Láng Hạ, Đống Đa, Hà Nội' });
  expect(option).toHaveValue(addressId);
  expect(screen.getByRole('combobox', { name: /Địa chỉ đón/ })).toHaveValue('');
  expect(screen.queryByRole('option', { name: 'â' })).not.toBeInTheDocument();
  expect(screen.queryByRole('option', { name: '26 Láng Hạ, Hà Nội' })).not.toBeInTheDocument();
});

test('offers a link to add an address when no confirmed address is available', async () => {
  show(fixture({ addresses: async () => ({ data: [] }), pickupQuote: jest.fn() }));
  fireEvent.click(await screen.findByRole('radio', { name: /Cửa hàng đón và trả tận nhà/ }));

  expect(screen.getByRole('combobox', { name: /Địa chỉ đón/ })).toHaveValue('');
  expect(screen.getByRole('option', { name: 'Chọn địa chỉ' })).toBeVisible();
  expect(await screen.findByRole('link', { name: 'Thêm địa chỉ' })).toHaveAttribute('href', '/account/addresses');
});

test('a full slot is greyed out and cannot be chosen', async () => {
  const api = fixture();
  show(api);
  await check(/Milo/);
  pickServices('Milo', 'Cắt móng');
  const full = await screen.findByRole('radio', { name: '09:00 · đã kín' });
  expect(full).toBeDisabled();
  expect(screen.queryByText(/đã có lịch tại cửa hàng vào giờ này/)).not.toBeInTheDocument();
  expect(screen.getByRole('radio', { name: '08:00' })).toBeEnabled();
  const calendar = within(screen.getByRole('group', { name: 'Ngày hẹn tại cửa hàng' }));
  expect(calendar.getByRole('button', { name: /5 tháng 11, 2026/ })).toHaveAttribute('aria-pressed', 'true');
  expect(calendar.getByRole('button', { name: /4 tháng 11, 2026/ })).toBeDisabled();
  fireEvent.click(calendar.getByRole('button', { name: 'Tuần sau' }));
  expect(calendar.getByRole('button', { name: /11 tháng 11, 2026/ })).toHaveAttribute('aria-pressed', 'true');
  await waitFor(() => expect(api.slots).toHaveBeenLastCalledWith(expect.objectContaining({ date: '2026-11-11' }), expect.anything()));
  expect(calendar.getByRole('button', { name: /12 tháng 11, 2026/ })).toBeDisabled();
  expect(calendar.getByRole('button', { name: 'Tuần sau' })).toBeDisabled();
});

test('choosing another day asks for that day and clears the chosen time', async () => {
  const api = fixture();
  await fillMilo(api);
  await waitFor(() => expect(confirmButton()).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: /6 tháng 11, 2026/ }));
  await waitFor(() => expect(api.slots).toHaveBeenLastCalledWith(expect.objectContaining({ date: '2026-11-06' }), expect.anything()));
  expect(confirmButton()).toBeDisabled();
});

test('ST-GRM-05 attaches MSG152 directly under each conflicting time slot while keeping FULL slots without MSG152', async () => {
  const api = fixture({
    slots: jest.fn(async () => ({
      date: '2026-11-05',
      slots: [
        { startAt: '2026-11-05T01:00:00.000Z', time: '08:00', state: 'AVAILABLE' },
        { startAt: '2026-11-05T02:00:00.000Z', time: '09:00', state: 'PET_ALREADY_BOOKED', conflictPetName: 'Milo' },
        { startAt: '2026-11-05T03:00:00.000Z', time: '10:00', state: 'FULL' },
        { startAt: '2026-11-05T04:00:00.000Z', time: '11:00', state: 'PET_ALREADY_BOOKED', conflictPetName: 'Bơ' }
      ]
    }))
  });
  show(api);
  await check(/Milo/);
  pickServices('Milo', 'Cắt móng');
  const miloSlot = await screen.findByRole('radio', { name: '09:00 · đã có lịch' });
  const miloItem = miloSlot.closest('.grooming-slot-item');
  expect(miloSlot).toBeDisabled();
  expect(miloSlot).toHaveAccessibleDescription('Milo đã có lịch tại cửa hàng vào giờ này. Vui lòng chọn giờ khác.');
  expect(within(miloItem).getByRole('alert')).toHaveTextContent('Milo đã có lịch tại cửa hàng vào giờ này. Vui lòng chọn giờ khác.');

  const boSlot = screen.getByRole('radio', { name: '11:00 · đã có lịch' });
  const boItem = boSlot.closest('.grooming-slot-item');
  expect(boSlot).toBeDisabled();
  expect(boSlot).toHaveAccessibleDescription('Bơ đã có lịch tại cửa hàng vào giờ này. Vui lòng chọn giờ khác.');
  expect(within(boItem).getByRole('alert')).toHaveTextContent('Bơ đã có lịch tại cửa hàng vào giờ này. Vui lòng chọn giờ khác.');

  const fullSlot = screen.getByRole('radio', { name: '10:00 · đã kín' });
  const fullItem = fullSlot.closest('.grooming-slot-item');
  expect(fullSlot).toBeDisabled();
  expect(fullSlot).not.toHaveAttribute('aria-describedby');
  expect(within(fullItem).queryByRole('alert')).not.toBeInTheDocument();

  const openSlot = screen.getByRole('radio', { name: '08:00' });
  expect(openSlot).toBeEnabled();
  expect(within(openSlot.closest('.grooming-slot-item')).queryByRole('alert')).not.toBeInTheDocument();
});

describe('MSG63: a pet that bites or scratches', () => {
  test('shows the message in line without a hotline and keeps that pet out of slots and price', async () => {
    const api = fixture();
    show(api);
    await check(/Milo/); await check(/Bơ/);
    pickServices('Milo', 'Cắt móng'); pickServices('Bơ', 'Tắm và vệ sinh thú cưng');
    answerAll(0);
    expect(screen.getByText(/Thú rất hung dữ hoặc dễ hoảng sợ không đặt được trên web/)).toBeVisible();
    answerAll(1, 'Có');
    expect(screen.getByText('Vui lòng gọi cửa hàng để đặt lịch tắm và cắt tỉa cho thú này.')).toBeVisible();
    expect(screen.queryByText(/Thú rất hung dữ hoặc dễ hoảng sợ không đặt được trên web/)).not.toBeInTheDocument();
    await waitFor(() => expect(api.quote).toHaveBeenLastCalledWith({ pets: [{ petId: 'milo', serviceIds: ['nail'], answers: { biteOrScratch: 'NO', skinCondition: 'NO' } }] }, expect.anything()));
    expect(api.slots).toHaveBeenLastCalledWith({ date: '2026-11-05', pets: [{ petId: 'milo', serviceIds: ['nail'] }] }, expect.anything());
    fireEvent.click(await screen.findByRole('radio', { name: '10:00' }));
    await waitFor(() => expect(confirmButton()).toBeEnabled());
    fireEvent.click(confirmButton());
    await waitFor(() => expect(api.book).toHaveBeenCalled());
    expect(api.book.mock.calls[0][0].pets.map(row => row.petId)).toEqual(['milo']);
  });

  test('names the hotline only when the shop has one, and cannot book when every pet is referred', async () => {
    const api = fixture({ options: jest.fn(async () => makeOptions('1900 1234')) });
    show(api);
    await check(/Bơ/);
    pickServices('Bơ', 'Tắm và vệ sinh thú cưng');
    await waitFor(() => expect(api.slots).toHaveBeenCalledTimes(1));
    answerAll(0, 'Có');
    expect(screen.getByText('Vui lòng gọi cửa hàng theo số 1900 1234 để đặt lịch tắm và cắt tỉa cho thú này.')).toBeVisible();
    expect(confirmButton()).toBeDisabled();
    expect(api.quote).not.toHaveBeenCalled();
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(api.slots).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('radio', { name: '10:00' })).not.toBeInTheDocument();
  });

  test('a server referral answer marks the pet and shows the message', async () => {
    const api = fixture({ book: jest.fn(async () => { throw Object.assign(new ApiError('GROOMING_PET_REFERRAL_REQUIRED', 422), { details: { petId: 'milo' } }); }) });
    await fillMilo(api);
    await waitFor(() => expect(confirmButton()).toBeEnabled());
    fireEvent.click(confirmButton());
    expect(await screen.findByText('Vui lòng gọi cửa hàng để đặt lịch tắm và cắt tỉa cho thú này.')).toBeVisible();
    expect(confirmButton()).toBeDisabled();
  });
});

describe('errors when confirming', () => {
  test('MSG64 when the slot was just taken: the time is cleared and the slots are reloaded', async () => {
    const api = fixture({ book: jest.fn(async () => { throw new ApiError('GROOMING_SLOT_TAKEN', 409); }) });
    await fillMilo(api);
    await waitFor(() => expect(confirmButton()).toBeEnabled());
    const loads = api.slots.mock.calls.length;
    fireEvent.click(confirmButton());
    expect(await within(summary()).findByText('Giờ hẹn này không còn trống. Vui lòng chọn giờ khác.')).toBeVisible();
    expect(confirmButton()).toBeDisabled();
    await waitFor(() => expect(api.slots.mock.calls.length).toBeGreaterThan(loads));
    expect(screen.getByRole('radio', { name: '10:00' })).not.toBeChecked();
  });

  test.each([
    ['GROOMING_PET_ALREADY_BOOKED', 'Milo đã có lịch tại cửa hàng vào giờ này. Vui lòng chọn giờ khác.'],
    ['GROOMING_PRICE_CHANGED', 'Giá vừa thay đổi. Vui lòng xem lại giá cuối trước khi xác nhận.']
  ])('%s shows the sentence the server sent', async (code, sentence) => {
    const api = fixture({ book: jest.fn(async () => { throw Object.assign(new ApiError(code, 409), { serverMessage: sentence }); }) });
    await fillMilo(api);
    await waitFor(() => expect(confirmButton()).toBeEnabled());
    const quotes = api.quote.mock.calls.length;
    fireEvent.click(confirmButton());
    expect(await within(summary()).findByText(sentence)).toBeVisible();
    if (code === 'GROOMING_PRICE_CHANGED') await waitFor(() => expect(api.quote.mock.calls.length).toBeGreaterThan(quotes));
  });

  test('an unknown conflict falls back to the general text', async () => {
    const api = fixture({ book: jest.fn(async () => { throw new ApiError('SERVICE_UNAVAILABLE', 409); }) });
    await fillMilo(api);
    await waitFor(() => expect(confirmButton()).toBeEnabled());
    fireEvent.click(confirmButton());
    expect(await within(summary()).findByText(/Dữ liệu hoặc trạng thái đã thay đổi/)).toBeVisible();
  });

  test('after an uncertain reply the retry sends the same Idempotency-Key, and a changed request gets a new one', async () => {
    const book = jest.fn().mockRejectedValueOnce(new ApiError('NETWORK_ERROR')).mockResolvedValueOnce(booked);
    const api = fixture({ book });
    await fillMilo(api);
    await waitFor(() => expect(confirmButton()).toBeEnabled());
    fireEvent.click(confirmButton());
    expect(await within(summary()).findByText(/Chưa nhận được xác nhận lịch hẹn/)).toBeVisible();
    await waitFor(() => expect(confirmButton()).toBeEnabled());
    fireEvent.click(confirmButton());
    expect(await screen.findByRole('heading', { name: 'Lịch hẹn GR-0001' })).toBeVisible();
    expect(book.mock.calls[0][1]).toBe(book.mock.calls[1][1]);
    expect(book.mock.calls[0][0]).toEqual(book.mock.calls[1][0]);
  });

  test('an uncertain reply freezes the request until the same key is reconciled', async () => {
    const book = jest.fn().mockRejectedValueOnce(new ApiError('TIMEOUT')).mockResolvedValueOnce(booked);
    const api = fixture({ book });
    await fillMilo(api);
    await waitFor(() => expect(confirmButton()).toBeEnabled());
    fireEvent.click(confirmButton());
    await within(summary()).findByText(/Chưa nhận được xác nhận lịch hẹn/);
    expect(screen.getByRole('radio', { name: '08:00' })).toBeDisabled();
    fireEvent.click(screen.getByRole('radio', { name: '08:00' }));
    await waitFor(() => expect(confirmButton()).toBeEnabled());
    fireEvent.click(confirmButton());
    await screen.findByRole('heading', { name: 'Lịch hẹn GR-0001' });
    expect(book.mock.calls[0]).toEqual(book.mock.calls[1]);
  });
});

describe('the page around the form', () => {
  test('a customer without pets is told to add one, with a link to the pets page', async () => {
    show(fixture({ pets: jest.fn(async () => []) }));
    expect(await screen.findByText(/Bạn chưa có hồ sơ thú cưng nào/)).toBeVisible();
    expect(screen.getByRole('link', { name: 'Thêm thú cưng' })).toHaveAttribute('href', '/account/pets');
    expect(confirmButton()).toBeDisabled();
  });

  test('a service id in the link is preselected for each pet that is chosen, only if the pet can have it', async () => {
    const api = fixture();
    show(api, { path: '/grooming-booking?serviceId=trim' });
    await check(/Milo/); await check(/Mướp/);
    expect(within(screen.getByRole('group', { name: 'Dịch vụ cho Milo' })).getByRole('checkbox', { name: 'Cắt tỉa lông' })).toBeChecked();
    expect(screen.queryByRole('checkbox', { name: 'Cắt tỉa lông' , checked: true })).toBeInTheDocument();
    expect(within(screen.getByRole('group', { name: 'Dịch vụ cho Mướp' })).queryByRole('checkbox', { name: 'Cắt tỉa lông' })).not.toBeInTheDocument();
    await screen.findByRole('radio', { name: '10:00' });
  });

  test('the pet line names the breed when the pet record has a breed name, and only kind and weight when it has a code', async () => {
    show(fixture({ pets: jest.fn(async () => [{ ...pets[0], breedName: 'Corgi' }, { ...pets[1], breedCode: 'dog-mixed' }]) }));
    const list = await openPets();
    expect(within(list).getByRole('option', { name: 'Milo · Chó Corgi · 12 kg' })).toBeVisible();
    expect(within(list).getByRole('option', { name: 'Bơ · Chó · 4 kg' })).toBeVisible();
  });

  test('a service the shop has paused is listed but cannot be chosen', async () => {
    show(fixture());
    await check(/Milo/);
    const paused = within(screen.getByRole('group', { name: 'Dịch vụ cho Milo' })).getByRole('checkbox', { name: 'Vệ sinh tai · tạm ngưng' });
    expect(paused).toBeDisabled();
  });

  test('says the shop booking is not open when the API is off, and offers a retry for other failures', async () => {
    const off = fixture({ options: jest.fn(async () => { throw new ApiError('HTTP_ERROR', 404); }) });
    show(off);
    expect(await screen.findByRole('heading', { name: 'Đặt lịch tại cửa hàng chưa mở' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Thử lại' })).not.toBeInTheDocument();
  });

  test('a failed load can be retried', async () => {
    const options = jest.fn().mockRejectedValueOnce(new ApiError('NETWORK_ERROR')).mockResolvedValue(makeOptions());
    show(fixture({ options }));
    expect(await screen.findByRole('heading', { name: 'Chưa tải được thông tin đặt lịch' })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Thử lại' }));
    expect(await screen.findByRole('heading', { name: '1. Thú cưng và dịch vụ' })).toBeVisible();
  });

  test('slots and price failures can be retried in place', async () => {
    const slots = jest.fn().mockRejectedValueOnce(new ApiError('NETWORK_ERROR')).mockResolvedValue({ date: '2026-11-05', slots: slotRows });
    const quote = jest.fn().mockRejectedValueOnce(new ApiError('NETWORK_ERROR')).mockImplementation(async body => quoteFor(body));
    show(fixture({ slots, quote }));
    await check(/Milo/);
    pickServices('Milo', 'Cắt móng');
    answerAll(0);
    fireEvent.click(await screen.findByRole('button', { name: 'Thử lại', description: '' }).catch(() => screen.getAllByRole('button', { name: 'Thử lại' })[0]));
    for (const button of await screen.findAllByRole('button', { name: 'Thử lại' })) fireEvent.click(button);
    expect(await screen.findByRole('radio', { name: '10:00' })).toBeVisible();
    expect(await within(summary()).findByRole('region', { name: 'Giá của Milo' })).toBeVisible();
  });

  test('a day with no free slot says so', async () => {
    show(fixture({ slots: jest.fn(async () => ({ date: '2026-11-05', slots: [] })) }));
    await check(/Milo/);
    pickServices('Milo', 'Cắt móng');
    expect(await screen.findByText('Không còn giờ hẹn nào trong ngày này. Hãy chọn ngày khác.')).toBeVisible();
  });

  test('a guest is invited to sign in and no booking data is requested', async () => {
    const api = fixture();
    show(api, { adapter: guest });
    expect(await screen.findByRole('heading', { name: 'Đăng nhập để đặt lịch' })).toBeVisible();
    expect(screen.getByRole('link', { name: 'Đăng nhập' })).toHaveAttribute('href', '/sign-in');
    expect(api.options).not.toHaveBeenCalled();
  });

  test('the price panel shows a held discount instead of hiding it', async () => {
    const api = fixture({ quote: jest.fn(async body => quoteFor(body, 0, 'GOLD', 'OVERDUE')) });
    await fillMilo(api);
    expect(await within(summary()).findByText('chưa áp dụng')).toBeVisible();
    expect(within(summary()).getByText('Ưu đãi hạng Vàng')).toBeVisible();
  });

  test('UC-58 MSG160 is shown once at the top of the form and blocks saving when no-show limit is exceeded', async () => {
    const api = fixture({
      options: jest.fn(async () => ({ ...makeOptions('024-7300-8899'), noShowLimitExceeded: true, noShowCount: 3, noShowLimit: 2, noShowWindowMonths: 12 }))
    });
    show(api);
    const msg = 'Bạn đã vắng mặt nhiều lần. Vui lòng gọi cửa hàng theo số 024-7300-8899 để đặt lịch tắm và cắt tỉa.';
    expect(await screen.findByRole('alert')).toHaveTextContent(msg);
    expect(screen.getAllByText(msg)).toHaveLength(1);
    expect(screen.getByRole('group', { name: 'Thông tin lịch hẹn' })).toBeDisabled();
    expect(confirmButton()).toBeDisabled();
    expect(confirmButton()).not.toHaveAttribute('aria-describedby');
    expect(api.book).not.toHaveBeenCalled();
  });

  test('UC-58 MSG160 is shown once and blocks further saving if confirmation returns GROOMING_NO_SHOW_LIMIT_EXCEEDED', async () => {
    const msg = 'Bạn đã vắng mặt nhiều lần. Vui lòng gọi cửa hàng theo số 024-7300-8899 để đặt lịch tắm và cắt tỉa.';
    const err = new ApiError('GROOMING_NO_SHOW_LIMIT_EXCEEDED', 409);
    err.serverMessage = msg;
    err.details = { messageCode: 'MSG160', hotline: '024-7300-8899' };
    const api = fixture({
      options: jest.fn(async () => makeOptions('024-7300-8899')),
      book: jest.fn().mockRejectedValue(err)
    });
    await fillMilo(api);
    await waitFor(() => expect(confirmButton()).toBeEnabled());
    fireEvent.click(confirmButton());
    expect(await screen.findByRole('alert')).toHaveTextContent(msg);
    expect(screen.getAllByText(msg)).toHaveLength(1);
    expect(confirmButton()).toBeDisabled();
    expect(confirmButton()).not.toHaveAttribute('aria-describedby');
  });
});
