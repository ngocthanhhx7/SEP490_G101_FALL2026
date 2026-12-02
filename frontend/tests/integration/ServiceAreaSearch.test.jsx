import { fireEvent, render, screen, within } from '@testing-library/react';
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
const loadAreas = async () => ({ data: { available: true,
  areas: names.map((name, index) => ({ id: String(index), name, description })) } });
const loadCatalog = async () => ({ data: { available: false, services: [] } });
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

test('clearing area search restores the complete published list', async () => {
  await searchFor('Ba Đình');
  fireEvent.change(screen.getByRole('searchbox', { name: 'Tìm khu vực' }), { target: { value: '' } });
  expect(screen.getAllByRole('heading', { level: 3 }).filter(item => names.includes(item.textContent))).toHaveLength(names.length);
});

test('shows the five R3 policy blocks with configured values and per-field defaults', async () => {
  const loadPolicy = async () => ({ data: { noticeHours: 5, maxSpanDays: 21, paymentWindowMinutes: 17 } });
  render(<MemoryRouter><ServicePoliciesPage loadCatalog={loadCatalog} loadPolicy={loadPolicy} /></MemoryRouter>);
  await screen.findByText(/ít nhất 5 giờ/);
  const rules = within(screen.getByRole('region', { name: 'Quy định đặt lịch' }));
  expect(rules.getAllByRole('heading', { level: 3 }).map(heading => heading.textContent)).toEqual([
    'Thời hạn đặt lịch', 'Chính sách huỷ', 'Thanh toán', 'Chính sách hoàn tiền', 'Chính sách trách nhiệm'
  ]);
  expect(rules.getByText(/tối đa 60 buổi.*tối đa 21 ngày/)).toBeVisible();
  expect(rules.getByText(/24 giờ/)).toBeVisible();
  expect(rules.getAllByText(/30%.*giá buổi/)).toHaveLength(2);
  expect(rules.getByText(/trong vòng 17 phút/)).toBeVisible();
  expect(rules.getByText(/payOS xác nhận chưa thanh toán/)).toBeVisible();
  expect(rules.getByText(/chuyển khoản ngoài PWC/)).toBeVisible();
  expect(rules.getByText(/qua đêm/)).toBeVisible();
});

test('shows the effective one-minute demo notice and payment window', async () => {
  const loadPolicy = async () => ({ data: { noticeHours: 2, noticeMinutes: 1,
    maxSpanDays: 30, paymentWindowMinutes: 1 } });
  render(<MemoryRouter><ServicePoliciesPage loadCatalog={loadCatalog} loadPolicy={loadPolicy} /></MemoryRouter>);
  expect(await screen.findByText(/Đặt trước ít nhất 1 phút/)).toBeVisible();
  expect(screen.getByText(/trong vòng 1 phút/)).toBeVisible();
});

const policyResponse = (data, status = 200) => ({
  ok: status < 400,
  status,
  json: async () => ({ data, meta: { schemaVersion: 1 } })
});

function renderPolicyRequests(fetchPolicy) {
  globalThis.fetch = fetchPolicy;
  render(<MemoryRouter><ServicePoliciesPage loadCatalog={loadCatalog} /></MemoryRouter>);
  return within(screen.getByRole('region', { name: 'Quy định đặt lịch' }));
}

const policyError = 'Chưa tải được thời hạn đặt lịch. Vui lòng thử lại.';

test('policy failure displays retry without publishing defaults and recovers with the configured limits', async () => {
  const fetchPolicy = jest.fn()
    .mockResolvedValueOnce(policyResponse(null, 503))
    .mockResolvedValueOnce(policyResponse({ noticeHours: 8, maxSpanDays: 7 }));
  const rules = renderPolicyRequests(fetchPolicy);

  expect(await rules.findByRole('alert')).toHaveTextContent(policyError);
  expect(rules.queryByText(/2 giờ|30 ngày/)).not.toBeInTheDocument();
  expect(screen.queryByRole('searchbox', { name: 'Tìm khu vực' })).not.toBeInTheDocument();
  expect(rules.getByText(/24 giờ/)).toBeVisible();
  expect(rules.getByText(/15 phút/)).toBeVisible();
  expect(rules.getByRole('heading', { name: 'Chính sách hoàn tiền' })).toBeVisible();
  expect(rules.getByRole('heading', { name: 'Chính sách trách nhiệm' })).toBeVisible();

  fireEvent.click(rules.getByRole('button', { name: 'Thử lại' }));
  expect(await rules.findByText(/ít nhất 8 giờ.*tối đa 60 buổi.*tối đa 7 ngày/)).toBeVisible();
  expect(rules.queryByRole('alert')).not.toBeInTheDocument();
  expect(fetchPolicy.mock.calls.map(([url]) => url)).toEqual(Array(2).fill('/api/v1/service-areas/booking-policy'));
});

test.each([
  ['missing notice', { maxSpanDays: 7 }],
  ['missing span', { noticeHours: 8 }],
  ['nonpositive notice', { noticeHours: 0, maxSpanDays: 7 }],
  ['nonpositive span', { noticeHours: 8, maxSpanDays: -7 }],
  ['nonnumeric notice', { noticeHours: '8', maxSpanDays: 7 }]
])('treats a policy response with %s as unavailable', async (_description, data) => {
  const rules = renderPolicyRequests(jest.fn().mockResolvedValue(policyResponse(data)));
  expect(await rules.findByRole('alert')).toHaveTextContent(policyError);
  expect(rules.queryByText(/Đặt trước ít nhất/)).not.toBeInTheDocument();
  expect(rules.getByRole('button', { name: 'Thử lại' })).toBeVisible();
});

test('shows a waiting frame without booking limits while a request is in flight', async () => {
  let resolvePolicy;
  const fetchPolicy = jest.fn(() => new Promise(resolve => { resolvePolicy = resolve; }));
  const rules = renderPolicyRequests(fetchPolicy);

  expect(rules.getByRole('status')).toHaveTextContent('Đang tải thời hạn đặt lịch');
  expect(rules.queryByText(/Đặt trước ít nhất|60 buổi/)).not.toBeInTheDocument();
  await screen.findByRole('heading', { name: 'Chưa có chính sách được công bố' });
  resolvePolicy(policyResponse({ noticeHours: 8, maxSpanDays: 7 }));
  expect(await rules.findByText(/ít nhất 8 giờ.*tối đa 7 ngày/)).toBeVisible();
});

test('an accepted but unfinished policy response offers retry without publishing limits', async () => {
  const rules = renderPolicyRequests(jest.fn().mockResolvedValue(policyResponse({ noticeHours: 8, maxSpanDays: 7 }, 202)));
  expect(await rules.findByRole('alert')).toHaveTextContent(policyError);
  expect(rules.queryByText(/Đặt trước ít nhất/)).not.toBeInTheDocument();
  expect(rules.getByRole('button', { name: 'Thử lại' })).toBeVisible();
});
