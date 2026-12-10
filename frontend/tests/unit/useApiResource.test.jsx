import { act, renderHook, waitFor } from '@testing-library/react';
import { ApiError } from '../../src/services/api-client.js';
import { useApiResource } from '../../src/hooks/useApiResource.js';

test.each([[null, false, 'empty'], [[], false, 'empty'], [[{ id: 'synthetic' }], false, 'success'],
  [{ operationId: 'synthetic' }, true, 'pending']])
('resource state for %j pending=%s is %s', async (data, pending, status) => {
  const load = async () => ({ data, pending });
  const { result } = renderHook(() => useApiResource(load));
  expect(result.current.status).toBe('loading');
  await waitFor(() => expect(result.current.status).toBe(status));
});

test.each([[403, 'forbidden'], [503, 'error']])('failure %s maps to %s and retry clears stale data', async (code, status) => {
  const load = jest.fn().mockRejectedValueOnce(new ApiError('SYNTHETIC', code)).mockResolvedValueOnce({ data: [] });
  const { result } = renderHook(() => useApiResource(load));
  await waitFor(() => expect(result.current.status).toBe(status));
  act(() => result.current.retry());
  expect(result.current.data).toBeUndefined();
  await waitFor(() => expect(result.current.status).toBe('empty'));
});

test('changing loader aborts old request and ignores its late result', async () => {
  let complete, oldSignal;
  const old = ({ signal }) => { oldSignal = signal; return new Promise((done) => { complete = done; }); };
  const next = async () => ({ data: ['current'] });
  const { result, rerender } = renderHook(({ load }) => useApiResource(load), { initialProps: { load: old } });
  await waitFor(() => expect(complete).toBeDefined());
  rerender({ load: next });
  await waitFor(() => expect(result.current.data).toEqual(['current']));
  expect(oldSignal.aborted).toBe(true);
  await act(async () => complete({ data: ['stale'] }));
  expect(result.current.data).toEqual(['current']);
});

test('default mode clears previous data and meta and returns to loading on refetch', async () => {
  let resolveSecond;
  const load = jest.fn()
    .mockResolvedValueOnce({ data: ['first'], meta: { counts: { ALL: 1 } } })
    .mockImplementationOnce(() => new Promise((resolve) => { resolveSecond = resolve; }));
  const { result } = renderHook(() => useApiResource(load));
  await waitFor(() => expect(result.current.status).toBe('success'));
  expect(result.current.refreshing).toBe(false);
  act(() => result.current.retry());
  expect(result.current.status).toBe('loading');
  expect(result.current.refreshing).toBe(false);
  expect(result.current.data).toBeUndefined();
  expect(result.current.meta).toBeUndefined();
  await waitFor(() => expect(resolveSecond).toBeDefined());
  await act(async () => resolveSecond({ data: ['second'], meta: { counts: { ALL: 2 } } }));
  expect(result.current.status).toBe('success');
  expect(result.current.data).toEqual(['second']);
  expect(result.current.refreshing).toBe(false);
});

test('keepPreviousData keeps previous data and meta with refreshing=true on refetch, while first load still shows loading', async () => {
  let resolveFirst;
  let resolveSecond;
  const firstLoad = jest.fn(() => new Promise((resolve) => { resolveFirst = resolve; }));
  const secondLoad = jest.fn(() => new Promise((resolve) => { resolveSecond = resolve; }));
  const { result, rerender } = renderHook(
    ({ load }) => useApiResource(load, { keepPreviousData: true }),
    { initialProps: { load: firstLoad } }
  );

  expect(result.current.status).toBe('loading');
  expect(result.current.refreshing).toBe(false);

  await waitFor(() => expect(resolveFirst).toBeDefined());
  await act(async () => resolveFirst({ data: ['a'], meta: { counts: { ACTIVE: 2 } } }));
  expect(result.current.status).toBe('success');
  expect(result.current.data).toEqual(['a']);
  expect(result.current.meta).toEqual({ counts: { ACTIVE: 2 } });
  expect(result.current.refreshing).toBe(false);

  rerender({ load: secondLoad });
  expect(result.current.status).toBe('success');
  expect(result.current.data).toEqual(['a']);
  expect(result.current.meta).toEqual({ counts: { ACTIVE: 2 } });
  expect(result.current.refreshing).toBe(true);

  await waitFor(() => expect(resolveSecond).toBeDefined());
  await act(async () => resolveSecond({ data: ['b'], meta: { counts: { ACTIVE: 3 } } }));
  expect(result.current.status).toBe('success');
  expect(result.current.data).toEqual(['b']);
  expect(result.current.meta).toEqual({ counts: { ACTIVE: 3 } });
  expect(result.current.refreshing).toBe(false);
});

test('keepPreviousData preserves empty meta while refreshing and clears refreshing on error or retry from error', async () => {
  let resolveRetry;
  let resolveRecovery;
  const load = jest.fn()
    .mockResolvedValueOnce({ data: [], meta: { counts: { ACTIVE: 0, ALL: 3 } } })
    .mockImplementationOnce(() => new Promise((resolve, reject) => { resolveRetry = { resolve, reject }; }))
    .mockImplementationOnce(() => new Promise((resolve) => { resolveRecovery = resolve; }));
  const { result } = renderHook(() => useApiResource(load, { keepPreviousData: true }));

  await waitFor(() => expect(result.current.status).toBe('empty'));
  expect(result.current.meta).toEqual({ counts: { ACTIVE: 0, ALL: 3 } });

  act(() => result.current.retry());
  expect(result.current.status).toBe('empty');
  expect(result.current.meta).toEqual({ counts: { ACTIVE: 0, ALL: 3 } });
  expect(result.current.refreshing).toBe(true);

  await waitFor(() => expect(resolveRetry).toBeDefined());
  await act(async () => resolveRetry.reject(new ApiError('NETWORK_ERROR', 503)));
  expect(result.current.status).toBe('error');
  expect(result.current.refreshing).toBe(false);

  act(() => result.current.retry());
  expect(result.current.status).toBe('loading');
  expect(result.current.refreshing).toBe(false);

  await waitFor(() => expect(resolveRecovery).toBeDefined());
  await act(async () => resolveRecovery({ data: ['recovered'], meta: { counts: { ACTIVE: 1, ALL: 4 } } }));
  expect(result.current.status).toBe('success');
  expect(result.current.data).toEqual(['recovered']);
  expect(result.current.refreshing).toBe(false);
});
