import { Link } from 'react-router-dom';
import { Button } from '../ui/index.js';
import './complaint-workspace.css';

export function ComplaintHeading({ id, isAdmin, product = false }) {
  const guidance = product
    ? (isAdmin ? 'Duyệt đổi hàng, hoàn tiền hoặc từ chối sau khi nhân viên bán hàng kiểm tra.'
      : 'Kiểm tra đơn hàng và ảnh, gửi kết quả cho quản trị viên và xác nhận khi đã gửi hàng đổi.')
    : (isAdmin ? 'Xử lý khiếu nại dịch vụ và quyết định các hồ sơ được chuyển lên quản trị.'
      : 'Kiểm tra buổi chăm sóc, phản hồi khách và gửi đề xuất hoàn tiền cho quản trị viên duyệt.');
  return <header className="complaint-heading">
    <h1 id={id}>{isAdmin ? 'Khiếu nại' : product ? 'Khiếu nại sản phẩm' : 'Khiếu nại dịch vụ'}</h1>
    {isAdmin && <nav aria-label="Loại khiếu nại">
      <Link to="/admin/complaints" aria-current={!product ? 'page' : undefined}>Dịch vụ</Link>
      <Link to="/admin/faulty-product-claims" aria-current={product ? 'page' : undefined}>Sản phẩm</Link>
    </nav>}
    <p>{guidance}</p>
  </header>;
}

export function EmptyComplaints({ tabs, current, counts, changeTab, children }) {
  const next = tabs.find(([key]) => key !== current && counts?.[key] > 0);
  return <div className="complaint-empty">
    <p>{children}</p>
    {next && <Button type="button" variant="secondary" onClick={() => changeTab(next[0])}>
      Xem {next[1].toLowerCase()} ({counts[next[0]]})
    </Button>}
  </div>;
}
