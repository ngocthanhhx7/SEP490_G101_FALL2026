import { Copy } from 'lucide-react';
import { Button } from '../../../components/ui/index.js';
import { formatWorkflowTimestamp } from '../../../utils/service-workflow-validation.js';

export function WorkflowVersionHistory({
  historyItems = [],
  nextCursor,
  historyError,
  loadingMore,
  locked,
  onCopyToDraft,
  onLoadMore
}) {
  return (
    <section className="swb-subview" aria-label="Lịch sử áp dụng quy trình">
      <div className="swb-subview-header">
        <div>
          <h3>Lịch sử phiên bản đã áp dụng</h3>
          <p>Các phiên bản đã công bố không thể sửa trực tiếp. Bạn có thể sao chép một phiên bản vào bản nháp mới.</p>
        </div>
      </div>

      {historyError && (
        <div className="swb-step-alert" role="alert">
          Chưa tải được lịch sử. Thử lại trang phiên bản cũ hơn.
        </div>
      )}

      {historyItems.length === 0 ? (
        <div className="swb-empty-state">
          <p>Chưa có phiên bản quy trình nào được áp dụng hoặc ngừng dùng.</p>
        </div>
      ) : (
        <div className="swb-history-list">
          {historyItems.map((item) => {
            const isPublished = item.action === 'PUBLISHED';
            const recordedLabel = formatWorkflowTimestamp(item.recordedAt);
            const stepCount = item.definition?.steps?.length ?? 0;

            return (
              <article key={item.revision} className="swb-history-card">
                <div className="swb-history-main">
                  <div className="swb-history-badges">
                    <span className="swb-version-badge pwc-numeric">Phiên bản {item.revision}</span>
                    <span className={`swb-action-badge ${isPublished ? 'is-published' : 'is-retired'}`}>
                      {isPublished ? 'Đã áp dụng' : 'Đã ngừng dùng'}
                    </span>
                  </div>
                  <h4>{item.definition?.title || 'Quy trình chăm sóc'}</h4>
                  <p className="swb-history-meta pwc-numeric">
                    {stepCount} bước{recordedLabel ? ` · Ghi nhận lúc ${recordedLabel}` : ''}
                  </p>
                </div>

                <Button
                  variant="secondary"
                  disabled={locked}
                  onClick={() => onCopyToDraft(item)}
                >
                  <Copy size={15} aria-hidden="true" />
                  Sao chép phiên bản {item.revision} thành bản nháp
                </Button>
              </article>
            );
          })}
        </div>
      )}

      {nextCursor && (
        <div className="swb-history-more">
          <Button variant="ghost" loading={loadingMore} disabled={locked} onClick={onLoadMore}>
            Xem phiên bản cũ hơn
          </Button>
        </div>
      )}
    </section>
  );
}
