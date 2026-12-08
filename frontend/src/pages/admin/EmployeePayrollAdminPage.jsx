import {
  OperationsMetrics,
  OperationsTable,
  OperationsBadge,
} from '../../components/common/OperationsWorkspace.jsx';
import { Dialog, Notice } from '../../components/ui/index.js';
import { AutomaticPayrollForm } from '../../components/payroll/AutomaticPayrollForm.jsx';
import { useCallback, useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { usePayrollWorkspace } from '../../hooks/usePayrollWorkspace.js';
import { useApiResource } from '../../hooks/useApiResource.js';
import { AdminPayStatement, adminPayrollPeriodLabel } from '../../components/payroll/AdminPayStatement.jsx';
import {
  PayrollAdjustment,
  PayrollField,
  PayrollLoadState,
  PayrollPager,
  money,
  payrollStatus,
} from '../../components/payroll/PayrollDetails.jsx';
import {
  PayrollAdjustmentForm,
  PayrollAdjustmentDecision,
} from '../../components/payroll/PayrollAdjustmentForms.jsx';
import { EmploymentContractEditor } from '../../components/payroll/EmploymentContractEditor.jsx';
import { PayrollContractDirectory } from './PayrollContractDirectory.jsx';
import './employee-payroll-admin.css';

const emptyFilters = { employeeId: '', month: '', status: '' };
const PAYROLL_SECTIONS = ['all', 'statements', 'advances', 'adjustments', 'contracts'];
// A replacement contract may update the particulars that change over time; name, birth date, nationality and the
// identity number stay locked to the signed record (the identity is checked against the approved application).
// The monthly gross stays read-only: it comes from the approved pay policy for the contract type (GBR-31).
const RENEWAL_EDITABLE_FIELDS = ['employerPhone', 'employerEmail', 'employeePhone', 'employeeEmail', 'residence', 'jobTitle', 'duties',
  'workplace', 'plannedSigningOn', 'paySchedule'];
const queryFilters = filters => Object.fromEntries(Object.entries(filters).filter(([,value]) => value));
const displayAmount = value => Number.isSafeInteger(value) && value >= 0 ? money(value) : 'Chưa có dữ liệu';
const statusOptions = {
  statements: ['PREPARED','APPROVED','PAID','VOIDED'],
  advances: ['SUBMITTED','APPROVED','REJECTED','WITHDRAWN','PAID'],
  adjustments: ['SUBMITTED','APPROVED','REJECTED','PAID','RECONCILED']
};
function PayrollFilters({ kind, value, onChange, employees, busy }) {
  const [search, setSearch] = useState('');
  const visible = employees.filter(row => row.id === value.employeeId ||
    (row.displayName+' '+(row.employeeCode??'')).toLocaleLowerCase('vi').includes(search.trim().toLocaleLowerCase('vi')));
  return <div className="payroll-form payroll-list-filters">
    <label className="payroll-field"><span>Tìm nhân viên</span><input value={search} onChange={e=>setSearch(e.target.value)} maxLength={100} placeholder="Tên hoặc mã nhân viên" /></label>
    <label className="payroll-field"><span>Nhân viên cần lọc</span><select value={value.employeeId} disabled={busy} onChange={e=>onChange({...value,employeeId:e.target.value})}>
      <option value="">Tất cả nhân viên</option>{visible.map(row=><option key={row.id} value={row.id}>{row.displayName} · {row.employeeCode??'Chưa có mã'}</option>)}
    </select></label>
    <label className="payroll-field"><span>{kind==='statements'?'Tháng lương':kind==='advances'?'Tháng đề nghị':'Tháng lập điều chỉnh'}</span><input type="month" value={value.month} disabled={busy} onChange={e=>onChange({...value,month:e.target.value})}/></label>
    <label className="payroll-field"><span>Trạng thái cần lọc</span><select value={value.status} disabled={busy} onChange={e=>onChange({...value,status:e.target.value})}><option value="">Tất cả trạng thái</option>{statusOptions[kind].map(status=><option key={status} value={status}>{payrollStatus(status)}</option>)}</select></label>
    <button type="button" disabled={busy} onClick={()=>{setSearch('');onChange(emptyFilters);}}>Xóa bộ lọc</button>
  </div>;
}
const numberValue = (data, key) => Number(data.get(key));
const numericFields = [
  ['scheduledMonthMinutes', 'Tổng phút công chuẩn tháng', 1],
  ['paidPeriodMinutes', 'Phút công được trả kỳ này', 0],
  ['kpiTargetMinutes', 'Mục tiêu phút chăm sóc tháng đã duyệt', 0],
  ['overtimeVnd', 'Làm thêm / ban đêm (VND)', 0],
  ['employeeInsuranceVnd', 'Bảo hiểm NLĐ đã xác minh (VND)', 0],
  ['incomeTaxVnd', 'Thuế TNCN đã xác minh (VND)', 0],
  ['otherLawfulDeductionsVnd', 'Khấu trừ hợp lệ khác (VND)', 0],
];
function DecisionForm({ row, kind, state, api }) {
  const [confirmed, setConfirmed] = useState(false);
  const decide = async (event) => {
    event.preventDefault();
    const form = event.currentTarget,
      data = new window.FormData(form);
    const body = { expectedVersion: row.version, action: data.get('action') };
    if (!form.checkValidity() || body.action !== 'VOID_UNPAID' && !confirmed) return;
    if (data.has('reason')) body.reason = data.get('reason');
    if (body.action === 'VOID_UNPAID') body.confirmNoPayment = data.get('confirmNoPayment') === 'on';
    if (body.action === 'RECORD_PAYMENT') body.transferReference = data.get('transferReference');
    await state.command(`${kind}:${row.id}`, body, (key) =>
      api[kind === 'advance' ? 'advanceDecision' : 'statementDecision'](row.id, body, key),
    );
  };
  const [action, setAction] = useState('APPROVE');
  if (!['SUBMITTED', 'PREPARED', 'APPROVED'].includes(row.status)) return null;
  return (
    <form className="payroll-form" onSubmit={decide} onChange={event=>{if(event.target.name!=='decisionConfirmed')setConfirmed(false);}}>
      {row.status === 'APPROVED' ? (
        <>
          {kind === 'statement' ? <label className="payroll-field"><span>Quyết định</span>
            <select name="action" value={action === 'VOID_UNPAID' ? action : 'RECORD_PAYMENT'} onChange={event => setAction(event.target.value)}>
              <option value="RECORD_PAYMENT">Ghi nhận đã chi trả</option>
              <option value="VOID_UNPAID">Hủy bảng đã duyệt nhưng chưa chi</option>
            </select></label> : <input type="hidden" name="action" value="RECORD_PAYMENT" />}
          {kind === 'statement' && action === 'VOID_UNPAID' ? <>
            <PayrollField label="Lý do hủy bảng chưa chi" name="reason" maxLength={1000} />
            <label><input type="checkbox" name="confirmNoPayment" required /> Tôi đã đối chiếu và xác nhận chưa thực hiện chi trả bảng này.</label>
          </> : <><PayrollField
            label="Mã giao dịch ngân hàng đã thực hiện"
            name="transferReference"
            maxLength={160}
          /><label className="payroll-check"><input type="checkbox" name="decisionConfirmed" required checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>Tôi xác nhận đã chuyển tiền ngoài PWC và đã kiểm tra mã giao dịch.</label></>}
          <button disabled={state.busy} type="submit">
            {kind === 'statement' && action === 'VOID_UNPAID' ? 'Hủy bảng chưa chi' : 'Ghi nhận đã chi trả'}
          </button>
        </>
      ) : (
        <>
          <label className="payroll-field">
            <span>Quyết định</span>
            <select name="action" value={action} onChange={(event) => setAction(event.target.value)}>
              <option value="APPROVE">Duyệt</option>
              <option value="REJECT">{kind === 'advance' ? 'Từ chối' : 'Hủy phiếu chờ duyệt'}</option>
            </select>
          </label>
          {(action === 'REJECT' || kind === 'advance') && (
            <PayrollField label={action === 'APPROVE' ? 'Lý do duyệt' : 'Lý do từ chối'}
              name="reason" maxLength={1000} pattern=".*\S.*" />
          )}
          <label className="payroll-check"><input type="checkbox" name="decisionConfirmed" required checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>Tôi đã kiểm tra thông tin và xác nhận quyết định này.</label>
          <button disabled={state.busy} type="submit">
            Lưu quyết định
          </button>
        </>
      )}
    </form>
  );
}

export function EmployeePayrollAdminPage({ api }) {
  const [advancePages, setAdvancePages] = useState([null]),
    [statementPages, setStatementPages] = useState([null]);
  const [adjustmentPages, setAdjustmentPages] = useState([null]);
  const [history, setHistory] = useState(false);
  // Deep link from the sitter profile: /admin/payroll?section=contracts&employeeId=<id> opens that sitter's contract drawer.
  const [deepLink] = useState(() => {
    const params = new globalThis.URLSearchParams(globalThis.location?.search ?? '');
    const employeeId = params.get('employeeId');
    return params.get('section') === 'contracts' && /^[a-f0-9]{24}$/i.test(employeeId ?? '') ? { employeeId } : null;
  });
  // The chosen section is kept in ?section= so a reload stays on it.
  const [activeSection, setActiveSection] = useState(() => {
    const section = new globalThis.URLSearchParams(globalThis.location?.search ?? '').get('section');
    return deepLink ? 'contracts' : PAYROLL_SECTIONS.includes(section) ? section : 'all';
  });
  const [filters, setFilters] = useState({ statements: emptyFilters, advances: emptyFilters, adjustments: emptyFilters });
  const showSection = kind => activeSection === 'all' || activeSection === kind;
  const changeFilters = (kind, value) => {
    setFilters(current=>({...current,[kind]:value}));
    ({statements:setStatementPages,advances:setAdvancePages,adjustments:setAdjustmentPages})[kind]([null]);
    if(kind==='advances'&&['REJECTED','WITHDRAWN','PAID'].includes(value.status))setHistory(true);
  };
  const loadEmployees = useCallback(async ({signal})=>({data:api.employees?await api.employees({signal}):{items:[]}}),[api]);
  const employeeList = useApiResource(loadEmployees);
  const employees = employeeList.data?.items ?? [];
  const advanceCursor = advancePages.at(-1),
    statementCursor = statementPages.at(-1);
  const adjustmentCursor = adjustmentPages.at(-1);
  const load = useCallback(
    async ({ signal }) => {
      const [advances, statements, adjustments, overview] = await Promise.all([
        api.advances({ signal, cursor: advanceCursor, view: history ? 'HISTORY' : 'PENDING', ...queryFilters(filters.advances) }),
        api.statements({ signal, cursor: statementCursor, ...queryFilters(filters.statements) }),
        api.adjustments({ signal, cursor: adjustmentCursor, ...queryFilters(filters.adjustments) }),
        api.overview ? api.overview({ signal }) : Promise.resolve(null),
      ]);
      return {
        summary: overview?.summary,
        payPolicy: overview?.payPolicy,
        hasSimulatedDemo: Boolean(overview?.hasSimulatedDemo || statements?.hasSimulatedDemo || advances?.hasSimulatedDemo),
        hasSimulatedStatements: Boolean(overview?.hasSimulatedDemo || statements?.hasSimulatedDemo),
        hasSimulatedAdvances: Boolean(advances?.hasSimulatedDemo),
        advances: advances.items,
        statements: statements.items,
        adjustments: adjustments.items,
        advanceNextCursor: advances.nextCursor,
        statementNextCursor: statements.nextCursor,
        adjustmentNextCursor: adjustments.nextCursor,
      };
    },
    [api, advanceCursor, statementCursor, adjustmentCursor, history, filters],
  );
  const state = usePayrollWorkspace(load);
  const [selected, setSelected] = useState(null);
  const [uncertain, setUncertain] = useState(null);
  const modalState = {
    ...state,
    command: (operation, body, execute) =>
      state.command(operation, body, async (key) => {
        try {
          const result = await execute(key);
          setUncertain(null);
          return result;
        } catch (error) {
          setUncertain(
            !error.status || error.status >= 500 || error.code === 'INVALID_RESPONSE'
              ? { operation, body, execute }
              : null,
          );
          throw error;
        }
      }),
  };
  const [installments, setInstallments] = useState([]);
  const [advancedEmployee,setAdvancedEmployee] = useState('');
  const [advancedStart,setAdvancedStart] = useState('');
  const [advancedLocked,setAdvancedLocked] = useState(null);
  const loadBalances = useCallback(async ({signal})=>({data:advancedEmployee&&advancedStart&&api.advanceBalances
    ? {...await api.advanceBalances({signal,employeeId:advancedEmployee,month:advancedStart.slice(0,7)}),employeeId:advancedEmployee,month:advancedStart.slice(0,7)} : null}),[api,advancedEmployee,advancedStart]);
  const balances = useApiResource(loadBalances);
  const balancesReady = balances.status==='success'&&balances.data?.employeeId===advancedEmployee&&balances.data?.month===advancedStart.slice(0,7)&&Array.isArray(balances.data?.items);
  const dueAdvances = balancesReady ? balances.data.items.filter(row=>row.remainingVnd>0) : [];
  const [contractListRevision, setContractListRevision] = useState(0);
  const [contractDrawer, setContractDrawer] = useState(() => (deepLink ? { employeeId: deepLink.employeeId, name: null } : null));
  const [contractDrawerOpen, setContractDrawerOpen] = useState(Boolean(deepLink));
  const [contractRecorded, setContractRecorded] = useState(null);
  const renewalApi = api.renewal;

  const openContractDrawer = (row) => {
    // Unsaved typing is per sitter; a server-side draft survives and is reopened from the list.
    setContractDrawer(current => (current?.employeeId === row.employeeId ? current : { employeeId: row.employeeId, name: row.employeeName }));
    setContractRecorded(null);
    setContractDrawerOpen(true);
  };
  const closeContractDrawer = () => setContractDrawerOpen(false);
  useEffect(() => {
    const { location, history: browserHistory } = globalThis;
    if (!location || !browserHistory?.replaceState) return;
    const params = new globalThis.URLSearchParams(location.search);
    if (activeSection === 'all') params.delete('section'); else params.set('section', activeSection);
    // The sitter deep link opens the drawer once; a reload after closing it should not reopen it.
    if (!contractDrawerOpen) params.delete('employeeId');
    const search = params.toString();
    const next = location.pathname + (search ? '?' + search : '') + location.hash;
    if (next !== location.pathname + location.search + location.hash) browserHistory.replaceState(browserHistory.state, '', next);
  }, [activeSection, contractDrawerOpen]);
  const contractRecordedFor = (saved) => {
    setContractRecorded({ name: contractDrawer?.name, reference: saved.reference });
    setContractDrawerOpen(false);
    setContractDrawer(null);
    setContractListRevision((value) => value + 1);
  };
  const contractDrawerTitle = contractDrawer?.name ? `Hợp đồng mới — ${contractDrawer.name}` : 'Hợp đồng mới cho nhân sự';

  const prepare = async (event) => {
    event.preventDefault();
    const form = event.currentTarget,
      data = new window.FormData(form);
    const body = {
      employeeId: data.get('employeeId'),
      ...Object.fromEntries(
        ['periodStart', 'periodEnd', 'dueAt'].map((key) => [key, `${data.get(key)}T00:00:00+07:00`]),
      ),
      ...Object.fromEntries(numericFields.map(([key]) => [key, numberValue(data, key)])),
      seriousViolationConfirmed: data.get('seriousViolationConfirmed') === 'on',
      includeMonthlyBonus: data.get('includeMonthlyBonus') === 'on',
      assessmentReference: data.get('assessmentReference'),
      deductionConsentReference: data.get('deductionConsentReference'),
      advanceRepayments: installments.map((item) => ({
        advanceId: data.get(`advance:${item.id}`),
        amountVnd: numberValue(data, `amount:${item.id}`),
        agreementReference: data.get(`agreement:${item.id}`),
      })),
    };
    if (!advancedLocked && (!balancesReady||!form.checkValidity()||
      installments.some(item=>!dueAdvances.some(row=>row.id===item.advanceId)))) return;
    const payload = advancedLocked ?? body;
    if (await state.command('prepare', payload, async key=>{
      try{return await api.prepare(payload,key);}
      catch(error){setAdvancedLocked(!error.status||error.status>=500||error.code==='INVALID_RESPONSE'?payload:null);throw error;}
    })) {
      setAdvancedLocked(null);
      form.reset();
      setInstallments([]);
      setAdvancedEmployee('');setAdvancedStart('');
      setStatementPages([null]);setFilters(current=>({...current,statements:emptyFilters}));
    }
  };
  const selectedRow = selected && state.data?.[selected.kind].find((r) => r.id === selected.id),
    summary = state.data?.summary;
  const badge = (row) => (
    <OperationsBadge
      tone={
        row.status === 'PAID'
          ? 'success'
          : ['PREPARED', 'SUBMITTED'].includes(row.status)
            ? 'warning'
            : row.status === 'APPROVED'
              ? 'info'
              : 'neutral'
      }
    >
      {payrollStatus(row.status)}
    </OperationsBadge>
  );
  return (
    <section className="ops-workspace payroll-workspace payroll-admin-page">
      <header>
        <div>
          <h1>Quản lý lương</h1>
          <p className="ops-muted">
            Đối chiếu phiếu lương, tạm ứng và các khoản điều chỉnh trước khi chi trả.
          </p>
        </div>
        <button disabled={state.busy || !!uncertain || !!advancedLocked} onClick={()=>{state.refresh();employeeList.retry();balances.retry();}}>
          Tải lại
        </button>
      </header>
      <PayrollLoadState state={state} />
      <div hidden={activeSection === 'contracts'}>
        <OperationsMetrics
          items={[
            { label: 'Tổng phiếu đã lập', value: summary?.total },
            { label: 'Phiếu chờ duyệt', value: summary?.prepared },
            { label: 'Đã duyệt, chờ chi', value: summary ? money(summary.awaitingPaymentVnd) : null },
            { label: 'Tạm ứng chờ duyệt', value: summary?.pendingAdvances },
          ]}
          caption="Báo cáo toàn bộ phiếu hiện có. Chờ chi chỉ gồm phiếu đã duyệt, chưa ghi nhận trả; không phải số dư ngân hàng."
        />
      </div>
      <nav className="payroll-admin-tabs" aria-label="Nghiệp vụ lương">
        {[[ 'all','Toàn bộ mục'],['statements','Phiếu lương'],['advances','Tạm ứng'],['adjustments','Điều chỉnh'],['contracts','Hợp đồng']].map(([id,label])=><button key={id} type="button" aria-pressed={activeSection===id} onClick={()=>setActiveSection(id)} disabled={state.busy||!!uncertain||!!advancedLocked}>{label}</button>)}
      </nav>
      {employeeList.status==='error'&&<p role="alert">Chưa tải được danh sách nhân viên. <button type="button" onClick={employeeList.retry}>Tải lại danh sách</button></p>}
      <details className="ops-builder" hidden={!showSection('statements')}>
        <summary>Lập phiếu lương từ hợp đồng và dữ liệu công</summary>
        <AutomaticPayrollForm onSaved={()=>{setStatementPages([null]);setFilters(current=>({...current,statements:emptyFilters}));state.refresh();}} />
      </details>
      <section className="ops-section payroll-contract-workspace" hidden={!showSection('contracts')}>
        <Notice state="info" title="Hợp đồng đầu tiên và hợp đồng thay thế" className="payroll-contract-guide">
          Hợp đồng đầu tiên được soạn, in và xác minh trong hồ sơ ứng viên trước khi hoàn tất duyệt. Để thay đổi điều khoản, bấm “Thay đổi HĐ” trên dòng của nhân sự: hệ thống cấp số hợp đồng mới, bạn chốt bản in, cho hai bên ký rồi xác nhận.
        </Notice>
        {contractRecorded && (
          <Notice state="success" title="Đã ghi nhận hợp đồng mới">
            Hợp đồng {contractRecorded.reference}{contractRecorded.name ? ` của ${contractRecorded.name}` : ''} đã được ghi nhận và áp dụng từ ngày hiệu lực.
          </Notice>
        )}
        <PayrollContractDirectory
          api={api}
          revision={contractListRevision}
          onSelectEmployee={row => openContractDrawer(row)}
          busy={state.busy}
        />
      </section>
      <section className="ops-builder" hidden={!showSection('statements')}>
        <details>
          <summary>Đối soát nâng cao: lập phiếu từ hồ sơ đã chốt riêng</summary>
          <form onSubmit={prepare}>
            {advancedLocked&&<><p role="alert">Chưa xác nhận được kết quả. Chỉ gửi lại cùng yêu cầu đối soát đã lưu.</p><button type="submit" disabled={state.busy}>Kiểm tra lại cùng yêu cầu đối soát</button></>}
            <fieldset disabled={state.busy||!!advancedLocked} className="payroll-advanced-fields">
            <div className="payroll-form">
              <label className="payroll-field"><span>Nhân viên đối soát</span><select name="employeeId" required value={advancedEmployee} onChange={e=>{setAdvancedEmployee(e.target.value);setInstallments([]);}}><option value="">Chọn nhân viên</option>{employees.map(row=><option key={row.id} value={row.id}>{row.displayName} · {row.employeeCode??'Chưa có mã'}</option>)}</select></label>
              <PayrollField label="Từ ngày" name="periodStart" type="date" value={advancedStart} onChange={e=>{setAdvancedStart(e.target.value);setInstallments([]);}} />
              <PayrollField label="Đến trước ngày" name="periodEnd" type="date" />
              <PayrollField label="Hạn trả" name="dueAt" type="date" />
              {numericFields.map(([name, label, min]) => (
                <PayrollField key={name} label={label} name={name} type="number" min={min} step="1" />
              ))}
              <PayrollField
                label="Mã hồ sơ công / thuế / bảo hiểm đã xác minh"
                name="assessmentReference"
                maxLength={160}
              />
              <PayrollField
                label="Căn cứ khấu trừ / thỏa thuận"
                name="deductionConsentReference"
                maxLength={160}
              />
            </div>
            <p>
              <label className="payroll-check">
                <input type="checkbox" name="includeMonthlyBonus" />
                Chốt thưởng KPI tháng đã kết thúc
              </label>
            </p>
            <p>
              <label className="payroll-check">
                <input type="checkbox" name="seriousViolationConfirmed" />
                Có vi phạm nghiêm trọng đã kết luận trong tháng
              </label>
            </p>
            {advancedEmployee&&advancedStart&&balances.status==='loading'&&<p role="status">Đang đối chiếu các khoản ứng…</p>}
            {advancedEmployee&&advancedStart&&balances.status==='error'&&<p role="alert">Không đọc được số dư ứng. <button type="button" onClick={balances.retry}>Tải lại khoản ứng</button></p>}
            {balancesReady&&<p>Khoản ứng đến hạn còn phải đối trừ: {dueAdvances.length}. Chọn khoản và số tiền theo thỏa thuận; không đối trừ hai lần.</p>}
            {installments.map((item) => (
              <div key={item.id} className="payroll-form">
                <label className="payroll-field"><span>Khoản tạm ứng đã chi</span><select name={`advance:${item.id}`} required value={item.advanceId} onChange={e=>setInstallments(rows=>rows.map(r=>r.id===item.id?{...r,advanceId:e.target.value}:r))}><option value="">Chọn khoản ứng</option>{dueAdvances.filter(row=>row.id===item.advanceId||!installments.some(r=>r.advanceId===row.id)).map(row=><option key={row.id} value={row.id}>{row.agreementReference??'Khoản ứng '+row.monthKey} · Còn {money(row.remainingVnd)}</option>)}</select></label>
                <PayrollField
                  label="Số tiền đối trừ kỳ này (VND)"
                  name={`amount:${item.id}`}
                  type="number"
                  min="1"
                  max={dueAdvances.find(row=>row.id===item.advanceId)?.remainingVnd}
                  step="1"
                />
                <PayrollField
                  key={item.advanceId}
                  label="Mã thỏa thuận trả khoản ứng"
                  name={`agreement:${item.id}`}
                  defaultValue={dueAdvances.find(row=>row.id===item.advanceId)?.agreementReference??''}
                  maxLength={160}
                />
                <button
                  type="button"
                  onClick={() => setInstallments((rows) => rows.filter((row) => row.id !== item.id))}
                >
                  Bỏ khoản đối trừ
                </button>
              </div>
            ))}
            <div className="payroll-form">
              <button
                type="button"
                disabled={installments.length >= Math.min(12,dueAdvances.length) || state.busy}
                onClick={() => setInstallments((rows) => [...rows, {id:globalThis.crypto.randomUUID(),advanceId:''}])}
              >
                Thêm khoản đối trừ tạm ứng
              </button>
              <label className="payroll-check"><input type="checkbox" required name="advancedConfirmed"/>Tôi đã đối chiếu bảng công, KPI và khoản ứng theo hồ sơ đã xác minh, kể cả khoản còn lại cần chia kỳ.</label>
              <button disabled={state.busy||!balancesReady} type="submit">
                Lập phiếu lương
              </button>
            </div>
            </fieldset>
          </form>
        </details>
      </section>
      <section className="ops-section payroll-records" hidden={!showSection('advances')}>
        <header>
          <h2>{history ? 'Lịch sử tạm ứng' : 'Tạm ứng chờ xử lý'}</h2>
          <label>
            <input
              type="checkbox"
              checked={history}
              disabled={state.busy}
              onChange={(event) => {
                setHistory(event.target.checked);
                setAdvancePages([null]);
              }}
            />
            Hiện lịch sử tạm ứng
          </label>
        </header>
        <PayrollFilters kind="advances" value={filters.advances} employees={employees} busy={state.busy||!!uncertain} onChange={value=>changeFilters('advances',value)}/>
        {state.data?.hasSimulatedAdvances && <Notice state="info" title="Bao gồm đề nghị tạm ứng mô phỏng đồ án">Đề nghị tạm ứng của nhân sự mẫu dùng cho trình diễn đồ án, không tạo giao dịch chi trả hay chứng từ chuyển khoản thật.</Notice>}
        {state.data && <OperationsTable
          label="Đề nghị tạm ứng"
          rows={state.data?.advances ?? []}
          empty={history ? 'Chưa có đề nghị tạm ứng.' : 'Không có đề nghị chờ xử lý.'}
          columns={[
            {
              key: 'employee',
              label: 'Nhân viên',
              render: (r) => {
                const employeeCode = typeof r.employeeCode === 'string' ? r.employeeCode.trim() : '';
                return (
                  <>
                    {r.employeeName ?? 'Đối chiếu hồ sơ'}
                    <small>{employeeCode || 'Chưa có mã'}</small>
                  </>
                );
              },
            },
            { key: 'amount', label: 'Số tiền', render: (r) => money(r.amountVnd) },
            { key: 'monthKey', label: 'Tháng đề nghị' },
            { key: 'settlementPeriod', label: 'Kỳ đối trừ' },
            { key: 'state', label: 'Trạng thái', render: badge },
            {
              key: 'action',
              label: 'Thao tác',
              render: (r) => (
                <button disabled={state.busy} onClick={() => setSelected({ kind: 'advances', id: r.id })}>
                  Xem / xử lý
                </button>
              ),
            },
          ]}
        />}
        <PayrollPager
          label="tạm ứng"
          pages={advancePages}
          setPages={setAdvancePages}
          nextCursor={state.data?.advanceNextCursor}
          busy={state.busy}
        />
      </section>
      <section className="ops-section payroll-records" hidden={!showSection('statements')}>
        <header>
          <h2>Phiếu lương</h2>
          <p className="ops-muted">
            Mở từng phiếu để xem cách tính, in, duyệt hoặc ghi nhận giao dịch đã thực hiện.
          </p>
        </header>
        {state.data?.hasSimulatedStatements && <Notice state="info" title="Bao gồm hồ sơ lương mô phỏng đồ án">Phiếu lương của nhân sự mẫu dùng dữ liệu ca chăm sóc mô phỏng cho mục đích trình diễn, không tạo nghĩa vụ chi trả hay chứng từ chuyển khoản ngân hàng thật.</Notice>}
        <PayrollFilters kind="statements" value={filters.statements} employees={employees} busy={state.busy||!!uncertain} onChange={value=>changeFilters('statements',value)}/>
        {state.data && <OperationsTable
          label="Danh sách phiếu lương"
          rows={state.data?.statements ?? []}
          empty="Chưa có phiếu lương."
          columns={[
            {
              key: 'reference',
              label: 'Số phiếu',
              render: (r) => <span title={r.id}>{r.reference ?? '…' + r.id.slice(-6)}</span>,
            },
            {
              key: 'employee',
              label: 'Nhân viên',
              render: (r) => {
                const employeeCode = typeof r.employeeCode === 'string' ? r.employeeCode.trim() : '';
                return (
                  <>
                    {r.employeeName ?? 'Chưa có tên'}
                    <small>{employeeCode || 'Chưa có mã'}</small>
                  </>
                );
              },
            },
            {
              key: 'period',
              label: 'Kỳ lương',
              render: adminPayrollPeriodLabel,
            },
            { key: 'gross', label: 'Tổng gross', render: (r) => displayAmount(r.breakdown?.grossVnd) },
            { key: 'payable', label: 'Số tiền trên phiếu', render: (r) => <>{displayAmount(r.breakdown?.payableVnd)}<small>{r.status==='PAID'?'Thực nhận':r.status==='APPROVED'?'Chờ chi trả':r.status==='VOIDED'?'Đã hủy':'Dự kiến thực nhận'}</small></> },
            { key: 'state', label: 'Trạng thái', render: badge },
            {
              key: 'action',
              label: 'Thao tác',
              render: (r) => (
                <button disabled={state.busy} onClick={() => setSelected({ kind: 'statements', id: r.id })}>
                  Xem phiếu / xử lý
                </button>
              ),
            },
          ]}
        />}
        <PayrollPager
          label="phiếu lương"
          pages={statementPages}
          setPages={setStatementPages}
          nextCursor={state.data?.statementNextCursor}
          busy={state.busy}
        />
      </section>
      <section className="ops-section payroll-records" hidden={!showSection('adjustments')}>
        <header>
          <h2>Điều chỉnh lương</h2>
        </header>
        <PayrollFilters kind="adjustments" value={filters.adjustments} employees={employees} busy={state.busy||!!uncertain} onChange={value=>changeFilters('adjustments',value)}/>
        {state.data && <OperationsTable
          label="Danh sách điều chỉnh"
          rows={state.data?.adjustments ?? []}
          empty="Chưa có điều chỉnh."
          columns={[
            {
              key: 'employee',
              label: 'Nhân viên',
              render: (r) => {
                const employeeCode = typeof r.employeeCode === 'string' ? r.employeeCode.trim() : '';
                return (
                  <>
                    {r.employeeName ?? 'Chưa có tên'}
                    <small>{employeeCode || 'Chưa có mã'}</small>
                  </>
                );
              },
            },
            {
              key: 'direction',
              label: 'Hướng điều chỉnh',
              render: (r) => (r.direction === 'SUPPLEMENT' ? 'Chi bổ sung' : 'Đối soát thu hồi'),
            },
            { key: 'amount', label: 'Số tiền', render: (r) => money(r.amountVnd) },
            { key: 'reason', label: 'Lý do' },
            { key: 'state', label: 'Trạng thái', render: badge },
            {
              key: 'action',
              label: 'Thao tác',
              render: (r) => (
                <button disabled={state.busy} onClick={() => setSelected({ kind: 'adjustments', id: r.id })}>
                  Xem điều chỉnh
                </button>
              ),
            },
          ]}
        />}
        <PayrollPager
          label="điều chỉnh"
          pages={adjustmentPages}
          setPages={setAdjustmentPages}
          nextCursor={state.data?.adjustmentNextCursor}
          busy={state.busy}
        />
      </section>
      {/* Native <dialog> (showModal) owns focus containment, background inertness, Escape and focus restoration. */}
      <Dialog
        open={contractDrawerOpen}
        onClose={closeContractDrawer}
        title={contractDrawerTitle}
        hideHeader
        className="payroll-contract-drawer"
      >
        <header className="payroll-contract-drawer__header">
          <div>
            <h2 id="payroll-contract-drawer-title">{contractDrawerTitle}</h2>
            <p className="ops-muted">
              Soạn hợp đồng thay thế từ hợp đồng mới nhất của nhân sự (kể cả khi bấm từ một dòng hợp đồng cũ), chốt bản in, cho hai bên ký rồi xác nhận. Hợp đồng mới thay thế hợp đồng hiện tại từ ngày hiệu lực.
            </p>
          </div>
          <button
            type="button"
            className="payroll-contract-drawer__close"
            aria-label="Đóng khung hợp đồng"
            onClick={closeContractDrawer}
          >
            <X size={18} aria-hidden="true" />
          </button>
        </header>
        <div className="payroll-contract-drawer__body">
          {contractDrawer && renewalApi && (
            <EmploymentContractEditor
              key={contractDrawer.employeeId}
              application={{ id: contractDrawer.employeeId, displayName: contractDrawer.name ?? '' }}
              api={renewalApi}
              heading="Hợp đồng thay thế"
              prefillNote="Thông tin được điền từ hợp đồng đã ký gần nhất (hoặc hồ sơ ứng viên đã duyệt nếu chưa có bản ký trong hệ thống)."
              versionField="expectedContractVersion"
              activatedLabel="Đã ghi nhận, áp dụng từ ngày hiệu lực"
              onRecorded={contractRecordedFor}
              editableFields={RENEWAL_EDITABLE_FIELDS}
            />
          )}
        </div>
      </Dialog>
      {selectedRow && (
        <Dialog
          open
          title={
            selected.kind === 'statements'
              ? 'Chi tiết phiếu lương'
              : selected.kind === 'advances'
                ? 'Đối chiếu tạm ứng'
                : 'Chi tiết điều chỉnh'
          }
          className="ops-dialog payroll-admin-dialog"
          dismissible={!state.busy && !uncertain}
          onClose={() => setSelected(null)}
        >
          <PayrollLoadState state={state} />
          {uncertain && (
            <p role="status">Chưa nhận được xác nhận. Giữ nguyên nội dung để kiểm tra lại cùng yêu cầu.</p>
          )}
          {uncertain && (
            <button
              disabled={state.busy}
              onClick={() => modalState.command(uncertain.operation, uncertain.body, uncertain.execute)}
            >
              Kiểm tra lại cùng yêu cầu
            </button>
          )}
          <fieldset disabled={state.busy || !!uncertain}>
            {selected.kind === 'statements' ? (
              <AdminPayStatement key={selectedRow.id + selectedRow.version} statement={selectedRow}>
                <p>Nhân viên: {selectedRow.employeeName ?? 'Chưa có tên'} · {(typeof selectedRow.employeeCode === 'string' && selectedRow.employeeCode.trim()) || 'Chưa có mã'}</p>
                <DecisionForm row={selectedRow} kind="statement" state={modalState} api={api} />
                <PayrollAdjustmentForm statement={selectedRow} state={modalState} api={api} />
              </AdminPayStatement>
            ) : selected.kind === 'advances' ? (
              <>
                <p>
                  {money(selectedRow.amountVnd)} · {payrollStatus(selectedRow.status)}
                </p>
                <p>{selectedRow.reason}</p>
                {selectedRow.settlementConsentReference && <p>Mã thỏa thuận đối trừ: {selectedRow.settlementConsentReference}</p>}
                {selectedRow.settlementPeriod && <p>Tháng đối trừ: {selectedRow.settlementPeriod}</p>}
                {selectedRow.consentAccepted === true
                  ? <p>Pet Sitter đã xác nhận đồng ý tạm ứng và đối trừ lương{selectedRow.consentAcceptedAt ? ' — ' + new Intl.DateTimeFormat('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', dateStyle: 'medium', timeStyle: 'short' }).format(new Date(selectedRow.consentAcceptedAt)) : ''}.</p>
                  : <p>Đề nghị cũ — chưa có thông tin xác nhận điện tử trong hệ thống.</p>}
                {selectedRow.decisionReason && <p>{selectedRow.decisionReason}</p>}
                <DecisionForm
                  key={selectedRow.id + selectedRow.version}
                  row={selectedRow}
                  kind="advance"
                  state={modalState}
                  api={api}
                />
              </>
            ) : (
              <PayrollAdjustment row={selectedRow}>
                <p>Hồ sơ đánh giá: {selectedRow.assessmentReference}</p>
                {selectedRow.agreementReference && <p>Thỏa thuận: {selectedRow.agreementReference}</p>}
                {selectedRow.resolutionReference && <p>Hồ sơ kết luận: {selectedRow.resolutionReference}</p>}
                {selectedRow.transferReference && <p>Giao dịch: {selectedRow.transferReference}</p>}
                <PayrollAdjustmentDecision row={selectedRow} state={modalState} api={api} />
              </PayrollAdjustment>
            )}
          </fieldset>
        </Dialog>
      )}
    </section>
  );
}
