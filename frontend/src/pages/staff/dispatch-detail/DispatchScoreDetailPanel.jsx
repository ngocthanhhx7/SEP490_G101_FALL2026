import { useState } from 'react';
import { Button } from '../../../components/ui/index.js';
import {
  CONFIDENCE_LABELS,
  FACTOR_METADATA,
  MODE_LABELS,
  RANKING_STATUS_LABELS,
  dispatchActionLabel,
  employmentLabel,
  formatDecimal,
  formatFactorInputs,
  formatSafeTime,
  formatScore,
  unavailableReasonLabel
} from '../../../utils/dispatch-format.js';

const timeFormatter = new Intl.DateTimeFormat('vi-VN', {
  timeZone: 'Asia/Ho_Chi_Minh',
  hour: '2-digit',
  minute: '2-digit',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric'
});

function statusToneClass(status) {
  if (status === 'SCORED') return 'ddw-badge ddw-badge--success';
  if (status === 'UNAVAILABLE' || status === 'FALLBACK') return 'ddw-badge ddw-badge--warning';
  return 'ddw-badge ddw-badge--muted';
}

export function DispatchScoreDetailPanel({ candidate, evaluation, hasRequestedSitter = false, onBackToList, compact = false }) {
  const [expandedFactors, setExpandedFactors] = useState(() => ({}));
  if (!candidate) {
    return <aside className="ddw-score-panel" aria-label="Chi tiết đánh giá ứng viên">
      <p>Chọn một ứng viên ở danh sách và bấm <strong>Xem chi tiết</strong> để xem phân tích 5 tiêu chí, dữ liệu gốc và lý do điều kiện.</p>
    </aside>;
  }
  const ranking = candidate.ranking ?? {};
  const eligibility = candidate.eligibility ?? {};
  const status = ranking.status ?? 'NOT_EVALUATED';
  const isScored = status === 'SCORED';
  const evalMode = eligibility.mode ?? evaluation?.mode ?? 'MANUAL';
  const evaluatedAt = ranking.evaluatedAt ?? evaluation?.evaluatedAt;
  const policyVersion = ranking.policyVersion ?? evaluation?.policyVersion;
  const actionLabel = dispatchActionLabel(candidate, hasRequestedSitter);

  function toggleFactor(key) {
    setExpandedFactors(prev => ({ ...prev, [key]: !prev[key] }));
  }

  return <aside className="ddw-score-panel" aria-label={`Chi tiết điểm của ${candidate.displayName ?? 'Người chăm sóc'}`}>
    {compact && onBackToList && (
      <div>
        <Button variant="secondary" onClick={onBackToList}>Quay lại danh sách</Button>
      </div>
    )}
    <div className="ddw-score-panel__head">
      <div>
        <h4>{candidate.displayName ?? 'Người chăm sóc'}</h4>
        <div className="ddw-candidate-sub">
          {employmentLabel(candidate)} · {actionLabel}
        </div>
      </div>
      <span className={statusToneClass(status)}>{RANKING_STATUS_LABELS[status] ?? status}</span>
    </div>

    <div className="ddw-score-hero">
      <div>
        <div className="ddw-score-hero__number">
          {isScored ? `${formatScore(ranking.score)} / 100` : 'Chưa tính được điểm'}
        </div>
        <div className="ddw-candidate-sub">
          {isScored
            ? `Thứ hạng #${ranking.rank ?? '—'} trong nhóm đã chấm điểm`
            : unavailableReasonLabel(ranking.unavailableReason)}
        </div>
      </div>
      {ranking.confidence && (
        <span className={ranking.confidence === 'ESTABLISHED' ? 'ddw-badge ddw-badge--success' : 'ddw-badge ddw-badge--warning'}>
          {CONFIDENCE_LABELS[ranking.confidence] ?? ranking.confidence}
        </span>
      )}
    </div>

    <dl className="ddw-meta-grid">
      <div>
        <dt>Chế độ kiểm tra</dt>
        <dd>{MODE_LABELS[evalMode] ?? evalMode}</dd>
      </div>
      <div>
        <dt>Điều kiện nhận ca</dt>
        <dd>
          {eligibility.eligible === false
            ? 'Chưa đạt điều kiện'
            : `Đạt (${actionLabel})`}
        </dd>
      </div>
      <div>
        <dt>Chính sách trọng số</dt>
        <dd>
          {policyVersion ? `Chính sách v${policyVersion}` : 'Chưa áp dụng chấm điểm'}
          {' · '}Chấm điểm trọng số (không dùng mô hình ML)
        </dd>
      </div>
      <div>
        <dt>Thời điểm & ngữ cảnh ca</dt>
        <dd>
          {formatSafeTime(timeFormatter, evaluatedAt, '—')}
          {evaluation?.visitVersion !== undefined ? ` · Phiên bản v${evaluation.visitVersion}` : ''}
        </dd>
      </div>
    </dl>

    <p className="ddw-candidate-sub">
      Điểm phù hợp chỉ dùng để sắp xếp gợi ý; điểm cao không bao giờ thay thế điều kiện bắt buộc về hợp đồng, năng lực hay lịch trống.
    </p>

    {isScored && Array.isArray(ranking.breakdown) && ranking.breakdown.length > 0 ? (
      <ul className="ddw-factor-list" aria-label="Bảng phân tích 5 tiêu chí">
        {ranking.breakdown.map(factor => {
          const meta = FACTOR_METADATA[factor.key] ?? { label: factor.key, formula: '' };
          const maxWeight = Number(factor.weight ?? factor.maximum ?? 0);
          const pct = maxWeight > 0 ? Math.max(0, Math.min(100, (Number(factor.points ?? 0) / maxWeight) * 100)) : 0;
          const open = Boolean(expandedFactors[factor.key]);
          const inputRows = formatFactorInputs(factor.key, ranking.inputs);
          const statsAsOfText = formatSafeTime(timeFormatter, ranking.inputs?.statisticsAsOf);
          return <li key={factor.key} className="ddw-factor-card">
            <div className="ddw-factor-card__top">
              <strong>{meta.label}</strong>
              <strong>{formatScore(factor.points)} / {formatScore(maxWeight)}</strong>
            </div>
            <div className="ddw-score-bar" aria-hidden="true">
              <span style={{ width: `${pct.toFixed(1)}%` }} />
            </div>
            <div className="ddw-factor-card__nums">
              <span>Giá trị chuẩn hóa: {formatDecimal(factor.normalized)} · Trọng số: {formatScore(maxWeight)}%</span>
              <button type="button" className="ddw-btn-toggle" aria-expanded={open} onClick={() => toggleFactor(factor.key)}>
                {open ? 'Thu gọn' : 'Công thức & dữ liệu'}
              </button>
            </div>
            {open && <div className="ddw-factor-details">
              {meta.formula && <div><strong>Công thức:</strong> {meta.formula}</div>}
              {factor.explanation && <div><strong>Giải thích backend:</strong> {factor.explanation}</div>}
              {inputRows.length > 0 && <ul>
                {inputRows.map((line, idx) => <li key={idx}>{line}</li>)}
              </ul>}
              {statsAsOfText && (
                <div className="ddw-candidate-sub">
                  Nguồn: {ranking.inputs.statisticsSource ?? 'VERIFIED_VISIT_OUTCOMES'} · Đối soát đến {statsAsOfText}
                </div>
              )}
            </div>}
          </li>;
        })}
      </ul>
    ) : (
      <div className="ddw-panel">
        <strong>Trạng thái chấm điểm: {RANKING_STATUS_LABELS[status] ?? status}</strong>
        <p className="ddw-candidate-sub">
          {unavailableReasonLabel(ranking.unavailableReason)}. Ứng viên vẫn hợp lệ để lựa chọn theo quy tắc {MODE_LABELS[evalMode] ?? evalMode}; hệ thống không biến điểm thiếu thành 0.
        </p>
      </div>
    )}
  </aside>;
}
