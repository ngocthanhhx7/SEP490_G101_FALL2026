// UC25-only calendar variant. Shared calendar source and consumers stay unchanged.
import { useMemo, useState } from 'react';
import { timelineMinute } from './UC25CalendarTimeline.jsx';
import { UC25WeekCalendar } from './UC25WeekCalendar.jsx';
import { addCalendarDays, formatBookingDateTime, mondayOf, parseBookingDateTime } from '../../utils/calendar-date.js';

const MOBILE_DAY_NAMES = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];

function formatMobileDate(day) {
  return day ? `${day.slice(8, 10)}/${day.slice(5, 7)}/${day.slice(0, 4)}` : '';
}

export function UC25BookingDateTime({ label, value, onChange, today, minimum, name, disabled, readOnly, compact = false, visits, activeVisit = 0, durationMinutes, markedDays, error = '', errorId, onPickVisit, onEditVisit, onRemoveVisit, canPickVisit, directEntry }) {
  const [visible, setVisible] = useState(!compact);
  const [draftDay, setDraftDay] = useState('');
  const [manualDraft, setManualDraft] = useState(null);
  const [manualTouched, setManualTouched] = useState(false);
  const [savedDay = '', time = ''] = value.split('T');
  const minDay = minimum.slice(0, 10);
  const defaultMobileDay = savedDay || (today >= minDay ? today : minDay);
  const day = draftDay || savedDay || (compact ? defaultMobileDay : '');
  const slotStepMinutes = durationMinutes > 0 && durationMinutes <= 20 ? 15 : 30;
  const selectedEnd = time && durationMinutes > 0 ? timelineMinute(time) + durationMinutes : null;
  const endLabel = selectedEnd === null ? '' : '–' + [Math.floor(selectedEnd / 60) % 24, selectedEnd % 60]
    .map(part => String(part).padStart(2, '0')).join(':') + (selectedEnd >= 1440 ? ' (+1 ngày)' : '');

  const mobileWeekStart = mondayOf(day || today);
  const mobileWeekDays = useMemo(
    () => MOBILE_DAY_NAMES.map((shortName, index) => ({ shortName, day: addCalendarDays(mobileWeekStart, index) })),
    [mobileWeekStart]
  );
  const mobileQuickSlots = useMemo(() => {
    const slots = [];
    for (let minute = 7 * 60; minute <= 21 * 60 + 30; minute += slotStepMinutes) {
      const hour = String(Math.floor(minute / 60)).padStart(2, '0');
      const mins = String(minute % 60).padStart(2, '0');
      slots.push(`${hour}:${mins}`);
    }
    return slots;
  }, [slotStepMinutes]);

  function changeNative(event) {
    const nextValue = event.target.value;
    if (nextValue && !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(nextValue)) return;
    onChange(nextValue);
    setDraftDay('');
  }
  const manualValue = manualDraft !== null && !value ? manualDraft : formatBookingDateTime(value);
  const invalidManual = !compact && manualTouched && Boolean(manualValue) && !parseBookingDateTime(manualValue);
  const directField = <label className="pwc-booking-daytime__manual">{label}
    {!compact && !readOnly ? <input type="text" name={name} placeholder="dd/mm/yyyy hh:mm" autoComplete="off"
      value={manualValue} disabled={disabled} aria-invalid={Boolean(error) || invalidManual}
      aria-describedby={[error && errorId, invalidManual && `${errorId || 'booking-date'}-format`].filter(Boolean).join(' ') || undefined}
      onBlur={() => setManualTouched(true)} onChange={event => {
        const text = event.target.value;
        const next = parseBookingDateTime(text);
        setManualDraft(next ? null : text);
        setDraftDay('');
        onChange(next);
      }} /> :
    <input type="datetime-local" name={name} required={compact && !value} readOnly={readOnly} disabled={disabled}
      value={value} aria-invalid={Boolean(error)} aria-describedby={error && errorId ? errorId : undefined}
      onChange={changeNative} />}
    {invalidManual && <span id={`${errorId || 'booking-date'}-format`} className="booking-error" role="alert">Nhập ngày giờ hợp lệ theo dd/mm/yyyy hh:mm, ví dụ 03/12/2026 21:00.</span>}
  </label>;

  const pickSlotValue = (selectedDate, selectedTime) => {
    setManualDraft(null);
    setManualTouched(false);
    (onPickVisit ?? onChange)(`${selectedDate}T${selectedTime}`);
    setDraftDay('');
  };

  return <div className="pwc-booking-daytime uc25-booking-calendar"
    style={durationMinutes > 0 ? {
      '--uc25-desktop-hour': Math.max(slotStepMinutes === 15 ? 88 : 54, Math.ceil(1440 / durationMinutes)) + 'px',
      '--uc25-mobile-hour': Math.max(88, Math.ceil(2640 / durationMinutes)) + 'px'
    } : undefined}>
    {error && <p id={errorId} data-uc25-error="schedule" tabIndex={-1} className="booking-error pwc-booking-daytime__error uc25-calendar-validation" role="alert">{error}</p>}
    {compact && !readOnly && !visible && (
      <div className="pwc-calendar-mobile-slots" aria-label="Chọn nhanh ngày và giờ chăm sóc">
        <div className="pwc-week-calendar__toolbar">
          <strong>Ngày {formatMobileDate(day)}</strong>
          <div className="pwc-week-calendar__navigation">
            <button type="button" onClick={() => setDraftDay(today >= minDay ? today : minDay)} disabled={day === (today >= minDay ? today : minDay)}>Hôm nay</button>
            <button type="button" onClick={() => setDraftDay(addCalendarDays(mobileWeekStart, -7))} disabled={addCalendarDays(mobileWeekStart, -1) < minDay}>Tuần trước</button>
            <button type="button" onClick={() => setDraftDay(addCalendarDays(mobileWeekStart, 7))}>Tuần sau</button>
          </div>
        </div>
        <div className="pwc-calendar-mobile-days" role="group" aria-label="Chọn ngày trong tuần">
          {mobileWeekDays.map(item => (
            <button
              key={item.day}
              type="button"
              disabled={disabled || item.day < minDay}
              aria-pressed={day === item.day}
              onClick={() => setDraftDay(item.day)}
            >
              <span>{item.shortName}</span>
              <time dateTime={item.day}>{Number(item.day.slice(-2))}</time>
            </button>
          ))}
        </div>
        <div className="pwc-calendar-mobile-grid" role="group" aria-label={`Chọn khung giờ ngày ${formatMobileDate(day)}`}>
          {mobileQuickSlots.map(slotTime => {
            const isoSlot = `${day}T${slotTime}`;
            const selectedHere = value === isoSlot;
            const enabled = !disabled && isoSlot >= minimum && (!canPickVisit || canPickVisit(isoSlot));
            return (
              <button
                key={slotTime}
                type="button"
                disabled={!enabled && !selectedHere}
                aria-pressed={selectedHere}
                onClick={() => pickSlotValue(day, slotTime)}
              >
                {slotTime}
              </button>
            );
          })}
        </div>
        <p className="pwc-calendar-availability-note">
          Khung giờ mở chỉ phản ánh thời gian đặt hợp lệ; hệ thống xác minh và sắp xếp người chăm sóc ở bước tiếp theo.
        </p>
      </div>
    )}
    {compact && !readOnly && <button type="button" className="pwc-button pwc-button-secondary" aria-expanded={visible}
      disabled={disabled} onClick={() => setVisible(open => !open)}>{visible ? 'Ẩn lịch tuần' : 'Mở lịch tuần'}</button>}
    {(!compact || visible) && !readOnly && <>
      <UC25WeekCalendar value={day} today={today} min={minDay} markedDays={markedDays} monthOverview={!compact}
        onChange={selectedDay => {
          setManualDraft(null);
          setManualTouched(false);
          setDraftDay(selectedDay);
          // A highlighted day must agree with the value submitted by the form.
          if (time && !onPickVisit) onChange(`${selectedDay}T${time}` >= minimum ? `${selectedDay}T${time}` : '');
        }}
        legend={<div className="pwc-booking-legend" aria-label="Chú thích lịch">
          <span data-kind="open">Có thể chọn (chưa xác minh người chăm sóc)</span>
          <span data-kind="disabled">Không thể đặt (quá hạn / trùng lịch)</span>
          <span data-kind="selected">Buổi đang chỉnh</span>
          {visits?.length > 1 && <span data-kind="other">Buổi khác trong lịch</span>}
        </div>}
        timeline={{
          label: 'Chọn giờ trên lịch', initiallyAt: time, selectedAt: value, slotStepMinutes,
          canPick: (date, hour) => !disabled && `${date}T${hour}` >= minimum && (!canPickVisit || canPickVisit(`${date}T${hour}`)),
          onPick: pickSlotValue,
          eventsFor: date => (visits ?? [value]).flatMap((visit, index) => {
            if (!visit) return [];
            const hour = visit.slice(11);
            const startMinute = timelineMinute(hour);
            const duration = durationMinutes > 0 ? durationMinutes : 0;
            const offset = (Date.parse(date + 'T00:00Z') - Date.parse(visit.slice(0, 10) + 'T00:00Z')) / 86400000;
            const start = startMinute - offset * 1440;
            const end = start + (duration || 30);
            if (start >= 1440 || end <= 0 || (!duration && offset !== 0)) return [];
            const finish = (startMinute + duration) % 1440;
            const until = [Math.floor(finish / 60), finish % 60].map(n => String(n).padStart(2, '0')).join(':');
            const range = duration ? hour + '–' + until + (startMinute + duration >= 1440 ? ' (+1 ngày)' : '') : hour;
            return [{ key: index, start: Math.max(0, start), end: Math.min(1440, end),
              label: range, detail: `Buổi ${index + 1}`, kind: index === activeVisit ? 'selected' : undefined,
              ...(onEditVisit && !disabled ? { onOpen: () => onEditVisit(index) } : {}),
              ...(onRemoveVisit && !disabled ? { onRemove: () => onRemoveVisit(index) } : {}) }];
          })
        }} />
      <p className="pwc-calendar-availability-note">
        Khung giờ trống cho phép đặt theo thời gian hợp lệ; khả năng phục vụ thực tế của người chăm sóc được kiểm tra sau khi xác nhận lịch.
      </p>
      <p className="pwc-calendar-time-caption">{savedDay && time
        ? `Đã chọn ${time}${endLabel} ngày ${savedDay.slice(8)}/${savedDay.slice(5, 7)}`
        : 'Chọn một ô giờ trên lịch.'}</p>
      {day && <label className="pwc-booking-daytime__manual">Chọn giờ khác trong ngày {day.slice(8)}/{day.slice(5, 7)}
        <input type="time" value={savedDay === day ? time : ''} disabled={disabled}
          aria-invalid={Boolean(error)} aria-describedby={error && errorId ? errorId : undefined}
          onChange={event => {
            const hour = event.target.value;
            setManualDraft(null);
            setManualTouched(false);
            setDraftDay(day);
            if (onPickVisit && day !== savedDay && hour) onPickVisit(`${day}T${hour}`);
            else onChange(hour ? `${day}T${hour}` : '');
          }} />
      </label>}
    </>}
    {compact || readOnly ? (
      <>
        {!readOnly && directEntry && (
          <details className="pwc-booking-daytime__direct">
            <summary>Nhập ngày giờ trực tiếp</summary>
            {directEntry}
          </details>
        )}
        {readOnly && directField}
      </>
    ) : <details className="pwc-booking-daytime__direct">
      <summary>Nhập ngày giờ trực tiếp</summary>
      {directEntry ?? directField}
    </details>}
  </div>;
}
