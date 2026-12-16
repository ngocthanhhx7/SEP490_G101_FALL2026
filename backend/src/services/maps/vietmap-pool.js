// Keep cooldowns per configured runtime and API. Search, Place, Reverse and Matrix
// can have independent daily quotas even when they use the same REST key.
const runtimes = new WeakMap();
export function vietmapPool(env, name) {
  const primary = env[name]?.trim();
  const keys = primary ? [...new Set([primary, ...(env[`${name}_BACKUPS`] || '').split(',').map(value => value.trim()).filter(Boolean)])].slice(0, 3) : [];
  if (!runtimes.has(env)) runtimes.set(env, new Map());
  const budgets = runtimes.get(env);
  return {
    configured: Boolean(primary),
    contains: value => keys.some(key => value.includes(key)),
    async fetch(url, options, fetchImpl) {
      const scope = name === 'VIETMAP_TILEMAP_KEY' ? 'tilemap' : url.pathname;
      if (!budgets.has(scope)) budgets.set(scope, { pause: 0, blocked: new Map() });
      const budget = budgets.get(scope);
      for (const key of keys) {
        const now = Date.now();
        if (options.signal.aborted || budget.pause > now) break;
        if (budget.blocked.get(key) > now) continue;
        const target = new URL(url);
        target.searchParams.set('apikey', key);
        const response = await fetchImpl(target, options);
        if (response.status !== 423 && response.status !== 429) return response;
        const retry = response.headers?.get?.('retry-after');
        const delay = Number(retry) > 0 ? Number(retry) * 1000 : Date.parse(retry) - Date.now();
        const until = Date.now() + (delay > 0 ? delay : response.status === 423 ? 900000 : 60000);
        if (response.status === 429) budget.pause = Math.max(budget.pause, until);
        else budget.blocked.set(key, Math.max(budget.blocked.get(key) || 0, until));
        await response.body?.cancel?.();
      }
      throw new Error('Vietmap temporarily unavailable');
    }
  };
}
