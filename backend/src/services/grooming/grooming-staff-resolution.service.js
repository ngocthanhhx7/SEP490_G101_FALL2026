import { Types } from 'mongoose';
import { AppError } from '../../utils/app-error.js';
import { digest } from '../../validators/pet-care.validator.js';
import { createUnitOfWork } from '../unit-of-work.service.js';
import { createShopShiftSource } from './shop-shift-source.service.js';
import { schedulingDate } from '../employee-scheduling/schedule-policy.service.js';
import { createEmployeeScheduleRepository } from '../employee-scheduling/employee-schedule.repository.js';
import { payrollModels } from '../../models/payroll.model.js';

const oid = value => new Types.ObjectId(String(value));
const validId = value => typeof value === 'string' && /^[0-9a-f]{24}$/i.test(value);
const fail = (code, message, status = 409) => { throw new AppError(status, code, message); };
const money = value => Number.isSafeInteger(value) && value >= 0;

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

export function createGroomingStaffResolution({ connection, clock = Date.now }) {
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

  const view = doc => ({ id: String(doc._id), code: doc.code, status: doc.status,
    startAt: doc.slot.startAt, version: doc.version ?? 0, hasPickup: Boolean(doc.pickup),
    paymentRecorded: Boolean(doc.prepaid || doc.payment),
    ...(doc.createdChannel === 'COUNTER' && doc.counterPaymentState === 'PAID' && doc.counterCheckoutId
      ? { counterCheckoutId: doc.counterCheckoutId } : {}),
    pets: doc.pets.map(pet => ({ id: String(pet._id), name: pet.petSnapshot?.name ?? 'Thú cưng',
      status: pet.status, assignedSitterId: pet.assignedSitterId ? String(pet.assignedSitterId) : null,
      reservedSitterId: pet.reservedSitterId ? String(pet.reservedSitterId) : null })) });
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
  async function findByCode(actor, code) {
    role(actor);
    if (typeof code !== 'string' || !/^GR-\d{4,}$/.test(code))
      fail('VALIDATION_FAILED', 'Use exact GR-0000 appointment code', 422);
    const doc = await col('groomingappointments').findOne({ code });
    return doc ? view(doc) : null;
  }
  async function read(actor, id) { role(actor); return view(await load(id, null)); }
  async function refunds(actor, appointmentId) {
    role(actor);
    const appointment = await load(appointmentId, null);
    const rows = await col('refunds').find({
      appointmentId: appointment._id, sourceType: 'GROOMING_CANCELLATION'
    }, { projection: { _id: 1, kind: 1, amountVnd: 1, state: 1, recordedAt: 1 } })
      .sort({ recordedAt: -1, _id: -1 }).limit(100).toArray();
    return { items: rows.map(row => ({
      id: row._id, kind: row.kind, amountVnd: row.amountVnd, state: row.state, recordedAt: row.recordedAt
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
      await employee.employeeGuard(previous, session);
      await employee.employeeGuard(sitterId, session);
      const { start, end } = assignmentWindow(doc, pet);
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
      const prior = await col('refunds').find({ appointmentId: doc._id, sourceType: 'GROOMING_CANCELLATION',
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
  return { read, findByCode, refunds, candidates, assign, cancelPet };
}
