import { expect, test } from '@jest/globals';
import {
  DEFAULT_HANOI_SERVICE_BOUNDS,
  isAddressWithinOperationalCoverage,
  isCoordinateInServiceArea
} from '../../src/utils/service-area-bounds.js';

test('GBR-10: Hanoi streets named after other provinces are never rejected by address text', () => {
  const hanoiCoords = [105.852, 21.015];
  expect(isAddressWithinOperationalCoverage({
    location: '12 phố Huế, Hai Bà Trưng',
    areaCode: 'DISTRICT_HAI_BA_TRUNG',
    point: { type: 'Point', coordinates: hanoiCoords }
  })).toBe(true);
  expect(isAddressWithinOperationalCoverage({
    location: '12 phố Hải Phòng',
    areaCode: 'DISTRICT_HAI_BA_TRUNG',
    point: { type: 'Point', coordinates: hanoiCoords }
  })).toBe(true);
});

test('GBR-10: coordinate bounds detect corrupted coordinates without matching street text', () => {
  expect(isCoordinateInServiceArea([NaN, 21.01], 'DISTRICT_HAI_BA_TRUNG')).toBe(false);
  expect(isCoordinateInServiceArea([999, 21.01], 'DISTRICT_HAI_BA_TRUNG')).toBe(false);
  expect(isCoordinateInServiceArea([108.0378, 12.6667], 'HANOI_CAU_GIAY', DEFAULT_HANOI_SERVICE_BOUNDS)).toBe(false);
  expect(isCoordinateInServiceArea([108.0378, 12.6667], 'COMMUNE_00001')).toBe(true);
});
