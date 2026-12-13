import { describe, expect, it } from '@jest/globals';
import {
  mergeSettingsHistory, removePickupTierRow, updatePickupTierField, validateFaultyDaysInput, validatePickupTiers
} from '../../../src/utils/system-settings-format.js';
import { buildCounterBookingInput, counterBookingParseDdMmYyyy, isCounterBookingReady } from '../../../src/utils/counter-booking.js';
import { validateReceiptForm } from '../../../src/utils/goods-receipt-validation.js';
import { previewAdjustmentImpact, previewAdjustmentStock, validateAdjustmentForm } from '../../../src/utils/stock-adjustment-validation.js';
import { productStockStatus } from '../../../src/utils/product-format.js';
import { formatCatalogPriceParts } from '../../../src/utils/catalog-format.js';
import { staffCancellationResultMessage } from '../../../src/utils/staff-visit-cancellation.js';
import { simulateWeightedScores, summarizeCandidateStrengths } from '../../../src/utils/dispatch-format.js';

// R51 · Report 5.1 · frontend functions with money or status logic. Expected results: Report 3 UC-23, UC-24, UC-31,
// UC-39, UC-70, UC-71, UC-95, UC-96 and GBR-12/15/35/39/49/50/51/53. All data is made up.
const bands = [{ fromKm: '0', toKm: '5', feeVnd: '30000' }, { fromKm: '5', toKm: '10', feeVnd: '50000' }];
const plain = value => value.replace(/ /gu, ' ');

