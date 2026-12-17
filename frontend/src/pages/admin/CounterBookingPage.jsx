import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Calendar, Check, Plus, Search, X } from 'lucide-react';
import { Button, Dialog, Notice } from '../../components/ui/index.js';
import { PriceBreakdown } from '../../components/common/PriceBreakdown.jsx';
import { PaymentReceiptModal } from '../../components/common/PaymentReceiptModal.jsx';
import {
  GROOMING_DEBT_BLOCKS_BOOKING, PICKUP_DISTANCE_UNAVAILABLE_MESSAGE,
  RESPONSIBILITY_POLICY_CHANGED, RESPONSIBILITY_POLICY_UNAVAILABLE
} from '../../constants/booking-messages.js';
import { COMMON_MESSAGES } from '../../constants/common-messages.js';
import { PRODUCT_MESSAGES } from '../../constants/product-messages.js';
import { CounterVietQr } from './CounterVietQr.jsx';
import { CounterAddressDialog } from './CounterAddressDialog.jsx';
import {
  buildCounterBookingInput, counterBookingCurrency, counterBookingDateLabel,
  counterBookingFormatDdMmYyyy, counterBookingLocalDate, counterBookingParseDdMmYyyy,
  counterBookingTierLabel, COUNTER_BOOKING_LOCATION_LABELS,
  isCounterBookingReady, normalizeCounterBookingService
} from '../../utils/counter-booking.js';
import { petKindLabel } from '../../utils/grooming-booking.js';
import { formatBookingAddress } from '../../utils/address-display.js';
import { validateStructuredName } from '../../utils/person-name.js';
import '../../components/product/product-shop.css';
import './counter-booking.css';

const asText = value => typeof value === 'string' ? value.trim() : '';
const CASH_FALLBACK_EXPIRED = 'Giỏ đã hết hạn. Tìm lại khách để bắt đầu giỏ mới.';
const errorMessage = error => {
  if (error?.code === 'GROOMING_PAYMENT_OUTSTANDING') return GROOMING_DEBT_BLOCKS_BOOKING;
  if (error?.code === 'COUNTER_CASH_FALLBACK_EXPIRED') return CASH_FALLBACK_EXPIRED;
  if (error?.code === 'COUNTER_BASKET_ALREADY_PAID') return 'Giỏ này đã được thanh toán.';
  if (error?.status === 404 || error?.status === 503) return 'Chức năng đặt dịch vụ tại quầy chưa được kích hoạt trên máy chủ.';
  if (error?.code === 'TIMEOUT' || error?.code === 'NETWORK_ERROR') return 'Không kết nối được máy chủ. Vui lòng thử lại.';
  return 'Chưa thực hiện được thao tác. Vui lòng kiểm tra và thử lại.';
};
const formatPickupKm = value => value.toLocaleString('vi-VN', { maximumFractionDigits: 3 });
function pickupDistanceExceededReason(distanceKm, maxKm) {
  if (Number.isFinite(distanceKm) && Number.isFinite(maxKm)) {
    return `Địa chỉ này cách cửa hàng ${formatPickupKm(distanceKm)} km, quá ${formatPickupKm(maxKm)} km. Không thể đón tận nhà; vui lòng mang thú cưng đến cửa hàng.`;
  }
  if (Number.isFinite(maxKm)) {
    return `Địa chỉ vượt quá ${formatPickupKm(maxKm)} km. Không thể đón tận nhà; vui lòng mang thú cưng đến cửa hàng.`;
  }
  return 'Địa chỉ ngoài phạm vi đón.';
}
const distanceUnavailable = { reason: PICKUP_DISTANCE_UNAVAILABLE_MESSAGE, retryAddress: true };
const distanceExceeded = { reason: 'Địa chỉ ngoài phạm vi đón.', retryAddress: false };

function pickupFailureForError(error) {
  if (error?.code === 'PICKUP_DISTANCE_UNAVAILABLE') return distanceUnavailable;
  if (error?.code === 'PICKUP_DISTANCE_EXCEEDED') {
    const distanceKm = error?.distanceKm ?? error?.details?.distanceKm;
    const maxKm = error?.maxKm ?? error?.details?.maxKm;
    return { ...distanceExceeded, reason: pickupDistanceExceededReason(distanceKm, maxKm) };
  }
  return null;
}

const unpaidQrStatuses = ['FAILED', 'CANCELLED', 'EXPIRED'];
const petSelectionKey = (serviceId, ids) => serviceId + ':' + [...ids].sort().join(',');
const policyIdentityKey = policy => policy?.versionId && policy?.contentHash ? `${policy.versionId}:${policy.contentHash}` : '';
function policyRefreshMessage(baseline, nextQuote, nextTime, hasSpa) {
  const parts = [];
  if (Number.isFinite(baseline.totalVnd) && Number.isFinite(nextQuote?.totalVnd) && nextQuote.totalVnd !== baseline.totalVnd) {
    parts.push(`tổng tiền mới là ${counterBookingCurrency(nextQuote.totalVnd)} (trước đó ${counterBookingCurrency(baseline.totalVnd)})`);
  }
  if (hasSpa && baseline.time && nextTime && nextTime !== baseline.time) {
    parts.push(`khung giờ mới là ${nextTime} (trước đó ${baseline.time})`);
  }
  if (!parts.length) return RESPONSIBILITY_POLICY_CHANGED;
  const summary = parts.join(', ');
  return `${RESPONSIBILITY_POLICY_CHANGED} ${summary[0].toUpperCase()}${summary.slice(1)}.`;
}

function PetDialog({ onCancel, onSave, busy, breeds, catalogError }) {
  const [name, setName] = useState('');
  const [species, setSpecies] = useState('DOG');
  const [breedCode, setBreedCode] = useState('');
  const [weightKg, setWeightKg] = useState('');
  const [careNeedsConfirmed, setCareNeedsConfirmed] = useState(false);
  const [errors, setErrors] = useState({});
  const nameInputRef = useRef(null);
  const breedSelectRef = useRef(null);
  const weightInputRef = useRef(null);
  const availableBreeds = breeds.filter(breed => breed.species === species);
  useEffect(() => {
    nameInputRef.current?.focus();
  }, []);
  function handleSubmit(event) {
    event.preventDefault();
    if (busy || !careNeedsConfirmed) return;
    const nextErrors = {};
    if (!asText(name)) nextErrors.name = COMMON_MESSAGES.MSG01;
    if (!breedCode) nextErrors.breedCode = COMMON_MESSAGES.MSG01;
    const rawWeight = String(weightKg).trim();
    const numericWeight = Number(rawWeight);
    if (!rawWeight) nextErrors.weightKg = COMMON_MESSAGES.MSG01;
    else if (!Number.isFinite(numericWeight) || numericWeight <= 0 || numericWeight > 150) {
      nextErrors.weightKg = 'Vui lòng nhập cân nặng hợp lệ (0,1 – 150 kg).';
    }
    if (Object.keys(nextErrors).length) {
      setErrors(nextErrors);
      if (nextErrors.name) nameInputRef.current?.focus();
      else if (nextErrors.breedCode) breedSelectRef.current?.focus();
      else if (nextErrors.weightKg) weightInputRef.current?.focus();
      return;
    }
    setErrors({});
    onSave({ name: name.trim(), species, breedCode, weightKg: numericWeight, traits: [], careNeedsConfirmed });
  }
  return <Dialog open onClose={() => onCancel()} dismissible={!busy} title="Thêm thú cưng"
    className="counter-booking-dialog cb-pet-dialog">
    <form onSubmit={handleSubmit} noValidate>
      <div className="cb-dialog-field">
        <label htmlFor="cb-pet-name">Tên thú cưng</label>
        <input id="cb-pet-name" ref={nameInputRef} autoFocus maxLength={80} value={name}
          aria-required="true" aria-invalid={errors.name ? 'true' : undefined}
          aria-describedby={errors.name ? 'cb-pet-name-error' : undefined}
          onChange={event => { setName(event.target.value); if (errors.name) setErrors(old => ({ ...old, name: '' })); }} />
        {errors.name && <p id="cb-pet-name-error" className="cb-field-error" role="alert">{errors.name}</p>}
      </div>
      <div className="cb-dialog-field">
        <label htmlFor="cb-pet-species">Loài</label>
        <select id="cb-pet-species" value={species} onChange={event => { setSpecies(event.target.value); setBreedCode(''); }}>
          <option value="DOG">Chó</option><option value="CAT">Mèo</option></select>
      </div>
      <div className="cb-dialog-field">
        <label htmlFor="cb-pet-breed">Giống</label>
        <select id="cb-pet-breed" ref={breedSelectRef} value={breedCode}
          aria-required="true" aria-invalid={errors.breedCode ? 'true' : undefined}
          aria-describedby={errors.breedCode ? 'cb-pet-breed-error' : undefined}
          onChange={event => { setBreedCode(event.target.value); if (errors.breedCode) setErrors(old => ({ ...old, breedCode: '' })); }}>
          <option value="">Chọn giống</option>
          {availableBreeds.map(breed => <option key={breed.code} value={breed.code}>{breed.name}</option>)}
        </select>
        {errors.breedCode && <p id="cb-pet-breed-error" className="cb-field-error" role="alert">{errors.breedCode}</p>}
      </div>
      <div className="cb-dialog-field">
        <label htmlFor="cb-pet-weight">Cân nặng (kg)</label>
        <input id="cb-pet-weight" ref={weightInputRef} type="number" min="0.1" max="150" step="0.1" value={weightKg}
          aria-required="true" aria-invalid={errors.weightKg ? 'true' : undefined}
          aria-describedby={errors.weightKg ? 'cb-pet-weight-error' : undefined}
          onChange={event => { setWeightKg(event.target.value); if (errors.weightKg) setErrors(old => ({ ...old, weightKg: '' })); }} />
        {errors.weightKg && <p id="cb-pet-weight-error" className="cb-field-error" role="alert">{errors.weightKg}</p>}
      </div>
      <label className="cb-pet-confirm"><input type="checkbox" checked={careNeedsConfirmed}
        onChange={event => setCareNeedsConfirmed(event.target.checked)} /> Đã xác nhận nhu cầu chăm sóc</label>
      {catalogError && <p role="alert">{catalogError}</p>}
      <div className="cb-dialog-actions">
        <Button type="submit" disabled={busy || !careNeedsConfirmed}>
          {busy ? 'Đang lưu…' : 'Lưu thú cưng'}</Button></div>
    </form>
  </Dialog>;
}

