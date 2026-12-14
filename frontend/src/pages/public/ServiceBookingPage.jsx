import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ArrowLeft, ArrowRight, CalendarCheck, Check, MapPin, Pencil, RefreshCw } from 'lucide-react';
import { useSession } from '../../contexts/SessionContext.jsx';
import { hasRole } from '../../utils/role-access.js';
import { useApiResource } from '../../hooks/useApiResource.js';
import { usePhoneApp } from '../../hooks/usePhoneApp.js';
import { createServiceBasketApi } from '../../services/service-basket-api.js';
import { loadPublicCatalog } from '../../services/public-catalog-api.js';
import { formatCatalogPrice } from '../../utils/catalog-format.js';
import { apiErrorFeedback } from '../../utils/api-error-feedback.js';
import { canBookOnline, groomingPath, homeLocations, onlineLocations, isShopGrooming } from '../../utils/shop-grooming.js';
import { Button, Dialog, Select } from '../../components/ui/index.js';
import { ServiceBackLink } from '../../components/ui/ServiceBackLink.jsx';
import { serviceVisual } from './service-visuals.js';
import { RecurringSchedule } from '../../components/calendar/RecurringSchedule.jsx';
import { BookingDateTime } from '../../components/calendar/BookingDateTime.jsx';
import { UC25BookingDateTime } from './UC25BookingDateTime.jsx';
import { formatBookingDateTime, vietnamDate, vietnamDateTime } from '../../utils/calendar-date.js';
import { BookingConfirmation, markBookingSavedToast } from './BookingCheckout.jsx';
import { QuotePriceSummary } from '../../components/common/QuotePriceSummary.jsx';
import { BookingPetDropdown, bookingPetLabel } from './BookingPetDropdown.jsx';
import { BookingDirectVisitEntry } from './BookingDirectVisitEntry.jsx';
import { BookingSinglePriceSummary } from './BookingSinglePriceSummary.jsx';
import { BookingScheduleReview } from './BookingScheduleReview.jsx';
import { PickupSelectionField, pickupInput, pickupPrice, pickupReady } from '../../components/common/PickupSelectionField.jsx';
import { PET_CARE_LABELS } from '../../utils/customer-pet-profile.js';
import {
  ADDRESS_NOT_SERVED, BOOKING_VISIT_LIMIT, BOOKING_VISIT_LIMIT_MESSAGE, BOOKING_VISITS_OVERLAP,
  CARE_INSTRUCTIONS_CONSENT_REQUIRED, CARE_INSTRUCTIONS_PROFILE_CHANGED,
  GROOMING_DEBT_BLOCKS_BOOKING, PET_ALREADY_BOOKED, PET_PRICE_REVIEW, PICKUP_DISTANCE_UNAVAILABLE_MESSAGE,
  RESPONSIBILITY_POLICY_CHANGED, RESPONSIBILITY_POLICY_UNAVAILABLE, STAFF_PROPOSES_REPLACEMENT
} from '../../constants/booking-messages.js';
import { CareInstructionsEditor } from '../../components/care/CareInstructionsEditor.jsx';
import { buildCareInstructionsSignature, summarizeCareDraft } from '../../utils/service-care-prompts.js';
import { formatBookingAddress } from '../../utils/address-display.js';
import { comboDiscountLabel } from '../../utils/pricing-labels.js';
import './service-booking.css';

import { bookingMoney, bookingNoticeVisitIndex, bookingNoticeMinutes, noticeLabel, noticeMessage, rememberBookingPaymentBack, spanMessage } from '../../utils/booking-presentation.js';

const MSG01 = 'Trường này là bắt buộc.';
const MSG19 = noticeMessage(2);
const scheduleLabel = formatBookingDateTime;
const profileNotes = pet => Object.entries(pet?.careProfile ?? {})
  .filter(([, field]) => field?.status === 'KNOWN' && typeof field.value === 'string' && field.value.trim())
  .map(([key, field]) => `${PET_CARE_LABELS[key] ?? key}: ${field.value.trim()}`);
const locations = { HOME: 'Tại nhà', FACILITY: 'Tại cửa hàng', OUTDOOR: 'Ngoài trời' };
const reviewableSitterReasons = ['DAY_OFF', 'OUTSIDE_WORKING_HOURS', 'SLOT_UNAVAILABLE', 'WORK_AREA_MISMATCH',
  'TRAVEL_TIME_CONFLICT', 'TRAVEL_REVIEW_REQUIRED', 'CONTRACT_REQUIRED', 'CONTRACT_HOURS_EXCEEDED',
  'SERVICE_CAPABILITY_REQUIRED', 'PET_CAPABILITY_MISMATCH'];
const uncertainResponse = error => ['NETWORK_ERROR', 'TIMEOUT', 'HTTP_ERROR', 'COMMAND_PENDING', 'INVALID_RESPONSE', 'ABORTED'].includes(error.code) || error.status >= 500;

function unavailableText(code) {
  return ({ OUTSIDE_WORKING_HOURS: 'Không có ca làm việc trong lịch đã chọn.', SLOT_UNAVAILABLE: 'Đã có lịch khác trong khung giờ này.',
    WORK_AREA_MISMATCH: 'Không đăng ký khu vực của địa chỉ đã chọn.', PET_CAPABILITY_MISMATCH: 'Chưa đáp ứng hồ sơ thú cưng.',
    CONTRACT_REQUIRED: 'Hợp đồng chưa bao phủ lịch đã chọn.', DAY_OFF: 'Nghỉ trong ngày đã chọn.',
    TRAVEL_TIME_CONFLICT: 'Không đủ thời gian di chuyển.', ROUTING_UNAVAILABLE: 'Chưa xác minh được thời gian di chuyển.',
    TRAVEL_REVIEW_REQUIRED: 'Chưa xác minh được thời gian di chuyển.', CONTRACT_HOURS_EXCEEDED: 'Vượt giới hạn giờ làm việc theo hợp đồng.',
    SERVICE_CAPABILITY_REQUIRED: 'Chưa được xác nhận năng lực cho dịch vụ này.' })[code]
    ?? 'Không rảnh ở buổi này.';
}

function errorText(error, petName = 'bé') {
  if (error.noticeMinutes && ['BOOKING_NOTICE_REQUIRED', 'HOME_BOOKING_NOTICE_REQUIRED'].includes(error.code))
    return noticeMessage(error.noticeHours ?? 2, error.noticeMinutes);
  if (['PRICING_REVIEW_REQUIRED', 'SURCHARGE_REVIEW_REQUIRED'].includes(error.code)) {
    const reason = error.fieldErrors?.petTraits;
    return [PET_PRICE_REVIEW(petName), typeof reason === 'string' && reason.length <= 1000 ? reason : ''].filter(Boolean).join(' ');
  }
  return ({ QUOTE_CHANGED: 'Hồ sơ, giá hoặc điều kiện đã thay đổi. Vui lòng lấy báo giá mới.',
    PRICING_POLICY_UNAVAILABLE: 'Dịch vụ chưa có chính sách giá có hiệu lực. Vui lòng liên hệ Paw World hoặc thử lại sau.',
    BOOKING_NOTICE_REQUIRED: MSG19,
    HOME_BOOKING_NOTICE_REQUIRED: MSG19,
    SLOT_INVALID: 'Lịch chăm sóc chưa đáp ứng thời hạn đặt trước. Vui lòng kiểm tra lại thời gian.',
    PREFERRED_SITTER_HISTORY_REQUIRED: 'Bạn chỉ có thể chọn người chăm sóc đã từng chăm thú cưng này trước đó.',
    RESOURCE_NOT_FOUND: 'Không tìm thấy báo giá. Vui lòng lấy báo giá mới.',
    CARE_INSTRUCTIONS_CONSENT_REQUIRED,
    CARE_INSTRUCTIONS_PROFILE_CHANGED,
    BOOKING_DURATION_CHANGED: 'Thời lượng mỗi buổi đã thay đổi. Vui lòng tải lại dịch vụ và lấy báo giá mới.',
    CHECKOUT_QUOTE_EXPIRED: 'Báo giá đã hết hạn. Vui lòng lấy báo giá mới.',
    CHECKOUT_ADDRESS_UNAVAILABLE: 'Địa chỉ đã chọn không còn khả dụng. Vui lòng chọn lại hoặc cập nhật địa chỉ.',
    PICKUP_QUOTE_CHANGED: 'Phí đón trả vừa thay đổi. Vui lòng chọn lại địa chỉ đón để lấy phí mới.',
    PICKUP_DISTANCE_EXCEEDED: 'Địa chỉ đón vượt quá khoảng cách cho phép. Bạn có thể tự mang thú cưng đến cửa hàng.',
    PICKUP_DISTANCE_UNAVAILABLE: PICKUP_DISTANCE_UNAVAILABLE_MESSAGE,
    ADDRESS_CONFIRMATION_REQUIRED: 'Vui lòng chọn lại địa chỉ đón đã xác nhận.',
    QUOTE_ALREADY_USED: 'Báo giá này đã được dùng để đặt dịch vụ.',
    SITTER_NOT_ELIGIBLE: 'Người chăm sóc này không còn khả dụng. Vui lòng chọn lại hoặc để Paw World sắp xếp.',
    SLOT_UNAVAILABLE: 'Người chăm sóc đã có lịch khác trong khung giờ này.',
    OUTSIDE_WORKING_HOURS: 'Lịch này nằm ngoài ca đăng ký của người chăm sóc.',
    WORK_AREA_MISMATCH: 'Địa chỉ nằm ngoài khu vực người chăm sóc đã đăng ký.',
    CONTRACT_REQUIRED: 'Người chăm sóc chưa có hợp đồng bao phủ lịch này.',
    MATCH_EXPIRED: 'Lựa chọn đã hết hạn. Vui lòng kiểm tra lại trước khi xác nhận.',
    MATCH_CHANGED: 'Hồ sơ hoặc lịch đã thay đổi. Vui lòng kiểm tra lại.',
    MATCH_ALREADY_USED: 'Yêu cầu này đã tạo đơn. Vui lòng kiểm tra đơn của bạn.',
    MSG20: 'Một lịch đặt kéo dài tối đa 30 ngày.',
    ADDRESS_OUT_OF_SERVICE_AREA: ADDRESS_NOT_SERVED,
    RESPONSIBILITY_POLICY_UNAVAILABLE,
    RESPONSIBILITY_POLICY_CHANGED,
    VALIDATION_FAILED: 'Kiểm tra thời lượng, ngày giờ, địa chỉ và số buổi trước khi tiếp tục.' })[error.code]
    || apiErrorFeedback(error, 'Chưa hoàn tất được thao tác. Vui lòng thử lại.');
}

// Each selected pet is priced as an independent booking. Never pass multiple
// pets to the legacy pricing basket (its discount is based on all item visits).
async function quoteSelectedPets(api, selections, pets, signal) {
  if (selections.length === 1) return api.quote(selections, ...(signal ? [{ signal }] : []));
  const petQuotes = await Promise.all(selections.map(async (selection, index) => {
    try {
      return { petId: selection.petIds[0], petName: pets.find(pet => (pet.id || pet._id) === selection.petIds[0])?.name,
        quote: await api.quote([selection], ...(signal ? [{ signal }] : [])) };
    } catch (failure) {
      failure.bookingPetName = pets.find(pet => (pet.id || pet._id) === selections[index].petIds[0])?.name;
      throw failure;
    }
  }));
  const totalVnd = petQuotes.reduce((sum, row) => sum + row.quote.totalVnd, 0);
  if (!Number.isSafeInteger(totalVnd)) throw Object.assign(new Error('Invalid total'), { code: 'INVALID_RESPONSE' });
  return { petQuotes, totalVnd, expiresAt: petQuotes.reduce((earliest, row) => Date.parse(row.quote.expiresAt) < Date.parse(earliest) ? row.quote.expiresAt : earliest, petQuotes[0].quote.expiresAt) };
}

