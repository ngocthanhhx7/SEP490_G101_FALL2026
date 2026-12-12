import { createPrivateImageApi } from '../../services/private-image-api.js';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { Button, Notice } from '../../components/ui/index.js';
import { useSession } from '../../contexts/SessionContext.jsx';
import { useApiResource } from '../../hooks/useApiResource.js';
import { createComplaintApi } from '../../services/complaint-api.js';
import { createBookingChangeApi } from '../../services/booking-change-api.js';
import { createServiceBasketApi } from '../../services/service-basket-api.js';
import { complaintDeadline, complaintSubmitPath, complaintVisitStart, visitLabel } from '../../utils/complaint-presentation.js';
import { bookingPaymentBackPath, readBookingPaymentBack, rememberBookingPaymentBack } from '../../utils/booking-presentation.js';
import { BookingConfirmation } from '../public/BookingCheckout.jsx';
import { BookingDetailsContent } from '../../components/common/BookingDetailsContent.jsx';
import { BookingChangeDialog } from './BookingChangeDialog.jsx';
import { BookingCancelDialog } from './BookingCancelDialog.jsx';
import { bookingChangeLeadTime, bookingChangeSent, bookingChangeVisitLabel } from '../../utils/booking-change-format.js';
import { MSG15 } from '../../constants/common-messages.js';
import './customer-bookings.css';

const changeRestrictions = {
  BOOKING_STATE: 'Trạng thái hiện tại của lịch hẹn chưa cho phép yêu cầu đổi giờ.',
  CARE_PLAN: 'Kế hoạch chăm sóc cần được duyệt trước khi yêu cầu đổi giờ.',
  BOARDING: 'Lịch có dịch vụ lưu trú cần được hỗ trợ để kiểm tra khả năng đổi giờ.',
  PAYMENT: 'Cần xác nhận thanh toán cho lịch hẹn trước khi yêu cầu đổi giờ.',
  NO_REMAINING_VISIT: 'Hiện không còn buổi đủ điều kiện để đổi giờ.',
  LEAD_TIME: bookingChangeLeadTime
};

const CANCELLABLE_VISIT_STATES = new Set(['SCHEDULED', 'OFFERED', 'ASSIGNED']);
const NON_CANCELLABLE_BOOKING_STATES = new Set(['CANCELLED', 'CLOSED', 'OVERDUE']);
const CANCEL_SUCCESS_MSG28 = 'Đã huỷ. Người chăm sóc thú cưng của bạn đã được thông báo.';

function ComplaintListAction({ resource, bookingId }) {
  if (resource.status === 'loading' || resource.status === 'empty') return <p role="status">Đang tải điều kiện khiếu nại…</p>;
  if (resource.status !== 'success') return <Notice state="error" title="Chưa tải được các buổi chăm sóc"
    action={<Button variant="secondary" onClick={resource.retry}>Thử lại</Button>} />;
  const { wholeBooking } = resource.data;
  return wholeBooking.eligible && wholeBooking.aboveVisitTable ? <p>
    <Link className="pwc-button pwc-button--secondary" to={complaintSubmitPath(bookingId)}>Gửi khiếu nại</Link>
  </p> : null;
}

function hasOperationalVisitId(row) {
  return typeof row.id === 'string' && /^[0-9a-f]{24}$/i.test(row.id);
}

function visitTrackerPath(bookingId, visitId) {
  return '/account/bookings/' + encodeURIComponent(bookingId) + '/visits/' + encodeURIComponent(visitId);
}

function ComplaintVisitActions({ visits, bookingId, bookingCancelled = false }) {
  return visits.map(visit => <div key={visit.id} className="booking-complaint-visit">
    {visits.length > 1 && <span>{complaintVisitStart(visit.startAt)}</span>}
    <span className="booking-complaint-visit__status">{visitLabel(visit.state)}</span>
    {!bookingCancelled && visit.state !== 'CANCELLED' && visit.canSubmit && <Link className="pwc-button pwc-button--secondary"
      to={complaintSubmitPath(bookingId, visit.id)}>Gửi khiếu nại</Link>}
  </div>);
}

