import { useCallback } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  CalendarDays,
  ClockAlert,
  ClipboardList,
  MessageSquareWarning,
  RefreshCw,
  Scissors,
  ShoppingBag,
  UserSearch,
  Wallet
} from 'lucide-react';
import { Button, Notice } from '../../components/ui/index.js';
import { useSession } from '../../contexts/SessionContext.jsx';
import { useApiResource } from '../../hooks/useApiResource.js';
import '../../styles/workspaces.css';
import './role-overview-dashboard.css';

const vndFormatter = new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' });
const todayFormatter = new Intl.DateTimeFormat('vi-VN', { dateStyle: 'full', timeZone: 'Asia/Ho_Chi_Minh' });

function formatVnd(value) {
  return Number.isSafeInteger(value) ? vndFormatter.format(value) : '—';
}

function formatCount(value) {
  return Number.isSafeInteger(value) ? value.toLocaleString('vi-VN') : '0';
}

function oldCaseNote(over3DaysCount) {
  return over3DaysCount > 0
    ? `${formatCount(over3DaysCount)} ca tồn đọng quá 3 ngày`
    : 'Không có ca tồn đọng quá 3 ngày';
}

function caseDetailPath(row, kind) {
  if (row.kind === 'INCIDENT') return `/cases/${encodeURIComponent(row.id)}`;
  const base = kind === 'admin' ? '/admin/complaints' : '/staff/complaints';
  return `${base}?complaint=${encodeURIComponent(row.id)}`;
}

function buildStaffTiles(overview) {
  return [
    {
      key: 'visitsToday',
      title: 'Buổi hôm nay',
      value: formatCount(overview.visitsToday),
      note: 'Tổng buổi chăm sóc hôm nay',
      to: '/staff/dispatch?tab=today',
      Icon: CalendarDays
    },
    {
      key: 'shopAppointmentsToday',
      title: 'Lịch tại cửa hàng hôm nay',
      value: formatCount(overview.shopAppointmentsToday),
      note: 'Lịch hẹn tại cửa hàng hôm nay',
      to: '/staff/grooming',
      Icon: Scissors
    },
    {
      key: 'needsAction',
      title: 'Cần xử lý',
      value: formatCount(overview.needsAction),
      note: 'Buổi và yêu cầu cần xử lý',
      to: '/staff/dispatch?tab=needs',
      Icon: ClipboardList
    },
    {
      key: 'lateVisits',
      title: 'Buổi trễ',
      value: formatCount(overview.lateVisits),
      note: 'Chưa check-in sau 15 phút',
      to: '/staff/dispatch?tab=today',
      Icon: ClockAlert,
      alert: overview.lateVisits > 0
    },
    {
      key: 'openIncidents',
      title: 'Sự cố đang mở',
      value: formatCount(overview.openIncidents),
      note: oldCaseNote(overview.openIncidentsOver3Days),
      to: '/incidents',
      Icon: AlertTriangle,
      alert: overview.openIncidentsOver3Days > 0
    },
    {
      key: 'openComplaints',
      title: 'Khiếu nại đang mở',
      value: formatCount(overview.openComplaints),
      note: oldCaseNote(overview.openComplaintsOver3Days),
      to: '/staff/complaints',
      Icon: MessageSquareWarning,
      alert: overview.openComplaintsOver3Days > 0
    }
  ];
}

