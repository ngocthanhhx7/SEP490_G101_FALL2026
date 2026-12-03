import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { CustomerDashboardPage } from '../../src/pages/customer/CustomerDashboardPage.jsx';
import { MobileCareHome } from '../../src/pages/customer/MobileCareHome.jsx';

jest.mock('../../src/contexts/SessionContext.jsx', () => ({
  useSession: () => ({ status: 'authenticated', user: { id: 'customer', displayName: 'Khách', roles: ['CUSTOMER'] } })
}));

const visit = { id: 'a'.repeat(24), startsAt: '2026-11-30T02:00:00Z', serviceName: 'Buổi chăm sóc thử' };
const notice = 'Người chăm sóc chưa check-in và buổi đã quá giờ hẹn.';
const groomingApi = { listAppointments: async () => ({ data: { items: [] } }) };
const loadCatalog = async () => ({ data: { available: true, services: [] } });

describe.each([
  ['desktop', CustomerDashboardPage, { ASSIGNED: 'Đã có người chăm sóc', IN_PROGRESS: 'Đang chăm sóc' }],
  ['mobile', MobileCareHome, { ASSIGNED: 'Đã phân công', IN_PROGRESS: 'Đang chăm sóc' }]
])('UC-33 %s Dashboard', (_layout, Dashboard, labels) => {
  test.each([['ASSIGNED', true], ['ASSIGNED', false], ['IN_PROGRESS', false]])(
    'shows the server notice for state %s and late=%s', async (state, late) => {
      const api = { read: async () => ({ data: { metrics: [], nextCursor: null, items: [{ ...visit, state, late }] } }) };
      render(<MemoryRouter><Dashboard api={api} groomingApi={groomingApi} loadCatalog={loadCatalog} /></MemoryRouter>);
      expect(await screen.findAllByText(labels[state])).not.toHaveLength(0);
      if (late) expect(screen.getByText(notice)).toBeVisible();
      else expect(screen.queryByText(notice)).not.toBeInTheDocument();
    }
  );
});
