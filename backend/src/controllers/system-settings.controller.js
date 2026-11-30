import { metadata } from '../utils/app-error.js';
function respond(res, req, status, data) {
  return res.status(status).json({ data, meta: metadata(req) });
}

export function createSystemSettingsController({ service } = {}) {
  return {
    getServiceCatalog: async (req, res) =>
      respond(res, req, 200, await service.overview()),
    createServiceCatalogVisibility: async (req, res) =>
      respond(
        res,
        req,
        201,
        await service.updateCatalogVisibility({
          body: req.body,
          actor: req.auth
        })
      ),
    getFaultyProductReportDays: async (req, res) =>
      respond(res, req, 200, await service.currentFaultyProductReportDays()),
    updateFaultyProductReportDays: async (req, res) =>
      respond(
        res,
        req,
        200,
        await service.updateFaultyProductReportDays({
          body: req.body,
          actor: req.auth
        })
      )
  };
}

export function createBookingPolicyController(policy) {
  return {
    overview: async (req, res) => respond(res, req, 200, await policy.overview()),
    update: async (req, res) => respond(res, req, 200, await policy.update(req.auth, req.body))
  };
}

export function createPickupSettingsController(pickup) {
  return {
    current: async (req, res) => respond(res, req, 200, await pickup.current()),
    history: async (req, res) => respond(res, req, 200, await pickup.history()),
    update: async (req, res) => respond(res, req, 201, await pickup.update(req.auth, req.body))
  };
}
