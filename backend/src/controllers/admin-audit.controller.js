import { controllerAction } from './controller-action.js';

export const createAdminAuditController = service => ({
  list: controllerAction(200, req => service.list(req.auth, req.query)),
  facets: controllerAction(200, req => service.facets(req.auth)),
  getById: controllerAction(200, req => service.getById(req.auth, req.params.eventId))
});
