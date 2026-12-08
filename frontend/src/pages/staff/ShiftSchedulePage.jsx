import { useCallback, useState } from 'react';
import { Link } from 'react-router-dom';
import { RefreshCw } from 'lucide-react';
import { Button, Notice, Select } from '../../components/ui/index.js';
import { useSession } from '../../contexts/SessionContext.jsx';
import { useApiResource } from '../../hooks/useApiResource.js';
import { hasRole } from '../../utils/role-access.js';
import '../../styles/workspaces.css';
import './shift-schedule.css';

const CONTRACT_LABELS = Object.freeze({
  FULL_TIME: 'Toàn thời gian',
  PART_TIME: 'Bán thời gian',
  MISSING: 'Chưa có hợp đồng'
});

const LOCATION_LABELS = Object.freeze({
  HOME: 'Tại nhà',
  SHOP: 'Cửa hàng'
});

function formatShortDate(isoDate) {
  const match = typeof isoDate === 'string' && /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  return match ? `${match[3]}/${match[2]}` : '';
}

function DayCell({ windows, isApprovedDayOff }) {
  if (isApprovedDayOff) {
    return (
      <div className="shift-schedule__cell">
        <span className="shift-schedule__badge shift-schedule__badge--dayoff">Nghỉ phép đã duyệt</span>
      </div>
    );
  }
  if (!windows.length) {
    return <span className="shift-schedule__off">Nghỉ</span>;
  }
  return (
    <ul className="shift-schedule__slots">
      {windows.map(window => (
        <li
          key={`${window.weekday}-${window.startLocalTime}-${window.endLocalTime}-${window.workLocation}`}
          className={`shift-schedule__slot shift-schedule__slot--${window.workLocation.toLowerCase()}`}
        >
          <strong>{window.startLocalTime}–{window.endLocalTime}</strong>
          <span>{LOCATION_LABELS[window.workLocation] ?? 'Tại nhà'}</span>
        </li>
      ))}
    </ul>
  );
}

export function ShiftSchedulePage({ api }) {
  const { user } = useSession();
  const [workLocation, setWorkLocation] = useState('');
  const load = useCallback(
    options => api.shiftSchedule(workLocation ? { workLocation } : {}, options),
    [api, workLocation]
  );
  const resource = useApiResource(load);
  const data = resource.data;
  const days = data?.days ?? [];
  const items = data?.items ?? [];
  const profileBase = hasRole(user, 'ADMIN') ? '/admin/sitters' : '/staff/sitters';

  return (
    <section className="workspace-page shift-schedule" aria-labelledby="shift-schedule-title">
      <header className="workspace-page-heading">
        <div>
          <h1 id="shift-schedule-title">Lịch ca</h1>
          <p>
            Ca cố định hằng tuần do người chăm sóc tự đăng ký (chỉ xem).
            {data?.weekStart && data?.weekEnd ? ` Tuần ${formatShortDate(data.weekStart)} – ${formatShortDate(data.weekEnd)}.` : ''}
          </p>
        </div>
        <Button variant="secondary" onClick={resource.retry} aria-label="Tải lại lịch ca">
          <RefreshCw size={16} aria-hidden="true" />
          Tải lại
        </Button>
      </header>

      <div className="shift-schedule__toolbar">
        <div className="shift-schedule__filter">
          <Select
            label="Nơi làm"
            value={workLocation}
            onChange={event => setWorkLocation(event.target.value)}
          >
            <option value="">Tất cả nơi làm</option>
            <option value="HOME">Tại nhà</option>
            <option value="SHOP">Cửa hàng</option>
          </Select>
        </div>
        <div className="shift-schedule__legend" aria-label="Chú thích nơi làm">
          <span className="shift-schedule__legend-title">Nơi làm:</span>
          <span className="shift-schedule__legend-item">
            <span className="shift-schedule__swatch shift-schedule__swatch--home" aria-hidden="true" />
            Tại nhà
          </span>
          <span className="shift-schedule__legend-item">
            <span className="shift-schedule__swatch shift-schedule__swatch--shop" aria-hidden="true" />
            Cửa hàng
          </span>
          <span className="shift-schedule__legend-item">
            <span className="shift-schedule__swatch shift-schedule__swatch--dayoff" aria-hidden="true" />
            Nghỉ phép đã duyệt
          </span>
        </div>
      </div>

      {resource.status === 'loading' && <Notice state="loading" title="Đang tải lịch ca hằng tuần" />}
      {resource.status === 'forbidden' && <Notice state="forbidden" title="Bạn không có quyền xem lịch ca" />}
      {['error', 'pending'].includes(resource.status) && (
        <Notice
          state="error"
          title="Chưa tải được lịch ca"
          action={<Button variant="secondary" onClick={resource.retry}>Thử lại</Button>}
        />
      )}

      {resource.status === 'success' && (
        <section className="shift-schedule__grid-section" aria-labelledby="shift-schedule-grid-title">
          <div className="shift-schedule__grid-header">
            <h2 id="shift-schedule-grid-title">Ca cố định hằng tuần</h2>
            <span>{items.length.toLocaleString('vi-VN')} người chăm sóc</span>
          </div>
          {items.length === 0 ? (
            <p className="shift-schedule__empty">
              {workLocation
                ? 'Không có người chăm sóc phù hợp với nơi làm đã chọn.'
                : 'Chưa có người chăm sóc đang hoạt động.'}
            </p>
          ) : (
            <div className="shift-schedule__table-wrap" tabIndex={0} aria-label="Bảng lịch ca hằng tuần">
              <table className="shift-schedule__table">
                <thead>
                  <tr>
                    <th scope="col" className="shift-schedule__col-sitter">Người chăm sóc</th>
                    {days.map(day => (
                      <th scope="col" key={day.weekday}>
                        <span>{day.label}</span>
                        <small>{formatShortDate(day.date)}</small>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {items.map(sitter => {
                    const approvedSet = new Set(sitter.approvedDaysOff);
                    return (
                      <tr key={sitter.id}>
                        <th scope="row" className="shift-schedule__sitter-cell">
                          <Link className="shift-schedule__sitter-link" to={`${profileBase}/${sitter.id}`}>
                            {sitter.displayName}
                          </Link>
                          <div className="shift-schedule__sitter-meta">
                            <span>{sitter.code || 'Chưa có mã'}</span>
                            <span className={`shift-schedule__contract shift-schedule__contract--${sitter.employmentType.toLowerCase()}`}>
                              {CONTRACT_LABELS[sitter.employmentType] ?? 'Chưa có hợp đồng'}
                            </span>
                          </div>
                        </th>
                        {days.map(day => {
                          const dayWindows = sitter.workingWindows.filter(window => window.weekday === day.weekday);
                          return (
                            <td key={day.weekday}>
                              <DayCell
                                windows={dayWindows}
                                isApprovedDayOff={approvedSet.has(day.date)}
                              />
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </section>
  );
}
