import { parseVietnamLocal, vietnamDateTime } from '../../utils/calendar-date.js';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { useApiResource } from '../../hooks/useApiResource.js';
import { useSession } from '../../contexts/SessionContext.jsx';
import { createApiClient } from '../../services/api-client.js';
import { createSitterRankingPolicyApi } from '../../services/sitter-ranking-policy-api.js';
import { Button } from '../../components/ui/index.js';
import {
  DataQualityTab,
  OverviewAndAnalyticsTab,
  PolicyHistoryTab,
  SimulationTab,
  WeightsAndFormulaTab
} from './sitter-ranking/RankingTabs.jsx';
import { M2_ALGORITHM } from '../../utils/ranking-factors.js';
import '../../styles/ai-models.css';

const TABS = [
  ['overview', 'Tổng quan'],
  ['analytics', 'Phân tích vận hành'],
  ['weights', 'Cấu hình trọng số'],
  ['simulate', 'Mô phỏng xếp hạng'],
  ['quality', 'Chất lượng dữ liệu'],
  ['history', 'Lịch sử chính sách']
];

const DEFAULT_WEIGHTS = { fit: 30, travel: 25, quality: 20, reliability: 15, workload: 10 };

export function SitterRankingPolicyPage({ api: suppliedApi, fullWorkspace }) {
  const { getCsrfToken } = useSession();
  const api = useMemo(
    () => suppliedApi ?? createSitterRankingPolicyApi(createApiClient({ getCsrfToken })),
    [suppliedApi, getCsrfToken]
  );
  const autoLoadDashboard = fullWorkspace ?? !suppliedApi;

  const [activeTab, setActiveTab] = useState('overview');
  const [days, setDays] = useState('30');

  const loadStatus = useCallback(({ signal }) => api.status({ signal }), [api]);
  const resource = useApiResource(loadStatus, { keepPreviousData: true });

  const [analyticsState, setAnalyticsState] = useState({ status: 'idle', data: null });
  const [policiesState, setPoliciesState] = useState({ status: 'idle', data: null });
  const [simState, setSimState] = useState({ status: 'idle', data: null });

  const [draftWeights, setDraftWeights] = useState(DEFAULT_WEIGHTS);
  const [reason, setReason] = useState('');
  const [effectiveAt, setEffectiveAt] = useState(vietnamDateTime);
  const [extraTravel, setExtraTravel] = useState(15);
  const [busyMinutes, setBusyMinutes] = useState(120);
  const [mutationBusy, setMutationBusy] = useState(false);
  const [mutationMessage, setMutationMessage] = useState('');
  const [mutationError, setMutationError] = useState('');

  useEffect(() => {
    if (resource.data?.policyWeights) {
      setDraftWeights(resource.data.policyWeights);
    }
  }, [resource.data]);

  const fetchAnalytics = useCallback((signal) => {
    if (typeof api.analytics !== 'function') return;
    setAnalyticsState((prev) => ({ ...prev, status: prev.data ? 'success' : 'loading' }));
    api.analytics({ days, signal })
      .then((res) => { if (!signal?.aborted) setAnalyticsState({ status: 'success', data: res.data }); })
      .catch(() => { if (!signal?.aborted) setAnalyticsState({ status: 'error', data: null }); });
  }, [api, days]);

  const fetchPolicies = useCallback((signal) => {
    if (typeof api.listPolicies !== 'function') return;
    setPoliciesState((prev) => ({ ...prev, status: prev.data ? 'success' : 'loading' }));
    api.listPolicies({ signal })
      .then((res) => { if (!signal?.aborted) setPoliciesState({ status: 'success', data: res.data }); })
      .catch(() => { if (!signal?.aborted) setPoliciesState({ status: 'error', data: null }); });
  }, [api]);

  useEffect(() => {
    if (!autoLoadDashboard && !['overview', 'analytics', 'quality'].includes(activeTab)) return undefined;
    if (!autoLoadDashboard && activeTab === 'overview') return undefined;
    const controller = new AbortController();
    fetchAnalytics(controller.signal);
    return () => controller.abort();
  }, [autoLoadDashboard, activeTab, fetchAnalytics]);

  useEffect(() => {
    if (!autoLoadDashboard && activeTab !== 'history') return undefined;
    const controller = new AbortController();
    fetchPolicies(controller.signal);
    return () => controller.abort();
  }, [autoLoadDashboard, activeTab, fetchPolicies]);

  async function handleRunSimulation() {
    if (typeof api.simulate !== 'function') return;
    setSimState({ status: 'loading', data: simState.data });
    setActiveTab('simulate');
    try {
      const res = await api.simulate({
        weights: draftWeights,
        extraTravelMinutes: extraTravel,
        busyMinutes
      });
      setSimState({ status: 'success', data: res.data });
    } catch {
      setSimState({ status: 'error', data: null });
    }
  }

  async function handleCreatePolicy(status) {
    if (typeof api.createPolicy !== 'function') return;
    setMutationBusy(true);
    setMutationMessage('');
    setMutationError('');
    try {
      let nextVersion = policiesState.data?.nextVersion;
      if (!nextVersion && typeof api.listPolicies === 'function') {
        const listRes = await api.listPolicies();
        nextVersion = listRes.data?.nextVersion;
      }
      nextVersion = nextVersion || (resource.data?.policyVersion ?? 0) + 1;
      const isoEffective = effectiveAt ? parseVietnamLocal(effectiveAt).toISOString() : new Date().toISOString();
      await api.createPolicy({
        version: nextVersion,
        status,
        effectiveAt: isoEffective,
        reason: reason.trim(),
        weights: draftWeights
      });
      setMutationMessage(status === 'DRAFT'
        ? `Đã lưu bản nháp chính sách v${nextVersion}.`
        : `Đã phê duyệt và áp dụng chính sách v${nextVersion}.`);
      setReason('');
      resource.retry();
      fetchPolicies();
    } catch (err) {
      setMutationError(err?.message || 'Chưa lưu được chính sách mới.');
    } finally {
      setMutationBusy(false);
    }
  }

  async function handleApproveDraft(version) {
    setMutationBusy(true);
    setMutationMessage('');
    setMutationError('');
    try {
      await api.approvePolicy(version, {});
      setMutationMessage(`Đã phê duyệt chính sách v${version}.`);
      resource.retry();
      fetchPolicies();
    } catch (err) {
      setMutationError(err?.message || 'Không thể phê duyệt bản nháp.');
    } finally {
      setMutationBusy(false);
    }
  }

  async function handleRollback(version, rollbackReason) {
    setMutationBusy(true);
    setMutationMessage('');
    setMutationError('');
    try {
      const res = await api.rollbackPolicy(version, { reason: rollbackReason });
      setMutationMessage(`Đã khôi phục trọng số từ v${version} thành phiên bản mới v${res.data?.version}.`);
      resource.retry();
      fetchPolicies();
    } catch (err) {
      setMutationError(err?.message || 'Không thể khôi phục phiên bản.');
    } finally {
      setMutationBusy(false);
    }
  }

  const m2 = resource.data?.algorithm === M2_ALGORITHM;
  const readOnly = m2 || !resource.data;
  const tabs = readOnly ? TABS.filter(([id]) => !['weights', 'simulate'].includes(id)) : TABS;
  const selected = tabs.some(([id]) => id === activeTab) ? activeTab : 'overview';

  return (
    <section className="workspace-page ai-models">
      <header className="workspace-page-heading">
        <div>
          <h1>Phân tích &amp; xếp hạng Pet Sitter</h1>
          <p className="ai-models__muted">
            {m2 ? 'M2 dùng 7 trọng số cố định. Theo dõi kết quả điều phối và chất lượng dữ liệu tại đây.' : 'Theo dõi công thức gợi ý và hiệu quả điều phối thực tế.'}
          </p>
        </div>
        <Button variant="secondary" disabled={resource.status === 'loading' || resource.refreshing} onClick={resource.retry}>
          <RefreshCw size={16} aria-hidden="true" />
          Tải lại
        </Button>
      </header>

      <div role="tablist" aria-label="Phân hệ xếp hạng Pet Sitter" className="pwc-nav-tabs ai-models__tabs">
        {tabs.map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={selected === id}
            className={`pwc-nav-tab ai-models__tab${selected === id ? ' is-active' : ''}`}
            onClick={() => setActiveTab(id)}
          >
            {label}
          </button>
        ))}
      </div>

      {resource.status === 'loading' && <p role="status">Đang đọc bộ trọng số…</p>}
      {['error', 'forbidden'].includes(resource.status) && <p role="alert">Chưa đọc được bộ trọng số hiện hành.</p>}

      {selected === 'overview' && (
        <OverviewAndAnalyticsTab
          mode="overview"
          statusData={resource.data}
          analyticsState={analyticsState}
          onRetryAnalytics={() => fetchAnalytics()}
          days={days}
          onDaysChange={setDays}
        />
      )}

      {selected === 'analytics' && (
        <OverviewAndAnalyticsTab
          mode="analytics"
          statusData={null}
          analyticsState={analyticsState}
          onRetryAnalytics={() => fetchAnalytics()}
          days={days}
          onDaysChange={setDays}
        />
      )}

      {selected === 'weights' && (
        <WeightsAndFormulaTab
          draftWeights={draftWeights}
          onWeightChange={(key, val) => setDraftWeights((prev) => ({ ...prev, [key]: Number.isFinite(val) ? Math.max(0, Math.min(100, val)) : 0 }))}
          onResetWeights={() => setDraftWeights(resource.data?.policyWeights ?? DEFAULT_WEIGHTS)}
          reason={reason}
          onReasonChange={setReason}
          effectiveAt={effectiveAt}
          onEffectiveAtChange={setEffectiveAt}
          onSimulate={handleRunSimulation}
          onSaveDraft={() => handleCreatePolicy('DRAFT')}
          onSaveApproved={() => handleCreatePolicy('APPROVED')}
          busy={mutationBusy}
          message={mutationMessage}
          error={mutationError}
        />
      )}

      {selected === 'simulate' && (
        <SimulationTab
          simState={simState}
          onRunSimulation={handleRunSimulation}
          extraTravel={extraTravel}
          onExtraTravelChange={setExtraTravel}
          busyMinutes={busyMinutes}
          onBusyMinutesChange={setBusyMinutes}
          draftWeights={draftWeights}
        />
      )}

      {selected === 'quality' && (
        <DataQualityTab analyticsState={analyticsState} onRetryAnalytics={() => fetchAnalytics()} />
      )}

      {selected === 'history' && (
        <PolicyHistoryTab
          readOnly={readOnly}
          policiesState={policiesState}
          onRetryPolicies={() => fetchPolicies()}
          onApproveDraft={handleApproveDraft}
          onRollbackVersion={handleRollback}
          busy={mutationBusy}
        />
      )}
    </section>
  );
}
