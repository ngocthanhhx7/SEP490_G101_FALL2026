import { useId, useState } from 'react';
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight, ChevronUp } from 'lucide-react';
import { formatVietnamDate, formatVietnamTime } from '../../utils/calendar-date.js';

const PREVIEW_COUNT = 3;
const PAGE_SIZE = 5;

function durationLabel(minutes) {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return [hours && `${hours} giờ`, rest && `${rest} phút`].filter(Boolean).join(' ') || '0 phút';
}

// The booking flow already validates and sorts the visits together with their
// locations and pickup quotes. Pagination is presentation only; keep their indices.
export function BookingScheduleReview({ starts, visitLength, renderDetails }) {
  const [expanded, setExpanded] = useState(false);
  const [page, setPage] = useState(0);
  const listId = useId();
  const count = starts.length;
  const pages = Math.max(1, Math.ceil(count / PAGE_SIZE));
  const current = Math.min(page, pages - 1);
  const offset = expanded ? current * PAGE_SIZE : 0;
  const shown = starts.slice(offset, offset + (expanded ? PAGE_SIZE : PREVIEW_COUNT));
  const minutes = visitLength / 60000;
  const startAt = value => Date.parse(value + '+07:00');
  const endAt = value => startAt(value) + visitLength;
  return <section className="booking-schedule-review booking-schedule-review--paged" aria-label="Lịch đã chọn">
    <header className="booking-schedule-review__header">
      <CalendarDays size={24} aria-hidden="true" />
      <div><strong>Lịch chăm sóc đã chọn</strong><span>{count} buổi · Giờ Việt Nam</span></div>
    </header>
    {count > PREVIEW_COUNT && <dl className="booking-schedule-review__period">
      <div><dt>Ngày bắt đầu</dt><dd>{formatVietnamDate(startAt(starts[0]))}</dd></div>
      <div><dt>Ngày kết thúc</dt><dd>{formatVietnamDate(endAt(starts.at(-1)))}</dd></div>
    </dl>}
    <ol id={listId} className="booking-schedule-review__list" start={offset + 1}>
      {shown.map((value, index) => {
        const number = offset + index;
        const first = startAt(value), last = endAt(value);
        const day = formatVietnamDate(first), endDay = formatVietnamDate(last);
        return <li key={number} className="booking-schedule-review__visit">
          <div className="booking-schedule-review__date"><span>Buổi {number + 1}</span><strong>{day}</strong></div>
          <div className="booking-schedule-review__time"><strong>{formatVietnamTime(first)} – {formatVietnamTime(last)}</strong>
            {endDay !== day && <span>Kết thúc {endDay}</span>}<span>{durationLabel(minutes)}</span></div>
          {renderDetails && <div className="booking-schedule-review__details">{renderDetails(number)}</div>}
        </li>;
      })}
    </ol>
    {count > PREVIEW_COUNT && <>
      {expanded && <div className="booking-schedule-review__pagination">
        <div className="booking-schedule-review__controls" role="group" aria-label="Phân trang lịch chăm sóc">
          <button type="button" className="pwc-button pwc-button-secondary" disabled={current === 0} onClick={() => setPage(current - 1)}><ChevronLeft size={16} aria-hidden="true" />Trước</button>
          <span>Trang {current + 1}/{pages}</span>
          <button type="button" className="pwc-button pwc-button-secondary" disabled={current === pages - 1} onClick={() => setPage(current + 1)}>Sau<ChevronRight size={16} aria-hidden="true" /></button>
        </div>
        <span role="status">Hiển thị {offset + 1}–{offset + shown.length} trên {count} buổi</span>
      </div>}
      <button type="button" className="pwc-button pwc-button-secondary booking-schedule-review__toggle" aria-expanded={expanded} aria-controls={listId}
        onClick={() => { setExpanded(!expanded); setPage(0); }}>
        {expanded ? 'Thu gọn lịch chăm sóc' : `Xem toàn bộ ${count} buổi`}{expanded ? <ChevronUp size={16} aria-hidden="true" /> : <ChevronDown size={16} aria-hidden="true" />}
      </button>
    </>}
    <footer className="booking-schedule-review__total"><span>Tổng thời gian chăm sóc</span><strong>{durationLabel(minutes * count)}</strong></footer>
  </section>;
}
