import { createBookingPolicyService } from './booking-policy.service.js';
import { AppError } from '../../utils/app-error.js';
import { listPreviousPetSitters } from '../customer-care-history.service.js';
import { decisionSnapshotModels } from '../../models/decision-snapshot.model.js';
import { petCareModels } from '../../models/pet-care.model.js';
import { bookingCheckoutInput } from '../../validators/booking-checkout.validator.js';
import { validatePricingSelection, assertSingleBookingPet, assertSingleBookingService } from '../../validators/pricing-selection.validator.js';
import { exact, fail } from '../../validators/pet-care.validator.js';
import { createServiceAreaCatalog } from '../service-area-catalog.service.js';
import { isAddressWithinOperationalCoverage } from '../../utils/service-area-bounds.js';
import { readServicePresentation, onlineVisitLocations } from '../service-presentation.service.js';
import { findOverlappingGroomingPet, findOverlappingPetVisit } from '../pet-schedule-occupancy.service.js';

export function createCheckoutAvailabilityService({ connection, repository, clock = Date.now, facilityAddress, facilityCoordinates, demoWindow = null }) {
  const { DecisionSnapshot } = decisionSnapshotModels(connection), { Pet, CustomerAddress } = petCareModels(connection);
  const bookingPolicy = createBookingPolicyService({ connection, clock, demoWindow });
  async function guard(actor, visit, session) {
    if (!repository) fail('SCHEDULING_UNAVAILABLE', 'Employee scheduling unavailable', 503);
    const sitterId = String(visit.requestedSitterId);
    await repository.employeeGuard(sitterId, session);
    await repository.eligible(sitterId, visit, session);
  }
  return {
    guard,
    async search(actor, body) {
      if (actor?.state !== 'ACTIVE' || !actor.roles?.includes('CUSTOMER') || actor.synthetic) fail('FORBIDDEN', 'Customer required', 403);
      if (!repository) fail('SCHEDULING_UNAVAILABLE', 'Employee scheduling unavailable', 503);
      exact(body, ['quoteId', 'visit', 'directory', 'page'], ['quoteId', 'visit']);
      if ((body.directory !== undefined && body.directory !== true) || (body.page !== undefined && body.directory !== true)) fail('VALIDATION_FAILED', 'Invalid directory request');
      const input = bookingCheckoutInput({ quoteId: body.quoteId, visits: [body.visit], acceptServicePolicies: true }), row = input.visits[0];
      const at = clock();
      const { noticeHours, noticeMinutes } = await bookingPolicy.current(new Date(at));
      if (row.startAt.getTime() < at + noticeMinutes * 60000) {
        throw new AppError(422, 'BOOKING_NOTICE_REQUIRED',
          `Vui lòng đặt lịch trước ít nhất ${noticeMinutes} phút.`, { noticeHours, noticeMinutes });
      }
      // A prepay checkout cannot confirm a visit at its own payment expiry.
      if (demoWindow && row.startAt.getTime() <= at + demoWindow.paymentWindowMinutes * 60000) {
        throw new AppError(422, 'VALIDATION_FAILED', 'Visit must start after payment window');
      }
      const quote = await DecisionSnapshot.findOne({ _id: input.quoteId, ownerId: actor.userId, kind: 'QUOTE' }).select('+snapshot').lean();
      if (!quote) fail('RESOURCE_NOT_FOUND', 'Current owned quote required', 404);
      if (!(new Date(quote.expiresAt).getTime() > at)) fail('CHECKOUT_QUOTE_EXPIRED', 'Quote expired', 409);
      const rawItems = quote.snapshot.input?.items;
      if (!Array.isArray(rawItems) || !rawItems.length || !rawItems[row.itemIndex]) fail('VALIDATION_FAILED', 'Quoted item required');
      const selections = rawItems.map(item => validatePricingSelection(item));
      assertSingleBookingPet(selections);
      assertSingleBookingService(selections);
      const selection = selections[row.itemIndex], quoted = quote.snapshot.result?.items?.[row.itemIndex];
      const presentation = await readServicePresentation(connection, selection.serviceId);
      if (!onlineVisitLocations(presentation).includes(row.location)) fail('VALIDATION_FAILED', 'Service location unsupported');
      const pets = await Pet.find({ _id: { $in: selection.petIds }, ownerId: actor.userId, state: 'ACTIVE' }).lean();
      if (pets.length !== selection.petIds.length || pets.some(pet => !quoted?.petVersions?.some(p => p.id === String(pet._id) && p.version === pet.version)))
        fail('QUOTE_CHANGED', 'Pet profile changed', 409);
      if (selection.dayCount) return { sitters: [], status: 'STAFF_CARE_PLAN_REQUIRED', complete: true };
      const address = row.location !== 'FACILITY' && await CustomerAddress.findOne({ _id: row.addressId, ownerId: actor.userId, state: 'ACTIVE', profileHidden: { $ne: true } }).select('+point').lean();
      if (row.location !== 'FACILITY' && !address) fail('CHECKOUT_ADDRESS_UNAVAILABLE', 'Owned confirmed address required', 404);
      if (address) {
        try { await createServiceAreaCatalog(connection).assertOpen(address.areaCode); }
        catch (error) {
          if (error.code === 'WORK_AREA_CLOSED') fail('ADDRESS_OUT_OF_SERVICE_AREA', 'Rất tiếc, chúng tôi chưa phục vụ địa chỉ này.', 422);
          throw error;
        }
        if (!address.pointConfirmedAt) fail('CHECKOUT_ADDRESS_UNAVAILABLE', 'Owned confirmed address required', 404);
        if (!isAddressWithinOperationalCoverage({ point: address.point, areaCode: address.areaCode })) {
          fail('ADDRESS_OUT_OF_SERVICE_AREA', 'Rất tiếc, chúng tôi chưa phục vụ địa chỉ này.', 422);
        }
      }
      const visit = { ...row, serviceId: selection.serviceId, endAt: new Date(row.startAt.getTime() + selection.durationMinutes * 60000),
        areaCode: address?.areaCode ?? 'DISTRICT_HAI_BA_TRUNG', snapshots: { pets, serviceAddress: facilityAddress,
          point: address?.point ?? (facilityCoordinates ? { type: 'Point', coordinates: facilityCoordinates } : undefined) } };
      const col = name => connection.db.collection(name);
      const interval = { startAt: visit.startAt, endAt: visit.endAt, petIds: pets.map(pet => pet._id) };
      const conflict = await findOverlappingPetVisit(col, interval) ?? await findOverlappingGroomingPet(col, interval);
      if (conflict) throw new AppError(409, 'VISIT_SCHEDULE_OVERLAP', 'A pet already has an overlapping visit', { fieldErrors: { petName: pets[0].name } });
      if (row.location === 'FACILITY' && !facilityAddress) fail('FACILITY_ADDRESS_REQUIRED', 'Facility address unavailable', 409);
      const previousSitters = await listPreviousPetSitters(connection.db, actor.userId, selection.petIds);
      const sitters = [], deadline = Date.now() + 10000;
      for (const sitter of previousSitters) {
        if (Date.now() >= deadline) {
          sitters.push({ ...sitter, eligible: false, unavailableReason: 'SCHEDULING_UNAVAILABLE' });
          continue;
        }
        try {
          await repository.eligible(sitter.id, visit);
          sitters.push({ ...sitter, eligible: true, unavailableReason: null });
        } catch (error) {
          if (error.status !== 409) throw error;
          sitters.push({ ...sitter, eligible: false, unavailableReason: error.code });
        }
      }
      return {
        sitters,
        nextPage: null,
        complete: true,
        status: sitters.length ? 'PREFERRED_SITTERS' : 'NO_PREVIOUS_SITTER'
      };
    }
  };
}
