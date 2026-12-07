import { ApiError } from './api-client.js';
import { SERVICE_LOCATIONS } from '../constants/service-locations.js';
const allowed = new Set(SERVICE_LOCATIONS.map(item => item.value));
const validLocations = values => Array.isArray(values) && values.length <= 3
  && values.every(value => allowed.has(value)) && new Set(values).size === values.length;
export function createServiceLocationApi(request) {
  return {
    async read(serviceId, options) {
      const result = await request('/services/admin', options);
      if (result.pending) return result;
      const row = Array.isArray(result.data) ? result.data.find(item => item.id === serviceId) : null;
      if (!row) throw new ApiError('RESOURCE_NOT_FOUND', 404);
      if (!Number.isSafeInteger(row.version) || row.version < 0 || !validLocations(row.locations))
        throw new ApiError('INVALID_RESPONSE', result.status);
      return { ...result, data: row };
    },
    async update(serviceId, body) {
      const result = await request('/services/admin/' + serviceId + '/locations', { method: 'PUT', body });
      if (result.pending) return result;
      const ack = result.data;
      if (result.status !== 200 || ack?.serviceId !== serviceId || ack.version !== body.expectedVersion + 1
        || !validLocations(ack.locations) || ack.locations.length !== body.locations.length
        || !body.locations.every(value => ack.locations.includes(value))
        || (body.durationMinutes !== undefined && ack.durationMinutes !== body.durationMinutes))
        throw new ApiError('INVALID_RESPONSE', result.status);
      return result;
    }
  };
}
