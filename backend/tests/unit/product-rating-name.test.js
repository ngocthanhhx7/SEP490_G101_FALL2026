import { describe, test, expect } from '@jest/globals';
import { roundRatingAverage, shortenCustomerName } from '../../src/utils/product-rating-name.js';

describe('shortenCustomerName (R3 GBR-54)', () => {
  test('formats standard Vietnamese full name to surname + initials', () => {
    expect(shortenCustomerName('Nguyễn Văn An')).toBe('Nguyễn V. A.');
    expect(shortenCustomerName('Trần Thị Mai Linh')).toBe('Trần T. M. L.');
    expect(shortenCustomerName('Lê Đạt')).toBe('Lê Đ.');
  });

  test('normalizes extra whitespace and lowercase initials', () => {
    expect(shortenCustomerName('  Phạm   minh   khôi  ')).toBe('Phạm M. K.');
  });

  test('handles single-word and empty names gracefully', () => {
    expect(shortenCustomerName('An')).toBe('An');
    expect(shortenCustomerName('   ')).toBe('Khách hàng');
    expect(shortenCustomerName(null)).toBe('Khách hàng');
  });
});

describe('roundRatingAverage', () => {
  test('rounds average to one decimal digit and returns null for zero ratings', () => {
    expect(roundRatingAverage(23, 5)).toBe(4.6);
    expect(roundRatingAverage(10, 3)).toBe(3.3);
    expect(roundRatingAverage(5, 1)).toBe(5);
    expect(roundRatingAverage(0, 0)).toBeNull();
  });
});