describe('UC-24 System Settings: pick-up distance bands and faulty product report time', () => {
  it('FE-SETTING-01-UTCID01 accepts two contiguous tiers from 0 km with maxKm 10', () => {
    expect(validatePickupTiers(bands)).toMatchObject({ valid: true, maxKm: 10, rowErrors: {} });
  });
  it('FE-SETTING-01-UTCID02 gap between tiers reports error on exact fromKm field', () => {
    const result = validatePickupTiers([bands[0], { ...bands[1], fromKm: '6' }]);
    expect(result.valid).toBe(false);
    expect(Object.keys(result.rowErrors)).toEqual(['1']);
    expect(result.rowErrors[1]).toHaveProperty('fromKm');
  });
  it('FE-SETTING-01-UTCID03 toKm not greater than fromKm and fractional fee report errors on each field', () => {
    const result = validatePickupTiers([{ fromKm: '0', toKm: '0', feeVnd: '1000.5' }]);
    expect(result.valid).toBe(false);
    expect(Object.keys(result.rowErrors[0]).sort()).toEqual(['feeVnd', 'toKm']);
  });
  it('FE-SETTING-01-UTCID04 accepts 0 VND fee and 100 tiers; rejects 101 tiers or empty list', () => {
    const rows = count => Array.from({ length: count }, (_, index) => ({ fromKm: String(index), toKm: String(index + 1), feeVnd: '0' }));
    expect(validatePickupTiers(rows(100))).toMatchObject({ valid: true, maxKm: 100 });
    expect(validatePickupTiers(rows(101)).valid).toBe(false);
    expect(validatePickupTiers([]).valid).toBe(false);
  });

  it('FE-SETTING-02-UTCID01 accepts valid 7-day input', () => {
    expect(validateFaultyDaysInput(' 7 ')).toEqual({ valid: true, days: 7, error: '' });
  });
  it.each(['', '7.5', '-1', 'bảy'])('FE-SETTING-02-UTCID02 rejects non-positive-integer value (%s)', raw => {
    const result = validateFaultyDaysInput(raw);
    expect(result.valid).toBe(false);
    expect(result.error).not.toBe('');
  });
  it('FE-SETTING-02-UTCID03 accepts 1 and 365 days; rejects 0 and 366 days', () => {
    expect(['1', '365'].map(raw => validateFaultyDaysInput(raw).valid)).toEqual([true, true]);
    expect(['0', '366'].map(raw => validateFaultyDaysInput(raw).valid)).toEqual([false, false]);
  });

  it('FE-SETTING-03-UTCID01 updating toKm cascades to next tier fromKm', () => {
    expect(updatePickupTierField(bands, 0, 'toKm', '7').map(row => [row.fromKm, row.toKm])).toEqual([['0', '7'], ['7', '10']]);
  });
  it('FE-SETTING-03-UTCID02 keeps first tier fromKm locked at 0', () => {
    expect(updatePickupTierField(bands, 0, 'fromKm', '3')[0].fromKm).toBe('0');
  });
  it('FE-SETTING-03-UTCID03 updating last tier toKm leaves previous tier untouched', () => {
    const next = updatePickupTierField(bands, 1, 'toKm', '15');
    expect(next[0]).toEqual(bands[0]);
    expect(next[1]).toEqual({ fromKm: '5', toKm: '15', feeVnd: '50000' });
  });

  it('FE-SETTING-04-UTCID01 removing middle tier reconnects following tier to preceding tier', () => {
    const next = removePickupTierRow([...bands, { fromKm: '10', toKm: '20', feeVnd: '90000' }], 1);
    expect(next.map(row => [row.fromKm, row.toKm, row.feeVnd])).toEqual([['0', '5', '30000'], ['5', '20', '90000']]);
  });
  it('FE-SETTING-04-UTCID02 prevents removing the sole remaining tier', () => {
    expect(removePickupTierRow([bands[0]], 0)).toEqual([bands[0]]);
  });
  it('FE-SETTING-04-UTCID03 removing first tier resets next tier start to 0 km', () => {
    expect(removePickupTierRow(bands, 0)).toEqual([{ fromKm: '0', toKm: '10', feeVnd: '50000' }]);
  });

  it('FE-SETTING-05-UTCID01 merges all three settings histories newest first', () => {
    const rows = mergeSettingsHistory({
      catalogHistory: [{ version: 1, enabled: true, reason: 'Mở lại', recordedAt: '2026-12-01T00:00:00Z', changedBy: 'Admin' }],
      faultyDaysHistory: [{ version: 2, days: 7, reason: 'Theo chính sách', recordedAt: '2026-12-03T00:00:00Z', changedBy: 'Admin' }],
      pickupVersions: [{ version: 3, maxKm: 10, tiers: [{ fromKm: 0, toKm: 10, feeVnd: 30000 }], reason: 'Bảng phí', recordedAt: '2026-12-02T00:00:00Z', changedBy: 'Admin' }]
    });
    expect(rows.map(row => row.id)).toEqual(['faulty-days-2', 'pickup-3', 'catalog-1']);
    expect(rows[1].summary).toContain('30.000');
    expect(rows.every(row => row.reason && row.changedBy)).toBe(true);
  });
  it('FE-SETTING-05-UTCID02 drops entries lacking version number and returns empty list when no history', () => {
    expect(mergeSettingsHistory({ faultyDaysHistory: [null, { days: 7 }, { version: 0, days: 7 }] })).toEqual([]);
    expect(mergeSettingsHistory()).toEqual([]);
  });
  it('FE-SETTING-05-UTCID03 orders higher version first when timestamps tie', () => {
    const at = '2026-12-03T00:00:00Z';
    expect(mergeSettingsHistory({ faultyDaysHistory: [{ version: 1, days: 7, recordedAt: at }, { version: 2, days: 10, recordedAt: at }] }).map(row => row.version)).toEqual([2, 1]);
  });
});

