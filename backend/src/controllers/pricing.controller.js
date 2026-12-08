import { controllerAction } from './controller-action.js';

export function createPricingController({ service, management }) {
  return {
    readPolicy: controllerAction(200, req => management.readPolicy(req.params.serviceId)),
    updateRules: controllerAction(201, req => management.updateRules(req.auth, req.params.serviceId, req.body)),
    readCombo: controllerAction(200, req => management.readCombo(req.params.serviceId)),
    updateCombo: controllerAction(201, req => management.updateCombo(req.auth, req.params.serviceId, req.body)),
    basket: controllerAction(201, req => service.basket(req.auth.userId, req.body, { onlineBooking: true })),
    quote: controllerAction(201, (req) =>
      service.quote(req.auth.userId, req.body)
    ),
    read: controllerAction(200, (req) =>
      service.readDecision(req.auth.userId, req.params.quoteId)
    ),
    policy: controllerAction(201, (req) =>
      management.pricing(req.auth, req.body)
    )
  };
}
