import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, Camera, Check, ListChecks, ShieldAlert } from 'lucide-react';
import { Button, Notice } from '../../components/ui/index.js';
import { VisitEvidencePreview } from '../../components/common/VisitEvidencePreview.jsx';
import { workflowStatusLabels } from '../../components/common/CareWorkflowReport.jsx';
import { useSchedulingCommand } from '../../hooks/useSchedulingCommand.js';
import { useVisitPhotoPick } from '../../hooks/useVisitPhotoPick.js';
import '../../styles/care-workflow.css';

const PHASE_LABELS = { CHECK_IN: 'Tiếp nhận', EXECUTION: 'Thực hiện', CHECK_OUT: 'Bàn giao' };
const PHASE_ORDER = ['CHECK_IN', 'EXECUTION', 'CHECK_OUT'];

export function createEmptyTaskDraft(task) {
  return {
    note: task?.note ?? '',
    skipReason: '',
    values: { ...(task?.values ?? {}) },
    file: null,
    slot: task?.step?.photoSlots?.[0]?.photoSlotId ?? '',
    dirty: false,
    noteOpen: false,
    skipOpen: false,
    blockOpen: false
  };
}

function isTaskDone(item) {
  return (
    !['BLOCKED', 'NEEDS_REVIEW'].includes(item.status) &&
    (!item.step.required || item.status === 'COMPLETED' || (item.status === 'SKIPPED' && item.step.canSkip)) &&
    item.step.photoSlots.every(
      (slot) => item.evidence.filter((photo) => photo.photoSlotId === slot.photoSlotId).length >= slot.minPhotos
    )
  );
}

