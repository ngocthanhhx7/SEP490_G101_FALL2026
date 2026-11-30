import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { formatDayOffDate } from '../../utils/day-off-date.js';
import './day-off-review.css';

const TABS = [['PENDING', 'Chờ duyệt'], ['APPROVED', 'Đã duyệt'], ['REJECTED', 'Từ chối']];
const localDateTime = value => value ? new Date(value).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' }) : '—';

export function DayOffReviewPage({ api }) {
  const [tab, setTab] = useState('PENDING');
  const [revision, setRevision] = useState(0);
  const [list, setList] = useState({ status: 'loading', items: [], counts: {} });
  const [detail, setDetail] = useState(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const detailGeneration = useRef(0);
  const selectedRequestId = useRef(null);
  const reload = useCallback(() => setRevision(n => n + 1), []);
  const closeDetail = useCallback(() => {
    detailGeneration.current++;
    selectedRequestId.current = null;
    setDetail(null);
    setError('');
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
    const generation = ++detailGeneration.current;
    selectedRequestId.current = id;
    setError('');
    setNote('');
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
    setBusy(true); setError('');
    try {
      await api.decide(requestId, action, note.trim(), globalThis.crypto.randomUUID());
      if (generation === detailGeneration.current && selectedRequestId.current === requestId) {
        closeDetail();
        setNote('');
      }
      reload();
    } catch (failure) {
      if (generation === detailGeneration.current && selectedRequestId.current === requestId)
        setError(failure?.code === 'WITHDRAWAL_REQUIRED'
        ? 'MSG69: Có buổi chăm sóc hoặc lịch spa dưới 12 giờ / đã check-in. Staff phải xử lý lịch đó trước khi duyệt.'
        : failure?.status === 409 ? 'Dữ liệu đơn hoặc lịch đã thay đổi. Tải lại và kiểm tra trước khi quyết định.'
          : 'Không thể lưu quyết định. Vui lòng thử lại.');
    } finally { setBusy(false); }
  }

  return <main className="day-off-review">
    <header>
      <h1>Xét duyệt đơn nghỉ phép</h1>
      <p>Duyệt đơn cập nhật ngày nghỉ và đưa buổi chăm sóc về JOB-02. Lịch spa giữ nguyên để Staff phân công từng thú lúc check-in hoặc trực tiếp hủy miễn phí sau khi gọi khách.</p>
    </header>
    <nav className="day-off-review__tabs" aria-label="Trạng thái đơn nghỉ">
      {TABS.map(([value, label]) => <button key={value} type="button" aria-current={tab === value ? 'page' : undefined}
        onClick={() => { closeDetail(); setTab(value); }}>{label} ({list.counts?.[value] ?? 0})</button>)}
    </nav>
    {list.status === 'loading' && <p role="status">Đang tải danh sách đơn nghỉ…</p>}
    {list.status === 'error' && <p role="alert">Không tải được danh sách đơn. <button onClick={reload}>Thử lại</button></p>}
    {list.status === 'success' && <section className="day-off-review__table">
      {list.items.length === 0 ? <p>Chưa có đơn nghỉ ở trạng thái này.</p> : <table>
        <thead><tr><th>Pet Sitter</th><th>Hợp đồng</th><th>Ngày nghỉ</th><th>Lý do</th>
          <th>Visit ảnh hưởng</th><th>Grooming</th><th>Gửi lúc</th><th>Trạng thái</th><th>Chi tiết</th></tr></thead>
        <tbody>{list.items.map(item => <tr key={item.id}>
          <td>{item.sitterName}</td><td>{item.contractType ?? '—'}</td>
          <td>{formatDayOffDate(item.startDate)} – {formatDayOffDate(item.endDate)}</td><td>{item.reason}</td>
          <td>{item.affectedVisitCount}</td><td>{item.affectedGroomingCount}</td>
          <td>{localDateTime(item.sentAt)}</td><td>{item.state}</td>
          <td><button type="button" onClick={() => openDetail(item.id)}>Xem đơn</button></td>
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
        <button type="button" onClick={closeDetail}>Đóng</button>
      </div>
      <p><strong>Pet Sitter:</strong> {detail.data.sitterName ?? list.items.find(item => item.id === detail.id)?.sitterName ?? 'Pet Sitter'}</p>
      <p><strong>Lý do:</strong> {detail.data.reason}</p>
      <p><strong>Thời gian gửi:</strong> {localDateTime(detail.data.sentAt)}</p>
      <h3>Visit đã nhận bị ảnh hưởng</h3>
      {detail.data.visits.length ? <ul>{detail.data.visits.map(visit => <li key={visit.id}>
        {visit.serviceName} – {localDateTime(visit.startAt)}
      </li>)}</ul> : <p>Không có visit đã nhận.</p>}
      <h3>Lịch grooming tại shop</h3>
      {detail.data.grooming.length ? <ul>{detail.data.grooming.map(item => <li key={item.id}>
        {item.code} – {localDateTime(item.startAt)}: {item.affectedPets.map(pet => pet.name).join(', ')}
        {item.checkedIn && ' (đã check-in)'}
        {' '}<Link to={`/staff/grooming?code=${encodeURIComponent(item.code)}`}>Staff xử lý spa</Link>
      </li>)}</ul> : <p>Không có lịch grooming bị ảnh hưởng.</p>}
      {detail.data.state === 'APPROVED' && detail.data.grooming.length > 0 &&
        <p>Staff cần theo dõi những thú này khi check-in: bố trí Pet Sitter có kỹ năng grooming, hoặc gọi khách rồi tự hủy miễn phí từng thú chưa có người nhận. Phần việc này không diễn ra tự động khi duyệt đơn nghỉ.</p>}
      {detail.data.staffNote && <p><strong>Ghi chú Staff:</strong> {detail.data.staffNote}</p>}
      {detail.data.state === 'PENDING' && <div className="day-off-review__actions">
        <p>Visit sẽ được gửi lại qua JOB-02; chỉ những trường hợp thỏa GBR-14 đi vào Needs action.</p>
        {detail.data.withdrawalRequired && <p role="alert">MSG69: Một buổi chăm sóc hoặc lịch spa trong ngày nghỉ bắt đầu dưới 12 giờ hoặc đã check-in. Phải xử lý lịch đó trước khi duyệt.</p>}
        <label>Ghi chú Staff (bắt buộc khi từ chối)
          <textarea value={note} maxLength={1000} rows={3} disabled={busy}
            onChange={event => setNote(event.target.value)} />
        </label>
        <div>
          <button type="button" disabled={busy || detail.data.withdrawalRequired} onClick={() => decide('approve')}>Duyệt đơn</button>
          <button type="button" disabled={busy} onClick={() => decide('reject')}>Từ chối</button>
        </div>
      </div>}
      {error && <p role="alert">{error}</p>}
    </section>}
  </main>;
}
