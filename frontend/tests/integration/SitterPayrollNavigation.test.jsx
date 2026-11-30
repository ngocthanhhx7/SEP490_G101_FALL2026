import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Navigate, Route, Routes } from 'react-router-dom';
import { SessionProvider } from '../../src/contexts/SessionContext.jsx';
import { SitterDashboardPage } from '../../src/pages/sitter/SitterDashboardPage.jsx';
import { MobileSitterHome } from '../../src/pages/sitter/MobileSitterHome.jsx';
import { EmployeePayrollPage } from '../../src/pages/sitter/EmployeePayrollPage.jsx';

const dashboardApi = { read: async () => ({ data: { items: [], metrics: [], total: 0 } }) };
const payrollApi = { own: async () => ({ contracts: [], advances: [], statements: [] }) };
const adapter = { resolve: async () => ({
  status: 'authenticated',
  user: { id: 'synthetic-sitter', displayName: 'Sitter thử nghiệm', roles: ['PET_SITTER'] }
}) };

function renderDashboard(Dashboard) {
  return render(
    <MemoryRouter initialEntries={['/sitter']}>
      <SessionProvider adapter={adapter}>
        <Routes>
          <Route path="/sitter" element={<Dashboard api={dashboardApi} />} />
          <Route path="/sitter/earnings" element={<Navigate replace to="/sitter/payroll" />} />
          <Route path="/sitter/payroll" element={<EmployeePayrollPage api={payrollApi} />} />
        </Routes>
      </SessionProvider>
    </MemoryRouter>
  );
}

test.each([
  ['desktop', SitterDashboardPage, 'Truy cập nhanh'],
  ['mobile', MobileSitterHome, 'Công việc chăm sóc']
])('%s dashboard opens earnings and focuses the pay statement section when selected', async (_device, Dashboard, navigation) => {
  const dashboard = renderDashboard(Dashboard);
  const links = within(await screen.findByRole('navigation', { name: navigation }));
  const earnings = links.getByRole('link', { name: 'Thu nhập', exact: true });
  if (_device === 'desktop') expect(links.getByRole('link', { name: 'Lương và tạm ứng' })).toBeVisible();
  fireEvent.click(earnings);
  expect(await screen.findByRole('heading', { name: 'Hợp đồng hiện tại' })).toBeVisible();
  dashboard.unmount();

  renderDashboard(Dashboard);
  const dashboardLinks = within(await screen.findByRole('navigation', { name: navigation }));
  fireEvent.click(dashboardLinks.getByRole('link', { name: 'Phiếu lương', exact: true }));
  expect(await screen.findByRole('heading', { name: 'Phiếu lương', exact: true })).toHaveFocus();
});
