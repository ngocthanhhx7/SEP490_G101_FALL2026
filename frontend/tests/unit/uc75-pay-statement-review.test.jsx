import { fireEvent, render, screen, within, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { EmployeePayrollPage } from '../../src/pages/sitter/EmployeePayrollPage.jsx';
import { createEmployeePayrollApi } from '../../src/services/employee-payroll-api.js';

const contract = { id: 'contract', employmentType: 'FULL_TIME', monthlyBaseVnd: 10000000,
  weeklyMinutes: 2400, payCycle: 'MONTHLY', effectiveAt: '2026-01-01' };
const breakdown = { baseVnd: 10000000, allowanceVnd: 500000, commissionVnd: 100000, bonusVnd: 0,
  overtimeVnd: 0, grossVnd: 10600000, employeeInsuranceVnd: 0, incomeTaxVnd: 0,
  otherLawfulDeductionsVnd: 0, paidAdvanceVnd: 500000, payableVnd: 10100000 };
const statement = (id, status, values = breakdown) => ({ id, reference: 'PL-' + id, status,
  periodStart: '2026-11-01T00:00:00+07:00', periodEnd: '2026-12-01T00:00:00+07:00',
  dueAt: '2026-12-05T00:00:00+07:00', ...(status === 'PAID' ? { paidAt: '2026-12-05T00:00:00+07:00' } : {}),
  breakdown: values });
const setup = (overrides = {}) => {
  const data = { currentMonth: '2026-12', activeContractId: contract.id, contracts: [contract],
    statements: [], adjustments: [], advances: [], ...overrides };
  const api = { own: jest.fn().mockResolvedValue(data), submit: jest.fn().mockResolvedValue({}), advanceDecision: jest.fn() };
  render(<MemoryRouter><EmployeePayrollPage api={api} /></MemoryRouter>);
  return api;
};
const fill = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

test('UC75 reads persisted own statements after contract expiry; only selected detail/print is mounted', async () => {
  setup({ activeContractId: null, statements: [statement('one', 'PREPARED'), statement('two', 'PAID'),
    statement('old', 'VOIDED', { baseVnd: 0 })] });
  await screen.findByText('Chưa có hợp đồng đang hiệu lực được Admin xác minh.');
  const cards = screen.getAllByRole('article');
  const first = within(cards[0]), second = within(cards[1]), third = within(cards[2]);
  expect(first.getByText('Dự kiến thực nhận')).toBeVisible();
  expect(first.getByRole('heading', { name: '01/11/2026 – 30/11/2026' })).toBeVisible();
  expect(second.getByText('Thực nhận kỳ này')).toBeVisible();
  expect(third.getByText('Chưa có dữ liệu')).toBeVisible();
  expect(first.queryByText('Lương cơ bản')).toBeNull();
  fireEvent.click(first.getByRole('button', { name: 'Xem chi tiết' }));
  expect(first.getByText('Lương cơ bản')).toBeVisible();
  expect(first.getByText('Đối trừ tạm ứng')).toBeVisible();
  fireEvent.click(first.getByRole('button', { name: 'Chuẩn bị in phiếu lương' }));
  expect(document.querySelectorAll('.pwc-print-document')).toHaveLength(1);
  expect(document.querySelector('.pwc-print-document')).toHaveTextContent('PL-one');
  fireEvent.click(second.getByRole('button', { name: 'Xem chi tiết' }));
  expect(document.querySelector('.pwc-print-document')).toBeNull();
  fireEvent.click(second.getByRole('button', { name: 'Chuẩn bị in phiếu lương' }));
  expect(document.querySelectorAll('.pwc-print-document')).toHaveLength(1);
  expect(document.querySelector('.pwc-print-document')).toHaveTextContent('PL-two');
  expect(document.querySelector('.pwc-print-document')).not.toHaveTextContent('PL-one');
  fireEvent.click(third.getByRole('button', { name: 'Xem chi tiết' }));
  expect(third.getAllByText('Chưa có dữ liệu').length).toBeGreaterThan(1);
  expect(third.getByText('Lương cơ bản').parentElement).toHaveTextContent(/0\s*₫/);
  expect(third.getByText('Hoa hồng').parentElement).toHaveTextContent('Chưa có dữ liệu');
  fireEvent.click(screen.getByRole('tab', { name: 'Tạm ứng' }));
  expect(screen.queryByRole('button', { name: 'Gửi đề nghị' })).toBeNull();
});

test('UC75 checks server Vietnam month, 50% boundary, reason and consent before submitting', async () => {
  const api = setup();
  fireEvent.click(await screen.findByRole('tab', { name: 'Tạm ứng' }));
  expect(screen.getByLabelText('Tháng đối trừ thỏa thuận')).toHaveAttribute('min', '2026-12');
  fill('Số tiền (VND)', '5000001');
  fill('Tháng đối trừ thỏa thuận', '2026-11');
  fill('Lý do đề nghị', '   ');
  expect(screen.getByText(/Số tiền không được vượt hạn mức/)).toBeVisible();
  expect(screen.getByText('Tháng đối trừ không được trước 12/2026.')).toBeVisible();
  expect(screen.getByText('Nhập lý do đề nghị.')).toBeVisible();
  const send = screen.getByRole('button', { name: 'Gửi đề nghị' });
  expect(send).toBeDisabled();
  fireEvent.submit(send.closest('form'));
  expect(api.submit).not.toHaveBeenCalled();
  fill('Số tiền (VND)', '5000000');
  fill('Tháng đối trừ thỏa thuận', '2026-12');
  fill('Lý do đề nghị', 'Synthetic request');
  fireEvent.click(screen.getByRole('checkbox', { name: /Tôi đồng ý/ }));
  expect(send).toBeEnabled();
  fireEvent.click(send);
  await waitFor(() => expect(api.submit).toHaveBeenCalledWith({ amountVnd: 5000000, settlementPeriod: '2026-12',
    reason: 'Synthetic request', consentAccepted: true }, expect.any(String)));
  expect(await screen.findByText('Đề nghị của bạn đã được gửi cho Admin.')).toBeVisible();
});

test('UC75 adjustment references work without loading the original statement page', async () => {
  setup({ adjustments: [{ id: 'a', statementId: 'raw-private-id', statementReference: 'PL-history',
    amountVnd: 100000, direction: 'SUPPLEMENT', status: 'PAID', reason: 'Synthetic correction' }] });
  fireEvent.click(await screen.findByRole('tab', { name: 'Điều chỉnh' }));
  expect(screen.getByText('Phiếu gốc: PL-history')).toBeVisible();
  expect(screen.queryByText(/raw-private-id/)).toBeNull();
});

test('UC75 transport acknowledges only a saved submitted advance, not pending or mismatched response', async () => {
  const body = { amountVnd: 100000, settlementPeriod: '2026-12', reason: 'Synthetic', consentAccepted: true };
  const data = { ...body, id: 'a'.repeat(24), status: 'SUBMITTED', version: 0, settlementConsentReference: 'TU-202612-000001' };
  const request = jest.fn().mockResolvedValueOnce({ pending: true, data }).mockResolvedValueOnce({ data: { ...data, amountVnd: 1 } })
    .mockResolvedValueOnce({ data });
  const api = createEmployeePayrollApi(request);
  await expect(api.submit(body, 'stable-key')).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
  await expect(api.submit(body, 'stable-key')).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
  await expect(api.submit(body, 'stable-key')).resolves.toEqual(data);
  expect(request).toHaveBeenLastCalledWith('/payroll/advances', { method: 'POST', body, idempotencyKey: 'stable-key' });
});
