import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { ServiceListPage } from '../../src/pages/public/ServiceListPage.jsx';
import { ServiceDetailsPage } from '../../src/pages/public/ServiceDetailsPage.jsx';
import { normalizePublicCatalog } from '../../src/services/public-catalog-api.js';
import { apiErrorFeedback } from '../../src/utils/api-error-feedback.js';

jest.mock('../../src/hooks/usePhoneApp.js', () => ({ usePhoneApp: () => false }));

const missingDurationCatalog = normalizePublicCatalog({
  available: true,
  services: [
    {
      id: 'a'.repeat(24),
      code: 'home-missing-duration',
      name: 'Chăm sóc tại nhà thiếu thời lượng',
      description: 'Dịch vụ chăm sóc tại nhà đang chờ cấu hình thời lượng.',
      scope: 'Chăm sóc bé tại nhà',
      species: ['DOG', 'CAT'],
      price: { amountVnd: 120000, currency: 'VND', unitLabel: 'buổi' },
      policy: {
        version: 1,
        title: 'Điều khoản dịch vụ',
        body: 'Áp dụng theo bảng giá đã công bố.',
        effectiveAt: '2026-10-01T00:00:00Z'
      },
      details: {
        locations: ['HOME'],
        durationMinutes: null,
        preparation: [],
        exclusions: [],
        faq: []
      }
    }
  ]
});

function assertNoInternalCodes(container) {
  const text = container.textContent ?? '';
  expect(text).not.toMatch(/SERVICE_DURATION_REQUIRED|\bGBR-\d+|\bUC-\d+|\bMSG\d+/i);
}

test('ServiceListPage hides booking button and shows clear Vietnamese notice for home service missing duration', async () => {
  const loadCatalog = jest.fn(async () => ({ data: missingDurationCatalog, status: 200 }));
  const { container } = render(
    <MemoryRouter initialEntries={['/services']}>
      <ServiceListPage loadCatalog={loadCatalog} />
    </MemoryRouter>
  );

  expect(await screen.findByText('Chăm sóc tại nhà thiếu thời lượng')).toBeInTheDocument();
  expect(screen.getByText('Dịch vụ chưa cấu hình thời lượng mỗi buổi nên chưa thể đặt lịch.')).toBeInTheDocument();
  expect(screen.queryByRole('link', { name: /Đặt dịch vụ/i })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /Đặt dịch vụ/i })).not.toBeInTheDocument();
  assertNoInternalCodes(container);
});

test('ServiceDetailsPage hides booking button and shows clear Vietnamese notice for home service missing duration', async () => {
  const loadCatalog = jest.fn(async () => ({ data: missingDurationCatalog, status: 200 }));
  const { container } = render(
    <MemoryRouter initialEntries={['/services/' + 'a'.repeat(24)]}>
      <Routes>
        <Route path="/services/:serviceId" element={<ServiceDetailsPage loadCatalog={loadCatalog} />} />
      </Routes>
    </MemoryRouter>
  );

  expect(await screen.findByRole('heading', { name: 'Chăm sóc tại nhà thiếu thời lượng' })).toBeInTheDocument();
  expect(screen.getByText('Dịch vụ chưa cấu hình thời lượng mỗi buổi nên chưa thể đặt lịch.')).toBeInTheDocument();
  expect(screen.queryByRole('link', { name: /Đặt dịch vụ|Đặt tại nhà|Đặt lịch/i })).not.toBeInTheDocument();
  assertNoInternalCodes(container);
});

test('apiErrorFeedback maps 409 SERVICE_DURATION_REQUIRED to clear Vietnamese without internal codes', () => {
  const message = apiErrorFeedback({ status: 409, code: 'SERVICE_DURATION_REQUIRED' });
  expect(message).toBe('Dịch vụ chưa cấu hình thời lượng mỗi buổi nên chưa thể đặt lịch.');
  expect(message).not.toMatch(/SERVICE_DURATION_REQUIRED|\bGBR-\d+|\bUC-\d+|\bMSG\d+/i);
});
