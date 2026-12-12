import { createProductSalesApi } from '../../src/services/product-sales-api.js';

const envelope = (data) => ({ data, meta: { schemaVersion: 1 } });
const reply = (status, body) => ({ status, ok: status < 400, json: async () => body });
const product = { id: 'p1', code: 'SP-0012', name: 'Thức ăn', category: 'FOOD', petType: 'DOG', sellingPrice: 250000, available: 3, inStock: true, photos: [] };
const cart = { lines: [{ productId: 'p1', unitPrice: 250000, quantity: 2, lineTotal: 500000, available: 3, purchasable: true, exceedsAvailable: false }],
  lineCount: 1, subtotal: 500000, total: 500000, deliveryFee: 25000, hasUnavailable: false };
const order = { id: 'o1', code: 'DH-0001', receiveMethod: 'PICKUP', paymentMethod: 'PAY_AT_SHOP', paid: false, status: 'PLACED', lines: [],
  subtotal: 250000, shippingFee: 0, total: 250000 };

function api(fetchImpl, getCsrfToken = () => 'csrf-token') {
  return createProductSalesApi({ fetchImpl, getCsrfToken });
}

test('encodes order history filters with pagination', async () => {
  const fetchImpl = jest.fn().mockResolvedValue(reply(200, envelope({ items: [], page: 2, limit: 20, total: 0 })));
  await api(fetchImpl).listOrders({ page: 2, search: 'A & B', date: '2026-12-02', status: 'READY' });
  expect(fetchImpl.mock.calls[0][0]).toBe('/api/v1/product-orders?page=2&limit=20&search=A+%26+B&date=2026-12-02&status=READY');
});

test('lists products with only the filters that are set', async () => {
  const fetchImpl = jest.fn().mockResolvedValue(reply(200, envelope({ items: [product] })));
  const result = await api(fetchImpl).listProducts({ search: 'thức ăn', category: 'FOOD', petType: '' });
  expect(result.data).toEqual([product]);
  expect(fetchImpl.mock.calls[0][0]).toBe('/api/v1/products?search=th%E1%BB%A9c+%C4%83n&category=FOOD');
});

test('rejects a product list that does not match the contract', async () => {
  const fetchImpl = jest.fn().mockResolvedValue(reply(200, envelope({ items: [{ ...product, sellingPrice: 1000.5 }] })));
  await expect(api(fetchImpl).listProducts()).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
});

test('derives delivery coverage from the active catalog even when an address has no confirmed pin', async () => {
  const unconfirmed = { _id: 'a1', label: 'Nhà Ba Đình', areaCode: 'DISTRICT_BA_DINH', served: false, pointConfirmedAt: null };
  const closed = { _id: 'a2', label: 'Văn phòng', areaCode: 'DISTRICT_DONG_DA', served: true };
  const fetchImpl = jest.fn()
    .mockResolvedValueOnce(reply(200, envelope([unconfirmed, closed])))
    .mockResolvedValueOnce(reply(200, envelope({ workAreas: [{ code: 'DISTRICT_BA_DINH', label: 'Ba Đình' }] })));
  const result = await api(fetchImpl).addresses();
  expect(result.data).toEqual([{ ...unconfirmed, areaOpen: true }, { ...closed, areaOpen: false }]);
  expect(fetchImpl.mock.calls.map(([path]) => path)).toEqual(['/api/v1/pet-care/addresses', '/api/v1/pet-care/catalog']);
});

test('rejects a checkout quote without the active area catalog', async () => {
  const fetchImpl = jest.fn()
    .mockResolvedValueOnce(reply(200, envelope([{ _id: 'a1', label: 'Nhà', areaCode: 'DISTRICT_BA_DINH' }])))
    .mockResolvedValueOnce(reply(200, envelope({})));
  await expect(api(fetchImpl).addresses()).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
});

test('adds to the cart with CSRF and validates the returned cart', async () => {
  const fetchImpl = jest.fn().mockResolvedValue(reply(201, envelope(cart)));
  expect(await api(fetchImpl).addToCart('p1', 2)).toEqual(cart);
  const [path, init] = fetchImpl.mock.calls[0];
  expect(path).toBe('/api/v1/product-cart/lines');
  expect(init.method).toBe('POST');
  expect(init.headers.get('X-CSRF-Token')).toBe('csrf-token');
  expect(JSON.parse(init.body)).toEqual({ productId: 'p1', quantity: 2 });
});

