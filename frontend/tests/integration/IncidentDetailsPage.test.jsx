import { beforeAll, expect, jest, test } from '@jest/globals';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { SessionProvider } from '../../src/contexts/SessionContext.jsx';
import { IncidentDetailsPage } from '../../src/pages/incidents/IncidentDetailsPage.jsx';

beforeAll(() => {
  window.HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
  window.HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
});

const baseIncident = {
  id: 'a'.repeat(24),
  code: 'SC-AAAAAAAAAAAA',
  visitId: 'b'.repeat(24),
  kind: 'INCIDENT',
  state: 'OPEN',
  version: 0,
  category: 'HEALTH_OBSERVATION',
  severity: 'HIGH',
  urgency: 'URGENT',
  description: 'Thú cưng bỏ ăn.',
  immediateAction: 'Đã báo khách.',
  evidenceRefs: [],
  timeline: [],
  createdAt: '2026-11-26T02:00:00.000Z',
  reporter: { id: 'c'.repeat(24), displayName: 'Lê Văn Sitter', role: 'PET_SITTER' },
  sitter: { id: 'c'.repeat(24), displayName: 'Lê Văn Sitter' },
  booking: { id: 'd'.repeat(24), code: 'BK-001' },
  billing: { status: 'AVAILABLE', basisAmountVnd: 300000, approvedTotalVnd: 100000, remainingVnd: 200000 },
  visitBilling: { paidPriceVnd: 100000, alreadyWaived: false, canWaive: true },
  suspensionProposal: null,
  proposal: null,
  moneyDecision: null
};

const sessionAdapter = role => ({
  getCsrfToken: () => 'synthetic-csrf',
  resolve: async () => ({ status: 'authenticated', user: { id: 'staff-1', roles: [role] } })
});

function renderPage(api, role = 'STAFF') {
  return render(
    <MemoryRouter initialEntries={[`/cases/${baseIncident.id}`]}>
      <SessionProvider adapter={sessionAdapter(role)}>
        <Routes>
          <Route path="/cases/:caseId" element={<IncidentDetailsPage api={api} />} />
        </Routes>
      </SessionProvider>
    </MemoryRouter>
  );
}

test('ST-CAS-12 and ST-CAS-04/06: IncidentDetailsPage shows suspension proposal, validates MSG01/MSG44, and sends refund proposal with MSG95', async () => {
  let current = { ...baseIncident };
  const api = {
    get: jest.fn(async () => ({ data: current })),
    readEvidence: jest.fn(),
    addAction: jest.fn(async ({ note }) => {
      current = { ...current, state: 'UNDER_REVIEW', version: current.version + 1, timeline: [{ type: 'STAFF_ACTION', note, occurredAt: '2026-11-26T02:05:00.000Z' }] };
      return { data: { ...current, messageCode: 'MSG51' } };
    }),
    proposeSuspension: jest.fn(async () => {
      current = { ...current, state: 'UNDER_REVIEW', version: current.version + 1, suspensionProposal: { sitterId: baseIncident.sitter.id, sitterName: 'Lê Văn Sitter' } };
      return { data: current };
    }),
    resolve: jest.fn(async () => {
      current = { ...current, state: 'UNDER_REVIEW', version: current.version + 1, proposal: { status: 'PENDING', amountVnd: 200000, reason: 'Chi phí khám', customerResult: 'Hỗ trợ khám' } };
      return { data: { ...current, messageCode: 'MSG95' } };
    })
  };

  renderPage(api);
  expect(await screen.findByRole('heading', { name: 'Chi tiết và xử lý sự cố' })).toBeVisible();
  expect(screen.queryByText(/contract tài chính/i)).not.toBeInTheDocument();
  expect(screen.queryByLabelText(/Chuyển trạng thái/)).not.toBeInTheDocument();

  // Propose suspension (Part B)
  fireEvent.click(screen.getByRole('button', { name: 'Đề xuất Admin tạm ngưng người chăm sóc' }));
  fireEvent.click(screen.getByRole('button', { name: 'Xác nhận gửi đề xuất' }));
  await waitFor(() => expect(api.proposeSuspension).toHaveBeenCalledTimes(1));
  expect(await screen.findByText(/Đã đề xuất tạm ngưng/)).toBeVisible();

  // Over cap -> MSG44, nothing sent
  fireEvent.change(screen.getByLabelText(/Kết quả/), { target: { value: 'Hỗ trợ khám thú y' } });
  fireEvent.change(screen.getByLabelText(/Số tiền đề xuất trả lại/), { target: { value: '250000' } });
  fireEvent.click(screen.getByRole('button', { name: 'Xử lý xong' }));
  expect(await screen.findByText(/Số tiền không được vượt quá 200\.000/)).toBeVisible();
  expect(screen.getByText('Trường này là bắt buộc.')).toBeVisible();
  expect(api.resolve).not.toHaveBeenCalled();

  // Valid proposal -> MSG95
  fireEvent.change(screen.getByLabelText(/Số tiền đề xuất trả lại/), { target: { value: '200000' } });
  fireEvent.change(screen.getByLabelText(/Lý do và bằng chứng/), { target: { value: 'Chi phí khám' } });
  fireEvent.click(screen.getByRole('button', { name: 'Xử lý xong' }));
  await waitFor(() => expect(api.resolve).toHaveBeenCalledWith(expect.objectContaining({
    customerResult: 'Hỗ trợ khám thú y',
    chargeVisit: true,
    proposal: { amountVnd: 200000, reason: 'Chi phí khám', evidenceRefs: [] }
  })));
  expect(await screen.findByText(/Số tiền đề xuất đã được gửi cho Admin/)).toBeVisible();
});

