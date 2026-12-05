import { metadata } from '../utils/app-error.js';

export function createDayOffRequestController({ service, repository, review }) {
  const send = (req, res, data) => res.json({ data, meta: metadata(req) });
  return {
    load: async (req, res) => send(req, res, await repository.mine(req.auth)),
    preview: async (req, res) => send(req, res, await repository.preview(
      req.auth, req.query.startDate, req.query.endDate)),
    create: async (req, res) => {
      const result = await service.request({ actor: req.auth, startDate: req.body?.startDate,
        endDate: req.body?.endDate, reason: req.body?.reason,
        expectedVersion: req.body?.expectedVersion, idempotencyKey: req.get('idempotency-key') });
      return send(req, res, result);
    },
    list: async (req, res) => send(req, res, await review.list(req.auth, req.query.state ?? 'PENDING')),
    detail: async (req, res) => send(req, res, await review.detail(req.auth, req.params.id)),
    approve: async (req, res) => send(req, res, await review.decide(req.auth, req.params.id, 'APPROVED',
      req.body ?? {}, req.get('idempotency-key'))),
    reject: async (req, res) => send(req, res, await review.decide(req.auth, req.params.id, 'REJECTED',
      req.body ?? {}, req.get('idempotency-key'))),
    withdraw: async (req, res) => send(req, res, await review.decide(req.auth, req.params.id, 'WITHDRAWN',
      req.body ?? {}, req.get('idempotency-key')))
  };
}
