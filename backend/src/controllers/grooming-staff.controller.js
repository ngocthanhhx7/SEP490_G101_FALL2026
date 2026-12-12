import { metadata } from '../utils/app-error.js';

export function createGroomingStaffController(service, handBack = null) {
  const send = (req, res, data) => res.json({ data, meta: metadata(req) });
  return {
    search: async (req, res) => send(req, res,
      req.query.code !== undefined
        ? await service.findByCode(req.auth, req.query.code)
        : await service.list(req.auth, req.query)),
    facilitySchedule: async (req, res) => send(req, res,
      await service.listFacilitySchedule(req.auth, req.query)),
    read: async (req, res) => send(req, res, await service.read(req.auth, req.params.id)),
    refunds: async (req, res) => send(req, res, await service.refunds(req.auth, req.params.id)),
    pickedUp: async (req, res) => send(req, res,
      await service.markPickedUp(req.auth, req.params.id, req.body)),
    checkIn: async (req, res) => send(req, res,
      await service.checkIn(req.auth, req.params.id, req.body)),
    candidates: async (req, res) => send(req, res,
      await service.candidates(req.auth, req.params.id, req.params.petId)),
    assign: async (req, res) => send(req, res,
      await service.assign(req.auth, req.params.id, req.params.petId,
        req.body?.sitterId, req.body?.expectedVersion)),
    photo: async (req, res) => {
      const result = await service.readPhoto(req.auth, req.params.id, req.params.photoId);
      res.set({
        'Content-Type': result.contentType,
        'Content-Disposition': 'attachment; filename="grooming-checkin-photo"',
        'X-Content-Type-Options': 'nosniff'
      });
      return res.send(result.body);
    },
    cancel: async (req, res) => send(req, res,
      await service.cancelPet(req.auth, req.params.id, req.params.petId, req.body)),
    cancelAppointment: async (req, res) => send(req, res,
      await service.cancelAppointment(req.auth, req.params.id, req.body)),
    noShow: async (req, res) => send(req, res,
      await service.markNoShow(req.auth, req.params.id, req.body)),
    petNotes: async (req, res) => send(req, res,
      await service.listPetNotes(req.auth, req.params.id, req.params.petId, req.query)),
    handBackSummary: async (req, res) => send(req, res,
      await handBack.getSummary(req.auth, req.params.id)),
    recordCashPayment: async (req, res) => send(req, res,
      await handBack.recordCashPayment(req.auth, req.params.id, req.body)),
    createVietQrPayment: async (req, res) => send(req, res,
      await handBack.createVietQrPayment(req.auth, req.params.id, req.body, req.get('Idempotency-Key'))),
    cancelVietQrPayment: async (req, res) => send(req, res,
      await handBack.cancelVietQrPayment(req.auth, req.params.id, req.body)),
    markPetHandedBack: async (req, res) => send(req, res,
      await handBack.markPetHandedBack(req.auth, req.params.id, req.params.petId, req.body)),
    completeHandBack: async (req, res) => send(req, res,
      await handBack.completeHandBack(req.auth, req.params.id, req.body)),
    handBackUnpaid: async (req, res) => send(req, res,
      await handBack.handBackUnpaid(req.auth, req.params.id, req.body)),
    markDelivered: async (req, res) => send(req, res,
      await handBack.markDelivered(req.auth, req.params.id, req.body))
  };
}
