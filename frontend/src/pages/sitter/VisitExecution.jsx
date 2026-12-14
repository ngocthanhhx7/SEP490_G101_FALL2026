import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Camera, Check, CheckCircle2, ClipboardCheck, LogIn, LogOut, Scissors, Flag } from 'lucide-react';
import { useApiResource } from '../../hooks/useApiResource.js';
import { useSchedulingCommand } from '../../hooks/useSchedulingCommand.js';
import { Button, Notice, Toast } from '../../components/ui/index.js';
import { VisitEvidencePreview } from '../../components/common/VisitEvidencePreview.jsx';
import { VisitTravel } from '../../components/common/VisitTravel.jsx';
import { formatVietnamTime, formatVietnamTimeDate } from '../../utils/calendar-date.js';
import { createEmptyTaskDraft, VisitWorkflowExecution } from './VisitWorkflowExecution.jsx';

const MSG01 = 'Trường này là bắt buộc.';
const MSG85 = 'Checklist đã được lưu.';
const pendingToastByVisit = new Map();
const date = (value) => formatVietnamTimeDate(value) ?? 'Chưa ghi nhận';
const timeVietnam = (value) => formatVietnamTime(value);
const labels = { 'service-scope': 'Thực hiện nội dung dịch vụ', 'pet-condition': 'Ghi nhận tình trạng thú cưng sau chăm sóc' };
const states = {
  ASSIGNED: 'Đã nhận',
  IN_PROGRESS: 'Đang làm',
  COMPLETED: 'Đã xong',
  STAFF_CLOSED: 'Buổi đã được điều phối đóng',
  CANCELLED: 'Buổi đã hủy'
};

function isWorkflowTaskComplete(task) {
  return (
    !['BLOCKED', 'NEEDS_REVIEW'].includes(task.status) &&
    (!task.step.required || task.status === 'COMPLETED' || (task.status === 'SKIPPED' && task.step.canSkip)) &&
    task.step.photoSlots.every(
      (slot) => task.evidence.filter((photo) => photo.photoSlotId === slot.photoSlotId).length >= slot.minPhotos
    )
  );
}

function describeMissingReasons(task) {
  const reasons = [];
  if (['BLOCKED', 'NEEDS_REVIEW'].includes(task.status)) reasons.push('đang chờ điều phối');
  else if (task.step.required && !['COMPLETED', 'SKIPPED'].includes(task.status)) reasons.push('chưa hoàn thành bước');
  for (const slot of task.step.photoSlots) {
    const have = task.evidence.filter((photo) => photo.photoSlotId === slot.photoSlotId).length;
    if (have < slot.minPhotos) reasons.push(`thiếu ảnh ${slot.title} (${have}/${slot.minPhotos})`);
  }
  return reasons.join(', ');
}

