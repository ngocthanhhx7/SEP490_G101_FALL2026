import { useEffect, useRef, useState } from 'react';
import { GROOMING_PET_STATUS_LABELS, MSG01 } from '../../constants/grooming-messages.js';
import { PRIVATE_IMAGE_MAX_BYTES } from '../../services/private-image-api.js';
import {
  formatCustomerDeclaration, formatPetSubtitle, formatStaffVnd
} from '../../utils/grooming-staff-format.js';
import { PetGroomingNotesHistory } from '../../components/grooming/PetGroomingNotesHistory.jsx';

const MAX_CHECK_IN_PHOTOS = 10;

const SURCHARGE_CONSENT_METHODS = [
  ['COUNTER_IN_PERSON', 'Xác nhận trực tiếp tại quầy'],
  ['COUNTER_PAPER', 'Phiếu xác nhận ký tại quầy'],
  ['PHONE_VERIFIED', 'Gọi điện / tin nhắn xác nhận với khách'],
  ['CUSTOMER_ONLINE', 'Khách xác nhận trực tuyến']
];

function emptyDraft() {
  return {
    photos: [],
    uploading: false,
    uploadError: '',
    condition: '',
    sitterId: '',
    differs: false,
    surchargeRuleCode: '',
    surchargeReason: '',
    surchargeConsentMethod: 'COUNTER_IN_PERSON',
    surchargeConsent: null
  };
}

function uploadErrorMessage(error) {
  if (error?.code === 'INVALID_PRIVATE_IMAGE') return 'Chỉ nhận ảnh PNG hoặc JPEG tối đa 5 MB.';
  if (error?.code === 'IMAGE_DIMENSIONS_EXCEEDED') return 'Ảnh vượt 4 megapixel. Hãy giảm kích thước ảnh trước khi tải lên.';
  if (error?.code === 'MEDIA_QUOTA_EXCEEDED') return 'Đã đạt giới hạn số ảnh tải lên của tài khoản.';
  if (error?.status === 404 || error?.code === 'PROVIDER_UNAVAILABLE' || error?.code === 'NOT_FOUND') {
    return 'Dịch vụ lưu ảnh hiện chưa bật trên máy chủ.';
  }
  return 'Chưa tải được ảnh. Vui lòng thử lại.';
}

