import { describe, expect, test } from '@jest/globals';
import { profileAreaLabels, sitterAreaLabel } from '../../src/utils/sitter-area-label.js';

test('keeps readable profile areas and hides raw codes', () => {
  expect(profileAreaLabels(['Hà Nội', 'COMMUNE_00004', 'DISTRICT_TAY_HO']))
    .toEqual(['Hà Nội', 'Chưa rõ khu vực', 'Khu vực Tây Hồ']);
});

describe('sitterAreaLabel', () => {
  test('prefers a distinct human-readable areaLabel from the API', () => {
    expect(sitterAreaLabel({ areaCode: 'WARD_00295', areaLabel: 'Phường Bạch Mai, Hà Nội' })).toBe('Phường Bạch Mai, Hà Nội');
  });

  test('resolves legacy district and city codes when areaLabel is missing or raw', () => {
    expect(sitterAreaLabel({ areaCode: 'DISTRICT_HAI_BA_TRUNG', areaLabel: 'DISTRICT_HAI_BA_TRUNG' })).toBe('Khu vực Hai Bà Trưng');
    expect(sitterAreaLabel({ areaCode: 'DISTRICT_HAI_BA_TRUNG' })).toBe('Khu vực Hai Bà Trưng');
    expect(sitterAreaLabel({ areaCode: 'DISTRICT_THANH_XUAN' })).toBe('Khu vực Thanh Xuân');
    expect(sitterAreaLabel({ areaCode: 'CITY_HANOI' })).toBe('Hà Nội');
  });

  test('falls back to a neutral Vietnamese label for unknown raw codes', () => {
    expect(sitterAreaLabel({ areaCode: 'UNKNOWN_ZONE', areaLabel: 'UNKNOWN_ZONE' })).toBe('Chưa rõ khu vực');
    expect(sitterAreaLabel({ areaLabel: 'COMMUNE_00004' })).toBe('Chưa rõ khu vực');
    expect(sitterAreaLabel({})).toBe('Chưa rõ khu vực');
  });
});
