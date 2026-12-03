import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ServiceAreasPage } from '../../src/pages/public/ServiceAreasPage.jsx';
import { ServicePoliciesPage } from '../../src/pages/public/ServicePoliciesPage.jsx';

const description = 'Khu vực đã mở phục vụ. Lịch cụ thể còn phụ thuộc địa chỉ và người chăm sóc đủ điều kiện.';
const names = [
  'Phường Ba Đình', 'Phường Ngọc Hà', 'Phường Giảng Võ',
  'Phường Hoàn Kiếm', 'Phường Hồng Hà', 'Phường Hoàng Mai',
  'Phường Láng', 'Phường Bạch Mai', 'Phường Dịch Vọng',
  'Phường Định Công', 'Phường Tân Mai'
];
const loadAreas = async () => ({
  data: {
    available: true,
    areas: names.map((name, index) => ({ id: String(index), name, description }))
  }
});

const fullPolicy = {
  noticeHours: 2,
  maxSpanDays: 30,
  maxVisits: 60,
  freeCancellationHours: 24,
  cancellationFeePercent: 30,
  paymentWindowMinutes: 15
};

const publishedResponsibility = {
  slug: 'booking',
  versionId: 'booking-responsibility-2026-12-01-v1',
  status: 'APPROVED',
  title: 'Chính sách trách nhiệm',
  purpose: 'Phạm vi trách nhiệm của Paw World và nghĩa vụ của khách khi đặt lịch.',
  effectiveAt: '2026-12-01T00:00:00.000Z',
  approvedAt: '2026-12-01T00:00:00.000Z',
  approvedBy: 'Admin Paw World',
  expiresAt: null,
  sourceRef: 'doc/requirements/booking-responsibility-policy-v1.md',
  contentHash: 'hash-responsibility-v1',
  sections: [
    {
      heading: 'Paw World chịu trách nhiệm',
      paragraphs: ['Paw World thực hiện đúng phạm vi dịch vụ đã xác nhận và báo khi có sự cố.']
    },
    {
      heading: 'Giới hạn dịch vụ',
      paragraphs: ['Paw World không cho uống thuốc, không điều trị và không nhận ở lại qua đêm.']
    }
  ]
};

const originalFetch = globalThis.fetch;

afterEach(() => { globalThis.fetch = originalFetch; });

async function searchFor(query) {
  render(<MemoryRouter><ServiceAreasPage loadAreas={loadAreas} /></MemoryRouter>);
  await screen.findByRole('heading', { name: 'Phường Ba Đình' });
  fireEvent.change(screen.getByRole('searchbox', { name: 'Tìm khu vực' }), { target: { value: query } });
  return names.filter(name => screen.queryByRole('heading', { name }));
}

test.each([
  ['á', ['Phường Láng']],
  ['Á', ['Phường Láng']],
  ['a\u0301', ['Phường Láng']],
  ['a', ['Phường Ba Đình', 'Phường Hoàng Mai', 'Phường Bạch Mai', 'Phường Tân Mai']],
  ['à', ['Phường Ngọc Hà', 'Phường Hoàn Kiếm', 'Phường Hồng Hà', 'Phường Hoàng Mai']],
  ['ạ', ['Phường Bạch Mai']],
  ['ả', ['Phường Giảng Võ']],
  ['đ', ['Phường Ba Đình', 'Phường Định Công']],
  ['d', ['Phường Dịch Vọng']],
  ['Ba Đình', ['Phường Ba Đình']],
  ['PHƯỜNG  BA   ĐÌNH', ['Phường Ba Đình']],
  ['đình', ['Phường Ba Đình']],
  ['Võ giảng', ['Phường Giảng Võ']],
  ['ba dinh', []],
  ['vo giang', []],
  ['ngioc ha', []],
  ['giagn vo', []],
  ['Khu vực đã mở phục vụ', []],
  ['xzyq123', []]
])('service area search for %s returns matching area names', async (query, expected) => {
  expect(await searchFor(query)).toEqual(expected);
  if (expected.length === 0) expect(screen.getByText('Chưa tìm thấy khu vực khớp với từ khóa.')).toBeVisible();
});

test('service areas page renders only open area names without repeated boilerplate descriptions', async () => {
  render(<MemoryRouter><ServiceAreasPage loadAreas={loadAreas} /></MemoryRouter>);
  await screen.findByRole('heading', { name: 'Phường Ba Đình' });
  expect(screen.queryByText(description)).not.toBeInTheDocument();
  expect(screen.queryByText(/Khu vực đã mở phục vụ/)).not.toBeInTheDocument();
  expect(screen.getAllByRole('heading', { level: 3 }).map(item => item.textContent)).toEqual(names);
});

test('clearing area search restores the complete published list', async () => {
  await searchFor('Ba Đình');
  fireEvent.change(screen.getByRole('searchbox', { name: 'Tìm khu vực' }), { target: { value: '' } });
  expect(screen.getAllByRole('heading', { level: 3 }).filter(item => names.includes(item.textContent))).toHaveLength(names.length);
});

