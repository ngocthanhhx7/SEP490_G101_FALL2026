import express, { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { privateResponse } from '../middlewares/private-response.js';
import { createServiceCatalogController } from '../controllers/service-catalog.controller.js';
import { createServicePhotoController } from '../controllers/service-photo.controller.js';
import { SERVICE_PHOTO_LIMITS, SERVICE_PHOTO_TYPES } from '../constants/service-photos.js';
import { errorPayload } from '../utils/app-error.js';
import { createMediaAdmission, createAdmissionMiddleware, parseBody } from './private-image.routes.js';
import {
  requireCsrf,
  requireRoles,
  requireSession
} from '../middlewares/session.js';
import { serviceModel } from '../models/service.model.js';
import { serviceVersionModel } from '../models/service-version.model.js';
import { servicePolicyVersionModel } from '../models/service-policy-version.model.js';
import { createSessionService } from '../services/session.service.js';
import { createServiceCatalogService } from '../services/service-catalog.service.js';
import { createServicePhotoService } from '../services/service-photo.service.js';
import { createServiceLocationManagement } from '../services/counter-booking/service-location-management.service.js';
import { controllerAction } from '../controllers/controller-action.js';
import { createPublicServicePricing } from '../services/pricing/public-service-pricing.service.js';

export function serviceCatalogModule({
  config,
  connection,
  priceProvider,
  catalogSettings,
  env = {},
  sessionService: suppliedSessionService,
  clock = Date.now
} = {}) {
  if (
    !config ||
    !connection ||
    typeof priceProvider?.getActivePrice !== 'function' ||
    typeof catalogSettings?.isEnabledAt !== 'function'
  ) {
    throw new TypeError('Service catalog integration ports are required');
  }
  const service = createServiceCatalogService({
    connection,
    Service: serviceModel(connection),
    ServiceVersion: serviceVersionModel(connection),
    PolicyVersion: servicePolicyVersionModel(connection),
    priceProvider,
    catalogSettings,
    publicServicePricing: createPublicServicePricing({ connection, clock,
      routingConfigured: Boolean(config.ai?.routingUrl && env.BOOKING_FACILITY_COORDINATES),
      facilityAddress: env.BOOKING_FACILITY_ADDRESS || null }),
    groomingBookingEnabled: env.GROOMING_BOOKING_ENABLED === 'true' && config.auth?.enabled === true,
    clock
  });
  const photos = createServicePhotoController(createServicePhotoService({ connection, clock }));
  const router = Router();
  router.get('/', createServiceCatalogController({ service }).getRoot);

  if (config.auth?.enabled) {
    const sessionService =
      suppliedSessionService ??
      createSessionService({
        connection,
        clock,
        tokenSecret: config.auth.tokenSecret,
        csrfSecret: config.auth.csrfSecret
      });
    const staff = [
      privateResponse,
      requireSession(sessionService, { clock }),
      requireRoles('STAFF')
    ];
    const admin = [
      privateResponse,
      requireSession(sessionService, { clock }),
      requireRoles('ADMIN')
    ];
    const csrf = requireCsrf(sessionService);
    const serviceLocations = createServiceLocationManagement({ connection, clock });
    router.put('/admin/:id/locations', ...admin, csrf,
      controllerAction(200, req => serviceLocations.update(req.auth, req.params.id, req.body)));

    router.get(
      '/admin',
      ...staff,
      createServiceCatalogController({ service }).getAdmin
    );
    router.post(
      '/admin',
      ...admin,
      csrf,
      createServiceCatalogController({ service }).createAdmin
    );
    router.put(
      '/admin/:id',
      ...admin,
      csrf,
      createServiceCatalogController({ service }).replaceAdminById
    );
    router.post(
      '/admin/:id/policies',
      ...admin,
      csrf,
      createServiceCatalogController({ service }).createAdminByIdPolicies
    );
    const photoRate = rateLimit({
      windowMs: 60000,
      limit: 30,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      keyGenerator: (req) => req.auth.userId
    });
    const photoAdmission = createMediaAdmission({ limit: 2 });
    const parsePhoto = express.raw({ type: SERVICE_PHOTO_TYPES, limit: SERVICE_PHOTO_LIMITS.maxBytes });
    const uploadPhoto = createAdmissionMiddleware({
      admission: photoAdmission,
      work: async (req, res) => {
        await parseBody(parsePhoto, req, res);
        return photos.upload(req, res);
      }
    });
    router.post('/admin/:serviceId/photos', ...admin, csrf, photoRate, uploadPhoto);
    router.put('/admin/:serviceId/photos/:photoIndex', ...admin, csrf, photoRate, uploadPhoto);
    router.delete('/admin/:serviceId/photos/:photoIndex', ...admin, csrf, photoRate, photos.remove);
    router.get('/admin/:serviceId/photos/:digest', ...staff, photos.readAdmin);
  }

  const publicPhotoRate = rateLimit({
    windowMs: 60000,
    limit: 600,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (req, res) => res.status(429).json(errorPayload(req, 'RATE_LIMITED', 'Too many requests'))
  });
  router.get('/:serviceId/photos/:digest', publicPhotoRate, photos.read);

  return {
    name: 'service-catalog',
    mount: '/api/v1/services',
    router,
    catalog: service
  };
}