function VietnameseDateInput({ value, min, max, disabled, required, ariaLabel, onChange }) {
  const [draft, setDraft] = useState(() => counterBookingFormatDdMmYyyy(value));
  const pickerRef = useRef(null);
  useEffect(() => { setDraft(counterBookingFormatDdMmYyyy(value)); }, [value]);
  const inRange = iso => (!min || iso >= min) && (!max || iso <= max);
  function handleText(event) {
    const next = event.target.value;
    setDraft(next);
    const parsed = counterBookingParseDdMmYyyy(next);
    if (parsed && inRange(parsed)) onChange(parsed);
  }
  return <span className="cb-date-field">
    <input type="text" inputMode="numeric" placeholder="dd/mm/yyyy" maxLength={10} required={required}
      aria-label={ariaLabel} value={draft} disabled={disabled} onChange={handleText}
      onBlur={() => setDraft(counterBookingFormatDdMmYyyy(value))} />
    <input ref={pickerRef} className="cb-date-native" type="date" tabIndex={-1} aria-hidden="true"
      min={min} max={max} value={value || ''} disabled={disabled}
      onChange={event => { if (event.target.value) onChange(event.target.value); }} />
    <button type="button" className="cb-date-picker-btn" disabled={disabled} aria-label="Mở lịch chọn ngày"
      onClick={() => pickerRef.current?.showPicker?.()}><Calendar size={14} aria-hidden="true" /></button>
  </span>;
}

function CartLine({ line, addresses, addressError, onRemove, onUpdate, onNewAddress, disabled }) {
  const hasMoreSettings = !line.spa || line.location !== 'FACILITY';
  const addressErrorId = addressError ? `counter-address-error-${line.key}` : undefined;
  function updateVisitStart(index, nextDate, nextTime) {
    const combined = nextDate && nextTime ? `${nextDate}T${nextTime}` : nextDate ? `${nextDate}T09:00` : '';
    onUpdate(line.key, {
      starts: Array.from({ length: line.visitCount }, (_, i) => i === index ? combined : line.starts?.[i] ?? '')
    });
  }
  return <article className="cb-cart-line" data-testid="counter-booking-cart-line">
    <div className="cb-cart-line-head"><div><strong>{line.name}</strong><span>{line.petNames.join(', ')} · {line.petDescriptions.join(', ')}</span></div>
      <b>{counterBookingCurrency(line.priceVnd)}</b></div>
    <div className="cb-cart-line-controls"><label className="cb-select-wrap"><span className="cb-visually-hidden">Nơi làm {line.name}</span>
      <select value={line.location} disabled={disabled} onChange={event => onUpdate(line.key, { location: event.target.value })}>
        {line.locations.map(location => <option value={location} key={location}>{COUNTER_BOOKING_LOCATION_LABELS[location]}</option>)}
      </select></label>
      <small>{line.spa && line.location === 'FACILITY' ? 'Theo khung giờ cửa hàng' : line.visitCount + ' buổi'}</small></div>
    {hasMoreSettings && <div className="cb-cart-line-detail">
      <label>Các buổi<input type="number" min="1" max="60" value={line.visitCount} disabled={disabled}
        onChange={event => onUpdate(line.key, { visitCount: Math.max(1, Math.min(60, Number(event.target.value) || 1)) })} /></label>
      {Array.from({ length: line.visitCount }, (_, index) => {
        const [visitDate = '', visitTime = ''] = (line.starts?.[index] ?? '').split('T');
        return <div key={index} className="cb-visit-datetime">
          <span>Buổi {index + 1}</span>
          <div className="cb-visit-datetime-inputs">
            <VietnameseDateInput value={visitDate} min={counterBookingLocalDate(0)} required disabled={disabled}
              ariaLabel={`Ngày buổi ${index + 1}`} onChange={nextDate => updateVisitStart(index, nextDate, visitTime)} />
            <input type="time" required aria-label={`Giờ buổi ${index + 1}`} value={visitTime} disabled={disabled}
              onChange={event => updateVisitStart(index, visitDate || counterBookingLocalDate(1), event.target.value)} />
          </div>
        </div>;
      })}
      {line.unitLabel === 'ngày' && <label>Số ngày<input type="number" min="1" max="60" value={line.dayCount ?? 1}
        disabled={disabled} onChange={event => onUpdate(line.key, { dayCount: Number(event.target.value) })} /></label>}
      {line.location !== 'FACILITY' && <label>Địa chỉ<select value={line.addressId || ''} disabled={disabled}
        aria-invalid={addressError || undefined} aria-describedby={addressErrorId}
        onChange={event => event.target.value === '__new__' ? onNewAddress({ type: 'line', key: line.key })
          : onUpdate(line.key, { addressId: event.target.value })}>
        <option value="">Chọn địa chỉ</option>{addresses.map(address => <option value={address.id} key={address.id}>{formatBookingAddress({ label: address.label, location: address.location ?? address.address ?? address.fullAddress, areaName: address.areaName ?? address.areaLabel })}</option>)}
        <option value="__new__">+ Nhập địa chỉ mới</option>
      </select>{addressError && <span id={addressErrorId} className="cb-feedback cb-feedback-error" role="alert">
        {PRODUCT_MESSAGES.MSG18}</span>}</label>}
    </div>}
    <button className="cb-cart-remove" type="button" disabled={disabled} aria-label={'Bỏ ' + line.name + ' khỏi giỏ'}
      onClick={() => onRemove(line.key)}><X size={16} /></button>
  </article>;
}

