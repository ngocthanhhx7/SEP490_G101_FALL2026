import { useCallback, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { CalendarCheck } from 'lucide-react';
import { useSession } from '../../contexts/SessionContext.jsx';
import { useGroomingBooking } from '../../hooks/useGroomingBooking.js';
import { createGroomingBookingApi } from '../../services/grooming-booking-api.js';
import { GroomingPetsSection } from '../../components/grooming/GroomingPetsSection.jsx';
import { GroomingQuestionsSection } from '../../components/grooming/GroomingQuestionsSection.jsx';
import { GroomingSlotsSection } from '../../components/grooming/GroomingSlotsSection.jsx';
import { GroomingPriceSummary } from '../../components/grooming/GroomingPriceSummary.jsx';
import { GroomingPickupSection } from '../../components/grooming/GroomingPickupSection.jsx';
import { GROOMING_DEBT_BLOCKS_BOOKING } from '../../constants/booking-messages.js';
import { GROOMING_TIERS, msg160, msg65 } from '../../constants/grooming-messages.js';
import { appointmentLabel, isAnswered, orderedPets } from '../../utils/grooming-booking.js';
import { formatVnd } from '../../utils/product-format.js';
import { hasRole } from '../../utils/role-access.js';
import { useApiResource } from '../../hooks/useApiResource.js';
import { pickupReady, pickupInput, pickupPrice } from '../../components/common/PickupSelectionField.jsx';
import '../../components/grooming/grooming-booking.css';

function Booked({ appointment, onAnother }) {
  const { slot, shop, pricing } = appointment;
  return <section className="grooming-card grooming-done" aria-labelledby="grooming-done">
    <p role="status" className="grooming-success"><CalendarCheck size={20} aria-hidden="true" />{msg65(slot.localDate, slot.startLocalTime)}</p>
    <h2 id="grooming-done">Lịch hẹn {appointment.code}</h2>
    <dl className="grooming-done-list">
      <div><dt>Giờ hẹn</dt><dd>{appointmentLabel(slot.localDate, slot.startLocalTime)}</dd></div>
      {shop.address && <div><dt>Cửa hàng</dt><dd>{shop.address}</dd></div>}
      {appointment.pets.map(pet => <div key={pet.petId}><dt>{pet.name}</dt><dd>
        {pet.services.map(service => service.name).join(', ')} · {formatVnd(pet.finalPriceVnd)}
        {pet.careNote && <span className="grooming-pet-care-note">Dặn dò: {pet.careNote}</span>}
      </dd></div>)}
      {pricing.tierDiscountVnd > 0 && <div><dt>Ưu đãi hạng {GROOMING_TIERS[appointment.tier?.code] ?? ''}</dt><dd>− {formatVnd(pricing.tierDiscountVnd)}</dd></div>}
      {appointment.pickup && <div><dt>Đón và trả tận nhà</dt><dd>{(appointment.pickup.distanceMeters / 1000).toFixed(1)} km · {formatVnd(appointment.pickup.feeVnd)}</dd></div>}
      <div className="grooming-grand"><dt>Tổng</dt><dd>{formatVnd(pricing.totalVnd)}</dd></div>
    </dl>
    <div className="grooming-actions">
      <button type="button" className="pwc-button pwc-button-primary" onClick={onAnother}>Đặt lịch khác</button>
    </div>
  </section>;
}

function confirmationReason(flow, pickup, unpaid, noShowBlocked) {
  if (noShowBlocked) return null;
  if (unpaid) return 'Thanh toán khoản còn nợ cho lịch chăm sóc tại cửa hàng.';
  if (flow.busy) return 'Vui lòng chờ hệ thống xử lý yêu cầu.';
  if (flow.orderIssue === 'service') return 'Chọn dịch vụ cho từng thú cưng.';
  if (flow.orderIssue === 'questions') return 'Trả lời đủ câu hỏi cho từng thú cưng.';
  if (!flow.selectedSlot) {
    if (flow.slots.status === 'loading') return 'Đang kiểm tra giờ hẹn.';
    if (flow.slots.status === 'error') return 'Tải lại giờ hẹn để tiếp tục.';
    if (flow.slots.status === 'success' && !flow.slots.items.some(slot => slot.state === 'AVAILABLE')) {
      return 'Ngày này không có giờ hẹn phù hợp. Vui lòng chọn ngày khác.';
    }
    return 'Chọn giờ hẹn còn trống.';
  }
  if (!pickupReady(pickup)) return 'Chưa tính được phí đón và trả.';
  return flow.quote.status === 'error' ? 'Thử tính lại giá dịch vụ.' : 'Đang chờ giá dịch vụ.';
}

function confirmationRequirements(flow, pickup) {
  const pets = orderedPets(flow.picked);
  return [
    { label: 'Thú cưng đủ điều kiện đặt trực tuyến', complete: pets.length > 0 },
    { label: 'Dịch vụ cho từng thú cưng', complete: pets.length > 0 && pets.every(([, choice]) => choice.serviceIds.length > 0) },
    { label: 'Câu hỏi về từng thú cưng', complete: pets.length > 0 && pets.every(([, choice]) => isAnswered(choice)) },
    { label: 'Giờ hẹn còn trống', complete: Boolean(flow.selectedSlot) },
    { label: 'Cách đưa bé đến cửa hàng', complete: pickupReady(pickup) },
    { label: 'Giá cuối của lịch hẹn', complete: flow.priceReady }
  ];
}

function GroomingBooking({ api, serviceId, onAnother }) {
  const flow = useGroomingBooking({ api, serviceId });
  const [pickup, setPickup] = useState(null);
  const loadAddresses = useCallback(options => api.addresses ? api.addresses(options) : Promise.resolve({ data: [] }), [api]);
  const addresses = useApiResource(loadAddresses);
  const { setup, options } = flow;
  if (setup.status === 'loading') return <p role="status">Đang tải thông tin đặt lịch…</p>;
  if (setup.status !== 'success') {
    return <section className="grooming-card" role="alert">
      <h2>{setup.httpStatus === 404 ? 'Đặt lịch tại cửa hàng chưa mở' : 'Chưa tải được thông tin đặt lịch'}</h2>
      {setup.httpStatus !== 404 && <button type="button" className="pwc-button pwc-button-secondary" onClick={setup.retry}>Thử lại</button>}
    </section>;
  }
  if (flow.booked) return <Booked appointment={flow.booked} onAnother={onAnother} />;
  const pickupBlock = options.pickupMapEnabled === false ? 'map' : ['error', 'exceeded'].includes(pickup?.status) ? pickup.status : null;
  const selectedPickup = pickupBlock ? null : pickup;
  const noShowBlocked = Boolean(options.noShowLimitExceeded || flow.noShowBlocked);
  const noShowMessage = msg160(flow.noShowHotline ?? options.shop?.hotline);
  const bookingBlocked = Boolean(options.groomingPaymentOutstanding || noShowBlocked);
  const canConfirm = flow.canConfirm && (flow.pending || pickupReady(selectedPickup)) && !bookingBlocked;
  const setPickupBlocked = (status, quote) => setPickup(current => current && { addressId: current.addressId, status, quote });
  const hasPets = Object.values(flow.picked).some(choice => choice.answers.biteOrScratch !== 'YES' && choice.serviceIds.length > 0);
  return <>{noShowBlocked && <p role="alert" className="grooming-inline grooming-inline-warn">
    {noShowMessage}
  </p>}{options.groomingPaymentOutstanding && <p role="alert" className="grooming-inline">
    {GROOMING_DEBT_BLOCKS_BOOKING}
  </p>}<div className="grooming-layout">
    <fieldset className="grooming-steps" disabled={flow.busy || flow.pending || bookingBlocked} aria-label="Thông tin lịch hẹn">
      <GroomingPetsSection pets={flow.pets} options={options} picked={flow.picked} onTogglePet={flow.togglePet}
        onToggleService={flow.toggleService} disabled={flow.busy || flow.pending || bookingBlocked} />
      <GroomingQuestionsSection pets={flow.pets} options={options} picked={flow.picked} hotline={options.shop.hotline} onAnswer={flow.answer} onCareNote={flow.setCareNote} />
      <GroomingSlotsSection options={options} date={flow.date} time={flow.time} slots={flow.slots} hasPets={hasPets}
        onDate={flow.chooseDate} onTime={flow.chooseTime} onRetry={flow.reloadSlots} />
      {api.pickupQuote && <GroomingPickupSection addresses={addresses} api={api} value={pickup} block={pickupBlock} onChange={setPickup} />}
    </fieldset>
    <GroomingPriceSummary quote={flow.quote} priceReady={flow.priceReady} date={flow.date} slot={flow.selectedSlot} address={options.shop.address}
      notice={flow.notice} canConfirm={canConfirm}
      disabledReason={canConfirm ? null : confirmationReason(flow, selectedPickup, options.groomingPaymentOutstanding, noShowBlocked)}
      requirements={!canConfirm && !flow.busy && !flow.pending && !bookingBlocked
        ? confirmationRequirements(flow, selectedPickup) : []}
      pickupFeeVnd={selectedPickup?.status === 'ready' ? pickupPrice(selectedPickup) : null} busy={flow.busy}
      onConfirm={() => flow.confirm(pickupInput(selectedPickup), setPickupBlocked)} onRetry={flow.reloadQuote} />
  </div></>;
}

// Customer booking of bathing and grooming at the shop (UC-58). `?serviceId=` preselects that service for each pet chosen.
export function GroomingBookingPage({ createApi = createGroomingBookingApi }) {
  const session = useSession(), [params] = useSearchParams(), [round, setRound] = useState(0);
  const api = useMemo(() => createApi({ getCsrfToken: session.getCsrfToken }), [createApi, session.getCsrfToken]);
  const customer = session.status === 'authenticated' && hasRole(session.user, 'CUSTOMER');
  return <main className="pwc-page grooming-page">
    <Link className="pwc-service-page-back" data-page-back to="/services">← Tất cả dịch vụ</Link>
    <h1>Đặt lịch tắm và cắt tỉa tại cửa hàng</h1>
    <p className="grooming-lead">Chọn thú cưng, dịch vụ và giờ hẹn. Bạn xem giá cuối của từng thú trước khi xác nhận.</p>
    {customer ? <GroomingBooking key={`${session.user.id}-${round}`} api={api} serviceId={params.get('serviceId')} onAnother={() => setRound(value => value + 1)} />
      : <section className="grooming-card"><h2>{session.status === 'loading' ? 'Đang kiểm tra phiên…' : 'Đăng nhập để đặt lịch'}</h2>
        <Link className="pwc-button pwc-button-primary" to="/sign-in">Đăng nhập</Link></section>}
  </main>;
}
