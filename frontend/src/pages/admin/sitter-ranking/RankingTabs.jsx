import { useState } from 'react';
import { LEGACY_FACTORS, M2_ALGORITHM, rankingKeys } from '../../../utils/ranking-factors.js';
import { Button, Dialog, Notice } from '../../../components/ui/index.js';
import { formatOrderDateTime } from '../../../utils/product-format.js';

export const RANKING_LABELS = {
  fit: 'Phù hợp (F)',
  travel: 'Di chuyển (T)',
  quality: 'Chất lượng (Q)',
  reliability: 'Tin cậy (R)',
  workload: 'Khối lượng việc (W)',
  robustness: 'Độ bền của lịch (H)',
  capacityRetention: 'Khả năng nhận thêm ca (C)'
};

export const FACTOR_KEYS = LEGACY_FACTORS;
const numFormat = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2 });

function RankingSampleNotice({ sample }) {
  if (!sample?.outcomes?.truncated && !sample?.profiles?.truncated) return null;
  return (
    <p role="status">
      Chỉ số ca sử dụng {sample.outcomes.count} ca gần nhất trong kỳ và nhóm hồ sơ sử dụng
      {' '}{sample.profiles.count} hồ sơ. Trạng thái lời mời được đếm trong toàn kỳ.
    </p>
  );
}

