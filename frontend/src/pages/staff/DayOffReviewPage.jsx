import { employmentLabel } from '../../utils/dispatch-format.js';
import { GROOMING_PET_STATUS_LABELS } from '../../constants/grooming-messages.js';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { formatDayOffDate } from '../../utils/day-off-date.js';
import './day-off-review.css';

const TABS = [['PENDING', 'Chờ duyệt'], ['APPROVED', 'Đã duyệt'], ['REJECTED', 'Từ chối'], ['WITHDRAWN', 'Đã rút']];
const localDateTime = value => value ? new Date(value).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' }) : '—';
const handoverLabels = { AWAITING_REPLACEMENT: 'Đang tìm người thay thế', AWAITING_HANDOVER: 'Chờ xác nhận bàn giao',
  CONFIRMED: 'Đã xác nhận bàn giao', CANCELLED: 'Ca đã hủy', ORIGINAL_SITTER: 'Vẫn là người chăm sóc ban đầu',
  UNKNOWN: 'Chưa xác minh được bàn giao' };
const stateLabels = { SCHEDULED: 'Chờ phân công', ASSIGNED: 'Đã phân công', IN_PROGRESS: 'Đang chăm sóc',
  COMPLETED: 'Đã hoàn thành', FINISHED: 'Đã hoàn thành', CANCELLED: 'Đã hủy', PAYMENT_EXPIRED: 'Hết hạn thanh toán' };