test('refuses cart writes until CSRF is ready', async () => {
  const fetchImpl = jest.fn();
  await expect(api(fetchImpl, () => null).addToCart('p1', 1)).rejects.toMatchObject({ code: 'CSRF_NOT_READY' });
  expect(fetchImpl).not.toHaveBeenCalled();
});

test('bulk removes only the chosen product IDs in one CSRF-protected request', async () => {
  const fetchImpl = jest.fn().mockResolvedValue(reply(200, envelope(cart)));
  expect(await api(fetchImpl).removeCartLines(['p2', 'p3'])).toEqual(cart);
  expect(fetchImpl).toHaveBeenCalledTimes(1);
  const [path, init] = fetchImpl.mock.calls[0];
  expect(path).toBe('/api/v1/product-cart/lines/remove');
  expect(init.method).toBe('POST');
  expect(init.headers.get('X-CSRF-Token')).toBe('csrf-token');
  expect(JSON.parse(init.body)).toEqual({ productIds: ['p2', 'p3'] });
});

test('places an order with the idempotency key and treats 202 as uncertain', async () => {
  const fetchImpl = jest.fn().mockResolvedValueOnce(reply(201, envelope(order))).mockResolvedValueOnce(reply(202, envelope(order)));
  const client = api(fetchImpl);
  expect(await client.placeOrder({ receiveMethod: 'PICKUP', paymentMethod: 'PAY_AT_SHOP' }, 'product-order:key-0001')).toEqual(order);
  expect(fetchImpl.mock.calls[0][1].headers.get('Idempotency-Key')).toBe('product-order:key-0001');
  await expect(client.placeOrder({ receiveMethod: 'PICKUP', paymentMethod: 'PAY_AT_SHOP' }, 'product-order:key-0001'))
    .rejects.toMatchObject({ code: 'COMMAND_PENDING' });
});

test('surfaces the backend error code for stock conflicts', async () => {
  const fetchImpl = jest.fn().mockResolvedValue(reply(409, { error: { code: 'PRODUCT_QUANTITY_EXCEEDS_AVAILABLE' } }));
  await expect(api(fetchImpl).addToCart('p1', 9)).rejects.toMatchObject({ code: 'PRODUCT_QUANTITY_EXCEEDS_AVAILABLE', status: 409 });
});

test('never lets an id escape the cart line path', async () => {
  const fetchImpl = jest.fn().mockResolvedValue(reply(200, envelope(cart)));
  await expect(api(fetchImpl).removeCartLine('p/1')).rejects.toMatchObject({ code: 'INVALID_API_PATH' });
  expect(fetchImpl).not.toHaveBeenCalled();
});

test('confirms a received delivery order with CSRF and validates deliveredBy', async () => {
  const delivered = { ...order, receiveMethod: 'DELIVERY', paymentMethod: 'COD', paid: true, status: 'DELIVERED', deliveredBy: 'CUSTOMER' };
  const fetchImpl = jest.fn().mockResolvedValue(reply(200, envelope(delivered)));
  expect(await api(fetchImpl).confirmReceived('o1')).toEqual(delivered);
  const [path, init] = fetchImpl.mock.calls[0];
  expect(path).toBe('/api/v1/product-orders/o1/confirm-received');
  expect(init.method).toBe('POST');
  expect(init.headers.get('X-CSRF-Token')).toBe('csrf-token');
});

test('IT-N20: listOrderRefunds validates order, faulty-claim and order-complaint refund rows', async () => {
  const claimRefund = {
    ...order,
    id: 'c1',
    orderId: 'o1',
    refundSource: 'FAULTY_PRODUCT_CLAIM',
    sourceCode: 'KL-0001',
    paid: true,
    status: 'DELIVERED',
    refundMarked: true,
    refundAmountVnd: 120000,
    recordedAt: '2026-12-06T09:00:00.000Z'
  };
  const fetchImpl = jest.fn().mockResolvedValueOnce(reply(200, envelope({ items: [claimRefund], page: 1, limit: 20, total: 1 })))
    .mockResolvedValueOnce(reply(200, envelope({ items: [{ ...claimRefund, refundSource: 'UNKNOWN_SOURCE' }], page: 1, limit: 20, total: 1 })));
  const client = api(fetchImpl);
  const res = await client.listOrderRefunds();
  expect(res.data).toEqual({ items: [claimRefund], total: 1 });
  await expect(client.listOrderRefunds()).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
});