function BookingPetPriceSummary({ quote, service, pickupFee, mobile = false }) {
  const [page, setPage] = useState(0);
  const [expandedPet, setExpandedPet] = useState(null);
  if (!quote.petQuotes) return <QuotePriceSummary quote={{ ...quote, totalVnd: quote.totalVnd + pickupFee }} services={[service]}
    pickupFeeVnd={pickupFee} className="booking-review booking-review--price" showBreakdown />;
  const rows = quote.petQuotes;
  const pageSize = 5, pageCount = Math.max(1, Math.ceil(rows.length / pageSize));
  const currentPage = Math.min(page, pageCount - 1);
  const money = value => new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' }).format(value);
  const sum = field => rows.reduce((total, row) => total + (row.quote[field] ?? 0), 0);
  const base = sum('baseVnd'), surcharge = sum('surchargeVnd');
  const totalPickupFee = pickupFee * rows.length;
  const movePage = next => { setPage(next); setExpandedPet(null); };
  return <div className="booking-pet-prices">
    <h4>Chi tiết báo giá</h4>
    <p className="booking-pet-prices__hint">{rows.length} thú cưng · {rows.length} lịch đặt riêng</p>
    {mobile ? <div className="booking-pet-prices__mobile" aria-label="Giá từng thú cưng">
      {rows.slice(currentPage * pageSize, (currentPage + 1) * pageSize).map(row => <details key={row.petId}>
        <summary><span className="booking-pet-prices__mobile-label"><strong>{row.petName}</strong>
          <span className="booking-disclosure-action booking-disclosure-action--closed">Xem chi tiết</span>
          <span className="booking-disclosure-action booking-disclosure-action--open">Thu gọn</span>
        </span><span className="booking-pet-prices__mobile-amount">{money(row.quote.totalVnd + pickupFee)}</span></summary>
        <QuotePriceSummary quote={{ ...row.quote, totalVnd: row.quote.totalVnd + pickupFee }} services={[service]}
          pickupFeeVnd={pickupFee} className="booking-review booking-review--price" showBreakdown />
      </details>)}
    </div> : <div className="booking-pet-prices__scroll" role="region" aria-label="Bảng báo giá từng thú cưng" tabIndex={0}>
      <table className="booking-pet-prices__table" aria-label="Giá từng thú cưng">
        <thead><tr><th scope="col">Thú cưng</th><th scope="col">Giá cơ bản</th><th scope="col">Phụ phí</th><th scope="col">Thành tiền</th><th scope="col">Chi tiết</th></tr></thead>
        {rows.slice(currentPage * pageSize, (currentPage + 1) * pageSize).map(row => <tbody key={row.petId}>
          <tr>
            <th scope="row">{row.petName}</th><td>{money(row.quote.baseVnd)}</td><td>{money(row.quote.surchargeVnd)}</td>
            <td><strong>{money(row.quote.totalVnd + pickupFee)}</strong></td>
            <td><button type="button" className="booking-pet-prices__toggle" aria-expanded={expandedPet === row.petId}
              aria-label={`${expandedPet === row.petId ? 'Thu gọn' : 'Xem chi tiết giá'} ${row.petName}`}
              onClick={() => setExpandedPet(current => current === row.petId ? null : row.petId)}>
              {expandedPet === row.petId ? 'Thu gọn' : 'Xem chi tiết'}
            </button></td>
          </tr>
          {expandedPet === row.petId && <tr className="booking-pet-prices__expanded"><td colSpan={5}>
            <QuotePriceSummary quote={{ ...row.quote, totalVnd: row.quote.totalVnd + pickupFee }} services={[service]}
              pickupFeeVnd={pickupFee} className="booking-review booking-review--price" showBreakdown />
          </td></tr>}
        </tbody>)}
      </table>
    </div>}
    {pageCount > 1 && <div className="booking-pet-prices__pagination" aria-label="Phân trang báo giá">
      <span aria-live="polite">{currentPage * pageSize + 1}–{Math.min((currentPage + 1) * pageSize, rows.length)} / {rows.length} thú cưng</span>
      <div><button type="button" className="booking-pet-prices__toggle" disabled={currentPage === 0} onClick={() => movePage(currentPage - 1)} aria-label="Trang báo giá trước">‹</button>
        <span>{currentPage + 1}/{pageCount}</span>
        <button type="button" className="booking-pet-prices__toggle" disabled={currentPage + 1 === pageCount} onClick={() => movePage(currentPage + 1)} aria-label="Trang báo giá sau">›</button></div>
    </div>}
    <dl className="booking-review booking-review--price booking-pet-prices__totals">
      <div><dt>Tổng giá cơ bản</dt><dd>{money(base)}</dd></div>
      <div><dt>Tổng phụ phí</dt><dd>{money(surcharge)}</dd></div>
      <div><dt>Tạm tính</dt><dd>{money(base + surcharge)}</dd></div>
      <div><dt>{comboDiscountLabel({ visitCount: (rows[0]?.quote?.items ?? []).reduce((sum, item) => sum + (item.visitCount ?? 0), 0), comboPerVisitBps: rows[0]?.quote?.comboPerVisitBps, comboMaxBps: rows[0]?.quote?.comboMaxBps })}</dt><dd>− {money(sum('discountVnd'))}</dd></div>
      <div><dt>Giảm giá theo hạng</dt><dd>− {money(sum('tierDiscountVnd'))}</dd></div>
      <div><dt>Tổng số tiền được giảm</dt><dd>{money(sum('discountVnd') + sum('tierDiscountVnd'))}</dd></div>
      {totalPickupFee > 0 && <div><dt>Phí đón và trả tận nhà (theo khoảng cách)</dt><dd>{money(totalPickupFee)}</dd></div>}
      <div className="booking-pet-prices__grand-total"><dt>Tổng tiền tất cả lịch đặt</dt><dd><strong>{money(quote.totalVnd + totalPickupFee)}</strong></dd></div>
    </dl>
  </div>;
}

