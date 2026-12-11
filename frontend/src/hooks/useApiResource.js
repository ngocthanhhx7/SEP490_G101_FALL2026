import { useCallback, useEffect, useRef, useState } from 'react';

// load must be stable (module export or useCallback). Keep private data in memory.
// Pass { keepPreviousData: true } to preserve settled data/meta while refetching (sets refreshing: true).
export function useApiResource(load, options) {
  const keepPreviousRef = useRef(Boolean(options?.keepPreviousData));
  keepPreviousRef.current = Boolean(options?.keepPreviousData);
  const [state, setState] = useState({ status: 'loading', refreshing: false });
  const [revision, setRevision] = useState(0);
  const generation = useRef(0);
  const retry = useCallback(() => setRevision(value => value + 1), []);
  useEffect(() => {
    const current = ++generation.current;
    const controller = new AbortController();
    setState((previous) => (
      keepPreviousRef.current && (previous.status === 'success' || previous.status === 'empty' || previous.status === 'pending')
        ? { ...previous, refreshing: true }
        : { status: 'loading', refreshing: false }
    ));
    Promise.resolve().then(() => load({ signal: controller.signal })).then((result) => {
      if (controller.signal.aborted || generation.current !== current) return;
      const empty = result.data === null || (Array.isArray(result.data) && result.data.length === 0);
      setState({
        status: result.pending ? 'pending' : empty ? 'empty' : 'success',
        data: result.data,
        meta: result.meta,
        refreshing: false
      });
    }).catch((error) => {
      if (controller.signal.aborted || generation.current !== current) return;
      setState({
        status: error.status === 403 ? 'forbidden' : 'error',
        code: error.code,
        httpStatus: error.status,
        retryAfterSeconds: error.retryAfterSeconds,
        correlationId: error.correlationId,
        refreshing: false
      });
    });
    return () => controller.abort();
  }, [load, revision]);
  return { ...state, retry };
}
