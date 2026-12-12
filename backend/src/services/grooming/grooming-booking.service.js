import { createHash } from 'node:crypto';
import { Types } from 'mongoose';
import { groomingModels } from '../../models/grooming-appointment.model.js';
import {
  GROOMING_CANCEL_MIN_LEAD_MINUTES, GROOMING_MIN_LEAD_MINUTES, GROOMING_RELEASED_PET_STATUS
} from '../../constants/grooming.js';
import { groomingCoveredSlots, groomingLocalDate, groomingLocalTime, groomingSlotKey, groomingWindow } from '../../utils/grooming-slot-time.js';
import {
  groomingAppointmentId, groomingBookingInput, groomingCancelInput, groomingIdempotencyKey, groomingListQuery
} from '../../validators/grooming-booking.validator.js';
import { AppError } from '../../utils/app-error.js';
import { fail } from '../../validators/pet-care.validator.js';
import { createUnitOfWork } from '../unit-of-work.service.js';
import { paginate } from '../pagination.service.js';
import { createEmployeeScheduleRepository } from '../employee-scheduling/employee-schedule.repository.js';
import { assertGroomingReservations } from './grooming-reservation.service.js';
import { petCareModels } from '../../models/pet-care.model.js';
import { payrollModels } from '../../models/payroll.model.js';
import { assertNoUnpaidGrooming } from './grooming-unpaid.service.js';
import { assertOnlineGroomingNoShowAllowed } from './grooming-no-show.service.js';
import { recordCounterGroomingRefunds } from './grooming-refund.service.js';
import { findOverlappingGroomingPet, findOverlappingPetVisit } from '../pet-schedule-occupancy.service.js';
import { calculateGroomingPayable, isCounterPaidGroomingNoShow } from './grooming-payable.service.js';
import { GROOMING_DISPLAY_REFUND_SOURCE_TYPES } from '../../constants/grooming.js';

const MAX_ATTEMPTS = 4;
const CANCEL_LEAD_MS = GROOMING_CANCEL_MIN_LEAD_MINUTES * 60000;
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const notFound = () => new AppError(404, 'RESOURCE_NOT_FOUND', 'Appointment not found');
const slotTaken = startAt => new AppError(409, 'GROOMING_SLOT_TAKEN', 'The time slot is no longer available', { startAt: startAt.toISOString() });
const idempotencyConflict = () => new AppError(409, 'IDEMPOTENCY_CONFLICT', 'This idempotency key was used for a different request');
const notCancellable = status => new AppError(409, 'GROOMING_APPOINTMENT_NOT_CANCELLABLE', 'Lịch hẹn này không còn huỷ được.', { status });
const cancelTooLate = (startAt, hotline) => new AppError(409, 'GROOMING_CANCEL_TOO_LATE', hotline
  ? `Lịch hẹn này không còn huỷ được tại đây. Vui lòng gọi cửa hàng theo số ${hotline}.`
  : 'Lịch hẹn này không còn huỷ được tại đây. Vui lòng gọi cửa hàng.', { startAt: startAt.toISOString(), hotline });

function deriveCustomerGroomingPaymentStatus(doc, payable) {
  if (isCounterPaidGroomingNoShow(doc)) return 'PAID';
  if (doc.createdChannel === 'COUNTER' && doc.counterPaymentState === 'AWAITING_PAYMENT') return 'AWAITING_PAYMENT';
  if (!payable?.valid) return doc.payment ? 'PAID' : 'UNPAID';
  if (payable.readyPetCount === 0 && ['CANCELLED', 'NO_SHOW', 'CLOSED_NO_CHARGE'].includes(doc.status)) return 'NO_CHARGE';
  if (payable.remainingDueVnd === 0 && (payable.prepaidAppliedVnd > 0 || payable.paidVnd > 0)) return 'PAID';
  if (payable.prepaidAppliedVnd > 0 || payable.paidVnd > 0) return 'PARTIAL';
  return 'UNPAID';
}

