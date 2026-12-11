import { controllerAction } from './controller-action.js';

export function createProductRatingController(service) {
  return {
    submit: controllerAction(201, (req) => service.submit(req.auth, req.params.orderId, req.body)),
    listPublic: controllerAction(200, (req) => service.listPublic(req.params.productId, req.query)),
    listAdmin: controllerAction(200, (req) => service.listAdmin(req.auth, req.query)),
    listForSaleStaff: controllerAction(200, (req) => service.listForSaleStaff(req.auth, req.query)),
    hide: controllerAction(200, (req) => service.hide(req.auth, req.params.ratingId, req.body)),
    show: controllerAction(200, (req) => service.show(req.auth, req.params.ratingId, req.body))
  };
}
