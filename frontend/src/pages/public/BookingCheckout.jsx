import { useCallback, useEffect, useRef, useState } from 'react';
import { bookingStatus, bookingDate, bookingNoticeVisitIndex, bookingNoticeMinutes, noticeLabel, noticeMessage, spanMessage } from '../../utils/booking-presentation.js';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { CalendarCheck, RefreshCw } from 'lucide-react';
import { useApiResource } from '../../hooks/useApiResource.js';
import { useSession } from '../../contexts/SessionContext.jsx';
import { googleMapsDirections } from '../../utils/maps.js';
import { apiErrorFeedback } from '../../utils/api-error-feedback.js';
import { BookingDateTime } from '../../components/calendar/BookingDateTime.jsx';
import { formatVietnamDateTime, vietnamDate, vietnamDateTime } from '../../utils/calendar-date.js';
import { VisitTravel } from '../../components/common/VisitTravel.jsx';
import { BookingSitterRatings } from '../customer/BookingSitterRatings.jsx';
import { QuotePriceSummary } from '../../components/common/QuotePriceSummary.jsx';
import { ADDRESS_NOT_SERVED, GROOMING_DEBT_BLOCKS_BOOKING } from '../../constants/booking-messages.js';
import { MSG15 } from '../../constants/common-messages.js';
import { Button, Dialog, Notice } from '../../components/ui/index.js';
import { PickupSelectionField, pickupReady, pickupInput, pickupPrice, PICKUP_UNAVAILABLE } from '../../components/common/PickupSelectionField.jsx';
import { BookingPaymentAction } from '../../components/common/BookingPaymentAction.jsx';
import { BookingPaymentSummary } from './BookingPaymentSummary.jsx';
import { bookingDisplayCode } from '../../utils/visit-schedule-format.js';
import './booking-checkout.css';

const MSG19 = 'Vui lòng kiểm tra lại thời gian đặt lịch.';
const money = value => new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' }).format(value);
const locations = { HOME: 'Tại nhà', FACILITY: 'Tại cửa hàng', OUTDOOR: 'Ngoài trời' };
const errorText = error => error.noticeMinutes && ['BOOKING_NOTICE_REQUIRED', 'HOME_BOOKING_NOTICE_REQUIRED'].includes(error.code)
  ? noticeMessage(error.noticeHours ?? 2, error.noticeMinutes)
  : ({ QUOTE_CHANGED: 'Giá, điều kiện hoặc hồ sơ đã thay đổi. Vui lòng lấy báo giá mới.',
  MATCH_EXPIRED: 'Gợi ý đã hết hạn. Vui lòng tìm lại sitter.', MATCH_CHANGED: 'Hồ sơ hoặc lịch khác với gợi ý. Vui lòng tìm lại sitter.',
  MATCH_ALREADY_USED: 'Gợi ý này đã tạo đơn. Kiểm tra đơn của bạn trước khi tìm lại.',
  RESOURCE_NOT_FOUND: 'Báo giá, địa chỉ hoặc đơn không còn khả dụng.', QUOTE_ALREADY_USED: 'Báo giá này đã được dùng để đặt dịch vụ.',
  VISIT_SCHEDULE_OVERLAP: 'Lịch của cùng thú cưng đang bị trùng giờ.', BOARDING_CARE_PLAN_REQUIRED: 'Lịch lưu trú cần được nhân viên xác nhận kế hoạch ca chăm sóc.',
  PAYMENT_PROVIDER_UNAVAILABLE: 'Không thể mở trang thanh toán ngay lúc này. Vui lòng thử lại sau ít phút.',
  PAYOS_TIMEOUT: 'Không thể mở trang thanh toán ngay lúc này. Vui lòng thử lại sau ít phút.',
  PAYOS_REQUEST_FAILED: 'Không thể mở trang thanh toán ngay lúc này. Vui lòng thử lại sau ít phút.',
  PAYOS_REQUEST_REJECTED: 'Không thể mở trang thanh toán ngay lúc này. Vui lòng thử lại sau ít phút.',
  PROVIDER_UNAVAILABLE: 'Không thể mở trang thanh toán ngay lúc này. Vui lòng thử lại sau ít phút.',
  PAYMENT_LINK_RECONCILIATION_REQUIRED: 'Yêu cầu thanh toán đang cần đối soát. Vui lòng liên hệ Paw World Care.',
  PREFERRED_SITTER_HISTORY_REQUIRED: 'Bạn chỉ có thể chọn người chăm sóc đã từng chăm thú cưng này trước đó.',
  SITTER_AVAILABILITY_CONSENT_REQUIRED: 'Lịch của người chăm sóc đã thay đổi. Vui lòng kiểm tra lại từng buổi.',
  MSG20: 'Một lịch đặt kéo dài tối đa 30 ngày.',
  ADDRESS_OUT_OF_SERVICE_AREA: ADDRESS_NOT_SERVED,
  GROOMING_PAYMENT_OUTSTANDING: GROOMING_DEBT_BLOCKS_BOOKING,
  BOOKING_NOTICE_REQUIRED: MSG19,
  HOME_BOOKING_NOTICE_REQUIRED: MSG19,
  PICKUP_DISTANCE_UNAVAILABLE: PICKUP_UNAVAILABLE,
  PICKUP_QUOTE_CHANGED: 'Phí đón vừa thay đổi. Vui lòng xem lại trước khi xác nhận.',
  PICKUP_DISTANCE_EXCEEDED: 'Địa chỉ đón vượt quá khoảng cách cho phép. Vui lòng chọn lại địa chỉ.',
  COMMAND_PENDING: 'Yêu cầu đang được xử lý.', INVALID_STATE: 'Đơn không còn ở trạng thái có thể thanh toán.',
  VALIDATION_FAILED: 'Kiểm tra ngày giờ và địa điểm của từng buổi; buổi trả trước phải bắt đầu sau hạn thanh toán.' })[error.code] || apiErrorFeedback(error, 'Chưa xác nhận được thao tác. Vui lòng thử lại.');