export function DayOffReviewPage({ api }) {
  const [tab, setTab] = useState('PENDING');
  const [revision, setRevision] = useState(0);
  const [list, setList] = useState({ status: 'loading', items: [], counts: {} });
  const [detail, setDetail] = useState(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [uncertain, setUncertain] = useState(false);
  const command = useRef(null);
  const detailGeneration = useRef(0);
  const selectedRequestId = useRef(null);
  const reload = useCallback(() => setRevision(n => n + 1), []);
  const closeDetail = useCallback(() => {
    detailGeneration.current++;
    selectedRequestId.current = null;
    setDetail(null);
    setError('');
    command.current = null;
    setUncertain(false);
  }, []);

  useEffect(() => () => { detailGeneration.current++; selectedRequestId.current = null; }, []);

  useEffect(() => {
    let alive = true;
    setList(current => ({ ...current, status: 'loading' }));
    api.listStaff(tab).then(result => {
      if (alive) setList({ status: 'success', items: result.items ?? [], counts: result.counts ?? {},
        limited: result.limited });
    }).catch(() => { if (alive) setList({ status: 'error', items: [], counts: {} }); });
    return () => { alive = false; };
  }, [api, tab, revision]);

  async function openDetail(id) {
    if (busy || uncertain) return;
    const generation = ++detailGeneration.current;
    selectedRequestId.current = id;
    setError('');
    setNote('');
    command.current = null;
    setDetail({ status: 'loading', id });
    try {
      const data = await api.staffDetail(id);
      if (generation !== detailGeneration.current || selectedRequestId.current !== id) return;
      setDetail(data?.id === id ? { status: 'success', id, data } : { status: 'error', id });
    } catch {
      if (generation === detailGeneration.current && selectedRequestId.current === id)
        setDetail({ status: 'error', id });
    }
  }

  async function decide(action) {
    if (busy || detail?.status !== 'success' || selectedRequestId.current !== detail.id ||
      detail.data.id !== detail.id) return;
    if (action === 'reject' && !note.trim()) { setError('Cần nhập ghi chú khi từ chối.'); return; }
    const requestId = detail.id, generation = detailGeneration.current;
    const versions = { expectedVersion: detail.data.version, expectedAvailabilityVersion: detail.data.availabilityVersion,
      ...(action === 'approve' ? { expectedImpactVersion: detail.data.impactVersion } : {}) };
    if (!command.current) {
      try {
        command.current = { action, note: note.trim(), key: globalThis.crypto.randomUUID(), versions };
      } catch {
        setError('Không thể tạo mã an toàn cho quyết định. Vui lòng tải lại trang.');
        return;
      }
    }
    const operation = command.current;
    if (operation.action !== action) return;
    setBusy(true); setError('');
    try {
      const result = await api.decide(requestId, operation.action, operation.note, operation.key, operation.versions);
      if (result?.pending || result?.state !== (action === 'approve' ? 'APPROVED' : 'REJECTED')) {
        setUncertain(true);
        setError('Chưa xác nhận được kết quả. Kiểm tra lại cùng thao tác để tránh duyệt trùng.');
        return;
      }
      if (generation === detailGeneration.current && selectedRequestId.current === requestId) {
        closeDetail();
        setNote('');
      }
      reload();
    } catch (failure) {
      if (generation === detailGeneration.current && selectedRequestId.current === requestId) {
        if (!failure?.status || failure.status >= 500 || ['NETWORK_ERROR', 'TIMEOUT'].includes(failure.code)) {
          setUncertain(true);
          setError('Chưa xác nhận được kết quả. Kiểm tra lại cùng thao tác để tránh duyệt trùng.');
          return;
        }
        command.current = null;
        setUncertain(false);
        setError(failure?.code === 'WITHDRAWAL_REQUIRED'
        ? 'MSG69: Có buổi chăm sóc hoặc lịch chăm sóc tại cửa hàng dưới 12 giờ / đã check-in. Staff phải xử lý lịch đó trước khi duyệt.'
        : failure?.status === 409 ? 'Dữ liệu đơn hoặc lịch đã thay đổi. Tải lại và kiểm tra trước khi quyết định.'
          : 'Không thể lưu quyết định. Vui lòng thử lại.');
      }
    } finally { setBusy(false); }
  }

  return <main className="workspace-page day-off-review">
    <header className="workspace-page-heading">
      <div>
        <h1>Duyệt đơn nghỉ phép</h1>
        <p>Xem xét đơn nghỉ phép và xử lý các lịch chăm sóc bị ảnh hưởng.</p>
      </div>
    </header>
    <nav className="pwc-status-filters day-off-review__tabs" aria-label="Trạng thái đơn nghỉ">
      {TABS.map(([value, label]) => <button key={value} type="button"
        className={`pwc-status-filter${tab === value ? ' is-active' : ''}`}
        aria-current={tab === value ? 'page' : undefined}
        disabled={busy || uncertain} onClick={() => { closeDetail(); setTab(value); }}>{label} ({list.counts?.[value] ?? 0})</button>)}
    </nav>
    {list.status === 'loading' && <p role="status">Đang tải danh sách đơn nghỉ…</p>}
    {list.status === 'error' && <p role="alert">Không tải được danh sách đơn. <button onClick={reload}>Thử lại</button></p>}
    {list.status === 'success' && <section className="day-off-review__table">
      {list.items.length === 0 ? <p>Chưa có đơn nghỉ ở trạng thái này.</p> : <table>
        <thead><tr><th>Pet Sitter</th><th>Hợp đồng</th><th>Ngày nghỉ</th><th>Lý do</th>
          <th>Ca bị ảnh hưởng</th><th>Lịch tại cửa hàng</th><th>Gửi lúc</th><th>Trạng thái</th><th>Chi tiết</th></tr></thead>
        <tbody>{list.items.map(item => <tr key={item.id}>
          <td>{item.sitterName}</td><td>{item.contractType ? employmentLabel({ employmentType: item.contractType }) : '—'}</td>
          <td>{formatDayOffDate(item.startDate)} – {formatDayOffDate(item.endDate)}</td><td>{item.reason}</td>
          <td>{item.affectedVisitCount}</td><td>{item.affectedGroomingCount}</td>
          <td>{localDateTime(item.sentAt)}</td><td>{TABS.find(([state]) => state === item.state)?.[1] ?? 'Chưa xác minh'}</td>
          <td><button type="button" disabled={busy || uncertain} onClick={() => openDetail(item.id)}>Xem đơn</button></td>
        </tr>)}</tbody>
      </table>}
      {list.limited && <p>Đang hiển thị tối đa 100 đơn. Sử dụng danh sách có phân trang khi dữ liệu tăng.</p>}
    </section>}
    {detail?.status === 'loading' && <div>
      <p role="status">Đang tải chi tiết đơn…</p>
      <button type="button" onClick={closeDetail}>Đóng chi tiết</button>
    </div>}
    {detail?.status === 'error' && <div>
      <p role="alert">Không tải được chi tiết đơn.</p>
      <button type="button" onClick={closeDetail}>Đóng chi tiết</button>
    </div>}
    {detail?.status === 'success' && <section className="day-off-review__detail">
      <div className="day-off-review__heading">
        <h2>Đơn nghỉ {formatDayOffDate(detail.data.startDate)} – {formatDayOffDate(detail.data.endDate)}</h2>
        <button type="button" disabled={busy || uncertain} onClick={closeDetail}>Đóng</button>
      </div>
      <p><strong>Pet Sitter:</strong> {detail.data.sitterName ?? list.items.find(item => item.id === detail.id)?.sitterName ?? 'Pet Sitter'}</p>
      <p><strong>Lý do:</strong> {detail.data.reason}</p>
      <p><strong>Thời gian gửi:</strong> {localDateTime(detail.data.sentAt)}</p>
      <h3>Ca đã nhận bị ảnh hưởng</h3>
      {detail.data.legacyVisitHistory && <p role="status">Đơn cũ: lịch sử được truy từ nhật ký; thời gian gốc có thể không còn đầy đủ.</p>}
      {detail.data.visits.length ? <ul className="day-off-review__impact">{detail.data.visits.map(visit => <li key={visit.id}>
        <strong>{visit.serviceName}</strong>
        <span>{localDateTime(visit.startAt)} – {localDateTime(visit.endAt)}</span>
        {visit.currentStartAt && visit.startAt !== visit.currentStartAt && <span>Giờ hiện tại: {localDateTime(visit.currentStartAt)} – {localDateTime(visit.currentEndAt)}</span>}
        <span>Trạng thái ca: {stateLabels[visit.state] ?? 'Chưa xác minh'}</span>
        {visit.handoverStatus && <>
          <span>Người nhận bàn giao: {visit.replacementSitterName || 'Chưa có'}</span>
          <span>Bàn giao: {handoverLabels[visit.handoverStatus] ?? 'Chưa xác minh'}</span>
          {visit.handoverAcceptedAt && <span>Xác nhận lúc: {localDateTime(visit.handoverAcceptedAt)}</span>}
        </>}
      </li>)}</ul> : <p>{detail.data.legacyVisitHistory ? 'Không tìm thấy ca trong nhật ký cũ.' : 'Không có ca đã nhận.'}</p>}
      <h3>Lịch chăm sóc tại cửa hàng</h3>
      {detail.data.grooming.length ? <ul>{detail.data.grooming.map(item => <li key={item.id}>
        {item.code} – {localDateTime(item.startAt)}
        <ul>{item.affectedPets.map((pet, index) => <li key={pet.id ?? index}>{pet.name} · {GROOMING_PET_STATUS_LABELS[pet.status] ?? 'Chưa xác minh'}
          {detail.data.state === 'APPROVED' && <> · Người thay thế: {pet.replacementSitterName || 'Chưa xác nhận'}</>}
        </li>)}</ul>
        {item.checkedIn && ' (đã check-in)'}
        {' '}<Link className="pwc-action-link" to={`/staff/grooming?code=${encodeURIComponent(item.code)}`}>Xử lý lịch tại cửa hàng</Link>
      </li>)}</ul> : <p>Không có lịch chăm sóc tại cửa hàng bị ảnh hưởng.</p>}
      {detail.data.state === 'APPROVED' && detail.data.grooming.length > 0 &&
        <p>Staff cần theo dõi những thú này khi check-in: bố trí Pet Sitter có kỹ năng grooming, hoặc gọi khách rồi tự hủy miễn phí từng thú chưa có người nhận. Phần việc này không diễn ra tự động khi duyệt đơn nghỉ.</p>}
      {detail.data.staffNote && <p><strong>Ghi chú Staff:</strong> {detail.data.staffNote}</p>}
      {detail.data.state === 'PENDING' && <div className="day-off-review__actions">
        <p>Các buổi chăm sóc bị ảnh hưởng sẽ được đưa lại hàng đợi điều phối để tìm người thay thế theo quy định hiện hành.</p>
        {detail.data.withdrawalRequired && <p role="alert">MSG69: Một buổi chăm sóc hoặc lịch chăm sóc tại cửa hàng trong ngày nghỉ bắt đầu dưới 12 giờ hoặc đã check-in. Phải xử lý lịch đó trước khi duyệt.</p>}
        <label>Ghi chú Staff (bắt buộc khi từ chối)
          <textarea value={note} maxLength={1000} rows={3} disabled={busy || uncertain}
            onChange={event => setNote(event.target.value)} />
        </label>
        <div>
          {uncertain ? <button type="button" disabled={busy} onClick={() => decide(command.current.action)}>Kiểm tra lại cùng thao tác</button> : <>
            <button type="button" disabled={busy || detail.data.withdrawalRequired} onClick={() => decide('approve')}>Duyệt đơn</button>
            <button type="button" disabled={busy} onClick={() => decide('reject')}>Từ chối</button>
            <button type="button" disabled={busy} onClick={() => openDetail(detail.id)}>Tải lại chi tiết</button>
          </>}
        </div>
      </div>}
      {error && <p role="alert">{error}</p>}
    </section>}
  </main>;
}
