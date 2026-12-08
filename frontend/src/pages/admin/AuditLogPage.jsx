import { useCallback, useState } from 'react';
import { Link } from 'react-router-dom';
import { Button, Input, Notice, Select } from '../../components/ui/index.js';
import { useApiResource } from '../../hooks/useApiResource.js';
import { bookingDate } from '../../utils/booking-presentation.js';
import { addCalendarDays, vietnamDate } from '../../utils/calendar-date.js';
import { bookingDisplayCode } from '../../utils/visit-schedule-format.js';
import './admin-operations.css';

const openedTime = new Intl.DateTimeFormat('vi-VN', {
  timeZone: 'Asia/Ho_Chi_Minh', dateStyle: 'short', timeStyle: 'medium'
});

const ROLE_LABELS = {
  PET_SITTER: 'Người chăm sóc',
  STAFF: 'Nhân viên',
  ADMIN: 'Quản trị viên'
};

const visitEventTitles = {
  VisitWithdrawalRequested: 'Đã gửi yêu cầu rút buổi',
  VisitWithdrawalApproved: 'Đã duyệt yêu cầu rút buổi',
  VisitWithdrawalRejected: 'Đã từ chối yêu cầu rút buổi',
  VisitWithdrawn: 'Đã giải phóng người chăm sóc',
  BookingCancelled: 'Đã hủy lịch chăm sóc',
  VisitCancelled: 'Đã hủy buổi chăm sóc'
};

function defaultDateRange() {
  const to = vietnamDate();
  return { from: addCalendarDays(to, -6), to };
}

function formatOpenedAt(value) {
  const date = new Date(value);
  return value && Number.isFinite(+date) ? openedTime.format(date) : 'Chưa có thời điểm';
}

function VisitChangeEntry({ row }) {
  const visit = row.visit;
  const eventTitle = visitEventTitles[row.type] ?? 'Thay đổi buổi chăm sóc';
  return (
    <li className="admin-audit__entry">
      <div className="admin-audit__event">
        <h3>{eventTitle}</h3>
      </div>
      <dl className="admin-audit__facts">
        <div>
          <dt>Người thực hiện</dt>
          <dd>{row.actorName || 'Tài khoản chưa có tên'}</dd>
        </div>
        <div>
          <dt>Thời điểm</dt>
          <dd>
            <time dateTime={row.openedAt}>{formatOpenedAt(row.openedAt)}</time>
          </dd>
        </div>
        {visit && (
          <>
            <div>
              <dt>Dịch vụ</dt>
              <dd>{visit.serviceName || 'Chưa có tên dịch vụ'}</dd>
            </div>
            {visit.petNames.length > 0 && (
              <div>
                <dt>Thú cưng</dt>
                <dd>{visit.petNames.join(', ')}</dd>
              </div>
            )}
            {visit.startAt && (
              <div>
                <dt>Giờ hẹn hiện tại</dt>
                <dd>
                  {bookingDate(visit.startAt)}
                  {visit.endAt && <> – {bookingDate(visit.endAt)}</>}
                </dd>
              </div>
            )}
          </>
        )}
        {row.booking && (
          <div>
            <dt>Mã lịch đặt</dt>
            <dd>{bookingDisplayCode(row.booking)}</dd>
          </div>
        )}
        {row.customer?.displayName && (
          <div>
            <dt>Khách hàng</dt>
            <dd>{row.customer.displayName}</dd>
          </div>
        )}
      </dl>
      {!visit && <p className="admin-audit__missing">Chi tiết buổi này hiện không còn khả dụng.</p>}
      {row.booking && (
        <div className="admin-audit__actions">
          <Link to={`/staff/bookings/${row.booking.id}`}>Mở chi tiết đơn chăm sóc</Link>
        </div>
      )}
    </li>
  );
}