export function OverviewAndAnalyticsTab({ mode = 'overview', analyticsState, onRetryAnalytics, days, onDaysChange, statusData }) {
  const analytics = analyticsState.data;
  const kpis = analytics?.kpis ?? [];
  const diagnostics = analytics?.diagnostics ?? [];
  const byService = analytics?.byService ?? [];

  return (
    <div className="ai-models__stack">
      {statusData && (
        <section className="ai-models__status">
          <h2>Chính sách xếp hạng phiên bản {statusData.policyVersion}</h2>
          <dl>
            {rankingKeys(statusData.policyWeights).map((key) => (
              <div key={key}>
                <dt>{RANKING_LABELS[key]}</dt>
                <dd>{numFormat.format(statusData.policyWeights[key])}%</dd>
              </div>
            ))}
          </dl>
          {statusData.algorithm === M2_ALGORITHM && <p>
            H đo khả năng giữ lịch khi thời gian đi lại hoặc phục vụ tăng. C đo khả năng nhận thêm ca qua 32 tình huống giả lập.
            Tỷ trọng hiển thị được làm tròn đến hai chữ số thập phân.
          </p>}
          <p>
            Hệ thống kiểm tra toàn bộ điều kiện bắt buộc (hợp đồng, năng lực, lịch trống, vùng phục vụ, thời gian di chuyển) trước khi tính điểm xếp hạng {rankingKeys(statusData.policyWeights).length} thành phần. Trọng số không bao giờ vượt qua điều kiện nhận ca.
          </p>
        </section>
      )}

      <div className="ai-models__toolbar">
        <label className="ai-models__field">
          <span>Khoảng dữ liệu phân tích</span>
          <select className="ai-models__select" value={days} onChange={(e) => onDaysChange(e.target.value)}>
            <option value="30">30 ngày gần đây</option>
            <option value="90">90 ngày gần đây</option>
            <option value="180">180 ngày gần đây</option>
            <option value="all">Toàn bộ lịch sử</option>
          </select>
        </label>
        <Button type="button" variant="secondary" onClick={onRetryAnalytics} disabled={analyticsState.status === 'loading'}>
          Cập nhật số liệu
        </Button>
      </div>

      {analyticsState.status === 'loading' && <Notice state="loading" title="Đang tổng hợp số liệu vận hành từ outcome thực tế…" />}
      {analyticsState.status === 'error' && (
        <Notice state="error" title="Chưa tải được dữ liệu phân tích"
          action={<Button type="button" variant="secondary" onClick={onRetryAnalytics}>Thử lại</Button>}>
          Vui lòng thử lại sau.
        </Notice>
      )}

      {analytics && mode === 'overview' && (
        <>
          <div className="ai-models__kpi-grid">
            {kpis.map((kpi) => (
              <article key={kpi.id} className={`ai-models__kpi-card ai-models__kpi-card--${kpi.status.toLowerCase()}`}>
                <span className="ai-models__kpi-label">{kpi.label}</span>
                <strong className="ai-models__kpi-value">
                  {kpi.value !== null && kpi.value !== undefined ? `${numFormat.format(kpi.value)}${kpi.unit}` : 'N/A'}
                </strong>
                <span className="ai-models__kpi-meta">
                  Mẫu: {kpi.numerator}/{kpi.denominator}
                  {kpi.coverage !== null && kpi.coverage !== undefined ? ` · Độ phủ ${kpi.coverage}%` : ''}
                </span>
                <details className="ai-models__kpi-formula">
                  <summary>Công thức & loại trừ</summary>
                  <p><strong>Công thức:</strong> {kpi.formula}</p>
                  <p><strong>Nguồn:</strong> {kpi.source}</p>
                  <p><strong>Loại trừ:</strong> {kpi.exclusions}</p>
                </details>
              </article>
            ))}
          </div>

          <section className="ai-models__panel">
            <h3>Độ phủ hồ sơ Pet Sitter hoạt động</h3>
            <RankingSampleNotice sample={analytics.sample} />
            <p className="ai-models__muted">
              Hồ sơ đang bật trong mẫu: <strong>{analytics.sitterCoverage.activeProfiles}</strong> · Đủ lịch sử (≥20 ca & ≥10 đánh giá): <strong>{analytics.sitterCoverage.established}</strong> · Lịch sử hạn chế: <strong>{analytics.sitterCoverage.limitedHistory}</strong> · Chưa có outcome trong mẫu: <strong>{analytics.sitterCoverage.zeroOutcomes}</strong>.
            </p>
            <p className="ai-models__muted">Số liệu tính đến {formatOrderDateTime(analytics.asOf)}.</p>
          </section>
        </>
      )}

      {analytics && mode === 'analytics' && (
        <>
          <section className="ai-models__panel">
            <h3>Nhận định định lượng từ dữ liệu vận hành</h3>
            {diagnostics.length === 0 ? (
              <p className="ai-models__muted">
                Chưa phát hiện cảnh báo vượt ngưỡng hoặc số mẫu chưa đủ để kết luận trong cửa sổ {days === 'all' ? 'toàn bộ' : `${days} ngày`}.
              </p>
            ) : (
              <ul className="ai-models__diag-list">
                {diagnostics.map((d) => (
                  <li key={d.id} className={`ai-models__diag ai-models__diag--${d.severity}`}>
                    <strong>{d.title}</strong>
                    <p>{d.evidence}</p>
                    <p><em>Hướng xử lý:</em> {d.recommendation}</p>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="ai-models__panel">
            <h3>Phân tích theo dịch vụ</h3>
            {byService.length === 0 ? (
              <p className="ai-models__muted">Chưa có outcome theo dịch vụ trong khoảng thời gian đã chọn.</p>
            ) : (
              <div className="ai-models__table-wrap">
                <table className="ai-models__table">
                  <thead>
                    <tr>
                      <th>Dịch vụ</th>
                      <th>Hoàn thành</th>
                      <th>Lỗi sitter</th>
                      <th>Miễn trách</th>
                      <th>Đúng giờ</th>
                      <th>Điểm TB</th>
                    </tr>
                  </thead>
                  <tbody>
                    {byService.map((row) => (
                      <tr key={row.serviceId}>
                        <td><strong>{row.serviceName}</strong></td>
                        <td>{row.completed}</td>
                        <td>{row.faults}</td>
                        <td>{row.excused}</td>
                        <td>{row.onTimeRate !== null ? `${row.onTimeRate}%` : 'N/A'}</td>
                        <td>{row.averageRating !== null ? `${row.averageRating}/5 (${row.ratingCount})` : 'N/A'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}

export function WeightsAndFormulaTab({
  draftWeights,
  onWeightChange,
  onResetWeights,
  reason,
  onReasonChange,
  effectiveAt,
  onEffectiveAtChange,
  onSimulate,
  onSaveDraft,
  onSaveApproved,
  busy,
  message,
  error
}) {
  const [qReviews, setQReviews] = useState(5);
  const [qAvg, setQAvg] = useState(3.0);

  const sum = FACTOR_KEYS.reduce((acc, k) => acc + (Number(draftWeights[k]) || 0), 0);
  const validSum = Math.abs(sum - 100) <= 0.0001;
  const smoothedA = (45 + qAvg * qReviews) / (10 + qReviews);
  const featureQ = (smoothedA - 1) / 4;
  const pointsQ = featureQ * (Number(draftWeights.quality) || 0);

  return (
    <div className="ai-models__stack">
      <section className="ai-models__panel">
        <div className="ai-models__panel-head">
          <div>
            <h3>Điều chỉnh trọng số chính sách mới</h3>
            <p className="ai-models__muted">Tổng 5 trọng số bắt buộc bằng đúng 100%. Mọi thay đổi đều tạo phiên bản mới, giữ nguyên lịch sử cũ.</p>
          </div>
          <Button type="button" variant="secondary" onClick={onResetWeights} disabled={busy}>
            Khôi phục theo chính sách hiện hành
          </Button>
        </div>

        <div className="ai-models__weights-editor">
          {FACTOR_KEYS.map((key) => {
            const val = Number(draftWeights[key]) || 0;
            return (
              <div key={key} className="ai-models__weight-row">
                <label htmlFor={`weight-num-${key}`}>{RANKING_LABELS[key]}</label>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={1}
                  aria-label={`Thanh trượt ${RANKING_LABELS[key]}`}
                  value={val}
                  onChange={(e) => onWeightChange(key, Number(e.target.value))}
                />
                <input
                  id={`weight-num-${key}`}
                  type="number"
                  min={0}
                  max={100}
                  step={1}
                  value={val}
                  onChange={(e) => onWeightChange(key, Number(e.target.value))}
                />
              </div>
            );
          })}
        </div>

        <p className={`ai-models__sum ${validSum ? 'is-valid' : 'is-invalid'}`} role="status">
          Tổng trọng số: <strong>{numFormat.format(sum)}%</strong>
          {!validSum && ' — Cần điều chỉnh để tổng bằng đúng 100%.'}
        </p>

        <div className="ai-models__form-grid">
          <label className="ai-models__field">
            <span>Lý do điều chỉnh *</span>
            <textarea
              rows={3}
              maxLength={2000}
              value={reason}
              placeholder="Ghi rõ căn cứ dữ liệu và mục tiêu điều chỉnh chính sách…"
              onChange={(e) => onReasonChange(e.target.value)}
            />
          </label>
          <label className="ai-models__field">
            <span>Thời điểm hiệu lực (giờ Việt Nam)</span>
            <input
              type="datetime-local"
              value={effectiveAt}
              onChange={(e) => onEffectiveAtChange(e.target.value)}
            />
          </label>
        </div>

        {message && <Notice state="success" title={message} />}
        {error && <Notice state="error" title={error} />}

        <div className="ai-models__actions">
          <Button type="button" variant="secondary" disabled={!validSum || busy} onClick={onSimulate}>
            Chạy mô phỏng tác động
          </Button>
          <Button type="button" variant="secondary" disabled={!validSum || busy || !reason.trim()} onClick={onSaveDraft}>
            Lưu bản nháp
          </Button>
          <Button type="button" variant="primary" disabled={!validSum || busy || !reason.trim()} onClick={onSaveApproved}>
            Phê duyệt & áp dụng
          </Button>
        </div>
      </section>

      <section className="ai-models__panel">
        <h3>Giải thích công thức tính điểm thực tế (scoring.service.js)</h3>
        <p className="ai-models__muted">
          <code>S = wF·F + wT·T + wQ·Q + wR·R + wW·W</code> (chỉ áp dụng cho ứng viên đã vượt qua tất cả hard gates).
        </p>
        <ul className="ai-models__formula-list">
          <li><strong>F — Phù hợp:</strong> <code>(20·E + 10·H) / 30</code>, với <code>E = min(1, similarVisits / 20)</code> và <code>H = min(1, min(historyCounts) / 5)</code>. Lấy thú cưng có ít lịch sử nhất để bảo vệ trải nghiệm cho bé mới.</li>
          <li><strong>T — Di chuyển:</strong> <code>max(0, 1 − extraTravelMinutes / 60)</code> theo thời lượng tuyến OSRM thực tế khi chèn lịch.</li>
          <li><strong>Q — Chất lượng:</strong> <code>(A − 1) / 4</code>, với điểm làm mượt Bayes <code>A = (45 + ratingSum) / (10 + ratingCount)</code> (prior 4,5★ × 10 lượt giả định; không hiển thị A làm sao công khai).</li>
          <li><strong>R — Tin cậy:</strong> <code>0,6·C + 0,4·P</code>, với <code>C = (19 + completed) / (20 + completed + faults)</code> và <code>P = (9 + onTime) / (10 + onTime + late)</code> (90 ngày gần nhất; miễn trừ EXCUSED và không phạt từ chối offer).</li>
          <li><strong>W — Khối lượng việc:</strong> <code>max(0, 1 − busyMinutes / 480)</code> trên tổng phút phục vụ, di chuyển, đệm và nghỉ trong ngày.</li>
          <li><strong>Độ đầy đủ lịch sử:</strong> <code>ESTABLISHED</code> khi <code>completed ≥ 20 && ratingCount ≥ 10</code>; ngược lại là <code>LIMITED_HISTORY</code> (không phải khoảng tin cậy thống kê).</li>
        </ul>

        <div className="ai-models__sensitivity-box">
          <h4>Công cụ kiểm tra độ nhạy điểm Q (Bayesian prior 4,5★ / 10 lượt)</h4>
          <div className="ai-models__sensitivity-inputs">
            <label>
              <span>Số lượt đánh giá: {qReviews}</span>
              <input type="range" min={0} max={50} value={qReviews} onChange={(e) => setQReviews(Number(e.target.value))} />
            </label>
            <label>
              <span>Điểm công khai TB: {qAvg.toFixed(1)}★</span>
              <input type="range" min={1} max={5} step={0.1} value={qAvg} onChange={(e) => setQAvg(Number(e.target.value))} />
            </label>
          </div>
          <p className="ai-models__muted">
            Sao công khai: <strong>{qReviews > 0 ? `${qAvg.toFixed(1)}/5` : 'Chưa có'}</strong> · Điểm làm mượt A: <strong>{smoothedA.toFixed(2)}/5</strong> · Đặc trưng Q: <strong>{featureQ.toFixed(3)}</strong> · Đóng góp vào tổng điểm (với wQ = {draftWeights.quality}%): <strong>{pointsQ.toFixed(2)}/{draftWeights.quality}</strong>.
          </p>
        </div>
      </section>
    </div>
  );
}

export function SimulationTab({ simState, onRunSimulation, extraTravel, onExtraTravelChange, busyMinutes, onBusyMinutesChange, draftWeights }) {
  const sim = simState.data;
  const sum = FACTOR_KEYS.reduce((acc, k) => acc + (Number(draftWeights[k]) || 0), 0);
  const validSum = Math.abs(sum - 100) <= 0.0001;

  return (
    <div className="ai-models__stack">
      <section className="ai-models__panel">
        <h3>Mô phỏng xếp hạng (Read-only Sandbox)</h3>
        <p className="ai-models__muted">
          Chạy trực tiếp trên bộ công thức backend <code>scoreSitter()</code> với dữ liệu outcome 180/90 ngày của sitter đang hoạt động. Không ghi thay đổi vào booking, visit hay lời mời.
        </p>

        <div className="ai-models__toolbar">
          <label className="ai-models__field">
            <span>Phút di chuyển tăng thêm giả định</span>
            <input type="number" min={0} max={300} value={extraTravel} onChange={(e) => onExtraTravelChange(Number(e.target.value))} />
          </label>
          <label className="ai-models__field">
            <span>Tổng phút bận trong ngày giả định</span>
            <input type="number" min={0} max={480} value={busyMinutes} onChange={(e) => onBusyMinutesChange(Number(e.target.value))} />
          </label>
          <Button type="button" variant="primary" disabled={!validSum || simState.status === 'loading'} onClick={onRunSimulation}>
            Chạy mô phỏng trên tập sitter hiện hành
          </Button>
        </div>

        {simState.status === 'loading' && <Notice state="loading" title="Đang chạy mô phỏng xếp hạng…" />}
        {simState.status === 'error' && <Notice state="error" title="Chưa chạy được mô phỏng" />}
      </section>

      {sim && (
        <section className="ai-models__panel">
          <Notice state="info" title="Giới hạn diễn giải mô phỏng">
            {sim.disclaimer}
          </Notice>

          <p className="ai-models__muted">
            So sánh chính sách hiện hành (v{sim.baselinePolicy?.version ?? 'Mặc định'}) với bộ trọng số đề xuất · Số sitter: <strong>{sim.summary.cohortSize}</strong> · Đổi top 1: <strong>{sim.summary.top1Changed ? 'Có' : 'Không'}</strong> · Độ lệch điểm TB: <strong>{sim.summary.avgAbsScoreDelta}</strong>.
          </p>

          <div className="ai-models__table-wrap">
            <table className="ai-models__table">
              <thead>
                <tr>
                  <th>Sitter</th>
                  <th>Hạng trước → sau</th>
                  <th>Chênh lệch</th>
                  <th>Điểm trước → sau</th>
                  <th>Độ đầy đủ</th>
                  <th>Lượt / Sao</th>
                </tr>
              </thead>
              <tbody>
                {sim.candidates.map((row) => (
                  <tr key={row.sitterId}>
                    <td><strong>{row.displayName}</strong></td>
                    <td>#{row.rankBefore} → #{row.rankAfter}</td>
                    <td>
                      {row.rankDelta > 0 ? `+${row.rankDelta} ▲` : row.rankDelta < 0 ? `${row.rankDelta} ▼` : '0 —'}
                    </td>
                    <td>
                      {row.scoreBefore} → <strong>{row.scoreAfter}</strong> ({row.scoreDelta >= 0 ? `+${row.scoreDelta}` : row.scoreDelta})
                    </td>
                    <td>{row.confidence === 'ESTABLISHED' ? 'Đủ lịch sử' : 'Lịch sử hạn chế'}</td>
                    <td>
                      {row.stats?.completed ?? 0} ca · {row.publicRating !== null ? `${row.publicRating}★ (${row.ratingCount})` : 'Chưa có sao'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}

export function DataQualityTab({ analyticsState, onRetryAnalytics }) {
  const dq = analyticsState.data?.dataQuality;
  return (
    <div className="ai-models__stack">
      {analyticsState.status === 'loading' && <Notice state="loading" title="Đang kiểm tra chất lượng dữ liệu…" />}
      {analyticsState.status === 'error' && (
        <Notice state="error" title="Chưa tải được báo cáo chất lượng dữ liệu"
          action={<Button type="button" variant="secondary" onClick={onRetryAnalytics}>Thử lại</Button>} />
      )}
      {dq && (
        <>
          <div className="ai-models__kpi-grid">
            <article className="ai-models__kpi-card">
              <span className="ai-models__kpi-label">Tổng outcome</span>
              <strong className="ai-models__kpi-value">{dq.totalOutcomes}</strong>
              <span className="ai-models__kpi-meta">COMPLETED: {dq.completed} · SITTER_FAULT: {dq.faults} · EXCUSED: {dq.excused}</span>
            </article>
            <article className="ai-models__kpi-card">
              <span className="ai-models__kpi-label">Độ phủ rating trên ca hoàn thành</span>
              <strong className="ai-models__kpi-value">{dq.ratingCoveragePct !== null ? `${dq.ratingCoveragePct}%` : 'N/A'}</strong>
              <span className="ai-models__kpi-meta">{dq.ratingCount}/{dq.completed} ca có sao ({dq.missingRatingOnCompleted} thiếu)</span>
            </article>
            <article className="ai-models__kpi-card">
              <span className="ai-models__kpi-label">Độ phủ check-in đúng giờ</span>
              <strong className="ai-models__kpi-value">{dq.punctualityCoveragePct !== null ? `${dq.punctualityCoveragePct}%` : 'N/A'}</strong>
              <span className="ai-models__kpi-meta">{dq.punctualityCount}/{dq.completed} ca có onTime ({dq.missingOnTimeOnCompleted} thiếu)</span>
            </article>
            <article className="ai-models__kpi-card">
              <span className="ai-models__kpi-label">Nhãn provenance training</span>
              <strong className="ai-models__kpi-value">{dq.trainingEligibleFalseCount}</strong>
              <span className="ai-models__kpi-meta">Bản ghi đánh dấu trainingEligible: false (không dùng huấn luyện ML tự động)</span>
            </article>
          </div>
          <section className="ai-models__panel">
            <h3>Nguyên tắc toàn vẹn dữ liệu xếp hạng</h3>
            <ul>
              <li><code>SitterVisitOutcome</code> có unique index theo <code>visitId</code> để tránh trùng dữ liệu khi ghi từ đánh giá khách hàng.</li>
              <li><code>EXCUSED</code> được loại khỏi mẫu lỗi của công thức Tin cậy (R).</li>
              <li>Hệ thống runtime sử dụng hoàn toàn <code>EXPLAINABLE_RULES</code>, chưa kích hoạt pipeline ML học máy.</li>
            </ul>
          </section>
        </>
      )}
    </div>
  );
}

export function PolicyHistoryTab({ readOnly, policiesState, onRetryPolicies, onApproveDraft, onRollbackVersion, busy }) {
  const [rollbackTarget, setRollbackTarget] = useState(null);
  const [rollbackReason, setRollbackReason] = useState('');
  const [rollbackError, setRollbackError] = useState('');

  const items = policiesState.data?.items ?? [];
  const activeVersion = policiesState.data?.activeVersion;

  async function handleConfirmRollback(e) {
    e.preventDefault();
    if (!rollbackTarget) return;
    if (!rollbackReason.trim()) {
      setRollbackError('Vui lòng nhập lý do khôi phục phiên bản.');
      return;
    }
    setRollbackError('');
    await onRollbackVersion(rollbackTarget.version, rollbackReason.trim());
    setRollbackTarget(null);
    setRollbackReason('');
  }

  return (
    <div className="ai-models__stack">
      <div className="ai-models__toolbar">
        <Button type="button" variant="secondary" onClick={onRetryPolicies} disabled={policiesState.status === 'loading'}>
          Tải lại lịch sử phiên bản
        </Button>
      </div>
      {policiesState.status === 'loading' && <Notice state="loading" title="Đang tải lịch sử chính sách…" />}
      {policiesState.status === 'error' && <Notice state="error" title="Chưa tải được lịch sử chính sách" />}
      {policiesState.data && (
        <section className="ai-models__panel">
          <h3>Lịch sử các phiên bản chính sách (bất biến)</h3>
          {items.length === 0 ? (
            <p className="ai-models__muted">Chưa có bản ghi chính sách nào trong cơ sở dữ liệu.</p>
          ) : (
            <div className="ai-models__table-wrap">
              <table className="ai-models__table">
                <thead>
                  <tr>
                    <th>Phiên bản</th>
                    <th>Trạng thái</th>
                    <th>Bộ trọng số {readOnly ? '(F/T/Q/R/W/H/C)' : '(F/T/Q/R/W)'}</th>
                    <th>Hiệu lực</th>
                    <th>Lý do</th>
                    <th>Thao tác</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((row) => (
                    <tr key={row.id}>
                      <td>
                        <strong>v{row.version}</strong>
                        {row.version === activeVersion && <span className="ai-models__badge ai-models__badge--active">Đang áp dụng</span>}
                      </td>
                      <td>{({ DRAFT: 'Bản nháp', APPROVED: 'Đã duyệt', ARCHIVED: 'Đã lưu trữ', ACTIVE: 'Đang áp dụng', REJECTED: 'Đã từ chối' })[row.status] ?? 'Chưa xác định'}</td>
                      <td>
                        {row.algorithm === M2_ALGORITHM ? 'M2 · ' : ''}{rankingKeys(row.weights).map(key => numFormat.format(row.weights[key])).join('/')}
                      </td>
                      <td>{formatOrderDateTime(row.effectiveAt)}</td>
                      <td>{row.reason}</td>
                      <td>
                        {!readOnly && row.status === 'DRAFT' && (
                          <Button type="button" variant="primary" disabled={busy} onClick={() => onApproveDraft(row.version)}>
                            Phê duyệt bản nháp
                          </Button>
                        )}
                        {!readOnly && row.canRollback && (
                          <Button type="button" variant="secondary" disabled={busy} onClick={() => { setRollbackTarget(row); setRollbackReason(''); setRollbackError(''); }}>
                            Khôi phục thành bản mới
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {!readOnly && rollbackTarget && (
        <Dialog
          open
          onClose={() => !busy && setRollbackTarget(null)}
          title={`Khôi phục trọng số từ phiên bản v${rollbackTarget.version}`}
          footer={
            <>
              <Button type="button" variant="secondary" disabled={busy} onClick={() => setRollbackTarget(null)}>Huỷ</Button>
              <Button type="submit" form="rollback-policy-form" variant="primary" loading={busy}>Xác nhận khôi phục</Button>
            </>
          }
        >
          <form id="rollback-policy-form" onSubmit={handleConfirmRollback} noValidate>
            <p className="ai-models__muted">
              Hệ thống sẽ tạo phiên bản mới sao chép bộ trọng số {rollbackTarget.weights.fit}/{rollbackTarget.weights.travel}/{rollbackTarget.weights.quality}/{rollbackTarget.weights.reliability}/{rollbackTarget.weights.workload} từ v{rollbackTarget.version}, giữ nguyên toàn bộ lịch sử cũ.
            </p>
            <label htmlFor="rollback-reason" className="ai-models__field">
              <span>Lý do khôi phục *</span>
              <textarea
                id="rollback-reason"
                rows={3}
                value={rollbackReason}
                onChange={(e) => { setRollbackReason(e.target.value); setRollbackError(''); }}
              />
            </label>
            {rollbackError && <p role="alert" className="ai-models__error">{rollbackError}</p>}
          </form>
        </Dialog>
      )}
    </div>
  );
}
