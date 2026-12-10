import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { ArrowRight, ArrowUpRight, CalendarDays, Clock3, CreditCard, PawPrint, RefreshCw, Scissors, SlidersHorizontal } from 'lucide-react';
import { bookingStatus, bookingDate, bookingMoney, rememberBookingPaymentBack } from '../../utils/booking-presentation.js';
import { CursorPagination } from '../../components/ui/Pagination.jsx';
import { useSession } from '../../contexts/SessionContext.jsx';
import { listCustomerBookings } from '../../services/customer-bookings-api.js';
import { customerDashboardApi } from '../../services/customer-dashboard-api.js';
import { createGroomingBookingApi } from '../../services/grooming-booking-api.js';
import { createServiceBasketApi } from '../../services/service-basket-api.js';
import { createApiClient } from '../../services/api-client.js';
import { useApiResource } from '../../hooks/useApiResource.js';
import { useUpcomingGrooming } from '../../hooks/useUpcomingGrooming.js';
import { GroomingUpcomingRow } from '../../components/grooming/GroomingUpcomingRow.jsx';
import { GroomingCancelDialog } from '../../components/grooming/GroomingCancelDialog.jsx';
import { CustomerGroomingDetailDialog } from '../../components/grooming/CustomerGroomingDetailDialog.jsx';
import { BookingPaymentAction, canPayBooking } from '../../components/common/BookingPaymentAction.jsx';
import { Button, Input, Notice } from '../../components/ui/index.js';
import { VISIT_LATE_NOTICE } from '../../constants/visit-late-notice.js';
import './customer-home.css';
import './customer-bookings.css';

const GROUPS = [
  ['all', 'Tất cả'],
  ['upcoming', 'Sắp tới'],
  ['payment', 'Chờ thanh toán'],
  ['ongoing', 'Đang chăm sóc'],
  ['history', 'Lịch sử']
];
const VALID_GROUPS = new Set(GROUPS.map(([id]) => id));

function filterGroomingByGroup(items, group) {
  if (!Array.isArray(items)) return [];
  if (group === 'upcoming') return items.filter(item => item.status === 'BOOKED');
  if (group === 'ongoing') return items.filter(item => item.status === 'CHECKED_IN');
  if (group === 'payment') {
    return items.filter(item =>
      (Number.isSafeInteger(item.payable?.remainingDueVnd) && item.payable.remainingDueVnd > 0)
      || (!item.paymentRecorded && item.status === 'BOOKED')
    );
  }
  if (group === 'history') {
    return items.filter(item => ['HANDED_BACK_PAID', 'COMPLETED', 'CANCELLED', 'NO_SHOW', 'CLOSED_NO_CHARGE'].includes(item.status));
  }
  return items;
}

