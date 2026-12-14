import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { usePhoneApp } from '../../hooks/usePhoneApp.js';
import { useApiResource } from '../../hooks/useApiResource.js';
import { useProductCart } from '../../hooks/useProductCart.js';
import { useSession } from '../../contexts/SessionContext.jsx';
import { Notice, Button, Dialog, Pagination, Toast } from '../../components/ui/index.js';
import { OrderStatusBadge } from '../../components/product/OrderStatusBadge.jsx';
import { RateProductDialog } from '../../components/product/RateProductDialog.jsx';
import { ReportFaultyProductDialog } from '../../components/product/ReportFaultyProductDialog.jsx';
import { createFaultyProductClaimApi } from '../../services/faulty-product-claim-api.js';
import { createPrivateImageApi } from '../../services/private-image-api.js';
import { createComplaintApi } from '../../services/complaint-api.js';
import { MSG01, MSG15 } from '../../constants/common-messages.js';
import { PRODUCT_RECEIVE_LABELS, PRODUCT_PAYMENT_LABELS, PRODUCT_TIER_LABELS, PRODUCT_ORDER_STATUS_LABELS } from '../../constants/product-labels.js';
import { formatOrderDate, formatOrderDateTime, formatVnd, productErrorText, productMessage } from '../../utils/product-format.js';
import '../../components/product/product-shop.css';

const PAYOS_CHECKOUT = /^https:\/\/pay\.payos\.vn\/web\//u;

// A prepaid order that is placed, not paid and not yet late can be paid (again) on the payOS page (UC-62 steps 7-8).
const payable = (order) => order.paymentMethod === 'PREPAID' && order.status === 'PLACED' && !order.paid
  && Date.parse(order.paymentDeadlineAt) > Date.now();

function PaymentStatus({ order, api, notice, onRefresh }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [simulatedOnly, setSimulatedOnly] = useState(false);
  async function pay() {
    setBusy(true); setError('');
    try {
      const { checkoutUrl } = await api.createPaymentLink(order.id);
      if (!PAYOS_CHECKOUT.test(checkoutUrl)) throw new Error('unexpected payment page');
      window.location.assign(checkoutUrl);
    } catch (failure) {
      if (failure?.code === 'FIXTURE_PAYMENT_SIMULATED_ONLY') setSimulatedOnly(true);
      setError(productErrorText(failure));
      setBusy(false);
    }
  }
  async function confirmSimulated() {
    if (typeof api?.confirmSimulatedPayment !== 'function') return;
    setBusy(true); setError('');
    try {
      await api.confirmSimulatedPayment(order.id);
      setSimulatedOnly(false);
      await onRefresh?.();
    } catch (failure) {
      setError(productErrorText(failure));
      if (failure?.code === 'ORDER_PAYMENT_EXPIRED' || failure?.code === 'ORDER_STATE_CONFLICT') onRefresh?.();
    } finally {
      setBusy(false);
    }
  }
  if (order.paid) return <span className="pwc-shop-status pwc-shop-status--done">Đã thanh toán</span>;
  if (order.paymentMethod === 'COD' && order.status === 'DELIVERED' && order.deliveredBy === 'SYSTEM')
    return <span className="pwc-shop-status pwc-shop-status--muted">Chờ hãng đối soát</span>;
  if (order.paymentMethod !== 'PREPAID') return <span className="pwc-shop-status pwc-shop-status--muted">Chưa thanh toán</span>;
  if (order.status === 'CANCELLED') {
    return <span className="pwc-shop-status pwc-shop-status--muted">
      {order.cancelledBy === 'CUSTOMER' || order.cancelledBy === 'STAFF'
        ? 'Đã huỷ (chưa thanh toán)'
        : 'Đã huỷ vì quá hạn thanh toán'}
    </span>;
  }
  return <>
    <span className="pwc-shop-status pwc-shop-status--warn">Chờ thanh toán</span>
    {order.paymentDeadlineAt && <p className="pwc-shop-hint">Thanh toán trước {formatOrderDateTime(order.paymentDeadlineAt)}.</p>}
    {notice && <p className="pwc-shop-alert pwc-shop-alert--error" role="alert">{notice}</p>}
    {error && <p className="pwc-shop-alert pwc-shop-alert--error" role="alert">{error}</p>}
    {payable(order) && (simulatedOnly && typeof api?.confirmSimulatedPayment === 'function'
      ? <Button type="button" variant="secondary" disabled={busy} onClick={confirmSimulated}>
        {busy ? 'Đang xác nhận mô phỏng…' : 'Xác nhận thanh toán mô phỏng (Đồ án)'}</Button>
      : <button type="button" className="pwc-shop-primary-button" disabled={busy} onClick={pay}>
        {busy ? 'Đang mở trang thanh toán…' : 'Thanh toán qua payOS'}</button>)}
  </>;
}

