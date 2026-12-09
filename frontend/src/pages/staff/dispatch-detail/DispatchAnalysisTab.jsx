import { useMemo, useState } from 'react';
import { Button } from '../../../components/ui/index.js';
import {
  FACTOR_METADATA,
  MODE_LABELS,
  RANKING_STATUS_LABELS,
  dispatchReason,
  formatDispatchDateTime,
  formatScore,
  simulateWeightedScores,
  unavailableReasonLabel
} from '../../../utils/dispatch-format.js';

const DEFAULT_WEIGHTS = { fit: 30, travel: 25, quality: 20, reliability: 15, workload: 10 };

export function DispatchAnalysisTab({ active, previewData }) {
  const autoDiag = active?.diagnostics ?? null;
  const manualDiag = previewData?.diagnostics ?? null;
  const evaluation = previewData?.evaluation ?? null;
  const baseWeights = useMemo(() => ({
    fit: Number(evaluation?.weights?.fit ?? DEFAULT_WEIGHTS.fit),
    travel: Number(evaluation?.weights?.travel ?? DEFAULT_WEIGHTS.travel),
    quality: Number(evaluation?.weights?.quality ?? DEFAULT_WEIGHTS.quality),
    reliability: Number(evaluation?.weights?.reliability ?? DEFAULT_WEIGHTS.reliability),
    workload: Number(evaluation?.weights?.workload ?? DEFAULT_WEIGHTS.workload)
  }), [evaluation]);

  const [simWeights, setSimWeights] = useState(baseWeights);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const pool = useMemo(() => {
    const list = [...(previewData?.items ?? [])];
    if (previewData?.designatedSitter) list.unshift(previewData.designatedSitter);
    return list;
  }, [previewData]);
  const hasScored = pool.some(item => item.ranking?.status === 'SCORED' && item.ranking?.breakdown?.length === 5);
  const simulation = useMemo(() => simulateWeightedScores(pool, simWeights), [pool, simWeights]);
  const dispatchReviewAtText = formatDispatchDateTime(active?.dispatchReviewAt);
  const evaluatedAtText = formatDispatchDateTime(evaluation?.evaluatedAt);

  return <div className="ddw-analysis">
    <section className="ddw-compare-grid" aria-label="So sánh kết quả kiểm tra điều kiện">
      <div className="ddw-panel">
        <div className="ddw-score-panel__head">
          <h3>Kiểm tra tự động đã ghi nhận</h3>
          <span className="ddw-badge ddw-badge--muted">Chế độ tự động</span>
        </div>
        {autoDiag ? <>
          <p>
            <strong>{autoDiag.eligible ?? 0} / {autoDiag.registered ?? 0}</strong> người chăm sóc đủ điều kiện tại lần chạy tự động
            {dispatchReviewAtText ? ` (${dispatchReviewAtText})` : ''}.
          </p>
          <p className="ddw-candidate-sub">
            Điều phối tự động yêu cầu đủ điểm xuất phát trong ngày, xác minh được tuyến đường (ETA) và khớp khung giờ đăng ký ngay lúc hệ thống quét.
          </p>
          {Object.keys(autoDiag.rejected ?? {}).length > 0 && (
            <ul>
              {Object.entries(autoDiag.rejected).map(([code, count]) => (
                <li key={code}>{dispatchReason(code)}: {count}</li>
              ))}
            </ul>
          )}
        </> : <p className="ddw-candidate-sub">Chưa ghi nhận chẩn đoán lỗi từ đợt chạy tự động gần nhất.</p>}
      </div>

      <div className="ddw-panel">
        <div className="ddw-score-panel__head">
          <h3>Kiểm tra hiện tại ({MODE_LABELS[evaluation?.mode] ?? 'Thủ công'})</h3>
          <div className="ddw-header__title">
            {active?.version !== undefined && (
              <span className="ddw-badge ddw-badge--muted" title="Phiên bản ca nội bộ">v{active.version}</span>
            )}
            <span className="ddw-badge">{RANKING_STATUS_LABELS[evaluation?.rankingStatus] ?? 'Đang sẵn sàng'}</span>
          </div>
        </div>
        {manualDiag ? <>
          <p>
            <strong>{manualDiag.eligible ?? 0} / {manualDiag.registered ?? 0}</strong> người chăm sóc đủ điều kiện chọn giao hoặc mời
            {evaluatedAtText ? ` (lúc ${evaluatedAtText})` : ''}.
          </p>
          <p className="ddw-candidate-sub">
            Chế độ chỉ định thủ công cho phép chọn người chăm sóc bán thời gian trong giờ, hoặc mời người chăm sóc toàn thời gian ngoài giờ nếu chưa đủ dữ liệu điểm xuất phát/tuyến đường. Những người thiếu dữ liệu tuyến đường vẫn giữ trạng thái chưa tính được điểm thay vì tự gán 0.
          </p>
          {Object.keys(manualDiag.rejected ?? {}).length > 0 && (
            <ul>
              {Object.entries(manualDiag.rejected).map(([code, count]) => (
                <li key={code}>{dispatchReason(code)}: {count}</li>
              ))}
            </ul>
          )}
        </> : <p className="ddw-candidate-sub">Mở tab Chọn người chăm sóc để tải kết quả kiểm tra hiện tại.</p>}
      </div>
    </section>

    <section className="ddw-panel" aria-label="Quy trình kiểm tra và tính điểm 3 bước">
      <h3>Quy trình quyết định 3 bước</h3>
      <div className="ddw-pipeline">
        <div className="ddw-pipeline-step">
          <strong>1. Cổng điều kiện nhận ca</strong>
          <p>Kiểm tra hợp đồng, năng lực dịch vụ/thú cưng, khu vực, ngày nghỉ và trùng lịch. Chưa đạt thì loại khỏi danh sách chọn, không tính điểm.</p>
        </div>
        <div className="ddw-pipeline-step">
          <strong>2. Chấm điểm 5 tiêu chí có giải thích</strong>
          <p>Dùng chính sách trọng số cố định đã duyệt ({evaluation?.policyVersion ? `Chính sách v${evaluation.policyVersion}` : '30/25/20/15/10'}), không dùng mô hình ML huấn luyện, không áp ngưỡng cứng 60 điểm trong điều phối.</p>
        </div>
        <div className="ddw-pipeline-step">
          <strong>3. Hành động theo hợp đồng</strong>
          <p>Toàn thời gian trong giờ đăng ký dùng Giao buổi trực tiếp; các trường hợp hợp lệ khác dùng Gửi lời mời hoặc Đề xuất đổi người.</p>
        </div>
      </div>
      {evaluation?.fallbackReason && (
        <p className="ddw-candidate-sub">
          <strong>Lưu ý dự phòng:</strong> {unavailableReasonLabel(evaluation.fallbackReason)}
        </p>
      )}
    </section>

    <section className="ddw-panel" aria-label="Nâng cao">
      <button
        type="button"
        className="ddw-btn-toggle ddw-calc-toggle"
        aria-expanded={advancedOpen}
        onClick={() => setAdvancedOpen(value => !value)}
      >
        <span>Nâng cao: Mô phỏng trọng số thử nghiệm</span>
        <span className="ddw-badge ddw-badge--muted" aria-hidden="true">{advancedOpen ? 'Thu gọn' : 'Mở rộng'}</span>
      </button>
      {advancedOpen && (
        <div className="ddw-advanced-body" aria-label="Mô phỏng trọng số chỉ xem trước">
          <div className="ddw-score-panel__head">
            <div>
              <p className="ddw-candidate-sub">
                Thay đổi trọng số tạm thời dựa trên giá trị chuẩn hóa do hệ thống tính để kiểm chứng độ nhạy xếp hạng (không lưu chính sách). Tổng 5 trọng số phải bằng 100%.
              </p>
            </div>
            <Button variant="secondary" onClick={() => setSimWeights(baseWeights)}>Khôi phục mặc định</Button>
          </div>
          <div className="ddw-sim-weights">
            {Object.entries(FACTOR_METADATA).map(([key, meta]) => (
              <label key={key}>
                <span>{meta.shortLabel} (%)</span>
                <input
                  type="number"
                  min="0"
                  max="100"
                  step="1"
                  value={simWeights[key]}
                  onChange={event => setSimWeights(prev => ({ ...prev, [key]: Number(event.target.value) || 0 }))}
                />
              </label>
            ))}
          </div>
          <p className="ddw-candidate-sub">
            Tổng trọng số hiện tại: <strong>{simulation.totalWeight}%</strong>{' '}
            {simulation.validTotal ? '(Hợp lệ)' : '— cần tổng đúng bằng 100% để mô phỏng điểm'}
          </p>
          {!hasScored ? (
            <p className="ddw-candidate-sub">
              Chưa có người chăm sóc nào ở trạng thái Đã tính điểm trong đợt kiểm tra hiện tại, nên bảng mô phỏng giữ nguyên trạng thái chưa tính điểm.
            </p>
          ) : (
            <div className="ddw-table-wrap">
              <table className="ddw-table">
                <thead>
                  <tr>
                    <th scope="col">Người chăm sóc</th>
                    <th scope="col">Điểm thật</th>
                    <th scope="col">Điểm mô phỏng</th>
                    <th scope="col">Hạng mô phỏng</th>
                  </tr>
                </thead>
                <tbody>
                  {simulation.items.map(row => (
                    <tr key={row.sitterId}>
                      <td><strong>{row.displayName ?? 'Người chăm sóc'}</strong></td>
                      <td>{row.status === 'SCORED' ? `${formatScore(row.originalScore)} (#${row.originalRank ?? '—'})` : RANKING_STATUS_LABELS[row.status] ?? 'Chưa tính được'}</td>
                      <td>{row.simulatedScore !== null ? `${formatScore(row.simulatedScore)} / 100` : 'Chưa tính được'}</td>
                      <td>{row.simulatedRank ? `#${row.simulatedRank}` : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </section>
  </div>;
}
