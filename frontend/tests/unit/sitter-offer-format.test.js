import {
  formatOfferRemaining,
  hasPreviouslyCaredPet,
  isOfferUrgent,
  OFFER_URGENT_THRESHOLD_MS,
  PREVIOUSLY_CARED_PET_LABEL
} from '../../src/utils/sitter-offer-format.js';

describe('sitter-offer-format (IT-N07 / IT-N06)', () => {
  const nowMs = Date.parse('2026-12-06T08:00:00.000Z');
  const atMinutes = minutes => new Date(nowMs + minutes * 60000).toISOString();

  test('OFFER_URGENT_THRESHOLD_MS is 15 minutes and classifies 16m vs 15m accurately', () => {
    expect(OFFER_URGENT_THRESHOLD_MS).toBe(15 * 60 * 1000);
    expect(isOfferUrgent({ state: 'PENDING', canRespond: true, deadline: atMinutes(16) }, nowMs)).toBe(false);
    expect(isOfferUrgent({ state: 'PENDING', canRespond: true, deadline: atMinutes(15) }, nowMs)).toBe(true);
    expect(isOfferUrgent({ state: 'PENDING', canRespond: true, deadline: atMinutes(1) }, nowMs)).toBe(true);
    expect(isOfferUrgent({ state: 'PENDING', canRespond: true, deadline: atMinutes(0) }, nowMs)).toBe(false);
    expect(isOfferUrgent({ state: 'ACCEPTED', canRespond: false, deadline: atMinutes(5) }, nowMs)).toBe(false);
  });

  test('formats remaining response time and checks previously cared pets', () => {
    expect(formatOfferRemaining(atMinutes(120), nowMs)).toBe('Còn 2 giờ');
    expect(formatOfferRemaining(atMinutes(95), nowMs)).toBe('Còn 1 giờ 35 phút');
    expect(formatOfferRemaining(atMinutes(16), nowMs)).toBe('Còn 16 phút');
    expect(formatOfferRemaining(atMinutes(15), nowMs)).toBe('Còn 15 phút');
    expect(formatOfferRemaining(atMinutes(0), nowMs)).toBe('Đã hết hạn');
    expect(PREVIOUSLY_CARED_PET_LABEL).toBe('Bạn từng chăm thú này');
    expect(hasPreviouslyCaredPet([{ id: '1', previouslyCared: true }])).toBe(true);
    expect(hasPreviouslyCaredPet([{ id: '2' }])).toBe(false);
  });
});