export function CounterBookingPage({ api, initialDate = counterBookingLocalDate(), initialPhone = '' }) {
  const [phone, setPhone] = useState(initialPhone);
  const [customer, setCustomer] = useState(null);
  const [customerMissing, setCustomerMissing] = useState(false);
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [completedReceipt, setCompletedReceipt] = useState(null);
  const [receiptModalTarget, setReceiptModalTarget] = useState(null);
  const [newCustomerFamilyName, setNewCustomerFamilyName] = useState('');
  const [newCustomerGivenName, setNewCustomerGivenName] = useState('');
  const [phoneError, setPhoneError] = useState('');
  const [newCustomerErrors, setNewCustomerErrors] = useState({});
  const [customerLoading, setCustomerLoading] = useState(false);
  const [customerError, setCustomerError] = useState('');
  const phoneInputRef = useRef(null);
  const familyNameInputRef = useRef(null);
  const givenNameInputRef = useRef(null);
  const [petDialogOpen, setPetDialogOpen] = useState(false);
  const [addressTarget, setAddressTarget] = useState(null);
  const [petSaving, setPetSaving] = useState(false);
  const [petError, setPetError] = useState('');
  const [breeds, setBreeds] = useState(null);
  const [breedCatalogError, setBreedCatalogError] = useState('');
  const [chosenPets, setChosenPets] = useState([]);
  const [services, setServices] = useState([]);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [catalogError, setCatalogError] = useState('');
  const [search, setSearch] = useState('');
  const [cart, setCart] = useState([]);
  const [draftId, setDraftId] = useState(() => globalThis.crypto.randomUUID());
  const [date, setDate] = useState(initialDate);
  const [time, setTime] = useState('09:00');
  const [slots, setSlots] = useState([]);
  const [slotVerified, setSlotVerified] = useState(false);
  const [pickup, setPickup] = useState(false);
  const [pickupAddressId, setPickupAddressId] = useState('');
  const [pickupQuote, setPickupQuote] = useState(null);
  const [pickupFailure, setPickupFailure] = useState(null);
  const [preview, setPreview] = useState(null);
  const [quoteError, setQuoteError] = useState('');
  const [rejectedAddressId, setRejectedAddressId] = useState('');
  const [previewAttempt, setPreviewAttempt] = useState(0);
  const [slotRefreshAttempt, setSlotRefreshAttempt] = useState(0);
  const [paymentMethod, setPaymentMethod] = useState('COUNTER_CASH');
  const [cashFallback, setCashFallback] = useState(null);
  const fallbackReceiptId = cashFallback?.receiptId;
  const [busy, setBusy] = useState(false);
  const [checkoutMessage, setCheckoutMessage] = useState('');
  const [vietQrPayment, setVietQrPayment] = useState(null);
  const [pendingReceipt, setPendingReceipt] = useState(null);
  const [groomingAnswers, setGroomingAnswers] = useState({});
  const [careNote, setCareNote] = useState('');
  const [responsibilityAccepted, setResponsibilityAccepted] = useState(false);
  const [responsibilityError, setResponsibilityError] = useState('');
  const [policyRefreshPending, setPolicyRefreshPending] = useState(false);
  const requestKey = useRef(null);
  const addPetButtonRef = useRef(null);
  const responsibilityRef = useRef(null);
  const acceptedPolicyKeyRef = useRef('');
  const policyRefreshBaselineRef = useRef(null);
  const wasPetDialogOpen = useRef(false);

  useEffect(() => {
    if (wasPetDialogOpen.current && !petDialogOpen) {
      addPetButtonRef.current?.focus();
    }
    wasPetDialogOpen.current = petDialogOpen;
  }, [petDialogOpen]);

  const hasCustomer = Boolean(customer);
  useEffect(() => {
    if (!hasCustomer || breeds || !api.petCatalog) return undefined;
    let active = true;
    setBreedCatalogError('');
    api.petCatalog().then(data => {
      if (active) setBreeds(data?.breeds ?? []);
    }).catch(() => {
      if (active) setBreedCatalogError('Chưa tải được danh mục giống. Vui lòng thử lại sau.');
    });
    return () => { active = false; };
  }, [api, hasCustomer, breeds, petDialogOpen]);

  const petDescription = pet => petKindLabel({ ...pet,
    breedName: asText(pet.breedName) || breeds?.find(breed => breed.code === pet.breedCode && breed.species === pet.species)?.name
  });
  const pets = customer?.pets ?? [], addresses = customer?.addresses ?? [];
  const selectedPets = pets.filter(pet => chosenPets.includes(pet.id));
  const hasFacility = cart.some(line => line.location === 'FACILITY');
  const basketLines = cart.map(line => ({ ...line,
    petNames: line.petIds.map(id => pets.find(pet => pet.id === id)?.name || 'Thú cưng'),
    petDescriptions: line.petIds.map(id => {
      const pet = pets.find(item => item.id === id);
      return pet ? petDescription(pet) : '';
    })
  }));
  const pickupEnabled = pickup && hasFacility;
  const spaPets = useMemo(() => {
    const grouped = new Map();
    for (const line of cart.filter(row => row.spa && row.location === 'FACILITY')) for (const petId of line.petIds)
      grouped.set(petId, [...new Set([...(grouped.get(petId) ?? []), line.serviceId])]);
    return [...grouped].map(([petId, serviceIds]) => ({ petId, serviceIds }));
  }, [cart]);
  const spaKey = JSON.stringify(spaPets);
  const answersReady = spaPets.every(row => groomingAnswers[row.petId]?.biteOrScratch && groomingAnswers[row.petId]?.skinCondition);
  const scheduleReady = cart.every(line => line.spa && line.location === 'FACILITY' ||
    (Array.from({ length: line.visitCount }, (_, i) => line.starts?.[i]).every(Boolean) &&
      (line.location === 'FACILITY' || Boolean(line.addressId))));
  const currentInput = useMemo(() => customer && buildCounterBookingInput({
    customer, draftId, petIds: chosenPets, lines: cart, pickup: pickupEnabled, addressId: pickupAddressId,
    date, time: time || '00:00', paymentMethod,
    answers: spaPets.filter(row => groomingAnswers[row.petId]?.biteOrScratch && groomingAnswers[row.petId]?.skinCondition)
      .map(row => ({ petId: row.petId, ...groomingAnswers[row.petId] })),
    careNote
  }), [customer, draftId, chosenPets, cart, pickupEnabled, pickupAddressId, date, time, paymentMethod, spaPets, groomingAnswers, careNote]);
  const quote = preview?.input === currentInput ? preview?.quote : null;
  const ready = isCounterBookingReady({ customer, petIds: chosenPets, lines: cart, date, time: spaPets.length ? time : '00:00',
    quote, pickup: pickupEnabled, pickupQuote }) && Boolean(quote?.previewId) && (spaPets.length ? slotVerified : true) && answersReady && scheduleReady && !busy && !pendingReceipt && !cashFallback?.expired;

  useEffect(() => {
    if (!fallbackReceiptId) return undefined;
    let active = true, timeout;
    async function readOldPayment() {
      try {
        const status = await api.paymentStatus(fallbackReceiptId);
        if (!active) return;
        const expired = status.status === 'EXPIRED';
        setCashFallback({ receiptId: fallbackReceiptId, received: status.vietQrReceived === true, expired });
        if (expired) return;
      } catch { /* The next status check can recover after a network error. */ }
      if (active) timeout = window.setTimeout(readOldPayment, 3000);
    }
    void readOldPayment();
    return () => { active = false; window.clearTimeout(timeout); };
  }, [api, fallbackReceiptId]);

  const refreshCatalog = useCallback(async () => {
    setCatalogLoading(true); setCatalogError('');
    try {
      const records = await api.catalog();
      setServices((Array.isArray(records) ? records : []).map(normalizeCounterBookingService)
        .filter(service => service.id && service.locations.length));
    } catch (error) { setCatalogError(errorMessage(error)); }
    finally { setCatalogLoading(false); }
  }, [api]);
  useEffect(() => { refreshCatalog(); }, [refreshCatalog]);
  useEffect(() => {
    let active = true;
    setSlotVerified(false);
    setSlots([]);
    if (!customer?.id || !JSON.parse(spaKey).length) return () => { active = false; };
    api.slots(date, { customerId: customer.id, pets: JSON.parse(spaKey) }).then(value => {
      if (!active) return;
      const times = Array.isArray(value) ? value : value?.slots ?? [];
      const valid = times.filter(row => typeof row === 'string' || row.state === 'AVAILABLE').map(row => typeof row === 'string' ? row : row.time).filter(Boolean);
      setSlots(valid); setSlotVerified(true);
      setTime(old => valid.includes(old) ? old : valid[0] ?? '');
    }).catch(() => {
      if (!active) return;
      setSlotVerified(false);
      if (policyRefreshBaselineRef.current) {
        policyRefreshBaselineRef.current = null;
        setPolicyRefreshPending(false);
      }
    });
    return () => { active = false; };
  }, [api, date, customer?.id, spaKey, slotRefreshAttempt]);
  const rejectPickup = useCallback(failure => {
    setPickup(false); setPickupQuote(null); setPickupFailure(failure);
    requestKey.current = null;
  }, []);
  useEffect(() => {
    if (!pickupEnabled || !pickupAddressId || !customer?.id) return undefined;
    let active = true;
    api.pickupQuote({ customerId: customer.id, addressId: pickupAddressId }).then(result => {
      if (!active) return;
      if (result?.allowed === true) setPickupQuote(result);
      else if (result?.allowed === false && (Number.isFinite(result.distanceKm) || Number.isFinite(result.maxKm)))
        rejectPickup({ ...distanceExceeded, reason: pickupDistanceExceededReason(result.distanceKm, result.maxKm) });
      else rejectPickup(distanceUnavailable);
    }).catch(error => {
      if (active) rejectPickup(pickupFailureForError(error) ?? distanceUnavailable);
    });
    return () => { active = false; };
  }, [api, customer?.id, pickupEnabled, pickupAddressId, rejectPickup]);
  useEffect(() => {
    let active = true;
    setPreview(null); setQuoteError(''); setRejectedAddressId('');
    if (!currentInput || !cart.length || !chosenPets.length || (spaPets.length && (!time || !slotVerified)) || !answersReady || !scheduleReady || (pickupEnabled && !pickupQuote?.allowed))
      return () => { active = false; };
    api.preview(currentInput).then(result => {
      if (!active) return;
      setPreview({ input: currentInput, quote: result });
      const nextPolicyKey = policyIdentityKey(result?.responsibilityPolicy);
      const baseline = policyRefreshBaselineRef.current;
      if (baseline) {
        policyRefreshBaselineRef.current = null;
        setPolicyRefreshPending(false);
        setResponsibilityAccepted(false);
        acceptedPolicyKeyRef.current = '';
        requestKey.current = null;
        setResponsibilityError(policyRefreshMessage(baseline, result, time, spaPets.length > 0));
        responsibilityRef.current?.focus();
      } else if (acceptedPolicyKeyRef.current && nextPolicyKey && nextPolicyKey !== acceptedPolicyKeyRef.current) {
        setResponsibilityAccepted(false);
        acceptedPolicyKeyRef.current = '';
        requestKey.current = null;
        setResponsibilityError(RESPONSIBILITY_POLICY_CHANGED);
      }
    })
      .catch(error => {
        if (!active) return;
        if (policyRefreshBaselineRef.current) {
          policyRefreshBaselineRef.current = null;
          setPolicyRefreshPending(false);
        }
        const failure = pickupEnabled && pickupFailureForError(error);
        if (failure) rejectPickup(failure);
        else if (error.status === 422 && error.code === 'ADDRESS_OUT_OF_SERVICE_AREA' && error.fields?.addressId)
          setRejectedAddressId(error.fields.addressId);
        else setQuoteError(errorMessage(error));
      });
    return () => { active = false; };
  }, [api, currentInput, cart.length, chosenPets.length, pickupEnabled, pickupQuote?.allowed, slotVerified, time, spaPets.length, answersReady, scheduleReady, previewAttempt, rejectPickup]);

  function selectPickupMode(enabled, addressId = '') {
    setPickup(enabled); setPickupAddressId(addressId); setPickupQuote(null); setPickupFailure(null);
    requestKey.current = null;
  }

  function selectPickupAddress(addressId) {
    setPickupAddressId(addressId); setPickupQuote(null);
    requestKey.current = null;
  }

  async function lookupCustomer(event) {
    event.preventDefault(); setCustomerError(''); setPhoneError(''); setNewCustomerErrors({}); setCustomerMissing(false);
    setNewCustomerFamilyName(''); setNewCustomerGivenName('');
    const compactPhone = phone.replace(/\s/g, '');
    if (!compactPhone) {
      setPhoneError(COMMON_MESSAGES.MSG01);
      phoneInputRef.current?.focus();
      return;
    }
    if (!/^0\d{9}$/.test(compactPhone)) {
      setPhoneError(PRODUCT_MESSAGES.MSG03);
      phoneInputRef.current?.focus();
      return;
    }
    setCustomerLoading(true); setCustomer(null); setChosenPets([]); setCart([]); setDraftId(globalThis.crypto.randomUUID()); selectPickupMode(false); setGroomingAnswers({}); setCareNote('');
    setVietQrPayment(null); setCashFallback(null);
    setResponsibilityAccepted(false); setResponsibilityError('');
    acceptedPolicyKeyRef.current = ''; policyRefreshBaselineRef.current = null; setPolicyRefreshPending(false);
    try {
      const result = await api.lookup(compactPhone);
      const found = result?.customer ?? result;
      if (!found?.id) { setCustomerMissing(true); return; }
      setCustomer({ ...found, pets: found.pets ?? result.pets ?? [], addresses: found.addresses ?? result.addresses ?? [] });
    } catch (error) { setCustomerError(errorMessage(error)); }
    finally { setCustomerLoading(false); }
  }
  async function createCustomer(event) {
    event.preventDefault(); setCustomerError('');
    const missingErrors = {};
    if (!newCustomerFamilyName.trim()) missingErrors.familyAndMiddleName = COMMON_MESSAGES.MSG01;
    if (!newCustomerGivenName.trim()) missingErrors.givenName = COMMON_MESSAGES.MSG01;
    if (Object.keys(missingErrors).length) {
      setNewCustomerErrors(missingErrors);
      if (missingErrors.familyAndMiddleName) familyNameInputRef.current?.focus();
      else givenNameInputRef.current?.focus();
      return;
    }
    const nameCheck = validateStructuredName(
      { familyAndMiddleName: newCustomerFamilyName, givenName: newCustomerGivenName },
      { maxTotal: 50, lettersOnly: true }
    );
    if (!nameCheck.valid) {
      setNewCustomerErrors(nameCheck.errors);
      if (nameCheck.errors.familyAndMiddleName) familyNameInputRef.current?.focus();
      else givenNameInputRef.current?.focus();
      return;
    }
    setNewCustomerErrors({});
    setCustomerLoading(true);
    try {
      const value = await api.createCustomer({
        phone: phone.replace(/\s/g, ''),
        familyAndMiddleName: nameCheck.familyAndMiddleName,
        givenName: nameCheck.givenName,
        displayName: nameCheck.fullName
      });
      setCustomer({ ...value, pets: value.pets ?? [], addresses: value.addresses ?? [] });
      setCustomerMissing(false);
      setNewCustomerFamilyName(''); setNewCustomerGivenName('');
    } catch (error) { setCustomerError(errorMessage(error)); }
    finally { setCustomerLoading(false); }
  }
  async function savePet(input) {
    setPetError(''); setPetSaving(true);
    try {
      const value = await api.createPet(customer.id, { ...input, draftId });
      setCustomer(previous => ({ ...previous, pets: [...previous.pets, value] }));
      setChosenPets(previous => [...previous, value.id]); setPetDialogOpen(false);
    } catch (error) { setPetError(errorMessage(error)); }
    finally { setPetSaving(false); }
  }
  function savedAddress(value) {
    setCustomer(previous => ({ ...previous, addresses: [...previous.addresses, value] }));
    if (addressTarget?.type === 'pickup') selectPickupAddress(value.id);
    else if (addressTarget?.type === 'line') updateLine(addressTarget.key, { addressId: value.id });
    requestKey.current = null;
    setAddressTarget(null);
  }
  function addService(service) {
    if (!chosenPets.length || cart.length >= 20 || !service.locations.length) return;
    const key = petSelectionKey(service.id, chosenPets);
    if (cart.some(line => line.key === key)) return;
    setCart(old => [...old, {
      key, serviceId: service.id, name: service.name, priceVnd: service.priceVnd,
      locations: service.locations, spa: service.spa, unitLabel: service.unitLabel, petIds: [...chosenPets],
      location: service.locations[0], visitCount: 1, addressId: ''
    }]);
    requestKey.current = null; setCheckoutMessage('');
  }
  function updateLine(key, changes) {
    setCart(old => old.map(line => line.key === key ? { ...line, ...changes } : line));
    requestKey.current = null;
  }
  async function checkout() {
    if (!ready) return;
    if (!responsibilityAccepted) {
      setResponsibilityError(COMMON_MESSAGES.MSG01);
      responsibilityRef.current?.focus();
      return;
    }
    setBusy(true); setCheckoutMessage(''); setResponsibilityError(''); setVietQrPayment(null);
    requestKey.current ??= globalThis.crypto.randomUUID();
    try {
      const policy = quote.responsibilityPolicy;
      const result = await api.checkout({
        previewId: quote.previewId,
        acceptResponsibilityPolicy: true,
        ...(policy?.versionId ? { responsibilityPolicyVersionId: policy.versionId } : {}),
        ...(policy?.contentHash ? { responsibilityPolicyContentHash: policy.contentHash } : {})
      }, requestKey.current);
      if (result?.status === 'PAID' || result?.paid === true) {
        setCompletedReceipt(result);
        setCheckoutMessage(`Đã đặt lịch và thu tiền. Khách đăng nhập bằng số ${phone.replace(/\s/g, '')} để xem lịch.`);
        setCart([]); setCareNote(''); setDraftId(globalThis.crypto.randomUUID()); selectPickupMode(false); setCashFallback(null);
        setResponsibilityAccepted(false); setResponsibilityError('');
        acceptedPolicyKeyRef.current = ''; policyRefreshBaselineRef.current = null; setPolicyRefreshPending(false);
      } else if (paymentMethod === 'COUNTER_VIETQR' && result?.receiptId && ['PENDING', 'PROCESSING'].includes(result.status)) {
        setPendingReceipt(result.receiptId);
        setVietQrPayment(result);
        setCheckoutMessage('Đã giữ chỗ trong 15 phút. Đang chờ payOS xác nhận thanh toán.');
      } else setCheckoutMessage('Yêu cầu đang được xử lý. Kiểm tra trạng thái trước khi thao tác tiếp.');
    } catch (error) {
      if (error?.code === 'RESPONSIBILITY_POLICY_CHANGED') {
        policyRefreshBaselineRef.current = { totalVnd: quote.totalVnd, time: spaPets.length ? time : null };
        setPolicyRefreshPending(true);
        setResponsibilityAccepted(false);
        acceptedPolicyKeyRef.current = '';
        requestKey.current = null;
        setPreview(null);
        setCheckoutMessage('');
        setResponsibilityError(RESPONSIBILITY_POLICY_CHANGED);
        if (spaPets.length) {
          setSlotVerified(false);
          setSlotRefreshAttempt(attempt => attempt + 1);
        } else {
          setPreviewAttempt(attempt => attempt + 1);
        }
        responsibilityRef.current?.focus();
      } else if (error?.code === 'RESPONSIBILITY_POLICY_UNAVAILABLE') {
        setResponsibilityAccepted(false);
        acceptedPolicyKeyRef.current = '';
        requestKey.current = null;
        setCheckoutMessage('');
        setResponsibilityError(RESPONSIBILITY_POLICY_UNAVAILABLE);
        responsibilityRef.current?.focus();
      } else {
        const failure = pickupEnabled && pickupFailureForError(error);
        if (failure) rejectPickup(failure);
        else setCheckoutMessage(errorMessage(error));
      }
    } finally { setBusy(false); }
  }

  async function checkPayment() {
    if (!pendingReceipt || busy) return;
    setBusy(true);
    try {
      const result = await api.paymentStatus(pendingReceipt);
      if (result.status === 'PAID') {
        setCompletedReceipt(result);
        setCheckoutMessage('Đã đặt lịch và thu tiền.');
        setCart([]); setCareNote(''); setDraftId(globalThis.crypto.randomUUID()); selectPickupMode(false);
        setPendingReceipt(null); setVietQrPayment(null);
        setResponsibilityAccepted(false); setResponsibilityError('');
        acceptedPolicyKeyRef.current = ''; policyRefreshBaselineRef.current = null; setPolicyRefreshPending(false);
      } else if (unpaidQrStatuses.includes(result.status)) {
        setCheckoutMessage(PRODUCT_MESSAGES.MSG32);
        setPendingReceipt(null); setVietQrPayment(null); requestKey.current = null;
        setPreview(null); setPreviewAttempt(attempt => attempt + 1);
      } else if (result.status === 'RECONCILIATION_REQUIRED') {
        setVietQrPayment(null);
        setCheckoutMessage('Thanh toán cần đối soát. Không thu tiền lần nữa; vui lòng liên hệ quản trị.');
      } else if (['PENDING', 'PROCESSING'].includes(result.status)) {
        setVietQrPayment({ ...result, receiptId: pendingReceipt });
        setCheckoutMessage('Chưa nhận xác nhận thanh toán từ payOS.');
      } else {
        setVietQrPayment(null);
        setCheckoutMessage('Chưa kiểm tra được trạng thái thanh toán. Vui lòng thử lại.');
      }
    } catch (error) { setCheckoutMessage(errorMessage(error)); }
    finally { setBusy(false); }
  }
  async function cancelPayment(switchToCash = false) {
    if (!pendingReceipt || busy) return;
    setBusy(true);
    try {
      const result = switchToCash
        ? await api.cancelPayment(pendingReceipt, { switchToCash: true })
        : await api.cancelPayment(pendingReceipt);
      if (result.status === 'CANCELLED' || result.status === 'EXPIRED') {
        if (switchToCash) setPaymentMethod('COUNTER_CASH');
        setCashFallback(result.reconciliationRequired ? { receiptId: pendingReceipt, expired: result.status === 'EXPIRED' } : null);
        setCheckoutMessage(result.reconciliationRequired
          ? 'Không kết nối được payOS. Mã VietQR cũ chờ đối soát. Vui lòng xác nhận khi đã nhận đủ tiền mặt.'
          : 'Đã huỷ mã VietQR và nhả chỗ. Giỏ dịch vụ được giữ nguyên.');
        setPendingReceipt(null); setVietQrPayment(null); requestKey.current = null;
        setPreview(null); setPreviewAttempt(attempt => attempt + 1);
      } else {
        setVietQrPayment(null);
        setCheckoutMessage('Chưa thể huỷ vì giao dịch đang được xác minh. Vui lòng kiểm tra thanh toán.');
      }
    } catch (error) { setCheckoutMessage(errorMessage(error)); }
    finally { setBusy(false); }
  }

  const serviceCategories = useMemo(() => {
    const names = [...new Set(services.map(s => s.category).filter(Boolean))];
    return ['ALL', ...names];
  }, [services]);
  const filteredServices = services.filter(service => {
    const matchesSearch = service.name.toLocaleLowerCase('vi').includes(search.trim().toLocaleLowerCase('vi'));
    const matchesCategory = categoryFilter === 'ALL' || service.category === categoryFilter;
    return matchesSearch && matchesCategory;
  });
  const subtotal = quote?.subtotalVnd ?? quote?.subtotal ?? null;
  const discount = quote?.tierDiscountVnd ?? quote?.tierDiscount ?? null;
  const pickupFee = quote?.pickupFeeVnd ?? (pickupEnabled ? pickupQuote?.feeVnd : 0);
  const total = quote?.totalVnd;
  const stepCustomerDone = Boolean(customer?.id);
  const stepServiceDone = cart.length > 0;
  const stepScheduleDone = cart.length > 0 && (spaPets.length === 0 || (Boolean(date) && Boolean(time) && slotVerified));
  const stepCheckoutDone = Boolean(completedReceipt);
  const resolvedBaseVnd = quote?.baseVnd ?? quote?.subtotalVnd ?? 0;
  const resolvedSurchargeVnd = quote?.surchargeVnd ?? 0;
  const breakdownInput = quote ? {
    visitCount: cart.reduce((sum, l) => sum + (l.spa && l.location === 'FACILITY' ? 1 : (l.visitCount ?? 1)), 0),
    baseVnd: resolvedBaseVnd,
    surchargeVnd: resolvedSurchargeVnd,
    grossVnd: quote.grossVnd ?? (resolvedBaseVnd + resolvedSurchargeVnd),
    comboDiscountVnd: quote.comboDiscountVnd ?? 0,
    tierCode: customer?.tier?.code ?? customer?.tierCode ?? null,
    tierDiscountVnd: discount ?? 0,
    pickupFeeVnd: pickupEnabled && pickupQuote?.allowed ? (pickupFee ?? 0) : (quote.pickupFeeVnd ?? 0),
    orderFeeVnd: quote.orderFeeVnd ?? 0,
    totalVnd: total ?? 0
  } : null;
  const completedReceiptTargets = completedReceipt ? [
    ...((completedReceipt.allocations ?? []).map(a => ({
      sourceType: a.kind === 'GROOMING' ? 'GROOMING' : 'BOOKING',
      sourceId: a.id,
      label: a.code || (a.kind === 'GROOMING' ? 'Lịch tại cửa hàng' : 'Lịch chăm sóc')
    }))),
    ...(!(completedReceipt.allocations?.length) && Array.isArray(completedReceipt.bookingIds)
      ? completedReceipt.bookingIds.map((bid, idx) => ({
        sourceType: 'BOOKING',
        sourceId: bid,
        label: completedReceipt.bookingCodes?.[idx] || `Lịch #${idx + 1}`
      })) : []),
    ...(!(completedReceipt.allocations?.length) && completedReceipt.appointmentId
      ? [{
        sourceType: 'GROOMING',
        sourceId: completedReceipt.appointmentId,
        label: completedReceipt.appointmentCode || 'Lịch chăm sóc tại cửa hàng'
      }] : [])
  ] : [];
  return <section className="pwc-shop counter-booking-page" aria-labelledby="counter-booking-title">
    <header className="cb-page-heading">
      <h1 id="counter-booking-title">Đặt dịch vụ tại quầy</h1>
      <p className="pwc-shop-lead">Tìm khách theo số điện thoại hoặc tiếp nhận khách mới tại quầy, chọn dịch vụ và thu tiền minh bạch.</p>
      <ol className="cb-stepper" aria-label="Tiến trình đặt dịch vụ tại quầy">
        <li className={stepCustomerDone ? 'is-done' : 'is-active'}>
          <span>1</span>
          <strong>Khách hàng</strong>
        </li>
        <li className={stepServiceDone ? 'is-done' : stepCustomerDone ? 'is-active' : ''}>
          <span>2</span>
          <strong>Dịch vụ</strong>
        </li>
        <li className={stepScheduleDone ? 'is-done' : stepServiceDone ? 'is-active' : ''}>
          <span>3</span>
          <strong>Lịch hẹn</strong>
        </li>
        <li className={stepCheckoutDone ? 'is-done' : stepScheduleDone ? 'is-active' : ''}>
          <span>4</span>
          <strong>Xác nhận &amp; thu tiền</strong>
        </li>
      </ol>
    </header>
    <div className="cb-main-grid">
      <section className="cb-panel cb-customer-panel" aria-labelledby="cb-customer-heading">
        <h2 id="cb-customer-heading">Khách hàng</h2>
        <div className="cb-intake-tabs" role="tablist" aria-label="Hình thức tiếp nhận khách">
          <button
            type="button"
            role="tab"
            aria-selected={!customerMissing}
            className={`cb-intake-tab ${!customerMissing ? 'is-active' : ''}`}
            onClick={() => { setCustomerMissing(false); }}
          >
            Khách đã có hồ sơ
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={customerMissing}
            className={`cb-intake-tab ${customerMissing ? 'is-active' : ''}`}
            onClick={() => { setCustomer(null); setCustomerMissing(true); }}
          >
            Khách hàng mới (tại quầy)
          </button>
        </div>
        <form className="cb-customer-search" onSubmit={lookupCustomer} noValidate>
          <label htmlFor="cb-phone">Số điện thoại</label>
          <div><input ref={phoneInputRef} id="cb-phone" className="pwc-shop-field" type="tel" autoComplete="tel" inputMode="tel" placeholder="Nhập số điện thoại"
            aria-required="true" aria-invalid={phoneError ? 'true' : undefined}
            aria-describedby={phoneError ? 'cb-phone-error' : undefined}
            value={phone} onChange={event => { setPhone(event.target.value); if (phoneError) setPhoneError(''); }} />
            <button type="submit" className="pwc-shop-outline-button" disabled={customerLoading}>{customerLoading ? 'Đang tìm…' : 'Tìm khách'}</button></div>
          {phoneError && <p id="cb-phone-error" className="cb-field-error" role="alert">{phoneError}</p>}
        </form>
        {customer && <div className="cb-customer-found" role="status"><Check size={18} />
          {customer.displayName ?? customer.fullName} · hạng {counterBookingTierLabel(customer.tier?.code ?? customer.tierCode)}
        </div>}
        {customerMissing && <form className="cb-new-customer" onSubmit={createCustomer} noValidate>
          <p role="status">Chưa có khách hàng dùng số này. Nhập họ và tên đệm cùng tên để tạo hồ sơ khách.</p>
          <p className="cb-intake-guidance">Khách không cần đăng nhập website hoặc có Gmail để đặt dịch vụ tại quầy. Việc xác minh tài khoản trực tuyến được thực hiện riêng nếu khách có nhu cầu sau.</p>
          <div className="cb-new-customer-names">
            <div className="cb-new-customer-field">
              <label htmlFor="cb-new-customer-family-name">Họ và tên đệm</label>
              <input ref={familyNameInputRef} id="cb-new-customer-family-name" className="pwc-shop-field" maxLength={50} value={newCustomerFamilyName}
                aria-required="true" aria-invalid={newCustomerErrors.familyAndMiddleName ? 'true' : undefined}
                aria-describedby={newCustomerErrors.familyAndMiddleName ? 'cb-new-customer-family-name-error' : undefined}
                onChange={event => { setNewCustomerFamilyName(event.target.value); if (newCustomerErrors.familyAndMiddleName) setNewCustomerErrors(old => ({ ...old, familyAndMiddleName: '' })); }} placeholder="Nguyễn Văn" />
              {newCustomerErrors.familyAndMiddleName && <p id="cb-new-customer-family-name-error" className="cb-field-error" role="alert">{newCustomerErrors.familyAndMiddleName}</p>}
            </div>
            <div className="cb-new-customer-field">
              <label htmlFor="cb-new-customer-given-name">Tên</label>
              <input ref={givenNameInputRef} id="cb-new-customer-given-name" className="pwc-shop-field" maxLength={50} value={newCustomerGivenName}
                aria-required="true" aria-invalid={newCustomerErrors.givenName ? 'true' : undefined}
                aria-describedby={newCustomerErrors.givenName ? 'cb-new-customer-given-name-error' : undefined}
                onChange={event => { setNewCustomerGivenName(event.target.value); if (newCustomerErrors.givenName) setNewCustomerErrors(old => ({ ...old, givenName: '' })); }} placeholder="An" />
              {newCustomerErrors.givenName && <p id="cb-new-customer-given-name-error" className="cb-field-error" role="alert">{newCustomerErrors.givenName}</p>}
            </div>
          </div>
          <button type="submit" className="pwc-shop-outline-button" disabled={customerLoading}>Tạo hồ sơ khách</button>
        </form>}
        {customerError && <p className="cb-feedback cb-feedback-error" role="alert">{customerError}</p>}
        <div className="cb-divider" />
        <div className="cb-section-heading"><h3>Thú cưng</h3>
          <button ref={addPetButtonRef} type="button" className="cb-text-action" disabled={!customer} onClick={() => setPetDialogOpen(true)}>
            <Plus size={14} aria-hidden="true" /> Thêm thú cưng</button></div>
        <div className="cb-pet-list">
          {pets.map(pet => <label key={pet.id} className={'cb-pet-option' + (chosenPets.includes(pet.id) ? ' is-selected' : '')}>
            <input type="checkbox" checked={chosenPets.includes(pet.id)}
              onChange={event => { setChosenPets(current => event.target.checked
                ? [...current, pet.id] : current.filter(id => id !== pet.id)); requestKey.current = null; }} />
            <span className="cb-checkbox-icon"><Check size={15} /></span>
            <span><strong>{pet.name}</strong><small>{petDescription(pet)}</small></span></label>)}
          {!customer && <p className="cb-empty-small">Tìm khách theo số điện thoại để chọn thú cưng.</p>}
          {customer && pets.length === 0 && <p className="cb-empty-small">Khách chưa có thú cưng. Chọn “Thêm thú cưng” để tạo hồ sơ.</p>}
        </div>
        <div className="cb-divider" />
        <div className="cb-section-heading"><h3>Tìm dịch vụ</h3></div>
        <label className="pwc-shop-search cb-service-search"><Search size={19} aria-hidden="true" />
          <span className="cb-visually-hidden">Nhập tên dịch vụ</span>
          <input value={search} onChange={event => setSearch(event.target.value)} placeholder="Nhập tên dịch vụ" /></label>
        {serviceCategories.length > 2 && (
          <div className="cb-category-pills" role="group" aria-label="Nhóm dịch vụ">
            {serviceCategories.map(cat => (
              <button
                key={cat}
                type="button"
                className={`cb-category-pill ${categoryFilter === cat ? 'is-active' : ''}`}
                onClick={() => setCategoryFilter(cat)}
              >
                {cat === 'ALL' ? 'Tất cả' : cat}
              </button>
            ))}
          </div>
        )}
        {!chosenPets.length && (
          <p className="cb-prereq-note">Chọn khách hàng và đánh dấu ít nhất 1 thú cưng ở bước Khách hàng để bật nút thêm dịch vụ.</p>
        )}
        <div className="cb-service-table">
          <div className="cb-service-table-head"><span>Dịch vụ</span><span>Giá từ</span><span /></div>
          {filteredServices.map(service => {
            const key = petSelectionKey(service.id, chosenPets);
            const included = cart.some(line => line.key === key);
            const unitSuffix = service.unitLabel ? `/${service.unitLabel}` : (service.spa ? '/lần' : '/buổi');
            return <div className="cb-service-row" key={service.id}>
              <div><strong>{service.name}</strong><div className="cb-service-tags">{service.locations.map(location =>
                <span className="cb-chip" key={location}>{COUNTER_BOOKING_LOCATION_LABELS[location]}</span>)}
                <span className="cb-chip cb-chip--workflow">{service.spa ? 'Chăm sóc tại cửa hàng' : 'Theo buổi'}</span></div></div>
              <b>{counterBookingCurrency(service.priceVnd)}<small className="cb-unit-suffix">{Number.isSafeInteger(service.priceVnd) ? unitSuffix : ''}</small></b>
              <button className={included ? 'cb-added-button' : 'cb-add-button'} type="button"
                disabled={included || !chosenPets.length || cart.length >= 20}
                onClick={() => addService(service)}>{included ? 'Đã thêm' : '+ Thêm'}</button>
            </div>;
          })}
          {catalogLoading && <p className="cb-table-message">Đang tải dịch vụ…</p>}
          {catalogError && <p className="cb-feedback cb-feedback-error" role="alert">{catalogError}
            <button type="button" onClick={refreshCatalog}>Thử lại</button></p>}
          {!catalogLoading && !catalogError && !filteredServices.length && <p className="cb-table-message">Không tìm thấy dịch vụ phù hợp.</p>}
        </div>
        <div className="cb-slot-section">
          <div className="cb-slot-title"><h3>Khung giờ tại cửa hàng · {counterBookingDateLabel(date)}</h3>
            <VietnameseDateInput value={date} min={counterBookingLocalDate(0)} max={counterBookingLocalDate(30)}
              disabled={busy} ariaLabel="Chọn ngày làm dịch vụ"
              onChange={next => { setDate(next); requestKey.current = null; }} /></div>
          <div className="cb-slot-list" role="group" aria-label="Khung giờ tại cửa hàng">
            {(!chosenPets.length || !spaPets.length) ? (
              <p className="cb-empty-small">
                {chosenPets.length === 0
                  ? 'Chọn khách hàng, thú cưng và thêm dịch vụ để chọn lịch hẹn phù hợp.'
                  : 'Chỉ cần chọn khung giờ cửa hàng khi giỏ có dịch vụ chăm sóc tại cửa hàng.'}
              </p>
            ) : (
              <>
                {slots.map(slot => <button key={slot} type="button" className={time === slot ? 'is-selected' : ''}
                  aria-pressed={time === slot} onClick={() => { setTime(slot); requestKey.current = null; }}>{slot}</button>)}
                {!slots.length && <p className="cb-empty-small">Chưa có khung giờ khả dụng.</p>}
              </>
            )}
          </div>
          {spaPets.length > 0 && !slotVerified && <p className="cb-slot-unverified">Chưa xác minh được khung giờ với máy chủ, chưa thể đặt lịch.</p>}
          {spaPets.map(row => <fieldset key={row.petId} disabled={busy} className="cb-cart-line-detail">
            <legend>Câu hỏi chăm sóc · {pets.find(pet => pet.id === row.petId)?.name}</legend>
            <label>Có cắn hoặc cào khi bị giữ không?
              <select value={groomingAnswers[row.petId]?.biteOrScratch ?? ''} onChange={event => {
                const value = event.target.value;
                setGroomingAnswers(old => ({ ...old, [row.petId]: { ...old[row.petId], biteOrScratch: value } })); requestKey.current = null;
              }}><option value="">Chọn câu trả lời</option><option value="NO">Không</option><option value="SOMETIMES">Đôi khi</option><option value="YES">Có</option></select>
            </label>
            <label>Có bệnh da hoặc vết thương không?
              <select value={groomingAnswers[row.petId]?.skinCondition ?? ''} onChange={event => {
                const value = event.target.value;
                setGroomingAnswers(old => ({ ...old, [row.petId]: { ...old[row.petId], skinCondition: value } })); requestKey.current = null;
              }}><option value="">Chọn câu trả lời</option><option value="NO">Không</option><option value="YES">Có</option></select>
            </label>
          </fieldset>)}
        </div>
      </section>
      <aside className="cb-panel cb-cart-panel" aria-labelledby="cb-cart-heading">
        <div className="cb-cart-heading"><h2 id="cb-cart-heading">Giỏ dịch vụ</h2><span className="cb-count-chip">{cart.length} dịch vụ</span></div>
        <div className="cb-cart-lines">
          {basketLines.map(line => <CartLine key={line.key} line={line} addresses={addresses}
            addressError={Boolean(rejectedAddressId && rejectedAddressId === line.addressId)}
            onRemove={key => { setCart(old => old.filter(item => item.key !== key)); requestKey.current = null; }}
            onUpdate={updateLine} onNewAddress={setAddressTarget} disabled={busy} />)}
          {!cart.length && <p className="cb-cart-empty">Chọn thú cưng và thêm dịch vụ để bắt đầu.</p>}
        </div>
        {hasFacility && <fieldset className="cb-pickup" disabled={busy || Boolean(pendingReceipt)}>
          <legend>Cách đưa bé đến cửa hàng</legend>
          <div className="cb-pickup-modes">
            <label className={'cb-pickup-toggle' + (pickupEnabled ? '' : ' is-selected')}>
              <input type="radio" name="counter-booking-pickup" checked={!pickupEnabled} onChange={() => selectPickupMode(false)} />
              <span className="cb-radio-icon" aria-hidden="true" />Khách tự mang bé đến cửa hàng
            </label>
            <label className={'cb-pickup-toggle' + (pickupEnabled ? ' is-selected' : '')}>
              <input type="radio" name="counter-booking-pickup" checked={pickupEnabled} disabled={Boolean(pickupFailure)}
                aria-describedby={pickupFailure ? 'cb-pickup-reason' : undefined} onChange={() => selectPickupMode(true)} />
              <span className="cb-radio-icon" aria-hidden="true" />Cửa hàng đón và trả tận nhà, phí theo quãng đường
            </label>
          </div>
          {pickupFailure && <Notice className="cb-pickup-notice" state="warning"
            title={<span id="cb-pickup-reason">{pickupFailure.reason}</span>}
            action={<Button variant="secondary" onClick={() => selectPickupMode(true, pickupFailure.retryAddress ? pickupAddressId : '')}>
              {pickupFailure.retryAddress ? 'Thử lại' : 'Chọn lại địa chỉ'}
            </Button>} />}
          {pickupEnabled && <><label className="cb-pickup-address"><span className="cb-visually-hidden">Địa chỉ đón</span>
            <select className="pwc-control pwc-pickup-address-select" value={pickupAddressId} onChange={event => {
              if (event.target.value === '__new__') setAddressTarget({ type: 'pickup' });
              else selectPickupAddress(event.target.value);
            }}>
              <option value="">Chọn địa chỉ đón</option>
              {addresses.map(address => <option key={address.id} value={address.id}>
                {formatBookingAddress({ label: address.label, location: address.location ?? address.fullAddress ?? address.address, areaName: address.areaName ?? address.areaLabel })}</option>)}
              <option value="__new__">+ Nhập địa chỉ mới</option>
            </select></label>
            {pickupQuote?.allowed && <div className="cb-pickup-distance"><span>Khoảng cách</span><b>
              {Number(pickupQuote.distanceKm).toLocaleString('vi-VN', { maximumFractionDigits: 1, minimumFractionDigits: 1 })} km</b></div>}
          </>}
        </fieldset>}
        {cart.length > 0 && (
          <div className="cb-care-note">
            <label htmlFor="cb-care-note">Dặn dò chăm sóc thêm theo khách (không bắt buộc)</label>
            <textarea
              id="cb-care-note"
              rows={2}
              maxLength={500}
              disabled={busy || Boolean(pendingReceipt)}
              value={careNote}
              placeholder="Ghi chú hỗ trợ nhân viên chăm sóc (không tạo việc bắt buộc hay yêu cầu tự dùng thuốc)."
              onChange={event => { setCareNote(event.target.value); requestKey.current = null; }}
            />
          </div>
        )}
        {breakdownInput ? (
          <div className="cb-checkout-breakdown">
            <PriceBreakdown
              compact
              breakdown={breakdownInput}
              totalLabel="Tổng tiền"
              footnote="Rà soát kỹ giá cơ bản, phụ phí dự kiến, ưu đãi và phí đón trả trước khi thu tiền. Phụ phí phát sinh sau kiểm tra thú cưng (nếu có) cần được khách xác nhận riêng."
            />
          </div>
        ) : (
          <div className="cb-checkout-summary">
            <div><span>Tạm tính</span><b>{counterBookingCurrency(subtotal)}</b></div>
            <div><span>Giảm giá hạng {counterBookingTierLabel(customer?.tier?.code ?? customer?.tierCode)}</span>
              <b>{discount === null ? '—' : '− ' + counterBookingCurrency(discount)}</b></div>
            {pickupEnabled && pickupQuote?.allowed && <div><span>Phí đón (cả hai chiều)</span><b>{counterBookingCurrency(pickupFee)}</b></div>}
            <div className="cb-total"><span>Tổng tiền</span><strong>{counterBookingCurrency(total)}</strong></div>
          </div>
        )}
        {quoteError && <p role="alert" className="cb-feedback cb-feedback-error">{quoteError}</p>}
        <div className="cb-responsibility-consent">
          <label className="cb-responsibility-label">
            <input
              ref={responsibilityRef}
              type="checkbox"
              checked={responsibilityAccepted}
              disabled={busy || Boolean(pendingReceipt) || policyRefreshPending}
              aria-required="true"
              aria-invalid={responsibilityError ? 'true' : undefined}
              aria-describedby={responsibilityError ? 'cb-responsibility-error' : undefined}
              onChange={event => {
                const checked = event.target.checked;
                setResponsibilityAccepted(checked);
                acceptedPolicyKeyRef.current = checked ? policyIdentityKey(quote?.responsibilityPolicy) : '';
                if (checked && responsibilityError) setResponsibilityError('');
                requestKey.current = null;
              }}
            />
            <span>
              Khách đồng ý{' '}
              <a href="/policies/booking" target="_blank" rel="noopener noreferrer">
                chính sách trách nhiệm
              </a>
            </span>
          </label>
          {responsibilityError && (
            <p id="cb-responsibility-error" className="cb-field-error" role="alert">
              {responsibilityError}
            </p>
          )}
        </div>
        <fieldset className="cb-payment-method"><legend>Cách thanh toán</legend>
          {[['COUNTER_CASH', 'Tiền mặt'], ['COUNTER_VIETQR', 'VietQR']].map(([value, label]) =>
            <label className={paymentMethod === value ? 'is-selected' : ''} key={value}>
              <input type="radio" name="counter-booking-payment" value={value} checked={paymentMethod === value}
                disabled={busy || Boolean(pendingReceipt) || (Boolean(cashFallback) && value === 'COUNTER_VIETQR')}
                onChange={() => { setPaymentMethod(value); requestKey.current = null; }} />
              {label}</label>)}
        </fieldset>
        <button type="button" className="pwc-shop-primary-button cb-checkout-button" disabled={!ready} onClick={checkout}>
          {busy ? 'Đang xử lý…' : paymentMethod === 'COUNTER_CASH' ? 'Đã nhận đủ tiền mặt · Đặt lịch' : 'Tạo mã VietQR'}
        </button>
        <p className="cb-checkout-footnote">Phụ thu phát sinh khi nhận thú (nếu có) trả khi nhận lại thú cưng.</p>
        {checkoutMessage && <p className="cb-feedback cb-checkout-feedback" role="status">{checkoutMessage}</p>}
        {completedReceipt && (
          <div className="cb-completion-card" role="region" aria-label="Kết quả đặt dịch vụ và chứng từ">
            <strong>Hoàn tất tiếp nhận &amp; ghi nhận thanh toán</strong>
            <p>Khách không cần đăng nhập vẫn có thể nhận phiếu xác nhận thanh toán tại quầy (khổ 80 mm hoặc A4).</p>
            {completedReceiptTargets.length > 0 && (
              <div className="cb-completion-actions">
                {completedReceiptTargets.map(target => (
                  <button
                    key={`${target.sourceType}:${target.sourceId}`}
                    type="button"
                    className="pwc-shop-outline-button cb-receipt-open-btn"
                    onClick={() => setReceiptModalTarget(target)}
                  >
                    Xem &amp; In phiếu thu · {target.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
        {cashFallback?.expired && <p className="cb-feedback cb-checkout-feedback" role="status">{CASH_FALLBACK_EXPIRED}</p>}
        {cashFallback?.received && !cashFallback.expired && <p className="cb-feedback cb-checkout-feedback" role="status">
          Đã nhận chuyển khoản VietQR cho mã cũ. Nếu thu tiền mặt, khoản chuyển khoản sẽ được ghi hoàn cho kế toán.
        </p>}
        {vietQrPayment?.status === 'PENDING' && <CounterVietQr key={vietQrPayment.receiptId} payment={vietQrPayment} />}
        {pendingReceipt && <div className="cb-vietqr-actions">
          <Button disabled={busy} onClick={checkPayment}>Kiểm tra thanh toán VietQR</Button>
          <Button variant="secondary" disabled={busy} onClick={() => cancelPayment(true)}>Đổi sang tiền mặt</Button>
          <Button variant="secondary" disabled={busy} onClick={() => cancelPayment()}>Huỷ VietQR</Button>
        </div>}
        {!quote && cart.length > 0 && <p className="cb-quote-note">Chỉ có thể thu tiền sau khi máy chủ xác nhận giá và lịch.</p>}
      </aside>
    </div>
    {petDialogOpen && <PetDialog breeds={breeds ?? []} catalogError={breedCatalogError}
      onCancel={() => setPetDialogOpen(false)} onSave={savePet} busy={petSaving} />}
    {petError && <p className="cb-feedback cb-feedback-error" role="alert">{petError}</p>}
    {addressTarget && customer && <CounterAddressDialog api={api} customerId={customer.id}
      onSaved={savedAddress} onClose={() => setAddressTarget(null)} />}
    <PaymentReceiptModal
      open={Boolean(receiptModalTarget)}
      onClose={() => setReceiptModalTarget(null)}
      sourceType={receiptModalTarget?.sourceType}
      sourceId={receiptModalTarget?.sourceId}
    />
  </section>;
}
