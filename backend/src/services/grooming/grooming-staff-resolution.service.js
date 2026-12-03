import { Types } from 'mongoose';
import { AppError } from '../../utils/app-error.js';
import {
  GROOMING_APPOINTMENT_STATUSES, GROOMING_NO_SHOW_GRACE_MINUTES, GROOMING_RELEASED_PET_STATUS, GROOMING_STAFF_TABS
} from '../../constants/grooming.js';
import { groomingLocalDate, groomingNoShowAvailableAt, isGroomingDate } from '../../utils/grooming-slot-time.js';
import { digest } from '../../validators/pet-care.validator.js';
import { createUnitOfWork } from '../unit-of-work.service.js';
import { createShopShiftSource } from './shop-shift-source.service.js';
import { schedulingDate } from '../employee-scheduling/schedule-policy.service.js';
import { createEmployeeScheduleRepository } from '../employee-scheduling/employee-schedule.repository.js';
import { findOverlappingGroomingPet, findOverlappingPetVisit } from '../pet-schedule-occupancy.service.js';
import { payrollModels } from '../../models/payroll.model.js';
import {
  groomingUnpaidAmountVnd, groomingUnpaidMongoFilter, isGroomingAppointmentUnpaid
} from './grooming-unpaid.service.js';

const oid = value => new Types.ObjectId(String(value));
const validId = value => typeof value === 'string' && /^[0-9a-f]{24}$/i.test(value);
const fail = (code, message, status = 409) => { throw new AppError(status, code, message); };
const money = value => Number.isSafeInteger(value) && value >= 0;
const GROOMING_REFUND_SOURCE_TYPES = Object.freeze(['GROOMING_CANCELLATION', 'GROOMING_NO_SHOW']);
const FINISHED_PET_STATUSES = new Set(['READY', 'STOPPED', 'CANCELLED_NO_CHARGE']);

