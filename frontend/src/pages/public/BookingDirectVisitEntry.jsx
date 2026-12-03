import { useState } from 'react';
import { parseBookingDateTime } from '../../utils/calendar-date.js';

export function BookingDirectVisitEntry({ notice, maxSpanDays, onAdd, disabled }) {
  const [date, setDate] = useState(''), [time, setTime] = useState(''), [error, setError] = useState('');
  function add() {
    const value = parseBookingDateTime(date + ' ' + time);
    if (!value) { setError('Nhập ngày và giờ hợp lệ (dd/mm/yyyy, hh:mm).'); return; }
    const problem = onAdd(value);
    setError(problem || '');
    if (!problem) { setDate(''); setTime(''); }
  }
  return <div className="booking-direct-entry">
    <p>Gõ ngày và giờ bắt đầu của một buổi, kể cả giờ không tròn (ví dụ 14:15). Vẫn áp dụng: đặt trước ít nhất {notice}, cách buổi đầu không quá {maxSpanDays} ngày, không trùng buổi đã chọn.</p>
    <div className="booking-direct-entry__fields" onKeyDown={event => {
      if (event.key === 'Enter' && event.target.tagName === 'INPUT') { event.preventDefault(); add(); }
    }}>
      <label>Ngày<input type="text" placeholder="dd/mm/yyyy" value={date} disabled={disabled} onChange={event => { setDate(event.target.value); setError(''); }} /></label>
      <label>Giờ bắt đầu<input type="time" value={time} disabled={disabled} onChange={event => { setTime(event.target.value); setError(''); }} /></label>
      <button type="button" disabled={disabled} onClick={add}>Thêm buổi</button>
    </div>
    {error && <p role="alert" className="booking-error">{error}</p>}
  </div>;
}
