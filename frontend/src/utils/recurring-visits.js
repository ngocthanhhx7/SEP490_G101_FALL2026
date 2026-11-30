import { BOOKING_VISIT_LIMIT, BOOKING_VISIT_LIMIT_MESSAGE } from '../constants/booking-messages.js';
import { addCalendarDays } from './calendar-date.js';

const validDay = value => /^\d{4}-\d{2}-\d{2}$/.test(value)
  && Number.isFinite(Date.parse(value + 'T12:00Z'))
  && new Date(value + 'T12:00Z').toISOString().slice(0, 10) === value;

export function recurringVisits({ frequency, startDay, time, weekdays, ending, count, until }, minimum, maxSpanDays = 30) {
  const fail = error => ({ error, visits: [], skipped: [] });
  if (!validDay(startDay) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return fail('Chọn ngày bắt đầu và giờ chăm sóc.');
  if (frequency !== 'weekly') return fail('Chỉ hỗ trợ lịch lặp theo tuần.');
  if (!Array.isArray(weekdays) || !weekdays.length || weekdays.some(day => !Number.isInteger(day) || day < 0 || day > 6))
    return fail('Chọn ít nhất một thứ trong tuần.');
  if (!['count', 'date'].includes(ending)) return fail('Chọn cách kết thúc lịch.');
  if (ending === 'count' && Number(count) > BOOKING_VISIT_LIMIT) return fail(BOOKING_VISIT_LIMIT_MESSAGE);
  if (ending === 'count' && (!Number.isInteger(Number(count)) || count < 1)) return fail('Nhập số buổi lặp hợp lệ.');
  if (ending === 'date' && (!validDay(until) || until < startDay)) return fail('Ngày kết thúc phải từ ngày bắt đầu trở đi.');

  const visits = [];
  let day = startDay;
  while (ending === 'count' || day <= until) {
    if ((Date.parse(day + 'T12:00Z') - Date.parse(startDay + 'T12:00Z')) / 86400000 > maxSpanDays)
      return fail(`Một lịch đặt kéo dài tối đa ${maxSpanDays} ngày.`);
    const date = new Date(day + 'T12:00Z');
    if (weekdays.includes(date.getUTCDay())) visits.push(day + 'T' + time);
    if (visits.length > BOOKING_VISIT_LIMIT) return fail(BOOKING_VISIT_LIMIT_MESSAGE);
    if (ending === 'count' && visits.length === Number(count)) break;
    if (day === '9999-12-31') break;
    day = addCalendarDays(day, 1);
  }
  if (!visits.length) return fail('Không có buổi nào trong khoảng ngày đã chọn.');
  if (ending === 'count' && visits.length !== Number(count)) return fail('Lịch vượt phạm vi ngày được hỗ trợ.');
  if (visits[0] < minimum) return fail('Buổi đầu chưa đủ thời gian đặt trước. Hãy đổi giờ hoặc ngày bắt đầu.');
  return { visits, skipped: [] };
}