test('Customer sees approved amount only when RESOLVED; Pet Sitter sees result without approved amount; neither sees pending proposal', async () => {
  const pendingForCustomer = {
    ...baseIncident,
    state: 'UNDER_REVIEW',
    customerResult: null,
    approvedAmountVnd: null,
    resolution: null,
    timeline: [{ type: 'INCIDENT_REPORTED', note: 'Thú cưng bỏ ăn.', occurredAt: '2026-11-26T02:00:00.000Z' }],
    proposal: undefined,
    moneyDecision: undefined,
    suspensionProposal: undefined,
    billing: undefined
  };
  const { unmount } = renderPage({ get: jest.fn(async () => ({ data: pendingForCustomer })), readEvidence: jest.fn() }, 'CUSTOMER');
  expect(await screen.findByRole('heading', { name: 'Chi tiết và xử lý sự cố' })).toBeVisible();
  expect(screen.queryByText(/Đề xuất hoàn tiền đang chờ Admin duyệt/)).not.toBeInTheDocument();
  expect(screen.queryByText(/Kết quả xử lý/)).not.toBeInTheDocument();
  expect(screen.queryByText(/Đề xuất Admin tạm ngưng/)).not.toBeInTheDocument();
  unmount();

  const resolvedForCustomer = {
    ...pendingForCustomer,
    state: 'RESOLVED',
    customerResult: 'Đã hỗ trợ kiểm tra sức khoẻ.',
    approvedAmountVnd: 150000
  };
  const custRender = renderPage({ get: jest.fn(async () => ({ data: resolvedForCustomer })), readEvidence: jest.fn() }, 'CUSTOMER');
  expect(await screen.findByText('Đã hỗ trợ kiểm tra sức khoẻ.')).toBeVisible();
  expect(screen.getByText(/150\.000/)).toBeVisible();
  custRender.unmount();

  const resolvedForSitter = { ...resolvedForCustomer, approvedAmountVnd: null };
  renderPage({ get: jest.fn(async () => ({ data: resolvedForSitter })), readEvidence: jest.fn() }, 'PET_SITTER');
  expect(await screen.findByText('Đã hỗ trợ kiểm tra sức khoẻ.')).toBeVisible();
  expect(screen.queryByText(/Số tiền hoàn được duyệt/)).not.toBeInTheDocument();
});

