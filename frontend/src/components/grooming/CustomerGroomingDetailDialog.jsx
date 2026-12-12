import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import {
  GROOMING_PET_STATUS_LABELS, GROOMING_REFUND_STATUS_LABELS, GROOMING_STATUS_LABELS
} from '../../constants/grooming-messages.js';
import { PaymentReceiptModal } from '../common/PaymentReceiptModal.jsx';
import { PriceBreakdown, formatMoneyVnd } from '../common/PriceBreakdown.jsx';
import './customer-grooming-detail.css';

const CONSENT_METHOD_LABELS = {
  COUNTER_IN_PERSON: 'Trực tiếp tại quầy',
  COUNTER_PAPER: 'Phiếu ký tại quầy',
  PHONE_VERIFIED: 'Gọi điện / tin nhắn xác nhận',
  CUSTOMER_ONLINE: 'Khách xác nhận trực tuyến'
};

const PAYMENT_METHOD_LABELS = {
  CASH: 'Tiền mặt',
  COUNTER_CASH: 'Tiền mặt tại quầy',
  VIETQR: 'VietQR',
  PAYOS: 'payOS / VietQR',
  BANK_TRANSFER: 'Chuyển khoản'
};

function formatDateTimeVn(value) {
  if (!value || !Number.isFinite(Date.parse(value))) return null;
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23'
  }).format(new Date(value));
}

function formatSlotHeadline(slot) {
  if (!slot?.localDate) return '';
  const [y, m, d] = slot.localDate.split('-');
  return `${d}/${m}/${y} · ${slot.startLocalTime || ''} · Tại cửa hàng`;
}

function eInvoiceMessage(status) {
  if (status === 'ISSUED') {
    return 'Hóa đơn điện tử đã được phát hành từ nhà cung cấp tích hợp.';
  }
  if (status === 'PENDING_PROVIDER_CONFIG') {
    return 'Đơn vị chưa kích hoạt kết nối nhà cung cấp hóa đơn điện tử hợp lệ — hiện chỉ cung cấp phiếu xác nhận thanh toán nội bộ.';
  }
  return 'Chưa đến thời điểm phát hành hóa đơn điện tử (chỉ áp dụng khi phát sinh giao dịch thu tiền hoặc hoàn thành dịch vụ theo quy định).';
}

