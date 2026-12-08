import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, ArrowLeft, SlidersHorizontal, X } from 'lucide-react';
import { STOCK_FAILURE_TEXT, STOCK_HISTORY_KINDS, STOCK_HISTORY_LIMIT, STOCK_STATUSES } from '../../../constants/stock-list.js';
import { STOCK_ADJUSTMENT_REASON_LABELS, STOCK_ADJUSTMENT_TEXT } from '../../../constants/stock-adjustment.js';
import { PRODUCT_CATEGORY_LABELS, PRODUCT_PET_LABELS } from '../../../constants/product-labels.js';
import { formatStockDelta, formatStockQuantity } from '../../../utils/stock-format.js';
import { adjustmentReasonText, formatAdjustmentDelta } from '../../../utils/stock-adjustment-format.js';
import { formatDay, formatOrderDate, formatOrderDateTime } from '../../../utils/product-format.js';
import { isLegacyReasonMismatch } from '../../../utils/stock-adjustment-validation.js';
import { StockAdjustmentDrawerForm } from './StockAdjustmentDrawerForm.jsx';

export function InventoryDetailDrawer({
  open,
  mode,
  product,
  transaction,
  lowStockThreshold = 5,
  stockApi,
  adjustmentApi,
  canAdjust = false,
  initialReferenceCode = '',
  initialNote = '',
  returnFocusRef,
  onModeChange,
  onClose,
  onAdjusted
}) {
  const titleId = useId();
  const drawerRef = useRef(null);
  const closeButtonRef = useRef(null);
  const [dirty, setDirty] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);

  const [historyResult, setHistoryResult] = useState(null);
  const [cursor, setCursor] = useState(undefined);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState(false);
  const [historyRevision, setHistoryRevision] = useState(0);

  const productId = product?.id ?? null;

  useEffect(() => {
    setCursor(undefined);
    setHistoryResult(null);
    setHistoryError(false);
  }, [productId]);

  useEffect(() => {
    setConfirmDiscard(false);
    if (mode !== 'adjust') setDirty(false);
  }, [mode, open]);

  useEffect(() => {
    if (!open || mode !== 'detail' || !productId) return undefined;
    const controller = new AbortController();
    setHistoryLoading(true);
    setHistoryError(false);
    Promise.resolve()
      .then(() => stockApi.readHistory(productId, { limit: STOCK_HISTORY_LIMIT, cursor, signal: controller.signal }))
      .then((data) => {
        if (!controller.signal.aborted) {
          setHistoryResult((current) => ({
            ...data,
            items: cursor && current?.items ? [...current.items, ...data.items] : data.items
          }));
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setHistoryError(true);
      })
      .finally(() => {
        if (!controller.signal.aborted) setHistoryLoading(false);
      });
    return () => controller.abort();
  }, [open, mode, stockApi, productId, cursor, historyRevision]);

  const requestClose = useCallback(() => {
    if (mode === 'adjust' && dirty && !confirmDiscard) {
      setConfirmDiscard(true);
      return;
    }
    setConfirmDiscard(false);
    setDirty(false);
    onClose?.();
    const target = returnFocusRef?.current;
    if (target && typeof target.focus === 'function') {
      setTimeout(() => target.focus(), 0);
    }
  }, [mode, dirty, confirmDiscard, onClose, returnFocusRef]);

  useEffect(() => {
    if (!open) return undefined;
    const timer = setTimeout(() => closeButtonRef.current?.focus(), 0);
    function handleKeyDown(event) {
      if (event.key === 'Escape') {
        event.preventDefault();
        requestClose();
      }
    }
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, requestClose]);

  if (!open) return null;

  const currentProduct = historyResult?.product?.id === productId ? historyResult.product : product;
  const statusInfo = currentProduct ? STOCK_STATUSES[currentProduct.status] : null;
  const drawerHeading = mode === 'adjust'
    ? 'Điều chỉnh tồn kho'
    : mode === 'transaction'
      ? `Chi tiết chứng từ ${transaction?.referenceCode ?? ''}`
      : 'Chi tiết tồn kho';

  const transactionIsMismatch = transaction?.kind === 'STOCK_ADJUSTMENT'
    && isLegacyReasonMismatch(transaction.adjustmentType, transaction.reason);

  return (
    <div className="pwc-inv-drawer-root">
      <button
        type="button"
        className="pwc-inv-drawer-backdrop"
        tabIndex={-1}
        aria-label="Đóng bảng chi tiết"
        onClick={requestClose}
      />
      <aside
        ref={drawerRef}
        className="pwc-inv-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <header className="pwc-inv-drawer__header">
          <div className="pwc-inv-drawer__title-wrap">
            <span className="pwc-inv-drawer__eyebrow">
              {mode === 'adjust' ? 'Phiếu điều chỉnh mới' : mode === 'transaction' ? 'Đối soát chứng từ kho' : 'Hồ sơ tồn kho SKU'}
            </span>
            <h2 id={titleId}>{drawerHeading}</h2>
          </div>
          <button
            ref={closeButtonRef}
            type="button"
            className="pwc-inv-drawer__close"
            aria-label="Đóng"
            onClick={requestClose}
          >
            <X size={18} aria-hidden="true" />
          </button>
        </header>

        {confirmDiscard && (
          <div className="pwc-inv-discard-banner" role="alert">
            <p>Bạn có dữ liệu điều chỉnh chưa lưu. Bạn chắc chắn muốn đóng?</p>
            <div className="pwc-inv-discard-banner__actions">
              <button
                type="button"
                className="pwc-inv-btn pwc-inv-btn--secondary pwc-inv-btn--xs"
                onClick={() => setConfirmDiscard(false)}
              >
                Tiếp tục chỉnh sửa
              </button>
              <button
                type="button"
                className="pwc-inv-btn pwc-inv-btn--danger pwc-inv-btn--xs"
                onClick={() => {
                  setConfirmDiscard(false);
                  setDirty(false);
                  onClose?.();
                }}
              >
                Bỏ thay đổi &amp; đóng
              </button>
            </div>
          </div>
        )}

        {mode === 'adjust' && canAdjust && adjustmentApi && (
          <StockAdjustmentDrawerForm
            key={`${product?.id ?? 'new'}:${initialReferenceCode}`}
            api={adjustmentApi}
            initialProduct={product}
            initialReferenceCode={initialReferenceCode}
            initialNote={initialNote}
            onDirtyChange={setDirty}
            onCancel={requestClose}
            onSuccess={(saved) => {
              setHistoryRevision((v) => v + 1);
              setCursor(undefined);
              onAdjusted?.(saved);
            }}
          />
        )}

        {mode === 'detail' && currentProduct && (
          <>
            <div className="pwc-inv-drawer__body">
              <div className="pwc-inv-detail-card">
                <div className="pwc-inv-detail-card__head">
                  <div>
                    <h3>{currentProduct.name}</h3>
                    <p className="pwc-inv-detail-card__meta">
                      <span>{currentProduct.code}</span>
                      {currentProduct.category && <span> · {PRODUCT_CATEGORY_LABELS[currentProduct.category] ?? currentProduct.category}</span>}
                      {currentProduct.petType && <span> · {PRODUCT_PET_LABELS[currentProduct.petType] ?? currentProduct.petType}</span>}
                      {currentProduct.visible === false && <span className="pwc-inv-tag pwc-inv-tag--muted">Đang ẩn</span>}
                    </p>
                  </div>
                  {statusInfo && (
                    <span className={`pwc-inv-status ${statusInfo.className}`}>
                      <span className="pwc-inv-status__dot" aria-hidden="true" />
                      {statusInfo.label}
                    </span>
                  )}
                </div>

                <dl className="pwc-inv-stock-strip" aria-label="Số lượng tồn sản phẩm">
                  <div>
                    <dt>Tồn thực tế</dt>
                    <dd className="pwc-numeric">{formatStockQuantity(currentProduct.stockOnHand)}</dd>
                  </div>
                  <div>
                    <dt>Đang giữ</dt>
                    <dd className="pwc-numeric">{formatStockQuantity(currentProduct.quantityHeld)}</dd>
                  </div>
                  <div>
                    <dt>Có thể bán</dt>
                    <dd className="pwc-numeric pwc-inv-stock-strip__available">{formatStockQuantity(currentProduct.available)}</dd>
                  </div>
                </dl>
                <p className="pwc-inv-hint">
                  Ngưỡng cảnh báo sắp hết: tối đa <strong className="pwc-numeric">{lowStockThreshold}</strong> đơn vị có thể bán.
                  {currentProduct.updatedAt && ` Cập nhật: ${formatOrderDateTime(currentProduct.updatedAt)}.`}
                </p>
              </div>

              <section className="pwc-inv-timeline" aria-label="Lịch sử nhập và điều chỉnh">
                <h3>Lịch sử nhập và điều chỉnh</h3>
                {historyResult?.items?.length > 0 && (
                  <ol className="pwc-inv-timeline__list">
                    {historyResult.items.map((item) => {
                      const mismatch = item.kind === 'STOCK_ADJUSTMENT'
                        && isLegacyReasonMismatch(item.adjustmentType, item.reason);
                      const deltaStr = item.kind === 'GOODS_RECEIPT'
                        ? formatStockDelta(item.quantityChange)
                        : formatAdjustmentDelta(item.quantityChange);
                      return (
                        <li key={`${item.kind}:${item.id}`}>
                          <button
                            type="button"
                            className="pwc-inv-timeline__item"
                            onClick={() => onModeChange?.('transaction', {
                              ...item,
                              productId: currentProduct.id,
                              productCode: currentProduct.code,
                              productName: currentProduct.name
                            })}
                          >
                            <div className="pwc-inv-timeline__top">
                              <span className="pwc-inv-timeline__code">
                                <strong>{item.referenceCode}</strong>
                                {mismatch && <span className="pwc-inv-tag pwc-inv-tag--danger">Cần đối soát</span>}
                              </span>
                              <strong className={`pwc-inv-delta pwc-numeric${item.quantityChange < 0 ? ' is-negative' : ''}`}>
                                {deltaStr}
                              </strong>
                            </div>
                            <p className="pwc-inv-timeline__desc">
                              {item.kind === 'GOODS_RECEIPT'
                                ? `${STOCK_HISTORY_KINDS[item.kind]} · ${item.supplierName} (${formatDay(item.receivedOn)})`
                                : item.kind === 'FAULTY_EXCHANGE'
                                  ? `${STOCK_HISTORY_KINDS[item.kind]} · ${formatOrderDate(item.occurredAt)} · ${item.recorderName}`
                                  : `Điều chỉnh: ${adjustmentReasonText(item.reason)} · ${formatOrderDate(item.occurredAt)} · ${item.recorderName}`}
                            </p>
                            {item.kind === 'STOCK_ADJUSTMENT' && Number.isSafeInteger(item.stockOnHandBefore) && Number.isSafeInteger(item.stockOnHandAfter) && (
                              <p className="pwc-inv-timeline__before-after pwc-numeric">
                                Trước: {formatStockQuantity(item.stockOnHandBefore)} → Sau: {formatStockQuantity(item.stockOnHandAfter)}
                              </p>
                            )}
                          </button>
                        </li>
                      );
                    })}
                  </ol>
                )}

                {historyLoading && <p className="pwc-inv-hint" role="status">Đang tải lịch sử…</p>}
                {historyError && (
                  <div className="pwc-inv-inline-notice pwc-inv-inline-notice--error" role="alert">
                    <span>{STOCK_FAILURE_TEXT}</span>
                    <button
                      type="button"
                      className="pwc-inv-btn pwc-inv-btn--secondary pwc-inv-btn--xs"
                      onClick={() => setHistoryRevision((v) => v + 1)}
                    >
                      Thử lại
                    </button>
                  </div>
                )}
                {!historyLoading && !historyError && historyResult?.items?.length === 0 && (
                  <p className="pwc-inv-empty-inline" role="status">Chưa có giao dịch nhập hoặc điều chỉnh tồn kho.</p>
                )}
                {!historyLoading && !historyError && historyResult?.nextCursor && (
                  <button
                    type="button"
                    className="pwc-inv-btn pwc-inv-btn--secondary pwc-inv-btn--sm"
                    onClick={() => setCursor(historyResult.nextCursor)}
                  >
                    Xem thêm
                  </button>
                )}
              </section>
            </div>

            <footer className="pwc-inv-drawer__footer">
              <button type="button" className="pwc-inv-btn pwc-inv-btn--secondary" onClick={requestClose}>
                Đóng
              </button>
              {canAdjust && (
                <button
                  type="button"
                  className="pwc-inv-btn pwc-inv-btn--primary"
                  onClick={() => onModeChange?.('adjust', currentProduct)}
                >
                  <SlidersHorizontal size={16} aria-hidden="true" />
                  Điều chỉnh tồn sản phẩm này
                </button>
              )}
            </footer>
          </>
        )}

        {mode === 'transaction' && transaction && (
          <>
            <div className="pwc-inv-drawer__body">
              {product && (
                <button
                  type="button"
                  className="pwc-inv-btn pwc-inv-btn--ghost pwc-inv-btn--xs"
                  onClick={() => onModeChange?.('detail', product)}
                >
                  <ArrowLeft size={14} aria-hidden="true" />
                  Quay lại lịch sử sản phẩm
                </button>
              )}

              {transactionIsMismatch && (
                <div className="pwc-inv-inline-notice pwc-inv-inline-notice--danger" role="alert">
                  <AlertTriangle size={16} aria-hidden="true" />
                  <span>
                    Dấu hiệu cần đối soát: phiếu ghi nhận tăng tồn ({formatAdjustmentDelta(transaction.quantityChange)}) với lý do {adjustmentReasonText(transaction.reason)}. Phiếu gốc được giữ nguyên để truy vết; nếu cần sửa số tồn hãy tạo phiếu điều chỉnh bù.
                  </span>
                </div>
              )}

              <dl className="pwc-inv-facts">
                <div><dt>Mã chứng từ</dt><dd><strong>{transaction.referenceCode}</strong></dd></div>
                <div><dt>Loại giao dịch</dt><dd>{STOCK_HISTORY_KINDS[transaction.kind]}</dd></div>
                <div><dt>Thời gian ghi nhận</dt><dd>{formatOrderDateTime(transaction.occurredAt)}</dd></div>
                {transaction.productName && (
                  <div>
                    <dt>Sản phẩm</dt>
                    <dd>{transaction.productCode ? `${transaction.productCode} · ` : ''}{transaction.productName}</dd>
                  </div>
                )}
                <div>
                  <dt>Biến động tồn</dt>
                  <dd className={`pwc-numeric pwc-inv-delta${transaction.quantityChange < 0 ? ' is-negative' : ''}`}>
                    <strong>
                      {transaction.kind === 'GOODS_RECEIPT'
                        ? formatStockDelta(transaction.quantityChange)
                        : formatAdjustmentDelta(transaction.quantityChange)}
                    </strong>
                  </dd>
                </div>

                {transaction.kind === 'STOCK_ADJUSTMENT' && (
                  <>
                    <div><dt>Lý do</dt><dd>{STOCK_ADJUSTMENT_REASON_LABELS[transaction.reason] ?? transaction.reason}</dd></div>
                    <div>
                      <dt>Tồn thực tế trước → sau</dt>
                      <dd className="pwc-numeric">
                        {Number.isSafeInteger(transaction.stockOnHandBefore) && Number.isSafeInteger(transaction.stockOnHandAfter)
                          ? `${formatStockQuantity(transaction.stockOnHandBefore)} → ${formatStockQuantity(transaction.stockOnHandAfter)}`
                          : 'Chưa ghi snapshot (phiếu cũ)'}
                      </dd>
                    </div>
                    {Number.isSafeInteger(transaction.quantityHeldSnapshot) && (
                      <div><dt>Đang giữ lúc ghi</dt><dd className="pwc-numeric">{formatStockQuantity(transaction.quantityHeldSnapshot)}</dd></div>
                    )}
                    {transaction.referenceVoucherCode && (
                      <div><dt>Phiếu tham chiếu</dt><dd><strong>{transaction.referenceVoucherCode}</strong></dd></div>
                    )}
                    {transaction.note && (
                      <div><dt>Ghi chú</dt><dd>{transaction.note}</dd></div>
                    )}
                    <div><dt>Người thực hiện</dt><dd>{transaction.recorderName}</dd></div>
                  </>
                )}

                {transaction.kind === 'GOODS_RECEIPT' && (
                  <>
                    <div><dt>Ngày nhập hàng</dt><dd>{formatDay(transaction.receivedOn)}</dd></div>
                    <div><dt>Nhà cung cấp</dt><dd>{transaction.supplierName}</dd></div>
                    {transaction.recorderName && <div><dt>Người lập phiếu</dt><dd>{transaction.recorderName}</dd></div>}
                    {Number.isSafeInteger(transaction.totalReceived) && (
                      <div>
                        <dt>Tổng nhận / Nhập kho / Từ chối</dt>
                        <dd className="pwc-numeric">
                          {formatStockQuantity(transaction.totalReceived)} / {formatStockQuantity(transaction.totalAccepted)} / {formatStockQuantity(transaction.totalRejected)}
                        </dd>
                      </div>
                    )}
                  </>
                )}

                {transaction.kind === 'FAULTY_EXCHANGE' && (
                  <>
                    {transaction.orderCode && <div><dt>Đơn hàng</dt><dd>{transaction.orderCode}</dd></div>}
                    {transaction.customerName && <div><dt>Khách hàng</dt><dd>{transaction.customerName}</dd></div>}
                    <div><dt>Nhân viên xử lý</dt><dd>{transaction.recorderName}</dd></div>
                  </>
                )}
              </dl>

              {transaction.kind === 'GOODS_RECEIPT' && Array.isArray(transaction.lines) && transaction.lines.length > 0 && (
                <section className="pwc-inv-receipt-lines" aria-label="Danh sách hàng trên phiếu nhập">
                  <h4>Chi tiết dòng hàng</h4>
                  <ul>
                    {transaction.lines.map((line) => (
                      <li key={line.productId}>
                        <div>
                          <strong>{line.productCode} · {line.productName}</strong>
                          {line.quantityRejected > 0 && line.rejectReason && (
                            <p className="pwc-inv-hint">Từ chối {line.quantityRejected}: {line.rejectReason}</p>
                          )}
                        </div>
                        <span className="pwc-numeric">+{formatStockQuantity(line.quantityAccepted)}</span>
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              {transaction.kind === 'STOCK_ADJUSTMENT' && (
                <p className="pwc-inv-hint">{STOCK_ADJUSTMENT_TEXT.immutable}</p>
              )}
            </div>

            <footer className="pwc-inv-drawer__footer">
              <button type="button" className="pwc-inv-btn pwc-inv-btn--secondary" onClick={requestClose}>
                Đóng
              </button>
              {transaction.kind === 'GOODS_RECEIPT' && (
                <Link
                  className="pwc-inv-btn pwc-inv-btn--primary"
                  to={`/admin/goods-receipts?receipt=${encodeURIComponent(transaction.referenceCode)}`}
                >
                  Mở phiếu nhập gốc
                </Link>
              )}
              {transaction.kind === 'STOCK_ADJUSTMENT' && canAdjust && transaction.productId && (
                <button
                  type="button"
                  className="pwc-inv-btn pwc-inv-btn--primary"
                  onClick={() => onModeChange?.('adjust', {
                    id: transaction.productId,
                    code: transaction.productCode,
                    name: transaction.productName,
                    visible: true
                  }, {
                    referenceCode: transaction.referenceCode,
                    note: transactionIsMismatch
                      ? `Điều chỉnh bù sai lệch từ phiếu ${transaction.referenceCode}`
                      : `Điều chỉnh bù tham chiếu ${transaction.referenceCode}`
                  })}
                >
                  Tạo phiếu điều chỉnh bù
                </button>
              )}
            </footer>
          </>
        )}
      </aside>
    </div>
  );
}
