import { Types } from 'mongoose';
import { AppError } from '../../utils/app-error.js';
import {
  GROOMING_APPOINTMENT_STATUSES, GROOMING_DISPLAY_REFUND_SOURCE_TYPES, GROOMING_FINISHED_PET_STATUSES,
  GROOMING_NO_SHOW_GRACE_MINUTES, GROOMING_PICKUP_LEAD_MINUTES, GROOMING_REFUND_SOURCE_TYPES,
  GROOMING_RELEASED_PET_STATUS, GROOMING_STAFF_TABS
} from '../../constants/grooming.js';
import {
  groomingLocalDate, groomingNoShowAvailableAt, groomingPickupAvailableAt, isGroomingDate
} from '../../utils/grooming-slot-time.js';
import {
  groomingCheckInInput, groomingPetNotesQueryInput, groomingPickedUpInput
} from '../../validators/grooming-staff.validator.js';
import { digest } from '../../validators/pet-care.validator.js';
import { createUnitOfWork } from '../unit-of-work.service.js';
import { createShopShiftSource } from './shop-shift-source.service.js';
import { schedulingDate } from '../employee-scheduling/schedule-policy.service.js';
import { createEmployeeScheduleRepository } from '../employee-scheduling/employee-schedule.repository.js';
import { findOverlappingGroomingPet, findOverlappingPetVisit } from '../pet-schedule-occupancy.service.js';
import { payrollModels } from '../../models/payroll.model.js';
import { calculateGroomingPayable } from './grooming-payable.service.js';
import { maybeNotifyCustomerAllFinished } from './grooming-ready-notification.service.js';
import { groomingPetRefundPrices } from './grooming-refund.service.js';
import {
  groomingUnpaidAmountVnd, groomingUnpaidMongoFilter, isGroomingAppointmentUnpaid
} from './grooming-unpaid.service.js';
import { createGroomingSurchargeService } from './grooming-surcharge.service.js';
import { loadRecentPetGroomingNotes, readPetGroomingNotesPage } from './grooming-pet-notes.service.js';

export { groomingPetRefundPrices };

const oid = value => new Types.ObjectId(String(value));
const validId = value => typeof value === 'string' && /^[0-9a-f]{24}$/i.test(value);
const PHOTO_REF = /^(?:private-image:)?([0-9a-f]{64})$/i;
const extractPhotoId = ref => {
  if (typeof ref !== 'string') return null;
  const match = PHOTO_REF.exec(ref.trim());
  return match ? match[1].toLowerCase() : null;
};
const fail = (code, message, status = 409) => { throw new AppError(status, code, message); };
const money = value => Number.isSafeInteger(value) && value >= 0;
const FINISHED_PET_STATUSES = new Set(GROOMING_FINISHED_PET_STATUSES);

// Maps persisted appointment + pet fields to the 9 R3 22.2.1 display states without adding model fields.
export function groomingStaffDisplayStatus(doc) {
  if (!doc) return 'NOT_ARRIVED';
  if (doc.status === 'NO_SHOW') return 'NO_SHOW';
  if (doc.status === 'CANCELLED') return 'CANCELLED';
  if (doc.status === 'CLOSED_NO_CHARGE') return 'CLOSED_NO_CHARGE';
  if (doc.status === 'NOT_PAID' || isGroomingAppointmentUnpaid(doc)) return 'NOT_PAID';
  if (doc.status === 'HANDED_BACK_PAID') return 'HANDED_BACK_PAID';
  if (doc.status === 'CHECKED_IN') {
    const pets = Array.isArray(doc.pets) ? doc.pets : [];
    const allFinished = pets.length > 0 && pets.every(pet => FINISHED_PET_STATUSES.has(pet.status))
      && pets.some(pet => pet.status === 'READY' || pet.status === 'STOPPED');
    if (!doc.handedBackAt && allFinished) return 'READY_FOR_HANDBACK';
    if (!doc.handedBackAt && pets.some(pet => pet.status === 'IN_PROGRESS')) return 'IN_PROGRESS';
    return 'CHECKED_IN';
  }
  return doc.checkIn?.at ? 'CHECKED_IN' : 'NOT_ARRIVED';
}

