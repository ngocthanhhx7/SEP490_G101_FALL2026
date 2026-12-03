import { metadata } from '../utils/app-error.js';

export function createPublicServiceAreasController(service, bookingPolicy) {
  return {
    list: async (req, res) => res.json({ data: await service.list(), meta: metadata(req) }),
    bookingPolicy: async (req, res) => res.json({ data: (await bookingPolicy?.publicLimits()) ?? {}, meta: metadata(req) })
  };
}
