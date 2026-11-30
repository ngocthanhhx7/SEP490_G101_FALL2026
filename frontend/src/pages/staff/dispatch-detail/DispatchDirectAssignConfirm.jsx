import { Button } from '../../../components/ui/index.js';
import {
  RANKING_STATUS_LABELS,
  employmentLabel,
  formatSafeTime,
  formatScore,
  unavailableReasonLabel
} from '../../../utils/dispatch-format.js';

const timeFormatter = new Intl.DateTimeFormat('vi-VN', {
  timeZone: 'Asia/Ho_Chi_Minh',
  hour: '2-digit',
  minute: '2-digit',
  day: '2-digit',
  month: '2-digit'
});

export function DispatchDirectAssignConfirm({ open, candidate, row, busy, onCancel, onConfirm }) {
  if (!open || !candidate) return null;
  const ranking = candidate.ranking;
  const isScored = ranking?.status === 'SCORED';
  const startLabel = formatSafeTime(timeFormatter, row?.startAt);
  const endLabel = formatSafeTime(timeFormatter, row?.endAt);
  const timeRange = startLabel && endLabel ? `${startLabel} – ${endLabel}` : (startLabel || endLabel);
  return <div className="ddw-confirm-backdrop" role="presentation">
    <div className="ddw-confirm-card" role="alertdialog" aria-modal="true" aria-labelledby="ddw-direct-confirm-title">
      <h3 id="ddw-direct-confirm-title">Xác nhận giao buổi trực tiếp</h3>
      <p>
        Hệ thống sẽ giao thẳng buổi chăm sóc này cho nhân viên đã chọn mà không gửi lời mời chờ phản hồi.
        Nếu đang có lời mời mở ở buổi này, các lời mời đó sẽ tự động đóng.
      </p>
      <dl>
        <div>
          <dt>Người chăm sóc</dt>
          <dd>{candidate.displayName ?? 'Người chăm sóc'}</dd>
        </div>
        <div>
          <dt>Hợp đồng & khung giờ</dt>
          <dd>{employmentLabel(candidate)} · Trong giờ đăng ký</dd>
        </div>
        {row?.serviceName && <div>
          <dt>Dịch vụ</dt>
          <dd>{row.serviceDisplayName || row.serviceName}</dd>
        </div>}
        {timeRange && <div>
          <dt>Thời gian</dt>
          <dd>{timeRange}</dd>
        </div>}
        <div>
          <dt>Điểm đánh giá</dt>
          <dd>
            {isScored
              ? `${formatScore(ranking.score)} / 100 (Hạng #${ranking.rank ?? '—'})`
              : `${RANKING_STATUS_LABELS[ranking?.status] ?? 'Chưa tính được'} · ${unavailableReasonLabel(ranking?.unavailableReason)}`}
          </dd>
        </div>
      </dl>
      <div className="ddw-confirm-actions">
        <Button variant="secondary" disabled={busy} onClick={onCancel}>Hủy</Button>
        <Button variant="primary" loading={busy} loadingLabel="Đang giao buổi…" onClick={onConfirm}>Xác nhận giao buổi</Button>
      </div>
    </div>
  </div>;
}