const busyReasons = new Set(['DAY_OFF', 'OUTSIDE_WORKING_HOURS', 'SLOT_UNAVAILABLE']);

function PreviousSitterField({ api, quoteId, itemIndex, index, start, location, addressId }) {
  const load = useCallback(async ({ signal }) => {
    const visit = { itemIndex, startAt: start + ':00+07:00', location, ...(location !== 'FACILITY' && { addressId }) };
    return { data: (await api.availability({ quoteId, visit }, { signal })).sitters };
  }, [api, quoteId, itemIndex, start, location, addressId]);
  const result = useApiResource(load);
  if (result.status === 'error') return <p role="alert">Chưa tải được người chăm sóc mong muốn. <button type="button" onClick={result.retry}>Thử lại</button></p>;
  if (!result.data?.length) return null;
  return <label>Người chăm sóc mong muốn<select name={`sitter:${index}`} defaultValue="">
    <option value="">Paw World Care sắp xếp</option>
    {result.data.map(s => <option key={s.id} value={s.id} data-busy={s.eligible === false && busyReasons.has(s.unavailableReason)}
      disabled={s.eligible === false && !busyReasons.has(s.unavailableReason)}>{s.displayName}</option>)}
  </select></label>;
}

export function BookingCheckoutForm({ quote, services, api, onConfirmed, recommendation, onEditQuote }) {
  const addresses = useApiResource(api.addresses), options = useApiResource(api.checkoutOptions), [busy, setBusy] = useState(false), [error, setError] = useState(null), [visitErrors, setVisitErrors] = useState({}), [uncertain, setUncertain] = useState(false);
  const [consentError, setConsentError] = useState('');
  const [locationError, setLocationError] = useState(''), [addressErrors, setAddressErrors] = useState({});
  const command = useRef(null), locked = useRef(false);
  const visits = quote.items.flatMap((item, itemIndex) => Array.from({ length: item.visitCount }, (_, index) => ({ itemIndex, index,
    service: services.find(service => service.id === item.serviceId) })));
  const [selectedLocations, setSelectedLocations] = useState(() => visits.map(row =>
    recommendation ? 'HOME' : row.service?.details?.locations?.length === 1 ? row.service.details.locations[0] : ''));
  const configuredLocations = visits.every((row, index) => row.service?.details?.locations?.includes(selectedLocations[index]));
  const [starts, setStarts] = useState(() => visits.map(() => recommendation ? vietnamDateTime(new Date(recommendation.startAt)) : ''));
  const [addressIds, setAddressIds] = useState(() => visits.map(() => recommendation?.addressId ?? ''));
  const [pickups, setPickups] = useState(() => visits.map(() => null));
  const pickupFee = pickups.reduce((sum, value, index) => sum + (selectedLocations[index] === 'FACILITY' ? pickupPrice(value) : 0), 0);
  const allPickupsReady = pickups.every((value, index) => selectedLocations[index] !== 'FACILITY' || pickupReady(value));
  const [busySlots, setBusySlots] = useState([]);
  const today = vietnamDate();
  const noticeHours = options.data?.bookingLimits?.noticeHours ?? 2;
  const noticeMinutes = bookingNoticeMinutes(options.data?.bookingLimits);
  const paymentWindowMinutes = options.data?.paymentWindowMinutes ?? 15;
  const maxSpanDays = options.data?.bookingLimits?.maxSpanDays ?? 30;
  const minimumFor = () => vietnamDateTime(new Date(Math.ceil((Date.now() + Math.max(
    noticeMinutes * 60000, quote.paymentMode === 'PREPAY' ? paymentWindowMinutes * 60000 + 1 : 1
  )) / 60000) * 60000));
  const submit = async event => {
    event.preventDefault(); if (locked.current || (!uncertain && !allPickupsReady)) return;
    if (!uncertain && !configuredLocations) {
      setLocationError('Trường này là bắt buộc. Chọn địa điểm cho từng buổi.');
      return;
    }
    setLocationError('');
    if (!uncertain) {
      const invalidAddresses = Object.fromEntries(visits.flatMap((_, index) =>
        selectedLocations[index] !== 'FACILITY' && !addressIds[index] ? [[index, 'Trường này là bắt buộc.']] : []));
      setAddressErrors(invalidAddresses);
      if (Object.keys(invalidAddresses).length) return;
    }
    if (!uncertain && !event.currentTarget.elements.namedItem('consent')?.checked) {
      setConsentError('Trường này là bắt buộc.');
      return;
    }
    setConsentError('');
    if (!uncertain) {
      if (!recommendation) {
        const nextVisitErrors = {};
        starts.forEach((value, index) => {
          if (!value) {
            nextVisitErrors[index] = 'Trường này là bắt buộc.';
          } else if (value < minimumFor(selectedLocations[index])) {
            nextVisitErrors[index] = noticeMessage(noticeHours, noticeMinutes);
          }
        });
        if (Object.keys(nextVisitErrors).length > 0) {
          setVisitErrors(nextVisitErrors);
          setError(null);
          return;
        }
      }
      setVisitErrors({});
      const selected = starts.map((value, index) => {
        const item = quote.items[visits[index].itemIndex];
        const started = new Date(`${value}:00+07:00`);
        const minutes = item.dayCount ? item.dayCount * 1440 : item.durationMinutes ?? 60;
        return { start: started.getTime(), end: started.getTime() + minutes * 60000 };
      });
      const valid = selected.every(row => Number.isFinite(row.start) && Number.isFinite(row.end));
      if (valid) {
        const first = new Date(Math.min(...selected.map(row => row.start)));
        const last = new Date(Math.max(...selected.map(row => row.end)) - 1);
        const vietnamDay = date => {
          const local = new Date(date.getTime() + 7 * 3600000);
          return Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) / 86400000;
        };
        if (vietnamDay(last) - vietnamDay(first) > maxSpanDays) {
          setError(spanMessage(maxSpanDays));
          return;
        }
      }
      const data = new window.FormData(event.currentTarget);
      const body = { quoteId: quote.quoteId, acceptServicePolicies: data.get('consent') === 'on', visits: visits.map((row, index) => ({
        itemIndex: row.itemIndex, startAt: `${data.get(`start:${index}`)}:00+07:00`, location: selectedLocations[index],
        ...(data.get(`sitter:${index}`) ? { requestedSitterId: data.get(`sitter:${index}`) } : {}),
        ...(selectedLocations[index] !== 'FACILITY' ? { addressId: data.get(`address:${index}`) } : {}),
        ...(selectedLocations[index] === 'FACILITY' && pickupInput(pickups[index]) ? { pickup: pickupInput(pickups[index]) } : {}),
        ...(recommendation ? { matchId: recommendation.matchId, requestedSitterId: recommendation.requestedSitterId,
          addressId: recommendation.addressId, startAt: recommendation.startAt, location: 'HOME' } : {}) })) };
      const fingerprint = JSON.stringify(body);
      if (command.current?.fingerprint !== fingerprint) command.current = { body, fingerprint, key: `checkout:${globalThis.crypto.randomUUID()}` };
      const conflicts = visits.flatMap((_, index) => event.currentTarget.elements.namedItem(`sitter:${index}`)?.selectedOptions?.[0]?.dataset.busy === 'true'
        && !command.current.body.visits[index].acceptUnavailableSitter ? [index] : []);
      if (conflicts.length) { setError(null); setBusySlots(conflicts); return; }
    }
    return confirmCommand();
  };
  const confirmCommand = async (accepted = []) => {
    if (locked.current) return;
    if (accepted.length) {
      const current = command.current;
      const body = { ...current.body, visits: current.body.visits.map((row, index) =>
        accepted.includes(index) ? { ...row, acceptUnavailableSitter: true } : row) };
      command.current = { ...current, body, key: `checkout:${globalThis.crypto.randomUUID()}` };
      setBusySlots([]);
    }
    locked.current = true; setBusy(true); setError(null);
    try { const response = await api.confirm(command.current.body, command.current.key); onConfirmed(response); }
    catch (failure) {
      const visitIndex = bookingNoticeVisitIndex(failure, command.current.body.visits);
      if (visitIndex >= 0) {
        setVisitErrors({ [visitIndex]: noticeMessage(failure.noticeHours ?? noticeHours, failure.noticeMinutes ?? noticeMinutes) });
        if (failure.noticeMinutes && failure.noticeMinutes !== noticeMinutes) options.retry();
        setUncertain(false);
        return;
      }
      if (failure.code === 'MSG20' && failure.maxSpanDays) {
        setError(spanMessage(failure.maxSpanDays));
        setUncertain(false);
        if (failure.maxSpanDays !== maxSpanDays) options.retry();
        return;
      }
      if (failure.status === 409 && failure.code === 'SITTER_AVAILABILITY_CONSENT_REQUIRED') {
        const conflicts = command.current.body.visits.flatMap((row, index) => row.requestedSitterId && !row.acceptUnavailableSitter
          && failure.lineFields?.[index]?.acceptUnavailableSitter ? [index] : []);
        setUncertain(false);
        if (conflicts.length) { setBusySlots(conflicts); return; }
      }
      setError(errorText(failure));
      setUncertain(['TIMEOUT', 'NETWORK_ERROR', 'HTTP_ERROR', 'COMMAND_PENDING', 'INVALID_RESPONSE', 'ABORTED'].includes(failure.code) || failure.status >= 500);
    }
    finally { locked.current = false; setBusy(false); }
  };
  return <form noValidate className="pwc-booking-checkout" onSubmit={submit}><h3>Lịch chăm sóc</h3>
    <p className="booking-schedule-hint">Giờ Việt Nam · Đặt trước ít nhất {noticeLabel(noticeMinutes)}.</p>
    {options.data?.groomingPaymentOutstanding && <p role="alert">{GROOMING_DEBT_BLOCKS_BOOKING}</p>}
    {!configuredLocations && <p role="alert">Có dịch vụ chưa cấu hình địa điểm đã chọn.</p>}
    <fieldset disabled={busy || uncertain}>
      {visits.map((row, index) => <div className="pwc-checkout-visit" key={index}>
        <h4>{row.service?.name} · Buổi {row.index + 1}</h4>
        <BookingDateTime compact label="Bắt đầu (giờ Việt Nam)" name={`start:${index}`}
          durationMinutes={quote.items[row.itemIndex].dayCount ? undefined : quote.items[row.itemIndex].durationMinutes}
          value={starts[index]} readOnly={Boolean(recommendation)} today={today} minimum={minimumFor(selectedLocations[index])}
          error={visitErrors[index] || ''} errorId={`booking-checkout-start-error-${index}`}
          onChange={start => {
            setStarts(current => current.map((value, i) => i === index ? start : value));
            setVisitErrors(current => current[index] ? { ...current, [index]: '' } : current);
          }} />
        <label>Địa điểm<select disabled={Boolean(recommendation)} value={selectedLocations[index]} onChange={event => {
          setSelectedLocations(current => current.map((value, i) => i === index ? event.target.value : value));
          setLocationError('');
          setVisitErrors(current => current[index] ? { ...current, [index]: '' } : current);
        }}>
          {row.service?.details?.locations?.length > 1 && <option value="">Chọn địa điểm</option>}
          {(row.service?.details?.locations ?? []).map(value => <option key={value} value={value}>{locations[value]}</option>)}
        </select>{locationError && !selectedLocations[index] && <span className="booking-error" role="alert">{locationError}</span>}</label>
        {recommendation ? <label>Người chăm sóc mong muốn<select disabled value={recommendation.requestedSitterId}>
          <option value={recommendation.requestedSitterId}>{recommendation.displayName}</option></select></label>
          : api.availability && starts[index] && (selectedLocations[index] === 'FACILITY' || addressIds[index]) &&
            <PreviousSitterField key={[starts[index],selectedLocations[index],addressIds[index]].join('|')} api={api} quoteId={quote.quoteId}
              itemIndex={row.itemIndex} index={index} start={starts[index]} location={selectedLocations[index]} addressId={addressIds[index]} />}
        {selectedLocations[index] === 'FACILITY' && <p>{options.data?.facilityAddress || 'Chưa có địa chỉ cơ sở được xác nhận.'}</p>}
        {selectedLocations[index] === 'FACILITY' && api.pickupQuote && <PickupSelectionField addresses={addresses.data ?? []}
          api={api} value={pickups[index]} onChange={value => setPickups(current => current.map((old, i) => i === index ? value : old))} />}
        {selectedLocations[index] !== 'FACILITY' && <label>Địa chỉ đã lưu<select name={`address:${index}`} disabled={Boolean(recommendation)}
          value={addressIds[index]} onChange={event => {
            setAddressIds(current => current.map((value, i) => i === index ? event.target.value : value));
            setAddressErrors(current => ({ ...current, [index]: '' }));
          }}>
          <option value="">Chọn địa chỉ</option>{(addresses.data || []).map(address => <option key={address.id || address._id} disabled={address.served === false} value={address.id || address._id}>{address.label}{address.served === false ? " — Chưa phục vụ" : ""}</option>)}
        </select>{addressErrors[index] && <span role="alert" className="booking-error">{addressErrors[index]}</span>}</label>}
      </div>)}
      {addresses.status === 'error' && <p role="alert">Chưa tải được địa chỉ. <button type="button" onClick={addresses.retry}>Tải lại địa chỉ</button></p>}
      {selectedLocations.some(value => value !== 'FACILITY') && addresses.status === 'empty' && <p><Link to="/account/addresses">Thêm địa chỉ chăm sóc</Link></p>}
      <section aria-label="Tóm tắt và giá" className="pwc-basket-total">
        <h4>Tóm tắt và giá</h4>
        <QuotePriceSummary quote={{ ...quote, totalVnd: quote.totalVnd + pickupFee }} services={services} pickupFeeVnd={pickupFee} />
      </section>
      <label className="pwc-checkout-consent"><input type="checkbox" name="consent" aria-invalid={Boolean(consentError)}
        onChange={() => setConsentError('')} />Tôi đã đọc và đồng ý với <Link to="/policies/booking" target="_blank" rel="noopener noreferrer">Chính sách trách nhiệm</Link>.</label>
      {consentError && <p role="alert" className="booking-error">{consentError}</p>}
    </fieldset>
    {error && <p role="alert">{error}</p>}
    {options.status === 'error' && <p role="alert">Đặt lịch hiện chưa khả dụng. <button type="button" onClick={options.retry}>Thử lại</button></p>}
    {onEditQuote && <button type="button" disabled={busy || uncertain} onClick={onEditQuote}>Quay lại báo giá</button>}
    <button type="submit" disabled={busy || (!uncertain && !allPickupsReady) || options.status !== 'success' || options.data?.groomingPaymentOutstanding}><CalendarCheck size={18} />{busy ? 'Đang xác nhận…' : uncertain ? 'Xác nhận lại' : 'Xác nhận đặt lịch'}</button>
    <Dialog open={busySlots.length > 0} onClose={() => setBusySlots([])} title="Người chăm sóc mong muốn không rảnh"
      description={busySlots.map(index => `Buổi ${index + 1} (${starts[index].replace('T', ' ')})`).join(', ')}
      footer={<><Button type="button" onClick={() => { command.current = null; setBusySlots([]); }}>Đổi ngày giờ</Button>
        <Button type="button" onClick={() => void confirmCommand(busySlots)}>Vẫn đặt</Button></>} />
  </form>;

}