export function BookingFlow({ service, api, onBooked, onStepChange, requireResponsibilityPolicy = false, fixedVisitDuration = false, requireCareConfirmation = false, allowMultiplePets = false, singlePetLayout = false, mobile = false }) {
  const serviceUnit = service.price?.unitLabel ?? 'lượt';
  const unit = fixedVisitDuration && !['ngày', 'km'].includes(serviceUnit) ? 'lượt' : serviceUnit, boarding = unit === 'ngày';
  const hasVisitUnits = ['tiếng', '30 phút', 'ngày', 'km'].includes(serviceUnit);
  const visitUnitsLabel = serviceUnit === 'ngày' ? 'Số ngày mỗi lượt' : serviceUnit === 'km' ? 'Khoảng cách mỗi lượt (km)' : 'Số đơn vị mỗi lượt (' + serviceUnit + ')';
  const load = useCallback(async ({ signal }) => {
    const [pets, addresses, options] = await Promise.all([api.pets({ signal }), api.addresses({ signal }), api.checkoutOptions({ signal })]);
    if (pets.pending || addresses.pending || options.pending) return { pending: true, data: null };
    return { data: { pets: pets.data ?? [], addresses: addresses.data ?? [], options: options.data ?? {} } };
  }, [api]);
  const setup = useApiResource(load);
  const pets = setup.data?.pets ?? [];
  const addresses = useMemo(() => setup.data?.addresses ?? [], [setup.data]);
  const places = fixedVisitDuration ? onlineLocations(service) : homeLocations(service);
  const location = places.length === 1 ? places[0] : '';
  const [petIds, setPetIds] = useState([]);
  const petId = petIds[0] ?? '';
  const compatible = pet => service.species.includes(pet.species);
  const selectedPet = pets.find(pet => (pet.id || pet._id) === petId && compatible(pet));
  const selectedPets = petIds.flatMap(id => pets.filter(pet => (pet.id || pet._id) === id && compatible(pet)));
  const multiple = petIds.length > 1;
  const petVersion = selectedPet?.version ?? 0;
  const profile = selectedPets.length === petIds.length && selectedPets.length ? selectedPets.map(pet => `${pet.id || pet._id}:${pet.version ?? 0}`).join('|') : null;
  const [confirmedCareProfile, setConfirmedCareProfile] = useState(null), [careError, setCareError] = useState('');
  const [careEditorOpen, setCareEditorOpen] = useState(false);
  const [careDraftByPet, setCareDraftByPet] = useState({});
  const [careFocusRequested, setCareFocusRequested] = useState(false);
  const careConfirmRef = useRef(null);
  const careSectionRef = useRef(null);
  const [confirmedCareSignature, setConfirmedCareSignature] = useState(null);
  const [addressId, setAddressId] = useState(''), [units, setUnits] = useState('1'), [count, setCount] = useState('1');
  const [starts, setStarts] = useState(['']), [activeVisit, setActiveVisit] = useState(0), [editingRepeat, setEditingRepeat] = useState(false);
  const [editingCalendarVisit, setEditingCalendarVisit] = useState(false);
  const [removedVisit, setRemovedVisit] = useState(null);
  const visitSelector = useRef(null);
  const focusVisitAfterCalendarPick = useRef(false);
  useEffect(() => {
    if (!focusVisitAfterCalendarPick.current) return;
    focusVisitAfterCalendarPick.current = false;
    visitSelector.current?.focus();
  }, [activeVisit]);
  // Each pickup belongs to a stable visit identity, not to a reusable array index.
  const [pickupSlots, setPickupSlots] = useState([{ id: 0, value: null }]);
  const nextPickupId = useRef(1);
  const pickups = pickupSlots.map(slot => slot.value);
  const [visitLocations, setVisitLocations] = useState([]), [careRequirements, setCareRequirements] = useState('');
  const [step, setStep] = useState(0), [quote, setQuote] = useState(null);
  useEffect(() => { onStepChange?.(step); }, [step, onStepChange]);
  const serverNowOffsetMs = useMemo(() => {
    const parsed = Date.parse(setup.data?.options?.serverNow);
    return Number.isFinite(parsed) ? parsed - Date.now() : 0;
  }, [setup.data?.options?.serverNow]);
  const [preview, setPreview] = useState(null);
  const automaticQuote = useRef(null);
  const [available, setAvailable] = useState(null), [selected, setSelected] = useState(''), [consent, setConsent] = useState(false);
  const [selectedByPet, setSelectedByPet] = useState({});
  const [msg162Dialog, setMsg162Dialog] = useState(null);
  const [previousPrice, setPreviousPrice] = useState(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [petError, setPetError] = useState(''), [addressError, setAddressError] = useState(''), [locationError, setLocationError] = useState(''), [consentError, setConsentError] = useState(''), [scheduleError, setScheduleError] = useState(null), [uncertain, setUncertain] = useState(false);
  const [debtReported, setDebtReported] = useState(false);
  const [bookingConflict, setBookingConflict] = useState('');
  const bookingConflictAlert = useRef(null);
  const draftForm = useRef(null);
  const [draftFocus, setDraftFocus] = useState(null);
  const [draftCountError, setDraftCountError] = useState('');
  const countTooHigh = Number(count) > BOOKING_VISIT_LIMIT;
  // UC25 only: wait for React to render the failing visit and its error
  // before focusing and scrolling. Background quote previews never request focus.
  useEffect(() => {
    if (!singlePetLayout || !draftFocus || step !== 0 || busy || setup.status !== 'success') return;
    const form = draftForm.current;
    if (!form) return;
    const target = draftFocus.element?.isConnected ? draftFocus.element
      : (draftFocus.selector ? form.querySelector(draftFocus.selector) : null) ?? form.querySelector('[data-uc25-error="general"]');
    if (target) {
      target.focus({ preventScroll: true });
      target.scrollIntoView?.({ block: 'center', inline: 'nearest', behavior: 'instant' });
    }
    setDraftFocus(null);
  }, [singlePetLayout, draftFocus, step, busy, setup.status]);
  function focusDraft(selector) {
    if (singlePetLayout) setDraftFocus({ selector });
  }
  function focusInvalidNative(event) {
    // Keep native constraint validation and its message; only adjust the first
    // invalid field's scroll position, not every invalid event in the form.
    if (!singlePetLayout || Array.from(event.currentTarget.elements).find(field => field.willValidate && !field.validity.valid) !== event.target) return;
    if (event.target.dataset.uc25Error === 'count') setDraftCountError('Vui lòng nhập số buổi hợp lệ.');
    setDraftFocus({ element: event.target });
  }
  useEffect(() => {
    if (bookingConflict) bookingConflictAlert.current?.focus();
  }, [bookingConflict]);
  const generation = useRef(0), command = useRef(null), locked = useRef(false);
  const durationMinutes = unit === 'tiếng' ? Number(units) * 60 : unit === '30 phút' ? Number(units) * 30 : service.details?.durationMinutes ?? 60;
  const quoteAlive = quote && Date.parse(quote.expiresAt) > Date.now() + serverNowOffsetMs;
  const visitLocation = index => visitLocations[index] ?? location;
  const activeLocation = visitLocation(activeVisit);
  const pickupFee = pickups.reduce((sum, item, index) => sum + (visitLocation(index) === 'FACILITY' ? pickupPrice(item) : 0), 0);
  const pickupsValid = pickups.every((item, index) => visitLocation(index) !== 'FACILITY' || pickupReady(item));
  const selectedAddress = useMemo(
    () => addresses.find(address => (address.id || address._id) === addressId),
    [addresses, addressId]
  );
  const defaultHomeAccessNote = (activeLocation || location) === 'FACILITY'
    ? ''
    : (typeof selectedAddress?.privateAccessNotes === 'string' ? selectedAddress.privateAccessNotes : '');
  const currentCareDraft = useMemo(() => {
    if (!selectedPet) return { pets: [], tasks: [], homeAccessNote: '' };
    const id = selectedPet.id || selectedPet._id;
    const saved = careDraftByPet[id];
    if (saved) {
      const keepManualAccessNote = saved.homeAccessNoteEdited === true && saved.homeAccessNoteAddressId === addressId;
      return {
        pets: saved.pets,
        tasks: saved.tasks,
        homeAccessNote: keepManualAccessNote ? saved.homeAccessNote : defaultHomeAccessNote
      };
    }
    const cp = selectedPet.careProfile ?? {};
    return {
      pets: [{
        petId: id,
        name: selectedPet.name,
        feeding: cp.feeding?.status === 'KNOWN' ? cp.feeding.value : '',
        medicine: cp.medication?.status === 'KNOWN' ? cp.medication.value : '',
        behavior: cp.handling?.status === 'KNOWN' ? cp.handling.value : '',
        careRequirements: cp.careRequirements?.status === 'KNOWN' ? cp.careRequirements.value : ''
      }],
      tasks: [],
      homeAccessNote: defaultHomeAccessNote
    };
  }, [selectedPet, careDraftByPet, addressId, defaultHomeAccessNote]);
  const careSignature = useMemo(() => {
    if (!profile) return null;
    if (singlePetLayout && selectedPet) {
      return buildCareInstructionsSignature({
        petId: selectedPet.id || selectedPet._id,
        petVersion: selectedPet.version ?? 0,
        serviceId: service.id,
        location: activeLocation || location || '',
        pets: currentCareDraft.pets,
        tasks: currentCareDraft.tasks,
        homeAccessNote: currentCareDraft.homeAccessNote
      });
    }
    return profile;
  }, [profile, singlePetLayout, selectedPet, service.id, activeLocation, location, currentCareDraft]);
  const careConfirmed = Boolean(
    careSignature && (singlePetLayout ? confirmedCareSignature === careSignature : confirmedCareProfile === profile)
  );
  const previousCareSignatureRef = useRef(null);
  const [careReconfirmNotice, setCareReconfirmNotice] = useState(false);
  useEffect(() => {
    const prevSig = previousCareSignatureRef.current;
    previousCareSignatureRef.current = careSignature;
    if (singlePetLayout && prevSig && prevSig !== careSignature && confirmedCareSignature === prevSig) {
      setConfirmedCareSignature(null);
      setCareReconfirmNotice(true);
    }
  }, [careSignature, confirmedCareSignature, singlePetLayout]);
  useEffect(() => {
    if (step === 0 && careFocusRequested) {
      setCareFocusRequested(false);
      setCareEditorOpen(true);
      careSectionRef.current?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
      careConfirmRef.current?.focus?.();
    }
  }, [step, careFocusRequested]);
  useEffect(() => () => { generation.current++; }, []);
  const quoteSelection = useMemo(() => ({
    serviceId: service.id, petIds: [petId], durationMinutes, visitCount: Number(count),
    ...(boarding ? { dayCount: Number(units) } : {}),
    ...(unit === 'km' ? { distanceMeters: Math.round(Number(units) * 1000) } : {})
  }), [service.id, petId, durationMinutes, count, boarding, units, unit]);
  const quoteSelections = useMemo(() => petIds.map(id => ({ ...quoteSelection, petIds: [id] })), [petIds, quoteSelection]);

  const invalidate = useCallback(() => {
    generation.current++;
    setDraftFocus(null);
    setDraftCountError('');
    setRemovedVisit(null);
    setQuote(null);
    setAvailable(null);
    setSelected('');
    setSelectedByPet({});
    setConsent(false);
    setMsg162Dialog(null);
    setBookingConflict('');
    setError('');
    setPetError('');
    setAddressError('');
    setLocationError('');
    setConsentError('');
    setConfirmedCareProfile(null);
    setCareError('');
    setScheduleError(null);
  }, []);

  const previousSetup = useRef(null), refreshingSetup = useRef(false);
  const retrySetup = setup.retry;
  useEffect(() => {
    if (setup.status !== 'loading') refreshingSetup.current = false;
    if (setup.status !== 'success') return;
    const before = previousSetup.current;
    const after = setup.data;
    previousSetup.current = after;
    if (!before || before === after) return;
    const find = (rows, id) => rows.find(row => (row.id || row._id) === id);
    const changed = (oldValue, newValue) => JSON.stringify(oldValue) !== JSON.stringify(newValue);
    const nextPet = find(after.pets, petId);
    const nextAddress = find(after.addresses, addressId);
    const petChanged = petIds.some(id => changed(find(before.pets, id), find(after.pets, id)));
    const addressChanged = Boolean(addressId && changed(find(before.addresses, addressId), nextAddress));
    const pickupChanged = slot => Boolean(slot.value?.addressId && (
      slot.value.status === 'loading' || changed(find(before.addresses, slot.value.addressId), find(after.addresses, slot.value.addressId))));
    const changedPickups = pickupSlots.filter(pickupChanged);
    const optionsChanged = ['responsibilityPolicyVersionId', 'bookingLimits', 'paymentWindowMinutes', 'facilityAddress', 'groomingPaymentOutstanding']
      .some(key => changed(before.options[key], after.options[key]));
    if (!petChanged && !addressChanged && !changedPickups.length && !optionsChanged) return;
    // Never discard a command whose outcome is still unknown. The server rechecks all inputs.
    if (uncertain) return;
    automaticQuote.current?.abort();
    setPreview(null);
    invalidate();
    setStep(0);
    if (petChanged) {
      setPetIds(current => current.filter(id => {
        const pet = find(after.pets, id);
        return pet && service.species.includes(pet.species);
      }));
      if (!singlePetLayout || !nextPet || !service.species.includes(nextPet.species))
        setCareRequirements(requireCareConfirmation ? '' : profileNotes(nextPet).join('\n'));
    }
    if (addressChanged && (!nextAddress || nextAddress.served === false)) setAddressId('');
    if (changedPickups.length) {
      setPickupSlots(current => current.map(slot => changedPickups.some(item => item.id === slot.id)
        ? { id: nextPickupId.current++, value: { addressId: '', status: 'idle' } } : slot));
    }
  }, [setup.status, setup.data, petId, petIds, addressId, pickupSlots, uncertain, service.species, requireCareConfirmation, singlePetLayout, invalidate]);

  useEffect(() => {
    function refresh() {
      if (document.visibilityState === 'hidden' || setup.status === 'loading' || refreshingSetup.current || locked.current || busy || uncertain || editingRepeat) return;
      refreshingSetup.current = true;
      automaticQuote.current?.abort();
      setPreview(null);
      retrySetup();
    }
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [retrySetup, setup.status, busy, uncertain, editingRepeat]);

  function schedule(selectedStarts = starts, selectedPickups = pickups, selectedLocations = visitLocations) {
    return selectedStarts.map((start, index) => ({
      itemIndex: 0,
      startAt: new Date(start + '+07:00').toISOString(),
      location: selectedLocations[index] ?? location,
      ...(selectedLocations[index] !== 'FACILITY' && (selectedLocations[index] ?? location) !== 'FACILITY' ? { addressId } : {}),
      ...((selectedLocations[index] ?? location) === 'FACILITY' && pickupInput(selectedPickups[index]) ? { pickup: pickupInput(selectedPickups[index]) } : {}),
      ...(careRequirements.trim() ? { careRequirements: careRequirements.trim() } : {})
    }));
  }

  const policyVersion = setup.data?.options.responsibilityPolicyVersionId;
  const responsibilityPolicyMissing = policyVersion === null || (requireResponsibilityPolicy && !policyVersion);
  const noticeHours = setup.data?.options.bookingLimits?.noticeHours ?? 2;
  const noticeMinutes = bookingNoticeMinutes(setup.data?.options.bookingLimits);
  const maxSpanDays = setup.data?.options.bookingLimits?.maxSpanDays ?? 30;
  const bookingNoticeMs = noticeMinutes * 60000;
  const paymentWindowMinutes = setup.data?.options.paymentWindowMinutes ?? 15;
  const prepayNotice = paymentWindowMinutes * 60000;
  const leadMs = Math.max(bookingNoticeMs, prepayNotice + 1);
  const serverNowMs = Date.now() + serverNowOffsetMs;
  const minimum = vietnamDateTime(new Date(Math.ceil((serverNowMs + Math.max(leadMs, 1)) / 60000) * 60000));

  const visitLength = (boarding ? Number(units) * 1440 : durationMinutes) * 60000;
  const vietnamDay = at => Math.floor((at + 7 * 3600000) / 86400000);
  function scheduleIssue(values, minimumStart = minimum) {
    if (values.length > BOOKING_VISIT_LIMIT) return BOOKING_VISIT_LIMIT_MESSAGE;
    const dates = values.flatMap((value, index) => value ? [{ value, index, at: Date.parse(value + '+07:00') }] : []);
    if (dates.some(row => !Number.isFinite(row.at) || row.value < minimumStart)) return noticeMessage(noticeHours, noticeMinutes);
    dates.sort((a, b) => a.at - b.at);
    const overlap = dates.find((row, index) => index > 0 && row.at < dates[index - 1].at + visitLength);
    if (overlap) return BOOKING_VISITS_OVERLAP(overlap.index + 1);
    if (dates.length && vietnamDay(dates.at(-1).at + visitLength - 1) - vietnamDay(dates[0].at) > maxSpanDays)
      return spanMessage(maxSpanDays);
    return '';
  }
  function newVisitIndex() {
    const empty = starts.findIndex(value => !value);
    return empty === -1 ? starts.length : empty;
  }
  function proposedSchedule(value, index) {
    return index === starts.length ? [...starts, value] : starts.map((start, i) => i === index ? value : start);
  }
  function applyCalendarVisit(value, index) {
    const next = proposedSchedule(value, index);
    const issue = scheduleIssue(next);
    if (issue) return issue;
    invalidate();
    if (index === starts.length) {
      setPickupSlots(current => [...current, { id: nextPickupId.current++, value: null }]);
      setVisitLocations(starts.map((_, i) => visitLocation(i)).concat(location));
    }
    setStarts(next);
    setCount(String(next.length));
    if (singlePetLayout && index !== activeVisit && globalThis.document?.activeElement?.matches('.pwc-booking-daytime button:focus-visible')) {
      focusVisitAfterCalendarPick.current = true;
    }
    setActiveVisit(index);
    setEditingCalendarVisit(false);
    return '';
  }
  const calendarTarget = editingCalendarVisit ? activeVisit : newVisitIndex();
  function editCalendarVisit(index) {
    setActiveVisit(index);
    setEditingCalendarVisit(true);
    setError('');
    setScheduleError(null);
  }
  function removeUC25Visit(index) {
    if (!singlePetLayout || locked.current || editingRepeat || !starts[index]) return;
    const snapshot = {
      index, start: starts[index], starts, activeVisit,
      locations: starts.map((_, i) => visitLocation(i)), slots: pickupSlots
    };
    invalidate();
    setRemovedVisit(snapshot);
    setEditingCalendarVisit(false);
    if (starts.length === 1) {
      setStarts(['']);
      setPickupSlots([{ id: nextPickupId.current++, value: null }]);
      setVisitLocations([]);
      setCount('1');
      setActiveVisit(0);
      return;
    }
    setStarts(starts.filter((_, i) => i !== index));
    setPickupSlots(current => current.filter((_, i) => i !== index));
    setVisitLocations(snapshot.locations.filter((_, i) => i !== index));
    setCount(String(starts.length - 1));
    setActiveVisit(Math.min(activeVisit > index ? activeVisit - 1 : activeVisit, starts.length - 2));
  }
  function undoUC25Visit() {
    if (!removedVisit || locked.current || editingRepeat) return;
    const issue = scheduleIssue(removedVisit.starts);
    if (issue) { setScheduleError({ index: activeVisit, message: issue }); return; }
    const restored = removedVisit;
    invalidate();
    setStarts(restored.starts);
    setCount(String(restored.starts.length));
    setVisitLocations(restored.locations);
    // A removed visit receives a fresh identity; an old asynchronous pickup
    // response must never update the restored visit or a different visit.
    setPickupSlots(restored.slots.map((slot, i) => i === restored.index
      ? { id: nextPickupId.current++, value: slot.value?.status === 'loading'
        ? { addressId: slot.value.addressId, status: 'error' } : slot.value } : slot));
    setActiveVisit(restored.activeVisit);
    setEditingCalendarVisit(false);
  }
  const BookingCalendar = singlePetLayout ? UC25BookingDateTime : BookingDateTime;
  const validForPreview = step === 0 && !busy && !editingRepeat && profile && pickupsValid && !setup.data?.options.groomingPaymentOutstanding && !debtReported
    && Number.isSafeInteger(quoteSelection.visitCount) && quoteSelection.visitCount > 0 && !countTooHigh
    && starts.length === quoteSelection.visitCount
    && (!['tiếng', '30 phút', 'ngày', 'km'].includes(unit) || Number(units) > 0)
    && (!singlePetLayout || !scheduleIssue(starts))
    && (allowMultiplePets || starts.every((start, index) => start >= minimum && visitLocation(index) &&
      (visitLocation(index) === 'FACILITY' ? setup.data?.options.facilityAddress
        : addresses.some(address => (address.id || address._id) === addressId && address.served !== false))));
  useEffect(() => {
    if (!validForPreview) return;
    const controller = new AbortController();
    automaticQuote.current = controller;
    const timer = window.setTimeout(async () => {
      if (locked.current) return;
      setPreview({ selection: quoteSelections, status: 'loading' });
      try {
        const value = await quoteSelectedPets(api, quoteSelections, setup.data.pets, controller.signal);
        if (!controller.signal.aborted) setPreview({ selection: quoteSelections, status: 'success', value });
      } catch (failure) {
        if (!controller.signal.aborted) setPreview({ selection: quoteSelections, status: 'error', failure });
      }
    }, 450);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [api, quoteSelections, validForPreview, starts, addressId, visitLocations, setup.data]);
  const visiblePreview = validForPreview && preview?.selection === quoteSelections ? preview : null;

  function returnToDraft(failure, visitIndex = 0) {
    invalidate();
    setStep(0);
    setPreview(null);
    setUncertain(false);
    if (['CHECKOUT_ADDRESS_UNAVAILABLE', 'ADDRESS_OUT_OF_SERVICE_AREA'].includes(failure.code)) {
      setActiveVisit(visitIndex);
      setAddressId('');
      setAddressError(errorText(failure));
      setup.retry();
    } else {
      setError(errorText(failure));
    }
  }

  async function loadPreviousSitters(activeQuote, selectedStarts = starts, selectedLocations = visitLocations) {
    const targetQuote = activeQuote ?? quote;
    if (!targetQuote || boarding) return;
    const ticket = ++generation.current;
    locked.current = true;
    setBusy(true);
    setError('');
    setAvailable(null);
    setSelected('');
    setSelectedByPet({});
    const values = [];
    try {
      const currentSchedule = schedule(selectedStarts, undefined, selectedLocations).map(visit => ({
        itemIndex: visit.itemIndex, startAt: visit.startAt, location: visit.location,
        ...(visit.addressId ? { addressId: visit.addressId } : {})
      }));
      const entries = targetQuote.petQuotes ?? [{ petId, petName: selectedPet?.name, quote: targetQuote }];
      const groups = [];
      for (const entry of entries) {
        values.length = 0;
        for (const visit of currentSchedule) {
          values.push(await api.availability({ quoteId: entry.quote.quoteId, visit }));
        }
        if (ticket !== generation.current) return;
        const byId = new Map();
        values.forEach((value, visitIndex) => {
        for (const sitter of value.sitters ?? []) {
          const entry = byId.get(sitter.id) ?? {
            id: sitter.id,
            displayName: sitter.displayName,
            eligible: true,
            unavailableVisits: []
          };
          if (sitter.eligible === false) {
            entry.eligible = false;
            entry.unavailableVisits.push({
              index: visitIndex,
              start: selectedStarts[visitIndex],
              reason: sitter.unavailableReason ?? null
            });
          }
          byId.set(sitter.id, entry);
        }
        });
        groups.push({ petId: entry.petId, petName: entry.petName, sitters: [...byId.values()], complete: values.every(value => value.complete !== false) });
      }
      setAvailable(targetQuote.petQuotes ? { petSitters: groups } : groups[0]);
    } catch (failure) {
      if (ticket !== generation.current) return;
      if ((failure.noticeMinutes || failure.noticeHours) && ['BOOKING_NOTICE_REQUIRED', 'HOME_BOOKING_NOTICE_REQUIRED'].includes(failure.code)) {
        const visitIndex = values.length;
        setActiveVisit(visitIndex);
        setStep(0);
        setScheduleError({ index: visitIndex, message: noticeMessage(failure.noticeHours ?? noticeHours, failure.noticeMinutes ?? noticeMinutes) });
        focusDraft('[data-uc25-error="schedule"]');
        if (failure.noticeMinutes && failure.noticeMinutes !== noticeMinutes) setup.retry();
      } else if (failure.code === 'VISIT_SCHEDULE_OVERLAP') {
        returnToDraft(failure, values.length);
        setBookingConflict(PET_ALREADY_BOOKED(failure.fieldErrors?.petName ?? 'Bé'));
      } else if (['CHECKOUT_QUOTE_EXPIRED', 'QUOTE_CHANGED', 'RESOURCE_NOT_FOUND',
        'CHECKOUT_ADDRESS_UNAVAILABLE', 'ADDRESS_OUT_OF_SERVICE_AREA'].includes(failure.code)) {
        returnToDraft(failure, values.length);
        focusDraft(['CHECKOUT_ADDRESS_UNAVAILABLE', 'ADDRESS_OUT_OF_SERVICE_AREA'].includes(failure.code) ? '[data-uc25-error="address"]' : '[data-uc25-error="general"]');
      } else {
        setAvailable({ sitters: [] });
        setError('Chưa tra được người chăm sóc từng chăm bé. Bạn có thể tiếp tục để Paw World sắp xếp.');
      }
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }

  async function price(event) {
    event.preventDefault();
    if (locked.current || editingRepeat) return;
    if (countTooHigh) { focusDraft('[data-uc25-error="count"]'); return; }
    const missingLocation = starts.findIndex((_, index) => !visitLocation(index));
    if (missingLocation !== -1) { setActiveVisit(missingLocation); setLocationError(MSG01); setError(''); focusDraft('[data-uc25-error="location"]'); return; }
    setLocationError('');
    if (!profile) { setPetError(MSG01); setError(''); focusDraft('.booking-pet-dropdown__trigger:not(:disabled), .booking-pet-empty a'); return; }
    if (setup.data.options.groomingPaymentOutstanding || debtReported) return;
    setPetError('');
    const validAddress = addresses.some(address => (address.id || address._id) === addressId && address.served !== false);
    const missingAddress = starts.findIndex((_, index) => visitLocation(index) !== 'FACILITY' && !validAddress);
    if (missingAddress !== -1) {
      setActiveVisit(missingAddress);
      setAddressError(singlePetLayout && !addresses.some(address => address.served !== false)
        ? 'Bạn chưa có địa chỉ đã xác nhận thuộc khu vực phục vụ. Hãy thêm hoặc sửa địa chỉ trên bản đồ.'
        : singlePetLayout && addresses.some(address => (address.id || address._id) === addressId && address.served === false) ? ADDRESS_NOT_SERVED : MSG01);
      setError('');
      focusDraft('[data-uc25-error="address"]');
      return;
    }
    if (singlePetLayout && starts.some((_, index) => visitLocation(index) === 'FACILITY') && !setup.data.options.facilityAddress) {
      setActiveVisit(starts.findIndex((_, index) => visitLocation(index) === 'FACILITY'));
      setError('Địa chỉ cơ sở chưa được cấu hình.'); focusDraft('[data-uc25-error="general"]'); return;
    }
    setAddressError('');
    if (!pickupsValid) {
      if (singlePetLayout) setActiveVisit(pickups.findIndex((item, index) => visitLocation(index) === 'FACILITY' && !pickupReady(item)));
      setError('Vui lòng chọn địa chỉ đón hợp lệ và chờ báo phí đón.');
      focusDraft('.booking-visit-fields fieldset select:not(:disabled)');
      return;
    }
    if (!Number.isInteger(Number(count)) || Number(count) < 1 || starts.length !== Number(count)) {
      if (singlePetLayout) setDraftCountError('Vui lòng nhập số buổi hợp lệ.');
      else setScheduleError({ index: activeVisit, message: 'Vui lòng nhập số buổi hợp lệ.' });
      focusDraft('[data-uc25-error="count"]');
      return;
    }
    const now = Date.now() + serverNowOffsetMs;
    const invalid = starts.findIndex(start => !start || !Number.isFinite(Date.parse(start + '+07:00'))
      || Date.parse(start + '+07:00') <= now + prepayNotice
      || Date.parse(start + '+07:00') < now + bookingNoticeMs);
    if (invalid !== -1) {
      setActiveVisit(invalid);
      focusDraft('[data-uc25-error="schedule"]');
      if (!starts[invalid]) {
        setScheduleError({ index: invalid, message: `Buổi ${invalid + 1}. Chọn ngày và giờ bắt đầu.` });
        setError('');
        return;
      }
      setScheduleError({ index: invalid, message: noticeMessage(noticeHours, noticeMinutes) });
      setError('');
      return;
    }
    setScheduleError(null);
    const ordered = starts.map((value, index) => ({ at: Date.parse(value + '+07:00'), index })).sort((a, b) => a.at - b.at);
    const overlap = ordered.find((slot, i) => i > 0 && slot.at < ordered[i - 1].at + (boarding ? Number(units) * 1440 : durationMinutes) * 60000);
    if (overlap) { setActiveVisit(overlap.index); setScheduleError({ index: overlap.index, message: BOOKING_VISITS_OVERLAP(overlap.index + 1) }); focusDraft('[data-uc25-error="schedule"]'); return; }
    const first = ordered[0].at, last = ordered[ordered.length - 1].at + (boarding ? Number(units) * 1440 : durationMinutes) * 60000 - 1;
    const vietnamDay = at => Math.floor((at + 7 * 3600000) / 86400000);
    if (vietnamDay(last) - vietnamDay(first) > maxSpanDays) {
      setScheduleError({ index: ordered[ordered.length - 1].index, message: spanMessage(maxSpanDays) });
      setActiveVisit(ordered[ordered.length - 1].index);
      focusDraft('[data-uc25-error="schedule"]');
      return;
    }
    if (singlePetLayout && requireCareConfirmation && !careConfirmed) {
      setCareError('Vui lòng kiểm tra và xác nhận hướng dẫn chăm sóc trước khi tiếp tục.');
      careConfirmRef.current?.focus();
      return;
    }
    const chronologicalStarts = ordered.map(slot => starts[slot.index]);
    const chronologicalPickups = ordered.map(slot => pickupSlots[slot.index]);
    const chronologicalLocations = ordered.map(slot => visitLocations[slot.index] ?? location);
    const ticket = ++generation.current;
    locked.current = true;
    automaticQuote.current?.abort();
    setBusy(true);
    setBookingConflict('');
    setError('');
    try {
      const value = visiblePreview?.status === 'success' && Date.parse(visiblePreview.value.expiresAt) > Date.now()
        ? visiblePreview.value : await quoteSelectedPets(api, quoteSelections, setup.data.pets);
      if (ticket === generation.current) {
        setStarts(chronologicalStarts);
        setPickupSlots(chronologicalPickups);
        setVisitLocations(chronologicalLocations);
        setActiveVisit(0);
        setQuote(value);
        setStep(1);
        setAvailable(null);
        setSelected('');
        locked.current = false;
        setBusy(false);
        if (!boarding) void loadPreviousSitters(value, chronologicalStarts, chronologicalLocations);
        return;
      }
    } catch (failure) {
      if (ticket === generation.current) {
        const message = errorText(failure, failure.bookingPetName ?? selectedPet?.name);
        if (singlePetLayout && ['PRICING_REVIEW_REQUIRED', 'SURCHARGE_REVIEW_REQUIRED'].includes(failure.code)) {
          setPetError(message);
          focusDraft('.booking-pet-dropdown__trigger:not(:disabled), .booking-pet-empty a');
        } else {
          setError(message);
          focusDraft('[data-uc25-error="general"]');
        }
      }
    }
    locked.current = false;
    setBusy(false);
  }

  const selectedSitter = useMemo(
    () => (available?.sitters ?? []).find(sitter => sitter.id === selected) ?? null,
    [available, selected]
  );
  const chosenGroups = (available?.petSitters ?? []).flatMap(group => {
    const sitter = group.sitters.find(row => row.id === selectedByPet[group.petId]);
    return sitter ? [{ ...group, sitter }] : [];
  });
  const multipleUnavailable = chosenGroups.flatMap(group => group.sitter.unavailableVisits.map(visit => ({
    ...visit, key: `${group.petId}:${visit.index}`, petName: group.petName
  })));

  async function executeConfirm(acceptedVisits = []) {
    if (locked.current) return;
    if (!uncertain) {
      if (!quoteAlive) { returnToDraft({ code: 'CHECKOUT_QUOTE_EXPIRED' }); return; }
      const bookingMode = selected ? 'DIRECT' : 'SYSTEM';
      const bodyFor = (entry, sitterId) => ({
          quoteId: entry.quote.quoteId,
          acceptServicePolicies: consent,
          ...(policyVersion && { responsibilityPolicyVersionId: policyVersion }),
          ...(requireCareConfirmation && careConfirmed && { careInstructionsConsent: { petId: entry.petId, petVersion: selectedPets.find(pet => (pet.id || pet._id) === entry.petId)?.version ?? 0 } }),
          visits: schedule().map((visit, index) => ({
            ...visit,
            bookingMode: sitterId ? 'DIRECT' : 'SYSTEM',
            ...(sitterId ? { requestedSitterId: sitterId } : {}),
            ...(sitterId && acceptedVisits.includes(multiple ? `${entry.petId}:${index}` : index) ? { acceptUnavailableSitter: true } : {})
          }))
      });
      const singlePreCarePayload = singlePetLayout && selectedPet ? {
        pets: currentCareDraft.pets.map(p => ({
          petId: p.petId,
          feeding: p.feeding ?? '',
          medicine: p.medicine ?? '',
          behavior: p.behavior ?? '',
          careRequirements: p.careRequirements ?? ''
        })),
        tasks: (currentCareDraft.tasks ?? [])
          .filter(t => !t.locked && t.label?.trim())
          .map(t => ({ label: t.label.trim(), required: false })),
        homeAccessNote: (activeLocation !== 'FACILITY' || pickups.some(p => p?.status === 'ready'))
          ? (currentCareDraft.homeAccessNote ?? '')
          : '',
        confirmed: Boolean(careConfirmed)
      } : null;
      command.current = multiple ? {
        key: 'checkout:' + globalThis.crypto.randomUUID(),
        bookings: quote.petQuotes.map(entry => bodyFor(entry, selectedByPet[entry.petId]))
      } : {
        key: 'checkout:' + globalThis.crypto.randomUUID(),
        body: {
          quoteId: quote.quoteId,
          acceptServicePolicies: consent,
          ...(policyVersion && { responsibilityPolicyVersionId: policyVersion }),
          ...(requireCareConfirmation && careConfirmed && { careInstructionsConsent: { petId, petVersion } }),
          ...(singlePreCarePayload ? { careInstructions: singlePreCarePayload } : {}),
          visits: schedule().map((visit, index) => ({
            ...visit,
            bookingMode,
            ...(selected ? { requestedSitterId: selected } : {}),
            ...(selected && acceptedVisits.includes(index) ? { acceptUnavailableSitter: true } : {})
          }))
        }
      };
    }
    locked.current = true;
    setBusy(true);
    setError('');
    try {
      const value = command.current.bookings ? await api.confirmBatch(command.current.bookings, command.current.key)
        : await api.confirm(command.current.body, command.current.key);
      onBooked(value);
    } catch (failure) {
      if (['CHECKOUT_QUOTE_EXPIRED', 'CHECKOUT_ADDRESS_UNAVAILABLE', 'ADDRESS_OUT_OF_SERVICE_AREA'].includes(failure.code)) {
        returnToDraft(failure);
        return;
      }
      if (failure.code === 'CARE_INSTRUCTIONS_PROFILE_CHANGED') {
        returnToDraft(failure);
        setup.retry();
        return;
      }
      if (singlePetLayout && failure.code === 'QUOTE_CHANGED') {
        const oldTotal = quote.totalVnd + pickupFee;
        returnToDraft(failure);
        setPreviousPrice(oldTotal);
        setup.retry();
        return;
      }
      if (singlePetLayout && ['PICKUP_QUOTE_CHANGED', 'PICKUP_DISTANCE_EXCEEDED', 'PICKUP_DISTANCE_UNAVAILABLE',
        'ADDRESS_CONFIRMATION_REQUIRED'].includes(failure.code)) {
        const index = starts.findIndex((_, i) => failure.lineFields?.[i]?.pickup === failure.code && pickups[i]);
        // Only a structured, pre-save pickup rejection is safe to abandon; other 5xx responses retain idempotent retry.
        if (index >= 0) {
          const oldTotal = quote.totalVnd + pickupFee;
          returnToDraft(failure);
          setPreviousPrice(oldTotal);
          setActiveVisit(index);
          const previous = pickupSlots[index].value;
          const value = failure.code === 'PICKUP_DISTANCE_EXCEEDED' && Number.isFinite(failure.distanceKm) && Number.isFinite(failure.maxKm)
            ? { addressId: previous.addressId, status: 'exceeded', quote: { distanceKm: failure.distanceKm, maxKm: failure.maxKm } }
            : failure.code === 'PICKUP_DISTANCE_UNAVAILABLE' ? { addressId: previous.addressId, status: 'error' }
              : { addressId: '', status: 'idle' };
          setPickupSlots(current => current.map((slot, i) => i === index ? { id: nextPickupId.current++, value } : slot));
          return;
        }
      }
      if (failure.code === 'CARE_INSTRUCTIONS_CONSENT_REQUIRED') {
        setUncertain(false);
        setCareError(CARE_INSTRUCTIONS_CONSENT_REQUIRED);
        return;
      }
      if (failure.code === 'VISIT_SCHEDULE_OVERLAP') {
        const index = starts.findIndex((_, line) => failure.lineFields?.[line]?.startAt === failure.code);
        invalidate();
        setStep(0);
        setUncertain(false);
        if (index >= 0) {
          setActiveVisit(index);
          setScheduleError({ index, message: BOOKING_VISITS_OVERLAP(index + 1) });
        } else {
          setBookingConflict(PET_ALREADY_BOOKED(failure.fieldErrors?.petName ?? selectedPet?.name ?? 'Bé'));
        }
        return;
      }
      const failedBody = command.current.bookings?.[failure.fieldErrors?.batchIndex] ?? command.current.body;
      const visitIndex = bookingNoticeVisitIndex(failure, failedBody?.visits ?? []);
      if (visitIndex >= 0) {
        setActiveVisit(visitIndex);
        setStep(0);
        setScheduleError({ index: visitIndex, message: noticeMessage(failure.noticeHours ?? noticeHours, failure.noticeMinutes ?? noticeMinutes) });
        setUncertain(false);
        if (failure.noticeMinutes && failure.noticeMinutes !== noticeMinutes) setup.retry();
        return;
      }
      if (failure.code === 'MSG20' && failure.maxSpanDays) {
        setStep(0);
        setScheduleError({ index: starts.length - 1, message: spanMessage(failure.maxSpanDays) });
        setActiveVisit(starts.length - 1);
        setUncertain(false);
        if (failure.maxSpanDays !== maxSpanDays) setup.retry();
        return;
      }
      const failedGroup = multiple ? chosenGroups.find(group => group.petId === failedBody?.careInstructionsConsent?.petId) : null;
      if (failure.status === 409 && failure.code === 'SITTER_AVAILABILITY_CONSENT_REQUIRED' && (selectedSitter || failedGroup)) {
        const visits = Object.entries(failure.lineFields ?? {}).flatMap(([key, fields]) => {
          const index = Number(key);
          return Number.isInteger(index) && starts[index] && fields?.acceptUnavailableSitter
            ? [{ index, start: starts[index], reason: fields.acceptUnavailableSitter, ...(failedGroup && { key: `${failedGroup.petId}:${index}`, petName: failedGroup.petName }) }] : [];
        });
        if (visits.length) {
          const accepted = multiple ? command.current.bookings.flatMap(body => body.visits.flatMap((row, index) => row.acceptUnavailableSitter ? [`${body.careInstructionsConsent.petId}:${index}`] : []))
            : command.current.body.visits.flatMap((row, index) => row.acceptUnavailableSitter ? [index] : []);
          setUncertain(false);
          setMsg162Dialog({ sitterName: failedGroup?.sitter.displayName ?? selectedSitter.displayName, visits, accepted });
          return;
        }
      }
      if (['RESPONSIBILITY_POLICY_CHANGED', 'RESPONSIBILITY_POLICY_UNAVAILABLE'].includes(failure.code)) {
        setConsent(false);
        setUncertain(false);
        setConsentError(errorText(failure));
        setup.retry();
        return;
      }
      if (failure.code === 'GROOMING_PAYMENT_OUTSTANDING') { setUncertain(false); setDebtReported(true); return; }
      const pending = uncertainResponse(failure);
      setUncertain(pending);
      setError(pending ? 'Chưa xác định đơn đã được tạo hay chưa. Kiểm tra lại bằng cùng yêu cầu trước khi đặt mới.' : errorText(failure));
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }

  async function confirm(event) {
    event.preventDefault();
    if (locked.current || (!uncertain && responsibilityPolicyMissing)) return;
    if (!uncertain && requireCareConfirmation && !careConfirmed) { setCareError(CARE_INSTRUCTIONS_CONSENT_REQUIRED); return; }
    if (!uncertain && !consent) { setConsentError(MSG01); return; }
    setConsentError('');
    if (!uncertain && !quoteAlive) {
      returnToDraft({ code: 'CHECKOUT_QUOTE_EXPIRED' });
      return;
    }
    if (!uncertain && selectedSitter && selectedSitter.unavailableVisits.length > 0) {
      setMsg162Dialog({
        sitterName: selectedSitter.displayName,
        visits: selectedSitter.unavailableVisits
      });
      return;
    }
    if (!uncertain && multipleUnavailable.length) {
      setMsg162Dialog({ sitterName: 'Người chăm sóc đã chọn', visits: multipleUnavailable });
      return;
    }
    await executeConfirm();
  }

  if (setup.status === 'loading') return <p role="status">Đang tải thông tin đặt lịch…</p>;
  if (setup.status !== 'success') return <div role="alert"><p>Chưa tải được thông tin đặt lịch.</p><button onClick={setup.retry}><RefreshCw size={16} />Tải lại</button></div>;
  const needsAddress = activeLocation !== 'FACILITY';
  const previousSitters = available?.sitters ?? [];
  const groomingDebt = debtReported || Boolean(setup.data.options.groomingPaymentOutstanding);
  const outOfArea = addresses.filter(address => address.served === false && address.pointConfirmedAt);
  const addressBlocked = needsAddress && addresses.some(address => (address.id || address._id) === addressId && address.served === false);
  const requiresBookingAddress = starts.some((_, index) => visitLocation(index) !== 'FACILITY');
  const noEligibleAddress = requiresBookingAddress && !addresses.some(address => address.served !== false);
  const missingFacility = starts.some((_, index) => visitLocation(index) === 'FACILITY') && !setup.data.options.facilityAddress;
  const nextBlockedReason = groomingDebt ? GROOMING_DEBT_BLOCKS_BOOKING
    : singlePetLayout && countTooHigh ? 'Giảm số buổi để tiếp tục.'
    : noEligibleAddress ? 'Bạn chưa có địa chỉ đã xác nhận thuộc khu vực phục vụ. Hãy thêm hoặc sửa địa chỉ trên bản đồ để tiếp tục.'
      : addressBlocked ? ADDRESS_NOT_SERVED
        : !pets.some(compatible) ? 'Hãy thêm thú cưng phù hợp với dịch vụ này để tiếp tục.'
          : !pickupsValid ? 'Vui lòng hoàn tất lựa chọn đón trả hoặc bỏ tùy chọn đón trả.'
            : missingFacility ? 'Địa chỉ cơ sở chưa được cấu hình.' : '';

  return <div className={['booking-flow', mobile && 'booking-flow--mobile', singlePetLayout && 'booking-flow--single-pet'].filter(Boolean).join(' ')}
    data-short-visits={singlePetLayout && durationMinutes > 0 && durationMinutes <= 20 || undefined}>
    {groomingDebt && <p role="alert" className="booking-error">{GROOMING_DEBT_BLOCKS_BOOKING}</p>}
    <ol className="booking-steps" aria-label="Tiến trình đặt dịch vụ">{['Thú cưng và lịch', 'Người chăm sóc', 'Xác nhận'].map((label, index) => <li key={label} aria-current={step === index ? 'step' : undefined}><span>{index < step ? <Check size={16} /> : index + 1}</span>{label}</li>)}</ol>
    {step < 2 && responsibilityPolicyMissing && <p role="status" className="booking-error">
      {errorText({ code: 'RESPONSIBILITY_POLICY_UNAVAILABLE' })}
    </p>}
    {step === 0 && <form onSubmit={price} ref={singlePetLayout ? draftForm : undefined} onInvalidCapture={singlePetLayout ? focusInvalidNative : undefined}>
      {bookingConflict && <p ref={bookingConflictAlert} tabIndex={-1} role="alert" className="booking-error">{bookingConflict}</p>}
      <h2>Thú cưng và lịch chăm sóc</h2>
      {!singlePetLayout && <p>Dịch vụ: <strong>{service.name}</strong>{fixedVisitDuration && ` · ${durationMinutes} phút mỗi buổi`}</p>}
      <div className="booking-compose">
        <fieldset className="booking-compose__schedule" disabled={busy}>
          <legend>Lịch chăm sóc</legend>
          <p className="booking-schedule-hint">Giờ Việt Nam · Đặt trước ít nhất {noticeLabel(noticeMinutes)}{singlePetLayout ? ` · ${durationMinutes} phút mỗi buổi` : '.'}</p>
          {starts.length > 1 && <p className="booking-schedule-hint">Các buổi sẽ được đánh số theo thời gian từ sớm đến muộn khi xem báo giá.</p>}
          {!boarding && <>
            <button type="button" className="booking-repeat-trigger" aria-haspopup="dialog" onClick={() => setEditingRepeat(true)}>
              <RefreshCw size={16} aria-hidden="true" /> Tạo lịch lặp theo tuần
            </button>
            {editingRepeat && <RecurringSchedule replacing={starts.some(Boolean)} initial={starts[activeVisit]} minimum={minimum} maxSpanDays={maxSpanDays} onCancel={() => setEditingRepeat(false)}
              onApply={(values, scope = 'ALL') => {
                invalidate();
                let nextStarts = values;
                let nextPickups = values.map(() => ({ id: nextPickupId.current++, value: null }));
                let nextLocations = values.map(() => activeLocation);
                let nextActive = 0;
                if (scope === 'SINGLE' && starts.length > 0 && values[0]) {
                  nextStarts = starts.map((item, index) => (index === activeVisit ? values[0] : item));
                  nextPickups = pickupSlots;
                  nextLocations = starts.map((_, index) => visitLocation(index));
                  nextActive = activeVisit;
                } else if (scope === 'FOLLOWING' && activeVisit > 0) {
                  const keptStarts = starts.slice(0, activeVisit);
                  const keptPickups = pickupSlots.slice(0, activeVisit);
                  const keptLocations = keptStarts.map((_, index) => visitLocation(index));
                  nextStarts = [...keptStarts, ...values].slice(0, BOOKING_VISIT_LIMIT);
                  nextPickups = [...keptPickups, ...values.map(() => ({ id: nextPickupId.current++, value: null }))].slice(0, BOOKING_VISIT_LIMIT);
                  nextLocations = [...keptLocations, ...values.map(() => activeLocation)].slice(0, BOOKING_VISIT_LIMIT);
                  nextActive = Math.min(activeVisit, nextStarts.length - 1);
                }
                setStarts(nextStarts);
                setCount(nextStarts.length);
                setPickupSlots(nextPickups);
                setVisitLocations(nextLocations);
                setActiveVisit(nextActive);
                setEditingCalendarVisit(false);
                setEditingRepeat(false);
              }} />}
          </>}
          {starts.length > 1 && <label className="booking-visit-select">Buổi cần chỉnh
            <select ref={visitSelector} value={activeVisit} onChange={event => editCalendarVisit(Number(event.target.value))}>
              {starts.map((start, index) => <option key={index} value={index}>
                {start ? `Buổi ${index + 1} · ${scheduleLabel(start)}` : `Buổi ${index + 1} · Chưa chọn giờ`}
              </option>)}
            </select>
          </label>}
          <BookingCalendar key={activeVisit} label={`Buổi ${activeVisit + 1} (giờ Việt Nam)`}
            compact={singlePetLayout ? mobile : undefined}
            value={starts[activeVisit]} minimum={minimum} today={vietnamDate(serverNowMs)} visits={starts} activeVisit={activeVisit}
            durationMinutes={boarding || !Number.isFinite(durationMinutes) ? undefined : durationMinutes}
            markedDays={new Set(starts.filter(Boolean).map(value => value.slice(0, 10)))}
            error={scheduleError?.index === activeVisit ? scheduleError.message : ''} errorId="booking-schedule-error"
            onChange={value => {
              if (singlePetLayout) {
                const issue = applyCalendarVisit(value, activeVisit);
                if (issue) setScheduleError({ index: activeVisit, message: issue });
              } else { invalidate(); setStarts(current => current.map((start, index) => index === activeVisit ? value : start)); }
            }}
            {...(singlePetLayout && {
              canPickVisit: value => !scheduleIssue(proposedSchedule(value, calendarTarget)),
              onPickVisit: value => {
                const issue = applyCalendarVisit(value, calendarTarget);
                if (issue) setScheduleError({ index: activeVisit, message: issue });
              },
              onEditVisit: editCalendarVisit,
              onRemoveVisit: removeUC25Visit,
              directEntry: <BookingDirectVisitEntry notice={noticeLabel(noticeMinutes)} maxSpanDays={maxSpanDays}
                disabled={busy || editingRepeat} onAdd={value => applyCalendarVisit(value, newVisitIndex())} />
            })}
          />
          {singlePetLayout && <div className="uc25-calendar-summary">
            <div className="uc25-calendar-summary__count">
              <CalendarCheck size={20} aria-hidden="true" />
              <div><strong>Đã chọn {starts.filter(Boolean).length} buổi chăm sóc</strong>
                <span>{starts.filter(Boolean).length}/{starts.length} buổi đã chọn giờ · Tổng thời gian: {starts.filter(Boolean).length * visitLength / 60000} phút</span></div>
            </div>
            <p className="booking-calendar-mode">{editingCalendarVisit ? 'Chọn giờ khác để di chuyển buổi; bấm × để xóa.' : 'Bấm ô trống để thêm, bấm vào buổi để chỉnh hoặc × để xóa.'}</p>
            {removedVisit && <div className="uc25-calendar-summary__undo">
              <span role="status">Đã xóa buổi {scheduleLabel(removedVisit.start)}</span>
              <button type="button" className="booking-schedule-next" onClick={undoUC25Visit}>Hoàn tác</button>
            </div>}
          </div>}
          {!singlePetLayout && starts.length > 1 && <div className="booking-schedule-footer">
            <span>{starts.filter(Boolean).length}/{starts.length} buổi đã chọn giờ</span>
            <button type="button" className="booking-schedule-next" onClick={() => {
              invalidate();
              setEditingCalendarVisit(false);
              if (starts.length === 1) {
                setStarts(['']); setPickupSlots([{ id: nextPickupId.current++, value: null }]);
                setVisitLocations([]); setCount('1'); setActiveVisit(0);
              } else {
                setStarts(starts.filter((_, index) => index !== activeVisit)); setPickupSlots(current => current.filter((_, index) => index !== activeVisit));
                setVisitLocations(starts.filter((_, index) => index !== activeVisit).map((_, index) => visitLocation(index >= activeVisit ? index + 1 : index))); setCount(starts.length - 1);
                setActiveVisit(Math.min(activeVisit, starts.length - 2));
              }
            }}>Bỏ buổi này</button>
            {activeVisit < starts.length - 1 && <button type="button" className="booking-schedule-next"
              onClick={() => editCalendarVisit(activeVisit + 1)}>Chỉnh buổi tiếp theo</button>}
          </div>}
          {!singlePetLayout && countTooHigh && <p id="booking-visit-limit-error" role="alert" className="booking-error">{BOOKING_VISIT_LIMIT_MESSAGE}</p>}
        </fieldset>
        <div className="booking-compose__details">
          <fieldset className="booking-pet-fields" disabled={busy}>{!singlePetLayout && <legend>Thú cưng của bạn</legend>}
            {singlePetLayout ? <BookingPetDropdown pets={pets} species={service.species} value={petId} disabled={busy} error={petError}
              onChange={pet => { invalidate(); setPetIds([pet.id || pet._id]); setCareRequirements(requireCareConfirmation ? '' : profileNotes(pet).join('\n')); }} /> : <>
            {pets.some(compatible) && <p className="booking-pet-limit">{allowMultiplePets ? `Đã chọn ${petIds.length} thú cưng. Mỗi bé có một lịch đặt riêng.` : 'Mỗi lịch đặt chỉ chọn một thú cưng.'}</p>}
            {pets.map(pet => {
              const id = pet.id || pet._id;
              const incompatible = !compatible(pet);
              const disabled = incompatible || (allowMultiplePets && petIds.length >= 10 && !petIds.includes(id));
              return <label className="booking-check booking-pet-option" key={id}><input type="checkbox" name="booking-pet" value={id} checked={petIds.includes(id)} disabled={disabled} aria-invalid={Boolean(petError)} aria-describedby={petError ? 'booking-pet-error' : undefined} onChange={event => {
                invalidate();
                const checked = event.target.checked;
                setPetIds(current => checked ? (allowMultiplePets ? [...current, id] : [id]) : current.filter(value => value !== id));
                setCareRequirements(requireCareConfirmation || !event.target.checked ? '' : profileNotes(pet).join('\n'));
              }} /><span>{pet.name} · {pet.weightKg} kg{incompatible && <small>Loài thú cưng không phù hợp với dịch vụ này</small>}</span></label>;
            })}
            {allowMultiplePets && petIds.length >= 10 && <p>Tối đa 10 thú cưng trong một lần đặt.</p>}
            </>}
            {petError && <p id="booking-pet-error" role="alert" className="booking-error">{petError}</p>}
            {!pets.some(compatible) && <div className="booking-pet-empty">
              <p>Chưa có hồ sơ {service.species.map(value => value === 'DOG' ? 'chó' : 'mèo').join(' / ')} phù hợp.</p>
              <Link className="booking-detail-link" to="/account/pets" target="_blank" rel="noopener noreferrer">Thêm thú cưng</Link>
            </div>}
            <div className="booking-detail-actions">
              {singlePetLayout && selectedPet && (
                <button
                  type="button"
                  className="booking-care-toggle-btn"
                  aria-expanded={careEditorOpen}
                  onClick={() => setCareEditorOpen(open => !open)}
                >
                  <Pencil size={16} aria-hidden="true" />
                  {summarizeCareDraft(currentCareDraft).length > 0 ? 'Chỉnh sửa hướng dẫn chăm sóc' : 'Thêm hướng dẫn chăm sóc'}
                </button>
              )}
              <Link className="booking-detail-link" to="/account/pets" target="_blank" rel="noopener noreferrer">{singlePetLayout && <Pencil size={16} aria-hidden="true" />}Cập nhật hồ sơ chăm sóc</Link>
            </div>
            {!singlePetLayout && !requireCareConfirmation && <label className="booking-care-requirements">Hướng dẫn chăm sóc (điền sẵn từ hồ sơ bé, có thể bổ sung)
              <textarea rows={4} maxLength={4000} value={careRequirements} onChange={event => { invalidate(); setCareRequirements(event.target.value); }}
                placeholder="Thông tin cho người chăm sóc về ăn uống, sức khỏe, thói quen..." />
            </label>}
          </fieldset>
          <fieldset className="booking-fields booking-visit-fields" disabled={busy || editingRepeat}>
            {(!fixedVisitDuration || ['ngày', 'km'].includes(unit)) && hasVisitUnits && <label>{visitUnitsLabel}<input type="number" required min={unit === 'km' ? .001 : 1} max={boarding ? 60 : unit === 'km' ? 1000 : unit === 'tiếng' ? 24 : 48} step={unit === 'km' ? .001 : 1} value={units} onChange={event => { invalidate(); setUnits(event.target.value); }} /></label>}
            {places.length > 1 && <label>Địa điểm {starts.length > 1 ? `buổi ${activeVisit + 1}` : ''}<select data-uc25-error={singlePetLayout ? 'location' : undefined} value={activeLocation} aria-invalid={Boolean(locationError)} onChange={event => {
              invalidate(); setVisitLocations(current => starts.map((_, index) => index === activeVisit ? event.target.value : (current[index] ?? location)));
              if (singlePetLayout && event.target.value !== 'FACILITY')
                setPickupSlots(current => current.map((slot, index) => index === activeVisit ? { id: nextPickupId.current++, value: null } : slot));
            }}>
              <option value="">Chọn địa điểm</option>
              {places.map(value => <option key={value} value={value}>{locations[value]}</option>)}
            </select>{locationError && <span role="alert" className="booking-error">{locationError}</span>}</label>}
            <div className="booking-visit-fields__row">
              <label>Số buổi<input data-uc25-error={singlePetLayout ? 'count' : undefined} type="number" min="1" required value={count} aria-invalid={countTooHigh || Boolean(draftCountError)} aria-describedby={countTooHigh || draftCountError ? 'booking-visit-limit-error' : undefined} onChange={event => {
                invalidate();
                const value = Number(event.target.value);
                setCount(event.target.value);
                if (Number.isInteger(value) && value >= 1 && value <= BOOKING_VISIT_LIMIT) {
                  setStarts(current => Array.from({ length: value }, (_, index) => current[index] ?? ''));
                  setPickupSlots(current => Array.from({ length: value }, (_, index) => current[index] ?? { id: nextPickupId.current++, value: null }));
                  setVisitLocations(current => Array.from({ length: value }, (_, index) => current[index] ?? location));
                  setActiveVisit(current => Math.min(current, value - 1));
                  setEditingCalendarVisit(false);
                }
              }} />{singlePetLayout && (countTooHigh || draftCountError) && <span id="booking-visit-limit-error" role="alert" className="booking-error">{countTooHigh ? BOOKING_VISIT_LIMIT_MESSAGE : draftCountError}</span>}</label>
              {needsAddress ? <label>Địa chỉ đã xác nhận<select data-uc25-error={singlePetLayout ? 'address' : undefined} value={addressId} aria-label="Địa chỉ đã xác nhận" aria-invalid={Boolean(addressError)} aria-describedby={addressError ? 'booking-address-error' : undefined} onChange={event => { invalidate(); setAddressId(event.target.value); }}><option value="">Chọn địa chỉ</option>{addresses.map(address => <option key={address.id || address._id} value={address.id || address._id} disabled={address.served === false}>{formatBookingAddress({ label: address.label, location: address.location, areaLabel: address.areaLabel })}{address.served === false ? (address.outOfServiceBounds ? ' — Ngoài khu vực phục vụ' : address.pointConfirmedAt ? ' — Chưa phục vụ' : ' — Chưa xác nhận vị trí') : ''}</option>)}</select>
                {addressError && <span id="booking-address-error" role="alert" className="booking-error">{addressError}</span>}</label> : <p>{setup.data.options.facilityAddress ?? 'Địa chỉ cơ sở chưa được cấu hình.'}</p>}
            </div>
            {activeLocation === 'FACILITY' && api.pickupQuote && <PickupSelectionField key={pickupSlots[activeVisit].id}
              addresses={addresses} api={api} allowSkip value={pickupSlots[activeVisit].value}
              onChange={value => {
                invalidate();
                const visitId = pickupSlots[activeVisit].id;
                setPickupSlots(current => current.map(slot => slot.id === visitId ? { ...slot, value } : slot));
              }} />}
            {needsAddress && outOfArea.map(address => <p key={address.id || address._id} className="booking-error">{address.label}: {ADDRESS_NOT_SERVED}</p>)}
          </fieldset>
          {(error || visiblePreview?.status === 'error') && <p data-uc25-error={singlePetLayout ? 'general' : undefined} tabIndex={singlePetLayout ? -1 : undefined} role="alert" className="booking-error">
            {error || errorText(visiblePreview.failure, visiblePreview.failure.bookingPetName ?? selectedPet?.name)}
          </p>}
          {(needsAddress || (singlePetLayout && activeLocation === 'FACILITY' && api.pickupQuote)) && <div className="booking-detail-actions">
            <Link className="booking-detail-link" to="/account/addresses" target="_blank" rel="noopener noreferrer">{singlePetLayout && <MapPin size={16} aria-hidden="true" />}Thêm hoặc sửa địa chỉ trên bản đồ</Link>
          </div>}
        </div>
      </div>
      {singlePetLayout && selectedPet && (
        <section ref={careSectionRef} className="booking-care-panel" aria-labelledby="booking-care-step1-title">
          <div className="booking-care-panel__head">
            <div>
              <h3 id="booking-care-step1-title">Hướng dẫn chăm sóc cho lịch này</h3>
              <p className="booking-care-panel__sub">
                {summarizeCareDraft(currentCareDraft).length > 0
                  ? 'Đã có dặn dò riêng cho người chăm sóc. Mọi chỉnh sửa chỉ áp dụng cho lịch đặt này.'
                  : 'Không bắt buộc bổ sung. Nếu không có dặn dò riêng, bạn vẫn có thể đặt lịch bình thường.'}
              </p>
            </div>
            <button
              type="button"
              className="booking-care-panel__btn"
              onClick={() => setCareEditorOpen(open => !open)}
            >
              {careEditorOpen ? 'Thu gọn biểu mẫu' : (summarizeCareDraft(currentCareDraft).length > 0 ? 'Chỉnh sửa dặn dò' : 'Thêm dặn dò riêng')}
            </button>
          </div>
          {careEditorOpen && (
            <CareInstructionsEditor
              mode="draft"
              serviceName={service.name}
              location={activeLocation || location || 'HOME'}
              hasPickup={pickups.some(item => item?.status === 'ready')}
              lockedTasks={[
                ...(service.tasks?.length ? service.tasks : [{ label: service.scope || service.name, required: true }]),
                { itemId: 'pet-condition', label: 'Ghi nhận tình trạng thú cưng sau chăm sóc', required: true }
              ]}
              value={currentCareDraft}
              disabled={busy}
              onChange={nextDraft => {
                const targetPetId = selectedPet.id || selectedPet._id;
                invalidate();
                setCareDraftByPet(prev => {
                  const existing = prev[targetPetId];
                  const accessNoteChanged = nextDraft.homeAccessNote !== currentCareDraft.homeAccessNote;
                  const homeAccessNoteEdited = accessNoteChanged
                    ? true
                    : (existing?.homeAccessNoteEdited === true && existing?.homeAccessNoteAddressId === addressId);
                  return {
                    ...prev,
                    [targetPetId]: {
                      pets: nextDraft.pets,
                      tasks: nextDraft.tasks,
                      homeAccessNote: nextDraft.homeAccessNote,
                      homeAccessNoteEdited,
                      homeAccessNoteAddressId: homeAccessNoteEdited ? addressId : ''
                    }
                  };
                });
                setCareRequirements(nextDraft.pets?.[0]?.careRequirements ?? '');
              }}
            />
          )}
          <div className="booking-care-confirm-box">
            <dl className="booking-review booking-care-confirm-box__summary">
              <div><dt>Dịch vụ</dt><dd>{service.name} · {durationMinutes} phút</dd></div>
              <div><dt>Thú cưng</dt><dd>{bookingPetLabel(selectedPet)}</dd></div>
              <div><dt>Hướng dẫn bổ sung</dt><dd>{summarizeCareDraft(currentCareDraft).length > 0 ? summarizeCareDraft(currentCareDraft).join(' · ') : 'Không có dặn dò riêng'}</dd></div>
            </dl>
            {requireCareConfirmation && (
              <>
                {careReconfirmNotice && !careConfirmed && (
                  <p className="booking-care-reconfirm" role="status">
                    Thông tin thú cưng, địa điểm hoặc hướng dẫn vừa thay đổi — vui lòng xác nhận lại.
                  </p>
                )}
                <label className="booking-check">
                  <input
                    ref={careConfirmRef}
                    type="checkbox"
                    checked={careConfirmed}
                    aria-invalid={Boolean(careError)}
                    aria-describedby={careError ? 'booking-care-step1-error' : undefined}
                    onChange={event => {
                      setConfirmedCareSignature(event.target.checked ? careSignature : null);
                      setConfirmedCareProfile(event.target.checked ? profile : null);
                      setCareError('');
                      setCareReconfirmNotice(false);
                    }}
                  />
                  <span>Tôi đã kiểm tra thông tin và xác nhận hướng dẫn chăm sóc cho lịch này.</span>
                </label>
                {careError && <p id="booking-care-step1-error" role="alert" className="booking-error">{careError}</p>}
              </>
            )}
          </div>
        </section>
      )}
      <section className="booking-form-summary" aria-label="Tóm tắt và giá">
        <h3>Tóm tắt và giá</h3>
        {singlePetLayout ? <div className="booking-summary-grid">
          <div className="booking-summary-schedule">
            <h4>Lịch đặt</h4>
            <dl className="booking-review">
              <div><dt>Dịch vụ</dt><dd>{service.name}</dd></div>
              <div><dt>Thú cưng</dt><dd>{selectedPet ? bookingPetLabel(selectedPet) : 'Chưa chọn'}</dd></div>
              <div><dt>Địa chỉ</dt><dd>{requiresBookingAddress ? (selectedAddress ? formatBookingAddress({ label: selectedAddress.label, location: selectedAddress.location, areaLabel: selectedAddress.areaLabel }) : 'Chưa chọn') : setup.data.options.facilityAddress ?? 'Chưa cấu hình'}</dd></div>
              <div><dt>Số buổi</dt><dd>{starts.length} buổi · {durationMinutes} phút mỗi buổi</dd></div>
              {starts.map((value, index) => <div key={index}><dt>Buổi {index + 1}</dt><dd>{value ? `${scheduleLabel(value)}${visitLocation(index) ? ' · ' + locations[visitLocation(index)] : ''}` : 'Chưa chọn giờ'}</dd></div>)}
            </dl>
          </div>
          <div className="booking-summary-price">
            <h4>Chi tiết giá</h4>
            {previousPrice !== null && visiblePreview?.status === 'success' && <p role="alert" className="booking-error">
              Giá hoặc điều kiện đã thay đổi. Tổng trước đó: {bookingMoney(previousPrice)}. Tổng mới: {bookingMoney(visiblePreview.value.totalVnd + pickupFee)}. Vui lòng kiểm tra và xác nhận lại lịch đặt.
            </p>}
            {visiblePreview?.status === 'success' ? <BookingSinglePriceSummary quote={visiblePreview.value} pickupFee={pickupFee} visitCount={starts.length} />
              : <p role="status">{visiblePreview?.status === 'loading' ? 'Đang cập nhật báo giá…' : 'Chọn thú cưng, lịch và địa chỉ hợp lệ để xem chi tiết giá.'}</p>}
          </div>
        </div> : <>
        <dl className="booking-review">
          <div><dt>Dịch vụ</dt><dd>{service.name}</dd></div>
          <div><dt>Thú cưng</dt><dd>{selectedPets.map(pet => pet.name).join(', ') || 'Chưa chọn'}</dd></div>
          <div><dt>Số buổi</dt><dd>{starts.length}</dd></div>
          {multiple && <div><dt>Tổng số lượt chăm sóc</dt><dd>{starts.length * petIds.length} buổi · {petIds.length} lịch đặt</dd></div>}
          {selectedAddress && <div><dt>Địa chỉ</dt><dd>{selectedAddress.label}</dd></div>}
        </dl>
        {starts.some(Boolean) && <details><summary>Ngày giờ các buổi</summary><ul>
          {starts.flatMap((value, index) => value ? <li key={index}>Buổi {index + 1}: {scheduleLabel(value)}{visitLocation(index) && ` · ${locations[visitLocation(index)]}`}</li> : [])}
        </ul></details>}
        {visiblePreview?.status === 'loading' && <p role="status">Đang cập nhật báo giá…</p>}
        {allowMultiplePets && visiblePreview?.status === 'success' && <p>Giá dự kiến theo thú cưng và số buổi. Lịch và địa chỉ phải hợp lệ trước khi đặt.</p>}
        {visiblePreview?.status === 'success' && <BookingPetPriceSummary quote={visiblePreview.value} service={service} pickupFee={pickupFee} mobile={mobile} />}
        </>}
      </section>
      {nextBlockedReason && <div className="booking-next-hint" id="booking-next-hint">{nextBlockedReason}</div>}
      <div className="booking-actions booking-actions--draft"><button className="pwc-button pwc-button-primary" aria-describedby={nextBlockedReason ? 'booking-next-hint' : undefined} disabled={busy || editingRepeat || (singlePetLayout ? groomingDebt : Boolean(nextBlockedReason))}>{busy ? 'Đang lấy báo giá…' : 'Xem báo giá'}<ArrowRight size={17} /></button></div>
    </form>}
    {step === 1 && <section><h2>Sắp xếp người chăm sóc</h2>
      {singlePetLayout ? <BookingScheduleReview starts={starts} visitLength={visitLength} /> : <section className="booking-schedule-review" aria-label="Lịch đã chọn">
        <span>{starts.length} buổi · Giờ Việt Nam</span>
        <strong>{scheduleLabel(starts[0])}{starts.length > 1 ? ` · thêm ${starts.length - 1} buổi` : ''}</strong>
      </section>}
      {boarding ? (
        <p>Paw World sẽ chia ca và sắp xếp người chăm sóc phù hợp cho lịch lưu trú của bạn.</p>
      ) : busy && !available ? (
        <p role="status">Đang kiểm tra người chăm sóc từng chăm thú cưng của bạn…</p>
      ) : multiple ? (
        <>
          <p>Mỗi bé có lịch đặt riêng. Các buổi cùng giờ cần người chăm sóc khác nhau.</p>
          {selectedPets.map(pet => {
            const id = pet.id || pet._id;
            const sitters = available?.petSitters?.find(group => group.petId === id)?.sitters ?? [];
            return <fieldset key={id} className="booking-preferred-sitter" disabled={busy}>
              <legend>{pet.name}</legend>
              <div className="booking-sitters">
                <label><input type="radio" name={`preferred-sitter-${id}`} checked={!selectedByPet[id]} onChange={() => setSelectedByPet(current => ({ ...current, [id]: '' }))} /><span>Paw World sắp xếp</span></label>
                {sitters.map(sitter => <label key={sitter.id}>
                  <input type="radio" name={`preferred-sitter-${id}`} checked={selectedByPet[id] === sitter.id}
                    disabled={Object.entries(selectedByPet).some(([key, value]) => key !== id && value === sitter.id) || sitter.unavailableVisits.some(v => !['DAY_OFF', 'OUTSIDE_WORKING_HOURS', 'SLOT_UNAVAILABLE', 'WORK_AREA_MISMATCH'].includes(v.reason))}
                    onChange={() => setSelectedByPet(current => ({ ...current, [id]: sitter.id }))} />
                  <span><strong>{sitter.displayName}</strong>{!sitter.eligible && <span className="booking-sitter-unavailable">Không rảnh ở {sitter.unavailableVisits.map(v => `Buổi ${v.index + 1} (${scheduleLabel(v.start)})`).join(', ')}</span>}</span>
                </label>)}
              </div>
            </fieldset>;
          })}
        </>
      ) : previousSitters.length > 0 ? (
        <fieldset className="booking-preferred-sitter" disabled={busy}>
          <legend>Người chăm sóc mong muốn</legend>
          <p>Không bắt buộc. Chỉ liệt kê người chăm sóc đã từng chăm thú cưng bạn chọn.</p>
          <div className="booking-sitters">
            <label>
              <input type="radio" name="preferred-sitter" value="" checked={selected === ''} onChange={() => { setSelected(''); setError(''); }} />
              <span><strong>Paw World sắp xếp</strong></span>
            </label>
            {previousSitters.map(sitter => (
              <label key={sitter.id}>
                <input type="radio" name="preferred-sitter" value={sitter.id} checked={selected === sitter.id}
                  disabled={sitter.unavailableVisits.some(v => !(singlePetLayout ? reviewableSitterReasons : reviewableSitterReasons.slice(0, 4)).includes(v.reason))}
                  onChange={() => { setSelected(sitter.id); setError(''); }} />
                <span>
                  <strong>{sitter.displayName}</strong>
                  {!sitter.eligible && (
                    <span className="booking-sitter-unavailable">
                      Không rảnh ở {sitter.unavailableVisits.map(v => `Buổi ${v.index + 1} (${scheduleLabel(v.start)})`).join(', ')}
                      {sitter.unavailableVisits[0]?.reason ? ` · ${unavailableText(sitter.unavailableVisits[0].reason)}` : ''}
                    </span>
                  )}
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      ) : (
        <p>Paw World sẽ tự sắp xếp người chăm sóc phù hợp cho lịch đặt này.</p>
      )}
      <div className="booking-actions">
        <button type="button" disabled={busy} onClick={() => { setStep(0); setError(''); }}><ArrowLeft size={17} />Quay lại</button>
        <button type="button" className="pwc-button pwc-button-primary" disabled={busy} onClick={() => { setStep(2); setError(''); }}>Xem lại đơn<ArrowRight size={17} /></button>
      </div>
    </section>}
    {step === 2 && <form onSubmit={confirm}><h2>Xác nhận đặt dịch vụ</h2><fieldset disabled={busy || uncertain}>
      {requireCareConfirmation && (
        <section className="booking-form-summary" aria-labelledby="booking-care-confirm-title">
          <div className="booking-care-review__head">
            <h3 id="booking-care-confirm-title">
              {singlePetLayout ? 'Hướng dẫn chăm sóc đã xác nhận' : 'Hướng dẫn chăm sóc từ hồ sơ bé'}
            </h3>
            {singlePetLayout && (
              <button
                type="button"
                className="booking-care-panel__edit-link"
                aria-label="Chỉnh sửa hướng dẫn chăm sóc"
                onClick={() => { setStep(0); setCareFocusRequested(true); }}
              >
                Chỉnh sửa
              </button>
            )}
          </div>
          {singlePetLayout ? (
            <div className="booking-care-review__body">
              <p className="booking-care-review__badge" data-confirmed={careConfirmed ? 'true' : 'false'}>
                {careConfirmed ? 'Đã kiểm tra và xác nhận ở Bước 1' : 'Chưa xác nhận hướng dẫn chăm sóc'}
              </p>
              <dl className="booking-review">
                <div><dt>Hồ sơ thú cưng</dt><dd>{selectedPet ? bookingPetLabel(selectedPet) : '—'}</dd></div>
                <div><dt>Dặn dò riêng</dt><dd>{summarizeCareDraft(currentCareDraft).length > 0 ? summarizeCareDraft(currentCareDraft).join(' · ') : 'Không có dặn dò riêng'}</dd></div>
              </dl>
              {!careConfirmed && (
                <label className="booking-check">
                  <input
                    type="checkbox"
                    checked={careConfirmed}
                    aria-invalid={Boolean(careError)}
                    aria-describedby={careError ? 'booking-care-confirm-error' : undefined}
                    onChange={event => {
                      setConfirmedCareSignature(event.target.checked ? careSignature : null);
                      setConfirmedCareProfile(event.target.checked ? profile : null);
                      setCareError('');
                    }}
                  />
                  <span>Tôi đã kiểm tra và xác nhận hướng dẫn chăm sóc cho lịch này.</span>
                </label>
              )}
            </div>
          ) : (
            <>
              {selectedPets.map(pet => <div key={pet.id || pet._id}>
                {multiple && <h4>{pet.name}</h4>}
                {profileNotes(pet).length > 0 ? <ul>{profileNotes(pet).map(note => <li key={note}>{note}</li>)}</ul> : <p>Hồ sơ bé chưa có hướng dẫn chăm sóc được điền.</p>}
              </div>)}
              {service.scope && <p className="booking-care-scope">{service.scope}</p>}
              <label className="booking-check"><input type="checkbox" checked={careConfirmed} aria-invalid={Boolean(careError)}
                aria-describedby={careError ? 'booking-care-confirm-error' : undefined} onChange={event => {
                  setConfirmedCareProfile(event.target.checked ? profile : null); setCareError('');
                }} /><span>{multiple ? 'Tôi đã kiểm tra và xác nhận hướng dẫn chăm sóc của tất cả các bé.' : 'Tôi đã kiểm tra và xác nhận hướng dẫn chăm sóc của bé.'}</span></label>
            </>
          )}
          {careError && <p id="booking-care-confirm-error" role="alert" className="booking-error">{careError}</p>}
        </section>
      )}
      <dl className="booking-review">
        <div><dt>Thú cưng</dt><dd>{selectedPets.map(pet => pet.name).join(', ')}</dd></div>
        <div><dt>Người chăm sóc mong muốn</dt><dd>{multiple ? selectedPets.map(pet => `${pet.name}: ${chosenGroups.find(group => group.petId === (pet.id || pet._id))?.sitter.displayName ?? 'Paw World sắp xếp'}`).join(' · ') : selectedSitter ? selectedSitter.displayName : 'Paw World sắp xếp'}</dd></div>
        <div><dt>Địa điểm</dt><dd>{starts.length} buổi (xem từng buổi bên dưới)</dd></div>
        <div><dt>{requireCareConfirmation ? 'Yêu cầu chăm sóc bổ sung' : 'Hướng dẫn chăm sóc'}</dt><dd>{careRequirements || (requireCareConfirmation ? 'Không có' : 'Theo hồ sơ chăm sóc của bé')}</dd></div>
      </dl>
      {singlePetLayout ? <BookingScheduleReview starts={starts} visitLength={visitLength} renderDetails={index => <>
        <div>{locations[visitLocation(index)]} · {visitLocation(index) === 'FACILITY' ? setup.data.options.facilityAddress : (selectedAddress ? formatBookingAddress({ label: selectedAddress.label, location: selectedAddress.location, areaLabel: selectedAddress.areaLabel }) : '')}</div>
        {visitLocation(index) === 'FACILITY' && pickups[index]?.status === 'ready' && <div>
          Đón và trả tận nhà: {addresses.find(address => (address.id || address._id) === pickups[index].addressId)?.label} · {pickups[index].quote.distanceKm.toLocaleString('vi-VN')} km · {bookingMoney(pickupPrice(pickups[index]))} (cả hai chiều)
        </div>}
      </>} /> : <ul>{starts.map((value, index) => <li key={index}>Buổi {index + 1}: {scheduleLabel(value)} · {locations[visitLocation(index)]} {visitLocation(index) === 'FACILITY' ? setup.data.options.facilityAddress : (selectedAddress ? formatBookingAddress({ label: selectedAddress.label, location: selectedAddress.location, areaLabel: selectedAddress.areaLabel }) : '')}</li>)}</ul>}
      {singlePetLayout && previousPrice !== null && <p role="alert" className="booking-error">
        Tổng trước đó: {bookingMoney(previousPrice)}. Tổng mới: {bookingMoney(quote.totalVnd + pickupFee)}. Vui lòng kiểm tra và xác nhận lại lịch đặt.
      </p>}
      {singlePetLayout ? <div className="booking-summary-price"><h4>Chi tiết giá</h4><BookingSinglePriceSummary quote={quote} pickupFee={pickupFee} visitCount={starts.length} /></div> : <BookingPetPriceSummary quote={quote} service={service} pickupFee={pickupFee} mobile={mobile} />}
      {multiple && <p>Hệ thống tạo {petIds.length} lịch đặt riêng. Thanh toán từng lịch trong mục Đơn chăm sóc.</p>}
      <p>Thanh toán đủ qua payOS trong {paymentWindowMinutes} phút sau khi xác nhận đặt lịch. Đơn được lưu ở trạng thái Chờ thanh toán trước.</p>
      <p>Paw World bắt đầu tìm người chăm sóc sau khi đơn đã được thanh toán. Ca được xác nhận khi người chăm sóc nhận lời mời.</p>
      <label className="booking-check"><input type="checkbox" checked={consent} disabled={responsibilityPolicyMissing} aria-invalid={Boolean(consentError)}
        aria-describedby={responsibilityPolicyMissing ? 'booking-responsibility-policy-unavailable' : undefined} onChange={event => { setConsent(event.target.checked); setConsentError(''); }} />
        <span>Tôi đã đọc và đồng ý với <Link to="/policies/booking" target="_blank" rel="noopener noreferrer">Chính sách trách nhiệm</Link>.</span></label>
      {responsibilityPolicyMissing ? <p id="booking-responsibility-policy-unavailable" role="alert" className="booking-error">
        {errorText({ code: 'RESPONSIBILITY_POLICY_UNAVAILABLE' })}
      </p> : consentError && <p role="alert" className="booking-error">{consentError}</p>}
    </fieldset><div className="booking-actions"><button type="button" disabled={busy || uncertain} onClick={() => { setStep(1); setError(''); }}><ArrowLeft size={17} />Quay lại</button><button className="pwc-button pwc-button-primary" disabled={busy || groomingDebt || (!uncertain && responsibilityPolicyMissing)}><CalendarCheck size={17} />{busy ? 'Đang xác nhận…' : uncertain ? 'Kiểm tra lại đơn' : 'Xác nhận đặt lịch'}</button></div></form>}
    {!singlePetLayout && quote && step > 0 && <p className="booking-expiry">Báo giá đến {new Date(quote.expiresAt).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', dateStyle: 'short', timeStyle: 'short' })} (giờ Việt Nam)</p>}
    {step > 0 && error && <p role="alert" className="booking-error">{error}</p>}
    <Dialog
      open={Boolean(msg162Dialog)}
      onClose={() => setMsg162Dialog(null)}
      title="Người chăm sóc mong muốn không rảnh"
      description={
        msg162Dialog
          ? `${msg162Dialog.sitterName} ${singlePetLayout ? 'không thể nhận' : 'không rảnh vào'} ${msg162Dialog.visits.map(v => `${v.petName ? v.petName + ': ' : ''}Buổi ${v.index + 1} (${scheduleLabel(v.start)})${singlePetLayout && v.reason ? ': ' + unavailableText(v.reason) : ''}`).join(', ')}. ${STAFF_PROPOSES_REPLACEMENT} Bạn có thể đổi ngày giờ hoặc vẫn đặt lịch.`
          : ''
      }
      footer={
        <>
          <Button
            variant="secondary"
            disabled={busy}
            onClick={() => {
              setMsg162Dialog(null);
              setStep(0);
              setError('');
            }}
          >
            Đổi ngày giờ
          </Button>
          <Button
            variant="primary"
            disabled={busy}
            onClick={() => {
              setMsg162Dialog(null);
              void executeConfirm([...(msg162Dialog.accepted ?? []), ...msg162Dialog.visits.map(visit => visit.key ?? visit.index)]);
            }}
          >
            Vẫn đặt
          </Button>
        </>
      }
    />
  </div>;
}

export function ServiceBookingPage({ loadCatalog = loadPublicCatalog }) {
  const session = useSession(), { serviceId } = useParams(), [params] = useSearchParams();
  const mobile = usePhoneApp();
  const navigate = useNavigate();
  const [pickedServiceId, setPickedServiceId] = useState('');
  const [flowStep, setFlowStep] = useState(0);
  const catalog = useApiResource(loadCatalog);
  const catalogServices = useMemo(() => catalog.data?.services ?? [], [catalog.data]);
  const bookableServices = useMemo(
    () => catalogServices.filter(row => canBookOnline(row) || (isShopGrooming(row) && row.groomingBookingEnabled !== false)),
    [catalogServices]
  );
  const effectiveServiceId = serviceId || pickedServiceId || bookableServices.find(canBookOnline)?.id || bookableServices[0]?.id || '';
  const service = catalogServices.find(row => row.id === effectiveServiceId);
  const api = useMemo(() => createServiceBasketApi({ getCsrfToken: session.getCsrfToken }), [session.getCsrfToken]);
  if (catalog.status === 'loading') return <main className="pwc-page"><p role="status">Đang tải dịch vụ…</p></main>;
  if (!service) return <main className="pwc-page"><h1>Dịch vụ chưa khả dụng</h1>
    <p role="alert" className="booking-error">{serviceId
      ? 'Dịch vụ: Trường này là bắt buộc hoặc dịch vụ không còn khả dụng.'
      : 'Hiện chưa có dịch vụ khả dụng để đặt trực tuyến.'}</p>
    <ServiceBackLink className="pwc-action-link" fallback="/services" /><button onClick={catalog.retry}>Tải lại</button></main>;
  // After every hook. A shop-only service has no home visit to book here; `?booking=` is the confirmation of a booking just made.
  if (isShopGrooming(service) && !canBookOnline(service) && !params.get('booking')) return service.groomingBookingEnabled === false
    ? <main className="pwc-page"><h1>Đặt lịch tại cửa hàng chưa mở</h1><ServiceBackLink className="pwc-action-link" fallback={'/services/' + service.id} /></main>
    : <Navigate to={groomingPath(service)} replace />;
  if (!params.get('booking') && !canBookOnline(service))
    return <main className="pwc-page"><h1>Dịch vụ này chưa hỗ trợ đặt lịch online</h1>
      <p role="alert" className="booking-error">Đặt online chỉ áp dụng cho dịch vụ có địa điểm chăm sóc đã công bố. Dịch vụ tắm và làm đẹp tại cửa hàng dùng luồng đặt lịch riêng.</p>
      <ServiceBackLink className="pwc-action-link" fallback="/services" /></main>;
  const visual = serviceVisual(service);
  return <main className="pwc-page service-booking">
    {(flowStep === 0 || Boolean(params.get('booking'))) && (
      <ServiceBackLink className="pwc-service-page-back pwc-action-link" fallback={serviceId ? '/services/' + service.id : '/services'} />
    )}
    {!serviceId && flowStep === 0 && bookableServices.length > 0 && (
      <div className="booking-service-picker">
        <Select
          label="Chọn dịch vụ"
          value={effectiveServiceId}
          onChange={event => {
            const nextId = event.target.value;
            const next = catalogServices.find(row => row.id === nextId);
            if (next && isShopGrooming(next) && !canBookOnline(next)) {
              navigate(groomingPath(next));
              return;
            }
            setPickedServiceId(nextId);
          }}
        >
          {bookableServices.map(row => (
            <option key={row.id} value={row.id}>{row.name} — {formatCatalogPrice(row.price)}</option>
          ))}
        </Select>
      </div>
    )}
    <header className="booking-service"><img src={visual.src} alt={visual.alt} /><div><p>Đặt dịch vụ</p><h1>{service.name}</h1><p><strong>Giá cơ bản:</strong> {formatCatalogPrice(service.price)}</p><p className="booking-service__price-note">Giá thực tế phụ thuộc vào thú cưng, số buổi và các ưu đãi áp dụng.</p></div></header>
    {session.status === 'authenticated' && hasRole(session.user, 'CUSTOMER') ? params.get('booking') ? <BookingConfirmation api={api} />
      : <BookingFlow key={session.user.id + service.id} service={service} api={api} onStepChange={setFlowStep} requireResponsibilityPolicy fixedVisitDuration requireCareConfirmation singlePetLayout mobile={mobile} onBooked={booking => {
        markBookingSavedToast(booking.id);
        const back = '/booking/' + encodeURIComponent(service.id);
        rememberBookingPaymentBack(booking.id, back);
        navigate('/account/bookings/' + encodeURIComponent(booking.id), { state: { mobileBack: back } });
        globalThis.scrollTo?.({ top: 0, behavior: 'smooth' });
      }} />
      : <section><h2>{session.status === 'loading' ? 'Đang kiểm tra phiên…' : 'Đăng nhập để đặt dịch vụ'}</h2><Link className="pwc-button pwc-button-primary" to="/sign-in">Đăng nhập</Link></section>}
  </main>;
}
