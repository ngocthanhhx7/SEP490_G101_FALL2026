import { useEffect, useRef, useState } from 'react';
import { BOOKING_VISIT_LIMIT_MESSAGE } from '../../constants/booking-messages.js';
import { recurringVisits } from '../../utils/recurring-visits.js';

const days = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
const labelDate = day => day.split('-').reverse().join('/');

export function RecurringSchedule({ initial, minimum, maxSpanDays = 30, replacing, onApply, onCancel }) {
  const dialog = useRef(null);
  useEffect(() => {
    const node = dialog.current;
    if (node.showModal) node.showModal();
    else node.setAttribute('open', '');
    return () => node.close?.();
  }, []);
  const [day, hour] = (initial || minimum).split('T');
  const [rule, setRule] = useState({ frequency: 'weekly', startDay: day, time: hour,
    weekdays: [new Date(day + 'T12:00Z').getUTCDay()], ending: 'count', count: 4, until: day });
  const [scope, setScope] = useState('ALL');
  function changeStart(startDay) {
    const weekday = value => new Date(value + 'T12:00Z').getUTCDay();
    const followsStart = rule.weekdays.length === 1 && rule.weekdays[0] === weekday(rule.startDay);
    update({ startDay, ...(followsStart && startDay ? { weekdays: [weekday(startDay)] } : {}),
      ...(rule.until === rule.startDay ? { until: startDay } : {}) });
  }
  const update = patch => setRule(current => ({ ...current, ...patch }));
  const { visits, error } = recurringVisits(rule, minimum, maxSpanDays);
  const tooManyVisits = error === BOOKING_VISIT_LIMIT_MESSAGE;
  return <dialog ref={dialog} className="booking-repeat" aria-labelledby="booking-repeat-title"
    onCancel={event => { event.preventDefault(); onCancel(); }}>
    <header className="booking-repeat__header"><h2 id="booking-repeat-title">Thiết lập lịch lặp</h2>
      <button type="button" aria-label="Đóng thiết lập lịch lặp" onClick={onCancel}>×</button></header>
    <div className="booking-repeat__body"><div className="booking-repeat__settings">
      <p className="booking-schedule-hint">Lặp theo tuần · trong tối đa {maxSpanDays} ngày.</p>
      <div className="booking-fields">
      <label>Ngày bắt đầu<input type="date" min={minimum.slice(0,10)} value={rule.startDay} onChange={e => changeStart(e.target.value)} /></label>
      <label>Giờ chăm sóc<input type="time" value={rule.time} onChange={e => update({ time: e.target.value })} /></label>
    </div>
    <fieldset className="booking-repeat__days"><legend>Lặp vào các thứ</legend>
      {[1,2,3,4,5,6,0].map(n => <label key={n}><input type="checkbox" checked={rule.weekdays.includes(n)}
        onChange={e => update({ weekdays: e.target.checked ? [...rule.weekdays,n] : rule.weekdays.filter(d => d !== n) })} />{days[n]}</label>)}
    </fieldset>
    <div className="booking-fields"><label>Kết thúc<select value={rule.ending} onChange={e => update({ ending: e.target.value })}>
      <option value="count">Sau số buổi</option><option value="date">Đến ngày</option></select></label>
      {rule.ending === 'count' ? <label>Số buổi lặp<input type="number" min="1" value={rule.count} aria-invalid={tooManyVisits} aria-describedby={tooManyVisits ? 'booking-repeat-error' : undefined} onChange={e => update({ count: e.target.value })} /></label>
        : <label>Ngày cuối<input type="date" min={rule.startDay} value={rule.until} onChange={e => update({ until: e.target.value })} /></label>}
    </div>
    {replacing && (
      <div className="booking-fields">
        <label>
          Phạm vi áp dụng trên bản nháp
          <select value={scope} onChange={e => setScope(e.target.value)}>
            <option value="ALL">Thay toàn bộ lịch đang chọn</option>
            <option value="FOLLOWING">Giữ buổi trước, áp dụng từ buổi đang chọn</option>
            <option value="SINGLE">Chỉ cập nhật buổi đang chọn ({labelDate(rule.startDay)} {rule.time})</option>
          </select>
        </label>
      </div>
    )}
    </div><aside className="booking-repeat__agenda" aria-live="polite"><h3>Lịch dự kiến</h3>
    {error ? <p id="booking-repeat-error" className="booking-error">{error}</p> : <><p>{scope === 'SINGLE' ? 1 : visits.length} buổi · Giờ Việt Nam</p>
      <ol className="booking-repeat__preview">{(scope === 'SINGLE' ? [`${rule.startDay}T${rule.time}`] : visits).map(value => {
        const weekdayLabel = days[new Date(value.slice(0, 10) + 'T12:00Z').getUTCDay()];
        return <li key={value}><span>{weekdayLabel} · {labelDate(value.slice(0,10))}</span><time>{value.slice(11)}</time></li>;
      })}</ol>
      </>}</aside></div>
    <footer className="booking-repeat__footer">
      {replacing && <small>{scope === 'ALL' ? 'Áp dụng sẽ thay các buổi đang chọn.' : scope === 'FOLLOWING' ? 'Các buổi trước buổi đang chọn được giữ nguyên.' : 'Chỉ cập nhật khung giờ cho buổi đang chọn.'}</small>}
      <div><button type="button" className="booking-repeat__cancel" onClick={onCancel}>Hủy</button>
      <button type="button" className="booking-repeat__apply" disabled={!!error} onClick={() => onApply(scope === 'SINGLE' ? [`${rule.startDay}T${rule.time}`] : visits, scope)}>Dùng lịch này</button></div>
    </footer>
  </dialog>;
}