describe('UC-96 Counter Booking: what is sent and when it can be sent', () => {
  const home = { serviceId: 's-nha', petIds: ['p1'], location: 'HOME', spa: false, visitCount: 2, starts: ['2026-12-15T09:00', '2026-12-16T09:00'], addressId: 'a1' };
  const bath = { serviceId: 's-tam', petIds: ['p1'], location: 'FACILITY', spa: true };
  const form = { customer: { id: 'kh1' }, petIds: ['p1'], lines: [bath, home], date: '2026-12-15', time: '10:00', paymentMethod: 'COUNTER_CASH' };
  const ready = { ...form, quote: { totalVnd: 489200 }, pickup: false, pickupQuote: null };

  it('FE-COUNTER-BK-01-UTCID01 builds payload for facility bath and home care using Vietnam timezone offset', () => {
    const input = buildCounterBookingInput({ ...form, pickup: true, addressId: 'a1' });
    expect(input).toMatchObject({ customerId: 'kh1', date: '2026-12-15', slot: '10:00', paymentMethod: 'COUNTER_CASH', pickup: { enabled: true, addressId: 'a1' } });
    expect(input.lines).toEqual([
      { serviceId: 's-tam', petIds: ['p1'], location: 'FACILITY' },
      { serviceId: 's-nha', petIds: ['p1'], location: 'HOME', visitCount: 2, starts: ['2026-12-15T09:00:00+07:00', '2026-12-16T09:00:00+07:00'], addressId: 'a1' }
    ]);
  });
  it('FE-COUNTER-BK-01-UTCID02 leaves unselected visit start times empty without auto-filling', () => {
    expect(buildCounterBookingInput({ ...form, lines: [{ ...home, starts: ['2026-12-15T09:00'] }] }).lines[0].starts).toEqual(['2026-12-15T09:00:00+07:00', '']);
  });
  it('FE-COUNTER-BK-01-UTCID03 omits pickup address and blank careNote when pickup is disabled', () => {
    const input = buildCounterBookingInput({ ...form, pickup: false, addressId: 'a1', careNote: '   ' });
    expect(input.pickup).toEqual({ enabled: false });
    expect(input).not.toHaveProperty('careNote');
    expect(input).not.toHaveProperty('draftId');
  });

  it('FE-COUNTER-BK-02-UTCID01 ready for checkout when customer, pet, services, times, and quote are present', () => {
    expect(isCounterBookingReady(ready)).toBe(true);
    expect(isCounterBookingReady({ ...ready, pickup: true, pickupQuote: { allowed: true, feeVnd: 40000 } })).toBe(true);
  });
  it('FE-COUNTER-BK-02-UTCID02 not ready when quote total is missing', () => {
    expect(isCounterBookingReady({ ...ready, quote: null })).toBe(false);
  });
  it('FE-COUNTER-BK-02-UTCID03 not ready when pickup is enabled but address is out of range or unquoted', () => {
    expect(isCounterBookingReady({ ...ready, pickup: true, pickupQuote: { allowed: false } })).toBe(false);
    expect(isCounterBookingReady({ ...ready, pickup: true, pickupQuote: null })).toBe(false);
  });
  it('FE-COUNTER-BK-02-UTCID04 not ready when home service line lacks addressId', () => {
    expect(isCounterBookingReady({ ...ready, lines: [bath, { ...home, addressId: '' }] })).toBe(false);
  });

  it('FE-COUNTER-BK-03-UTCID01 parses valid dd/mm/yyyy date string', () => {
    expect(counterBookingParseDdMmYyyy(' 15/12/2026 ')).toBe('2026-12-15');
  });
  it.each(['31/04/2027', '15-12-2026', '', '2026-12-15'])('FE-COUNTER-BK-03-UTCID02 rejects invalid calendar date or wrong format (%s)', text => {
    expect(counterBookingParseDdMmYyyy(text)).toBeNull();
  });
  it('FE-COUNTER-BK-03-UTCID03 accepts 29/02 only in leap years', () => {
    expect(counterBookingParseDdMmYyyy('29/02/2028')).toBe('2028-02-29');
    expect(counterBookingParseDdMmYyyy('29/02/2027')).toBeNull();
  });
});

