import { useCallback, useEffect, useState } from 'react';
import {
  GROOMING_WORK_PET_STATUS_LABELS, MSG01, MSG51, msg144, msg145
} from '../../constants/grooming-messages.js';
import {
  formatCustomerDeclaration, formatPetSubtitle, formatVietnamDateLong, formatVietnamDateShort,
  formatVietnamTime, shiftVietnamDate, vietnamTodayDate
} from '../../utils/grooming-staff-format.js';
import { PetGroomingNotesHistory } from '../../components/grooming/PetGroomingNotesHistory.jsx';
import './sitter-grooming-work.css';

function newClientNoteId() {
  return globalThis.crypto?.randomUUID?.() ?? `note-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
}

function errorCopy(failure) {
  if (failure?.code === 'VERSION_CONFLICT') return 'Lịch hẹn đã thay đổi. Đang tải lại danh sách mới nhất.';
  if (failure?.code === 'FORBIDDEN') return 'Bé này không còn được giao cho bạn.';
  if (failure?.code === 'GROOMING_NOTE_NOT_ALLOWED') return 'Không thể thêm ghi chú sau khi lịch đã trả thú hoặc đã đóng.';
  if (failure?.code === 'GROOMING_NOTE_LIMIT_REACHED') return 'Mỗi thú cưng chỉ được thêm tối đa 5 ghi chú trong một lịch tại cửa hàng.';
  if (failure?.code === 'IDEMPOTENCY_CONFLICT') return 'Khoá gửi lại ghi chú đã được dùng cho nội dung khác. Vui lòng thử lại.';
  if (failure?.code === 'GROOMING_INVALID_PET_STATE') return 'Trạng thái của bé đã thay đổi. Vui lòng kiểm tra lại.';
  if (failure?.status === 422) return MSG01;
  return 'Chưa cập nhật được ca chăm sóc tại cửa hàng. Vui lòng thử lại.';
}

export function SitterGroomingWorkPage({ api }) {
  const [selectedDate, setSelectedDate] = useState(vietnamTodayDate);
  const [todayDate, setTodayDate] = useState(vietnamTodayDate);
  const [state, setState] = useState({ status: 'loading', shifts: [], totalAssignedPets: 0, items: [] });
  const [revision, setRevision] = useState(0);
  const [busyKey, setBusyKey] = useState('');
  const [banner, setBanner] = useState(null);
  const [stopOpen, setStopOpen] = useState(null);
  const [stopReasons, setStopReasons] = useState({});
  const [stopErrors, setStopErrors] = useState({});
  const [noteDrafts, setNoteDrafts] = useState({});
  const [noteKeys, setNoteKeys] = useState({});
  const [noteErrors, setNoteErrors] = useState({});

  const loadWork = useCallback(() => {
    setRevision(value => value + 1);
  }, []);

  useEffect(() => {
    if (typeof api?.listWork !== 'function') return undefined;
    let alive = true;
    setState(current => ({ ...current, status: 'loading' }));
    api.listWork({ date: selectedDate }).then(data => {
      if (!alive) return;
      if (data?.today) setTodayDate(data.today);
      setState({
        status: 'success',
        shifts: Array.isArray(data?.shifts) ? data.shifts : [],
        totalAssignedPets: Number.isSafeInteger(data?.totalAssignedPets) ? data.totalAssignedPets : (data?.items?.length ?? 0),
        items: Array.isArray(data?.items) ? data.items : []
      });
    }).catch(() => {
      if (!alive) return;
      setState(current => ({ ...current, status: 'error' }));
    });
    return () => { alive = false; };
  }, [api, selectedDate, revision]);

  async function handleStart(item) {
    const key = `${item.appointmentId}:${item.petId}:start`;
    if (busyKey) return;
    setBusyKey(key); setBanner(null);
    try {
      await api.start(item.appointmentId, item.petId, item.version);
      setBanner({ kind: 'success', text: `Đã bắt đầu làm dịch vụ cho ${item.petName}.` });
      loadWork();
    } catch (failure) {
      setBanner({ kind: 'error', text: errorCopy(failure) });
      if (failure?.code === 'VERSION_CONFLICT') loadWork();
    } finally { setBusyKey(''); }
  }

  async function handleReady(item) {
    const key = `${item.appointmentId}:${item.petId}:ready`;
    if (busyKey) return;
    setBusyKey(key); setBanner(null);
    try {
      await api.ready(item.appointmentId, item.petId, item.version);
      setBanner({ kind: 'success', text: msg144(item.petName) });
      loadWork();
    } catch (failure) {
      setBanner({ kind: 'error', text: errorCopy(failure) });
      if (failure?.code === 'VERSION_CONFLICT') loadWork();
    } finally { setBusyKey(''); }
  }

  async function handleStop(item) {
    const cardKey = `${item.appointmentId}:${item.petId}`;
    const reason = (stopReasons[cardKey] ?? '').trim();
    if (!reason) {
      setStopErrors(current => ({ ...current, [cardKey]: MSG01 }));
      return;
    }
    if (busyKey) return;
    setBusyKey(`${cardKey}:stop`); setBanner(null);
    try {
      const stopped = await api.stop(item.appointmentId, item.petId, { reason, expectedVersion: item.version });
      setStopOpen(null);
      setStopReasons(current => ({ ...current, [cardKey]: '' }));
      setStopErrors(current => ({ ...current, [cardKey]: '' }));
      setBanner({ kind: 'success', text: stopped?.message ?? msg145(item.petName) });
      loadWork();
    } catch (failure) {
      setBanner({ kind: 'error', text: errorCopy(failure) });
      if (failure?.code === 'VERSION_CONFLICT') loadWork();
    } finally { setBusyKey(''); }
  }

  async function handleSaveNote(item) {
    const cardKey = `${item.appointmentId}:${item.petId}`;
    const note = (noteDrafts[cardKey] ?? '').trim();
    if (!note) {
      setNoteErrors(current => ({ ...current, [cardKey]: MSG01 }));
      return;
    }
    if (busyKey) return;
    const clientNoteId = noteKeys[cardKey] || newClientNoteId();
    if (!noteKeys[cardKey]) {
      setNoteKeys(current => ({ ...current, [cardKey]: clientNoteId }));
    }
    setBusyKey(`${cardKey}:note`); setBanner(null);
    try {
      await api.addNote(item.appointmentId, item.petId, { note, clientNoteId });
      setNoteDrafts(current => ({ ...current, [cardKey]: '' }));
      setNoteKeys(current => {
        const next = { ...current };
        delete next[cardKey];
        return next;
      });
      setNoteErrors(current => ({ ...current, [cardKey]: '' }));
      setBanner({ kind: 'success', text: MSG51 });
      loadWork();
    } catch (failure) {
      setBanner({ kind: 'error', text: errorCopy(failure) });
    } finally { setBusyKey(''); }
  }

  return <main className="grooming-work">
    <header className="grooming-work__header">
      <div>
        <h1 data-duplicate-title>Chăm sóc tại cửa hàng</h1>
        <p className="grooming-work__subtitle">
          Theo dõi các bé được giao trong ca tại cửa hàng, cập nhật tiến độ và ghi chú hồ sơ thú cưng.
        </p>
      </div>
      <div className="grooming-work__date-controls" aria-label="Chọn ngày xem ca chăm sóc tại cửa hàng">
        <button
          type="button"
          className="grooming-work__nav-btn"
          aria-label="Ngày trước"
          disabled={Boolean(busyKey)}
          onClick={() => setSelectedDate(current => shiftVietnamDate(current, -1))}>
          ‹
        </button>
        <label className="grooming-work__date-field">
          <span className="grooming-work__date-pretty" aria-hidden="true">
            {formatVietnamDateLong(selectedDate)}
          </span>
          <input
            type="date"
            aria-label="Ngày làm việc"
            value={selectedDate}
            disabled={Boolean(busyKey)}
            onChange={event => { if (event.target.value) setSelectedDate(event.target.value); }}
          />
        </label>
        <button
          type="button"
          className="grooming-work__nav-btn"
          aria-label="Ngày sau"
          disabled={Boolean(busyKey)}
          onClick={() => setSelectedDate(current => shiftVietnamDate(current, 1))}>
          ›
        </button>
        <button
          type="button"
          className="grooming-work__today-btn"
          disabled={Boolean(busyKey) || selectedDate === todayDate}
          onClick={() => setSelectedDate(todayDate)}>
          Hôm nay
        </button>
      </div>
    </header>

    <section className="grooming-work__shift-strip" aria-label="Ca tại cửa hàng">
      {state.shifts.length > 0
        ? state.shifts.map(shift => (
          <div key={`${shift.date}-${shift.startLocalTime}-${shift.endLocalTime}`} className="grooming-work__shift-row">
            <strong>Ca tại cửa hàng: {shift.startLocalTime}–{shift.endLocalTime}</strong>
            <span>{formatVietnamDateShort(shift.date)}</span>
            <span className="grooming-work__shift-count">{shift.assignedPetCount} bé được giao</span>
          </div>
        ))
        : <div className="grooming-work__shift-row grooming-work__shift-row--empty">
          <strong>Ca tại cửa hàng ngày {formatVietnamDateShort(selectedDate)}</strong>
          <span>{state.totalAssignedPets} bé được giao</span>
        </div>}
    </section>

    {banner && (
      <p
        role={banner.kind === 'error' ? 'alert' : 'status'}
        className={`grooming-work__banner grooming-work__banner--${banner.kind}`}>
        {banner.text}
      </p>
    )}

    {state.status === 'loading' && !state.items.length && (
      <p role="status" className="grooming-work__empty">Đang tải danh sách thú được giao…</p>
    )}
    {state.status === 'error' && (
      <p role="alert" className="grooming-work__empty">
        Chưa tải được ca chăm sóc tại cửa hàng.{' '}
        <button type="button" className="grooming-work__secondary-btn" onClick={loadWork}>Thử lại</button>
      </p>
    )}
    {state.status === 'success' && !state.items.length && (
      <section className="grooming-work__empty-card">
        <h2>Chưa có bé nào được giao</h2>
        <p>Khi nhân viên cửa hàng check-in và giao bé trong ca ngày {formatVietnamDateShort(selectedDate)}, thông tin bé sẽ hiện tại đây.</p>
      </section>
    )}

    {state.items.length > 0 && <div className="grooming-work__cards">
      {state.items.map(item => {
        const cardKey = `${item.appointmentId}:${item.petId}`;
        const statusLabel = GROOMING_WORK_PET_STATUS_LABELS[item.status] ?? 'Chưa xác định';
        const subtitle = formatPetSubtitle(item);
        const isStopping = stopOpen === cardKey;
        const canStop = ['CHECKED_IN', 'IN_PROGRESS'].includes(item.status);
        return <article key={cardKey} className="grooming-work__card">
          <div className="grooming-work__card-head">
            <div>
              <h2 className="grooming-work__pet-name">{item.petName}</h2>
              {item.careNote && <p style={{ overflowWrap: 'anywhere' }}><strong>Dặn dò của khách</strong> {item.careNote}</p>}
              {subtitle && <p className="grooming-work__pet-sub">{subtitle}</p>}
            </div>
            <span className={`grooming-work__status grooming-work__status--${item.status}`}>
              {statusLabel}
            </span>
          </div>

          <dl className="grooming-work__meta">
            <div>
              <dt>Khách hàng</dt>
              <dd>{item.customerName}</dd>
            </div>
            <div>
              <dt>Giờ check-in</dt>
              <dd>{item.checkInAt ? formatVietnamTime(item.checkInAt) : item.startLocalTime}</dd>
            </div>
            <div>
              <dt>Mã lịch</dt>
              <dd>{item.appointmentCode}</dd>
            </div>
          </dl>

          <p className="grooming-work__box">
            <strong>Khách khai:</strong> {formatCustomerDeclaration(item)}
          </p>

          {item.checkInCondition && (
            <p className="grooming-work__box grooming-work__box--checkin">
              <strong>Ghi chú lúc check-in:</strong> {item.checkInCondition}
            </p>
          )}

          {item.status === 'STOPPED' && item.stopReason && (
            <p className="grooming-work__box grooming-work__box--stopped">
              <strong>Lý do dừng vì nguy hiểm:</strong> {item.stopReason}
            </p>
          )}

          <div className="grooming-work__actions">
            {item.status === 'CHECKED_IN' && (
              <button
                type="button"
                className="grooming-work__primary-btn"
                disabled={Boolean(busyKey)}
                onClick={() => handleStart(item)}>
                Bắt đầu
              </button>
            )}
            {item.status === 'IN_PROGRESS' && (
              <button
                type="button"
                className="grooming-work__primary-btn"
                disabled={Boolean(busyKey)}
                onClick={() => handleReady(item)}>
                Xong, sẵn sàng
              </button>
            )}
            {canStop && (
              <button
                type="button"
                className="grooming-work__danger-btn"
                disabled={Boolean(busyKey)}
                onClick={() => {
                  setStopOpen(isStopping ? null : cardKey);
                  setStopErrors(current => ({ ...current, [cardKey]: '' }));
                }}>
                Dừng vì nguy hiểm
              </button>
            )}
          </div>

          {isStopping && canStop && (
            <div className="grooming-work__stop-form">
              <label className="grooming-work__field">
                <span>Lý do dừng vì nguy hiểm (bắt buộc)</span>
                <textarea
                  rows={3}
                  maxLength={1000}
                  value={stopReasons[cardKey] ?? ''}
                  disabled={Boolean(busyKey)}
                  placeholder="Mô tả biểu hiện nguy hiểm hoặc lý do không thể tiếp tục làm cho bé..."
                  onChange={event => {
                    setStopReasons(current => ({ ...current, [cardKey]: event.target.value }));
                    setStopErrors(current => ({ ...current, [cardKey]: '' }));
                  }}
                />
              </label>
              {stopErrors[cardKey] && <p role="alert" className="grooming-work__field-error">{stopErrors[cardKey]}</p>}
              <div className="grooming-work__inline-actions">
                <button
                  type="button"
                  className="grooming-work__danger-solid-btn"
                  disabled={Boolean(busyKey)}
                  onClick={() => handleStop(item)}>
                  Xác nhận dừng
                </button>
                <button
                  type="button"
                  className="grooming-work__secondary-btn"
                  disabled={Boolean(busyKey)}
                  onClick={() => setStopOpen(null)}>
                  Huỷ
                </button>
              </div>
            </div>
          )}

          <div className="grooming-work__notes-section">
            <h3>Ghi vào hồ sơ thú cưng</h3>
            <PetGroomingNotesHistory
              appointmentId={item.appointmentId}
              petId={item.petId}
              initialNotes={item.groomingNotes}
              totalCount={item.groomingNotesTotal}
              loadNotesPage={api?.listNotes}
              listClassName="grooming-work__notes-list"
              badgeClassName="grooming-work__note-tag"
              buttonClassName="grooming-work__secondary-btn"
            />
            {item.canAddNote !== false
              ? <>
                <label className="grooming-work__field">
                  <span className="grooming-work__sr-label">Nội dung ghi chú cho {item.petName}</span>
                  <textarea
                    rows={2}
                    maxLength={1000}
                    value={noteDrafts[cardKey] ?? ''}
                    disabled={Boolean(busyKey)}
                    placeholder="Ghi chú hành vi, độ nhạy cảm hoặc lưu ý cho lần check-in sau..."
                    onChange={event => {
                      setNoteDrafts(current => ({ ...current, [cardKey]: event.target.value }));
                      setNoteKeys(current => {
                        if (!current[cardKey]) return current;
                        const next = { ...current };
                        delete next[cardKey];
                        return next;
                      });
                      setNoteErrors(current => ({ ...current, [cardKey]: '' }));
                    }}
                  />
                </label>
                {noteErrors[cardKey] && <p role="alert" className="grooming-work__field-error">{noteErrors[cardKey]}</p>}
                <div>
                  <button
                    type="button"
                    className="grooming-work__secondary-btn"
                    disabled={Boolean(busyKey)}
                    onClick={() => handleSaveNote(item)}>
                    {busyKey === `${cardKey}:note` ? 'Đang lưu…' : 'Lưu ghi chú'}
                  </button>
                </div>
              </>
              : <p className="grooming-work__subtitle">Lịch đã trả thú hoặc đã đóng, không thể thêm ghi chú mới.</p>}
          </div>
        </article>;
      })}
    </div>}
  </main>;
}
