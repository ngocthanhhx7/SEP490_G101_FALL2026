import { AlertTriangle, ArrowRight, Package, ShieldAlert, Store, Undo2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Button, Notice } from '../../components/ui/index.js';
import { useApiResource } from '../../hooks/useApiResource.js';
import { readSaleStaffDashboard } from '../../services/sale-staff-dashboard-api.js';
import { formatOrderDateTime } from '../../utils/product-format.js';
import '../../styles/workspaces.css';
import './sale-staff-dashboard.css';

const CARDS = [
  { key: 'PREPARE', label: 'Đơn cần chuẩn bị', to: '/admin/product-orders?tab=PREPARE', linkLabel: 'Mở Đơn hàng', Icon: Package },
  { key: 'AWAITING_PICKUP', label: 'Đơn chờ khách đến lấy', to: '/admin/product-orders?tab=AWAITING_PICKUP', linkLabel: 'Mở Đơn hàng', Icon: Store },
  { key: 'RETURNING', label: 'Kiện hoàn về cần kiểm', to: '/admin/product-orders?tab=RETURNING', linkLabel: 'Mở Đơn hàng', Icon: Undo2 },
  { key: 'CLAIMS_TO_CHECK', label: 'Báo lỗi cần kiểm tra', to: '/admin/faulty-product-claims?tab=WAITING_CHECK', linkLabel: 'Mở Khiếu nại sản phẩm', Icon: ShieldAlert },
  { key: 'LOW_STOCK', label: 'Sản phẩm sắp hết hàng', to: '/admin/stock?tab=LOW_STOCK', linkLabel: 'Mở Tồn kho', Icon: AlertTriangle }
];
const ACTIONS = {
  ORDER_PREPARE: { label: 'Chuẩn bị đơn', status: 'Cần chuẩn bị', tab: 'PREPARE' },
  ORDER_PICKUP: { label: 'Giao đơn tại cửa hàng', status: 'Chờ khách lấy', tab: 'AWAITING_PICKUP' },
  ORDER_RETURN: { label: 'Kiểm kiện hoàn', status: 'Đang hoàn về', tab: 'RETURNING' },
  CLAIM_CHECK: { label: 'Kiểm tra báo lỗi', status: 'Chờ kiểm tra' }
};

function actionPath(item) {
  if (item.kind === 'CLAIM_CHECK') return `/admin/faulty-product-claims?tab=WAITING_CHECK&claim=${encodeURIComponent(item.id)}`;
  return `/admin/product-orders?tab=${ACTIONS[item.kind].tab}&order=${encodeURIComponent(item.id)}`;
}

function actionTime(item) {
  if (item.kind === 'ORDER_PICKUP') return ['Hạn lấy hàng', item.pickupDeadlineAt];
  // There is no dedicated timestamp for entering BEING_RETURNED yet. updatedAt is only a reference.
  if (item.kind === 'ORDER_RETURN') return ['Cập nhật gần nhất', item.updatedAt];
  if (item.kind === 'CLAIM_CHECK') return ['Ngày khách gửi', item.createdAt];
  return ['Ngày đặt', item.createdAt];
}

function ActionQueue({ items }) {
  return <section className="pwc-sales-dashboard__section" aria-labelledby="sales-actions-title">
    <div className="pwc-sales-dashboard__section-heading"><div><h2 id="sales-actions-title">Cần xử lý tiếp</h2>
      <p>Mở đúng đơn hoặc phiếu để tiếp tục xử lý.</p></div></div>
    {items.length === 0 ? <p className="pwc-sales-dashboard__empty">Hiện chưa có đơn hoặc phiếu chờ xử lý.</p>
      : <div className="pwc-sales-dashboard__table-wrap"><table className="pwc-sales-dashboard__table pwc-sales-dashboard__table--actions">
        <thead><tr><th scope="col">Mã</th><th scope="col">Việc cần làm</th><th scope="col">Thời điểm cần chú ý</th><th scope="col"><span className="pwc-visually-hidden">Thao tác</span></th></tr></thead>
        <tbody>{items.map(item => { const [timeLabel, time] = actionTime(item); return <tr key={`${item.kind}-${item.id}`}>
          <td className="pwc-sales-dashboard__code" data-label="Mã"><strong>{item.code}</strong></td>
          <td className="pwc-sales-dashboard__detail-cell" data-label="Việc cần làm"><span className="pwc-sales-dashboard__cell-primary">{ACTIONS[item.kind].label}</span><small>{ACTIONS[item.kind].status}</small></td>
          <td className="pwc-sales-dashboard__detail-cell" data-label="Thời điểm cần chú ý"><span className="pwc-sales-dashboard__cell-primary">{timeLabel}</span><small className="pwc-sales-dashboard__time-detail"><span>{time ? formatOrderDateTime(time) : 'Chưa ghi nhận'}</span>
            {item.isOverdue && <span className="pwc-sales-dashboard__overdue">Quá hạn lấy hàng</span>}</small></td>
          <td className="pwc-sales-dashboard__action-cell"><Link className="pwc-sales-dashboard__action-link" to={actionPath(item)} aria-label={`Mở ${item.code}`}>
            Mở <ArrowRight size={16} aria-hidden="true" />
          </Link></td>
        </tr>; })}</tbody>
      </table></div>}
  </section>;
}