const apiResponse = (data, status = 200) => ({
  ok: status < 400,
  status,
  json: async () => ({ data, meta: { schemaVersion: 1 } })
});

function mockPolicyFetch({ policyResponses, publicPolicies = [publishedResponsibility] }) {
  let policyCalls = 0;
  return jest.fn(async (url) => {
    if (url === '/api/v1/service-areas/booking-policy') {
      const next = policyResponses[Math.min(policyCalls, policyResponses.length - 1)];
      policyCalls += 1;
      return typeof next === 'function' ? next() : next;
    }
    if (url === '/api/v1/public/public-policies') {
      return typeof publicPolicies === 'function'
        ? publicPolicies()
        : apiResponse(publicPolicies);
    }
    throw new Error('Unexpected fetch URL: ' + url);
  });
}

test('shows the five R3 policy blocks with API values, reads responsibility text from API, omits service cards and links to services', async () => {
  globalThis.fetch = mockPolicyFetch({
    policyResponses: [apiResponse({
      noticeHours: 5,
      maxSpanDays: 21,
      maxVisits: 40,
      freeCancellationHours: 12,
      cancellationFeePercent: 25,
      paymentWindowMinutes: 17
    })]
  });
  render(<MemoryRouter><ServicePoliciesPage /></MemoryRouter>);

  const rules = within(screen.getByRole('region', { name: 'Quy định đặt lịch' }));
  expect(await rules.findByText(/Đặt trước ít nhất 5 giờ\. Một lịch đặt có tối đa 40 buổi và kéo dài tối đa 21 ngày, tính từ buổi đầu đến buổi cuối\./)).toBeVisible();
  expect(rules.getAllByRole('heading', { level: 3 }).map(heading => heading.textContent)).toEqual([
    'Thời hạn đặt lịch',
    'Chính sách huỷ',
    'Thanh toán',
    'Chính sách hoàn tiền',
    'Chính sách trách nhiệm'
  ]);
  expect(rules.getByText(/Huỷ miễn phí khi còn từ 12 giờ trở lên trước buổi, hoặc khi chưa có pet sitter nhận buổi\./)).toBeVisible();
  expect(rules.getByText(/Huỷ muộn hơn mất 25% giá buổi đó, tính trước giảm giá\./)).toBeVisible();
  expect(rules.getByText(/Mất 25% giá buổi, tính trước giảm giá, khi pet sitter không vào được nhà do phía khách\./)).toBeVisible();
  expect(rules.getByText(/Lịch đặt được trả qua payOS ngay khi đặt, trong 17 phút\. Quá hạn mà payOS xác nhận chưa trả thì lịch không được giữ nữa\./)).toBeVisible();
  expect(rules.getByText(/Kế toán Paw World chuyển khoản hoàn tiền ngoài hệ thống\./)).toBeVisible();
  expect(await rules.findByRole('heading', { level: 4, name: 'Paw World chịu trách nhiệm' })).toBeVisible();
  expect(rules.getByText(/Paw World thực hiện đúng phạm vi dịch vụ đã xác nhận/)).toBeVisible();
  expect(rules.getByText(/không nhận ở lại qua đêm/)).toBeVisible();

  expect(screen.queryByRole('region', { name: 'Chính sách theo từng dịch vụ' })).not.toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Xem danh sách dịch vụ' })).toHaveAttribute('href', '/services');
  expect(globalThis.fetch.mock.calls.map(([url]) => url)).toEqual(
    expect.arrayContaining(['/api/v1/service-areas/booking-policy', '/api/v1/public/public-policies'])
  );
  expect(globalThis.fetch.mock.calls.some(([url]) => url === '/api/v1/services')).toBe(false);
});