function TaskForm({
  row,
  task,
  position,
  api,
  visitId,
  locked,
  readOnly,
  draft,
  onUpdateDraft,
  onSaveTask,
  command,
  commandTaskKey,
  onJumpToTask,
  error,
  onError,
  earlierBlocker
}) {
  const blockNoteRef = useRef(null);
  const photoInputRef = useRef(null);
  const photoInputId = useId();
  const { preparing: preparingPhoto, pick: pickPhoto, cancel: cancelPhotoPick } = useVisitPhotoPick();
  const terminal = readOnly || ['COMPLETED', 'SKIPPED', 'BLOCKED', 'NEEDS_REVIEW'].includes(task.status);
  const busy = locked || command.busy || (command.pending && commandTaskKey !== task.taskKey);
  const isThisTaskPending = command.pending && commandTaskKey === task.taskKey;
  const isThisTaskBusy = command.busy && commandTaskKey === task.taskKey;
  const otherTaskPending = command.pending && commandTaskKey && commandTaskKey !== task.taskKey;
  const showNote = task.step.inputType === 'NOTE' || Boolean(draft.note?.trim()) || draft.noteOpen;

  const saveStateLabel = isThisTaskBusy
    ? 'Đang gửi…'
    : isThisTaskPending
      ? 'Chưa xác định kết quả'
      : draft.dirty
        ? 'Chưa lưu'
        : task.status !== 'PENDING'
          ? 'Đã lưu'
          : null;

  const saveStateTone = isThisTaskBusy
    ? 'sending'
    : isThisTaskPending
      ? 'pending'
      : draft.dirty
        ? 'dirty'
        : 'saved';

  function handleBlockClick() {
    if (draft.note?.trim()) {
      onSaveTask(task, 'BLOCKED');
      return;
    }
    onUpdateDraft(task.taskKey, (prev) => ({ ...prev, blockOpen: true, noteOpen: true }));
    globalThis.setTimeout(() => blockNoteRef.current?.focus(), 0);
  }

  return (
    <div className="care-workflow-card">
      <div className="care-workflow-card__top">
        <div className="care-workflow-card__eyebrow">
          <span>
            Bước {position + 1} · {task.petName || 'Cả buổi'}
          </span>
          <span className={`care-workflow-pill ${task.step.required ? 'is-required' : 'is-optional'}`}>
            {task.step.required ? 'Bắt buộc' : 'Tùy chọn'}
          </span>
          <span className="care-workflow-pill is-status" data-status={task.status}>
            {workflowStatusLabels[task.status] ?? task.status}
          </span>
          {saveStateLabel && (
            <span className="care-workflow-save-pill" data-save-state={saveStateTone} role="status">
              {saveStateLabel}
            </span>
          )}
        </div>
        <h4>{task.step.title}</h4>
      </div>

      {task.step.safetyCritical ? (
        <div className="care-workflow-safety" role="note">
          <AlertTriangle size={18} aria-hidden="true" />
          <div>
            <strong>Lưu ý an toàn</strong>
            <p>{task.step.instructions || 'Kiểm tra an toàn trước khi thực hiện. Nếu không chắc chắn, dừng và báo điều phối.'}</p>
          </div>
        </div>
      ) : (
        task.step.instructions && <p className="care-workflow-instructions">{task.step.instructions}</p>
      )}

      {!readOnly && earlierBlocker && (
        <div className="care-workflow-blocker" role="status">
          <p>
            Cần hoàn tất bước bắt buộc trước đó: <strong>{earlierBlocker.step.title}</strong>
            {earlierBlocker.petName ? ` · ${earlierBlocker.petName}` : ''}.
          </p>
          {onJumpToTask && (
            <Button variant="secondary" onClick={() => onJumpToTask(earlierBlocker)}>
              Mở bước bắt buộc trước đó
            </Button>
          )}
        </div>
      )}

      {otherTaskPending && (
        <p className="care-workflow-blocker" role="status">
          Đang có thao tác chờ xác nhận ở bước khác. Hãy kiểm tra lại bước đó trước khi gửi bước mới.
        </p>
      )}

      {task.evidence.length > 0 && (
        <div className="visit-evidence-gallery" aria-label="Ảnh đã lưu của bước này">
          {task.evidence.map((photo) => (
            <VisitEvidencePreview
              key={photo.mediaId}
              mediaId={photo.mediaId}
              read={api.readEvidence}
              label={task.step.photoSlots.find((item) => item.photoSlotId === photo.photoSlotId)?.title ?? 'Ảnh đã lưu'}
            />
          ))}
        </div>
      )}

      {terminal ? (
        <div className="care-workflow-terminal">
          {task.note && (
            <p>
              <strong>Ghi chú:</strong> {task.note}
            </p>
          )}
          {task.skipReason && (
            <p>
              <strong>Lý do bỏ qua:</strong> {task.skipReason}
            </p>
          )}
          {Object.entries(task.values ?? {}).map(([fieldId, value]) => (
            <p key={fieldId}>
              <strong>{task.step.fields.find((f) => f.fieldId === fieldId)?.label ?? fieldId}:</strong> {String(value)}
            </p>
          ))}
          {['BLOCKED', 'NEEDS_REVIEW'].includes(task.status) && (
            <p className="care-workflow-alert" role="alert">
              Đã chuyển điều phối xử lý. Chỉ tiếp tục sau khi được cho phép; không tự đánh dấu an toàn.
            </p>
          )}
        </div>
      ) : (
        <fieldset disabled={busy} className="care-workflow-fieldset">
          <legend className="care-workflow-legend">Ghi nhận nhiệm vụ</legend>

          {task.step.fields.length > 0 && (
            <div className="care-workflow-fields">
              {task.step.fields.map((field) => (
                <label key={field.fieldId}>
                  <span>
                    {field.label}
                    {field.required ? ' *' : ''}
                  </span>
                  <input
                    type={field.type === 'NUMBER' ? 'number' : 'text'}
                    min={field.min}
                    max={field.max}
                    maxLength={500}
                    value={draft.values[field.fieldId] ?? ''}
                    onChange={(event) => {
                      const nextValue =
                        field.type === 'NUMBER' && event.target.value !== ''
                          ? Number(event.target.value)
                          : event.target.value;
                      onUpdateDraft(task.taskKey, (prev) => ({
                        ...prev,
                        dirty: true,
                        values: { ...prev.values, [field.fieldId]: nextValue }
                      }));
                    }}
                  />
                </label>
              ))}
            </div>
          )}

          {task.step.photoSlots.length > 0 && (
            <div className="care-workflow-photos">
              <h5>Ảnh cần chụp ở bước này</h5>
              <ul className="care-workflow-slot-list">
                {task.step.photoSlots.map((photo) => {
                  const uploadedCount = task.evidence.filter((item) => item.photoSlotId === photo.photoSlotId).length;
                  const satisfied = uploadedCount >= photo.minPhotos;
                  return (
                    <li key={photo.photoSlotId} data-satisfied={satisfied}>
                      <div>
                        <strong>{photo.title}</strong>
                        {photo.instructions && <span> — {photo.instructions}</span>}
                      </div>
                      <span className="care-workflow-slot-count">
                        Đã có {uploadedCount}/{photo.minPhotos} ảnh bắt buộc (tối đa {photo.maxPhotos})
                      </span>
                    </li>
                  );
                })}
              </ul>
              <label>
                Vị trí ảnh đang gửi
                <select
                  className="care-workflow-select"
                  value={draft.slot}
                  onChange={(event) => {
                    const nextSlot = event.target.value;
                    cancelPhotoPick();
                    onError('');
                    onUpdateDraft(task.taskKey, (prev) => ({
                      ...prev,
                      slot: nextSlot,
                      file: null
                    }));
                  }}
                >
                  {task.step.photoSlots.map((photo) => (
                    <option value={photo.photoSlotId} key={photo.photoSlotId}>
                      {photo.title}
                    </option>
                  ))}
                </select>
              </label>
              <div className="sitter-file-picker">
                <label className="sitter-file-picker__label" htmlFor={photoInputId}>
                  <Camera size={18} aria-hidden="true" />
                  <span>Chụp hoặc chọn ảnh</span>
                </label>
                <div className="sitter-file-picker__control">
                  <input
                    id={photoInputId}
                    ref={photoInputRef}
                    key={`${task.taskKey}:${draft.slot}`}
                    className="sitter-file-picker__input"
                    type="file"
                    accept="image/jpeg,image/png"
                    capture="environment"
                    aria-label="Chụp hoặc chọn ảnh"
                    onChange={(event) => {
                      const selected = event.target.files?.[0] ?? null;
                      const taskKey = task.taskKey;
                      onError('');
                      onUpdateDraft(taskKey, (prev) => ({ ...prev, file: null }));
                      pickPhoto(
                        selected,
                        (photo) => onUpdateDraft(taskKey, (prev) => ({ ...prev, file: photo, dirty: Boolean(photo) || prev.dirty })),
                        () => onError('Chọn JPG/PNG tối đa 5 MB.')
                      );
                    }}
                  />
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={busy}
                    onClick={() => photoInputRef.current?.click()}
                  >
                    {draft.file ? 'Đổi ảnh' : 'Chọn ảnh'}
                  </Button>
                  <span className="sitter-file-picker__filename">
                    {preparingPhoto ? 'Đang chuẩn bị ảnh…' : draft.file ? draft.file.name : 'Chưa chọn ảnh nào'}
                  </span>
                </div>
              </div>
              <p className="care-workflow-hint">
                Ảnh JPG hoặc PNG; ảnh lớn được tự thu nhỏ trước khi gửi. Camera tùy thiết bị; không tự xác minh giờ chụp hoặc GPS.
              </p>
              {draft.file && (
                <VisitEvidencePreview
                  file={draft.file}
                  label="Ảnh nhiệm vụ đã chọn"
                  onRemove={() => {
                    onError('');
                    if (photoInputRef.current) photoInputRef.current.value = '';
                    onUpdateDraft(task.taskKey, (prev) => ({ ...prev, file: null }));
                  }}
                  disabled={busy}
                  onInvalid={onError}
                />
              )}
            </div>
          )}

          {showNote ? (
            <label>
              <span>{task.step.customerVisible ? 'Ghi chú (khách có thể xem)' : 'Ghi chú nội bộ'}</span>
              <textarea
                ref={blockNoteRef}
                rows={3}
                maxLength={1000}
                value={draft.note}
                placeholder={
                  draft.blockOpen
                    ? 'Nhập lý do không thể thực hiện an toàn để gửi điều phối…'
                    : 'Ghi nhận tình trạng hoặc chi tiết thực hiện…'
                }
                onChange={(event) => {
                  const nextNote = event.target.value;
                  onUpdateDraft(task.taskKey, (prev) => ({
                    ...prev,
                    note: nextNote,
                    dirty: true
                  }));
                }}
              />
            </label>
          ) : (
            <div>
              <Button
                variant="ghost"
                onClick={() => onUpdateDraft(task.taskKey, (prev) => ({ ...prev, noteOpen: true }))}
              >
                Thêm ghi chú cho bước này
              </Button>
            </div>
          )}

          <div className="care-workflow-actions">
            <Button
              variant="secondary"
              disabled={isThisTaskPending || preparingPhoto || (!!draft.file && !api.uploadEvidence) || !!error}
              onClick={() => onSaveTask(task, 'IN_PROGRESS')}
            >
              Lưu tiến độ
            </Button>
            <Button
              className="care-workflow-btn-primary"
              disabled={isThisTaskPending || preparingPhoto || (!!draft.file && !api.uploadEvidence) || !!error}
              onClick={() => onSaveTask(task, 'COMPLETED')}
            >
              Hoàn thành bước
            </Button>
          </div>

          {task.step.canSkip && (
            <div className="care-workflow-skip">
              {!draft.skipOpen && !draft.skipReason ? (
                <Button
                  variant="ghost"
                  onClick={() => onUpdateDraft(task.taskKey, (prev) => ({ ...prev, skipOpen: true }))}
                >
                  Bỏ qua có lý do
                </Button>
              ) : (
                <div className="care-workflow-skip__box">
                  <label>
                    Lý do bỏ qua
                    <textarea
                      rows={2}
                      maxLength={1000}
                      value={draft.skipReason}
                      onChange={(event) => {
                        const val = event.target.value;
                        onUpdateDraft(task.taskKey, (prev) => ({ ...prev, skipReason: val, dirty: true }));
                      }}
                    />
                  </label>
                  <Button
                    variant="secondary"
                    disabled={isThisTaskPending || preparingPhoto || !draft.skipReason.trim()}
                    onClick={() => onSaveTask(task, 'SKIPPED')}
                  >
                    Xác nhận bỏ qua
                  </Button>
                </div>
              )}
            </div>
          )}

          <div className="care-workflow-safety-actions">
            <Button
              variant="secondary"
              disabled={isThisTaskPending || preparingPhoto || (draft.blockOpen && !draft.note.trim())}
              onClick={handleBlockClick}
            >
              <ShieldAlert size={16} aria-hidden="true" />
              {draft.blockOpen && !draft.note.trim() ? 'Nhập lý do ở ghi chú rồi bấm gửi' : 'Không thể thực hiện an toàn'}
            </Button>
            <Link
              className="pwc-button pwc-button--secondary care-workflow-incident-link"
              to={`/visits/${encodeURIComponent(visitId)}/incidents/new`}
            >
              Báo cáo sự cố theo quy trình
            </Link>
          </div>
          <p className="care-workflow-hint">
            Bước bị chặn được chuyển vào bảng điều phối và gửi thông báo cho Staff/Admin. Liên hệ điều phối ngay khi có
            nguy cơ an toàn.
          </p>
        </fieldset>
      )}

      {error && (
        <Notice state="error" title="Chưa thể lưu bước">
          {error}
        </Notice>
      )}
      {command.message && commandTaskKey === task.taskKey && (
        <Notice
          state={
            command.messageTone === 'error'
              ? 'error'
              : command.messageTone === 'success'
                ? 'success'
                : isThisTaskPending || command.messageTone === 'pending'
                  ? 'warning'
                  : 'info'
          }
          title={command.message}
          action={
            isThisTaskPending ? (
              <Button disabled={command.busy} onClick={command.retry}>
                Kiểm tra lại cùng thao tác
              </Button>
            ) : undefined
          }
        />
      )}
    </div>
  );
}