function buildAdminOperationalTiles(overview) {
  return [
    {
      key: 'visitsToday',
      title: 'Buổi chăm sóc hôm nay',
      value: formatCount(overview.visitsToday),
      note: 'Tính trong ngày hôm nay',
      to: '/staff/dispatch?tab=today',
      Icon: CalendarDays
    },
    {
      key: 'shopAppointmentsToday',
      title: 'Lịch tại cửa hàng hôm nay',
      value: formatCount(overview.shopAppointmentsToday),
      note: 'Lịch hẹn tại cửa hàng hôm nay',
      to: '/staff/grooming',
      Icon: Scissors
    },
    {
      key: 'unassignedVisits',
      title: 'Buổi chưa có người chăm sóc',
      value: formatCount(overview.unassignedVisits),
      note: 'Tất cả buổi sắp tới chờ phân công',
      to: '/staff/dispatch?tab=needs',
      Icon: UserSearch,
      alert: overview.unassignedVisits > 0
    },
    {
      key: 'openIncidents',
      title: 'Sự cố đang mở',
      value: formatCount(overview.openIncidents),
      note: oldCaseNote(overview.openIncidentsOver3Days),
      to: '/incidents',
      Icon: AlertTriangle,
      alert: overview.openIncidentsOver3Days > 0
    },
    {
      key: 'openComplaints',
      title: 'Khiếu nại đang mở',
      value: formatCount(overview.openComplaints),
      note: oldCaseNote(overview.openComplaintsOver3Days),
      to: '/admin/complaints',
      Icon: MessageSquareWarning,
      alert: overview.openComplaintsOver3Days > 0
    }
  ];
}

function buildAdminFinanceTiles(overview) {
  return [
    {
      key: 'serviceRevenueMonthVnd',
      title: 'Doanh thu dịch vụ',
      value: formatVnd(overview.serviceRevenueMonthVnd),
      note: 'Trong tháng đến nay, đã trừ khoản hoàn tiền ghi nhận',
      to: '/admin/reports',
      Icon: Wallet
    },
    {
      key: 'productSalesMonthVnd',
      title: 'Doanh số sản phẩm',
      value: formatVnd(overview.productSalesMonthVnd),
      note: `Trong tháng đến nay (online và tại quầy) · ${formatCount(overview.productSalesMonthUnits)} sản phẩm`,
      to: '/admin/product-orders',
      Icon: ShoppingBag
    }
  ];
}

function OverviewTile({ tile }) {
  const { Icon } = tile;
  return (
    <article className={`pwc-overview__card${tile.alert ? ' pwc-overview__card--alert' : ''}`}>
      <div className="pwc-overview__card-top">
        <span className="pwc-overview__icon">
          <Icon size={20} aria-hidden="true" />
        </span>
        <h2>{tile.title}</h2>
      </div>
      <p className="pwc-overview__value">{tile.value}</p>
      <p className="pwc-overview__note">{tile.note}</p>
      <Link className="pwc-action-link pwc-overview__link" to={tile.to}>
        Xem danh sách <ArrowRight size={15} aria-hidden="true" />
      </Link>
    </article>
  );
}

