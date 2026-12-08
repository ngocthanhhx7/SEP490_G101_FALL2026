import { describe, expect, test } from '@jest/globals';
import {
  SHOP_GROOMING_SERVICE_FILTER,
  isShopGroomingPresentation,
  isShopGroomingService,
  normalizeServiceCategory
} from '../../src/utils/shop-grooming.js';

describe('shop-grooming shared predicate (IT-FE06-UC22-03)', () => {
  test('recognizes FACILITY services with grooming categories (including padded whitespace) and FACILITY-only services without category', () => {
    expect(isShopGroomingService({ presentation: { locations: ['FACILITY'], category: 'Vệ sinh' } })).toBe(true);
    expect(isShopGroomingService({ presentation: { locations: ['FACILITY'], category: ' Vệ sinh ' } })).toBe(true);
    expect(isShopGroomingService({ presentation: { locations: ['FACILITY', 'HOME'], category: 'Làm đẹp' } })).toBe(true);
    expect(isShopGroomingService({ presentation: { locations: ['FACILITY', 'HOME'], category: '  Làm đẹp\t' } })).toBe(true);
    expect(isShopGroomingService({ presentation: { locations: ['FACILITY'] } })).toBe(true);
    expect(isShopGroomingService({ details: { locations: ['FACILITY'], category: '' } })).toBe(true);
    expect(isShopGroomingService({ details: { locations: ['FACILITY'], category: '   ' } })).toBe(true);
    expect(isShopGroomingPresentation({ locations: ['FACILITY'], category: null })).toBe(true);
    expect(normalizeServiceCategory(' Vệ sinh ')).toBe('Vệ sinh');
    expect(normalizeServiceCategory('   ')).toBe('');
    expect(normalizeServiceCategory(null)).toBe('');
  });

  test('excludes non-spa seeded FACILITY services, HOME/OUTDOOR services and uncategorized multi-location services', () => {
    expect(isShopGroomingService({ presentation: { locations: ['FACILITY'], category: 'Lưu trú' } })).toBe(false);
    expect(isShopGroomingService({ presentation: { locations: ['FACILITY'], category: ' Chăm sóc ' } })).toBe(false);
    expect(isShopGroomingService({ presentation: { locations: ['HOME'], category: ' Vệ sinh ' } })).toBe(false);
    expect(isShopGroomingService({ presentation: { locations: ['OUTDOOR'] } })).toBe(false);
    expect(isShopGroomingService({ presentation: { locations: ['HOME', 'FACILITY'] } })).toBe(false);
    expect(isShopGroomingService({ presentation: { locations: ['HOME', 'FACILITY'], category: '   ' } })).toBe(false);
    expect(isShopGroomingService({ presentation: { locations: ['FACILITY', 'OUTDOOR'] } })).toBe(false);
    expect(isShopGroomingService({ presentation: { locations: [] } })).toBe(false);
    expect(isShopGroomingService(null)).toBe(false);
  });

  test('exports MongoDB filter matching trimmed grooming categories or exact FACILITY-only with missing/null/blank category', () => {
    expect(SHOP_GROOMING_SERVICE_FILTER.$or).toHaveLength(2);
    expect(SHOP_GROOMING_SERVICE_FILTER.$or[0]['presentation.locations']).toBe('FACILITY');
    expect(SHOP_GROOMING_SERVICE_FILTER.$or[0].$expr.$in[1]).toEqual(['Vệ sinh', 'Làm đẹp']);
    expect(SHOP_GROOMING_SERVICE_FILTER.$or[1]['presentation.locations']).toEqual(['FACILITY']);
    expect(SHOP_GROOMING_SERVICE_FILTER.$or[1].$expr.$eq[1]).toBe('');
  });
});
