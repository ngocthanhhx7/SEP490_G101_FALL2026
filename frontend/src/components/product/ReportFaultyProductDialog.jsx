import { useEffect, useMemo, useRef, useState } from 'react';
import { Plus, X } from 'lucide-react';
import { Button, Dialog, Notice } from '../ui/index.js';
import { MSG01 } from '../../constants/common-messages.js';
import { productMessage } from '../../utils/product-format.js';
import { PRIVATE_IMAGE_MAX_BYTES } from '../../services/private-image-api.js';

const ACCEPTED_TYPES = ['image/jpeg', 'image/png'];
const MAX_PHOTOS = 10;
const PHOTO_REQUIRED_MESSAGE = 'Vui lòng tải lên ít nhất một ảnh.';
const PHOTO_FORMAT_MESSAGE = 'Chọn ảnh JPG hoặc PNG không quá 5 MB.';

function RequiredMark() {
  return <>
    {' '}
    <span className="pwc-faulty-required" aria-hidden="true">*</span>
    <span className="pwc-visually-hidden">(bắt buộc)</span>
  </>;
}

function PhotoPreviewTile({ photo, onRemove, disabled }) {
  const [url, setUrl] = useState(null);
  useEffect(() => {
    if (typeof URL.createObjectURL !== 'function') return undefined;
    const objectUrl = URL.createObjectURL(photo.file);
    setUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [photo.file]);
  return (
    <li className="pwc-faulty-photo-tile">
      {url
        ? <img src={url} alt={photo.file.name} className="pwc-faulty-photo-thumb" />
        : <span className="pwc-faulty-photo-fallback">{photo.file.name}</span>}
      <button
        type="button"
        className="pwc-faulty-photo-remove"
        aria-label={`Bỏ ảnh ${photo.file.name}`}
        disabled={disabled}
        onClick={onRemove}
      >
        <X size={16} aria-hidden="true" />
      </button>
    </li>
  );
}

export function ReportFaultyProductDialog({ open, order, claimApi, imageApi, onClose, onSubmitted }) {
  const [eligibility, setEligibility] = useState(null);
  const [loadingEligibility, setLoadingEligibility] = useState(false);
  const [eligibilityError, setEligibilityError] = useState('');

  const [productId, setProductId] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [problemType, setProblemType] = useState('FAULTY_PRODUCT');
  const [description, setDescription] = useState('');
  const [photos, setPhotos] = useState([]);
  const [fieldErrors, setFieldErrors] = useState({});
  const [submitError, setSubmitError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const keyRef = useRef(null);
  const pendingFocusRef = useRef(null);
  const productRef = useRef(null);
  const quantityRef = useRef(null);
  const problemRef = useRef(null);
  const descriptionRef = useRef(null);
  const photoInputRef = useRef(null);

  const selectedLine = useMemo(
    () => (order?.lines ?? []).find(line => line.productId === productId) ?? order?.lines?.[0] ?? null,
    [order, productId]
  );
  const maxQuantity = selectedLine?.quantity ?? 1;

  useEffect(() => {
    if (!open || !order) return undefined;
    const controller = new AbortController();
    setLoadingEligibility(true);
    setEligibilityError('');
    setEligibility(null);
    setProductId(order.lines?.[0]?.productId ?? '');
    setQuantity('1');
    setProblemType('FAULTY_PRODUCT');
    setDescription('');
    setPhotos([]);
    setFieldErrors({});
    setSubmitError('');
    keyRef.current = null;

    claimApi.getEligibility(order.id, { signal: controller.signal })
      .then(data => {
        if (!controller.signal.aborted) setEligibility(data);
      })
      .catch(() => {
        if (!controller.signal.aborted) setEligibilityError('Chưa kiểm tra được thời hạn báo lỗi. Vui lòng thử lại.');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadingEligibility(false);
      });
    return () => controller.abort();
  }, [open, order, claimApi]);

  function clearFieldError(field) {
    setFieldErrors(prev => (prev[field] ? { ...prev, [field]: '' } : prev));
  }

  function focusFirstError(errors) {
    if (errors.productId) productRef.current?.focus();
    else if (errors.quantity) quantityRef.current?.focus();
    else if (errors.problemType) problemRef.current?.focus();
    else if (errors.description) descriptionRef.current?.focus();
    else if (errors.photoIds) photoInputRef.current?.focus();
  }

  useEffect(() => {
    if (submitting || !pendingFocusRef.current) return;
    const target = pendingFocusRef.current;
    pendingFocusRef.current = null;
    focusFirstError(target);
  }, [submitting, fieldErrors]);

  function handleChoosePhotos(event) {
    const files = [...(event.target.files ?? [])];
    event.target.value = '';
    if (!files.length) return;
    if (photos.length + files.length > MAX_PHOTOS) {
      setFieldErrors(prev => ({ ...prev, photoIds: `Tối đa ${MAX_PHOTOS} ảnh.` }));
      return;
    }
    if (files.some(file => !ACCEPTED_TYPES.includes(file.type) || file.size < 1 || file.size > PRIVATE_IMAGE_MAX_BYTES)) {
      setFieldErrors(prev => ({ ...prev, photoIds: PHOTO_FORMAT_MESSAGE }));
      return;
    }
    setFieldErrors(prev => ({ ...prev, photoIds: '' }));
    setPhotos(prev => [...prev, ...files.map(file => ({ file, key: globalThis.crypto.randomUUID(), uploadedId: null }))]);
  }

  async function handleSubmit(event) {
    event.preventDefault();
    if (submitting || !order || !eligibility?.eligible) return;

    const errors = {};
    if (!selectedLine) errors.productId = MSG01;
    const rawQty = String(quantity ?? '').trim();
    const parsedQty = Number(rawQty);
    if (!rawQty) {
      errors.quantity = MSG01;
    } else if (!/^\d+$/.test(rawQty) || !Number.isSafeInteger(parsedQty) || parsedQty < 1 || parsedQty > maxQuantity) {
      errors.quantity = `Số lượng phải từ 1 đến ${maxQuantity}.`;
    }
    if (!['FAULTY_PRODUCT', 'WRONG_PRODUCT'].includes(problemType)) {
      errors.problemType = MSG01;
    }
    if (photos.length < 1) {
      errors.photoIds = PHOTO_REQUIRED_MESSAGE;
    }
    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      focusFirstError(errors);
      return;
    }

    setSubmitting(true);
    setSubmitError('');
    setFieldErrors({});
    if (!keyRef.current) keyRef.current = `claim-${order.id}-${globalThis.crypto.randomUUID()}`;
    try {
      const photoIds = [];
      for (const item of photos) {
        if (item.uploadedId) {
          photoIds.push(item.uploadedId);
        } else {
          const uploaded = await imageApi.upload(item.file, { idempotencyKey: item.key });
          item.uploadedId = uploaded.id;
          photoIds.push(uploaded.id);
        }
      }
      const created = await claimApi.submitClaim(
        order.id,
        {
          productId: selectedLine.productId,
          quantity: parsedQty,
          problemType,
          description: description.trim(),
          photoIds
        },
        keyRef.current
      );
      keyRef.current = null;
      onSubmitted?.(created);
    } catch (failure) {
      const deadlineDate = failure?.details?.deadlineDate ?? failure?.deadlineDate;
      if (failure?.code === 'CLAIM_DEADLINE_PASSED' && deadlineDate) {
        setEligibility(prev => ({ ...(prev ?? {}), eligible: false, reason: 'CLAIM_DEADLINE_PASSED', deadlineDate }));
        setSubmitError(productMessage('MSG61', { date: deadlineDate }));
      } else if (failure?.code === 'IMAGE_DIMENSIONS_EXCEEDED') {
        const nextErrors = {
          photoIds: failure?.fieldErrors?.documents || 'Ảnh vượt 4 megapixel. Hãy giảm kích thước ảnh.'
        };
        pendingFocusRef.current = nextErrors;
        setFieldErrors(nextErrors);
      } else if (failure?.code === 'INVALID_PRIVATE_IMAGE') {
        const nextErrors = { photoIds: PHOTO_FORMAT_MESSAGE };
        pendingFocusRef.current = nextErrors;
        setFieldErrors(nextErrors);
      } else if (failure?.code === 'MEDIA_QUOTA_EXCEEDED') {
        const nextErrors = { photoIds: 'Tài khoản đã đạt giới hạn tải ảnh.' };
        pendingFocusRef.current = nextErrors;
        setFieldErrors(nextErrors);
      } else if (failure?.fieldErrors && typeof failure.fieldErrors === 'object' && Object.keys(failure.fieldErrors).length > 0) {
        const nextErrors = { ...failure.fieldErrors };
        if (nextErrors.documents && !nextErrors.photoIds) {
          nextErrors.photoIds = nextErrors.documents;
          delete nextErrors.documents;
        }
        pendingFocusRef.current = nextErrors;
        setFieldErrors(nextErrors);
      } else {
        setSubmitError('Chưa gửi được báo lỗi. Vui lòng kiểm tra ảnh và thử lại.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  const deadlineExpired = eligibility && !eligibility.eligible && eligibility.reason === 'CLAIM_DEADLINE_PASSED';
  const formId = 'report-faulty-product-form';

  return (
    <Dialog
      open={open}
      className="pwc-faulty-dialog"
      onClose={() => { if (!submitting) onClose?.(); }}
      title={`Báo sản phẩm lỗi · Đơn ${order?.code ?? ''}`}
      dismissible={!submitting}
      footer={
        eligibility?.eligible ? (
          <Button type="submit" form={formId} loading={submitting} loadingLabel="Đang gửi…">
            Gửi báo lỗi
          </Button>
        ) : null
      }
    >
      {loadingEligibility && <Notice state="loading" title="Đang kiểm tra điều kiện báo lỗi…" />}
      {eligibilityError && <p className="pwc-shop-alert pwc-shop-alert--error" role="alert">{eligibilityError}</p>}
      {deadlineExpired && (
        <p className="pwc-shop-alert pwc-shop-alert--error" role="alert">
          {productMessage('MSG61', { date: eligibility.deadlineDate })}
        </p>
      )}
      {eligibility?.eligible && (
        <form id={formId} className="pwc-faulty-form" onSubmit={handleSubmit} noValidate aria-busy={submitting || undefined}>
          <p className="pwc-shop-hint">
            Hạn báo lỗi của đơn này đến hết ngày <strong>{eligibility.deadlineDate}</strong>. Cửa hàng chỉ nhận báo sản phẩm lỗi hoặc giao sai sản phẩm.
          </p>
          {submitError && <p className="pwc-shop-alert pwc-shop-alert--error" role="alert">{submitError}</p>}

          <div className="pwc-faulty-field">
            <label className="pwc-faulty-label" htmlFor="faulty-product-select">
              Sản phẩm<RequiredMark />
            </label>
            <select
              ref={productRef}
              id="faulty-product-select"
              className="pwc-shop-field"
              value={selectedLine?.productId ?? ''}
              required
              disabled={submitting}
              aria-invalid={Boolean(fieldErrors.productId)}
              aria-describedby={fieldErrors.productId ? 'faulty-product-error' : undefined}
              onChange={event => {
                setProductId(event.target.value);
                setQuantity('1');
                clearFieldError('productId');
                clearFieldError('quantity');
              }}
            >
              {(order?.lines ?? []).map(line => (
                <option key={line.productId} value={line.productId}>
                  {line.productName} (đã mua: {line.quantity})
                </option>
              ))}
            </select>
            {fieldErrors.productId && <p id="faulty-product-error" className="pwc-faulty-error" role="alert">{fieldErrors.productId}</p>}
          </div>

          <div className="pwc-faulty-field">
            <label className="pwc-faulty-label" htmlFor="faulty-quantity-input">
              Số lượng<RequiredMark />
            </label>
            <div className="pwc-faulty-quantity-row">
              <input
                ref={quantityRef}
                id="faulty-quantity-input"
                className="pwc-shop-field pwc-faulty-quantity-input"
                type="number"
                min={1}
                max={maxQuantity}
                step={1}
                value={quantity}
                required
                disabled={submitting}
                aria-invalid={Boolean(fieldErrors.quantity)}
                aria-describedby={fieldErrors.quantity ? 'faulty-quantity-error faulty-quantity-limit' : 'faulty-quantity-limit'}
                onChange={event => {
                  setQuantity(event.target.value);
                  clearFieldError('quantity');
                }}
              />
              <span id="faulty-quantity-limit" className="pwc-faulty-limit">Tối đa {maxQuantity}</span>
            </div>
            {fieldErrors.quantity && <p id="faulty-quantity-error" className="pwc-faulty-error" role="alert">{fieldErrors.quantity}</p>}
          </div>

          <div className="pwc-faulty-field">
            <label className="pwc-faulty-label" htmlFor="faulty-problem-select">
              Vấn đề<RequiredMark />
            </label>
            <select
              ref={problemRef}
              id="faulty-problem-select"
              className="pwc-shop-field"
              value={problemType}
              required
              disabled={submitting}
              aria-invalid={Boolean(fieldErrors.problemType)}
              aria-describedby={fieldErrors.problemType ? 'faulty-problem-error' : undefined}
              onChange={event => {
                setProblemType(event.target.value);
                clearFieldError('problemType');
              }}
            >
              <option value="FAULTY_PRODUCT">Sản phẩm lỗi</option>
              <option value="WRONG_PRODUCT">Giao sai sản phẩm</option>
            </select>
            {fieldErrors.problemType && <p id="faulty-problem-error" className="pwc-faulty-error" role="alert">{fieldErrors.problemType}</p>}
          </div>

          <div className="pwc-faulty-field">
            <label className="pwc-faulty-label" htmlFor="faulty-description-input">Mô tả</label>
            <textarea
              ref={descriptionRef}
              id="faulty-description-input"
              className="pwc-shop-field pwc-faulty-textarea"
              rows={3}
              maxLength={2000}
              value={description}
              disabled={submitting}
              placeholder="Mô tả tình trạng sản phẩm lỗi hoặc giao sai…"
              aria-invalid={Boolean(fieldErrors.description)}
              aria-describedby={fieldErrors.description ? 'faulty-description-error' : undefined}
              onChange={event => {
                setDescription(event.target.value);
                clearFieldError('description');
              }}
            />
            {fieldErrors.description && <p id="faulty-description-error" className="pwc-faulty-error" role="alert">{fieldErrors.description}</p>}
          </div>

          <div className="pwc-faulty-field">
            <span className="pwc-faulty-label" id="faulty-photos-label">
              Ảnh sản phẩm<RequiredMark />
            </span>
            <p id="faulty-photos-hint" className="pwc-faulty-hint">
              Ít nhất 1 ảnh JPG hoặc PNG, tối đa 5 MB mỗi ảnh (tối đa {MAX_PHOTOS} ảnh).
            </p>
            <div className="pwc-faulty-photo-bar">
              <label className={`pwc-faulty-upload-trigger${submitting ? ' is-disabled' : ''}`}>
                <Plus size={16} aria-hidden="true" />
                <span>Thêm ảnh</span>
                <input
                  ref={photoInputRef}
                  type="file"
                  aria-label="Ảnh sản phẩm"
                  accept="image/jpeg,image/png"
                  multiple
                  disabled={submitting}
                  aria-invalid={Boolean(fieldErrors.photoIds)}
                  aria-describedby={fieldErrors.photoIds ? 'faulty-photos-error faulty-photos-hint' : 'faulty-photos-hint'}
                  onChange={handleChoosePhotos}
                />
              </label>
              <span className="pwc-faulty-photo-count" aria-live="polite">Đã chọn {photos.length} ảnh</span>
            </div>
            {photos.length > 0 && (
              <ul className="pwc-faulty-photo-list">
                {photos.map((photo, index) => (
                  <PhotoPreviewTile
                    key={photo.key}
                    photo={photo}
                    disabled={submitting}
                    onRemove={() => {
                      setPhotos(prev => prev.filter((_, idx) => idx !== index));
                      clearFieldError('photoIds');
                    }}
                  />
                ))}
              </ul>
            )}
            {fieldErrors.photoIds && <p id="faulty-photos-error" className="pwc-faulty-error" role="alert">{fieldErrors.photoIds}</p>}
          </div>
        </form>
      )}
    </Dialog>
  );
}
