import { useLayoutEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useOptionalProductCart } from '../../contexts/ProductCartContext.jsx';
import { formatVnd, isUncertainOutcome, productErrorText, productMessage } from '../../utils/product-format.js';
import { ProductPhoto } from './ProductPhoto.jsx';
import { ProductRatingSummary } from './ProductRatingStars.jsx';
import './product-shop.css';

// Measure the real two-line preview rather than guessing from character count.
function ProductDescription({ text }) {
  const preview = useRef(null);
  const [expanded, setExpanded] = useState(false);
  const [clipped, setClipped] = useState(false);
  useLayoutEffect(() => {
    const node = preview.current;
    if (!node || expanded) return undefined;
    const measure = () => setClipped(node.scrollHeight > node.clientHeight + 1);
    measure();
    const observer = typeof globalThis.ResizeObserver === 'function' ? new globalThis.ResizeObserver(measure) : null;
    observer?.observe(node);
    window.addEventListener('resize', measure);
    return () => { observer?.disconnect(); window.removeEventListener('resize', measure); };
  }, [text, expanded, clipped]);
  const Tag = clipped || expanded ? 'button' : 'div';
  return <Tag className="pwc-product-description" {...(clipped || expanded ? {
    type: 'button', 'aria-expanded': expanded, onClick: () => setExpanded(value => !value)
  } : {})}>
    <span ref={preview} className="pwc-product-description__text" data-expanded={expanded}>{text}</span>
    {(clipped || expanded) && <span className="pwc-product-description__toggle">{expanded ? 'Thu gọn' : 'Xem mô tả đầy đủ'}</span>}
  </Tag>;
}

export function ProductCard({ product, onAddStart, onAdded, expandableDescription = false }) {
  const cart = useOptionalProductCart(), navigate = useNavigate();
  const [busy, setBusy] = useState(false), [feedback, setFeedback] = useState(null);
  const lock = useRef(false), to = `/products/${encodeURIComponent(product.id)}`;
  async function add() {
    if (lock.current || feedback?.uncertain) return;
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
    <Link className="pwc-shop-photo-link" to={to} aria-label={`Ảnh ${product.name}`}><ProductPhoto product={product} /></Link>
    <h2 className="pwc-shop-card-title"><Link to={to}>{product.name}</Link></h2>
    <ProductRatingSummary average={product.ratingAverage} count={product.ratingCount} compact />
    {expandableDescription && product.description
      ? <ProductDescription key={product.description} text={product.description} />
      : <p className="pwc-shop-card-caption">{product.description || 'Xem chi tiết sản phẩm và thông tin sử dụng.'}</p>}
    <div className="pwc-shop-card-meta">
      <strong className="pwc-shop-price">{formatVnd(product.sellingPrice)}</strong>
      <button type="button" className="pwc-product-add" aria-label={`Thêm ${product.name} vào giỏ hàng`}
        title={!product.inStock ? 'Hết hàng' : cart.sessionStatus === 'authenticated' && !cart.enabled ? 'Mua hàng bằng tài khoản khách hàng' : 'Thêm vào giỏ hàng'}
        disabled={!product.inStock || busy || feedback?.uncertain || ['loading', 'pending', 'error'].includes(cart.sessionStatus) || (cart.sessionStatus === 'authenticated' && !cart.enabled)} onClick={add}>
        <img src="/assets/figma-shop/add-cart.svg" alt="" />
      </button>
    </div>
    {!product.inStock && <span className="pwc-shop-badge is-out">Hết hàng</span>}
    {feedback && <p className={`pwc-product-card-feedback ${feedback.ok ? '' : 'is-error'}`} role={feedback.ok ? 'status' : 'alert'}>
      {feedback.text} <Link className="pwc-action-link" to="/customer/cart">Xem giỏ hàng</Link>
      {feedback.uncertain && ' · Kiểm tra giỏ hàng hoặc tải lại trước khi thử thêm.'}
    </p>}
  </article>;
}
