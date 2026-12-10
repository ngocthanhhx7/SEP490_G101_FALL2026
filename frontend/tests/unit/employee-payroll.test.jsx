import { beforeAll } from '@jest/globals';
jest.mock('../../src/components/payroll/AutomaticPayrollForm.jsx', () => ({ AutomaticPayrollForm: () => <div>Automatic payroll source form</div> }));
import { render, screen, fireEvent, waitFor, cleanup, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { EmployeePayrollPage } from '../../src/pages/sitter/EmployeePayrollPage.jsx';
import { EmployeePayrollAdminPage } from '../../src/pages/admin/EmployeePayrollAdminPage.jsx';
import { createEmployeePayrollApi } from '../../src/services/employee-payroll-api.js';

// The payroll page keeps its section in the URL; every test starts from a clean address.
afterEach(() => { cleanup(); window.history.replaceState(null, '', '/'); });
const employeeId = 'a'.repeat(24);
const contract = { id: 'contract', employmentType: 'PART_TIME', monthlyBaseVnd: 3000000, weeklyMinutes: 1200,
  payCycle: 'MONTHLY', salaryBasis: 'GROSS', effectiveAt: '2020-01-01', version: 1 };
const signedTerms = {
  employerName: 'Công ty Synthetic', registrationNumber: '0101010101', employerAddress: '1 Đường Synthetic', employerPhone: '0900000000',
  employerEmail: 'hr@example.com', representativeName: 'Admin Synthetic', representativeTitle: 'Giám đốc', authorityBasis: 'Điều lệ',
  employeeName: 'Đặng Văn An', employeePhone: '0911111111', employeeEmail: 'an@example.com', nationality: 'Việt Nam', dateOfBirth: '1995-01-01',
  gender: 'Nam', residence: 'Cầu Giấy, Hà Nội', identityNumber: '001095000001', identityIssuedOn: '2020-01-01', identityIssuedBy: 'Cục CS QLHC',
  jobTitle: 'Nhân viên chăm sóc thú cưng', duties: 'Chăm sóc thú cưng', workplace: 'Phường Dịch Vọng', workplaceReference: 'Phường Dịch Vọng',
  signingPlace: 'Hà Nội', payMethod: 'Chuyển khoản', paySchedule: 'Ngày 15 hàng tháng', salaryReview: 'Hằng năm', restRules: 'Theo luật',
  protection: 'Đủ trang bị', insurance: 'Theo luật', training: 'Có hướng dẫn', monthlyAllowanceVnd: '500000', workplaceRegion: '1'
};
// GET /payroll/contracts/:employeeId/renewal for a sitter whose latest recorded contract is version 2.
function renewalView(over = {}) {
  return { subject: { id: employeeId, displayName: 'Đặng Văn An', employeeCode: 'NV-2026-000012', version: 2, employmentType: 'FULL_TIME',
    workAreas: ['Phường Dịch Vọng'], editable: true },
  latestContract: { version: 2, superseded: false, employmentType: 'FULL_TIME', effectiveOn: '2026-12-01', endsOn: null, contractReference: 'HDLD-2026-000012' },
  prefill: { terms: signedTerms, sources: {}, warnings: [] }, current: null, history: [], recordedContract: null,
  payPolicy: { ready: true, version: 'PWC-POLICY-TEST', fullTimeMonthlyBaseVnd: 10000000, partTimeMonthlyBaseVnd: 3000000 }, ...over };
}
const issuedDocument = { id: 'f'.repeat(24), employeeId, revision: 3, reference: 'HDLD-2026-000012-03', employeeCode: 'NV-2026-000012',
  targetVersion: 3, replacesReference: 'HDLD-2026-000012', state: 'ISSUED', templateVersion: 'PWC-VN-LABOUR-2026-11-05-v2', termsHash: 'hash-3',
  terms: { ...signedTerms, monthlyAllowanceVnd: 500000, workplaceRegion: 1, monthlyBaseVnd: 10000000, employmentType: 'FULL_TIME', termType: 'FIXED',
    plannedSigningOn: '2026-12-07', effectiveOn: '2026-12-20', endsOn: '2027-12-20', workScheduleMode: 'SELF_REGISTERED', minimumWeeklyMinutes: 2400, weeklyMinutes: 2400 } };
const apiFixture = () => ({ own: jest.fn().mockResolvedValue({ currentMonth: '2026-10', contracts: [contract], advances: [], statements: [] }),
  submit: jest.fn().mockResolvedValue({}), advanceDecision: jest.fn().mockResolvedValue({}),
  advances: jest.fn().mockResolvedValue({ items: [] }), statements: jest.fn().mockResolvedValue({ items: [] }),
  adjustments: jest.fn().mockResolvedValue({ items: [] }), submitAdjustment: jest.fn().mockResolvedValue({}), adjustmentDecision: jest.fn().mockResolvedValue({}),
  listContracts: jest.fn().mockResolvedValue({ items: [], page: 1, pageSize: 20, counts: { active: 0, ended: 0, all: 0 } }),
  prepare: jest.fn().mockResolvedValue({}),
  renewal: { get: jest.fn().mockResolvedValue(renewalView()), save: jest.fn(), decide: jest.fn() } });
const fill = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const openAdvanceTab = async () => fireEvent.click(await screen.findByRole('tab', { name: 'Tạm ứng' }));
const acceptAdvance = () => fireEvent.click(screen.getByRole('checkbox', { name: /Tôi đồng ý với khoản tạm ứng/ }));

test.each([
  ['APPROVE', 'Lý do duyệt'],
  ['REJECT', 'Lý do từ chối']
])('SAL-IN-03-UTCID01 Admin must give a reason to %s a salary advance', async (action, label) => {
  const api = apiFixture();
  api.advances.mockResolvedValue({ items: [{ id: 'pending-advance', employeeId, amountVnd: 100000,
    status: 'SUBMITTED', version: 2, reason: 'Synthetic advance request' }] });
  render(<EmployeePayrollAdminPage api={api} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Xem / xử lý' }));
  fireEvent.change(screen.getByLabelText('Quyết định'), { target: { value: action } });
  const reason = screen.getByLabelText(label);
  const save = screen.getByRole('button', { name: 'Lưu quyết định' });
  expect(reason).toBeRequired();
  fireEvent.click(save);
  fill(label, '   ');
  expect(reason).toBeInvalid();
  fireEvent.click(save);
  expect(api.advanceDecision).not.toHaveBeenCalled();
  fill(label, 'Synthetic decision reason');
  fireEvent.click(screen.getByRole('checkbox',{name:/xác nhận quyết định này/}));
  fireEvent.click(save);
  await waitFor(() => expect(api.advanceDecision).toHaveBeenCalledWith('pending-advance', {
    action, expectedVersion: 2, reason: 'Synthetic decision reason'
  }, expect.any(String)));
});

test('Admin can void an approved unpaid salary only with reason and explicit no-payment attestation', async () => {
  const api = apiFixture(); api.statementDecision = jest.fn().mockResolvedValue({});
  api.statements.mockResolvedValue({ items: [{ id: 'approved-salary', employeeId, version: 1, status: 'APPROVED',
    periodStart: '2026-10-01', periodEnd: '2026-11-01', dueAt: '2026-11-02', breakdown: {} }] });
  render(<EmployeePayrollAdminPage api={api} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Xem phiếu / xử lý' }));
  fireEvent.change(screen.getByLabelText('Quyết định'), { target: { value: 'VOID_UNPAID' } });
  expect(screen.queryByLabelText('Mã giao dịch ngân hàng đã thực hiện')).toBeNull();
  fill('Lý do hủy bảng chưa chi', 'Synthetic commission hold review');
  const attestation = screen.getByRole('checkbox', { name: /xác nhận chưa thực hiện chi trả/ });
  expect(attestation).toBeRequired();
  fireEvent.click(attestation);
  fireEvent.submit(screen.getByRole('button', { name: 'Hủy bảng chưa chi' }).closest('form'));
  await waitFor(() => expect(api.statementDecision).toHaveBeenCalledWith('approved-salary', {
    action: 'VOID_UNPAID', expectedVersion: 1, reason: 'Synthetic commission hold review', confirmNoPayment: true
  }, expect.any(String)));
});

test('transport validates the voided salary response and rejects a misleading paid acknowledgement', async () => {
  const request = jest.fn().mockResolvedValueOnce({ data: { id: 'salary', version: 2, status: 'VOIDED' } })
    .mockResolvedValueOnce({ data: { id: 'salary', version: 2, status: 'PAID' } });
  const api = createEmployeePayrollApi(request), body = { action: 'VOID_UNPAID', expectedVersion: 1,
    reason: 'Synthetic review', confirmNoPayment: true };
  expect((await api.statementDecision('salary', body, 'synthetic-void-key')).status).toBe('VOIDED');
  await expect(api.statementDecision('salary', body, 'synthetic-void-key')).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
});

test('a commission hold explains how to prepare salary again without claiming payment succeeded', async () => {
  const api = apiFixture(); api.statementDecision = jest.fn().mockRejectedValue({ code: 'PAYROLL_COMMISSION_HELD', status: 409 });
  api.statements.mockResolvedValue({ items: [{ id: 'held-salary', employeeId, version: 1, status: 'APPROVED',
    periodStart: '2026-10-01', periodEnd: '2026-11-01', dueAt: '2026-11-02', breakdown: {} }] });
  render(<EmployeePayrollAdminPage api={api} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Xem phiếu / xử lý' }));
  fill('Mã giao dịch ngân hàng đã thực hiện', 'synthetic-bank-reference');
  fireEvent.click(screen.getByRole('checkbox',{name:/xác nhận đã chuyển tiền ngoài PWC/}));
  fireEvent.submit(screen.getByRole('button', { name: 'Ghi nhận đã chi trả' }).closest('form'));
  for (const message of await screen.findAllByText(/Hoa hồng của booking đang được tạm giữ/))
    expect(message).toHaveTextContent('lương cơ bản và phụ cấp không bị khấu trừ');
  expect(screen.queryByText('Đã lưu.')).toBeNull();
});

test('employee sees monthly gross and the monthly cycle, and retries unknown advance acknowledgement with the same key', async () => {
  const api = apiFixture(); api.submit.mockRejectedValueOnce({ code: 'TIMEOUT' });
  render(<MemoryRouter><EmployeePayrollPage api={api} /></MemoryRouter>);
  await screen.findByText('Bán thời gian'); expect(screen.getByText('Gross/tháng')).toBeTruthy(); expect(screen.getByText('Hàng tháng')).toBeTruthy();
  await openAdvanceTab();
  fill('Số tiền (VND)', '1000000'); fill('Tháng đối trừ thỏa thuận', '2026-11'); fill('Lý do đề nghị', 'Synthetic reason');
  acceptAdvance();
  fireEvent.click(screen.getByText('Gửi đề nghị'));
  await screen.findByText(/TIMEOUT/);
  fireEvent.click(screen.getByText('Gửi đề nghị'));
  await waitFor(() => expect(api.submit).toHaveBeenCalledTimes(2));
  expect(api.submit.mock.calls[0]).toEqual(api.submit.mock.calls[1]);
  expect(api.submit.mock.calls[0][0]).toEqual({ amountVnd: 1000000, settlementPeriod: '2026-11', consentAccepted: true, reason: 'Synthetic reason' });
});

test('withdraw uses authoritative version and rejected request shows reason', async () => {
  const api = apiFixture(); api.own.mockResolvedValue({ contracts: [contract], statements: [], advances: [
    { id: 'pending', amountVnd: 1000000, status: 'SUBMITTED', version: 4, requestedAt: '2026-10-30', settlementPeriod: '2026-11', reason: 'Synthetic request' },
    { id: 'rejected', amountVnd: 500000, status: 'REJECTED', version: 1, requestedAt: '2026-10-29', settlementPeriod: '2026-11', reason: 'Synthetic request', decisionReason: 'Cần bổ sung hồ sơ' }
  ] });
  render(<MemoryRouter><EmployeePayrollPage api={api} /></MemoryRouter>); await openAdvanceTab(); await screen.findByText('Lý do quyết định: Cần bổ sung hồ sơ');
  fireEvent.click(screen.getByText('Rút đề nghị'));
  await waitFor(() => expect(api.advanceDecision).toHaveBeenCalledWith('pending', { action: 'WITHDRAW', expectedVersion: 4 }, expect.any(String)));
});

test('read failure shows recovery and never invents a contract', async () => {
  const api = apiFixture(); api.own.mockRejectedValueOnce({ code: 'FORBIDDEN' });
  render(<MemoryRouter><EmployeePayrollPage api={api} /></MemoryRouter>); await screen.findByRole('alert');
  expect(screen.queryByText('Bán thời gian')).toBeNull(); fireEvent.click(screen.getByText('Tải lại'));
  await screen.findByText('Bán thời gian');
});

test('API uses payroll endpoints and preserves CSRF/idempotency transport contract', async () => {
  const request = jest.fn().mockResolvedValue({ data: { id: employeeId,version:3,status:'APPROVED' } }); const api = createEmployeePayrollApi(request);
  const body = { action: 'APPROVE', expectedVersion: 2, reason: 'Synthetic approval reason' };
  expect(await api.advanceDecision(employeeId, body, 'stable-operation')).toEqual({ id: employeeId,version:3,status:'APPROVED' });
  expect(request).toHaveBeenCalledWith(`/payroll/advances/${employeeId}/decisions`, { method: 'POST', body, idempotencyKey: 'stable-operation' });
});

test('employee history moves through server cursors and can return to the first page', async () => {
  const api = apiFixture(); api.own.mockImplementation(async ({ advanceCursor }) => ({ contracts: [contract], statements: [],
    advances: [{ id: advanceCursor ? 'older' : 'newer', amountVnd: 100000, requestedAt: '2026-10-01', settlementPeriod: '2026-11',
      status: 'REJECTED', version: 1, reason: advanceCursor ? 'Older advance' : 'Newer advance' }], advanceNextCursor: advanceCursor ? null : 'cursor-one' }));
  render(<MemoryRouter><EmployeePayrollPage api={api} /></MemoryRouter>); await openAdvanceTab(); await screen.findByText('Newer advance');
  fireEvent.click(screen.getByLabelText('Trang tiếp tạm ứng')); await screen.findByText('Older advance');
  expect(api.own.mock.calls.some(([input]) => input.advanceCursor === 'cursor-one')).toBe(true);
  fireEvent.click(screen.getByLabelText('Trang trước tạm ứng')); await screen.findByText('Newer advance');
});

test('Admin can inspect paid advance history without exposing mutation controls for it', async () => {
  const api = apiFixture(); api.advances.mockImplementation(async ({ view }) => ({ items: view === 'HISTORY' ? [{
    id: 'paid-history', employeeId, amountVnd: 100000, status: 'PAID', monthKey: '2026-10', settlementPeriod: '2026-11', reason: 'Paid advance history'
  }] : [], nextCursor: null }));
  render(<EmployeePayrollAdminPage api={api} />); await screen.findByText('Không có đề nghị chờ xử lý.');
  fireEvent.click(screen.getByLabelText('Hiện lịch sử tạm ứng'));
  fireEvent.click(await screen.findByRole('button',{name:'Xem / xử lý'})); await screen.findByText('Paid advance history');
  expect(screen.queryByText('Ghi nhận đã chi trả', { selector: 'button' })).toBeNull();
  expect(api.advances.mock.calls.some(([input]) => input.view === 'HISTORY')).toBe(true);
});

test('explicitly expired current contract does not reactivate an older contract', async () => {
  const api = apiFixture(); api.own.mockResolvedValue({ contracts: [contract], activeContractId: null, statements: [], advances: [] });
  render(<MemoryRouter><EmployeePayrollPage api={api} /></MemoryRouter>); await screen.findByText('Chưa có hợp đồng đang hiệu lực được Admin xác minh.');
  expect(screen.queryByText('Gửi đề nghị')).toBeNull();
});

test('Admin submits a separate correction against the authoritative paid statement version', async () => {
  const api = apiFixture(); api.statements.mockResolvedValue({ items: [{ id: 'paid-statement', employeeId,
    version: 2, status: 'PAID', periodStart: '2026-10-01', periodEnd: '2026-11-01', dueAt: '2026-11-02', breakdown: {} }] });
  render(<EmployeePayrollAdminPage api={api} />);
  fireEvent.click(await screen.findByRole('button',{name:'Xem phiếu / xử lý'})); await screen.findByText('Lập điều chỉnh');
  fill('Số tiền điều chỉnh (VND)', '250000'); fill('Lý do điều chỉnh', 'Synthetic overtime correction');
  fill('Mã hồ sơ đánh giá điều chỉnh', 'verified-overtime');
  fireEvent.submit(screen.getByText('Gửi điều chỉnh chờ duyệt').closest('form'));
  await waitFor(() => expect(api.submitAdjustment).toHaveBeenCalledWith({ statementId: 'paid-statement', expectedVersion: 2,
    direction: 'SUPPLEMENT', amountVnd: 250000, reason: 'Synthetic overtime correction', assessmentReference: 'verified-overtime' }, expect.any(String)));
});

test('approved recovery requires agreement and resolution evidence with no payment action', async () => {
  const api = apiFixture(); api.adjustments.mockResolvedValue({ items: [{ id: 'recovery', employeeId, statementId: 'salary',
    direction: 'RECOVERY', amountVnd: 50000, status: 'APPROVED', version: 1, reason: 'Synthetic correction' }] });
  render(<EmployeePayrollAdminPage api={api} />);
  fireEvent.click(await screen.findByRole('button',{name:'Xem điều chỉnh'})); await screen.findByText('Ghi nhận đối soát');
  expect(screen.queryByText('Ghi nhận chi bổ sung', { selector: 'button' })).toBeNull();
  fill('Mã thỏa thuận xử lý chênh lệch', 'agreed-resolution'); fill('Mã chứng từ hoàn tất đối soát', 'evidence-reference');
  fireEvent.click(screen.getByRole('checkbox',{name:/xác nhận đã thỏa thuận và hoàn tất đối soát/}));
  fireEvent.submit(screen.getByText('Ghi nhận đối soát').closest('form'));
  await waitFor(() => expect(api.adjustmentDecision).toHaveBeenCalledWith('recovery', { action: 'RECONCILE', expectedVersion: 1,
    agreementReference: 'agreed-resolution', resolutionReference: 'evidence-reference' }, expect.any(String)));
});

beforeAll(() => {
  window.HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
  window.HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
});

test('Admin payment dialog preserves unknown payment payload and key and prevents replacement or dismissal', async () => {
  const api = apiFixture();
  api.advances.mockResolvedValue({items:[{id:'advance',employeeId,amountVnd:100000,status:'APPROVED',version:2}]});
  api.advanceDecision.mockRejectedValueOnce({code:'TIMEOUT'}).mockResolvedValueOnce({id:'advance',version:3,status:'PAID'});
  render(<EmployeePayrollAdminPage api={api}/>);
  fireEvent.click(await screen.findByRole('button',{name:'Xem / xử lý'}));
  fill('Mã giao dịch ngân hàng đã thực hiện','synthetic-transfer');
  fireEvent.click(screen.getByRole('checkbox',{name:/xác nhận đã chuyển tiền ngoài PWC/}));
  fireEvent.click(screen.getByRole('button',{name:'Ghi nhận đã chi trả'}));
  await screen.findByText(/Giữ nguyên nội dung/);
  expect(screen.getByLabelText('Mã giao dịch ngân hàng đã thực hiện')).toBeDisabled();
  expect(screen.queryByRole('button',{name:'Đóng'})).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button',{name:'Kiểm tra lại cùng yêu cầu'}));
  await waitFor(()=>expect(api.advanceDecision).toHaveBeenCalledTimes(2));
  expect(api.advanceDecision.mock.calls[0]).toEqual(api.advanceDecision.mock.calls[1]);
});

test('UC76 employee and month filters reset signed pagination before loading all matching statements', async()=>{
  const api=apiFixture();
  api.employees=jest.fn().mockResolvedValue({items:[{id:employeeId,displayName:'Synthetic sitter',employeeCode:'NV-SYNTHETIC'}]});
  api.statements.mockResolvedValue({items:[],nextCursor:'cursor-one'});
  render(<EmployeePayrollAdminPage api={api}/>);
  fireEvent.click(await screen.findByRole('button',{name:'Phiếu lương',exact:true}));
  const section=screen.getByRole('heading',{name:'Phiếu lương',exact:true}).closest('section');
  const panel=within(section);
  await panel.findByRole('option',{name:/Synthetic sitter/});
  fireEvent.click(await panel.findByLabelText('Trang tiếp phiếu lương'));
  await waitFor(()=>expect(api.statements).toHaveBeenLastCalledWith(expect.objectContaining({cursor:'cursor-one'})));
  fireEvent.change(panel.getByLabelText('Nhân viên cần lọc'),{target:{value:employeeId}});
  await waitFor(()=>expect(api.statements).toHaveBeenLastCalledWith(expect.objectContaining({cursor:null,employeeId})));
  await waitFor(()=>expect(panel.getByLabelText('Tháng lương')).toBeEnabled());
  fireEvent.change(panel.getByLabelText('Tháng lương'),{target:{value:'2026-11'}});
  await waitFor(()=>expect(api.statements).toHaveBeenLastCalledWith(expect.objectContaining({cursor:null,employeeId,month:'2026-11'})));
  await waitFor(()=>expect(panel.getByLabelText('Trạng thái cần lọc')).toBeEnabled());
  fireEvent.change(panel.getByLabelText('Trạng thái cần lọc'),{target:{value:'APPROVED'}});
  await waitFor(()=>expect(api.statements).toHaveBeenLastCalledWith(expect.objectContaining({cursor:null,employeeId,month:'2026-11',status:'APPROVED'})));
});

test('UC76 advanced assessment selects a due advance by agreement and retains the exact uncertain request', async()=>{
  const api=apiFixture(),advanceId='b'.repeat(24);
  api.employees=jest.fn().mockResolvedValue({items:[{id:employeeId,displayName:'Synthetic sitter'}]});
  api.advanceBalances=jest.fn().mockResolvedValue({items:[{id:advanceId,agreementReference:'TU-SYNTHETIC',remainingVnd:500000,amountVnd:1000000,allocatedVnd:500000,monthKey:'2026-11'}]});
  api.prepare.mockRejectedValueOnce({code:'TIMEOUT'}).mockResolvedValueOnce({id:'c'.repeat(24),status:'PREPARED',version:0});
  render(<EmployeePayrollAdminPage api={api}/>);
  const details=screen.getByText(/Đối soát nâng cao: lập phiếu/).closest('details');details.open=true;
  const panel=within(details);
  await panel.findByRole('option',{name:/Synthetic sitter/});
  const set=(label,value)=>fireEvent.change(panel.getByLabelText(label),{target:{value}});
  set('Nhân viên đối soát',employeeId);set('Từ ngày','2026-11-01');set('Đến trước ngày','2026-12-01');set('Hạn trả','2026-12-05');
  await panel.findByText(/Khoản ứng đến hạn còn phải đối trừ: 1/);
  expect(api.advanceBalances).toHaveBeenLastCalledWith(expect.objectContaining({employeeId,month:'2026-11'}));
  for(const [label,value] of [['Tổng phút công chuẩn tháng','4800'],['Phút công được trả kỳ này','4800'],['Mục tiêu phút chăm sóc tháng đã duyệt','60'],['Làm thêm / ban đêm (VND)','0'],['Bảo hiểm NLĐ đã xác minh (VND)','0'],['Thuế TNCN đã xác minh (VND)','0'],['Khấu trừ hợp lệ khác (VND)','0'],['Mã hồ sơ công / thuế / bảo hiểm đã xác minh','SYNTHETIC'],['Căn cứ khấu trừ / thỏa thuận','SYNTHETIC']])set(label,value);
  fireEvent.click(panel.getByRole('button',{name:'Thêm khoản đối trừ tạm ứng'}));
  set('Khoản tạm ứng đã chi',advanceId);set('Số tiền đối trừ kỳ này (VND)','250000');
  expect(panel.getByLabelText('Mã thỏa thuận trả khoản ứng')).toHaveValue('TU-SYNTHETIC');
  fireEvent.click(panel.getByRole('checkbox',{name:/đối chiếu bảng công, KPI và khoản ứng/}));
  fireEvent.submit(panel.getByRole('button',{name:'Lập phiếu lương',exact:true}).closest('form'));
  await panel.findByRole('button',{name:'Kiểm tra lại cùng yêu cầu đối soát'});
  expect(panel.getByLabelText('Nhân viên đối soát')).toBeDisabled();
  fireEvent.submit(panel.getByRole('button',{name:'Kiểm tra lại cùng yêu cầu đối soát'}).closest('form'));
  await waitFor(()=>expect(api.prepare).toHaveBeenCalledTimes(2));
  expect(api.prepare.mock.calls[0]).toEqual(api.prepare.mock.calls[1]);
  expect(api.prepare.mock.calls[0][0].advanceRepayments).toEqual([{advanceId,amountVnd:250000,agreementReference:'TU-SYNTHETIC'}]);
});

test('ST-BKG-37 and ST-BKG-38 show MSG66 toast on advance submit and clear Vietnamese error for second advance in same month', async () => {
  const api = apiFixture();
  api.submit.mockResolvedValueOnce({ id: 'adv-1' }).mockRejectedValueOnce({ code: 'ADVANCE_MONTH_ALREADY_USED', status: 409 });
  render(<MemoryRouter><EmployeePayrollPage api={api} /></MemoryRouter>);
  await screen.findByText('Bán thời gian');
  await openAdvanceTab();
  fill('Số tiền (VND)', '500000');
  fill('Tháng đối trừ thỏa thuận', '2026-11');
  fill('Lý do đề nghị', 'Synthetic first advance');
  acceptAdvance();
  fireEvent.click(screen.getByText('Gửi đề nghị'));
  expect(await screen.findByText('Đề nghị của bạn đã được gửi cho Admin.')).toBeVisible();

  fill('Số tiền (VND)', '300000');
  fill('Tháng đối trừ thỏa thuận', '2026-11');
  fill('Lý do đề nghị', 'Synthetic second advance');
  acceptAdvance();
  fireEvent.click(screen.getByText('Gửi đề nghị'));
  expect(await screen.findByText('Tháng này bạn đã có một đề nghị tạm ứng. Mỗi tháng chỉ gửi được một đề nghị.')).toBeVisible();
  expect(screen.queryByText(/ADVANCE_MONTH_ALREADY_USED/)).toBeNull();
});

test('UC-20 tabs isolate visible panels and preserve the draft; changing amount or month clears consent', async () => {
  const api = apiFixture();
  render(<MemoryRouter><EmployeePayrollPage api={api} /></MemoryRouter>);
  expect(await screen.findByRole('tab', { name: 'Phiếu lương' })).toHaveAttribute('aria-selected', 'true');
  expect(screen.getByRole('tabpanel', { name: 'Phiếu lương' })).toBeVisible();
  expect(screen.queryByRole('tabpanel', { name: 'Tạm ứng' })).toBeNull();
  await openAdvanceTab();
  expect(screen.getByRole('tabpanel', { name: 'Tạm ứng' })).toBeVisible();
  const reference = screen.getByText('Hệ thống tự sinh khi gửi thành công');
  expect(reference).toBeVisible();
  expect(reference.tagName).toBe('DIV');
  expect(reference).not.toHaveAttribute('tabindex');
  expect(screen.queryByRole('textbox', { name: 'Mã thỏa thuận đối trừ' })).not.toBeInTheDocument();
  fireEvent.click(reference);
  expect(reference).not.toHaveFocus();
  fill('Số tiền (VND)', '1000000'); fill('Tháng đối trừ thỏa thuận', '2026-12'); fill('Lý do đề nghị', 'Synthetic reason');
  const send = screen.getByRole('button', { name: 'Gửi đề nghị' });
  expect(send).toBeDisabled();
  fireEvent.submit(send.closest('form'));
  expect(api.submit).not.toHaveBeenCalled();
  acceptAdvance();
  expect(send).toBeEnabled();
  fill('Số tiền (VND)', '1000001');
  expect(screen.getByRole('checkbox', { name: /Tôi đồng ý với khoản tạm ứng/ })).not.toBeChecked();
  acceptAdvance();
  fill('Tháng đối trừ thỏa thuận', '2027-01');
  expect(send).toBeDisabled();
  fireEvent.click(screen.getByRole('tab', { name: 'Điều chỉnh' }));
  expect(screen.getByRole('tabpanel', { name: 'Điều chỉnh' })).toBeVisible();
  expect(screen.queryByRole('tabpanel', { name: 'Tạm ứng' })).toBeNull();
  await openAdvanceTab();
  expect(screen.getByLabelText('Số tiền (VND)')).toHaveValue(1000001);
  fill('Số tiền (VND)', '1500001');
  acceptAdvance();
  expect(send).toBeDisabled();
});

test('ST-ONB-23 sitter payroll legacy response does not revive an earlier contract after the latest expires', async () => {
  const api = apiFixture();
  api.own.mockResolvedValue({ contracts: [
    { ...contract, effectiveAt: '2020-01-10T00:00:00+07:00', endsAt: '2020-02-10T00:00:00+07:00', version: 2 },
    { ...contract, id: 'earlier-contract' }
  ], advances: [], statements: [] });
  render(<MemoryRouter><EmployeePayrollPage api={api} /></MemoryRouter>);
  expect(await screen.findByText('Chưa có hợp đồng đang hiệu lực được Admin xác minh.')).toBeInTheDocument();
});

test.each([['2026-12-26', '26/12/2026'], [undefined, '27/12/2026']])(
  'ST-ONB-23 sitter payroll displays the current contract end day with endsOn %s', async (endsOn, expected) => {
    const api = apiFixture();
    api.own.mockResolvedValue({ contracts: [{ ...contract, endsOn, endsAt: '2026-12-26T17:00:00.000Z' }],
      activeContractId: contract.id, advances: [], statements: [] });
    render(<MemoryRouter><EmployeePayrollPage api={api} /></MemoryRouter>);
    expect(await screen.findByText(expected)).toBeInTheDocument();
  }
);

test('ST-ONB-23 shows UC-21 contract tabs, filters and refreshes counts in Admin payroll after save', async () => {
  const api = apiFixture();
  const response = { asOf: '2026-11-28T09:00:00Z', page: 1, pageSize: 20, counts: { active: 21, ended: 1, all: 23 },
    items: [{ ...contract, employeeId, effectiveOn: '2020-01-01', employeeName: 'Synthetic Sitter UC-21', employeeCode: 'SIT-23', status: 'ACTIVE', endsOn: '2026-12-26' }] };
  api.listContracts.mockImplementation(async ({ page }) => ({ ...response, page, counts: { ...response.counts, all: api.renewal.decide.mock.calls.length ? 24 : 23 } }));
  render(<EmployeePayrollAdminPage api={api} />);
  // "Tất cả" is the first tab and is selected when the list opens.
  const tabNames = (await screen.findAllByRole('tab', { name: /\(\d+\)$/ })).map(tab => tab.textContent);
  expect(tabNames).toEqual(['Tất cả (23)', 'Đang hiệu lực (21)', 'Đã kết thúc (1)']);
  expect(screen.getByRole('tab', { name: 'Tất cả (23)' })).toHaveAttribute('aria-selected', 'true');
  expect(api.listContracts).toHaveBeenNthCalledWith(1, expect.objectContaining({ tab: 'ALL', page: 1 }));
  expect(await screen.findByText('Synthetic Sitter UC-21')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('tab', { name: 'Đang hiệu lực (21)' }));
  await waitFor(() => expect(api.listContracts).toHaveBeenLastCalledWith(expect.objectContaining({ tab: 'ACTIVE', page: 1 })));
  expect(await screen.findByText('01/01/2020 – 26/12/2026')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('tab', { name: 'Tất cả (23)' }));
  await waitFor(() => expect(api.listContracts).toHaveBeenLastCalledWith(expect.objectContaining({ tab: 'ALL', page: 1 })));
  fireEvent.click(await screen.findByRole('button', { name: 'Trang sau' }));
  await waitFor(() => expect(api.listContracts).toHaveBeenLastCalledWith(expect.objectContaining({ tab: 'ALL', page: 2 })));
  fill('Tìm hợp đồng', 'SIT-23');
  fill('Loại hợp đồng', 'PART_TIME');
  fireEvent.click(screen.getByRole('button', { name: 'Tìm hợp đồng' }));
  await waitFor(() => expect(api.listContracts).toHaveBeenLastCalledWith(expect.objectContaining({ search: 'SIT-23', employmentType: 'PART_TIME', page: 1 })));
  // Confirming both signatures of the printed replacement records it and refreshes the directory counts.
  api.renewal.get.mockResolvedValue(renewalView({ current: issuedDocument }));
  api.renewal.decide.mockResolvedValue({ ...issuedDocument, state: 'ACTIVATED', archiveReference: 'Tủ A1' });
  fireEvent.click(screen.getByRole('button', { name: 'Thay đổi hợp đồng của Synthetic Sitter UC-21' }));
  fireEvent.change(await screen.findByLabelText('Ngày hai bên đã ký'), { target: { value: '2026-12-07' } });
  fill('Vị trí lưu bản gốc / hồ sơ ký', 'Tủ A1');
  fireEvent.click(await screen.findByRole('checkbox', { name: /cả hai bên đã ký/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Xác nhận hợp đồng hai bên đã ký' }));
  await waitFor(() => expect(api.renewal.decide).toHaveBeenCalledWith(employeeId, issuedDocument.id,
    { action: 'SIGN', termsHash: 'hash-3', signedOn: '2026-12-07', archiveReference: 'Tủ A1', bothPartiesSigned: true }, expect.any(String)));
  await screen.findByRole('tab', { name: 'Tất cả (24)' });
  expect(screen.getByText(/HDLD-2026-000012-03 của Synthetic Sitter UC-21 đã được ghi nhận/)).toBeVisible();
});

test('Admin payroll contract directory and adjustments show employeeCode or Chưa có mã without ID suffix or raw employeeId', async () => {
  const api = apiFixture();
  const missingId = 'b'.repeat(24);
  api.listContracts.mockResolvedValue({
    asOf: '2026-12-03T00:00:00Z',
    page: 1,
    pageSize: 20,
    counts: { active: 2, ended: 0, all: 2 },
    items: [
      { ...contract, id: 'c1', employeeId, employeeName: 'Nguyễn Minh', employeeCode: 'NV-2026-000008', effectiveOn: '2026-10-01', endsOn: null, status: 'ACTIVE' },
      { ...contract, id: 'c2', employeeId: missingId, employeeName: 'Trần Chưa Mã', employeeCode: null, effectiveOn: '2026-10-01', endsOn: null, status: 'ACTIVE' }
    ]
  });
  api.adjustments.mockResolvedValue({
    items: [
      { id: 'adj1', employeeId, employeeName: 'Nguyễn Minh', employeeCode: 'NV-2026-000008', statementId: 'st1', direction: 'SUPPLEMENT', amountVnd: 150000, status: 'SUBMITTED', version: 0, reason: 'Bù giờ thêm' },
      { id: 'adj2', employeeId: missingId, employeeName: 'Trần Chưa Mã', employeeCode: null, statementId: 'st2', direction: 'RECOVERY', amountVnd: 50000, status: 'APPROVED', version: 1, reason: 'Đối soát lại' }
    ]
  });
  render(<EmployeePayrollAdminPage api={api} />);

  const contractsTable = await screen.findByRole('table', { name: 'Hợp đồng người chăm sóc' });
  expect(contractsTable).toHaveTextContent('Nguyễn Minh');
  expect(contractsTable).toHaveTextContent('NV-2026-000008');
  expect(contractsTable).toHaveTextContent('Trần Chưa Mã');
  expect(contractsTable).toHaveTextContent('Chưa có mã');
  expect(contractsTable).not.toHaveTextContent('BBBBBB');

  const adjustmentsTable = screen.getByRole('table', { name: 'Danh sách điều chỉnh' });
  expect(adjustmentsTable).toHaveTextContent('Nguyễn Minh');
  expect(adjustmentsTable).toHaveTextContent('NV-2026-000008');
  expect(adjustmentsTable).toHaveTextContent('Trần Chưa Mã');
  expect(adjustmentsTable).toHaveTextContent('Chưa có mã');
  expect(adjustmentsTable).not.toHaveTextContent(employeeId);
  expect(adjustmentsTable).not.toHaveTextContent(missingId);
});

const directory = (items) => ({ asOf: '2026-12-03T00:00:00Z', page: 1, pageSize: 20, counts: { active: 1, ended: 1, all: 2 }, items });
const anRow = { ...contract, id: 'c1', employeeId, employeeName: 'Đặng Văn An', employeeCode: 'NV-2026-000012', employmentType: 'FULL_TIME',
  effectiveOn: '2026-12-01', endsOn: null, status: 'ACTIVE' };

test('Contracts tab hides statement metrics, has no manual entry, shows status in ALL and opens the replacement drawer as a native modal', async () => {
  const api = apiFixture();
  api.listContracts.mockImplementation(async ({ tab }) => directory(tab === 'ALL'
    ? [anRow, { ...anRow, id: 'c0', employeeId: 'c'.repeat(24), employeeName: 'Nguyễn Cũ', status: 'ENDED' }]
    : [anRow]));
  render(<EmployeePayrollAdminPage api={api} />);
  await screen.findByText('Đặng Văn An');
  // The page-wide view is labelled differently from the "Tất cả" contract tab.
  expect(screen.getByRole('button', { name: 'Toàn bộ mục' })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByText('Tổng phiếu đã lập')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Hợp đồng', exact: true }));
  expect(screen.getByText('Tổng phiếu đã lập')).not.toBeVisible();
  // The manual "verify an old contract" path is gone (UC-21: every contract is drafted, printed and signed).
  expect(screen.queryByRole('button', { name: /Xác minh hợp đồng cũ/ })).toBeNull();
  expect(api.renewal.get).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole('tab', { name: 'Tất cả (2)' }));
  const table = await screen.findByRole('table', { name: 'Hợp đồng người chăm sóc' });
  await within(table).findByText('Nguyễn Cũ');
  expect(within(table).getByRole('columnheader', { name: 'Trạng thái' })).toBeInTheDocument();
  expect(within(table).getByText('Đã kết thúc')).toBeInTheDocument();

  fireEvent.click(within(table).getByRole('button', { name: 'Thay đổi hợp đồng của Đặng Văn An' }));
  const drawer = screen.getByRole('heading', { name: 'Hợp đồng mới — Đặng Văn An' }).closest('dialog');
  expect(drawer).toHaveClass('payroll-contract-drawer');
  expect(drawer).toHaveAttribute('open');
  await waitFor(() => expect(api.renewal.get).toHaveBeenCalledWith(employeeId, expect.anything()));
  expect(await within(drawer).findByRole('heading', { name: 'Hợp đồng thay thế' })).toBeVisible();
  fireEvent(drawer, new window.Event('cancel', { cancelable: true }));
  expect(drawer).not.toHaveAttribute('open');
});

test('UC-21 drawer shows the current contract read-only, with the signed text only when the system stores it', async () => {
  const api = apiFixture();
  api.listContracts.mockResolvedValue(directory([anRow]));
  const recorded = { version: 2, superseded: false, employmentType: 'FULL_TIME', effectiveOn: '2026-12-01', endsOn: '2027-11-30',
    contractReference: 'HDLD-2026-000012-02', signedOn: '2026-11-25', monthlyBaseVnd: 10000000, monthlyAllowanceVnd: 500000,
    payCycle: 'MONTHLY', weeklyMinutes: 2400, workplaceRegion: 1, workplaceReference: 'Phường Dịch Vọng' };
  const signed = { ...issuedDocument, id: 'e'.repeat(24), reference: 'HDLD-2026-000012-02', replacesReference: 'HDLD-2026-000012',
    state: 'ACTIVATED', archiveReference: 'Tủ hồ sơ nhân sự, ngăn 2', revision: 1, termsHash: 'hash-2' };
  api.renewal.get.mockResolvedValue(renewalView({ latestContract: { ...recorded, document: signed } }));
  render(<EmployeePayrollAdminPage api={api} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Thay đổi hợp đồng của Đặng Văn An' }));
  const summary = (await screen.findByRole('heading', { name: 'Hợp đồng hiện tại (phiên bản 2)' })).closest('section');
  const value = label => within(summary).getByText(label).nextElementSibling;
  expect(value('Số hợp đồng')).toHaveTextContent('HDLD-2026-000012-02');
  expect(value('Hiệu lực từ')).toHaveTextContent('01/12/2026');
  expect(value('Đến hết ngày')).toHaveTextContent('30/11/2027');
  expect(value('Ngày hai bên ký')).toHaveTextContent('25/11/2026');
  expect(value('Giờ làm tối thiểu')).toHaveTextContent('40 giờ/tuần');
  expect(value('Nơi cất bản gốc')).toHaveTextContent('Tủ hồ sơ nhân sự, ngăn 2');
  // Read only: no inputs inside the summary; the signed text is folded and opens on demand.
  expect(within(summary).queryByRole('textbox')).toBeNull();
  fireEvent.click(within(summary).getByText('Xem toàn văn hợp đồng đã ký'));
  expect(within(summary).getByRole('article', { name: 'Bản hợp đồng lao động' })).toHaveTextContent('Số: HDLD-2026-000012-02');
  cleanup();

  // A contract recorded before the signing workflow has no stored signed copy and says so instead of inventing one.
  api.renewal.get.mockResolvedValue(renewalView({ latestContract: { ...recorded, contractReference: 'paper-15-2025', document: null } }));
  render(<EmployeePayrollAdminPage api={api} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Thay đổi hợp đồng của Đặng Văn An' }));
  const legacy = (await screen.findByRole('heading', { name: 'Hợp đồng hiện tại (phiên bản 2)' })).closest('section');
  expect(within(legacy).getByText(/chưa có toàn văn bản ký lưu trong hệ thống/)).toBeVisible();
  expect(within(legacy).getByText('Nơi cất bản gốc').nextElementSibling).toHaveTextContent('Chưa ghi nhận');
  expect(within(legacy).queryByText('Xem toàn văn hợp đồng đã ký')).toBeNull();
});

test('Thay đổi HĐ drafts a replacement from the signed terms: system number, fixed hours, Admin sets dates, type, allowance and region', async () => {
  const api = apiFixture();
  api.listContracts.mockResolvedValue(directory([anRow]));
  api.renewal.save.mockResolvedValue({ ...issuedDocument, state: 'DRAFT' });
  render(<EmployeePayrollAdminPage api={api} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Thay đổi hợp đồng của Đặng Văn An' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Soạn hợp đồng' }));
  // No contract number, signing date or weekly-minutes input: the system issues the number and the template fixes the hours.
  expect(screen.queryByLabelText(/Mã hồ sơ hợp đồng/)).toBeNull();
  expect(screen.queryByLabelText(/Phút làm việc/)).toBeNull();
  expect(screen.getByLabelText('Lương gross theo công việc/tháng (VND)')).toHaveAttribute('readonly');
  expect(screen.getByLabelText('Phụ cấp cố định/tháng (VND)')).toHaveValue(500000);
  expect(screen.getByLabelText('Vùng lương nơi hoạt động')).toHaveValue('1');
  fill('Phụ cấp cố định/tháng (VND)', '800000');
  fill('Ngày bắt đầu hiệu lực', '2026-12-20');
  fill('Thời hạn (tháng)', '12');
  api.renewal.get.mockResolvedValue(renewalView({ current: { ...issuedDocument, state: 'DRAFT' } }));
  fireEvent.click(screen.getByRole('button', { name: 'Lưu bản nháp hợp đồng' }));
  await waitFor(() => expect(api.renewal.save).toHaveBeenCalledTimes(1));
  const [id, body] = api.renewal.save.mock.calls[0];
  expect(id).toBe(employeeId);
  expect(body).toMatchObject({ expectedContractVersion: 2, expectedRevision: 0 });
  expect(body.terms).toMatchObject({ employmentType: 'FULL_TIME', monthlyBaseVnd: 10000000, monthlyAllowanceVnd: 800000, workplaceRegion: 1,
    effectiveOn: '2026-12-20', endsOn: '2027-12-20', termType: 'FIXED', identityNumber: '001095000001' });
  expect(body.terms).not.toHaveProperty('contractReference');
  expect(await screen.findByText(/Thay thế hợp đồng số HDLD-2026-000012 kể từ ngày hiệu lực/)).toBeVisible();
});

test('a replacement draft that changed elsewhere is reloaded instead of silently overwritten', async () => {
  const api = apiFixture();
  api.listContracts.mockResolvedValue(directory([anRow]));
  api.renewal.save.mockRejectedValueOnce({ code: 'VERSION_CONFLICT', status: 409 });
  render(<EmployeePayrollAdminPage api={api} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Thay đổi hợp đồng của Đặng Văn An' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Soạn hợp đồng' }));
  fill('Ngày bắt đầu hiệu lực', '2026-12-20');
  fill('Thời hạn (tháng)', '12');
  api.renewal.get.mockResolvedValue(renewalView({ current: issuedDocument }));
  fireEvent.click(screen.getByRole('button', { name: 'Lưu bản nháp hợp đồng' }));
  expect(await screen.findByText(/Hợp đồng vừa được cập nhật ở nơi khác. Đã tải lại bản mới nhất/)).toBeVisible();
  // The editing form is closed and the newest stored document is shown, so the next save starts from it.
  expect(screen.queryByRole('button', { name: 'Lưu bản nháp hợp đồng' })).toBeNull();
  expect(await screen.findByText(/^Số HDLD-2026-000012-03/)).toBeVisible();
  expect(api.renewal.get).toHaveBeenCalledTimes(2);
});

test('ST-ONB-23 MSG86 names the sitter and the start date of the current contract when the new one does not start after it', async () => {
  const api = apiFixture();
  api.listContracts.mockResolvedValue(directory([anRow]));
  api.renewal.save.mockRejectedValueOnce({ code: 'VALIDATION_FAILED', status: 422, fields: { effectiveOn: 'AFTER_CURRENT_CONTRACT' } });
  render(<EmployeePayrollAdminPage api={api} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Thay đổi hợp đồng của Đặng Văn An' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Soạn hợp đồng' }));
  fill('Ngày bắt đầu hiệu lực', '2026-12-20');
  fill('Thời hạn (tháng)', '12');
  fireEvent.click(screen.getByRole('button', { name: 'Lưu bản nháp hợp đồng' }));
  const message = 'Đặng Văn An đã có hợp đồng từ ngày 01/12/2026. Hợp đồng mới phải bắt đầu sau ngày đó.';
  const summary = await screen.findByRole('alert');
  expect(within(summary).getByText(new RegExp(message.replace(/[.()]/g, '\\$&')))).toBeVisible();
  expect(screen.getByLabelText('Ngày bắt đầu hiệu lực')).toHaveAttribute('aria-invalid', 'true');
});

test('the chosen payroll section is kept in the address so a reload stays on it', async () => {
  window.history.replaceState(null, '', '/admin/payroll?section=advances');
  const api = apiFixture();
  render(<EmployeePayrollAdminPage api={api} />);
  expect(await screen.findByRole('button', { name: 'Tạm ứng', exact: true })).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(screen.getByRole('button', { name: 'Hợp đồng', exact: true }));
  await waitFor(() => expect(window.location.search).toBe('?section=contracts'));
  cleanup();
  // Reloading the page on that address opens the same section.
  render(<EmployeePayrollAdminPage api={apiFixture()} />);
  expect(await screen.findByRole('button', { name: 'Hợp đồng', exact: true })).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(screen.getByRole('button', { name: 'Toàn bộ mục' }));
  await waitFor(() => expect(window.location.search).toBe(''));
  // An unknown section falls back to the page-wide view.
  cleanup();
  window.history.replaceState(null, '', '/admin/payroll?section=unknown');
  render(<EmployeePayrollAdminPage api={apiFixture()} />);
  expect(await screen.findByRole('button', { name: 'Toàn bộ mục' })).toHaveAttribute('aria-pressed', 'true');
});

test('a replacement contract lets the Admin update contact, residence and job particulars but not name, birth date or identity', async () => {
  const api = apiFixture();
  api.listContracts.mockResolvedValue(directory([anRow]));
  api.renewal.save.mockResolvedValue({ ...issuedDocument, state: 'DRAFT' });
  render(<EmployeePayrollAdminPage api={api} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Thay đổi hợp đồng của Đặng Văn An' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Soạn hợp đồng' }));
  for (const label of ['Điện thoại người lao động', 'Nơi cư trú', 'Chức danh công việc', 'Nhiệm vụ và phạm vi chăm sóc', 'Địa điểm/phạm vi làm việc cụ thể'])
    expect(screen.getByLabelText(label).tagName).toBe('INPUT');
  expect(screen.getByLabelText('Nơi cư trú')).toHaveValue('Cầu Giấy, Hà Nội');
  for (const label of ['Họ tên người lao động', 'Số căn cước/hộ chiếu'])
    expect(screen.getAllByLabelText(label)[0].tagName).toBe('OUTPUT');
  fill('Nơi cư trú', 'Tây Hồ, Hà Nội');
  fill('Điện thoại người lao động', '0922222222');
  fill('Ngày bắt đầu hiệu lực', '2026-12-20');
  fill('Thời hạn (tháng)', '12');
  fireEvent.click(screen.getByRole('button', { name: 'Lưu bản nháp hợp đồng' }));
  await waitFor(() => expect(api.renewal.save).toHaveBeenCalledTimes(1));
  expect(api.renewal.save.mock.calls[0][1].terms).toMatchObject({ residence: 'Tây Hồ, Hà Nội', employeePhone: '0922222222',
    employeeName: 'Đặng Văn An', identityNumber: '001095000001' });
});

test('contract list shows one row per pet sitter with earlier signings folded under Lịch sử', async () => {
  const api = apiFixture();
  const history = [
    { id: 'h4', version: 4, employmentType: 'FULL_TIME', monthlyBaseVnd: 10000000, effectiveOn: '2027-02-01', endsOn: '2027-12-31', status: 'UPCOMING' },
    { id: 'h3', version: 3, employmentType: 'FULL_TIME', monthlyBaseVnd: 10000000, effectiveOn: '2027-01-01', endsOn: '2027-01-31', status: 'UPCOMING' },
    { id: 'h1', version: 1, employmentType: 'PART_TIME', monthlyBaseVnd: 3000000, effectiveOn: '2026-11-06', endsOn: '2026-11-08', status: 'ENDED' }
  ];
  api.listContracts.mockResolvedValue(directory([{ ...anRow, version: 2, endsOn: '2026-12-31', history },
    { ...anRow, id: 'c2', employeeId: 'd'.repeat(24), employeeName: 'Trần Một Lần', history: [] }]));
  render(<EmployeePayrollAdminPage api={api} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Hợp đồng', exact: true }));
  const table = await screen.findByRole('table', { name: 'Hợp đồng người chăm sóc' });
  expect(within(table).getAllByRole('button', { name: /^Thay đổi hợp đồng của/ })).toHaveLength(2);
  const row = within(table).getByText('Đặng Văn An').closest('tr');
  expect(row.querySelector('td[data-column="Thời hạn"]')).toHaveTextContent('01/12/2026 – 31/12/2026');
  // The next replacement to take effect is the earliest upcoming one.
  expect(within(row).getByText('HĐ mới từ 01/01/2027')).toBeInTheDocument();
  const summary = within(row).getByText('Xem cả 4 hợp đồng');
  expect(summary.closest('details')).not.toHaveAttribute('open');
  fireEvent.click(summary);
  const items = within(row).getAllByRole('listitem').map(item => item.textContent);
  // Every listed contract appears, the row contract included and marked, newest start first.
  expect(items).toHaveLength(4);
  expect(items[0]).toMatch(/^Lần 4 · Toàn thời gian.*01\/02\/2027 – 31\/12\/2027 · Đã ký, chờ hiệu lực$/);
  expect(items[1]).toMatch(/^Lần 3 · .*01\/01\/2027 – 31\/01\/2027 · Đã ký, chờ hiệu lực$/);
  expect(items[2]).toMatch(/^Lần 2 · Toàn thời gian.* · Đang hiển thị trên dòng01\/12\/2026 – 31\/12\/2026 · Đang hiệu lực$/);
  expect(items[3]).toMatch(/^Lần 1 · Bán thời gian.*06\/11\/2026 – 08\/11\/2026 · Đã kết thúc$/);
  expect(within(within(table).getByText('Trần Một Lần').closest('tr')).getByText('Không có hợp đồng khác')).toBeInTheDocument();
});

test('replacement form unlocks employer contacts, signing date and pay day, keeps gross read-only and suggests the previous term', async () => {
  const api = apiFixture();
  api.listContracts.mockResolvedValue(directory([anRow]));
  api.renewal.get.mockResolvedValue(renewalView({
    latestContract: { version: 2, superseded: false, employmentType: 'FULL_TIME', effectiveOn: '2026-12-01', endsOn: '2027-06-01', contractReference: 'HDLD-2026-000012' },
    prefill: { terms: { ...signedTerms, paySchedule: 'Ngày 10 hàng tháng' }, sources: {}, warnings: [] }
  }));
  api.renewal.save.mockResolvedValue({ ...issuedDocument, state: 'DRAFT' });
  render(<EmployeePayrollAdminPage api={api} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Thay đổi hợp đồng của Đặng Văn An' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Soạn hợp đồng' }));
  expect(screen.getByLabelText('Thời hạn (tháng)')).toHaveValue(6);
  expect(screen.getByLabelText('Ngày trả lương định kỳ')).not.toHaveAttribute('readonly');
  expect(screen.getByLabelText('Ngày trả lương định kỳ')).toHaveValue('Ngày 10 hàng tháng');
  expect(screen.getByLabelText('Lương gross theo công việc/tháng (VND)')).toHaveAttribute('readonly');
  expect(screen.getByText('Lấy theo chính sách lương đã duyệt cho loại hợp đồng, không nhập tay. Muốn đổi mức lương, cập nhật chính sách lương rồi soạn lại hợp đồng.')).toBeVisible();
  expect(screen.queryByText(/GBR-31/)).not.toBeInTheDocument();
  for (const label of ['Điện thoại bên sử dụng lao động', 'Email bên sử dụng lao động (nếu không có, ghi Không có)', 'Ngày ký ghi trên bản in'])
    expect(screen.getByLabelText(label).tagName).toBe('INPUT');
  fill('Điện thoại bên sử dụng lao động', '0933333333');
  fill('Ngày ký ghi trên bản in', '2026-12-15');
  fill('Ngày trả lương định kỳ', 'Ngày 5 hàng tháng');
  fill('Ngày bắt đầu hiệu lực', '2026-12-20');
  fireEvent.click(screen.getByRole('button', { name: 'Lưu bản nháp hợp đồng' }));
  await waitFor(() => expect(api.renewal.save).toHaveBeenCalledTimes(1));
  expect(api.renewal.save.mock.calls[0][1].terms).toMatchObject({ employerPhone: '0933333333', plannedSigningOn: '2026-12-15',
    paySchedule: 'Ngày 5 hàng tháng', effectiveOn: '2026-12-20', endsOn: '2027-06-20', monthlyBaseVnd: 10000000 });
});

