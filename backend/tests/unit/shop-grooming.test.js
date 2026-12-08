import { describe, expect, test } from '@jest/globals';
import {
  SERVICE_CATEGORY_TRIM_CHARS,
  SHOP_GROOMING_SERVICE_FILTER,
  isShopGroomingPresentation,
  isShopGroomingService,
  normalizeServiceCategory
} from '../../src/utils/shop-grooming.js';

describe('shop-grooming shared predicate (IT-FE06-UC22-03)', () => {
  test('recognizes FACILITY services with grooming categories (including padded whitespace/BOM/Zs) and FACILITY-only services without category', () => {
    expect(isShopGroomingService({ presentation: { locations: ['FACILITY'], category: 'Vệ sinh' } })).toBe(true);
    expect(isShopGroomingService({ presentation: { locations: ['FACILITY'], category: ' Vệ sinh ' } })).toBe(true);
    expect(isShopGroomingService({ presentation: { locations: ['FACILITY'], category: '\uFEFFVệ sinh\uFEFF' } })).toBe(true);
    expect(isShopGroomingService({ presentation: { locations: ['FACILITY', 'HOME'], category: 'Làm đẹp' } })).toBe(true);
    expect(isShopGroomingService({ presentation: { locations: ['FACILITY', 'HOME'], category: '  Làm đẹp\t' } })).toBe(true);
    expect(isShopGroomingService({ presentation: { locations: ['FACILITY', 'HOME'], category: '\u2028\u3000Làm đẹp\u2029\uFEFF' } })).toBe(true);
    expect(isShopGroomingService({ presentation: { locations: ['FACILITY'] } })).toBe(true);
    expect(isShopGroomingService({ details: { locations: ['FACILITY'], category: '' } })).toBe(true);
    expect(isShopGroomingService({ details: { locations: ['FACILITY'], category: '   ' } })).toBe(true);
    expect(isShopGroomingService({ details: { locations: ['FACILITY'], category: '\uFEFF' } })).toBe(true);
    expect(isShopGroomingPresentation({ locations: ['FACILITY'], category: null })).toBe(true);
    expect(normalizeServiceCategory(' Vệ sinh ')).toBe('Vệ sinh');
    expect(normalizeServiceCategory('\uFEFFVệ sinh\uFEFF')).toBe('Vệ sinh');
    expect(normalizeServiceCategory('\u00a0\u2028\u2029\u3000\uFEFF')).toBe('');
    expect(normalizeServiceCategory('   ')).toBe('');
    expect(normalizeServiceCategory(null)).toBe('');
  });

  test('excludes non-spa seeded FACILITY services, HOME/OUTDOOR services, uncategorized/BOM-only multi-location services and NUL-padded categories', () => {
    expect(isShopGroomingService({ presentation: { locations: ['FACILITY'], category: 'Lưu trú' } })).toBe(false);
    expect(isShopGroomingService({ presentation: { locations: ['FACILITY'], category: ' Chăm sóc ' } })).toBe(false);
    expect(isShopGroomingService({ presentation: { locations: ['HOME'], category: ' Vệ sinh ' } })).toBe(false);
    expect(isShopGroomingService({ presentation: { locations: ['HOME'], category: '\uFEFFVệ sinh\uFEFF' } })).toBe(false);
    expect(isShopGroomingService({ presentation: { locations: ['OUTDOOR'] } })).toBe(false);
    expect(isShopGroomingService({ presentation: { locations: ['HOME', 'FACILITY'] } })).toBe(false);
    expect(isShopGroomingService({ presentation: { locations: ['HOME', 'FACILITY'], category: '   ' } })).toBe(false);
    expect(isShopGroomingService({ presentation: { locations: ['HOME', 'FACILITY'], category: '\uFEFF' } })).toBe(false);
    expect(isShopGroomingService({ presentation: { locations: ['HOME', 'FACILITY'], category: '\uFEFF\u00a0\uFEFF' } })).toBe(false);
    expect(isShopGroomingService({ presentation: { locations: ['FACILITY', 'OUTDOOR'] } })).toBe(false);
    expect(isShopGroomingService({ presentation: { locations: ['FACILITY'], category: '\u0000Vệ sinh\u0000' } })).toBe(false);
    expect(isShopGroomingService({ presentation: { locations: ['FACILITY'], category: '\u0000' } })).toBe(false);
    expect(normalizeServiceCategory('\u0000Vệ sinh\u0000')).toBe('\u0000Vệ sinh\u0000');
    expect(normalizeServiceCategory('\u0000')).toBe('\u0000');
    expect(isShopGroomingService({ presentation: { locations: [] } })).toBe(false);
    expect(isShopGroomingService(null)).toBe(false);
  });

  test('shares one explicit trim character set between JS normalization and MongoDB $trim (includes BOM/NBSP/Zs, excludes NUL)', () => {
    for (const ch of [' ', '\t', '\n', '\r', '\u00a0', '\u1680', '\u2000', '\u200a', '\u2028', '\u2029', '\u202f', '\u205f', '\u3000', '\ufeff']) {
      expect(SERVICE_CATEGORY_TRIM_CHARS).toContain(ch);
      expect(normalizeServiceCategory(`${ch}Vệ sinh${ch}`)).toBe('Vệ sinh');
      expect(normalizeServiceCategory(ch)).toBe('');
    }
    expect(SERVICE_CATEGORY_TRIM_CHARS).not.toContain('\u0000');
    expect(SHOP_GROOMING_SERVICE_FILTER.$or).toHaveLength(2);
    expect(SHOP_GROOMING_SERVICE_FILTER.$or[0]['presentation.locations']).toBe('FACILITY');
    expect(SHOP_GROOMING_SERVICE_FILTER.$or[0].$expr.$in[0].$cond[1].$trim.chars).toBe(SERVICE_CATEGORY_TRIM_CHARS);
    expect(SHOP_GROOMING_SERVICE_FILTER.$or[0].$expr.$in[1]).toEqual(['Vệ sinh', 'Làm đẹp']);
    expect(SHOP_GROOMING_SERVICE_FILTER.$or[1]['presentation.locations']).toEqual(['FACILITY']);
    expect(SHOP_GROOMING_SERVICE_FILTER.$or[1].$expr.$eq[0].$cond[1].$trim.chars).toBe(SERVICE_CATEGORY_TRIM_CHARS);
    expect(SHOP_GROOMING_SERVICE_FILTER.$or[1].$expr.$eq[1]).toBe('');
  });
});
