function normalizedText(value) {
  return String(value ?? '').normalize('NFC').trim().toLocaleLowerCase('vi');
}

const OTHER_PROVINCE_TOKENS = [
  'đắk lắk', 'dak lak', 'buôn ma thuột', 'buon ma thuot',
  'hồ chí minh', 'ho chi minh', 'tp.hcm', 'tphcm', 'sài gòn',
  'đà nẵng', 'da nang', 'hải phòng', 'hai phong', 'cần thơ', 'can tho',
  'huế', 'hue', 'nha trang', 'khánh hòa', 'đà lạt', 'lâm đồng',
  'bình dương', 'đồng nai', 'nghệ an', 'vinh', 'thanh hóa', 'quảng ninh'
];

export function formatBookingAddress({ label = '', location = '', areaName = '', areaLabel = '', locationType = '' } = {}) {
  const cleanLabel = typeof label === 'string' ? label.trim() : '';
  const cleanLocation = typeof location === 'string' ? location.trim() : '';
  const cleanArea = typeof (areaLabel || areaName) === 'string' ? (areaLabel || areaName).trim() : '';
  if (!cleanLocation) {
    if (!cleanLabel) return cleanArea;
    return cleanArea && locationType !== 'FACILITY' ? `${cleanLabel} — ${cleanArea}` : cleanLabel;
  }
  const fullLocation = cleanLabel && !normalizedText(cleanLocation).includes(normalizedText(cleanLabel))
    ? `${cleanLabel} — ${cleanLocation}`
    : cleanLocation;
  if (locationType === 'FACILITY' || !cleanArea) return fullLocation;
  const normLoc = normalizedText(fullLocation);
  const normArea = normalizedText(cleanArea);
  if (normLoc.includes(`(${normArea})`)) return fullLocation;
  if (normArea.includes('hà nội') && OTHER_PROVINCE_TOKENS.some(token => normLoc.includes(token))) {
    return fullLocation;
  }
  return `${fullLocation} (${cleanArea})`;
}