function CustomerBookingDetail({ bookingId }) {
  const { status: sessionStatus, getCsrfToken } = useSession();
  const location = useLocation();
  const source = bookingPaymentBackPath(location.state?.mobileBack);
  const paymentQuery = new globalThis.URLSearchParams(location.search);
  const requestedPayment = paymentQuery.get('view') === 'payment' || ['returned', 'cancelled'].includes(paymentQuery.get('payment'));
  const back = source ?? readBookingPaymentBack(bookingId) ?? (requestedPayment ? '/account/bookings?group=payment' : '/account/bookings');
  const paymentView = requestedPayment || back.startsWith('/booking/') || new globalThis.URLSearchParams(back.split('?')[1]).get('group') === 'payment';
  useEffect(() => { if (source) rememberBookingPaymentBack(bookingId, source); }, [bookingId, source]);
  const [booking, setBooking] = useState(null);
  const [accessDenied, setAccessDenied] = useState(false);
  const api = useMemo(() => {
    const checkout = createServiceBasketApi({ getCsrfToken });
    return {
      ...checkout,
      async booking(id, { signal, silent = false } = {}) {
        if (!silent && !signal?.aborted) {
          setBooking(null);
          setAccessDenied(false);
        }
        try {
          const result = await checkout.booking(id, { signal });
          if (!signal?.aborted) setBooking(result);
          return result;
        } catch (error) {
          if (!silent && !signal?.aborted && (error?.status === 404 || error?.status === 403)) {
            setAccessDenied(true);
          }
          throw error;
        }
      }
    };
  }, [getCsrfToken]);
  const images = useMemo(() => createPrivateImageApi({ getCsrfToken }), [getCsrfToken]);
  const complaints = useMemo(() => createComplaintApi({ getCsrfToken }), [getCsrfToken]);
  const eligibilityKey = booking
    ? [
      booking.id,
      booking.state,
      booking.paymentState,
      ...(booking.details?.visits ?? []).map(visit => `${visit.id}:${visit.state}:${visit.startAt}:${visit.endAt}:${visit.reportReady ? '1' : '0'}`)
    ].join('|')
    : '';
  const changeOptionsKey = booking?.details ? eligibilityKey : '';
  const eligibility = useApiResource(useCallback(({ signal }) => eligibilityKey
    ? complaints.eligibility({ bookingId, signal }) : Promise.resolve({ data: null }), [eligibilityKey, bookingId, complaints]));
  const visitsByRow = useMemo(() => {
    const rows = new Map();
    for (const visit of eligibility.data?.visits ?? []) {
      for (const rowId of new Set([visit.customerVisitId, visit.id].filter(Boolean))) {
        const visits = rows.get(rowId) ?? [];
        visits.push(visit);
        rows.set(rowId, visits);
      }
    }
    return rows;
  }, [eligibility.data]);
  const changeApi = useMemo(() => createBookingChangeApi({ getCsrfToken }), [getCsrfToken]);
  const changeOptions = useApiResource(useCallback(({ signal }) => changeOptionsKey
    ? changeApi.options(bookingId, { signal }) : Promise.resolve({ data: null }), [changeOptionsKey, bookingId, changeApi]));
  const [changeDialog, setChangeDialog] = useState(null);
  const [changeSent, setChangeSent] = useState(false);
  const [cancelDialog, setCancelDialog] = useState(null);
  const [cancelMessage, setCancelMessage] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const options = changeOptions.status === 'success' ? changeOptions.data : null;
  const changeable = options?.visits.filter(visit => visit.canSelect && !visit.pendingChange) ?? [];
  const hasPending = options?.visits.some(visit => visit.pendingChange);
  const referenceNowMs = Number.isFinite(Date.parse(options?.serverNow)) ? Date.parse(options.serverNow) : Date.now();
  const changeOptionsReady = options?.bookingId === bookingId || ['error', 'pending', 'forbidden'].includes(changeOptions.status);
  const cancellableVisits = useMemo(() => {
    if (!changeOptionsReady || !booking?.details?.visits?.length || NON_CANCELLABLE_BOOKING_STATES.has(booking.state)) return [];
    return booking.details.visits.filter(visit =>
      CANCELLABLE_VISIT_STATES.has(visit.state)
      && Number.isFinite(Date.parse(visit.startAt))
      && Date.parse(visit.startAt) > referenceNowMs
    );
  }, [booking, changeOptionsReady, referenceNowMs]);
  function openBookingChange(visitId) {
    setChangeSent(false);
    setCancelMessage('');
    setChangeDialog({ booking, options, initialVisitId: visitId });
  }

  function openBookingCancel() {
    setChangeSent(false);
    setCancelMessage('');
    setCancelDialog({ booking, visits: cancellableVisits, initialVisitId: null });
  }

  const bookingCancelled = booking?.state === 'CANCELLED';
  const detailVisits = booking?.details?.visits ?? [];
  const canChangeWholeBooking = Boolean(
    options && changeable.length && options.canChangeBooking
    && !options.visits.some(visit => visit.canSelect && visit.pendingChange)
  );
  const showCareInstructions = detailVisits.length > 0;
  const hasPrimaryActions = canChangeWholeBooking || showCareInstructions;
  const hasDangerActions = cancellableVisits.length > 0;
  const hasVisitActions = detailVisits.some(row => {
    const rowCancelled = bookingCancelled || row.state === 'CANCELLED';
    const canTrack = !rowCancelled && hasOperationalVisitId(row);
    const canChange = !rowCancelled && changeable.some(item => item.id === row.id || item.customerVisitId === row.id);
    const canComplain = !rowCancelled && (visitsByRow.get(row.id) ?? []).some(v => v.state !== 'CANCELLED' && v.canSubmit);
    return canTrack || canChange || canComplain;
  });
  const visitActions = {
    headerAction: detailVisits.length >= 2 && <Link className="booking-details__schedule-link pwc-action-link"
      to={'/account/bookings/' + encodeURIComponent(bookingId) + '/visits'}>Xem cả {detailVisits.length} buổi</Link>,
    readEvidence: images.read,
    complaintForVisit: visit => {
      const match = (visitsByRow.get(visit.id) ?? []).find(item => item.id === visit.id)
        ?? (visitsByRow.get(visit.id) ?? [])[0];
      return match && !bookingCancelled && match.state !== 'CANCELLED' ? {
        to: complaintSubmitPath(bookingId, match.id),
        deadlineAt: match.eligibility?.deadlineAt ?? null,
        deadlineSource: match.eligibility?.deadlineSource ?? null,
        visitState: match.state,
        eligible: match.eligibility?.eligible === true,
        reason: match.eligibility?.reason ?? null
      } : null;
    },
    booking: <section className="booking-change-actions">
      <h3>Thay đổi lịch hẹn</h3>
      {changeOptions.status === 'loading' && <p role="status">Đang kiểm tra điều kiện đổi giờ…</p>}
      {['pending', 'error', 'forbidden'].includes(changeOptions.status) && <p role="status">
        {changeOptions.httpStatus === 409 ? 'Trạng thái của lịch này chưa cho phép gửi yêu cầu đổi giờ.' :
          <>Chưa tải được điều kiện đổi giờ. <Button variant="secondary" onClick={changeOptions.retry}>Thử lại</Button></>}
      </p>}
      {hasPending && <p>Một hoặc nhiều buổi đang chờ duyệt đổi giờ.</p>}
      {options && (changeable.length
        ? <p>{bookingChangeLeadTime}</p>
        : !hasPending && <p>{changeRestrictions[options.unavailableReason] ?? 'Hiện không có buổi phù hợp để đổi giờ.'}</p>)}
      {hasPrimaryActions && <div className="customer-booking-detail__primary-actions">
        {canChangeWholeBooking && <Button aria-label="Đổi giờ cho cả lịch đặt" onClick={() => openBookingChange()}>Đổi giờ</Button>}
        {showCareInstructions && (
          <Link className="pwc-button pwc-button--secondary customer-booking-detail__care-instructions"
            to={'/account/bookings/' + encodeURIComponent(bookingId) + '/care-instructions'}>
            Hướng dẫn chăm sóc
          </Link>
        )}
      </div>}
      {hasDangerActions && <div className="customer-booking-detail__danger-actions">
        <Button variant="secondary" className="customer-booking-detail__cancel-button"
          onClick={openBookingCancel}>Huỷ lịch đặt</Button>
      </div>}
      <Link className="pwc-button pwc-button--ghost booking-details__action-link customer-booking-detail__help-link" to="/contact" state={{ helpFrom: location.pathname }}>Hỗ trợ lịch hẹn</Link>
    </section>,
    beforeList: <>
      {changeOptions.status === 'loading' && <p role="status">Đang kiểm tra điều kiện đổi giờ…</p>}
      {['pending', 'error', 'forbidden'].includes(changeOptions.status) && <p role="alert">
        Chưa kiểm tra được điều kiện đổi giờ. <Button onClick={changeOptions.retry}>Thử lại</Button>
      </p>}
      {options && !changeable.length && <p>Hiện không có buổi đủ điều kiện đổi giờ.</p>}
      {changeSent && <p className="booking-change-sent" role="status">{bookingChangeSent}</p>}
      {cancelMessage && <p className="booking-change-sent" role="status">{cancelMessage}</p>}
      <ComplaintListAction resource={eligibility} bookingId={bookingId} />
    </>,
    showColumn: hasVisitActions,
    columnLabel: 'Thao tác',
    forVisit: row => {
      const rowCancelled = bookingCancelled || row.state === 'CANCELLED';
      const canTrack = Boolean(booking?.details) && !rowCancelled && hasOperationalVisitId(row);
      const visit = !rowCancelled ? changeable.find(item => item.id === row.id || item.customerVisitId === row.id) : null;
      return <div className="booking-visit-actions">
        {canTrack && <Link className="booking-visit-track-link" to={visitTrackerPath(bookingId, row.id)}>Theo dõi buổi</Link>}
        {visit && <Button variant="ghost" className="booking-change-visit-action"
          aria-label={'Đổi giờ buổi ' + bookingChangeVisitLabel(visit)}
          onClick={() => openBookingChange(visit.id)}>Đổi giờ</Button>}
        <ComplaintVisitActions visits={visitsByRow.get(row.id) ?? []} bookingId={bookingId} bookingCancelled={bookingCancelled} />
        {canTrack && row.sitterName && ['ASSIGNED', 'ARRIVED', 'IN_PROGRESS', 'COMPLETED', 'STAFF_CLOSED'].includes(row.state) &&
          <Link className="pwc-button pwc-button--secondary" to={visitTrackerPath(bookingId, row.id)}
            state={{ openSitterProfile: true }}>Xem hồ sơ người chăm sóc</Link>}
      </div>;
    }
  };
  if (accessDenied && sessionStatus === 'authenticated') {
    return <section className="customer-booking-detail customer-booking-detail--denied" role="alert" aria-live="assertive" data-message-code="MSG15">
      <Notice state="forbidden" title={MSG15}>
        <Link className="pwc-button pwc-button--secondary" to="/account/bookings">Quay lại danh sách đơn chăm sóc</Link>
      </Notice>
    </section>;
  }
  const overdue = booking?.state === 'OVERDUE';
  const deadline = overdue ? complaintDeadline(booking.paymentDeadlineAt) : null;
  const safeBack = back.startsWith('/booking/') ? '/account/bookings' : back;
  return <section className="customer-booking-detail"><Link className="customer-booking-detail__back" data-page-back to={safeBack}><ArrowLeft size={17} />Danh sách đơn chăm sóc</Link>
    <h1>{paymentView && booking?.paymentMode === 'PREPAY' && ['AWAITING_PAYMENT', 'PAYMENT_EXPIRED'].includes(booking.state) ? 'Thanh toán lịch đặt' : 'Chi tiết đơn chăm sóc'}</h1>
    {!(paymentView && booking?.paymentMode === 'PREPAY' && ['AWAITING_PAYMENT', 'PAYMENT_EXPIRED'].includes(booking.state)) && <p>Lịch đã đặt, người chăm sóc, thanh toán và tiến độ từng buổi.</p>}
    {overdue && <div className="customer-booking-detail__payment">
      <strong className="customer-bookings__status customer-bookings__status--payment_expired">Quá hạn</strong>
      {deadline && <p>Hạn thanh toán: {deadline}</p>}
    </div>}
    <div className={overdue ? 'customer-booking-detail__confirmation--overdue' : undefined}>
      <BookingConfirmation key={bookingId + ':' + reloadKey} bookingId={bookingId} api={api} Details={BookingDetailsContent} visitActions={visitActions} paymentView={paymentView} openCheckout={url => window.location.assign(url)} />
    </div>
    {changeDialog && <BookingChangeDialog {...changeDialog} api={changeApi}
      onClose={() => setChangeDialog(null)} onSent={() => {
        setChangeDialog(null);
        setChangeSent(true);
        changeOptions.retry();
      }} />}
    {cancelDialog && <BookingCancelDialog {...cancelDialog} api={api}
      onClose={() => setCancelDialog(null)} onCancelled={() => {
        setCancelDialog(null);
        setCancelMessage(CANCEL_SUCCESS_MSG28);
        setReloadKey(prev => prev + 1);
        changeOptions.retry();
        eligibility.retry();
      }} />}
  </section>;
}

export function CustomerBookingDetailPage() {
  const { bookingId } = useParams();
  return <CustomerBookingDetail key={bookingId} bookingId={bookingId} />;
}