test('ST-CAS-01: IncidentDetailsPage shows category, urgency, severity, and reporter in Báo cáo sự cố for Staff, Admin, and Customer without exposing internal data to Customer', async () => {
  const { unmount } = renderPage({ get: jest.fn(async () => ({ data: baseIncident })), readEvidence: jest.fn() }, 'STAFF');
  const reportCard = await screen.findByRole('region', { name: 'Báo cáo sự cố' });
  expect(within(reportCard).getByText('Thú cưng ốm hoặc bị thương')).toBeVisible();
  expect(within(reportCard).queryByText('Quan sát sức khỏe')).not.toBeInTheDocument();
  expect(within(reportCard).getByText('Khẩn')).toBeVisible();
  expect(within(reportCard).getByText('Cao')).toBeVisible();
  expect(within(reportCard).getByText('Lê Văn Sitter (Người chăm sóc)')).toBeVisible();
  expect(within(reportCard).getByText('Thú cưng bỏ ăn.')).toBeVisible();
  unmount();

  const adminView = renderPage({ get: jest.fn(async () => ({ data: baseIncident })), readEvidence: jest.fn() }, 'ADMIN');
  const adminReportCard = await screen.findByRole('region', { name: 'Báo cáo sự cố' });
  expect(within(adminReportCard).getByText('Thú cưng ốm hoặc bị thương')).toBeVisible();
  expect(within(adminReportCard).getByText('Khẩn')).toBeVisible();
  expect(within(adminReportCard).getByText('Cao')).toBeVisible();
  expect(within(adminReportCard).getByText('Lê Văn Sitter (Người chăm sóc)')).toBeVisible();
  adminView.unmount();

  const customerIncident = {
    ...baseIncident,
    state: 'UNDER_REVIEW',
    staffNotes: undefined,
    billing: undefined,
    proposal: undefined,
    moneyDecision: undefined,
    suspensionProposal: undefined,
    customerResult: null,
    approvedAmountVnd: null
  };
  renderPage({ get: jest.fn(async () => ({ data: customerIncident })), readEvidence: jest.fn() }, 'CUSTOMER');
  const customerReportCard = await screen.findByRole('region', { name: 'Báo cáo sự cố' });
  expect(within(customerReportCard).getByText('Thú cưng ốm hoặc bị thương')).toBeVisible();
  expect(within(customerReportCard).getByText('Khẩn')).toBeVisible();
  expect(within(customerReportCard).getByText('Cao')).toBeVisible();
  expect(within(customerReportCard).getByText('Lê Văn Sitter (Người chăm sóc)')).toBeVisible();
  expect(screen.queryByRole('heading', { name: 'Hoá đơn' })).not.toBeInTheDocument();
  expect(screen.queryByRole('heading', { name: 'Xử lý sự cố' })).not.toBeInTheDocument();
  expect(screen.queryByText(/Đề xuất hoàn tiền đang chờ Admin duyệt/)).not.toBeInTheDocument();
  expect(screen.queryByText(/Đề xuất Admin tạm ngưng/)).not.toBeInTheDocument();
});

test.each([
  ['LOW', 'Thấp', 'ROUTINE', 'Thông thường', 'ACCESS', 'Không vào được nhà'],
  ['MEDIUM', 'Trung bình', 'URGENT', 'Khẩn', 'PROPERTY', 'Hư hỏng đồ đạc'],
  ['HIGH', 'Cao', 'URGENT', 'Khẩn', 'MISSING_PET', 'Thú cưng bị lạc'],
  ['CRITICAL', 'Nghiêm trọng', 'EMERGENCY', 'Khẩn cấp', 'OTHER', 'Khác'],
  ['LOW', 'Thấp', 'ROUTINE', 'Thông thường', 'SAFETY', 'An toàn'],
  ['MEDIUM', 'Trung bình', 'ROUTINE', 'Thông thường', 'BEHAVIOUR', 'Hành vi thú cưng']
])('ST-CAS-01: renders Vietnamese labels for %s / %s / %s', async (severity, severityLabel, urgency, urgencyLabel, category, categoryLabel) => {
  const incident = { ...baseIncident, severity, urgency, category };
  renderPage({ get: jest.fn(async () => ({ data: incident })), readEvidence: jest.fn() }, 'STAFF');
  const reportCard = await screen.findByRole('region', { name: 'Báo cáo sự cố' });
  expect(within(reportCard).getByText(severityLabel)).toBeVisible();
  expect(within(reportCard).getByText(urgencyLabel)).toBeVisible();
  expect(within(reportCard).getByText(categoryLabel)).toBeVisible();
});
