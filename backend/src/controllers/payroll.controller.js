import { controllerAction } from './controller-action.js';
export function createPayrollController(service) {
  return {
    overview: controllerAction(200, req=>service.overview(req.auth)),
    employees: controllerAction(200, req => service.payrollEmployees(req.auth)),
    advanceBalances: controllerAction(200, req => service.advanceBalances(req.auth, req.query)),
    preview: controllerAction(200, req => service.previewStatement(req.auth, req.body)),
    automatic: controllerAction(201, req => service.prepareAutomaticStatement(req.auth, req.body, req.get('Idempotency-Key'))),
    submitAdjustment: controllerAction(201, req => service.submitAdjustment(req.auth, req.body, req.get('Idempotency-Key'))),
    adjustmentDecision: controllerAction(200, req => service.decideAdjustment(req.auth, req.params.id, req.body, req.get('Idempotency-Key'))),
    adjustments: controllerAction(200, req => service.listAdjustments(req.auth, req.query)),
    own: controllerAction(200, req => service.own(req.auth, req.query)),
    listContracts: controllerAction(200, req => service.listContracts(req.auth, req.query)),
    contracts: controllerAction(201, req => service.recordContract(req.auth, req.body, req.get('Idempotency-Key'))),
    submit: controllerAction(201, req => service.submitAdvance(req.auth, req.body, req.get('Idempotency-Key'))),
    decision: controllerAction(200, req => service.decideAdvance(req.auth, req.params.id, req.body, req.get('Idempotency-Key'))),
    list: controllerAction(200, req => service.listAdvances(req.auth, req.query)),
    prepare: controllerAction(201, req => service.prepareStatement(req.auth, req.body, req.get('Idempotency-Key'))),
    statements: controllerAction(200, req => service.listStatements(req.auth, req.query)),
    statementDecision: controllerAction(200, req => service.decideStatement(req.auth, req.params.id, req.body, req.get('Idempotency-Key')))
  };
}
