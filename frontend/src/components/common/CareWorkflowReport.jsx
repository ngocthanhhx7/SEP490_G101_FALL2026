import { useState } from 'react';
import { Button } from '../ui/index.js';
import { VisitEvidencePreview } from './VisitEvidencePreview.jsx';
import '../../styles/care-workflow.css';

export const workflowStatusLabels = {
  PENDING: 'Chưa thực hiện',
  IN_PROGRESS: 'Đang thực hiện',
  COMPLETED: 'Đã thực hiện',
  SKIPPED: 'Đã bỏ qua có lý do',
  BLOCKED: 'Bị chặn',
  NEEDS_REVIEW: 'Cần điều phối xử lý'
};

export function CareWorkflowReport({ workflow, readEvidence }) {
  const [expanded, setExpanded] = useState({});
  if (!workflow || workflow.mode === 'LEGACY') return <p>Buổi này dùng danh sách việc đã lưu.</p>;

  const tasks = workflow.tasks ?? [];
  const completedCount = tasks.filter((t) => t.status === 'COMPLETED').length;
  const skippedCount = tasks.filter((t) => t.status === 'SKIPPED').length;
  const total = workflow.total ?? tasks.length;
  const handled = workflow.completed ?? completedCount + skippedCount;
  const defaultExpandAll = tasks.length <= 3;

  return (
    <section className="care-workflow" aria-label="Kết quả quy trình chăm sóc">
      <div className="care-workflow-report__summary">
        <h4>
          {workflow.title} · v{workflow.revision}
        </h4>
        <p>
          {handled}/{total} nhiệm vụ đã xử lý ({completedCount} đã thực hiện
          {skippedCount > 0 ? ` · ${skippedCount} bỏ qua có lý do` : ''})
        </p>
        <progress value={handled} max={total || 1} aria-label="Tiến độ quy trình" />
      </div>

      {tasks.map((task, idx) => {
        const hasDetails = Boolean(
          task.note ||
            task.skipReason ||
            Object.keys(task.values ?? {}).length > 0 ||
            (task.evidence?.length ?? 0) > 0
        );
        const isOpen = defaultExpandAll ? expanded[task.taskKey] !== false : Boolean(expanded[task.taskKey] ?? idx === 0);
        return (
          <article className="care-workflow-card care-workflow-report-card" key={task.taskKey}>
            <div className="care-workflow-report-card__head">
              <div>
                <h5>
                  {task.step.title} · {task.petName || 'Cả buổi'}
                </h5>
                <p className="care-workflow-report-card__meta">
                  <span className="care-workflow-pill is-status" data-status={task.status}>
                    {workflowStatusLabels[task.status]}
                  </span>
                  {task.updatedAt && (
                    <span>
                      {' · '}Ghi nhận: {new Date(task.updatedAt).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })}
                    </span>
                  )}
                </p>
              </div>
              {hasDetails && (
                <Button
                  variant="ghost"
                  aria-expanded={isOpen}
                  onClick={() =>
                    setExpanded((prev) => ({
                      ...prev,
                      [task.taskKey]: !isOpen
                    }))
                  }
                >
                  {isOpen ? 'Thu gọn' : 'Xem chi tiết'}
                </Button>
              )}
            </div>

            {hasDetails && isOpen && (
              <div className="care-workflow-report-card__body">
                {task.note && <p>{task.note}</p>}
                {task.skipReason && <p>Lý do bỏ qua: {task.skipReason}</p>}
                {Object.entries(task.values ?? {}).map(([key, value]) => (
                  <p key={key}>
                    {task.step.fields.find((field) => field.fieldId === key)?.label ?? key}: {String(value)}
                  </p>
                ))}
                {task.evidence?.length > 0 && (
                  <div className="visit-evidence-gallery">
                    {task.evidence.map((photo) => (
                      <VisitEvidencePreview
                        key={photo.mediaId}
                        mediaId={photo.mediaId}
                        read={readEvidence}
                        label={
                          task.step.photoSlots.find((slot) => slot.photoSlotId === photo.photoSlotId)?.title ??
                          'Ảnh nhiệm vụ'
                        }
                      />
                    ))}
                  </div>
                )}
              </div>
            )}
          </article>
        );
      })}
    </section>
  );
}