export function VisitWorkflowExecution({
  row,
  api,
  visitId,
  onSaved,
  locked,
  phaseFilter = null,
  selectedTaskKey: controlledSelected,
  onSelectTask,
  draftsByTaskKey: controlledDrafts,
  onDraftChange,
  onDraftClear,
  onRequestStageSwitch,
  sharedCommandState = null,
  readOnly = false
}) {
  const workflow = row.workflow;
  const internalUploadedRef = useRef({});
  const uploadedByTaskRef = sharedCommandState?.uploadedByTaskRef ?? internalUploadedRef;
  const activeVisitRef = useRef(visitId);
  const [internalSelected, setInternalSelected] = useState(null);
  const [internalDrafts, setInternalDrafts] = useState({});
  const [petFilter, setPetFilter] = useState('ALL');
  const [mobileListOpen, setMobileListOpen] = useState(false);
  const [internalError, setInternalError] = useState('');
  const [internalCommandTaskKey, setInternalCommandTaskKey] = useState(null);

  const error = sharedCommandState ? sharedCommandState.error : internalError;
  const setError = sharedCommandState ? sharedCommandState.setError : setInternalError;
  const commandTaskKey = sharedCommandState ? sharedCommandState.commandTaskKey : internalCommandTaskKey;
  const setCommandTaskKey = sharedCommandState ? sharedCommandState.setCommandTaskKey : setInternalCommandTaskKey;
  const hasSharedCommand = Boolean(sharedCommandState);

  useEffect(() => {
    setPetFilter('ALL');
  }, [visitId]);

  useEffect(() => {
    activeVisitRef.current = visitId;
    if (!hasSharedCommand) {
      internalUploadedRef.current = {};
      setInternalError('');
      setInternalCommandTaskKey(null);
    }
  }, [visitId, hasSharedCommand]);

  const drafts = controlledDrafts ?? internalDrafts;
  const updateDraft = (taskKey, updater) => {
    if (onDraftChange) {
      onDraftChange(taskKey, updater);
    } else {
      setInternalDrafts((prev) => {
        const currentTask = workflow.tasks.find((item) => item.taskKey === taskKey);
        const base = prev[taskKey] ?? createEmptyTaskDraft(currentTask);
        return { ...prev, [taskKey]: updater(base) };
      });
    }
  };
  const clearDraft = (taskKey) => {
    delete uploadedByTaskRef.current[taskKey];
    if (onDraftClear) {
      onDraftClear(taskKey);
    } else {
      setInternalDrafts((prev) => {
        if (!(taskKey in prev)) return prev;
        const copy = { ...prev };
        delete copy[taskKey];
        return copy;
      });
    }
  };

  const selectedKey = controlledSelected !== undefined ? controlledSelected : internalSelected;
  const chooseTask = (taskItem) => {
    if (!taskItem) return;
    setError('');
    setMobileListOpen(false);
    if (phaseFilter && taskItem.step.phase !== phaseFilter && onRequestStageSwitch) {
      onRequestStageSwitch(taskItem.step.phase, taskItem.taskKey);
      return;
    }
    if (onSelectTask) {
      onSelectTask(taskItem.taskKey);
    } else {
      setInternalSelected(taskItem.taskKey);
    }
  };

  const scopedTasks = useMemo(
    () => (phaseFilter ? workflow.tasks.filter((item) => item.step.phase === phaseFilter) : workflow.tasks),
    [workflow.tasks, phaseFilter]
  );

  const defaultPhase = phaseFilter ?? (row.state === 'ASSIGNED' ? 'CHECK_IN' : 'EXECUTION');
  const activeTask =
    scopedTasks.find((item) => item.taskKey === selectedKey) ??
    scopedTasks.find((item) => item.step.phase === defaultPhase && !['COMPLETED', 'SKIPPED'].includes(item.status)) ??
    scopedTasks.find((item) => !['COMPLETED', 'SKIPPED'].includes(item.status)) ??
    scopedTasks[0] ??
    null;

  const internalCommand = useSchedulingCommand((result) => {
    if (sharedCommandState) return;
    const finishedKey = result?.savedTaskKey;
    const savedStatus = result?.savedStatus;
    if (finishedKey) {
      clearDraft(finishedKey);
      if (['COMPLETED', 'SKIPPED'].includes(savedStatus)) {
        const currentIdx = scopedTasks.findIndex((item) => item.taskKey === finishedKey);
        const nextTask =
          scopedTasks.slice(currentIdx + 1).find((item) => item.taskKey !== finishedKey && !['COMPLETED', 'SKIPPED'].includes(item.status)) ??
          scopedTasks.find((item) => item.taskKey !== finishedKey && !['COMPLETED', 'SKIPPED'].includes(item.status));
        if (nextTask) {
          if (onSelectTask) onSelectTask(nextTask.taskKey);
          else setInternalSelected(nextTask.taskKey);
        }
      }
    }
    setCommandTaskKey(null);
    onSaved?.(result);
  });
  const command = sharedCommandState?.command ?? internalCommand;

  function saveTask(targetTask, status) {
    const taskDraft = drafts[targetTask.taskKey] ?? createEmptyTaskDraft(targetTask);
    const payload = {
      expectedVersion: row.version,
      taskKey: targetTask.taskKey,
      status,
      note: taskDraft.note ?? '',
      skipReason: taskDraft.skipReason ?? '',
      values: { ...(taskDraft.values ?? {}) }
    };
    const selectedFile = taskDraft.file;
    const photoSlotId = taskDraft.slot || targetTask.step.photoSlots[0]?.photoSlotId || '';
    const uploadKey = globalThis.crypto.randomUUID();
    let mediaId =
      uploadedByTaskRef.current[targetTask.taskKey]?.file === selectedFile
        ? uploadedByTaskRef.current[targetTask.taskKey].mediaId
        : null;

    setError('');
    setCommandTaskKey(targetTask.taskKey);
    command.execute(async (key) => {
      if (selectedFile && !mediaId) {
        const result = await api.uploadEvidence(selectedFile, uploadKey, visitId);
        if (result?.state !== 'READY' || !/^[a-f0-9]{64}$/.test(result.id ?? '')) {
          throw new Error('Upload acknowledgement missing');
        }
        mediaId = result.id;
        uploadedByTaskRef.current[targetTask.taskKey] = { file: selectedFile, mediaId };
      }
      if (activeVisitRef.current !== visitId) throw new Error('Visit workspace closed');
      try {
        const res = await api.saveWorkflowTask(
          visitId,
          { ...payload, ...(mediaId ? { mediaId, photoSlotId } : {}) },
          key
        );
        return { ...res, savedTaskKey: targetTask.taskKey, savedStatus: status };
      } catch (failure) {
        setError(failure.missingTasks?.length ? 'Còn thiếu ảnh hoặc nhiệm vụ bắt buộc ở bước này.' : '');
        throw failure;
      }
    });
  }

  const allIndex = workflow.tasks.findIndex((item) => item.taskKey === activeTask?.taskKey);
  const phaseAllowed =
    !readOnly &&
    (row.state === 'ASSIGNED'
      ? activeTask?.step.phase === 'CHECK_IN'
      : row.state === 'IN_PROGRESS' && activeTask?.step.phase !== 'CHECK_IN');
  const earlierBlocker = activeTask
    ? workflow.tasks
        .slice(0, allIndex)
        .find((item) => item.step.phase === activeTask.step.phase && item.step.required && !isTaskDone(item)) ?? null
    : null;
  const checkoutReady =
    activeTask?.step.phase !== 'CHECK_OUT' ||
    workflow.tasks.filter((item) => item.step.phase !== 'CHECK_OUT').every(isTaskDone);
  const writable = Boolean(activeTask && phaseAllowed && !earlierBlocker && checkoutReady && !locked);

  // Pet filter options computed over visible tasks in rail
  const petFilterOptions = useMemo(() => {
    const petMap = new Map();
    let hasVisit = false;
    for (const item of workflow.tasks) {
      if (item.petId && item.petName) petMap.set(item.petId, item.petName);
      if (!item.petId) hasVisit = true;
    }
    if (petMap.size <= 1 && !(petMap.size === 1 && hasVisit)) return [];
    return [
      { key: 'ALL', label: 'Tất cả' },
      ...[...petMap.entries()].map(([id, name]) => ({ key: `pet:${id}`, label: name })),
      ...(hasVisit ? [{ key: 'visit', label: 'Cả buổi' }] : [])
    ];
  }, [workflow.tasks]);

  const filteredTasks = useMemo(() => {
    if (petFilter === 'ALL') return workflow.tasks;
    if (petFilter === 'visit') return workflow.tasks.filter((item) => !item.petId);
    const id = petFilter.slice(4);
    return workflow.tasks.filter((item) => item.petId === id);
  }, [workflow.tasks, petFilter]);

  const completedCount = workflow.tasks.filter((t) => t.status === 'COMPLETED').length;
  const skippedCount = workflow.tasks.filter((t) => t.status === 'SKIPPED').length;
  const activeDraft = activeTask ? drafts[activeTask.taskKey] ?? createEmptyTaskDraft(activeTask) : null;

  const groupedPhases = useMemo(() => {
    return PHASE_ORDER.map((phase) => ({
      phase,
      label: PHASE_LABELS[phase],
      items: filteredTasks
        .map((item) => ({ item, position: workflow.tasks.findIndex((w) => w.taskKey === item.taskKey) }))
        .filter(({ item }) => item.step.phase === phase)
    })).filter((group) => group.items.length > 0);
  }, [filteredTasks, workflow.tasks]);

  if (!scopedTasks.length) {
    return null;
  }

  const taskListContent = (
    <div className="care-workflow-rail-inner">
      <div className="care-workflow-rail-header">
        <div className="care-workflow-rail-title">
          <h3>{workflow.title}</h3>
          <span className="care-workflow-version">Quy trình v{workflow.revision}</span>
        </div>
        <p className="care-workflow-counts">
          Đã thực hiện {completedCount}
          {skippedCount > 0 ? ` · Bỏ qua ${skippedCount}` : ''} / {workflow.total} bước
        </p>
        <progress value={workflow.completed} max={workflow.total || 1} aria-label="Tiến độ nhiệm vụ" />
      </div>

      {petFilterOptions.length > 0 && (
        <div className="care-workflow-pet-filters" role="group" aria-label="Lọc theo thú cưng">
          {petFilterOptions.map((opt) => (
            <button
              key={opt.key}
              type="button"
              className="care-workflow-pet-chip"
              aria-pressed={petFilter === opt.key}
              onClick={() => setPetFilter(opt.key)}
            >
              {opt.label}
            </button>
          ))}
        </div>
      )}

      <div aria-label="Danh sách bước quy trình" className="care-workflow-task-list">
        {groupedPhases.map((group) => (
          <div key={group.phase} className="care-workflow-phase-group">
            <h4 className="care-workflow-phase-heading">{group.label}</h4>
            {group.items.map(({ item, position }) => {
              const hasDraft = Boolean(drafts[item.taskKey]?.dirty);
              const isSelected = item.taskKey === activeTask?.taskKey;
              return (
                <button
                  key={item.taskKey}
                  type="button"
                  className="care-workflow-task-link"
                  aria-pressed={isSelected}
                  data-status={item.status}
                  onClick={() => chooseTask(item)}
                >
                  <span className="care-workflow-task-number" aria-hidden="true">
                    {item.status === 'COMPLETED' ? <Check size={15} /> : position + 1}
                  </span>
                  <span className="care-workflow-task-copy">
                    <strong>
                      {item.step.title} · {item.petName || 'Cả buổi'}
                    </strong>
                    <small>
                      {workflowStatusLabels[item.status]}
                      {hasDraft ? ' · Chưa lưu' : ''}
                    </small>
                  </span>
                </button>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );

  return (
    <section className="care-workflow" aria-label="Thực hiện quy trình dịch vụ">
      <div className="care-workflow-mobile-bar">
        <Button
          variant="secondary"
          className="care-workflow-mobile-picker-btn"
          aria-expanded={mobileListOpen}
          onClick={() => setMobileListOpen((value) => !value)}
        >
          <ListChecks size={18} aria-hidden="true" />
          <span>
            Danh sách bước · {workflow.completed}/{workflow.total} đã xử lý
          </span>
        </Button>
        <span className="care-workflow-version">v{workflow.revision}</span>
      </div>

      {mobileListOpen && (
        <div className="care-workflow-mobile-drawer" role="region" aria-label="Chọn bước quy trình">
          <div className="care-workflow-mobile-drawer__head">
            <strong>Chọn bước cần làm</strong>
            <Button variant="ghost" onClick={() => setMobileListOpen(false)}>
              Đóng
            </Button>
          </div>
          {taskListContent}
        </div>
      )}

      <div className="care-workflow-split">
        <aside className="care-workflow-rail" aria-label="Mục lục quy trình dịch vụ">
          {taskListContent}
        </aside>

        <div className="care-workflow-main">
          {!readOnly && !writable && (
            <p className="care-workflow-phase-notice" role="status">
              Bước này chỉ mở đúng giai đoạn, sau các nhiệm vụ bắt buộc trước đó và trong thời gian ca cho phép.
            </p>
          )}
          {activeTask && activeDraft && (
            <TaskForm
              task={activeTask}
              position={allIndex}
              row={row}
              api={api}
              visitId={visitId}
              locked={!writable}
              readOnly={readOnly}
              draft={activeDraft}
              onUpdateDraft={updateDraft}
              onSaveTask={saveTask}
              command={command}
              commandTaskKey={commandTaskKey}
              onJumpToTask={chooseTask}
              error={error}
              onError={setError}
              earlierBlocker={phaseAllowed ? earlierBlocker : null}
            />
          )}
        </div>
      </div>
    </section>
  );
}
