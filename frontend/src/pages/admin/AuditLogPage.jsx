import { useCallback, useState } from 'react';
import { Link } from 'react-router-dom';
import { Button, Input, Notice } from '../../components/ui/index.js';
import { useApiResource } from '../../hooks/useApiResource.js';
import { bookingDate } from '../../utils/booking-presentation.js';
import './admin-operations.css';

const openedTime = new Intl.DateTimeFormat('vi-VN', {
  timeZone: 'Asia/Ho_Chi_Minh', dateStyle: 'short', timeStyle: 'medium'
});

const visitEventTitles = {
  VisitWithdrawalRequested: 'Đã gửi yêu cầu rút buổi',
  VisitWithdrawalApproved: 'Đã duyệt yêu cầu rút buổi',
  VisitWithdrawalRejected: 'Đã từ chối yêu cầu rút buổi',
  VisitWithdrawn: 'Đã giải phóng người chăm sóc',
  BookingCancelled: 'Đã hủy lịch chăm sóc',
  VisitCancelled: 'Đã hủy buổi chăm sóc'
};

function AuditEntry({ row, filterByVisit }) {
  const date = new Date(row.openedAt);
  const visit = row.visit;
  const eventTitle = visitEventTitles[row.type];
  return <li className="admin-audit__entry">
    <div className="admin-audit__event">
      <h3>{eventTitle ?? 'Mở ghi chú vào nhà'}</h3>
      {!eventTitle && <span className="admin-audit__outcome">Đã cấp quyền</span>}
    </div>
    <dl className="admin-audit__facts">
      <div><dt>{eventTitle ? 'Người thực hiện' : 'Người mở'}</dt><dd>{row.actorName || 'Tài khoản chưa có tên'} {!eventTitle && <small>· Người chăm sóc</small>}</dd></div>
      <div><dt>{eventTitle ? 'Thời điểm' : 'Thời điểm mở'}</dt><dd><time dateTime={row.openedAt}>
        {row.openedAt && Number.isFinite(+date) ? openedTime.format(date) : 'Chưa có thời điểm'}
      </time></dd></div>
      {visit && <>
        <div><dt>Dịch vụ</dt><dd>{visit.serviceName || 'Chưa có tên dịch vụ'}</dd></div>
        {visit.petNames.length > 0 && <div><dt>Thú cưng</dt><dd>{visit.petNames.join(', ')}</dd></div>}
        {visit.startAt && <div><dt>Giờ hẹn hiện tại</dt><dd>{bookingDate(visit.startAt)}
          {visit.endAt && <> – {bookingDate(visit.endAt)}</>}</dd></div>}
      </>}
      {row.booking?.code && <div><dt>Mã đơn chăm sóc</dt><dd>{row.booking.code}</dd></div>}
    </dl>
    {!visit && <p className="admin-audit__missing">Chi tiết buổi này hiện không còn khả dụng.</p>}
    <div className="admin-audit__actions">
      {row.booking && <Link to={`/staff/bookings/${row.booking.id}`}>Mở chi tiết đơn chăm sóc</Link>}
      <button type="button" className="admin-audit__link" onClick={() => filterByVisit(row.visitId)}>{eventTitle ? 'Xem nhật ký của buổi này' : 'Xem các lượt mở của buổi này'}</button>
    </div>
    <details className="admin-audit__ids">
      <summary>Mã đối chiếu</summary>
      <p>Mã buổi {row.visitId}</p>
      <p>Mã tài khoản {row.actorId}</p>
    </details>
  </li>;
}

