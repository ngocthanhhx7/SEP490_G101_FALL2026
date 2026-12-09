import {
  canProposeDispatchRecovery,
  formatDispatchDateTime,
  formatDispatchTimeRange,
  formatLocationLabel,
  formatPetSummary,
  summarizeBlockedReasons,
  summarizeCandidateStrengths
} from '../../src/utils/dispatch-format.js';

describe('dispatch-format helpers', () => {
  test('formatDispatchDateTime formats single instants in Vietnam 24h time including midnight rollover and handles invalid inputs', () => {
    expect(formatDispatchDateTime('2026-12-08T15:26:00Z')).toBe('22:26 · 08/12/2026');
    expect(formatDispatchDateTime('2026-12-08T17:30:00Z')).toBe('00:30 · 09/12/2026');
    expect(formatDispatchDateTime(null)).toBe('');
    expect(formatDispatchDateTime('invalid-date', '—')).toBe('—');
  });

  test('formatDispatchTimeRange uses unified Vietnamese weekday + dd/MM/yyyy format for same-day and cross-day visits', () => {
    expect(formatDispatchTimeRange('2026-12-10T02:00:00Z', '2026-12-10T03:00:00Z'))
      .toBe('Thứ Năm, 10/12/2026 · 09:00–10:00');
    expect(formatDispatchTimeRange('2026-12-10T15:00:00Z', '2026-12-10T23:00:00Z'))
      .toBe('Thứ Năm, 10/12/2026 22:00 – Thứ Sáu, 11/12/2026 06:00');
    expect(formatDispatchTimeRange('2026-12-13T02:00:00Z', null))
      .toBe('Chủ nhật, 13/12/2026 · 09:00');
    expect(formatDispatchTimeRange('invalid-date', 'also-invalid')).toBe('');
  });

  test('formatPetSummary and formatLocationLabel handle pet details, petNames fallback and locations', () => {
    expect(formatPetSummary({ pets: [{ name: 'Bông', species: 'DOG', weightKg: 32 }] }))
      .toBe('Bông (Chó 32 kg)');
    expect(formatPetSummary({ petNames: ['Milo', 'Mimi'] })).toBe('Milo, Mimi');
    expect(formatPetSummary({})).toBe('');
    expect(formatLocationLabel('HOME')).toBe('Tại nhà');
    expect(formatLocationLabel('FACILITY')).toBe('Tại trung tâm');
    expect(formatLocationLabel('OUTDOOR')).toBe('Ngoài trời');
    expect(formatLocationLabel('OTHER')).toBeNull();
  });

  test('summarizeBlockedReasons summarizes counts from diagnostics or blocked list', () => {
    expect(summarizeBlockedReasons([], {
      rejected: { PET_CAPABILITY_MISMATCH: 4, CONTRACT_REQUIRED: 1 }
    })).toBe('5 người chưa đạt: 4 năng lực chưa đáp ứng thú cưng, 1 hợp đồng chưa bao phủ ca.');
    expect(summarizeBlockedReasons([
      { sitterId: '1', reason: 'DAY_OFF' },
      { sitterId: '2', reason: 'DAY_OFF' }
    ])).toBe('2 người chưa đạt: 2 đã đăng ký nghỉ.');
    expect(summarizeBlockedReasons([])).toBe('');
  });

  test('summarizeCandidateStrengths avoids claiming positive reliability or rating from baseline priors when history is empty', () => {
    const noHistory = summarizeCandidateStrengths({
      ranking: {
        status: 'SCORED',
        confidence: 'LIMITED_HISTORY',
        breakdown: [
          { key: 'fit', normalized: 0, points: 0 },
          { key: 'travel', normalized: 0.28, points: 7.1 },
          { key: 'quality', normalized: 0.875, points: 17.5 },
          { key: 'reliability', normalized: 0.93, points: 14 },
          { key: 'workload', normalized: 0.79, points: 7.9 }
        ],
        inputs: { ratingCount: 0, completed: 0, faults: 0, onTime: 0, late: 0 }
      }
    });
    expect(noHistory).not.toContain('Đúng giờ, ít lỗi');
    expect(noHistory).not.toContain('Đánh giá tốt');

    const withHistory = summarizeCandidateStrengths({
      ranking: {
        status: 'SCORED',
        confidence: 'ESTABLISHED',
        breakdown: [
          { key: 'fit', normalized: 0.6, points: 18 },
          { key: 'travel', normalized: 0.85, points: 21.3 },
          { key: 'quality', normalized: 0.9, points: 18 },
          { key: 'reliability', normalized: 0.95, points: 14.3 },
          { key: 'workload', normalized: 0.8, points: 8 }
        ],
        inputs: { ratingCount: 10, completed: 20, faults: 0, onTime: 19, late: 1 }
      }
    });
    expect(withHistory).toContain('Đúng giờ, ít lỗi');
    expect(withHistory).toContain('Đánh giá tốt');
  });

  test('canProposeDispatchRecovery requires NEEDS_STAFF without pendingInvitation and candidates api', () => {
    const api = { candidates: () => {} };
    expect(canProposeDispatchRecovery({ dispatchState: 'NEEDS_STAFF', pendingInvitation: null }, api)).toBe(true);
    expect(canProposeDispatchRecovery({ pendingInvitation: null }, api)).toBe(false);
    expect(canProposeDispatchRecovery({ dispatchState: 'AWAITING_RESPONSE' }, api)).toBe(false);
    expect(canProposeDispatchRecovery({ dispatchState: 'NEEDS_STAFF', pendingInvitation: { sitterId: '1' } }, api)).toBe(false);
    expect(canProposeDispatchRecovery({ dispatchState: 'NEEDS_STAFF' }, {})).toBe(false);
  });
});
