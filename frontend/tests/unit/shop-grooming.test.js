import {
  SERVICE_CATEGORY_TRIM_CHARS,
  bookingActions,
  groomingPath,
  homeLocations,
  isShopGrooming,
  isShopOnly,
  normalizeServiceCategory
} from '../../src/utils/shop-grooming.js';

const shopOnly = { id: 'bath-1', details: { category: 'Vệ sinh', locations: ['FACILITY'] } };
const shopAndHome = { id: 'nail 2', details: { category: 'Vệ sinh', locations: ['HOME', 'FACILITY'] } };
const beauty = { id: 'trim-3', details: { category: 'Làm đẹp', locations: ['FACILITY'] } };
const homeCare = { id: 'home-4', code: 'home-care', details: { category: 'Chăm sóc', locations: ['HOME'] } };
const facilityOtherGroup = { id: 'train-5', details: { category: 'Huấn luyện', locations: ['FACILITY'] } };

describe('bookingActions: one button per way to book, never two with the same destination', () => {
  test('a service offered only at the shop has the shop button alone', () => {
    expect(bookingActions(shopOnly)).toEqual([{ kind: 'SHOP', to: '/grooming-booking?serviceId=bath-1', label: 'Đặt lịch tại cửa hàng' }]);
    expect(bookingActions(beauty).map(action => action.kind)).toEqual(['SHOP']);
  });

  test('Admin home and shop locations offer distinct booking flows', () => {
    const actions = bookingActions(shopAndHome);
    expect(actions).toEqual([
      { kind: 'SHOP', to: '/grooming-booking?serviceId=nail%202', label: 'Đặt lịch tại cửa hàng' },
      { kind: 'HOME', to: '/booking/nail%202', label: 'Đặt tại nhà' }
    ]);
    expect(new Set(actions.map(action => action.to)).size).toBe(actions.length);
  });

  test('offers general online booking for the approved services', () => {
    expect(bookingActions(homeCare)).toEqual([{ kind: 'HOME', to: '/booking/home-4', label: 'Đặt dịch vụ này' }]);
    expect(bookingActions(facilityOtherGroup)).toEqual([{ kind: 'HOME', to: '/booking/train-5', label: 'Đặt dịch vụ này' }]);
  });
  test.each([{ id: 'old-6' }, { id: 'x-7', details: { category: 'Vệ sinh' } }])('PWC-UT-015 blocks booking %p without a configured location', service => {
    expect(bookingActions(service)).toEqual([]);
  });

  test('the home label is the one the caller passes, so cards keep their own wording', () => {
    expect(bookingActions(homeCare, 'Đặt ngay')).toEqual([{ kind: 'HOME', to: '/booking/home-4', label: 'Đặt ngay' }]);
  });
});

describe('shop grooming recognition (by the category name Vệ sinh or Làm đẹp)', () => {
  test('needs both the shop location and a grooming category', () => {
    expect([shopOnly, shopAndHome, beauty].map(isShopGrooming)).toEqual([true, true, true]);
    expect([homeCare, facilityOtherGroup, { id: 'a' }, undefined, null].map(isShopGrooming)).toEqual([false, false, false, false, false]);
  });

  test('home locations leave the shop to the grooming page only for shop grooming services', () => {
    expect(homeLocations(shopAndHome)).toEqual(['HOME']);
    expect(homeLocations(shopOnly)).toEqual([]);
    expect(homeLocations(facilityOtherGroup)).toEqual(['FACILITY']);
    expect(homeLocations({ id: 'a' })).toEqual([]);
    expect(homeLocations({ id: 'b', details: { locations: ['HOME', 'OUTDOOR'] } })).toEqual(['HOME', 'OUTDOOR']);
  });

  test('only a service offered nowhere but the shop is shop-only', () => {
    expect([shopOnly, beauty].map(isShopOnly)).toEqual([true, true]);
    expect([shopAndHome, homeCare, facilityOtherGroup].map(isShopOnly)).toEqual([false, false, false]);
  });

  test('the grooming path carries the service id, encoded', () => {
    expect(groomingPath({ id: 'a b&c' })).toBe('/grooming-booking?serviceId=a%20b%26c');
  });
});

test('Admin published visit locations enable a custom service without opening shop grooming in UC25', () => {
  expect(bookingActions({ id: 'custom', code: 'new-service', details: { locations: ['FACILITY', 'OUTDOOR'] } })).toEqual([{ kind: 'HOME', to: '/booking/custom', label: 'Đặt dịch vụ này' }]);
});