function OpenOverThreeDaysSection({ items, kind }) {
  return (
    <section className="pwc-overview__section" aria-labelledby="overview-old-cases-title">
      <div className="pwc-overview__section-heading">
        <div>
          <h2 id="overview-old-cases-title">Sự cố và khiếu nại tồn đọng</h2>
          <p>Các sự cố và khiếu nại mở quá 3 ngày cần theo dõi ưu tiên.</p>
        </div>
      </div>
      {items.length === 0 ? (
        <p className="pwc-overview__empty">Không có sự cố hoặc khiếu nại tồn đọng quá 3 ngày.</p>
      ) : (
        <div className="pwc-overview__table-wrap">
          <table className="pwc-overview__table">
            <thead>
              <tr>
                <th scope="col">Ca</th>
                <th scope="col">Khách hàng</th>
                <th scope="col">Lịch đặt</th>
                <th scope="col">Số ngày mở</th>
                <th scope="col">Thao tác</th>
              </tr>
            </thead>
            <tbody>
              {items.map(row => (
                <tr key={`${row.kind}-${row.id}`}>
                  <td>
                    <strong>{row.code}</strong>
                    <small>{row.kind === 'INCIDENT' ? 'Sự cố' : 'Khiếu nại'}</small>
                  </td>
                  <td>{row.customerName || '—'}</td>
                  <td>{row.referenceCode || '—'}</td>
                  <td><span className="pwc-overview__days">{row.openDays} ngày</span></td>
                  <td>
                    <Link className="pwc-action-link pwc-overview__action-link" to={caseDetailPath(row, kind)}>
                      Xem <ArrowRight size={15} aria-hidden="true" />
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function DashboardView({ api, kind }) {
  const load = useCallback(options => api.read(options), [api]);
  const resource = useApiResource(load);
  const data = resource.data;
  const overview = data?.overview ?? null;
  const openOverThreeDays = data?.openOverThreeDays ?? [];
  const heading = kind === 'admin' ? 'Tổng quan quản trị' : 'Tổng quan điều phối';
  const subtitle = kind === 'admin'
    ? `Số liệu hôm nay và tháng hiện tại · ${todayFormatter.format(new Date())}`
    : `Công việc trong ngày và các trường hợp đang mở · ${todayFormatter.format(new Date())}`;

  return (
    <section className="workspace-page pwc-overview" aria-labelledby="overview-page-title">
      <header className="workspace-page-heading pwc-overview__heading">
        <div>
          <h1 id="overview-page-title">{heading}</h1>
          <p>{subtitle}</p>
        </div>
        <Button variant="secondary" onClick={resource.retry} aria-label="Tải lại tổng quan">
          <RefreshCw size={16} aria-hidden="true" />
          Tải lại
        </Button>
      </header>

      {resource.status === 'loading' && <Notice state="loading" title="Đang tải số liệu tổng quan" />}
      {resource.status === 'pending' && <Notice state="pending" title="Chưa có dữ liệu vận hành" />}
      {resource.status === 'forbidden' && <Notice state="forbidden" title="Bạn không có quyền xem dữ liệu này" />}
      {resource.status === 'error' && (
        <Notice
          state="error"
          title="Chưa tải được tổng quan"
          action={<Button variant="secondary" onClick={resource.retry}>Thử lại</Button>}
        />
      )}

      {resource.status === 'success' && overview && (
        <>
          {kind === 'staff' ? (
            <div className="pwc-overview__grid pwc-overview__grid--staff">
              {buildStaffTiles(overview).map(tile => <OverviewTile key={tile.key} tile={tile} />)}
            </div>
          ) : (
            <>
              <div className="pwc-overview__grid pwc-overview__grid--admin">
                {buildAdminOperationalTiles(overview).map(tile => <OverviewTile key={tile.key} tile={tile} />)}
              </div>
              <div className="pwc-overview__grid pwc-overview__grid--finance">
                {buildAdminFinanceTiles(overview).map(tile => <OverviewTile key={tile.key} tile={tile} />)}
              </div>
            </>
          )}

          <OpenOverThreeDaysSection items={openOverThreeDays} kind={kind} />

          <p className="pwc-overview__static-note">
            {kind === 'admin'
              ? <>Chỉ hiển thị số liệu; xem báo cáo theo khoảng thời gian tại trang <Link to="/admin/reports">Báo cáo</Link>.</>
              : 'Chỉ hiển thị số liệu vận hành; không hiển thị biểu đồ.'}
          </p>
        </>
      )}
    </section>
  );
}

export function RoleOverviewDashboard({ api, kind }) {
  const session = useSession();
  const requiredRole = kind === 'admin' ? 'ADMIN' : 'STAFF';
  if (session.status === 'loading' || session.status === 'pending') {
    return <Notice state={session.status} title="Đang kiểm tra phiên" />;
  }
  const allowed = session.status === 'authenticated'
    && (session.user?.roles?.includes(requiredRole)
      || (requiredRole === 'STAFF' && session.user?.roles?.includes('ADMIN')));
  if (!allowed) {
    return <Notice state="forbidden" title="Bạn không có quyền xem dữ liệu này" />;
  }
  return <DashboardView key={`${kind}:${session.user.id}`} api={api} kind={kind} />;
}
