export const DEFAULT_HANOI_SERVICE_BOUNDS = Object.freeze([105.15, 20.45, 106.15, 21.55]);

function isHanoiAreaCode(areaCode) {
  if (typeof areaCode !== 'string') return false;
  return areaCode === 'CITY_HANOI'
    || areaCode.startsWith('DISTRICT_')
    || areaCode.startsWith('HANOI_')
    || areaCode.startsWith('HN_');
}

export function isCoordinateInServiceArea(coordinates, areaCode, bounds = DEFAULT_HANOI_SERVICE_BOUNDS) {
  if (!Array.isArray(coordinates) || coordinates.length !== 2 || !coordinates.every(Number.isFinite)) {
    return false;
  }
  const [lng, lat] = coordinates;
  if (lng < -180 || lng > 180 || lat < -90 || lat > 90) {
    return false;
  }
  if (!isHanoiAreaCode(areaCode)) {
    return true;
  }
  const [west, south, east, north] = bounds;
  return lng >= west && lng <= east && lat >= south && lat <= north;
}

export function isAddressWithinOperationalCoverage(address, bounds = DEFAULT_HANOI_SERVICE_BOUNDS) {
  const coordinates = address?.point?.coordinates ?? address?.coordinates;
  return isCoordinateInServiceArea(coordinates, address?.areaCode, bounds);
}
