import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { PolicyContextLinks } from '../public/policies/PolicyLinks.jsx';
import { Link, useNavigate } from 'react-router-dom';
import { useApiResource } from '../../hooks/useApiResource.js';
import { useProductCart } from '../../hooks/useProductCart.js';
import { Notice, Button } from '../../components/ui/index.js';
import { PRODUCT_RECEIVE_LABELS, PRODUCT_PAYMENT_LABELS, PRODUCT_TIER_LABELS } from '../../constants/product-labels.js';
import { formatVnd, isUncertainOutcome, productErrorText, productMessage } from '../../utils/product-format.js';
import '../../components/product/product-shop.css';
import './product-checkout.css';

// The ways to pay each way to receive offers (R3 23.1.2), payOS in advance first. A customer over the refusal limit sees only payOS.
const PAYMENT_BY_RECEIVE = { DELIVERY: ['PREPAID', 'COD'], PICKUP: ['PREPAID', 'PAY_AT_SHOP'] };
const PAYOS_CHECKOUT = /^https:\/\/pay\.payos\.vn\/web\//u;
const receiveHints = { DELIVERY: 'Giao đến địa chỉ trong khu vực phục vụ', PICKUP: 'Đến cửa hàng lấy hàng khi đơn sẵn sàng' };
const addressIdOf = (address) => String(address.id ?? address._id);

