import { beforeAll } from '@jest/globals';
jest.mock('../../src/components/payroll/AutomaticPayrollForm.jsx', () => ({ AutomaticPayrollForm: () => <div>Automatic payroll source form</div> }));
import { render, screen, fireEvent, waitFor, cleanup, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { EmployeePayrollPage } from '../../src/pages/sitter/EmployeePayrollPage.jsx';
import { EmployeePayrollAdminPage } from '../../src/pages/admin/EmployeePayrollAdminPage.jsx';
import { createEmployeePayrollApi } from '../../src/services/employee-payroll-api.js';

afterEach(cleanup);
const employeeId = 'a'.repeat(24);
const contract = { id: 'contract', employmentType: 'PART_TIME', monthlyBaseVnd: 3000000, weeklyMinutes: 1200,
  payCycle: 'MONTHLY', salaryBasis: 'GROSS', effectiveAt: '2020-01-01', version: 1 };
const apiFixture = () => ({ own: jest.fn().mockResolvedValue({ currentMonth: '2026-10', contracts: [contract], advances: [], statements: [] }),
  submit: jest.fn().mockResolvedValue({}), advanceDecision: jest.fn().mockResolvedValue({}),
  advances: jest.fn().mockResolvedValue({ items: [] }), statements: jest.fn().mockResolvedValue({ items: [] }),
  adjustments: jest.fn().mockResolvedValue({ items: [] }), submitAdjustment: jest.fn().mockResolvedValue({}), adjustmentDecision: jest.fn().mockResolvedValue({}),
  listContracts: jest.fn().mockResolvedValue({ items: [], page: 1, pageSize: 20, counts: { active: 0, ended: 0, all: 0 } }),
  contract: jest.fn().mockResolvedValue({}), prepare: jest.fn().mockResolvedValue({}) });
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

test('Admin verifies contract with explicit workplace and approved monthly gross', async () => {
  const api = apiFixture(); render(<EmployeePayrollAdminPage api={api} />);
  await screen.findByText('Không có đề nghị chờ xử lý.');
  const form = screen.getByText('Lưu hợp đồng đã xác minh').closest('form');
  fireEvent.change(form.elements.employeeId, { target: { value: employeeId } });
  fill('Phút làm việc mỗi tuần', '2400');
  fill('Ngày ký', '2026-10-01'); fill('Ngày hiệu lực', '2026-10-02'); fill('Mã hồ sơ hợp đồng đã ký', 'signed-contract');
  fill('Vùng lương nơi làm việc', '1'); fill('Phường/xã và căn cứ xác định vùng', 'Synthetic verified workplace');
  fireEvent.submit(form);
  await waitFor(() => expect(api.contract).toHaveBeenCalledTimes(1));
  expect(api.contract.mock.calls[0][0]).toMatchObject({ monthlyBaseVnd: 10000000, salaryBasis: 'GROSS', payCycle: 'MONTHLY', workplaceRegion: 1 });
});

test.each([
  ['FULL_TIME', 10_000_000, 2400],
  ['PART_TIME', 3_000_000, 1200]
])('Admin contract form sends MONTHLY for %s with separate weekly hours and the authoritative version', async (employmentType, monthlyBaseVnd, weeklyMinutes) => {
  const api = apiFixture(), employeeApi = { get: jest.fn().mockResolvedValue({ data: {
    id: employeeId, displayName: 'Synthetic employee', contractVersion: 0, permissions: { manageContract: true },
    application: { employmentType: 'PART_TIME' }
  } }) };
  render(<EmployeePayrollAdminPage api={api} employeeApi={employeeApi} />);
  await screen.findByText('Không có đề nghị chờ xử lý.');
  const form = screen.getByText('Lưu hợp đồng đã xác minh').closest('form');
  expect(form.querySelector('button[type=submit]')).toBeDisabled();
  fireEvent.change(form.elements.employeeId, { target: { value: employeeId } });
  await screen.findByText('Nhân viên: Synthetic employee');
  expect(screen.getByLabelText('Hình thức làm việc')).toHaveValue('PART_TIME');
  fill('Hình thức làm việc', employmentType);
  expect(screen.getByLabelText('Kỳ trả theo hợp đồng')).toHaveValue('Hàng tháng');
  expect(screen.getByLabelText('Kỳ trả theo hợp đồng')).toHaveAttribute('readonly');
  expect(screen.getByLabelText('Phiên bản hợp đồng hiện tại')).toHaveValue(0);
  expect(screen.getByLabelText('Phiên bản hợp đồng hiện tại')).toHaveAttribute('readonly');
  fill('Phút làm việc mỗi tuần', String(weeklyMinutes)); fill('Ngày ký', '2026-10-01'); fill('Ngày hiệu lực', '2026-10-30');
  fill('Mã hồ sơ hợp đồng đã ký', 'synthetic-signed'); fill('Vùng lương nơi làm việc', '1'); fill('Phường/xã và căn cứ xác định vùng', 'Synthetic workplace');
  fireEvent.submit(form);
  await waitFor(() => expect(api.contract).toHaveBeenCalledWith(expect.objectContaining({ employeeId, expectedVersion: 0,
    employmentType, monthlyBaseVnd, weeklyMinutes, payCycle: 'MONTHLY' }), expect.any(String)));
});

test.each([{ pending: true }, { data: { id: employeeId, version: 4 } }, { data: null }])('contract transport rejects unconfirmed acknowledgement %j', async result => {
  const api = createEmployeePayrollApi(jest.fn().mockResolvedValue(result));
  await expect(api.contract({ expectedVersion: 0 }, 'stable-contract-key')).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
});

test('Admin payroll freezes an uncertain contract and retries the same payload and key', async () => {
  const api = apiFixture(); api.contract.mockRejectedValueOnce({ code: 'TIMEOUT' });
  render(<EmployeePayrollAdminPage api={api} />);
  await screen.findByText('Không có đề nghị chờ xử lý.');
  const form = screen.getByText('Lưu hợp đồng đã xác minh').closest('form');
  fireEvent.change(form.elements.employeeId, { target: { value: employeeId } });
  fill('Phút làm việc mỗi tuần', '2400'); fill('Ngày ký', '2026-10-01'); fill('Ngày hiệu lực', '2026-10-02');
  fill('Mã hồ sơ hợp đồng đã ký', 'synthetic-contract'); fill('Vùng lương nơi làm việc', '1');
  fill('Phường/xã và căn cứ xác định vùng', 'Synthetic workplace');
  fireEvent.submit(form);
  await screen.findByText(/TIMEOUT/);
  expect(screen.getByLabelText('Mã nhân viên', { selector: 'fieldset input' })).toBeDisabled();
  fireEvent.submit(form);
  await waitFor(() => expect(api.contract).toHaveBeenCalledTimes(2));
  expect(api.contract.mock.calls[0]).toEqual(api.contract.mock.calls[1]);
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
    items: [{ ...contract, effectiveOn: '2020-01-01', employeeName: 'Synthetic Sitter UC-21', employeeCode: 'SIT-23', status: 'ACTIVE', endsOn: '2026-12-26' }] };
  api.listContracts.mockImplementation(async ({ page }) => ({ ...response, page, counts: { ...response.counts, all: api.contract.mock.calls.length ? 24 : 23 } }));
  render(<EmployeePayrollAdminPage api={api} />);
  await screen.findByRole('tab', { name: 'Đang hiệu lực (21)' });
  expect(screen.getByText('Synthetic Sitter UC-21')).toBeInTheDocument();
  expect(screen.getByText('26/12/2026')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('tab', { name: 'Tất cả (23)' }));
  await waitFor(() => expect(api.listContracts).toHaveBeenLastCalledWith(expect.objectContaining({ tab: 'ALL', page: 1 })));
  fireEvent.click(screen.getByRole('button', { name: 'Trang sau' }));
  await waitFor(() => expect(api.listContracts).toHaveBeenLastCalledWith(expect.objectContaining({ tab: 'ALL', page: 2 })));
  fill('Tìm hợp đồng', 'SIT-23');
  fill('Loại hợp đồng', 'PART_TIME');
  fireEvent.click(screen.getByRole('button', { name: 'Tìm hợp đồng' }));
  await waitFor(() => expect(api.listContracts).toHaveBeenLastCalledWith(expect.objectContaining({ search: 'SIT-23', employmentType: 'PART_TIME', page: 1 })));
  const form = screen.getByText('Lưu hợp đồng đã xác minh').closest('form');
  fireEvent.change(form.elements.employeeId, { target: { value: employeeId } });
  fill('Phút làm việc mỗi tuần', '2400'); fill('Ngày ký', '2026-10-01'); fill('Ngày hiệu lực', '2026-10-02');
  fill('Mã hồ sơ hợp đồng đã ký', 'synthetic-contract'); fill('Vùng lương nơi làm việc', '1');
  fill('Phường/xã và căn cứ xác định vùng', 'Synthetic workplace');
  fireEvent.submit(form);
  await screen.findByRole('tab', { name: 'Tất cả (24)' });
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
