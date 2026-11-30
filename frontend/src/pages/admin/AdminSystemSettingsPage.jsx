import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { BrandLogo, Button, Input, Notice, Select, Toast } from '../../components/ui/index.js';
import { useSession } from '../../contexts/SessionContext.jsx';
import { useApiResource } from '../../hooks/useApiResource.js';
import { createApiClient } from '../../services/api-client.js';
import {
  appendPickupTierRow,
  formatLocalDateTimeInput,
  formatVietnamDateTime,
  mapSystemSettingsError,
  mergeSettingsHistory,
  normalizePickupTiers,
  removePickupTierRow,
  updatePickupTierField,
  validateFaultyDaysInput,
  validatePickupTiers
} from '../../utils/system-settings-format.js';
import './admin-system-settings.css';

const HISTORY_FILTERS = Object.freeze([
  { id: 'all', label: 'Tất cả' },
  { id: 'catalog', label: 'Hiển thị dịch vụ' },
  { id: 'faulty-days', label: 'Báo sản phẩm lỗi' },
  { id: 'pickup', label: 'Phí đón thú', adminOnly: true }
]);

function PickupSettingsForm({ data, apiRequest, onSaved, onSuccessToast }) {
  const reasonId = useId();
  const [tiers, setTiers] = useState(() =>
    normalizePickupTiers(data.versions[0]?.tiers ?? data.current?.tiers));
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState('');
  const [effectiveAt, setEffectiveAt] = useState(() => formatLocalDateTimeInput());
  const [effectiveAtTouched, setEffectiveAtTouched] = useState(false);
  const [effectiveError, setEffectiveError] = useState('');
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState(null);

  const validation = useMemo(() => validatePickupTiers(tiers), [tiers]);
  const latestVersion = data.versions[0];
  const hasScheduledFuture = Boolean(
    latestVersion && (!data.current || latestVersion.version > data.current.version)
  );

  const handleFieldChange = (index, field, value) => {
    setTiers(current => updatePickupTierField(current, index, field, value));
    if (feedback) setFeedback(null);
  };

  const handleRemoveRow = (index) => {
    setTiers(current => removePickupTierRow(current, index));
    if (feedback) setFeedback(null);
  };

  const handleAddRow = () => {
    setTiers(current => appendPickupTierRow(current));
    if (feedback) setFeedback(null);
  };

  const save = async (event) => {
    event.preventDefault();
    if (pending || !validation.valid) return;

    const trimmedReason = reason.trim();
    if (trimmedReason.length < 3 || trimmedReason.length > 500) {
      setReasonError('Lý do thay đổi cần từ 3 đến 500 ký tự.');
      return;
    }

    let isoEffectiveAt;
    if (effectiveAtTouched) {
      const parsedDate = new Date(effectiveAt);
      if (!effectiveAt || !Number.isFinite(parsedDate.getTime())) {
        setEffectiveError('Chọn thời điểm hiệu lực hợp lệ.');
        return;
      }
      isoEffectiveAt = parsedDate.toISOString();
    } else {
      isoEffectiveAt = new Date().toISOString();
    }

    setPending(true);
    setFeedback(null);
    setReasonError('');
    setEffectiveError('');
    try {
      const result = await apiRequest('/system-settings/pickup', {
        method: 'POST',
        body: {
          expectedVersion: latestVersion?.version ?? 0,
          effectiveAt: isoEffectiveAt,
          reason: trimmedReason,
          maxKm: validation.maxKm,
          tiers: tiers.map(tier => ({
            fromKm: Number(tier.fromKm),
            toKm: Number(tier.toKm),
            feeVnd: Number(tier.feeVnd)
          }))
        }
      });
      if (result.pending) {
        setFeedback({ state: 'pending', text: 'Yêu cầu đang xử lý. Tải lại để xác nhận.' });
      } else {
        onSuccessToast('Đã lưu phiên bản phí đón mới.');
        setReason('');
        setEffectiveAt(formatLocalDateTimeInput());
        setEffectiveAtTouched(false);
        onSaved();
      }
    } catch (error) {
      setFeedback({ state: 'error', text: mapSystemSettingsError(error) });
    } finally {
      setPending(false);
    }
  };

  return (
    <>
      <div className="admin-settings-card-heading">
        <div>
          <p className="admin-settings-eyebrow">VẬN CHUYỂN & ĐÓN TRẢ</p>
          <h2>Phí đón thú</h2>
          <p className="admin-settings-card-subtitle">
            Thiết lập mức phí theo từng bậc khoảng cách áp dụng cho đơn đặt lịch mới.
          </p>
        </div>
        <span className={'admin-settings-state ' + (data.current ? 'is-enabled' : 'is-disabled')}>
          {data.current ? `Phiên bản ${data.current.version}` : 'Chưa kích hoạt'}
        </span>
      </div>

      <p className="admin-settings-effective">
        {data.current
          ? `Đang áp dụng phiên bản ${data.current.version} (tối đa ${data.current.maxKm} km) · hiệu lực từ ${formatVietnamDateTime(data.current.effectiveAt)}.`
          : 'Chưa có cài đặt hiệu lực; khách hàng tạm thời không thể chọn dịch vụ đón thú.'}
      </p>

      {hasScheduledFuture && (
        <Notice state="info" title={`Đã lên lịch phiên bản ${latestVersion.version}`} className="admin-settings-inline-notice">
          Tối đa {latestVersion.maxKm} km · hiệu lực từ {formatVietnamDateTime(latestVersion.effectiveAt)}.
        </Notice>
      )}

      {feedback && (
        <Notice
          state={feedback.state}
          title={feedback.state === 'pending' ? 'Đang xử lý' : 'Chưa hoàn tất'}
          className="admin-settings-inline-notice"
        >
          {feedback.text}
        </Notice>
      )}

      <form className="admin-settings-form" onSubmit={save} noValidate>
        <div className="admin-settings-section-divider" />
        <div className="admin-pickup-section-head">
          <h3>Bậc khoảng cách</h3>
          <span className="admin-settings-muted-meta">{tiers.length} bậc</span>
        </div>

        <div className="admin-pickup-table" role="group" aria-label="Bảng bậc khoảng cách đón thú">
          <div className="admin-pickup-table__head" aria-hidden="true">
            <span>Bậc</span>
            <span>Từ (km)</span>
            <span>Đến (km)</span>
            <span>Phí (VND)</span>
            <span />
          </div>
          {tiers.map((tier, index) => {
            const rowErr = validation.rowErrors[index] ?? {};
            return (
              <div className="admin-pickup-row" key={index}>
                <div className="admin-pickup-cell admin-pickup-cell--index">
                  <span className="admin-pickup-mobile-label">Bậc</span>
                  <strong>{index + 1}</strong>
                </div>
                <div className="admin-pickup-cell admin-pickup-cell--from">
                  <label className="admin-pickup-mobile-label" htmlFor={`pickup-from-${index}`}>
                    Từ (km)
                  </label>
                  <input
                    id={`pickup-from-${index}`}
                    className="pwc-control admin-pickup-input"
                    type="number"
                    min="0"
                    step="any"
                    readOnly={index === 0}
                    aria-label={`Từ km bậc ${index + 1}`}
                    aria-invalid={rowErr.fromKm ? true : undefined}
                    value={tier.fromKm}
                    onChange={event => handleFieldChange(index, 'fromKm', event.target.value)}
                  />
                </div>
                <div className="admin-pickup-cell admin-pickup-cell--to">
                  <label className="admin-pickup-mobile-label" htmlFor={`pickup-to-${index}`}>
                    Đến (km)
                  </label>
                  <input
                    id={`pickup-to-${index}`}
                    className="pwc-control admin-pickup-input"
                    type="number"
                    min="0"
                    step="any"
                    aria-label={`Đến km bậc ${index + 1}`}
                    aria-invalid={rowErr.toKm ? true : undefined}
                    value={tier.toKm}
                    onChange={event => handleFieldChange(index, 'toKm', event.target.value)}
                  />
                </div>
                <div className="admin-pickup-cell admin-pickup-cell--fee">
                  <label className="admin-pickup-mobile-label" htmlFor={`pickup-fee-${index}`}>
                    Phí (VND)
                  </label>
                  <input
                    id={`pickup-fee-${index}`}
                    className="pwc-control admin-pickup-input"
                    type="number"
                    min="0"
                    step="1"
                    aria-label={`Phí VND bậc ${index + 1}`}
                    aria-invalid={rowErr.feeVnd ? true : undefined}
                    value={tier.feeVnd}
                    onChange={event => handleFieldChange(index, 'feeVnd', event.target.value)}
                  />
                </div>
                <div className="admin-pickup-cell admin-pickup-cell--action">
                  <button
                    type="button"
                    className="admin-pickup-delete"
                    disabled={tiers.length === 1 || pending}
                    aria-label={`Xóa bậc ${index + 1}`}
                    title={`Xóa bậc ${index + 1}`}
                    onClick={() => handleRemoveRow(index)}
                  >
                    <Trash2 size={16} aria-hidden="true" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        <div className="admin-pickup-actions-row">
          <Button
            type="button"
            variant="secondary"
            disabled={pending || tiers.length >= 100}
            onClick={handleAddRow}
          >
            <Plus size={16} aria-hidden="true" />
            Thêm bậc khoảng cách
          </Button>
        </div>

        <div className="admin-pickup-summary">
          <span>Khoảng cách đón tối đa</span>
          <strong className="pwc-numeric">
            {validation.maxKm !== null ? `${validation.maxKm} km` : 'Chưa xác định'}
          </strong>
        </div>

        <p
          className={'admin-pickup-validation ' + (validation.valid ? 'is-valid' : 'is-invalid')}
          role={validation.valid ? 'status' : 'alert'}
        >
          {validation.valid
            ? <CheckCircle2 size={16} aria-hidden="true" />
            : <AlertCircle size={16} aria-hidden="true" />}
          <span>{validation.message}</span>
        </p>

        <div className="admin-settings-section-divider" />

        <div className="admin-settings-datetime-group">
          <Input
            label="Thời điểm hiệu lực đón thú"
            type="datetime-local"
            required
            value={effectiveAt}
            error={effectiveError}
            onChange={event => {
              setEffectiveAt(event.target.value);
              setEffectiveAtTouched(true);
              if (effectiveError) setEffectiveError('');
            }}
          />
          {effectiveAtTouched && (
            <button
              type="button"
              className="admin-settings-reset-time"
              onClick={() => {
                setEffectiveAt(formatLocalDateTimeInput());
                setEffectiveAtTouched(false);
                setEffectiveError('');
              }}
            >
              Dùng thời điểm hiện tại
            </button>
          )}
        </div>

        <div className="pwc-field">
          <div className="admin-settings-label-row">
            <label className="pwc-label" htmlFor={reasonId}>
              Lý do thay đổi phí đón <span aria-hidden="true"> *</span>
            </label>
            <span className="admin-settings-char-count pwc-numeric">{reason.trim().length}/500</span>
          </div>
          <textarea
            id={reasonId}
            className="pwc-control admin-settings-textarea"
            rows={3}
            maxLength={500}
            required
            placeholder="Nhập lý do thay đổi…"
            aria-invalid={reasonError ? true : undefined}
            aria-describedby={reasonError ? `${reasonId}-error` : undefined}
            value={reason}
            onChange={event => {
              setReason(event.target.value);
              if (reasonError) setReasonError('');
            }}
          />
          {reasonError && (
            <p className="pwc-field-error" id={`${reasonId}-error`} role="alert">
              {reasonError}
            </p>
          )}
        </div>

        <div className="admin-settings-card-footer">
          <Button type="submit" disabled={!validation.valid} loading={pending} loadingLabel="Đang lưu…">
            Lưu phiên bản phí đón
          </Button>
        </div>
      </form>
    </>
  );
}

export function AdminSystemSettingsPage({ apiRequest: suppliedRequest }) {
  const session = useSession();
  const isAdmin = session.user?.roles?.includes('ADMIN');
  const canView = session.user?.roles?.some(role => role === 'STAFF' || role === 'ADMIN');

  const catalogReasonId = useId();
  const faultyDaysInputId = useId();
  const tabRefs = useRef([]);

  const [activeTab, setActiveTab] = useState('general');
  const [historyFilter, setHistoryFilter] = useState('all');

  const [enabled, setEnabled] = useState('');
  const [effectiveAt, setEffectiveAt] = useState(() => formatLocalDateTimeInput());
  const [effectiveAtTouched, setEffectiveAtTouched] = useState(false);
  const [catalogEffectiveError, setCatalogEffectiveError] = useState('');
  const [reason, setReason] = useState('');
  const [catalogReasonError, setCatalogReasonError] = useState('');
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState(null);

  const [faultyDays, setFaultyDays] = useState('7');
  const [faultyDaysError, setFaultyDaysError] = useState('');
  const [savingFaultyDays, setSavingFaultyDays] = useState(false);
  const [toastMessage, setToastMessage] = useState('');

  const [pickupRequested, setPickupRequested] = useState(false);
  const [pickupRevision, setPickupRevision] = useState(0);
  const [pickupState, setPickupState] = useState({ status: 'idle', data: null });

  const apiRequest = useMemo(() => suppliedRequest ?? createApiClient({
    getCsrfToken: session.getCsrfToken, onUnauthorized: session.invalidate
  }), [suppliedRequest, session.getCsrfToken, session.invalidate]);

  const load = useCallback(options => apiRequest('/system-settings/service-catalog', options), [apiRequest]);
  const resource = useApiResource(load);
  const overview = resource.data;
  const current = overview?.catalogVisibility;
  const currentFaultyDays = overview?.faultyProductReportDays;

  useEffect(() => {
    if (currentFaultyDays?.days !== undefined) {
      setFaultyDays(String(currentFaultyDays.days));
    }
  }, [currentFaultyDays?.days, currentFaultyDays?.version]);

  useEffect(() => {
    if (!isAdmin || !pickupRequested) return undefined;
    const controller = new AbortController();
    setPickupState(prev => ({ status: 'loading', data: prev.data }));
    Promise.all([
      apiRequest('/system-settings/pickup', { signal: controller.signal }),
      apiRequest('/system-settings/pickup/history', { signal: controller.signal })
    ]).then(([currentRes, historyRes]) => {
      if (controller.signal.aborted) return;
      setPickupState({
        status: currentRes.pending || historyRes.pending ? 'pending' : 'success',
        data: {
          current: currentRes.data,
          versions: historyRes.data?.versions ?? []
        }
      });
    }).catch(error => {
      if (controller.signal.aborted) return;
      setPickupState(prev => ({
        status: error?.status === 403 ? 'forbidden' : 'error',
        data: prev.data
      }));
    });
    return () => controller.abort();
  }, [isAdmin, pickupRequested, pickupRevision, apiRequest]);

  const openTab = useCallback(tabId => {
    setActiveTab(tabId);
    if (isAdmin && (tabId === 'pickup' || tabId === 'history')) {
      setPickupRequested(true);
    }
  }, [isAdmin]);

  const retryPickup = useCallback(() => {
    setPickupRequested(true);
    setPickupRevision(value => value + 1);
  }, []);

  const reloadAll = useCallback(() => {
    resource.retry();
    if (isAdmin && pickupRequested) {
      setPickupRevision(value => value + 1);
    }
  }, [resource, isAdmin, pickupRequested]);

  const saveFaultyDays = async (event) => {
    event.preventDefault();
    if (!isAdmin || savingFaultyDays) return;
    const check = validateFaultyDaysInput(faultyDays);
    if (!check.valid) {
      setFaultyDaysError(check.error);
      return;
    }
    setSavingFaultyDays(true);
    setFaultyDaysError('');
    setFeedback(null);
    try {
      await apiRequest('/system-settings/faulty-product-report-days', {
        method: 'PUT',
        body: { expectedVersion: currentFaultyDays?.version ?? 0, days: check.days }
      });
      setToastMessage('Đã lưu thay đổi.');
      resource.retry();
    } catch (error) {
      setFaultyDaysError(mapSystemSettingsError(error));
    } finally {
      setSavingFaultyDays(false);
    }
  };

  const saveCatalog = async (event) => {
    event.preventDefault();
    if (!isAdmin || pending) return;
    setFeedback(null);
    setCatalogEffectiveError('');
    setCatalogReasonError('');

    let isoEffectiveAt;
    if (effectiveAtTouched) {
      const date = new Date(effectiveAt);
      if (!effectiveAt || !Number.isFinite(date.getTime())) {
        setCatalogEffectiveError('Chọn thời điểm hiệu lực hợp lệ.');
        return;
      }
      isoEffectiveAt = date.toISOString();
    } else {
      isoEffectiveAt = new Date().toISOString();
    }

    const trimmedReason = reason.trim();
    if (trimmedReason.length < 3 || trimmedReason.length > 500) {
      setCatalogReasonError('Lý do thay đổi cần từ 3 đến 500 ký tự.');
      return;
    }

    setPending(true);
    const body = {
      expectedVersion: overview?.latestVersion ?? 0,
      enabled: (enabled || String(current?.enabled ?? false)) === 'true',
      effectiveAt: isoEffectiveAt,
      reason: trimmedReason
    };
    try {
      const response = await apiRequest('/system-settings/service-catalog/visibility', {
        method: 'POST',
        body
      });
      if (response.pending) {
        setFeedback({ state: 'pending', text: 'Yêu cầu đang xử lý. Tải lại để xác nhận.' });
      } else {
        setFeedback({ state: 'success', text: 'Máy chủ đã ghi nhận cấu hình mới.' });
        setToastMessage('Đã lưu cấu hình hiển thị dịch vụ.');
        setEnabled('');
        setReason('');
        setEffectiveAt(formatLocalDateTimeInput());
        setEffectiveAtTouched(false);
        resource.retry();
      }
    } catch (error) {
      setFeedback({
        state: error.status === 403 ? 'forbidden' : 'error',
        text: mapSystemSettingsError(error)
      });
    } finally {
      setPending(false);
    }
  };

  const historyItems = useMemo(() => mergeSettingsHistory({
    catalogHistory: overview?.history ?? [],
    faultyDaysHistory: overview?.faultyProductReportDaysHistory ?? [],
    pickupVersions: pickupState.data?.versions ?? []
  }), [overview?.history, overview?.faultyProductReportDaysHistory, pickupState.data?.versions]);

  const filteredHistory = useMemo(() => (
    historyFilter === 'all'
      ? historyItems
      : historyItems.filter(item => item.category === historyFilter)
  ), [historyItems, historyFilter]);

  const tabs = useMemo(() => [
    { id: 'general', label: 'Cấu hình chung' },
    ...(isAdmin ? [{ id: 'pickup', label: 'Phí đón thú' }] : []),
    { id: 'history', label: 'Lịch sử thay đổi', count: historyItems.length }
  ], [isAdmin, historyItems.length]);

  const handleTabKeyDown = (event, index) => {
    let targetIndex = null;
    if (event.key === 'ArrowRight') targetIndex = (index + 1) % tabs.length;
    else if (event.key === 'ArrowLeft') targetIndex = (index - 1 + tabs.length) % tabs.length;
    else if (event.key === 'Home') targetIndex = 0;
    else if (event.key === 'End') targetIndex = tabs.length - 1;
    if (targetIndex === null) return;
    event.preventDefault();
    const nextTab = tabs[targetIndex];
    openTab(nextTab.id);
    tabRefs.current[targetIndex]?.focus();
  };

  if (session.status === 'loading' || session.status === 'pending') {
    return (
      <main className="admin-system-settings">
        <Notice state="loading" title="Đang kiểm tra phiên">Đang xác minh quyền truy cập.</Notice>
      </main>
    );
  }
  if (!canView) {
    return (
      <main className="admin-system-settings">
        <Notice state="forbidden" title="Không có quyền xem cấu hình">
          Chỉ nhân viên được phân quyền và quản trị viên mới xem được thông tin hệ thống.
        </Notice>
      </main>
    );
  }

  const latestCatalogVersion = overview?.history?.[0];
  const hasScheduledCatalog = Boolean(
    latestCatalogVersion && (overview?.latestVersion ?? 0) > (current?.version ?? 0)
  );

  return (
    <main className="admin-system-settings">
      <a className="admin-settings-skip" href="#settings-content">Bỏ qua đến nội dung</a>

      <header className="admin-settings-header">
        <BrandLogo className="admin-settings-logo" />
        <p className="admin-settings-eyebrow">HỆ THỐNG · CẤU HÌNH HỆ THỐNG</p>
        <h1>Cài đặt hệ thống</h1>
        <p className="admin-settings-subtitle">
          Quản lý cấu hình và chính sách vận hành của hệ thống.
        </p>
      </header>

      <Toast message={toastMessage} onClose={() => setToastMessage('')} />

      <div className="admin-settings-tabs" role="tablist" aria-label="Nhóm cấu hình hệ thống">
        {tabs.map((tab, index) => (
          <button
            key={tab.id}
            ref={el => { tabRefs.current[index] = el; }}
            type="button"
            role="tab"
            id={`tab-${tab.id}`}
            aria-selected={activeTab === tab.id}
            aria-controls={`panel-${tab.id}`}
            tabIndex={activeTab === tab.id ? 0 : -1}
            className={'admin-settings-tab' + (activeTab === tab.id ? ' is-active' : '')}
            onClick={() => openTab(tab.id)}
            onKeyDown={event => handleTabKeyDown(event, index)}
          >
            <span>{tab.label}</span>
            {typeof tab.count === 'number' && tab.count > 0 && (
              <span className="admin-settings-tab-count pwc-numeric">{tab.count}</span>
            )}
          </button>
        ))}
      </div>

      {feedback && (
        <Notice
          state={feedback.state}
          title={feedback.state === 'success' ? 'Đã lưu' : 'Chưa hoàn tất'}
          className="admin-settings-top-feedback"
        >
          {feedback.text}
        </Notice>
      )}

      <div id="settings-content" className="admin-settings-panels">
        {activeTab === 'general' && (
          <section
            id="panel-general"
            role="tabpanel"
            aria-labelledby="tab-general"
            className="admin-settings-grid"
          >
            <section className="admin-settings-card" aria-labelledby="catalog-setting-heading">
              <div className="admin-settings-card-heading">
                <div>
                  <h2 id="catalog-setting-heading">Hiển thị dịch vụ</h2>
                  <p className="admin-settings-card-subtitle">
                    Quản lý hiển thị danh mục và tiếp nhận lịch đặt mới.
                  </p>
                </div>
                <span className={'admin-settings-state ' + (current?.enabled ? 'is-enabled' : 'is-disabled')}>
                  {current?.enabled ? 'Đang bật' : 'Đang tắt'}
                </span>
              </div>

              {resource.status === 'loading' && (
                <Notice state="loading" title="Đang tải cài đặt" className="admin-settings-inline-notice">
                  Đang lấy dữ liệu mới nhất.
                </Notice>
              )}
              {resource.status === 'pending' && (
                <Notice state="pending" title="Cấu hình đang chờ" className="admin-settings-inline-notice">
                  Máy chủ chưa xác nhận dữ liệu cuối cùng.
                </Notice>
              )}
              {resource.status === 'forbidden' && (
                <Notice state="forbidden" title="Không có quyền xem" className="admin-settings-inline-notice">
                  Yêu cầu này không được phép.
                </Notice>
              )}
              {resource.status === 'error' && (
                <Notice
                  state="error"
                  title="Không tải được cấu hình"
                  className="admin-settings-inline-notice"
                  action={<Button variant="secondary" onClick={resource.retry}>Thử lại</Button>}
                >
                  Kiểm tra kết nối rồi thử lại.
                </Notice>
              )}

              {resource.status === 'success' && (
                <p className="admin-settings-effective">
                  Hiệu lực từ{' '}
                  {current?.effectiveAt
                    ? formatVietnamDateTime(current.effectiveAt)
                    : 'chưa được bật; mặc định an toàn là tắt'}.
                </p>
              )}

              {resource.status === 'success' && hasScheduledCatalog && (
                <Notice
                  state="info"
                  title={`Đã lên lịch phiên bản ${latestCatalogVersion.version}`}
                  className="admin-settings-inline-notice"
                >
                  Trạng thái dự kiến: {latestCatalogVersion.enabled ? 'Bật danh mục' : 'Tắt danh mục'} · hiệu lực{' '}
                  {formatVietnamDateTime(latestCatalogVersion.effectiveAt)}.
                </Notice>
              )}

              {isAdmin && resource.status === 'success' && (
                <form className="admin-settings-form" onSubmit={saveCatalog} noValidate>
                  <Select
                    label="Danh mục dịch vụ"
                    value={enabled || String(current?.enabled ?? false)}
                    onChange={event => setEnabled(event.target.value)}
                  >
                    <option value="true">Cho phép hiển thị và nhận booking mới</option>
                    <option value="false">Ẩn danh mục và chặn booking mới</option>
                  </Select>

                  <div className="admin-settings-datetime-group">
                    <Input
                      label="Thời điểm hiệu lực"
                      type="datetime-local"
                      required
                      value={effectiveAt}
                      error={catalogEffectiveError}
                      onChange={event => {
                        setEffectiveAt(event.target.value);
                        setEffectiveAtTouched(true);
                        if (catalogEffectiveError) setCatalogEffectiveError('');
                      }}
                    />
                    {effectiveAtTouched && (
                      <button
                        type="button"
                        className="admin-settings-reset-time"
                        onClick={() => {
                          setEffectiveAt(formatLocalDateTimeInput());
                          setEffectiveAtTouched(false);
                          setCatalogEffectiveError('');
                        }}
                      >
                        Dùng thời điểm hiện tại
                      </button>
                    )}
                  </div>

                  <div className="pwc-field">
                    <div className="admin-settings-label-row">
                      <label className="pwc-label" htmlFor={catalogReasonId}>
                        Lý do thay đổi <span aria-hidden="true"> *</span>
                      </label>
                      <span className="admin-settings-char-count pwc-numeric">{reason.trim().length}/500</span>
                    </div>
                    <textarea
                      id={catalogReasonId}
                      className="pwc-control admin-settings-textarea"
                      rows={3}
                      maxLength={500}
                      required
                      placeholder="Nhập lý do thay đổi…"
                      aria-invalid={catalogReasonError ? true : undefined}
                      aria-describedby={catalogReasonError ? `${catalogReasonId}-error` : undefined}
                      value={reason}
                      onChange={event => {
                        setReason(event.target.value);
                        if (catalogReasonError) setCatalogReasonError('');
                      }}
                    />
                    {catalogReasonError && (
                      <p className="pwc-field-error" id={`${catalogReasonId}-error`} role="alert">
                        {catalogReasonError}
                      </p>
                    )}
                  </div>

                  <div className="admin-settings-card-footer">
                    <Button type="submit" loading={pending} loadingLabel="Đang lưu…">
                      Lưu phiên bản cài đặt
                    </Button>
                  </div>
                </form>
              )}

              {!isAdmin && (
                <p className="admin-settings-help">
                  Nhân viên có thể xem cấu hình. Thay đổi chỉ dành cho quản trị viên.
                </p>
              )}
            </section>

            <div className="admin-settings-rail">
              <section className="admin-settings-card" aria-labelledby="faulty-days-heading">
                <div className="admin-settings-card-heading">
                  <div>
                    <h2 id="faulty-days-heading">Báo sản phẩm lỗi</h2>
                    <p className="admin-settings-effective">
                      Đang áp dụng: <strong className="pwc-numeric">{currentFaultyDays?.days ?? 7} ngày</strong>
                    </p>
                  </div>
                </div>
                <p className="admin-settings-help">
                  Thời hạn khách được báo sản phẩm lỗi hoặc giao sai tính từ ngày giao hàng hoặc nhận tại cửa hàng (mặc định 7 ngày).
                </p>

                {isAdmin && resource.status === 'success' && (
                  <form className="admin-settings-form" onSubmit={saveFaultyDays} noValidate>
                    <div className="pwc-field">
                      <label className="pwc-label" htmlFor={faultyDaysInputId}>
                        Thời hạn báo sản phẩm lỗi (ngày) <span aria-hidden="true"> *</span>
                      </label>
                      <div
                        className={'admin-settings-unit-input' + (faultyDaysError ? ' is-invalid' : '')}
                      >
                        <input
                          id={faultyDaysInputId}
                          type="number"
                          min={1}
                          max={365}
                          step={1}
                          required
                          aria-invalid={faultyDaysError ? true : undefined}
                          aria-describedby={faultyDaysError ? `${faultyDaysInputId}-error` : undefined}
                          value={faultyDays}
                          onChange={event => {
                            setFaultyDays(event.target.value);
                            if (faultyDaysError) setFaultyDaysError('');
                          }}
                        />
                        <span>ngày</span>
                      </div>
                      {faultyDaysError && (
                        <p className="pwc-field-error" id={`${faultyDaysInputId}-error`} role="alert">
                          {faultyDaysError}
                        </p>
                      )}
                    </div>

                    <div className="admin-settings-card-footer">
                      <Button type="submit" loading={savingFaultyDays} loadingLabel="Đang lưu…">
                        Lưu thời hạn báo lỗi
                      </Button>
                    </div>
                  </form>
                )}
              </section>

              <section className="admin-settings-card" aria-labelledby="currency-heading">
                <div className="admin-settings-card-heading">
                  <h2 id="currency-heading">Quy ước giá</h2>
                  <span className="admin-settings-readonly-badge">Chỉ đọc</span>
                </div>
                <dl className="admin-settings-facts-list">
                  <div>
                    <dt>Tiền tệ</dt>
                    <dd className="pwc-numeric">{overview?.currency?.code ?? 'VND'}</dd>
                  </div>
                  <div>
                    <dt>Đơn vị nhỏ nhất</dt>
                    <dd className="pwc-numeric">{overview?.currency?.unitVnd ?? 1} VND</dd>
                  </div>
                  <div>
                    <dt>Đầu vào</dt>
                    <dd>Số nguyên không âm</dd>
                  </div>
                  <div>
                    <dt>Làm tròn</dt>
                    <dd>Từ chối số lẻ; không tự làm tròn</dd>
                  </div>
                </dl>
                <p className="admin-settings-help">
                  Giá dịch vụ lưu theo số nguyên VND. Đơn vị tính được ghi riêng cho từng phiên bản giá.
                </p>
              </section>
            </div>
          </section>
        )}

        {activeTab === 'pickup' && isAdmin && (
          <section
            id="panel-pickup"
            role="tabpanel"
            aria-labelledby="tab-pickup"
            className="admin-settings-card admin-settings-card--wide"
          >
            {pickupState.status === 'loading' && (
              <Notice state="loading" title="Đang tải cài đặt đón thú">Đang lấy bảng phí đón hiện hành.</Notice>
            )}
            {pickupState.status === 'error' && (
              <Notice
                state="error"
                title="Không tải được cài đặt đón thú"
                action={<Button variant="secondary" onClick={retryPickup}>Thử lại</Button>}
              >
                Kiểm tra kết nối rồi thử lại.
              </Notice>
            )}
            {pickupState.status === 'forbidden' && (
              <Notice state="forbidden" title="Không có quyền truy cập">
                Chỉ quản trị viên mới được chỉnh sửa phí đón thú.
              </Notice>
            )}
            {(pickupState.status === 'success' || pickupState.status === 'pending') && pickupState.data && (
              <PickupSettingsForm
                key={pickupState.data.versions[0]?.version ?? 0}
                data={pickupState.data}
                apiRequest={apiRequest}
                onSaved={retryPickup}
                onSuccessToast={setToastMessage}
              />
            )}
          </section>
        )}

        {activeTab === 'history' && (
          <section
            id="panel-history"
            role="tabpanel"
            aria-labelledby="tab-history"
            className="admin-settings-card admin-settings-card--wide"
          >
            <div className="admin-settings-card-heading">
              <div>
                <p className="admin-settings-eyebrow">KIỂM TOÁN</p>
                <h2 id="settings-history-heading">Lịch sử thay đổi</h2>
                <p className="admin-settings-card-subtitle">
                  Theo dõi các phiên bản cấu hình đã lưu kèm thời điểm hiệu lực và người thao tác.
                </p>
              </div>
              <Button variant="secondary" onClick={reloadAll}>
                <RefreshCw size={15} aria-hidden="true" />
                Tải lại
              </Button>
            </div>

            <div className="admin-settings-filter-chips" role="group" aria-label="Lọc lịch sử theo nhóm cấu hình">
              {HISTORY_FILTERS.filter(item => !item.adminOnly || isAdmin).map(filter => (
                <button
                  key={filter.id}
                  type="button"
                  aria-pressed={historyFilter === filter.id}
                  className={'admin-settings-chip' + (historyFilter === filter.id ? ' is-active' : '')}
                  onClick={() => setHistoryFilter(filter.id)}
                >
                  {filter.label}
                </button>
              ))}
            </div>

            {isAdmin && pickupState.status === 'error' && (
              <Notice
                state="warning"
                title="Không tải được lịch sử phí đón thú"
                className="admin-settings-inline-notice"
                action={<Button variant="secondary" onClick={retryPickup}>Tải lại phí đón</Button>}
              >
                Các thay đổi hiển thị dịch vụ và thời hạn báo lỗi vẫn đang được hiển thị bên dưới.
              </Notice>
            )}

            {resource.status === 'loading' && (
              <Notice state="loading" title="Đang tải lịch sử thay đổi" className="admin-settings-inline-notice" />
            )}

            {resource.status === 'success' && filteredHistory.length === 0 ? (
              <Notice state="empty" title="Chưa có thay đổi" className="admin-settings-inline-notice">
                {historyFilter === 'all'
                  ? 'Danh mục vẫn đang tắt theo mặc định.'
                  : 'Chưa có phiên bản thay đổi nào cho nhóm cấu hình đã chọn.'}
              </Notice>
            ) : (
              <ol className="admin-settings-history-list">
                {filteredHistory.map(item => (
                  <li key={item.id}>
                    <div className="admin-settings-history-top">
                      <div className="admin-settings-history-badges">
                        <span className={'admin-settings-category-pill is-' + item.category}>
                          {item.categoryLabel}
                        </span>
                        <strong>{item.title}</strong>
                      </div>
                      <span className="admin-settings-version-pill pwc-numeric">
                        Phiên bản {item.version}
                      </span>
                    </div>
                    {item.summary && <p className="admin-settings-history-summary">{item.summary}</p>}
                    <p>{item.reason}</p>
                    <small>
                      Hiệu lực {formatVietnamDateTime(item.effectiveAt)} · Actor ID {item.changedBy}
                    </small>
                  </li>
                ))}
              </ol>
            )}
          </section>
        )}
      </div>
    </main>
  );
}
