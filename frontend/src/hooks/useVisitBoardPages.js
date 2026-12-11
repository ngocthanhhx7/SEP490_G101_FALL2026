import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useApiResource } from './useApiResource.js';

const unavailable = async () => ({ data: null });
export function useVisitBoardPages(api, tab, filters, enabled = true) {
  const load = useCallback(({ signal }) => api.visitBoard({ tab, ...filters }, { signal }), [api, tab, filters]);
  const first = useApiResource(enabled ? load : unavailable);
  const [extra, setExtra] = useState({ owner: null, items: [], cursor: null, status: 'idle' });
  const pending = useRef(null);
  useEffect(() => () => { pending.current?.abort(); pending.current = null; }, [first.data, api, tab, filters]);
  const mine = extra.owner === first.data ? extra : { items: [], status: 'idle' };
  const next = extra.owner === first.data ? extra.cursor : first.data?.nextCursor;
  const items = useMemo(() => [...new Map([...(first.data?.items ?? []), ...(extra.owner === first.data ? extra.items : [])]
    .map(row => [row.id, row])).values()], [first.data, extra]);

  async function loadMore() {
    if (!next || pending.current) return;
    const controller = new AbortController(), owner = first.data;
    pending.current = controller;
    const keep = { owner, items: mine.items, cursor: next };
    setExtra({ ...keep, status: 'loading' });
    try {
      const result = await api.visitBoard({ tab, ...filters, cursor: next }, { signal: controller.signal });
      if (controller.signal.aborted) return;
      if (result.pending || !Array.isArray(result.data?.items)) throw new Error('Page unavailable');
      setExtra({ owner, items: [...keep.items, ...result.data.items], cursor: result.data.hasMore ? result.data.nextCursor : null, status: 'idle' });
    } catch {
      if (!controller.signal.aborted) setExtra({ ...keep, status: 'error' });
    } finally {
      if (pending.current === controller) pending.current = null;
    }
  }
  return { first, items, next, moreStatus: mine.status, loadMore };
}

export function useVisitBoardCursorPages(api, tab, filters, enabled = true) {
  const filtersKey = useMemo(() => JSON.stringify([tab, filters]), [tab, filters]);
  const [nav, setNav] = useState({ key: filtersKey, stack: [null], index: 0 });
  const activeNav = nav.key === filtersKey ? nav : { key: filtersKey, stack: [null], index: 0 };
  const pageIndex = activeNav.index;
  const activeCursor = activeNav.stack[pageIndex] ?? undefined;

  const load = useCallback(({ signal }) => {
    const params = { tab, ...filters, ...(activeCursor ? { cursor: activeCursor } : {}) };
    return api.visitBoard(params, { signal });
  }, [api, tab, filters, activeCursor]);

  const resource = useApiResource(enabled ? load : unavailable);
  const items = resource.data?.items ?? [];
  const nextCursor = resource.data?.nextCursor ?? null;
  const hasMore = Boolean(resource.data?.hasMore && nextCursor);
  const hasPrev = pageIndex > 0;

  const goNext = useCallback(() => {
    if (!hasMore || resource.status === 'loading') return;
    setNav((prev) => {
      const base = prev.key === filtersKey ? prev : { key: filtersKey, stack: [null], index: 0 };
      const stack = base.stack.slice(0, base.index + 1);
      stack[base.index + 1] = nextCursor;
      return { key: filtersKey, stack, index: base.index + 1 };
    });
  }, [hasMore, resource.status, filtersKey, nextCursor]);

  const goPrev = useCallback(() => {
    if (!hasPrev || resource.status === 'loading') return;
    setNav((prev) => {
      const base = prev.key === filtersKey ? prev : { key: filtersKey, stack: [null], index: 0 };
      return { ...base, index: Math.max(0, base.index - 1) };
    });
  }, [hasPrev, resource.status, filtersKey]);

  return {
    resource,
    items,
    page: pageIndex + 1,
    hasPrev,
    hasNext: hasMore,
    goPrev,
    goNext,
    retry: resource.retry
  };
}