describe('UC-70, UC-71, UC-95: goods receipt, stock status and stock adjustment', () => {
  const line = { received: '10', accepted: '8', reason: 'Bao bì rách' };
  const product = { stockOnHand: 10, quantityHeld: 4, available: 6 };
  const adjust = { product, type: 'DECREASE', quantity: '2', reason: 'DAMAGED' };

  it('FE-GRN-01-UTCID01 accepts receipt with 10 received, 8 accepted, and reject reason', () => {
    expect(validateReceiptForm({ supplierId: 'ncc1', lines: [line] })).toEqual({ fields: {}, lineFields: {} });
  });
  it('FE-GRN-01-UTCID02 reports required errors when supplier or lines are missing', () => {
    expect(validateReceiptForm({ supplierId: '', lines: [] }).fields).toEqual({ supplierId: 'REQUIRED', lines: 'REQUIRED' });
  });
  it('FE-GRN-01-UTCID03 flags received 0 (MSG113) and accepted > received (MSG119) on exact rows and fields', () => {
    const { lineFields } = validateReceiptForm({ supplierId: 'ncc1', lines: [{ received: '0', accepted: '0' }, { received: '5', accepted: '6' }] });
    expect(lineFields).toEqual({ 0: { quantityReceived: 'INVALID' }, 1: { quantityAccepted: 'INVALID' } });
  });
  it('FE-GRN-01-UTCID04 requires reject reason when items are rejected (MSG120)', () => {
    expect(validateReceiptForm({ supplierId: 'ncc1', lines: [{ ...line, reason: '  ' }] }).lineFields).toEqual({ 0: { rejectReason: 'REQUIRED' } });
  });
  it('FE-GRN-01-UTCID05 needs no reason when fully accepted and allows rejecting all (0 accepted)', () => {
    const lines = [{ received: '1', accepted: '1', reason: '' }, { received: '5', accepted: '0', reason: 'Hết hạn dùng' }];
    expect(validateReceiptForm({ supplierId: 'ncc1', lines })).toEqual({ fields: {}, lineFields: {} });
  });

  it('FE-STOCK-ADJ-01-UTCID01 accepts decreasing stock by 2 for damaged goods', () => {
    expect(validateAdjustmentForm({ ...adjust, note: 'Rách bao', referenceCode: 'PN-0001' })).toEqual({});
  });
  it('FE-STOCK-ADJ-01-UTCID02 reports field errors for missing product, type, reason, and 0 quantity', () => {
    expect(validateAdjustmentForm({ product: null, type: '', quantity: '0', reason: '' })).toEqual({ productId: 'REQUIRED', type: 'REQUIRED', reason: 'REQUIRED', quantity: 'INVALID' });
  });
  it('FE-STOCK-ADJ-01-UTCID03 rejects INCREASE paired with DAMAGED reason', () => {
    expect(validateAdjustmentForm({ ...adjust, type: 'INCREASE' })).toEqual({ reason: 'INCOMPATIBLE_WITH_TYPE' });
  });
  it('FE-STOCK-ADJ-01-UTCID04 accepts decrease up to available and rejects exceeding by 1 (MSG123); increase uncapped', () => {
    expect(validateAdjustmentForm({ ...adjust, quantity: '6' })).toEqual({});
    expect(validateAdjustmentForm({ ...adjust, quantity: '7' })).toEqual({ quantity: 'EXCEEDS_AVAILABLE' });
    expect(validateAdjustmentForm({ ...adjust, type: 'INCREASE', reason: 'RECEIPT_CORRECTION', quantity: '7' })).toEqual({});
  });
  it('FE-STOCK-ADJ-01-UTCID05 accepts 500-character note and rejects 501 characters', () => {
    expect(validateAdjustmentForm({ ...adjust, note: 'a'.repeat(500) })).toEqual({});
    expect(validateAdjustmentForm({ ...adjust, note: 'a'.repeat(501) })).toEqual({ note: 'TOO_LONG' });
  });

  it('FE-STOCK-ADJ-02-UTCID01 previews stock 10 minus 2 as 8 and plus 5 as 15', () => {
    expect([previewAdjustmentStock(product, 'DECREASE', '2'), previewAdjustmentStock(product, 'INCREASE', '5')]).toEqual([8, 15]);
  });
  it('FE-STOCK-ADJ-02-UTCID02 returns null when decrease exceeds available, quantity is fractional, or product is null', () => {
    expect([previewAdjustmentStock(product, 'DECREASE', '7'), previewAdjustmentStock(product, 'DECREASE', '1.5'), previewAdjustmentStock(null, 'DECREASE', '1')]).toEqual([null, null, null]);
  });
  it('FE-STOCK-ADJ-02-UTCID03 previews 0 when decreasing entire stock with nothing held', () => {
    expect(previewAdjustmentStock({ stockOnHand: 6, quantityHeld: 0, available: 6 }, 'DECREASE', '6')).toBe(0);
  });

  it('FE-STOCK-ADJ-03-UTCID01 previews on-hand, held, and available counts before and after decreasing by 2', () => {
    expect(previewAdjustmentImpact(product, 'DECREASE', '2')).toMatchObject({ delta: -2, stockOnHandBefore: 10, stockOnHandAfter: 8, quantityHeld: 4, availableBefore: 6, availableAfter: 4, valid: true });
  });
  it('FE-STOCK-ADJ-03-UTCID02 keeps counts unchanged and invalid when quantity is blank', () => {
    expect(previewAdjustmentImpact(product, 'DECREASE', '')).toMatchObject({ delta: 0, stockOnHandAfter: 10, availableAfter: 6, valid: false });
    expect(previewAdjustmentImpact(null, 'DECREASE', '1')).toBeNull();
  });
  it('FE-STOCK-ADJ-03-UTCID03 allows decreasing to 0 available and blocks exceeding available by 1', () => {
    expect(previewAdjustmentImpact(product, 'DECREASE', '6')).toMatchObject({ availableAfter: 0, stockOnHandAfter: 4, valid: true, exceedsAvailable: false });
    expect(previewAdjustmentImpact(product, 'DECREASE', '7')).toMatchObject({ valid: false, exceedsAvailable: true });
  });

  it('FE-PRODUCT-FMT-01-UTCID01 shows in-stock label when 20 units are available', () => {
    expect(productStockStatus({ inStock: true, available: 20 })).toMatchObject({ tone: 'in', label: 'Còn hàng' });
  });
  it('FE-PRODUCT-FMT-01-UTCID02 returns unknown tone when stock figures are missing', () => {
    expect([productStockStatus(null).tone, productStockStatus({ inStock: true }).tone]).toEqual(['unknown', 'unknown']);
  });
  it('FE-PRODUCT-FMT-01-UTCID03 classifies 0 as out, threshold 5 as low, and 6 as in stock', () => {
    expect([0, 5, 6].map(available => productStockStatus({ inStock: available > 0, available }).tone)).toEqual(['out', 'low', 'in']);
  });
});