export function AuditLogPage({ api }) {
  const initialRange = defaultDateRange();
  const [kind, setKind] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [fromInput, setFromInput] = useState(initialRange.from);
  const [toInput, setToInput] = useState(initialRange.to);
  const [roleInput, setRoleInput] = useState('');
  const [dateError, setDateError] = useState('');

  const [applied, setApplied] = useState({
    search: '',
    from: initialRange.from,
    to: initialRange.to,
    role: ''
  });
  const [cursors, setCursors] = useState(['']);
  const cursor = cursors.at(-1);

  const load = useCallback(
    ({ signal }) => api.accessNoteAudit({
      search: applied.search,
      from: applied.from,
      to: applied.to,
      role: kind ? '' : applied.role,
      cursor,
      signal,
      ...(kind && { kind })
    }),
    [api, applied.from, applied.role, applied.search, applied.to, cursor, kind]
  );
  const resource = useApiResource(load);
  const items = resource.data?.items ?? [];

  function handleSubmit(event) {
    event.preventDefault();
    if (fromInput && toInput && fromInput > toInput) {
      setDateError('Ngày bắt đầu không được sau ngày kết thúc.');
      return;
    }
    setDateError('');
    const next = {
      search: searchInput.trim(),
      from: fromInput,
      to: toInput,
      role: roleInput
    };
    const same = next.search === applied.search
      && next.from === applied.from
      && next.to === applied.to
      && next.role === applied.role;
    setApplied(next);
    setCursors(['']);
    if (same && !cursor) resource.retry();
  }

  function handleReset() {
    const resetRange = defaultDateRange();
    setSearchInput('');
    setFromInput(resetRange.from);
    setToInput(resetRange.to);
    setRoleInput('');
    setDateError('');
    const next = { search: '', from: resetRange.from, to: resetRange.to, role: '' };
    const same = next.search === applied.search
      && next.from === applied.from
      && next.to === applied.to
      && next.role === applied.role;
    setApplied(next);
    setCursors(['']);
    if (same && !cursor) resource.retry();
  }

  return (
    <section className="admin-operations" aria-labelledby="audit-log-title">
      <header>
        <h1 id="audit-log-title">Nhật ký truy cập</h1>
        <p>Kiểm tra ai đã mở ghi chú vào nhà của buổi chăm sóc, với vai trò nào và vào lúc nào.</p>
      </header>

      <div role="group" aria-label="Loại nhật ký">
        <Button
          variant={!kind ? 'primary' : 'secondary'}
          aria-pressed={!kind}
          onClick={() => {
            setKind('');
            setCursors(['']);
          }}
        >
          Mở ghi chú vào nhà
        </Button>{' '}
        <Button
          variant={kind ? 'primary' : 'secondary'}
          aria-pressed={Boolean(kind)}
          onClick={() => {
            setKind('visitChanges');
            setCursors(['']);
          }}
        >
          Hủy lịch và rút buổi
        </Button>
      </div>

      <form className="admin-operations__card admin-audit__filter" noValidate onSubmit={handleSubmit}>
        <div className="admin-audit__filter-search">
          <Input
            label="Tìm kiếm"
            placeholder="Tìm theo mã lịch đặt, tên khách hoặc tên người mở"
            maxLength={100}
            value={searchInput}
            onChange={event => setSearchInput(event.target.value)}
          />
        </div>
        <Input
          label="Từ ngày"
          type="date"
          value={fromInput}
          error={dateError || undefined}
          onChange={event => {
            setFromInput(event.target.value);
            if (dateError) setDateError('');
          }}
        />
        <Input
          label="Đến ngày"
          type="date"
          value={toInput}
          onChange={event => {
            setToInput(event.target.value);
            if (dateError) setDateError('');
          }}
        />
        {!kind && (
          <Select
            label="Vai trò"
            value={roleInput}
            onChange={event => setRoleInput(event.target.value)}
          >
            <option value="">Tất cả vai trò</option>
            <option value="PET_SITTER">Người chăm sóc</option>
            <option value="STAFF">Nhân viên</option>
          </Select>
        )}
        <div className="admin-audit__filter-actions">
          <Button type="submit">Tra cứu</Button>
          <Button type="button" variant="secondary" onClick={handleReset}>
            Xóa bộ lọc
          </Button>
        </div>
      </form>

      {resource.status === 'loading' && <Notice state="loading" title="Đang tải nhật ký" />}
      {resource.status === 'forbidden' && <Notice state="forbidden" title="Chỉ quản trị viên được xem nhật ký" />}
      {['error', 'pending'].includes(resource.status) && (
        <Notice
          state="error"
          title="Chưa tải được nhật ký"
          action={<Button variant="secondary" onClick={resource.retry}>Thử lại</Button>}
        />
      )}

      {resource.status === 'success' && (
        items.length ? (
          kind ? (
            <section className="admin-operations__card">
              <h2>Lịch sử hủy lịch và rút buổi</h2>
              <p className="admin-audit__timezone">Hiển thị theo giờ Việt Nam, mới nhất trước.</p>
              <ol className="admin-operations__rows admin-audit__rows" aria-label="Các thao tác hủy lịch và rút buổi">
                {items.map(row => <VisitChangeEntry key={row.id} row={row} />)}
              </ol>
            </section>
          ) : (
            <section className="admin-operations__card">
              <h2>Lịch sử mở ghi chú vào nhà</h2>
              <p className="admin-audit__timezone">Hiển thị theo giờ Việt Nam, mới nhất trước.</p>
              <div className="admin-audit__table-wrap">
                <table className="admin-audit__table" aria-label="Bảng nhật ký truy cập ghi chú vào nhà">
                  <thead>
                    <tr>
                      <th scope="col">Thời gian</th>
                      <th scope="col">Người mở</th>
                      <th scope="col">Vai trò</th>
                      <th scope="col">Buổi chăm sóc</th>
                      <th scope="col">Khách hàng</th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map(row => {
                      const roleLabel = ROLE_LABELS[row.actorRole] ?? 'Người chăm sóc';
                      const bookingCodeLabel = row.booking ? bookingDisplayCode(row.booking) : '';
                      return (
                        <tr key={row.id}>
                          <td>
                            <time dateTime={row.openedAt}>{formatOpenedAt(row.openedAt)}</time>
                          </td>
                          <td>{row.actorName || 'Tài khoản chưa có tên'}</td>
                          <td>
                            <span className="admin-audit__role-badge" data-role={row.actorRole ?? 'PET_SITTER'}>
                              {roleLabel}
                            </span>
                          </td>
                          <td>
                            {row.booking && bookingCodeLabel ? (
                              <div className="admin-audit__visit-cell">
                                <Link to={`/staff/bookings/${row.booking.id}`}>{bookingCodeLabel}</Link>
                                {row.visit?.startAt && (
                                  <small>
                                    {bookingDate(row.visit.startAt)}
                                    {row.visit.endAt && <> – {bookingDate(row.visit.endAt)}</>}
                                  </small>
                                )}
                                {row.visit?.serviceName && <small>{row.visit.serviceName}</small>}
                              </div>
                            ) : row.visit ? (
                              <div className="admin-audit__visit-cell">
                                <span>{row.visit.serviceName || 'Buổi chăm sóc'}</span>
                                {row.visit.startAt && (
                                  <small>
                                    {bookingDate(row.visit.startAt)}
                                    {row.visit.endAt && <> – {bookingDate(row.visit.endAt)}</>}
                                  </small>
                                )}
                              </div>
                            ) : (
                              <span className="admin-audit__missing">Chi tiết buổi này hiện không còn khả dụng.</span>
                            )}
                          </td>
                          <td>{row.customer?.displayName || '—'}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <p className="admin-audit__static-note">
                Mỗi lượt mở ghi chú vào nhà được ghi một dòng riêng và không hiển thị nội dung ghi chú. Chỉ quản trị viên được xem trang này; bản ghi không thể chỉnh sửa hoặc xóa.
              </p>
            </section>
          )
        ) : (
          <Notice state="empty" title="Không tìm thấy bản ghi nào." />
        )
      )}

      {(cursors.length > 1 || resource.data?.nextCursor) && (
        <nav className="pwc-mobile-pager" aria-label="Phân trang nhật ký">
          <span>Trang {cursors.length}</span>
          <Button
            variant="secondary"
            disabled={cursors.length === 1 || resource.status === 'loading'}
            onClick={() => setCursors(cursors.slice(0, -1))}
          >
            Trang trước
          </Button>
          <Button
            variant="secondary"
            disabled={resource.status !== 'success' || !resource.data?.nextCursor}
            onClick={() => setCursors([...cursors, resource.data.nextCursor])}
          >
            Trang tiếp
          </Button>
        </nav>
      )}
    </section>
  );
}
