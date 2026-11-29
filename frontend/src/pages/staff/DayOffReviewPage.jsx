import { useCallback, useEffect, useState } from 'react';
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
  const reload = useCallback(() => setRevision(n => n + 1), []);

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
    setError('');
    setNote('');
    setDetail({ status: 'loading' });
    try { setDetail({ status: 'success', data: await api.staffDetail(id) }); }
    catch { setDetail({ status: 'error' }); }
  }

  async function decide(action) {
    if (busy || detail?.status !== 'success') return;
    if (action === 'reject' && !note.trim()) { setError('Cần nhập ghi chú khi từ chối.'); return; }
    setBusy(true); setError('');
    try {
      await api.decide(detail.data.id, action, note.trim(), globalThis.crypto.randomUUID());
      setDetail(null);
      setNote('');
      reload();
    } catch (failure) {
      setError(failure?.code === 'GROOMING_REFUND_REVIEW_REQUIRED'
        ? 'Lịch grooming đã thanh toán hoặc tại quầy chưa có quy trình hoàn tiền/hủy miễn phí an toàn. Hãy xử lý hoàn tiền trước khi duyệt đơn.'
        : failure?.code === 'GROOMING_COVERAGE_REQUIRED'
        ? 'Không có nhân viên grooming phù hợp. Staff cần giải quyết lịch tại shop theo chính sách hủy miễn phí trước khi duyệt.'
        : failure?.status === 409 ? 'Dữ liệu đơn hoặc lịch đã thay đổi. Tải lại và kiểm tra trước khi quyết định.'
          : 'Không thể lưu quyết định. Vui lòng thử lại.');
    } finally { setBusy(false); }
  }

  return <main className="day-off-review">
    <header>
      <h1>Xét duyệt đơn nghỉ phép</h1>
      <p>Đơn duyệt sẽ cập nhật ngày nghỉ và đưa các buổi chăm sóc đã nhận trở lại điều phối.</p>
    </header>
    <nav className="day-off-review__tabs" aria-label="Trạng thái đơn nghỉ">
      {TABS.map(([value, label]) => <button key={value} type="button" aria-current={tab === value ? 'page' : undefined}
        onClick={() => { setTab(value); setDetail(null); setError(''); }}>{label} ({list.counts?.[value] ?? 0})</button>)}
    </nav>
    {list.status === 'loading' && <p role="status">Đang tải danh sách đơn nghỉ…</p>}
    {list.status === 'error' && <p role="alert">Không tải được danh sách đơn. <button onClick={reload}>Thử lại</button></p>}
    {list.status === 'success' && <section className="day-off-review__table">
      {list.items.length === 0 ? <p>Chưa có đơn nghỉ ở trạng thái này.</p> : <table>
        <thead><tr><th>Pet Sitter</th><th>Hợp đồng</th><th>Ngày nghỉ</th><th>Lý do</th>
          <th>Visit ảnh hưởng</th><th>Grooming</th><th>Gửi lúc</th><th>Trạng thái</th><th>Chi tiết</th></tr></thead>
        <tbody>{list.items.map(item => <tr key={item.id}>
          <td>{item.sitterName}</td><td>{item.contractType ?? '—'}</td>
          <td>{item.startDate} – {item.endDate}</td><td>{item.reason}</td>
          <td>{item.affectedVisitCount}</td><td>{item.affectedGroomingCount}</td>
          <td>{localDateTime(item.sentAt)}</td><td>{item.state}</td>
          <td><button type="button" onClick={() => openDetail(item.id)}>Xem đơn</button></td>
        </tr>)}</tbody>
      </table>}
      {list.limited && <p>Đang hiển thị tối đa 100 đơn. Sử dụng danh sách có phân trang khi dữ liệu tăng.</p>}
    </section>}
    {detail?.status === 'loading' && <p role="status">Đang tải chi tiết đơn…</p>}
    {detail?.status === 'error' && <p role="alert">Không tải được chi tiết đơn.</p>}
    {detail?.status === 'success' && <section className="day-off-review__detail">
      <div className="day-off-review__heading">
        <h2>Đơn nghỉ {detail.data.startDate} – {detail.data.endDate}</h2>
        <button type="button" onClick={() => setDetail(null)}>Đóng</button>
      </div>
      <p><strong>Lý do:</strong> {detail.data.reason}</p>
      <p><strong>Thời gian gửi:</strong> {localDateTime(detail.data.sentAt)}</p>
      <h3>Visit đã nhận bị ảnh hưởng</h3>
      {detail.data.visits.length ? <ul>{detail.data.visits.map(visit => <li key={visit.id}>
        {visit.serviceName} – {localDateTime(visit.startAt)}
      </li>)}</ul> : <p>Không có visit đã nhận.</p>}
      <h3>Lịch grooming tại shop</h3>
      {detail.data.grooming.length ? <ul>{detail.data.grooming.map(item => <li key={item.id}>
        {item.code} – {localDateTime(item.startAt)}: {item.affectedPets.map(pet => pet.name).join(', ')}
      </li>)}</ul> : <p>Không có lịch grooming bị ảnh hưởng.</p>}
      {detail.data.staffNote && <p><strong>Ghi chú Staff:</strong> {detail.data.staffNote}</p>}
      {detail.data.state === 'PENDING' && <div className="day-off-review__actions">
        <p>Visit sẽ được gửi lại qua JOB-02; chỉ những trường hợp thỏa GBR-14 đi vào Needs action.</p>
        <label>Ghi chú Staff (bắt buộc khi từ chối)
          <textarea value={note} maxLength={1000} rows={3} disabled={busy}
            onChange={event => setNote(event.target.value)} />
        </label>
        <div>
          <button type="button" disabled={busy} onClick={() => decide('approve')}>Duyệt đơn</button>
          <button type="button" disabled={busy} onClick={() => decide('reject')}>Từ chối</button>
        </div>
      </div>}
      {error && <p role="alert">{error}</p>}
    </section>}
  </main>;
}
