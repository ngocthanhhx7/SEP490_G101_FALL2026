function normalizedText(value) {
  return String(value ?? '').normalize('NFC').trim().toLocaleLowerCase('vi');
}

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
  return `${fullLocation} (${cleanArea})`;
}
