import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { Button } from '../../components/ui/index.js';
import {
  RANKING_STATUS_LABELS,
  dispatchActionLabel,
  employmentLabel,
  formatScore
} from '../../utils/dispatch-format.js';
import { DispatchCandidateTable } from './dispatch-detail/DispatchCandidateTable.jsx';
import { DispatchScoreDetailPanel } from './dispatch-detail/DispatchScoreDetailPanel.jsx';
import { DispatchDirectAssignConfirm } from './dispatch-detail/DispatchDirectAssignConfirm.jsx';
import { DispatchRanking } from './DispatchRanking.jsx';
import './dispatch-detail/dispatch-detail.css';

function useIsStackedDetail() {
  const query = '(max-width: 1080px)';
  const [stacked, setStacked] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia(query).matches
      : false
  );
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined;
    const mql = window.matchMedia(query);
    const update = () => setStacked(mql.matches);
    update();
    mql.addEventListener?.('change', update);
    return () => mql.removeEventListener?.('change', update);
  }, []);
  return stacked;
}

export function DispatchSitterPicker({ row, api, command, selectedSitter, onProposed, additional = false, onPreviewChange }) {
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState(row.requestedSitterId || selectedSitter || '');
  const [inspectedId, setInspectedId] = useState(row.requestedSitterId || selectedSitter || '');
  const [mobileDetailOpen, setMobileDetailOpen] = useState(false);
  const [confirmDirectOpen, setConfirmDirectOpen] = useState(false);
  const stacked = useIsStackedDetail();
  const generation = useRef(0);
  const scrollRef = useRef(null);
  const onPreviewChangeRef = useRef(onPreviewChange);
  onPreviewChangeRef.current = onPreviewChange;
  const location = useLocation();
  const prefix = location.pathname.startsWith('/admin') ? '/admin' : '/staff';
  const disabled = command.busy || command.pending;

  const designatedSitter = result?.designatedSitter ?? null;
  const selectedCandidate = selected === row.requestedSitterId && designatedSitter
    ? designatedSitter
    : result?.items.find(item => item.sitterId === selected);
  const proposesReplacement = Boolean(row.requestedSitterId && selected && selected !== row.requestedSitterId);
  const directAssignment = !proposesReplacement && selectedCandidate?.canAssignDirectly === true;
  const expectedAction = directAssignment ? 'DIRECT_ASSIGN' : 'INVITE';

  const find = useCallback(async () => {
    const current = ++generation.current;
    setLoading(true);
    setResult(null);
    setError('');
    setConfirmDirectOpen(false);
    setMobileDetailOpen(false);
    onPreviewChangeRef.current?.(null);
    try {
      const response = await api.candidates(row.id, { startAt: row.startAt, mode: row.requestedSitterId ? 'REPLACEMENT' : 'MANUAL' });
      if (generation.current === current) {
        const data = response.data;
        setResult(data);
        onPreviewChangeRef.current?.(data);
        const firstId = data.designatedSitter?.sitterId ?? data.items[0]?.sitterId ?? '';
        setSelected(value => {
          const valid = data.items.some(item => item.sitterId === value) || data.designatedSitter?.sitterId === value;
          return valid ? value : '';
        });
        setInspectedId(value => {
          const valid = data.items.some(item => item.sitterId === value) || data.designatedSitter?.sitterId === value;
          return valid ? value : firstId;
        });
      }
    } catch (failure) {
      if (generation.current === current) {
        setError(failure.status === 429
          ? 'Đã kiểm tra nhiều lần. Chờ một phút rồi tải lại.'
          : 'Chưa kiểm tra được người chăm sóc. Hãy tải lại danh sách.');
      }
    } finally {
      if (generation.current === current) setLoading(false);
    }
  }, [api, row.id, row.startAt, row.requestedSitterId]);

  useEffect(() => {
    find();
    return () => { generation.current++; };
  }, [find]);

  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
  }, [mobileDetailOpen]);

  const displayItems = result
    ? (designatedSitter
      ? result.items.filter(item => item.sitterId !== designatedSitter.sitterId)
      : result.items)
    : [];
  const hasSelection = Boolean(result?.items.some(item => item.sitterId === selected) || designatedSitter?.sitterId === selected);
  const inspectedCandidate = inspectedId && designatedSitter?.sitterId === inspectedId
    ? designatedSitter
    : displayItems.find(item => item.sitterId === inspectedId) ?? selectedCandidate ?? designatedSitter ?? displayItems[0] ?? null;

  function handleSelect(sitterId) {
    setSelected(sitterId);
    setInspectedId(sitterId);
  }

  function handleInspect(sitterId) {
    setInspectedId(sitterId);
    if (stacked) setMobileDetailOpen(true);
  }

  function submitSelection() {
    command.execute(async key => {
      if (row.requestedSitterId && selected !== row.requestedSitterId) {
        const response = await api.propose(row.id, { expectedVersion: row.version, startAt: row.startAt, sitterId: selected }, key);
        onProposed?.(response.data);
        return response;
      }
      try {
        const response = await api.invite(row.id, row.version, key, selected, expectedAction);
        return response.data?.state === 'PENDING' && !response.data.sitterName && selectedCandidate?.displayName
          ? { ...response, data: { ...response.data, sitterName: selectedCandidate.displayName } }
          : response;
      } catch (failure) {
        if (failure?.code === 'ACTION_CHANGED') find();
        throw failure;
      }
    });
  }

  function handlePrimaryClick() {
    if (!hasSelection || disabled || loading) return;
    if (directAssignment) {
      setConfirmDirectOpen(true);
      return;
    }
    submitSelection();
  }

  const ctaLabel = proposesReplacement
    ? 'Gửi đề xuất đổi người cho khách'
    : directAssignment
      ? 'Giao buổi'
      : additional
        ? 'Gửi lời mời bổ sung'
        : 'Gửi lời mời';

  const evalSummary = result?.evaluation;

  return <section className="ddw-picker dispatch-picker" aria-label="Chọn người chăm sóc cho lịch hiện tại">
    <div className="ddw-picker__scroll" ref={scrollRef}>
      <div className="ddw-picker__banner">
        <p>
          <strong>{additional ? 'Mời thêm người chăm sóc' : 'Chỉ định cho lịch hiện tại'}:</strong>{' '}
          {additional
            ? 'Chọn người không còn lời mời đang chờ cho buổi này. Người toàn thời gian đủ giờ làm sẽ được giao thẳng và các lời mời còn mở sẽ đóng.'
            : 'Giữ nguyên giờ khách đã đặt. Người toàn thời gian trong giờ đăng ký sẽ nhận ca ngay; trường hợp khác sẽ nhận lời mời.'}
        </p>
        {row.requestedSitterId && (
          <p>Khách đã chỉ định người chăm sóc. Chọn người khác sẽ gửi đề xuất để khách xác nhận trước khi mời nhận ca.</p>
        )}
      </div>

      {!additional && (row.dispatchRanking || row.latestOffers?.length > 0) && (
        <DispatchRanking ranking={row.dispatchRanking} latestOffers={row.latestOffers ?? []} />
      )}

      {loading && <p role="status">Đang kiểm tra lịch, năng lực và hợp đồng…</p>}
      {error && <p role="alert">{error}</p>}

      {result && <>
        <div className="ddw-picker__stats">
          <span>
            <strong>{displayItems.length + (designatedSitter ? 1 : 0)}</strong> người đủ điều kiện xét giao hoặc mời ·{' '}
            <strong>{result.blocked?.length ?? 0}</strong> người cần bổ sung điều kiện
          </span>
          {evalSummary && (
            <span className="ddw-badge ddw-badge--muted">
              {RANKING_STATUS_LABELS[evalSummary.rankingStatus] ?? evalSummary.rankingStatus}
              {evalSummary.policyVersion ? ` · Chính sách v${evalSummary.policyVersion}` : ''}
            </span>
          )}
        </div>

        {stacked && mobileDetailOpen && inspectedCandidate ? (
          <div className="ddw-mobile-sheet">
            <DispatchScoreDetailPanel
              candidate={inspectedCandidate}
              evaluation={evalSummary}
              hasRequestedSitter={Boolean(row.requestedSitterId)}
              compact
              onBackToList={() => setMobileDetailOpen(false)}
            />
          </div>
        ) : (
          <div className="ddw-split">
            <div className="ddw-split__list">
              <DispatchCandidateTable
                items={displayItems}
                designatedSitter={designatedSitter}
                blocked={result.blocked ?? []}
                requestedSitterId={row.requestedSitterId}
                selected={selected}
                inspectedId={inspectedCandidate?.sitterId ?? ''}
                disabled={disabled}
                loading={loading}
                prefix={prefix}
                additional={additional}
                onSelect={handleSelect}
                onInspect={handleInspect}
                onReload={find}
              />
            </div>
            {!stacked && (
              <div className="ddw-split__detail">
                <DispatchScoreDetailPanel
                  candidate={inspectedCandidate}
                  evaluation={evalSummary}
                  hasRequestedSitter={Boolean(row.requestedSitterId)}
                />
              </div>
            )}
          </div>
        )}
      </>}
    </div>

    <div className="ddw-footer dispatch-picker-actions">
      <div className="ddw-footer__selection">
        {selectedCandidate ? (
          <span>
            Đang chọn: <strong>{selectedCandidate.displayName ?? 'Người chăm sóc'}</strong>{' '}
            · {employmentLabel(selectedCandidate)} · {dispatchActionLabel(selectedCandidate, proposesReplacement)}
            {selectedCandidate.ranking?.status === 'SCORED'
              ? ` · ${formatScore(selectedCandidate.ranking.score)} / 100`
              : ''}
          </span>
        ) : (
          <span className="ddw-candidate-sub">Chọn một người chăm sóc từ danh sách để giao buổi hoặc gửi lời mời.</span>
        )}
      </div>
      <div className="ddw-footer__actions">
        {!result && (
          <Button variant="secondary" disabled={disabled || loading} onClick={find}>Kiểm tra lại danh sách</Button>
        )}
        <Button disabled={disabled || loading || !hasSelection} onClick={handlePrimaryClick}>{ctaLabel}</Button>
      </div>
    </div>

    <DispatchDirectAssignConfirm
      open={confirmDirectOpen}
      candidate={selectedCandidate}
      row={row}
      busy={disabled}
      onCancel={() => setConfirmDirectOpen(false)}
      onConfirm={() => {
        setConfirmDirectOpen(false);
        submitSelection();
      }}
    />
  </section>;
}
