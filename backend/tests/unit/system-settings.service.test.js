import { describe, expect, test } from '@jest/globals';
import {
  parseCatalogSettingInput,
  parseFaultyProductReportDaysInput
} from '../../src/services/system-settings.service.js';

const valid = {
  expectedVersion: 1, enabled: true, effectiveAt: '2026-10-14T00:00:00.000Z',
  reason: 'Đã duyệt'
};

describe('catalog visibility setting input', () => {
  test('accepts a versioned visibility decision with actor-independent effective time', () => {
    expect(parseCatalogSettingInput(valid)).toEqual({
      expectedVersion: 1, enabled: true, effectiveAt: new Date('2026-10-14T00:00:00.000Z'),
      reason: 'Đã duyệt'
    });
  });

  test.each([
    { ...valid, enabled: 'true' },
    { ...valid, expectedVersion: -1 },
    { ...valid, effectiveAt: '2026-10-14T07:00:00' },
    { ...valid, effectiveAt: '2026-02-30T00:00:00Z' },
    { ...valid, hidden: false }
  ])('rejects invalid visibility config %j', input => {
    expect(() => parseCatalogSettingInput(input)).toThrow(expect.objectContaining({
      status: 422, code: 'VALIDATION_FAILED'
    }));
  });
});

describe('faulty product report days input', () => {
  test('accepts integer days in 1..365 and defaults empty reason', () => {
    expect(parseFaultyProductReportDaysInput({ expectedVersion: 0, days: 7 })).toEqual({
      expectedVersion: 0,
      days: 7,
      reason: 'Cập nhật thời hạn báo sản phẩm lỗi'
    });
    expect(parseFaultyProductReportDaysInput({ expectedVersion: 2, days: 365, reason: 'Gia hạn bảo hành' })).toEqual({
      expectedVersion: 2,
      days: 365,
      reason: 'Gia hạn bảo hành'
    });
  });

  test.each([0, -1, 1.5, '7', null])('rejects non-positive or non-integer days %j', days => {
    expect(() => parseFaultyProductReportDaysInput({ expectedVersion: 0, days })).toThrow(expect.objectContaining({
      status: 422,
      code: 'VALIDATION_FAILED',
      details: expect.objectContaining({
        fieldErrors: { days: 'Vui lòng nhập số nguyên lớn hơn 0.' }
      })
    }));
  });

  test('rejects days greater than 365 with specific upper-bound message', () => {
    expect(() => parseFaultyProductReportDaysInput({ expectedVersion: 0, days: 366 })).toThrow(expect.objectContaining({
      status: 422,
      code: 'VALIDATION_FAILED',
      details: expect.objectContaining({
        fieldErrors: { days: 'Vui lòng nhập số nguyên từ 1 đến 365.' }
      })
    }));
  });
});