export function StaffGroomingCheckInForm({
  record, busy, refundsReady, api, onChooseCancel, onSubmitted, onError
}) {
  const pets = record.pets ?? [];
  const bookedPets = pets.filter(pet => pet.status === 'BOOKED');
  const [drafts, setDrafts] = useState(() => Object.fromEntries(bookedPets.map(pet => [pet.id, emptyDraft()])));
  const [candidatesByPet, setCandidatesByPet] = useState({});
  const [candidatesLoading, setCandidatesLoading] = useState(false);
  const [fieldErrors, setFieldErrors] = useState({});
  const [submitting, setSubmitting] = useState(false);
  const fileInputs = useRef({});
  const previewUrls = useRef([]);
  const uploadingPets = useRef(new Set());

  useEffect(() => () => {
    for (const url of previewUrls.current) {
      try { globalThis.URL?.revokeObjectURL?.(url); } catch { /* ignore */ }
    }
    previewUrls.current = [];
  }, []);

  useEffect(() => {
    setDrafts(current => {
      const next = {};
      for (const pet of bookedPets) {
        next[pet.id] = current[pet.id] ?? emptyDraft();
      }
      return next;
    });
  }, [record.id, record.version, bookedPets.length]);

  useEffect(() => {
    if (!record?.id || typeof api?.candidates !== 'function' || !bookedPets.length) return undefined;
    let alive = true;
    setCandidatesLoading(true);
    Promise.all(bookedPets.map(async pet => {
      try {
        const list = await api.candidates(record.id, pet.id);
        return [pet.id, Array.isArray(list) ? list : []];
      } catch {
        return [pet.id, []];
      }
    })).then(entries => {
      if (!alive) return;
      const map = Object.fromEntries(entries);
      setCandidatesByPet(map);
      setDrafts(current => {
        const next = { ...current };
        const claimed = new Set(Object.values(next).map(row => row?.sitterId).filter(Boolean));
        for (const [petId, list] of entries) {
          const existing = next[petId] ?? emptyDraft();
          if (!existing.sitterId) {
            const preferred = list.find(item => item.isReserved && !claimed.has(item.sitterId))
              ?? (list.length === 1 && !claimed.has(list[0].sitterId) ? list[0] : null);
            if (preferred) {
              claimed.add(preferred.sitterId);
              next[petId] = { ...existing, sitterId: preferred.sitterId };
            }
          }
        }
        return next;
      });
    }).finally(() => {
      if (alive) setCandidatesLoading(false);
    });
    return () => { alive = false; };
  }, [api, record.id, record.version, bookedPets.map(pet => pet.id).join(',')]);

  function updateDraft(petId, updater) {
    setDrafts(current => {
      const prev = current[petId] ?? emptyDraft();
      const nextValue = typeof updater === 'function' ? updater(prev) : { ...prev, ...updater };
      return { ...current, [petId]: nextValue };
    });
    setFieldErrors(current => {
      if (!current[petId]) return current;
      const copy = { ...current };
      delete copy[petId];
      return copy;
    });
  }

  async function handleFiles(petId, fileList) {
    const files = Array.from(fileList ?? []);
    if (!files.length || typeof api?.uploadPhoto !== 'function' || uploadingPets.current.has(petId)) return;
    const remaining = MAX_CHECK_IN_PHOTOS - (drafts[petId]?.photos.length ?? 0);
    uploadingPets.current.add(petId);
    updateDraft(petId, prev => ({ ...prev, uploading: true, uploadError: '' }));
    const added = [];
    let lastError = '';
    for (const file of files) {
      if (added.length >= remaining) {
        lastError = 'Tối đa 10 ảnh cho mỗi thú cưng. Các ảnh còn lại chưa được tải lên.';
        break;
      }
      if (file.size > PRIVATE_IMAGE_MAX_BYTES || !['image/png', 'image/jpeg'].includes(file.type)) {
        lastError = 'Chỉ nhận ảnh PNG hoặc JPEG tối đa 5 MB.';
        continue;
      }
      try {
        const key = globalThis.crypto?.randomUUID?.() ?? `grm-${Date.now()}-${Math.random().toString(16).slice(2)}`;
        const uploaded = await api.uploadPhoto(file, key);
        const preview = globalThis.URL?.createObjectURL?.(file) ?? null;
        if (preview) previewUrls.current.push(preview);
        added.push({ id: uploaded.id, name: file.name, preview });
      } catch (failure) {
        lastError = uploadErrorMessage(failure);
      }
    }
    updateDraft(petId, prev => ({
      ...prev,
      uploading: false,
      uploadError: lastError,
      photos: [...prev.photos, ...added]
    }));
    uploadingPets.current.delete(petId);
  }

  function removePhoto(petId, photoId) {
    updateDraft(petId, prev => ({
      ...prev,
      photos: prev.photos.filter(item => item.id !== photoId)
    }));
  }

  async function handleSubmit(event) {
    event.preventDefault();
    if (busy || submitting || !refundsReady || typeof api?.checkIn !== 'function') return;
    const errors = {};
    const payloadPets = [];
    const chosenSitters = new Set();

    for (const pet of bookedPets) {
      const draft = drafts[pet.id] ?? emptyDraft();
      const petErr = {};
      const hasSurcharge = draft.differs && Boolean(draft.surchargeRuleCode);
      const refusedSurcharge = hasSurcharge && draft.surchargeConsent === false;

      if (draft.differs && !draft.surchargeRuleCode) {
        petErr.surchargeRuleCode = MSG01;
      }
      if (hasSurcharge && typeof draft.surchargeConsent !== 'boolean') {
        petErr.surchargeConsent = MSG01;
      }

      if (refusedSurcharge) {
        if (Object.keys(petErr).length) {
          errors[pet.id] = petErr;
        } else {
          payloadPets.push({
            petId: pet.id,
            surchargeRuleCode: draft.surchargeRuleCode,
            surchargeConsent: false,
            ...(draft.surchargeReason.trim() ? { surchargeReason: draft.surchargeReason.trim() } : {}),
            ...(draft.surchargeConsentMethod ? { surchargeConsentMethod: draft.surchargeConsentMethod } : {})
          });
        }
        continue;
      }

      if (!draft.photos.length) petErr.photos = MSG01;
      if (!draft.condition.trim()) petErr.condition = MSG01;
      if (!draft.sitterId) petErr.sitterId = MSG01;
      else if (chosenSitters.has(draft.sitterId)) {
        petErr.sitterId = 'Mỗi bé phải được giao cho một người chăm sóc khác nhau.';
      } else {
        chosenSitters.add(draft.sitterId);
      }

      if (Object.keys(petErr).length) {
        errors[pet.id] = petErr;
      } else {
        const surchargeExtras = hasSurcharge ? {
          surchargeRuleCode: draft.surchargeRuleCode,
          surchargeConsent: true,
          ...(draft.surchargeReason.trim() ? { surchargeReason: draft.surchargeReason.trim() } : {}),
          ...(draft.surchargeConsentMethod ? { surchargeConsentMethod: draft.surchargeConsentMethod } : {})
        } : {};
        payloadPets.push({
          petId: pet.id,
          photoIds: draft.photos.map(item => item.id),
          condition: draft.condition.trim(),
          sitterId: draft.sitterId,
          ...surchargeExtras
        });
      }
    }

    if (Object.keys(errors).length) {
      setFieldErrors(errors);
      return;
    }

    setSubmitting(true);
    try {
      const result = await api.checkIn(record.id, {
        expectedVersion: record.version,
        pets: payloadPets
      });
      await onSubmitted(result);
    } catch (failure) {
      onError(failure);
    } finally {
      setSubmitting(false);
    }
  }

  const anyUploading = Object.values(drafts).some(item => item?.uploading);
  const chosenSittersByPet = Object.fromEntries(
    Object.entries(drafts).map(([id, item]) => [id, item?.sitterId ?? ''])
  );

  return <form className="staff-grooming__section staff-grooming__checkin-form" onSubmit={handleSubmit} noValidate>
    <h3>Check-in từng thú</h3>
    <div className="staff-grooming__pet-cards">
      {pets.map(pet => {
        const subtitle = formatPetSubtitle(pet);
        if (pet.status !== 'BOOKED') {
          return <article key={pet.id} className="staff-grooming__pet-card">
            <div className="staff-grooming__pet-card-head">
              <div>
                <strong className="staff-grooming__pet-name">{pet.name}</strong>
                {subtitle && <span className="staff-grooming__pet-subtitle">{subtitle}</span>}
              </div>
              <span className="staff-grooming__pet-state">
                {GROOMING_PET_STATUS_LABELS[pet.status] ?? 'Chưa xác định'}
              </span>
            </div>
          </article>;
        }
        const draft = drafts[pet.id] ?? emptyDraft();
        const err = fieldErrors[pet.id] ?? {};
        const options = pet.surchargeOptions ?? [];
        const selectedSurcharge = options.find(opt => opt.code === draft.surchargeRuleCode) ?? null;
        const candidates = candidatesByPet[pet.id] ?? [];
        const refusedSurcharge = draft.differs && Boolean(draft.surchargeRuleCode) && draft.surchargeConsent === false;
        const takenByOther = new Set(
          Object.entries(chosenSittersByPet)
            .filter(([otherId, sid]) => otherId !== pet.id && sid)
            .map(([, sid]) => sid)
        );
        return <article key={pet.id} className="staff-grooming__pet-card staff-grooming__pet-card--checkin">
          <div className="staff-grooming__pet-card-head">
            <div>
              <strong className="staff-grooming__pet-name">{pet.name}</strong>
              {subtitle && <span className="staff-grooming__pet-subtitle">{subtitle}</span>}
            </div>
            <button
              type="button"
              className="staff-grooming__danger-link"
              disabled={busy || submitting || !refundsReady}
              onClick={() => onChooseCancel(pet)}>
              Huỷ không tính phí
            </button>
          </div>

          <p className="staff-grooming__declaration">
            <strong>Khách khai:</strong> {formatCustomerDeclaration(pet)}
          </p>
          {pet.careNote && (
            <p className="staff-grooming__declaration" style={{ overflowWrap: 'anywhere' }}>
              <strong>Dặn dò của khách</strong> {pet.careNote}
            </p>
          )}

          <PetGroomingNotesHistory
            appointmentId={record.id}
            petId={pet.id}
            initialNotes={pet.groomingNotes}
            totalCount={pet.groomingNotesTotal}
            loadNotesPage={api?.listPetNotes}
            heading="Ghi chú hồ sơ thú cưng từ lần trước:"
            wrapperClassName="staff-grooming__profile-notes"
            badgeClassName="staff-grooming__note-badge"
            buttonClassName="staff-grooming__secondary-btn"
          />

          <div className="staff-grooming__surcharge-box">
            <label className="staff-grooming__checkbox-label">
              <input
                type="checkbox"
                checked={draft.differs}
                disabled={busy || submitting || !options.length}
                onChange={event => updateDraft(pet.id, {
                  differs: event.target.checked,
                  surchargeRuleCode: event.target.checked ? draft.surchargeRuleCode : '',
                  surchargeConsent: null
                })}
              />
              <span>Bé khác khách khai, cần áp dụng phụ phí theo bảng giá</span>
            </label>
            {!options.length && (
              <p className="staff-grooming-resolution__hint">Dịch vụ của bé chưa có mục phụ phí trong bảng giá.</p>
            )}
            {draft.differs && options.length > 0 && <div className="staff-grooming__surcharge-fields">
              <label className="staff-grooming__field">
                <span className="staff-grooming__field-label">Khoản phụ phí theo bảng giá</span>
                <select
                  aria-label={`Phụ phí cho ${pet.name}`}
                  value={draft.surchargeRuleCode}
                  disabled={busy || submitting}
                  onChange={event => updateDraft(pet.id, {
                    surchargeRuleCode: event.target.value,
                    surchargeConsent: null
                  })}>
                  <option value="">Chọn khoản phụ phí trong bảng giá</option>
                  {options.map(opt => (
                    <option key={opt.code} value={opt.code}>
                      {opt.label} (+{formatStaffVnd(opt.amountVnd)})
                    </option>
                  ))}
                </select>
              </label>
              {err.surchargeRuleCode && <p role="alert" className="staff-grooming__field-error">{err.surchargeRuleCode}</p>}

              {selectedSurcharge && <div className="staff-grooming__consent-box">
                <p className="staff-grooming__consent-summary">
                  Phụ phí dự kiến: <strong>+{formatStaffVnd(selectedSurcharge.amountVnd)}</strong>
                  {Number.isSafeInteger(pet.finalPriceVnd) && (
                    <> · Giá bé từ {formatStaffVnd(pet.finalPriceVnd)} lên <strong>{formatStaffVnd(pet.finalPriceVnd + selectedSurcharge.amountVnd)}</strong></>
                  )}
                  {' '}(thanh toán lúc trả thú, chỉ tính khi bé làm xong).
                </p>
                <label className="staff-grooming__field">
                  <span className="staff-grooming__field-label">Lý do phát sinh phụ phí (tuỳ chọn)</span>
                  <input
                    type="text"
                    aria-label={`Lý do phụ phí cho ${pet.name}`}
                    value={draft.surchargeReason}
                    placeholder="Ví dụ: Lông rối dày, cần gỡ rối thêm 20 phút"
                    maxLength={240}
                    disabled={busy || submitting}
                    onChange={event => updateDraft(pet.id, { surchargeReason: event.target.value })}
                  />
                </label>
                <label className="staff-grooming__field">
                  <span className="staff-grooming__field-label">Phương thức xác nhận với khách</span>
                  <select
                    aria-label={`Phương thức xác nhận phụ phí cho ${pet.name}`}
                    value={draft.surchargeConsentMethod}
                    disabled={busy || submitting}
                    onChange={event => updateDraft(pet.id, { surchargeConsentMethod: event.target.value })}>
                    {SURCHARGE_CONSENT_METHODS.map(([methodCode, methodLabel]) => (
                      <option key={methodCode} value={methodCode}>{methodLabel}</option>
                    ))}
                  </select>
                </label>
                <div className="staff-grooming__consent-actions" role="group" aria-label={`Khách đồng ý phụ phí cho ${pet.name}`}>
                  <span className="staff-grooming__field-label">Khách đồng ý?</span>
                  <button
                    type="button"
                    aria-pressed={draft.surchargeConsent === true}
                    className={draft.surchargeConsent === true ? 'staff-grooming__choice-btn staff-grooming__choice-btn--yes' : 'staff-grooming__choice-btn'}
                    disabled={busy || submitting}
                    onClick={() => updateDraft(pet.id, { surchargeConsent: true })}>
                    Có
                  </button>
                  <button
                    type="button"
                    aria-pressed={draft.surchargeConsent === false}
                    className={draft.surchargeConsent === false ? 'staff-grooming__choice-btn staff-grooming__choice-btn--no' : 'staff-grooming__choice-btn'}
                    disabled={busy || submitting}
                    onClick={() => updateDraft(pet.id, { surchargeConsent: false })}>
                    Không
                  </button>
                </div>
                {err.surchargeConsent && <p role="alert" className="staff-grooming__field-error">{err.surchargeConsent}</p>}
                {refusedSurcharge && <p className="staff-grooming-resolution__hint">
                  Bé {pet.name} sẽ được huỷ không tính phí khi xác nhận; các bé khác vẫn tiếp tục làm.
                </p>}
              </div>}
            </div>}
          </div>

          {!refusedSurcharge && <>
            <div className="staff-grooming__field">
              <span className="staff-grooming__field-label">Ảnh check-in (bắt buộc, ít nhất 1 ảnh)</span>
              <div className="staff-grooming__photo-grid">
                {draft.photos.map(photo => (
                  <div key={photo.id} className="staff-grooming__photo-tile">
                    {photo.preview
                      ? <img src={photo.preview} alt={`Ảnh check-in ${pet.name}`} />
                      : <span className="staff-grooming__photo-placeholder">Ảnh đã tải</span>}
                    <button
                      type="button"
                      className="staff-grooming__photo-remove"
                      aria-label={`Xoá ảnh ${photo.name}`}
                      disabled={busy || submitting}
                      onClick={() => removePhoto(pet.id, photo.id)}>
                      ×
                    </button>
                  </div>
                ))}
                <button
                  type="button"
                  className="staff-grooming__photo-add"
                  aria-label={`Thêm ảnh cho ${pet.name}`}
                  disabled={busy || submitting || draft.uploading || draft.photos.length >= MAX_CHECK_IN_PHOTOS}
                  onClick={() => fileInputs.current[pet.id]?.click()}>
                  {draft.uploading ? '…' : '+'}
                </button>
                <input
                  ref={node => { fileInputs.current[pet.id] = node; }}
                  type="file"
                  accept="image/png,image/jpeg"
                  multiple
                  hidden
                  onChange={event => {
                    handleFiles(pet.id, event.target.files);
                    event.target.value = '';
                  }}
                />
              </div>
              {draft.uploadError && <p role="alert" className="staff-grooming__field-error">{draft.uploadError}</p>}
              {err.photos && <p role="alert" className="staff-grooming__field-error">{err.photos}</p>}
            </div>

            <label className="staff-grooming__field">
              <span className="staff-grooming__field-label">Tình trạng so với khách khai (bắt buộc)</span>
              <textarea
                rows={3}
                maxLength={2000}
                value={draft.condition}
                disabled={busy || submitting}
                placeholder="Ghi tình trạng lông, da, hành vi và mức độ hợp tác thực tế của bé..."
                onChange={event => updateDraft(pet.id, { condition: event.target.value })}
              />
              {err.condition && <p role="alert" className="staff-grooming__field-error">{err.condition}</p>}
            </label>

            <label className="staff-grooming__field">
              <span className="staff-grooming__field-label">Giao cho (bắt buộc)</span>
              <select
                aria-label={`Giao cho cho ${pet.name}`}
                value={draft.sitterId}
                disabled={busy || submitting || candidatesLoading}
                onChange={event => updateDraft(pet.id, { sitterId: event.target.value })}>
                <option value="">{candidatesLoading ? 'Đang tải danh sách người chăm sóc…' : 'Chọn người chăm sóc'}</option>
                {candidates.map(candidate => (
                  <option
                    key={candidate.sitterId}
                    value={candidate.sitterId}
                    disabled={takenByOther.has(candidate.sitterId)}>
                    {candidate.name}{candidate.isReserved ? ' (đã giữ chỗ)' : ''}{takenByOther.has(candidate.sitterId) ? ' — đã chọn cho bé khác' : ''}
                  </option>
                ))}
              </select>
              <span className="staff-grooming-resolution__hint">
                Chỉ người biết tắm và cắt tỉa, đang trong ca ở cửa hàng và không làm bé nào khác giờ này. Mỗi bé một người.
              </span>
              {err.sitterId && <p role="alert" className="staff-grooming__field-error">{err.sitterId}</p>}
            </label>
          </>}
        </article>;
      })}
    </div>

    <div className="staff-grooming__checkin-submit">
      <button
        type="submit"
        className="staff-grooming__primary-btn"
        disabled={busy || submitting || anyUploading || !refundsReady}>
        {submitting ? 'Đang check-in…' : 'Check-in và giao việc'}
      </button>
    </div>
  </form>;
}