export function CustomerGroomingDetailDialog({ appointment, open, onClose }) {
  const [tab, setTab] = useState('payment');
  const [receiptOpen, setReceiptOpen] = useState(false);

  useEffect(() => {
    setTab('payment');
    setReceiptOpen(false);
  }, [appointment?.id, open]);

  useEffect(() => {
    if (!open || receiptOpen) return undefined;
    function onKeyDown(event) {
      if (event.key === 'Escape') onClose?.();
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, receiptOpen, onClose]);

  if (!open || !appointment) return null;

  const pets = appointment.pets ?? [];
  const serviceNames = [...new Set(pets.flatMap(pet => (pet.services ?? []).map(s => s.name)).filter(Boolean))];
  const petNames = pets.map(pet => pet.name).filter(Boolean);
  const titleText = `${serviceNames.join(', ') || 'Dịch vụ tại cửa hàng'}${petNames.length ? ` cho ${petNames.join(', ')}` : ''}`;
  const statusLabel = appointment.statusLabel || GROOMING_STATUS_LABELS[appointment.status] || appointment.status;

  const baseSubtotalVnd = appointment.pricing?.subtotalVnd ?? 0;
  const tierDiscountVnd = appointment.pricing?.tierDiscountVnd ?? 0;
  const pickupFeeVnd = appointment.pricing?.pickupFeeVnd ?? appointment.pickup?.feeVnd ?? 0;
  const surchargePets = pets.filter(pet => Number.isSafeInteger(pet.surchargeVnd) && pet.surchargeVnd > 0);
  const agreedSurchargePets = surchargePets.filter(pet => pet.surchargeConsent !== false);
  const agreedSurcharges = agreedSurchargePets.map(pet => ({
    label: `${pet.name}: ${pet.surchargeLabel || 'Phụ phí sau kiểm tra'}`,
    amountVnd: pet.surchargeVnd
  }));
  const fallbackPostSurcharge = agreedSurchargePets.reduce((sum, pet) => sum + pet.surchargeVnd, 0);
  const payable = appointment.payable ?? null;
  const hasReadyPayable = Boolean(payable && (payable.readyPetCount > 0 || payable.grossTotalVnd > 0));
  const postCheckInSurchargeVnd = hasReadyPayable && Number.isSafeInteger(payable.surchargeVnd)
    ? payable.surchargeVnd
    : fallbackPostSurcharge;
  const finalTotalVnd = hasReadyPayable && Number.isSafeInteger(payable.grossTotalVnd)
    ? payable.grossTotalVnd
    : Math.max(0, baseSubtotalVnd - tierDiscountVnd + pickupFeeVnd + postCheckInSurchargeVnd);

  const shopPayments = appointment.shopPayments ?? [];
  const refunds = appointment.refunds ?? [];
  const prepaidAmountVnd = Number.isSafeInteger(appointment.prepaid?.amountVnd) ? appointment.prepaid.amountVnd : 0;
  const shopPaidFromEntriesVnd = shopPayments.reduce(
    (sum, item) => sum + (Number.isSafeInteger(item.amountVnd) ? item.amountVnd : 0),
    0
  );
  const collectedVnd = hasReadyPayable
    ? ((payable.prepaidAppliedVnd ?? 0) + (payable.paidVnd ?? 0))
    : (prepaidAmountVnd + shopPaidFromEntriesVnd);
  const refundedVnd = refunds
    .filter(item => !item.state || ['RECORDED', 'APPROVED', 'TRANSFER_PENDING', 'PAID'].includes(item.state))
    .reduce((sum, item) => sum + (Number.isSafeInteger(item.amountVnd) ? item.amountVnd : 0), 0);
  const remainingDueVnd = hasReadyPayable && Number.isSafeInteger(payable.remainingDueVnd)
    ? payable.remainingDueVnd
    : (['CANCELLED', 'NO_SHOW', 'CLOSED_NO_CHARGE'].includes(appointment.status)
      ? 0
      : Math.max(0, finalTotalVnd - collectedVnd));
  const tipVnd = Number.isSafeInteger(payable?.gratuityVnd)
    ? payable.gratuityVnd
    : (Number.isSafeInteger(payable?.tipVnd)
      ? payable.tipVnd
      : (Number.isSafeInteger(appointment.tip?.amountVnd)
        ? appointment.tip.amountVnd
        : shopPayments.reduce((sum, item) => sum + (Number.isSafeInteger(item.gratuityVnd) ? item.gratuityVnd : (item.tipVnd ?? 0)), 0)));

  const timestamps = [
    ['Đặt lịch', formatDateTimeVn(appointment.bookedAt)],
    ['Đón thú', formatDateTimeVn(appointment.pickup?.pickedUpAt)],
    ['Check-in tại cửa hàng', formatDateTimeVn(appointment.checkedInAt || appointment.checkInAt)],
    ['Bàn giao thú', formatDateTimeVn(appointment.handedBackAt)],
    ['Trả thú về nhà', formatDateTimeVn(appointment.pickup?.deliveredAt)],
    ['Huỷ lịch', formatDateTimeVn(appointment.cancelledAt)]
  ].filter(([, value]) => Boolean(value));

  return (
    <div className="pwc-grooming-detail-backdrop" role="presentation" onClick={onClose}>
      <section
        className="pwc-grooming-detail-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="customer-grooming-detail-title"
        onClick={event => event.stopPropagation()}
      >
        <header className="pwc-grooming-detail__header">
          <div>
            <p className="pwc-grooming-detail__code">{appointment.code} · {statusLabel}</p>
            <h2 id="customer-grooming-detail-title">{titleText}</h2>
            <p className="pwc-grooming-detail__meta">{formatSlotHeadline(appointment.slot)}</p>
          </div>
          <button
            type="button"
            className="pwc-grooming-detail__close"
            aria-label="Đóng chi tiết lịch grooming"
            onClick={onClose}
          >
            <X size={18} aria-hidden="true" />
          </button>
        </header>

        <div className="pwc-grooming-detail__tabs" role="tablist" aria-label="Thông tin chi tiết dịch vụ">
          {[
            ['payment', 'Thanh toán'],
            ['progress', 'Tiến độ'],
            ['documents', 'Chứng từ']
          ].map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={tab === key}
              className={`pwc-grooming-detail__tab ${tab === key ? 'pwc-grooming-detail__tab--active' : ''}`}
              onClick={() => setTab(key)}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="pwc-grooming-detail__body">
          {tab === 'payment' && (
            <div role="tabpanel" aria-label="Thanh toán" className="pwc-grooming-detail__panel">
              <PriceBreakdown
                breakdown={{
                  baseVnd: baseSubtotalVnd,
                  surchargeVnd: 0,
                  grossVnd: baseSubtotalVnd,
                  comboDiscountVnd: 0,
                  tierDiscountVnd,
                  tierCode: appointment.tier?.code ?? null,
                  pickupFeeVnd,
                  orderFeeVnd: 0,
                  postCheckInSurchargeVnd,
                  agreedSurcharges,
                  totalVnd: finalTotalVnd
                }}
                collectedVnd={collectedVnd}
                refundedVnd={refundedVnd}
                remainingDueVnd={remainingDueVnd}
                tipVnd={tipVnd}
                footnote="Các khoản phụ phí sau kiểm tra chỉ được tính khi bạn đã xác nhận đồng ý và bé hoàn tất dịch vụ."
              />

              {surchargePets.length > 0 && (
                <div className="pwc-grooming-detail__block">
                  <h3>Chi tiết phụ phí phát sinh</h3>
                  <ul className="pwc-grooming-detail__list">
                    {surchargePets.map(pet => (
                      <li key={pet.petId || pet.name}>
                        <div>
                          <strong>{pet.name}</strong>: {pet.surchargeLabel || 'Phụ phí sau kiểm tra'} (+{formatMoneyVnd(pet.surchargeVnd)})
                          {pet.surchargeConsent === true ? ' — Bạn đã đồng ý' : pet.surchargeConsent === false ? ' — Đã từ chối phụ phí' : ''}
                        </div>
                        {Number.isSafeInteger(pet.surchargeBeforeVnd) && Number.isSafeInteger(pet.surchargeAfterVnd) && (
                          <small>
                            Giá bé: {formatMoneyVnd(pet.surchargeBeforeVnd)} → {formatMoneyVnd(pet.surchargeAfterVnd)}
                            {pet.surchargeConsentMethod ? ` · ${CONSENT_METHOD_LABELS[pet.surchargeConsentMethod] ?? pet.surchargeConsentMethod}` : ''}
                            {pet.surchargeConsentAt ? ` · ${formatDateTimeVn(pet.surchargeConsentAt)}` : ''}
                          </small>
                        )}
                        {pet.surchargeReason && <small>Lý do: {pet.surchargeReason}</small>}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="pwc-grooming-detail__block">
                <h3>Lịch sử thanh toán</h3>
                {shopPayments.length === 0 ? (
                  <p className="pwc-grooming-detail__muted">
                    {appointment.prepaid?.amountVnd > 0
                      ? `Đã thanh toán trước tại quầy: ${formatMoneyVnd(appointment.prepaid.amountVnd)}.`
                      : 'Chưa phát sinh giao dịch thu tiền tại quầy.'}
                  </p>
                ) : (
                  <ul className="pwc-grooming-detail__list">
                    {shopPayments.map((payment, idx) => (
                      <li key={payment.entryId || payment.paymentId || idx}>
                        <div>
                          <strong>{formatMoneyVnd(payment.amountVnd)}</strong> · {PAYMENT_METHOD_LABELS[payment.method] ?? payment.method}
                        </div>
                        <small>
                          {payment.providerTransactionReference ? `Mã GD: ${payment.providerTransactionReference}` : 'Thu tại cửa hàng'}
                          {payment.paidAt ? ` · ${formatDateTimeVn(payment.paidAt)}` : ''}
                        </small>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {refunds.length > 0 && (
                <div className="pwc-grooming-detail__block">
                  <h3>Hoàn tiền</h3>
                  <ul className="pwc-grooming-detail__list">
                    {refunds.map((refund, idx) => (
                      <li key={refund.id || idx}>
                        <div>
                          <strong>{formatMoneyVnd(refund.amountVnd)}</strong> · {GROOMING_REFUND_STATUS_LABELS[refund.state] ?? refund.state}
                        </div>
                        {refund.recordedAt && <small>Ghi nhận lúc {formatDateTimeVn(refund.recordedAt)}</small>}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}

          {tab === 'progress' && (
            <div role="tabpanel" aria-label="Tiến độ" className="pwc-grooming-detail__panel">
              {appointment.shop?.address && (
                <p className="pwc-grooming-detail__meta">Cơ sở: <strong>{appointment.shop.address}</strong></p>
              )}
              {appointment.pickup?.addressText && (
                <p className="pwc-grooming-detail__meta">Đón và trả tận nhà: {appointment.pickup.addressText}</p>
              )}

              <div className="pwc-grooming-detail__block">
                <h3>Tiến độ từng thú cưng</h3>
                <ul className="pwc-grooming-detail__list">
                  {pets.map(pet => (
                    <li key={pet.petId || pet.name}>
                      <div>
                        <strong>{pet.name}</strong> · {GROOMING_PET_STATUS_LABELS[pet.status] ?? pet.status}
                      </div>
                      <small>
                        {(pet.services ?? []).map(s => s.name).filter(Boolean).join(', ')}
                        {pet.assignedSitterName ? ` · Nhân viên: ${pet.assignedSitterName}` : ''}
                      </small>
                      {pet.checkInCondition && <small>Tình trạng check-in: {pet.checkInCondition}</small>}
                      {pet.careNote && <small>Dặn dò chăm sóc: {pet.careNote}</small>}
                    </li>
                  ))}
                </ul>
              </div>

              {timestamps.length > 0 && (
                <div className="pwc-grooming-detail__block">
                  <h3>Mốc thời gian đã ghi nhận</h3>
                  <ul className="pwc-grooming-detail__list">
                    {timestamps.map(([label, formatted]) => (
                      <li key={label}>
                        <strong>{label}:</strong> {formatted}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}

          {tab === 'documents' && (
            <div role="tabpanel" aria-label="Chứng từ" className="pwc-grooming-detail__panel">
              <div className="pwc-grooming-detail__doc-card">
                <div>
                  <h3>Phiếu xác nhận thanh toán</h3>
                  <p>Xem bảng kê giá chi tiết, các lần thu tiền và in phiếu khổ 80 mm hoặc A4. Không thay thế hóa đơn thuế điện tử.</p>
                </div>
                <button
                  type="button"
                  className="pwc-grooming-detail__primary-btn"
                  onClick={() => setReceiptOpen(true)}
                >
                  Xem &amp; In phiếu thu
                </button>
              </div>

              <div className="pwc-grooming-detail__doc-card">
                <div>
                  <h3>Hóa đơn điện tử</h3>
                  <p>{eInvoiceMessage(appointment.invoiceStatus)}</p>
                </div>
                <span className="pwc-grooming-detail__invoice-badge">
                  {appointment.invoiceStatus === 'ISSUED' ? 'Đã phát hành' : 'Chưa phát hành'}
                </span>
              </div>
            </div>
          )}
        </div>

        <PaymentReceiptModal
          open={receiptOpen}
          onClose={() => setReceiptOpen(false)}
          sourceType="GROOMING"
          sourceId={appointment.id}
          title={`Phiếu xác nhận thanh toán ${appointment.code}`}
        />
      </section>
    </div>
  );
}
