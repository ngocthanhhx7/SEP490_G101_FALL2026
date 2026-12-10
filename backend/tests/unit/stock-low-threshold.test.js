import { describe, expect, test } from '@jest/globals';
import { loadConfig } from '../../src/config/environment.js';
import { DEFAULT_STOCK_LOW_THRESHOLD } from '../../src/constants/stock-list-fields.js';
import { createStockLowFilters } from '../../src/services/product-sales/stock-low-filter.js';
import { productOrderTabFilter } from '../../src/services/product-sales/product-order-tab-counts.js';

const env = { NODE_ENV: 'test', MONGO_URI: 'mongodb://127.0.0.1:27017', MONGO_DB: 'synthetic_test' };

describe('LOW_STOCK_THRESHOLD (D-209, UC-71, UC-94)', () => {
  test('defaults to 5 and accepts a whole number', () => {
    expect(DEFAULT_STOCK_LOW_THRESHOLD).toBe(5);
    expect(loadConfig(env)).toMatchObject({ lowStockThreshold: 5 });
    expect(loadConfig({ ...env, LOW_STOCK_THRESHOLD: '0' })).toMatchObject({ lowStockThreshold: 0 });
    expect(loadConfig({ ...env, LOW_STOCK_THRESHOLD: '12' })).toMatchObject({ lowStockThreshold: 12 });
  });

  test.each(['-1', '1.5', 'few', '', '10001'])('rejects %p', value => {
    expect(() => loadConfig({ ...env, LOW_STOCK_THRESHOLD: value }))
      .toThrow(expect.objectContaining({ fields: ['LOW_STOCK_THRESHOLD'] }));
  });

  test('builds every low-stock filter and status from the same threshold', () => {
    const filters = createStockLowFilters(3);
    expect(filters.threshold).toBe(3);
    expect(filters.lowFilter).toEqual({ deletedAt: null, $expr: { $lte: [expect.anything(), 3] } });
    expect([0, 1, 3, 4].map(filters.statusOf)).toEqual(['OUT_OF_STOCK', 'LOW_STOCK', 'LOW_STOCK', 'IN_STOCK']);
    expect(createStockLowFilters().threshold).toBe(5);
    expect(() => createStockLowFilters(-1)).toThrow(TypeError);
  });
});

describe('Order Management tab filters (UC-64, UC-94)', () => {
  test('To prepare leaves out prepaid orders that are not paid; the other tabs do not filter on payment', () => {
    expect(productOrderTabFilter('PREPARE')).toEqual({
      channel: { $ne: 'COUNTER' }, status: { $in: ['PLACED'] },
      $nor: [{ paymentMethod: 'PREPAID', paid: { $ne: true } }]
    });
    expect(productOrderTabFilter('AWAITING_PICKUP')).toEqual({ channel: { $ne: 'COUNTER' }, status: { $in: ['READY'] } });
  });
});