// What the customer sees: no check-in photos, internal notes or staff identities.
export function toGroomingAppointmentView(doc, hotline = null, extra = {}) {
  const payable = calculateGroomingPayable(doc);
  const paymentStatus = deriveCustomerGroomingPaymentStatus(doc, payable);
  const invoiceEligible = paymentStatus === 'PAID' || ['HANDED_BACK_PAID', 'NOT_PAID'].includes(doc.status);
  const { tipVnd: rawPayableTipVnd, ...customerPayable } = payable;
  return {
    id: String(doc._id), code: doc.code, status: doc.status,
    createdChannel: doc.createdChannel ?? 'ONLINE',
    executionWorkflow: 'GROOMING',
    serviceLocation: 'FACILITY',
    slot: { startAt: doc.slot.startAt.toISOString(), endAt: doc.slot.endAt.toISOString(), localDate: doc.slot.localDate, startLocalTime: doc.slot.startLocalTime },
    pets: doc.pets.map(pet => ({
      petId: String(pet.petId), name: pet.petSnapshot.name, status: pet.status, durationMinutes: pet.durationMinutes, finalPriceVnd: pet.finalPriceVnd,
      ...(pet.careNote ? { careNote: pet.careNote } : {}),
      services: pet.services.map(service => ({ serviceId: String(service.serviceId), name: service.name, durationMinutes: service.durationMinutes,
        sizeLabel: service.sizeLabel ?? null, priceVnd: service.priceVnd })),
      ...(Number.isSafeInteger(pet.surchargeVnd) ? { surchargeVnd: pet.surchargeVnd } : {}),
      ...(pet.surchargeLabel ? { surchargeLabel: pet.surchargeLabel } : {}),
      ...(Array.isArray(pet.surchargeRuleCodes) && pet.surchargeRuleCodes.length ? { surchargeRuleCodes: pet.surchargeRuleCodes } : {}),
      ...(typeof pet.surchargeConsent === 'boolean' ? { surchargeConsent: pet.surchargeConsent } : {}),
      ...(pet.surchargeReason ? { surchargeReason: pet.surchargeReason } : {}),
      ...(pet.surchargeConsentMethod ? { surchargeConsentMethod: pet.surchargeConsentMethod } : {}),
      ...(pet.surchargeConsentAt ? { surchargeConsentAt: pet.surchargeConsentAt instanceof Date ? pet.surchargeConsentAt.toISOString() : pet.surchargeConsentAt } : {}),
      ...(Number.isSafeInteger(pet.surchargeBeforeVnd) ? { surchargeBeforeVnd: pet.surchargeBeforeVnd } : {}),
      ...(Number.isSafeInteger(pet.surchargeAfterVnd) ? { surchargeAfterVnd: pet.surchargeAfterVnd } : {}),
      ...(pet.startedAt ? { startedAt: pet.startedAt instanceof Date ? pet.startedAt.toISOString() : pet.startedAt } : {}),
      ...(pet.readyAt ? { readyAt: pet.readyAt instanceof Date ? pet.readyAt.toISOString() : pet.readyAt } : {}),
      ...(pet.stoppedAt ? { stoppedAt: pet.stoppedAt instanceof Date ? pet.stoppedAt.toISOString() : pet.stoppedAt } : {}),
      ...(pet.stopReason ? { stopReason: pet.stopReason } : {}),
      handedBack: Boolean(pet.handedBack),
      ...(pet.handedBackAt ? { handedBackAt: pet.handedBackAt instanceof Date ? pet.handedBackAt.toISOString() : pet.handedBackAt } : {})
    })),
    pricing: { subtotalVnd: doc.pricing.subtotalVnd, tierDiscountVnd: doc.pricing.tierDiscountVnd, totalVnd: doc.pricing.totalVnd, currency: doc.pricing.currency },
    ...(payable.valid ? { payable: { ...customerPayable, gratuityVnd: rawPayableTipVnd } } : {}),
    billingStatus: paymentStatus,
    invoiceStatus: invoiceEligible ? 'PENDING_PROVIDER_CONFIG' : 'NOT_DUE',
    shopPayments: (doc.shopPayments ?? []).map(item => ({
      entryId: item.paymentId,
      method: item.method,
      amountVnd: item.amountVnd,
      gratuityVnd: item.tipVnd ?? 0,
      paidAt: item.paidAt instanceof Date ? item.paidAt.toISOString() : item.paidAt,
      ...(item.payosOrderCode ? { payosOrderCode: item.payosOrderCode } : {}),
      ...(item.providerTransactionReference ? { providerTransactionReference: item.providerTransactionReference } : {})
    })),
    refunds: Array.isArray(extra.refunds) ? extra.refunds : [],
    ...(doc.pickup ? { pickup: { addressText: doc.pickup.addressText, distanceMeters: doc.pickup.distanceMeters, feeVnd: doc.pickup.feeVnd } } : {}),
    ...(doc.prepaid ? { prepaid: { amountVnd: doc.prepaid.amountVnd, method: doc.prepaid.method, paidAt: doc.prepaid.paidAt } } : {}),
    ...(doc.counterPaymentState ? { counterPaymentState: doc.counterPaymentState, counterPaymentDeadlineAt: doc.counterPaymentDeadlineAt ?? null } : {}),
    tier: { code: doc.tier.code ?? null, discountBps: doc.tier.discountBps ?? 0, discountBlockedReason: doc.tier.discountBlockedReason ?? null },
    shop: { address: doc.shop.address, hotline },
    depositRequired: false,
    bookedAt: doc.bookedAt.toISOString(),
    ...(doc.checkIn?.at ? { checkedInAt: doc.checkIn.at instanceof Date ? doc.checkIn.at.toISOString() : doc.checkIn.at } : {}),
    ...(doc.handedBackAt ? { handedBackAt: doc.handedBackAt instanceof Date ? doc.handedBackAt.toISOString() : doc.handedBackAt } : {}),
    ...(doc.closedAt ? { closedAt: doc.closedAt instanceof Date ? doc.closedAt.toISOString() : doc.closedAt } : {}),
    ...(doc.cancellation?.at ? { cancellation: { at: doc.cancellation.at.toISOString(), byRole: doc.cancellation.byRole } } : {})
  };
}

