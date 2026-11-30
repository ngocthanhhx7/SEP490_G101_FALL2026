import { useEffect, useId, useRef, useState } from 'react';
import { AlertCircle, ArrowLeft, Plus, Trash2 } from 'lucide-react';
import { Button } from '../../../components/ui/index.js';
import {
  formatApplicabilitySummary,
  getSkipRestrictionReason,
  INPUT_TYPE_LABELS,
  isStepSkipAllowed,
  LOCATION_OPTIONS,
  PHASE_LABELS,
  SCOPE_LABELS,
  SPECIES_OPTIONS,
  WORKFLOW_PHASES
} from '../../../utils/service-workflow-validation.js';
import { PhotoSlotEditor } from './PhotoSlotEditor.jsx';
import { WorkflowFieldEditor } from './WorkflowFieldEditor.jsx';

export function WorkflowStepEditor({
  step,
  stepIndex,
  stepIssues = [],
  locked,
  onPatchStep,
  onRequestDeleteStep,
  onAddFirstStep,
  onMobileBack
}) {
  const [applicabilityOpen, setApplicabilityOpen] = useState(false);
  const baseId = useId();
  const instructionsRef = useRef(null);

  useEffect(() => {
    const textarea = instructionsRef.current;
    if (!textarea) return;
    textarea.style.height = 'auto';
    const nextHeight = Math.min(Math.max(textarea.scrollHeight, 88), 260);
    textarea.style.height = `${nextHeight}px`;
  }, [step?.stepId, step?.instructions]);

  if (!step) {
    return (
      <section className="swb-editor swb-editor--empty" aria-label="Cấu hình bước thực hiện">
        <div className="swb-empty-state">
          <h3>Chưa có bước thực hiện nào</h3>
          <p>Thêm bước đầu tiên cho giai đoạn Tiếp nhận, Thực hiện hoặc Bàn giao để bắt đầu xây dựng quy trình.</p>
          <Button variant="primary" disabled={locked} onClick={onAddFirstStep}>
            <Plus size={16} aria-hidden="true" />
            Thêm bước đầu tiên
          </Button>
        </div>
      </section>
    );
  }

  const titleInputId = `${baseId}-title`;
  const instructionsId = `${baseId}-instructions`;
  const phaseId = `${baseId}-phase`;
  const scopeId = `${baseId}-scope`;
  const inputTypeId = `${baseId}-input-type`;

  const skipAllowed = isStepSkipAllowed(step);
  const skipReason = getSkipRestrictionReason(step);
  const applicabilitySummary = formatApplicabilitySummary(step.species, step.locations);
  const hasRestrictedApplicability = (step.species?.length ?? 0) > 0 || (step.locations?.length ?? 0) > 0;

  const handlePhaseChange = (nextPhase) => {
    const patch = { phase: nextPhase };
    if (nextPhase !== 'EXECUTION' && step.canSkip) {
      patch.canSkip = false;
    }
    onPatchStep(stepIndex, patch);
  };

  const handleSafetyChange = (checked) => {
    if (checked) {
      onPatchStep(stepIndex, { safetyCritical: true, required: true, canSkip: false });
    } else {
      onPatchStep(stepIndex, { safetyCritical: false });
    }
  };

  const toggleCode = (listKey, code, checked) => {
    const current = Array.isArray(step[listKey]) ? step[listKey] : [];
    const next = checked ? [...current, code] : current.filter((item) => item !== code);
    onPatchStep(stepIndex, { [listKey]: next });
  };

  return (
    <section className="swb-editor" aria-label={`Cấu hình bước ${stepIndex + 1}`}>
      <div className="swb-editor-scroll">
        <div className="swb-editor-topbar">
          <div className="swb-editor-heading">
            <Button variant="ghost" className="swb-mobile-back-btn" onClick={onMobileBack}>
              <ArrowLeft size={16} aria-hidden="true" />
              Danh sách bước
            </Button>
            <div className="swb-editor-title-row">
              <h3>
                Bước <span className="pwc-numeric">{stepIndex + 1}</span> · Cấu hình chi tiết
              </h3>
              <span className="swb-phase-badge">{PHASE_LABELS[step.phase] ?? step.phase}</span>
            </div>
          </div>
          <Button
            variant="ghost"
            className="swb-delete-step-btn"
            disabled={locked}
            onClick={() => onRequestDeleteStep(stepIndex)}
          >
            <Trash2 size={15} aria-hidden="true" />
            Xóa bước {stepIndex + 1}
          </Button>
        </div>

        {stepIssues.length > 0 && (
          <div className="swb-step-alert" role="alert">
            <div className="swb-step-alert-title">
              <AlertCircle size={16} aria-hidden="true" />
              <span>Bước này có {stepIssues.length} mục cần kiểm tra</span>
            </div>
            <ul>
              {stepIssues.map((issue, idx) => (
                <li key={idx}>{issue}</li>
              ))}
            </ul>
          </div>
        )}

        <section className="swb-section" aria-label="Thông tin bước">
          <div className="swb-section-header">
            <div>
              <h4>Thông tin bước</h4>
              <p className="swb-section-desc">Tên hiển thị, hướng dẫn thực hiện và phân loại giai đoạn.</p>
            </div>
          </div>

          <div className="swb-field">
            <div className="swb-label-row">
              <label htmlFor={titleInputId}>
                Tên bước <span className="pwc-numeric">{stepIndex + 1}</span>
              </label>
              <span className="swb-char-count pwc-numeric">{(step.title ?? '').length}/120</span>
            </div>
            <input
              id={titleInputId}
              maxLength={120}
              disabled={locked}
              value={step.title}
              placeholder="Ví dụ: Tiếp nhận, đồng ý và kiểm tra an toàn"
              onChange={(event) => onPatchStep(stepIndex, { title: event.target.value })}
            />
          </div>

          <div className="swb-field">
            <div className="swb-label-row">
              <label htmlFor={instructionsId}>Hướng dẫn thực hiện</label>
              <span className="swb-char-count pwc-numeric">{(step.instructions ?? '').length}/2000</span>
            </div>
            <textarea
              ref={instructionsRef}
              id={instructionsId}
              rows={3}
              maxLength={2000}
              disabled={locked}
              className="swb-autosize-textarea"
              value={step.instructions}
              placeholder="Mô tả thao tác chi tiết, lưu ý an toàn và tiêu chuẩn hoàn thành cho Pet Sitter"
              onChange={(event) => onPatchStep(stepIndex, { instructions: event.target.value })}
            />
          </div>

          <div className="swb-select-row">
            <div className="swb-field">
              <label htmlFor={phaseId}>Giai đoạn</label>
              <select
                id={phaseId}
                disabled={locked}
                value={step.phase}
                onChange={(event) => handlePhaseChange(event.target.value)}
              >
                {WORKFLOW_PHASES.map((phaseKey) => (
                  <option key={phaseKey} value={phaseKey}>
                    {PHASE_LABELS[phaseKey]}
                  </option>
                ))}
              </select>
            </div>

            <div className="swb-field">
              <label htmlFor={scopeId}>Phạm vi</label>
              <select
                id={scopeId}
                disabled={locked}
                value={step.scope}
                onChange={(event) => onPatchStep(stepIndex, { scope: event.target.value })}
              >
                {Object.entries(SCOPE_LABELS).map(([scopeKey, scopeLabel]) => (
                  <option key={scopeKey} value={scopeKey}>
                    {scopeLabel}
                  </option>
                ))}
              </select>
            </div>

            <div className="swb-field">
              <label htmlFor={inputTypeId}>Loại thao tác</label>
              <select
                id={inputTypeId}
                disabled={locked}
                value={step.inputType}
                onChange={(event) => onPatchStep(stepIndex, { inputType: event.target.value })}
              >
                {Object.entries(INPUT_TYPE_LABELS).map(([typeKey, typeLabel]) => (
                  <option key={typeKey} value={typeKey}>
                    {typeLabel}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </section>

        <section className="swb-section" aria-label="Yêu cầu thực hiện">
          <div className="swb-section-header">
            <div>
              <h4>Yêu cầu thực hiện</h4>
              <p className="swb-section-desc">Quy định mức độ bắt buộc, an toàn và quyền xem của khách hàng.</p>
            </div>
          </div>

          <div className="swb-rule-list">
            <label className="swb-rule-item">
              <input
                type="checkbox"
                disabled={locked || (step.safetyCritical && step.required)}
                checked={Boolean(step.required)}
                onChange={(event) => onPatchStep(stepIndex, { required: event.target.checked })}
              />
              <span>
                <strong>Bắt buộc</strong>
                <small>
                  {step.safetyCritical
                    ? 'Bước quan trọng về an toàn bắt buộc phải thực hiện.'
                    : 'Pet Sitter phải đáp ứng yêu cầu của bước theo quy tắc quy trình.'}
                </small>
              </span>
            </label>

            <label className="swb-rule-item">
              <input
                type="checkbox"
                disabled={locked || (!step.canSkip && !skipAllowed)}
                checked={Boolean(step.canSkip)}
                onChange={(event) => onPatchStep(stepIndex, { canSkip: event.target.checked })}
              />
              <span>
                <strong>Cho phép bỏ qua có lý do</strong>
                <small>
                  {skipReason || 'Chỉ khả dụng ở giai đoạn Thực hiện, không đánh dấu an toàn và không yêu cầu ảnh.'}
                </small>
              </span>
            </label>

            <label className="swb-rule-item">
              <input
                type="checkbox"
                disabled={locked}
                checked={Boolean(step.safetyCritical)}
                onChange={(event) => handleSafetyChange(event.target.checked)}
              />
              <span>
                <strong>Quan trọng về an toàn</strong>
                <small>Tự động yêu cầu bắt buộc và không cho phép bỏ qua bước này.</small>
              </span>
            </label>

            <label className="swb-rule-item">
              <input
                type="checkbox"
                disabled={locked}
                checked={Boolean(step.customerVisible)}
                onChange={(event) => onPatchStep(stepIndex, { customerVisible: event.target.checked })}
              />
              <span>
                <strong>Cho khách xem kết quả</strong>
                <small>Hiển thị trạng thái, ghi chú và ảnh của bước trong báo cáo chăm sóc khách hàng.</small>
              </span>
            </label>
          </div>
        </section>

        <section className="swb-section" aria-label="Đối tượng và địa điểm áp dụng">
          <div className="swb-section-header">
            <div>
              <h4>Đối tượng và địa điểm áp dụng</h4>
              <p className="swb-section-desc">
                <span className={hasRestrictedApplicability ? 'swb-summary-highlight' : ''}>
                  {applicabilitySummary}
                </span>
              </p>
            </div>
            <Button
              variant="ghost"
              aria-expanded={applicabilityOpen}
              onClick={() => setApplicabilityOpen((prev) => !prev)}
            >
              {applicabilityOpen ? 'Thu gọn' : 'Mở rộng'}
            </Button>
          </div>

          {applicabilityOpen && (
            <div className="swb-applicability-body">
              <p className="swb-field-hint">Để trống nghĩa là áp dụng cho tất cả giá trị được hỗ trợ.</p>
              <div className="swb-two-col">
                <div className="swb-checkgroup">
                  <span className="swb-checkgroup-title">Loài áp dụng (bỏ trống: tất cả)</span>
                  <div className="swb-pill-checks">
                    {SPECIES_OPTIONS.map(([code, label]) => (
                      <label key={code} className="swb-pill-check">
                        <input
                          type="checkbox"
                          disabled={locked}
                          checked={(step.species ?? []).includes(code)}
                          onChange={(event) => toggleCode('species', code, event.target.checked)}
                        />
                        <span>{label}</span>
                      </label>
                    ))}
                  </div>
                </div>

                <div className="swb-checkgroup">
                  <span className="swb-checkgroup-title">Địa điểm áp dụng (bỏ trống: tất cả)</span>
                  <div className="swb-pill-checks">
                    {LOCATION_OPTIONS.map(([code, label]) => (
                      <label key={code} className="swb-pill-check">
                        <input
                          type="checkbox"
                          disabled={locked}
                          checked={(step.locations ?? []).includes(code)}
                          onChange={(event) => toggleCode('locations', code, event.target.checked)}
                        />
                        <span>{label}</span>
                      </label>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}
        </section>

        <PhotoSlotEditor
          photoSlots={step.photoSlots ?? []}
          locked={locked}
          onChange={(photoSlots) => onPatchStep(stepIndex, { photoSlots })}
        />

        {['CHECKLIST', 'STRUCTURED'].includes(step.inputType) && (
          <WorkflowFieldEditor
            fields={step.fields ?? []}
            inputType={step.inputType}
            locked={locked}
            onChange={(fields) => onPatchStep(stepIndex, { fields })}
          />
        )}
      </div>

      <div className="swb-mobile-step-done">
        <span className="swb-mobile-done-hint">Thay đổi lưu vào bản nháp, chưa áp dụng cho lịch đặt mới.</span>
        <Button variant="primary" onClick={onMobileBack}>
          Xong
        </Button>
      </div>
    </section>
  );
}
