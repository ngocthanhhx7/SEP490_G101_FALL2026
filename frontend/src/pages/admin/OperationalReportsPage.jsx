import { useCallback, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { useSession } from '../../contexts/SessionContext.jsx';
import { useApiResource } from '../../hooks/useApiResource.js';
import { Button, CursorPagination, Input, Notice } from '../../components/ui/index.js';
import { operationalReportApi } from '../../services/operational-report-api.js';
import { reportPeriod } from './operational-report-period.js';
import './operational-reports.css';

const presets = [['today', 'Hôm nay'], ['week', '7 ngày qua'], ['month', 'Tháng này'], ['previousMonth', 'Tháng trước']];
const tabs = [['bookings', 'Lịch đặt'], ['visits', 'Buổi'], ['payments', 'Thanh toán'], ['refunds', 'Hoàn tiền']];
const stateLabels = {
  SCHEDULED: 'Chưa phân công', ASSIGNED: 'Đã phân công', IN_PROGRESS: 'Đang chăm sóc',
  COMPLETED: 'Hoàn thành', STAFF_CLOSED: 'Đã đóng', CANCELLED: 'Đã hủy', PAYMENT_EXPIRED: 'Hết hạn thanh toán',
  AWAITING_PAYMENT: 'Chờ thanh toán', DISPATCH_PENDING: 'Chờ phân công', CONFIRMED: 'Đã xác nhận',
  CLOSED: 'Đã đóng', PAID: 'Đã trả', FAILED: 'Thất bại', RECONCILIATION_REQUIRED: 'Cần đối soát',
  RECORDED: 'Đã ghi nhận', APPROVED: 'Đã duyệt', TRANSFER_PENDING: 'Chờ xác nhận chuyển tiền'
};
const amount = value => Number.isSafeInteger(value) ? value.toLocaleString('vi-VN') + ' đ' : 'Chưa có dữ liệu';
const count = value => value.toLocaleString('vi-VN');
const time = value => new Intl.DateTimeFormat('vi-VN', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date(value));
const methodLabel = row => ({ PAYOS: row.counter ? 'VietQR tại quầy' : 'payOS (VietQR)', COUNTER_CASH: 'Tiền mặt tại quầy',
  COUNTER_VIETQR: 'VietQR tại quầy', CASH: 'Tiền mặt tại quầy', VIETQR: 'VietQR tại quầy' })[row.method] ?? 'Chưa có dữ liệu';
const refLabel = row => row.reference ?? 'Chưa có mã tham chiếu';
const refundState = row => row.state === 'PAID' ? 'Đã chuyển trả' : stateLabels[row.state] ?? 'Chưa xác định';
const visitState = row => row.state === 'STAFF_CLOSED'
  ? (row.closureOutcome === 'SERVICE_PERFORMED' ? 'Hoàn thành (đã xác minh)' : row.closureOutcome === 'NO_SERVICE' ? 'Đã đóng – không thực hiện' : 'Đã đóng – chờ xác minh')
  : stateLabels[row.state] ?? 'Chưa xác định';
const sourceLabels = { BOOKING_CANCELLATION: 'Hủy buổi chăm sóc', GROOMING_CANCELLATION: 'Hủy lịch tại cửa hàng',
  PAYOS_LATE_PAYMENT: 'Thanh toán đến muộn', COMPLAINT: 'Khiếu nại', INCIDENT: 'Sự cố' };
const missing = 'Chưa có dữ liệu';

function Summary({ totals }) {
  const v = totals.visits, a = totals.appointments;
  const cards = [
    ['Lịch đặt mới', count(totals.newBookings), 'Lịch được tạo trong kỳ'],
    ['Buổi chăm sóc', count(v.total), count(v.done) + ' xong · ' + count(v.cancelled) + ' hủy · ' + count(v.notStarted) + ' chưa bắt đầu' + (v.inProgress || v.other ? ' · ' + count(v.inProgress) + ' đang chăm sóc · ' + count(v.other) + ' khác' : '')],
    ['Lịch tại cửa hàng', count(a.total), count(a.done) + ' xong · ' + count(a.cancelled) + ' hủy · ' + count(a.noShow) + ' không đến' + (a.other ? ' · ' + count(a.other) + ' khác' : '')],
    ['Đã thu', amount(totals.receivedVnd), 'Bao gồm ' + amount(totals.tipVnd) + ' tiền tip'],
    ['Hoàn tiền ghi nhận', amount(totals.refundsVnd), 'Không đồng nghĩa đã chuyển trả']
  ];
  return <dl className="operational-report__totals">{cards.map(([title, value, note]) =>
    <div key={title}><dt>{title}</dt><dd>{value}</dd><small>{note}</small></div>)}</dl>;
}
function Status({ row, tab }) {
  const label = tab === 'refunds' ? refundState(row) : tab === 'visits' ? visitState(row) : stateLabels[row.state] ?? 'Chưa xác định';
  return <><span className="operational-report__status" data-state={row.state}>{label}</span>
    {row.reconciliation && row.state === 'PAID' && <small>Đã thu, cần đối soát</small>}</>;
}
const columns = {
  bookings: [['Ngày tạo', row => time(row.at)], ['Mã lịch đặt', refLabel], ['Khách hàng', row => row.customerName ?? missing],
    ['Dịch vụ', row => row.serviceName ?? missing], ['Giá trị lịch đặt', row => amount(row.amountVnd)]],
  visits: [['Thời gian', row => <>{time(row.at)}{row.endAt && <small>Đến {time(row.endAt)}</small>}</>], ['Lịch đặt', refLabel],
    ['Khách hàng', row => row.customerName ?? missing], ['Dịch vụ', row => row.serviceName ?? missing], ['Người chăm sóc', row => row.sitterName ?? 'Chưa có thông tin']],
  payments: [['Thời điểm', row => time(row.at)], ['Lịch đặt / giỏ dịch vụ', refLabel], ['Khách hàng', row => row.customerName ?? missing],
    ['Số tiền (gồm tip)', row => amount(row.amountVnd)], ['Tip', row => amount(row.tipVnd)], ['Cách trả', methodLabel]],
  refunds: [['Thời điểm ghi nhận', row => time(row.at)], ['Lịch đặt / lịch cửa hàng / giỏ', refLabel], ['Khách hàng', row => row.customerName ?? missing],
    ['Số tiền hoàn', row => amount(row.amountVnd)], ['Lý do', row => row.reason ?? sourceLabels[row.sourceType] ?? 'Chưa có thông tin']]
};
function ReportTable({ data }) {
  const fields = columns[data.tab];
  return <div className="operational-report__table-wrap"><table className="operational-report__table">
    <thead><tr>{fields.map(([label]) => <th key={label} scope="col">{label}</th>)}<th scope="col">Trạng thái</th></tr></thead>
    <tbody>{data.items.map(row => <tr key={row.id}>{fields.map(([label, render]) => <td key={label}>{render(row)}</td>)}
      <td><Status row={row} tab={data.tab}/></td></tr>)}</tbody>
  </table></div>;
}
function ReportContent({ api }) {
  const [draft, setDraft] = useState(() => reportPeriod());
  const [period, setPeriod] = useState(draft);
  const [preset, setPreset] = useState('week');
  const [tab, setTab] = useState('payments');
  const [history, setHistory] = useState([]);
  const [cursor, setCursor] = useState(null);
  const load = useCallback(({ signal }) => api.read({ ...period, tab, cursor, limit: 20, signal }), [api, period, tab, cursor]);
  const resource = useApiResource(load);
  const data = resource.status === 'success' && resource.data?.from === period.from && resource.data?.to === period.to
    && resource.data?.tab === tab ? resource.data : null;
  const resetPage = () => { setHistory([]); setCursor(null); };
  const apply = (range, nextPreset) => { setDraft(range); setPeriod(range); setPreset(nextPreset); resetPage(); };
  const refresh = () => { resetPage(); resource.retry(); };
  const noData = data && Object.values(data.counts).every(n => n === 0) && data.totals.appointments.total === 0;
  return <div className="workspace-page operational-report">
    <header className="workspace-page-heading"><div><h1>Báo cáo</h1><p>Lịch đặt, buổi chăm sóc, thanh toán và hoàn tiền dịch vụ trong một khoảng thời gian.</p></div>
      <Button variant="secondary" onClick={refresh}><RefreshCw size={17}/> Tải lại</Button></header>
    <section className="operational-report__filters" aria-label="Khoảng thời gian báo cáo">
      <form onSubmit={event => { event.preventDefault(); apply({ ...draft }, null); }}>
        <Input type="date" label="Từ ngày" required value={draft.from} max={draft.to || undefined} onChange={event => setDraft({ ...draft, from: event.target.value })}/>
        <Input type="date" label="Đến ngày" required value={draft.to} min={draft.from || undefined} onChange={event => setDraft({ ...draft, to: event.target.value })}/>
        <Button type="submit">Áp dụng</Button>
      </form>
      <div className="operational-report__presets" role="group" aria-label="Chọn nhanh khoảng thời gian">
        {presets.map(([key, title]) => <button type="button" key={key} aria-pressed={preset === key} onClick={() => apply(reportPeriod(key), key)}>{title}</button>)}
      </div>
    </section>
    {resource.status === 'loading' && <Notice state="loading" title="Đang tải báo cáo"/>}
    {resource.status === 'forbidden' && <Notice state="forbidden" title="Bạn không có quyền xem báo cáo"/>}
    {resource.status === 'pending' && <Notice state="pending" title="Nguồn báo cáo chưa sẵn sàng"/>}
    {resource.status === 'error' && <Notice state="error" title={resource.code === 'VALIDATION_FAILED' ? 'Khoảng thời gian hoặc trang không hợp lệ' : 'Chưa tải được báo cáo'}
      action={<Button variant="secondary" onClick={refresh}>Thử lại</Button>}>
      {resource.code === 'VALIDATION_FAILED' ? 'Chọn lại khoảng thời gian tối đa 366 ngày hoặc tải lại từ trang đầu.' : 'Không thể xác minh đầy đủ nguồn dữ liệu. Không hiển thị số liệu thay thế.'}
    </Notice>}
    {data && data.hasSimulatedDemo && <Notice state="info" title="Bao gồm dữ liệu mô phỏng trình diễn đồ án">Số liệu và chứng từ của tài khoản mẫu chỉ phục vụ trình diễn hệ thống trên môi trường đồ án, không phát sinh giao dịch tài chính thật qua PayOS hay ngân hàng.</Notice>}
    {data && <Summary totals={data.totals}/>}
    <section className="operational-report__detail" aria-label="Danh sách báo cáo">
      <div className="operational-report__tabs" role="group" aria-label="Loại báo cáo">
        {tabs.map(([key, label]) => <button key={key} type="button" aria-pressed={tab === key} onClick={() => { setTab(key); resetPage(); }}>
          {label}{data ? ' (' + count(data.counts[key]) + ')' : ''}</button>)}
      </div>
      {data && data.totals.reconciliationCount > 0 && <p className="operational-report__warning" role="status">
        Có {count(data.totals.reconciliationCount)} giao dịch cần đối chiếu nguồn thanh toán; chỉ khoản tiền đã xác minh được tính vào Đã thu.</p>}
      {data && (noData ? <p className="operational-report__empty" role="status">Không có dữ liệu trong khoảng thời gian này.</p>
        : data.items.length === 0 ? <p className="operational-report__empty" role="status">Không có dòng dữ liệu trong mục này.</p> : <ReportTable data={data}/>)}
      {data && (history.length > 0 || data.nextCursor) && <CursorPagination label="báo cáo" page={history.length + 1}
        summary={data.items.length + ' dòng trên ' + count(data.counts[tab]) + ' kết quả trong kỳ'}
        hasNext={Boolean(data.nextCursor)} onNext={() => { setHistory([...history, cursor]); setCursor(data.nextCursor); }}
        onPrevious={() => { setCursor(history.at(-1) ?? null); setHistory(history.slice(0, -1)); }} onFirst={resetPage}/>}
    </section>
    <p className="operational-report__note">Báo cáo dịch vụ dạng bảng. Giao dịch thất bại được liệt kê để đối soát với payOS. Đơn hàng sản phẩm không thuộc báo cáo này.</p>
    {data && <p className="operational-report__note">Dữ liệu cập nhật lúc {time(data.asOf)}.</p>}
  </div>;
}
export function OperationalReportsPage({ api = operationalReportApi }) {
  const session = useSession();
  if (['loading', 'pending'].includes(session.status)) return <Notice state={session.status} title="Đang kiểm tra phiên"/>;
  if (session.status !== 'authenticated' || !session.user?.roles?.includes('ADMIN'))
    return <Notice state="forbidden" title="Bạn không có quyền xem báo cáo"/>;
  return <ReportContent key={session.user.id} api={api}/>;
}