// Booking of a shop grooming appointment (UC-58 step 5, GBR-40):
//  - price and capacity are recomputed here, never taken from the customer;
//  - distinct qualified employees are reserved in one transaction across the existing employee guards;
//  - the same Idempotency-Key with the same content answers with the appointment already saved.
export function createGroomingBooking({ connection, clock = Date.now, pricing, shiftSource, codes, facilityAddress = null, hotline = null, pickup }) {
  const col = name => connection.db.collection(name);
  const { GroomingAppointment } = groomingModels(connection);
  const employee = createEmployeeScheduleRepository({ connection, clock, coverageAreas: [] });
  const { Pet } = petCareModels(connection);
  const { PayrollMonthGuard } = payrollModels(connection);
  const uow = createUnitOfWork(connection);
  const address = facilityAddress?.trim() || null;
  const contact = hotline?.trim() || null;

  function checkStart(startAt, now, counter = false) {
    if (counter ? (startAt.getTime() > now + 30 * 86400000 || startAt.getTime() < now)
      : !groomingWindow(now).dates.includes(groomingLocalDate(startAt)))
      fail('VALIDATION_FAILED', 'Slot is outside the booking window');
    if (startAt.getTime() < now + (counter ? 120 : GROOMING_MIN_LEAD_MINUTES) * 60000)
      fail('VALIDATION_FAILED', 'Slot starts too soon');
  }

  // Each pet's own service interval can conflict with another appointment or a visit.
  async function assertPetsFree(pets, startAt, session) {
    for (const pet of pets) {
      const endAt = new Date(+startAt + pet.durationMinutes * 60000);
      const interval = { petIds: [pet.petId], startAt, endAt, session };
      if (await findOverlappingGroomingPet(col, interval)) {
        throw new AppError(409, 'GROOMING_PET_ALREADY_BOOKED', `${pet.petSnapshot.name} đã có lịch tại cửa hàng vào giờ này. Vui lòng chọn giờ khác.`,
          { petId: String(pet.petId), petName: pet.petSnapshot.name });
      }
      if (await findOverlappingPetVisit(col, interval))
        fail('VISIT_SCHEDULE_OVERLAP', 'A pet already has an overlapping visit', 409);
    }
  }

  async function book(customerId, body, rawKey, { session: outerSession = null, counter = null } = {}) {
    const input = groomingBookingInput(body), key = groomingIdempotencyKey(rawKey);
    const owner = new Types.ObjectId(String(customerId));
    const commandId = digest([String(customerId), 'grooming-book', key]);
    const fingerprint = digest({ startAt: input.startAt.toISOString(), expectedTotalVnd: input.expectedTotalVnd, ...(input.pickup ? { pickup: input.pickup } : {}),
      pets: [...input.pets].sort((a, b) => a.petId.localeCompare(b.petId)).map(pet => ({ ...pet, serviceIds: [...pet.serviceIds].sort() })) });
    const replay = async session => {
      const prior = await GroomingAppointment.findOne({ 'requestReceipt.key': commandId }).select('+requestReceipt').session(session ?? null).lean();
      if (prior && prior.requestReceipt.fingerprint !== fingerprint) throw idempotencyConflict();
      return prior?.requestReceipt.result ?? null;
    };
    const earlier = await replay(outerSession);
    if (earlier) return earlier;

    const now = clock();
    checkStart(input.startAt, now, Boolean(counter));
    if (!address) throw new AppError(409, 'FACILITY_ADDRESS_REQUIRED', 'The shop address is not configured');
    const code = await codes.nextCode({ session: outerSession });
    const work = async session => {
      const winner = await replay(session);
      if (winner) return winner;
      const customer = await connection.db.collection('users').findOneAndUpdate({ _id: owner, state: 'ACTIVE', roles: 'CUSTOMER', synthetic: { $ne: true } },
        { $inc: { schedulingGuardVersion: 1 } }, { session, returnDocument: 'after' });
      if (!customer) fail('FORBIDDEN', 'Current customer account required', 403);
      await assertNoUnpaidGrooming(connection, customerId, session);
      if (!counter) {
        await assertOnlineGroomingNoShowAllowed(connection, customerId, { clock, hotline: contact, session });
      }
      const priced = await pricing.price(String(customerId), { pets: input.pets }, { session, counter: Boolean(counter) });
      for (const { pet } of [...priced.pets].sort((a, b) => String(a.pet._id).localeCompare(String(b.pet._id)))) {
        const guarded = await Pet.collection.updateOne({ _id: pet._id, ownerId: owner, state: 'ACTIVE', version: pet.version },
          { $inc: { bookingGuard: 1 } }, { session });
        if (!guarded.matchedCount) fail('VERSION_CONFLICT', 'Pet changed during booking', 409);
      }
      if (input.pickup && !pickup) fail('PICKUP_DISTANCE_UNAVAILABLE', 'Pickup distance unavailable', 503);
      const pickupSnapshot = input.pickup ? await pickup.confirm(String(customerId), input.pickup, session, { counter: Boolean(counter) }) : null;
      const payableVnd = priced.totalVnd + (pickupSnapshot?.feeVnd ?? 0);
      if (!Number.isSafeInteger(payableVnd)) fail('PRICE_OVERFLOW', 'Price exceeds supported range');
      if (payableVnd !== input.expectedTotalVnd) {
        throw new AppError(409, 'GROOMING_PRICE_CHANGED', 'Giá vừa thay đổi. Vui lòng xem lại giá cuối trước khi xác nhận.',
          { expectedTotalVnd: input.expectedTotalVnd, totalVnd: payableVnd });
      }
      const careNoteByPet = new Map(input.pets.filter(row => row.careNote).map(row => [String(row.petId), row.careNote]));
      const pets = priced.pets.map(row => {
        const careNote = careNoteByPet.get(String(row.pet._id));
        return {
          petId: row.pet._id,
          petSnapshot: { name: row.pet.name, species: row.pet.species, ...(row.pet.breedCode ? { breedCode: row.pet.breedCode } : {}),
            ...(row.pet.weightKg === undefined ? {} : { weightKg: row.pet.weightKg }), petVersion: row.pet.version ?? 0, traits: row.pet.traits ?? [] },
          services: row.lines.map(line => ({ serviceId: new Types.ObjectId(line.serviceId), serviceVersion: line.serviceVersion, name: line.label,
            durationMinutes: line.durationMinutes, ...(line.sizeLabel ? { sizeLabel: line.sizeLabel } : {}), priceVnd: line.amountVnd,
            priceVersion: line.priceVersion, policyVersion: line.policyVersion })),
          answers: row.answers,
          ...(careNote ? { careNote } : {}),
          finalPriceVnd: row.priceVnd, durationMinutes: row.durationMinutes,
          slotKeys: groomingCoveredSlots(input.startAt, row.durationMinutes).map(groomingSlotKey)
        };
      });
      const longestMinutes = Math.max(...pets.map(pet => pet.durationMinutes));
      const slot = { startAt: input.startAt, endAt: new Date(input.startAt.getTime() + longestMinutes * 60000),
        localDate: groomingLocalDate(input.startAt), startLocalTime: groomingLocalTime(input.startAt) };

      await assertPetsFree(pets, slot.startAt, session);
      const services = [...new Set(input.pets.flatMap(row => row.serviceIds))];
      let roster = await shiftSource.openRoster({ serviceIds: services, from: slot.startAt, to: slot.endAt, session });
      const selected = assertGroomingReservations(roster, pets, slot.startAt);
      for (const sitterId of [...selected].sort()) await employee.employeeGuard(sitterId, session);
      // Guard writes serialize with home assignment, availability, leave, profile
      // and employment mutations. Retry recomputes capacity and price from scratch.
      roster = await shiftSource.openRoster({ serviceIds: services, from: slot.startAt, to: slot.endAt, session });
      const verified = assertGroomingReservations(roster, pets, slot.startAt);
      if (verified.some((id, index) => id !== selected[index])) throw slotTaken(input.startAt);
      pets.forEach((pet, index) => { pet.reservedSitterId = new Types.ObjectId(selected[index]); });
      const at = new Date(now);
      const doc = new GroomingAppointment({
        code, customerId: owner, slot, status: 'BOOKED', pets,
        tier: { code: priced.tier.code, discountBps: priced.tier.discountBps, discountBlockedReason: priced.tier.blockedReason,
          ...(priced.tier.policyVersion ? { policyVersion: priced.tier.policyVersion } : {}) },
        pricing: { subtotalVnd: priced.subtotalVnd, tierDiscountVnd: priced.tierDiscountVnd, totalVnd: payableVnd, currency: 'VND',
          ...(pickupSnapshot ? { pickupFeeVnd: pickupSnapshot.feeVnd } : {}) },
        ...(pickupSnapshot ? { pickup: pickupSnapshot } : {}),
        ...(counter ? { createdChannel: 'COUNTER', createdBy: new Types.ObjectId(counter.staffId),
          counterCheckoutId: counter.receiptId, counterPaymentState: counter.phase === 'PENDING' ? 'AWAITING_PAYMENT' : 'PAID',
          ...(counter.expiresAt ? { counterPaymentDeadlineAt: counter.expiresAt } : {}),
          ...(counter.phase === 'PENDING' ? {} : {
            payment: { method: counter.method === 'COUNTER_CASH' ? 'CASH' : 'VIETQR',
              amountVnd: payableVnd, paidAt: counter.paidAt, receivedBy: new Types.ObjectId(counter.staffId) },
            prepaid: { receiptId: counter.receiptId, amountVnd: payableVnd, method: counter.method,
              receivedBy: new Types.ObjectId(counter.staffId), paidAt: counter.paidAt }
          }),
          ...(counter.responsibilityConsent ? { responsibilityConsent: counter.responsibilityConsent } : {}) } : {}),
        shop: { address }, bookedAt: at
      });
      const plain = doc.toObject();
      const view = toGroomingAppointmentView(plain, contact);
      doc.requestReceipt = { key: commandId, fingerprint, result: view };
      await doc.validate();
      await GroomingAppointment.collection.insertOne(doc.toObject(), { session });
      return view;
    };
    if (outerSession) return work(outerSession);
    const run = () => uow.run(work);
    // Receipt/code uniqueness conflicts retry the transaction and read the committed receipt.
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await run();
      } catch (error) {
        if (error?.code !== 11000 || attempt >= MAX_ATTEMPTS) throw error;
      }
    }
  }

  // Customer cancellation (UC-58 postcondition, GBR-40): free until 2 hours before startAt.
  // Uses the same customer -> pet -> employee guard order as booking so concurrent bookings
  // and cancellations serialize cleanly without corrupting held places.
  async function cancel(customerId, appointmentId, body) {
    groomingCancelInput(body);
    const id = groomingAppointmentId(appointmentId);
    if (!id) throw notFound();
    const owner = new Types.ObjectId(String(customerId));
    const run = () => uow.run(async session => {
      const customer = await connection.db.collection('users').findOneAndUpdate(
        { _id: owner, state: 'ACTIVE', roles: 'CUSTOMER', synthetic: { $ne: true } },
        { $inc: { schedulingGuardVersion: 1 } }, { session, returnDocument: 'after' }
      );
      if (!customer) fail('FORBIDDEN', 'Current customer account required', 403);
      const doc = await GroomingAppointment.findOne({ _id: id, customerId: owner, counterProfileHidden: { $ne: true } }).session(session).lean();
      if (!doc) throw notFound();
      if (doc.status !== 'BOOKED') throw notCancellable(doc.status);
      const now = clock();
      if (doc.slot.startAt.getTime() - now < CANCEL_LEAD_MS) throw cancelTooLate(doc.slot.startAt, contact);
      const petIds = [...new Set(doc.pets.map(pet => String(pet.petId)))].sort();
      for (const petId of petIds) {
        await Pet.collection.updateOne({ _id: new Types.ObjectId(petId), ownerId: owner }, { $inc: { bookingGuard: 1 } }, { session });
      }
      const sitterIds = [...new Set(doc.pets
        .filter(pet => pet.reservedSitterId && pet.status !== GROOMING_RELEASED_PET_STATUS)
        .map(pet => String(pet.reservedSitterId)))].sort();
      for (const sitterId of sitterIds) {
        await PayrollMonthGuard.findOneAndUpdate({ _id: `employee:${sitterId}` }, { $inc: { version: 1 } }, { upsert: true, session });
      }
      const at = new Date(now);
      const updated = await GroomingAppointment.findOneAndUpdate(
        { _id: id, customerId: owner, status: 'BOOKED', version: doc.version ?? 0 },
        {
          $set: {
            status: 'CANCELLED',
            closedAt: at,
            cancellation: { at, byRole: 'CUSTOMER', byUserId: owner },
            'pets.$[].status': GROOMING_RELEASED_PET_STATUS
          },
          $inc: { version: 1 }
        },
        { session, returnDocument: 'after' }
      ).lean();
      if (!updated) throw notCancellable(doc.status);
      // UC-60 step 3.1 & GBR-51/GBR-53: customer cancellation >= 2h before startAt on a prepaid counter booking
      // immediately records accounting refunds for every non-cancelled pet and for the pickup fee (before departure).
      const petIndices = (doc.pets ?? [])
        .map((pet, index) => (pet.status === GROOMING_RELEASED_PET_STATUS ? -1 : index))
        .filter(index => index >= 0);
      const refundPickupFee = Boolean(doc.pickup) && !doc.pickup.dispatchedAt && !doc.pickup.pickedUpAt;
      const refundResult = await recordCounterGroomingRefunds({
        db: connection.db,
        doc,
        petIndices,
        refundPickupFee,
        sourceType: 'GROOMING_CANCELLATION',
        idPrefix: 'grooming-customer-cancel',
        reason: 'Khách hàng huỷ lịch spa trước 2 giờ so với giờ hẹn.',
        decidedBy: owner,
        at,
        session
      });
      const resultView = toGroomingAppointmentView(updated, contact);
      return refundResult.refundRecordedVnd > 0
        ? { ...resultView, refundRecordedVnd: refundResult.refundRecordedVnd, refundIds: refundResult.refundIds, transferMethod: 'OUTSIDE_PWC' }
        : resultView;
    });
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await run();
      } catch (error) {
        if (error?.code !== 11000 || attempt >= MAX_ATTEMPTS) throw error;
      }
    }
  }

  return {
    book,
    cancel,
    async list(customerId, query) {
      const { page, limit, status, upcoming } = groomingListQuery(query);
      const now = clock();
      const filter = {
        customerId: new Types.ObjectId(String(customerId)), counterProfileHidden: { $ne: true },
        ...(upcoming ? { status: status ?? 'BOOKED', 'slot.startAt': { $gte: new Date(now) } } : (status ? { status } : {}))
      };
      const sort = upcoming ? { 'slot.startAt': 1, _id: 1 } : { 'slot.startAt': -1, _id: -1 };
      const result = await paginate(GroomingAppointment, { filter, page, limit, sort });
      const appointmentIds = result.items.map(doc => doc._id);
      const refundRows = appointmentIds.length
        ? await connection.db.collection('refunds').find(
          { appointmentId: { $in: appointmentIds }, sourceType: { $in: GROOMING_DISPLAY_REFUND_SOURCE_TYPES } },
          { projection: { _id: 1, appointmentId: 1, kind: 1, amountVnd: 1, state: 1, sourceType: 1, reason: 1, recordedAt: 1 }, maxTimeMS: 2000 }
        ).sort({ recordedAt: -1, _id: -1 }).limit(200).toArray()
        : [];
      const refundsByAppt = new Map();
      for (const row of refundRows) {
        const key = String(row.appointmentId);
        if (!refundsByAppt.has(key)) refundsByAppt.set(key, []);
        refundsByAppt.get(key).push({
          id: String(row._id),
          kind: row.kind ?? null,
          amountVnd: row.amountVnd ?? 0,
          state: row.state ?? 'RECORDED',
          sourceType: row.sourceType ?? null,
          reason: row.reason ?? null,
          recordedAt: row.recordedAt ?? null
        });
      }
      return {
        ...result,
        items: result.items.map(doc => toGroomingAppointmentView(doc, contact, { refunds: refundsByAppt.get(String(doc._id)) ?? [] })),
        ...(upcoming ? { serverNow: new Date(now).toISOString() } : {})
      };
    },
    async read(customerId, appointmentId) {
      const id = groomingAppointmentId(appointmentId);
      const doc = id && await GroomingAppointment.findOne({ _id: id, customerId: new Types.ObjectId(String(customerId)), counterProfileHidden: { $ne: true } }).lean();
      if (!doc) throw notFound();
      const refundRows = await connection.db.collection('refunds').find(
        { appointmentId: doc._id, sourceType: { $in: GROOMING_DISPLAY_REFUND_SOURCE_TYPES } },
        { projection: { _id: 1, kind: 1, amountVnd: 1, state: 1, sourceType: 1, reason: 1, recordedAt: 1 }, maxTimeMS: 2000 }
      ).sort({ recordedAt: -1, _id: -1 }).limit(100).toArray();
      return toGroomingAppointmentView(doc, contact, {
        refunds: refundRows.map(row => ({
          id: String(row._id),
          kind: row.kind ?? null,
          amountVnd: row.amountVnd ?? 0,
          state: row.state ?? 'RECORDED',
          sourceType: row.sourceType ?? null,
          reason: row.reason ?? null,
          recordedAt: row.recordedAt ?? null
        }))
      });
    }
  };
}
