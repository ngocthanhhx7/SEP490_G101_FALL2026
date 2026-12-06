import { render, screen, cleanup } from '@testing-library/react';
import { useSession } from '../../src/contexts/SessionContext.jsx';
import { OperationalReportsPage } from '../../src/pages/admin/OperationalReportsPage.jsx';
import { AdminPayStatement } from '../../src/components/payroll/AdminPayStatement.jsx';
import { EmployeePayrollAdminPage } from '../../src/pages/admin/EmployeePayrollAdminPage.jsx';
import { AdminProductRatingsPage } from '../../src/pages/admin/AdminProductRatingsPage.jsx';

jest.mock('../../src/contexts/SessionContext.jsx', () => ({ useSession: jest.fn() }));
jest.mock('../../src/components/payroll/AutomaticPayrollForm.jsx', () => ({ AutomaticPayrollForm: () => <div>Auto</div> }));

afterEach(cleanup);

test('OperationalReportsPage displays demo provenance notice when hasSimulatedDemo is true and hides it when absent', async () => {
  useSession.mockReturnValue({ status: 'authenticated', user: { id: 'admin-1', roles: ['ADMIN'] } });
  const baseData = {
    from: '2026-12-01', to: '2026-12-06', tab: 'payments', asOf: '2026-12-06T03:00:00Z',
    counts: { bookings: 1, visits: 0, payments: 1, refunds: 0 },
    totals: {
      newBookings: 1, visits: { total: 0, done: 0, cancelled: 0, notStarted: 0, inProgress: 0, other: 0 },
      appointments: { total: 0, done: 0, cancelled: 0, noShow: 0, other: 0 },
      receivedVnd: 100000, tipVnd: 0, refundsVnd: 0, reconciliationCount: 0, failedCount: 0
    },
    items: [{ id: 'payment:1', at: '2026-12-05T01:00:00Z', reference: 'COURSEWORK_SIMULATION_ONLY:1', amountVnd: 100000, state: 'PAID', simulatedDemo: true }],
    nextCursor: null
  };

  render(<OperationalReportsPage api={{ read: jest.fn(async (query) => ({ data: { ...baseData, from: query.from, to: query.to, tab: query.tab, hasSimulatedDemo: true } })) }} />);
  expect(await screen.findByText('Bao gồm dữ liệu mô phỏng trình diễn đồ án')).toBeInTheDocument();

  cleanup();
  render(<OperationalReportsPage api={{ read: jest.fn(async (query) => ({ data: { ...baseData, from: query.from, to: query.to, tab: query.tab } })) }} />);
  expect(await screen.findByText('COURSEWORK_SIMULATION_ONLY:1')).toBeInTheDocument();
  expect(screen.queryByText('Bao gồm dữ liệu mô phỏng trình diễn đồ án')).toBeNull();
});

test('EmployeePayrollAdminPage and AdminPayStatement clearly indicate simulated coursework payroll records', async () => {
  const api = {
    advances: jest.fn(async () => ({ items: [] })),
    statements: jest.fn(async () => ({
      hasSimulatedDemo: true,
      items: [{
        id: 'st-1', employeeId: 'e'.repeat(24), employeeName: 'Nguyễn Minh Anh', employeeCode: 'PW001',
        version: 1, status: 'APPROVED', periodStart: '2026-11-01', periodEnd: '2026-12-01', dueAt: '2026-12-05',
        simulatedDemo: true, breakdown: { baseVnd: 3000000, payableVnd: 3000000 }
      }]
    })),
    adjustments: jest.fn(async () => ({ items: [] })),
    overview: jest.fn(async () => ({ summary: { total: 1, prepared: 0, awaitingPaymentVnd: 3000000, pendingAdvances: 0 }, hasSimulatedDemo: true })),
    listContracts: jest.fn(async () => ({ items: [], page: 1, pageSize: 20, counts: { active: 0, ended: 0, all: 0 } }))
  };

  render(<EmployeePayrollAdminPage api={api} />);
  expect(await screen.findByText('Bao gồm hồ sơ lương mô phỏng đồ án')).toBeInTheDocument();

  render(<AdminPayStatement statement={{
    id: 'st-1', periodStart: '2026-11-01', periodEnd: '2026-12-01', dueAt: '2026-12-05',
    status: 'APPROVED', simulatedDemo: true, breakdown: { baseVnd: 3000000, payableVnd: 3000000 }
  }} />);
  expect(screen.getByText(/Dữ liệu mô phỏng đồ án/)).toBeInTheDocument();
});

test('EmployeePayrollAdminPage scopes simulated demo notice to advances vs statements accurately', async () => {
  const api = {
    advances: jest.fn(async () => ({
      hasSimulatedDemo: true,
      items: [{
        id: 'adv-1', employeeId: 'e'.repeat(24), employeeName: 'Nguyễn Minh Anh', employeeCode: 'PW001',
        amountVnd: 1000000, monthKey: '2026-11', settlementPeriod: '2026-12', status: 'SUBMITTED', simulatedDemo: true
      }]
    })),
    statements: jest.fn(async () => ({ hasSimulatedDemo: false, items: [] })),
    adjustments: jest.fn(async () => ({ items: [] })),
    overview: jest.fn(async () => ({ summary: { total: 0, prepared: 0, awaitingPaymentVnd: 0, pendingAdvances: 1 }, hasSimulatedDemo: false })),
    listContracts: jest.fn(async () => ({ items: [], page: 1, pageSize: 20, counts: { active: 0, ended: 0, all: 0 } }))
  };

  render(<EmployeePayrollAdminPage api={api} />);
  expect(await screen.findByText('Bao gồm đề nghị tạm ứng mô phỏng đồ án')).toBeInTheDocument();
  expect(screen.queryByText('Bao gồm hồ sơ lương mô phỏng đồ án')).toBeNull();
});

test('AdminProductRatingsPage tags simulated demo ratings while keeping real ratings unlabeled', async () => {
  const api = {
    listRatings: jest.fn(async () => ({
      data: {
        items: [
          {
            id: 'r-sim',
            submittedAt: '2026-12-05T01:00:00Z',
            productCode: 'SP-0001',
            productName: 'Thức ăn mẫu',
            orderCode: 'DH-SIM-01',
            customerName: 'Khách hàng mẫu',
            rating: 5,
            comment: 'Tốt',
            status: 'SHOWN',
            simulatedDemo: true
          },
          {
            id: 'r-real',
            submittedAt: '2026-12-05T02:00:00Z',
            productCode: 'SP-0001',
            productName: 'Thức ăn mẫu',
            orderCode: 'DH-REAL-01',
            customerName: 'Nguyễn Minh',
            rating: 5,
            comment: 'Rất hài lòng',
            status: 'SHOWN'
          }
        ],
        total: 2
      },
      meta: { page: { page: 1, limit: 20, total: 2 } }
    }))
  };

  render(<AdminProductRatingsPage api={api} />);
  expect(await screen.findByText('Khách hàng mẫu')).toBeInTheDocument();
  expect(screen.getAllByText('Dữ liệu mô phỏng đồ án')).toHaveLength(1);
});
