import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { createGroomingBookingController } from '../controllers/grooming-booking.controller.js';
import { createGroomingService } from '../services/grooming/grooming.service.js';
import { createGroomingShopServices } from '../services/grooming/grooming-shop-services.service.js';
import { createShopShiftSource } from '../services/grooming/shop-shift-source.service.js';
import { createGroomingSlots } from '../services/grooming/grooming-slots.service.js';
import { createGroomingPricing } from '../services/grooming/grooming-pricing.service.js';
import { createGroomingBooking } from '../services/grooming/grooming-booking.service.js';
import { createGroomingAppointmentCode } from '../services/grooming/grooming-appointment-code.service.js';
import { createSessionService } from '../services/session.service.js';
import { requireSession, requireRoles, requireCsrf } from '../middlewares/session.js';
import { createPickupFeeSettings } from '../services/pickup/pickup-fee-settings.service.js';
import { createCounterPickupService, createPickupDrivingRoute } from '../services/counter-booking/counter-pickup.service.js';
import { createGroomingStaffResolution } from '../services/grooming/grooming-staff-resolution.service.js';
import { createGroomingHandBack } from '../services/grooming/grooming-hand-back.service.js';
import { createGroomingStaffController } from '../controllers/grooming-staff.controller.js';
import { createGroomingSitterWork } from '../services/grooming/grooming-sitter-work.service.js';
import { createGroomingSitterController } from '../controllers/grooming-sitter.controller.js';
import { createContactCrypto } from '../services/contact-crypto.service.js';
import { createPrivateImageService } from '../services/private-image.service.js';
import { loadR2Config } from '../config/r2.js';
import { createPayosProvider, loadPayosConfig } from '../services/providers/payos/payos.provider.js';
import { createAdmissionMiddleware, mediaAdmissionFor } from './private-image.routes.js';

