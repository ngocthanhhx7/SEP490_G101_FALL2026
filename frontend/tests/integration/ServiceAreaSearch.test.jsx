import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ServiceAreasPage } from '../../src/pages/public/ServiceAreasPage.jsx';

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

async function searchFor(query) {
  render(<MemoryRouter><ServiceAreasPage loadAreas={loadAreas} loadCatalog={loadCatalog} /></MemoryRouter>);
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
  render(<MemoryRouter><ServiceAreasPage loadAreas={loadAreas} loadCatalog={loadCatalog} loadPolicy={loadPolicy} /></MemoryRouter>);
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
