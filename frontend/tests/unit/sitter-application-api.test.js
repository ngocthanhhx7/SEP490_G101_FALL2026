import { createSitterApplicationApi, sitterApplicationApi, sitterApplicationAdminApi, createSitterApplicationAdminApi } from '../../src/services/sitter-application-api.js';
import { apiSessionAdapter } from '../../src/services/session-adapter.js';
const response = (data, status = 200) => ({ ok: status < 400, status, json: async () => ({ meta: { schemaVersion: 1 }, data }) });

test('submission sends the Guest intake token and stable command key and validates receipt metadata', async () => {
  const fetchImpl = jest.fn(async path => path.endsWith('/intake') ? response({ csrfToken: 'a'.repeat(64) }) : response({ id: 'app', state: 'PENDING', applicationCode: 'synthetic-application-code-0001' }, 201));
  const api = createSitterApplicationApi({ fetchImpl, getCsrfToken: () => 'synthetic-csrf' });
  await api.loadIntake();
  await expect(api.submit({ displayName: 'Synthetic' }, { key: 'synthetic-command-key' })).resolves.toMatchObject({ state: 'PENDING' });
  expect(fetchImpl).toHaveBeenCalledWith('/api/v1/applications', expect.objectContaining({ method: 'POST', credentials: 'same-origin',
    headers: expect.objectContaining({ 'X-Application-Token': 'a'.repeat(64), 'Idempotency-Key': 'synthetic-command-key', 'X-CSRF-Token': 'synthetic-csrf' }) }));
  const guestApi = createSitterApplicationApi({ fetchImpl, getCsrfToken: () => null });
  await guestApi.loadIntake();
  await expect(guestApi.submit({ displayName: 'Synthetic' }, { key: 'synthetic-guest-key' })).resolves.toMatchObject({ state: 'PENDING' });
  const guestSubmitCall = fetchImpl.mock.calls.filter(([path]) => path === '/api/v1/applications').at(-1);
  expect(guestSubmitCall[1].headers).not.toHaveProperty('X-CSRF-Token');
  fetchImpl.mockResolvedValueOnce(response({ id: 'app' }, 201));
  await expect(api.submit({})).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
});

test('missing intake blocks submission and upload; opening intake allows upload without an account session', async () => {
  const fetchImpl = jest.fn();
  const uploader = jest.fn(async () => ({ documentId: 'synthetic' }));
  const api = createSitterApplicationApi({ fetchImpl, getCsrfToken: () => null, uploadDocumentImpl: uploader });
  await expect(api.submit({})).rejects.toMatchObject({ code: 'INTAKE_VERIFICATION_REQUIRED' });
  expect(fetchImpl).not.toHaveBeenCalled();
  const file = new globalThis.File(['synthetic'], 'test.png', { type: 'image/png' });
  await expect(api.uploadDocument(file)).rejects.toMatchObject({ code: 'INTAKE_VERIFICATION_REQUIRED' });
  fetchImpl.mockResolvedValueOnce(response({ csrfToken: 'a'.repeat(64) }));
  await api.loadIntake();
  await api.uploadDocument(file, { documentType: 'IDENTITY' });
  expect(uploader).toHaveBeenCalledWith(file, { documentType: 'IDENTITY', signal: undefined, intakeToken: 'a'.repeat(64) });
});

test('the real upload adapter sends raw image bytes and reuses its key for the same file', async () => {
  const original = globalThis.fetch;
  const fetchImpl = jest.fn(async path => path.endsWith('/intake')
    ? response({ csrfToken: 'b'.repeat(64) })
    : response({ id: 'a'.repeat(64), state: 'READY' }, 201));
  globalThis.fetch = fetchImpl;
  try {
    await sitterApplicationApi.loadIntake();
    const file = new globalThis.File(['synthetic'], 'test.png', { type: 'image/png' });
    await expect(sitterApplicationApi.uploadDocument(file)).resolves.toEqual({ documentId: 'a'.repeat(64), storageRef: 'a'.repeat(64) });
    await sitterApplicationApi.uploadDocument(file);
    const uploads = fetchImpl.mock.calls.filter(([path]) => path.endsWith('/applicant-documents'));
    expect(uploads).toHaveLength(2);
    expect(uploads[0][1]).toMatchObject({ body: file, headers: { 'Content-Type': 'image/png', 'X-Application-Token': 'b'.repeat(64) } });
    expect(uploads[0][1].headers['Idempotency-Key']).toBe(uploads[1][1].headers['Idempotency-Key']);
    await expect(sitterApplicationApi.uploadDocument(new globalThis.File(['pdf'], 'bad.pdf', { type: 'application/pdf' }))).rejects.toMatchObject({ code: 'INVALID_DOCUMENT' });
    expect(fetchImpl.mock.calls.filter(([path]) => path.endsWith('/applicant-documents'))).toHaveLength(2);
  } finally { globalThis.fetch = original; }
});

