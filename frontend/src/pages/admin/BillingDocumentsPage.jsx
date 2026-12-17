import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSession } from '../../contexts/SessionContext.jsx';
import { createBillingDocumentsApi } from '../../services/billing-documents-api.js';
import { hasRole } from '../../utils/role-access.js';
import { formatMoneyVnd } from '../../components/common/PriceBreakdown.jsx';
import { PaymentReceiptModal } from '../../components/common/PaymentReceiptModal.jsx';
import { Pagination } from '../../components/ui/Pagination.jsx';
import './billing-documents.css';

const SOURCE_LABELS = Object.freeze({
  BOOKING: 'Dịch vụ theo buổi',
  GROOMING: 'Chăm sóc tại cửa hàng',
  PRODUCT_ORDER: 'Đơn hàng sản phẩm'
});

const LOCATION_LABELS = Object.freeze({
  FACILITY: 'Tại cửa hàng',
  HOME: 'Tại nhà',
  OUTDOOR: 'Ngoài trời',
  MIXED: 'Nhiều địa điểm'
});

const PAYMENT_LABELS = Object.freeze({
  PAID: 'Đã thanh toán đủ',
  PARTIAL: 'Đã thu một phần',
  UNPAID: 'Chưa thanh toán',
  AWAITING_PAYMENT: 'Chờ xác nhận thu',
  NO_CHARGE: 'Không phát sinh thu',
  RECONCILIATION_REQUIRED: 'Cần đối soát'
});

const PAGE_SIZE = 20;

function formatOccurredAt(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return '—';
  return new Intl.DateTimeFormat('vi-VN', {
    dateStyle: 'short',
    timeStyle: 'short'
  }).format(d);
}

function formatOccurredAtParts(iso) {
  if (!iso) return { time: '—', date: '' };
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return { time: '—', date: '' };
  return {
    time: new Intl.DateTimeFormat('vi-VN', { hour: '2-digit', minute: '2-digit', hour12: false }).format(d),
    date: new Intl.DateTimeFormat('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' }).format(d)
  };
}

