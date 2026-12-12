import { useEffect, useRef, useState } from 'react';
import {
  GROOMING_NO_SHOW_GRACE_MINUTES, GROOMING_PET_STATUS_LABELS, GROOMING_PICKUP_LEAD_MINUTES,
  GROOMING_REFUND_STATUS_LABELS, GROOMING_STAFF_STATUS_LABELS, msg163
} from '../../constants/grooming-messages.js';
import { bookingMoney } from '../../utils/booking-presentation.js';
import {
  formatCustomerDeclaration, formatDistanceKm, formatPetSubtitle, formatStaffPhone, formatStaffVnd,
  formatVietnamDateShort, formatVietnamShortDateTime, formatVietnamTime
} from '../../utils/grooming-staff-format.js';
import { formatVietnamDateTime } from '../../utils/system-settings-format.js';
import { CounterProfileCorrection } from './CounterProfileCorrection.jsx';
import { StaffGroomingCheckInForm } from './StaffGroomingCheckInForm.jsx';
import { StaffGroomingHandBackPanel } from './StaffGroomingHandBackPanel.jsx';
import { PetGroomingNotesHistory } from '../../components/grooming/PetGroomingNotesHistory.jsx';
import { PaymentReceiptModal } from '../../components/common/PaymentReceiptModal.jsx';

const SURCHARGE_METHOD_LABELS = {
  AT_COUNTER: 'Tại quầy',
  PHONE_CALL: 'Gọi điện',
  ZALO_OR_SMS: 'Zalo / SMS',
  ONLINE_PORTAL: 'Trực tuyến'
};

export function resolveDisplayStatus(doc) {
  if (doc?.displayStatus) return doc.displayStatus;
  if (doc?.status === 'BOOKED') return 'NOT_ARRIVED';
  return doc?.status ?? 'NOT_ARRIVED';
}

export function canShowNoShow(doc) {
  if (!doc) return false;
  if (typeof doc.canShowNoShowAction === 'boolean') return doc.canShowNoShowAction;
  return doc.status === 'BOOKED' && !doc.checkInAt && !doc.pickedUpAt
    && (doc.pets ?? []).every(pet => ['BOOKED', 'CANCELLED_NO_CHARGE'].includes(pet.status) && !pet.assignedSitterId);
}

function vietnamIsoDate(instant) {
  const ms = Date.parse(instant ?? '');
  if (!Number.isFinite(ms)) return null;
  return new Date(ms + 7 * 3600000).toISOString().slice(0, 10);
}

export function canShowShopCancel(doc) {
  if (!doc) return false;
  if (typeof doc.canShopCancel === 'boolean') return doc.canShopCancel;
  if (!canShowNoShow(doc)) return false;
  const hasBookedPet = (doc.pets ?? []).some(pet => pet.status === 'BOOKED');
  if (!hasBookedPet) return false;
  if (doc.localDate && doc.serverNow) {
    const today = vietnamIsoDate(doc.serverNow);
    if (today && doc.localDate < today) return false;
  }
  return true;
}

export function canMarkNoShowNow(doc) {
  if (!canShowNoShow(doc)) return false;
  if (typeof doc.canMarkNoShow === 'boolean') return doc.canMarkNoShow;
  const startMs = Date.parse(doc.startAt ?? '');
  const nowMs = doc.serverNow ? Date.parse(doc.serverNow) : Date.now();
  return Number.isFinite(startMs) && Number.isFinite(nowMs)
    && nowMs >= startMs + GROOMING_NO_SHOW_GRACE_MINUTES * 60000;
}

export function canShowPickup(doc) {
  if (!doc) return false;
  if (typeof doc.canShowPickupAction === 'boolean') return doc.canShowPickupAction;
  return Boolean(doc.hasPickup || doc.pickup) && doc.status === 'BOOKED' && !doc.checkInAt && !doc.pickedUpAt && !doc.pickup?.pickedUpAt;
}

export function canMarkPickedUpNow(doc) {
  if (!canShowPickup(doc)) return false;
  if (typeof doc.canMarkPickedUp === 'boolean') return doc.canMarkPickedUp;
  const startMs = Date.parse(doc.startAt ?? '');
  const nowMs = doc.serverNow ? Date.parse(doc.serverNow) : Date.now();
  return Number.isFinite(startMs) && Number.isFinite(nowMs)
    && nowMs >= startMs - GROOMING_PICKUP_LEAD_MINUTES * 60000;
}