function CareOverview({ api, grooming, onRefresh, group = 'all', onInspectGrooming }) {
  const load = useCallback(({ signal }) => api.read({ signal, group: 'next', limit: 1 }), [api]);
  const summary = useApiResource(load);
  const next = summary.data?.items?.[0];
  const upcoming = summary.data?.metrics?.find(item => item.key === 'upcomingVisits');
  const payment = summary.data?.metrics?.find(item => item.key === 'awaitingPaymentBookings');
  const nextHref = next?.bookingId ? `/account/bookings/${next.bookingId}/visits/${next.id}` : '/account/bookings';
  const upcomingGroomingCount = (grooming.items ?? []).filter(item => ['BOOKED', 'CHECKED_IN'].includes(item.status)).length;
  const visibleGrooming = filterGroomingByGroup(grooming.items, group);
  return <section className="customer-bookings__overview" aria-label="Tổng quan chăm sóc">
    <div className="customer-bookings__overview-heading">
      <div><h2>Lịch chăm sóc của bạn</h2><p>Những việc cần chú ý trước buổi chăm sóc tiếp theo.</p></div>
      <Button variant="ghost" aria-label="Tải lại tổng quan chăm sóc" onClick={() => {
        summary.retry(); grooming.reload(); onRefresh?.();
      }}><RefreshCw size={18} aria-hidden="true" /></Button>
    </div>
    {summary.status === 'success' && <div className="customer-bookings__metrics">
      <Link to="/account/bookings?group=upcoming"><CalendarDays size={19} aria-hidden="true" />
        <span>Buổi sắp tới</span><strong>{upcoming?.value ?? '—'}</strong></Link>
      <Link to="/account/bookings?group=payment"><CreditCard size={19} aria-hidden="true" />
        <span>Chờ thanh toán</span><strong>{payment?.value ?? '—'}</strong></Link>
      <div><Scissors size={19} aria-hidden="true" />
        <span>Lịch grooming sắp tới</span><strong>{grooming.status === 'success' ? upcomingGroomingCount : '—'}</strong></div>
    </div>}
    {['error', 'pending', 'forbidden'].includes(summary.status) && <p role="status" className="customer-bookings__muted">
      Chưa tải được số liệu tổng quan. Danh sách đơn bên dưới vẫn có thể sử dụng.
    </p>}
    {next && <div className="customer-bookings__next">
      <div><span className="customer-bookings__eyebrow">{next.state === 'IN_PROGRESS' || next.overdue ? 'Buổi cần theo dõi' : 'Buổi sắp tới'}</span>
        <strong>{next.serviceDisplayName || next.serviceName || 'Buổi chăm sóc'}</strong>
        <p><Clock3 size={15} aria-hidden="true" />{bookingDate(next.startsAt)}
          {next.petNames?.length > 0 && <> · <PawPrint size={15} aria-hidden="true" />{next.petNames.join(', ')}</>}</p>
        {next.late === true && <p className="customer-home__visit-note">{VISIT_LATE_NOTICE}</p>}
      </div>
      <Link to={nextHref}>Xem buổi <ArrowRight size={16} aria-hidden="true" /></Link>
    </div>}
    {grooming.toastMessage && <p role="status" className="grooming-upcoming__toast">{grooming.toastMessage}</p>}
    {visibleGrooming.length > 0 && <div className="customer-bookings__grooming">
      <h3>Lịch grooming tại cửa hàng ({visibleGrooming.length})</h3>
      <ul className="customer-home__visits">{visibleGrooming.map(appointment =>
        <GroomingUpcomingRow key={appointment.id} appointment={appointment} onCancel={grooming.requestCancel}
          onInspect={onInspectGrooming}
          busy={grooming.cancellingId === appointment.id} inlineError={grooming.inlineErrors[appointment.id] ?? ''} />)}</ul>
    </div>}
    <GroomingCancelDialog appointment={grooming.pendingCancel} busy={Boolean(grooming.cancellingId)}
      onConfirm={grooming.confirmCancel} onClose={grooming.closeCancelDialog} />
  </section>;
}

function BookingCard({ item, paymentApi, onRefresh, openCheckout, back }) {
  const payable = canPayBooking(item);
  const deadline = item.paymentDeadlineAt && Number.isFinite(Date.parse(item.paymentDeadlineAt))
    ? bookingDate(item.paymentDeadlineAt) : null;
  return <li className="customer-bookings__card">
    <div className="customer-bookings__card-heading"><div>
      <p className="customer-bookings__reference" title={item.id}>Mã đơn: {item.reference || `#${item.id.slice(-8).toUpperCase()}`}</p>
      <h3>{item.serviceName || 'Lịch chăm sóc thú cưng'}</h3>
    </div><strong className="customer-bookings__total">{bookingMoney(item.totalVnd)}</strong></div>
    <dl className="customer-bookings__facts"><div><dt><PawPrint size={17} aria-hidden="true" />Thú cưng</dt>
      <dd>{item.petNames?.length ? item.petNames.join(', ') : 'Chưa có thông tin thú cưng'}</dd></div>
      <div><dt><CalendarDays size={17} aria-hidden="true" />{item.firstVisitSource === 'ORIGINAL' ? 'Lịch đặt ban đầu' : 'Lịch chăm sóc đầu tiên'}</dt>
        <dd>{bookingDate(item.firstVisitAt)}{item.visitCount > 0 && <small>{item.visitCount} buổi chăm sóc · Giờ Việt Nam</small>}</dd></div></dl>
    <p className="customer-bookings__hint">{bookingStatus(item.state)[1]}</p>
    <div className="customer-bookings__status-row">
      <span className={`customer-bookings__status customer-bookings__status--${item.state.toLowerCase()}`}>{bookingStatus(item.state)[0]}</span>
      {item.paymentState === 'PAID' && <span className="customer-bookings__payment-note">Đã thanh toán</span>}
      {item.paymentMode === 'POSTPAY' && item.paymentState !== 'PAID' && <span className="customer-bookings__payment-note">Thanh toán sau khi chăm sóc</span>}
      {payable && deadline && <span className="customer-bookings__payment-deadline">Thanh toán trước {deadline}</span>}
    </div>
    <div className="customer-bookings__actions">
      {payable && <BookingPaymentAction booking={item} api={paymentApi} onRefresh={onRefresh} openCheckout={url => {
        rememberBookingPaymentBack(item.id, back);
        openCheckout(url);
      }} />}
      <Link className="customer-bookings__detail-button" to={`/account/bookings/${encodeURIComponent(item.id)}`}
        state={{ mobileBack: back }} aria-label={`Xem chi tiết ${item.serviceName || 'đơn chăm sóc'} ${item.reference || item.id.slice(-8).toUpperCase()}`}>
        Xem chi tiết<ArrowUpRight size={16} aria-hidden="true" /></Link>
    </div>
  </li>;
}