export function AuditLogPage({ api }) {
  const [kind, setKind] = useState('');
  const [visitId, setVisitId] = useState('');
  const [appliedVisitId, setAppliedVisitId] = useState('');
  const [cursors, setCursors] = useState(['']);
  const cursor = cursors.at(-1);
  const load = useCallback(({ signal }) => api.accessNoteAudit({ visitId: appliedVisitId, cursor, signal, ...(kind && { kind }) }),
    [api, appliedVisitId, cursor, kind]);
  const resource = useApiResource(load);
  const items = resource.data?.items ?? [];

  function filterByVisit(value) {
    setVisitId(value);
    setAppliedVisitId(value);
    setCursors(['']);
    if (appliedVisitId === value && !cursor) resource.retry();
  }

  function search(event) {
    event.preventDefault();
    filterByVisit(visitId.trim());
  }

  return <section className="admin-operations" aria-labelledby="audit-log-title">
    <header>
      <h1 id="audit-log-title">Nhật ký thao tác</h1>
      <p>Tra cứu lịch sử rút buổi, hủy lịch chăm sóc và mở ghi chú vào nhà.</p>
    </header>
    <div role="group" aria-label="Loại nhật ký">
      <Button variant={!kind ? 'primary' : 'secondary'} aria-pressed={!kind} onClick={() => {
        setKind(''); setCursors(['']);
      }}>Mở ghi chú vào nhà</Button>{' '}
      <Button variant={kind ? 'primary' : 'secondary'} aria-pressed={Boolean(kind)} onClick={() => {
        setKind('visitChanges'); setCursors(['']);
      }}>Hủy lịch và rút buổi</Button>
    </div>
    <form className="admin-operations__card admin-operations__filter" onSubmit={search}>
      <Input label="Mã buổi chăm sóc" placeholder="Nhập mã buổi trong chi tiết lịch"
        pattern="[A-Fa-f0-9]{24}" maxLength={24} value={visitId} onChange={event => setVisitId(event.target.value)} />
      <Button type="submit">Tra cứu</Button>
      <Button type="button" variant="secondary" onClick={() => {
        setVisitId(''); setAppliedVisitId(''); setCursors(['']); resource.retry();
      }}>Xóa bộ lọc</Button>
    </form>
    {resource.status === 'loading' && <Notice state="loading" title="Đang tải nhật ký" />}
    {resource.status === 'forbidden' && <Notice state="forbidden" title="Chỉ quản trị viên được xem nhật ký" />}
    {['error', 'pending'].includes(resource.status) && <Notice state="error" title="Chưa tải được nhật ký"
      action={<Button variant="secondary" onClick={resource.retry}>Thử lại</Button>} />}
    {resource.status === 'success' && (items.length ? <section className="admin-operations__card">
      <h2>{kind ? 'Lịch sử hủy lịch và rút buổi' : 'Lượt mở ghi chú vào nhà'}</h2>
      <p className="admin-audit__timezone">Hiển thị theo giờ Việt Nam.</p>
      <ol className="admin-operations__rows admin-audit__rows" aria-label={kind ? 'Các thao tác hủy lịch và rút buổi' : 'Các lượt mở ghi chú'}>
        {items.map(row => <AuditEntry key={row.id} row={row} filterByVisit={filterByVisit} />)}
      </ol>
    </section> : kind ? <Notice state="empty" title="Chưa ghi nhận thao tác hủy lịch hoặc rút buổi" />
      : <Notice state="empty" title="Chưa ghi nhận lượt mở">{appliedVisitId ? 'Chưa có lượt mở ghi chú cho buổi này.' : 'Các lượt mở ghi chú được cấp quyền sẽ xuất hiện tại đây.'}</Notice>)}
    {(cursors.length > 1 || resource.data?.nextCursor) && <nav className="pwc-mobile-pager" aria-label="Phân trang nhật ký">
      <span>Trang {cursors.length}</span>
      <Button variant="secondary" disabled={cursors.length === 1 || resource.status === 'loading'}
        onClick={() => setCursors(cursors.slice(0, -1))}>Trang trước</Button>
      <Button variant="secondary" disabled={resource.status !== 'success' || !resource.data?.nextCursor}
        onClick={() => setCursors([...cursors, resource.data.nextCursor])}>Trang tiếp</Button>
    </nav>}
  </section>;
}
