import { MAX_BOOKING_VISITS } from '../../constants/booking-policy.js';
import { AppError } from '../../utils/app-error.js';
import { schedulingDate } from '../employee-scheduling/schedule-policy.service.js';
import { exceedsBookingSpan } from '../booking-proposals/booking-span-policy.js';

const HOUR = 3600000;
const MIN_OLD_VISIT_LEAD_MS = 24 * HOUR;
const MIN_NEW_VISIT_LEAD_MS = 2 * HOUR;
const CHANGEABLE = new Set(['SCHEDULED', 'OFFERED', 'ASSIGNED']);
export const BOOKING_CHANGE_STATES = ['DISPATCH_PENDING', 'ASSIGNED', 'IN_PROGRESS'];
const MINIMUM_LEAD_MESSAGE = 'Gửi yêu cầu trước giờ cũ ít nhất 24 giờ, cho giờ mới cách bây giờ ít nhất 2 giờ.';

export function futureVisit(visit, now) {
  return CHANGEABLE.has(visit.state) && !visit.checkInAt && visit.startAt > now;
}

export function hasOldVisitChangeLeadTime(visit, now) {
  return visit.startAt - now >= MIN_OLD_VISIT_LEAD_MS;
}

export function visitSlots(visits) {
  const perDay = new Map();
  return visits.map(visit => {
    const day = schedulingDate(visit.startAt);
    const slot = perDay.get(day) ?? 0;
    perDay.set(day, slot + 1);
    return { visit, day, slot };
  });
}

function changedVisits(proposed, keptVisitIds) {
  const selected = [];
  for (const item of proposed) {
    if (+item.startAt === +item.visit.startAt) keptVisitIds.push(String(item.visit._id));
    else selected.push(item);
  }
  if (!selected.length) throw new AppError(422, 'BOOKING_CHANGE_UNCHANGED', 'Chọn giờ mới khác giờ hiện tại.');
  return { selected, keptVisitIds };
}

export function chooseChange(input, visits, now) {
  if (input.scope === 'VISIT') {
    const visit = visits.find(row => String(row._id) === input.visitId);
    if (!visit) throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Buổi không có trong lịch đặt.');
    return changedVisits([{ visit, startAt: input.startAt }], []);
  }
  const slots = visitSlots(visits).filter(({ visit }) => futureVisit(visit, now));
  const eligible = slots.filter(({ visit }) => hasOldVisitChangeLeadTime(visit, now));
  if (!eligible.length) throw new AppError(422, 'MSG54', MINIMUM_LEAD_MESSAGE);
  const slotOrder = [...new Set(eligible.map(({ slot }) => slot))].sort((a, b) => a - b);
  if (input.times.length !== 1 && slotOrder.length !== input.times.length) {
    throw new AppError(422, 'VALIDATION_FAILED', 'Chọn giờ mới cho buổi đầu đủ điều kiện đổi lịch.');
  }
  const first = eligible[0];
  let selected;
  if (input.times.length === 1) {
    const newFirst = Date.parse(input.firstDay + 'T' + input.times[0] + ':00+07:00');
    const shiftMs = newFirst - first.visit.startAt;
    selected = eligible.map(({ visit }) => ({ visit, startAt: new Date(+visit.startAt + shiftMs) }));
  } else {
    // Legacy payloads provide one explicit time for each eligible slot.
    const oldFirstDay = Date.parse(first.day + 'T00:00:00Z');
    const newFirstDay = Date.parse(input.firstDay + 'T00:00:00Z');
    selected = eligible.map(({ visit, day, slot }) => {
      const dayOffset = Date.parse(day + 'T00:00:00Z') - oldFirstDay;
      const newDay = new Date(newFirstDay + dayOffset).toISOString().slice(0, 10);
      return { visit, startAt: new Date(newDay + 'T' + input.times[slotOrder.indexOf(slot)] + ':00+07:00') };
    });
  }
  const kept = slots.filter(({ visit }) => !hasOldVisitChangeLeadTime(visit, now));
  return changedVisits(selected, kept.map(({ visit }) => String(visit._id)));
}

