import { ApiError, createApiClient } from './api-client.js';

export async function readStorefrontDirectory(options) {
  const request = createApiClient({ onUnauthorized: () => {} });
  return (await request('/support/directory', options)).data;
}

export async function sendSupportChat(payload, signal) {
  const response = await fetch('/api/v1/support/chat', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    credentials: 'same-origin', cache: 'no-store', redirect: 'error', signal,
    body: JSON.stringify(payload)
  });
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new ApiError(body?.error?.code ?? 'SUPPORT_UNAVAILABLE', response.status);
  if (typeof body?.data?.text !== 'string') throw new ApiError('INVALID_RESPONSE');
  return body.data;
}