test('opening a historical owned application switches uploads back to session CSRF', async () => {
  const fetchImpl = jest.fn(async path => path.endsWith('/intake') ? response({ csrfToken: 'a'.repeat(64) }) : response({ application: null }));
  const uploader = jest.fn(async () => ({ documentId: 'synthetic' }));
  const api = createSitterApplicationApi({ fetchImpl, getCsrfToken: () => 'synthetic-owner-csrf', uploadDocumentImpl: uploader });
  await api.loadIntake(); await api.getMine();
  const file = new globalThis.File(['synthetic'], 'test.png', { type: 'image/png' });
  await api.uploadDocument(file);
  expect(uploader).toHaveBeenCalledWith(file, expect.objectContaining({ csrfToken: 'synthetic-owner-csrf' }));
  expect(uploader.mock.calls[0][1].intakeToken).toBeUndefined();
});

test('production Admin adapter reads session CSRF for review, interview, approve/reject and status commands', async () => {
  const original = globalThis.fetch;
  const fetchImpl = jest.fn(async path => path.endsWith('/me')
    ? response({ user: { id: 'a'.repeat(24), displayName: 'Synthetic Admin', roles: ['ADMIN'] }, csrfToken: 'synthetic-admin-csrf' })
    : response({ state: 'APPROVED' }));
  globalThis.fetch = fetchImpl;
  try {
    await apiSessionAdapter.resolve();
    const input = { applicationId: 'b'.repeat(24), expectedVersion: 3 };
    await sitterApplicationAdminApi.startReview(input);
    await sitterApplicationAdminApi.startInterview(input);
    for (const action of ['APPROVE', 'REJECT']) await sitterApplicationAdminApi.decide({ ...input, action, reason: 'Synthetic review' });
    await sitterApplicationAdminApi.changeSitterStatus({ ...input, action: 'SUSPEND', reason: 'Synthetic status' });
    const commands = fetchImpl.mock.calls.filter(([, options]) => options.method === 'POST');
    expect(commands).toHaveLength(5);
    for (const [, options] of commands) {
      expect(options.headers.get('X-CSRF-Token')).toBe('synthetic-admin-csrf');
      expect(options.headers.get('Idempotency-Key')).toBeTruthy();
      expect(options.credentials).toBe('same-origin');
    }
  } finally { globalThis.fetch = original; }
});

test('Admin transport still blocks mutations before fetch when session CSRF is absent', async () => {
  const fetchImpl = jest.fn();
  const api = createSitterApplicationAdminApi({ fetchImpl, getCsrfToken: () => null });
  await expect(api.decide({ applicationId: 'b'.repeat(24), action: 'APPROVE', reason: 'Synthetic', expectedVersion: 1 }))
    .rejects.toMatchObject({ code: 'CSRF_NOT_READY' });
  expect(fetchImpl).not.toHaveBeenCalled();
});

test('application document transport uses the authenticated API and rejects an XML response', async () => {
  const blob = new globalThis.Blob(['synthetic'], { type: 'image/png' });
  const fetchImpl = jest.fn(async () => ({ ok: true, status: 200, headers: { get: () => 'image/png' }, blob: async () => blob }));
  const api = createSitterApplicationAdminApi({ fetchImpl });
  await expect(api.readDocument({ applicationId: 'a'.repeat(24), documentId: 'b'.repeat(64) })).resolves.toMatchObject({ blob });
  expect(fetchImpl).toHaveBeenCalledWith(`/api/v1/applications/${'a'.repeat(24)}/documents/${'b'.repeat(64)}`,
    expect.objectContaining({ credentials: 'same-origin', cache: 'no-store', redirect: 'error' }));
  fetchImpl.mockResolvedValueOnce({ ok: true, status: 200, headers: { get: () => 'application/xml' }, blob: async () => new globalThis.Blob(['AccessDenied']) });
  await expect(api.readDocument({ applicationId: 'a'.repeat(24), documentId: 'b'.repeat(64) })).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
});

test('UC-17 sends the chosen state, sort direction and area with the existing filters', async () => {
  const request = jest.fn().mockResolvedValue({});
  const api = createSitterApplicationAdminApi({ request });
  await api.list({ state: 'ALL', search: '+84912', sortOrder: 'asc', serviceArea: 'DISTRICT_CAU_GIAY',
    employmentType: 'PART_TIME', cursor: 'signed-cursor' });
  const url = new URL(request.mock.calls[0][0], 'https://example.test');
  expect(url.pathname).toBe('/applications');
  expect(Object.fromEntries(url.searchParams)).toEqual({
    state: 'ALL', search: '+84912', sortOrder: 'asc', serviceArea: 'DISTRICT_CAU_GIAY',
    employmentType: 'PART_TIME', cursor: 'signed-cursor'
  });
});