// Maps persisted appointment + pet fields to the 9 R3 22.2.1 display states without adding model fields.
export function groomingStaffDisplayStatus(doc) {
  if (!doc) return 'NOT_ARRIVED';
  if (doc.status === 'NO_SHOW') return 'NO_SHOW';
  if (doc.status === 'CANCELLED') return 'CANCELLED';
  if (doc.status === 'CLOSED_NO_CHARGE') return 'CLOSED_NO_CHARGE';
  if (isGroomingAppointmentUnpaid(doc)) return 'NOT_PAID';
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

// UC-58 records each pet's undiscounted price; the membership discount belongs
// to the entire appointment. Apportion once using largest remainders (integer VND).
export function groomingPetRefundPrices(doc) {
  const prices = doc.pets.map(pet => pet.finalPriceVnd);
  const subtotal = prices.reduce((sum, price) => sum + price, 0);
  const discount = doc.pricing?.tierDiscountVnd ?? 0;
  const pickupFee = doc.pricing?.pickupFeeVnd ?? doc.pickup?.feeVnd ?? 0;
  if (prices.some(price => !money(price)) || !money(subtotal) || !money(discount) ||
    !money(pickupFee) || discount > subtotal ||
    doc.pricing?.totalVnd !== subtotal - discount + pickupFee)
    fail('GROOMING_PRICE_REVIEW_REQUIRED', 'Grooming prices and tier discount cannot be reconciled');
  if (!subtotal) return { prices: prices.map(() => 0), pickupFee };
  const shares = prices.map((price, index) => ({
    index, base: Number(BigInt(discount) * BigInt(price) / BigInt(subtotal)),
    remainder: BigInt(discount) * BigInt(price) % BigInt(subtotal)
  }));
  let remaining = discount - shares.reduce((sum, share) => sum + share.base, 0);
  for (const share of [...shares].sort((a, b) => a.remainder === b.remainder
    ? a.index - b.index : a.remainder > b.remainder ? -1 : 1)) {
    if (!remaining) break;
    share.base++; remaining--;
  }
  return { prices: prices.map((price, index) => price - shares[index].base), pickupFee };
}

export function createGroomingStaffResolution({ connection, clock = Date.now, contactCrypto = null }) {
  const col = name => connection.db.collection(name), unit = createUnitOfWork(connection);
  const employee = createEmployeeScheduleRepository({ connection, clock });
  const shop = createShopShiftSource({ connection, clock });
  const { PayrollMonthGuard } = payrollModels(connection);
  const now = () => new Date(clock());

  // An appointment keeps its original booked slot. Reassignment does not move it,
  // but an employee must be able to perform the FULL service from the time the
  // assignment can actually start (especially following a late check-in).
  function assignmentWindow(doc, pet) {
    const booked = doc.slot.startAt, actual = now();
    if (actual > booked && schedulingDate(actual) !== schedulingDate(booked))
      fail('GROOMING_SERVICE_WINDOW_EXPIRED', 'The booked grooming service day has passed');
    const start = actual > booked ? actual : booked;
    return { start, end: new Date(+start + pet.durationMinutes * 60000) };
  }

  const notArrived = doc => doc.status === 'BOOKED' && !doc.checkIn?.at && !doc.pickup?.pickedUpAt
    && !(doc.createdChannel === 'COUNTER' && doc.counterPaymentState === 'AWAITING_PAYMENT')
    && doc.pets.every(pet => ['BOOKED', 'CANCELLED_NO_CHARGE'].includes(pet.status)
      && !pet.startedAt && !pet.assignedSitterId);
  const view = (doc, ctx = null) => {
    const currentNow = now();
    const eligibleAt = groomingNoShowAvailableAt(doc.slot.startAt);
    const canShowNoShowAction = notArrived(doc);
    const canMarkNoShow = canShowNoShowAction && currentNow.getTime() >= eligibleAt.getTime();
    const customerKey = doc.customerId ? String(doc.customerId) : null;
    const remainingDueVnd = groomingUnpaidAmountVnd(doc);
    return {
      id: String(doc._id), code: doc.code, status: doc.status,
      displayStatus: groomingStaffDisplayStatus(doc),
      petCount: Array.isArray(doc.pets) ? doc.pets.length : 0,
      startAt: doc.slot.startAt, localDate: doc.slot.localDate, startLocalTime: doc.slot.startLocalTime,
      bookedAt: doc.bookedAt ?? null,
      handedBackAt: doc.handedBackAt ?? null,
      pricingTotalVnd: Number.isSafeInteger(doc.pricing?.totalVnd) ? doc.pricing.totalVnd : null,
      remainingDueVnd,
      version: doc.version ?? 0, hasPickup: Boolean(doc.pickup),
      pickup: doc.pickup ? {
        addressText: doc.pickup.addressText ?? null,
        distanceMeters: Number.isFinite(doc.pickup.distanceMeters) ? doc.pickup.distanceMeters : null,
        feeVnd: Number.isSafeInteger(doc.pickup.feeVnd) ? doc.pickup.feeVnd : null,
        dispatchedAt: doc.pickup.dispatchedAt ?? null,
        pickedUpAt: doc.pickup.pickedUpAt ?? null
      } : null,
      pickedUpAt: doc.pickup?.pickedUpAt ?? null,
      dispatchedAt: doc.pickup?.dispatchedAt ?? null,
      checkInAt: doc.checkIn?.at ?? null,
      noShowAt: doc.noShow?.at ?? null,
      noShowEligibleAt: eligibleAt.toISOString(),
      canShowNoShowAction,
      canMarkNoShow,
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
        return {
          id: String(pet._id),
          name: pet.petSnapshot?.name ?? 'Thú cưng',
          species: pet.petSnapshot?.species ?? null,
          breedCode,
          breedName: breedCode && ctx?.breedNames ? (ctx.breedNames.get(breedCode) ?? null) : null,
          weightKg: Number.isFinite(pet.petSnapshot?.weightKg) ? pet.petSnapshot.weightKg : null,
          traits: Array.isArray(pet.petSnapshot?.traits) ? pet.petSnapshot.traits : [],
          services: (pet.services ?? []).map(service => ({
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
          surchargeVnd: Number.isSafeInteger(pet.surchargeVnd) ? pet.surchargeVnd : null,
          surchargeConsent: typeof pet.surchargeConsent === 'boolean' ? pet.surchargeConsent : null,
          checkInCondition: pet.checkInCondition ?? null,
          confirmedDifficulty: pet.confirmedDifficulty ?? null,
          stopReason: pet.stopReason ?? null
        };
      })
    };
  };
  async function loadViewContext(docs) {
    const customerIds = [...new Set(docs.map(doc => doc.customerId).filter(Boolean).map(String))].filter(validId);
    const sitterIds = [...new Set(docs.flatMap(doc => (doc.pets ?? [])
      .flatMap(pet => [pet.assignedSitterId, pet.reservedSitterId]))
      .filter(Boolean).map(String))].filter(validId);
    const userIds = [...new Set([...customerIds, ...sitterIds])].map(oid);
    const breedCodes = [...new Set(docs.flatMap(doc => (doc.pets ?? [])
      .map(pet => pet.petSnapshot?.breedCode)).filter(code => typeof code === 'string' && code))];

    const [people, phoneRows, breedRows] = await Promise.all([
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
        : []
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
    return { userNames, customerPhones, breedNames };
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
    return doc ? view(doc, await loadViewContext([doc])) : null;
  }
  async function read(actor, id) {
    role(actor);
    const doc = await load(id, null);
    return view(doc, await loadViewContext([doc]));
  }
  async function refunds(actor, appointmentId) {
    role(actor);
    const appointment = await load(appointmentId, null);
    const rows = await col('refunds').find({
      appointmentId: appointment._id, sourceType: { $in: GROOMING_REFUND_SOURCE_TYPES }
    }, { projection: { _id: 1, kind: 1, amountVnd: 1, state: 1, recordedAt: 1, sourceType: 1 } })
      .sort({ recordedAt: -1, _id: -1 }).limit(100).toArray();
    return { items: rows.map(row => ({
      id: row._id, kind: row.kind, amountVnd: row.amountVnd, state: row.state, recordedAt: row.recordedAt,
      ...(row.sourceType ? { sourceType: row.sourceType } : {})
    })), transferMethod: 'OUTSIDE_PWC' };
  }
  async function candidates(actor, appointmentId, petId) {
    role(actor);
    const doc = await load(appointmentId, null), { pet } = findPet(doc, petId);
    if (doc.status !== 'CHECKED_IN' || pet.status !== 'CHECKED_IN' || pet.assignedSitterId)
      fail('GROOMING_CHECKIN_REQUIRED', 'Assignment requires a checked-in, unassigned pet');
    const { start, end } = assignmentWindow(doc, pet);
    const serviceIds = pet.services.map(item => String(item.serviceId));
    const roster = await shop.openRoster({ serviceIds, from: start, to: end });
    const occupied = new Set(doc.pets.filter(item => item.status !== 'CANCELLED_NO_CHARGE' &&
      String(item._id) !== petId).map(item => String(item.assignedSitterId ?? item.reservedSitterId)));
    const ids = roster.sittersFor(start, end, { serviceIds, pet: pet.petSnapshot })
      .filter(id => !occupied.has(id) && id !== String(pet.reservedSitterId));
    const people = ids.length ? await col('users').find({ _id: { $in: ids.map(oid) } },
      { projection: { displayName: 1 } }).toArray() : [];
    const names = new Map(people.map(user => [String(user._id), user.displayName ?? 'Pet Sitter']));
    return { candidates: ids.map(id => ({ sitterId: id, name: names.get(id) ?? 'Pet Sitter' })) };
  }
  async function assign(actor, appointmentId, petId, sitterId, version) {
    if (!validId(sitterId) || !Number.isSafeInteger(version) || version < 0)
      fail('VALIDATION_FAILED', 'Invalid sitter or version', 422);
    return unit.run(async session => {
      await authorize(actor, session);
      const doc = await load(appointmentId, session), { index, pet } = findPet(doc, petId);
      if (doc.status !== 'CHECKED_IN' || pet.status !== 'CHECKED_IN' || pet.assignedSitterId)
        fail('GROOMING_CHECKIN_REQUIRED', 'Grooming pet must be checked in and unassigned');
      if ((doc.version ?? 0) !== version) fail('VERSION_CONFLICT', 'Appointment changed');
      const previous = String(pet.reservedSitterId);
      if (previous === sitterId) fail('GROOMING_SITTER_CONFLICT', 'Choose another groomer');
      const guarded = await col('pets').updateOne({ _id: oid(pet.petId), ownerId: doc.customerId, state: 'ACTIVE' },
        { $inc: { bookingGuard: 1 } }, { session });
      if (!guarded.matchedCount) fail('VERSION_CONFLICT', 'Pet profile changed during grooming assignment');
      const { start, end } = assignmentWindow(doc, pet);
      const interval = { petIds: [pet.petId], startAt: start, endAt: end, session };
      if (await findOverlappingPetVisit(col, interval)
        || await findOverlappingGroomingPet(col, { ...interval, excludeAppointmentId: doc._id }))
        fail('VISIT_SCHEDULE_OVERLAP', 'The pet already has a service at this time');
      await employee.employeeGuard(previous, session);
      await employee.employeeGuard(sitterId, session);
      const serviceIds = pet.services.map(item => String(item.serviceId));
      const roster = await shop.openRoster({ serviceIds, from: start, to: end, session });
      const duplicate = doc.pets.some(item => String(item._id) !== petId &&
        item.status !== 'CANCELLED_NO_CHARGE' &&
        String(item.assignedSitterId ?? item.reservedSitterId) === sitterId);
      if (duplicate || !roster.sittersFor(start, end, { serviceIds, pet: pet.petSnapshot }).includes(sitterId))
        fail('GROOMING_SITTER_NOT_ELIGIBLE', 'The selected employee cannot take this shop pet');
      const changed = await col('groomingappointments').updateOne({ _id: doc._id,
        status: 'CHECKED_IN', version, [`pets.${index}.status`]: 'CHECKED_IN' },
      { $set: { [`pets.${index}.assignedSitterId`]: oid(sitterId),
        [`pets.${index}.reservedSitterId`]: oid(sitterId),
        [`pets.${index}.dayOffOriginalSitterId`]: oid(previous),
        [`pets.${index}.dayOffReassignedAt`]: now(),
        [`pets.${index}.dayOffReassignedBy`]: oid(actor.userId),
        // Persist the same effective interval verified by roster eligibility,
        // atomically with the sitter assignment (and its notification).
        [`pets.${index}.assignmentWindow`]: { startAt: start, endAt: end } },
      $inc: { version: 1 } }, { session });
      if (!changed.matchedCount) fail('VERSION_CONFLICT', 'Grooming appointment changed');
      const eventId = digest(['GroomingPetReassigned', appointmentId, petId, version]);
      await col('notifications').updateOne({ _id: digest([eventId, sitterId, 'PET_SITTER']) },
        { $setOnInsert: { eventId, eventType: 'GroomingPetReassigned', recipientId: sitterId,
          role: 'PET_SITTER', title: 'Nhận phân công grooming',
          message: 'Staff đã phân công bạn chăm sóc thú tại cửa hàng.',
          channel: 'IN_APP', deepLink: '/sitter/schedule',
          metadata: { appointmentId, petId }, createdAt: now(), readAt: null } },
        { session, upsert: true });
      return { appointmentId, petId, assignedSitterId: sitterId, version: version + 1 };
    });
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
      if (doc.createdChannel === 'COUNTER' && doc.counterPaymentState === 'AWAITING_PAYMENT')
        fail('COUNTER_CHECKOUT_CANCEL_REQUIRED',
          'Cancel or reconcile the pending counter checkout receipt before resolving grooming pets');
      if ((doc.version ?? 0) !== input.expectedVersion) fail('VERSION_CONFLICT', 'Grooming appointment changed');
      const allCancelled = doc.pets.every((item, i) => i === index || item.status === 'CANCELLED_NO_CHARGE');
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
      const update = { [`pets.${index}.status`]: 'CANCELLED_NO_CHARGE',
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
        const recipientId = String(doc.customerId), role = 'CUSTOMER';
        const eventId = digest(['GroomingPetCancelledNoCharge', appointmentId, petId]);
        const paymentNote = petRefund + feeRefund > 0
          ? ' Khoản hoàn đã được ghi nhận và Paw World sẽ chuyển khoản ngoài ứng dụng.'
          : ' Khách hàng không phải thanh toán cho dịch vụ đã hủy.';
        await col('notifications').updateOne({ _id: digest([eventId, recipientId, role]) },
          { $setOnInsert: { eventId, recipientId, role, eventType: 'GroomingPetCancelledNoCharge',
            title: 'Đã hủy grooming miễn phí',
            message: `Cửa hàng đã hủy grooming cho ${pet.petSnapshot?.name ?? 'thú cưng'}; không thu phí.${paymentNote}`,
            channel: 'IN_APP', deepLink: '/account/bookings',
            metadata: { appointmentId, petId }, createdAt: at, readAt: null } },
          { session, upsert: true });
      }
      return { appointmentId, petId, version: input.expectedVersion + 1,
        appointmentCancelled: allCancelled, refundRecordedVnd: petRefund + feeRefund,
        refundIds: records.map(record => record.id), transferMethod: 'OUTSIDE_PWC' };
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
      if (doc.createdChannel === 'COUNTER' && doc.counterPaymentState === 'AWAITING_PAYMENT') {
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
  return { list, read, findByCode, refunds, candidates, assign, cancelPet, markNoShow };
}
