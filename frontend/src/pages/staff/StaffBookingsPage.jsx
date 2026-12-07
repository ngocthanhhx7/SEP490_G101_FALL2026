import { useCallback, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Button, Notice } from '../../components/ui/index.js';
import { CursorPagination } from '../../components/ui/Pagination.jsx';
import { useSession } from '../../contexts/SessionContext.jsx';
import { useApiResource } from '../../hooks/useApiResource.js';
import { createApiClient } from '../../services/api-client.js';
import { listStaffBookings } from '../../services/staff-bookings-api.js';
import { apiErrorFeedback } from '../../utils/api-error-feedback.js';
import { bookingStatus } from '../../utils/booking-presentation.js';
import './staff-bookings.css';

const VN_ZONE = { timeZone: 'Asia/Ho_Chi_Minh' };
const DAY_FORMAT = new Intl.DateTimeFormat('en-GB', { ...VN_ZONE, day: '2-digit', month: '2-digit', year: 'numeric' });
const TIME_FORMAT = new Intl.DateTimeFormat('en-GB', { ...VN_ZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

const STATUS_OPTIONS = [
  ['', 'Tất cả trạng thái'],
  ['AWAITING_PAYMENT', 'Chờ thanh toán trước'],
  ['DISPATCH_PENDING', 'Đã xác nhận (chờ phân công)'],
  ['CARE_PLAN_PENDING', 'Chờ kế hoạch chăm sóc'],
  ['ASSIGNED', 'Đã có người chăm sóc'],
  ['IN_PROGRESS', 'Đang chăm sóc'],
  ['COMPLETED', 'Đã hoàn tất'],
  ['CLOSED', 'Đã đóng'],
  ['CANCELLED', 'Đã hủy'],
  ['PAYMENT_EXPIRED', 'Hết hạn thanh toán']
];

const VALID_STATES = new Set(STATUS_OPTIONS.map(([value]) => value).filter(Boolean));

function formatDay(value) {
  if (!value || !Number.isFinite(Date.parse(value))) return null;
  return DAY_FORMAT.format(new Date(value));
}

function formatTime(value) {
  if (!value || !Number.isFinite(Date.parse(value))) return null;
  return TIME_FORMAT.format(new Date(value));
}

function formatPaymentDeadline(value) {
  const day = formatDay(value);
  const time = formatTime(value);
  return day && time ? `Thanh toán trước ${day} ${time}` : null;
}

function formatSchedule(item) {
  const firstDay = formatDay(item.firstVisitAt);
  const lastDay = formatDay(item.lastVisitAt);
  const dateRange = firstDay && lastDay && firstDay !== lastDay
    ? `${firstDay} – ${lastDay}`
    : (firstDay ?? 'Chưa có lịch');
  const times = [...new Set((item.visitTimes ?? []).map(formatTime).filter(Boolean))];
  const timeText = times.length > 0 ? times.slice(0, 4).join(', ') + (times.length > 4 ? '…' : '') : null;
  return { dateRange, timeText };
}

export function StaffBookingsPage({ request: suppliedRequest } = {}) {
  const { getCsrfToken } = useSession();
  const request = useMemo(() => suppliedRequest ?? createApiClient({ getCsrfToken }), [suppliedRequest, getCsrfToken]);
  const [params, setParams] = useSearchParams();

  const search = params.get('search') ?? '';
  const from = params.get('from') ?? '';
  const to = params.get('to') ?? '';
  const state = VALID_STATES.has(params.get('state') ?? '') ? params.get('state') : '';

  const [draft, setDraft] = useState({ search, from, to, state });
  const [dateError, setDateError] = useState('');
  const [cursors, setCursors] = useState([null]);
  const cursor = cursors.at(-1);

  const load = useCallback(
    ({ signal }) => listStaffBookings(request, { signal, cursor, search, from, to, state }),
    [request, cursor, search, from, to, state]
  );
  const resource = useApiResource(load);
  const items = resource.data ?? [];
  const nextCursor = resource.meta?.nextCursor ?? null;

  function applyFilters(next) {
    if (next.from && next.to && next.from > next.to) {
      setDateError('Ngày bắt đầu không được sau ngày kết thúc.');
      return;
    }
    setDateError('');
    const nextParams = new globalThis.URLSearchParams();
    if (next.search.trim()) nextParams.set('search', next.search.trim());
    if (next.from) nextParams.set('from', next.from);
    if (next.to) nextParams.set('to', next.to);
    if (next.state) nextParams.set('state', next.state);
    setCursors([null]);
    setParams(nextParams);
  }

  function handleSubmit(event) {
    event.preventDefault();
    applyFilters(draft);
  }

  function handleReset() {
    const empty = { search: '', from: '', to: '', state: '' };
    setDraft(empty);
    setDateError('');
    setCursors([null]);
    setParams(new globalThis.URLSearchParams());
  }

  const hasActiveFilter = Boolean(search || from || to || state);

  return (
    <section className="staff-bookings" aria-labelledby="staff-bookings-title">
      <header className="staff-bookings__header">
        <div>
          <h1 id="staff-bookings-title">Lịch đặt</h1>
          <p>Tra cứu toàn bộ lịch chăm sóc của khách hàng theo mã lịch đặt, khách hàng, ngày chăm sóc và trạng thái.</p>
        </div>
        <Button variant="secondary" onClick={resource.retry}>Tải lại</Button>
      </header>

      <form className="staff-bookings__filters" onSubmit={handleSubmit} noValidate>
        <div className="staff-bookings__field staff-bookings__field--search">
          <label htmlFor="staff-bookings-search">Tìm kiếm</label>
          <input
            id="staff-bookings-search"
            type="search"
            maxLength={100}
            placeholder="Tên khách, số điện thoại hoặc mã lịch đặt"
            value={draft.search}
            onChange={event => setDraft(prev => ({ ...prev, search: event.target.value }))}
          />
        </div>
        <div className="staff-bookings__field">
          <label htmlFor="staff-bookings-from">Từ ngày</label>
          <input
            id="staff-bookings-from"
            type="date"
            value={draft.from}
            onChange={event => setDraft(prev => ({ ...prev, from: event.target.value }))}
          />
        </div>
        <div className="staff-bookings__field">
          <label htmlFor="staff-bookings-to">Đến ngày</label>
          <input
            id="staff-bookings-to"
            type="date"
            value={draft.to}
            onChange={event => setDraft(prev => ({ ...prev, to: event.target.value }))}
          />
        </div>
        <div className="staff-bookings__field">
          <label htmlFor="staff-bookings-state">Trạng thái</label>
          <select
            id="staff-bookings-state"
            className="staff-bookings__select"
            value={draft.state}
            onChange={event => {
              const nextState = event.target.value;
              const next = { ...draft, state: nextState };
              setDraft(next);
              applyFilters(next);
            }}
          >
            {STATUS_OPTIONS.map(([value, label]) => (
              <option key={value || 'ALL'} value={value}>{label}</option>
            ))}
          </select>
        </div>
        <div className="staff-bookings__actions">
          <Button type="submit">Tìm kiếm</Button>
          {hasActiveFilter && <Button type="button" variant="ghost" onClick={handleReset}>Đặt lại</Button>}
        </div>
      </form>

      {dateError && <p className="staff-bookings__error" role="alert">{dateError}</p>}

      {resource.status === 'loading' && <Notice state="loading" title="Đang tải danh sách lịch đặt…" />}

      {!['loading', 'success', 'empty'].includes(resource.status) && (
        <Notice
          state={resource.status === 'forbidden' ? 'forbidden' : 'error'}
          title="Chưa tải được danh sách lịch đặt"
          action={<Button variant="secondary" onClick={resource.retry}>Thử lại</Button>}
        >
          <p>{apiErrorFeedback({ status: resource.httpStatus, code: resource.code })}</p>
        </Notice>
      )}

      {['success', 'empty'].includes(resource.status) && items.length === 0 && (
        <Notice state="empty" title="Không tìm thấy lịch đặt nào." />
      )}

      {resource.status === 'success' && items.length > 0 && (
        <>
          <div className="staff-bookings__table-wrap">
            <table className="staff-bookings__table" aria-label="Danh sách lịch đặt">
              <thead>
                <tr>
                  <th scope="col">Mã lịch đặt</th>
                  <th scope="col">Khách hàng</th>
                  <th scope="col">Dịch vụ</th>
                  <th scope="col">Thú cưng</th>
                  <th scope="col">Ngày và giờ buổi</th>
                  <th scope="col">Số buổi</th>
                  <th scope="col">Trạng thái</th>
                  <th scope="col">Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {items.map(item => {
                  const code = item.bookingCode || `#${item.id.slice(-8).toUpperCase()}`;
                  const serviceLabel = [
                    item.serviceName || 'Chăm sóc thú cưng',
                    Number.isSafeInteger(item.durationMinutes) && item.durationMinutes > 0 ? `${item.durationMinutes} phút` : null
                  ].filter(Boolean).join(' · ');
                  const schedule = formatSchedule(item);
                  const deadlineText = item.state === 'AWAITING_PAYMENT' ? formatPaymentDeadline(item.paymentDeadlineAt) : null;
                  const statusText = bookingStatus(item.state)[0];

                  return (
                    <tr key={item.id}>
                      <td data-label="Mã lịch đặt">
                        <span className="staff-bookings__code">{code}</span>
                      </td>
                      <td data-label="Khách hàng">{item.customerName || '—'}</td>
                      <td data-label="Dịch vụ">{serviceLabel}</td>
                      <td data-label="Thú cưng">{item.petNames?.length ? item.petNames.join(', ') : '—'}</td>
                      <td data-label="Ngày và giờ buổi">
                        <div className="staff-bookings__cell-stack">
                          <span>{schedule.dateRange}</span>
                          {schedule.timeText && <small className="staff-bookings__meta">{schedule.timeText}</small>}
                        </div>
                      </td>
                      <td data-label="Số buổi">{item.visitCount ?? '—'}</td>
                      <td data-label="Trạng thái">
                        <div className="staff-bookings__cell-stack">
                          <span className={`staff-bookings__status staff-bookings__status--${item.state.toLowerCase()}`}>
                            {statusText}
                          </span>
                          {deadlineText && <small className="staff-bookings__meta staff-bookings__deadline">{deadlineText}</small>}
                          {item.closeReason && <small className="staff-bookings__meta">{item.closeReason}</small>}
                        </div>
                      </td>
                      <td data-label="Thao tác">
                        <Link className="staff-bookings__view-link" to={`/staff/bookings/${encodeURIComponent(item.id)}`}>
                          Xem
                        </Link>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {(cursors.length > 1 || nextCursor) && (
            <CursorPagination
              hasPrevious={cursors.length > 1}
              hasNext={Boolean(nextCursor)}
              loading={resource.status === 'loading'}
              onPrevious={() => setCursors(prev => prev.slice(0, -1))}
              onNext={() => nextCursor && setCursors(prev => [...prev, nextCursor])}
            />
          )}
        </>
      )}
    </section>
  );
}