test('shows fallback message when booking responsibility policy is not yet published', async () => {
  globalThis.fetch = mockPolicyFetch({
    policyResponses: [apiResponse(fullPolicy)],
    publicPolicies: []
  });
  render(<MemoryRouter><ServicePoliciesPage /></MemoryRouter>);

  const rules = within(screen.getByRole('region', { name: 'Quy định đặt lịch' }));
  expect(await rules.findByText(/Đặt trước ít nhất 2 giờ/)).toBeVisible();
  expect(await rules.findByText('Chính sách đang được cập nhật.')).toBeVisible();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

test('shows the effective one-minute demo notice and payment window', async () => {
  globalThis.fetch = mockPolicyFetch({
    policyResponses: [apiResponse({ ...fullPolicy, noticeMinutes: 1, paymentWindowMinutes: 1 })]
  });
  render(<MemoryRouter><ServicePoliciesPage /></MemoryRouter>);
  expect(await screen.findByText(/Đặt trước ít nhất 1 phút/)).toBeVisible();
  expect(screen.getByText(/trong 1 phút\./)).toBeVisible();
});

test('policy failure displays standard error with retry without publishing hidden defaults and recovers with API values', async () => {
  const fetchMock = mockPolicyFetch({
    policyResponses: [
      apiResponse(null, 503),
      apiResponse({ ...fullPolicy, noticeHours: 8, maxSpanDays: 7, maxVisits: 45, freeCancellationHours: 18, cancellationFeePercent: 20, paymentWindowMinutes: 10 })
    ]
  });
  globalThis.fetch = fetchMock;
  render(<MemoryRouter><ServicePoliciesPage /></MemoryRouter>);
  const rules = within(screen.getByRole('region', { name: 'Quy định đặt lịch' }));

  expect(await rules.findByRole('alert')).toHaveTextContent(/Chưa tải được thông tin|hệ thống đang bận|tạm thời/i);
  expect(rules.queryByText(/2 giờ|60 buổi|30 ngày|24 giờ|30%|15 phút/)).not.toBeInTheDocument();
  expect(rules.queryByRole('heading', { name: 'Thời hạn đặt lịch' })).not.toBeInTheDocument();

  fireEvent.click(rules.getByRole('button', { name: 'Thử lại' }));
  expect(await rules.findByText(/Đặt trước ít nhất 8 giờ\. Một lịch đặt có tối đa 45 buổi và kéo dài tối đa 7 ngày/)).toBeVisible();
  expect(rules.getByText(/từ 18 giờ trở lên/)).toBeVisible();
  expect(rules.getByText(/mất 20% giá buổi/)).toBeVisible();
  expect(rules.getByText(/trong 10 phút/)).toBeVisible();
  expect(rules.queryByRole('alert')).not.toBeInTheDocument();
});

test.each([
  ['missing noticeHours', { ...fullPolicy, noticeHours: undefined }],
  ['missing maxSpanDays', { ...fullPolicy, maxSpanDays: undefined }],
  ['missing maxVisits', { ...fullPolicy, maxVisits: undefined }],
  ['missing freeCancellationHours', { ...fullPolicy, freeCancellationHours: undefined }],
  ['missing cancellationFeePercent', { ...fullPolicy, cancellationFeePercent: undefined }],
  ['missing paymentWindowMinutes', { ...fullPolicy, paymentWindowMinutes: undefined }],
  ['nonpositive noticeHours', { ...fullPolicy, noticeHours: 0 }],
  ['nonnumeric noticeHours', { ...fullPolicy, noticeHours: '8' }]
])('treats a booking policy response with %s as unavailable without hidden defaults', async (_description, data) => {
  globalThis.fetch = mockPolicyFetch({ policyResponses: [apiResponse(data)] });
  render(<MemoryRouter><ServicePoliciesPage /></MemoryRouter>);
  const rules = within(screen.getByRole('region', { name: 'Quy định đặt lịch' }));
  expect(await rules.findByRole('alert')).toBeVisible();
  expect(rules.queryByText(/Đặt trước ít nhất|60 buổi|24 giờ|30%|15 phút/)).not.toBeInTheDocument();
  expect(rules.getByRole('button', { name: 'Thử lại' })).toBeVisible();
});

test('shows loading state while policy request is in flight and renders once resolved', async () => {
  let resolvePolicy;
  globalThis.fetch = mockPolicyFetch({
    policyResponses: [() => new Promise(resolve => { resolvePolicy = resolve; })]
  });
  render(<MemoryRouter><ServicePoliciesPage /></MemoryRouter>);
  const rules = within(screen.getByRole('region', { name: 'Quy định đặt lịch' }));

  expect(rules.getByRole('status')).toHaveTextContent('Đang tải thông tin dịch vụ');
  expect(rules.queryByText(/Đặt trước ít nhất|60 buổi|24 giờ|30%|15 phút/)).not.toBeInTheDocument();
  await waitFor(() => expect(resolvePolicy).toEqual(expect.any(Function)));
  resolvePolicy(apiResponse({ ...fullPolicy, noticeHours: 8, maxSpanDays: 7 }));
  expect(await rules.findByText(/Đặt trước ít nhất 8 giờ\. Một lịch đặt có tối đa 60 buổi và kéo dài tối đa 7 ngày/)).toBeVisible();
});

test('an accepted but unfinished policy response offers retry without publishing limits', async () => {
  globalThis.fetch = mockPolicyFetch({ policyResponses: [apiResponse(fullPolicy, 202)] });
  render(<MemoryRouter><ServicePoliciesPage /></MemoryRouter>);
  const rules = within(screen.getByRole('region', { name: 'Quy định đặt lịch' }));
  expect(await rules.findByText(/đang được xác nhận/)).toBeVisible();
  expect(rules.queryByText(/Đặt trước ít nhất|60 buổi|24 giờ|30%|15 phút/)).not.toBeInTheDocument();
  expect(rules.getByRole('button', { name: 'Thử lại' })).toBeVisible();
});
