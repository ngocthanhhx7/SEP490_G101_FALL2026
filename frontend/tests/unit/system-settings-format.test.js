import {
  appendPickupTierRow,
  mapSystemSettingsError,
  mergeSettingsHistory,
  normalizePickupTiers,
  removePickupTierRow,
  updatePickupTierField,
  validateFaultyDaysInput,
  validatePickupTiers
} from '../../src/utils/system-settings-format.js';

describe('system-settings-format helpers', () => {
  test('normalizes, appends, auto-syncs and auto-stitches pickup tiers', () => {
    expect(normalizePickupTiers(null)).toEqual([{ fromKm: '0', toKm: '', feeVnd: '' }]);

    const initial = normalizePickupTiers([
      { fromKm: 0, toKm: 3, feeVnd: 20000 },
      { fromKm: 3, toKm: 5, feeVnd: 35000 }
    ]);
    const withThird = appendPickupTierRow(initial);
    expect(withThird).toEqual([
      { fromKm: '0', toKm: '3', feeVnd: '20000' },
      { fromKm: '3', toKm: '5', feeVnd: '35000' },
      { fromKm: '5', toKm: '', feeVnd: '' }
    ]);

    const synced = updatePickupTierField(withThird, 0, 'toKm', '4');
    expect(synced[0].toKm).toBe('4');
    expect(synced[1].fromKm).toBe('4');

    const row0Attempt = updatePickupTierField(synced, 0, 'fromKm', '2');
    expect(row0Attempt[0].fromKm).toBe('0');

    const afterMiddleDelete = removePickupTierRow(
      updatePickupTierField(synced, 2, 'toKm', '10'),
      1
    );
    expect(afterMiddleDelete).toEqual([
      { fromKm: '0', toKm: '4', feeVnd: '20000' },
      { fromKm: '4', toKm: '10', feeVnd: '' }
    ]);

    const afterFirstDelete = removePickupTierRow(afterMiddleDelete, 0);
    expect(afterFirstDelete).toEqual([{ fromKm: '0', toKm: '10', feeVnd: '' }]);
    expect(removePickupTierRow(afterFirstDelete, 0)).toEqual(afterFirstDelete);
  });

  test('validates pickup tiers with actionable messages', () => {
    expect(validatePickupTiers([
      { fromKm: '0', toKm: '3', feeVnd: '20000' },
      { fromKm: '3', toKm: '10', feeVnd: '50000' }
    ])).toEqual({
      valid: true,
      maxKm: 10,
      message: 'Các bậc khoảng cách hợp lệ.',
      rowErrors: {}
    });

    const gap = validatePickupTiers([
      { fromKm: '0', toKm: '3', feeVnd: '20000' },
      { fromKm: '4', toKm: '10', feeVnd: '50000' }
    ]);
    expect(gap.valid).toBe(false);
    expect(gap.rowErrors[1].fromKm).toContain('nối liền với mốc 3 km');

    const decimalFee = validatePickupTiers([
      { fromKm: '0', toKm: '3', feeVnd: '20000.5' }
    ]);
    expect(decimalFee.valid).toBe(false);
    expect(decimalFee.rowErrors[0].feeVnd).toContain('số nguyên VND');
  });

  test('validates faulty days boundaries cleanly', () => {
    expect(validateFaultyDaysInput('7')).toEqual({ valid: true, days: 7, error: '' });
    expect(validateFaultyDaysInput('0')).toEqual({ valid: false, error: 'Vui lòng nhập số nguyên lớn hơn 0.' });
    expect(validateFaultyDaysInput('1.5')).toEqual({ valid: false, error: 'Vui lòng nhập số nguyên lớn hơn 0.' });
    expect(validateFaultyDaysInput('366')).toEqual({ valid: false, error: 'Vui lòng nhập số nguyên từ 1 đến 365.' });
  });

  test('merges history across categories newest-first and maps errors accurately', () => {
    const merged = mergeSettingsHistory({
      catalogHistory: [{
        version: 1, enabled: true, reason: 'Mở danh mục',
        effectiveAt: '2026-11-28T00:00:00.000Z', recordedAt: '2026-11-28T00:00:00.000Z', changedBy: 'u1'
      }],
      faultyDaysHistory: [{
        version: 0, days: 7, reason: null, effectiveAt: null, recordedAt: null, changedBy: null
      }, {
        version: 1, days: 10, reason: 'Tăng lên 10 ngày',
        effectiveAt: '2026-11-29T00:00:00.000Z', recordedAt: '2026-11-29T00:00:00.000Z', changedBy: 'u1'
      }],
      pickupVersions: [{
        version: 1, maxKm: 10, tiers: [{ fromKm: 0, toKm: 10, feeVnd: 25000 }], reason: 'Phí chuẩn',
        effectiveAt: '2026-11-30T00:00:00.000Z', recordedAt: '2026-11-30T00:00:00.000Z', changedBy: 'u1'
      }]
    });
    expect(merged.map(item => item.category)).toEqual(['pickup', 'faulty-days', 'catalog']);

    expect(mapSystemSettingsError({ status: 409, reasonCode: 'EFFECTIVE_TIME_CONFLICT' }))
      .toContain('thời điểm hiệu lực này');
    expect(mapSystemSettingsError({ status: 409, reasonCode: 'STALE_VERSION' }))
      .toContain('thay đổi ở nơi khác');
    expect(mapSystemSettingsError({ status: 503, code: 'SYSTEM_SETTING_STORAGE_NOT_READY' }))
      .toContain('chưa sẵn sàng');
  });
});
