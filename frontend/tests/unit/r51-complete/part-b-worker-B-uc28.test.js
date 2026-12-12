import { visitDisplayStatus, visitMovedLabel, groupVisitsByVietnamDay } from '../../../src/utils/visit-schedule-format.js';
import { VISIT_AWAITING_PAYMENT } from '../../../src/constants/booking-messages.js';

test('R51-C243-01-UTCID01 scheduled unpaid visit shows awaiting payment', () => {
  expect(visitDisplayStatus({ state: 'SCHEDULED', hasPendingOffer: true }, { awaitingPayment: true })).toEqual({ key: 'AWAITING_PAYMENT', label: VISIT_AWAITING_PAYMENT, tone: 'waiting' });
});
test('R51-C243-01-UTCID02 cancelled status takes precedence over unpaid booking', () => {
  expect(visitDisplayStatus({ state: 'SCHEDULED' }, { awaitingPayment: true, bookingCancelled: true })).toMatchObject({ key: 'CANCELLED', tone: 'cancelled' });
});
test('R51-C243-01-UTCID03 paid scheduled visit with open offer shows offered', () => {
  expect(visitDisplayStatus({ state: 'SCHEDULED', hasPendingOffer: true }, { awaitingPayment: false })).toMatchObject({ key: 'OFFERED', tone: 'waiting' });
});
test('R51-C243-02-UTCID01 changed end time alone shows old time range', () => {
  expect(visitMovedLabel({ previousStartAt: '2026-12-13T03:00:00Z', startAt: '2026-12-13T03:00:00Z', previousEndAt: '2026-12-13T04:00:00Z', endAt: '2026-12-13T04:30:00Z' })).toBe('Đã đổi giờ từ 10:00 – 11:00');
});
test('R51-C243-02-UTCID02 date change shows prior range and date', () => {
  expect(visitMovedLabel({ previousStartAt: '2026-12-12T03:00:00Z', startAt: '2026-12-13T03:00:00Z', previousEndAt: '2026-12-12T04:00:00Z', endAt: '2026-12-13T04:00:00Z' })).toBe('Đã đổi giờ từ 10:00 – 11:00 12/12');
});
test('R51-C243-02-UTCID03 identical times and invalid start do not show a moved label', () => {
  const same = { previousStartAt: '2026-12-13T03:00:00Z', startAt: '2026-12-13T03:00:00Z', previousEndAt: '2026-12-13T04:00:00Z', endAt: '2026-12-13T04:00:00Z' };
  expect(visitMovedLabel(same)).toBeNull();
  expect(visitMovedLabel({ ...same, previousStartAt: 'invalid' })).toBeNull();
});
test('R51-C243-03-UTCID01 group visits by Vietnam day and propagate unpaid status', () => {
  const visits = [{ id: 'later', state: 'SCHEDULED', startAt: '2026-12-13T17:00:00Z', endAt: '2026-12-13T18:00:00Z' }, { id: 'earlier', state: 'SCHEDULED', startAt: '2026-12-13T16:59:00Z', endAt: '2026-12-13T17:59:00Z' }];
  expect(groupVisitsByVietnamDay(visits, { now: Date.parse('2026-12-13T03:00:00Z'), awaitingPayment: true })).toMatchObject([{ dateKey: '2026-12-13', isToday: true, visits: [{ id: 'earlier', status: { key: 'AWAITING_PAYMENT' } }] }, { dateKey: '2026-12-14', isToday: false, visits: [{ id: 'later', status: { key: 'AWAITING_PAYMENT' } }] }]);
  expect(visits.map(v => v.id)).toEqual(['later','earlier']);
});
test('R51-C243-03-UTCID02 cancelled schedule card remains non-clickable with unpaid flag', () => {
  expect(groupVisitsByVietnamDay([{ id: 'v1', state: 'SCHEDULED', startAt: '2026-12-13T03:00:00Z', endAt: '2026-12-13T04:00:00Z' }], { bookingCancelled: true, awaitingPayment: true })).toMatchObject([{ visits: [{ id: 'v1', status: { key: 'CANCELLED' }, cancelled: true, clickable: false }] }]);
});
test('R51-C243-03-UTCID03 no visits produces no day columns', () => {
  expect(groupVisitsByVietnamDay([], { awaitingPayment: true })).toEqual([]);
});
