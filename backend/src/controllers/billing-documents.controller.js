import { controllerAction } from './controller-action.js';

export function createBillingDocumentsController(service) {
  return Object.freeze({
    list: controllerAction(200, req => service.list(req.auth, req.query)),
    read: controllerAction(200, req => service.read(req.auth, req.params.sourceType, req.params.sourceId)),
    printAudit: controllerAction(200, req => service.recordPrintAudit(req.auth, req.params.sourceType, req.params.sourceId, req.body))
  });
}