export function BookingConfirmation({ api, bookingId: suppliedBookingId, Details, visitActions, openCheckout, paymentView = false }) {
  const [params] = useSearchParams(), bookingId = suppliedBookingId ?? params.get('booking');
  const load = useCallback(({ signal }) => api.booking(bookingId, { signal }).then(data => ({ data })), [api, bookingId]);
  return bookingId ? <BookingConfirmationDetail key={bookingId} bookingId={bookingId} api={api} load={load} Details={Details} visitActions={visitActions} openCheckout={openCheckout} paymentView={paymentView} /> : null;
}
const paymentWindowFor = booking => booking?.createdAt && booking?.paymentDeadlineAt &&
  Date.parse(booking.paymentDeadlineAt) - Date.parse(booking.createdAt) === 60000 ? 1 : 15;
const AUTO_REFRESH_INTERVAL_MS = 30000;
const TERMINAL_BOOKING_STATES = new Set(['CANCELLED', 'PAYMENT_EXPIRED', 'CLOSED', 'COMPLETED']);
const savedBookingToast = booking => `Lịch đặt đã được lưu. Vui lòng thanh toán trong ${paymentWindowFor(booking)} phút để xác nhận.`;
const MSG31_PAID_TOAST = 'Đã nhận thanh toán. Cảm ơn bạn!';
const MSG32_PAYMENT_CANCELLED = 'Thanh toán chưa thành công. Vui lòng thử lại.';
const expiredBookingToast = booking => `Lịch đặt chưa được thanh toán trong ${paymentWindowFor(booking)} phút nên không còn được giữ. Vui lòng đặt lại.`;

