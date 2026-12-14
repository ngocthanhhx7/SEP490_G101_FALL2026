import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Eye, RotateCcw, Search, SlidersHorizontal, X } from 'lucide-react';
import {
  AUDIT_ACTOR_TYPE_LABELS,
  AUDIT_DATE_PRESETS,
  AUDIT_MODULES,
  AUDIT_OUTCOME_LABELS,
  AUDIT_RESOURCE_LABELS,
  AUDIT_ROLE_LABELS,
  AUDIT_TABS
} from '../../constants/audit-log.js';
import { useApiResource } from '../../hooks/useApiResource.js';
import {
  actorPresentation,
  auditModuleLabel,
  auditOutcomeLabel,
  formatAuditTimestampParts,
  resolveDatePresetRange,
  resolveTargetPrimaryLabel
} from '../../utils/audit-log-format.js';
import { Button, Input, Notice, Select } from '../../components/ui/index.js';
import { AuditEventDrawer } from '../../components/admin/audit/AuditEventDrawer.jsx';
import './audit-log.css';

function presentActor(row) {
  const actor = actorPresentation(row.actor);
  return row.action === 'VisitAccessNotesViewed' && row.actor?.roleAtEvent === 'ADMIN'
    ? { ...actor, roleLabel: 'Admin' } : actor;
}

function initialRange() {
  return resolveDatePresetRange('30d');
}

function readInitialFilters(params) {
  const defaultRange = initialRange();
  const rawCategory = params.get('category');
  const tab = AUDIT_TABS.some(t => t.id === rawCategory) ? rawCategory : 'ALL';
  const module = params.get('module') ?? '';
  const resource = params.get('resource') ?? '';
  const action = params.get('action') ?? '';
  const outcome = params.get('outcome') ?? '';
  const role = params.get('role') ?? '';
  const actorType = params.get('actorType') ?? '';
  const search = params.get('search') ?? '';
  const from = params.get('from') ?? defaultRange.from;
  const to = params.get('to') ?? defaultRange.to;
  const hasExplicitRange = Boolean(params.get('from') || params.get('to'));

  return {
    tab,
    preset: hasExplicitRange ? 'custom' : '30d',
    search,
    module,
    resource,
    action,
    outcome,
    role,
    actorType,
    from,
    to
  };
}

