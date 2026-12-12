export function comboDiscountLabel({ visitCount = null, comboPerVisitBps = null, comboMaxBps = null, multiLabel = 'Giảm nhiều buổi' } = {}) {
  const numericVisits = Number(visitCount);
  const perVisit = Number(comboPerVisitBps);
  const maxBps = Number(comboMaxBps);
  if (numericVisits === 1 || (Number.isFinite(perVisit) && Number.isFinite(maxBps) && perVisit > 0 && perVisit >= maxBps)) {
    return 'Ưu đãi đặt lịch';
  }
  return multiLabel;
}
