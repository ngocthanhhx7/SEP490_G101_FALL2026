import { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, GripVertical, Plus, Search, ShieldAlert, AlertCircle } from 'lucide-react';
import { Button } from '../../../components/ui/index.js';
import {
  INPUT_TYPE_LABELS,
  PHASE_LABELS,
  WORKFLOW_LIMITS,
  WORKFLOW_PHASES
} from '../../../utils/service-workflow-validation.js';

export function WorkflowStepNavigator({
  steps,
  selectedStepId,
  stepIssuesById,
  locked,
  onSelectStep,
  onAddStep,
  onMoveStep,
  onReorderStep
}) {
  const [query, setQuery] = useState('');
  const [draggedIndex, setDraggedIndex] = useState(null);
  const [dropTargetIndex, setDropTargetIndex] = useState(null);

  const normalizedQuery = query.trim().toLocaleLowerCase('vi-VN');

  const indexedSteps = useMemo(
    () =>
      steps.map((step, index) => ({
        step,
        index
      })),
    [steps]
  );

  const visibleSteps = useMemo(() => {
    if (!normalizedQuery) return indexedSteps;
    return indexedSteps.filter(({ step }) => {
      const hay = `${step.title ?? ''} ${step.instructions ?? ''} ${INPUT_TYPE_LABELS[step.inputType] ?? ''}`
        .toLocaleLowerCase('vi-VN');
      return hay.includes(normalizedQuery);
    });
  }, [indexedSteps, normalizedQuery]);

  const groupedByPhase = useMemo(
    () =>
      WORKFLOW_PHASES.map((phase) => ({
        phase,
        label: PHASE_LABELS[phase],
        items: visibleSteps.filter(({ step }) => step.phase === phase)
      })),
    [visibleSteps]
  );

  const atLimit = steps.length >= WORKFLOW_LIMITS.maxSteps;

  return (
    <aside className="swb-navigator" aria-label="Danh sách bước thực hiện">
      <div className="swb-navigator-top">
        <div className="swb-navigator-heading">
          <h3>Danh sách bước</h3>
          <span className="swb-counter pwc-numeric" aria-label={`${steps.length} trên tối đa ${WORKFLOW_LIMITS.maxSteps} bước`}>
            {steps.length}/{WORKFLOW_LIMITS.maxSteps}
          </span>
        </div>
        <div className="swb-search-wrap">
          <Search size={16} className="swb-search-icon" aria-hidden="true" />
          <input
            type="search"
            className="swb-search-input"
            aria-label="Tìm bước thực hiện"
            placeholder="Tìm bước thực hiện…"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>
      </div>

      <div className="swb-navigator-scroll">
        {normalizedQuery && visibleSteps.length === 0 ? (
          <div className="swb-navigator-empty">
            <p>Không có bước phù hợp với từ khóa.</p>
            <Button variant="ghost" onClick={() => setQuery('')}>
              Xóa bộ lọc
            </Button>
          </div>
        ) : (
          groupedByPhase.map((group) => (
            <section key={group.phase} className="swb-phase-group" aria-label={`Giai đoạn ${group.label}`}>
              <div className="swb-phase-header">
                <span>{group.label}</span>
                <span className="swb-phase-count pwc-numeric">{group.items.length}</span>
              </div>
              {group.items.length === 0 ? (
                <p className="swb-phase-empty">Chưa có bước trong giai đoạn {group.label.toLocaleLowerCase('vi-VN')}</p>
              ) : (
                <ul className="swb-step-list">
                  {group.items.map(({ step, index }) => {
                    const isSelected = step.stepId === selectedStepId;
                    const issues = stepIssuesById[step.stepId] ?? [];
                    const isDragging = draggedIndex === index;
                    const isDropTarget = dropTargetIndex === index && draggedIndex !== index;

                    return (
                      <li
                        key={step.stepId}
                        className={[
                          'swb-step-item',
                          isSelected ? 'is-selected' : '',
                          issues.length ? 'has-issue' : '',
                          isDragging ? 'is-dragging' : '',
                          isDropTarget ? 'is-drop-target' : ''
                        ]
                          .filter(Boolean)
                          .join(' ')}
                        draggable={!locked}
                        onDragStart={(event) => {
                          if (locked) return;
                          setDraggedIndex(index);
                          event.dataTransfer.effectAllowed = 'move';
                          event.dataTransfer.setData('text/plain', step.stepId);
                        }}
                        onDragOver={(event) => {
                          if (locked || draggedIndex === null) return;
                          event.preventDefault();
                          event.dataTransfer.dropEffect = 'move';
                          if (dropTargetIndex !== index) setDropTargetIndex(index);
                        }}
                        onDragLeave={() => {
                          if (dropTargetIndex === index) setDropTargetIndex(null);
                        }}
                        onDrop={(event) => {
                          event.preventDefault();
                          if (!locked && draggedIndex !== null && draggedIndex !== index) {
                            onReorderStep(draggedIndex, index);
                          }
                          setDraggedIndex(null);
                          setDropTargetIndex(null);
                        }}
                        onDragEnd={() => {
                          setDraggedIndex(null);
                          setDropTargetIndex(null);
                        }}
                      >
                        <span className="swb-drag-handle" aria-hidden="true" title="Kéo để sắp xếp">
                          <GripVertical size={15} />
                        </span>

                        <button
                          type="button"
                          className="swb-step-select"
                          aria-current={isSelected ? 'step' : undefined}
                          onClick={() => onSelectStep(step.stepId)}
                        >
                          <span className="swb-step-num pwc-numeric">{index + 1}</span>
                          <span className="swb-step-summary">
                            <span className="swb-step-name">{step.title || 'Nhiệm vụ mới'}</span>
                            <span className="swb-step-meta">
                              <span>{INPUT_TYPE_LABELS[step.inputType] ?? step.inputType}</span>
                              {step.required && <span className="swb-meta-pill">Bắt buộc</span>}
                              {step.safetyCritical && (
                                <span className="swb-meta-pill swb-meta-pill--safety">
                                  <ShieldAlert size={11} aria-hidden="true" />
                                  An toàn
                                </span>
                              )}
                              {step.photoSlots.length > 0 && (
                                <span className="swb-meta-pill pwc-numeric">{step.photoSlots.length} vị trí ảnh</span>
                              )}
                              {['CHECKLIST', 'STRUCTURED'].includes(step.inputType) && step.fields.length > 0 && (
                                <span className="swb-meta-pill pwc-numeric">{step.fields.length} trường</span>
                              )}
                              {issues.length > 0 && (
                                <span className="swb-meta-pill swb-meta-pill--error">
                                  <AlertCircle size={11} aria-hidden="true" />
                                  Cần kiểm tra
                                </span>
                              )}
                            </span>
                          </span>
                        </button>

                        <div className="swb-step-reorder" aria-label={`Sắp xếp bước ${index + 1}`}>
                          <button
                            type="button"
                            className="swb-icon-btn"
                            disabled={locked || index === 0}
                            aria-label={`Đưa bước ${index + 1} lên`}
                            title="Đưa lên"
                            onClick={() => onMoveStep(index, -1)}
                          >
                            <ArrowUp size={15} aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            className="swb-icon-btn"
                            disabled={locked || index === steps.length - 1}
                            aria-label={`Đưa bước ${index + 1} xuống`}
                            title="Đưa xuống"
                            onClick={() => onMoveStep(index, 1)}
                          >
                            <ArrowDown size={15} aria-hidden="true" />
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          ))
        )}
      </div>

      <div className="swb-navigator-footer">
        <Button
          variant="secondary"
          className="swb-add-step-btn"
          disabled={locked || atLimit}
          onClick={onAddStep}
        >
          <Plus size={16} aria-hidden="true" />
          {atLimit ? 'Đã đạt tối đa 24 bước' : 'Thêm bước'}
        </Button>
      </div>
    </aside>
  );
}