test('sitter profile deep link opens the replacement drawer on the contracts tab', async () => {
  const api = apiFixture();
  window.history.pushState({}, '', `/admin/payroll?section=contracts&employeeId=${employeeId}`);
  try {
    render(<EmployeePayrollAdminPage api={api} />);
    const drawer = (await screen.findByRole('heading', { name: 'Hợp đồng mới cho nhân sự' })).closest('dialog');
    expect(drawer).toHaveAttribute('open');
    await waitFor(() => expect(api.renewal.get).toHaveBeenCalledWith(employeeId, expect.anything()));
    expect(screen.getByRole('button', { name: 'Hợp đồng', exact: true })).toHaveAttribute('aria-pressed', 'true');
  } finally {
    window.history.pushState({}, '', '/');
  }
});

test('replacement transport uses the renewal endpoints, validates ids and rejects unconfirmed documents', async () => {
  const request = jest.fn().mockResolvedValue({ data: renewalView() });
  const api = createEmployeePayrollApi(request);
  expect(await api.renewal.get(employeeId)).toMatchObject({ subject: { id: employeeId } });
  expect(request).toHaveBeenCalledWith(`/payroll/contracts/${employeeId}/renewal`, { signal: undefined });
  await expect(api.renewal.get('NV-2026-000012')).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  request.mockResolvedValueOnce({ data: { ...renewalView(), subject: { id: 'b'.repeat(24) } } });
  await expect(api.renewal.get(employeeId)).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
  request.mockResolvedValueOnce({ pending: true });
  await expect(api.renewal.save(employeeId, {}, 'stable-renewal-key')).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
  request.mockResolvedValueOnce({ data: issuedDocument });
  await api.renewal.decide(employeeId, issuedDocument.id, { action: 'ISSUE', termsHash: 'hash-3' }, 'stable-issue-key');
  expect(request).toHaveBeenLastCalledWith(`/payroll/contracts/${employeeId}/renewal/${issuedDocument.id}/decisions`,
    { method: 'POST', body: { action: 'ISSUE', termsHash: 'hash-3' }, idempotencyKey: 'stable-issue-key' });
  expect(api).not.toHaveProperty('contract');
});
