import { useCallback, useEffect, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useApiResource } from '../../hooks/useApiResource.js';
import { useProductCart } from '../../hooks/useProductCart.js';
import { useSession } from '../../contexts/SessionContext.jsx';
import { Notice, Button, Pagination } from '../../components/ui/index.js';
import { ProductGallery } from '../../components/product/ProductGallery.jsx';
import { ProductRatingSummary, StarRatingDisplay } from '../../components/product/ProductRatingStars.jsx';
import { QuantityStepper } from '../../components/product/QuantityStepper.jsx';
import { PRODUCT_CATEGORY_LABELS, PRODUCT_PET_LABELS, PRODUCT_TIER_LABELS } from '../../constants/product-labels.js';
import { formatOrderDate, formatVnd, productErrorText, productMessage } from '../../utils/product-format.js';
import { hasRole } from '../../utils/role-access.js';
import '../../components/product/product-shop.css';

export function ProductDetailsPage() {
  const { productId } = useParams();
  const { api, cart, addLine } = useProductCart();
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
  const [ratingsPage, setRatingsPage] = useState(1);
  useEffect(() => { setFresh(null); setQuantity(1); setFeedback(null); setRatingsPage(1); }, [productId]);
  const loadRatings = useCallback(({ signal }) => {
    if (typeof api.listProductRatings !== 'function') {
      return Promise.resolve({ data: { summary: null, items: [] }, meta: {} });
    }
    return api.listProductRatings(productId, { page: ratingsPage, limit: 10 }, { signal });
  }, [api, productId, ratingsPage]);
  const ratingsResource = useApiResource(loadRatings);
  const product = fresh ?? resource.data;
  const ratingSummary = ratingsResource.data?.summary ?? {
    average: product?.ratingAverage ?? null,
    count: product?.ratingCount ?? 0
  };
  const ratingItems = ratingsResource.data?.items ?? [];
  const inCart = cart?.lines?.find((item) => item.productId === product?.id)?.quantity ?? 0;
  const remaining = product ? Math.max(0, product.available - inCart) : 0;
  const stepperMax = product ? (inCart > 0 ? Math.max(1, remaining) : product.available) : 1;
  const price = priceResource.data?.customerId === customerId && priceResource.data?.productId === productId
    && priceResource.data?.unitPrice === product?.sellingPrice ? priceResource.data : null;
  const hasDiscount = price?.unitDiscount > 0;

  // A warning about the old number no longer applies once the customer changes it.
  function changeQuantity(next) {
    setQuantity(next);
    setFeedback((current) => (current && !current.ok ? null : current));
  }

  async function add() {
    if (session.status !== 'authenticated') { navigate('/sign-in', { state: { from: `/products/${productId}` } }); return; }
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
      setFeedback({ ok: false, text: productErrorText(error, { available }) });
    } finally { setBusy(false); }
  }

  const back = <Link className="pwc-shop-back" data-page-back to="/products"><ArrowLeft aria-hidden="true" size={18} />Quay lại Sản phẩm</Link>;
  if (resource.status === 'loading') return <section className="pwc-shop">{back}<Notice state="loading" title="Đang tải sản phẩm…" /></section>;
  if (!product) {
    const missing = resource.httpStatus === 404 || resource.status === 'empty';
    return <section className="pwc-shop">{back}<Notice state={missing ? 'empty' : 'error'}
      title={missing ? 'Không tìm thấy sản phẩm' : 'Chưa tải được sản phẩm'}
      action={missing ? undefined : <Button variant="secondary" onClick={resource.retry}>Thử lại</Button>}>
      {missing ? 'Sản phẩm không tồn tại hoặc không còn được bán.' : 'Kiểm tra kết nối rồi thử lại.'}
    </Notice></section>;
  }

  return <section className="pwc-shop" aria-labelledby="product-title">
    {back}
    <div className="pwc-shop-split pwc-shop-split--detail">
      <div className="pwc-shop-panel"><ProductGallery key={product.id} product={product} /></div>
      <div className="pwc-shop-panel">
        <p className="pwc-shop-eyebrow">{PRODUCT_CATEGORY_LABELS[product.category]} · {PRODUCT_PET_LABELS[product.petType]}</p>
        <h1 id="product-title">{product.name}</h1>
        <ProductRatingSummary average={ratingSummary.average} count={ratingSummary.count} showEmpty />
        <div><span className={`pwc-shop-badge ${product.inStock ? 'is-in' : 'is-out'}`}>{product.inStock ? 'Còn hàng' : 'Hết hàng'}</span></div>
        <div className="pwc-shop-detail-price">
          <span>{hasDiscount ? 'Giá của bạn' : 'Giá bán'}</span><br />
          <strong className="pwc-shop-price pwc-shop-price--large">{formatVnd(hasDiscount ? price.discountedUnitPrice : product.sellingPrice)}</strong>
          {hasDiscount && <> <del>{formatVnd(product.sellingPrice)}</del>{' '}
            <span className="pwc-shop-badge">Giảm {price.discountBps / 100}% hạng {PRODUCT_TIER_LABELS[price.tierCode]}</span></>}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '1rem', margin: '1rem 0' }}>
          <span id="quantity-label" style={{ fontWeight: 800 }}>Số lượng</span>
          <QuantityStepper value={quantity} max={stepperMax} disabled={!product.inStock || busy} label="Số lượng"
            onChange={changeQuantity} onLimit={() => setFeedback({ ok: false, text: productMessage('MSG58', { n: product.available }) })} />
        </div>
        {!product.inStock && <p className="pwc-shop-alert pwc-shop-alert--error" role="status">{productMessage('MSG98')}</p>}
        {feedback && <p className={`pwc-shop-alert pwc-shop-alert--${feedback.ok ? 'ok' : 'error'}`} role={feedback.ok ? 'status' : 'alert'}>
          {feedback.text} {feedback.ok && <Link to="/customer/cart">Xem giỏ hàng</Link>}</p>}
        <button type="button" className="pwc-shop-primary-button" disabled={!product.inStock || busy} onClick={add}>
          {busy ? 'Đang thêm…' : 'Thêm vào giỏ hàng'}</button>
        <p className="pwc-shop-lead" style={{ marginTop: '.75rem' }}>Bạn chỉ đặt được số lượng còn lại trong kho.</p>
        <div className="pwc-shop-detail-facts"><p><strong>Nhận hàng theo cách của bạn</strong><br />Nhận tại cửa hàng hoặc giao đến địa chỉ trong khu vực phục vụ.</p>
          <p><strong>Thanh toán khi nhận</strong><br />Trả tại quầy hoặc thanh toán COD khi được giao hàng.</p></div>
      </div>
    </div>
    <div className="pwc-shop-panel" style={{ marginTop: '1.5rem' }}>
      <h2>Mô tả sản phẩm</h2>
      <p className="pwc-photo-credits"><a href="/assets/products/credits.html">Ảnh minh họa sản phẩm và nguồn ảnh</a></p>
      <p>{product.description || 'Chưa có mô tả cho sản phẩm này.'}</p>
      <dl className="pwc-shop-facts">
        <dt>Mã sản phẩm</dt><dd>{product.code}</dd>
        <dt>Danh mục</dt><dd>{PRODUCT_CATEGORY_LABELS[product.category]}</dd>
        <dt>Dành cho</dt><dd>{PRODUCT_PET_LABELS[product.petType]}</dd>
      </dl>
    </div>
    <section className="pwc-shop-panel" style={{ marginTop: '1.5rem' }} aria-labelledby="product-ratings-title">
      <h2 id="product-ratings-title">Đánh giá của khách hàng</h2>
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
                <span className="pwc-product-rating-date">{formatOrderDate(item.submittedAt)}</span>
              </div>
              {item.comment && <p className="pwc-product-rating-comment">{item.comment}</p>}
            </li>
          ))}
        </ul>
        {ratingsResource.meta?.page && (
          <Pagination
            {...ratingsResource.meta.page}
            itemLabel="đánh giá"
            onPageChange={setRatingsPage}
          />
        )}
      </>}
    </section>
  </section>;
}
