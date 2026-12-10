import { useRef, useState } from 'react';
import { ShoppingBag } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { useOptionalProductCart } from '../../contexts/ProductCartContext.jsx';
import { PRODUCT_CATEGORY_LABELS, PRODUCT_PET_LABELS } from '../../constants/product-labels.js';
import { formatVnd, isUncertainOutcome, productErrorText, productMessage, productStockStatus } from '../../utils/product-format.js';
import { ProductPhoto } from './ProductPhoto.jsx';
import { ProductRatingSummary } from './ProductRatingStars.jsx';
import './product-shop.css';

export function ProductCard({ product, onAddStart, onAdded, linkState, onNavigate, priority = false }) {
  const cart = useOptionalProductCart(), navigate = useNavigate();
  const [busy, setBusy] = useState(false), [feedback, setFeedback] = useState(null);
  const lock = useRef(false), to = `/products/${encodeURIComponent(product.id)}`;
  const stock = productStockStatus(product);
  const categoryLabel = PRODUCT_CATEGORY_LABELS[product.category];
  const petLabel = PRODUCT_PET_LABELS[product.petType];
  const metaTag = [categoryLabel, petLabel].filter(Boolean).join(' · ');

  async function add() {
    if (!product.inStock || lock.current || feedback?.uncertain) return;
    if (!cart.enabled && cart.sessionStatus !== 'authenticated') { navigate('/sign-in', { state: { from: to } }); return; }
    if (!cart.enabled) return;
    lock.current = true; setBusy(true); setFeedback(null);
    onAddStart?.();
    try {
      await cart.addLine(product.id, 1);
      if (onAdded) onAdded(product);
      else setFeedback({ ok: true, text: productMessage('MSG99') });
    }
    catch (error) { setFeedback({ ok: false, uncertain: !error.status || isUncertainOutcome(error),
      text: productErrorText(error, { available: error.available ?? product.available }) }); }
    finally { lock.current = false; setBusy(false); }
  }

  return <article className="pwc-shop-card pwc-product-card">
    <Link className="pwc-shop-photo-link" to={to} state={linkState} onClick={onNavigate} aria-label={`Ảnh ${product.name}`}>
      <ProductPhoto product={product} priority={priority} />
    </Link>
    {metaTag && <p className="pwc-product-card__tag">{metaTag}</p>}
    <h2 className="pwc-shop-card-title">
      <Link to={to} state={linkState} onClick={onNavigate}>{product.name}</Link>
    </h2>
    <ProductRatingSummary average={product.ratingAverage} count={product.ratingCount} compact />
    <div className="pwc-product-card__stock">
      <span className={`pwc-shop-badge is-${stock.tone}`}>{stock.label}</span>
    </div>
    <div className="pwc-shop-card-meta">
      <strong className="pwc-shop-price">{formatVnd(product.sellingPrice)}</strong>
      <button type="button" className="pwc-product-add" aria-label={`Thêm ${product.name} vào giỏ hàng`}
        title={!product.inStock ? 'Hết hàng' : cart.sessionStatus === 'authenticated' && !cart.enabled ? 'Mua hàng bằng tài khoản khách hàng' : 'Thêm vào giỏ hàng'}
        disabled={!product.inStock || busy || feedback?.uncertain || ['loading', 'pending', 'error'].includes(cart.sessionStatus) || (cart.sessionStatus === 'authenticated' && !cart.enabled)}
        onClick={add}>
        <ShoppingBag size={17} aria-hidden="true" />
        <span>{!product.inStock ? 'Tạm hết' : 'Thêm vào giỏ'}</span>
      </button>
    </div>
    {feedback && <p className={`pwc-product-card-feedback ${feedback.ok ? '' : 'is-error'}`} role={feedback.ok ? 'status' : 'alert'}>
      {feedback.text} <Link className="pwc-action-link" to="/customer/cart">Xem giỏ hàng</Link>
      {feedback.uncertain && ' · Kiểm tra giỏ hàng hoặc tải lại trước khi thử thêm.'}
    </p>}
  </article>;
}
