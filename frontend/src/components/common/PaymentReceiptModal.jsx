import { useEffect, useMemo, useState } from 'react';
import { useSession } from '../../contexts/SessionContext.jsx';
import { createBillingDocumentsApi } from '../../services/billing-documents-api.js';
import { PriceBreakdown, formatMoneyVnd } from './PriceBreakdown.jsx';
import { PrintDocument } from './PrintDocument.jsx';
import './payment-receipt.css';

const PAYMENT_STATUS_LABELS = Object.freeze({
  PAID: 'Đã thanh toán đầy đủ',
  PARTIAL: 'Đã thu một phần',
  UNPAID: 'Chưa thanh toán',
  AWAITING_PAYMENT: 'Chờ xác nhận thanh toán',
  NO_CHARGE: 'Không phát sinh thu tiền',
  RECONCILIATION_REQUIRED: 'Cần đối soát giao dịch'
});

const METHOD_LABELS = Object.freeze({
  CASH: 'Tiền mặt',
  COUNTER_CASH: 'Tiền mặt tại quầy',
  VIETQR: 'VietQR',
  COUNTER_VIETQR: 'VietQR tại quầy',
  PAYOS: 'VietQR / PayOS',
  PREPAID: 'Trả trước'
});

const WORKFLOW_LABELS = Object.freeze({
  GROOMING: 'Spa / Grooming tại cửa hàng',
  VISIT_BASED: 'Chăm sóc theo buổi',
  PRODUCT_SALE: 'Bán sản phẩm'
});

const LOCATION_LABELS = Object.freeze({
  FACILITY: 'Tại cửa hàng',
  HOME: 'Tại nhà',
  OUTDOOR: 'Ngoài trời',
  MIXED: 'Nhiều địa điểm'
});

const CHANNEL_LABELS = Object.freeze({
  COUNTER: 'Tại quầy',
  ONLINE: 'Đặt trực tuyến'
});

function formatDateTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return '—';
  return new Intl.DateTimeFormat('vi-VN', {
    dateStyle: 'short',
    timeStyle: 'short'
  }).format(d);
}

