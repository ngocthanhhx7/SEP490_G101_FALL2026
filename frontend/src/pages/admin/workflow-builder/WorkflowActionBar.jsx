import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, MoreHorizontal, RefreshCw, ShieldOff } from 'lucide-react';
import { Button } from '../../../components/ui/index.js';

export function WorkflowActionBar({
  isDirty,
  hasDraft,
  hasPublished,
  issueCount,
  command,
  locked,
  onSaveDraft,
  onValidateDraft,
  onRequestPublish,
  onRequestRetire
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuWrapRef = useRef(null);

  useEffect(() => {
    if (!menuOpen) return undefined;
    const handlePointer = (event) => {
      if (!menuWrapRef.current?.contains(event.target)) {
        setMenuOpen(false);
      }
    };
    const handleKey = (event) => {
      if (event.key === 'Escape') {
        setMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', handlePointer);
    window.addEventListener('keydown', handleKey);
    return () => {
      window.removeEventListener('mousedown', handlePointer);
      window.removeEventListener('keydown', handleKey);
    };
  }, [menuOpen]);

  let statusTone = 'saved';
  let statusText = hasDraft ? 'Bản nháp đã lưu trên máy chủ' : 'Đang xem từ quy trình đang áp dụng';
  if (command.busy) {
    statusTone = 'busy';
    statusText = 'Đang xử lý yêu cầu…';
  } else if (command.pending) {
    statusTone = 'pending';
    statusText = command.message || 'Đang chờ xác nhận từ máy chủ.';
  } else if (command.message) {
    statusTone = command.message.startsWith('Đã') ? 'success' : 'error';
    statusText = command.message;
  } else if (isDirty) {
    statusTone = 'dirty';
    statusText = 'Có thay đổi chưa lưu vào bản nháp';
  }

  return (
    <footer className="swb-footer">
      <div className="swb-footer-status">
        <span className={`swb-status-dot swb-status-dot--${statusTone}`} aria-hidden="true" />
        <span role={command.pending ? 'alert' : 'status'} className={`swb-status-text swb-status-text--${statusTone}`}>
          {statusText}
        </span>
        {issueCount > 0 && (
          <span className="swb-issue-pill pwc-numeric" title="Các mục cần kiểm tra trước khi áp dụng">
            {issueCount} mục cần kiểm tra
          </span>
        )}
        {command.pending && (
          <Button variant="secondary" disabled={command.busy} onClick={command.retry}>
            <RefreshCw size={15} aria-hidden="true" />
            Kiểm tra lại cùng yêu cầu
          </Button>
        )}
      </div>

      <div className="swb-footer-actions">
        {hasPublished && (
          <div className="swb-more-wrap" ref={menuWrapRef}>
            <Button
              variant="ghost"
              disabled={locked}
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((prev) => !prev)}
            >
              <MoreHorizontal size={16} aria-hidden="true" />
              Thao tác khác
            </Button>
            {menuOpen && (
              <div className="swb-more-menu" role="menu" aria-label="Thao tác nâng cao">
                <button
                  type="button"
                  role="menuitem"
                  className="swb-more-danger"
                  disabled={locked}
                  onClick={() => {
                    setMenuOpen(false);
                    onRequestRetire();
                  }}
                >
                  <ShieldOff size={15} aria-hidden="true" />
                  Ngừng dùng cho lịch đặt mới
                </button>
              </div>
            )}
          </div>
        )}

        <Button variant="secondary" disabled={locked} onClick={onSaveDraft}>
          Lưu bản nháp
        </Button>

        <Button variant="secondary" disabled={locked || isDirty || !hasDraft} onClick={onValidateDraft}>
          Kiểm tra bản nháp
        </Button>

        <Button variant="primary" disabled={locked || isDirty || !hasDraft} onClick={onRequestPublish}>
          <CheckCircle2 size={16} aria-hidden="true" />
          Áp dụng cho lịch đặt mới
        </Button>
      </div>
    </footer>
  );
}
