export const OFFER_URGENT_THRESHOLD_MS = 15 * 60 * 1000;
export const PREVIOUSLY_CARED_PET_LABEL = 'Bạn từng chăm thú này';

export function offerRemainingMs(deadline, nowMs = Date.now()) {
  const deadlineMs = Date.parse(deadline);
  if (!Number.isFinite(deadlineMs) || !Number.isFinite(nowMs)) return null;
  return deadlineMs - nowMs;
}

export function isOfferUrgent(offer, nowMs = Date.now()) {
  if (!offer || offer.state !== 'PENDING' || offer.canRespond === false) return false;
  const remaining = offerRemainingMs(offer.deadline, nowMs);
  return remaining !== null && remaining > 0 && remaining <= OFFER_URGENT_THRESHOLD_MS;
}

export function formatOfferRemaining(deadline, nowMs = Date.now()) {
  const remaining = offerRemainingMs(deadline, nowMs);
  if (remaining === null) return '';
  if (remaining <= 0) return 'Đã hết hạn';
  const totalMinutes = Math.ceil(remaining / 60000);
  if (totalMinutes < 60) return `Còn ${totalMinutes} phút`;
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return minutes > 0 ? `Còn ${hours} giờ ${minutes} phút` : `Còn ${hours} giờ`;
}

export function hasPreviouslyCaredPet(pets) {
  return Array.isArray(pets) && pets.some(pet => pet?.previouslyCared === true);
}
