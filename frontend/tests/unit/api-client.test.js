import { ApiError, createApiClient } from '../../src/services/api-client.js';

const envelope = (data = []) => ({ data, meta: { schemaVersion: 1 } });
const response = (status, data) => ({ status, ok: status >= 200 && status < 300,
  json: async () => data });

test('preserves only validated stock error details, including zero availability', async () => {
  const fetchImpl = async () => response(409, { error: { code: 'PRODUCT_QUANTITY_EXCEEDS_AVAILABLE', available: 0, productId: 'a'.repeat(24) } });
  await expect(createApiClient({ fetchImpl })('/products')).rejects.toMatchObject({ available: 0, productId: 'a'.repeat(24) });
  const invalid = new ApiError('SYNTHETIC', 409, { available: -1, productId: '../secret' });
  expect(invalid.available).toBeUndefined(); expect(invalid.productId).toBeUndefined();
});

test('preserves a safe current available quantity and version snapshot on stock adjustment conflicts', async () => {
  for (const available of [0, 3]) {
    const fetchImpl = async () => response(409, {
      error: { code: 'STOCK_ADJUSTMENT_EXCEEDS_AVAILABLE', available, stockOnHand: available + 1, quantityHeld: 1, version: 4 },
      meta: { schemaVersion: 1 }
    });
    await expect(createApiClient({ fetchImpl })('/admin/stock-adjustments')).rejects.toMatchObject({
      available,
      stockOnHand: available + 1,
      quantityHeld: 1,
      version: 4
    });
  }
  for (const available of [undefined, -1, '3', 1.2]) {
    expect(new ApiError('CONFLICT', 409, { available, stockOnHand: available, quantityHeld: available, version: available }).available).toBeUndefined();
  }
});

test('keeps a bounded minute booking notice in an error response', async () => {
  const fetchImpl = async () => response(422, { error: { code: 'BOOKING_NOTICE_REQUIRED',
    noticeHours: 2, noticeMinutes: 1 } });
  await expect(createApiClient({ fetchImpl })('/checkout/bookings'))
    .rejects.toMatchObject({ noticeHours: 2, noticeMinutes: 1 });
  expect(new ApiError('BOOKING_NOTICE_REQUIRED', 422, { noticeMinutes: 0 }).noticeMinutes).toBeUndefined();
});

test('retains correlation ID, retry interval and OTP feedback fields without exposing backend message', async () => {
  const correlationId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const retryAfterAt = '2026-11-24T03:30:00.000Z';
  const fetchImpl = async () => response(429, { error: { code: 'OTP_RATE_LIMITED', retryAfterSeconds: 60, retryAfterAt, reason: 'TOO_MANY_WRONG_CODES', message: 'private' }, meta: { correlationId } });
  await expect(createApiClient({ fetchImpl })('/otp-challenges')).rejects.toMatchObject({ correlationId, retryAfterSeconds: 60, retryAfterAt, reason: 'TOO_MANY_WRONG_CODES', message: 'OTP_RATE_LIMITED' });
  const wrongFetch = async () => response(400, { error: { code: 'OTP_INCORRECT', remainingAttempts: 3, message: 'private' }, meta: { correlationId } });
  await expect(createApiClient({ fetchImpl: wrongFetch })('/sessions')).rejects.toMatchObject({ code: 'OTP_INCORRECT', remainingAttempts: 3 });
  const html = async () => ({ status: 503, ok: false, headers: new Headers({ 'Retry-After': '30', 'X-Request-ID': correlationId }), json: async () => { throw Error('HTML'); } });
  await expect(createApiClient({ fetchImpl: html })('/services')).rejects.toMatchObject({ status: 503, retryAfterSeconds: 30, correlationId });
});

test('reads v1 DTO with same-origin cookie and no private cache', async () => {
  const fetchImpl = jest.fn().mockResolvedValue(response(200, envelope([])));
  expect(await createApiClient({ fetchImpl })('/services')).toMatchObject({ data: [], pending: false });
  expect(fetchImpl).toHaveBeenCalledWith('/api/v1/services', expect.objectContaining({
    credentials: 'same-origin', cache: 'no-store', redirect: 'error',
  }));
});

test.each(['https://example.com', '//example.com', '/a/../sessions', '/%2e%2e/me', '/a\\b', '/me#x'])
('rejects unsafe path %s before fetching', async (path) => {
  const fetchImpl = jest.fn();
  await expect(createApiClient({ fetchImpl })(path)).rejects.toMatchObject({ code: 'INVALID_API_PATH' });
  expect(fetchImpl).not.toHaveBeenCalled();
});

