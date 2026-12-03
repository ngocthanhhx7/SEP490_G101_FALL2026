import { metadata } from '../utils/app-error.js';

export function createGroomingStaffController(service) {
  const send = (req, res, data) => res.json({ data, meta: metadata(req) });
  return {
    search: async (req, res) => send(req, res,
      req.query.code !== undefined
        ? await service.findByCode(req.auth, req.query.code)
        : await service.list(req.auth, req.query)),
    read: async (req, res) => send(req, res, await service.read(req.auth, req.params.id)),
    refunds: async (req, res) => send(req, res, await service.refunds(req.auth, req.params.id)),
    candidates: async (req, res) => send(req, res,
      await service.candidates(req.auth, req.params.id, req.params.petId)),
    assign: async (req, res) => send(req, res,
      await service.assign(req.auth, req.params.id, req.params.petId,
        req.body?.sitterId, req.body?.expectedVersion)),
    cancel: async (req, res) => send(req, res,
      await service.cancelPet(req.auth, req.params.id, req.params.petId, req.body)),
    noShow: async (req, res) => send(req, res,
      await service.markNoShow(req.auth, req.params.id, req.body))
  };
}
