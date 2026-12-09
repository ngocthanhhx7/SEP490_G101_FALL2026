import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '../../../components/ui/index.js';
import {
  CONFIDENCE_LABELS,
  RANKING_STATUS_LABELS,
  dispatchActionLabel,
  dispatchReason,
  employmentLabel,
  formatScore,
  unavailableReasonLabel
} from '../../../utils/dispatch-format.js';

function useIsCompactViewport() {
  const query = '(max-width: 899px)';
  const [compact, setCompact] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia(query).matches
      : false
  );
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined;
    const mql = window.matchMedia(query);
    const update = () => setCompact(mql.matches);
    update();
    mql.addEventListener?.('change', update);
    return () => mql.removeEventListener?.('change', update);
  }, []);
  return compact;
}

function CandidateScoreSummary({ item }) {
  const ranking = item.ranking;
  if (!ranking || ranking.status === 'NOT_EVALUATED') {
    return <span className="ddw-badge ddw-badge--muted">{RANKING_STATUS_LABELS.NOT_EVALUATED}</span>;
  }
  if (ranking.status !== 'SCORED') {
    return <div className="ddw-score-cell">
      <span className="ddw-badge ddw-badge--warning">Chưa tính được điểm</span>
      <div className="ddw-candidate-sub">{unavailableReasonLabel(ranking.unavailableReason)}</div>
    </div>;
  }
  const score = Number(ranking.score ?? 0);
  return <div className="ddw-score-cell">
    <div className="ddw-score-value">{formatScore(score)} / 100</div>
    <div className="ddw-score-bar" aria-hidden="true">
      <span style={{ width: `${Math.max(0, Math.min(100, score)).toFixed(1)}%` }} />
    </div>
  </div>;
}

export function DispatchBlockedList({ blocked = [], prefix = '/staff', defaultOpen = false }) {
  const [blockedOpen, setBlockedOpen] = useState(defaultOpen);
  if (!blocked.length) return null;
  return <section className="ddw-blocked-box" aria-label={`Chưa đủ điều kiện (${blocked.length})`}>
    <button type="button" className="ddw-blocked-toggle" aria-expanded={blockedOpen} onClick={() => setBlockedOpen(value => !value)}>
      <span>Chưa đủ điều kiện ({blocked.length})</span>
      <span className="ddw-badge ddw-badge--muted" aria-hidden="true">{blockedOpen ? 'Thu gọn' : 'Xem danh sách'}</span>
    </button>
    {blockedOpen && <div className="ddw-blocked-grid">
      {blocked.map(item => <div key={item.sitterId} className="ddw-blocked-card">
        <div>
          <strong>{item.displayName ?? 'Người chăm sóc'}</strong>
          <p>{dispatchReason(item.reason)} · Chưa tính điểm (chưa đạt điều kiện bắt buộc)</p>
        </div>
        <Link
          className="ddw-link-btn ddw-link-btn--compact"
          to={`${prefix}/sitters/${item.sitterId}?tab=${['OUTSIDE_WORKING_HOURS', 'WORK_AREA_MISMATCH', 'DAY_OFF'].includes(item.reason) ? 'schedule' : 'capability'}`}
        >
          Mở hồ sơ để xử lý
        </Link>
      </div>)}
    </div>}
  </section>;
}

