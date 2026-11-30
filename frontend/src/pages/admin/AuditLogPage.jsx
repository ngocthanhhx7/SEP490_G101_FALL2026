import { useCallback, useState } from 'react';
import { Button, Input, Notice } from '../../components/ui/index.js';
import { useApiResource } from '../../hooks/useApiResource.js';
import { bookingDate } from '../../utils/booking-presentation.js';
import './admin-operations.css';

export function AuditLogPage({ api }) {
  const [visitId, setVisitId] = useState('');
  const [appliedVisitId, setAppliedVisitId] = useState('');
  const [cursors, setCursors] = useState(['']);
  const cursor = cursors.at(-1);
  const load = useCallback(({ signal }) => api.accessNoteAudit({ visitId: appliedVisitId, cursor, signal }),
    [api, appliedVisitId, cursor]);
  const resource = useApiResource(load);
  const items = resource.data?.items ?? [];

  function search(event) {
    event.preventDefault();
    setAppliedVisitId(visitId.trim());
    setCursors(['']);
    if (appliedVisitId === visitId.trim() && !cursor) resource.retry();
  }

  return <section className="admin-operations" aria-labelledby="audit-log-title">
    <header>
      <h1 id="audit-log-title">Nhật ký thao tác</h1>
      <p>Tra cứu ai đã mở ghi chú vào nhà và thời điểm mở theo từng buổi chăm sóc.</p>
    </header>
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
      <h2>Lượt mở ghi chú vào nhà</h2>
      <ol className="admin-operations__rows" aria-label="Các lượt mở ghi chú">
        {items.map(row => <li key={row.id}>
          <div><strong>{row.actorName || 'Tài khoản chưa có tên'}</strong><small>Mã tài khoản {row.actorId}</small></div>
          <div><p>Mã buổi {row.visitId}</p><time dateTime={row.openedAt}>{bookingDate(row.openedAt)}</time></div>
        </li>)}
      </ol>
    </section> : <Notice state="empty" title="Chưa ghi nhận lượt mở">{appliedVisitId ? 'Chưa có lượt mở ghi chú cho buổi này.' : 'Các lượt mở ghi chú được cấp quyền sẽ xuất hiện tại đây.'}</Notice>)}
    {(cursors.length > 1 || resource.data?.nextCursor) && <nav className="pwc-mobile-pager" aria-label="Phân trang nhật ký">
      <span>Trang {cursors.length}</span>
      <Button variant="secondary" disabled={cursors.length === 1 || resource.status === 'loading'}
        onClick={() => setCursors(cursors.slice(0, -1))}>Trang trước</Button>
      <Button variant="secondary" disabled={resource.status !== 'success' || !resource.data?.nextCursor}
        onClick={() => setCursors([...cursors, resource.data.nextCursor])}>Trang tiếp</Button>
    </nav>}
  </section>;
}
