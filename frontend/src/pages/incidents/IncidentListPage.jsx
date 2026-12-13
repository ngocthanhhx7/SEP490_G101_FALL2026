import { useCallback, useState } from 'react';
import { RefreshCw, Search } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Button, Notice } from '../../components/ui/index.js';
import { OperationsTable } from '../../components/common/OperationsWorkspace.jsx';
import { useApiResource } from '../../hooks/useApiResource.js';
import { incidentApi } from '../../services/incident-api.js';
import { bookingDate } from '../../utils/booking-presentation.js';
import {
  INCIDENT_CATEGORY_LABELS,
  INCIDENT_REPORT_CATEGORIES,
  INCIDENT_REPORTER_ROLE_LABELS,
  INCIDENT_STATE_LABELS
} from '../../constants/incident-fields.js';
import './incidents.css';

const STATE_LABELS = {
  ...INCIDENT_STATE_LABELS,
  CLOSED: 'Đã xử lý'
};

// R3 15.1.1 / 15.2.1: five report types in the type filter dropdown.
const FILTER_CATEGORIES = INCIDENT_REPORT_CATEGORIES;
const CATEGORY_LABELS = INCIDENT_CATEGORY_LABELS;
const REPORTER_ROLE_LABELS = INCIDENT_REPORTER_ROLE_LABELS;

const TABS = [
  { id: 'OPEN', label: 'Đang mở', countKey: 'open' },
  { id: 'UNDER_REVIEW', label: 'Đang xử lý', countKey: 'underReview' },
  { id: 'RESOLVED', label: 'Đã xử lý', countKey: 'resolved' },
  { id: 'ALL', label: 'Tất cả', countKey: 'all' }
];

const countSuffix = value => (Number.isInteger(value) ? ` (${value})` : '');

function formatVisitSlot(visit) {
  if (!visit?.startAt) return '';
  const start = new Date(visit.startAt);
  if (!Number.isFinite(start.getTime())) return '';
  const dateFmt = new Intl.DateTimeFormat('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    timeZone: 'Asia/Ho_Chi_Minh'
  });
  const timeFmt = new Intl.DateTimeFormat('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: 'Asia/Ho_Chi_Minh'
  });
  const end = visit.endAt ? new Date(visit.endAt) : null;
  const endText = end && Number.isFinite(end.getTime()) ? `–${timeFmt.format(end)}` : '';
  return `${dateFmt.format(start)} · ${timeFmt.format(start)}${endText}`;
}

function resolveInitialTab(initialFilters) {
  if (initialFilters?.tab && TABS.some(t => t.id === initialFilters.tab)) return initialFilters.tab;
  if (initialFilters?.state === 'OPEN') return 'OPEN';
  if (initialFilters?.state === 'UNDER_REVIEW') return 'UNDER_REVIEW';
  if (initialFilters?.state === 'RESOLVED' || initialFilters?.state === 'CLOSED') return 'RESOLVED';
  return 'ALL';
}