test('blocks writes until CSRF is ready', async () => {
  const fetchImpl = jest.fn();
  await expect(createApiClient({ fetchImpl })('/bookings', { method: 'POST', body: {} }))
    .rejects.toMatchObject({ code: 'CSRF_NOT_READY' });
  expect(fetchImpl).not.toHaveBeenCalled();
});

test('allows unauthenticated login bootstrap writes without CSRF', async () => {
  const fetchImpl = jest.fn().mockResolvedValue(response(202, envelope({ challengeId: 'synthetic' })));
  await expect(createApiClient({ fetchImpl })('/otp-challenges', {
    method: 'POST', body: { purpose: 'LOGIN' }, csrfBootstrap: true
  })).resolves.toMatchObject({ data: { challengeId: 'synthetic' }, pending: true });
  expect(fetchImpl.mock.calls[0][1].headers.has('X-CSRF-Token')).toBe(false);
  await expect(createApiClient({ fetchImpl })('/bookings', {
    method: 'POST', body: {}, csrfBootstrap: true
  })).rejects.toMatchObject({ code: 'INVALID_CSRF_MODE' });
});

test('carries CSRF, stable operation key and expected version without automatic replay', async () => {
  const fetchImpl = jest.fn().mockResolvedValue(response(202, envelope({ operationId: 'synthetic' })));
  const result = await createApiClient({ fetchImpl, getCsrfToken: () => 'synthetic-csrf' })
    ('/bookings', { method: 'POST', body: { petIds: [] }, expectedVersion: 2, idempotencyKey: 'synthetic-op' });
  expect(result.pending).toBe(true);
  const options = fetchImpl.mock.calls[0][1];
  expect(options.headers.get('X-CSRF-Token')).toBe('synthetic-csrf');
  expect(options.headers.get('Idempotency-Key')).toBe('synthetic-op');
  expect(JSON.parse(options.body).expectedVersion).toBe(2);
  expect(fetchImpl).toHaveBeenCalledTimes(1);
});

test.each([401, 403, 409, 422, 503])('preserves HTTP failure %s and safe error details', async (status) => {
  const onUnauthorized = jest.fn();
  const fetchImpl = jest.fn().mockResolvedValue(response(status, {
    error: { code: 'SYNTHETIC_ERROR', message: 'do not display server detail', decisionIds: ['FIN-01'] },
  }));
  await expect(createApiClient({ fetchImpl, onUnauthorized })('/me')).rejects.toMatchObject({
    status, code: 'SYNTHETIC_ERROR', decisionIds: ['FIN-01'], message: 'SYNTHETIC_ERROR',
  });
  expect(onUnauthorized).toHaveBeenCalledTimes(status === 401 ? 1 : 0);
});

test('401 invalidates session even when server returns HTML', async () => {
  const onUnauthorized = jest.fn();
  const fetchImpl = jest.fn().mockResolvedValue({ status: 401, ok: false, json: async () => { throw Error(); } });
  await expect(createApiClient({ fetchImpl, onUnauthorized })('/me')).rejects.toMatchObject({ status: 401 });
  expect(onUnauthorized).toHaveBeenCalledTimes(1);
});

test('rejects malformed success and supports no-content logout', async () => {
  await expect(createApiClient({ fetchImpl: async () => response(200, { data: [] }) })('/services'))
    .rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
  expect(await createApiClient({ fetchImpl: async () => response(204), getCsrfToken: () => 'synthetic' })
    ('/sessions/current', { method: 'DELETE' })).toEqual({ data: null, status: 204 });
});

test('timeout aborts request and never retries mutation after lost acknowledgement', async () => {
  jest.useFakeTimers();
  try {
    const fetchImpl = jest.fn((url, { signal }) => new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
    }));
    const request = createApiClient({ fetchImpl, timeoutMs: 25, getCsrfToken: () => 'synthetic' });
    const check = expect(request('/bookings', { method: 'POST', body: {}, idempotencyKey: 'synthetic' }))
      .rejects.toMatchObject({ code: 'TIMEOUT' });
    await jest.advanceTimersByTimeAsync(25);
    await check;
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  } finally { jest.useRealTimers(); }
});

test('caller cancellation differs from network failure', async () => {
  const controller = new AbortController();
  controller.abort();
  const fetchImpl = async () => { throw new DOMException('Aborted', 'AbortError'); };
  await expect(createApiClient({ fetchImpl })('/me', { signal: controller.signal }))
    .rejects.toMatchObject({ code: 'ABORTED' });
  await expect(createApiClient({ fetchImpl: async () => { throw Error(); } })('/me'))
    .rejects.toBeInstanceOf(ApiError);
});