describe('UC-08, UC-39, UC-24, UC-31: price, late fee and ranking shown on screen', () => {
  it('FE-PRICE-FMT-01-UTCID01 formats 150,000 VND per visit', () => {
    const parts = formatCatalogPriceParts({ amountVnd: 150000, currency: 'VND', unitLabel: ' buổi ' });
    expect({ ...parts, amount: plain(parts.amount) }).toEqual({ amount: '150.000 ₫', unitLabel: 'buổi' });
  });
  it('FE-PRICE-FMT-01-UTCID02 returns null when price is missing', () => {
    expect(formatCatalogPriceParts(null)).toBeNull();
  });
  it('FE-PRICE-FMT-01-UTCID03 returns null for fractional, negative, or non-VND price', () => {
    const price = { amountVnd: 150000, currency: 'VND', unitLabel: 'buổi' };
    expect([{ ...price, amountVnd: 1.5 }, { ...price, amountVnd: -1 }, { ...price, currency: 'USD' }].map(formatCatalogPriceParts)).toEqual([null, null, null]);
  });

  it('FE-CANCEL-FMT-01-UTCID01 customer-fault cancellation message states 60,000 VND 30% fee retained and remainder refunded (MSG165)', () => {
    const text = plain(staffCancellationResultMessage({ messageCode: 'MSG165', lateFeeVnd: 60000 }));
    expect(text).toContain('60.000 ₫');
    expect(text).toContain('30%');
    expect(text).toContain('hoàn');
  });
  it('FE-CANCEL-FMT-01-UTCID02 no-sitter cancellation message states no fee charged', () => {
    const text = staffCancellationResultMessage({ lateFeeVnd: 0 });
    expect(text).toContain('không tính phí');
    expect(text).not.toContain('30%');
  });
  it('FE-CANCEL-FMT-01-UTCID03 undefined server result does not claim a fee was retained', () => {
    expect(staffCancellationResultMessage(undefined)).not.toContain('Giữ lại');
  });

  const WEIGHTS = { fit: 30, travel: 25, quality: 20, reliability: 15, workload: 10 };
  const sitter = (sitterId, rank, parts) => ({ sitterId, displayName: sitterId, ranking: { status: 'SCORED', rank, score: 50,
    breakdown: Object.entries(parts).map(([key, normalized]) => ({ key, normalized, points: normalized * WEIGHTS[key] })) } });
  const near = sitter('gan', 2, { fit: 0.2, travel: 1, quality: 0.5, reliability: 0.5, workload: 0.5 });
  const skilled = sitter('gioi', 1, { fit: 1, travel: 0.2, quality: 0.5, reliability: 0.5, workload: 0.5 });

  it('FE-RANK-01-UTCID01 recalculates weighted scores and ranks using default 30-25-20-15-10 weights', () => {
    const result = simulateWeightedScores([near, skilled], WEIGHTS);
    expect(result).toMatchObject({ totalWeight: 100, validTotal: true });
    expect(result.items.map(row => [row.sitterId, row.simulatedScore, row.simulatedRank])).toEqual([['gioi', 57.5, 1], ['gan', 53.5, 2]]);
  });
  it('FE-RANK-01-UTCID02 refuses simulation when weight sum is 99 or any weight is negative', () => {
    for (const weights of [{ ...WEIGHTS, workload: 9 }, { ...WEIGHTS, workload: -10, fit: 50 }]) {
      const result = simulateWeightedScores([near, skilled], weights);
      expect(result.validTotal).toBe(false);
      expect(result.items.every(row => row.simulatedScore === null && row.simulatedRank === null)).toBe(true);
    }
  });
  it('FE-RANK-01-UTCID03 100% weight on travel ranks nearest sitter first', () => {
    const result = simulateWeightedScores([skilled, near], { fit: 0, travel: 100, quality: 0, reliability: 0, workload: 0 });
    expect(result.validTotal).toBe(true);
    expect(result.items.map(row => [row.sitterId, row.simulatedScore])).toEqual([['gan', 100], ['gioi', 20]]);
  });
  it('FE-RANK-01-UTCID04 tied scores share rank; unavailable candidate sorts last with null rank', () => {
    const result = simulateWeightedScores([{ sitterId: 'moi', displayName: 'moi', ranking: { status: 'UNAVAILABLE' } }, near, { ...near, sitterId: 'gan-2' }], WEIGHTS);
    expect(result.items.map(row => row.simulatedRank)).toEqual([1, 1, null]);
  });

  it('FE-RANK-02-UTCID01 lists strengths for close travel, high ratings, and reliable punctuality', () => {
    const row = sitter('a', 1, { fit: 0.5, travel: 0.9, quality: 0.9, reliability: 0.95, workload: 0.5 });
    row.ranking.inputs = { ratingCount: 12, completed: 20 };
    expect(summarizeCandidateStrengths(row)).toEqual(['Gần điểm chăm sóc', 'Đánh giá tốt', 'Đúng giờ, ít lỗi']);
  });
  it('FE-RANK-02-UTCID02 returns no strengths for null or unavailable candidate', () => {
    expect([summarizeCandidateStrengths(null), summarizeCandidateStrengths({ ranking: { status: 'UNAVAILABLE' } })]).toEqual([[], []]);
  });
  it('FE-RANK-02-UTCID03 omits rating and punctuality strengths when candidate has 0 ratings and 0 completed visits', () => {
    const row = sitter('b', 1, { fit: 0, travel: 0.9, quality: 0.9, reliability: 0.95, workload: 0.5 });
    row.ranking.inputs = { ratingCount: 0, completed: 0 };
    const text = summarizeCandidateStrengths(row);
    expect(text).toContain('Gần điểm chăm sóc');
    expect(text).not.toContain('Đánh giá tốt');
    expect(text).not.toContain('Đúng giờ, ít lỗi');
  });
});