export function BillingDocumentsPage({ api: customApi = null }) {
  const { user, getCsrfToken } = useSession();
  const api = useMemo(
    () => customApi ?? createBillingDocumentsApi({ getCsrfToken }),
    [customApi, getCsrfToken]
  );

  const isAdmin = hasRole(user, 'ADMIN');
  const isStaff = hasRole(user, 'STAFF');
  const isSaleStaff = hasRole(user, 'SALE_STAFF');
  const saleCounterOnly = !isAdmin && !isStaff && isSaleStaff;
  const allowProductOrder = isAdmin || isSaleStaff;

  const [sourceType, setSourceType] = useState('ALL');
  const [channel, setChannel] = useState(saleCounterOnly ? 'COUNTER' : 'ALL');
  const [paymentState, setPaymentState] = useState('ALL');
  const [invoiceState, setInvoiceState] = useState('ALL');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [activeDoc, setActiveDoc] = useState(null);

  const loadDocuments = useCallback(async (signal) => {
    setLoading(true);
    setError(null);
    try {
      const result = await api.list({
        sourceType,
        channel: saleCounterOnly ? 'COUNTER' : channel,
        paymentState,
        invoiceState,
        from: fromDate || undefined,
        to: toDate || undefined,
        search: search.trim() || undefined,
        page,
        limit: PAGE_SIZE
      }, signal);
      setData(result);
      const totalPages = result?.pagination?.totalPages;
      if (Number.isSafeInteger(totalPages) && totalPages >= 1 && page > totalPages) {
        setPage(totalPages);
      }
    } catch (err) {
      if (err?.code === 'ABORTED') return;
      setError('Không tải được danh sách chứng từ thanh toán.');
    } finally {
      setLoading(false);
    }
  }, [api, sourceType, channel, saleCounterOnly, paymentState, invoiceState, fromDate, toDate, search, page]);

  useEffect(() => {
    const controller = new AbortController();
    loadDocuments(controller.signal);
    return () => controller.abort();
  }, [loadDocuments]);

  const summary = data?.summary ?? {};
  const items = Array.isArray(data?.items) ? data.items : [];
  const totalMatched = summary.matchedCount ?? data?.pagination?.total ?? items.length;
  const pagination = {
    page: data?.pagination?.page ?? page,
    limit: data?.pagination?.limit ?? PAGE_SIZE,
    total: data?.pagination?.total ?? totalMatched,
    totalPages: data?.pagination?.totalPages ?? Math.max(1, Math.ceil(totalMatched / PAGE_SIZE))
  };

  return (
    <div className="billing-docs-page">
      <header className="billing-docs-page__header">
        <div>
          <p className="billing-docs-page__eyebrow">Tài chính / Hóa đơn &amp; chứng từ</p>
          <h1>Hóa đơn &amp; chứng từ</h1>
          <p className="billing-docs-page__subtitle">
            Tra cứu tập trung phiếu xác nhận thanh toán, đối soát giao dịch tiền mặt / VietQR và theo dõi nghĩa vụ phát hành hóa đơn điện tử cho cả dịch vụ và bán lẻ.
          </p>
        </div>
        <button
          type="button"
          className="billing-docs-page__refresh"
          onClick={() => loadDocuments()}
          disabled={loading}
        >
          Làm mới dữ liệu
        </button>
      </header>

      <section className="billing-docs-page__compliance-banner" aria-label="Trạng thái cấu hình hóa đơn điện tử">
        <div>
          <strong>Chứng từ thu tiền tách biệt với hóa đơn điện tử (Nghị định 254/2026/NĐ-CP &amp; Thông tư 91/2026/TT-BTC)</strong>
          <p>
            Hệ thống hiện chưa cấu hình hồ sơ thuế pháp nhân và nhà cung cấp hóa đơn điện tử phát hành thật. Các phiếu in ra là{' '}
            <em>Phiếu xác nhận thanh toán</em> phục vụ kiểm tra và đối soát tại quầy, không thay thế hóa đơn thuế.
          </p>
        </div>
        {saleCounterOnly && (
          <span className="billing-docs-page__scope-pill">Phạm vi Thu ngân quầy: chỉ hiển thị chứng từ tại quầy</span>
        )}
      </section>

      <section className="billing-docs-page__kpis" aria-label="Tổng hợp tài chính trong bộ lọc">
        <article className="billing-docs-kpi">
          <span>Tổng đã thu</span>
          <strong>{formatMoneyVnd(summary.totalCollectedVnd ?? 0)}</strong>
        </article>
        <article className="billing-docs-kpi">
          <span>Đã ghi nhận hoàn</span>
          <strong>{formatMoneyVnd(summary.totalRefundedVnd ?? 0)}</strong>
        </article>
        <article className="billing-docs-kpi">
          <span>Thực thu thuần</span>
          <strong>{formatMoneyVnd(summary.netCollectedVnd ?? 0)}</strong>
        </article>
        <article className="billing-docs-kpi billing-docs-kpi--warn">
          <span>Cần đối soát</span>
          <strong>{summary.reconciliationCount ?? 0}</strong>
        </article>
        <article className="billing-docs-kpi">
          <span>Chờ cấu hình hóa đơn ĐT</span>
          <strong>{summary.pendingInvoiceCount ?? 0}</strong>
        </article>
      </section>

      <section className="billing-docs-page__filters" aria-label="Bộ lọc chứng từ">
        <div className="billing-docs-filter billing-docs-filter--search">
          <label htmlFor="billing-search">Tìm mã phiếu, mã lịch, khách hàng</label>
          <input
            id="billing-search"
            type="search"
            value={search}
            placeholder="Ví dụ: PT-, GR-, BK-, tên khách..."
            onChange={e => { setSearch(e.target.value); setPage(1); }}
          />
        </div>

        <div className="billing-docs-filter">
          <label htmlFor="billing-source-type">Nguồn nghiệp vụ</label>
          <select
            id="billing-source-type"
            value={sourceType}
            onChange={e => { setSourceType(e.target.value); setPage(1); }}
          >
            <option value="ALL">Tất cả nguồn</option>
            <option value="BOOKING">Dịch vụ theo buổi</option>
            <option value="GROOMING">Chăm sóc tại cửa hàng</option>
            {allowProductOrder && <option value="PRODUCT_ORDER">Đơn hàng sản phẩm</option>}
          </select>
        </div>

        <div className="billing-docs-filter">
          <label htmlFor="billing-channel">Kênh đặt / bán</label>
          <select
            id="billing-channel"
            value={saleCounterOnly ? 'COUNTER' : channel}
            disabled={saleCounterOnly}
            onChange={e => { setChannel(e.target.value); setPage(1); }}
          >
            {!saleCounterOnly && <option value="ALL">Tất cả kênh</option>}
            <option value="COUNTER">Tại quầy</option>
            {!saleCounterOnly && <option value="ONLINE">Đặt trực tuyến</option>}
          </select>
        </div>

        <div className="billing-docs-filter">
          <label htmlFor="billing-payment-state">Trạng thái thu tiền</label>
          <select
            id="billing-payment-state"
            value={paymentState}
            onChange={e => { setPaymentState(e.target.value); setPage(1); }}
          >
            <option value="ALL">Tất cả</option>
            <option value="PAID">Đã thanh toán đủ</option>
            <option value="PARTIAL">Đã thu một phần</option>
            <option value="AWAITING_PAYMENT">Chờ xác nhận thu</option>
            <option value="UNPAID">Chưa thanh toán</option>
            <option value="RECONCILIATION_REQUIRED">Cần đối soát</option>
          </select>
        </div>

        <div className="billing-docs-filter">
          <label htmlFor="billing-invoice-state">Tình trạng hóa đơn ĐT</label>
          <select
            id="billing-invoice-state"
            value={invoiceState}
            onChange={e => { setInvoiceState(e.target.value); setPage(1); }}
          >
            <option value="ALL">Tất cả</option>
            <option value="PENDING_PROVIDER_CONFIG">Chờ cấu hình hóa đơn ĐT</option>
            <option value="NOT_DUE">Chưa đến thời điểm lập</option>
          </select>
        </div>

        <div className="billing-docs-filter">
          <label htmlFor="billing-from-date">Từ ngày</label>
          <input
            id="billing-from-date"
            type="date"
            value={fromDate}
            onChange={e => { setFromDate(e.target.value); setPage(1); }}
          />
        </div>

        <div className="billing-docs-filter">
          <label htmlFor="billing-to-date">Đến ngày</label>
          <input
            id="billing-to-date"
            type="date"
            value={toDate}
            onChange={e => { setToDate(e.target.value); setPage(1); }}
          />
        </div>
      </section>

      {error && (
        <div className="billing-docs-page__error" role="alert">
          <p>{error}</p>
        </div>
      )}

      {summary.truncated && (
        <p className="billing-docs-page__scope-warning" role="status">
          Phạm vi quét lịch sử đã chạm ngưỡng tối đa cho bộ lọc hiện tại; hãy thu hẹp khoảng ngày hoặc mã phiếu để xem kết quả đầy đủ hơn.
        </p>
      )}

      {loading && !data ? (
        <p className="billing-docs-page__empty">Đang tải danh sách chứng từ...</p>
      ) : items.length === 0 ? (
        <div className="billing-docs-page__empty">
          <p>Không có chứng từ nào khớp với bộ lọc hiện tại.</p>
        </div>
      ) : (
        <>
          {totalMatched > items.length && (
            <p className="billing-docs-page__scope-note">
              Trang {pagination.page}/{pagination.totalPages} — đang hiển thị {items.length} / {totalMatched} chứng từ mới nhất; các ô tổng tiền phía trên phản ánh toàn bộ {totalMatched} chứng từ khớp bộ lọc.
            </p>
          )}
          <div className="billing-docs-table-wrap">
            <table className="billing-docs-table">
              <colgroup>
                <col className="billing-docs-col--receipt" />
                <col className="billing-docs-col--customer" />
                <col className="billing-docs-col--service" />
                <col className="billing-docs-col--channel" />
                <col className="billing-docs-col--time" />
                <col className="billing-docs-col--money" />
                <col className="billing-docs-col--status" />
                <col className="billing-docs-col--action" />
              </colgroup>
              <thead>
                <tr>
                  <th>Số phiếu / Mã gốc</th>
                  <th>Khách hàng</th>
                  <th>Nghiệp vụ &amp; Địa điểm</th>
                  <th>Kênh</th>
                  <th>Thời điểm</th>
                  <th className="billing-docs-table__money">Giá trị / Đã thu</th>
                  <th>Trạng thái</th>
                  <th className="billing-docs-table__actions">Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {items.map(row => {
                  const occurred = formatOccurredAtParts(row.occurredAt);
                  return (
                    <tr key={`${row.sourceType}:${row.sourceId}`}>
                      <td className="billing-docs-table__receipt">
                        <strong>{row.receiptNumber}</strong>
                        <div className="billing-docs-table__sub">{row.referenceCode}</div>
                      </td>
                      <td className="billing-docs-table__customer">{row.customerName || 'Khách hàng'}</td>
                      <td className="billing-docs-table__service">
                        <div className="billing-docs-table__title">{row.title}</div>
                        <div className="billing-docs-table__sub">
                          {SOURCE_LABELS[row.sourceType] || row.sourceType} · {LOCATION_LABELS[row.serviceLocation] || row.serviceLocation}
                        </div>
                      </td>
                      <td className="billing-docs-table__channel">{row.bookingChannel === 'COUNTER' ? 'Tại quầy' : 'Online'}</td>
                      <td className="billing-docs-table__time">
                        <span>{occurred.time}</span>
                        {occurred.date && <span className="billing-docs-table__sub">{occurred.date}</span>}
                      </td>
                      <td className="billing-docs-table__money">
                        <strong>{formatMoneyVnd(row.totalServiceValueVnd)}</strong>
                        <div className="billing-docs-table__sub">
                          Đã thu: {formatMoneyVnd(row.collectedVnd)}
                        </div>
                        {(row.remainingDueVnd > 0 || row.tipVnd > 0) && (
                          <div className="billing-docs-table__sub">
                            {row.remainingDueVnd > 0 ? `Còn: ${formatMoneyVnd(row.remainingDueVnd)}` : ''}
                            {row.remainingDueVnd > 0 && row.tipVnd > 0 ? ' · ' : ''}
                            {row.tipVnd > 0 ? `Tip: ${formatMoneyVnd(row.tipVnd)}` : ''}
                          </div>
                        )}
                      </td>
                      <td className="billing-docs-table__status">
                        <div className="billing-docs-table__status-stack">
                          <span className={`billing-docs-badge billing-docs-badge--${String(row.paymentStatus).toLowerCase()}`}>
                            {PAYMENT_LABELS[row.paymentStatus] || row.paymentStatus}
                          </span>
                          <span className="billing-docs-badge billing-docs-badge--invoice">
                            {row.invoiceStatus === 'PENDING_PROVIDER_CONFIG' ? 'Chờ cấu hình ĐT' : 'Chưa đến hạn lập'}
                          </span>
                        </div>
                      </td>
                      <td className="billing-docs-table__actions">
                        <button
                          type="button"
                          className="billing-docs-action"
                          onClick={() => setActiveDoc({ sourceType: row.sourceType, sourceId: row.sourceId })}
                        >
                          Xem &amp; In phiếu
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="billing-docs-cards">
            {items.map(row => (
              <article key={`card:${row.sourceType}:${row.sourceId}`} className="billing-docs-card">
                <div className="billing-docs-card__top">
                  <div>
                    <strong>{row.receiptNumber}</strong>
                    <span className="billing-docs-table__sub"> ({row.referenceCode})</span>
                  </div>
                  <span className={`billing-docs-badge billing-docs-badge--${String(row.paymentStatus).toLowerCase()}`}>
                    {PAYMENT_LABELS[row.paymentStatus] || row.paymentStatus}
                  </span>
                </div>
                <p className="billing-docs-card__title">{row.title}</p>
                <p className="billing-docs-card__meta">
                  {row.customerName || 'Khách hàng'} · {SOURCE_LABELS[row.sourceType] || row.sourceType} ·{' '}
                  {row.bookingChannel === 'COUNTER' ? 'Tại quầy' : 'Online'} · {formatOccurredAt(row.occurredAt)}
                </p>
                <div className="billing-docs-card__money">
                  <span>Tổng: <strong>{formatMoneyVnd(row.totalServiceValueVnd)}</strong></span>
                  <span>Đã thu: <strong>{formatMoneyVnd(row.collectedVnd)}</strong></span>
                </div>
                <button
                  type="button"
                  className="billing-docs-action billing-docs-action--full"
                  onClick={() => setActiveDoc({ sourceType: row.sourceType, sourceId: row.sourceId })}
                >
                  Xem &amp; In phiếu (80 mm / A4)
                </button>
              </article>
            ))}
          </div>

          <Pagination
            page={pagination.page}
            limit={pagination.limit}
            total={pagination.total}
            itemLabel="chứng từ"
            onPageChange={setPage}
            disabled={loading}
            className="billing-docs-page__pagination"
          />
        </>
      )}

      <PaymentReceiptModal
        open={Boolean(activeDoc)}
        onClose={() => setActiveDoc(null)}
        sourceType={activeDoc?.sourceType}
        sourceId={activeDoc?.sourceId}
        api={api}
      />
    </div>
  );
}
