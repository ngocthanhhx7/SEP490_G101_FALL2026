const OBJECT_ID = /^[0-9a-f]{24}$/i;

// A fixed-width, reversible encoding of the full ObjectId. It is an Admin
// reference, never a replacement for the secret receipt used with OTP.
export function applicationReference(id) {
  const value = String(id);
  if (!OBJECT_ID.test(value)) throw new TypeError('Application id is invalid');
  return `HS-${BigInt(`0x${value}`).toString(36).toUpperCase().padStart(19, '0')}`;
}

export function applicationIdFromReference(reference) {
  if (typeof reference !== 'string' || !/^HS-[0-9A-Z]{19}$/i.test(reference)) return null;
  let value = 0n;
  for (const char of reference.slice(3).toUpperCase()) {
    const digit = Number.parseInt(char, 36);
    value = value * 36n + BigInt(digit);
  }
  if (value >= 2n ** 96n) return null;
  return value.toString(16).padStart(24, '0');
}
