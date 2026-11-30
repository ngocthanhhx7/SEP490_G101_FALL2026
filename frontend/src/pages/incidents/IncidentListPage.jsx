import { useCallback, useState } from 'react';
import { Link } from 'react-router-dom';
import { Button, Input, Notice, Select } from '../../components/ui/index.js';
import { useApiResource } from '../../hooks/useApiResource.js';
import { incidentApi } from '../../services/incident-api.js';
import { bookingDate } from '../../utils/booking-presentation.js';
import './incidents.css';

const states = { OPEN: 'Đang mở', UNDER_REVIEW: 'Đang xem xét', RESOLVED: 'Đã giải quyết', CLOSED: 'Đã đóng' };
const urgencies = { ROUTINE: 'Thông thường', URGENT: 'Khẩn', EMERGENCY: 'Khẩn cấp' };
const severities = { LOW: 'Thấp', MEDIUM: 'Trung bình', HIGH: 'Cao', CRITICAL: 'Nghiêm trọng' };
const emptyFilters = { state: '', urgency: '', severity: '', visitId: '' };

function FilterSelect({ label, name, choices, filters, onChange }) {
  return <Select label={label} value={filters[name]} onChange={event => onChange({ ...filters, [name]: event.target.value })}>
    <option value="">Tất cả</option>
    {Object.entries(choices).map(([value, text]) => <option key={value} value={value}>{text}</option>)}
  </Select>;
}

export function IncidentListPage({ api = incidentApi, initialFilters = {}, operational = false }) {
  const [filters, setFilters] = useState({ ...emptyFilters, ...initialFilters });
  const [query, setQuery] = useState(filters);
  const [cursors, setCursors] = useState(['']);
  const cursor = cursors.at(-1);
  const load = useCallback(({ signal }) => api.list({ ...query, cursor, signal }), [api, query, cursor]);
  const resource = useApiResource(load);
  const items = resource.data?.items ?? [];

  function apply(event) {
    event.preventDefault();
    setQuery({ ...filters, visitId: filters.visitId.trim() });
    setCursors(['']);
  }

  return <section className="incident-page incident-list" aria-labelledby="incident-list-title">
    <header className="incident-page__header">
      <h1 id="incident-list-title">Danh sách sự cố</h1>
      <p>{operational ? 'Xem báo cáo và theo dõi tiến độ xử lý theo từng buổi chăm sóc.' : 'Theo dõi sự cố trong các buổi chăm sóc của bạn.'}</p>
    </header>
    <form className="incident-card incident-filters" onSubmit={apply}>
      <FilterSelect name="state" label="Trạng thái" choices={states} filters={filters} onChange={setFilters} />
      <FilterSelect name="urgency" label="Mức khẩn cấp" choices={urgencies} filters={filters} onChange={setFilters} />
      {operational && <FilterSelect name="severity" label="Mức độ ảnh hưởng" choices={severities} filters={filters} onChange={setFilters} />}
      <Input label="Mã buổi chăm sóc" value={filters.visitId} maxLength={128} onChange={event => setFilters({ ...filters, visitId: event.target.value })} />
      <div className="incident-filters__actions">
        <Button type="submit">Lọc</Button>
        <Button variant="secondary" type="button" onClick={() => {
          setFilters(emptyFilters); setQuery({ ...emptyFilters }); setCursors(['']);
        }}>Xóa bộ lọc</Button>
        <Button variant="secondary" type="button" onClick={resource.retry}>Tải lại</Button>
      </div>
    </form>
    {resource.status === 'loading' && <Notice state="loading" title="Đang tải sự cố" />}
    {resource.status === 'pending' && <Notice state="pending" title="Đang chờ danh sách sự cố" />}
    {resource.status === 'forbidden' && <Notice state="forbidden" title="Không có quyền xem danh sách" />}
    {resource.status === 'error' && <Notice state="error" title="Không tải được danh sách"
      action={<Button variant="secondary" onClick={resource.retry}>Thử lại</Button>}>
      {resource.httpStatus === 422 ? 'Kiểm tra mã buổi chăm sóc rồi lọc lại.' : 'Kiểm tra kết nối rồi thử lại.'}
    </Notice>}
    {(resource.status === 'empty' || (resource.status === 'success' && !items.length)) &&
      <Notice state="empty" title="Chưa có sự cố">Không có sự cố phù hợp với bộ lọc.</Notice>}
    {resource.status === 'success' && items.length > 0 && <ol className="incident-list__items" aria-label="Các sự cố">
      {items.map(item => <li key={item.id} className="incident-card incident-list__item">
        <div>
          {item.code && <small>{item.code}</small>}
          <h2>{item.description || 'Sự cố cần xem chi tiết'}</h2>
          <p>{bookingDate(item.createdAt)}{item.visitId && <> · Mã buổi {item.visitId}</>}</p>
        </div>
        <div className="incident-list__meta">
          <span className="incident-pill">{states[item.state] ?? 'Chưa xác định'}</span>
          {urgencies[item.urgency] && <span className="incident-pill" data-urgency={item.urgency}>{urgencies[item.urgency]}</span>}
          {operational && severities[item.severity] && <span className="incident-pill">Ảnh hưởng {severities[item.severity].toLowerCase()}</span>}
          <Link className="pwc-button pwc-button--secondary" to={`/cases/${item.id}`}>Xem chi tiết</Link>
        </div>
      </li>)}
    </ol>}
    {(cursor || resource.data?.nextCursor) && <nav className="pwc-mobile-pager" aria-label="Phân trang sự cố">
      <span>Trang {cursors.length}</span>
      {cursor && <Button variant="secondary" onClick={() => setCursors([''])}>Về trang đầu</Button>}
      {cursors.length > 2 && <Button variant="secondary" onClick={() => setCursors(cursors.slice(0, -1))}>Trang trước</Button>}
      {resource.data?.nextCursor && <Button onClick={() => setCursors([...cursors, resource.data.nextCursor])}>Xem trang tiếp</Button>}
    </nav>}
  </section>;
}

export const IncidentsPage = IncidentListPage;