export function CustomerBookingsPage({ request: suppliedRequest, overviewApi = customerDashboardApi, groomingApi = null,
  createGroomingApi = createGroomingBookingApi, paymentApi: suppliedPaymentApi, openCheckout = url => window.location.assign(url),
  showOverview = true }) {
  const { getCsrfToken } = useSession();
  const { pathname, search } = useLocation();
  const [query, setQuery] = useSearchParams();
  const group = VALID_GROUPS.has(query.get('group')) ? query.get('group') : 'all';
  const from = query.get('from') ?? '';
  const to = query.get('to') ?? '';
  const [draft, setDraft] = useState({ from, to });
  const [cursor, setCursor] = useState(null);
  const [history, setHistory] = useState([]);
  const [inspectedGrooming, setInspectedGrooming] = useState(null);
  const grooming = useUpcomingGrooming({
    enabled: showOverview,
    upcoming: false,
    getCsrfToken,
    api: groomingApi,
    createApi: createGroomingApi,
    limit: 50
  });
  // Links from the overview and browser back can change filters without pressing a filter button.
  // Never reuse a cursor signed for an old group/date query.
  useEffect(() => {
    setCursor(null);
    setHistory([]);
    setDraft({ from, to });
  }, [group, from, to]);
  const request = useMemo(() => suppliedRequest || createApiClient({ getCsrfToken }), [suppliedRequest, getCsrfToken]);
  const paymentApi = useMemo(() => suppliedPaymentApi ?? (typeof globalThis.fetch === 'function'
    ? createServiceBasketApi({ getCsrfToken }) : null), [suppliedPaymentApi, getCsrfToken]);
  const load = useCallback(({ signal }) => listCustomerBookings(request, { signal, cursor, group, from, to }),
    [request, cursor, group, from, to]);
  const resource = useApiResource(load);
  const resetPage = () => { setCursor(null); setHistory([]); };
  const changeFilters = (nextGroup, dates = { from, to }) => {
    const params = new globalThis.URLSearchParams();
    if (nextGroup !== 'all') params.set('group', nextGroup);
    if (dates.from) params.set('from', dates.from);
    if (dates.to) params.set('to', dates.to);
    setQuery(params);
    resetPage();
  };
  const nextPage = () => {
    if (!resource.meta?.nextCursor) return;
    setHistory(previous => [...previous, cursor]);
    setCursor(resource.meta.nextCursor);
    window.scrollTo?.(0, 0);
  };
  const previousPage = () => {
    if (!history.length) return;
    setCursor(history.at(-1));
    setHistory(previous => previous.slice(0, -1));
    window.scrollTo?.(0, 0);
  };

  return <section className="customer-bookings" aria-labelledby="customer-bookings-title">
    <header className="customer-bookings__header">
      <div><h1 id="customer-bookings-title" data-duplicate-title>Đơn chăm sóc</h1>
        <p>Quản lý lịch hẹn, tên thú cưng, thanh toán và tiến độ từng buổi tại một nơi.</p></div>
      <Link className="customer-bookings__book" to="/booking"><CalendarDays size={18} aria-hidden="true" />Đặt dịch vụ</Link>
    </header>
    {showOverview && <CareOverview api={overviewApi} grooming={grooming} group={group}
      onRefresh={resource.retry} onInspectGrooming={setInspectedGrooming} />}
    <section className="customer-bookings__orders" aria-label="Danh sách đơn chăm sóc">
      <div className="customer-bookings__section-heading"><div>
        <h2>Danh sách đơn chăm sóc</h2><p>Xem tất cả đơn hoặc chọn nhóm cần theo dõi.</p></div>
        <Button variant="ghost" aria-label="Tải lại danh sách đơn chăm sóc" onClick={resource.retry}><RefreshCw size={18} aria-hidden="true" /></Button>
      </div>
      <div className="customer-bookings__groups" role="group" aria-label="Lọc đơn chăm sóc">
        {GROUPS.map(([id, label]) => <button key={id} type="button" aria-pressed={group === id}
          className={group === id ? 'is-active' : ''} onClick={() => changeFilters(id)}>{label}</button>)}
      </div>
      <details className="customer-bookings__date-filter"><summary><SlidersHorizontal size={17} aria-hidden="true" />Lọc theo ngày chăm sóc
        {(from || to) && <span>· Đang lọc</span>}</summary>
        <form onSubmit={event => { event.preventDefault(); if (draft.from && draft.to && draft.from > draft.to) return;
          changeFilters(group, draft); }}>
          <Input label="Từ ngày" type="date" value={draft.from} max={draft.to || undefined}
            onChange={event => setDraft(current => ({ ...current, from: event.target.value }))} />
          <Input label="Đến ngày" type="date" value={draft.to} min={draft.from || undefined}
            onChange={event => setDraft(current => ({ ...current, to: event.target.value }))} />
          <Button type="submit" variant="secondary">Áp dụng</Button>
          <Button variant="ghost" type="button" onClick={() => { setDraft({ from: '', to: '' }); changeFilters(group, { from: '', to: '' }); }}>Xóa lọc</Button>
        </form>
        <p className="customer-bookings__muted">{group === 'upcoming'
          ? 'Khoảng ngày được lọc theo lịch chăm sóc hiện tại của các buổi sắp tới.'
          : 'Khoảng ngày được lọc theo lịch đã lưu khi đặt dịch vụ.'}</p>
      </details>
      {resource.status === 'loading' && <Notice state="loading" title="Đang tải đơn chăm sóc">Đang kiểm tra danh sách từ máy chủ.</Notice>}
      {resource.status === 'empty' && <Notice state="empty" title="Không có đơn chăm sóc phù hợp">
        {group !== 'all' || from || to ? 'Thử đổi bộ lọc để xem các đơn khác.' : 'Bạn chưa có đơn chăm sóc. Hãy chọn dịch vụ cho thú cưng.'}
      </Notice>}
      {['error', 'forbidden', 'pending'].includes(resource.status) && <Notice state={resource.status} title="Chưa tải được đơn chăm sóc">
        Máy chủ chưa trả về danh sách; điều này không có nghĩa đơn đã mất. <Button onClick={resource.retry}>Thử lại</Button>
      </Notice>}
      {resource.status === 'success' && <ul className="customer-bookings__list">{resource.data.map(item =>
        <BookingCard key={item.id} item={item} paymentApi={paymentApi} openCheckout={openCheckout}
          onRefresh={resource.retry} back={pathname + search} />)}</ul>}
      {(history.length > 0 || Boolean(resource.meta?.nextCursor)) && <CursorPagination label="đơn chăm sóc"
        page={history.length + 1} hasNext={Boolean(resource.meta?.nextCursor)} onFirst={() => {
          resetPage(); window.scrollTo?.(0, 0);
        }} onPrevious={previousPage} previousDisabled={!history.length} onNext={nextPage}
        nextLabel="Xem đơn cũ hơn" />}
    </section>
    <div className="customer-bookings__footer-links"><Link to="/account/pets"><PawPrint size={18} />Thú cưng của tôi</Link>
      <Link to="/services"><ArrowRight size={18} />Khám phá dịch vụ</Link></div>
    <CustomerGroomingDetailDialog
      open={Boolean(inspectedGrooming)}
      appointment={inspectedGrooming}
      onClose={() => setInspectedGrooming(null)}
    />
  </section>;
}
