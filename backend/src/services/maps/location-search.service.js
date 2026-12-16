import { vietmapPool } from './vietmap-pool.js';
import { exact, fail, point } from '../../validators/pet-care.validator.js';
import { readRoutingBody } from '../sitter-matching/routing.service.js';
import { URLSearchParams } from 'node:url';

export function createLocationSearchService({ env = {}, fetchImpl = globalThis.fetch, timeoutMs = 5000, coverageAreas = async () => [] } = {}) {
  const kind = env.MAPS_SEARCH_PROVIDER || 'vietmap';
  if (!['google', 'vietmap'].includes(kind)) throw new TypeError('Invalid MAPS_SEARCH_PROVIDER');
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 8000) throw new TypeError('Invalid search timeout');
  const pool = kind === 'vietmap' ? vietmapPool(env, 'VIETMAP_REST_API_KEY') : null;
  const key = env.GOOGLE_MAPS_SERVER_KEY;
  const provider = kind.toUpperCase();
  const label = value => {
    if (typeof value !== 'string' || !value.trim() || value.length > 500) throw new Error('Invalid address');
    return value;
  };
  const location = (name, lng, lat) => ({ label: label(name), coordinates: point([lng, lat]) });
  async function administrativeLocation(row, coordinates) {
    const boundaries = row.boundaries ?? [];
    const components = row.address_components ?? [];
    const ward = row.ward || boundaries.find(item => item.type === 2)?.full_name
      || components.find(item => item.types?.includes('administrative_area_level_3') || item.types?.includes('sublocality_level_1'))?.long_name;
    const province = row.city || boundaries.find(item => item.type === 0)?.full_name
      || components.find(item => item.types?.includes('administrative_area_level_1'))?.long_name;
    const result = coordinates ?? location(row.display || row.address, row.lng, row.lat);
    if (!ward) return result;
    const normalize = value => String(value ?? '').normalize('NFC').trim().replace(/\s+/gu, ' ').toLocaleLowerCase('vi');
    const areas = await coverageAreas();
    const matches = areas.filter(area => area.level === 'COMMUNE' && area.enabled !== false && normalize(area.label) === normalize(ward)
      && areas.some(parent => parent.code === area.parentCode && normalize(parent.label) === normalize(province)));
    let areaCode = matches.length === 1 ? matches[0].code : null;
    // Unprovisioned catalogs still use approved city coverage; never bypass a configured commune registry.
    if (!areas.some(area => area.level === 'COMMUNE')) {
      const cityName = value => normalize(value).replace(/^(thành phố|tỉnh)\s+/u, '');
      const cities = areas.filter(area => area.level === 'CITY' && area.enabled !== false && cityName(area.label) === cityName(province));
      areaCode = cities.length === 1 ? cities[0].code : null;
    }
    return { ...result, commune: label(ward), areaCode };
  }
  async function request(path, params) {
    if (pool ? !pool.configured : !key?.trim()) fail('MAPS_UNAVAILABLE', 'Address search is not configured', 503);
    const controller = new globalThis.AbortController(); let timer;
    const work = async () => {
      const base = { google: 'https://maps.googleapis.com', vietmap: 'https://maps.vietmap.vn' }[kind];
      const url = new URL(path, base);
      url.search = new URLSearchParams(pool ? params : { ...params, key });
      const options = { signal: controller.signal, redirect: 'error' };
      const response = pool ? await pool.fetch(url, options, fetchImpl) : await fetchImpl(url, options);
      if (!response.ok) throw new Error('Provider unavailable');
      return readRoutingBody(response, controller.signal);
    };
    try {
      return await Promise.race([work(), new Promise((_, reject) => {
        timer = setTimeout(() => { controller.abort(); reject(new Error('Search timeout')); }, timeoutMs);
      })]);
    } catch { controller.abort(); fail('MAPS_UNAVAILABLE', 'Address search is temporarily unavailable', 503); }
    finally { clearTimeout(timer); }
  }
  return {
    async search(body) {
      exact(body, ['query'], ['query']);
      if (typeof body.query !== 'string' || body.query.trim().length < 3 || body.query.length > 200)
        fail('VALIDATION_FAILED', 'Address query must contain between 3 and 200 characters');
      const query = body.query.trim();
      const data = await request({ google: '/maps/api/geocode/json', vietmap: '/api/search/v4' }[kind],
        kind === 'vietmap' ? { text: query, display_type: '5' } : { address: query, ...(kind === 'google' ? { language: 'vi', region: 'vn' } : {}) });
      try {
        if (kind === 'vietmap') {
          if (!Array.isArray(data)) throw new Error('Invalid response');
          return { provider, items: data.slice(0, 5).map(row => {
            if (typeof row.ref_id !== 'string' || row.ref_id.length > 2000 || !/^(auto|geocode):\S+$/.test(row.ref_id)) throw new Error('Invalid reference');
            return { label: label(row.display || row.address), provider, refId: row.ref_id };
          }) };
        }
        if (data.status === 'ZERO_RESULTS') return { provider, items: [] };
        if (data.status !== 'OK' || !Array.isArray(data.results)) throw new Error('Invalid response');
        return { provider, items: await Promise.all(data.results.slice(0, 5).map(row => administrativeLocation(row,
          location(row.formatted_address, row.geometry?.location?.lng, row.geometry?.location?.lat)))) };
      } catch { fail('MAPS_UNAVAILABLE', 'Address search is temporarily unavailable', 503); }
    },
    async resolve(body) {
      exact(body, ['provider', 'refId'], ['provider', 'refId']);
      if (kind !== 'vietmap' || body.provider !== provider || typeof body.refId !== 'string' || body.refId.length > 2000 || !/^(auto|geocode):\S+$/.test(body.refId))
        fail('VALIDATION_FAILED', 'Invalid place reference');
      const data = await request('/api/place/v4', { refid: body.refId });
      try { return { provider, ...await administrativeLocation(data) }; }
      catch { fail('MAPS_UNAVAILABLE', 'Selected address is temporarily unavailable', 503); }
    },
    async reverse(body) {
      exact(body, ['coordinates'], ['coordinates']);
      const [lng, lat] = point(body.coordinates);
      const data = await request(kind === 'vietmap' ? '/api/reverse/v4' : '/maps/api/geocode/json',
        kind === 'vietmap' ? { lat, lng, display_type: '1' } : { latlng: `${lat},${lng}`, language: 'vi' });
      try {
        const row = kind === 'vietmap' ? data[0] : data.status === 'OK' ? data.results?.[0] : null;
        if (!row) throw new Error('No address');
        return { provider, ...await administrativeLocation(row, { label: label(row.display || row.formatted_address || row.address), coordinates: [lng, lat] }) };
      } catch { fail('MAPS_UNAVAILABLE', 'Selected address is temporarily unavailable', 503); }
    }
  };
}