function cancelKey(orderId) {
  return `cust-cancel-${orderId}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function OrderDetail({ order, api, claimApi, complaintApi, imageApi, notice, onCancelled, onConfirmed, onClaimSubmitted, onProductRated, onProductRateUnavailable, onRefresh }) {
  const { pathname, search } = useLocation();
  const [cancelDialogOpen, setCancelDialogOpen] = useState(false);
  const [cancelBusy, setCancelBusy] = useState(false);
  const [cancelError, setCancelError] = useState('');
  const keyRef = useRef(null);
  const [receiveDialogOpen, setReceiveDialogOpen] = useState(false);
  const [receiveBusy, setReceiveBusy] = useState(false);
  const [receiveError, setReceiveError] = useState('');
  const [claimDialogOpen, setClaimDialogOpen] = useState(false);
  const [ratingLine, setRatingLine] = useState(null);
  const [notReceivedOpen, setNotReceivedOpen] = useState(false);
  const [complaintText, setComplaintText] = useState('');
  const [complaintFieldError, setComplaintFieldError] = useState('');
  const [complaintError, setComplaintError] = useState('');
  const [complaintId, setComplaintId] = useState(null);
  const [complaintBusy, setComplaintBusy] = useState(false);
  const complaintKey = useRef(null);
  const complaintInputRef = useRef(null);
  const receiveLock = useRef(false);
  const deliveredAt = Date.parse(order.deliveredAt);
  const canReportMissing = order.receiveMethod === 'DELIVERY' && order.status === 'DELIVERED'
    && ['SYSTEM', 'STAFF'].includes(order.deliveredBy) && deliveredAt <= Date.now() && Date.now() - deliveredAt <= 7 * 86400000;
  const canConfirmReceived = order.receiveMethod === 'DELIVERY' && order.status === 'HANDED_TO_CARRIER';
  const canReportFaulty = ['DELIVERED', 'PICKED_UP'].includes(order.status);

  useEffect(() => {
    setCancelDialogOpen(false);
    setCancelError('');
    keyRef.current = null;
    setReceiveDialogOpen(false);
    setReceiveError('');
    setClaimDialogOpen(false);
    setRatingLine(null);
    setNotReceivedOpen(false);
    setComplaintText('');
    setComplaintFieldError('');
    setComplaintError('');
    setComplaintId(null);
    complaintKey.current = null;
  }, [order.id]);

  async function reportMissing(event) {
    event.preventDefault();
    if (complaintBusy) return;
    if (!complaintText.trim()) {
      setComplaintFieldError(MSG01);
      complaintInputRef.current?.focus();
      return;
    }
    setComplaintBusy(true);
    setComplaintFieldError('');
    setComplaintError('');
    complaintKey.current ??= globalThis.crypto.randomUUID();
    try {
      const result = await complaintApi.submitOrder({ orderId: order.id, description: complaintText, idempotencyKey: complaintKey.current });
      if (result.pending) {
        setComplaintError('Yêu cầu đang chờ xác nhận. Thử lại với nội dung đã gửi.');
        return;
      }
      setComplaintId(result.data.complaint.id);
      setNotReceivedOpen(false);
    } catch (error) {
      setComplaintError(error?.code === 'COMPLAINT_ALREADY_OPEN' ? 'Đơn này đã có khiếu nại đang mở.'
        : error?.code === 'COMPLAINT_WINDOW_EXPIRED' ? 'Đã hết hạn 7 ngày kể từ lúc đơn chuyển sang đã giao.'
          : 'Chưa gửi được khiếu nại. Vui lòng thử lại.');
    } finally {
      setComplaintBusy(false);
    }
  }

  async function confirmCancel() {
    if (cancelBusy) return;
    setCancelBusy(true);
    setCancelError('');
    if (!keyRef.current) keyRef.current = cancelKey(order.id);
    try {
      const updated = await api.cancelOrder(order.id, { idempotencyKey: keyRef.current });
      keyRef.current = null;
      setCancelDialogOpen(false);
      onCancelled?.(updated);
    } catch (failure) {
      setCancelDialogOpen(false);
      if (failure?.code === 'ORDER_NOT_CANCELLABLE') {
        keyRef.current = null;
        setCancelError(productMessage('MSG156'));
        onRefresh?.();
      } else {
        setCancelError(productErrorText(failure));
      }
    } finally {
      setCancelBusy(false);
    }
  }

  async function handleConfirmReceived() {
    if (receiveLock.current || typeof api.confirmReceived !== 'function') return;
    receiveLock.current = true;
    setReceiveBusy(true);
    setReceiveError('');
    try {
      const updated = await api.confirmReceived(order.id);
      setReceiveDialogOpen(false);
      onConfirmed?.(updated);
    } catch (failure) {
      setReceiveError(productErrorText(failure));
      if (failure?.code === 'ORDER_STATE_CONFLICT') onRefresh?.();
    } finally {
      receiveLock.current = false;
      setReceiveBusy(false);
    }
  }

  return <aside className="pwc-shop-panel pwc-shop-orders-panel" aria-label={`Chi tiết đơn ${order.code}`}>
    <p><Link to="/contact" state={{ helpFrom: pathname + search }}>Hỗ trợ đơn mua</Link></p>
    <h2>Đơn {order.code} <OrderStatusBadge status={order.status} /></h2>
    {canConfirmReceived && order.autoDeliverAt && (
      <p className="pwc-shop-hint">Tự xác nhận đã nhận vào {formatOrderDate(order.autoDeliverAt)}.</p>
    )}
    <dl className="pwc-shop-facts">
      <dt>Ngày đặt</dt><dd>{formatOrderDate(order.createdAt)}</dd>
      {order.deliveredAt && <><dt>Ngày nhận</dt><dd>{formatOrderDate(order.deliveredAt)}</dd></>}
      <dt>Cách nhận</dt><dd>{PRODUCT_RECEIVE_LABELS[order.receiveMethod]}</dd>
      {order.deliveryAddress && <><dt>Địa chỉ</dt><dd>{order.deliveryAddress.location}</dd></>}
      <dt>Thanh toán</dt><dd>{PRODUCT_PAYMENT_LABELS[order.paymentMethod].title}<br />
        <PaymentStatus order={order} api={api} notice={notice} onRefresh={onRefresh} /></dd>
      {order.trackingCode && <><dt>Mã vận đơn</dt><dd>{order.trackingCode}</dd></>}
    </dl>
    <div style={{ borderTop: '1px solid var(--shop-border)', marginTop: '1rem', paddingTop: '.75rem' }}>
      {order.lines.map((line) => <div key={line.productId} className="pwc-order-line-item">
        <div className="pwc-shop-summary-row">
          <span>{line.productName} × {line.quantity}</span><strong>{formatVnd(line.lineTotal)}</strong>
        </div>
        {canReportFaulty && (line.rated || line.canRate) && (
          <div className="pwc-order-line-rating">
            {line.rated
              ? <span className="pwc-shop-status pwc-shop-status--done">Đã đánh giá</span>
              : <Button type="button" variant="secondary" className="pwc-rate-line-btn" onClick={() => setRatingLine(line)}>
                Đánh giá
              </Button>}
          </div>
        )}
      </div>)}
      <div className="pwc-shop-summary-row"><span>Tạm tính</span><span>{formatVnd(order.subtotal)}</span></div>
      {order.tierDiscount > 0 && <div className="pwc-shop-summary-row">
        <span>Giảm giá hạng {PRODUCT_TIER_LABELS[order.tierCode]}</span><span>− {formatVnd(order.tierDiscount)}</span></div>}
      {order.receiveMethod === 'DELIVERY' && <div className="pwc-shop-summary-row"><span>Phí giao hàng</span><span>{formatVnd(order.shippingFee)}</span></div>}
      <div className="pwc-shop-summary-row pwc-shop-summary-total"><span>Tổng</span><strong>{formatVnd(order.total)}</strong></div>
    </div>
    {order.status === 'CANCELLED' && order.paymentMethod === 'PREPAID' && order.paid && (
      <p className="pwc-shop-hint" style={{ marginTop: '.75rem' }}>
        Đơn đã thanh toán trước sẽ được Paw World hoàn đủ <strong>{formatVnd(order.total)}</strong> ngoài hệ thống.
      </p>
    )}
    {cancelError && !['HANDED_TO_CARRIER', 'READY'].includes(order.status) && (
      <p className="pwc-shop-alert pwc-shop-alert--error" role="alert" style={{ marginTop: '.75rem' }}>{cancelError}</p>
    )}
    {order.status === 'PLACED' && <div style={{ marginTop: '1rem' }}>
      <Button type="button" variant="danger" disabled={cancelBusy} onClick={() => { setCancelError(''); setCancelDialogOpen(true); }}>
        Huỷ đơn
      </Button>
    </div>}
    {canConfirmReceived && <div className="pwc-shop-actions">
      <button type="button" className="pwc-shop-primary-button" disabled={receiveBusy}
        onClick={() => { setReceiveError(''); setReceiveDialogOpen(true); }}>Đã nhận hàng</button>
    </div>}
    {canReportFaulty && <div className="pwc-shop-actions" style={{ marginTop: '1rem' }}>
      <Button type="button" variant="secondary" onClick={() => setClaimDialogOpen(true)}>
        Báo sản phẩm lỗi
      </Button>
    </div>}
    {canReportMissing && !complaintId && <Button type="button" variant="secondary"
      onClick={() => { setComplaintFieldError(''); setComplaintError(''); setNotReceivedOpen(true); }}>Chưa nhận được hàng</Button>}
    {complaintId && <p role="status"><Link to={'/account/complaints/' + complaintId} state={{ mobileBack: pathname + search }}>Theo dõi khiếu nại đã gửi</Link></p>}
    {notReceivedOpen && <Dialog open onClose={() => !complaintBusy && setNotReceivedOpen(false)} title="Chưa nhận được hàng" dismissible={!complaintBusy}>
      <form className="pwc-faulty-form" onSubmit={reportMissing} noValidate aria-busy={complaintBusy || undefined}>
        <p className="pwc-shop-hint">Đơn <strong>{order.code}</strong>{order.trackingCode ? ' · Mã vận đơn ' + order.trackingCode : ''}</p>
        <div className="pwc-faulty-field">
          <label className="pwc-faulty-label" htmlFor="order-not-received-description">
            Mô tả <span className="pwc-faulty-required" aria-hidden="true">*</span><span className="pwc-visually-hidden">(bắt buộc)</span>
          </label>
          <textarea
            ref={complaintInputRef}
            id="order-not-received-description"
            className="pwc-shop-field pwc-faulty-textarea"
            rows={3}
            value={complaintText}
            maxLength={1000}
            required
            disabled={complaintBusy || Boolean(complaintKey.current)}
            aria-invalid={Boolean(complaintFieldError)}
            aria-describedby={complaintFieldError ? 'order-not-received-error' : undefined}
            onChange={event => {
              setComplaintText(event.target.value);
              if (complaintFieldError) setComplaintFieldError('');
            }}
          />
          {complaintFieldError && <p id="order-not-received-error" className="pwc-faulty-error" role="alert">{complaintFieldError}</p>}
        </div>
        {complaintError && <p className="pwc-shop-alert pwc-shop-alert--error" role="alert">{complaintError}</p>}
        <div className="pwc-dialog-footer">
          <Button type="submit" loading={complaintBusy}>Gửi khiếu nại</Button>
        </div>
      </form>
    </Dialog>}
    {['HANDED_TO_CARRIER', 'READY'].includes(order.status) && (
      <p className="pwc-shop-hint" role="status" style={{ marginTop: '1rem' }}>{productMessage('MSG156')}</p>
    )}
    <RateProductDialog
      open={Boolean(ratingLine)}
      order={order}
      line={ratingLine}
      api={api}
      onClose={() => setRatingLine(null)}
      onRated={(ratedLine) => {
        setRatingLine(null);
        onProductRated?.(ratedLine);
      }}
      onUnavailable={(message) => {
        setRatingLine(null);
        onProductRateUnavailable?.(message);
      }}
    />
    <ReportFaultyProductDialog
      open={claimDialogOpen}
      order={order}
      claimApi={claimApi}
      imageApi={imageApi}
      onClose={() => setClaimDialogOpen(false)}
      onSubmitted={claim => {
        setClaimDialogOpen(false);
        onClaimSubmitted?.(claim);
      }}
    />
    <Dialog open={cancelDialogOpen} onClose={() => !cancelBusy && setCancelDialogOpen(false)} title="Xác nhận huỷ đơn hàng"
      footer={<>
        <Button type="button" variant="secondary" disabled={cancelBusy} onClick={() => setCancelDialogOpen(false)}>Quay lại</Button>
        <Button type="button" variant="danger" loading={cancelBusy} onClick={confirmCancel}>Xác nhận huỷ</Button>
      </>}>
      <p>{productMessage('MSG154', { code: order.code })}</p>
    </Dialog>
    {receiveDialogOpen && <Dialog
      open
      onClose={() => { if (!receiveBusy) setReceiveDialogOpen(false); }}
      title={`Xác nhận đã nhận đơn ${order.code}`}
      description={productMessage('MSG166', { code: order.code })}
      dismissible={!receiveBusy}
      footer={<>
        <Button type="button" variant="secondary" disabled={receiveBusy} onClick={() => setReceiveDialogOpen(false)}>Huỷ</Button>
        <Button type="button" disabled={receiveBusy} onClick={handleConfirmReceived}>
          {receiveBusy ? 'Đang xác nhận…' : 'Xác nhận đã nhận hàng'}
        </Button>
      </>}
    >
      {receiveError && <p className="pwc-shop-alert pwc-shop-alert--error" role="alert">{receiveError}</p>}
    </Dialog>}
  </aside>;
}

export function MyProductOrdersPage() {
  const { api } = useProductCart();
  const { getCsrfToken } = useSession();
  const claimApi = useMemo(() => createFaultyProductClaimApi({ getCsrfToken }), [getCsrfToken]);
  const complaintApi = useMemo(() => createComplaintApi({ getCsrfToken }), [getCsrfToken]);
  const imageApi = useMemo(() => createPrivateImageApi({ getCsrfToken }), [getCsrfToken]);
  const compact = usePhoneApp();
  const location = useLocation();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const requested = /^[a-f0-9]{24}$/i.test(params.get('order') ?? '') ? params.get('order') : null;
  const [toastMessage, setToastMessage] = useState('');
  const [linkErrorNotice, setLinkErrorNotice] = useState(null);
  const shownPaidReturn = useRef(null);
  const dismissToast = useCallback(() => setToastMessage(''), []);
  // payOS sends the customer back with cancel=true when the payment was cancelled on its page (MSG32). The return
  // itself proves nothing: only the payOS result the shop receives marks an order paid. MSG33 comes from the checkout.
  const noticeFor = (order) => (order.id === requested && params.get('cancel') === 'true' ? productMessage('MSG32')
    : (linkErrorNotice?.code === order.code ? linkErrorNotice.message : '')
      || (order.code === location.state?.placed && location.state?.paymentLinkError) || '');
  const page = Math.max(1, Number.parseInt(params.get('page'), 10) || 1);
  const search = params.get('search') ?? '';
  const date = params.get('date') ?? '';
  const orderStatus = params.get('orderStatus') ?? '';
  const filtered = Boolean(search || date || orderStatus);
  const listParams = new globalThis.URLSearchParams();
  if (search) listParams.set('search', search);
  if (date) listParams.set('date', date);
  if (orderStatus) listParams.set('orderStatus', orderStatus);
  const filterKey = listParams.toString();
  if (page > 1) listParams.set('page', page);
  const listUrl = '/customer/product-orders' + (listParams.size ? '?' + listParams : '');
  const load = useCallback(({ signal }) => api.listOrders({ signal, page, search, date, status: orderStatus }),
    [api, page, search, date, orderStatus]);
  const resource = useApiResource(load);
  const [selectedId, setSelectedId] = useState(requested);
  useEffect(() => { setSelectedId(requested); }, [requested]);
  const loadRequested = useCallback(({ signal }) => requested ? api.getOrder(requested, { signal }) : Promise.resolve({ data: null }), [api, requested]);
  const requestedOrder = useApiResource(loadRequested);
  const orders = resource.data ?? [];
  const selected = orders.find((order) => order.id === selectedId) ?? (requestedOrder.data?.id === requested ? requestedOrder.data : null) ?? (!requested ? orders[0] : null);

  // Show MSG59 once as an auto-hiding toast after checkout, then clear location.state so reload/back never repeats it.
  useEffect(() => {
    const placedCode = location.state?.placed;
    if (!placedCode) return;
    setToastMessage(productMessage('MSG59', { code: placedCode }));
    if (location.state?.paymentLinkError) {
      setLinkErrorNotice({ code: placedCode, message: location.state.paymentLinkError });
    }
    navigate(location.pathname + location.search, { replace: true, state: null });
  }, [location.pathname, location.search, location.state, navigate]);

  // Back from payOS after paying (UC-62 step 8): MSG59 once the order itself says it is paid, then strip status from URL.
  const paidReturn = selected?.id === requested && selected.paid && selected.paymentMethod === 'PREPAID' && params.get('status') === 'PAID';
  useEffect(() => {
    if (!paidReturn || shownPaidReturn.current === selected.id) return;
    shownPaidReturn.current = selected.id;
    setToastMessage(productMessage('MSG59', { code: selected.code }));
    const next = new globalThis.URLSearchParams(params);
    next.delete('status');
    setParams(next, { replace: true });
  }, [paidReturn, selected?.id, selected?.code, params, setParams]);

  const refreshOrders = useCallback(() => {
    resource.retry();
    if (requested) requestedOrder.retry();
  }, [resource, requestedOrder, requested]);

  const handleOrderCancelled = useCallback((updated) => {
    setToastMessage(productMessage('MSG155', { code: updated.code }));
    refreshOrders();
  }, [refreshOrders]);

  const handleOrderConfirmed = useCallback((updated) => {
    setToastMessage(productMessage('MSG167', { code: updated.code }));
    refreshOrders();
  }, [refreshOrders]);

  const handleClaimSubmitted = useCallback(() => {
    setToastMessage(productMessage('MSG62'));
    refreshOrders();
  }, [refreshOrders]);

  const handleProductRated = useCallback((line) => {
    setToastMessage(productMessage('MSG184', { product: line.productName }));
    refreshOrders();
  }, [refreshOrders]);

  const handleProductRateUnavailable = useCallback((message) => {
    setToastMessage(message || productMessage('MSG185'));
    refreshOrders();
  }, [refreshOrders]);

  if (requested && (requestedOrder.status === 'forbidden' || [403, 404].includes(requestedOrder.httpStatus))) {
    return <section className="pwc-shop" role="alert" data-message-code="MSG15">
      <Notice state="forbidden" title={MSG15}>
        <Link className="pwc-button pwc-button--secondary" to="/customer/product-orders">Về đơn mua hàng</Link>
      </Notice>
    </section>;
  }

  if (compact && requested) return <section className="pwc-shop" aria-labelledby="orders-title">
    <h1 id="orders-title" data-duplicate-title>Chi tiết đơn mua</h1>
    <Link data-page-back to={listUrl}>Về đơn mua hàng</Link>
    <Toast message={toastMessage} onClose={dismissToast} />
    {selected?.id === requested ? <OrderDetail key={selected.id} order={selected} api={api} claimApi={claimApi} complaintApi={complaintApi} imageApi={imageApi} notice={noticeFor(selected)}
      onCancelled={handleOrderCancelled} onConfirmed={handleOrderConfirmed} onClaimSubmitted={handleClaimSubmitted}
      onProductRated={handleProductRated} onProductRateUnavailable={handleProductRateUnavailable} onRefresh={refreshOrders} /> : requestedOrder.status === 'loading'
      ? <Notice state="loading" title="Đang tải chi tiết đơn…" />
      : <Notice state="error" title="Chưa mở được chi tiết đơn" action={<Button onClick={requestedOrder.retry}>Thử lại</Button>} />}
  </section>;

  return <section className="pwc-shop" aria-labelledby="orders-title">
    <h1 id="orders-title" data-duplicate-title>Đơn mua sản phẩm</h1>
    <p className="pwc-shop-lead">Các đơn mua sản phẩm của bạn. Chọn một đơn để xem chi tiết.</p>
    <form className="pwc-shop-order-filters" role="search" key={filterKey} onSubmit={event => {
      event.preventDefault();
      const next = new globalThis.URLSearchParams();
      for (const [key, value] of new globalThis.FormData(event.currentTarget)) {
        if (value.trim()) next.set(key, value.trim());
      }
      setSelectedId(null);
      setParams(next);
    }}>
      <label>Tìm đơn hàng
        <input className="pwc-shop-search" type="search" name="search" defaultValue={search}
          maxLength={100} placeholder="Mã đơn hàng hoặc tên sản phẩm" />
      </label>
      <label>Ngày đặt<input type="date" name="date" defaultValue={date} /></label>
      <label>Trạng thái
        <select name="orderStatus" defaultValue={orderStatus}>
          <option value="">Tất cả trạng thái</option>
          {Object.entries(PRODUCT_ORDER_STATUS_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
      <Button type="submit">Tìm kiếm</Button>
      <Button type="reset" variant="secondary" onClick={() => { setSelectedId(null); setParams({}); }}>Xóa bộ lọc</Button>
    </form>
    <Toast message={toastMessage} onClose={dismissToast} />
    {resource.status === 'loading' && <Notice state="loading" title="Đang tải đơn hàng…" />}
    {resource.status === 'error' && <Notice state="error" title="Chưa tải được đơn hàng"
      action={<Button variant="secondary" onClick={resource.retry}>Thử lại</Button>} />}
    {resource.status === 'empty' && !requested && filtered && <Notice state="empty" title="Không tìm thấy đơn hàng phù hợp" />}
    {resource.status === 'empty' && !requested && !filtered && <Notice state="empty" title={productMessage('MSG102')}
      action={<Link className="pwc-compact-cta" to="/products">Khám phá cửa hàng</Link>}>
      Bạn có thể theo dõi đơn sản phẩm tại đây sau khi đặt hàng.
    </Notice>}
    {compact && resource.status === 'success' && <ul className="pwc-mobile-rows">
      {orders.map(order => <li key={order.id}>
        <strong>{order.code}</strong> <OrderStatusBadge status={order.status} />
        <p>{formatOrderDate(order.createdAt)} · {PRODUCT_RECEIVE_LABELS[order.receiveMethod]}</p>
        <p>{formatVnd(order.total)}</p>
        <Link to={{ pathname: '/customer/product-orders', search: new globalThis.URLSearchParams({ order: order.id, ...Object.fromEntries(listParams) }).toString() }}
          state={{ mobileBack: listUrl }}>Xem đơn {order.code}</Link>
      </li>)}
    </ul>}
    {!compact && (resource.status === 'success' || (requestedOrder.status === 'success' && selected)) && <div className="pwc-shop-split pwc-shop-split--orders">
      <div className="pwc-shop-panel pwc-shop-orders-panel pwc-shop-table-wrap">
        <table className="pwc-shop-table pwc-shop-table--orders">
          <thead><tr><th>Mã đơn</th><th>Ngày đặt</th><th>Cách nhận</th><th>Tổng tiền</th><th>Trạng thái</th><th><span className="pwc-visually-hidden">Xem</span></th></tr></thead>
          <tbody>{orders.map((order) => <tr key={order.id} className={order.id === selected?.id ? 'is-selected' : undefined}>
            <td><strong>{order.code}</strong></td><td>{formatOrderDate(order.createdAt)}</td>
            <td>{PRODUCT_RECEIVE_LABELS[order.receiveMethod]}</td><td><strong>{formatVnd(order.total)}</strong></td>
            <td><OrderStatusBadge status={order.status} /></td>
            <td><button type="button" className="pwc-shop-link-button" aria-label={`Xem đơn ${order.code}`}
              aria-pressed={order.id === selected?.id} onClick={() => setSelectedId(order.id)}>Xem</button></td>
          </tr>)}</tbody>
        </table>
      </div>
      {selected && <OrderDetail key={selected.id} order={selected} api={api} claimApi={claimApi} complaintApi={complaintApi} imageApi={imageApi} notice={noticeFor(selected)}
        onCancelled={handleOrderCancelled} onConfirmed={handleOrderConfirmed} onClaimSubmitted={handleClaimSubmitted}
        onProductRated={handleProductRated} onProductRateUnavailable={handleProductRateUnavailable} onRefresh={refreshOrders} />}
    </div>}
    {requested && requestedOrder.status === 'error' && <Notice state="error" title="Chưa mở được đơn hàng từ thông báo" action={<Button onClick={requestedOrder.retry}>Thử lại</Button>} />}
    {resource.meta?.page && (page > 1 || orders.length > 0) && <Pagination {...resource.meta.page} itemLabel="đơn hàng" onPageChange={next => {
      if (next > 1) listParams.set('page', next);
      else listParams.delete('page');
      setParams(listParams);
      setSelectedId(null);
    }} />}
  </section>;
}
