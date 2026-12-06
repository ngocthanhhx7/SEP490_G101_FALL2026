import { useRef, useState } from 'react';
import { CreditCard } from 'lucide-react';
import { BOOKING_PAYOS_UNAVAILABLE } from '../../constants/booking-messages.js';
import { Button } from '../ui/index.js';
import './booking-payment-action.css';

const PAYMENT_ERRORS = {
  INVALID_STATE: 'Đơn không còn đủ điều kiện thanh toán. Hãy cập nhật trạng thái.',
  PAYMENT_PROVIDER_UNAVAILABLE: BOOKING_PAYOS_UNAVAILABLE,
  PROVIDER_UNAVAILABLE: BOOKING_PAYOS_UNAVAILABLE,
  FIXTURE_PAYMENT_SIMULATED_ONLY: 'Tài khoản mô phỏng dùng thanh toán mô phỏng nội bộ, không mở cổng payOS thật.',
  BOOKING_PAYMENT_EXPIRED: 'Đơn đặt lịch đã quá hạn thanh toán.',
  SIMULATED_PAYMENT_FIXTURE_ONLY: 'Chỉ tài khoản mô phỏng mới được dùng thanh toán mô phỏng.',
  PAYOS_TIMEOUT: 'Chưa nhận được phản hồi từ payOS. Hãy kiểm tra trạng thái trước khi thử lại.',
  PAYMENT_LINK_RECONCILIATION_REQUIRED: 'Giao dịch đang được đối soát. Không tạo liên kết thanh toán khác.',
  COMMAND_PENDING: 'Yêu cầu đang được xử lý. Hãy cập nhật trạng thái trước khi thử lại.',
  TIMEOUT: 'Chưa nhận được phản hồi. Hãy cập nhật trạng thái trước khi thử lại.',
  NETWORK_ERROR: 'Kết nối bị gián đoạn. Hãy cập nhật trạng thái trước khi thử lại.'
};
const UNCERTAIN = new Set(['PAYOS_TIMEOUT', 'PAYMENT_LINK_RECONCILIATION_REQUIRED', 'COMMAND_PENDING', 'TIMEOUT', 'NETWORK_ERROR']);

// The same server-owned prepayment gate applies on desktop, mobile and booking detail.
// A return from payOS is not evidence of payment; only the refreshed booking state is.
export function canPayBooking(booking, now = Date.now()) {
  return booking?.state === 'AWAITING_PAYMENT' && booking.paymentState === 'UNPAID'
    && booking.paymentMode === 'PREPAY' && typeof booking.paymentDeadlineAt === 'string'
    && Number.isFinite(Date.parse(booking.paymentDeadlineAt)) && Date.parse(booking.paymentDeadlineAt) > now;
}

export function BookingPaymentAction({ booking, api, onRefresh, openCheckout, label = 'Thanh toán ngay' }) {
  const [link, setLink] = useState(null);
  const [error, setError] = useState('');
  const [uncertain, setUncertain] = useState(false);
  const [simulatedOnly, setSimulatedOnly] = useState(false);
  const [busy, setBusy] = useState(false);
  const locked = useRef(false);
  const key = useRef(null);
  if (!canPayBooking(booking) || typeof api?.paymentLink !== 'function') return null;

  async function pay() {
    if (locked.current || uncertain) return;
    if (!canPayBooking(booking)) { setError(PAYMENT_ERRORS.INVALID_STATE); return; }
    if (!key.current) {
      const uuid = globalThis.crypto?.randomUUID?.();
      if (!uuid) { setError('Trình duyệt chưa hỗ trợ tạo yêu cầu thanh toán an toàn.'); return; }
      key.current = 'payment-link:' + uuid;
    }
    locked.current = true;
    setBusy(true);
    setError('');
    try {
      const result = await api.paymentLink(booking.id, key.current);
      if (!canPayBooking(booking)) { setError(PAYMENT_ERRORS.INVALID_STATE); return; }
      const url = new URL(result.checkoutUrl);
      if (url.origin !== 'https://pay.payos.vn' || !url.pathname.startsWith('/web/')) throw new Error('INVALID_PAYMENT_URL');
      setLink(url.href);
      openCheckout?.(url.href);
    } catch (failure) {
      if (failure?.code === 'FIXTURE_PAYMENT_SIMULATED_ONLY') {
        setSimulatedOnly(true);
        key.current = null;
      }
      setError(PAYMENT_ERRORS[failure?.code] ?? BOOKING_PAYOS_UNAVAILABLE);
      if (UNCERTAIN.has(failure?.code)) setUncertain(true);
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }

  async function confirmSimulated() {
    if (locked.current || typeof api?.simulatedPayment !== 'function') return;
    if (!canPayBooking(booking)) { setError(PAYMENT_ERRORS.INVALID_STATE); return; }
    if (!key.current) {
      const uuid = globalThis.crypto?.randomUUID?.();
      if (!uuid) { setError('Trình duyệt chưa hỗ trợ tạo yêu cầu thanh toán an toàn.'); return; }
      key.current = 'simulated-payment:' + uuid;
    }
    locked.current = true;
    setBusy(true);
    setError('');
    try {
      await api.simulatedPayment(booking.id, key.current);
      setSimulatedOnly(false);
      await onRefresh?.();
    } catch (failure) {
      if (failure?.code === 'BOOKING_PAYMENT_EXPIRED' || failure?.code === 'INVALID_STATE') onRefresh?.();
      setError(PAYMENT_ERRORS[failure?.code] ?? BOOKING_PAYOS_UNAVAILABLE);
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }

  return <div className="booking-payment-action">
    {link ? <a className="pwc-button pwc-button--primary booking-payment-action__button" href={link}
      onClick={event => { if (!canPayBooking(booking)) { event.preventDefault(); setError(PAYMENT_ERRORS.INVALID_STATE); onRefresh?.(); } }}
      rel="noopener noreferrer"><CreditCard size={18} aria-hidden="true" />Mở trang thanh toán payOS</a>
      : simulatedOnly && typeof api?.simulatedPayment === 'function'
        ? <Button variant="secondary" type="button" className="booking-payment-action__button" disabled={busy}
          onClick={confirmSimulated}><CreditCard size={18} aria-hidden="true" />{busy ? 'Đang xác nhận mô phỏng…' : 'Xác nhận thanh toán mô phỏng (Đồ án)'}</Button>
        : <Button type="button" className="booking-payment-action__button" disabled={busy || uncertain}
          onClick={pay}><CreditCard size={18} aria-hidden="true" />{busy ? 'Đang tạo liên kết…' : label}</Button>}
    {error && <p role="alert" className="booking-payment-action__error">{error}</p>}
    {uncertain && onRefresh && <Button variant="secondary" type="button" onClick={onRefresh}>Kiểm tra lại trạng thái</Button>}
  </div>;
}