function noShowEligibleTime(doc) {
  if (doc?.noShowEligibleAt) return formatVietnamTime(doc.noShowEligibleAt);
  const startMs = Date.parse(doc?.startAt ?? '');
  if (!Number.isFinite(startMs)) return '';
  return formatVietnamTime(new Date(startMs + GROOMING_NO_SHOW_GRACE_MINUTES * 60000).toISOString());
}

function pickupEligibleTime(doc) {
  if (doc?.pickupEligibleAt) return formatVietnamTime(doc.pickupEligibleAt);
  const startMs = Date.parse(doc?.startAt ?? '');
  if (!Number.isFinite(startMs)) return '';
  return formatVietnamTime(new Date(startMs - GROOMING_PICKUP_LEAD_MINUTES * 60000).toISOString());
}

function CheckInPhotoGallery({ appointmentId, photoIds, readPhoto }) {
  const [urls, setUrls] = useState({});
  useEffect(() => {
    if (!appointmentId || !photoIds?.length || typeof readPhoto !== 'function') return undefined;
    let alive = true;
    const controller = new AbortController();
    const created = [];
    Promise.all(photoIds.map(async id => {
      try {
        const res = await readPhoto(appointmentId, id, { signal: controller.signal });
        const url = globalThis.URL?.createObjectURL?.(res.blob);
        if (url) created.push(url);
        return [id, url];
      } catch {
        return [id, null];
      }
    })).then(entries => {
      if (alive) setUrls(Object.fromEntries(entries.filter(([, url]) => Boolean(url))));
    });
    return () => {
      alive = false;
      controller.abort();
      for (const url of created) {
        try { globalThis.URL?.revokeObjectURL?.(url); } catch { /* ignore */ }
      }
    };
  }, [appointmentId, photoIds?.join(','), readPhoto]);

  if (!photoIds?.length) return null;
  return <div className="staff-grooming__photo-list" aria-label="Ảnh lúc check-in">
    {photoIds.map((id, index) => (
      <div key={id} className="staff-grooming__photo-tile staff-grooming__photo-tile--readonly">
        {urls[id]
          ? <img src={urls[id]} alt={`Ảnh check-in ${index + 1}`} />
          : <span className="staff-grooming__photo-placeholder">Ảnh #{index + 1}</span>}
      </div>
    ))}
  </div>;
}

function statusSummaryCopy(statusKey, doc) {
  const pets = doc.pets ?? [];
  const inProgressCount = pets.filter(pet => pet.status === 'IN_PROGRESS').length;
  const readyCount = pets.filter(pet => ['READY', 'STOPPED'].includes(pet.status)).length;
  switch (statusKey) {
    case 'IN_PROGRESS':
      return {
        title: 'Đang làm dịch vụ',
        body: `Hiện có ${inProgressCount} thú đang được chăm sóc tại cửa hàng (${readyCount}/${pets.length} thú đã hoàn tất).`
      };
    case 'READY_FOR_HANDBACK':
      return {
        title: 'Sẵn sàng trả thú và thu tiền',
        body: `Tất cả ${readyCount} thú đã hoàn tất dịch vụ tại cửa hàng và đang chờ trả thú, thu tiền.`
      };
    case 'HANDED_BACK_PAID':
      return {
        title: 'Đã trả thú và thanh toán đủ',
        body: doc.handedBackAt
          ? `Đã trả thú lúc ${formatVietnamDateTime(doc.handedBackAt)} và đã ghi nhận đủ thanh toán.`
          : 'Lịch hẹn đã hoàn tất trả thú và thanh toán đủ.'
      };
    case 'NOT_PAID':
      return {
        title: 'Đã trả thú — còn tiền chưa thu',
        body: `${doc.handedBackAt ? `Đã trả thú lúc ${formatVietnamDateTime(doc.handedBackAt)}. ` : ''}${Number.isSafeInteger(doc.remainingDueVnd) && doc.remainingDueVnd > 0 ? `Còn ${formatStaffVnd(doc.remainingDueVnd)} chưa thu.` : 'Còn khoản tiền chưa thu đủ.'} Khách tạm không đặt được lịch mới cho đến khi thanh toán đủ.`
      };
    case 'NO_SHOW':
      return {
        title: 'Khách không đến (No-show)',
        body: `${doc.noShowAt ? `Đã ghi nhận khách không đến lúc ${formatVietnamDateTime(doc.noShowAt)}. ` : 'Đã ghi nhận khách không đến. '}Các khung giờ đã giữ được nhả lại. Theo chính sách hiện hành, lịch đã trả tại quầy không được hoàn tiền khi khách không đến.`
      };
    case 'CLOSED_NO_CHARGE':
      return {
        title: 'Đã đóng không thu tiền',
        body: 'Lịch hẹn đã đóng và không thu phí khách hàng.'
      };
    case 'CANCELLED':
      return {
        title: 'Lịch hẹn đã huỷ',
        body: 'Lịch hẹn đã được huỷ và các chỗ đã giữ đã được nhả.'
      };
    default:
      return null;
  }
}

export function StaffGroomingDetailPanel({
  record, api, activeRefunds, busy, action, choices, sitterId, called, reason, reasonError = '', pickupState,
  canMarkNoShowApi, canShopCancelApi = true, canMarkPickedUpApi, canCheckInApi, paymentCancelled = false, onClearCancel,
  onChoose, onSitterChange, onCalledChange, onReasonChange,
  onPickupStateChange, onSaveAction, onCloseAction, onMarkNoShow, onMarkPickedUp,
  onCheckInSuccess, onCheckInError, onHandBackUpdated, onHandBackError, onRetryRefunds, onCounterCorrected
}) {
  const shopCancelReasonRef = useRef(null);
  const [receiptOpen, setReceiptOpen] = useState(false);
  useEffect(() => {
    setReceiptOpen(false);
  }, [record?.id]);
  useEffect(() => {
    if (action?.type === 'shop-cancel' && reasonError) {
      shopCancelReasonRef.current?.focus();
    }
  }, [action?.type, reasonError]);
  const displayStatus = resolveDisplayStatus(record);
  const statusLabel = GROOMING_STAFF_STATUS_LABELS[displayStatus] ?? 'Chưa xác định';
  const pets = record.pets ?? [];
  const petCount = record.petCount ?? pets.length;
  const bookedPets = pets.filter(pet => pet.status === 'BOOKED');
  const showNoShow = canShowNoShow(record) && canMarkNoShowApi;
  const allowNoShow = showNoShow && canMarkNoShowNow(record);
  const showShopCancel = canShowShopCancel(record) && canShopCancelApi;
  const showPickupBtn = canShowPickup(record) && canMarkPickedUpApi;
  const allowPickup = showPickupBtn && canMarkPickedUpNow(record);
  const showCheckInForm = displayStatus === 'NOT_ARRIVED' && canCheckInApi && Boolean(record.canCheckIn);
  const showHandBackPanel = !['NOT_ARRIVED', 'CHECKED_IN'].includes(displayStatus)
    && typeof api?.handBackSummary === 'function'
    && (Boolean(record.canOpenHandBack)
      || ['READY_FOR_HANDBACK', 'NOT_PAID', 'HANDED_BACK_PAID', 'CLOSED_NO_CHARGE'].includes(displayStatus));
  const eligibleHm = noShowEligibleTime(record);
  const pickupHm = pickupEligibleTime(record);
  const slotDateLabel = record.localDate ? formatVietnamDateShort(record.localDate) : '';
  const slotTimeLabel = record.startLocalTime || formatVietnamTime(record.startAt);
  const allExcept = petId => pets.every(pet => pet.id === petId || pet.status === 'CANCELLED_NO_CHARGE');
  const summaryCopy = statusSummaryCopy(displayStatus, record);
  const refundsReady = activeRefunds.status === 'success';
  const pickupInfo = record.pickup ?? (record.hasPickup ? { pickedUpAt: record.pickedUpAt ?? null } : null);

  return <section className="staff-grooming__detail-card" aria-label="Chi tiết lịch tại cửa hàng">
    <div className="staff-grooming__detail-header">
      <div className="staff-grooming__detail-title-group">
        <p className="staff-grooming__detail-meta">
          <span>{record.code}</span>
          {' · '}
          <time dateTime={record.startAt}>
            {slotTimeLabel && slotDateLabel ? `${slotTimeLabel} ${slotDateLabel}` : formatVietnamDateTime(record.startAt)}
          </time>
        </p>
        <h2>{record.customerName ? record.customerName : `${record.code} — ${statusLabel}`}</h2>
      </div>
      <div className="staff-grooming__detail-header-actions">
        <button
          type="button"
          className="staff-grooming__secondary-btn"
          onClick={() => setReceiptOpen(true)}>
          Xem &amp; In phiếu thu
        </button>
        <span className={`staff-grooming-status staff-grooming-status--${displayStatus}`}>
          {statusLabel}
        </span>
      </div>
    </div>

    <dl className="staff-grooming__summary-strip">
      <div>
        <dt>Số điện thoại</dt>
        <dd>{formatStaffPhone(record.customerPhone)}</dd>
      </div>
      <div>
        <dt>Đặt lúc</dt>
        <dd>{record.bookedAt ? formatVietnamShortDateTime(record.bookedAt) : '—'}</dd>
      </div>
      <div>
        <dt>Số thú</dt>
        <dd>{petCount}</dd>
      </div>
      <div>
        <dt>Giá cuối đã báo</dt>
        <dd>{formatStaffVnd(record.pricingTotalVnd)}</dd>
      </div>
    </dl>

    {record.counterCheckoutId && <CounterProfileCorrection key={record.counterCheckoutId}
      receiptId={record.counterCheckoutId} refundScope="cả giỏ"
      onCorrected={onCounterCorrected} />}

    {displayStatus === 'NOT_ARRIVED' && <>
      {pickupInfo && <div className="staff-grooming__pickup-box">
        <div className="staff-grooming__pickup-header">
          <h3>Đón tận nhà</h3>
          <span className={`staff-grooming__pill ${pickupInfo.pickedUpAt ? 'staff-grooming__pill--ok' : 'staff-grooming__pill--warn'}`}>
            {pickupInfo.pickedUpAt ? 'Đã đón' : 'Chưa đón'}
          </span>
        </div>
        {pickupInfo.addressText && <p className="staff-grooming__pickup-address">{pickupInfo.addressText}</p>}
        <p className="staff-grooming__pickup-meta">
          {formatDistanceKm(pickupInfo.distanceMeters) ? `Quãng đường: ${formatDistanceKm(pickupInfo.distanceMeters)}` : 'Lịch có đăng ký đưa đón tận nhà'}
          {Number.isSafeInteger(pickupInfo.feeVnd) ? ` · Phí đón: ${formatStaffVnd(pickupInfo.feeVnd)}` : ''}
          {pickupInfo.pickedUpAt ? ` · Đã đón lúc ${formatVietnamTime(pickupInfo.pickedUpAt)}` : ''}
        </p>
        {showPickupBtn && <div className="staff-grooming__pickup-actions">
          {allowPickup && <button
            type="button"
            className="staff-grooming__primary-btn"
            disabled={busy || !refundsReady}
            onClick={() => onMarkPickedUp(record)}>
            Đã đón
          </button>}
          <span className="staff-grooming-resolution__hint">
            {allowPickup
              ? 'Ghi nhận thú đã được đón từ nhà khách để chuẩn bị check-in.'
              : pickupHm
                ? `Ghi nhận đón từ ${pickupHm} (2 giờ trước giờ hẹn).`
                : 'Chỉ ghi nhận đón từ 2 giờ trước giờ hẹn.'}
          </span>
        </div>}
      </div>}

      {showCheckInForm
        ? <StaffGroomingCheckInForm
          key={`${record.id}:${record.version}`}
          record={record}
          busy={busy}
          refundsReady={refundsReady}
          api={api}
          onChooseCancel={pet => onChoose('cancel', pet)}
          onSubmitted={onCheckInSuccess}
          onError={onCheckInError}
        />
        : <div className="staff-grooming__section">
          <h3>Danh sách thú</h3>
          <div className="staff-grooming__pet-cards">
            {pets.map(pet => {
              const subtitle = formatPetSubtitle(pet);
              const canCancelPet = ['BOOKED', 'CHECKED_IN'].includes(pet.status) && !pet.assignedSitterId;
              return <article key={pet.id} className="staff-grooming__pet-card">
                <div className="staff-grooming__pet-card-head">
                  <div>
                    <strong className="staff-grooming__pet-name">{pet.name}</strong>
                    {pet.careNote && <p style={{ overflowWrap: 'anywhere' }}><strong>Dặn dò của khách</strong> {pet.careNote}</p>}
                    {subtitle && <span className="staff-grooming__pet-subtitle">{subtitle}</span>}
                  </div>
                  {canCancelPet && pets.length > 1 && <button
                    type="button"
                    className="staff-grooming__danger-link"
                    disabled={busy || !refundsReady}
                    onClick={() => onChoose('cancel', pet)}>
                    Huỷ không tính phí
                  </button>}
                </div>
                <p className="staff-grooming__declaration">
                  <strong>Khách khai:</strong> {formatCustomerDeclaration(pet)}
                </p>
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
              </article>;
            })}
          </div>
        </div>}

      {(showNoShow || showShopCancel) && <div className="staff-grooming__noshow-box">
        <h3>Khách chưa đến</h3>
        {showNoShow && record.counterPaid && <p id="staff-grooming-no-show-policy" className="staff-grooming-resolution__hint">
          Lịch đã trả trước tại quầy. Khách không đến sẽ không được hoàn tiền.
        </p>}
        <div className="staff-grooming__noshow-actions">
          {showNoShow && <button
            type="button"
            className="staff-grooming-resolution__noshow-btn"
            aria-describedby={record.counterPaid ? 'staff-grooming-no-show-policy' : undefined}
            disabled={busy || !refundsReady || !allowNoShow}
            onClick={() => onMarkNoShow(record)}>
            Ghi khách không đến
          </button>}
          {showShopCancel && <button
            type="button"
            className="staff-grooming__secondary-btn"
            disabled={busy || !refundsReady}
            onClick={() => onChoose('shop-cancel', null)}>
            Cửa hàng huỷ lịch
          </button>}
        </div>
        <p className="staff-grooming-resolution__hint">
          {showNoShow && !allowNoShow && eligibleHm
            ? `Ghi được từ ${eligibleHm}. Chỉ ghi nhận khách không đến từ 30 phút sau đầu khung giờ.`
            : showNoShow
              ? 'Đã qua mốc 30 phút kể từ đầu khung giờ. Ghi khách không đến sẽ nhả chỗ đã giữ.'
              : 'Lịch đã đón thú hoặc không còn đủ điều kiện ghi khách không đến.'}
        </p>
      </div>}
    </>}

    {displayStatus === 'CHECKED_IN' && <div className="staff-grooming__section">
      <h3>Check-in từng thú</h3>
      <div className="staff-grooming__pet-cards">
        {pets.map(pet => {
          const subtitle = formatPetSubtitle(pet);
          const canCancelPet = ['BOOKED', 'CHECKED_IN'].includes(pet.status) && !pet.assignedSitterId;
          const canAssignOrReassign = record.status === 'CHECKED_IN' && pet.status === 'CHECKED_IN';
          const assigningThisPet = action?.type === 'assign' && action.pet.id === pet.id;
          return <article key={pet.id} className="staff-grooming__pet-card staff-grooming__pet-card--checkin">
            <div className="staff-grooming__pet-card-head">
              <div>
                <strong className="staff-grooming__pet-name">{pet.name}</strong>
                {pet.careNote && <p style={{ overflowWrap: 'anywhere' }}><strong>Dặn dò của khách</strong> {pet.careNote}</p>}
                {subtitle && <span className="staff-grooming__pet-subtitle">{subtitle}</span>}
              </div>
              {canCancelPet
                ? <button
                  type="button"
                  className="staff-grooming__danger-link"
                  disabled={busy || !refundsReady}
                  onClick={() => onChoose('cancel', pet)}>
                  Huỷ không tính phí
                </button>
                : <span className="staff-grooming__pet-state">
                  {GROOMING_PET_STATUS_LABELS[pet.status] ?? 'Chưa xác định'}
                </span>}
            </div>
            <p className="staff-grooming__declaration">
              <strong>Khách khai:</strong> {formatCustomerDeclaration(pet)}
            </p>
            {pet.checkInPhotos?.length > 0 && (
              <CheckInPhotoGallery appointmentId={record.id} photoIds={pet.checkInPhotos} readPhoto={api?.readPhoto} />
            )}
            {(pet.checkInCondition || pet.confirmedDifficulty) && <p className="staff-grooming__checkin-note">
              <strong>Tình trạng thực tế:</strong>{' '}
              {[pet.checkInCondition, pet.confirmedDifficulty].filter(Boolean).join(' · ')}
            </p>}
            {Number.isSafeInteger(pet.surchargeVnd) && pet.surchargeVnd > 0 && <div className="staff-grooming__surcharge-note">
              <p>
                <strong>Phụ phí:</strong> {pet.surchargeLabel ? `${pet.surchargeLabel} · ` : ''}+{formatStaffVnd(pet.surchargeVnd)}
                {pet.surchargeConsent === true ? ' (Khách đã đồng ý)' : pet.surchargeConsent === false ? ' (Khách không đồng ý)' : ''}
              </p>
              {(Number.isSafeInteger(pet.surchargeBeforeVnd) && Number.isSafeInteger(pet.surchargeAfterVnd)) && (
                <p className="staff-grooming-resolution__meta">
                  Giá bé: {formatStaffVnd(pet.surchargeBeforeVnd)} → {formatStaffVnd(pet.surchargeAfterVnd)}
                  {pet.surchargeConsentMethod ? ` · Xác nhận: ${SURCHARGE_METHOD_LABELS[pet.surchargeConsentMethod] ?? pet.surchargeConsentMethod}` : ''}
                  {pet.surchargeConsentAt ? ` · ${formatVietnamShortDateTime(pet.surchargeConsentAt)}` : ''}
                </p>
              )}
              {pet.surchargeReason && (
                <p className="staff-grooming-resolution__meta">Lý do: {pet.surchargeReason}</p>
              )}
            </div>}
            <PetGroomingNotesHistory
              appointmentId={record.id}
              petId={pet.id}
              initialNotes={pet.groomingNotes}
              totalCount={pet.groomingNotesTotal}
              loadNotesPage={api?.listPetNotes}
              heading="Ghi chú hồ sơ thú cưng:"
              wrapperClassName="staff-grooming__profile-notes"
              badgeClassName="staff-grooming__note-badge"
              buttonClassName="staff-grooming__secondary-btn"
            />
            <div className="staff-grooming__assign-area">
              <span className="staff-grooming__field-label">Giao cho</span>
              {pet.assignedSitterId && !assigningThisPet && <div className="staff-grooming__assigned-row">
                <p className="staff-grooming__assigned-value">
                  {pet.assignedSitterName ?? 'Đã có nhân viên phụ trách'}
                </p>
                {canAssignOrReassign && typeof api?.candidates === 'function' && <button
                  type="button"
                  className="staff-grooming__secondary-btn"
                  disabled={busy || !refundsReady}
                  onClick={() => onChoose('assign', pet)}>
                  Đổi người
                </button>}
              </div>}
              {assigningThisPet && <div className="staff-grooming__inline-assign">
                <label>
                  <span className="staff-grooming__sr-label">Chọn Pet Sitter đủ điều kiện</span>
                  <select value={sitterId} onChange={event => onSitterChange(event.target.value)} disabled={busy}>
                    <option value="">Chọn người chăm sóc</option>
                    {choices.map(candidate => (
                      <option key={candidate.sitterId} value={candidate.sitterId}>{candidate.name}</option>
                    ))}
                  </select>
                </label>
                <p className="staff-grooming-resolution__hint">
                  Chỉ người biết tắm và cắt tỉa, đang trong ca ở cửa hàng và không làm bé nào khác giờ này. Mỗi bé một người.
                </p>
                <div className="staff-grooming__inline-actions">
                  <button
                    type="button"
                    className="staff-grooming__primary-btn"
                    disabled={busy || !refundsReady || !sitterId}
                    onClick={onSaveAction}>
                    Xác nhận phân công
                  </button>
                  <button type="button" className="staff-grooming__secondary-btn" disabled={busy} onClick={onCloseAction}>
                    Đóng
                  </button>
                </div>
              </div>}
              {!pet.assignedSitterId && !assigningThisPet && (
                canAssignOrReassign
                  ? <div className="staff-grooming__assign-trigger">
                    <button
                      type="button"
                      className="staff-grooming__primary-btn"
                      disabled={busy || !refundsReady}
                      onClick={() => onChoose('assign', pet)}>
                      Giao nhân viên
                    </button>
                    <span className="staff-grooming-resolution__hint">
                      Chọn Pet Sitter đủ kỹ năng grooming cho bé lúc check-in.
                    </span>
                  </div>
                  : <p className="staff-grooming-resolution__hint">Không cần phân công thêm.</p>
              )}
            </div>
          </article>;
        })}
      </div>
    </div>}

    {!['NOT_ARRIVED', 'CHECKED_IN'].includes(displayStatus) && <>
      {summaryCopy && <div className="staff-grooming__status-summary">
        <h3>{summaryCopy.title}</h3>
        <p>{summaryCopy.body}</p>
      </div>}
      {showHandBackPanel && <StaffGroomingHandBackPanel
        key={`${record.id}:${record.version}`}
        record={record}
        api={api}
        busy={busy}
        paymentCancelled={paymentCancelled}
        onClearCancel={onClearCancel}
        onUpdated={onHandBackUpdated}
        onError={onHandBackError}
      />}
      <div className="staff-grooming__section">
        <h3>Thú cưng trong lịch</h3>
        <ul className="staff-grooming__pet-summary-list">
          {pets.map(pet => {
            const subtitle = formatPetSubtitle(pet);
            const canCancelPet = ['BOOKED', 'CHECKED_IN'].includes(pet.status) && !pet.assignedSitterId
              && ['BOOKED', 'CHECKED_IN'].includes(record.status);
            const canAssignPet = record.status === 'CHECKED_IN' && pet.status === 'CHECKED_IN';
            return <li key={pet.id} className="staff-grooming__pet-summary-item">
              <div>
                <strong className="staff-grooming__pet-name">{pet.name}</strong>
                {pet.careNote && <p style={{ overflowWrap: 'anywhere' }}><strong>Dặn dò của khách</strong> {pet.careNote}</p>}
                {subtitle && <span className="staff-grooming__pet-subtitle">{subtitle}</span>}
                <p className="staff-grooming-resolution__hint">
                  {GROOMING_PET_STATUS_LABELS[pet.status] ?? 'Chưa xác định'}
                  {pet.assignedSitterId ? ` · Phụ trách: ${pet.assignedSitterName ?? 'Đã phân công'}` : ''}
                </p>
                {pet.stopReason && <p className="staff-grooming-resolution__hint">Lý do dừng: {pet.stopReason}</p>}
              </div>
              {(canAssignPet || canCancelPet) && <div className="staff-grooming__inline-actions">
                {canAssignPet && <button
                  type="button"
                  className="staff-grooming__secondary-btn"
                  disabled={busy || !refundsReady}
                  onClick={() => onChoose('assign', pet)}>
                  {pet.assignedSitterId ? 'Đổi người' : 'Giao nhân viên'}
                </button>}
                {canCancelPet && <button
                  type="button"
                  className="staff-grooming__danger-link"
                  disabled={busy || !refundsReady}
                  onClick={() => onChoose('cancel', pet)}>
                  Huỷ không tính phí
                </button>}
              </div>}
            </li>;
          })}
        </ul>
      </div>
    </>}

    {action?.type === 'assign' && displayStatus !== 'CHECKED_IN' && <div className="staff-grooming__action-box day-off-review__actions">
      <h3>Phân công grooming tại check-in — {action.pet.name}</h3>
      <label>Chọn Pet Sitter đủ điều kiện
        <select value={sitterId} onChange={event => onSitterChange(event.target.value)}>
          <option value="">Chọn người chăm sóc</option>
          {choices.map(candidate => <option key={candidate.sitterId} value={candidate.sitterId}>{candidate.name}</option>)}
        </select>
      </label>
      <div>
        <button type="button" className="staff-grooming__primary-btn" disabled={busy || !refundsReady || !sitterId} onClick={onSaveAction}>
          Xác nhận phân công
        </button>
        <button type="button" className="staff-grooming__secondary-btn" onClick={onCloseAction}>Đóng</button>
      </div>
    </div>}

    {action?.type === 'shop-cancel' && <div className="staff-grooming__action-box day-off-review__actions">
      <h3>Cửa hàng huỷ lịch</h3>
      <p className="staff-grooming__unpaid-warning">{msg163(record.customerName || record.code, slotTimeLabel)}</p>
      {bookedPets.length > 1 && (
        <p className="staff-grooming-resolution__hint">
          Huỷ toàn bộ lịch hẹn ({bookedPets.length} thú: {bookedPets.map(pet => pet.name).join(', ')}).
        </p>
      )}
      <label htmlFor="staff-grooming-shop-cancel-reason">Lý do hủy
        <textarea
          ref={shopCancelReasonRef}
          id="staff-grooming-shop-cancel-reason"
          value={reason}
          maxLength={1000}
          rows={3}
          aria-required="true"
          aria-invalid={reasonError ? 'true' : undefined}
          aria-describedby={reasonError ? 'staff-grooming-shop-cancel-reason-error' : undefined}
          onChange={event => onReasonChange(event.target.value)}
        />
      </label>
      {reasonError && (
        <p id="staff-grooming-shop-cancel-reason-error" className="staff-grooming__field-error" role="alert">
          {reasonError}
        </p>
      )}
      {record.hasPickup && <label>Trạng thái đón thú
        <select value={pickupState} onChange={event => onPickupStateChange(event.target.value)}>
          <option value="">Chọn trạng thái đã xác minh</option>
          <option value="NOT_DEPARTED">Chưa xuất phát, chưa đón thú — hoàn phí đón</option>
          <option value="DEPARTED">Đã xuất phát hoặc đã đón — giữ phí đón</option>
        </select>
      </label>}
      <div>
        <button
          type="button"
          className="staff-grooming__primary-btn"
          disabled={busy || !refundsReady || (record.hasPickup && !pickupState)}
          onClick={onSaveAction}>
          Xác nhận huỷ lịch
        </button>
        <button type="button" className="staff-grooming__secondary-btn" onClick={onCloseAction}>Đóng</button>
      </div>
    </div>}

    {action?.type === 'cancel' && <div className="staff-grooming__action-box day-off-review__actions">
      <h3>{`Hủy miễn phí cho ${action.pet.name}`}</h3>
      <label className="staff-grooming__checkbox-label">
        <input type="checkbox" checked={called} onChange={event => onCalledChange(event.target.checked)} />
        <span>Tôi xác nhận đã gọi cho khách hàng</span>
      </label>
      <label>Lý do hủy
        <textarea value={reason} maxLength={1000} rows={3} onChange={event => onReasonChange(event.target.value)} />
      </label>
      {record.hasPickup && allExcept(action.pet.id) && <label>Trạng thái đón thú
        <select value={pickupState} onChange={event => onPickupStateChange(event.target.value)}>
          <option value="">Chọn trạng thái đã xác minh</option>
          <option value="NOT_DEPARTED">Chưa xuất phát, chưa đón thú — hoàn phí đón</option>
          <option value="DEPARTED">Đã xuất phát hoặc đã đón — giữ phí đón</option>
        </select>
      </label>}
      <div>
        <button
          type="button"
          className="staff-grooming__primary-btn"
          disabled={busy || !refundsReady || !called || !reason.trim()
            || (record.hasPickup && allExcept(action.pet.id) && !pickupState)}
          onClick={onSaveAction}>
          Xác nhận hủy thú
        </button>
        <button type="button" className="staff-grooming__secondary-btn" onClick={onCloseAction}>Đóng</button>
      </div>
    </div>}

    <div className="staff-grooming__refunds-section">
      <h3 id="staff-grooming-refunds">Các khoản hoàn của lịch grooming này</h3>
      {activeRefunds.status === 'loading' && <p role="status">Đang tải khoản hoàn của {record.code}…</p>}
      {activeRefunds.status === 'error' && <p role="alert">Không tải được khoản hoàn của {record.code}. Vui lòng thử lại trước khi thao tác.
        {' '}<button type="button" className="staff-grooming__secondary-btn" onClick={onRetryRefunds}>Tải lại khoản hoàn</button>
      </p>}
      {activeRefunds.status === 'success' && activeRefunds.items.length > 0 && <>
        {!showHandBackPanel && activeRefunds.items
          .filter(item => item.sourceType === 'PAYOS_LATE_PAYMENT' || item.kind === 'VIETQR_OVERPAYMENT')
          .map(item => (
            <p key={`notice-${item.id}`} className="staff-grooming__unpaid-warning" role="status">
              Có tiền VietQR về cho mã cũ: đã ghi hoàn <strong>{formatStaffVnd(item.amountVnd)}</strong>
              {item.providerTransactionReference ? ` (mã giao dịch ${item.providerTransactionReference})` : ''}.
            </p>
          ))}
        <table className="staff-grooming-resolution__refunds" aria-labelledby="staff-grooming-refunds">
          <thead><tr><th scope="col">Khoản hoàn</th><th scope="col">Số tiền (VNĐ)</th><th scope="col">Trạng thái</th></tr></thead>
          <tbody>{activeRefunds.items.map(item => <tr key={item.id}>
            <td>
              {item.kind === 'PICKUP'
                ? 'Phí đón thú'
                : (item.kind === 'VIETQR_OVERPAYMENT' || item.sourceType === 'PAYOS_LATE_PAYMENT')
                  ? 'Hoàn tiền VietQR mã cũ'
                  : 'Dịch vụ grooming cho thú'}
            </td>
            <td>{item.amountVnd.toLocaleString('vi-VN')}</td>
            <td>{GROOMING_REFUND_STATUS_LABELS[item.state] ?? 'Chưa xác định'}</td>
          </tr>)}</tbody>
          <tfoot><tr><th scope="row">Tổng của lịch này</th>
            <td>{bookingMoney(activeRefunds.items.reduce((total, item) => total + item.amountVnd, 0))}</td><td />
          </tr></tfoot>
        </table>
      </>}
      {activeRefunds.status === 'success' && !activeRefunds.items.length && (
        <p className="staff-grooming-resolution__hint">Chưa có khoản hoàn được ghi nhận.</p>
      )}
      <p className="staff-grooming-resolution__hint">
        Khoản hoàn chỉ được ghi nhận để kế toán Paw World chuyển tiền bên ngoài PWC, không hoàn tự động.
      </p>
    </div>

    {record?.id && <PaymentReceiptModal
      open={receiptOpen}
      onClose={() => setReceiptOpen(false)}
      sourceType="GROOMING"
      sourceId={record.id}
      title={`Phiếu xác nhận thanh toán ${record.code}`}
    />}
  </section>;
}