export function AuditLogPage({ api }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const seed = useMemo(() => readInitialFilters(searchParams), [searchParams]);

  const [activeTab, setActiveTab] = useState(seed.tab);
  const [datePreset, setDatePreset] = useState(seed.preset);
  const [searchInput, setSearchInput] = useState(seed.search);
  const [moduleInput, setModuleInput] = useState(seed.module);
  const [resourceInput, setResourceInput] = useState(seed.resource);
  const [actionInput, setActionInput] = useState(seed.action);
  const [outcomeInput, setOutcomeInput] = useState(seed.outcome);
  const [roleInput, setRoleInput] = useState(seed.role);
  const [actorTypeInput, setActorTypeInput] = useState(seed.actorType);
  const [fromInput, setFromInput] = useState(seed.from);
  const [toInput, setToInput] = useState(seed.to);
  const [showAdvanced, setShowAdvanced] = useState(Boolean(seed.role || seed.actorType || seed.action || seed.preset === 'custom'));
  const [dateError, setDateError] = useState('');

  const [applied, setApplied] = useState({
    category: seed.tab,
    search: seed.search.trim(),
    module: seed.module,
    resource: seed.resource,
    action: seed.action,
    outcome: seed.outcome,
    role: seed.role,
    actorType: seed.actorType,
    from: seed.from,
    to: seed.to
  });
  const [cursors, setCursors] = useState(['']);
  const [selectedEvent, setSelectedEvent] = useState(null);

  const tabRefs = useRef([]);
  const drawerReturnFocusRef = useRef(null);
  const lastSyncedQueryRef = useRef(searchParams.toString());
  const cursor = cursors.at(-1);

  useEffect(() => {
    const raw = searchParams.toString();
    if (raw === lastSyncedQueryRef.current) return;
    lastSyncedQueryRef.current = raw;
    const nextModule = searchParams.get('module') ?? '';
    const nextResource = searchParams.get('resource') ?? '';
    const nextCategory = searchParams.get('category');
    const nextTab = AUDIT_TABS.some(t => t.id === nextCategory) ? nextCategory : 'ALL';
    setModuleInput(nextModule);
    setResourceInput(nextResource);
    setActiveTab(nextTab);
    setApplied(current => ({
      ...current,
      category: nextTab,
      module: nextModule,
      resource: nextResource
    }));
    setCursors(['']);
  }, [searchParams]);

  const loadFacets = useCallback(
    ({ signal }) => (typeof api.auditEventFacets === 'function'
      ? api.auditEventFacets({ signal })
      : Promise.resolve({ data: { actionsByModule: {} } })),
    [api]
  );
  const facetsResource = useApiResource(loadFacets);

  const loadEvents = useCallback(
    ({ signal }) => {
      if (typeof api.auditEvents === 'function') {
        return api.auditEvents({
          category: applied.category === 'ALL' ? '' : applied.category,
          module: applied.module,
          resource: applied.resource,
          action: applied.action,
          outcome: applied.outcome,
          role: applied.role,
          actorType: applied.actorType,
          search: applied.search,
          from: applied.from,
          to: applied.to,
          limit: 25,
          cursor
        }, { signal });
      }
      return api.accessNoteAudit({
        search: applied.search,
        from: applied.from,
        to: applied.to,
        role: applied.role,
        cursor,
        signal
      });
    },
    [api, applied, cursor]
  );
  const resource = useApiResource(loadEvents);

  const items = resource.data?.items ?? [];
  const partialFailures = resource.data?.partialFailures ?? [];
  const nextCursor = resource.data?.nextCursor ?? null;

  const actionOptions = useMemo(() => {
    const byMod = facetsResource.data?.actionsByModule ?? {};
    if (moduleInput && Array.isArray(byMod[moduleInput])) {
      return byMod[moduleInput];
    }
    return Object.values(byMod).flat();
  }, [facetsResource.data?.actionsByModule, moduleInput]);

  const hasExtraFilters = Boolean(
    applied.search
    || applied.module
    || applied.resource
    || applied.action
    || applied.outcome
    || applied.role
    || applied.actorType
    || applied.category !== 'ALL'
  );

  function syncUrlParams(next) {
    const updated = new globalThis.URLSearchParams();
    if (next.category && next.category !== 'ALL') updated.set('category', next.category);
    if (next.module) updated.set('module', next.module);
    if (next.resource) updated.set('resource', next.resource);
    if (next.outcome) updated.set('outcome', next.outcome);
    if (next.role) updated.set('role', next.role);
    if (next.actorType) updated.set('actorType', next.actorType);
    if (next.action) updated.set('action', next.action);
    if (next.search) updated.set('search', next.search);
    lastSyncedQueryRef.current = updated.toString();
    setSearchParams(updated, { replace: true });
  }

  function applyFilters(next) {
    const same = next.category === applied.category
      && next.search === applied.search
      && next.module === applied.module
      && next.resource === applied.resource
      && next.action === applied.action
      && next.outcome === applied.outcome
      && next.role === applied.role
      && next.actorType === applied.actorType
      && next.from === applied.from
      && next.to === applied.to;
    setApplied(next);
    setCursors(['']);
    syncUrlParams(next);
    if (same && !cursor) resource.retry();
  }

  function handleTabChange(nextTab) {
    setActiveTab(nextTab);
    applyFilters({
      ...applied,
      category: nextTab
    });
  }

  function handleTabKeyDown(event, index) {
    let targetIndex = null;
    if (event.key === 'ArrowRight') targetIndex = (index + 1) % AUDIT_TABS.length;
    else if (event.key === 'ArrowLeft') targetIndex = (index - 1 + AUDIT_TABS.length) % AUDIT_TABS.length;
    else if (event.key === 'Home') targetIndex = 0;
    else if (event.key === 'End') targetIndex = AUDIT_TABS.length - 1;
    if (targetIndex === null) return;
    event.preventDefault();
    const tab = AUDIT_TABS[targetIndex];
    handleTabChange(tab.id);
    tabRefs.current[targetIndex]?.focus();
  }

  function handlePresetChange(nextPreset) {
    setDatePreset(nextPreset);
    setDateError('');
    if (nextPreset === 'custom') {
      setShowAdvanced(true);
      return;
    }
    const range = resolveDatePresetRange(nextPreset);
    if (range) {
      setFromInput(range.from);
      setToInput(range.to);
    }
  }

  function handleSubmit(event) {
    event.preventDefault();
    if (fromInput && toInput && fromInput > toInput) {
      setDateError('Ngày bắt đầu không được sau ngày kết thúc.');
      return;
    }
    setDateError('');
    applyFilters({
      category: activeTab,
      search: searchInput.trim(),
      module: moduleInput,
      resource: resourceInput,
      action: actionInput,
      outcome: outcomeInput,
      role: roleInput,
      actorType: actorTypeInput,
      from: fromInput,
      to: toInput
    });
  }

  function handleReset() {
    const resetRange = initialRange();
    setActiveTab('ALL');
    setDatePreset('30d');
    setSearchInput('');
    setModuleInput('');
    setResourceInput('');
    setActionInput('');
    setOutcomeInput('');
    setRoleInput('');
    setActorTypeInput('');
    setFromInput(resetRange.from);
    setToInput(resetRange.to);
    setDateError('');
    applyFilters({
      category: 'ALL',
      search: '',
      module: '',
      resource: '',
      action: '',
      outcome: '',
      role: '',
      actorType: '',
      from: resetRange.from,
      to: resetRange.to
    });
  }

  function openDetail(row, triggerEl) {
    drawerReturnFocusRef.current = triggerEl ?? null;
    setSelectedEvent(row);
  }

  const clearResourceChip = () => {
    setResourceInput('');
    applyFilters({ ...applied, resource: '' });
  };

  return (
    <section className="pwc-audit-console" aria-labelledby="audit-log-title">
      <header className="pwc-audit-header">
        <div>
          <h1 id="audit-log-title">Nhật ký thao tác</h1>
          <p className="pwc-audit-subtitle">
            Tra cứu hoạt động nghiệp vụ, thay đổi cấu hình và truy cập thông tin nhạy cảm trên toàn hệ thống.
          </p>
        </div>
        <div className="pwc-audit-header__actions">
          <Button variant="secondary" onClick={handleReset}>
            <RotateCcw size={16} aria-hidden="true" />
            <span>Đặt lại</span>
          </Button>
        </div>
      </header>

      <div className="pwc-audit-tabs" role="tablist" aria-label="Nhóm sự kiện nhật ký">
        {AUDIT_TABS.map((tab, index) => (
          <button
            key={tab.id}
            ref={el => { tabRefs.current[index] = el; }}
            type="button"
            role="tab"
            id={`audit-tab-${tab.id}`}
            aria-selected={activeTab === tab.id}
            tabIndex={activeTab === tab.id ? 0 : -1}
            className={`pwc-audit-tab${activeTab === tab.id ? ' is-active' : ''}`}
            onClick={() => handleTabChange(tab.id)}
            onKeyDown={event => handleTabKeyDown(event, index)}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <form className="pwc-audit-toolbar" noValidate onSubmit={handleSubmit}>
        <div className="pwc-audit-toolbar__primary">
          <div className="pwc-audit-search-box">
            <Input
              label="Tìm kiếm"
              placeholder="Tìm tên, email, mã đối tượng..."
              maxLength={120}
              value={searchInput}
              onChange={event => setSearchInput(event.target.value)}
            />
          </div>
          <Select
            label="Khoảng thời gian"
            value={datePreset}
            onChange={event => handlePresetChange(event.target.value)}
          >
            {AUDIT_DATE_PRESETS.map(preset => (
              <option key={preset.id} value={preset.id}>{preset.label}</option>
            ))}
          </Select>
          <Select
            label="Phân hệ"
            value={moduleInput}
            onChange={event => {
              setModuleInput(event.target.value);
              setActionInput('');
              if (event.target.value !== 'SYSTEM') setResourceInput('');
            }}
          >
            <option value="">Tất cả phân hệ</option>
            {AUDIT_MODULES.map(mod => (
              <option key={mod.code} value={mod.code}>{mod.label}</option>
            ))}
          </Select>
          <Select
            label="Kết quả"
            value={outcomeInput}
            onChange={event => setOutcomeInput(event.target.value)}
          >
            <option value="">Tất cả kết quả</option>
            {Object.entries(AUDIT_OUTCOME_LABELS).map(([code, label]) => (
              <option key={code} value={code}>{label}</option>
            ))}
          </Select>
          <div className="pwc-audit-toolbar__actions">
            <Button
              type="button"
              variant="secondary"
              aria-expanded={showAdvanced}
              onClick={() => setShowAdvanced(v => !v)}
            >
              <SlidersHorizontal size={16} aria-hidden="true" />
              <span>Bộ lọc nâng cao</span>
            </Button>
            <Button type="submit">
              <Search size={16} aria-hidden="true" />
              <span>Tra cứu</span>
            </Button>
          </div>
        </div>

        {showAdvanced && (
          <div className="pwc-audit-toolbar__advanced">
            <Input
              label="Từ ngày"
              type="date"
              value={fromInput}
              error={dateError || undefined}
              onChange={event => {
                setFromInput(event.target.value);
                setDatePreset('custom');
                if (dateError) setDateError('');
              }}
            />
            <Input
              label="Đến ngày"
              type="date"
              value={toInput}
              onChange={event => {
                setToInput(event.target.value);
                setDatePreset('custom');
                if (dateError) setDateError('');
              }}
            />
            <Select
              label="Vai trò lúc thao tác"
              value={roleInput}
              onChange={event => setRoleInput(event.target.value)}
            >
              <option value="">Tất cả vai trò</option>
              {Object.entries(AUDIT_ROLE_LABELS).map(([code, label]) => (
                <option key={code} value={code}>{label}</option>
              ))}
            </Select>
            <Select
              label="Loại tác nhân"
              value={actorTypeInput}
              onChange={event => setActorTypeInput(event.target.value)}
            >
              <option value="">Tất cả tác nhân</option>
              {Object.entries(AUDIT_ACTOR_TYPE_LABELS).map(([code, label]) => (
                <option key={code} value={code}>{label}</option>
              ))}
            </Select>
            <Select
              label="Loại sự kiện"
              value={actionInput}
              onChange={event => setActionInput(event.target.value)}
            >
              <option value="">Tất cả sự kiện</option>
              {actionOptions.map(act => (
                <option key={act.code} value={act.code}>{act.label}</option>
              ))}
            </Select>
          </div>
        )}

        {(applied.resource || hasExtraFilters) && (
          <div className="pwc-audit-active-bar">
            {applied.resource && (
              <span className="pwc-audit-chip">
                <span>Nhóm cấu hình: {AUDIT_RESOURCE_LABELS[applied.resource] ?? applied.resource}</span>
                <button
                  type="button"
                  aria-label="Bỏ lọc nhóm cấu hình"
                  onClick={clearResourceChip}
                >
                  <X size={14} aria-hidden="true" />
                </button>
              </span>
            )}
            <Button type="button" variant="ghost" onClick={handleReset}>
              Xóa bộ lọc
            </Button>
          </div>
        )}
      </form>

      {partialFailures.length > 0 && (
        <Notice
          state="warning"
          title="Một số nguồn dữ liệu tạm thời chưa tải được"
          action={<Button variant="secondary" onClick={resource.retry}>Thử lại</Button>}
        >
          Chưa thể đọc từ: {partialFailures.map(item => item.label).join(', ')}. Các sự kiện từ các nguồn khác vẫn đang hiển thị đầy đủ bên dưới.
        </Notice>
      )}

      {resource.status === 'loading' && (
        <Notice state="loading" title="Đang tải nhật ký thao tác" />
      )}
      {resource.status === 'forbidden' && (
        <Notice state="forbidden" title="Chỉ quản trị viên được xem nhật ký thao tác">
          Tài khoản hiện tại không có quyền truy cập trung tâm kiểm toán.
        </Notice>
      )}
      {['error', 'pending'].includes(resource.status) && (
        <Notice
          state="error"
          title="Chưa tải được nhật ký thao tác"
          action={<Button variant="secondary" onClick={resource.retry}>Thử lại</Button>}
        >
          Vui lòng kiểm tra kết nối rồi thử tải lại dữ liệu.
        </Notice>
      )}

      {resource.status === 'success' && (
        <>
          <div className="pwc-audit-meta-bar">
            <span className="pwc-numeric">
              {items.length > 0 ? `Hiển thị ${items.length} sự kiện (trang ${cursors.length})` : '0 sự kiện trong trang hiện tại'}
            </span>
            <span>Giờ Việt Nam (UTC+7) · Bản ghi chỉ đọc</span>
          </div>

          {items.length > 0 ? (
            <section className="pwc-audit-surface" aria-label="Danh sách sự kiện nhật ký">
              <div className="pwc-audit-table-wrap">
                <table className="pwc-audit-table" aria-label="Bảng nhật ký thao tác">
                  <thead>
                    <tr>
                      <th scope="col">Thời gian</th>
                      <th scope="col">Người thực hiện</th>
                      <th scope="col" className="pwc-audit-col-module">Phân hệ</th>
                      <th scope="col">Thao tác</th>
                      <th scope="col">Đối tượng</th>
                      <th scope="col">Kết quả</th>
                      <th scope="col">Chi tiết</th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map(row => {
                      const timeParts = formatAuditTimestampParts(row.occurredAt);
                      const actor = presentActor(row);
                      const targetLabel = resolveTargetPrimaryLabel(row);
                      return (
                        <tr key={row.eventId}>
                          <td className="pwc-audit-time-cell pwc-numeric">
                            <time dateTime={row.occurredAt}>
                              <strong>{timeParts.time}</strong>
                              <small>{timeParts.date}</small>
                            </time>
                          </td>
                          <td>
                            <div className="pwc-audit-actor-cell">
                              <strong>{actor.title}</strong>
                              <small>{actor.subtitle}</small>
                              <span className="pwc-audit-role-inline">
                                {actor.roleLabel}
                              </span>
                            </div>
                          </td>
                          <td className="pwc-audit-col-module">
                            <span className="pwc-audit-pill pwc-audit-pill--module">
                              {auditModuleLabel(row.module)}
                            </span>
                          </td>
                          <td>
                            <div className="pwc-audit-action-cell">
                              <strong>{row.actionLabel || row.action}</strong>
                              <small className="pwc-audit-module-inline">{auditModuleLabel(row.module)}</small>
                            </div>
                          </td>
                          <td>
                            <div className="pwc-audit-target-cell">
                              <span>{targetLabel}</span>
                              {row.action === 'VisitAccessNotesViewed' && row.target?.visitStartAt &&
                                <small>{formatAuditTimestampParts(row.target.visitStartAt).full}</small>}
                              {row.target?.customerName && <small>{row.target.customerName}</small>}
                            </div>
                          </td>
                          <td>
                            <span className="pwc-audit-outcome" data-outcome={row.outcome ?? 'UNKNOWN'}>
                              {auditOutcomeLabel(row.outcome)}
                            </span>
                          </td>
                          <td className="pwc-audit-detail-cell">
                            <button
                              type="button"
                              className="pwc-audit-icon-btn"
                              aria-label={`Xem chi tiết ${row.actionLabel || row.action}`}
                              onClick={event => openDetail(row, event.currentTarget)}
                            >
                              <Eye size={18} aria-hidden="true" />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <ol className="pwc-audit-mobile-list" aria-label="Danh sách nhật ký trên màn hình nhỏ">
                {items.map(row => {
                  const timeParts = formatAuditTimestampParts(row.occurredAt);
                  const actor = presentActor(row);
                  const targetLabel = resolveTargetPrimaryLabel(row);
                  return (
                    <li key={row.eventId} className="pwc-audit-mobile-card">
                      <div className="pwc-audit-mobile-card__top">
                        <strong>{row.actionLabel || row.action}</strong>
                        <span className="pwc-audit-outcome" data-outcome={row.outcome ?? 'UNKNOWN'}>
                          {auditOutcomeLabel(row.outcome)}
                        </span>
                      </div>
                      <p className="pwc-audit-mobile-card__target">
                        {auditModuleLabel(row.module)} · {targetLabel}
                        {row.action === 'VisitAccessNotesViewed' && row.target?.visitStartAt &&
                          <span> · {formatAuditTimestampParts(row.target.visitStartAt).full} · {row.target.customerName}</span>}
                      </p>
                      <p className="pwc-audit-mobile-card__actor">
                        {actor.title} · {actor.subtitle} ({actor.roleLabel})
                      </p>
                      <div className="pwc-audit-mobile-card__bottom">
                        <time className="pwc-numeric" dateTime={row.occurredAt}>
                          {timeParts.time} · {timeParts.date}
                        </time>
                        <Button
                          variant="secondary"
                          onClick={event => openDetail(row, event.currentTarget)}
                        >
                          Xem chi tiết
                        </Button>
                      </div>
                    </li>
                  );
                })}
              </ol>
            </section>
          ) : (
            <Notice
              state="empty"
              title={hasExtraFilters
                ? 'Không có thao tác phù hợp trong khoảng thời gian đã chọn.'
                : 'Chưa có thao tác nào được ghi nhận trong khoảng thời gian này.'}
              action={(
                <div className="pwc-audit-empty-actions">
                  {datePreset !== '90d' && (
                    <Button
                      variant="secondary"
                      onClick={() => {
                        const wide = resolveDatePresetRange('90d');
                        setDatePreset('90d');
                        setFromInput(wide.from);
                        setToInput(wide.to);
                        applyFilters({ ...applied, from: wide.from, to: wide.to });
                      }}
                    >
                      Mở rộng 90 ngày
                    </Button>
                  )}
                  {hasExtraFilters && (
                    <Button variant="primary" onClick={handleReset}>
                      Xóa bộ lọc
                    </Button>
                  )}
                </div>
              )}
            >
              {hasExtraFilters
                ? 'Thử mở rộng thời gian hoặc xóa bớt bộ lọc.'
                : 'Dữ liệu kiểm toán sẽ xuất hiện khi có thay đổi cấu hình, tài khoản, kho, điều phối hoặc truy cập thông tin nhạy cảm.'}
            </Notice>
          )}
        </>
      )}

      {(cursors.length > 1 || nextCursor) && (
        <nav className="pwc-audit-pager" aria-label="Phân trang nhật ký">
          <span className="pwc-numeric">Trang {cursors.length}</span>
          <div className="pwc-audit-pager__buttons">
            <Button
              variant="secondary"
              disabled={cursors.length === 1 || resource.status === 'loading'}
              onClick={() => setCursors(cursors.slice(0, -1))}
            >
              Trang trước
            </Button>
            <Button
              variant="secondary"
              disabled={resource.status !== 'success' || !nextCursor}
              onClick={() => setCursors([...cursors, nextCursor])}
            >
              Trang tiếp
            </Button>
          </div>
        </nav>
      )}

      <AuditEventDrawer
        open={Boolean(selectedEvent)}
        initialEvent={selectedEvent}
        api={api}
        returnFocusRef={drawerReturnFocusRef}
        onClose={() => setSelectedEvent(null)}
      />
    </section>
  );
}