export function ProductCheckoutPage() {
  const { api, cart, status, refresh } = useProductCart();
  const navigate = useNavigate();
  const [receiveMethod, setReceiveMethod] = useState('DELIVERY');
  const [chosenPayment, setChosenPayment] = useState('');
  const [addressId, setAddressId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [addressCheckAttempted, setAddressCheckAttempted] = useState(false);
  const [rejectedAddressId, setRejectedAddressId] = useState(null);
  const [prepaidOnlyResponse, setPrepaidOnlyResponse] = useState(false);
  const command = useRef(null), locked = useRef(false);
  const loadAddresses = useCallback(async ({ signal }) => {
    const result = await api.addresses({ signal });
    if (!signal.aborted && !result.pending) setRejectedAddressId(null);
    return result;
  }, [api]);
  const addresses = useApiResource(loadAddresses);
  useEffect(() => { refresh().catch(() => {}); }, [refresh]);

  const delivery = receiveMethod === 'DELIVERY';
  const prepaidOnly = prepaidOnlyResponse || cart?.prepaidOnly === true;
  const paymentOptions = prepaidOnly ? ['PREPAID'] : PAYMENT_BY_RECEIVE[receiveMethod];
  // Cash is the default for a customer who may use it; the customer who may not has only payOS.
  const paymentMethod = paymentOptions.includes(chosenPayment) ? chosenPayment : paymentOptions.at(-1);
  const addressOptions = addresses.data ?? [];
  const chosenAddress = addressOptions.find(address => addressIdOf(address) === addressId)
    ?? (addressOptions.length === 1 ? addressOptions[0] : undefined);
  const chosenAddressId = chosenAddress ? addressIdOf(chosenAddress) : '';
  const addressesReady = addresses.status === 'success' || addresses.status === 'empty';
  const checkingAddresses = addresses.status === 'loading' || addresses.status === 'pending';
  const addressLoadFailed = addresses.status === 'error' || addresses.status === 'forbidden';
  // A rejection applies to this selection until the next successful coverage read.
  const rejectedSelection = rejectedAddressId !== null && (!chosenAddressId || chosenAddressId === rejectedAddressId);
  const addressUnavailable = chosenAddress?.areaOpen === false || rejectedSelection;
  const missingAddress = addressesReady && !chosenAddress && addressCheckAttempted;
  const fieldError = addressUnavailable ? productMessage('MSG18') : missingAddress ? productMessage('MSG101') : null;
  const shippingFee = delivery && addressesReady && chosenAddress?.areaOpen && !addressUnavailable
    ? cart?.deliveryFee : undefined;
  const deliveryBlocked = delivery && (!addressesReady || addressUnavailable || (Boolean(chosenAddress) && shippingFee === undefined));

  async function submit() {
    if (locked.current) return;
    if (!cart || cart.lineCount === 0) { setError(productMessage('MSG100')); return; }
    if (deliveryBlocked) return;
    if (delivery && !chosenAddressId) { setAddressCheckAttempted(true); setError(''); return; }
    const body = { receiveMethod, paymentMethod, ...(delivery ? { addressId: chosenAddressId } : {}) };
    // The same key is reused for an unchanged order so an uncertain retry can never create a second order.
    const fingerprint = JSON.stringify(body);
    if (command.current?.fingerprint !== fingerprint) command.current = { fingerprint, key: `product-order:${globalThis.crypto.randomUUID()}` };
    locked.current = true; setBusy(true); setError(''); setAddressCheckAttempted(false);
    try {
      const order = await api.placeOrder(body, command.current.key);
      command.current = null;
      await refresh().catch(() => {});
      window.dispatchEvent(new window.Event('pwc:notifications-changed'));
      if (paymentMethod !== 'PREPAID') { navigate('/customer/product-orders', { state: { placed: order.code } }); return; }
      // Payment in advance: the order is placed and holds its quantities; the customer now pays on the payOS page.
      try {
        const { checkoutUrl } = await api.createPaymentLink(order.id);
        if (!PAYOS_CHECKOUT.test(checkoutUrl)) throw new Error('unexpected payment page');
        window.location.assign(checkoutUrl);
      } catch (failure) {
        // MSG33: the order stays placed and can be paid from My Orders within the payment deadline.
        navigate(`/customer/product-orders?order=${encodeURIComponent(order.id)}`, { state: { placed: order.code, paymentLinkError: productErrorText(failure) } });
      }
    } catch (failure) {
      if (failure.code === 'PRODUCT_ORDER_PREPAY_REQUIRED') {
        setPrepaidOnlyResponse(true);
        await refresh().then(() => setPrepaidOnlyResponse(false)).catch(() => {});
      } else if (isUncertainOutcome(failure)) {
        setError('Chưa nhận được xác nhận đơn hàng. Hãy kiểm tra mục Đơn hàng của tôi trước khi đặt lại.');
      } else if (failure.code === 'ADDRESS_OUT_OF_SERVICE_AREA' || failure.code === 'ADDRESS_REQUIRED') {
        setAddressCheckAttempted(true);
        setRejectedAddressId(failure.code === 'ADDRESS_OUT_OF_SERVICE_AREA' ? chosenAddressId : null);
        addresses.retry();
      } else {
        let available;
        try { const latest = await refresh(); available = latest.lines.find((line) => line.available < line.quantity)?.available; } catch { /* keep going */ }
        setError(productErrorText(failure, { available }));
      }
    } finally { locked.current = false; setBusy(false); }
  }

  const back = <Link className="pwc-shop-back" data-page-back to="/customer/cart"><ArrowLeft aria-hidden="true" size={18} />Quay lại giỏ hàng</Link>;
  if (!cart && status === 'error') return <section className="pwc-shop product-checkout-page">{back}<Notice state="error" title="Chưa tải được giỏ hàng"
    action={<Button variant="secondary" onClick={() => refresh().catch(() => {})}>Thử lại</Button>} /></section>;
  if (!cart) return <section className="pwc-shop product-checkout-page">{back}<Notice state="loading" title="Đang tải đơn hàng…" /></section>;
  if (cart.lineCount === 0) return <section className="pwc-shop product-checkout-page">{back}<h1>Thanh toán đơn hàng</h1>
    <Notice state="empty" title={productMessage('MSG100')} action={<Link className="pwc-shop-outline-button" to="/products">Xem sản phẩm</Link>} /></section>;

  return <section className="pwc-shop product-checkout-page" aria-labelledby="checkout-title">
    {back}
    <h1 id="checkout-title">Thanh toán đơn hàng</h1>
    <PolicyContextLinks context="productOrder" />
    <div className="pwc-shop-split">
      <div style={{ display: 'grid', gap: '1.5rem' }}>
        <div className="pwc-shop-panel">
          <h2>Cách nhận hàng</h2>
          <div className="pwc-shop-option-grid" role="radiogroup" aria-label="Cách nhận hàng">
            {Object.keys(PRODUCT_RECEIVE_LABELS).map((method) => <label key={method} className="pwc-shop-option">
              <input type="radio" name="receiveMethod" value={method} checked={receiveMethod === method}
                onChange={() => { setReceiveMethod(method); setChosenPayment(''); setError(''); setAddressCheckAttempted(false); }} />{' '}
              <strong style={{ display: 'inline' }}>{PRODUCT_RECEIVE_LABELS[method]}</strong><br /><small>{receiveHints[method]}</small>
            </label>)}
          </div>
          {!delivery && <Link className="pwc-shop-outline-button" to="/contact#storefront-directory">Xem địa chỉ cửa hàng</Link>}
          {delivery && <>
            <label className="pwc-shop-label" htmlFor="delivery-address">Địa chỉ nhận hàng</label>
            <select id="delivery-address" className="pwc-shop-field" value={chosenAddressId} disabled={!addressesReady || busy}
              aria-invalid={Boolean(fieldError)} aria-describedby={fieldError ? 'delivery-address-error' : undefined}
              onChange={(event) => { setAddressId(event.target.value); setError(''); setAddressCheckAttempted(false); setRejectedAddressId(null); }}>
              <option value="">Chọn địa chỉ</option>
              {addressOptions.map((address) => <option key={addressIdOf(address)} value={addressIdOf(address)} disabled={!address.areaOpen}>
                {address.label}{address.areaOpen ? '' : ' — Ngoài khu vực phục vụ'}
              </option>)}
            </select>
            {fieldError && <p id="delivery-address-error" className="product-checkout-page__field-error" role="alert">{fieldError}</p>}
            {checkingAddresses && <p role="status">Đang kiểm tra địa chỉ…</p>}
            {(addressLoadFailed || addressUnavailable) && <p>
              {addressLoadFailed && <span role="alert">Chưa tải được địa chỉ. </span>}
              <button type="button" className="pwc-shop-link-button" disabled={checkingAddresses || busy} onClick={addresses.retry}>Tải lại địa chỉ</button>
            </p>}
            {addresses.status === 'empty' && <p>Bạn chưa có địa chỉ. <Link to="/account/addresses">Thêm địa chỉ</Link></p>}
          </>}
        </div>
        <div className="pwc-shop-panel">
          <h2>Cách thanh toán</h2>
          <div className="pwc-shop-option-grid" role="radiogroup" aria-label="Cách thanh toán">
            {paymentOptions.map((method) => <label key={method} className={`pwc-shop-option${method === paymentMethod ? ' is-selected' : ''}`}>
              <input type="radio" name="paymentMethod" value={method} checked={method === paymentMethod}
                onChange={() => { setChosenPayment(method); setError(''); }} />{' '}
              <strong style={{ display: 'inline' }}>{PRODUCT_PAYMENT_LABELS[method].title}</strong><br /><small>{PRODUCT_PAYMENT_LABELS[method].hint}</small>
            </label>)}
          </div>
          {prepaidOnly && <p role="status">{productMessage('MSG60')}</p>}
        </div>
      </div>
      <aside className="pwc-shop-panel" aria-label="Đơn hàng của bạn">
        <h2>Đơn hàng của bạn</h2>
        {cart.lines.map((line) => <div key={line.productId} className="pwc-shop-summary-row">
          <span>{line.name} × {line.quantity}</span><strong>{formatVnd(line.lineTotal)}</strong></div>)}
        <div className="pwc-shop-summary-row" style={{ borderTop: '1px solid var(--shop-border)', marginTop: '.5rem' }}><span>Tạm tính</span><span>{formatVnd(cart.subtotal)}</span></div>
        <div className="pwc-shop-summary-row">
          <span>Giảm giá hạng{PRODUCT_TIER_LABELS[cart.tierCode] ? ` ${PRODUCT_TIER_LABELS[cart.tierCode]}` : ''}</span>
          <span>{cart.tierDiscount > 0 ? `− ${formatVnd(cart.tierDiscount)}` : formatVnd(0)}</span>
        </div>
        {shippingFee !== undefined && <div className="pwc-shop-summary-row"><span>Phí giao hàng</span><span>{formatVnd(shippingFee)}</span></div>}
        <div className="pwc-shop-summary-row pwc-shop-summary-total"><span>Tổng</span><strong>{formatVnd(cart.total + (shippingFee ?? 0))}</strong></div>
        {error && <p className="pwc-shop-alert pwc-shop-alert--error" role="alert">{error}</p>}
        <button type="button" className="pwc-shop-primary-button" disabled={busy || cart.hasUnavailable || deliveryBlocked} onClick={submit}>{busy ? 'Đang đặt hàng…' : 'Đặt hàng'}</button>
        <p className="pwc-shop-lead" style={{ marginTop: '.75rem' }}>Khi bạn đặt hàng, số lượng được giữ cho bạn.</p>
      </aside>
    </div>
  </section>;
}
