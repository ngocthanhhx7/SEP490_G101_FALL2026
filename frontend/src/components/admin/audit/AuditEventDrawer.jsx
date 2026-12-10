import { useEffect, useId, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { CalendarClock, Code2, ExternalLink, ShieldCheck, X } from 'lucide-react';
import { AUDIT_TARGET_TYPE_LABELS } from '../../../constants/audit-log.js';
import {
  actorPresentation,
  auditFieldLabel,
  auditModuleLabel,
  auditOutcomeLabel,
  formatAuditChangeValue,
  formatAuditTimestampParts,
  resolveAuditTargetLink,
  resolveTargetPrimaryLabel
} from '../../../utils/audit-log-format.js';
import { bookingDate } from '../../../utils/booking-presentation.js';
import { Button, Notice } from '../../ui/index.js';

export function AuditEventDrawer({
  open,
  initialEvent,
  api,
  returnFocusRef,
  onClose
}) {
  const titleId = useId();
  const closeBtnRef = useRef(null);
  const [detailEvent, setDetailEvent] = useState(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [retryToken, setRetryToken] = useState(0);

  const eventId = initialEvent?.eventId ?? null;

  useEffect(() => {
    if (!open || !eventId) {
      setDetailEvent(null);
      setLoadError(false);
      return undefined;
    }
    if (typeof api?.auditEventDetail !== 'function') {
      setDetailEvent(initialEvent);
      return undefined;
    }
    const controller = new AbortController();
    setLoading(true);
    setLoadError(false);
    Promise.resolve()
      .then(() => api.auditEventDetail(eventId, { signal: controller.signal }))
      .then(res => {
        if (!controller.signal.aborted && res?.data?.event) {
          setDetailEvent(res.data.event);
        }
      })
      .catch(err => {
        if (!controller.signal.aborted && err?.name !== 'AbortError') {
          setLoadError(true);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [open, eventId, api, initialEvent, retryToken]);

  useEffect(() => {
    if (!open) return undefined;
    const focusTimer = setTimeout(() => closeBtnRef.current?.focus(), 0);
    function handleKeyDown(event) {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose?.();
      }
    }
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      clearTimeout(focusTimer);
      document.removeEventListener('keydown', handleKeyDown);
      const restore = returnFocusRef?.current;
      if (restore && typeof restore.focus === 'function') {
        setTimeout(() => restore.focus(), 0);
      }
    };
  }, [open, onClose, returnFocusRef]);

  if (!open || !initialEvent) return null;

  const event = detailEvent ?? initialEvent;
  const actorInfo = actorPresentation(event.actor);
  const recordedTime = formatAuditTimestampParts(event.recordedAt ?? event.occurredAt);
  const effectiveTime = formatAuditTimestampParts(event.effectiveAt ?? event.occurredAt);
  const targetLink = resolveAuditTargetLink(event);
  const targetTypeLabel = AUDIT_TARGET_TYPE_LABELS[event.target?.type] ?? 'Đối tượng hệ thống';
  const targetPrimary = resolveTargetPrimaryLabel(event);

  return (
    <div className="pwc-audit-drawer-root">
      <button
        type="button"
        className="pwc-audit-drawer-backdrop"
        tabIndex={-1}
        aria-label="Đóng chi tiết sự kiện"
        onClick={() => onClose?.()}
      />
      <aside
        className="pwc-audit-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <header className="pwc-audit-drawer__header">
          <div className="pwc-audit-drawer__title-group">
            <span className="pwc-audit-pill pwc-audit-pill--module">{auditModuleLabel(event.module)}</span>
            <h2 id={titleId}>{event.actionLabel || event.action}</h2>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            className="pwc-audit-drawer__close"
            aria-label="Đóng chi tiết sự kiện"
            onClick={() => onClose?.()}
          >
            <X size={18} aria-hidden="true" />
          </button>
        </header>

        <div className="pwc-audit-drawer__body">
          {loading && !detailEvent && (
            <Notice state="loading" title="Đang tải đầy đủ chi tiết sự kiện" />
          )}
          {loadError && (
            <Notice
              state="warning"
              title="Chưa tải thêm được thông tin đối soát chi tiết"
              action={(
                <Button variant="secondary" onClick={() => setRetryToken(v => v + 1)}>
                  Thử lại
                </Button>
              )}
            >
              Đang hiển thị thông tin tóm tắt đã tải từ danh sách.
            </Notice>
          )}

          <section className="pwc-audit-drawer__section" aria-label="Tổng quan sự kiện">
            <div className="pwc-audit-drawer__status-row">
              <span className="pwc-audit-outcome" data-outcome={event.outcome ?? 'UNKNOWN'}>
                {auditOutcomeLabel(event.outcome)}
              </span>
              {event.scheduledFuture && (
                <span className="pwc-audit-pill pwc-audit-pill--warning">
                  <CalendarClock size={14} aria-hidden="true" />
                  Hẹn hiệu lực trong tương lai
                </span>
              )}
            </div>
            <dl className="pwc-audit-facts">
              <div>
                <dt>Thời điểm ghi nhận</dt>
                <dd className="pwc-numeric">{recordedTime.full}</dd>
              </div>
              <div>
                <dt>Thời điểm hiệu lực</dt>
                <dd className="pwc-numeric">{effectiveTime.full}</dd>
              </div>
              <div>
                <dt>Phân hệ</dt>
                <dd>{auditModuleLabel(event.module)}</dd>
              </div>
              {Number.isSafeInteger(event.source?.version) && (
                <div>
                  <dt>Phiên bản</dt>
                  <dd className="pwc-numeric">Phiên bản {event.source.version}</dd>
                </div>
              )}
            </dl>
          </section>

          <section className="pwc-audit-drawer__section" aria-label="Người thực hiện">
            <h3>Người thực hiện</h3>
            <div className="pwc-audit-actor-card">
              <div className="pwc-audit-actor-avatar" aria-hidden="true">
                {actorInfo.initials}
              </div>
              <div className="pwc-audit-actor-meta">
                <strong>{actorInfo.title}</strong>
                <p>{actorInfo.subtitle}</p>
                <div className="pwc-audit-actor-tags">
                  <span className="pwc-audit-role-badge" data-role={event.actor?.roleAtEvent || 'UNKNOWN'}>
                    Vai trò lúc thao tác: {actorInfo.roleLabel}
                  </span>
                  {actorInfo.badges.map(badge => (
                    <span key={badge.label} className={`pwc-audit-pill pwc-audit-pill--${badge.tone}`}>
                      {badge.label}
                    </span>
                  ))}
                </div>
              </div>
            </div>
          </section>

          <section className="pwc-audit-drawer__section" aria-label="Đối tượng bị tác động">
            <h3>Đối tượng</h3>
            <dl className="pwc-audit-facts">
              <div>
                <dt>Loại đối tượng</dt>
                <dd>{targetTypeLabel}</dd>
              </div>
              <div>
                <dt>Định danh hiển thị</dt>
                <dd>{targetPrimary}</dd>
              </div>
              {event.target?.customerName && (
                <div>
                  <dt>Khách hàng</dt>
                  <dd>{event.target.customerName}</dd>
                </div>
              )}
              {Array.isArray(event.target?.petNames) && event.target.petNames.length > 0 && (
                <div>
                  <dt>Thú cưng</dt>
                  <dd>{event.target.petNames.join(', ')}</dd>
                </div>
              )}
              {event.target?.visitStartAt && (
                <div>
                  <dt>Thời gian buổi chăm sóc</dt>
                  <dd>
                    {bookingDate(event.target.visitStartAt)}
                    {event.target.visitEndAt && <> – {bookingDate(event.target.visitEndAt)}</>}
                  </dd>
                </div>
              )}
            </dl>
            {targetLink && (
              <div className="pwc-audit-drawer__target-action">
                <Link className="pwc-button pwc-button--secondary pwc-audit-link-btn" to={targetLink.to}>
                  <span>{targetLink.label}</span>
                  <ExternalLink size={15} aria-hidden="true" />
                </Link>
              </div>
            )}
          </section>

          <section className="pwc-audit-drawer__section" aria-label="Nội dung thay đổi và lý do">
            <h3>Nội dung thay đổi</h3>
            {Array.isArray(event.changes) && event.changes.length > 0 ? (
              <div className="pwc-audit-diff-list">
                {event.changes.map(change => (
                  <div key={change.field} className="pwc-audit-diff-item">
                    <p className="pwc-audit-diff-item__label">{auditFieldLabel(change.field)}</p>
                    <div className="pwc-audit-diff-grid">
                      <div className="pwc-audit-diff-box pwc-audit-diff-box--before">
                        <span>Giá trị trước</span>
                        <strong className="pwc-numeric">
                          {formatAuditChangeValue(change.field, change.before)}
                        </strong>
                        {Number.isSafeInteger(event.source?.previousVersion) && (
                          <small>Phiên bản {event.source.previousVersion}</small>
                        )}
                      </div>
                      <div className="pwc-audit-diff-box pwc-audit-diff-box--after">
                        <span>Giá trị sau</span>
                        <strong className="pwc-numeric">
                          {formatAuditChangeValue(change.field, change.after)}
                        </strong>
                        {Number.isSafeInteger(event.source?.version) && (
                          <small>Phiên bản {event.source.version}</small>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="pwc-audit-muted">Sự kiện này không có thay đổi giá trị trước/sau được ghi nhận.</p>
            )}

            {event.reason && (
              <div className="pwc-audit-reason-box">
                <span>Lý do / ghi chú nghiệp vụ</span>
                <p>{event.reason}</p>
              </div>
            )}

            {event.sensitiveNotice && (
              <div className="pwc-audit-security-note" role="note">
                <ShieldCheck size={16} aria-hidden="true" />
                <span>{event.sensitiveNotice}</span>
              </div>
            )}
          </section>

          <details className="pwc-audit-tech-details">
            <summary>
              <span>Thông tin kỹ thuật</span>
              <Code2 size={15} aria-hidden="true" />
            </summary>
            <dl className="pwc-audit-tech-list">
              <div>
                <dt>Event ID</dt>
                <dd><code>{event.eventId}</code></dd>
              </div>
              {event.actor?.userId && (
                <div>
                  <dt>Actor ID</dt>
                  <dd><code>{event.actor.userId}</code></dd>
                </div>
              )}
              {event.target?.id && (
                <div>
                  <dt>Target ID</dt>
                  <dd><code>{event.target.id}</code></dd>
                </div>
              )}
              {event.source && (
                <div>
                  <dt>Nguồn dữ liệu</dt>
                  <dd><code>{event.source.type} · {event.source.recordId}</code></dd>
                </div>
              )}
              {event.correlationId && (
                <div>
                  <dt>Correlation ID</dt>
                  <dd><code>{event.correlationId}</code></dd>
                </div>
              )}
              <div>
                <dt>Nguồn định danh</dt>
                <dd><code>{event.actor?.identitySource ?? 'UNRESOLVED'}</code></dd>
              </div>
            </dl>
          </details>
        </div>

        <footer className="pwc-audit-drawer__footer">
          <Button variant="secondary" onClick={() => onClose?.()}>
            Đóng
          </Button>
        </footer>
      </aside>
    </div>
  );
}
