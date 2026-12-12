export const DEFAULT_HANOI_SERVICE_BOUNDS = Object.freeze([105.15, 20.45, 106.15, 21.55]);

const NON_HANOI_PROVINCE_PATTERNS = [
  /(?:đắk lắk|dak lak|daklak|buôn ma thuột|buon ma thuot)/iu,
  /(?:thành phố hồ chí minh|tp\.?\s*hcm|tphcm|sài gòn|sai gon)/iu,
  /(?:đà nẵng|da nang)/iu,
  /(?:hải phòng|hai phong)/iu,
  /(?:cần thơ|can tho)/iu,
  /(?:khánh hòa|khanh hoa|nha trang)/iu,
  /(?:lâm đồng|lam dong|đà lạt|da lat)/iu,
  /(?:bình dương|binh duong)/iu,
  /(?:đồng nai|dong nai|biên hòa|bien hoa)/iu,
  /(?:bà rịa|ba ria|vũng tàu|vung tau)/iu,
  /(?:thừa thiên huế|thua thien hue|thành phố huế)/iu,
  /(?:nghệ an|nghe an|thành phố vinh)/iu,
  /(?:thanh hóa|thanh hoa)/iu,
  /(?:quảng ninh|quang ninh|hạ long|ha long)/iu,
  /(?:bắc ninh|bac ninh)/iu,
  /(?:bắc giang|bac giang)/iu,
  /(?:hưng yên|hung yen)/iu,
  /(?:vĩnh phúc|vinh phuc)/iu,
  /(?:thái nguyên|thai nguyen)/iu,
  /(?:ninh bình|ninh binh)/iu,
  /(?:nam định|nam dinh)/iu,
  /(?:hải dương|hai duong)/iu,
  /(?:quảng nam|quang nam|hội an|hoi an)/iu,
  /(?:bình định|binh dinh|quy nhơn|quy nhon)/iu,
  /(?:gia lai|pleiku)/iu,
  /(?:lào cai|lao cai|sa pa|sapa)/iu,
  /(?:kiên giang|kien giang|phú quốc|phu quoc)/iu,
  /(?:tiền giang|tien giang|long an|bến tre|ben tre|an giang|đồng tháp|dong thap|cà mau|ca mau)/iu
];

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

export function hasAddressProvinceContradiction(location, areaCode) {
  if (!isHanoiAreaCode(areaCode) || typeof location !== 'string' || !location.trim()) {
    return false;
  }
  const normalized = location.normalize('NFC').toLowerCase();
  if (normalized.includes('hà nội') || normalized.includes('ha noi')) {
    return false;
  }
  return NON_HANOI_PROVINCE_PATTERNS.some(pattern => pattern.test(normalized));
}

export function isAddressWithinOperationalCoverage(address, bounds = DEFAULT_HANOI_SERVICE_BOUNDS) {
  const coordinates = address?.point?.coordinates ?? address?.coordinates;
  return isCoordinateInServiceArea(coordinates, address?.areaCode, bounds)
    && !hasAddressProvinceContradiction(address?.location, address?.areaCode);
}
