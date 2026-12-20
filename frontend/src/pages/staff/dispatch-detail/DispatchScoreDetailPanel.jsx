import { useState } from 'react';
import { Button } from '../../../components/ui/index.js';
import {
  CONFIDENCE_LABELS,
  FACTOR_METADATA,
  factorFormula,
  MODE_LABELS,
  RANKING_STATUS_LABELS,
  dispatchActionLabel,
  employmentLabel,
  formatDecimal,
  formatDispatchDateTime,
  formatFactorInputs,
  formatScore,
  summarizeCandidateStrengths,
  unavailableReasonLabel
} from '../../../utils/dispatch-format.js';

function statusToneClass(status) {
  if (status === 'SCORED') return 'ddw-badge ddw-badge--success';
  if (status === 'UNAVAILABLE' || status === 'FALLBACK') return 'ddw-badge ddw-badge--warning';
  return 'ddw-badge ddw-badge--muted';
}

export function DispatchScoreDetailPanel({
  candidate,
  evaluation,
  hasRequestedSitter = false,
  selected = false,
  disabled = false,
  onSelect,
  onBackToList,
  compact = false
}) {
  const [calcOpen, setCalcOpen] = useState(false);
  const [expandedFactors, setExpandedFactors] = useState(() => ({}));
  if (!candidate) {
    return <aside className="ddw-score-panel" aria-label="Chi tiết đánh giá người chăm sóc">
      <p>Chọn một người chăm sóc ở danh sách để xem đánh giá từng tiêu chí và lý do điều kiện.</p>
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
  const takeaways = summarizeCandidateStrengths(candidate);

  function toggleFactor(key) {
    setExpandedFactors(prev => ({ ...prev, [key]: !prev[key] }));
  }

  return <aside className="ddw-score-panel" aria-label={`Chi tiết điểm của ${candidate.displayName ?? 'Người chăm sóc'}`}>
    {compact && onBackToList && (
      <div className="ddw-score-panel__nav">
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
      <div className="ddw-score-panel__head-actions">
        <span className={statusToneClass(status)}>{RANKING_STATUS_LABELS[status] ?? status}</span>
        {onSelect && (
          selected
            ? <span className="ddw-badge ddw-badge--selected">Đã chọn</span>
            : <Button variant="primary" className="ddw-select-person-btn" disabled={disabled} onClick={() => onSelect(candidate.sitterId)}>Chọn người này</Button>
        )}
      </div>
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

    {takeaways.length > 0 && (
      <ul className="ddw-strength-list" aria-label="Tóm tắt điểm nổi bật">
        {takeaways.map((text, index) => <li key={index}>{text}</li>)}
      </ul>
    )}

    {isScored && Array.isArray(ranking.breakdown) && ranking.breakdown.length > 0 ? (
      <ul className="ddw-factor-list" aria-label={`Bảng phân tích ${ranking.breakdown.length} tiêu chí`}>
        {ranking.breakdown.map(factor => {
          const meta = FACTOR_METADATA[factor.key] ?? { label: factor.key, formula: '' };
          const maxWeight = Number(factor.weight ?? factor.maximum ?? 0);
          const points = Number(factor.points ?? 0);
          const pct = maxWeight > 0 ? Math.max(0, Math.min(100, (points / maxWeight) * 100)) : 0;
          return <li key={factor.key} className="ddw-factor-card">
            <div className="ddw-factor-card__top">
              <strong>{meta.label}</strong>
              <strong>{formatScore(factor.points)} / {formatScore(maxWeight)}</strong>
            </div>
            <div className="ddw-score-bar" aria-hidden="true">
              <span style={{ width: `${pct.toFixed(1)}%` }} />
            </div>
            {factor.key === 'fit' && points === 0 && (
              <p className="ddw-candidate-sub ddw-factor-note">
                Đã đạt điều kiện dịch vụ & thú cưng; điểm 0 vì chưa có lượt hoàn thành trước đây.
              </p>
            )}
          </li>;
        })}
      </ul>
    ) : (
      <div className="ddw-panel">
        <strong>Trạng thái chấm điểm: {RANKING_STATUS_LABELS[status] ?? status}</strong>
        <p className="ddw-candidate-sub">
          {unavailableReasonLabel(ranking.unavailableReason)}. Người chăm sóc vẫn hợp lệ để lựa chọn theo quy tắc {MODE_LABELS[evalMode] ?? evalMode}; hệ thống không biến điểm thiếu thành 0.
        </p>
      </div>
    )}

    <div className="ddw-calc-section">
      <button
        type="button"
        className="ddw-btn-toggle ddw-calc-toggle"
        aria-expanded={calcOpen}
        onClick={() => setCalcOpen(value => !value)}
      >
        <span>Cách tính điểm</span>
        <span className="ddw-badge ddw-badge--muted" aria-hidden="true">{calcOpen ? 'Thu gọn' : 'Xem chi tiết'}</span>
      </button>

      {calcOpen && (
        <div className="ddw-calc-body">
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
                {formatDispatchDateTime(evaluatedAt, '—')}
                {evaluation?.visitVersion !== undefined ? ` · Phiên bản v${evaluation.visitVersion}` : ''}
              </dd>
            </div>
          </dl>

          <p className="ddw-candidate-sub">
            Điểm phù hợp chỉ dùng để sắp xếp gợi ý; điểm cao không bao giờ thay thế điều kiện bắt buộc về hợp đồng, năng lực hay lịch trống.
          </p>

          {isScored && Array.isArray(ranking.breakdown) && ranking.breakdown.length > 0 && (
            <ul className="ddw-factor-list" aria-label={`Thông số kỹ thuật ${ranking.breakdown.length} tiêu chí`}>
              {ranking.breakdown.map(factor => {
                const meta = FACTOR_METADATA[factor.key] ?? { label: factor.key, formula: '' };
                const maxWeight = Number(factor.weight ?? factor.maximum ?? 0);
                const open = Boolean(expandedFactors[factor.key]);
                const formula = factorFormula(factor.key, ranking.breakdown.length === 7);
                const inputRows = formatFactorInputs(factor.key, ranking.inputs);
                const statsAsOfText = formatDispatchDateTime(ranking.inputs?.statisticsAsOf);
                return <li key={factor.key} className="ddw-factor-card">
                  <div className="ddw-factor-card__top">
                    <strong>{meta.label}</strong>
                    <strong>{formatScore(factor.points)} / {formatScore(maxWeight)}</strong>
                  </div>
                  <div className="ddw-factor-card__nums">
                    <span>Giá trị chuẩn hóa: {formatDecimal(factor.normalized)} · Trọng số: {formatScore(maxWeight)}%</span>
                    <button type="button" className="ddw-btn-toggle" aria-expanded={open} onClick={() => toggleFactor(factor.key)}>
                      {open ? 'Thu gọn' : 'Công thức & dữ liệu'}
                    </button>
                  </div>
                  {open && <div className="ddw-factor-details">
                    {formula && <div><strong>Công thức:</strong> {formula}</div>}
                    {factor.explanation && <div><strong>Giải thích hệ thống:</strong> {factor.explanation}</div>}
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
          )}
        </div>
      )}
    </div>
  </aside>;
}
