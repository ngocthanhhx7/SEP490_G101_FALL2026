import {
  filterNavigationItems,
  findActiveGroupId,
  groupNavigationItems,
  isNavigationItemActive,
  matchesNavigationItem,
  normalizeSearchText,
} from '../../src/utils/navigation-search.js';

const adminSample = [
  {
    label: 'Tổng quan',
    to: '/admin/dashboard',
    standalone: true,
    icon: 'dashboard',
    keywords: ['dashboard', 'bao cao'],
    end: true,
  },
  {
    label: 'Dịch vụ và giá',
    to: '/admin/services',
    group: 'Dịch vụ',
    groupId: 'services',
    groupIcon: 'services',
    keywords: ['bang gia', 'spa'],
  },
  {
    label: 'Phạm vi phục vụ',
    to: '/admin/service-areas',
    group: 'Dịch vụ',
    groupId: 'services',
    groupIcon: 'services',
    keywords: ['khu vuc', 'ban do'],
  },
  {
    label: 'Cấu hình hệ thống',
    to: '/admin/system-settings',
    group: 'Hệ thống',
    groupId: 'system',
    groupIcon: 'system',
    keywords: ['phi don thu', 'hien thi dich vu', 'bao loi'],
  },
  {
    label: 'Người chăm sóc',
    to: '/admin/sitters',
    group: 'Nhân sự & người dùng',
    groupId: 'people',
    groupIcon: 'people',
    end: false,
  },
];

test('normalizeSearchText strips Vietnamese diacritics including đ/Đ', () => {
  expect(normalizeSearchText('  Cấu hình ĐÓN thú  ')).toBe('cau hinh don thu');
  expect(normalizeSearchText('Điều phối ca & Xử lý spa')).toBe('dieu phoi ca & xu ly spa');
  expect(normalizeSearchText(null)).toBe('');
});

test('matchesNavigationItem and filterNavigationItems support diacritic-insensitive label, group, and keyword search', () => {
  expect(filterNavigationItems(adminSample, '')).toHaveLength(adminSample.length);
  expect(filterNavigationItems(adminSample, 'cau hinh').map((i) => i.to)).toEqual(['/admin/system-settings']);
  expect(filterNavigationItems(adminSample, 'phi don').map((i) => i.to)).toEqual(['/admin/system-settings']);
  expect(filterNavigationItems(adminSample, 'DỊCH VỤ').map((i) => i.to)).toEqual([
    '/admin/services',
    '/admin/service-areas',
    '/admin/system-settings',
  ]);
  expect(matchesNavigationItem(adminSample[2], 'khu vuc')).toBe(true);
  expect(filterNavigationItems(adminSample, 'khongton_tai')).toEqual([]);
});

test('groupNavigationItems separates standalone destinations and groups items in order', () => {
  const { standaloneItems, groups } = groupNavigationItems(adminSample);
  expect(standaloneItems.map((i) => i.to)).toEqual(['/admin/dashboard']);
  expect(groups.map((g) => ({ id: g.id, label: g.label, icon: g.icon, count: g.items.length }))).toEqual([
    { id: 'services', label: 'Dịch vụ', icon: 'services', count: 2 },
    { id: 'system', label: 'Hệ thống', icon: 'system', count: 1 },
    { id: 'people', label: 'Nhân sự & người dùng', icon: 'people', count: 1 },
  ]);
});

test('isNavigationItemActive and findActiveGroupId resolve exact and detail subroutes accurately', () => {
  const { groups } = groupNavigationItems(adminSample);
  expect(isNavigationItemActive(adminSample[0], '/admin/dashboard')).toBe(true);
  expect(isNavigationItemActive(adminSample[0], '/admin/dashboard/extra')).toBe(false);
  expect(isNavigationItemActive(adminSample[4], '/admin/sitters/665f1c0e2b7d4a0012345678')).toBe(true);

  expect(findActiveGroupId(groups, '/admin/dashboard')).toBeNull();
  expect(findActiveGroupId(groups, '/admin/system-settings')).toBe('system');
  expect(findActiveGroupId(groups, '/admin/sitters/665f1c0e2b7d4a0012345678')).toBe('people');
});
