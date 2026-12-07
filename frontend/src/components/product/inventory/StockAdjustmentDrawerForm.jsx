import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { useApiResource } from '../../../hooks/useApiResource.js';
import {
  STOCK_ADJUSTMENT_NOTE_MAX,
  STOCK_ADJUSTMENT_REASON_HINTS,
  STOCK_ADJUSTMENT_REASON_LABELS,
  STOCK_ADJUSTMENT_REASONS_BY_TYPE,
  STOCK_ADJUSTMENT_TEXT as TEXT,
  STOCK_ADJUSTMENT_TYPES
} from '../../../constants/stock-adjustment.js';
import { formatStockQuantity } from '../../../utils/stock-format.js';
import { isUncertainOutcome, productMessage } from '../../../utils/product-format.js';
import {
  isReasonCompatibleWithType,
  validateAdjustmentForm
} from '../../../utils/stock-adjustment-validation.js';
import { ProductCombobox } from './ProductCombobox.jsx';
import { AdjustmentPreview } from './AdjustmentPreview.jsx';

export function StockAdjustmentDrawerForm({
  api,
  initialProduct = null,
  initialReferenceCode = '',
  initialNote = '',
  onSuccess,
  onCancel,
  onDirtyChange
}) {
  const [selected, setSelected] = useState(initialProduct);
  const [changingProduct, setChangingProduct] = useState(!initialProduct);
  const [type, setType] = useState('');
  const [quantity, setQuantity] = useState('');
  const [reason, setReason] = useState('');
  const [referenceCode, setReferenceCode] = useState(initialReferenceCode);
  const [note, setNote] = useState(initialNote);
  const [touched, setTouched] = useState({});
  const [submitAttempted, setSubmitAttempted] = useState(false);
  const [conflictNotice, setConflictNotice] = useState('');
  const [conflictSnapshot, setConflictSnapshot] = useState(null);
  const [failure, setFailure] = useState('');
  const [busy, setBusy] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const lock = useRef(false);
  const command = useRef(null);

  const selectedId = selected?.id ?? null;
  const loadProduct = useCallback(
    ({ signal }) => (selectedId
      ? api.readProduct(selectedId, { signal }).then((data) => ({ data }))
      : Promise.resolve({ data: null })),
    [api, selectedId]
  );
  const productResource = useApiResource(loadProduct);

  useEffect(() => {
    if (productResource.status === 'success' && productResource.data?.id === selectedId) {
      setConflictSnapshot(null);
    }
  }, [productResource.status, productResource.data, selectedId]);

  const loadedProduct = productResource.status === 'success' && productResource.data?.id === selectedId
    ? productResource.data
    : null;
  const product = conflictSnapshot && conflictSnapshot.id === selectedId
    ? conflictSnapshot
    : (loadedProduct ?? (selected?.id === selectedId && Number.isSafeInteger(selected?.stockOnHand) ? selected : null));

  const isDirty = Boolean(
    (!initialProduct && selected)
    || type
    || quantity.trim()
    || reason
    || note.trim()
    || referenceCode.trim() !== (initialReferenceCode || '').trim()
  );

  useEffect(() => {
    onDirtyChange?.(isDirty);
    return () => onDirtyChange?.(false);
  }, [isDirty, onDirtyChange]);

  const allowedReasons = type ? (STOCK_ADJUSTMENT_REASONS_BY_TYPE[type] ?? []) : [];
  const validationErrors = validateAdjustmentForm({ product, type, quantity, reason, note, referenceCode });
  const productLoadError = Boolean(selectedId && ['error', 'forbidden'].includes(productResource.status));
  const productLoading = Boolean(selectedId && productResource.status === 'loading' && !product);
  const isFormReady = Boolean(product && !productLoading && !productLoadError && Object.keys(validationErrors).length === 0);

  function resetCommandState(field) {
    command.current = null;
    setFailure('');
    setConflictNotice('');
    if (field) setTouched((current) => ({ ...current, [field]: true }));
  }

  function handleSelectProduct(picked) {
    resetCommandState('productId');
    setSelected(picked);
    setConflictSnapshot(null);
    setChangingProduct(false);
  }

  function handleTypeChange(nextType) {
    resetCommandState('type');
    setType(nextType);
    if (reason && !isReasonCompatibleWithType(nextType, reason)) {
      setReason('');
    }
  }

  function fieldErrorMessage(field) {
    const code = validationErrors[field];
    if (!code) return '';
    const showImmediately = (field === 'quantity' && (quantity.trim() !== '' || submitAttempted || touched.quantity))
      || (field === 'note' && note.length > 0)
      || (field === 'referenceCode' && referenceCode.trim().length > 0)
      || submitAttempted
      || Boolean(touched[field]);
    if (!showImmediately) return '';
    if (field === 'quantity') {
      if (code === 'EXCEEDS_AVAILABLE') return productMessage('MSG123', { n: product?.available ?? 0 });
      return code === 'TOO_LARGE' ? TEXT.quantityMax : productMessage('MSG113');
    }
    if (field === 'reason') {
      return code === 'INCOMPATIBLE_WITH_TYPE' ? TEXT.incompatibleReason : productMessage('MSG01');
    }
    if (field === 'note') return TEXT.noteMax;
    if (field === 'referenceCode') return TEXT.invalidReference;
    return productMessage('MSG01');
  }

  async function handleSubmit(event) {
    event.preventDefault();
    if (lock.current) return;
    setSubmitAttempted(true);
    setFailure('');
    setConflictNotice('');

    if (!command.current?.uncertain && !isFormReady) return;

    const cleanNote = note.trim();
    const cleanRef = referenceCode.trim().toUpperCase();
    const body = command.current?.uncertain
      ? command.current.body
      : {
        productId: product.id,
        type,
        quantity: Number(quantity.trim()),
        reason,
        ...(cleanNote ? { note: cleanNote } : {}),
        ...(cleanRef ? { referenceCode: cleanRef } : {}),
        ...(Number.isSafeInteger(product.version) ? { expectedVersion: product.version } : {})
      };
    const fingerprint = JSON.stringify(body);
    if (command.current?.fingerprint !== fingerprint) {
      command.current = {
        fingerprint,
        body,
        key: `stock-adjustment:${globalThis.crypto.randomUUID()}`
      };
    }

    lock.current = true;
    setBusy(true);
    try {
      const saved = await api.createAdjustment(body, command.current.key);
      command.current = null;
      setUncertain(false);
      onDirtyChange?.(false);
      onSuccess?.(saved);
    } catch (error) {
      if (isUncertainOutcome(error)) {
        command.current.uncertain = true;
        setUncertain(true);
        setFailure(TEXT.uncertain);
      } else if (error?.code === 'STOCK_VERSION_CONFLICT') {
        command.current = null;
        setUncertain(false);
        setConflictNotice(TEXT.versionConflict);
        if (Number.isSafeInteger(error.stockOnHand) && Number.isSafeInteger(error.quantityHeld)
          && Number.isSafeInteger(error.available) && Number.isSafeInteger(error.version) && product) {
          setConflictSnapshot({
            ...product,
            stockOnHand: error.stockOnHand,
            quantityHeld: error.quantityHeld,
            available: error.available,
            version: error.version
          });
        }
        productResource.retry();
      } else if (error?.code === 'STOCK_ADJUSTMENT_EXCEEDS_AVAILABLE') {
        command.current = null;
        setUncertain(false);
        const latestAvailable = Number.isSafeInteger(error.available) ? error.available : (product?.available ?? 0);
        setConflictNotice(productMessage('MSG123', { n: latestAvailable }));
        if (Number.isSafeInteger(error.stockOnHand) && Number.isSafeInteger(error.quantityHeld)
          && Number.isSafeInteger(error.available) && product) {
          setConflictSnapshot({
            ...product,
            stockOnHand: error.stockOnHand,
            quantityHeld: error.quantityHeld,
            available: error.available,
            version: Number.isSafeInteger(error.version) ? error.version : product.version
          });
        }
        productResource.retry();
      } else if (error?.code === 'VALIDATION_FAILED' && error.fields) {
        const firstField = Object.keys(error.fields)[0];
        if (firstField === 'reason' && error.fields.reason === 'INCOMPATIBLE_WITH_TYPE') {
          setFailure(TEXT.incompatibleReason);
        } else {
          setFailure(TEXT.failed);
        }
      } else if (error?.code === 'PRODUCT_NOT_FOUND') {
        setFailure('Sản phẩm này không còn tồn tại trong hệ thống.');
        productResource.retry();
      } else if (error?.code === 'FORBIDDEN') {
        setFailure('Tài khoản hiện tại không có quyền điều chỉnh tồn kho.');
      } else {
        setFailure(TEXT.failed);
      }
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  const productErr = fieldErrorMessage('productId');
  const typeErr = fieldErrorMessage('type');
  const quantityErr = fieldErrorMessage('quantity');
  const reasonErr = fieldErrorMessage('reason');
  const refErr = fieldErrorMessage('referenceCode');
  const noteErr = fieldErrorMessage('note');

  return (
    <form className="pwc-inv-adjust-form" onSubmit={handleSubmit} noValidate aria-label="Biểu mẫu điều chỉnh tồn kho">
      <div className="pwc-inv-drawer__body">
        <div className="pwc-inv-field">
          <div className="pwc-inv-field__head">
            <label className="pwc-inv-label" htmlFor="adjustment-productId">
              Sản phẩm <span aria-hidden="true">*</span>
            </label>
            {selected && !changingProduct && !busy && !uncertain && (
              <button
                type="button"
                className="pwc-inv-btn pwc-inv-btn--ghost pwc-inv-btn--xs"
                onClick={() => setChangingProduct(true)}
              >
                Đổi sản phẩm
              </button>
            )}
          </div>

          {changingProduct ? (
            <ProductCombobox
              id="adjustment-productId"
              productApi={api}
              selectedProduct={selected}
              onSelect={handleSelectProduct}
              disabled={busy || uncertain}
              invalidProps={productErr ? { 'aria-invalid': true, 'aria-describedby': 'adjustment-productId-error' } : {}}
            />
          ) : (
            <div className="pwc-inv-selected-product" id="adjustment-productId" tabIndex={-1}>
              <div className="pwc-inv-selected-product__info">
                <strong>{selected.name}</strong>
                <span>
                  {selected.code}
                  {!selected.visible && ' · Đang ẩn'}
                </span>
              </div>
            </div>
          )}
          {productErr && <p className="pwc-inv-field-error" id="adjustment-productId-error">{productErr}</p>}
        </div>

        {productLoading && (
          <div className="pwc-inv-inline-notice pwc-inv-inline-notice--info" role="status">
            Đang tải số tồn mới nhất…
          </div>
        )}

        {productLoadError && (
          <div className="pwc-inv-inline-notice pwc-inv-inline-notice--error" role="alert">
            <span>Không thể tải số tồn sản phẩm.</span>
            <button type="button" className="pwc-inv-btn pwc-inv-btn--secondary pwc-inv-btn--xs" onClick={productResource.retry}>
              Thử lại
            </button>
          </div>
        )}

        {conflictNotice && (
          <div className="pwc-inv-inline-notice pwc-inv-inline-notice--warning" role="alert">
            <AlertTriangle size={16} aria-hidden="true" />
            <span>{conflictNotice}</span>
          </div>
        )}

        <dl className="pwc-inv-stock-strip" aria-label="Tồn kho hiện tại">
          <div>
            <dt>Tồn thực tế</dt>
            <dd className="pwc-numeric"><output aria-label="Tồn thực tế">{product ? formatStockQuantity(product.stockOnHand) : '—'}</output></dd>
          </div>
          <div>
            <dt>Đang giữ</dt>
            <dd className="pwc-numeric"><output aria-label="Đang giữ">{product ? formatStockQuantity(product.quantityHeld) : '—'}</output></dd>
          </div>
          <div>
            <dt>Có thể bán</dt>
            <dd className="pwc-numeric pwc-inv-stock-strip__available">
              <output aria-label="Có thể bán">{product ? formatStockQuantity(product.available) : '—'}</output>
            </dd>
          </div>
        </dl>

        <fieldset className="pwc-inv-fieldset" disabled={busy || uncertain}>
          <legend className="pwc-inv-label">
            Loại điều chỉnh <span aria-hidden="true">*</span>
          </legend>
          <div className="pwc-inv-direction-grid">
            {STOCK_ADJUSTMENT_TYPES.map(([value, label]) => (
              <label key={value} className={`pwc-inv-direction-card${type === value ? ' is-checked' : ''}`}>
                <input
                  type="radio"
                  name="adjustment-type"
                  value={value}
                  checked={type === value}
                  onChange={() => handleTypeChange(value)}
                />
                <span>{label}</span>
                <small>{value === 'DECREASE' ? 'Trừ khỏi tồn thực tế' : 'Cộng thêm vào tồn thực tế'}</small>
              </label>
            ))}
          </div>
          {typeErr && <p className="pwc-inv-field-error">{typeErr}</p>}
        </fieldset>

        <div className="pwc-inv-field">
          <label className="pwc-inv-label" htmlFor="adjustment-quantity">
            Số lượng điều chỉnh <span aria-hidden="true">*</span>
          </label>
          <div className="pwc-inv-input-unit">
            <input
              id="adjustment-quantity"
              className="pwc-inv-input pwc-numeric"
              inputMode="numeric"
              autoComplete="off"
              maxLength={7}
              placeholder="Nhập số nguyên > 0"
              value={quantity}
              disabled={busy || uncertain}
              aria-invalid={quantityErr ? true : undefined}
              aria-describedby={quantityErr ? 'adjustment-quantity-error' : undefined}
              onChange={(event) => {
                resetCommandState('quantity');
                setQuantity(event.target.value);
              }}
            />
            <span className="pwc-inv-input-unit__suffix">đơn vị</span>
          </div>
          {quantityErr && <p className="pwc-inv-field-error" id="adjustment-quantity-error">{quantityErr}</p>}
        </div>

        <fieldset className="pwc-inv-fieldset" disabled={busy || uncertain}>
          <legend className="pwc-inv-label">
            Lý do điều chỉnh <span aria-hidden="true">*</span>
          </legend>
          {!type ? (
            <p className="pwc-inv-hint">Chọn loại điều chỉnh ở trên để hiển thị các lý do phù hợp.</p>
          ) : (
            <div className="pwc-inv-reason-list">
              {allowedReasons.map((value) => (
                <label key={value} className={`pwc-inv-reason-item${reason === value ? ' is-checked' : ''}`}>
                  <input
                    type="radio"
                    name="adjustment-reason"
                    value={value}
                    checked={reason === value}
                    onChange={() => {
                      resetCommandState('reason');
                      setReason(value);
                    }}
                  />
                  <span>
                    <strong>{STOCK_ADJUSTMENT_REASON_LABELS[value]}</strong>
                    <small>{STOCK_ADJUSTMENT_REASON_HINTS[value]}</small>
                  </span>
                </label>
              ))}
            </div>
          )}
          {reasonErr && <p className="pwc-inv-field-error">{reasonErr}</p>}
        </fieldset>

        <div className="pwc-inv-field">
          <label className="pwc-inv-label" htmlFor="adjustment-referenceCode">
            Phiếu tham chiếu <span className="pwc-inv-optional">(tùy chọn)</span>
          </label>
          <input
            id="adjustment-referenceCode"
            className="pwc-inv-input"
            maxLength={20}
            placeholder="Ví dụ: PN-0001 hoặc DC-0001"
            value={referenceCode}
            disabled={busy || uncertain}
            aria-invalid={refErr ? true : undefined}
            aria-describedby={refErr ? 'adjustment-referenceCode-error' : undefined}
            onChange={(event) => {
              resetCommandState('referenceCode');
              setReferenceCode(event.target.value);
            }}
          />
          {refErr && <p className="pwc-inv-field-error" id="adjustment-referenceCode-error">{refErr}</p>}
        </div>

        <div className="pwc-inv-field">
          <div className="pwc-inv-field__head">
            <label className="pwc-inv-label" htmlFor="adjustment-note">
              Ghi chú đối soát <span className="pwc-inv-optional">(tùy chọn)</span>
            </label>
            <span className="pwc-inv-char-count pwc-numeric">{note.length}/{STOCK_ADJUSTMENT_NOTE_MAX}</span>
          </div>
          <textarea
            id="adjustment-note"
            className="pwc-inv-textarea"
            rows={3}
            maxLength={STOCK_ADJUSTMENT_NOTE_MAX}
            placeholder="Ghi rõ biên bản kiểm kê hoặc lý do bù trừ nếu cần đối soát..."
            value={note}
            disabled={busy || uncertain}
            aria-invalid={noteErr ? true : undefined}
            aria-describedby={noteErr ? 'adjustment-note-error' : undefined}
            onChange={(event) => {
              resetCommandState('note');
              setNote(event.target.value);
            }}
          />
          {noteErr && <p className="pwc-inv-field-error" id="adjustment-note-error">{noteErr}</p>}
        </div>

        <AdjustmentPreview product={product} type={type} quantity={quantity} formValid={isFormReady} />

        {failure && (
          <div className="pwc-inv-inline-notice pwc-inv-inline-notice--error" role="alert">
            <span>{failure}</span>
          </div>
        )}
      </div>

      <footer className="pwc-inv-drawer__footer">
        <button
          type="button"
          className="pwc-inv-btn pwc-inv-btn--secondary"
          disabled={busy}
          onClick={onCancel}
        >
          Hủy
        </button>
        <button
          type="submit"
          className="pwc-inv-btn pwc-inv-btn--primary"
          disabled={busy || (!uncertain && !isFormReady)}
        >
          {busy ? 'Đang ghi nhận…' : uncertain ? 'Kiểm tra lại phiếu điều chỉnh' : 'Xác nhận điều chỉnh'}
        </button>
      </footer>
    </form>
  );
}
