import { useState } from 'react';
import { History } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Button, Input, Notice } from '../../components/ui/index.js';
import { useApiResource } from '../../hooks/useApiResource.js';
import { bookingDate } from '../../utils/booking-presentation.js';
import './admin-operations.css';

function PolicyForm({ policy, bounds, version, save }) {
  const [noticeHours, setNoticeHours] = useState(String(policy.noticeHours));
  const [maxSpanDays, setMaxSpanDays] = useState(String(policy.maxSpanDays));
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const dirty = Number(noticeHours) !== policy.noticeHours || Number(maxSpanDays) !== policy.maxSpanDays;

  async function submit(event) {
    event.preventDefault();
    if (busy || !dirty) return;
    setBusy(true);
    try {
      await save({ expectedVersion: version, noticeHours: Number(noticeHours), maxSpanDays: Number(maxSpanDays), reason: reason.trim() });
    } finally {
      setBusy(false);
    }
  }
  return <form className="admin-operations__form" onSubmit={submit}>
    <div className="admin-operations__fields">
      <Input required type="number" label="Đặt trước ít nhất (giờ)"
        {...bounds.noticeHours} step={1} value={noticeHours} disabled={busy} onChange={event => setNoticeHours(event.target.value)} />
      <Input required type="number" label="Độ dài tối đa của lịch (ngày)"
        {...bounds.maxSpanDays} step={1} value={maxSpanDays} disabled={busy} onChange={event => setMaxSpanDays(event.target.value)} />
    </div>
    <Input required label="Lý do thay đổi" minLength={3} maxLength={500}
      value={reason} disabled={busy} onChange={event => setReason(event.target.value)} />
    <Button type="submit" loading={busy} disabled={!dirty || reason.trim().length < 3}>Áp dụng cho lịch mới</Button>
  </form>;
}

export function BookingPolicyPage({ api }) {
  const resource = useApiResource(api.bookingPolicy);
  const [feedback, setFeedback] = useState(null);
  const policy = resource.data?.current;

  async function save(body) {
    setFeedback(null);
    try {
      const response = await api.updateBookingPolicy(body);
      if (response.pending || response.data?.version !== body.expectedVersion + 1) {
        setFeedback({ state: 'pending', text: 'Chưa xác nhận được kết quả lưu. Đang tải lại cấu hình.' });
      } else {
        setFeedback({ state: 'success', text: `Đã lưu phiên bản ${response.data.version}.` });
      }
      resource.retry();
    } catch (error) {
      if (error.status === 422) {
        setFeedback({ state: 'error', text: 'Kiểm tra giới hạn và lý do, sau đó lưu lại.' });
        return;
      }
      if (error.code === 'BOOKING_POLICY_STORAGE_NOT_READY') {
        setFeedback({ state: 'error', text: 'Kho cấu hình chưa sẵn sàng. Vui lòng báo người vận hành.' });
        return;
      }
      setFeedback({ state: 'error', text: error.status === 409
        ? 'Cấu hình đã thay đổi. Xem phiên bản mới trước khi lưu lại.'
        : 'Chưa xác nhận được kết quả lưu. Đang tải lại cấu hình.' });
      resource.retry();
    }
  }

  return <section className="admin-operations" aria-labelledby="booking-policy-title">
    <header className="workspace-page-heading">
      <div>
        <h1 id="booking-policy-title">Cấu hình chính sách đặt lịch</h1>
        <p>Giới hạn áp dụng khi khách tạo lịch chăm sóc mới trên website.</p>
      </div>
      <div className="workspace-heading-actions">
        <Link
          className="pwc-button pwc-button--secondary"
          to="/admin/audit-log?module=SYSTEM&resource=booking-policy"
        >
          <History size={16} aria-hidden="true" />
          Xem lịch sử thay đổi
        </Link>
      </div>
    </header>
    {feedback && <Notice state={feedback.state} title={feedback.text} />}
    {resource.status === 'loading' && <Notice state="loading" title="Đang tải chính sách" />}
    {resource.status === 'forbidden' && <Notice state="forbidden" title="Chỉ quản trị viên được xem chính sách này" />}
    {['error', 'pending', 'empty'].includes(resource.status) && <Notice state="error" title="Chưa tải được chính sách"
      action={<Button variant="secondary" onClick={resource.retry}>Thử lại</Button>} />}
    {resource.status === 'success' && policy && <>
      <div className="admin-operations__grid">
        <section className="admin-operations__card">
          <h2>Giới hạn đặt lịch</h2>
          <p>Đang áp dụng <strong>{policy.noticeHours} giờ đặt trước</strong> và <strong>tối đa {policy.maxSpanDays} ngày</strong>.</p>
          <p>{policy.version === 0 ? 'Đang dùng mặc định' : `Phiên bản ${policy.version} · Hiệu lực ${bookingDate(policy.effectiveAt)}`}</p>
          {policy.version === resource.data.latestVersion
            ? <PolicyForm key={policy.version} policy={policy} version={policy.version}
              bounds={resource.data.bounds} save={save} />
            : <Notice state="pending" title="Đang chờ phiên bản mới có hiệu lực"
              action={<Button variant="secondary" onClick={resource.retry}>Tải lại</Button>} />}
        </section>
        <section className="admin-operations__card">
          <h2>Thiết lập liên quan</h2>
          <ul>
            <li><Link to="/admin/service-areas">Phạm vi phục vụ</Link></li>
            <li><Link to="/admin/services">Điều khoản theo dịch vụ</Link></li>
            <li><Link to="/policies">Chính sách công khai</Link></li>
            <li><Link to="/admin/system-settings">Danh mục, phí đón trả và thời hạn báo sản phẩm lỗi</Link></li>
          </ul>
        </section>
      </div>
      <section className="admin-operations__card">
        <div className="admin-audit__event">
          <h2>Phiên bản gần đây</h2>
          <Link
            className="pwc-button pwc-button--secondary"
            to="/admin/audit-log?module=SYSTEM&resource=booking-policy"
          >
            Tra cứu chi tiết trong Nhật ký thao tác
          </Link>
        </div>
        {resource.data.history.length ? <ol className="admin-operations__rows" aria-label="Lịch sử phiên bản">
          {resource.data.history.map(item => <li key={item.version}>
            <div><strong>Phiên bản {item.version}</strong><p>{item.noticeHours} giờ đặt trước · Tối đa {item.maxSpanDays} ngày</p></div>
            <div><p>{item.reason}</p><small>Hiệu lực {bookingDate(item.effectiveAt)}</small></div>
          </li>)}
        </ol> : <p>Chưa có phiên bản thay đổi.</p>}
      </section>
    </>}
  </section>;
}
