import { ArrowLeft, Camera, ListChecks, ShieldAlert } from 'lucide-react';
import { Button } from '../../../components/ui/index.js';
import {
  formatApplicabilitySummary,
  INPUT_TYPE_LABELS,
  PHASE_LABELS,
  SCOPE_LABELS,
  WORKFLOW_PHASES
} from '../../../utils/service-workflow-validation.js';

export function WorkflowPreview({ definition, onClose }) {
  const steps = Array.isArray(definition?.steps) ? definition.steps : [];
  const requiredCount = steps.filter((step) => step.required).length;
  const safetyCount = steps.filter((step) => step.safetyCritical).length;
  const slotCount = steps.reduce((sum, step) => sum + (step.photoSlots?.length ?? 0), 0);

  return (
    <section className="swb-subview" aria-label="Xem trước cho Pet Sitter">
      <div className="swb-subview-header">
        <div>
          <h3>Xem trước góc nhìn Pet Sitter</h3>
          <p>
            {definition?.title || 'Quy trình chăm sóc'} ·{' '}
            <span className="pwc-numeric">
              {steps.length} bước ({requiredCount} bắt buộc · {safetyCount} an toàn · {slotCount} vị trí ảnh)
            </span>
          </p>
        </div>
        <Button variant="secondary" onClick={onClose}>
          <ArrowLeft size={16} aria-hidden="true" />
          Quay lại chỉnh sửa
        </Button>
      </div>

      {steps.length === 0 ? (
        <div className="swb-empty-state">
          <p>Chưa có bước nào để xem trước.</p>
        </div>
      ) : (
        <div className="swb-preview-phases">
          {WORKFLOW_PHASES.map((phase) => {
            const phaseSteps = steps
              .map((step, index) => ({ step, index }))
              .filter(({ step }) => step.phase === phase);

            return (
              <section key={phase} className="swb-preview-phase-card" aria-label={`Giai đoạn ${PHASE_LABELS[phase]}`}>
                <header className="swb-preview-phase-head">
                  <h4>{PHASE_LABELS[phase]}</h4>
                  <span className="swb-counter pwc-numeric">{phaseSteps.length} bước</span>
                </header>

                {phaseSteps.length === 0 ? (
                  <p className="swb-phase-empty">Chưa có bước trong giai đoạn này.</p>
                ) : (
                  <ol className="swb-preview-list">
                    {phaseSteps.map(({ step, index }) => (
                      <li key={step.stepId} className="swb-preview-step">
                        <div className="swb-preview-step-head">
                          <span className="swb-step-num pwc-numeric">{index + 1}</span>
                          <div>
                            <strong>{step.title || 'Nhiệm vụ chưa đặt tên'}</strong>
                            <div className="swb-step-meta">
                              <span>{INPUT_TYPE_LABELS[step.inputType] ?? step.inputType}</span>
                              <span>{SCOPE_LABELS[step.scope] ?? step.scope}</span>
                              <span>{step.required ? 'Bắt buộc' : 'Tùy chọn'}</span>
                              {step.canSkip && <span>Cho phép bỏ qua có lý do</span>}
                              {step.safetyCritical && (
                                <span className="swb-meta-pill swb-meta-pill--safety">
                                  <ShieldAlert size={11} aria-hidden="true" />
                                  An toàn
                                </span>
                              )}
                              <span>{step.customerVisible ? 'Khách xem được' : 'Nội bộ'}</span>
                            </div>
                          </div>
                        </div>

                        {step.instructions && <p className="swb-preview-instructions">{step.instructions}</p>}

                        <p className="swb-preview-applicability">
                          Áp dụng: {formatApplicabilitySummary(step.species, step.locations)}
                        </p>

                        {step.photoSlots?.length > 0 && (
                          <div className="swb-preview-attachments">
                            {step.photoSlots.map((slot) => (
                              <div key={slot.photoSlotId} className="swb-preview-attachment-row">
                                <Camera size={14} aria-hidden="true" />
                                <span>
                                  <strong>{slot.title || 'Vị trí ảnh'}</strong>:{' '}
                                  <span className="pwc-numeric">
                                    {slot.minPhotos}–{slot.maxPhotos} ảnh
                                  </span>
                                  {slot.instructions ? ` · ${slot.instructions}` : ''}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}

                        {['CHECKLIST', 'STRUCTURED'].includes(step.inputType) && step.fields?.length > 0 && (
                          <div className="swb-preview-attachments">
                            {step.fields.map((field) => (
                              <div key={field.fieldId} className="swb-preview-attachment-row">
                                <ListChecks size={14} aria-hidden="true" />
                                <span>
                                  <strong>{field.label || 'Trường dữ liệu'}</strong> ·{' '}
                                  {field.type === 'NUMBER'
                                    ? `Số (${field.min}–${field.max})`
                                    : 'Văn bản'}{' '}
                                  · {field.required ? 'Bắt buộc' : 'Tùy chọn'}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </li>
                    ))}
                  </ol>
                )}
              </section>
            );
          })}
        </div>
      )}
    </section>
  );
}
