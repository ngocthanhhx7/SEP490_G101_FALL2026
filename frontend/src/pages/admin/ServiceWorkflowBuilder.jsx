import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Eye, Info, RefreshCw, X } from 'lucide-react';
import { useApiResource } from '../../hooks/useApiResource.js';
import { useSchedulingCommand } from '../../hooks/useSchedulingCommand.js';
import { createServiceWorkflowApi } from '../../services/service-workflow-api.js';
import { Button } from '../../components/ui/index.js';
import {
  createBlankStep,
  validateWorkflowDraft
} from '../../utils/service-workflow-validation.js';
import { WorkflowActionBar } from './workflow-builder/WorkflowActionBar.jsx';
import { WorkflowConfirmModal } from './workflow-builder/WorkflowConfirmModal.jsx';
import { WorkflowPreview } from './workflow-builder/WorkflowPreview.jsx';
import { WorkflowStepEditor } from './workflow-builder/WorkflowStepEditor.jsx';
import { WorkflowStepNavigator } from './workflow-builder/WorkflowStepNavigator.jsx';
import { WorkflowVersionHistory } from './workflow-builder/WorkflowVersionHistory.jsx';
import './service-workflow-builder.css';

export function ServiceWorkflowBuilder({ service, request, onClose, closeSignal = 0, onDirtyChange }) {
  const api = useMemo(() => createServiceWorkflowApi(request), [request]);
  const load = useCallback((options) => api.read(service.id, options), [api, service.id]);
  const resource = useApiResource(load);

  const [editing, setEditing] = useState(null);
  const [selectedStepId, setSelectedStepId] = useState(null);
  const [activeTab, setActiveTab] = useState('editor');
  const [preview, setPreview] = useState(false);
  const [mobileScreen, setMobileScreen] = useState('list');
  const [history, setHistory] = useState(null);
  const [historyError, setHistoryError] = useState(false);
  const [loadingHistoryMore, setLoadingHistoryMore] = useState(false);
  const [confirmState, setConfirmState] = useState(null);

  const command = useSchedulingCommand(() => {
    setEditing(null);
    setHistory(null);
    setConfirmState(null);
    resource.retry();
  });

  const isDirty = editing !== null;

  useEffect(() => {
    onDirtyChange?.(isDirty);
  }, [isDirty, onDirtyChange]);

  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);

  useEffect(() => {
    if (!isDirty) return undefined;
    const handleBeforeUnload = (event) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [isDirty]);

  const handledCloseSignal = useRef(closeSignal);
  useEffect(() => {
    if (closeSignal === handledCloseSignal.current) return;
    handledCloseSignal.current = closeSignal;
    if (isDirty) {
      setConfirmState({ kind: 'discardClose' });
    }
  }, [closeSignal, isDirty]);

  const lastRowRef = useRef(null);
  if (resource.status === 'success' && resource.data) {
    lastRowRef.current = resource.data;
  } else if (resource.status !== 'loading') {
    lastRowRef.current = null;
  }
  const row = resource.status === 'success' ? resource.data : resource.status === 'loading' ? lastRowRef.current : null;
  const definition = useMemo(
    () =>
      editing ??
      row?.draft ??
      row?.published?.definition ?? { title: `${service.name} — quy trình chăm sóc`, steps: [] },
    [editing, row, service.name]
  );

  const steps = useMemo(() => (Array.isArray(definition?.steps) ? definition.steps : []), [definition]);

  const selectedIndex = useMemo(() => {
    if (!steps.length) return -1;
    const idx = steps.findIndex((item) => item.stepId === selectedStepId);
    return idx >= 0 ? idx : 0;
  }, [steps, selectedStepId]);

  const selectedStep = selectedIndex >= 0 ? steps[selectedIndex] : null;
  const locked = command.busy || command.pending || resource.status !== 'success';

  const validation = useMemo(() => validateWorkflowDraft(definition), [definition]);

  const handleCloseClick = () => {
    if (isDirty) {
      setConfirmState({ kind: 'discardClose' });
    } else {
      onClose?.();
    }
  };

  const handleReloadClick = () => {
    if (isDirty) {
      setConfirmState({ kind: 'discardReload' });
    } else {
      setHistory(null);
      setHistoryError(false);
      resource.retry();
    }
  };

  if (!row) {
    return (
      <section className="swb-root" aria-label="Quy trình thực hiện dịch vụ">
        <header className="swb-header">
          <div className="swb-header-main">
            <div className="swb-breadcrumb-line">
              <span>Dịch vụ và giá</span>
              <span aria-hidden="true">/</span>
              <span className="swb-breadcrumb-service">{service.name}</span>
            </div>
            <div className="swb-header-title-row">
              <h2>Quy trình thực hiện</h2>
            </div>
          </div>
          {onClose && (
            <div className="swb-header-actions">
              <Button variant="ghost" className="swb-close-btn" aria-label="Đóng" onClick={() => onClose()}>
                <X size={18} aria-hidden="true" />
              </Button>
            </div>
          )}
        </header>
        <div className="swb-loading-box" role="status">
          <p>{resource.status === 'loading' ? 'Đang tải quy trình…' : 'Chưa tải được quy trình.'}</p>
          {resource.status !== 'loading' && (
            <Button variant="secondary" onClick={resource.retry}>
              Tải lại quy trình
            </Button>
          )}
        </div>
      </section>
    );
  }

  const updateDefinition = (nextDefinition) => setEditing(nextDefinition);

  const patchStep = (index, patch) => {
    updateDefinition({
      ...definition,
      steps: steps.map((item, idx) => (idx === index ? { ...item, ...patch } : item))
    });
  };

  const addStep = () => {
    if (locked || steps.length >= 24) return;
    const defaultPhase = steps.length > 0 ? steps[steps.length - 1].phase : 'EXECUTION';
    const nextStep = createBlankStep(defaultPhase);
    updateDefinition({
      ...definition,
      steps: [...steps, nextStep]
    });
    setSelectedStepId(nextStep.stepId);
    setActiveTab('editor');
    setPreview(false);
    setMobileScreen('editor');
  };

  const reorderSteps = (fromIndex, toIndex) => {
    if (
      locked ||
      fromIndex < 0 ||
      toIndex < 0 ||
      fromIndex >= steps.length ||
      toIndex >= steps.length ||
      fromIndex === toIndex
    ) {
      return;
    }
    const nextSteps = [...steps];
    const [moved] = nextSteps.splice(fromIndex, 1);
    nextSteps.splice(toIndex, 0, moved);
    updateDefinition({ ...definition, steps: nextSteps });
    if (moved?.stepId) {
      setSelectedStepId(moved.stepId);
    }
  };

  const moveStep = (index, offset) => {
    reorderSteps(index, index + offset);
  };

  const confirmDeleteStep = (index) => {
    const remaining = steps.filter((_, idx) => idx !== index);
    const nextSelected = remaining[Math.min(index, remaining.length - 1)]?.stepId ?? null;
    updateDefinition({ ...definition, steps: remaining });
    setSelectedStepId(nextSelected);
    setConfirmState(null);
    if (!remaining.length) {
      setMobileScreen('list');
    }
  };

  const mutate = (action) => {
    const body = {
      expectedVersion: row.revision,
      ...(action === 'draft' ? { definition: JSON.parse(JSON.stringify(definition)) } : {})
    };
    command.execute((key) => api.template(service.id, action, body, key));
  };

  const handleLoadMoreHistory = async () => {
    const cursor = (history ?? row).nextCursor;
    if (!cursor || loadingHistoryMore || locked) return;
    setLoadingHistoryMore(true);
    try {
      const result = await api.read(service.id, {}, cursor);
      const currentItems = history?.history ?? row.history ?? [];
      const seen = new Set(currentItems.map((item) => item.revision));
      const merged = [...currentItems];
      for (const item of result.data?.history ?? []) {
        if (!seen.has(item.revision)) {
          seen.add(item.revision);
          merged.push(item);
        }
      }
      setHistory({
        ...result.data,
        history: merged
      });
      setHistoryError(false);
    } catch {
      setHistoryError(true);
    } finally {
      setLoadingHistoryMore(false);
    }
  };

  const handleCopyToDraft = (item) => {
    const copied = JSON.parse(JSON.stringify(item.definition));
    setEditing(copied);
    setSelectedStepId(copied?.steps?.[0]?.stepId ?? null);
    setActiveTab('editor');
    setPreview(false);
    setMobileScreen('list');
  };

  const historyItems = history?.history ?? row.history ?? [];
  const nextCursor = (history ?? row).nextCursor ?? null;

  let confirmConfig = null;
  if (confirmState?.kind === 'publish') {
    confirmConfig = {
      title: 'Áp dụng quy trình cho lịch đặt mới?',
      description: 'Phiên bản này sẽ có hiệu lực ngay sau khi xác nhận và không thể sửa trực tiếp sau khi công bố.',
      details: [
        'Chỉ áp dụng cho các lịch đặt mới được tạo sau thời điểm công bố.',
        'Các lịch đặt đã xác nhận trước đó giữ nguyên quy trình đã lưu.',
        ...(validation.publishWarnings.length ? validation.publishWarnings : [])
      ],
      confirmLabel: 'Xác nhận áp dụng',
      intent: 'primary',
      onConfirm: () => {
        setConfirmState(null);
        mutate('publications');
      }
    };
  } else if (confirmState?.kind === 'retire') {
    confirmConfig = {
      title: 'Ngừng dùng quy trình cho lịch đặt mới?',
      description:
        'Dịch vụ sẽ không còn quy trình đang áp dụng cho các lịch đặt mới. Lịch sử phiên bản và các lịch đã đặt được giữ nguyên.',
      details: ['Bản nháp hiện tại không bị xóa và có thể chỉnh sửa lại bất kỳ lúc nào.'],
      confirmLabel: 'Xác nhận ngừng dùng',
      intent: 'danger',
      onConfirm: () => {
        setConfirmState(null);
        mutate('retirements');
      }
    };
  } else if (confirmState?.kind === 'deleteStep') {
    const targetStep = steps[confirmState.stepIndex];
    confirmConfig = {
      title: `Xóa bước ${confirmState.stepIndex + 1}?`,
      description: `Bước "${targetStep?.title?.trim() || 'Nhiệm vụ mới'}" cùng các vị trí ảnh và trường dữ liệu của bước sẽ bị xóa khỏi bản nháp.`,
      confirmLabel: `Xóa bước ${confirmState.stepIndex + 1}`,
      intent: 'danger',
      onConfirm: () => confirmDeleteStep(confirmState.stepIndex)
    };
  } else if (confirmState?.kind === 'discardClose') {
    confirmConfig = {
      title: 'Đóng mà chưa lưu thay đổi?',
      description: 'Bản nháp đang có thay đổi chưa lưu lên máy chủ. Nếu đóng ngay, các chỉnh sửa vừa thực hiện sẽ bị mất.',
      confirmLabel: 'Bỏ thay đổi và đóng',
      cancelLabel: 'Ở lại chỉnh sửa',
      intent: 'danger',
      onConfirm: () => {
        setConfirmState(null);
        setEditing(null);
        onClose?.();
      }
    };
  } else if (confirmState?.kind === 'discardReload') {
    confirmConfig = {
      title: 'Tải lại quy trình từ máy chủ?',
      description: 'Các thay đổi chưa lưu trong bản nháp hiện tại sẽ bị hủy khi tải lại dữ liệu mới nhất.',
      confirmLabel: 'Hủy thay đổi và tải lại',
      cancelLabel: 'Ở lại chỉnh sửa',
      intent: 'danger',
      onConfirm: () => {
        setConfirmState(null);
        setEditing(null);
        setHistory(null);
        setHistoryError(false);
        resource.retry();
      }
    };
  }

  return (
    <section
      className="swb-root"
      data-mobile-screen={activeTab === 'editor' && !preview ? mobileScreen : 'list'}
      aria-label="Quy trình thực hiện dịch vụ"
    >
      <header className="swb-header">
        <div className="swb-header-main">
          <div className="swb-breadcrumb-line">
            <span>Dịch vụ và giá</span>
            <span aria-hidden="true">/</span>
            <span className="swb-breadcrumb-service">{service.name}</span>
          </div>
          <div className="swb-header-title-row">
            <h2>Quy trình thực hiện</h2>
            <span
              className={`swb-version-badge pwc-numeric ${row.published ? '' : 'swb-version-badge--none'}`}
            >
              {row.published ? `Đang áp dụng phiên bản ${row.published.revision}` : 'Chưa áp dụng quy trình'}
            </span>
            <span className={`swb-draft-badge ${isDirty ? 'is-dirty' : ''}`}>
              {isDirty ? 'Bản nháp · Chưa lưu' : 'Bản nháp có thể chỉnh sửa'}
            </span>
          </div>
        </div>

        <div className="swb-header-actions">
          <Button variant="ghost" disabled={locked} onClick={handleReloadClick}>
            <RefreshCw size={15} aria-hidden="true" />
            Tải lại quy trình
          </Button>
          <Button
            variant={preview ? 'secondary' : 'ghost'}
            aria-pressed={preview}
            onClick={() => setPreview((prev) => !prev)}
          >
            <Eye size={15} aria-hidden="true" />
            Xem trước cho pet sitter
          </Button>
          {onClose && (
            <Button variant="ghost" className="swb-close-btn" aria-label="Đóng" onClick={handleCloseClick}>
              <X size={18} aria-hidden="true" />
            </Button>
          )}
        </div>
      </header>

      <div className="swb-body">
        {!preview && (
          <div className="swb-toolbar">
            <div className="swb-tabs" role="tablist" aria-label="Chế độ quản lý quy trình">
              <button
                type="button"
                role="tab"
                className="swb-tab"
                aria-selected={activeTab === 'editor'}
                onClick={() => setActiveTab('editor')}
              >
                Chỉnh sửa bản nháp
              </button>
              <button
                type="button"
                role="tab"
                className="swb-tab"
                aria-selected={activeTab === 'history'}
                onClick={() => setActiveTab('history')}
              >
                Lịch sử áp dụng
              </button>
            </div>

            {activeTab === 'editor' && (
              <div className="swb-title-inline">
                <label htmlFor="swb-workflow-title">Tên quy trình</label>
                <input
                  id="swb-workflow-title"
                  maxLength={120}
                  disabled={locked}
                  value={definition.title ?? ''}
                  onChange={(event) => updateDefinition({ ...definition, title: event.target.value })}
                />
              </div>
            )}
          </div>
        )}

        {!preview && activeTab === 'editor' && (
          <>
            <div className="swb-info-banner">
              <div className="swb-info-banner-copy">
                <Info size={15} aria-hidden="true" />
                <span>
                  Áp dụng cho lịch đặt mới. Lịch đặt đã xác nhận giữ nguyên thông tin đã lưu. Các bước an toàn và ảnh
                  tiếp nhận, bàn giao là bắt buộc.
                </span>
              </div>
            </div>

            {(validation.globalErrors.length > 0 || validation.publishWarnings.length > 0) && (
              <div className="swb-publish-warning" role="status">
                {validation.globalErrors.length > 0 && (
                  <div>
                    <strong>Cần chỉnh sửa cấu hình:</strong>
                    <ul>
                      {validation.globalErrors.map((err, idx) => (
                        <li key={idx}>{err}</li>
                      ))}
                    </ul>
                  </div>
                )}
                {validation.publishWarnings.length > 0 && (
                  <div>
                    <strong>Lưu ý trước khi áp dụng:</strong>
                    <ul>
                      {validation.publishWarnings.map((warn, idx) => (
                        <li key={idx}>{warn}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}
          </>
        )}

        {preview ? (
          <WorkflowPreview definition={definition} onClose={() => setPreview(false)} />
        ) : activeTab === 'history' ? (
          <WorkflowVersionHistory
            historyItems={historyItems}
            nextCursor={nextCursor}
            historyError={historyError}
            loadingMore={loadingHistoryMore}
            locked={locked}
            onCopyToDraft={handleCopyToDraft}
            onLoadMore={handleLoadMoreHistory}
          />
        ) : (
          <div className="swb-workspace">
            <WorkflowStepNavigator
              steps={steps}
              selectedStepId={selectedStep?.stepId ?? null}
              stepIssuesById={validation.stepIssuesById}
              locked={locked}
              onSelectStep={(stepId) => {
                setSelectedStepId(stepId);
                setMobileScreen('editor');
              }}
              onAddStep={addStep}
              onMoveStep={moveStep}
              onReorderStep={reorderSteps}
            />

            <WorkflowStepEditor
              step={selectedStep}
              stepIndex={selectedIndex}
              stepIssues={selectedStep ? validation.stepIssuesById[selectedStep.stepId] ?? [] : []}
              locked={locked}
              onPatchStep={patchStep}
              onRequestDeleteStep={(index) => setConfirmState({ kind: 'deleteStep', stepIndex: index })}
              onAddFirstStep={addStep}
              onMobileBack={() => setMobileScreen('list')}
            />
          </div>
        )}
      </div>

      <WorkflowActionBar
        isDirty={isDirty}
        hasDraft={Boolean(row.draft)}
        hasPublished={Boolean(row.published)}
        issueCount={validation.totalIssueCount}
        command={command}
        locked={locked}
        onSaveDraft={() => mutate('draft')}
        onValidateDraft={() => mutate('validation')}
        onRequestPublish={() => setConfirmState({ kind: 'publish' })}
        onRequestRetire={() => setConfirmState({ kind: 'retire' })}
      />

      <WorkflowConfirmModal
        open={Boolean(confirmConfig)}
        title={confirmConfig?.title ?? ''}
        description={confirmConfig?.description ?? ''}
        details={confirmConfig?.details ?? []}
        confirmLabel={confirmConfig?.confirmLabel}
        cancelLabel={confirmConfig?.cancelLabel}
        intent={confirmConfig?.intent}
        busy={command.busy}
        onConfirm={confirmConfig?.onConfirm}
        onCancel={() => setConfirmState(null)}
      />
    </section>
  );
}