describe('IT-FE06-UC22-03: Admin-created FACILITY-only service without category routes to shop grooming while preserving non-spa and multi-location services', () => {
  test('new FACILITY-only service without category hands off to /grooming-booking only', () => {
    const createdShopOnly = { id: 'shop-new', code: 'shop-bath-new', details: { locations: ['FACILITY'], durationMinutes: 60 } };
    expect(isShopGrooming(createdShopOnly)).toBe(true);
    expect(isShopOnly(createdShopOnly)).toBe(true);
    expect(homeLocations(createdShopOnly)).toEqual([]);
    expect(bookingActions(createdShopOnly)).toEqual([
      { kind: 'SHOP', to: '/grooming-booking?serviceId=shop-new', label: 'Đặt lịch tại cửa hàng' }
    ]);
  });

  test('seeded non-spa FACILITY services (Lưu trú, Chăm sóc) keep general booking flow', () => {
    const boarding = { id: 'board-1', code: 'pet-boarding', details: { category: 'Lưu trú', locations: ['FACILITY'] } };
    const healthCheck = { id: 'health-1', code: 'basic-health-check', details: { category: 'Chăm sóc', locations: ['FACILITY'], durationMinutes: 30 } };
    expect(isShopGrooming(boarding)).toBe(false);
    expect(isShopGrooming(healthCheck)).toBe(false);
    expect(bookingActions(boarding)).toEqual([{ kind: 'HOME', to: '/booking/board-1', label: 'Đặt dịch vụ này' }]);
    expect(bookingActions(healthCheck)).toEqual([{ kind: 'HOME', to: '/booking/health-1', label: 'Đặt dịch vụ này' }]);
  });

  test('multi-location service (HOME + FACILITY) without grooming category stays a visit service (R3 GBR-52)', () => {
    const multiNoCategory = { id: 'multi-1', details: { locations: ['HOME', 'FACILITY'], durationMinutes: 60 } };
    const homeCareMulti = { id: 'multi-2', details: { category: 'Chăm sóc', locations: ['HOME', 'FACILITY'], durationMinutes: 60 } };
    expect(isShopGrooming(multiNoCategory)).toBe(false);
    expect(isShopGrooming(homeCareMulti)).toBe(false);
    expect(homeLocations(multiNoCategory)).toEqual(['HOME', 'FACILITY']);
    expect(bookingActions(multiNoCategory)).toEqual([{ kind: 'HOME', to: '/booking/multi-1', label: 'Đặt dịch vụ này' }]);
    expect(bookingActions(homeCareMulti)).toEqual([{ kind: 'HOME', to: '/booking/multi-2', label: 'Đặt dịch vụ này' }]);
  });

  test('matches backend rule for padded whitespace, BOM, Zs, blank, null, empty and NUL category values', () => {
    expect(isShopGrooming({ id: 'p1', details: { category: ' Vệ sinh ', locations: ['FACILITY'] } })).toBe(true);
    expect(isShopGrooming({ id: 'p2', details: { category: 'Làm đẹp ', locations: ['FACILITY', 'HOME'] } })).toBe(true);
    expect(isShopGrooming({ id: 'p2b', details: { category: '\uFEFFVệ sinh\uFEFF', locations: ['FACILITY'] } })).toBe(true);
    expect(isShopGrooming({ id: 'p2c', details: { category: '\u2028\u3000Làm đẹp\u2029\uFEFF', locations: ['FACILITY', 'HOME'] } })).toBe(true);
    expect(isShopGrooming({ id: 'p3', details: { category: '   ', locations: ['FACILITY'] } })).toBe(true);
    expect(isShopGrooming({ id: 'p3b', details: { category: '\uFEFF', locations: ['FACILITY'] } })).toBe(true);
    expect(isShopGrooming({ id: 'p4', details: { category: '', locations: ['FACILITY'] } })).toBe(true);
    expect(isShopGrooming({ id: 'p5', details: { category: null, locations: ['FACILITY'] } })).toBe(true);
    expect(isShopGrooming({ id: 'p6', details: { category: '   ', locations: ['FACILITY', 'HOME'] } })).toBe(false);
    expect(isShopGrooming({ id: 'p6b', details: { category: '\uFEFF', locations: ['FACILITY', 'HOME'] } })).toBe(false);
    expect(isShopGrooming({ id: 'p6c', details: { category: '\uFEFF\u00a0\uFEFF', locations: ['HOME', 'FACILITY'] } })).toBe(false);
    expect(isShopGrooming({ id: 'p7', details: { category: ' Chăm sóc ', locations: ['FACILITY'] } })).toBe(false);
    expect(isShopGrooming({ id: 'p8', details: { category: ' Vệ sinh ', locations: ['HOME'] } })).toBe(false);
    expect(isShopGrooming({ id: 'p9', details: { category: '\u0000Vệ sinh\u0000', locations: ['FACILITY'] } })).toBe(false);
    expect(isShopGrooming({ id: 'p10', details: { category: '\u0000', locations: ['FACILITY'] } })).toBe(false);
    expect(normalizeServiceCategory('\uFEFFVệ sinh\uFEFF')).toBe('Vệ sinh');
    expect(normalizeServiceCategory('\uFEFF\u00a0\u2028\u2029\u3000')).toBe('');
    expect(normalizeServiceCategory('\u0000')).toBe('\u0000');
    expect(SERVICE_CATEGORY_TRIM_CHARS).toContain('\ufeff');
    expect(SERVICE_CATEGORY_TRIM_CHARS).not.toContain('\u0000');
  });
});
