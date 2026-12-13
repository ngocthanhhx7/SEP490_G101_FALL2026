import { useCallback, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Eye, Plus, ReceiptText, RefreshCw } from 'lucide-react';
import { PaymentReceiptModal } from '../../components/common/PaymentReceiptModal.jsx';
import { RowActionMenu } from '../../components/common/RowActionMenu.jsx';
import { Button, Notice } from '../../components/ui/index.js';
import { CursorPagination } from '../../components/ui/Pagination.jsx';
import { GROOMING_STAFF_STATUS_LABELS } from '../../constants/grooming-messages.js';
import { useSession } from '../../contexts/SessionContext.jsx';
import { useApiResource } from '../../hooks/useApiResource.js';
import { createApiClient } from '../../services/api-client.js';
import { listStaffBookings } from '../../services/staff-bookings-api.js';
import { apiErrorFeedback } from '../../utils/api-error-feedback.js';
import { bookingMoney, bookingStatus } from '../../utils/booking-presentation.js';
import { hasRole } from '../../utils/role-access.js';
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
const WORKFLOW_OPTIONS = [
  ['', 'Tất cả quy trình'],
  ['VISIT_BASED', 'Theo buổi chăm sóc'],
  ['GROOMING', 'Grooming tại cửa hàng']
];
const LOCATION_OPTIONS = [
  ['', 'Tất cả địa điểm'],
  ['HOME', 'Tại nhà'],
  ['FACILITY', 'Tại cửa hàng'],
  ['OUTDOOR', 'Ngoài trời']
];
const CHANNEL_OPTIONS = [
  ['', 'Tất cả kênh đặt'],
  ['ONLINE', 'Khách đặt Online'],
  ['COUNTER', 'Đặt tại quầy']
];
const PAYMENT_STATE_OPTIONS = [
  ['', 'Tất cả thanh toán'],
  ['PAID', 'Đã thu đủ'],
  ['PARTIAL', 'Thu một phần'],
  ['UNPAID', 'Chờ thu tiền'],
  ['AWAITING_PAYMENT', 'Chờ thanh toán (VietQR)'],
  ['NO_CHARGE', 'Không phát sinh']
];
const SORT_OPTIONS = [
  ['startAt', 'Giờ hẹn'],
  ['createdAt', 'Ngày tạo đơn']
];

const WORKFLOW_LABELS = Object.freeze({
  VISIT_BASED: 'Theo buổi',
  GROOMING: 'Grooming'
});
const LOCATION_LABELS = Object.freeze({
  HOME: 'Tại nhà',
  FACILITY: 'Tại cửa hàng',
  OUTDOOR: 'Ngoài trời'
});
const CHANNEL_LABELS = Object.freeze({
  ONLINE: 'Online',
  COUNTER: 'Tại quầy'
});
const PAYMENT_STATE_LABELS = Object.freeze({
  PAID: 'Đã thu đủ',
  PARTIAL: 'Thu một phần',
  PARTIALLY_PAID: 'Thu một phần',
  UNPAID: 'Chờ thu',
  AWAITING_PAYMENT: 'Chờ thu',
  NO_CHARGE: 'Không phát sinh',
  REFUND_PENDING: 'Chờ hoàn'
});

