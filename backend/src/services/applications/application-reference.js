export function applicationReference(number) {
  if (!Number.isSafeInteger(number) || number < 1) throw new TypeError('Application number is invalid');
  return `HS-${String(number).padStart(3, '0')}`;
}

export function applicationNumberFromReference(reference) {
  if (typeof reference !== 'string' || !/^HS-\d{3,}$/i.test(reference)) return null;
  const number = Number(reference.slice(3));
  return Number.isSafeInteger(number) && number > 0 && applicationReference(number) === reference.toUpperCase()
    ? number : null;
}