export function checkLeadTime(selected, now) {
  if (selected.some(({ visit, startAt }) => !futureVisit(visit, now) ||
    !hasOldVisitChangeLeadTime(visit, now) || startAt - now < MIN_NEW_VISIT_LEAD_MS)) {
    throw new AppError(422, 'MSG54', MINIMUM_LEAD_MESSAGE);
  }
}

export function newVisitLeadViolation(items, now) {
  if (items.some(item => item.newStartAt - now < MIN_NEW_VISIT_LEAD_MS)) {
    return { code: 'MSG54', reasonCode: 'NEW_TIME_TOO_SOON', message: MINIMUM_LEAD_MESSAGE };
  }
  return null;
}

export function buildChangeItems(selected) {
  return selected.map(({ visit, startAt }) => ({
    visitId: String(visit._id), oldVersion: visit.version, oldStartAt: visit.startAt, oldEndAt: visit.endAt,
    newStartAt: startAt, newEndAt: new Date(+startAt + (visit.endAt - visit.startAt))
  }));
}

export function changeDeadline(items) {
  return new Date(Math.min(...items.map(item => +item.oldStartAt)) - 6 * HOUR);
}

export function resultingSchedule(visits, items) {
  const changes = new Map(items.map(item => [item.visitId, item]));
  return visits.map(visit => {
    const item = changes.get(String(visit._id));
    return item ? { ...visit, startAt: item.newStartAt, endAt: item.newEndAt } : visit;
  }).sort((a, b) => a.startAt - b.startAt || String(a._id).localeCompare(String(b._id)));
}

export function scheduleViolation(visits) {
  if (!visits.length) return null;
  if (visits.length > MAX_BOOKING_VISITS)
    return { code: 'MSG150', reasonCode: 'TOO_MANY_VISITS', message: `Một lịch đặt có tối đa ${MAX_BOOKING_VISITS} buổi.` };
  const ordered = [...visits].sort((a, b) => a.startAt - b.startAt);
  const lastEnd = new Date(Math.max(...visits.map(visit => +visit.endAt)));
  if (exceedsBookingSpan(ordered[0].startAt, lastEnd))
    return { code: 'MSG20', reasonCode: 'BOOKING_TOO_LONG', message: 'Một lịch đặt kéo dài tối đa 30 ngày.' };
  for (let index = 1; index < ordered.length; index++) {
    const previous = ordered[index - 1];
    if (ordered[index].startAt < previous.endAt)
      return { code: 'MSG148', reasonCode: 'VISIT_BEFORE_PREVIOUS_END',
        message: 'Buổi sau phải bắt đầu khi buổi trước kết thúc hoặc muộn hơn.', time: previous.endAt };
  }
  return null;
}

const staffReasons = {
  PET_OVERLAP: 'thú cưng đã có lịch khác vào giờ đó',
  VISIT_BEFORE_PREVIOUS_END: 'một buổi bắt đầu trước khi buổi trước kết thúc',
  TOO_MANY_VISITS: `lịch đặt có hơn ${MAX_BOOKING_VISITS} buổi`,
  BOOKING_TOO_LONG: 'lịch đặt kéo dài quá 30 ngày',
  NEW_TIME_TOO_SOON: 'giờ mới không còn cách hiện tại ít nhất 2 giờ'
};

export function assertSchedule(violation, staff) {
  if (!violation) return;
  const { code, message, reasonCode, ...fields } = violation;
  if (!staff) throw new AppError(422, code, message, fields);
  const reason = staffReasons[reasonCode];
  throw new AppError(422, 'MSG151', 'Không thể duyệt thay đổi này vì ' + reason + '. Vui lòng từ chối yêu cầu.', { reasonCode, reason });
}