export function markBookingSavedToast(bookingId) {
  if (!bookingId) return;
  try { window.sessionStorage.setItem(`pwc:booking-saved-toast:${bookingId}`, '1'); }
  catch { /* ignore storage restrictions */ }
}
function consumeBookingSavedToast(bookingId) {
  try {
    const key = `pwc:booking-saved-toast:${bookingId}`;
    const pending = window.sessionStorage.getItem(key) === '1';
    if (pending) window.sessionStorage.removeItem(key);
    return pending;
  } catch { return false; }
}
function readPaidToastShown(bookingId) {
  try { return window.sessionStorage.getItem(`pwc:booking-paid-toast:${bookingId}`) === '1'; }
  catch { return false; }
}
function markPaidToastShown(bookingId) {
  try { window.sessionStorage.setItem(`pwc:booking-paid-toast:${bookingId}`, '1'); }
  catch { /* ignore storage restrictions */ }
}

function BookingConfirmationDetail({ bookingId, api, load, Details, visitActions, openCheckout, paymentView }) {
  const session = useSession({ optional: true });
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const paymentQuery = params.get('payment');
  const [paymentReturn, setPaymentReturn] = useState(() => (
    paymentQuery === 'returned' || paymentQuery === 'cancelled' ? paymentQuery : null
  ));
  const [savedToast, setSavedToast] = useState('');
  const [paidToast, setPaidToast] = useState('');
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [liveBooking, setLiveBooking] = useState(null);
  const silentAbortRef = useRef(null);
  const silentInFlightRef = useRef(false);
  const resource = useApiResource(load);
  useEffect(() => {
    if (resource.status === 'success') {
      setLiveBooking(null);
    }
  }, [resource.status, resource.data]);
  useEffect(() => () => {
    silentAbortRef.current?.abort();
    silentAbortRef.current = null;
    silentInFlightRef.current = false;
  }, []);
  const refreshSilently = useCallback(async () => {
    if (silentInFlightRef.current) return;
    silentInFlightRef.current = true;
    const controller = new globalThis.AbortController();
    silentAbortRef.current = controller;
    try {
      const next = await api.booking(bookingId, { signal: controller.signal, silent: true });
      if (!controller.signal.aborted && next) {
        setLiveBooking(next);
      }
    } catch {
      // Keep the previously loaded booking on screen when a background refresh fails.
    } finally {
      if (silentAbortRef.current === controller) {
        silentAbortRef.current = null;
      }
      silentInFlightRef.current = false;
    }
  }, [api, bookingId]);
  const clearPaymentParam = useCallback(() => {
    setParams(current => {
      if (!current.has('payment')) return current;
      const next = new globalThis.URLSearchParams(current);
      next.delete('payment');
      return next;
    }, { replace: true });
  }, [setParams]);
  useEffect(() => {
    if (paymentQuery === 'returned' || paymentQuery === 'cancelled') {
      setPaymentReturn(paymentQuery);
    }
  }, [paymentQuery]);
  const bookingData = resource.status === 'success' ? (liveBooking ?? resource.data) : null;
  const showDetailsData = Boolean(Details && bookingData?.details);
  const showPaymentPageData = Boolean(bookingData?.details && bookingData.paymentMode === 'PREPAY'
    && (paymentView || paymentReturn || !Details) && ['AWAITING_PAYMENT', 'PAYMENT_EXPIRED'].includes(bookingData.state));
  const shouldAutoRefresh = showDetailsData && !showPaymentPageData && !TERMINAL_BOOKING_STATES.has(bookingData.state);
  useEffect(() => {
    if (!shouldAutoRefresh) return;
    let timerId = null;

    const stopTimer = () => {
      if (timerId !== null) {
        window.clearInterval(timerId);
        timerId = null;
      }
    };

    const startTimer = () => {
      if (timerId === null) {
        timerId = window.setInterval(() => {
          if (document.visibilityState === 'visible') {
            void refreshSilently();
          }
        }, AUTO_REFRESH_INTERVAL_MS);
      }
    };

    if (document.visibilityState === 'visible') {
      startTimer();
    }

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void refreshSilently();
        startTimer();
      } else {
        stopTimer();
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      stopTimer();
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [shouldAutoRefresh, refreshSilently]);
  useEffect(() => {
    if (bookingData?.state !== 'AWAITING_PAYMENT') return;
    setNowMs(Date.now());
    const clock = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(clock);
  }, [bookingData?.id, bookingData?.state]);
  useEffect(() => {
    if (bookingData?.state !== 'AWAITING_PAYMENT') return;
    // Refresh while payOS confirmation is pending, or after the local countdown reaches zero.
    // JOB-03 and payOS remain authoritative for expiration and paid confirmation.
    const poll = window.setInterval(() => {
      if (paymentReturn === 'returned' || Date.now() >= Date.parse(bookingData.paymentDeadlineAt)) {
        if (shouldAutoRefresh) void refreshSilently();
        else resource.retry();
      }
    }, 5000);
    return () => window.clearInterval(poll);
  }, [bookingData?.state, bookingData?.paymentDeadlineAt, paymentReturn, shouldAutoRefresh, refreshSilently, resource.retry]);
  useEffect(() => {
    if (!bookingData) return;
    if (!consumeBookingSavedToast(bookingId)) return;
    const awaitingPayment = bookingData.state === 'AWAITING_PAYMENT'
      && bookingData.paymentState !== 'PAID'
      && new Date(bookingData.paymentDeadlineAt) > new Date();
    if (!paymentReturn && awaitingPayment) {
      setSavedToast(savedBookingToast(bookingData));
    }
  }, [bookingData, bookingId, paymentReturn]);
  useEffect(() => {
    if (!bookingData) return;
    if (bookingData.paymentState === 'PAID') {
      if (bookingData.state !== 'CANCELLED' && !readPaidToastShown(bookingId)) {
        markPaidToastShown(bookingId);
        setPaidToast(MSG31_PAID_TOAST);
      }
      if (paymentReturn) {
        setPaymentReturn(null);
        clearPaymentParam();
      }
    } else if (paymentReturn === 'cancelled') {
      clearPaymentParam();
    }
  }, [bookingData, bookingId, paymentReturn, clearPaymentParam]);
  if (resource.status === 'loading') return <p role="status">Đang tải đơn…</p>;
  if (resource.status !== 'success') {
    const denied = resource.status === 'forbidden'
      || ((resource.httpStatus === 404 || resource.httpStatus === 403) && session.status === 'authenticated');
    if (denied) {
      return <section className="pwc-booking-access-denied" role="alert" aria-live="assertive" data-message-code="MSG15">
        <Notice
          state="forbidden"
          title={MSG15}
          action={<Link className="pwc-button pwc-button--secondary" to="/account/bookings">Quay lại danh sách đơn chăm sóc</Link>}
        />
      </section>;
    }
    return <div role="alert"><p>{Details
      ? apiErrorFeedback({ status: resource.httpStatus, code: resource.code }, 'Chưa tải được đơn.')
      : 'Chưa tải được đơn.'}</p><button type="button" onClick={resource.retry}>Tải lại đơn</button></div>;
  }
  const booking = bookingData, remainingMs = Math.max(0, Date.parse(booking.paymentDeadlineAt) - nowMs) || 0;
  const remainingSeconds = Math.ceil(remainingMs / 1000);
  const remainingLabel = `${String(Math.floor(remainingSeconds / 60)).padStart(2, '0')}:${String(remainingSeconds % 60).padStart(2, '0')}`;
  const cancelledAtProvider = booking.state === 'AWAITING_PAYMENT' && booking.paymentState !== 'PAID'
    && (paymentReturn === 'cancelled' || ['FAILED', 'CANCELLED'].includes(booking.paymentAttemptState));
  const waitingWebhook = paymentReturn === 'returned' && booking.paymentState !== 'PAID' && booking.state === 'AWAITING_PAYMENT' && !cancelledAtProvider;
  const paymentExpired = booking.state === 'PAYMENT_EXPIRED';
  const showDetails = Details && booking.details;
  const showPaymentPage = Boolean(booking.details && booking.paymentMode === 'PREPAY'
    && (paymentView || paymentReturn || !Details) && ['AWAITING_PAYMENT', 'PAYMENT_EXPIRED'].includes(booking.state));
  const paymentDeadline = booking.paymentDeadlineAt && ['AWAITING_PAYMENT', 'PAYMENT_EXPIRED'].includes(booking.state)
    ? new Date(booking.paymentDeadlineAt).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' }) : null;
  const activeToast = paidToast || (booking.state === 'AWAITING_PAYMENT' ? savedToast : '');
  const paymentAction = <BookingPaymentAction booking={booking} api={api} onRefresh={resource.retry} openCheckout={openCheckout} label="Thanh toán qua payOS" />;
  const detailPath = `/account/bookings/${encodeURIComponent(booking.id)}`;
  const onBookingDetailsPage = Boolean(showDetails) || location.pathname === detailPath;
  return <section className={'pwc-booking-confirmation' + (showPaymentPage ? ' pwc-booking-confirmation--payment' : '')}>
    {!showDetails && <h2>Thanh toán lịch đặt</h2>}
    {activeToast && <div className="pwc-booking-toast" role="status" aria-live="polite">
      <span>{activeToast}</span>
      <button type="button" aria-label="Đóng thông báo" onClick={() => { setPaidToast(''); setSavedToast(''); }}>×</button>
    </div>}
    {waitingWebhook && <p className="pwc-booking-pending-payment" role="status">Đang chờ xác nhận thanh toán từ payOS. Nếu bạn vừa thanh toán, hãy bấm cập nhật trạng thái đơn sau ít giây.</p>}
    {paymentExpired && <p className="pwc-booking-alert" role="alert">{expiredBookingToast(booking)}</p>}
    {cancelledAtProvider && <p className="pwc-booking-alert" role="alert">{MSG32_PAYMENT_CANCELLED}</p>}
    {booking.paymentState === 'PAID' && booking.state !== 'CANCELLED' && <p className="pwc-booking-paid" role="status">Thanh toán đã được payOS xác nhận. Lịch đặt đã được xác nhận.</p>}
    {booking.state === 'AWAITING_PAYMENT' && <div className="pwc-booking-countdown" aria-label="Thời gian thanh toán còn lại">
      <span>Thời gian thanh toán còn lại</span><strong role="timer">{remainingLabel}</strong>
      {remainingMs === 0 && <p>Đã hết thời gian giữ lịch. Đang đợi hệ thống xác minh trạng thái thanh toán với payOS.</p>}
      {showPaymentPage && remainingMs > 0 && <p>Đơn chỉ được xác nhận sau khi payOS xác nhận thanh toán. Nếu hết hạn và payOS xác nhận chưa trả tiền, lịch sẽ không còn được giữ.</p>}
    </div>}
    {showPaymentPage ? <BookingPaymentSummary booking={booking} paymentDeadline={paymentDeadline}
      paymentAction={paymentAction} onRefresh={resource.retry} waiting={waitingWebhook} /> : <>{showDetails ? <>
      <Details booking={booking} visitActions={{ ...visitActions, paymentAction }} />
      {booking.createdAt && <p>Ngày đặt: {bookingDate(booking.createdAt)}</p>}
      {paymentDeadline && booking.paymentMode === 'PREPAY' && <p>Hạn trả trước: {paymentDeadline}</p>}
    </> : <><h2>{[...new Set(booking.visits.map(row => row.serviceName).filter(Boolean))].join(', ') || 'Lịch chăm sóc thú cưng'}</h2><p className="pwc-booking-reference" title={booking.id}>Mã tra cứu: {bookingDisplayCode(booking)}</p><p className="pwc-booking-current-status">{bookingStatus(booking.state)[0]}</p><p>{bookingStatus(booking.state)[1]}</p>{booking.createdAt && <p>Ngày đặt: {bookingDate(booking.createdAt)}</p>}
    <p>Tổng tiền: <strong>{money(booking.totalVnd)}</strong></p>
    {booking.paymentState && <p>Thanh toán: <strong>{({ PAID: 'Đã thanh toán', UNPAID: 'Chưa thanh toán' })[booking.paymentState] ?? 'Đang cập nhật xác nhận'}</strong></p>}
    {paymentDeadline && <p>Hạn thanh toán: {paymentDeadline}</p>}
    <h3>Lịch chăm sóc đã đặt</h3>{visitActions?.beforeList}<ul>{booking.visits.map((row, index) => <li key={row.id}><p>Buổi {index + 1}{row.petNames?.length ? ` · ${row.petNames.join(', ')}` : ''}</p><strong>{row.serviceName}</strong> · {new Date(row.startAt).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })}<br />{locations[row.location]}: {row.serviceAddress}
      {googleMapsDirections(row.serviceAddress) && <p><a className="pwc-action-link" href={googleMapsDirections(row.serviceAddress)} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">Chỉ đường bằng Google Maps</a></p>}
      {visitActions?.forVisit?.(row)}</li>)}</ul></>}
    <BookingSitterRatings key={booking.id} api={api} booking={booking} />
    {!showDetails && (booking.careShifts || []).map(row => <div key={row.id}><h4>{row.serviceName}</h4>{row.sitterName && <p>Người chăm sóc: <strong>{row.sitterName}</strong></p>}<p>{({ ASSIGNED: 'Người chăm sóc đã nhận ca', IN_PROGRESS: 'Đang chăm sóc', COMPLETED: 'Đã hoàn tất ca' })[row.state] ?? row.state}</p>
      {row.checkInAt && <p>Bắt đầu: {formatVietnamDateTime(row.checkInAt) ?? ''}</p>}
      {row.checkOutAt && <p>Hoàn tất: {formatVietnamDateTime(row.checkOutAt) ?? ''}</p>}
      {row.state === 'ASSIGNED' && <VisitTravel api={api} visitId={row.id} startAt={row.startAt} endAt={row.endAt} />}</div>)}

    {(booking.scheduleProposals || []).filter(row => row.state === 'PENDING_CUSTOMER_CONFIRMATION' && new Date(row.expiresAt) > new Date()).map(row =>
      <p key={row.id}><Link to={`/account/schedule-proposals/${row.id}`}>Xem đề xuất lịch chăm sóc</Link></p>)}
    {!showDetails && paymentAction}
    {!showDetails && <button type="button" className="pwc-booking-refresh" title="Cập nhật trạng thái đơn" aria-label="Cập nhật trạng thái đơn" aria-busy={resource.status === 'loading'} disabled={resource.status === 'loading'} onClick={resource.retry}><RefreshCw size={18} aria-hidden="true" /><span>Cập nhật trạng thái</span></button>}
    {booking.paymentState === 'PAID' && !onBookingDetailsPage && <Link className="pwc-action-link" to={detailPath}>Chi tiết lịch đặt</Link>}
    </>}
  </section>;
}
