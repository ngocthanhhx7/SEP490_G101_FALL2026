import { Types } from 'mongoose';
import { AppError } from '../../utils/app-error.js';
import { financeSourceModels } from '../../models/finance-source.model.js';
import { payrollModels } from '../../models/payroll.model.js';
import { exact, fail, id } from '../../validators/pet-care.validator.js';
import { createUnitOfWork } from '../unit-of-work.service.js';
import { allocateAmounts, visitInitialNetVnd } from '../booking-proposals/booking-cancellation.service.js';
import { finalizeExceptionalBooking } from '../employee-scheduling/booking-terminal.service.js';
import { createBookingChangeStore } from '../booking-change/booking-change-store.js';
import { groomingPetRefundPrices } from '../grooming/grooming-staff-resolution.service.js';

const oid = value => new Types.ObjectId(value);
const same = (left, right) => String(left) === String(right);
const money = value => Number.isSafeInteger(value) && value >= 0;
const activeRefunds = ['RECORDED', 'APPROVED', 'TRANSFER_PENDING', 'PAID'];
const unstartedVisits = ['SCHEDULED', 'OFFERED', 'ASSIGNED'];
const unstartedPets = ['BOOKED', 'CHECKED_IN'];
const receiptKey = receiptId => 'counter-profile-correction:' + receiptId;
const unavailable = () => fail('RESOURCE_NOT_FOUND', 'Counter basket unavailable', 404);
const uncertain = () => fail('COUNTER_REFUND_REVIEW_REQUIRED', 'Counter receipt allocations need reconciliation', 409);

function receiptIdOf(value) {
  if (typeof value !== 'string' || !/^[a-f0-9]{64}$/u.test(value)) unavailable();
  return value;
}

function reasonOf(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 1000)
    fail('VALIDATION_FAILED', 'Enter a reason for the profile correction');
  return value.trim();
}

function requireRole(actor, roles) {
  if (actor?.state !== 'ACTIVE' || actor.synthetic || !roles.some(role => actor.roles?.includes(role)))
    fail('FORBIDDEN', 'Counter correction permission required', 403);
  return id(actor.userId);
}

