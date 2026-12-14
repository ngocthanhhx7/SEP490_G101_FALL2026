import { createApiClient } from './api-client.js';
import { createEmployeeSchedulingApi } from './employee-scheduling-api.js';
import { createProjectionApi } from './dashboard-projection-api.js';

export function createSitterDashboardApi(options = {}) {
  const dashboard = createProjectionApi({ ...options, kind: 'sitter-dashboard', path: '/dashboards/sitter' });
  let scheduling;
  return Object.freeze({
    ...dashboard,
    async waitingOffers({ signal }) {
      scheduling ??= createEmployeeSchedulingApi(options.request ?? createApiClient());
      const items = [];
      let cursor, serverNow;
      do {
        const result = await scheduling.offers({ state: 'PENDING', cursor, signal });
        if (result.pending) return result;
        const page = result.data;
        items.push(...page.items);
        serverNow = page.serverNow;
        cursor = page.nextCursor;
      } while (cursor);
      return { data: { items, serverNow, receivedAt: Date.now() } };
    }
  });
}
export const sitterDashboardApi = createSitterDashboardApi();