export function DispatchCandidateTable({
  items = [],
  designatedSitter = null,
  blocked = [],
  requestedSitterId = null,
  selected,
  inspectedId,
  stacked,
  disabled,
  loading,
  prefix = '/staff',
  additional = false,
  onSelect,
  onInspect,
  onReload
}) {
  const compact = useIsCompactViewport();
  const isStackedView = stacked ?? compact;
  const [query, setQuery] = useState('');
  const [contractFilter, setContractFilter] = useState('ALL');
  const [scoreFilter, setScoreFilter] = useState('ALL');
  const [sortBy, setSortBy] = useState('SYSTEM');
  const [filtersOpen, setFiltersOpen] = useState(false);

  const hasRequestedSitter = Boolean(requestedSitterId);
  const radioName = additional ? 'dispatch-sitter-additional' : 'dispatch-sitter';
  const hasEligible = items.length > 0 || Boolean(designatedSitter);
  const activeFilterCount = (query.trim() ? 1 : 0)
    + (contractFilter !== 'ALL' ? 1 : 0)
    + (scoreFilter !== 'ALL' ? 1 : 0)
    + (sortBy !== 'SYSTEM' ? 1 : 0);

  const filteredItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = items.filter(item => {
      if (q && !(item.displayName ?? '').toLowerCase().includes(q)) return false;
      if (contractFilter === 'FULL_TIME' && item.employmentType !== 'FULL_TIME') return false;
      if (contractFilter === 'PART_TIME' && item.employmentType !== 'PART_TIME') return false;
      if (contractFilter === 'DIRECT' && !item.canAssignDirectly) return false;
      const status = item.ranking?.status ?? 'NOT_EVALUATED';
      if (scoreFilter === 'SCORED' && status !== 'SCORED') return false;
      if (scoreFilter === 'UNSCORED' && status === 'SCORED') return false;
      return true;
    });
    if (sortBy === 'NAME_ASC') {
      return [...list].sort((a, b) => (a.displayName ?? '').localeCompare(b.displayName ?? '', 'vi'));
    }
    if (sortBy === 'SCORE_DESC') {
      return [...list].sort((a, b) => {
        const sA = a.ranking?.status === 'SCORED' ? a.ranking.score : -1;
        const sB = b.ranking?.status === 'SCORED' ? b.ranking.score : -1;
        return sB - sA || (a.displayName ?? '').localeCompare(b.displayName ?? '', 'vi');
      });
    }
    return list;
  }, [items, query, contractFilter, scoreFilter, sortBy]);

  function renderMetaLine(item, isDesignated = false) {
    if (hasRequestedSitter && !isDesignated) {
      return `${employmentLabel(item)} · Đề xuất đổi người cho khách`;
    }
    return `${employmentLabel(item)} · ${dispatchActionLabel(item, false)}`;
  }

  return <div>
    {designatedSitter && (
      <section className="ddw-designated-box" aria-label="Người chăm sóc khách đã chọn">
        <h4>Người chăm sóc khách đã chọn</h4>
        <div className={selected === designatedSitter.sitterId ? 'ddw-card ddw-card--selected' : !isStackedView && inspectedId === designatedSitter.sitterId ? 'ddw-card ddw-card--inspected' : 'ddw-card'}>
          <div className="ddw-card__top">
            <label className="ddw-card__select">
              <input
                type="radio"
                name={radioName}
                value={designatedSitter.sitterId}
                checked={selected === designatedSitter.sitterId}
                disabled={disabled}
                aria-label={`${designatedSitter.displayName ?? 'Người được chỉ định'} (${renderMetaLine(designatedSitter, true)})`}
                onChange={() => onSelect(designatedSitter.sitterId)}
              />
              <span className="ddw-candidate-name">
                <span className="ddw-candidate-title">
                  <strong>{designatedSitter.displayName ?? 'Người được khách chỉ định'}</strong>
                  {selected === designatedSitter.sitterId && <span className="ddw-badge ddw-badge--selected">Đang chọn</span>}
                </span>
                <span className="ddw-candidate-sub">{renderMetaLine(designatedSitter, true)}</span>
              </span>
            </label>
            <CandidateScoreSummary item={designatedSitter} />
          </div>
          <div className="ddw-card__bottom">
            <span className="ddw-badge">Khách chỉ định</span>
            <Button
              variant="secondary"
              aria-pressed={!isStackedView ? inspectedId === designatedSitter.sitterId : undefined}
              onClick={() => onInspect(designatedSitter.sitterId)}
            >
              {!isStackedView && inspectedId === designatedSitter.sitterId ? 'Đang xem' : 'Xem chi tiết'}
            </Button>
          </div>
        </div>
      </section>
    )}

    {isStackedView && (
      <div className="ddw-toolbar__mobile-bar">
        <Button variant="secondary" aria-expanded={filtersOpen} onClick={() => setFiltersOpen(value => !value)}>
          Lọc & sắp xếp{activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}
        </Button>
        <Button variant="secondary" disabled={disabled || loading} onClick={onReload}>
          Kiểm tra lại danh sách
        </Button>
      </div>
    )}

    {(!isStackedView || filtersOpen) && (
      <div className="ddw-toolbar">
        <label className="ddw-toolbar__field">
          <span>Tìm người chăm sóc</span>
          <input
            type="search"
            className="ddw-search-input"
            placeholder="Nhập tên…"
            value={query}
            onChange={event => setQuery(event.target.value)}
          />
        </label>
        <label className="ddw-toolbar__field">
          <span>Hợp đồng & thao tác</span>
          <select value={contractFilter} onChange={event => setContractFilter(event.target.value)}>
            <option value="ALL">Tất cả hình thức</option>
            <option value="DIRECT">Có thể giao trực tiếp</option>
            <option value="FULL_TIME">Toàn thời gian</option>
            <option value="PART_TIME">Bán thời gian</option>
          </select>
        </label>
        <label className="ddw-toolbar__field">
          <span>Trạng thái điểm</span>
          <select value={scoreFilter} onChange={event => setScoreFilter(event.target.value)}>
            <option value="ALL">Tất cả người chăm sóc</option>
            <option value="SCORED">Đã tính điểm</option>
            <option value="UNSCORED">Chưa tính điểm / dự phòng</option>
          </select>
        </label>
        <label className="ddw-toolbar__field">
          <span>Sắp xếp</span>
          <select value={sortBy} onChange={event => setSortBy(event.target.value)}>
            <option value="SYSTEM">Thứ hạng hệ thống</option>
            <option value="SCORE_DESC">Điểm cao đến thấp</option>
            <option value="NAME_ASC">Tên A–Z</option>
          </select>
        </label>
      </div>
    )}

    {filteredItems.length === 0 ? (
      <div className="ddw-panel">
        <p>
          {items.length > 0
            ? 'Không có người chăm sóc khớp bộ lọc đang chọn.'
            : designatedSitter
              ? 'Chưa có người thay thế khả dụng khác.'
              : additional
                ? 'Chưa có người phù hợp khác để mời.'
                : 'Chưa thể gửi lời mời. Xử lý điều kiện còn thiếu bên dưới rồi kiểm tra lại.'}
        </p>
      </div>
    ) : compact ? (
      <ul className="ddw-card-list" aria-label={hasRequestedSitter ? 'Người thay thế' : 'Danh sách người chăm sóc'}>
        {filteredItems.map(item => {
          const isSelected = selected === item.sitterId;
          const isInspected = inspectedId === item.sitterId;
          const rank = item.ranking?.status === 'SCORED' ? `#${item.ranking.rank ?? '—'}` : '—';
          return <li
            key={item.sitterId}
            className={[
              'ddw-card',
              isSelected && 'ddw-card--selected',
              !isStackedView && !isSelected && isInspected && 'ddw-card--inspected'
            ].filter(Boolean).join(' ')}
          >
            <div className="ddw-card__top">
              <label className="ddw-card__select">
                <input
                  type="radio"
                  name={radioName}
                  value={item.sitterId}
                  checked={isSelected}
                  disabled={disabled}
                  aria-label={`${item.displayName ?? 'Người chăm sóc'} (${renderMetaLine(item, false)})`}
                  onChange={() => onSelect(item.sitterId)}
                />
                <span className="ddw-candidate-name">
                  <span className="ddw-candidate-title">
                    <strong>{item.displayName ?? 'Người chăm sóc'}</strong>
                    {isSelected && <span className="ddw-badge ddw-badge--selected">Đang chọn</span>}
                  </span>
                  <span className="ddw-candidate-sub">{renderMetaLine(item, false)}</span>
                </span>
              </label>
              <span className="ddw-badge ddw-badge--muted">{rank}</span>
            </div>
            <CandidateScoreSummary item={item} />
            <div className="ddw-card__bottom">
              {item.ranking?.confidence === 'LIMITED_HISTORY'
                ? <span className="ddw-badge ddw-badge--warning">{CONFIDENCE_LABELS.LIMITED_HISTORY}</span>
                : <span />}
              <Button
                variant="secondary"
                aria-pressed={!isStackedView ? isInspected : undefined}
                onClick={() => onInspect(item.sitterId)}
              >
                {!isStackedView && isInspected ? 'Đang xem' : 'Xem chi tiết'}
              </Button>
            </div>
          </li>;
        })}
      </ul>
    ) : (
      <div className="ddw-table-wrap">
        <table className="ddw-table" aria-label={hasRequestedSitter ? 'Người thay thế (gửi đề xuất đổi người cho khách)' : 'Chọn một người chăm sóc'}>
          <thead>
            <tr>
              <th scope="col">Chọn</th>
              <th scope="col">Hạng</th>
              <th scope="col">Người chăm sóc</th>
              <th scope="col">Điểm phù hợp</th>
              <th scope="col">Hợp đồng & hành động</th>
              <th scope="col">Chi tiết</th>
            </tr>
          </thead>
          <tbody>
            {filteredItems.map(item => {
              const isSelected = selected === item.sitterId;
              const isInspected = inspectedId === item.sitterId;
              const rankText = item.ranking?.status === 'SCORED' ? `#${item.ranking.rank ?? '—'}` : '—';
              const actionText = renderMetaLine(item, false);
              return <tr
                key={item.sitterId}
                className={[
                  isSelected && 'ddw-row--selected',
                  !isStackedView && !isSelected && isInspected && 'ddw-row--inspected'
                ].filter(Boolean).join(' ')}
                onClick={event => {
                  if (event.target.closest('button, input, a, label')) return;
                  if (!disabled) onSelect(item.sitterId);
                  onInspect(item.sitterId);
                }}
              >
                <td>
                  <label className="ddw-radio-label">
                    <input
                      type="radio"
                      name={radioName}
                      value={item.sitterId}
                      checked={isSelected}
                      disabled={disabled}
                      aria-label={`${item.displayName ?? 'Người chăm sóc'} (${actionText})`}
                      onChange={() => onSelect(item.sitterId)}
                    />
                  </label>
                </td>
                <td><span className="ddw-badge ddw-badge--muted">{rankText}</span></td>
                <td>
                  <div className="ddw-candidate-name">
                    <span className="ddw-candidate-title">
                      <strong>{item.displayName ?? 'Người chăm sóc'}</strong>
                      {isSelected && <span className="ddw-badge ddw-badge--selected">Đang chọn</span>}
                    </span>
                    {item.ranking?.confidence === 'LIMITED_HISTORY' && (
                      <span className="ddw-candidate-sub">{CONFIDENCE_LABELS.LIMITED_HISTORY}</span>
                    )}
                  </div>
                </td>
                <td><CandidateScoreSummary item={item} /></td>
                <td>
                  <span>{actionText}</span>
                </td>
                <td>
                  <Button variant="secondary" aria-pressed={!isStackedView ? isInspected : undefined} onClick={() => onInspect(item.sitterId)}>
                    {!isStackedView && isInspected ? 'Đang xem' : 'Xem chi tiết'}
                  </Button>
                </td>
              </tr>;
            })}
          </tbody>
        </table>
      </div>
    )}

    <DispatchBlockedList blocked={blocked} prefix={prefix} defaultOpen={!hasEligible} />
  </div>;
}