function ReceiptSheet({ doc, paperSize }) {
  const isThermal = paperSize === 'thermal-80mm';
  const summary = doc.summary ?? {};
  const lineItems = doc.lineItems ?? {};
  const payments = Array.isArray(doc.payments) ? doc.payments : [];
  const refunds = Array.isArray(doc.refunds) ? doc.refunds : [];
  const invoice = doc.invoice ?? {};

  return (
    <div className={`pwc-receipt-sheet ${isThermal ? 'pwc-receipt-sheet--thermal' : 'pwc-receipt-sheet--a4'}`}>
      <header className="pwc-receipt-sheet__head">
        <strong>PAW WORLD CARE</strong>
        <h1>PHIẾU XÁC NHẬN THANH TOÁN</h1>
        <p className="pwc-receipt-sheet__disclaimer">
          {doc.legalDisclaimer || 'PHIẾU XÁC NHẬN THANH TOÁN — KHÔNG PHẢI HÓA ĐƠN ĐIỆN TỬ / HÓA ĐƠN THUẾ'}
        </p>
      </header>

      <dl className="pwc-receipt-sheet__meta">
        <div>
          <dt>Số phiếu</dt>
          <dd>{doc.receiptNumber}</dd>
        </div>
        <div>
          <dt>Mã chứng từ gốc</dt>
          <dd>{doc.referenceCode}</dd>
        </div>
        <div>
          <dt>Khách hàng</dt>
          <dd>{doc.customer?.name || 'Khách hàng'}</dd>
        </div>
        {Array.isArray(doc.pets) && doc.pets.length > 0 && (
          <div>
            <dt>Thú cưng</dt>
            <dd>{doc.pets.join(', ')}</dd>
          </div>
        )}
        <div>
          <dt>Quy trình / Địa điểm</dt>
          <dd>
            {WORKFLOW_LABELS[doc.executionWorkflow] || doc.executionWorkflow} · {LOCATION_LABELS[doc.serviceLocation] || doc.serviceLocation}
          </dd>
        </div>
        <div>
          <dt>Kênh đặt</dt>
          <dd>{CHANNEL_LABELS[doc.bookingChannel] || doc.bookingChannel}</dd>
        </div>
        {doc.scheduleSummary?.firstStartAt && (
          <div>
            <dt>Lịch hẹn</dt>
            <dd>{formatDateTime(doc.scheduleSummary.firstStartAt)}</dd>
          </div>
        )}
        {Array.isArray(doc.scheduleSummary?.serviceNames) && doc.scheduleSummary.serviceNames.length > 0 && (
          <div>
            <dt>Dịch vụ</dt>
            <dd>{doc.scheduleSummary.serviceNames.join(', ')}</dd>
          </div>
        )}
      </dl>

      {Array.isArray(lineItems.items) && lineItems.items.length > 0 && (
        <div className="pwc-receipt-sheet__products">
          <h3>Chi tiết sản phẩm</h3>
          <ul>
            {lineItems.items.map((item, idx) => (
              <li key={`${item.name}-${idx}`}>
                <span>{item.name} × {item.quantity}</span>
                <strong>{formatMoneyVnd(item.lineTotalVnd)}</strong>
              </li>
            ))}
          </ul>
        </div>
      )}

      <PriceBreakdown
        compact={isThermal}
        breakdown={lineItems}
        collectedVnd={summary.totalCollectedVnd}
        refundedVnd={summary.totalRefundedVnd}
        remainingDueVnd={summary.remainingDueVnd}
        tipVnd={summary.tipVnd}
        totalLabel="Tổng giá trị"
      />

      <section className="pwc-receipt-sheet__payments">
        <h3>Lịch sử giao dịch thu tiền</h3>
        {payments.length === 0 ? (
          <p className="pwc-receipt-sheet__empty">Chưa có giao dịch thanh toán được ghi nhận.</p>
        ) : (
          <ul>
            {payments.map((pay, idx) => (
              <li key={`${pay.paymentId}-${idx}`}>
                <div>
                  <strong>{pay.label || METHOD_LABELS[pay.method] || pay.method}</strong>
                  <span>
                    {METHOD_LABELS[pay.method] || pay.method} · {formatDateTime(pay.paidAt)}
                    {pay.tipVnd > 0 ? ` · Tip: ${formatMoneyVnd(pay.tipVnd)}` : ''}
                    {pay.receivedByName ? ` · Thu bởi: ${pay.receivedByName}` : ''}
                    {pay.transactionReference ? ` · Mã GD: ${pay.transactionReference}` : ''}
                    {pay.allocatedFromBasketTotalVnd
                      ? ` (Phân bổ từ giỏ ${formatMoneyVnd(pay.allocatedFromBasketTotalVnd)})`
                      : ''}
                  </span>
                </div>
                <strong>
                  {formatMoneyVnd(pay.amountVnd)}
                  {pay.tipVnd > 0 ? ` + tip ${formatMoneyVnd(pay.tipVnd)}` : ''}
                </strong>
              </li>
            ))}
          </ul>
        )}
      </section>

      {refunds.length > 0 && (
        <section className="pwc-receipt-sheet__payments">
          <h3>Hoàn tiền liên quan</h3>
          <ul>
            {refunds.map(ref => (
              <li key={ref.id}>
                <div>
                  <strong>{ref.reason || 'Hoàn tiền dịch vụ'}</strong>
                  <span>{({ PENDING: 'Chờ duyệt', APPROVED: 'Đã duyệt', REJECTED: 'Đã từ chối', TRANSFER_PENDING: 'Chờ đối soát', PAID: 'Đã hoàn tiền', REFUNDED: 'Đã hoàn tiền', COMPLETED: 'Đã hoàn tất', CANCELLED: 'Đã hủy' })[ref.state] ?? 'Đang cập nhật'} · {formatDateTime(ref.recordedAt)}</span>
                </div>
                <strong>{formatMoneyVnd(ref.amountVnd)}</strong>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="pwc-receipt-sheet__invoice">
        <strong>Tình trạng hóa đơn điện tử</strong>
        <p>
          {invoice.status === 'PENDING_PROVIDER_CONFIG'
            ? 'Trạng thái: Chờ cấu hình đơn vị phát hành hóa đơn điện tử & hồ sơ thuế.'
            : 'Trạng thái: Chưa đến thời điểm lập hóa đơn theo quy định.'}
        </p>
        {invoice.message && <p className="pwc-receipt-sheet__invoice-note">{invoice.message}</p>}
      </section>

      <footer className="pwc-receipt-sheet__foot">
        <p>Trạng thái thanh toán: {PAYMENT_STATUS_LABELS[summary.paymentStatus] || 'Đang cập nhật'}</p>
        <p>In lại phiếu thu chỉ phục vụ đối soát, không tạo giao dịch thanh toán mới.</p>
      </footer>
    </div>
  );
}

function PaymentReceiptModalInner({
  onClose,
  sourceType,
  sourceId,
  api: customApi = null,
  title = 'Phiếu xác nhận thanh toán & tình trạng hóa đơn'
}) {
  const session = useSession({ optional: true });
  const getCsrfToken = session?.getCsrfToken;
  const api = useMemo(
    () => customApi ?? createBillingDocumentsApi({ getCsrfToken }),
    [customApi, getCsrfToken]
  );

  const [paperSize, setPaperSize] = useState('thermal-80mm');
  const [doc, setDoc] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [printNote, setPrintNote] = useState(null);

  useEffect(() => {
    if (!sourceType || !sourceId) return undefined;
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    setPrintNote(null);
    api.read(sourceType, sourceId, controller.signal)
      .then(data => {
        setDoc(data);
        setLoading(false);
      })
      .catch(err => {
        if (err?.code === 'ABORTED') return;
        setError(err?.code === 'FORBIDDEN'
          ? 'Vai trò hiện tại không có quyền xem chứng từ này.'
          : err?.code === 'RESOURCE_NOT_FOUND'
            ? 'Không tìm thấy chứng từ hoặc chứng từ không thuộc tài khoản của bạn.'
            : 'Không tải được dữ liệu chứng từ.');
        setLoading(false);
      });
    return () => controller.abort();
  }, [sourceType, sourceId, api]);

  useEffect(() => {
    const onKeyDown = e => {
      if (e.key === 'Escape') onClose?.();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  async function handlePrint() {
    if (!doc) return;
    setPrintNote(null);
    const auditPaper = paperSize === 'thermal-80mm' ? 'THERMAL_80MM' : 'A4';
    try {
      await api.recordPrintAudit(doc.sourceType, doc.sourceId, auditPaper);
    } catch {
      setPrintNote('Không ghi được nhật ký in lên máy chủ nhưng vẫn mở hộp thoại in.');
    }
    window.print();
  }

  return (
    <div
      className="pwc-receipt-modal__backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div className="pwc-receipt-modal">
        <div className="pwc-receipt-modal__header">
          <div>
            <h2>{title}</h2>
            <p className="pwc-receipt-modal__sub">
              Kiểm tra chi tiết giá, các lần thu tiền và định dạng khổ in trước khi xuất bản cứng hoặc lưu PDF.
            </p>
          </div>
          <button
            type="button"
            className="pwc-receipt-modal__close"
            onClick={onClose}
            aria-label="Đóng chứng từ"
          >
            Đóng
          </button>
        </div>

        <div className="pwc-receipt-modal__controls" role="tablist" aria-label="Khổ in chứng từ">
          <button
            type="button"
            role="tab"
            aria-selected={paperSize === 'thermal-80mm'}
            className={`pwc-receipt-modal__tab ${paperSize === 'thermal-80mm' ? 'is-active' : ''}`}
            onClick={() => setPaperSize('thermal-80mm')}
          >
            Khổ nhiệt 80 mm
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={paperSize === 'a4'}
            className={`pwc-receipt-modal__tab ${paperSize === 'a4' ? 'is-active' : ''}`}
            onClick={() => setPaperSize('a4')}
          >
            Khổ A4 / Lưu PDF
          </button>
        </div>

        <div className="pwc-receipt-modal__body">
          {loading && <p className="pwc-receipt-modal__state">Đang tải dữ liệu chứng từ xác thực từ máy chủ...</p>}
          {error && <p className="pwc-receipt-modal__state pwc-receipt-modal__state--error" role="alert">{error}</p>}
          {!loading && !error && doc && (
            <>
              <div className={`pwc-receipt-modal__preview pwc-receipt-modal__preview--${paperSize}`}>
                <ReceiptSheet doc={doc} paperSize={paperSize} />
              </div>
              <PrintDocument paperSize={paperSize}>
                <ReceiptSheet doc={doc} paperSize={paperSize} />
              </PrintDocument>
            </>
          )}
        </div>

        {printNote && <p className="pwc-receipt-modal__note">{printNote}</p>}

        <div className="pwc-receipt-modal__footer">
          <button type="button" className="pwc-receipt-modal__btn-secondary" onClick={onClose}>
            Đóng
          </button>
          <button
            type="button"
            className="pwc-receipt-modal__btn-primary"
            disabled={!doc || loading}
            onClick={handlePrint}
          >
            In phiếu / Lưu PDF ({paperSize === 'thermal-80mm' ? '80 mm' : 'A4'})
          </button>
        </div>
      </div>
    </div>
  );
}

export function PaymentReceiptModal({ open, ...props }) {
  if (!open) return null;
  return <PaymentReceiptModalInner {...props} />;
}
