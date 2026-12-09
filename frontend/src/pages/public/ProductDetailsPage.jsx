import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { CheckCircle, PackageCheck, Truck, Wallet } from 'lucide-react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useApiResource } from '../../hooks/useApiResource.js';
import { useProductCart } from '../../hooks/useProductCart.js';
import { useSession } from '../../contexts/SessionContext.jsx';
import { Notice, Button, Pagination, Toast } from '../../components/ui/index.js';
import { CatalogBackLink } from '../../components/ui/ServiceBackLink.jsx';
import { ProductGallery } from '../../components/product/ProductGallery.jsx';
import { ProductRatingSummary, StarRatingDisplay } from '../../components/product/ProductRatingStars.jsx';
import { QuantityStepper } from '../../components/product/QuantityStepper.jsx';
import { PRODUCT_CATEGORY_LABELS, PRODUCT_PET_LABELS, PRODUCT_TIER_LABELS } from '../../constants/product-labels.js';
import { formatOrderDate, formatVnd, isUncertainOutcome, productErrorText, productMessage, productStockStatus } from '../../utils/product-format.js';
import { hasRole } from '../../utils/role-access.js';
import '../../styles/public-catalog-system.css';
import '../../components/product/product-shop.css';
import './product-detail.css';

export function ProductDetailsPage() {
  const { productId } = useParams();
  const [searchParams] = useSearchParams();
  const requestedQtyParam = searchParams.get('qty');
  const { api, cart, addLine, enabled } = useProductCart();
  const session = useSession();
  const navigate = useNavigate();
  const load = useCallback(({ signal }) => api.getProduct(productId, { signal }), [api, productId]);
  const resource = useApiResource(load);
  const customerId = session.status === 'authenticated' && hasRole(session.user, 'CUSTOMER') ? session.user.id : null;
  const loadPrice = useCallback(async ({ signal }) => {
    if (!customerId) return { data: null };
    const { data } = await api.getProductCustomerPrice(productId, { signal });
    return { data: { ...data, productId, customerId } };
  }, [api, productId, customerId]);
  const priceResource = useApiResource(loadPrice);
  const [fresh, setFresh] = useState(null);
  const [quantity, setQuantity] = useState(1);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState(null);
  const addLock = useRef(false);
  const [uncertain, setUncertain] = useState(false);
  const dismissFeedback = useCallback(() => setFeedback(null), []);
  const [ratingsPage, setRatingsPage] = useState(1);
  const ratingsSection = useRef(null);
  const ratingsHeading = useRef(null);
  const pendingRatingsScroll = useRef(null);
  useEffect(() => {
    const parsedQty = Number(requestedQtyParam);
    const nextQty = Number.isInteger(parsedQty) && parsedQty > 0 ? parsedQty : 1;
    setFresh(null);
    setQuantity(nextQty);
    setFeedback(null);
    setRatingsPage(1);
    setUncertain(false);
  }, [productId, requestedQtyParam]);
  const loadRatings = useCallback(({ signal }) => {
    if (typeof api.listProductRatings !== 'function') {
      return Promise.resolve({ data: { summary: null, items: [] }, meta: {} });
    }
    return api.listProductRatings(productId, { page: ratingsPage, limit: 10 }, { signal });
  }, [api, productId, ratingsPage]);
  const ratingsResource = useApiResource(loadRatings);
  // The list temporarily disappears while loading. Keep its scroll anchor on
  // this product's rating section, including after a shorter page replaces it.
  useLayoutEffect(() => {
    const pending = pendingRatingsScroll.current;
    if (!pending || pending.productId !== productId) return;
    if (ratingsResource.status === 'loading') pending.started = true;
    else if (!pending.started && ratingsResource.meta?.page?.page !== pending.page) return;
    ratingsHeading.current?.scrollIntoView?.({ block: 'start', behavior: 'instant' });
    if (ratingsResource.status !== 'loading') pendingRatingsScroll.current = null;
  }, [productId, ratingsResource.status, ratingsResource.meta]);

  function changeRatingsPage(next) {
    if (next === ratingsPage) return;
    pendingRatingsScroll.current = {
      productId, page: next, started: false,
      height: ratingsSection.current?.getBoundingClientRect().height
    };
    ratingsHeading.current?.focus({ preventScroll: true });
    ratingsHeading.current?.scrollIntoView?.({ block: 'start', behavior: 'instant' });
    setRatingsPage(next);
  }
  const product = fresh ?? resource.data;
  const ratingSummary = ratingsResource.data?.summary ?? {
    average: product?.ratingAverage ?? null,
    count: product?.ratingCount ?? 0
  };
  const ratingDistribution = ratingsResource.data?.distribution ?? null;
  const ratingItems = ratingsResource.data?.items ?? [];
  const inCart = cart?.lines?.find((item) => item.productId === product?.id)?.quantity ?? 0;
  const remaining = product ? Math.max(0, product.available - inCart) : 0;
  const stepperMax = product ? (inCart > 0 ? Math.max(1, remaining) : product.available) : 1;
  useEffect(() => {
    if (!product || !product.inStock || stepperMax < 1) return;
    setQuantity((current) => (current > stepperMax ? stepperMax : current));
  }, [product, stepperMax]);
  const price = priceResource.data?.customerId === customerId && priceResource.data?.productId === productId
    && priceResource.data?.unitPrice === product?.sellingPrice ? priceResource.data : null;
  const hasDiscount = price?.unitDiscount > 0;

  // A warning about the old number no longer applies once the customer changes it.
  function changeQuantity(next) {
    setQuantity(next);
    setFeedback((current) => (current && !current.ok && !uncertain ? null : current));
  }

  async function add() {
    if (session.status !== 'authenticated') { navigate('/sign-in', { state: { from: `/products/${productId}${quantity > 1 ? `?qty=${quantity}` : ''}` } }); return; }
    if (!enabled || addLock.current || uncertain) return;
    if (quantity > remaining) {
      setFeedback({ ok: false, text: productMessage('MSG58', { n: product.available }) });
      return;
    }
    addLock.current = true;
    setBusy(true); setFeedback(null);
    try {
      await addLine(product.id, quantity);
      setFeedback({ ok: true, text: productMessage('MSG99') });
    } catch (error) {
      let available;
      if (['PRODUCT_QUANTITY_EXCEEDS_AVAILABLE', 'PRODUCT_OUT_OF_STOCK'].includes(error.code)) {
        // Re-read the product so the message and the stepper use the current sellable quantity.
        try { const latest = await api.getProduct(product.id); setFresh(latest.data); available = latest.data.available;
          priceResource.retry();
          setQuantity((value) => Math.max(1, Math.min(value, available))); } catch { /* keep the previous numbers */ }
      }
      const unknown = !error.status || isUncertainOutcome(error);
      setUncertain(unknown);
      setFeedback({ ok: false, text: productErrorText(error, { available: available ?? product.available }) });
    } finally { addLock.current = false; setBusy(false); }
  }

  const back = <CatalogBackLink fallback="/products" label="Tất cả sản phẩm" className="pwc-cat-back pwc-action-link" />;
  if (resource.status === 'loading') return <section className="pwc-cat-surface pwc-shop pwc-product-detail-page">{back}<Notice state="loading" title="Đang tải sản phẩm…" /></section>;
  if (!product) {
    const missing = resource.httpStatus === 404 || resource.status === 'empty';
    return <section className="pwc-cat-surface pwc-shop pwc-product-detail-page">{back}<Notice state={missing ? 'empty' : 'error'}
      title={missing ? 'Không tìm thấy sản phẩm' : 'Chưa tải được sản phẩm'}
      action={missing ? undefined : <Button variant="secondary" onClick={resource.retry}>Thử lại</Button>}>
      {missing ? 'Sản phẩm không tồn tại hoặc không còn được bán.' : 'Kiểm tra kết nối rồi thử lại.'}
    </Notice></section>;
  }
  const stockStatus = productStockStatus(product);

  return <section className="pwc-cat-surface pwc-shop pwc-product-detail-page" aria-labelledby="product-title">
    {back}
    <div className="pwc-shop-split pwc-shop-split--detail">
      <div className="pwc-shop-panel"><ProductGallery key={product.id} product={product} /></div>
      <div className="pwc-shop-panel">
        <p className="pwc-shop-eyebrow">{PRODUCT_CATEGORY_LABELS[product.category]} · {PRODUCT_PET_LABELS[product.petType]}</p>
        <h1 id="product-title">{product.name}</h1>
        <div className="pwc-product-detail-stats">
          <a href="#product-ratings-title" className="pwc-product-detail-rating-link pwc-action-link"><ProductRatingSummary average={ratingSummary.average} count={ratingSummary.count} showEmpty /></a>
          {Number.isSafeInteger(product.soldQuantity) && <span className="pwc-product-detail-sold">Đã bán: {product.soldQuantity.toLocaleString('vi-VN')}</span>}
        </div>
        <div className="pwc-product-detail-stock">
          <span className={`pwc-shop-badge is-${stockStatus.tone}`}>{stockStatus.label}</span>
          {stockStatus.detail && <span>{stockStatus.detail}</span>}
        </div>
        <div className="pwc-shop-detail-price">
          <span>{hasDiscount ? 'Giá của bạn' : 'Giá bán'}</span><br />
          <strong className="pwc-shop-price pwc-shop-price--large">{formatVnd(hasDiscount ? price.discountedUnitPrice : product.sellingPrice)}</strong>
          {hasDiscount && <> <del>{formatVnd(product.sellingPrice)}</del>{' '}
            <span className="pwc-shop-badge">Giảm {price.discountBps / 100}% hạng {PRODUCT_TIER_LABELS[price.tierCode]}</span></>}
        </div>
        <div className="pwc-product-detail-quantity">
          <span id="quantity-label">Số lượng</span>
          <QuantityStepper value={quantity} max={stepperMax} disabled={!product.inStock || busy} label="Số lượng"
            onChange={changeQuantity} onLimit={() => setFeedback({ ok: false, text: productMessage('MSG58', { n: product.available }) })} />
        </div>
        {inCart > 0 && <p className="pwc-shop-hint">Trong giỏ: {inCart} · Có thể thêm: {remaining}</p>}
        {!product.inStock && <p className="pwc-shop-alert pwc-shop-alert--error" role="status">{productMessage('MSG98')}</p>}
        {feedback && !feedback.ok && <p className="pwc-shop-alert pwc-shop-alert--error" role="alert">
          {feedback.text} {uncertain && <>· <Link className="pwc-action-link" to="/customer/cart">Kiểm tra giỏ hàng</Link> hoặc tải lại trước khi thử thêm.</>}</p>}
        <button type="button" className="pwc-shop-primary-button" disabled={!product.inStock || busy || uncertain || (session.status === 'authenticated' && !enabled) || ['loading', 'pending', 'error'].includes(session.status)} onClick={add}>
          {busy ? 'Đang thêm…' : 'Thêm vào giỏ hàng'}</button>
        <p className="pwc-shop-lead">Bạn chỉ đặt được số lượng còn lại trong kho.</p>
      </div>
    </div>
    <section className="pwc-shop-panel pwc-product-detail-section" aria-labelledby="product-purchase-policy">
      <h2 id="product-purchase-policy">Chính sách mua hàng</h2>
      <div className="pwc-product-detail-policy-grid">
        <p><Truck aria-hidden="true" /><span><strong>Giao và nhận hàng</strong>Giao đến vùng phục vụ hoặc nhận tại cửa hàng.</span></p>
        <p><Wallet aria-hidden="true" /><span><strong>Thanh toán</strong>Phương thức theo điều kiện mua hàng của bạn.</span></p>
        <p><PackageCheck aria-hidden="true" /><span><strong>Sản phẩm lỗi</strong>Đổi hoặc hoàn tiền theo kết quả kiểm tra và chính sách hiện hành.</span></p>
      </div>
      <Button as={Link} variant="secondary" className="pwc-product-detail-policy-link" to="/policies/purchase"
        state={{ purchasePolicyProductId: productId, scrollToTop: true }}>Xem chính sách mua hàng đầy đủ</Button>
    </section>
    <div className="pwc-shop-panel pwc-product-detail-section">
      <h2>Mô tả sản phẩm</h2>
      <p>{product.description || 'Chưa có mô tả cho sản phẩm này.'}</p>
      <dl className="pwc-shop-facts">
        <dt>Mã sản phẩm</dt><dd>{product.code}</dd>
        <dt>Danh mục</dt><dd>{PRODUCT_CATEGORY_LABELS[product.category]}</dd>
        <dt>Dành cho</dt><dd>{PRODUCT_PET_LABELS[product.petType]}</dd>
      </dl>
    </div>
    <section ref={ratingsSection} className="pwc-shop-panel pwc-product-detail-section" aria-labelledby="product-ratings-title"
      style={ratingsResource.status === 'loading' && pendingRatingsScroll.current && pendingRatingsScroll.current.productId === productId
        ? { minHeight: pendingRatingsScroll.current.height } : undefined}>
      <h2 ref={ratingsHeading} id="product-ratings-title" tabIndex={-1}>Đánh giá của khách hàng</h2>
      {ratingsResource.status === 'success' && ratingSummary.count > 0 && <>
        <div className="pwc-product-detail-rating-overview">
          <strong>{ratingSummary.average.toLocaleString('vi-VN', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}/5</strong>
          <span> · Tổng cộng {ratingSummary.count} lượt đánh giá</span>
        </div>
        {ratingDistribution && (
          <div className="pwc-rating-breakdown" aria-label="Phân bố đánh giá theo số sao">
            {[5, 4, 3, 2, 1].map((star) => {
              const count = Number(ratingDistribution[star] ?? ratingDistribution[String(star)] ?? 0);
              const pct = ratingSummary.count > 0 ? Math.round((count / ratingSummary.count) * 100) : 0;
              return (
                <div key={star} className="pwc-rating-bar-row">
                  <span className="pwc-rating-bar-label">{star} sao</span>
                  <div className="pwc-rating-bar-track" aria-hidden="true">
                    <div className="pwc-rating-bar-fill" style={{ width: `${pct}%` }} />
                  </div>
                  <span className="pwc-rating-bar-count">{count}</span>
                </div>
              );
            })}
          </div>
        )}
      </>}
      {ratingsResource.status === 'loading' && <Notice state="loading" title="Đang tải đánh giá…" />}
      {ratingsResource.status === 'error' && (
        <Notice state="error" title="Chưa tải được đánh giá" action={<Button variant="secondary" onClick={ratingsResource.retry}>Thử lại</Button>} />
      )}
      {ratingsResource.status !== 'loading' && ratingsResource.status !== 'error' && ratingItems.length === 0 && (
        <p className="pwc-shop-hint">Chưa có đánh giá</p>
      )}
      {ratingItems.length > 0 && <>
        <ul className="pwc-product-ratings-list">
          {ratingItems.map((item) => (
            <li key={item.id} className="pwc-product-rating-item">
              <div className="pwc-product-rating-head">
                <div className="pwc-product-rating-author">
                  <strong>{item.reviewerName}</strong>
                  <StarRatingDisplay rating={item.rating} />
                </div>
                <span className="pwc-product-rating-date">{formatOrderDate(item.submittedAt)}{item.simulatedDemo ? ' · Dữ liệu mô phỏng đồ án' : ''}</span>
              </div>
              {item.comment && <p className="pwc-product-rating-comment">{item.comment}</p>}
            </li>
          ))}
        </ul>
        {ratingsResource.meta?.page && ratingsResource.meta.page.total > ratingsResource.meta.page.limit && (
          <Pagination
            {...ratingsResource.meta.page}
            itemLabel="đánh giá"
            onPageChange={changeRatingsPage}
          />
        )}
      </>}
    </section>
    {enabled && feedback?.ok && <div className="pwc-product-detail-toast"><Toast onClose={dismissFeedback} message={
      <span className="pwc-product-detail-toast-content"><CheckCircle aria-hidden="true" size={22} />
        <span><strong>{feedback.text}</strong><small>{product.name}</small><Button as={Link} variant="secondary" className="pwc-product-detail-toast-cart" to="/customer/cart">Xem giỏ hàng</Button></span>
      </span>} /></div>}
  </section>;
}
