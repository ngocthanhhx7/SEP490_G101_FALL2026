import { GroomingChip } from './GroomingChip.jsx';
import { WeekCalendar } from '../calendar/WeekCalendar.jsx';
import { msg152 } from '../../constants/grooming-messages.js';

// Step 3: a day of the seven-day window and a free time slot. A full or pet-conflicting slot is greyed out.
export function GroomingSlotsSection({ options, date, time, slots, hasPets, onDate, onTime, onRetry }) {
  return <section className="grooming-card" aria-labelledby="grooming-slots">
    <h2 id="grooming-slots">3. Chọn giờ hẹn</h2>
    <p>Chỉ hiện giờ có người chăm sóc biết tắm và cắt tỉa đang trong ca ở cửa hàng.</p>
    <WeekCalendar label="Ngày hẹn tại cửa hàng" value={date} min={options.window.firstDate} max={options.window.lastDate}
      onChange={onDate} />
    {!hasPets && <p className="grooming-hint">Chọn thú cưng và dịch vụ để xem giờ hẹn.</p>}
    {hasPets && slots.status === 'loading' && <p role="status" className="grooming-hint">Đang tải giờ hẹn…</p>}
    {hasPets && slots.status === 'error' && <p role="alert" className="grooming-inline">Chưa tải được giờ hẹn. <button type="button" onClick={onRetry}>Thử lại</button></p>}
    {hasPets && slots.status === 'success' && !slots.items.length && <div role="status" className="grooming-inline grooming-inline-warn">
      <p>Không còn giờ hẹn nào trong ngày này. Hãy chọn ngày khác.</p>
      <p>Giờ hẹn chỉ mở khi có đủ Pet Sitter phù hợp với thú cưng và dịch vụ đã chọn.</p>
      <button type="button" onClick={onRetry}>Tải lại giờ hẹn</button>
    </div>}
    {hasPets && slots.status === 'success' && slots.items.length > 0 && !slots.items.some(slot => slot.state === 'AVAILABLE') &&
      <p role="status" className="grooming-hint">Tất cả giờ hẹn hiện đều đã kín hoặc trùng lịch của thú cưng. Vui lòng chọn ngày khác.</p>}
    {hasPets && slots.status === 'success' && slots.items.length > 0 && <div className="grooming-chips" role="radiogroup" aria-label="Giờ hẹn">
      {slots.items.map((slot, index) => {
        const isPetBooked = slot.state === 'PET_ALREADY_BOOKED';
        const conflictId = isPetBooked && slot.conflictPetName ? `grooming-slot-conflict-${index}` : undefined;
        const suffix = slot.state === 'AVAILABLE' ? '' : isPetBooked ? ' · đã có lịch' : ' · đã kín';
        return <div key={slot.startAt} className={`grooming-slot-item${conflictId ? ' is-conflict' : ''}`}>
          <GroomingChip type="radio" name="grooming-time" checked={time === slot.startAt && slot.state === 'AVAILABLE'}
            disabled={slot.state !== 'AVAILABLE'} describedBy={conflictId} onChange={() => onTime(slot.startAt)}>
            {slot.time}{suffix}
          </GroomingChip>
          {conflictId && <p id={conflictId} role="alert" className="grooming-slot-conflict">{msg152(slot.conflictPetName)}</p>}
        </div>;
      })}
    </div>}
  </section>;
}