export function IncidentListPage({ api = incidentApi, initialFilters = {}, operational = false }) {
  const [tab, setTab] = useState(() => resolveInitialTab(initialFilters));
  const [searchInput, setSearchInput] = useState(initialFilters.search ?? '');
  const [categoryInput, setCategoryInput] = useState(initialFilters.category ?? '');
  const [appliedSearch, setAppliedSearch] = useState((initialFilters.search ?? '').trim());
  const [appliedCategory, setAppliedCategory] = useState(initialFilters.category ?? '');
  const [cursors, setCursors] = useState(['']);
  const cursor = cursors.at(-1);

  const load = useCallback(
    ({ signal }) =>
      api.list({
        ...(tab !== 'ALL' ? { tab } : {}),
        ...(appliedCategory ? { category: appliedCategory } : {}),
        ...(appliedSearch ? { search: appliedSearch } : {}),
        ...(cursor ? { cursor } : {}),
        signal
      }),
    [api, tab, appliedCategory, appliedSearch, cursor]
  );
  const resource = useApiResource(load);
  const items = resource.data?.items ?? [];
  const counts = resource.data?.counts ?? null;

  function handleTabChange(nextTab) {
    setTab(nextTab);
    setCursors(['']);
  }

  function handleSearchSubmit(event) {
    event.preventDefault();
    setAppliedSearch(searchInput.trim());
    setAppliedCategory(categoryInput);
    setCursors(['']);
  }

  function handleCategoryChange(event) {
    const value = event.target.value;
    setCategoryInput(value);
    setAppliedCategory(value);
    setCursors(['']);
  }

  function clearFilters() {
    setSearchInput('');
    setCategoryInput('');
    setAppliedSearch('');
    setAppliedCategory('');
    setTab('ALL');
    setCursors(['']);
  }

  const hasFilters = Boolean(appliedSearch || appliedCategory || tab !== 'ALL');

  return (
    <section className="workspace-page incident-page incident-list" aria-labelledby="incident-list-title">
      <header className="workspace-page-heading incident-page__header">
        <div>
          <h1 id="incident-list-title">Danh sách sự cố</h1>
          <p>
            {operational
              ? 'Theo dõi các sự cố đang mở, đang xử lý và đã xử lý theo từng buổi chăm sóc.'
              : 'Theo dõi sự cố trong các buổi chăm sóc của bạn.'}
          </p>
        </div>
        <div className="workspace-heading-actions">
          <Button variant="secondary" type="button" onClick={resource.retry}>
            <RefreshCw size={16} aria-hidden="true" />
            Tải lại
          </Button>
        </div>
      </header>

      <div role="tablist" aria-label="Trạng thái sự cố" className="pwc-status-filters incident-tabs">
        {TABS.map(item => {
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={active}
              className={`pwc-status-filter incident-tab${active ? ' is-active' : ''}`}
              onClick={() => handleTabChange(item.id)}
            >
              {item.label}
              {countSuffix(counts?.[item.countKey])}
            </button>
          );
        })}
      </div>

      <form className="incident-toolbar" onSubmit={handleSearchSubmit}>
        <input
          type="search"
          className="incident-toolbar__search"
          aria-label="Tìm sự cố"
          placeholder="Tìm theo mã sự cố, mã lịch đặt, tên khách hoặc người chăm sóc"
          value={searchInput}
          maxLength={100}
          onChange={event => setSearchInput(event.target.value)}
        />
        <select
          className="incident-toolbar__select"
          aria-label="Loại sự cố"
          value={categoryInput}
          onChange={handleCategoryChange}
        >
          <option value="">Tất cả loại sự cố</option>
          {FILTER_CATEGORIES.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
        <div className="incident-toolbar__actions">
          <Button type="submit">
            <Search size={16} aria-hidden="true" />
            Tìm
          </Button>
          {hasFilters && (
            <Button variant="secondary" type="button" onClick={clearFilters}>
              Xóa bộ lọc
            </Button>
          )}
        </div>
      </form>

      {resource.status === 'loading' && <Notice state="loading" title="Đang tải sự cố" />}
      {resource.status === 'pending' && <Notice state="pending" title="Đang chờ danh sách sự cố" />}
      {resource.status === 'forbidden' && <Notice state="forbidden" title="Không có quyền xem danh sách" />}
      {resource.status === 'error' && (
        <Notice
          state="error"
          title="Không tải được danh sách"
          action={<Button variant="secondary" onClick={resource.retry}>Thử lại</Button>}
        >
          Kiểm tra kết nối rồi thử lại.
        </Notice>
      )}
      {(resource.status === 'empty' || (resource.status === 'success' && !items.length)) && (
        <Notice state="empty" title="Chưa có sự cố">
          Không tìm thấy sự cố nào.
        </Notice>
      )}

      {resource.status === 'success' && items.length > 0 && (
        <div className="incident-table-wrap">
          <OperationsTable
            label="Danh sách sự cố"
            rows={items}
            rowClassName={row => (row.overdueOver3Days ? 'incident-row--overdue' : undefined)}
            empty="Không tìm thấy sự cố nào."
            columns={[
              {
                key: 'code',
                label: 'Mã sự cố',
                render: row => (
                  <div className="incident-cell__stack">
                    <strong>{row.code || row.id}</strong>
                    {row.description && <small className="incident-cell__desc">{row.description}</small>}
                  </div>
                )
              },
              {
                key: 'visit',
                label: 'Buổi chăm sóc',
                render: row => {
                  const slot = formatVisitSlot(row.visit);
                  return (
                    <div className="incident-cell__stack">
                      <span>{row.booking?.code || (row.booking?.id ? row.booking.id.slice(-8).toUpperCase() : '—')}</span>
                      {slot && <small>{slot}</small>}
                      {row.customer?.displayName && <small>{row.customer.displayName}</small>}
                    </div>
                  );
                }
              },
              {
                key: 'category',
                label: 'Loại sự cố',
                render: row => CATEGORY_LABELS[row.category] ?? 'Khác'
              },
              {
                key: 'reporter',
                label: 'Người báo cáo',
                render: row => {
                  const name = row.reporter?.displayName || '—';
                  const roleText = REPORTER_ROLE_LABELS[row.reporter?.role] || '';
                  return (
                    <div className="incident-cell__stack">
                      <span>{name}</span>
                      {roleText && <small>{roleText}</small>}
                    </div>
                  );
                }
              },
              {
                key: 'reportedAt',
                label: 'Thời điểm báo cáo',
                render: row => (
                  <div className="incident-cell__stack">
                    <span>{row.createdAt ? bookingDate(row.createdAt) : '—'}</span>
                    {row.overdueOver3Days && (
                      <span className="incident-overdue">
                        Mở {Math.max(4, Number.isSafeInteger(row.openDays) ? row.openDays : 4)} ngày
                      </span>
                    )}
                  </div>
                )
              },
              {
                key: 'state',
                label: 'Trạng thái',
                render: row => (
                  <span className="incident-pill" data-state={row.state}>
                    {STATE_LABELS[row.state] ?? 'Chưa xác định'}
                  </span>
                )
              },
              {
                key: 'action',
                label: 'Thao tác',
                render: row => (
                  <Link className="incident-view-link" to={`/cases/${row.id}`}>
                    Xem
                  </Link>
                )
              }
            ]}
          />
        </div>
      )}

      {(cursor || resource.data?.nextCursor) && (
        <nav className="pwc-mobile-pager" aria-label="Phân trang sự cố">
          <span>Trang {cursors.length}</span>
          {cursor && (
            <Button variant="secondary" onClick={() => setCursors([''])}>
              Về trang đầu
            </Button>
          )}
          {cursors.length > 2 && (
            <Button variant="secondary" onClick={() => setCursors(cursors.slice(0, -1))}>
              Trang trước
            </Button>
          )}
          {resource.data?.nextCursor && (
            <Button onClick={() => setCursors([...cursors, resource.data.nextCursor])}>
              Xem trang tiếp
            </Button>
          )}
        </nav>
      )}
    </section>
  );
}

export const IncidentsPage = IncidentListPage;
