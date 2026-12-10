import { controllerAction } from './controller-action.js';
export function createBookingCheckoutController(service) {
  return {
    availability: controllerAction(200, req => service.search(req.auth, req.body)),
    options: controllerAction(200, req => service.options(req.auth)),
    pickupQuote: controllerAction(200, req => service.pickupQuote(req.auth, req.body)),
    confirm: controllerAction(201, req => service.confirm(req.auth, req.body, req.get('Idempotency-Key'))),
    confirmBatch: controllerAction(201, req => service.confirmBatch(req.auth, req.body, req.get('Idempotency-Key'))),
    read: controllerAction(200, req => service.read(req.auth, req.params.id)),
    paymentLink: controllerAction(200, req => service.paymentLink(req.auth, req.params.id, req.get('Idempotency-Key'))),
    simulatedPayment: controllerAction(200, req => service.simulatedPayment(req.auth, req.params.id, req.get('Idempotency-Key'))),
    cancellationPreview: controllerAction(200, req => service.preview(req.auth, req.params.id, req.body)),
    cancelBooking: controllerAction(200, req => service.cancel(req.auth, req.params.id, req.body, req.get('Idempotency-Key'))),
    cancelVisitByStaff: controllerAction(200, req => service.cancelVisitByStaff(req.auth, req.params.id, req.body, req.get('Idempotency-Key')))
  };
}