export function VisitExecution({ api, visitId, onChanged, reloadSignal = 0, onSummary, onFocusCare }) {
  const active = useRef(visitId);
  const lastRowRef = useRef(null);
  const upload = useRef(null);
  const input = useRef(null);
  const noteInput = useRef(null);
  const prevReloadRef = useRef(reloadSignal);
  const prevStateRef = useRef(null);
  const prevExecDoneRef = useRef(false);
  const careAckBaseDataRef = useRef(null);
  const workflowUploadedRef = useRef({});
  const stageTabRefs = useRef({});

  const [file, setFile] = useState(null);
  const [items, setItems] = useState({});
  const [fileError, setFileError] = useState('');
  const [customerNote, setCustomerNote] = useState(null);
  const [noteError, setNoteError] = useState('');
  const [noteTouched, setNoteTouched] = useState(false);
  const [toastMessage, setToastMessage] = useState('');
  const [clockReading, setClockReading] = useState(null);
  const [stage, setStage] = useState(null);
  const [selectedTaskKey, setSelectedTaskKey] = useState(null);
  const [workflowDrafts, setWorkflowDrafts] = useState({});
  const [careJustAcked, setCareJustAcked] = useState(false);
  const [workflowCommandTaskKey, setWorkflowCommandTaskKey] = useState(null);
  const [workflowError, setWorkflowError] = useState('');

  useEffect(() => {
    active.current = visitId;
    lastRowRef.current = null;
    upload.current = null;
    prevStateRef.current = null;
    prevExecDoneRef.current = false;
    careAckBaseDataRef.current = null;
    workflowUploadedRef.current = {};
    setFile(null);
    setItems({});
    setCustomerNote(null);
    setNoteError('');
    setNoteTouched(false);
    setToastMessage('');
    setStage(null);
    setSelectedTaskKey(null);
    setWorkflowDrafts({});
    setCareJustAcked(false);
    setWorkflowCommandTaskKey(null);
    setWorkflowError('');
    return () => {
      active.current = null;
    };
  }, [visitId]);

  const load = useCallback(({ signal }) => api.execution(visitId, { signal }), [api, visitId]);
  const resource = useApiResource(load);

  useEffect(() => {
    if (reloadSignal !== prevReloadRef.current) {
      prevReloadRef.current = reloadSignal;
      careAckBaseDataRef.current = lastRowRef.current;
      setCareJustAcked(true);
      resource.retry();
    }
  }, [reloadSignal, resource.retry]);

  if (resource.status === 'success' && resource.data) {
    lastRowRef.current = resource.data;
  } else if (resource.status === 'error' || resource.status === 'forbidden') {
    lastRowRef.current = null;
  }

  const resolvedRow =
    resource.status === 'success'
      ? resource.data
      : resource.status === 'loading' && lastRowRef.current
        ? {
            ...lastRowRef.current,
            ...(careJustAcked ? { careInstructionsPendingAck: false } : {})
          }
        : null;

  useEffect(() => {
    if (!careJustAcked) return;
    if (
      resource.status === 'error' ||
      resource.status === 'forbidden' ||
      (resource.status === 'success' && resource.data !== careAckBaseDataRef.current)
    ) {
      careAckBaseDataRef.current = null;
      setCareJustAcked(false);
    }
  }, [careJustAcked, resource.status, resource.data]);

  useEffect(() => {
    if (!resource.data) return undefined;
    const receivedAt = globalThis.performance.now();
    const server = Date.parse(resource.data.serverNow);
    const base = Number.isFinite(server) ? server : Date.now();
    const update = () => setClockReading({ row: resource.data, time: base + globalThis.performance.now() - receivedAt });
    update();
    const timer = globalThis.setInterval(update, 1000);
    return () => globalThis.clearInterval(timer);
  }, [resource.data]);

  useEffect(() => {
    const pending = pendingToastByVisit.get(visitId);
    if (!pending) return;
    if (resource.status === 'error' || resource.status === 'forbidden') {
      pendingToastByVisit.delete(visitId);
      return;
    }
    if (resource.status !== 'success' || !resource.data) return;
    if (pending === 'CHECK_IN' && resource.data.checkInAt) {
      const hhmm = timeVietnam(resource.data.checkInAt);
      if (hhmm) setToastMessage(`Bạn đã check-in lúc ${hhmm}.`);
      pendingToastByVisit.delete(visitId);
    } else if (pending === 'CHECK_OUT' && resource.data.checkOutAt) {
      const hhmm = timeVietnam(resource.data.checkOutAt);
      if (hhmm) setToastMessage(`Bạn đã check-out lúc ${hhmm}. Báo cáo chăm sóc đã được gửi cho khách.`);
      pendingToastByVisit.delete(visitId);
    } else if (pending === 'CHECKLIST') {
      if (resource.data.checklistSaved) setToastMessage(MSG85);
      pendingToastByVisit.delete(visitId);
    }
  }, [visitId, resource.status, resource.data]);

  const row = resolvedRow;
  const versioned = row?.workflow?.mode === 'VERSIONED';
  const workflowTasks = row?.workflow?.tasks ?? [];
  const hasExecutionTasks = versioned && workflowTasks.some((task) => task.step.phase === 'EXECUTION');
  const hasCheckInTasks = versioned && workflowTasks.some((task) => task.step.phase === 'CHECK_IN');
  const hasCheckOutTasks = versioned && workflowTasks.some((task) => task.step.phase === 'CHECK_OUT');
  const executionPhaseDone =
    !versioned || workflowTasks.filter((task) => task.step.phase === 'EXECUTION').every(isWorkflowTaskComplete);
  const executionAllHandled =
    !versioned ||
    workflowTasks
      .filter((task) => task.step.phase === 'EXECUTION')
      .every((task) => isWorkflowTaskComplete(task) && ['COMPLETED', 'SKIPPED'].includes(task.status));

  const serverTime = Date.parse(row?.serverNow);
  const time =
    clockReading && clockReading.row === row
      ? clockReading.time
      : Number.isFinite(serverTime)
        ? serverTime
        : Date.now();
  const opensAt =
    row?.checkInOpensAt ??
    (Number.isFinite(Date.parse(row?.startAt)) ? new Date(Date.parse(row.startAt) - 1800000).toISOString() : null);
  const early = row?.state === 'ASSIGNED' && opensAt && time < Date.parse(opensAt);
  const expiresAt = row?.state === 'ASSIGNED' ? row?.checkInClosesAt ?? row?.endAt : row?.checkOutClosesAt;
  const expired = Boolean(expiresAt && time > Date.parse(expiresAt));

  const summaryRequired = row?.checklistItemIds;
  const summaryChecklistSaved = row
    ? row.checklistSaved ??
      (Boolean(row.checklist?.length) &&
        Array.isArray(summaryRequired) &&
        summaryRequired.every((id) =>
          row.checklist.some(
            (item) => item.itemId === id && (item.status === 'DONE' || (item.status === 'SKIPPED' && item.reason?.trim()))
          )
        ))
    : false;
  const summaryChecklistReady =
    summaryChecklistSaved || (versioned && Array.isArray(summaryRequired) && !summaryRequired.length);
  const summaryHasCustomerNote = Boolean((customerNote ?? row?.customerNote ?? '').trim());
  const checkOutTasksDone =
    !versioned || workflowTasks.filter((task) => task.step.phase === 'CHECK_OUT').every(isWorkflowTaskComplete);

  let nextStep = null;
  if (row?.state === 'IN_PROGRESS') {
    if (expired) {
      nextStep = { text: 'Đã quá hạn check-out. Liên hệ hỗ trợ công việc để đối chiếu.', stage: 'CHECK_OUT' };
    } else if (versioned && hasExecutionTasks && !executionPhaseDone) {
      const remaining = workflowTasks.filter(
        (task) => task.step.phase === 'EXECUTION' && !isWorkflowTaskComplete(task)
      );
      if (remaining.length > 0) {
        nextStep = {
          text: `Thực hiện: ${remaining[0].step.title} (còn ${remaining.length} bước chăm sóc)`,
          stage: 'EXECUTION',
          taskKey: remaining[0].taskKey
        };
      }
    } else if (versioned && hasCheckOutTasks && !checkOutTasksDone) {
      const firstOut = workflowTasks.find(
        (task) => task.step.phase === 'CHECK_OUT' && !isWorkflowTaskComplete(task)
      );
      nextStep = {
        text: firstOut ? `Hoàn tất bước bàn giao: ${firstOut.step.title}` : 'Hoàn tất các bước bàn giao trong quy trình',
        stage: 'CHECK_OUT',
        taskKey: firstOut?.taskKey
      };
    } else if (!Array.isArray(summaryRequired) && (!versioned || (row.checklistItems?.length ?? 0) > 0)) {
      nextStep = null;
    } else if (!summaryChecklistReady) {
      nextStep = { text: 'Lưu checklist ở mục Check-out', stage: 'CHECK_OUT' };
    } else if (!summaryHasCustomerNote) {
      nextStep = { text: 'Viết ghi chú cho khách và chụp ảnh check-out', stage: 'CHECK_OUT' };
    } else {
      nextStep = {
        text: file
          ? 'Kiểm tra ảnh và bấm Check-out hoàn tất ca'
          : 'Chụp ảnh bằng chứng và bấm Check-out hoàn tất ca',
        stage: 'CHECK_OUT'
      };
    }
  }
  const nextStepKey = nextStep ? `${nextStep.stage}:${nextStep.taskKey ?? ''}:${nextStep.text}` : '';

  useEffect(() => {
    if (!row) return;
    const pets = [];
    const seen = new Set();
    for (const t of row.workflow?.tasks ?? []) {
      if (t.petName && !seen.has(t.petName)) {
        seen.add(t.petName);
        pets.push({ id: t.petId, name: t.petName });
      }
    }
    onSummary?.({
      state: row.state,
      pets,
      careInstructionsPendingAck: row.careInstructionsPendingAck === true,
      nextStep
    });
  }, [row, onSummary, nextStepKey]);

  useEffect(() => {
    if (!row) return;
    const naturalStage =
      row.state === 'ASSIGNED'
        ? 'CHECK_IN'
        : row.state === 'IN_PROGRESS'
          ? hasExecutionTasks && !executionPhaseDone
            ? 'EXECUTION'
            : 'CHECK_OUT'
          : 'EXECUTION';

    if (prevStateRef.current !== row.state) {
      prevStateRef.current = row.state;
      prevExecDoneRef.current = executionAllHandled;
      setStage(naturalStage);
      return;
    }
    if (!stage) {
      setStage(naturalStage);
    } else if (row.state === 'IN_PROGRESS' && hasExecutionTasks && !prevExecDoneRef.current && executionAllHandled && stage === 'EXECUTION') {
      setStage('CHECK_OUT');
    }
    prevExecDoneRef.current = executionAllHandled;
  }, [row, stage, hasExecutionTasks, executionPhaseDone, executionAllHandled]);

  function clearFile() {
    setFile(null);
    setFileError('');
    upload.current = null;
    if (input.current) input.current.value = '';
  }

  const command = useSchedulingCommand((result) => {
    if (result?.action === 'check-ins') pendingToastByVisit.set(visitId, 'CHECK_IN');
    if (result?.action === 'check-outs') pendingToastByVisit.set(visitId, 'CHECK_OUT');
    if (result?.action === 'checklists') {
      if (result.noteOnly) setCustomerNote(null);
      else {
        pendingToastByVisit.set(visitId, 'CHECKLIST');
        setItems({});
      }
    } else {
      clearFile();
      setCustomerNote(null);
      onChanged?.();
    }
    resource.retry();
  });

  const handleDraftChange = useCallback(
    (taskKey, updater) => {
      setWorkflowDrafts((prev) => {
        const currentTask = row?.workflow?.tasks?.find((item) => item.taskKey === taskKey);
        const base = prev[taskKey] ?? createEmptyTaskDraft(currentTask);
        return { ...prev, [taskKey]: updater(base) };
      });
    },
    [row?.workflow?.tasks]
  );

  const handleDraftClear = useCallback((taskKey) => {
    delete workflowUploadedRef.current[taskKey];
    setWorkflowDrafts((prev) => {
      if (!(taskKey in prev)) return prev;
      const copy = { ...prev };
      delete copy[taskKey];
      return copy;
    });
  }, []);

  const workflowCommand = useSchedulingCommand((result) => {
    const finishedKey = result?.savedTaskKey;
    const savedStatus = result?.savedStatus;
    if (finishedKey) {
      handleDraftClear(finishedKey);
      if (['COMPLETED', 'SKIPPED'].includes(savedStatus)) {
        const currentTasks = lastRowRef.current?.workflow?.tasks ?? [];
        const finishedTask = currentTasks.find((item) => item.taskKey === finishedKey);
        const phaseTasks = finishedTask
          ? currentTasks.filter((item) => item.step.phase === finishedTask.step.phase)
          : currentTasks;
        const currentIdx = phaseTasks.findIndex((item) => item.taskKey === finishedKey);
        const nextTask =
          phaseTasks
            .slice(currentIdx + 1)
            .find((item) => item.taskKey !== finishedKey && !['COMPLETED', 'SKIPPED'].includes(item.status)) ??
          phaseTasks.find(
            (item) => item.taskKey !== finishedKey && !['COMPLETED', 'SKIPPED'].includes(item.status)
          );
        if (nextTask) setSelectedTaskKey(nextTask.taskKey);
      }
    }
    setWorkflowCommandTaskKey(null);
    resource.retry();
    onChanged?.();
  });

  const sharedWorkflowCommandState = useMemo(
    () => ({
      uploadedByTaskRef: workflowUploadedRef,
      command: workflowCommand,
      commandTaskKey: workflowCommandTaskKey,
      setCommandTaskKey: setWorkflowCommandTaskKey,
      error: workflowError,
      setError: setWorkflowError
    }),
    [workflowCommand, workflowCommandTaskKey, workflowError]
  );

  if (!row && resource.status === 'loading') return <p role="status">Đang tải tiến độ ca…</p>;
  if (!row) {
    return (
      <Notice
        state="error"
        title="Chưa tải được tiến độ ca."
        action={
          <Button variant="secondary" onClick={resource.retry}>
            Tải lại tiến độ
          </Button>
        }
      />
    );
  }

  const locked = command.busy || command.pending || workflowCommand.busy || workflowCommand.pending;
  const workflowLocked = command.busy || command.pending;

  function evidence(action) {
    if (!file || fileError || locked || early || expired) return;
    if (action === 'check-outs') {
      const currentNote = customerNote ?? row.customerNote ?? '';
      if (!currentNote.trim()) {
        setNoteError(MSG01);
        noteInput.current?.focus();
        return;
      }
    }
    setNoteError('');
    setToastMessage('');
    const selectedFile = file;
    const expectedVersion = row.version;
    const uploadKey = globalThis.crypto.randomUUID();
    const noteToSend = action === 'check-outs' && customerNote !== null ? customerNote : undefined;
    let mediaId = upload.current?.file === file ? upload.current.mediaId : null;
    command.execute(async (key) => {
      if (!mediaId) {
        const uploaded = await api.uploadEvidence(selectedFile, uploadKey, visitId);
        if (!/^[a-f0-9]{64}$/i.test(uploaded?.id ?? '') || uploaded.state !== 'READY') {
          throw new Error('Upload acknowledgement missing');
        }
        mediaId = uploaded.id;
        upload.current = { file: selectedFile, mediaId };
      }
      if (active.current !== visitId) throw new Error('Visit workspace closed');
      const payload = { expectedVersion, mediaId, ...(noteToSend !== undefined ? { customerNote: noteToSend } : {}) };
      try {
        const result = await api.executeVisit(visitId, action, payload, key);
        return { ...result, action };
      } catch (failure) {
        if (failure?.fieldErrors?.customerNote) {
          setNoteError(failure.fieldErrors.customerNote);
          noteInput.current?.focus();
        }
        throw failure;
      }
    });
  }

  const required = row.checklistItemIds;
  const missingChecklist = !Array.isArray(required);
  const checklistHelp = 'Thiếu checklist của buổi. Hãy liên hệ nhân viên điều phối để kiểm tra trước khi check-out.';
  const allChecklistItems = row.checklistItems?.length
    ? row.checklistItems
    : Array.isArray(required)
      ? required.map((id) => ({ itemId: id, label: labels[id] || id, required: true }))
      : [];
  const label = (id) => allChecklistItems.find((item) => item.itemId === id)?.label || labels[id] || id;
  const checklistSaved =
    row.checklistSaved ??
    (Boolean(row.checklist?.length) &&
      Array.isArray(required) &&
      required.every((id) =>
        row.checklist.some(
          (item) => item.itemId === id && (item.status === 'DONE' || (item.status === 'SKIPPED' && item.reason?.trim()))
        )
      ));
  const current = (id) =>
    (checklistSaved ? undefined : items[id]) ??
    row.checklist?.find((item) => item.itemId === id) ?? { itemId: id, status: '', reason: '' };
  const complete =
    Array.isArray(required) &&
    required.every((id) => {
      const item = current(id);
      return item.status === 'DONE' || (item.status === 'SKIPPED' && item.reason?.trim());
    });
  const chosenChecklist = allChecklistItems
    .map((entry) => current(entry.itemId))
    .filter((item) => item.status === 'DONE' || (item.status === 'SKIPPED' && item.reason?.trim()));

  const checkInBlockedByInstructions = row.state === 'ASSIGNED' && row.careInstructionsPendingAck === true;
  const phaseComplete = (phase) =>
    !versioned || workflowTasks.filter((task) => task.step.phase === phase).every(isWorkflowTaskComplete);
  const workflowReady =
    !versioned || (row.state === 'ASSIGNED' ? phaseComplete('CHECK_IN') : ['CHECK_IN', 'EXECUTION', 'CHECK_OUT'].every(phaseComplete));
  const checkoutChecklistReady = checklistSaved || (versioned && Array.isArray(required) && !required.length);
  const currentCustomerNote = customerNote ?? row.customerNote ?? '';
  const hasCustomerNote = Boolean(currentCustomerNote.trim());
  const otherCheckoutReady = row.state === 'IN_PROGRESS' && workflowReady && checkoutChecklistReady && Boolean(file) && !fileError;
  const displayedNoteError = noteError || (row.state === 'IN_PROGRESS' && !hasCustomerNote && (noteTouched || otherCheckoutReady) ? MSG01 : '');

  const missingBeforeHandover = versioned
    ? workflowTasks.filter((task) => ['CHECK_IN', 'EXECUTION'].includes(task.step.phase) && !isWorkflowTaskComplete(task))
    : [];

  const checkInEvidence = (row.evidence ?? []).filter((item) => item.kind === 'CHECK_IN');
  const checkOutEvidence = (row.evidence ?? []).filter((item) => item.kind === 'CHECK_OUT');
  const isTerminal = !['ASSIGNED', 'IN_PROGRESS'].includes(row.state);
  const naturalStage =
    row.state === 'ASSIGNED'
      ? 'CHECK_IN'
      : row.state === 'IN_PROGRESS'
        ? hasExecutionTasks && !executionPhaseDone
          ? 'EXECUTION'
          : 'CHECK_OUT'
        : 'EXECUTION';
  const currentStage = stage ?? naturalStage;

  function jumpToTask(targetStage, taskKey) {
    setStage(targetStage);
    if (taskKey) setSelectedTaskKey(taskKey);
  }

  const checkInMissing = [];
  if (row.state === 'ASSIGNED') {
    if (checkInBlockedByInstructions) {
      checkInMissing.push({ key: 'care', label: 'Xác nhận hướng dẫn chăm sóc bản mới', action: onFocusCare });
    }
    if (!phaseComplete('CHECK_IN')) {
      const firstCheckIn = workflowTasks.find((t) => t.step.phase === 'CHECK_IN' && !isWorkflowTaskComplete(t));
      checkInMissing.push({
        key: 'checkin-task',
        label: 'Hoàn thành bước tiếp nhận trong quy trình',
        action: () => firstCheckIn && setSelectedTaskKey(firstCheckIn.taskKey)
      });
    }
    if (!file) {
      checkInMissing.push({
        key: 'checkin-photo',
        label: 'Chọn ảnh check-in tại ca chăm sóc',
        action: () => input.current?.focus()
      });
    }
  }

  const noteField = (
    <div className="visit-execution__note-field">
      <label>
        Ghi chú cho khách
        <textarea
          ref={noteInput}
          rows={3}
          maxLength={2000}
          value={currentCustomerNote}
          aria-invalid={Boolean(displayedNoteError)}
          aria-describedby={displayedNoteError ? 'visit-customer-note-error' : undefined}
          onBlur={() => setNoteTouched(true)}
          onChange={(event) => {
            setCustomerNote(event.target.value);
            if (noteError) setNoteError('');
          }}
        />
      </label>
      {displayedNoteError && (
        <small id="visit-customer-note-error" className="visit-execution__field-error" role="alert">
          {displayedNoteError}
        </small>
      )}
    </div>
  );

  const stageTabs = [
    {
      id: 'CHECK_IN',
      tabId: 'visit-stage-tab-CHECK_IN',
      panelId: 'visit-check-in-step',
      label: row.state === 'ASSIGNED' ? 'Check-in' : 'Đã check-in',
      icon: row.state === 'ASSIGNED' ? LogIn : CheckCircle2,
      done: row.state !== 'ASSIGNED'
    },
    {
      id: 'EXECUTION',
      tabId: 'visit-stage-tab-EXECUTION',
      panelId: 'visit-stage-panel-EXECUTION',
      label: 'Chăm sóc',
      icon: Scissors,
      done: row.state === 'COMPLETED' || (row.state === 'IN_PROGRESS' && executionPhaseDone)
    },
    {
      id: 'CHECK_OUT',
      tabId: 'visit-stage-tab-CHECK_OUT',
      panelId: 'visit-stage-panel-CHECK_OUT',
      label: 'Check-out',
      icon: Flag,
      done: row.state === 'COMPLETED'
    }
  ];

  function handleStageTabKeyDown(event, index) {
    let targetIndex = null;
    if (event.key === 'ArrowRight') targetIndex = (index + 1) % stageTabs.length;
    else if (event.key === 'ArrowLeft') targetIndex = (index - 1 + stageTabs.length) % stageTabs.length;
    else if (event.key === 'Home') targetIndex = 0;
    else if (event.key === 'End') targetIndex = stageTabs.length - 1;
    if (targetIndex === null) return;
    event.preventDefault();
    const targetTab = stageTabs[targetIndex];
    setStage(targetTab.id);
    stageTabRefs.current[targetTab.id]?.focus();
  }

  const extraChecklistCount =
    row.state === 'IN_PROGRESS' && !missingChecklist && !checklistSaved ? allChecklistItems.length : 0;

  const sharedWorkflowProps = {
    row,
    api,
    visitId,
    selectedTaskKey,
    onSelectTask: setSelectedTaskKey,
    draftsByTaskKey: workflowDrafts,
    onDraftChange: handleDraftChange,
    onDraftClear: handleDraftClear,
    onRequestStageSwitch: (targetPhase, key) => jumpToTask(targetPhase, key),
    sharedCommandState: sharedWorkflowCommandState,
    onSaved: () => {
      resource.retry();
      onChanged?.();
    }
  };

  return (
    <section className="visit-execution" aria-label="Thực hiện ca chăm sóc">
      <Toast message={toastMessage} onClose={() => setToastMessage('')} />

      <div className="visit-execution__top-bar">
        <div className="visit-execution__stage-tabs" role="tablist" aria-label="Giai đoạn buổi chăm sóc">
          {stageTabs.map((tab, index) => {
            const Icon = tab.icon;
            const activeTab = currentStage === tab.id;
            return (
              <button
                key={tab.id}
                ref={(el) => {
                  stageTabRefs.current[tab.id] = el;
                }}
                id={tab.tabId}
                type="button"
                role="tab"
                aria-selected={activeTab}
                aria-controls={tab.panelId}
                tabIndex={activeTab ? 0 : -1}
                className="visit-execution__stage-tab"
                data-done={tab.done || undefined}
                onClick={() => setStage(tab.id)}
                onKeyDown={(event) => handleStageTabKeyDown(event, index)}
              >
                <Icon size={16} aria-hidden="true" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
        <div className="visit-execution__status-row">
          <h4 className="visit-execution__state-heading">{states[row.state] ?? 'Cần kiểm tra trạng thái ca'}</h4>
          <Button variant="ghost" disabled={locked} onClick={resource.retry}>
            Tải lại tiến độ
          </Button>
        </div>
      </div>

      {row.walkLocationAvailable === true && row.state === 'IN_PROGRESS' && !expired && (
        <VisitTravel api={api.dogWalk} visitId={visitId} employee available dogWalk />
      )}
      {row.completionAttention === 'COMPLETION_REVIEW_REQUIRED' && (
        <Notice state="error" title="Cần xác minh kết thúc">
          Buổi đã quá hạn check-out; điều phối và quản trị đã được thông báo để hỗ trợ.
        </Notice>
      )}
      {row.completionAttention === 'COMPLETION_VERIFICATION_PENDING' && (
        <Notice state="info" title="Đang chờ xác minh">
          Đang chờ quản trị đối chiếu bằng chứng và giờ kết thúc thực tế.
        </Notice>
      )}
      {row.closureOutcome && (
        <Notice state="info" title="Kết quả đối chiếu">
          {row.closureOutcome === 'SERVICE_PERFORMED'
            ? 'Đã xác minh dịch vụ thực hiện.'
            : 'Không thực hiện dịch vụ, cần đối soát tài chính.'}
        </Notice>
      )}
      {expired && (
        <Notice
          state="error"
          title={`Đã hết thời gian ${row.state === 'ASSIGNED' ? 'check-in' : 'check-out'} cho ca này.`}
        >
          Liên hệ điều phối để đối chiếu.
        </Notice>
      )}
      {!toastMessage && command.message && (
        <Notice
          state={
            command.messageTone === 'error'
              ? 'error'
              : command.messageTone === 'success'
                ? 'success'
                : command.pending || command.messageTone === 'pending'
                  ? 'warning'
                  : 'info'
          }
          title={command.message}
          action={
            command.pending ? (
              <Button disabled={command.busy} onClick={command.retry}>
                Kiểm tra lại thao tác ca
              </Button>
            ) : undefined
          }
        />
      )}

      {row.workflow?.mode === 'LEGACY' && !missingChecklist && <p>Buổi này dùng danh sách việc đã lưu.</p>}

      {currentStage === 'CHECK_IN' && (
        <div
          id="visit-check-in-step"
          className="visit-execution__stage-panel"
          role="tabpanel"
          aria-labelledby="visit-stage-tab-CHECK_IN"
          aria-label="Giai đoạn tiếp nhận và check-in"
        >
          {row.state === 'ASSIGNED' ? (
            <>
              <div className="visit-execution__window-banner">
                <span className="visit-execution__window-pill" data-state={early ? 'early' : expired ? 'expired' : 'open'}>
                  {early ? 'Sắp đến giờ check-in' : expired ? 'Đã quá hạn check-in' : 'Trong thời gian check-in'}
                </span>
                {opensAt && (
                  <p role="status">
                    {early ? 'Chưa đến giờ check-in. ' : ''}Có thể check-in từ <strong>{date(opensAt)}</strong> đến{' '}
                    {date(row.checkInClosesAt ?? row.endAt)} (giờ Việt Nam).
                  </p>
                )}
              </div>

              {checkInMissing.length > 0 && (
                <div className="visit-execution__missing-box" role="status">
                  <strong>Còn thiếu để check-in:</strong>
                  <ul>
                    {checkInMissing.map((item) => (
                      <li key={item.key}>
                        <span>{item.label}</span>
                        {item.action && (
                          <Button variant="ghost" onClick={item.action}>
                            Đi tới mục này
                          </Button>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {hasCheckInTasks && (
                <VisitWorkflowExecution
                  {...sharedWorkflowProps}
                  phaseFilter="CHECK_IN"
                  locked={workflowLocked || early || expired}
                />
              )}

              {row.checklistItems?.length > 0 && (
                <details className="visit-execution__preview-list">
                  <summary>Nội dung cần thực hiện trong ca ({row.checklistItems.length})</summary>
                  <ul>
                    {row.checklistItems.map((item) => (
                      <li key={item.itemId}>{item.label}</li>
                    ))}
                  </ul>
                </details>
              )}

              <fieldset disabled={locked} className="visit-execution__evidence-card">
                <legend>Ảnh bằng chứng check-in</legend>
                {checkInBlockedByInstructions && (
                  <p role="alert">Khách đã đổi hướng dẫn chăm sóc. Vui lòng đọc và xác nhận trước khi check-in.</p>
                )}
                <div className="sitter-file-picker">
                  <label className="sitter-file-picker__label" htmlFor="visit-check-in-photo">
                    <Camera size={18} aria-hidden="true" />
                    <span>Chụp hoặc chọn ảnh</span>
                  </label>
                  <div className="sitter-file-picker__control">
                    <input
                      id="visit-check-in-photo"
                      ref={input}
                      className="sitter-file-picker__input"
                      type="file"
                      accept="image/jpeg,image/png"
                      capture="environment"
                      aria-label="Chụp hoặc chọn ảnh"
                      onChange={(event) => {
                        const selected = event.target.files?.[0] ?? null;
                        upload.current = null;
                        if (
                          selected &&
                          (!['image/jpeg', 'image/png'].includes(selected.type) ||
                            selected.size < 1 ||
                            selected.size > 5 * 1024 * 1024)
                        ) {
                          setFile(null);
                          setFileError('Chọn ảnh JPG hoặc PNG, tối đa 5 MB.');
                          return;
                        }
                        setFileError('');
                        setFile(selected);
                      }}
                    />
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={locked}
                      onClick={() => input.current?.click()}
                    >
                      {file ? 'Đổi ảnh' : 'Chọn ảnh'}
                    </Button>
                    <span className="sitter-file-picker__filename">
                      {file ? file.name : 'Chưa chọn ảnh nào'}
                    </span>
                  </div>
                </div>
                <p className="visit-execution__hint">
                  JPG/PNG, tối đa 5 MB và 4 megapixel. Ảnh chỉ được gửi khi bạn xác nhận thao tác.
                </p>
                {fileError && <p role="alert">{fileError}</p>}
                {file && (
                  <VisitEvidencePreview
                    file={file}
                    label="Ảnh bằng chứng đã chọn"
                    onRemove={clearFile}
                    disabled={locked}
                    onInvalid={setFileError}
                  />
                )}
                {!api.uploadEvidence && <p role="alert">Chưa có kết nối tải ảnh bằng chứng.</p>}
                <Button
                  disabled={
                    locked ||
                    checkInBlockedByInstructions ||
                    !workflowReady ||
                    !file ||
                    !!fileError ||
                    early ||
                    expired ||
                    !api.uploadEvidence
                  }
                  onClick={() => evidence('check-ins')}
                >
                  <LogIn size={18} aria-hidden="true" />
                  Check-in bắt đầu ca
                </Button>
              </fieldset>
            </>
          ) : (
            <div className="visit-execution__review-card">
              <h3>Đã check-in</h3>
              {row.checkInAt && <p>Check-in: {date(row.checkInAt)}</p>}
              {checkInEvidence.length > 0 && (
                <div className="visit-evidence-gallery" aria-label="Ảnh check-in đã lưu">
                  {checkInEvidence.map((item) => (
                    <VisitEvidencePreview
                      key={item.kind + item.mediaId}
                      mediaId={item.mediaId}
                      read={api.readEvidence}
                      label="Ảnh check-in đã lưu"
                    />
                  ))}
                </div>
              )}
              {hasCheckInTasks && (
                <VisitWorkflowExecution
                  {...sharedWorkflowProps}
                  phaseFilter="CHECK_IN"
                  readOnly
                  locked
                />
              )}
            </div>
          )}
        </div>
      )}

      {currentStage === 'EXECUTION' && (
        <div
          id="visit-stage-panel-EXECUTION"
          className="visit-execution__stage-panel"
          role="tabpanel"
          aria-labelledby="visit-stage-tab-EXECUTION"
          aria-label="Giai đoạn thực hiện dịch vụ"
        >
          {row.state === 'ASSIGNED' ? (
            <div className="visit-execution__notice">
              <p>Hãy hoàn thành Check-in để mở các bước thực hiện dịch vụ.</p>
              <Button variant="secondary" onClick={() => setStage('CHECK_IN')}>
                Quay lại Check-in
              </Button>
            </div>
          ) : (
            <>
              {versioned && hasExecutionTasks ? (
                <VisitWorkflowExecution
                  {...sharedWorkflowProps}
                  phaseFilter="EXECUTION"
                  readOnly={isTerminal}
                  locked={workflowLocked || early || expired || isTerminal}
                />
              ) : !(row.state === 'IN_PROGRESS' && missingChecklist) && (
                <p className="visit-execution__notice">
                  {extraChecklistCount > 0
                    ? 'Checklist của buổi nằm ở mục Check-out: đánh dấu từng việc, lưu checklist rồi check-out.'
                    : checklistSaved ? 'Đã lưu nội dung chăm sóc.' : 'Không có bước chăm sóc bổ sung.'}
                </p>
              )}
              {row.state === 'IN_PROGRESS' && missingChecklist && <p role="alert">{checklistHelp}</p>}

              {extraChecklistCount > 0 && (
                <div className="visit-execution__extra-banner" role="status">
                  <span>
                    <ClipboardCheck size={16} aria-hidden="true" />{' '}
                    {versioned
                      ? `Còn ${extraChecklistCount} việc khách dặn thêm (ngoài quy trình dịch vụ).`
                      : `Còn ${extraChecklistCount} việc trong checklist chưa ghi nhận.`}
                  </span>
                  <Button variant="secondary" onClick={() => setStage('CHECK_OUT')}>
                    Đi tới Check-out
                  </Button>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {currentStage === 'CHECK_OUT' && (
        <div
          id="visit-stage-panel-CHECK_OUT"
          className="visit-execution__stage-panel"
          role="tabpanel"
          aria-labelledby="visit-stage-tab-CHECK_OUT"
          aria-label="Giai đoạn check-out"
        >
          {row.state === 'ASSIGNED' ? (
            <div className="visit-execution__notice">
              <p>Cần hoàn thành Check-in trước khi check-out.</p>
              <Button variant="secondary" onClick={() => setStage('CHECK_IN')}>
                Quay lại Check-in
              </Button>
            </div>
          ) : (
            <>
              {row.state === 'IN_PROGRESS' && missingBeforeHandover.length > 0 && (
                <div className="visit-execution__missing-box" role="status">
                  <strong>Chưa thể hoàn tất check-out — còn thiếu các bước sau:</strong>
                  <ul>
                    {missingBeforeHandover.map((task) => (
                      <li key={task.taskKey}>
                        <span>
                          {task.step.title}
                          {task.petName ? ` · ${task.petName}` : ''} ({describeMissingReasons(task)})
                        </span>
                        <Button
                          variant="secondary"
                          onClick={() => jumpToTask(task.step.phase, task.taskKey)}
                        >
                          Đi đến bước này
                        </Button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {hasCheckOutTasks && (
                <VisitWorkflowExecution
                  {...sharedWorkflowProps}
                  phaseFilter="CHECK_OUT"
                  readOnly={isTerminal}
                  locked={workflowLocked || early || expired || isTerminal}
                />
              )}

              {row.state === 'IN_PROGRESS' && (missingChecklist || !versioned || allChecklistItems.length > 0) && (
                <fieldset disabled={locked || checklistSaved} className="visit-execution__card">
                  <legend>
                    {versioned ? 'Việc khách dặn thêm (ngoài quy trình dịch vụ)' : 'Nội dung chăm sóc'}
                  </legend>
                  {checklistSaved && <p role="status">Đã lưu nội dung chăm sóc</p>}
                  {missingChecklist ? (
                    <p role="alert">{checklistHelp}</p>
                  ) : (
                    allChecklistItems.map((entry) => {
                      const id = entry.itemId;
                      const item = current(id);
                      return (
                        <div key={id} className="visit-execution__checklist-row">
                          <label>
                            {label(id)}
                            {entry.required === false ? ' (Tuỳ chọn)' : ''}
                            <select
                              className="visit-execution__select"
                              aria-label={label(id)}
                              value={item.status}
                              onChange={(event) =>
                                setItems((value) => ({ ...value, [id]: { ...item, status: event.target.value } }))
                              }
                            >
                              <option value="">Chưa ghi nhận</option>
                              <option value="DONE">Đã thực hiện</option>
                              <option value="SKIPPED">Không thực hiện</option>
                            </select>
                          </label>
                          {item.status === 'SKIPPED' && (
                            <label>
                              Lý do không thực hiện: {label(id)}
                              <textarea
                                maxLength={1000}
                                value={item.reason ?? ''}
                                onChange={(event) =>
                                  setItems((value) => ({ ...value, [id]: { ...item, reason: event.target.value } }))
                                }
                              />
                            </label>
                          )}
                        </div>
                      );
                    })
                  )}
                  {!missingChecklist && !checklistSaved && (
                    <Button
                      disabled={!complete || !chosenChecklist.length || locked}
                      onClick={() => {
                        setToastMessage('');
                        const payload = {
                          expectedVersion: row.version,
                          items: chosenChecklist.map((item) => ({
                            itemId: item.itemId,
                            status: item.status,
                            ...(item.status === 'SKIPPED' ? { reason: item.reason } : {})
                          }))
                        };
                        command.execute(async (key) => ({
                          ...(await api.executeVisit(visitId, 'checklists', payload, key)),
                          action: 'checklists'
                        }));
                      }}
                    >
                      <Check size={18} aria-hidden="true" />
                      Lưu nội dung chăm sóc
                    </Button>
                  )}
                </fieldset>
              )}

              {row.state === 'IN_PROGRESS' && (
                <fieldset disabled={locked || expired} className="visit-execution__card">
                  <legend>Ghi chú check-out</legend>
                  {noteField}
                  <Button
                    variant="secondary"
                    disabled={customerNote === null || customerNote === (row.customerNote ?? '')}
                    onClick={() => {
                      setToastMessage('');
                      command.execute(async (key) => ({
                        ...(await api.executeVisit(
                          visitId,
                          'checklists',
                          { expectedVersion: row.version, customerNote },
                          key
                        )),
                        action: 'checklists',
                        noteOnly: true
                      }));
                    }}
                  >
                    Lưu ghi chú
                  </Button>
                </fieldset>
              )}

              {row.state === 'IN_PROGRESS' && (
                <fieldset disabled={locked} className="visit-execution__evidence-card">
                  <legend>Ảnh bằng chứng check-out</legend>
                  {versioned && !workflowReady && (
                    <p role="status">
                      Chưa thể check-out: hãy hoàn thành các bước còn lại trong danh sách quy trình dịch vụ.
                    </p>
                  )}
                  {!missingChecklist && !checkoutChecklistReady && <p role="status">Chưa thể check-out: cần lưu việc khách dặn thêm.</p>}
                  <div className="sitter-file-picker">
                    <label className="sitter-file-picker__label" htmlFor="visit-check-out-photo">
                      <Camera size={18} aria-hidden="true" />
                      <span>Chụp hoặc chọn ảnh</span>
                    </label>
                    <div className="sitter-file-picker__control">
                      <input
                        id="visit-check-out-photo"
                        ref={input}
                        className="sitter-file-picker__input"
                        type="file"
                        accept="image/jpeg,image/png"
                        capture="environment"
                        aria-label="Chụp hoặc chọn ảnh"
                        onChange={(event) => {
                          const selected = event.target.files?.[0] ?? null;
                          upload.current = null;
                          if (
                            selected &&
                            (!['image/jpeg', 'image/png'].includes(selected.type) ||
                              selected.size < 1 ||
                              selected.size > 5 * 1024 * 1024)
                          ) {
                            setFile(null);
                            setFileError('Chọn ảnh JPG hoặc PNG, tối đa 5 MB.');
                            return;
                          }
                          setFileError('');
                          setFile(selected);
                        }}
                      />
                      <Button
                        type="button"
                        variant="secondary"
                        disabled={locked}
                        onClick={() => input.current?.click()}
                      >
                        {file ? 'Đổi ảnh' : 'Chọn ảnh'}
                      </Button>
                      <span className="sitter-file-picker__filename">
                        {file ? file.name : 'Chưa chọn ảnh nào'}
                      </span>
                    </div>
                  </div>
                  <p className="visit-execution__hint">
                    JPG/PNG, tối đa 5 MB và 4 megapixel. Ảnh chỉ được gửi khi bạn xác nhận thao tác.
                  </p>
                  {fileError && <p role="alert">{fileError}</p>}
                  {file && (
                    <VisitEvidencePreview
                      file={file}
                      label="Ảnh bằng chứng đã chọn"
                      onRemove={clearFile}
                      disabled={locked}
                      onInvalid={setFileError}
                    />
                  )}
                  {!api.uploadEvidence && <p role="alert">Chưa có kết nối tải ảnh bằng chứng.</p>}
                  <Button
                    disabled={
                      locked ||
                      checkInBlockedByInstructions ||
                      !workflowReady ||
                      !file ||
                      !!fileError ||
                      early ||
                      expired ||
                      !api.uploadEvidence ||
                      !checkoutChecklistReady ||
                      !hasCustomerNote
                    }
                    onClick={() => evidence('check-outs')}
                  >
                    <LogOut size={18} aria-hidden="true" />
                    Check-out hoàn tất ca
                  </Button>
                </fieldset>
              )}

              {!versioned && checkInEvidence.length > 0 && (
                <div className="visit-evidence-gallery" aria-label="Ảnh bằng chứng đã lưu">
                  {checkInEvidence.map((item) => (
                    <VisitEvidencePreview
                      key={item.kind + item.mediaId}
                      mediaId={item.mediaId}
                      read={api.readEvidence}
                      label="Ảnh check-in đã lưu"
                    />
                  ))}
                </div>
              )}

              {isTerminal && (
                <div className="visit-execution__review-card">
                  {row.checkInAt && <p>Check-in: {date(row.checkInAt)}</p>}
                  {row.checkOutAt && <p>Check-out: {date(row.checkOutAt)}</p>}
                  {row.customerNote && (
                    <p>
                      <strong>Ghi chú cho khách:</strong> {row.customerNote}
                    </p>
                  )}
                  {(checkInEvidence.length > 0 || checkOutEvidence.length > 0) && (
                    <div className="visit-evidence-gallery" aria-label="Ảnh bằng chứng đã lưu">
                      {row.evidence.map((item) => (
                        <VisitEvidencePreview
                          key={item.kind + item.mediaId}
                          mediaId={item.mediaId}
                          read={api.readEvidence}
                          label={item.kind === 'CHECK_IN' ? 'Ảnh check-in đã lưu' : 'Ảnh check-out đã lưu'}
                        />
                      ))}
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}