export function createCounterProfileCorrection({ connection, clock = Date.now }) {
  const { FinanceSourceCommand: Command } = financeSourceModels(connection);
  const { PayrollMonthGuard } = payrollModels(connection);
  const col = name => connection.db.collection(name);
  const unit = createUnitOfWork(connection);
  const changes = createBookingChangeStore(connection);

  async function authorize(actor, roles, session) {
    const staffId = requireRole(actor, roles);
    const user = await col('users').updateOne({ _id: oid(staffId), state: 'ACTIVE', roles: { $in: roles },
      synthetic: { $ne: true }, ...(actor.authEpoch === undefined ? {} : { authEpoch: actor.authEpoch }) },
    { $inc: { schedulingGuardVersion: 1 } }, { session });
    if (!user.matchedCount) fail('FORBIDDEN', 'Current Staff or Admin required', 403);
    return staffId;
  }

  async function loadBasket(receiptId, session) {
    const receipt = (await Command.findById(receiptId).session(session).lean())?.result;
    if (!receipt?.paid || receipt.status !== 'PAID' || receipt.receiptId !== receiptId) unavailable();
    const payments = await col('payments').find({ counterReceiptId: receiptId,
      state: { $in: ['VERIFIED', 'COUNTER_VERIFIED'] } }, { session }).limit(2).toArray();
    const [payment] = payments;
    if (payments.length !== 1 || payment.receiptMoney?.currency !== 'VND' ||
      receipt.totalVnd !== payment.counterTotalVnd || !money(receipt.totalVnd)) uncertain();
    const match = { counterCheckoutId: receiptId, createdChannel: 'COUNTER' };
    const bookings = await col('bookings').find(match, { session }).limit(61).toArray();
    const shops = await col('groomingappointments').find(match, { session }).limit(2).toArray();
    const [shop] = shops;
    const bookingIds = receipt.bookingIds ?? (receipt.bookingId ? [receipt.bookingId] : []);
    if (bookings.length > 60 || bookings.length !== bookingIds.length ||
      bookings.some(row => !bookingIds.includes(String(row._id))) ||
      shops.length !== Number(Boolean(receipt.appointmentId)) ||
      (shop && !same(shop._id, receipt.appointmentId))) uncertain();
    const owner = bookings[0]?.customerId ?? shop?.customerId;
    if (!owner || [...bookings, ...shops].some(row => !same(row.customerId, owner))) uncertain();
    const allocations = bookings.map(booking => payment.bookingAllocations?.find(row => same(row.bookingId, booking._id))?.amountVnd
      ?? (same(payment.bookingId, booking._id) ? payment.receiptMoney.amountVnd : null));
    const shopAmount = shop?.prepaid?.amountVnd ?? (shop ? receipt.groomingAmountVnd : 0);
    if (allocations.some((value, index) => !money(value) || value !== bookings[index].paymentSnapshot?.amountVnd ||
      bookings[index].paymentState !== 'PAID') || !money(shopAmount) ||
      (shop && (shop.counterPaymentState !== 'PAID' || shopAmount !== shop.pricing?.totalVnd)) ||
      allocations.reduce((sum, amount) => sum + amount, shopAmount) !== receipt.totalVnd) uncertain();
    return { receiptId, owner, payment, bookings, allocations, shop, shopAmount };
  }

  async function available(scope, paid, session) {
    const refunds = await col('refunds').find({ ...scope,
      sourceType: { $ne: 'PAYOS_LATE_PAYMENT' },
      $or: [{ state: { $in: activeRefunds } }, { state: { $exists: false }, status: { $in: activeRefunds } }] },
    { session, projection: { amountVnd: 1, visitId: 1, petId: 1, kind: 1, sourceRef: 1 } }).limit(1001).toArray();
    if (refunds.length > 1000 || refunds.some(row => !money(row.amountVnd))) uncertain();
    const refunded = refunds.reduce((sum, row) => sum + row.amountVnd, 0);
    if (!money(refunded)) uncertain();
    if (scope.bookingId) {
      // Case refunds can identify the visit through the complaint or incident ledger reference.
      const caseIds = [...new Set(refunds.filter(row => !row.visitId && row.sourceRef?.type === 'CASE')
        .map(row => row.sourceRef.id).filter(value => typeof value === 'string' && value))];
      if (caseIds.length) {
        const ids = caseIds.flatMap(value => Types.ObjectId.isValid(value) ? [value, oid(value)] : [value]);
        const cases = await col('cases').find({ _id: { $in: ids }, bookingId: { $in: [scope.bookingId, String(scope.bookingId)] } },
          { session, projection: { visitId: 1 } }).toArray();
        const visitByCase = new Map(cases.map(row => [String(row._id), row.visitId]));
        for (const row of refunds) {
          if (!row.visitId && row.sourceRef?.type === 'CASE') row.visitId = visitByCase.get(row.sourceRef.id);
        }
      }
    }
    return { refunds, remaining: Math.max(0, paid - refunded) };
  }

  function remainingForPart(part, paid, balance) {
    const coversPart = row => {
      if (part.kind === 'VISIT') return same(row.visitId, part.id);
      if (part.kind === 'PET') return same(row.petId, part.petId);
      return row.kind === 'PICKUP';
    };
    const refunded = balance.refunds.filter(coversPart).reduce((sum, row) => sum + row.amountVnd, 0);
    return Math.min(balance.remaining, Math.max(0, paid - refunded));
  }

  async function refund(basket, part, amountVnd, audit, session) {
    if (!amountVnd) return;
    const key = [receiptKey(basket.receiptId), part.kind, part.id].join(':');
    const sourceType = part.kind === 'VISIT' ? 'BOOKING_CANCELLATION' : 'GROOMING_CANCELLATION';
    await col('refunds').insertOne({
      _id: key, sourceType, sourceRef: { type: sourceType, id: key },
      ...(part.kind === 'VISIT' ? { bookingId: oid(part.parentId), visitId: oid(part.id), lateFeeVnd: 0 }
        : { appointmentId: oid(part.parentId), kind: part.kind, ...(part.kind === 'PET' ? { petId: oid(part.petId) } : {}) }),
      counterReceiptId: basket.receiptId, paymentId: basket.payment._id, customerId: basket.owner,
      amountVnd, currency: 'VND', state: 'RECORDED', disposition: 'ACCOUNTING_REFUND',
      reason: audit.reason, decidedBy: audit.staffId, recordedAt: audit.at, version: 0
    }, { session });
  }

  async function bookingVisitAllocations(booking, paid, session) {
    const visits = await col('visits').find({ bookingId: booking._id, _id: { $in: booking.visitIds ?? [] } }, { session })
      .sort({ sequence: 1, _id: 1 }).limit(61).toArray();
    if (!visits.length || visits.length !== booking.visitIds?.length || visits.length > 60) uncertain();
    const weights = visits.map(visit => visitInitialNetVnd(visit) + (visit.snapshots?.pickup?.feeVnd ?? 0));
    if (weights.some(value => !money(value)) || (paid > 0 && weights.every(value => !value))) uncertain();
    return { visits, amounts: allocateAmounts(paid, weights) };
  }

  async function correctBooking(basket, booking, paid, audit, session) {
    const scope = { bookingId: booking._id };
    const { visits, amounts } = await bookingVisitAllocations(booking, paid, session);
    const balance = await available(scope, paid, session);
    const cancelled = [], started = [];
    let refundVnd = 0;
    for (const [index, visit] of visits.entries()) {
      const part = { kind: 'VISIT', id: String(visit._id), parentId: String(booking._id), label: 'Buổi ' + (index + 1) };
      const limitVnd = remainingForPart(part, amounts[index], balance);
      const began = visit.checkInAt || visit.checkedInAt || visit.checkIn?.at || visit.startedAt ||
        ['IN_PROGRESS', 'COMPLETED', 'STAFF_CLOSED'].includes(visit.state);
      if (began) started.push({ ...part, limitVnd });
      const cancel = !began && unstartedVisits.includes(visit.state);
      const changed = await col('visits').updateOne({ _id: visit._id, version: visit.version, state: visit.state },
        { $set: { counterProfileHidden: true, ...(cancel ? { state: 'CANCELLED', cancelledAt: audit.at,
          cancelledBy: oid(audit.staffId), cancellationReason: audit.reason, cancellationFeeVnd: 0 } : {}) },
        ...(cancel ? { $unset: { withdrawalRequest: 1 }, $inc: { version: 1 } } : {}) }, { session });
      if (!changed.matchedCount) fail('VERSION_CONFLICT', 'Visit changed while correcting the basket', 409);
      if (!cancel) continue;
      await refund(basket, part, limitVnd, audit, session);
      balance.remaining -= limitVnd;
      refundVnd += limitVnd;
      cancelled.push(visit._id);
    }
    await col('visits').updateMany({ ...scope, counterProfileHidden: { $ne: true } },
      { $set: { counterProfileHidden: true } }, { session });
    if (cancelled.length) {
      await col('employeevisitoffers').updateMany({ visitId: { $in: cancelled }, state: 'PENDING' },
        { $set: { state: 'REVOKED', decidedAt: audit.at }, $inc: { version: 1 } }, { session });
      const requests = await col('bookingchangerequests').find({ ...scope, state: 'PENDING' }, { session }).limit(21).toArray();
      if (requests.length > 20) uncertain();
      for (const request of requests) await changes.reconcile(request, audit.at, session);
      await col('employeescheduleevents').insertMany(cancelled.map(visitId => ({
        type: 'VisitCancelled', actorId: audit.staffId, visitId: String(visitId), at: audit.at
      })), { session });
      await finalizeExceptionalBooking({ connection, col, bookingId: booking._id, session, at: audit.at });
    }
    await col('bookings').updateOne({ _id: booking._id }, { $set: { counterProfileHidden: true },
      $inc: { financeGuardVersion: 1 } }, { session });
    return { started, refundVnd, cancelledCount: cancelled.length };
  }

  async function correctShop(basket, audit, session) {
    const { shop, shopAmount } = basket;
    if (!shop) return { started: [], refundVnd: 0, cancelledCount: 0 };
    const { prices, pickupFee } = groomingPetRefundPrices(shop);
    const balance = await available({ appointmentId: shop._id }, shopAmount, session);
    const started = [], update = { counterProfileHidden: true };
    let refundVnd = 0, cancelledCount = 0;
    const startedPickup = Boolean(shop.pickup?.dispatchedAt || shop.pickup?.pickedUpAt);
    const parentId = String(shop._id);
    async function handle(part, paid, began, cancel) {
      const limitVnd = remainingForPart(part, paid, balance);
      if (began) started.push({ ...part, limitVnd });
      if (cancel) {
        await refund(basket, part, limitVnd, audit, session);
        balance.remaining -= limitVnd;
        refundVnd += limitVnd;
      }
    }
    for (const [index, pet] of shop.pets.entries()) {
      const began = Boolean(pet.startedAt || pet.handedBack || ['IN_PROGRESS', 'READY', 'STOPPED'].includes(pet.status));
      const cancel = !began && unstartedPets.includes(pet.status) && ['BOOKED', 'CHECKED_IN'].includes(shop.status);
      await handle({ kind: 'PET', id: String(pet._id), parentId, petId: String(pet.petId),
        label: pet.petSnapshot?.name ?? 'Thú cưng' }, prices[index], began, cancel);
      if (!cancel) continue;
      const sitter = pet.assignedSitterId ?? pet.reservedSitterId;
      if (sitter) await PayrollMonthGuard.findOneAndUpdate({ _id: 'employee:' + sitter },
        { $inc: { version: 1 } }, { upsert: true, session });
      cancelledCount++;
      update['pets.' + index + '.status'] = 'CANCELLED_NO_CHARGE';
      update['pets.' + index + '.cancellation'] = { at: audit.at, byStaffId: oid(audit.staffId), reason: audit.reason };
    }
    if (pickupFee) await handle({ kind: 'PICKUP', id: parentId, parentId, label: 'Đưa đón' },
      pickupFee, startedPickup, !startedPickup && cancelledCount > 0 && !started.length);
    if (cancelledCount && shop.pets.every((pet, index) => update['pets.' + index + '.status'] || pet.status === 'CANCELLED_NO_CHARGE')) {
      update.status = 'CANCELLED';
      update.closedAt = audit.at;
      update.cancellation = { at: audit.at, byRole: 'STAFF', byUserId: oid(audit.staffId), reason: audit.reason };
    }
    const updated = await col('groomingappointments').updateOne({ _id: shop._id, version: shop.version },
      { $set: update, $inc: { version: 1 } }, { session });
    if (!updated.matchedCount) fail('VERSION_CONFLICT', 'Appointment changed while correcting the basket', 409);
    return { started, refundVnd, cancelledCount };
  }

  async function hideLinkedRecords(basket, session) {
    const bookingIds = basket.bookings.map(row => row._id), bookingRefs = bookingIds.map(String);
    const visitIds = await col('visits').distinct('_id', { bookingId: { $in: bookingIds } }, { session });
    const visitRefs = visitIds.map(String);
    const appointmentId = basket.shop?._id;
    const proposalRefs = (await col('employeescheduleproposals').distinct('_id', { bookingId: { $in: bookingRefs } }, { session })).map(String);
    const linked = { $or: [{ bookingId: { $in: [...bookingIds, ...bookingRefs] } },
      { visitId: { $in: [...visitIds, ...visitRefs] } },
      ...(appointmentId ? [{ appointmentId: { $in: [appointmentId, String(appointmentId)] } }] : [])] };
    const hidden = { $set: { counterProfileHidden: true } };
    await col('cases').updateMany({ kind: 'COMPLAINT', ...linked }, hidden, { session });
    await col('notifications').updateMany({ recipientId: String(basket.owner), role: { $in: ['CUSTOMER', null] },
      $or: [{ eventId: basket.receiptId },
        { 'metadata.bookingId': { $in: bookingRefs } },
        { 'metadata.visitId': { $in: visitRefs } },
        ...(appointmentId ? [{ 'metadata.appointmentId': String(appointmentId) }] : []),
        ...bookingRefs.map(ref => ({ deepLink: { $regex: '^/account/bookings/' + ref + '(?:/|[?#]|$)' } })),
        ...visitRefs.map(ref => ({ deepLink: { $regex: '^/account/visits/' + ref + '(?:/|[?#]|$)' } })),
        { deepLink: { $in: proposalRefs.map(ref => '/account/schedule-proposals/' + ref) } }] }, hidden, { session });
    await col('pets').updateMany({ ownerId: basket.owner, 'counterCart.receiptId': basket.receiptId, state: 'ACTIVE' },
      { $set: { state: 'ARCHIVED' }, $inc: { version: 1 } }, { session });
  }

  async function currentApprovalLimit(basket, part, session) {
    const parentId = oid(part.parentId);
    const isVisit = part.kind === 'VISIT';
    const ledgerOwner = isVisit ? 'bookings' : 'groomingappointments';
    const guarded = await col(ledgerOwner).updateOne({ _id: parentId }, { $inc: { financeGuardVersion: 1 } }, { session });
    if (!guarded.matchedCount) unavailable();
    if (isVisit) {
      const index = basket.bookings.findIndex(row => same(row._id, parentId));
      if (index < 0) uncertain();
      const paid = basket.allocations[index];
      const { visits, amounts } = await bookingVisitAllocations(basket.bookings[index], paid, session);
      const partPaid = amounts[visits.findIndex(row => same(row._id, part.id))];
      if (!money(partPaid)) uncertain();
      return remainingForPart(part, partPaid, await available({ bookingId: parentId }, paid, session));
    }
    if (!basket.shop || !same(basket.shop._id, parentId)) uncertain();
    const { prices, pickupFee } = groomingPetRefundPrices(basket.shop);
    const partPaid = part.kind === 'PICKUP' ? pickupFee
      : prices[basket.shop.pets.findIndex(pet => same(pet._id, part.id) && same(pet.petId, part.petId))];
    if (!money(partPaid)) uncertain();
    return remainingForPart(part, partPaid, await available({ appointmentId: parentId }, basket.shopAmount, session));
  }

  async function applyProposal(actor, receiptId, input, decision) {
    const roles = decision ? ['ADMIN'] : ['STAFF'];
    requireRole(actor, roles);
    receiptIdOf(receiptId);
    const fields = ['kind', 'id', ...(decision ? ['approve', 'expectedVersion'] : ['amountVnd', 'reason'])];
    exact(input, fields, fields);
    id(input.id);
    if (!['VISIT', 'PET', 'PICKUP'].includes(input.kind) ||
      (decision ? typeof input.approve !== 'boolean' || !money(input.expectedVersion) : !money(input.amountVnd) || input.amountVnd === 0))
      fail('VALIDATION_FAILED', 'Invalid refund proposal');
    const reason = decision ? null : reasonOf(input.reason);
    return unit.run(async session => {
      const staffId = await authorize(actor, roles, session);
      const saved = await Command.findById(receiptKey(receiptId)).session(session).lean();
      if (!saved) unavailable();
      const part = saved.result.started.find(row => row.kind === input.kind && row.id === input.id);
      if (!part) unavailable();
      const prior = part.proposal;
      const at = new Date(clock());
      let proposal;
      if (decision) {
        if (!prior) unavailable();
        if (prior.version !== input.expectedVersion) fail('VERSION_CONFLICT', 'The refund proposal has changed', 409);
        if (prior.status !== 'PROPOSED') {
          if ((prior.status === 'APPROVED') === input.approve) return prior;
          fail('REFUND_ALREADY_DECIDED', 'The refund proposal has already been decided', 409);
        }
        proposal = { ...prior, status: input.approve ? 'APPROVED' : 'REJECTED', decidedBy: staffId, decidedAt: at };
        if (input.approve) {
          const basket = await loadBasket(receiptId, session);
          const limitVnd = await currentApprovalLimit(basket, part, session);
          if (prior.amountVnd > limitVnd) {
            throw new AppError(422, 'REFUND_CAP_EXCEEDED', 'The refund exceeds the remaining payment for this part',
              { messageCode: 'MSG44', available: limitVnd });
          }
          await refund(basket, part, prior.amountVnd, { reason: prior.reason, staffId, at }, session);
        }
      } else {
        if (prior?.status === 'PROPOSED' && prior.amountVnd === input.amountVnd && prior.reason === reason) return prior;
        if (prior && prior.status !== 'REJECTED') fail('REFUND_ALREADY_PROPOSED', 'This part already has a refund proposal', 409);
        if (input.amountVnd > part.limitVnd) fail('REFUND_CAP_EXCEEDED', 'The refund exceeds the price paid for this part', 409);
        proposal = { status: 'PROPOSED', version: (prior?.version ?? -1) + 1,
          amountVnd: input.amountVnd, reason, proposedBy: staffId, proposedAt: at };
      }
      const started = saved.result.started.map(row => row === part ? { ...row, proposal } : row);
      await Command.updateOne({ _id: saved._id }, { $set: { 'result.started': started } }, { session });
      return proposal;
    });
  }

  return {
    async read(actor, receiptId) {
      requireRole(actor, ['STAFF', 'ADMIN']);
      const saved = await Command.findById(receiptKey(receiptIdOf(receiptId))).lean();
      return saved?.result ?? null;
    },
    async correct(actor, receiptId, input) {
      requireRole(actor, ['STAFF', 'ADMIN']);
      receiptIdOf(receiptId);
      exact(input, ['reason'], ['reason']);
      const reason = reasonOf(input.reason);
      return unit.run(async session => {
        const staffId = await authorize(actor, ['STAFF', 'ADMIN'], session);
        const key = receiptKey(receiptId);
        const prior = await Command.findById(key).session(session).lean();
        if (prior) return prior.result;
        const basket = await loadBasket(receiptId, session);
        const audit = { staffId, reason, at: new Date(clock()) };
        const parts = [];
        for (const [index, booking] of basket.bookings.entries())
          parts.push(await correctBooking(basket, booking, basket.allocations[index], audit, session));
        parts.push(await correctShop(basket, audit, session));
        await hideLinkedRecords(basket, session);
        const result = { receiptId, ...audit, status: 'CORRECTED',
          refundVnd: parts.reduce((sum, row) => sum + row.refundVnd, 0),
          cancelledCount: parts.reduce((sum, row) => sum + row.cancelledCount, 0),
          started: parts.flatMap(row => row.started) };
        await Command.create([{ _id: key, fingerprint: key, result, createdAt: audit.at }], { session });
        return result;
      });
    },
    propose: (actor, receiptId, input) => applyProposal(actor, receiptId, input, false),
    decide: (actor, receiptId, input) => applyProposal(actor, receiptId, input, true)
  };
}