function LowStockItems({ items }) {
  return <section className="pwc-sales-dashboard__section" aria-labelledby="sales-stock-title">
    <div className="pwc-sales-dashboard__section-heading"><div><h2 id="sales-stock-title">Sản phẩm sắp hết hàng</h2></div>
      <Link className="pwc-sales-dashboard__action-link" to="/admin/stock?tab=LOW_STOCK">
        Mở Tồn kho <ArrowRight size={16} aria-hidden="true" />
      </Link></div>
    {items.length === 0 ? <p className="pwc-sales-dashboard__empty">Không có sản phẩm nào dưới ngưỡng cảnh báo.</p>
      : <div className="pwc-sales-dashboard__table-wrap"><table className="pwc-sales-dashboard__table pwc-sales-dashboard__table--stock">
        <thead><tr><th scope="col">Mã SP</th><th scope="col">Sản phẩm</th><th scope="col">Tồn thực tế</th><th scope="col">Đang giữ</th><th scope="col">Có thể bán</th></tr></thead>
        <tbody>{items.map(item => <tr key={item.id}>
          <td className="pwc-sales-dashboard__code" data-label="Mã SP">{item.code}</td>
          <td className="pwc-sales-dashboard__product-name" data-label="Sản phẩm"><strong>{item.name}</strong></td>
          <td className="pwc-sales-dashboard__stock-metric pwc-sales-dashboard__stock-metric--onhand" data-label="Tồn thực tế">{item.stockOnHand.toLocaleString('vi-VN')}</td>
          <td className="pwc-sales-dashboard__stock-metric pwc-sales-dashboard__stock-metric--held" data-label="Đang giữ">{item.quantityHeld.toLocaleString('vi-VN')}</td>
          <td className="pwc-sales-dashboard__stock-metric pwc-sales-dashboard__stock-metric--available" data-label="Có thể bán"><strong>{item.available.toLocaleString('vi-VN')}</strong></td>
        </tr>)}</tbody>
      </table></div>}
  </section>;
}

export function SaleStaffDashboardPage() {
  const resource = useApiResource(readSaleStaffDashboard);

  return <section className="workspace-page pwc-sales-dashboard">
    <header className="pwc-sales-dashboard__heading">
      <h1>Tổng quan</h1>
      <p>Việc cần làm ở cửa hàng. Bấm vào từng ô để mở danh sách.</p>
    </header>
    {resource.status === 'loading' && <Notice state="loading" title="Đang tải số đơn hàng" />}
    {resource.status === 'forbidden' && <Notice state="forbidden" title="Bạn không có quyền xem tổng quan" />}
    {resource.status === 'error' && <Notice state="error" title="Không thể tải tổng quan"
      action={<Button onClick={resource.retry}>Thử lại</Button>} />}
    {resource.status === 'success' && <>
      <div className="pwc-sales-dashboard__cards">
        {CARDS.map(({ key, label, to, linkLabel, Icon }) => <Link key={key} className="pwc-sales-dashboard__card" to={to}>
          <span className="pwc-sales-dashboard__icon"><Icon size={20} aria-hidden="true" /></span>
          <h2>{label}</h2>
          <span className="pwc-sales-dashboard__count">{resource.data.counts[key].toLocaleString('vi-VN')}</span>
          <span className="pwc-sales-dashboard__link">{linkLabel}<ArrowRight className="pwc-sales-dashboard__link-arrow" size={15} aria-hidden="true" /></span>
        </Link>)}
      </div>
      <ActionQueue items={resource.data.actionQueue} />
      <LowStockItems items={resource.data.lowStockItems} />
    </>}
  </section>;
}
