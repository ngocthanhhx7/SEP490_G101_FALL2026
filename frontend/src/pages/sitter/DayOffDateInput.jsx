import { useRef } from 'react';
import { CalendarDays } from 'lucide-react';
import { Input } from '../../components/ui/index.js';
import { formatDayOffDate, parseDayOffDate } from '../../utils/day-off-date.js';

export function DayOffDateInput({ label, name, value, min, onChange, disabled, error }) {
  const pickerRef = useRef(null);
  return <div className="day-off-request__date-input">
    <Input label={label} type="text" name={name} value={value}
      inputMode="numeric" placeholder="dd/mm/yyyy" maxLength={10}
      autoComplete="off" onChange={event => onChange(event.target.value)}
      error={error} disabled={disabled} required />
    <input ref={pickerRef} className="day-off-request__native-date"
      type="date" tabIndex={-1} aria-hidden="true"
      min={min} value={parseDayOffDate(value) ?? ''} disabled={disabled}
      onChange={event => {
        if (event.target.value) onChange(formatDayOffDate(event.target.value));
      }} />
    <button className="day-off-request__open-calendar" type="button"
      aria-label={`Mở lịch chọn ${label.toLowerCase()}`}
      onClick={() => pickerRef.current?.showPicker?.()} disabled={disabled}>
      <CalendarDays size={18} aria-hidden="true" />
    </button>
  </div>;
}
