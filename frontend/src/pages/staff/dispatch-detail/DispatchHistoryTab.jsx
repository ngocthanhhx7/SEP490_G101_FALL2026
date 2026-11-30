import { Button } from '../../../components/ui/index.js';
import { formatSafeTime } from '../../../utils/dispatch-format.js';
import { DispatchRanking } from '../DispatchRanking.jsx';
import { DispatchRecoveryPanel } from '../DispatchRecoveryPanel.jsx';
import { DispatchSitterPicker } from '../DispatchSitterPicker.jsx';

const timeFormatter = new Intl.DateTimeFormat('vi-VN', {
  timeZone: 'Asia/Ho_Chi_Minh',
  day: '2-digit',
  month: '2-digit',
  hour: '2-digit',
  minute: '2-digit'
});

export function DispatchHistoryTab({
  active,
  api,
  command,
  selectedSitter,
  workAreas,
  selectedDetails,
  addingInvitation,
  onToggleAddingInvitation,
  onProposed,
  onPreviewChange
}) {
  const overdue = active?.reviewCode === 'SHIFT_START_REACHED';
  const earliestDeadline = formatSafeTime(
    timeFormatter,
    active?.pendingInvitation?.earliestDeadline ?? active?.pendingInvitation?.deadline
  );
  return <div className="ddw-history">
    {active?.pendingInvitation && (
      <div className="dispatch-invitation-header ddw-panel">
        <div>
          <p><strong>{active.pendingInvitationCount ?? 1} lời mời đang chờ phản hồi</strong></p>
          {earliestDeadline && <small>Hạn gần nhất {earliestDeadline}</small>}
        </div>
        {!active.requestedSitterId && !overdue && api?.candidates && (
          <Button variant="secondary" aria-expanded={addingInvitation} onClick={onToggleAddingInvitation}>
            {addingInvitation ? 'Đóng danh sách chọn' : 'Gửi thêm lời mời'}
          </Button>
        )}
      </div>
    )}

    {addingInvitation && active?.pendingInvitation && !active.requestedSitterId && !overdue && api?.candidates && (
      <DispatchSitterPicker
        key={`additional:${active.id}:${active.version}`}
        row={active}
        api={api}
        command={command}
        selectedSitter={selectedSitter}
        onProposed={onProposed}
        onPreviewChange={onPreviewChange}
        additional
      />
    )}

    <DispatchRanking
      ranking={active?.dispatchRanking}
      latestOffers={active?.latestOffers}
      loading={selectedDetails?.status === 'loading'}
      failed={['error', 'forbidden', 'pending'].includes(selectedDetails?.status)}
      onRetry={selectedDetails?.retry}
    />

    {active?.dispatchState === 'NEEDS_STAFF' && !active?.pendingInvitation && api?.candidates && (
      <DispatchRecoveryPanel
        key={`${active.id}:${active.version}`}
        row={active}
        workAreas={workAreas}
        api={api}
        command={command}
        selectedSitter={selectedSitter}
        onProposed={onProposed}
      />
    )}
  </div>;
}
