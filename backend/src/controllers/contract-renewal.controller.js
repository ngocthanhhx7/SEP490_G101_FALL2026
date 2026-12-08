import { controllerAction } from './controller-action.js';
import { AppError } from '../utils/app-error.js';

// Replacement contracts need the private contact crypto; without it the workflow reports itself unavailable.
export function createContractRenewalController(service) {
  const unavailable = () => { throw new AppError(503, 'CONTRACT_PRIVATE_STORAGE_UNAVAILABLE', 'Contract workflow is not configured'); };
  const call = work => req => (service ? work(req) : unavailable());
  return {
    get: controllerAction(200, call(req => service.get(req.auth, req.params.employeeId))),
    save: controllerAction(201, call(req => service.save(req.auth, req.params.employeeId, req.body, req.get('Idempotency-Key')))),
    decide: controllerAction(200, call(req => service.decide(req.auth, req.params.employeeId, req.params.documentId, req.body, req.get('Idempotency-Key'))))
  };
}