// Disabled unless GROOMING_BOOKING_ENABLED=true; needs authentication and provisioned grooming storage.
export function groomingRuntimeModule({
  config, connection, ports = null, env = {}, clock = Date.now, sessionService,
  privateImages: suppliedPrivateImages = null, payos: suppliedPayos = null
}) {
  if (env.GROOMING_BOOKING_ENABLED !== undefined && !['true', 'false'].includes(env.GROOMING_BOOKING_ENABLED)) throw new TypeError('Invalid GROOMING_BOOKING_ENABLED');
  if (env.GROOMING_BOOKING_ENABLED !== 'true' || !config.auth?.enabled || !connection?.db) return null;
  const shopServices = createGroomingShopServices({ connection, clock });
  const shiftSource = createShopShiftSource({ connection, clock });
  const pickup = createCounterPickupService({ connection, settings: createPickupFeeSettings({ connection, clock }),
    facilityCoordinates: env.BOOKING_FACILITY_COORDINATES ? JSON.parse(env.BOOKING_FACILITY_COORDINATES) : null,
    routeDistance: createPickupDrivingRoute({ baseUrl: config.ai?.routingUrl }) });
  const hotline = env.GROOMING_SHOP_HOTLINE?.trim() || env.PAWWORLD_HOTLINE?.trim() || null;
  const pricing = createGroomingPricing({ connection, clock, shopServices, hotline,
    refusalLimit: env.PRODUCT_REFUSAL_LIMIT });
  const slots = createGroomingSlots({ connection, clock, shopServices, shiftSource });
  const booking = createGroomingBooking({ connection, clock, pricing, shiftSource, codes: createGroomingAppointmentCode({ connection }),
    facilityAddress: env.BOOKING_FACILITY_ADDRESS, hotline, pickup });
  const service = createGroomingService({
    shopServices, connection, clock, facilityAddress: env.BOOKING_FACILITY_ADDRESS, hotline, pricing, pickup,
    slots, booking, pickupMapEnabled: env.MAPS_ENABLED === 'true'
  });
  const session = sessionService ?? createSessionService({ connection, clock, tokenSecret: config.auth.tokenSecret, csrfSecret: config.auth.csrfSecret });
  const csrf = requireCsrf(session), controller = createGroomingBookingController(service), router = Router();
  const limiter = () => rateLimit({ windowMs: 300000, limit: 60, keyGenerator: req => String(req.auth.userId), standardHeaders: 'draft-8', legacyHeaders: false });
  const limit = limiter(), bookLimit = limiter();
  router.use((_req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); }, requireSession(session, { clock }));

  const staff = requireRoles('STAFF', 'ADMIN');
  const sitter = requireRoles('PET_SITTER');
  const { contactLookupSecret, contactEncryptionKey } = config.auth ?? {};
  const contactCrypto = contactLookupSecret && contactEncryptionKey
    ? createContactCrypto({ lookupSecret: contactLookupSecret, encryptionKey: contactEncryptionKey })
    : null;
  const r2 = suppliedPrivateImages ? null : loadR2Config(env);
  const privateImages = suppliedPrivateImages ?? (r2 && ports?.privateMedia && config.auth?.tokenSecret
    ? createPrivateImageService({
      connection, media: ports.privateMedia, secret: config.auth.tokenSecret,
      maxImagesPerUser: r2.maxImagesPerUser
    })
    : null);
  const payosConfig = suppliedPayos ? null : loadPayosConfig(env);
  const payos = suppliedPayos ?? (payosConfig ? createPayosProvider(payosConfig) : null);
  const staffService = createGroomingStaffResolution({ connection, clock, contactCrypto, privateImages });
  const handBackService = createGroomingHandBack({
    connection,
    clock,
    payos,
    webOrigin: env.BOOKING_WEB_ORIGIN?.trim() || 'https://pawworldvn.shop'
  });
  const staffController = createGroomingStaffController(staffService, handBackService);
  const readPhoto = createAdmissionMiddleware({ admission: mediaAdmissionFor(connection), work: staffController.photo });
  const sitterService = createGroomingSitterWork({ connection, clock });
  const sitterController = createGroomingSitterController(sitterService);

  router.get('/staff/appointments', staff, staffController.search);
  router.get('/staff/facility-schedule', staff, staffController.facilitySchedule);
  router.get('/staff/appointments/:id', staff, staffController.read);
  router.get('/staff/appointments/:id/refunds', staff, staffController.refunds);
  router.get('/staff/appointments/:id/photos/:photoId', staff, readPhoto);
  router.post('/staff/appointments/:id/picked-up', staff, csrf, staffController.pickedUp);
  router.post('/staff/appointments/:id/check-in', staff, csrf, staffController.checkIn);
  router.get('/staff/appointments/:id/pets/:petId/candidates', staff, staffController.candidates);
  router.get('/staff/appointments/:id/pets/:petId/notes', staff, staffController.petNotes);
  router.post('/staff/appointments/:id/pets/:petId/assign', staff, csrf, staffController.assign);
  router.post('/staff/appointments/:id/pets/:petId/cancel', staff, csrf, staffController.cancel);
  router.post('/staff/appointments/:id/cancel', staff, csrf, staffController.cancelAppointment);
  router.post('/staff/appointments/:id/no-show', staff, csrf, staffController.noShow);
  router.get('/staff/appointments/:id/hand-back-summary', staff, staffController.handBackSummary);
  router.post('/staff/appointments/:id/payments/cash', staff, csrf, staffController.recordCashPayment);
  router.post('/staff/appointments/:id/payments/vietqr', staff, csrf, staffController.createVietQrPayment);
  router.post('/staff/appointments/:id/payments/vietqr/cancel', staff, csrf, staffController.cancelVietQrPayment);
  router.post('/staff/appointments/:id/pets/:petId/hand-back', staff, csrf, staffController.markPetHandedBack);
  router.post('/staff/appointments/:id/hand-back-complete', staff, csrf, staffController.completeHandBack);
  router.post('/staff/appointments/:id/hand-back-unpaid', staff, csrf, staffController.handBackUnpaid);
  router.post('/staff/appointments/:id/delivered', staff, csrf, staffController.markDelivered);

  router.get('/sitter/work', sitter, sitterController.listWork);
  router.get('/sitter/appointments/:id/pets/:petId/notes', sitter, sitterController.listNotes);
  router.post('/sitter/appointments/:id/pets/:petId/start', sitter, csrf, sitterController.start);
  router.post('/sitter/appointments/:id/pets/:petId/ready', sitter, csrf, sitterController.ready);
  router.post('/sitter/appointments/:id/pets/:petId/stop', sitter, csrf, sitterController.stop);
  router.post('/sitter/appointments/:id/pets/:petId/notes', sitter, csrf, sitterController.addNote);

  router.use(requireRoles('CUSTOMER'));
  router.get('/options', controller.options);
  router.post('/slots', csrf, limit, controller.slots);
  router.post('/quotes', csrf, limit, controller.quote);
  router.post('/pickup-quotes', csrf, limit, controller.pickupQuote);
  router.post('/appointments', csrf, bookLimit, controller.book);
  router.post('/appointments/:id/cancel', csrf, bookLimit, controller.cancelAppointment);
  router.get('/appointments', controller.listAppointments);
  router.get('/appointments/:id', controller.readAppointment);
  return { name: 'grooming', mount: '/api/v1/grooming', router, service, pricing, slots, booking, staffService, handBackService, sitterService };
}
