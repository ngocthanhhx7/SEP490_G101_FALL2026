import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { usePayrollWorkspace } from '../../hooks/usePayrollWorkspace.js';
import { PayrollStatement, PayrollAdjustment, PayrollField, PayrollLoadState, PayrollPager, money, date, payrollStatus } from '../../components/payroll/PayrollDetails.jsx';

import { formatVietnamDate } from '../../utils/calendar-date.js';
import { SITTER_PAY_SLIPS_ID } from '../../constants/sitter-payroll.js';

const MSG66_ADVANCE_SENT = 'Đề nghị của bạn đã được gửi cho Admin.';
const TABS = [
  { id: SITTER_PAY_SLIPS_ID, label: 'Phiếu lương' },
  { id: 'sitter-pay-advance', label: 'Tạm ứng' },
  { id: 'sitter-pay-adjustments', label: 'Điều chỉnh' }
];
const emptyDraft = { amountVnd: '', settlementPeriod: '', reason: '', consentAccepted: false };

export function EmployeePayrollPage({ api }) {
  const [advancePages, setAdvancePages] = useState([null]), [statementPages, setStatementPages] = useState([null]);
  const [adjustmentPages, setAdjustmentPages] = useState([null]);
  const advanceCursor = advancePages.at(-1), statementCursor = statementPages.at(-1);
  const adjustmentCursor = adjustmentPages.at(-1);
  const load = useCallback(options => api.own({ ...options, advanceCursor, statementCursor, adjustmentCursor }), [api, advanceCursor, statementCursor, adjustmentCursor]);
  const state = usePayrollWorkspace(load);
  const { hash } = useLocation();
  const navigate = useNavigate();
  const activeTab = TABS.find(tab => '#' + tab.id === hash)?.id ?? SITTER_PAY_SLIPS_ID;
  const [draft, setDraft] = useState(emptyDraft);
  const statementHeading = useRef(null);
  const hasPayroll = Boolean(state.data);
  useEffect(() => {
    if (!hasPayroll || hash !== '#' + SITTER_PAY_SLIPS_ID) return;
    statementHeading.current?.focus({ preventScroll: true });
    statementHeading.current?.scrollIntoView?.({ block: 'start' });
  }, [hasPayroll, hash]);
  const contracts = state.data?.contracts || [];
  let contract;
  if (Object.hasOwn(state.data || {}, 'activeContractId')) {
    contract = contracts.find(c => c.id === state.data.activeContractId);
  } else {
    const asOf = new Date();
    const effective = contracts.find(c => new Date(c.effectiveAt) <= asOf);
    if (effective && (!effective.endsAt || new Date(effective.endsAt) > asOf)) contract = effective;
  }
  const contractEndDate = formatVietnamDate(contract?.endsOn ?? contract?.endsAt);
  const limit = contract ? Math.floor(contract.monthlyBaseVnd / 2) : 0;
  const valid = draft.consentAccepted && Number.isSafeInteger(Number(draft.amountVnd)) &&
    Number(draft.amountVnd) >= 1 && Number(draft.amountVnd) <= limit &&
    /^\d{4}-(0[1-9]|1[0-2])$/.test(draft.settlementPeriod) && draft.reason.trim() && draft.reason.length <= 1000;
  const changeDraft = event => {
    const { name, value, checked } = event.target;
    setDraft(previous => ({ ...previous, [name]: name === 'consentAccepted' ? checked : value,
      ...(['amountVnd', 'settlementPeriod'].includes(name) && previous[name] !== value ? { consentAccepted: false } : {}) }));
  };
  const selectTab = (id, focus = false) => {
    navigate({ hash: '#' + id }, { preventScrollReset: true });
    if (focus) document.getElementById(id + '-tab')?.focus();
  };
  const submit = async event => {
    event.preventDefault();
    if (!valid || !contract || state.busy) return;
    const body = { amountVnd: Number(draft.amountVnd), reason: draft.reason, settlementPeriod: draft.settlementPeriod, consentAccepted: true };
    if (await state.command('submit', body, key => api.submit(body, key), { successMessage: MSG66_ADVANCE_SENT })) {
      setDraft(emptyDraft);
      setAdvancePages([null]);
    }
  };
  const showToast = state.messageKind === 'success' && state.message === MSG66_ADVANCE_SENT;
  const loadState = showToast ? { ...state, message: null } : state;
  return <section className="payroll-workspace sitter-payroll"><h1 data-duplicate-title>Lương và tạm ứng</h1>
    {showToast && <div className="payroll-toast" role="status" aria-live="polite">
      <span>{state.message}</span>
      <button type="button" aria-label="Đóng thông báo" onClick={state.clearMessage}>×</button>
    </div>}
    <PayrollLoadState state={loadState} />
    {state.data && <>
      <section><h2>Hợp đồng hiện tại</h2>{contract ? <div className="payroll-summary">
        <div><strong>{contract.employmentType === 'FULL_TIME' ? 'Toàn thời gian' : 'Bán thời gian'}</strong>{contract.workScheduleMode==='SELF_REGISTERED'?'Tối thiểu ':''}{contract.weeklyMinutes / 60} giờ/tuần</div>
        <div><strong>{money(contract.monthlyBaseVnd)}</strong>Gross/tháng</div>
        <div><strong>{contract.payCycle === 'WEEKLY' ? 'Hàng tuần' : 'Hàng tháng'}</strong>Kỳ trả theo hợp đồng</div>
        {contractEndDate && <div><strong>{contractEndDate}</strong>Ngày kết thúc</div>}
      </div> : <p>Chưa có hợp đồng đang hiệu lực được Admin xác minh.</p>}</section>
      <div className="sitter-payroll-tabs" role="tablist" aria-label="Lương và tạm ứng">
        {TABS.map((tab, index) => <button key={tab.id} type="button" role="tab" id={tab.id + '-tab'}
          aria-selected={activeTab === tab.id} aria-controls={tab.id + '-panel'} tabIndex={activeTab === tab.id ? 0 : -1}
          onClick={() => selectTab(tab.id)} onKeyDown={event => {
            const next = { ArrowRight: (index + 1) % TABS.length, ArrowLeft: (index + TABS.length - 1) % TABS.length,
              Home: 0, End: TABS.length - 1 }[event.key];
            if (next !== undefined) { event.preventDefault(); selectTab(TABS[next].id, true); }
          }}>{tab.label}</button>)}
      </div>
      <section role="tabpanel" id="sitter-pay-advance-panel" aria-labelledby="sitter-pay-advance-tab" hidden={activeTab !== 'sitter-pay-advance'}>
        <h2 id="sitter-pay-advance" tabIndex={-1}>Đề nghị tạm ứng</h2>{contract && <><p className="sitter-advance-limit">Hạn mức: <strong>{money(limit)}</strong>/tháng.</p>
        <form className="payroll-form sitter-advance-form" onSubmit={submit}>
          <PayrollField label="Số tiền (VND)" name="amountVnd" type="number" min="1" max={limit} step="1" value={draft.amountVnd} onChange={changeDraft} disabled={state.busy} />
          <PayrollField label="Tháng đối trừ thỏa thuận" name="settlementPeriod" type="month" value={draft.settlementPeriod} onChange={changeDraft} disabled={state.busy} />
          <div className="payroll-field sitter-advance-wide"><span>Mã thỏa thuận đối trừ</span>
            <div className="sitter-advance-reference">Hệ thống tự sinh khi gửi thành công</div>
          </div>
          <div className="payroll-field sitter-advance-wide">
            <label htmlFor="sitter-advance-reason">Lý do đề nghị</label>
            <textarea id="sitter-advance-reason" aria-describedby="sitter-advance-reason-count" required name="reason" maxLength={1000} rows={3} value={draft.reason} onChange={changeDraft} disabled={state.busy} />
            <small id="sitter-advance-reason-count">{draft.reason.length}/1000 ký tự</small>
          </div>
          <label className="sitter-advance-consent sitter-advance-wide">
            <input type="checkbox" required name="consentAccepted" checked={draft.consentAccepted} onChange={changeDraft} disabled={state.busy} />
            <span>Tôi đồng ý với khoản tạm ứng và việc đối trừ số tiền tạm ứng đã nhận vào kỳ lương đã chọn.</span>
          </label>
          <button className="sitter-advance-wide" disabled={state.busy || !valid} type="submit">Gửi đề nghị</button>
        </form></>}
        <h2>Lịch sử tạm ứng</h2>
        {!state.data.advances.length && <p>Chưa có đề nghị tạm ứng.</p>}
        {state.data.advances.map(row => <article className="payroll-statement" key={row.id}>
          <header><h2>{money(row.amountVnd)}</h2><span>{payrollStatus(row.status)}</span></header>
          <p>{formatVietnamDate(row.requestedAt) ?? date(row.requestedAt)} · Đối trừ: {row.settlementPeriod}</p><p>{row.reason}</p>
          {row.settlementConsentReference && <p>Mã thỏa thuận đối trừ: {row.settlementConsentReference}</p>}
          {row.consentAccepted === true && row.consentAcceptedAt && <p>Đã xác nhận đồng ý: {formatVietnamDate(row.consentAcceptedAt)}</p>}
          {row.decisionReason && <p>Lý do quyết định: {row.decisionReason}</p>}
          {row.status === 'SUBMITTED' && <button disabled={state.busy} type="button" onClick={() => {
            const body = { action: 'WITHDRAW', expectedVersion: row.version };
            state.command(`withdraw:${row.id}`, body, key => api.advanceDecision(row.id, body, key));
          }}>Rút đề nghị</button>}
        </article>)}
        <PayrollPager label="tạm ứng" pages={advancePages} setPages={setAdvancePages} nextCursor={state.data.advanceNextCursor} busy={state.busy} />
      </section><section role="tabpanel" id={SITTER_PAY_SLIPS_ID + '-panel'} aria-labelledby={SITTER_PAY_SLIPS_ID + '-tab'} hidden={activeTab !== SITTER_PAY_SLIPS_ID}><h2 id={SITTER_PAY_SLIPS_ID} ref={statementHeading} tabIndex={-1}>Phiếu lương</h2>{!state.data.statements.length && <p>Chưa có phiếu lương.</p>}
        {state.data.statements.map(row => <PayrollStatement key={row.id} statement={row} />)}
        <PayrollPager label="phiếu lương" pages={statementPages} setPages={setStatementPages} nextCursor={state.data.statementNextCursor} busy={state.busy} />
      </section>
      <section role="tabpanel" id="sitter-pay-adjustments-panel" aria-labelledby="sitter-pay-adjustments-tab" hidden={activeTab !== 'sitter-pay-adjustments'}><h2 id="sitter-pay-adjustments" tabIndex={-1}>Điều chỉnh lương</h2>{!(state.data.adjustments || []).length && <p>Chưa có điều chỉnh.</p>}
        {(state.data.adjustments || []).map(row => <PayrollAdjustment key={row.id} row={row} />)}
        <PayrollPager label="điều chỉnh" pages={adjustmentPages} setPages={setAdjustmentPages} nextCursor={state.data.adjustmentNextCursor} busy={state.busy} />
      </section>
    </>}
  </section>;
}