export function createGroomingStaffResolution({
  connection, clock = Date.now, contactCrypto = null, privateImages = null, surcharges: suppliedSurcharges = null
}) {
  const col = name => connection.db.collection(name), unit = createUnitOfWork(connection);
  const employee = createEmployeeScheduleRepository({ connection, clock });
  const shop = createShopShiftSource({ connection, clock });
  const surcharges = suppliedSurcharges ?? createGroomingSurchargeService({ connection, clock });
  const { PayrollMonthGuard } = payrollModels(connection);
  const now = () => new Date(clock());

  // An appointment keeps its original booked slot. Check-in / reassignment does not move it,
  // but an employee must be able to perform the FULL service from the time the
  // assignment can actually start (especially following a late check-in).
  function assignmentWindow(doc, pet) {
    const booked = doc.slot.startAt, actual = now();
    if (actual > booked && schedulingDate(actual) !== schedulingDate(booked))
      fail('GROOMING_SERVICE_WINDOW_EXPIRED', 'The booked grooming service day has passed');
    const start = actual > booked ? actual : booked;
    return { start, end: new Date(+start + pet.durationMinutes * 60000) };
  }

  const pendingCounter = doc => doc.createdChannel === 'COUNTER' && doc.counterPaymentState === 'AWAITING_PAYMENT';
  const notArrived = doc => doc.status === 'BOOKED' && !doc.checkIn?.at && !doc.pickup?.pickedUpAt
    && !pendingCounter(doc)
    && doc.pets.every(pet => ['BOOKED', 'CANCELLED_NO_CHARGE'].includes(pet.status)
      && !pet.startedAt && !pet.assignedSitterId);

  const view = (doc, ctx = null) => {
    const currentNow = now();
    const todayDate = groomingLocalDate(currentNow);
    const eligibleAt = groomingNoShowAvailableAt(doc.slot.startAt);
    const pickupEligibleAt = doc.pickup ? groomingPickupAvailableAt(doc.slot.startAt) : null;
    const canShowNoShowAction = notArrived(doc);
    const canMarkNoShow = canShowNoShowAction && currentNow.getTime() >= eligibleAt.getTime();
    const canShopCancel = canShowNoShowAction && doc.slot.localDate >= todayDate
      && (doc.pets ?? []).some(pet => pet.status === 'BOOKED');
    const canShowPickupAction = Boolean(doc.pickup) && doc.status === 'BOOKED' && !doc.checkIn?.at
      && !doc.pickup.pickedUpAt && !pendingCounter(doc);
    const canMarkPickedUp = canShowPickupAction && pickupEligibleAt !== null
      && currentNow.getTime() >= pickupEligibleAt.getTime();
    const canCheckIn = doc.status === 'BOOKED' && !doc.checkIn?.at && !pendingCounter(doc)
      && doc.slot.localDate === todayDate
      && (doc.pets ?? []).some(pet => pet.status === 'BOOKED');
    const customerKey = doc.customerId ? String(doc.customerId) : null;
    const remainingDueVnd = groomingUnpaidAmountVnd(doc);
    const payable = calculateGroomingPayable(doc);
    const allPetsFinished = Array.isArray(doc.pets) && doc.pets.length > 0
      && doc.pets.every(pet => FINISHED_PET_STATUSES.has(pet.status))
      && doc.pets.some(pet => pet.status === 'READY' || pet.status === 'STOPPED');
    const displayStatus = groomingStaffDisplayStatus(doc);
    const canOpenHandBack = displayStatus === 'READY_FOR_HANDBACK'
      || displayStatus === 'NOT_PAID'
      || displayStatus === 'HANDED_BACK_PAID'
      || displayStatus === 'CLOSED_NO_CHARGE'
      || (doc.status === 'CHECKED_IN' && allPetsFinished);
    return {
      id: String(doc._id), code: doc.code, status: doc.status,
      displayStatus,
      petCount: Array.isArray(doc.pets) ? doc.pets.length : 0,
      startAt: doc.slot.startAt, localDate: doc.slot.localDate, startLocalTime: doc.slot.startLocalTime,
      bookedAt: doc.bookedAt ?? null,
      handedBackAt: doc.handedBackAt ?? null,
      closedAt: doc.closedAt ?? null,
      unpaidReason: doc.unpaidReason ?? null,
      outstandingAmountVnd: Number.isSafeInteger(doc.outstandingAmountVnd) ? doc.outstandingAmountVnd : null,
      pricingTotalVnd: Number.isSafeInteger(doc.pricing?.totalVnd) ? doc.pricing.totalVnd : null,
      remainingDueVnd,
      payable: payable.valid ? payable : null,
      canOpenHandBack,
      version: doc.version ?? 0, hasPickup: Boolean(doc.pickup),
      pickup: doc.pickup ? {
        addressText: doc.pickup.addressText ?? null,
        distanceMeters: Number.isFinite(doc.pickup.distanceMeters) ? doc.pickup.distanceMeters : null,
        feeVnd: Number.isSafeInteger(doc.pickup.feeVnd) ? doc.pickup.feeVnd : null,
        dispatchedAt: doc.pickup.dispatchedAt ?? null,
        pickedUpAt: doc.pickup.pickedUpAt ?? null,
        deliveredAt: doc.pickup.deliveredAt ?? null
      } : null,
      pickedUpAt: doc.pickup?.pickedUpAt ?? null,
      deliveredAt: doc.pickup?.deliveredAt ?? null,
      dispatchedAt: doc.pickup?.dispatchedAt ?? null,
      pickupEligibleAt: pickupEligibleAt ? pickupEligibleAt.toISOString() : null,
      canShowPickupAction,
      canMarkPickedUp,
      canCheckIn,
      checkInAt: doc.checkIn?.at ?? null,
      noShowAt: doc.noShow?.at ?? null,
      noShowEligibleAt: eligibleAt.toISOString(),
      canShowNoShowAction,
      canMarkNoShow,
      canShopCancel,
      serverNow: currentNow.toISOString(),
      ...(ctx?.userNames && customerKey ? { customerName: ctx.userNames.get(customerKey) ?? null } : {}),
      ...(ctx?.customerPhones && customerKey ? { customerPhone: ctx.customerPhones.get(customerKey) ?? null } : {}),
      paymentRecorded: Boolean(doc.prepaid || doc.payment),
      ...(doc.createdChannel === 'COUNTER' && doc.counterPaymentState === 'PAID' && doc.counterCheckoutId
        ? { counterCheckoutId: doc.counterCheckoutId } : {}),
      pets: doc.pets.map(pet => {
        const assignedId = pet.assignedSitterId ? String(pet.assignedSitterId) : null;
        const reservedId = pet.reservedSitterId ? String(pet.reservedSitterId) : null;
        const breedCode = pet.petSnapshot?.breedCode ?? null;
        const petRecordId = pet.petId ? String(pet.petId) : null;
        const petSubId = String(pet._id);
        return {
          id: petSubId,
          petRecordId,
          name: pet.petSnapshot?.name ?? 'Thú cưng',
          species: pet.petSnapshot?.species ?? null,
          breedCode,
          breedName: breedCode && ctx?.breedNames ? (ctx.breedNames.get(breedCode) ?? null) : null,
          weightKg: Number.isFinite(pet.petSnapshot?.weightKg) ? pet.petSnapshot.weightKg : null,
          traits: Array.isArray(pet.petSnapshot?.traits) ? pet.petSnapshot.traits : [],
          services: (pet.services ?? []).map(service => ({
            serviceId: service.serviceId ? String(service.serviceId) : null,
            name: service.name,
            durationMinutes: service.durationMinutes,
            priceVnd: service.priceVnd
          })),
          answers: pet.answers ? {
            biteOrScratch: pet.answers.biteOrScratch ?? null,
            skinCondition: pet.answers.skinCondition ?? null
          } : null,
          finalPriceVnd: Number.isSafeInteger(pet.finalPriceVnd) ? pet.finalPriceVnd : null,
          status: pet.status,
          assignedSitterId: assignedId,
          assignedSitterName: assignedId && ctx?.userNames ? (ctx.userNames.get(assignedId) ?? null) : null,
          reservedSitterId: reservedId,
          reservedSitterName: reservedId && ctx?.userNames ? (ctx.userNames.get(reservedId) ?? null) : null,
          surchargeRuleCode: pet.surchargeRuleCode ?? null,
          surchargeRuleCodes: Array.isArray(pet.surchargeRuleCodes) ? pet.surchargeRuleCodes : [],
          surchargeLabel: pet.surchargeLabel ?? null,
          surchargeVnd: Number.isSafeInteger(pet.surchargeVnd) ? pet.surchargeVnd : null,
          surchargeConsent: typeof pet.surchargeConsent === 'boolean' ? pet.surchargeConsent : null,
          surchargePolicyVersion: Number.isSafeInteger(pet.surchargePolicyVersion) ? pet.surchargePolicyVersion : null,
          surchargePriceVersion: Number.isSafeInteger(pet.surchargePriceVersion) ? pet.surchargePriceVersion : null,
          surchargeBeforeVnd: Number.isSafeInteger(pet.surchargeBeforeVnd) ? pet.surchargeBeforeVnd : null,
          surchargeAfterVnd: Number.isSafeInteger(pet.surchargeAfterVnd) ? pet.surchargeAfterVnd : null,
          surchargeReason: pet.surchargeReason ?? null,
          surchargeConsentMethod: pet.surchargeConsentMethod ?? null,
          surchargeConsentAt: pet.surchargeConsentAt ?? null,
          checkInPhotos: (pet.checkInPhotos ?? []).map(item => extractPhotoId(item?.storageRef)).filter(Boolean),
          checkInCondition: pet.checkInCondition ?? null,
          confirmedDifficulty: pet.confirmedDifficulty ?? null,
          startedAt: pet.startedAt ?? null,
          readyAt: pet.readyAt ?? null,
          stoppedAt: pet.stoppedAt ?? null,
          stopReason: pet.stopReason ?? null,
          handedBack: Boolean(pet.handedBack),
          handedBackAt: pet.handedBackAt ?? null,
          canReassign: doc.status === 'CHECKED_IN' && pet.status === 'CHECKED_IN',
          groomingNotes: petRecordId && ctx?.petNotes ? (ctx.petNotes.get(petRecordId)?.items ?? []) : [],
          groomingNotesTotal: petRecordId && ctx?.petNotes ? (ctx.petNotes.get(petRecordId)?.total ?? 0) : 0,
          ...(ctx?.surchargeOptions?.has(petSubId) ? { surchargeOptions: ctx.surchargeOptions.get(petSubId) } : {})
        };
      })
    };
  };

  async function loadViewContext(docs, { includeSurchargeOptions = false } = {}) {
    const customerIds = [...new Set(docs.map(doc => doc.customerId).filter(Boolean).map(String))].filter(validId);
    const sitterIds = [...new Set(docs.flatMap(doc => (doc.pets ?? [])
      .flatMap(pet => [pet.assignedSitterId, pet.reservedSitterId]))
      .filter(Boolean).map(String))].filter(validId);
    const userIds = [...new Set([...customerIds, ...sitterIds])].map(oid);
    const breedCodes = [...new Set(docs.flatMap(doc => (doc.pets ?? [])
      .map(pet => pet.petSnapshot?.breedCode)).filter(code => typeof code === 'string' && code))];
    const petRecordIds = [...new Set(docs.flatMap(doc => (doc.pets ?? [])
      .map(pet => pet.petId)).filter(Boolean).map(String))].filter(validId);

    const [people, phoneRows, breedRows, petNotes] = await Promise.all([
      userIds.length
        ? col('users').find({ _id: { $in: userIds } }, { projection: { displayName: 1 }, maxTimeMS: 2000 }).toArray()
        : [],
      customerIds.length && typeof contactCrypto?.decrypt === 'function'
        ? col('contacts').find({
          userId: { $in: customerIds.map(oid) },
          channel: 'PHONE',
          state: { $in: ['VERIFIED', 'UNVERIFIED'] }
        }, { projection: { userId: 1, state: 1, canonicalCiphertext: 1 }, maxTimeMS: 2000 }).toArray()
        : [],
      breedCodes.length
        ? col('reference_catalog').find({ kind: 'BREED', code: { $in: breedCodes } }, { projection: { code: 1, name: 1 }, maxTimeMS: 2000 }).toArray()
        : [],
      loadRecentPetGroomingNotes(col, petRecordIds)
    ]);
    const userNames = new Map(people.map(user => [String(user._id), user.displayName ?? null]));
    const customerPhones = new Map();
    const sortedPhones = [...phoneRows].sort((a, b) => (a.state === 'VERIFIED' ? 0 : 1) - (b.state === 'VERIFIED' ? 0 : 1));
    for (const row of sortedPhones) {
      const key = String(row.userId);
      if (customerPhones.has(key) || !row.canonicalCiphertext) continue;
      try { customerPhones.set(key, contactCrypto.decrypt(row.canonicalCiphertext)); } catch { /* ignore undecryptable contact */ }
    }
    const breedNames = new Map(breedRows.map(breed => [breed.code, breed.name]));
    const surchargeOptions = new Map();
    if (includeSurchargeOptions) {
      for (const doc of docs) {
        if (doc.status !== 'BOOKED') continue;
        for (const pet of doc.pets ?? []) {
          if (pet.status !== 'BOOKED') continue;
          const options = await surcharges.listOptionsForPet(pet);
          surchargeOptions.set(String(pet._id), options);
        }
      }
    }
    return { userNames, customerPhones, breedNames, petNotes, surchargeOptions };
  }

  function role(actor) {
    if (!validId(actor?.userId) || actor.state !== 'ACTIVE' ||
      !actor.roles?.some(value => ['STAFF', 'ADMIN'].includes(value)))
      fail('FORBIDDEN', 'Staff or Admin required', 403);
  }
  async function authorize(actor, session) {
    role(actor);
    const user = await col('users').findOneAndUpdate({ _id: oid(actor.userId),
      state: 'ACTIVE', roles: { $in: ['STAFF', 'ADMIN'] }, synthetic: { $ne: true } },
    { $inc: { schedulingGuardVersion: 1 } }, { session, returnDocument: 'after' });
    if (!user) fail('FORBIDDEN', 'Active Staff required', 403);
  }
  async function load(id, session) {
    if (!validId(id)) fail('VALIDATION_FAILED', 'Invalid grooming appointment ID', 422);
    const doc = await col('groomingappointments').findOne({ _id: oid(id) }, { session });
    if (!doc) fail('RESOURCE_NOT_FOUND', 'Grooming appointment not found', 404);
    return doc;
  }
  function findPet(doc, id) {
    if (!validId(id)) fail('VALIDATION_FAILED', 'Invalid grooming pet ID', 422);
    const index = doc.pets.findIndex(pet => String(pet._id) === id);
    if (index < 0) fail('RESOURCE_NOT_FOUND', 'Pet not found in this appointment', 404);
    return { index, pet: doc.pets[index] };
  }

  async function list(actor, query = {}) {
    role(actor);
    const allowed = ['tab', 'status', 'date', 'limit'];
    if (Object.keys(query).some(key => !allowed.includes(key))) {
      fail('VALIDATION_FAILED', 'Unknown grooming list filter', 422);
    }
    const currentNow = now();
    const todayDate = groomingLocalDate(currentNow);
    let selectedDate = todayDate;
    if (query.date !== undefined && query.date !== '') {
      if (!isGroomingDate(query.date)) {
        fail('VALIDATION_FAILED', 'Invalid grooming date filter', 422);
      }
      selectedDate = query.date;
    }
    let activeTab = 'today';
    if (query.tab !== undefined && query.tab !== '') {
      if (!GROOMING_STAFF_TABS.includes(query.tab)) {
        fail('VALIDATION_FAILED', 'Unknown grooming tab filter', 422);
      }
      activeTab = query.tab;
    }
    let statusFilter = null;
    if (query.status !== undefined && query.status !== '') {
      if (!GROOMING_APPOINTMENT_STATUSES.includes(query.status)) {
        fail('VALIDATION_FAILED', 'Unknown grooming status filter', 422);
      }
      statusFilter = query.status;
    }
    let limit = 50;
    if (query.limit !== undefined && query.limit !== '') {
      if (!/^[1-9][0-9]?$/.test(String(query.limit)) || Number(query.limit) > 50) {
        fail('VALIDATION_FAILED', 'Limit must be between 1 and 50', 422);
      }
      limit = Number(query.limit);
    }
    const unpaidFilter = { counterProfileHidden: { $ne: true }, ...groomingUnpaidMongoFilter() };
    const useLegacyStatus = Boolean(statusFilter && !query.tab);
    const [dayDocs, unpaidCount, unpaidDocs] = await Promise.all([
      col('groomingappointments').find(
        { counterProfileHidden: { $ne: true }, 'slot.localDate': selectedDate },
        { maxTimeMS: 5000 }
      ).sort({ 'slot.startAt': 1, _id: 1 }).limit(201).toArray(),
      col('groomingappointments').countDocuments(unpaidFilter, { maxTimeMS: 5000 }),
      !useLegacyStatus && activeTab === 'unpaid'
        ? col('groomingappointments').find(unpaidFilter, { maxTimeMS: 5000 })
          .sort({ handedBackAt: -1, 'slot.startAt': -1, _id: -1 }).limit(limit).toArray()
        : Promise.resolve([])
    ]);

    const inProgressDocs = dayDocs.filter(doc => groomingStaffDisplayStatus(doc) === 'IN_PROGRESS');
    const readyDocs = dayDocs.filter(doc => groomingStaffDisplayStatus(doc) === 'READY_FOR_HANDBACK');
    const counts = {
      today: dayDocs.length,
      in_progress: inProgressDocs.length,
      ready: readyDocs.length,
      unpaid: unpaidCount
    };

    let selectedDocs;
    if (useLegacyStatus) {
      const legacyFilter = { counterProfileHidden: { $ne: true }, status: statusFilter };
      if (query.date !== undefined && query.date !== '') legacyFilter['slot.localDate'] = selectedDate;
      selectedDocs = await col('groomingappointments').find(legacyFilter, { maxTimeMS: 5000 })
        .sort({ 'slot.startAt': -1, _id: -1 }).limit(limit).toArray();
    } else if (activeTab === 'unpaid') {
      selectedDocs = unpaidDocs;
    } else {
      const bucket = activeTab === 'in_progress'
        ? inProgressDocs
        : activeTab === 'ready'
          ? readyDocs
          : dayDocs;
      selectedDocs = bucket.slice(0, limit);
    }
    const ctx = await loadViewContext(selectedDocs);
    return {
      date: selectedDate,
      today: todayDate,
      tab: activeTab,
      counts,
      items: selectedDocs.map(doc => view(doc, ctx)),
      serverNow: currentNow.toISOString()
    };
  }

  async function findByCode(actor, code) {
    role(actor);
    if (typeof code !== 'string' || !/^GR-\d{4,}$/.test(code))
      fail('VALIDATION_FAILED', 'Use exact GR-0000 appointment code', 422);
    const doc = await col('groomingappointments').findOne({ code });
    return doc ? view(doc, await loadViewContext([doc], { includeSurchargeOptions: true })) : null;
  }

  async function read(actor, id) {
    role(actor);
    const doc = await load(id, null);
    return view(doc, await loadViewContext([doc], { includeSurchargeOptions: true }));
  }

  async function refunds(actor, appointmentId) {
    role(actor);
    const appointment = await load(appointmentId, null);
    const rows = await col('refunds').find({
      appointmentId: appointment._id, sourceType: { $in: GROOMING_DISPLAY_REFUND_SOURCE_TYPES }
    }, {
      projection: { _id: 1, kind: 1, amountVnd: 1, state: 1, recordedAt: 1, sourceType: 1, providerTransactionReference: 1, reason: 1 }
    }).sort({ recordedAt: -1, _id: -1 }).limit(100).toArray();
    return { items: rows.map(row => ({
      id: row._id, kind: row.kind, amountVnd: row.amountVnd, state: row.state, recordedAt: row.recordedAt,
      ...(row.sourceType ? { sourceType: row.sourceType } : {}),
      ...(row.providerTransactionReference ? { providerTransactionReference: row.providerTransactionReference } : {}),
      ...(row.reason ? { reason: row.reason } : {})
    })), transferMethod: 'OUTSIDE_PWC' };
  }

  // Record "Đã đón" (UC-59 step 1.4, GBR-53):
  //  - only for appointments with home pickup;
  //  - allowed from 2 hours before slot.startAt;
  //  - writes pickup.pickedUpAt atomically once; afterwards no-show is blocked.
  async function markPickedUp(actor, appointmentId, body) {
    const input = groomingPickedUpInput(body);
    return unit.run(async session => {
      await authorize(actor, session);
      const doc = await load(appointmentId, session);
      if (!doc.pickup) {
        fail('GROOMING_PICKUP_NOT_APPLICABLE', 'Lịch hẹn này không đăng ký đón tận nhà.', 409);
      }
      if (pendingCounter(doc)) {
        fail('COUNTER_CHECKOUT_CANCEL_REQUIRED',
          'Cancel or reconcile the pending counter checkout receipt before resolving grooming pets', 409);
      }
      if (doc.pickup.pickedUpAt) {
        fail('GROOMING_ALREADY_PICKED_UP', 'Lịch hẹn này đã được ghi nhận Đã đón.', 409);
      }
      if (doc.status !== 'BOOKED' || doc.checkIn?.at) {
        fail('GROOMING_PICKUP_NOT_ELIGIBLE', 'Chỉ có thể ghi nhận Đã đón khi lịch ở trạng thái Chưa đến.', 409);
      }
      if (input.expectedVersion !== undefined && (doc.version ?? 0) !== input.expectedVersion) {
        fail('VERSION_CONFLICT', 'Grooming appointment changed', 409);
      }
      const at = now();
      const eligibleAt = groomingPickupAvailableAt(doc.slot.startAt);
      if (at.getTime() < eligibleAt.getTime()) {
        throw new AppError(409, 'GROOMING_PICKUP_TOO_EARLY',
          'Chỉ có thể ghi nhận Đã đón từ 2 giờ trước giờ hẹn.',
          { availableAt: eligibleAt.toISOString(), leadMinutes: GROOMING_PICKUP_LEAD_MINUTES });
      }
      const changed = await col('groomingappointments').updateOne({
        _id: doc._id,
        status: 'BOOKED',
        version: doc.version ?? 0,
        'checkIn.at': null,
        'pickup.pickedUpAt': null
      }, { $set: { 'pickup.pickedUpAt': at }, $inc: { version: 1 } }, { session });
      if (!changed.matchedCount) fail('VERSION_CONFLICT', 'Grooming appointment changed', 409);
      const petNames = doc.pets
        .filter(pet => pet.status !== GROOMING_RELEASED_PET_STATUS)
        .map(pet => pet.petSnapshot?.name ?? 'Thú cưng');
      return {
        appointmentId,
        code: doc.code,
        pickedUpAt: at.toISOString(),
        version: (doc.version ?? 0) + 1,
        petNames,
        messageCode: 'MSG174'
      };
    });
  }

  // Eligible shop-shift sitters for a pet:
  //  - BOOKED appointment & BOOKED pet (check-in): returns all eligible shop sitters, including reservedSitterId.
  //  - CHECKED_IN appointment & CHECKED_IN pet (reassignment):
  //      * if already assignedSitterId: allows changing sitter up to IN_PROGRESS, excluding current assignedSitterId.
  //      * if unassigned (legacy UC-79 day-off flow): excludes reservedSitterId.
  //  - Once pet is IN_PROGRESS (or startedAt set): rejects with GROOMING_PET_ALREADY_STARTED (409).
  async function candidates(actor, appointmentId, petId) {
    role(actor);
    const doc = await load(appointmentId, null), { pet } = findPet(doc, petId);
    if (pet.status === 'IN_PROGRESS' || pet.startedAt) {
      fail('GROOMING_PET_ALREADY_STARTED', 'Không thể đổi người chăm sóc khi bé đã bắt đầu làm.', 409);
    }
    const checkInMode = doc.status === 'BOOKED' && pet.status === 'BOOKED';
    const reassignMode = doc.status === 'CHECKED_IN' && pet.status === 'CHECKED_IN';
    if (!checkInMode && !reassignMode) {
      fail('GROOMING_CHECKIN_REQUIRED', 'Assignment requires a booked or waiting checked-in pet');
    }
    const { start, end } = assignmentWindow(doc, pet);
    const serviceIds = pet.services.map(item => String(item.serviceId));
    const roster = await shop.openRoster({ serviceIds, from: start, to: end });
    let ids;
    if (checkInMode) {
      const assignedOthers = new Set(doc.pets
        .filter(item => item.status !== GROOMING_RELEASED_PET_STATUS && String(item._id) !== petId && item.assignedSitterId)
        .map(item => String(item.assignedSitterId)));
      ids = roster.sittersFor(start, end, { serviceIds, pet: pet.petSnapshot, excludeAppointmentId: doc._id })
        .filter(id => !assignedOthers.has(id));
    } else {
      const occupied = new Set(doc.pets
        .filter(item => item.status !== GROOMING_RELEASED_PET_STATUS && String(item._id) !== petId)
        .map(item => String(item.assignedSitterId ?? item.reservedSitterId)));
      const currentAssigned = pet.assignedSitterId ? String(pet.assignedSitterId) : String(pet.reservedSitterId);
      ids = roster.sittersFor(start, end, { serviceIds, pet: pet.petSnapshot, excludePetId: pet._id })
        .filter(id => !occupied.has(id) && id !== currentAssigned);
    }
    const people = ids.length ? await col('users').find({ _id: { $in: ids.map(oid) } },
      { projection: { displayName: 1 } }).toArray() : [];
    const names = new Map(people.map(user => [String(user._id), user.displayName ?? 'Pet Sitter']));
    const reservedId = pet.reservedSitterId ? String(pet.reservedSitterId) : null;
    return {
      candidates: ids.map(id => ({
        sitterId: id,
        name: names.get(id) ?? 'Pet Sitter',
        ...(checkInMode ? { isReserved: id === reservedId } : {})
      }))
    };
  }

  // Check-in all active pets of today's BOOKED appointment (UC-59, GBR-40, GBR-43, GBR-51):
  //  - validates required photo(s), free-text condition and eligible distinct sitter per pet;
  //  - validates any selected surcharge strictly against approved PricingPolicy rules (never free-form VND);
  //  - does NOT add surchargeVnd into pet.finalPriceVnd;
  //  - if customer declines surcharge for a pet, cancels only that pet without charge while other pets proceed;
  //  - serializes via employee guards and optimistic version check to prevent duplicate check-in.
  async function checkIn(actor, appointmentId, body) {
    const input = groomingCheckInInput(body);
    return unit.run(async session => {
      await authorize(actor, session);
      const doc = await load(appointmentId, session);
      if (doc.status === 'CHECKED_IN' || doc.checkIn?.at) {
        fail('GROOMING_ALREADY_CHECKED_IN', 'Lịch hẹn này đã được check-in.', 409);
      }
      if (doc.status !== 'BOOKED') {
        fail('GROOMING_CHECKIN_NOT_ELIGIBLE', 'Chỉ có thể check-in lịch hẹn ở trạng thái Chưa đến.', 409);
      }
      if (pendingCounter(doc)) {
        fail('COUNTER_CHECKOUT_CANCEL_REQUIRED',
          'Cancel or reconcile the pending counter checkout receipt before resolving grooming pets', 409);
      }
      if ((doc.version ?? 0) !== input.expectedVersion) {
        fail('VERSION_CONFLICT', 'Grooming appointment changed', 409);
      }
      const at = now();
      if (doc.slot.localDate !== groomingLocalDate(at)) {
        fail('GROOMING_CHECKIN_WRONG_DATE', 'Chỉ có thể check-in cho lịch spa của hôm nay.', 409);
      }

      const bookedPetIndices = new Map();
      doc.pets.forEach((pet, index) => {
        if (pet.status === 'BOOKED') bookedPetIndices.set(String(pet._id), { index, pet });
      });
      if (!bookedPetIndices.size) {
        fail('GROOMING_CHECKIN_NOT_ELIGIBLE', 'Không còn thú cưng nào chờ check-in trong lịch hẹn này.', 409);
      }
      if (input.pets.length !== bookedPetIndices.size || input.pets.some(entry => !bookedPetIndices.has(entry.petId))) {
        fail('VALIDATION_FAILED', 'Check-in request must cover every active booked pet in the appointment', 422);
      }

      const checkedInEntries = input.pets.filter(entry => !entry.refusedSurcharge);
      const refusedEntries = input.pets.filter(entry => entry.refusedSurcharge);

      // Distinct sitter per checked-in pet ("Mỗi bé một người").
      const chosenSitterIds = checkedInEntries.map(entry => entry.sitterId);
      if (new Set(chosenSitterIds).size !== chosenSitterIds.length) {
        fail('GROOMING_SITTER_CONFLICT', 'Mỗi thú cưng phải được giao cho một Pet Sitter khác nhau.', 409);
      }

      // Verify uploaded private check-in photos belong to actor and are READY.
      const allPhotoIds = [...new Set(checkedInEntries.flatMap(entry => entry.photoIds))];
      if (allPhotoIds.length > 0) {
        const storedPhotos = await col('privateimages').find({
          _id: { $in: allPhotoIds },
          ownerId: oid(actor.userId),
          state: 'READY'
        }, { session, projection: { _id: 1 }, maxTimeMS: 2000 }).toArray();
        if (storedPhotos.length !== allPhotoIds.length) {
          throw new AppError(422, 'VALIDATION_FAILED', 'Ảnh check-in không hợp lệ hoặc chưa tải lên hoàn tất.',
            { field: 'photoIds' });
        }
      }

      // Validate and price all requested surcharges strictly from approved PricingPolicy rules.
      const resolvedSurcharges = new Map();
      for (const entry of input.pets) {
        if (!entry.surchargeRuleCodes.length) continue;
        const { pet } = bookedPetIndices.get(entry.petId);
        const computed = await surcharges.calculateForPet(pet, entry.surchargeRuleCodes, { session, asOf: at });
        resolvedSurcharges.set(entry.petId, computed);
      }

      // Serialize pet occupancy before checking the effective arrival-time windows.
      const checkedInPetIds = [...new Set(checkedInEntries.map(entry =>
        String(bookedPetIndices.get(entry.petId).pet.petId)))].sort();
      for (const petId of checkedInPetIds) {
        const guarded = await col('pets').updateOne({ _id: oid(petId), ownerId: doc.customerId, state: 'ACTIVE' },
          { $inc: { bookingGuard: 1 } }, { session });
        if (!guarded.matchedCount) fail('VERSION_CONFLICT', 'Pet profile changed during grooming check-in');
      }

      // Guard all affected employees in deterministic sorted order.
      const guardSitterIds = [...new Set([
        ...doc.pets.filter(pet => pet.status === 'BOOKED' && pet.reservedSitterId).map(pet => String(pet.reservedSitterId)),
        ...chosenSitterIds
      ])].sort();
      for (const sitterId of guardSitterIds) {
        await employee.employeeGuard(sitterId, session);
      }
      for (const entry of refusedEntries) {
        const { pet } = bookedPetIndices.get(entry.petId);
        if (pet.reservedSitterId) {
          await PayrollMonthGuard.findOneAndUpdate(
            { _id: `employee:${String(pet.reservedSitterId)}` },
            { $inc: { version: 1 } }, { upsert: true, session }
          );
        }
      }

      // Recheck authoritative shop-shift eligibility inside transaction after acquiring employee guards.
      const windowsByPetId = new Map();
      if (checkedInEntries.length > 0) {
        let minStart = null, maxEnd = null;
        const allServiceIds = new Set();
        for (const entry of checkedInEntries) {
          const { pet } = bookedPetIndices.get(entry.petId);
          const win = assignmentWindow(doc, pet);
          const interval = { petIds: [pet.petId], startAt: win.start, endAt: win.end, session };
          if (await findOverlappingPetVisit(col, interval)
            || await findOverlappingGroomingPet(col, { ...interval, excludeAppointmentId: doc._id }))
            fail('VISIT_SCHEDULE_OVERLAP', 'The pet already has a service at this time');
          windowsByPetId.set(entry.petId, win);
          if (!minStart || win.start < minStart) minStart = win.start;
          if (!maxEnd || win.end > maxEnd) maxEnd = win.end;
          for (const svc of pet.services ?? []) allServiceIds.add(String(svc.serviceId));
        }
        const roster = await shop.openRoster({ serviceIds: [...allServiceIds], from: minStart, to: maxEnd, session });
        for (const entry of checkedInEntries) {
          const { pet } = bookedPetIndices.get(entry.petId);
          const win = windowsByPetId.get(entry.petId);
          const serviceIds = (pet.services ?? []).map(item => String(item.serviceId));
          const eligible = roster.sittersFor(win.start, win.end, {
            serviceIds, pet: pet.petSnapshot, excludeAppointmentId: doc._id
          });
          if (!eligible.includes(entry.sitterId)) {
            fail('GROOMING_SITTER_NOT_ELIGIBLE', 'Người chăm sóc được chọn không đủ điều kiện hoặc không còn trống ca.', 409);
          }
        }
      }

      // Compute counter-prepaid accounting refunds for any pet cancelled due to refused surcharge.
      const refundRecords = [];
      const allCancelled = checkedInEntries.length === 0;
      const paid = doc.createdChannel === 'COUNTER' && doc.counterPaymentState === 'PAID'
        ? doc.prepaid?.amountVnd ?? doc.payment?.amountVnd ?? 0 : doc.payment?.amountVnd ?? 0;
      if (!money(paid)) fail('GROOMING_PAYMENT_REVIEW_REQUIRED', 'Cannot reconcile payment');
      if (refusedEntries.length > 0 && paid > 0) {
        const { prices, pickupFee } = groomingPetRefundPrices(doc);
        if (prices.reduce((sum, value) => sum + value, 0) + pickupFee > paid) {
          fail('GROOMING_PAYMENT_REVIEW_REQUIRED', 'Paid amount does not cover the price snapshot');
        }
        for (const entry of refusedEntries) {
          const { index, pet } = bookedPetIndices.get(entry.petId);
          if (prices[index] > 0) {
            refundRecords.push({
              id: `grooming-cancel:${appointmentId}:${entry.petId}`,
              petId: pet._id,
              value: prices[index],
              kind: 'PET',
              reason: entry.surchargeRefusalReason
            });
          }
        }
        const pickupNotDeparted = allCancelled && doc.pickup && !doc.pickup.dispatchedAt && !doc.pickup.pickedUpAt
          && input.pickupTransportState === 'NOT_DEPARTED';
        if (pickupNotDeparted && pickupFee > 0) {
          refundRecords.push({
            id: `grooming-cancel:${appointmentId}:pickup`,
            value: pickupFee,
            kind: 'PICKUP',
            reason: refusedEntries[0].surchargeRefusalReason
          });
        }
        const prior = await col('refunds').find({
          appointmentId: doc._id,
          sourceType: { $in: GROOMING_REFUND_SOURCE_TYPES },
          state: { $in: ['RECORDED', 'APPROVED', 'TRANSFER_PENDING', 'PAID'] }
        }, { session, projection: { amountVnd: 1 } }).toArray();
        const requestedTotal = refundRecords.reduce((sum, item) => sum + item.value, 0);
        if (prior.reduce((sum, item) => sum + item.amountVnd, 0) + requestedTotal > paid) {
          fail('REFUND_CAP_EXCEEDED', 'Recorded refunds cannot exceed the amount paid');
        }
      }

      const nextStatus = allCancelled ? 'CANCELLED' : 'CHECKED_IN';
      const update = allCancelled
        ? {
          status: 'CANCELLED',
          closedAt: at,
          cancellation: { at, byRole: 'STAFF', byUserId: oid(actor.userId), reason: refusedEntries[0].surchargeRefusalReason },
          ...(doc.pickup ? {
            pickupTransportDecision: {
              at, byStaffId: oid(actor.userId),
              state: (doc.pickup.dispatchedAt || doc.pickup.pickedUpAt) ? 'DEPARTED'
                : (input.pickupTransportState ?? 'DEPARTED')
            }
          } : {})
        }
        : {
          status: 'CHECKED_IN',
          checkIn: { at, byStaffId: oid(actor.userId) }
        };

      for (const entry of checkedInEntries) {
        const { index, pet } = bookedPetIndices.get(entry.petId);
        const win = windowsByPetId.get(entry.petId);
        update[`pets.${index}.status`] = 'CHECKED_IN';
        update[`pets.${index}.checkInPhotos`] = entry.photoIds.map(id => ({ storageRef: `private-image:${id}` }));
        update[`pets.${index}.checkInCondition`] = entry.condition;
        update[`pets.${index}.assignedSitterId`] = oid(entry.sitterId);
        update[`pets.${index}.reservedSitterId`] = oid(entry.sitterId);
        update[`pets.${index}.assignmentWindow`] = { startAt: win.start, endAt: win.end };
        const surcharge = resolvedSurcharges.get(entry.petId);
        if (surcharge) {
          const basePrice = Number.isSafeInteger(pet.finalPriceVnd) ? pet.finalPriceVnd : 0;
          update[`pets.${index}.surchargeRuleCode`] = surcharge.surchargeRuleCode;
          update[`pets.${index}.surchargeRuleCodes`] = surcharge.surchargeRuleCodes;
          update[`pets.${index}.surchargeLabel`] = surcharge.surchargeLabel;
          update[`pets.${index}.surchargeVnd`] = surcharge.surchargeVnd;
          update[`pets.${index}.surchargeConsent`] = true;
          if (Number.isSafeInteger(surcharge.policyVersion)) {
            update[`pets.${index}.surchargePolicyVersion`] = surcharge.policyVersion;
          }
          if (Number.isSafeInteger(surcharge.priceVersion)) {
            update[`pets.${index}.surchargePriceVersion`] = surcharge.priceVersion;
          }
          update[`pets.${index}.surchargeBeforeVnd`] = basePrice;
          update[`pets.${index}.surchargeAfterVnd`] = basePrice + surcharge.surchargeVnd;
          if (entry.surchargeReason) update[`pets.${index}.surchargeReason`] = entry.surchargeReason;
          if (entry.surchargeConsentMethod) update[`pets.${index}.surchargeConsentMethod`] = entry.surchargeConsentMethod;
          update[`pets.${index}.surchargeConsentAt`] = at;
          update[`pets.${index}.surchargeConsentRecordedBy`] = oid(actor.userId);
        }
      }

      for (const entry of refusedEntries) {
        const { index, pet } = bookedPetIndices.get(entry.petId);
        const surcharge = resolvedSurcharges.get(entry.petId);
        update[`pets.${index}.status`] = GROOMING_RELEASED_PET_STATUS;
        update[`pets.${index}.surchargeConsent`] = false;
        if (surcharge) {
          const basePrice = Number.isSafeInteger(pet.finalPriceVnd) ? pet.finalPriceVnd : 0;
          update[`pets.${index}.surchargeRuleCode`] = surcharge.surchargeRuleCode;
          update[`pets.${index}.surchargeRuleCodes`] = surcharge.surchargeRuleCodes;
          update[`pets.${index}.surchargeLabel`] = surcharge.surchargeLabel;
          update[`pets.${index}.surchargeVnd`] = surcharge.surchargeVnd;
          if (Number.isSafeInteger(surcharge.policyVersion)) {
            update[`pets.${index}.surchargePolicyVersion`] = surcharge.policyVersion;
          }
          if (Number.isSafeInteger(surcharge.priceVersion)) {
            update[`pets.${index}.surchargePriceVersion`] = surcharge.priceVersion;
          }
          update[`pets.${index}.surchargeBeforeVnd`] = basePrice;
          update[`pets.${index}.surchargeAfterVnd`] = basePrice;
        }
        if (entry.surchargeReason) update[`pets.${index}.surchargeReason`] = entry.surchargeReason;
        if (entry.surchargeConsentMethod) update[`pets.${index}.surchargeConsentMethod`] = entry.surchargeConsentMethod;
        update[`pets.${index}.surchargeConsentAt`] = at;
        update[`pets.${index}.surchargeConsentRecordedBy`] = oid(actor.userId);
        update[`pets.${index}.cancellation`] = { at, byStaffId: oid(actor.userId), reason: entry.surchargeRefusalReason };
      }

      const changed = await col('groomingappointments').updateOne({
        _id: doc._id,
        status: 'BOOKED',
        version: input.expectedVersion,
        'checkIn.at': null
      }, { $set: update, $inc: { version: 1 } }, { session });
      if (!changed.matchedCount) fail('VERSION_CONFLICT', 'Grooming appointment changed', 409);

      for (const entry of checkedInEntries) {
        if (!resolvedSurcharges.has(entry.petId)) continue;
        const surchargeEventId = `surcharge:${appointmentId}:${entry.petId}`;
        await col('financesourceevents').updateOne(
          { _id: surchargeEventId },
          {
            $setOnInsert: {
              _id: surchargeEventId,
              type: 'SURCHARGE_CONFIRMED',
              bookingId: appointmentId,
              actorId: actor.userId,
              resourceId: entry.petId,
              at
            }
          },
          { session, upsert: true }
        );
      }

      for (const record of refundRecords) {
        await col('refunds').insertOne({
          _id: record.id,
          appointmentId: doc._id,
          customerId: doc.customerId,
          sourceType: 'GROOMING_CANCELLATION',
          sourceRef: { type: 'GROOMING_CANCELLATION', id: record.id },
          currency: 'VND',
          amountVnd: record.value,
          state: 'RECORDED',
          disposition: 'ACCOUNTING_REFUND',
          kind: record.kind,
          ...(record.kind === 'PET' ? { petId: record.petId } : {}),
          reason: record.reason,
          decidedBy: actor.userId,
          recordedAt: at,
          version: 0
        }, { session });
      }

      for (const entry of checkedInEntries) {
        const { pet } = bookedPetIndices.get(entry.petId);
        const eventId = digest(['GroomingPetAssigned', appointmentId, entry.petId, input.expectedVersion]);
        await col('notifications').updateOne(
          { _id: digest([eventId, entry.sitterId, 'PET_SITTER']) },
          {
            $setOnInsert: {
              eventId,
              eventType: 'GroomingPetAssigned',
              recipientId: entry.sitterId,
              role: 'PET_SITTER',
              title: 'Có thú cưng mới được giao tại cửa hàng',
              message: `Staff đã check-in và giao bé ${pet.petSnapshot?.name ?? 'thú cưng'} (${doc.code}) cho bạn.`,
              channel: 'IN_APP',
              deepLink: '/sitter/grooming-work',
              metadata: { appointmentId, petId: entry.petId },
              createdAt: at,
              readAt: null
            }
          },
          { session, upsert: true }
        );
      }

      if (doc.customerId) {
        for (const entry of refusedEntries) {
          const { pet } = bookedPetIndices.get(entry.petId);
          const recipientId = String(doc.customerId);
          const eventId = digest(['GroomingPetCancelledNoCharge', appointmentId, entry.petId]);
          const petRefund = refundRecords.find(r => r.kind === 'PET' && String(r.petId) === entry.petId)?.value ?? 0;
          const paymentNote = petRefund > 0
            ? ' Khoản hoàn đã được ghi nhận và Paw World sẽ chuyển khoản ngoài ứng dụng.'
            : ' Khách hàng không phải thanh toán cho dịch vụ đã hủy.';
          await col('notifications').updateOne(
            { _id: digest([eventId, recipientId, 'CUSTOMER']) },
            {
              $setOnInsert: {
                eventId,
                recipientId,
                role: 'CUSTOMER',
                eventType: 'GroomingPetCancelledNoCharge',
                title: 'Đã hủy grooming miễn phí',
                message: `Cửa hàng đã hủy grooming cho ${pet.petSnapshot?.name ?? 'thú cưng'} do không áp dụng phụ phí; không thu phí.${paymentNote}`,
                channel: 'IN_APP',
                deepLink: '/account/bookings',
                metadata: { appointmentId, petId: entry.petId },
                createdAt: at,
                readAt: null
              }
            },
            { session, upsert: true }
          );
        }
      }

      return {
        appointmentId,
        code: doc.code,
        status: nextStatus,
        checkInAt: allCancelled ? null : at.toISOString(),
        version: input.expectedVersion + 1,
        checkedInPetIds: checkedInEntries.map(entry => entry.petId),
        cancelledPetIds: refusedEntries.map(entry => entry.petId),
        refundRecordedVnd: refundRecords.reduce((sum, item) => sum + item.value, 0),
        messageCode: allCancelled ? null : 'MSG143'
      };
    });
  }

  async function assign(actor, appointmentId, petId, sitterId, version) {
    if (!validId(sitterId) || !Number.isSafeInteger(version) || version < 0)
      fail('VALIDATION_FAILED', 'Invalid sitter or version', 422);
    return unit.run(async session => {
      await authorize(actor, session);
      const doc = await load(appointmentId, session), { index, pet } = findPet(doc, petId);
      if (pet.status === 'IN_PROGRESS' || pet.startedAt) {
        fail('GROOMING_PET_ALREADY_STARTED', 'Không thể đổi người chăm sóc khi bé đã bắt đầu làm.', 409);
      }
      if (doc.status !== 'CHECKED_IN' || pet.status !== 'CHECKED_IN')
        fail('GROOMING_CHECKIN_REQUIRED', 'Grooming pet must be checked in and waiting');
      if ((doc.version ?? 0) !== version) fail('VERSION_CONFLICT', 'Appointment changed');
      const previous = String(pet.assignedSitterId ?? pet.reservedSitterId);
      if (previous === sitterId) fail('GROOMING_SITTER_CONFLICT', 'Choose another groomer');
      const guarded = await col('pets').updateOne({ _id: oid(pet.petId), ownerId: doc.customerId, state: 'ACTIVE' },
        { $inc: { bookingGuard: 1 } }, { session });
      if (!guarded.matchedCount) fail('VERSION_CONFLICT', 'Pet profile changed during grooming assignment');
      const { start, end } = assignmentWindow(doc, pet);
      const interval = { petIds: [pet.petId], startAt: start, endAt: end, session };
      if (await findOverlappingPetVisit(col, interval)
        || await findOverlappingGroomingPet(col, { ...interval, excludeAppointmentId: doc._id }))
        fail('VISIT_SCHEDULE_OVERLAP', 'The pet already has a service at this time');
      for (const guardId of [...new Set([previous, sitterId])].sort()) {
        await employee.employeeGuard(guardId, session);
      }

      const serviceIds = pet.services.map(item => String(item.serviceId));
      const roster = await shop.openRoster({ serviceIds, from: start, to: end, session });
      const duplicate = doc.pets.some(item => String(item._id) !== petId &&
        item.status !== GROOMING_RELEASED_PET_STATUS &&
        String(item.assignedSitterId ?? item.reservedSitterId) === sitterId);
      if (duplicate || !roster.sittersFor(start, end, { serviceIds, pet: pet.petSnapshot, excludePetId: pet._id }).includes(sitterId))
        fail('GROOMING_SITTER_NOT_ELIGIBLE', 'The selected employee cannot take this shop pet');
      const setFields = {
        [`pets.${index}.assignedSitterId`]: oid(sitterId),
        [`pets.${index}.reservedSitterId`]: oid(sitterId),
        // Persist the same effective interval verified by roster eligibility,
        // atomically with the sitter assignment (and its notification).
        [`pets.${index}.assignmentWindow`]: { startAt: start, endAt: end }
      };
      if (!pet.assignedSitterId) {
        setFields[`pets.${index}.dayOffOriginalSitterId`] = oid(previous);
        setFields[`pets.${index}.dayOffReassignedAt`] = now();
        setFields[`pets.${index}.dayOffReassignedBy`] = oid(actor.userId);
      }
      const changed = await col('groomingappointments').updateOne({ _id: doc._id,
        status: 'CHECKED_IN', version, [`pets.${index}.status`]: 'CHECKED_IN' },
      { $set: setFields, $inc: { version: 1 } }, { session });
      if (!changed.matchedCount) fail('VERSION_CONFLICT', 'Grooming appointment changed');
      const eventId = digest(['GroomingPetReassigned', appointmentId, petId, version]);
      await col('notifications').updateOne({ _id: digest([eventId, sitterId, 'PET_SITTER']) },
        { $setOnInsert: { eventId, eventType: 'GroomingPetReassigned', recipientId: sitterId,
          role: 'PET_SITTER', title: 'Nhận phân công grooming',
          message: 'Staff đã phân công bạn chăm sóc thú tại cửa hàng.',
          channel: 'IN_APP', deepLink: '/sitter/grooming-work',
          metadata: { appointmentId, petId }, createdAt: now(), readAt: null } },
        { session, upsert: true });
      return { appointmentId, petId, assignedSitterId: sitterId, version: version + 1 };
    });
  }

  async function readPhoto(actor, appointmentId, photoId) {
    role(actor);
    const normalized = extractPhotoId(photoId);
    if (!normalized) fail('VALIDATION_FAILED', 'Invalid photo ID', 422);
    const doc = await load(appointmentId, null);
    const attached = (doc.pets ?? []).some(pet =>
      (pet.checkInPhotos ?? []).some(item => extractPhotoId(item?.storageRef) === normalized)
    );
    if (!attached) fail('RESOURCE_NOT_FOUND', 'Check-in photo not found on this appointment', 404);
    if (!privateImages || typeof privateImages.readScoped !== 'function') {
      fail('PROVIDER_UNAVAILABLE', 'Private media is unavailable', 503);
    }
    return privateImages.readScoped({ actor, id: normalized, authorize: () => true });
  }

  async function cancelPet(actor, appointmentId, petId, input = {}) {
    if (input.customerContacted !== true || typeof input.reason !== 'string' ||
      !input.reason.trim() || input.reason.trim().length > 1000 ||
      !Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 0)
      fail('VALIDATION_FAILED', 'Staff must confirm the customer call, reason and appointment version', 422);
    return unit.run(async session => {
      await authorize(actor, session);
      const doc = await load(appointmentId, session), { index, pet } = findPet(doc, petId);
      if (!['BOOKED', 'CHECKED_IN'].includes(doc.status) ||
        !['BOOKED', 'CHECKED_IN'].includes(pet.status) || pet.startedAt || pet.assignedSitterId)
        fail('GROOMING_NOT_CANCELLABLE', 'Cannot cancel a pet already being groomed or reassigned');
      // An unpaid counter VietQR reservation also owns an active checkout intent.
      // Its existing counter-cancel command verifies a zero-paid provider receipt
      // and atomically releases the payment intent, booking and grooming appointment.
      // Never bypass that reconciliation by editing only the grooming document.
      if (pendingCounter(doc))
        fail('COUNTER_CHECKOUT_CANCEL_REQUIRED',
          'Cancel or reconcile the pending counter checkout receipt before resolving grooming pets');
      if ((doc.version ?? 0) !== input.expectedVersion) fail('VERSION_CONFLICT', 'Grooming appointment changed');
      const allCancelled = doc.pets.every((item, i) => i === index || item.status === GROOMING_RELEASED_PET_STATUS);
      if (allCancelled && doc.pickup && !['NOT_DEPARTED', 'DEPARTED'].includes(input.pickupTransportState))
        fail('PICKUP_STATUS_REQUIRED', 'Confirm whether the pickup vehicle has departed', 422);
      if (allCancelled && doc.pickup && input.pickupTransportState === 'NOT_DEPARTED' &&
        (doc.pickup.dispatchedAt || doc.pickup.pickedUpAt))
        fail('PICKUP_ALREADY_STARTED', 'Recorded pickup departure prevents a fee refund');
      const { prices, pickupFee } = groomingPetRefundPrices(doc);
      const paid = doc.createdChannel === 'COUNTER' && doc.counterPaymentState === 'PAID'
        ? doc.prepaid?.amountVnd ?? doc.payment?.amountVnd ?? 0 : doc.payment?.amountVnd ?? 0;
      if (!money(paid)) fail('GROOMING_PAYMENT_REVIEW_REQUIRED', 'Cannot reconcile payment');
      const petRefund = paid ? prices[index] : 0;
      const feeRefund = paid && allCancelled && input.pickupTransportState === 'NOT_DEPARTED' ? pickupFee : 0;
      if (paid && prices.reduce((sum, value) => sum + value, 0) + pickupFee > paid)
        fail('GROOMING_PAYMENT_REVIEW_REQUIRED', 'Paid amount does not cover the price snapshot');
      const prior = await col('refunds').find({ appointmentId: doc._id, sourceType: { $in: GROOMING_REFUND_SOURCE_TYPES },
        state: { $in: ['RECORDED', 'APPROVED', 'TRANSFER_PENDING', 'PAID'] } },
      { session, projection: { amountVnd: 1 } }).toArray();
      if (prior.reduce((sum, item) => sum + item.amountVnd, 0) + petRefund + feeRefund > paid)
        fail('REFUND_CAP_EXCEEDED', 'Recorded refunds cannot exceed the amount paid');
      await PayrollMonthGuard.findOneAndUpdate({ _id: `employee:${String(pet.reservedSitterId)}` },
        { $inc: { version: 1 } }, { upsert: true, session });
      const at = now(), reason = input.reason.trim();
      const update = { [`pets.${index}.status`]: GROOMING_RELEASED_PET_STATUS,
        [`pets.${index}.cancellation`]: { at, byStaffId: oid(actor.userId), reason },
        ...(allCancelled ? { status: 'CANCELLED', closedAt: at,
          cancellation: { at, byRole: 'STAFF', byUserId: oid(actor.userId), reason },
          ...(doc.pickup ? { pickupTransportDecision: { at, byStaffId: oid(actor.userId),
            state: input.pickupTransportState } } : {}) } : {}) };
      const changed = await col('groomingappointments').updateOne({ _id: doc._id,
        status: doc.status, version: input.expectedVersion, [`pets.${index}.status`]: pet.status },
      { $set: update, $inc: { version: 1 } }, { session });
      if (!changed.matchedCount) fail('VERSION_CONFLICT', 'Appointment changed');
      const records = [
        { id: `grooming-cancel:${appointmentId}:${petId}`, value: petRefund, kind: 'PET' },
        ...(feeRefund ? [{ id: `grooming-cancel:${appointmentId}:pickup`, value: feeRefund, kind: 'PICKUP' }] : [])
      ].filter(record => record.value > 0);
      for (const record of records) await col('refunds').insertOne({
        _id: record.id, appointmentId: doc._id, customerId: doc.customerId,
        sourceType: 'GROOMING_CANCELLATION', sourceRef: { type: 'GROOMING_CANCELLATION', id: record.id },
        currency: 'VND', amountVnd: record.value, state: 'RECORDED',
        disposition: 'ACCOUNTING_REFUND', kind: record.kind, ...(record.kind === 'PET' ? { petId: oid(petId) } : {}),
        reason, decidedBy: actor.userId, recordedAt: at, version: 0
      }, { session });
      if (doc.customerId) {
        const recipientId = String(doc.customerId), recipientRole = 'CUSTOMER';
        const eventId = digest(['GroomingPetCancelledNoCharge', appointmentId, petId]);
        const paymentNote = petRefund + feeRefund > 0
          ? ' Khoản hoàn đã được ghi nhận và Paw World sẽ chuyển khoản ngoài ứng dụng.'
          : ' Khách hàng không phải thanh toán cho dịch vụ đã hủy.';
        await col('notifications').updateOne({ _id: digest([eventId, recipientId, recipientRole]) },
          { $setOnInsert: { eventId, recipientId, role: recipientRole, eventType: 'GroomingPetCancelledNoCharge',
            title: 'Đã hủy grooming miễn phí',
            message: `Cửa hàng đã hủy grooming cho ${pet.petSnapshot?.name ?? 'thú cưng'}; không thu phí.${paymentNote}`,
            channel: 'IN_APP', deepLink: '/account/bookings',
            metadata: { appointmentId, petId }, createdAt: at, readAt: null } },
          { session, upsert: true });
      }
      if (!allCancelled) await maybeNotifyCustomerAllFinished(connection, doc, index, at, session);
      return { appointmentId, petId, version: input.expectedVersion + 1,
        appointmentCancelled: allCancelled, refundRecordedVnd: petRefund + feeRefund,
        refundIds: records.map(record => record.id), transferMethod: 'OUTSIDE_PWC' };
    });
  }

  // Cancel the entire grooming appointment by the shop due to sitter shortage
  // (UC-59 step 1.3, GBR-40, UC-60 step 3.1):
  //  - allowed only while the customer has not arrived (no check-in, no pet started/assigned)
  //    and the booked date is today or a later day;
  //  - requires a non-empty reason and expectedVersion (no separate customerContacted checkbox);
  //  - cancels every remaining BOOKED pet and the appointment atomically at no charge,
  //    does not count as a no-show, releases pet/employee slots, records per-pet refunds
  //    (plus pickup fee refund if cancelled before departure) for prepaid appointments,
  //    and sends one in-app notification to the customer.
  async function cancelAppointment(actor, appointmentId, input = {}) {
    if (typeof input.reason !== 'string' || !input.reason.trim() || input.reason.trim().length > 1000
      || !Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 0)
      fail('VALIDATION_FAILED', 'Trường này là bắt buộc.', 422);
    return unit.run(async session => {
      await authorize(actor, session);
      const doc = await load(appointmentId, session);
      if (pendingCounter(doc))
        fail('COUNTER_CHECKOUT_CANCEL_REQUIRED',
          'Cancel or reconcile the pending counter checkout receipt before resolving grooming pets');
      if (!notArrived(doc))
        fail('GROOMING_NOT_CANCELLABLE', 'Chỉ có thể huỷ cả lịch khi khách chưa đến và chưa bắt đầu làm.');
      const activeIndices = [];
      doc.pets.forEach((pet, index) => {
        if (pet.status === 'BOOKED') activeIndices.push(index);
      });
      if (!activeIndices.length) fail('GROOMING_NOT_CANCELLABLE', 'Lịch hẹn không còn thú nào có thể huỷ.');
      const at = now();
      if (doc.slot.localDate < groomingLocalDate(at))
        fail('GROOMING_CANCEL_PAST_DATE', 'Chỉ có thể huỷ lịch hẹn trong hôm nay hoặc ngày sau.');
      if ((doc.version ?? 0) !== input.expectedVersion) fail('VERSION_CONFLICT', 'Grooming appointment changed');
      if (doc.pickup && !['NOT_DEPARTED', 'DEPARTED'].includes(input.pickupTransportState))
        fail('PICKUP_STATUS_REQUIRED', 'Confirm whether the pickup vehicle has departed', 422);
      if (doc.pickup && input.pickupTransportState === 'NOT_DEPARTED' && (doc.pickup.dispatchedAt || doc.pickup.pickedUpAt))
        fail('PICKUP_ALREADY_STARTED', 'Recorded pickup departure prevents a fee refund');
      const { prices, pickupFee } = groomingPetRefundPrices(doc);
      const paid = doc.createdChannel === 'COUNTER' && doc.counterPaymentState === 'PAID'
        ? doc.prepaid?.amountVnd ?? doc.payment?.amountVnd ?? 0 : doc.payment?.amountVnd ?? 0;
      if (!money(paid)) fail('GROOMING_PAYMENT_REVIEW_REQUIRED', 'Cannot reconcile payment');
      if (paid && prices.reduce((sum, value) => sum + value, 0) + pickupFee > paid)
        fail('GROOMING_PAYMENT_REVIEW_REQUIRED', 'Paid amount does not cover the price snapshot');
      const records = [];
      for (const index of activeIndices) {
        const value = paid ? prices[index] : 0;
        if (value > 0) {
          records.push({
            id: `grooming-cancel:${appointmentId}:${String(doc.pets[index]._id)}`,
            value,
            kind: 'PET',
            petId: doc.pets[index]._id
          });
        }
      }
      const feeRefund = paid && doc.pickup && input.pickupTransportState === 'NOT_DEPARTED' ? pickupFee : 0;
      if (feeRefund > 0) {
        records.push({ id: `grooming-cancel:${appointmentId}:pickup`, value: feeRefund, kind: 'PICKUP', petId: null });
      }
      const refundTotal = records.reduce((sum, item) => sum + item.value, 0);
      const prior = await col('refunds').find({
        appointmentId: doc._id,
        sourceType: { $in: GROOMING_REFUND_SOURCE_TYPES },
        state: { $in: ['RECORDED', 'APPROVED', 'TRANSFER_PENDING', 'PAID'] }
      }, { session, projection: { amountVnd: 1 } }).toArray();
      if (prior.reduce((sum, item) => sum + item.amountVnd, 0) + refundTotal > paid)
        fail('REFUND_CAP_EXCEEDED', 'Recorded refunds cannot exceed the amount paid');
      if (doc.customerId) {
        await col('users').updateOne({ _id: doc.customerId }, { $inc: { schedulingGuardVersion: 1 } }, { session });
      }
      const petRecordIds = [...new Set(activeIndices.map(index => String(doc.pets[index].petId)).filter(validId))].sort();
      for (const petRecordId of petRecordIds) {
        await col('pets').updateOne({ _id: oid(petRecordId) }, { $inc: { bookingGuard: 1 } }, { session });
      }
      const sitterIds = [...new Set(activeIndices
        .map(index => doc.pets[index].reservedSitterId)
        .filter(Boolean)
        .map(value => String(value)))].sort();
      for (const sitterId of sitterIds) {
        await PayrollMonthGuard.findOneAndUpdate({ _id: `employee:${sitterId}` },
          { $inc: { version: 1 } }, { upsert: true, session });
      }
      const reason = input.reason.trim();
      const update = {
        status: 'CANCELLED',
        closedAt: at,
        cancellation: { at, byRole: 'STAFF', byUserId: oid(actor.userId), reason },
        ...(doc.pickup ? { pickupTransportDecision: { at, byStaffId: oid(actor.userId), state: input.pickupTransportState } } : {})
      };
      for (const index of activeIndices) {
        update[`pets.${index}.status`] = GROOMING_RELEASED_PET_STATUS;
        update[`pets.${index}.cancellation`] = { at, byStaffId: oid(actor.userId), reason };
      }
      const changed = await col('groomingappointments').updateOne({
        _id: doc._id, status: 'BOOKED', version: input.expectedVersion
      }, { $set: update, $inc: { version: 1 } }, { session });
      if (!changed.matchedCount) fail('VERSION_CONFLICT', 'Appointment changed');
      for (const record of records) {
        await col('refunds').insertOne({
          _id: record.id, appointmentId: doc._id, customerId: doc.customerId,
          sourceType: 'GROOMING_CANCELLATION', sourceRef: { type: 'GROOMING_CANCELLATION', id: record.id },
          currency: 'VND', amountVnd: record.value, state: 'RECORDED',
          disposition: 'ACCOUNTING_REFUND', kind: record.kind, ...(record.petId ? { petId: oid(record.petId) } : {}),
          reason, decidedBy: actor.userId, recordedAt: at, version: 0
        }, { session });
      }
      if (doc.customerId) {
        const recipientId = String(doc.customerId), recipientRole = 'CUSTOMER';
        const eventId = digest(['GroomingAppointmentCancelledByShop', appointmentId]);
        const paymentNote = refundTotal > 0
          ? ' Khoản hoàn đã được ghi nhận và Paw World sẽ chuyển khoản ngoài ứng dụng.'
          : ' Khách hàng không phải thanh toán cho lịch hẹn đã huỷ.';
        await col('notifications').updateOne({ _id: digest([eventId, recipientId, recipientRole]) },
          { $setOnInsert: { eventId, recipientId, role: recipientRole, eventType: 'GroomingAppointmentCancelledByShop',
            title: 'Cửa hàng đã huỷ lịch spa',
            message: `Cửa hàng đã huỷ lịch hẹn spa ${doc.code} lúc ${doc.slot.startLocalTime}; không thu phí và không tính là không đến.${paymentNote}`,
            channel: 'IN_APP', deepLink: '/account/bookings',
            metadata: { appointmentId }, createdAt: at, readAt: null } },
          { session, upsert: true });
      }
      return {
        appointmentId,
        version: input.expectedVersion + 1,
        appointmentCancelled: true,
        cancelledPetIds: activeIndices.map(index => String(doc.pets[index]._id)),
        refundRecordedVnd: refundTotal,
        refundIds: records.map(record => record.id),
        transferMethod: 'OUTSIDE_PWC'
      };
    });
  }

  // Record customer no-show (UC-59, GBR-40, GBR-51, GBR-53):
  //  - allowed only when Not arrived (BOOKED, no check-in, not picked up, no pet started/assigned);
  //  - allowed from 30 minutes after slot.startAt onward;
  //  - releases held pet and employee slots atomically;
  //  - records immediate per-pet accounting refunds for counter-paid appointments while retaining pickup fee;
  //  - never collects money for unpaid online appointments and never notifies the customer.
  async function markNoShow(actor, appointmentId, input = {}) {
    const body = input === undefined || input === null ? {} : input;
    if (typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(key => key !== 'expectedVersion')) {
      fail('VALIDATION_FAILED', 'Invalid no-show request body', 422);
    }
    const expectedVersion = body.expectedVersion;
    if (expectedVersion !== undefined && (!Number.isSafeInteger(expectedVersion) || expectedVersion < 0)) {
      fail('VALIDATION_FAILED', 'Invalid expectedVersion', 422);
    }
    return unit.run(async session => {
      await authorize(actor, session);
      const doc = await load(appointmentId, session);
      if (doc.status === 'NO_SHOW') {
        fail('GROOMING_ALREADY_NO_SHOW', 'Lịch hẹn này đã được ghi nhận khách không đến.', 409);
      }
      if (pendingCounter(doc)) {
        fail('COUNTER_CHECKOUT_CANCEL_REQUIRED',
          'Cancel or reconcile the pending counter checkout receipt before resolving grooming pets', 409);
      }
      if (!notArrived(doc)) {
        fail('GROOMING_NO_SHOW_NOT_ELIGIBLE',
          'Chỉ có thể ghi nhận khách không đến khi lịch chưa check-in và chưa đón thú.', 409);
      }
      if (expectedVersion !== undefined && (doc.version ?? 0) !== expectedVersion) {
        fail('VERSION_CONFLICT', 'Grooming appointment changed', 409);
      }
      const at = now();
      const eligibleAt = groomingNoShowAvailableAt(doc.slot.startAt);
      if (at.getTime() < eligibleAt.getTime()) {
        throw new AppError(409, 'GROOMING_NO_SHOW_TOO_EARLY',
          'Chỉ có thể ghi nhận khách không đến sau 30 phút kể từ đầu khung giờ.',
          { availableAt: eligibleAt.toISOString(), graceMinutes: GROOMING_NO_SHOW_GRACE_MINUTES });
      }
      const paid = doc.createdChannel === 'COUNTER' && doc.counterPaymentState === 'PAID'
        ? doc.prepaid?.amountVnd ?? doc.payment?.amountVnd ?? 0 : doc.payment?.amountVnd ?? 0;
      if (!money(paid)) fail('GROOMING_PAYMENT_REVIEW_REQUIRED', 'Cannot reconcile payment');
      const refundRecords = [];
      let pickupFeeRetainedVnd = 0;
      if (paid > 0) {
        const { prices, pickupFee } = groomingPetRefundPrices(doc);
        if (prices.reduce((sum, value) => sum + value, 0) + pickupFee > paid) {
          fail('GROOMING_PAYMENT_REVIEW_REQUIRED', 'Paid amount does not cover the price snapshot');
        }
        doc.pets.forEach((pet, index) => {
          if (pet.status === 'BOOKED' && prices[index] > 0) {
            refundRecords.push({
              id: `grooming-no-show:${appointmentId}:${String(pet._id)}`,
              petId: pet._id,
              value: prices[index],
              kind: 'PET'
            });
          }
        });
        // GBR-53: pickup fee is retained for a no-show because the shop already went for pickup.
        pickupFeeRetainedVnd = doc.pickup ? pickupFee : 0;
        const prior = await col('refunds').find({
          appointmentId: doc._id,
          sourceType: { $in: GROOMING_REFUND_SOURCE_TYPES },
          state: { $in: ['RECORDED', 'APPROVED', 'TRANSFER_PENDING', 'PAID'] }
        }, { session, projection: { amountVnd: 1 } }).toArray();
        const requestedTotal = refundRecords.reduce((sum, item) => sum + item.value, 0);
        if (prior.reduce((sum, item) => sum + item.amountVnd, 0) + requestedTotal > paid) {
          fail('REFUND_CAP_EXCEEDED', 'Recorded refunds cannot exceed the amount paid');
        }
      }
      if (doc.customerId) {
        await col('users').updateOne({ _id: doc.customerId }, { $inc: { schedulingGuardVersion: 1 } }, { session });
      }
      const petIds = [...new Set(doc.pets.map(pet => String(pet.petId)).filter(validId))].sort();
      for (const petId of petIds) {
        await col('pets').updateOne({ _id: oid(petId) }, { $inc: { bookingGuard: 1 } }, { session });
      }
      const sitterIds = [...new Set(doc.pets
        .filter(pet => pet.status !== GROOMING_RELEASED_PET_STATUS && (pet.assignedSitterId || pet.reservedSitterId))
        .map(pet => String(pet.assignedSitterId ?? pet.reservedSitterId)))].sort();
      for (const sitterId of sitterIds) {
        await PayrollMonthGuard.findOneAndUpdate({ _id: `employee:${sitterId}` },
          { $inc: { version: 1 } }, { upsert: true, session });
      }
      const update = {
        status: 'NO_SHOW',
        closedAt: at,
        noShow: { at, byStaffId: oid(actor.userId) }
      };
      doc.pets.forEach((pet, index) => {
        if (pet.status === 'BOOKED') update[`pets.${index}.status`] = GROOMING_RELEASED_PET_STATUS;
      });
      const changed = await col('groomingappointments').updateOne({
        _id: doc._id,
        status: 'BOOKED',
        version: doc.version ?? 0,
        'checkIn.at': null,
        'pickup.pickedUpAt': null
      }, { $set: update, $inc: { version: 1 } }, { session });
      if (!changed.matchedCount) fail('VERSION_CONFLICT', 'Grooming appointment changed', 409);
      for (const record of refundRecords) {
        await col('refunds').insertOne({
          _id: record.id,
          appointmentId: doc._id,
          customerId: doc.customerId,
          sourceType: 'GROOMING_NO_SHOW',
          sourceRef: { type: 'GROOMING_NO_SHOW', id: record.id },
          currency: 'VND',
          amountVnd: record.value,
          state: 'RECORDED',
          disposition: 'ACCOUNTING_REFUND',
          kind: 'PET',
          petId: record.petId,
          reason: 'Khách không đến lịch spa (no-show)',
          decidedBy: actor.userId,
          recordedAt: at,
          version: 0
        }, { session });
      }
      const refundRecordedVnd = refundRecords.reduce((sum, record) => sum + record.value, 0);
      return {
        appointmentId,
        code: doc.code,
        status: 'NO_SHOW',
        noShow: { at: at.toISOString(), byStaffId: String(actor.userId) },
        version: (doc.version ?? 0) + 1,
        refundRecordedVnd,
        pickupFeeRetainedVnd,
        refundIds: refundRecords.map(record => record.id),
        transferMethod: 'OUTSIDE_PWC',
        messageCode: 'MSG142'
      };
    });
  }

  async function listPetNotes(actor, appointmentId, petId, query = {}) {
    role(actor);
    const { page, limit } = groomingPetNotesQueryInput(query);
    const doc = await load(appointmentId);
    const { pet } = findPet(doc, petId);
    if (!pet.petId) fail('RESOURCE_NOT_FOUND', 'Pet profile not found', 404);
    const pageData = await readPetGroomingNotesPage(col, pet.petId, { page, limit });
    if (!pageData) fail('RESOURCE_NOT_FOUND', 'Pet profile not found', 404);
    return {
      appointmentId,
      petId,
      petRecordId: String(pet.petId),
      ...pageData
    };
  }

  async function listFacilitySchedule(actor, query = {}) {
    role(actor);
    const allowed = ['date', 'workflow', 'stage', 'search', 'limit'];
    if (Object.keys(query).some(key => !allowed.includes(key))) {
      fail('VALIDATION_FAILED', 'Unknown facility schedule filter', 422);
    }
    const currentNow = now();
    const todayDate = groomingLocalDate(currentNow);
    let selectedDate = todayDate;
    if (query.date !== undefined && query.date !== '') {
      if (!isGroomingDate(query.date)) fail('VALIDATION_FAILED', 'Invalid grooming date filter', 422);
      selectedDate = query.date;
    }
    const workflow = query.workflow === undefined || query.workflow === '' ? 'ALL' : String(query.workflow).toUpperCase();
    if (!['ALL', 'GROOMING', 'VISIT_BASED'].includes(workflow)) {
      fail('VALIDATION_FAILED', 'Invalid workflow filter', 422);
    }
    const stageFilter = query.stage === undefined || query.stage === '' ? 'ALL' : String(query.stage).toUpperCase();
    if (!['ALL', 'WAITING', 'IN_PROGRESS', 'READY', 'COMPLETED', 'UNPAID'].includes(stageFilter)) {
      fail('VALIDATION_FAILED', 'Invalid stage filter', 422);
    }
    const searchText = typeof query.search === 'string' ? query.search.trim().toLowerCase() : '';
    if (searchText.length > 80) fail('VALIDATION_FAILED', 'Search query too long', 422);
    let limit = 100;
    if (query.limit !== undefined && query.limit !== '') {
      if (!/^(?:[1-9]\d?|100)$/.test(String(query.limit))) {
        fail('VALIDATION_FAILED', 'Limit must be between 1 and 100', 422);
      }
      limit = Number(query.limit);
    }

    const dayStart = new Date(`${selectedDate}T00:00:00+07:00`);
    const dayEnd = new Date(dayStart.getTime() + 86400000);
    const [groomingDocs, facilityVisits] = await Promise.all([
      col('groomingappointments').find(
        { counterProfileHidden: { $ne: true }, 'slot.localDate': selectedDate },
        { maxTimeMS: 5000 }
      ).sort({ 'slot.startAt': 1, _id: 1 }).limit(200).toArray(),
      col('visits').find(
        { startAt: { $gte: dayStart, $lt: dayEnd }, location: 'FACILITY', state: { $ne: 'SUPERSEDED' } },
        {
          projection: {
            _id: 1, bookingId: 1, customerId: 1, sitterId: 1, state: 1, location: 1,
            startAt: 1, endAt: 1, pickedUpAt: 1, returnedAt: 1,
            'snapshots.serviceName': 1, 'snapshots.careMinutes': 1, 'snapshots.pets.name': 1, 'snapshots.care.pets.name': 1
          },
          maxTimeMS: 5000
        }
      ).sort({ startAt: 1, _id: 1 }).limit(200).toArray()
    ]);

    const bookingIds = [...new Set(facilityVisits.map(v => v.bookingId).filter(Boolean).map(String))].filter(validId).map(oid);
    const bookingDocs = bookingIds.length
      ? await col('bookings').find(
        { _id: { $in: bookingIds }, counterProfileHidden: { $ne: true } },
        {
          projection: {
            _id: 1, bookingCode: 1, code: 1, customerId: 1, state: 1,
            paymentState: 1, paymentMode: 1, createdChannel: 1, 'paymentSnapshot.amountVnd': 1
          },
          maxTimeMS: 2000
        }
      ).toArray()
      : [];
    const bookingById = new Map(bookingDocs.map(doc => [String(doc._id), doc]));
    const visibleVisits = facilityVisits.filter(v => bookingById.has(String(v.bookingId)));

    const groomingCtx = await loadViewContext(groomingDocs);
    const visitCustomerIds = [...new Set(visibleVisits.map(v => bookingById.get(String(v.bookingId))?.customerId ?? v.customerId).filter(Boolean).map(String))].filter(validId);
    const visitSitterIds = [...new Set(visibleVisits.map(v => v.sitterId).filter(Boolean).map(String))].filter(validId);
    const extraUserIds = [...new Set([...visitCustomerIds, ...visitSitterIds])].filter(uid => !groomingCtx.userNames.has(uid));
    if (extraUserIds.length) {
      const extraUsers = await col('users').find(
        { _id: { $in: extraUserIds.map(oid) } },
        { projection: { displayName: 1 }, maxTimeMS: 2000 }
      ).toArray();
      for (const user of extraUsers) groomingCtx.userNames.set(String(user._id), user.displayName ?? null);
    }

    const mapGroomingStage = displayStatus => {
      if (['NOT_ARRIVED', 'CHECKED_IN'].includes(displayStatus)) return 'WAITING';
      if (displayStatus === 'IN_PROGRESS') return 'IN_PROGRESS';
      if (displayStatus === 'READY_FOR_HANDBACK') return 'READY';
      if (['HANDED_BACK_PAID', 'NOT_PAID', 'CLOSED_NO_CHARGE'].includes(displayStatus)) return 'COMPLETED';
      return 'CANCELLED';
    };
    const mapVisitStage = (visitState, bookingState) => {
      if (['CANCELLED'].includes(visitState) || ['CANCELLED', 'PAYMENT_EXPIRED'].includes(bookingState)) return 'CANCELLED';
      if (visitState === 'IN_PROGRESS') return 'IN_PROGRESS';
      if (['COMPLETED', 'STAFF_CLOSED', 'CLOSED'].includes(visitState)) return 'COMPLETED';
      return 'WAITING';
    };

    const groomingItems = groomingDocs.map(doc => {
      const mapped = view(doc, groomingCtx);
      const payable = mapped.payable;
      const prepaidAmountVnd = Number.isSafeInteger(doc.prepaid?.amountVnd) ? doc.prepaid.amountVnd : 0;
      const isBookedOrActiveCounterPaid = ['BOOKED', 'CHECKED_IN'].includes(doc.status)
        && doc.createdChannel === 'COUNTER'
        && (doc.counterPaymentState === 'PAID' || prepaidAmountVnd > 0);
      const paymentStatus = (doc.createdChannel === 'COUNTER' && doc.counterPaymentState === 'AWAITING_PAYMENT')
        ? 'AWAITING_PAYMENT'
        : mapped.displayStatus === 'NOT_PAID' || (payable?.remainingDueVnd ?? 0) > 0
          ? (payable && (payable.prepaidAppliedVnd > 0 || payable.paidVnd > 0) ? 'PARTIAL' : 'UNPAID')
          : (mapped.displayStatus === 'CLOSED_NO_CHARGE' || mapped.displayStatus === 'CANCELLED' || mapped.displayStatus === 'NO_SHOW')
            ? 'NO_CHARGE'
            : ((isBookedOrActiveCounterPaid || (payable?.prepaidAppliedVnd ?? 0) + (payable?.paidVnd ?? 0) > 0) ? 'PAID' : 'UNPAID');
      const primarySitter = mapped.pets.find(p => p.assignedSitterId || p.reservedSitterId);
      const sitterId = primarySitter?.assignedSitterId ?? primarySitter?.reservedSitterId ?? null;
      const sitterName = primarySitter?.assignedSitterName ?? primarySitter?.reservedSitterName ?? 'Chưa phân công';
      const serviceNames = [...new Set(mapped.pets.flatMap(p => (p.services ?? []).map(s => s.name)).filter(Boolean))];
      const longestMinutes = Math.max(60, ...mapped.pets.map(p => p.services?.reduce((s, x) => s + (x.durationMinutes || 0), 0) || 60));
      const endAt = doc.slot?.endAt ?? new Date(doc.slot.startAt.getTime() + longestMinutes * 60000);
      return {
        id: mapped.id,
        bookingId: null,
        code: mapped.code,
        executionWorkflow: 'GROOMING',
        serviceLocation: 'FACILITY',
        bookingChannel: doc.createdChannel ?? 'ONLINE',
        stage: mapGroomingStage(mapped.displayStatus),
        displayStatus: mapped.displayStatus,
        customerName: mapped.customerName ?? null,
        customerPhone: mapped.customerPhone ?? null,
        petNames: mapped.pets.map(p => p.name).filter(Boolean),
        serviceNames,
        sitterId,
        sitterName,
        startAt: doc.slot.startAt.toISOString(),
        endAt: endAt instanceof Date ? endAt.toISOString() : new Date(endAt).toISOString(),
        startLocalTime: mapped.startLocalTime,
        durationMinutes: longestMinutes,
        paymentStatus,
        remainingDueVnd: mapped.remainingDueVnd ?? 0,
        hasPickup: mapped.hasPickup,
        pickedUpAt: mapped.pickedUpAt ?? null,
        detailPath: `/staff/grooming?code=${encodeURIComponent(mapped.code)}`
      };
    });

    const visitItems = visibleVisits.map(visit => {
      const booking = bookingById.get(String(visit.bookingId));
      const bookingCode = booking.bookingCode ?? booking.code ?? `#${String(booking._id).slice(-8).toUpperCase()}`;
      const customerKey = booking.customerId ? String(booking.customerId) : (visit.customerId ? String(visit.customerId) : null);
      const sitterId = visit.sitterId ? String(visit.sitterId) : null;
      const sitterName = sitterId ? (groomingCtx.userNames.get(sitterId) ?? 'Người chăm sóc') : 'Chưa phân công';
      const petSource = visit.snapshots?.pets?.length ? visit.snapshots.pets : visit.snapshots?.care?.pets ?? [];
      const durationMinutes = Number.isSafeInteger(visit.snapshots?.careMinutes) && visit.snapshots.careMinutes > 0
        ? visit.snapshots.careMinutes
        : Math.max(30, Math.round((new Date(visit.endAt) - new Date(visit.startAt)) / 60000));
      const paymentStatus = booking.paymentState === 'PAID'
        ? 'PAID'
        : booking.state === 'AWAITING_PAYMENT'
          ? 'AWAITING_PAYMENT'
          : (booking.state === 'CANCELLED' || booking.state === 'PAYMENT_EXPIRED') ? 'NO_CHARGE' : 'UNPAID';
      return {
        id: String(visit._id),
        bookingId: String(booking._id),
        code: bookingCode,
        executionWorkflow: 'VISIT_BASED',
        serviceLocation: 'FACILITY',
        bookingChannel: booking.createdChannel ?? 'ONLINE',
        stage: mapVisitStage(visit.state, booking.state),
        displayStatus: visit.state,
        customerName: customerKey ? (groomingCtx.userNames.get(customerKey) ?? null) : null,
        customerPhone: customerKey ? (groomingCtx.customerPhones.get(customerKey) ?? null) : null,
        petNames: petSource.map(p => p?.name).filter(Boolean),
        serviceNames: visit.snapshots?.serviceName ? [visit.snapshots.serviceName] : ['Dịch vụ tại cửa hàng'],
        sitterId,
        sitterName,
        startAt: new Date(visit.startAt).toISOString(),
        endAt: new Date(visit.endAt).toISOString(),
        startLocalTime: groomingLocalDate(visit.startAt) === selectedDate
          ? new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(visit.startAt))
          : '00:00',
        durationMinutes,
        paymentStatus,
        remainingDueVnd: paymentStatus === 'PAID' || paymentStatus === 'NO_CHARGE' ? 0 : (booking.paymentSnapshot?.amountVnd ?? 0),
        hasPickup: Boolean(visit.snapshots?.pickup),
        pickedUpAt: visit.pickedUpAt ?? null,
        detailPath: `/staff/bookings/${encodeURIComponent(String(booking._id))}`
      };
    });

    const allItems = [...groomingItems, ...visitItems].sort((a, b) => Date.parse(a.startAt) - Date.parse(b.startAt));
    const counts = {
      waiting: allItems.filter(item => item.stage === 'WAITING').length,
      inProgress: allItems.filter(item => item.stage === 'IN_PROGRESS').length,
      ready: allItems.filter(item => item.stage === 'READY').length,
      completed: allItems.filter(item => item.stage === 'COMPLETED').length,
      unpaid: allItems.filter(item => ['UNPAID', 'PARTIAL', 'AWAITING_PAYMENT'].includes(item.paymentStatus) && item.remainingDueVnd > 0).length,
      groomingTotal: groomingItems.length,
      visitTotal: visitItems.length,
      total: allItems.length
    };

    const filtered = allItems.filter(item => {
      if (workflow !== 'ALL' && item.executionWorkflow !== workflow) return false;
      if (stageFilter === 'UNPAID') {
        if (!['UNPAID', 'PARTIAL', 'AWAITING_PAYMENT'].includes(item.paymentStatus) || item.remainingDueVnd <= 0) return false;
      } else if (stageFilter !== 'ALL' && item.stage !== stageFilter) {
        return false;
      }
      if (searchText) {
        const hay = [item.code, item.customerName, item.customerPhone, ...item.petNames, ...item.serviceNames, item.sitterName]
          .filter(Boolean).join(' ').toLowerCase();
        if (!hay.includes(searchText)) return false;
      }
      return true;
    }).slice(0, limit);

    const laneMap = new Map();
    for (const item of filtered) {
      const laneKey = item.sitterId ?? 'UNASSIGNED';
      if (!laneMap.has(laneKey)) {
        laneMap.set(laneKey, { sitterId: item.sitterId, sitterName: item.sitterName || 'Chưa phân công', items: [] });
      }
      laneMap.get(laneKey).items.push(item);
    }

    return {
      date: selectedDate,
      today: todayDate,
      counts,
      items: filtered,
      lanes: [...laneMap.values()],
      serverNow: currentNow.toISOString()
    };
  }

  return { list, listFacilitySchedule, read, findByCode, refunds, markPickedUp, checkIn, candidates, assign, readPhoto, cancelPet, cancelAppointment, markNoShow, listPetNotes };
}
