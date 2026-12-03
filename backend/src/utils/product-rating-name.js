// Pure formatting helpers for Product Rating public output (R3 GBR-54).

// Keeps the surname (first token) and turns every remaining name token into its uppercase initial + dot.
// Example: "Nguyễn Văn An" -> "Nguyễn V. A.".
export function shortenCustomerName(fullName) {
  const parts = String(fullName ?? '').normalize('NFC').trim().split(/\s+/u).filter(Boolean);
  if (parts.length === 0) return 'Khách hàng';
  if (parts.length === 1) return parts[0];
  return [
    parts[0],
    ...parts.slice(1).map((part) => `${Array.from(part)[0].toLocaleUpperCase('vi-VN')}.`)
  ].join(' ');
}

export function roundRatingAverage(sum, count) {
  if (!Number.isSafeInteger(count) || count <= 0 || !Number.isFinite(sum)) return null;
  return Math.round(((sum / count) + Number.EPSILON) * 10) / 10;
}
