import { metadata } from '../utils/app-error.js';

export function createGroomingSitterController(service) {
  const send = (req, res, data) => res.json({ data, meta: metadata(req) });
  return {
    listWork: async (req, res) => send(req, res, await service.listWork(req.auth, req.query)),
    start: async (req, res) => send(req, res,
      await service.startPet(req.auth, req.params.id, req.params.petId, req.body)),
    ready: async (req, res) => send(req, res,
      await service.markReady(req.auth, req.params.id, req.params.petId, req.body)),
    stop: async (req, res) => send(req, res,
      await service.stopPet(req.auth, req.params.id, req.params.petId, req.body)),
    addNote: async (req, res) => send(req, res,
      await service.addPetNote(req.auth, req.params.id, req.params.petId, req.body, req.get('Idempotency-Key'))),
    listNotes: async (req, res) => send(req, res,
      await service.listPetNotes(req.auth, req.params.id, req.params.petId, req.query))
  };
}