const VALID_WORKFLOWS = new Set(WORKFLOW_OPTIONS.map(([v]) => v).filter(Boolean));
const VALID_LOCATIONS = new Set(LOCATION_OPTIONS.map(([v]) => v).filter(Boolean));
const VALID_CHANNELS = new Set(CHANNEL_OPTIONS.map(([v]) => v).filter(Boolean));
const VALID_PAYMENT_STATES = new Set(PAYMENT_STATE_OPTIONS.map(([v]) => v).filter(Boolean));
const VALID_SORTS = new Set(SORT_OPTIONS.map(([v]) => v));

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
  const { user, getCsrfToken } = useSession();
  const canCounterBooking = hasRole(user, 'ADMIN') || hasRole(user, 'SALE_STAFF');
  const counterBookingPath = '/sale-staff/counter-booking';
  const request = useMemo(() => suppliedRequest ?? createApiClient({ getCsrfToken }), [suppliedRequest, getCsrfToken]);
  const [params, setParams] = useSearchParams();

  const search = params.get('search') ?? '';
  const from = params.get('from') ?? '';
  const to = params.get('to') ?? '';
  const state = VALID_STATES.has(params.get('state') ?? '') ? params.get('state') : '';
  const workflow = VALID_WORKFLOWS.has(params.get('workflow') ?? '') ? params.get('workflow') : '';
  const location = VALID_LOCATIONS.has(params.get('location') ?? '') ? params.get('location') : '';
  const channel = VALID_CHANNELS.has(params.get('channel') ?? '') ? params.get('channel') : '';
  const paymentState = VALID_PAYMENT_STATES.has(params.get('paymentState') ?? '') ? params.get('paymentState') : '';
  const sortBy = VALID_SORTS.has(params.get('sortBy') ?? '') ? params.get('sortBy') : 'startAt';

  const [draft, setDraft] = useState({ search, from, to, state, workflow, location, channel, paymentState, sortBy });
  const [dateError, setDateError] = useState('');
  const [cursors, setCursors] = useState([null]);
  const [receiptTarget, setReceiptTarget] = useState(null);
  const cursor = cursors.at(-1);

  const load = useCallback(
    ({ signal }) => listStaffBookings(request, {
      signal, cursor, search, from, to, state, workflow, location, channel, paymentState, sortBy
    }),
    [request, cursor, search, from, to, state, workflow, location, channel, paymentState, sortBy]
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
    if (next.workflow) nextParams.set('workflow', next.workflow);
    if (next.location) nextParams.set('location', next.location);
    if (next.channel) nextParams.set('channel', next.channel);
    if (next.paymentState) nextParams.set('paymentState', next.paymentState);
    if (next.sortBy && next.sortBy !== 'startAt') nextParams.set('sortBy', next.sortBy);
    setCursors([null]);
    setParams(nextParams);
  }

  function handleSubmit(event) {
    event.preventDefault();
    applyFilters(draft);
  }

  function handleReset() {
    const empty = {
      search: '', from: '', to: '', state: '',
      workflow: '', location: '', channel: '', paymentState: '', sortBy: 'startAt'
    };
    setDraft(empty);
    setDateError('');
    setCursors([null]);
    setParams(new globalThis.URLSearchParams());
  }

  const hasActiveFilter = Boolean(
    search || from || to || state || workflow || location || channel || paymentState || sortBy !== 'startAt'
  );
  const sortLabel = sortBy === 'createdAt' ? 'ngày tạo đơn' : 'giờ hẹn';

  return (
    <section className="workspace-page staff-bookings" aria-labelledby="staff-bookings-title">
      <header className="workspace-page-heading staff-bookings__header">
        <div>
          <h1 id="staff-bookings-title">Tất cả lịch đặt</h1>
          <p>
            Tra cứu thống nhất lịch chăm sóc theo buổi và lịch dịch vụ tại cửa hàng (đang sắp theo <strong>{sortLabel}</strong>).
          </p>
        </div>
        <div className="workspace-heading-actions staff-bookings__header-actions">
          <Button variant="secondary" onClick={resource.retry}>
            <RefreshCw size={16} aria-hidden="true" />
            Tải lại
          </Button>
          {canCounterBooking && (
            <Link className="pwc-button pwc-button--primary staff-bookings__cta-link" to={counterBookingPath}>
              <Plus size={16} aria-hidden="true" />
              Đặt dịch vụ
            </Link>
          )}
        </div>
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
        <div className="staff-bookings__field">
          <label htmlFor="staff-bookings-workflow">Quy trình</label>
          <select
            id="staff-bookings-workflow"
            className="staff-bookings__select"
            value={draft.workflow}
            onChange={event => {
              const next = { ...draft, workflow: event.target.value };
              setDraft(next);
              applyFilters(next);
            }}
          >
            {WORKFLOW_OPTIONS.map(([value, label]) => (
              <option key={value || 'ALL'} value={value}>{label}</option>
            ))}
          </select>
        </div>
        <div className="staff-bookings__field">
          <label htmlFor="staff-bookings-location">Địa điểm</label>
          <select
            id="staff-bookings-location"
            className="staff-bookings__select"
            value={draft.location}
            onChange={event => {
              const next = { ...draft, location: event.target.value };
              setDraft(next);
              applyFilters(next);
            }}
          >
            {LOCATION_OPTIONS.map(([value, label]) => (
              <option key={value || 'ALL'} value={value}>{label}</option>
            ))}
          </select>
        </div>
        <div className="staff-bookings__field">
          <label htmlFor="staff-bookings-channel">Kênh đặt</label>
          <select
            id="staff-bookings-channel"
            className="staff-bookings__select"
            value={draft.channel}
            onChange={event => {
              const next = { ...draft, channel: event.target.value };
              setDraft(next);
              applyFilters(next);
            }}
          >
            {CHANNEL_OPTIONS.map(([value, label]) => (
              <option key={value || 'ALL'} value={value}>{label}</option>
            ))}
          </select>
        </div>
        <div className="staff-bookings__field">
          <label htmlFor="staff-bookings-payment-state">Thanh toán</label>
          <select
            id="staff-bookings-payment-state"
            className="staff-bookings__select"
            value={draft.paymentState}
            onChange={event => {
              const next = { ...draft, paymentState: event.target.value };
              setDraft(next);
              applyFilters(next);
            }}
          >
            {PAYMENT_STATE_OPTIONS.map(([value, label]) => (
              <option key={value || 'ALL'} value={value}>{label}</option>
            ))}
          </select>
        </div>
        <div className="staff-bookings__field">
          <label htmlFor="staff-bookings-sort">Sắp xếp theo</label>
          <select
            id="staff-bookings-sort"
            className="staff-bookings__select"
            value={draft.sortBy}
            onChange={event => {
              const next = { ...draft, sortBy: event.target.value };
              setDraft(next);
              applyFilters(next);
            }}
          >
            {SORT_OPTIONS.map(([value, label]) => (
              <option key={value} value={value}>{label}</option>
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
                  <th scope="col">Địa điểm &amp; Kênh</th>
                  <th scope="col">Ngày và giờ buổi</th>
                  <th scope="col">Số buổi</th>
                  <th scope="col">Tiến độ</th>
                  <th scope="col">Thanh toán</th>
                  <th scope="col">Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {items.map(item => {
                  const code = item.bookingCode || `#${item.id.slice(-8).toUpperCase()}`;
                  const isGrooming = item.sourceType === 'GROOMING' || item.executionWorkflow === 'GROOMING';
                  const workflowText = WORKFLOW_LABELS[item.executionWorkflow] || (isGrooming ? 'Grooming' : 'Theo buổi');
                  const serviceLabel = [
                    item.serviceName || (isGrooming ? 'Grooming tại cửa hàng' : 'Chăm sóc thú cưng'),
                    Number.isSafeInteger(item.durationMinutes) && item.durationMinutes > 0 ? `${item.durationMinutes} phút` : null
                  ].filter(Boolean).join(' · ');
                  const schedule = formatSchedule(item);
                  const deadlineText = item.state === 'AWAITING_PAYMENT' ? formatPaymentDeadline(item.paymentDeadlineAt) : null;
                  const statusText = isGrooming
                    ? (GROOMING_STAFF_STATUS_LABELS[item.state] ?? bookingStatus(item.state)[0])
                    : bookingStatus(item.state)[0];
                  const locationText = LOCATION_LABELS[item.serviceLocation] || 'Tại nhà';
                  const channelText = CHANNEL_LABELS[item.createdChannel || item.bookingChannel] || 'Online';
                  const payLabel = PAYMENT_STATE_LABELS[item.paymentStatus || item.paymentState] || '—';

                  return (
                    <tr key={`${item.sourceType || 'BOOKING'}-${item.id}`}>
                      <td data-label="Mã lịch đặt">
                        <div className="staff-bookings__cell-stack">
                          <span className="staff-bookings__code">{code}</span>
                          <small className="staff-bookings__meta">{workflowText}</small>
                        </div>
                      </td>
                      <td data-label="Khách hàng">{item.customerName || '—'}</td>
                      <td data-label="Dịch vụ">{serviceLabel}</td>
                      <td data-label="Thú cưng">{item.petNames?.length ? item.petNames.join(', ') : '—'}</td>
                      <td data-label="Địa điểm & Kênh">
                        <div className="staff-bookings__cell-stack">
                          <span>{locationText}</span>
                          <small className="staff-bookings__meta">{channelText}</small>
                        </div>
                      </td>
                      <td data-label="Ngày và giờ buổi">
                        <div className="staff-bookings__cell-stack">
                          <span>{schedule.dateRange}</span>
                          {schedule.timeText && <small className="staff-bookings__meta">{schedule.timeText}</small>}
                        </div>
                      </td>
                      <td data-label="Số buổi">{item.visitCount ?? '—'}</td>
                      <td data-label="Tiến độ">
                        <div className="staff-bookings__cell-stack">
                          <span className={`staff-bookings__status staff-bookings__status--${String(item.state).toLowerCase()}`}>
                            {statusText}
                          </span>
                          {deadlineText && <small className="staff-bookings__meta staff-bookings__deadline">{deadlineText}</small>}
                          {item.closeReason && <small className="staff-bookings__meta">{item.closeReason}</small>}
                        </div>
                      </td>
                      <td data-label="Thanh toán">
                        <div className="staff-bookings__cell-stack">
                          <span>{payLabel}</span>
                          {Number.isSafeInteger(item.totalVnd) && item.totalVnd > 0 && (
                            <small className="staff-bookings__meta">{bookingMoney(item.totalVnd)}</small>
                          )}
                        </div>
                      </td>
                      <td data-label="Thao tác">
                        <div className="staff-bookings__row-actions">
                          <RowActionMenu
                            label={`Thao tác ${code}`}
                            actions={[
                              isGrooming
                                ? {
                                  label: 'Xem chi tiết',
                                  icon: Eye,
                                  to: `/staff/grooming?code=${encodeURIComponent(code)}`
                                }
                                : {
                                  label: 'Xem chi tiết',
                                  icon: Eye,
                                  to: `/staff/bookings/${encodeURIComponent(item.id)}`,
                                  state: { from: '/staff/bookings', fromLabel: 'Tất cả lịch đặt' }
                                },
                              {
                                label: 'Xem & In phiếu thu',
                                icon: ReceiptText,
                                onClick: () => setReceiptTarget({
                                  sourceType: isGrooming ? 'GROOMING' : 'BOOKING',
                                  sourceId: item.id,
                                  title: `Phiếu thu ${code}`
                                })
                              }
                            ]}
                          />
                        </div>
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
      <PaymentReceiptModal
        open={Boolean(receiptTarget)}
        onClose={() => setReceiptTarget(null)}
        sourceType={receiptTarget?.sourceType}
        sourceId={receiptTarget?.sourceId}
        title={receiptTarget?.title}
      />
    </section>
  );
}
