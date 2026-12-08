import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Info, Trash2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useProductCart } from '../../hooks/useProductCart.js';
import { Notice, Button, Dialog } from '../../components/ui/index.js';
import { ProductPhoto } from '../../components/product/ProductPhoto.jsx';
import { QuantityStepper } from '../../components/product/QuantityStepper.jsx';
import { formatVnd, productErrorText, productMessage } from '../../utils/product-format.js';
import { PRODUCT_TIER_LABELS } from '../../constants/product-labels.js';
import '../../components/product/product-shop.css';

export function ShoppingCartPage() {
  const { cart, status, refresh, setLine, removeLine, removeLines } = useProductCart();
  const [busyId, setBusyId] = useState(null);
  const [error, setError] = useState('');
  const [selectedIds, setSelectedIds] = useState([]);
  const [confirmIds, setConfirmIds] = useState(null);
  const inFlight = useRef(false);
  const selectAllRef = useRef(null);
  const selected = (cart?.lines ?? []).filter(line => selectedIds.includes(line.productId));
  const allSelected = Boolean(cart?.lineCount && selected.length === cart.lineCount);
  const busy = busyId !== null || status === 'loading';
  useEffect(() => { refresh().catch(() => {}); }, [refresh]);
  useEffect(() => {
    const ids = new Set((cart?.lines ?? []).map(line => line.productId));
    setSelectedIds(previous => previous.filter(id => ids.has(id)));
  }, [cart]);
  useEffect(() => {
    if (selectAllRef.current) selectAllRef.current.indeterminate = selected.length > 0 && !allSelected;
  }, [selected.length, allSelected]);

  async function run(productId, operation) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusyId(productId); setError('');
    try { await operation(); } catch (failure) {
      let available;
      try { const latest = await refresh(); available = latest.lines.find((line) => line.productId === productId)?.available; } catch { /* keep going */ }
      setError(productErrorText(failure, { available }));
    } finally { inFlight.current = false; setBusyId(null); }
  }

  function toggleLine(id, checked) {
    setSelectedIds(previous => checked ? [...new Set([...previous, id])] : previous.filter(value => value !== id));
  }

  const back = <Link className="pwc-shop-back pwc-action-link" data-page-back to="/products"><ArrowLeft aria-hidden="true" size={18} />Tiếp tục mua sắm</Link>;
  if (!cart && status === 'error') return <section className="pwc-shop">{back}<Notice state="error" title="Chưa tải được giỏ hàng"
    action={<Button variant="secondary" onClick={() => refresh().catch(() => {})}>Thử lại</Button>} /></section>;
  if (!cart) return <section className="pwc-shop">{back}<Notice state="loading" title="Đang tải giỏ hàng…" /></section>;
  if (cart.lineCount === 0) return <section className="pwc-shop">{back}<h1>Giỏ hàng</h1>
    <div className="pwc-shop-empty"><img src="/assets/figma-public/about-Image154.png" alt="" />
    <Notice state="empty" title={productMessage('MSG100')} action={<Link className="pwc-shop-outline-button" to="/products">Xem sản phẩm</Link>}>Chọn món ăn hoặc đồ dùng cho những ngày bên bé.</Notice></div></section>;

  return <section className="pwc-shop" aria-labelledby="cart-title">
    {back}
    <div className="pwc-shop-cart-intro"><h1 id="cart-title">Giỏ hàng của bạn<span className="pwc-shop-count-badge">{cart.lineCount} sản phẩm</span></h1>
    <p className="pwc-shop-lead">Kiểm tra những món đã chọn trước khi đặt hàng cho bé.</p></div>
    {error && <p className="pwc-shop-alert pwc-shop-alert--error" role="alert">{error}</p>}
    <div className="pwc-shop-split">
      <div className="pwc-shop-panel pwc-shop-table-wrap">
        <div className="pwc-cart-selection">
          <label className="pwc-cart-check"><input ref={selectAllRef} type="checkbox" checked={allSelected} disabled={busy}
            onChange={event => setSelectedIds(event.target.checked ? cart.lines.map(line => line.productId) : [])} />Chọn tất cả</label>
          <span role="status">Đã chọn {selected.length}/{cart.lineCount}</span>
          <Button variant="secondary" disabled={busy || selected.length === 0}
            onClick={() => setConfirmIds(selected.map(line => line.productId))}><Trash2 size={18} aria-hidden="true" />Xóa đã chọn ({selected.length})</Button>
        </div>
        <table className="pwc-shop-table pwc-shop-cart-table">
          <thead><tr><th>Sản phẩm</th><th>Đơn giá</th><th>Số lượng</th><th>Thành tiền</th><th><span className="pwc-visually-hidden">Xoá</span></th></tr></thead>
          <tbody>{cart.lines.map((line) => <tr key={line.productId} className={selectedIds.includes(line.productId) ? 'is-selected' : undefined}>
            <td><div className="pwc-shop-line pwc-cart-product"><label className="pwc-cart-check pwc-cart-check--line">
              <input type="checkbox" aria-label={`Chọn ${line.name || line.code || 'sản phẩm không còn bán'}`} checked={selectedIds.includes(line.productId)} disabled={busy}
                onChange={event => toggleLine(line.productId, event.target.checked)} /></label><ProductPhoto product={line} size="thumb" />
              <div><Link to={`/products/${encodeURIComponent(line.productId)}`}>{line.name}</Link><br /><small>{line.code}</small>
                {!line.purchasable && <><br /><small className="pwc-shop-alert--error">Sản phẩm không còn được bán.</small></>}
                {line.purchasable && line.exceedsAvailable && <><br /><small className="pwc-shop-alert--error">{productMessage('MSG58', { n: line.available })}</small></>}
              </div></div></td>
            <td><strong>{formatVnd(line.discountedUnitPrice ?? line.unitPrice)}</strong>
              {line.unitDiscount > 0 && <><br /><small><del>{formatVnd(line.unitPrice)}</del></small></>}</td>
            <td><QuantityStepper value={line.quantity} max={line.available} label={`Số lượng ${line.name}`}
              disabled={busy || !line.purchasable}
              onChange={(next) => run(line.productId, () => setLine(line.productId, next))} /></td>
            <td><strong className="pwc-shop-price">{formatVnd(line.netLineTotal ?? line.lineTotal)}</strong></td>
            <td><button type="button" className="pwc-shop-danger-button" aria-label={`Xoá ${line.name} khỏi giỏ hàng`}
              disabled={busy} onClick={() => run(line.productId, () => removeLine(line.productId))}><Trash2 aria-hidden="true" size={18} /></button></td>
          </tr>)}</tbody>
        </table>
      </div>
      <aside className="pwc-shop-panel pwc-shop-summary" aria-label="Tóm tắt giỏ hàng">
        <h2>Tóm tắt giỏ hàng</h2>
        <div className="pwc-shop-summary-row"><span>Tạm tính</span><span>{formatVnd(cart.subtotal)}</span></div>
        {cart.tierDiscount > 0 && <div className="pwc-shop-summary-row">
          <span>Giảm giá hạng {PRODUCT_TIER_LABELS[cart.tierCode]}</span><span>− {formatVnd(cart.tierDiscount)}</span></div>}
        <div className="pwc-shop-summary-row pwc-shop-summary-total"><span>Tổng</span><strong>{formatVnd(cart.total)}</strong></div>
        <p className="pwc-shop-note"><Info aria-hidden="true" size={16} /> Phí giao hàng được hiển thị trước khi xác nhận đặt hàng.</p>
        {cart.hasUnavailable || busy
          ? <button type="button" className="pwc-shop-primary-button" disabled>Thanh toán</button>
          : <Link className="pwc-shop-primary-button" to="/customer/product-checkout">Thanh toán</Link>}
        <p className="pwc-shop-hint" style={{ marginTop: '1rem' }}>Chọn giao đến nhà hoặc nhận tại cửa hàng ở bước tiếp theo.</p>
      </aside>
    </div>
    {confirmIds && <Dialog open intent="destructive" title="Xóa sản phẩm đã chọn" onClose={() => setConfirmIds(null)}
      description={`Bạn có muốn xóa ${confirmIds.length} sản phẩm đã chọn khỏi giỏ hàng?`}
      footer={<><Button variant="secondary" onClick={() => setConfirmIds(null)}>Hủy</Button>
        <Button variant="danger" disabled={busy} onClick={() => {
          const ids = confirmIds.filter(id => cart.lines.some(line => line.productId === id));
          setConfirmIds(null);
          if (ids.length) run('bulk', () => removeLines(ids));
        }}>Xác nhận xóa</Button></>}>
      <ul className="pwc-cart-confirm-list">{cart.lines.filter(line => confirmIds.includes(line.productId)).map(line =>
        <li key={line.productId}>{line.name || line.code || 'Sản phẩm không còn bán'}</li>)}</ul>
    </Dialog>}
  </section>;
}
