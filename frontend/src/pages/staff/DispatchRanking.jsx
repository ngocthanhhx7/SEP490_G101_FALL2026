import { useState } from 'react';
import { formatSafeTime } from '../../utils/dispatch-format.js';

const factorLabel = {
  fit: 'Phù hợp dịch vụ',
  travel: 'Di chuyển',
  quality: 'Chất lượng',
  reliability: 'Độ tin cậy',
  workload: 'Khối lượng công việc',
};

const offerLabel = {
  PENDING: 'Chờ phản hồi',
  ACCEPTED: 'Đã nhận',
  DECLINED: 'Đã từ chối',
  EXPIRED: 'Hết hạn',
  REVOKED: 'Đã thu hồi',
};

const points = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 1 });
const dateTime = new Intl.DateTimeFormat('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', dateStyle: 'short', timeStyle: 'short' });
const offerStatusText = offer => {
  const label = offerLabel[offer?.state];
  if (offer?.state === 'PENDING') {
    const deadlineText = formatSafeTime(dateTime, offer.deadline);
    if (deadlineText) return `${label} đến ${deadlineText}`;
  }
  return label;
};

export function DispatchRanking({ ranking, latestOffers = [], loading, failed, onRetry }) {
  const [expanded, setExpanded] = useState(() => ({}));
  const invited = new Set(ranking?.candidates.filter(candidate => candidate.invited).map(candidate => candidate.sitterId));
  const automatic = new Map(latestOffers.filter(offer => offer.offeredAt === ranking?.at && invited.has(offer.sitterId))
    .map(offer => [offer.sitterId, offer]));
  const additional = [...new Map(latestOffers.filter(offer => !automatic.has(offer.sitterId)).map(offer => [offer.sitterId, offer])).values()];
  const rankingAtText = formatSafeTime(dateTime, ranking?.at);
  return <section className="dispatch-ranking ddw-panel" aria-label="Điểm và lời mời điều phối">
    {ranking && <>
      <div className="ddw-score-panel__head">
        <h3>Xếp hạng tự động gần nhất</h3>
        <span className="ddw-badge ddw-badge--muted">
          {ranking.policyVersion ? `Bản ghi lịch sử · Chính sách v${ranking.policyVersion}` : 'Bản ghi lịch sử'}
        </span>
      </div>
      <p>{ranking.eligibleCount} người phù hợp · {ranking.invitedCount} lời mời đã gửi</p>
      <p className="ops-muted">
        {rankingAtText ? `${rankingAtText} · ` : ''}Mục tiêu đợt này là {ranking.minimumRequested} người
      </p>
      {ranking.invitedCount === 0 && <p>Chưa đủ người phù hợp để gửi đợt mời tự động.</p>}
      <ol className="dispatch-ranking-list">
        {ranking.candidates.map(candidate => {
          const isOpen = Boolean(expanded[candidate.sitterId]);
          return <li key={candidate.sitterId}>
            <div className="dispatch-ranking-row">
              <span><strong>{candidate.displayName ?? 'Người chăm sóc'}</strong><small>
                {offerStatusText(automatic.get(candidate.sitterId)) ?? (candidate.invited ? 'Đã gửi lời mời' : 'Chưa mời trong đợt này')}
              </small></span>
              <strong>{candidate.score === null ? 'Chưa có điểm' : `${points.format(candidate.score)} / 100`}</strong>
            </div>
            {candidate.breakdown?.length > 0 && <div>
              <button
                type="button"
                className="ddw-btn-toggle"
                aria-expanded={isOpen}
                onClick={() => setExpanded(prev => ({ ...prev, [candidate.sitterId]: !prev[candidate.sitterId] }))}
              >
                Chi tiết điểm
              </button>
              {isOpen && <dl>{candidate.breakdown.map(factor => <div key={factor.key}>
                <dt>{factorLabel[factor.key]}</dt>
                <dd>{points.format(factor.points)} / {points.format(factor.maximum)}</dd>
              </div>)}</dl>}
            </div>}
          </li>;
        })}
      </ol>
    </>}
    {additional.length > 0 && <>
      <h3>{ranking ? 'Lời mời ngoài đợt xếp hạng' : 'Lời mời gần nhất'}</h3>
      {!ranking && <p>Đợt này chưa có điểm được lưu.</p>}
      <ul className="dispatch-ranking-list">
        {additional.map(offer => <li key={offer.sitterId} className="dispatch-ranking-row">
          <strong>{offer.displayName ?? 'Người chăm sóc'}</strong><span>{offerStatusText(offer) ?? 'Chưa rõ trạng thái'}</span>
        </li>)}
      </ul>
    </>}
    {!ranking && !latestOffers.length && !failed && <p>{loading ? 'Đang tải điểm điều phối…' : 'Chưa có kết quả xếp hạng được lưu cho ca này.'}</p>}
    {failed && <p role="alert">Chưa tải được điểm và lời mời. <button type="button" onClick={onRetry}>Thử lại</button></p>}
  </section>;
}
