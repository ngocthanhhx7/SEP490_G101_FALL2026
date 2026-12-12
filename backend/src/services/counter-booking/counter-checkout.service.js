import { Types } from 'mongoose';
import { hasAnyFixtureAccount, isFixtureAccount, FIXTURE_PAYMENT_SIMULATED_CODE, hasSimulatedPaymentData } from '../fixture-isolation.service.js';
import { digest, exact, fail, id } from '../../validators/pet-care.validator.js';
import { counterBookingInput } from '../../validators/counter-booking.validator.js';
import { responsibilityPolicyContentHashInput, responsibilityPolicyVersionIdInput } from '../../validators/booking-checkout.validator.js';
import { COUNTER_PAYOS_CASH_SWITCH } from '../../constants/payment-reconciliation.js';
import { isShopGroomingService } from '../../utils/shop-grooming.js';
import { isGroomingDate } from '../../utils/grooming-slot-time.js';
import { createUnitOfWork } from '../unit-of-work.service.js';
import { assertFinanceSourceStorage } from '../settlements/source-provisioning.js';
import { decisionSnapshotModels } from '../../models/decision-snapshot.model.js';
import { financeSourceModels } from '../../models/finance-source.model.js';
import { serviceModel } from '../../models/service.model.js';
import { pricingModels } from '../../models/pricing.model.js';
import { notificationModels } from '../../models/notification.model.js';
import { publicPolicyVersionModel } from '../../models/public-policy-version.model.js';
import { createPublicPolicyCatalog } from '../public-policy-catalog.service.js';
import { assertNoUnpaidGrooming } from '../grooming/grooming-unpaid.service.js';
import { groomingSlotsInput } from '../../validators/grooming-booking.validator.js';
import { randomInt } from 'node:crypto';
import { createDomainNotifications } from '../notifications/domain-notifications.service.js';
import { runPaymentLinkAttempt, canRecoverUnpublishedAttempt } from '../booking-proposals/booking-payment-attempt.js';
import { paidLookupMatches } from '../booking-proposals/booking-payment-expiry.service.js';
import { createCounterCashReconciliation } from './counter-cash-reconciliation.service.js';

class CounterSettlementAbortedError extends Error {
  constructor(message) {
    super(message);
    this.name = 'CounterSettlementAbortedError';
  }
}

const oid = value => new Types.ObjectId(value);
const PREVIEW_MS = 10 * 60000;
const TERMINAL_UNPAID = ['FAILED', 'CANCELLED', 'EXPIRED'];
const payosUnavailable = error => error?.status === 503 && (
  ['PAYOS_TIMEOUT', 'PROVIDER_UNAVAILABLE'].includes(error.code) ||
  (error.code === 'PAYOS_REQUEST_FAILED' && error.details?.providerHttpStatus >= 500)
);
const staffOnly = actor => {
  if (actor?.state !== 'ACTIVE' || actor.synthetic === true || !actor.roles?.some(role => ['SALE_STAFF', 'ADMIN'].includes(role)))
    fail('FORBIDDEN', 'Counter staff required', 403);
  return id(actor.userId);
};
const bookingRefs = bookingIds => ({ bookingId: bookingIds[0] ?? null, bookingIds });
const paidResult = ({ bookings, appointment, totalVnd, receiptId }) => ({
  status: 'PAID', paid: true, receiptId, totalVnd,
  ...bookingRefs(bookings.map(booking => booking.id)), appointmentId: appointment?.id ?? null
});
const savedBookingIds = intent => intent.bookingIds ?? (intent.bookingId ? [intent.bookingId] : []);
const bookingTotal = bookings => bookings.reduce((sum, row) => sum + row.totalVnd, 0);
const allocations = bookings => bookings.map(({ id, totalVnd }) => ({ bookingId: oid(id), amountVnd: totalVnd }));
const breakdownDigest = lines => digest(lines.map(line => ({
  kind: line.kind,
  location: line.location,
  visitCount: line.visitCount,
  baseVnd: line.baseVnd,
  surchargeVnd: line.surchargeVnd,
  comboDiscountVnd: line.comboDiscountVnd,
  subtotalVnd: line.subtotalVnd,
  tierDiscountVnd: line.tierDiscountVnd,
  pickupFeeVnd: line.pickupFeeVnd,
  orderFeeVnd: line.orderFeeVnd,
  totalVnd: line.totalVnd
})));

export function createCounterCheckout({ connection, clock = Date.now, pricing, checkout, grooming, pickup, provider, webOrigin }) {
  const { DecisionSnapshot } = decisionSnapshotModels(connection);
  const { FinanceSourceCommand: Command, FinanceSourceEvent: Event } = financeSourceModels(connection);
  const notifications = createDomainNotifications({ connection });
  const { Notification } = notificationModels(connection);
  const Service = serviceModel(connection), { PricingPolicy } = pricingModels(connection);
  const col = name => connection.db.collection(name);
  const uow = createUnitOfWork(connection), now = () => new Date(clock());
  const cashReconciliation = createCounterCashReconciliation(connection);
  const responsibility = createPublicPolicyCatalog({ PolicyVersion: publicPolicyVersionModel(connection), clock });
  // Bug 2: pagination cursor so that deferred intents don't block later ones.
  let scanAfterId = null;
  async function guardStaff(actor, session) {
    const staffId = staffOnly(actor);
    const staff = await col('users').findOneAndUpdate({ _id: oid(staffId), state: 'ACTIVE',
      roles: { $in: ['SALE_STAFF', 'ADMIN'] }, synthetic: { $ne: true },
      ...(actor.authEpoch !== undefined ? { authEpoch: actor.authEpoch } : {}) },
    { $inc: { schedulingGuardVersion: 1 } }, { session, returnDocument: 'after' });
    if (!staff) fail('FORBIDDEN', 'Current counter staff required', 403);
    return staffId;
  }
  async function split(input, session) {
    const groups = new Map(), spaByPet = new Map(), at = now();
    const selections = new Set();
    let pickupCount = 0, visitCount = 0;
    for (const line of input.lines) {
      const parent = await Service.findById(line.serviceId).session(session).lean();
      if (!parent?.presentation?.locations?.includes(line.location)) fail('SERVICE_UNAVAILABLE', 'Service location unavailable', 409);
      if (parent.code === 'pet-transport') fail('SERVICE_UNAVAILABLE', 'Old transport service is not for sale', 409);
      const spa = line.location === 'FACILITY' && isShopGroomingService(parent);
      for (const petId of line.petIds) {
        const key = [line.serviceId, petId, line.location].join(':');
        if (selections.has(key)) fail('VALIDATION_FAILED', 'Duplicate service for the same pet and location');
        selections.add(key);
      }
      if (spa) {
        if (line.visitCount !== undefined || line.starts !== undefined || line.dayCount !== undefined)
          fail('VALIDATION_FAILED', 'Shop grooming uses one appointment');
        for (const petId of line.petIds) {
          const serviceIds = spaByPet.get(petId) ?? [];
          serviceIds.push(line.serviceId); spaByPet.set(petId, serviceIds);
        }
        continue;
      }
      const policy = await PricingPolicy.findOne({ serviceId: parent._id, status: 'APPROVED',
        approvedAt: { $lte: at, $ne: null }, effectiveAt: { $lte: at } }).sort({ version: -1 }).session(session).lean();
      if (!policy || policy.billingMode === 'PER_KM') fail('SERVICE_UNAVAILABLE', 'Service pricing unavailable', 409);
      if (!line.visitCount || !line.starts || line.starts.length !== line.visitCount)
        fail('VALIDATION_FAILED', 'Schedule every non-grooming visit');
      if (policy.billingMode === 'PER_DAY' && !line.dayCount) fail('VALIDATION_FAILED', 'Select boarding days');
      if (policy.billingMode !== 'PER_DAY' && line.dayCount !== undefined) fail('VALIDATION_FAILED', 'Days only apply to boarding');
      visitCount += line.starts.length;
      if (line.location === 'FACILITY' && input.pickup.enabled) pickupCount += line.starts.length * line.petIds.length;
      for (const petId of line.petIds) {
        const key = `${line.serviceId}:${petId}`;
        const group = groups.get(key) ?? { serviceName: parent.name, location: line.location, items: [], visits: [] };
        const itemIndex = group.items.length;
        group.items.push({ serviceId: line.serviceId, petIds: [petId],
          durationMinutes: parent.presentation.durationMinutes ?? policy.unitMinutes,
          visitCount: line.visitCount, ...(line.dayCount ? { dayCount: line.dayCount } : {}) });
        for (const startAt of line.starts) {
          group.visits.push({ itemIndex, startAt, location: line.location, ...(line.addressId ? { addressId: line.addressId } : {}) });
        }
        groups.set(key, group);
      }
    }
    const spaPets = [...spaByPet].map(([petId, serviceIds]) => {
      const answer = input.answers.find(row => row.petId === petId);
      if (!answer) fail('VALIDATION_FAILED', 'Complete grooming questions for every pet');
      return { petId, serviceIds, answers: { biteOrScratch: answer.biteOrScratch, skinCondition: answer.skinCondition } };
    });
    if (input.pickup.enabled && spaPets.length) pickupCount++;
    if (input.pickup.enabled && !pickupCount) fail('VALIDATION_FAILED', 'Pickup requires a facility service');
    if (visitCount > 60) fail('VALIDATION_FAILED', 'At most sixty visits required');
    return { groups: [...groups.values()], spaPets, pickupCount };
  }
  async function claimCreatedPets(input, staffId, receiptId, session) {
    if (!input.draftId) return;
    await col('pets').updateMany({ ownerId: oid(input.customerId), state: 'ACTIVE',
      'counterCart.draftId': input.draftId, 'counterCart.createdBy': staffId,
      'counterCart.receiptId': { $exists: false } }, { $set: { 'counterCart.receiptId': receiptId } }, { session });
  }
  async function execute(actor, input, receipt, session, expected) {
    const staffId = await guardStaff(actor, session);
    const customerId = input.customerId;
    const owner = await col('users').findOne({ _id: oid(customerId), state: 'ACTIVE', roles: 'CUSTOMER', synthetic: { $ne: true } }, { session });
    if (!owner) fail('RESOURCE_NOT_FOUND', 'Customer unavailable', 404);
    await assertNoUnpaidGrooming(connection, customerId, session);
    const { groups, spaPets, pickupCount } = await split(input, session);
    let selectedPickup, pickupFeeVnd = 0;
    if (pickupCount) {
      const fare = await pickup.quoteForCustomer(customerId, input.pickup.addressId, session, { counter: true });
      if (!fare.allowed) fail('PICKUP_DISTANCE_EXCEEDED', 'Pickup address exceeds maximum distance', 422);
      selectedPickup = { addressId: input.pickup.addressId, policyVersion: fare.policyVersion, expectedFeeVnd: fare.feeVnd };
      pickupFeeVnd = fare.feeVnd * pickupCount;
    }
    const visitQuotes = [];
    for (const { items } of groups) visitQuotes.push(await pricing.basket(customerId, { items }, { session, counter: true }));
    const shopQuote = spaPets.length ? await grooming.pricing.price(customerId, { pets: spaPets }, { session, counter: true }) : null;
    const baseVnd = visitQuotes.reduce((sum, quote) => sum + (quote.baseVnd ?? quote.subtotalVnd), shopQuote?.subtotalVnd ?? 0);
    const surchargeVnd = visitQuotes.reduce((sum, quote) => sum + (quote.surchargeVnd ?? 0), 0);
    const grossVnd = baseVnd + surchargeVnd;
    const comboDiscountVnd = visitQuotes.reduce((sum, quote) => sum + (quote.discountVnd ?? 0), 0);
    const orderFeeVnd = visitQuotes.reduce((sum, quote) => sum + (quote.orderFeeVnd ?? 0), 0);
    const subtotalVnd = visitQuotes.reduce((sum, quote) => sum + quote.subtotalVnd, shopQuote?.subtotalVnd ?? 0);
    const tierDiscountVnd = visitQuotes.reduce((sum, quote) => sum + quote.tierDiscountVnd, shopQuote?.tierDiscountVnd ?? 0);
    const totalVnd = subtotalVnd - tierDiscountVnd + pickupFeeVnd + orderFeeVnd;
    const totals = {
      baseVnd,
      surchargeVnd,
      grossVnd,
      comboDiscountVnd,
      subtotalVnd,
      tierDiscountVnd,
      pickupFeeVnd,
      orderFeeVnd,
      totalVnd
    };
    const lineBreakdown = [
      ...groups.map((group, index) => {
        const quote = visitQuotes[index];
        const facilityCount = group.visits.filter(row => row.location === 'FACILITY').length;
        const petCount = group.items[0]?.petIds?.length ?? 1;
        const linePickupVnd = selectedPickup ? selectedPickup.expectedFeeVnd * facilityCount * petCount : 0;
        const lineOrderFeeVnd = quote.orderFeeVnd ?? 0;
        return {
          kind: 'VISIT',
          executionWorkflow: 'VISIT_BASED',
          serviceIds: group.items.map(item => item.serviceId),
          label: group.serviceName ?? 'Dịch vụ chăm sóc',
          location: group.location ?? group.visits[0]?.location ?? 'HOME',
          visitCount: quote.visitCount ?? group.visits.length,
          petCount,
          baseVnd: quote.baseVnd ?? quote.subtotalVnd,
          surchargeVnd: quote.surchargeVnd ?? 0,
          comboDiscountVnd: quote.discountVnd ?? 0,
          subtotalVnd: quote.subtotalVnd,
          tierDiscountVnd: quote.tierDiscountVnd,
          pickupFeeVnd: linePickupVnd,
          orderFeeVnd: lineOrderFeeVnd,
          totalVnd: quote.subtotalVnd - quote.tierDiscountVnd + linePickupVnd + lineOrderFeeVnd
        };
      }),
      ...(shopQuote ? [{
        kind: 'GROOMING',
        executionWorkflow: 'GROOMING',
        serviceIds: [...new Set(spaPets.flatMap(pet => pet.serviceIds))],
        label: 'Spa / Grooming tại cửa hàng',
        location: 'FACILITY',
        visitCount: 1,
        petCount: spaPets.length,
        baseVnd: shopQuote.subtotalVnd,
        surchargeVnd: 0,
        comboDiscountVnd: 0,
        subtotalVnd: shopQuote.subtotalVnd,
        tierDiscountVnd: shopQuote.tierDiscountVnd,
        pickupFeeVnd: selectedPickup ? selectedPickup.expectedFeeVnd : 0,
        orderFeeVnd: 0,
        totalVnd: shopQuote.totalVnd + (selectedPickup ? selectedPickup.expectedFeeVnd : 0)
      }] : [])
    ];
    const lineTotalsDigest = breakdownDigest(lineBreakdown);
    if (!Number.isSafeInteger(totalVnd) || totalVnd <= 0) fail('PRICE_OVERFLOW', 'Invalid checkout total');
    if (expected) {
      const expectedKeys = ['subtotalVnd', 'tierDiscountVnd', 'pickupFeeVnd', 'totalVnd',
        ...['baseVnd', 'surchargeVnd', 'grossVnd', 'comboDiscountVnd', 'orderFeeVnd'].filter(key => expected[key] !== undefined)];
      if (expectedKeys.some(key => totals[key] !== expected[key])
        || (expected.lineTotalsDigest && expected.lineTotalsDigest !== lineTotalsDigest)) {
        fail('QUOTE_CHANGED', 'Price or pickup fee changed; preview the basket again', 409);
      }
    }
    const internal = { session, counter: { staffId, receiptId: receipt.id, method: input.paymentMethod, paidAt: receipt.paidAt,
      phase: receipt.phase ?? 'PAID', ...(receipt.expiresAt ? { expiresAt: receipt.expiresAt } : {}),
      ...(input.careNote ? { careNote: input.careNote } : {}),
      ...(receipt.providerReceipt ? { providerReceipt: receipt.providerReceipt } : {}),
      ...(receipt.responsibilityConsent ? { responsibilityConsent: receipt.responsibilityConsent } : {}) } };
    const customerActor = { userId: customerId, state: 'ACTIVE', roles: ['CUSTOMER'] };
    const bookings = [];
    for (const [index, { visits }] of groups.entries()) {
      const booking = await checkout.confirm(customerActor, {
        quoteId: visitQuotes[index].quoteId, acceptServicePolicies: true,
        visits: visits.map(row => ({ ...row, ...(selectedPickup && row.location === 'FACILITY' ? { pickup: selectedPickup } : {}) }))
      }, `counter:${receipt.id}:${index}`, { session, counter: { ...internal.counter, recordReceipt: index === 0 } });
      bookings.push(booking);
    }
    const [primary] = bookings;
    if (bookings.length > 1) {
      await col('bookings').updateMany({ _id: { $in: bookings.map(booking => oid(booking.id)) } },
        { $set: { counterPaymentBookingId: oid(primary.id) } }, { session });
    }
    let appointment;
    if (shopQuote) {
      const startAt = new Date(instantForShop(input));
      if (+startAt < clock() + 2 * 3600000) fail('VALIDATION_FAILED', 'Counter appointment must start at least two hours later');
      appointment = await grooming.booking.book(customerId, {
        startAt: startAt.toISOString(),
        pets: input.careNote ? spaPets.map(pet => ({ ...pet, careNote: input.careNote })) : spaPets,
        expectedTotalVnd: shopQuote.totalVnd + (selectedPickup?.expectedFeeVnd ?? 0),
        ...(selectedPickup ? { pickup: selectedPickup } : {})
      }, 'counter:' + receipt.id, internal);
      // Bug 3: only send a "paid" notification after payment is confirmed.
      // For PENDING (VietQR) baskets, send a holding notification; for PAID baskets notify immediately.
      const spaPending = receipt.phase === 'PENDING';
      await Notification.create([{ _id: digest(['COUNTER_GROOMING', appointment.id]), eventId: receipt.id,
        recipientId: customerId, role: 'CUSTOMER', eventType: 'BOOKING_CREATED',
        title: spaPending ? 'Đã đặt lịch spa tại quầy' : 'Đã đặt lịch spa tại quầy',
        message: spaPending
          ? 'Lịch hẹn spa đã được đặt tại quầy, đang chờ thanh toán.'
          : 'Lịch hẹn spa đã được đặt tại quầy và thanh toán.',
        deepLink: '/account/bookings', createdAt: now() }], { session });
    }
    if (bookingTotal(bookings) + (appointment?.pricing.totalVnd ?? 0) !== totalVnd)
      fail('QUOTE_CHANGED', 'Revalidated checkout amount differs from preview', 409);
    const receiptMetadata = { counterTotalVnd: totalVnd, groomingAmountVnd: appointment?.pricing.totalVnd ?? 0,
      ...(bookings.length > 1 ? { bookingAllocations: allocations(bookings) } : {}),
      ...(appointment ? { groomingAppointmentId: oid(appointment.id) } : {}) };
    if (receipt.phase !== 'PENDING' && primary) {
      await col('payments').updateOne({ bookingId: oid(primary.id), counterReceiptId: receipt.id },
        { $set: receiptMetadata }, { session });
    } else if (receipt.phase !== 'PENDING') {
      // Spa-only baskets still have exactly one receipt, without inventing a
      // Visit booking or violating the unique verified booking receipt index.
      await col('payments').insertOne({ _id: new Types.ObjectId(), bookingId: null,
        provider: receipt.providerReceipt ? 'PAYOS' : input.paymentMethod,
        providerEventId: receipt.providerReceipt?.eventId ?? receipt.id,
        ...(receipt.providerReceipt ? { intentId: receipt.providerReceipt.intentId,
          providerTransactionReference: receipt.providerReceipt.reference } : {}),
        state: 'COUNTER_VERIFIED', receiptMoney: { amountVnd: totalVnd, currency: 'VND' }, counterReceiptId: receipt.id,
        ...receiptMetadata, receivedBy: oid(staffId), receivedAt: receipt.paidAt, verifiedAt: receipt.paidAt,
        version: 0, storageContractVersion: 1 }, { session });
    }
    if (receipt.phase !== 'PENDING') await claimCreatedPets(input, staffId, receipt.id, session);
    return { ...totals, lineBreakdown, lineTotalsDigest, bookings, appointment };
  }
  function instantForShop(input) {
    return Date.parse(input.date + 'T' + input.slot + ':00+07:00');
  }
  async function readPreview(actor, previewId, session) {
    const record = await DecisionSnapshot.findOne({ _id: previewId, kind: 'COUNTER_BOOKING', expiresAt: { $gt: now() } })
      .select('+snapshot').session(session ?? null).lean();
    if (!record || record.snapshot.staffId !== staffOnly(actor)) fail('RESOURCE_NOT_FOUND', 'Counter preview expired or unavailable', 404);
    return record.snapshot;
  }
  const payosCheckoutUrl = raw => {
    if (!raw) return null;
    try {
      const url = new URL(raw);
      return url.origin === 'https://pay.payos.vn' && url.pathname.startsWith('/web/') ? url.href : null;
    } catch { return null; }
  };
  const matchesRemoteIntent = (intent, remote) => Boolean(
    remote && remote.orderCode === Number(intent.providerReference) && Number.isSafeInteger(remote.orderCode)
    && remote.amount === intent.amountVnd && Number.isSafeInteger(remote.amountPaid)
    && remote.amountPaid >= 0 && remote.amountPaid <= intent.amountVnd
  );
  const linkMarkersMatch = (left, right) =>
    (left.linkState ?? undefined) === (right.linkState ?? undefined) &&
    (left.linkRequestedAt?.getTime() ?? null) === (right.linkRequestedAt?.getTime() ?? null) &&
    (left.checkoutUrl ?? undefined) === (right.checkoutUrl ?? undefined) &&
    (left.paymentLinkId ?? undefined) === (right.paymentLinkId ?? undefined);
  const claimFilterFor = (intent, extra = {}) => ({
    _id: intent._id, state: 'PENDING',
    ...(intent.linkState ? { linkState: intent.linkState } : { linkState: { $exists: false } }),
    linkRequestedAt: intent.linkRequestedAt, expiresAt: { $gt: now() }, ...extra
  });
  async function releasePending(intent, state, outerSession = null, at = now()) {
    const work = async session => {
      const current = await col('paymentintents').findOne({
        _id: intent._id, kind: 'COUNTER_BOOKING', state: 'PENDING', version: intent.version
      }, { session });
      if (!current) return (await Command.findById(intent.counterReceiptId).session(session).lean())?.result;
      if (!linkMarkersMatch(current, intent)) return null;
      const receipt = await Command.findById(intent.counterReceiptId).session(session).lean();
      if (receipt?.result.status !== 'PENDING') return receipt?.result;
      const cancelledAt = at;
      const expired = state === 'EXPIRED';
      const cashFallback = state === 'RECONCILIATION_REQUIRED';
      const bookingIds = savedBookingIds(current);
      if (bookingIds.length) {
        const booking = await col('bookings').updateMany({
          _id: { $in: bookingIds }, counterCheckoutId: current.counterReceiptId,
          state: 'AWAITING_PAYMENT', paymentState: 'UNPAID'
        }, { $set: { state: expired ? 'PAYMENT_EXPIRED' : 'CANCELLED',
          paymentState: 'UNPAID', ...(expired ? {} : { cancelledAt }) },
          $inc: { version: 1, financeGuardVersion: 1 } }, { session });
        if (booking.matchedCount !== bookingIds.length) fail('COUNTER_PAIR_CHANGED', 'Pending booking changed', 409);
        await col('visits').updateMany({
          bookingId: { $in: bookingIds }, state: 'SCHEDULED'
        }, { $set: { state: 'CANCELLED', cancelledAt }, $inc: { version: 1 } }, { session });
      }
      if (current.groomingAppointmentId) {
        const changed = await col('groomingappointments').updateOne({
          _id: current.groomingAppointmentId, counterCheckoutId: current.counterReceiptId,
          status: 'BOOKED', counterPaymentState: 'AWAITING_PAYMENT'
        }, { $set: { status: 'CANCELLED', counterPaymentState: 'CANCELLED',
          'pets.$[].status': 'CANCELLED_NO_CHARGE', closedAt: cancelledAt,
          ...(expired ? { cancellation: { at: cancelledAt, byRole: 'SYSTEM', reason: 'Payment expired' } } : {}) },
          $inc: { version: 1 } }, { session });
        if (changed.matchedCount !== 1) fail('COUNTER_PAIR_CHANGED', 'Pending grooming appointment changed', 409);
      }
      const changed = await col('paymentintents').updateOne({
        _id: current._id, state: 'PENDING', version: current.version
      }, { $set: { state, cancelledAt, ...(cashFallback ? { reconcileReason: COUNTER_PAYOS_CASH_SWITCH } : {}) },
        $inc: { version: 1 } }, { session });
      if (changed.matchedCount !== 1) fail('INTENT_CHANGED_DURING_CANCEL', 'Payment intent changed', 409);
      await Command.updateOne({ _id: current.counterReceiptId, 'result.status': 'PENDING' },
        { $set: cashFallback ? { 'result.status': 'CANCELLED', 'result.reconciliationRequired': true } : { 'result.status': state } }, { session });
      return (await Command.findById(current.counterReceiptId).session(session).lean())?.result;
    };
    return outerSession ? work(outerSession) : uow.run(work);
  }
  async function verifyUnpaidAndRelease(intent, state, switchToCash = false) {
    const unavailable = error => switchToCash && payosUnavailable(error)
      ? releasePending(intent, 'RECONCILIATION_REQUIRED') : null;
    const hasSubmission = Boolean(intent.linkState || intent.linkRequestedAt || intent.checkoutUrl || intent.paymentLinkId);
    if (!hasSubmission) return releasePending(intent, state);
    if (hasSimulatedPaymentData(intent) || await isFixtureAccount(connection, intent.customerId)) {
      return releasePending(intent, state);
    }
    if (!provider?.getPaymentLink) return null;
    const effectiveState = intent.linkState ?? 'CREATING';
    if (effectiveState === 'CREATING' && !intent.checkoutUrl && !intent.paymentLinkId &&
      !canRecoverUnpublishedAttempt({ ...intent, linkState: effectiveState }, now())) return null;
    let remote;
    try { remote = await provider.getPaymentLink(Number(intent.providerReference)); }
    catch (error) {
      const confirmedAbsent = error?.code === 'PAYOS_LINK_NOT_FOUND' && !intent.checkoutUrl && !intent.paymentLinkId && (
        ['FAILED', 'RECONCILIATION_REQUIRED'].includes(intent.linkState) ||
        canRecoverUnpublishedAttempt({ ...intent, linkState: effectiveState }, now())
      );
      return confirmedAbsent ? releasePending(intent, state) : unavailable(error);
    }
    if (!matchesRemoteIntent(intent, remote) || remote.amountPaid !== 0) return null;
    if (!TERMINAL_UNPAID.includes(remote.providerStatus)) {
      if (!provider.cancelPaymentLink || remote.providerStatus !== 'PENDING') return null;
      try { remote = await provider.cancelPaymentLink(Number(intent.providerReference),
        state === 'CANCELLED' ? 'Counter staff cancelled booking' : 'Counter booking expired'); }
      catch (error) { return unavailable(error); }
      if (!matchesRemoteIntent(intent, remote) || remote.amountPaid !== 0 || remote.providerStatus !== 'CANCELLED') return null;
    }
    return releasePending(intent, state);
  }
  const counterLookupEventId = (orderCode, reference) => digest(['PAYOS_API_02', String(orderCode), String(reference)]);
  // R3 26.3 & GBR-51: settle an overdue counter VietQR basket atomically (all
  // bookings and any grooming appointment together) from verified PAID evidence
  // (API-02 or late API-03 webhook while still PENDING). Phase 1 validates
  // every record before any write; Phase 2 throws CounterSettlementAbortedError
  // on any guard mismatch so the transaction rolls back completely.
  async function settlePaidCounterBasket(observedIntent, remote, paidAt, { webhookEventId = null, webhookFingerprint = null } = {}) {
    if (!paidLookupMatches(observedIntent, remote) || !Number.isFinite(+paidAt)) return 'DEFERRED';
    await assertFinanceSourceStorage(connection);
    const reference = remote.paidTransaction.reference;
    const eventId = counterLookupEventId(observedIntent.providerReference, reference);
    const key = 'payos:' + eventId;
    const webhookKey = webhookEventId ? 'payos:' + webhookEventId : null;
    const commandKeys = webhookKey && webhookKey !== key ? [key, webhookKey] : [key];
    const work = async session => {
      const intents = col('paymentintents');
      const alreadySettledSameTransfer = async () => {
        const settledIntent = await intents.findOne({
          _id: observedIntent._id, kind: 'COUNTER_BOOKING', state: 'PAID',
          providerReference: observedIntent.providerReference, amountVnd: remote.amount, currency: 'VND'
        }, { session });
        if (!settledIntent || (settledIntent.paymentLinkId && settledIntent.paymentLinkId !== remote.paymentLinkId)) return false;
        const paidReceipt = await col('payments').findOne({
          provider: 'PAYOS', providerTransactionReference: reference,
          intentId: settledIntent._id, counterReceiptId: settledIntent.counterReceiptId,
          state: { $in: ['VERIFIED', 'COUNTER_VERIFIED'] }
        }, { session, projection: { _id: 1 } });
        return Boolean(paidReceipt && await Command.exists({ _id: key }).session(session));
      };
      // Phase 1: read and validate every record before mutating anything.
      if (await Command.exists({ _id: { $in: commandKeys } }).session(session)) {
        return (await alreadySettledSameTransfer()) ? 'DUPLICATE' : 'DEFERRED';
      }
      const intent = await intents.findOne({
        _id: observedIntent._id, kind: 'COUNTER_BOOKING', state: 'PENDING',
        version: observedIntent.version, providerReference: observedIntent.providerReference,
        amountVnd: remote.amount, currency: 'VND', expiresAt: { $lte: paidAt }
      }, { session });
      if (!intent) return (await alreadySettledSameTransfer()) ? 'DUPLICATE' : 'DEFERRED';
      if (!linkMarkersMatch(intent, observedIntent) || !paidLookupMatches(intent, remote)) return 'DEFERRED';
      const receipts = await col('payments').find({ $or: [
        { provider: 'PAYOS', providerTransactionReference: reference },
        { counterReceiptId: intent.counterReceiptId, state: { $in: ['VERIFIED', 'COUNTER_VERIFIED', 'RECONCILIATION_REQUIRED'] } }
      ] }, { session }).limit(2).toArray();
      const prior = receipts[0];
      // Promote a single matching reconciliation receipt instead of creating a second payment row.
      if (receipts.length && (receipts.length !== 1 || prior.state !== 'RECONCILIATION_REQUIRED'
        || prior.reconcileReason !== 'INTENT_EXPIRED' || prior.lateRefundId
        || String(prior.intentId) !== String(intent._id) || prior.counterReceiptId !== intent.counterReceiptId
        || prior.provider !== 'PAYOS' || prior.providerTransactionReference !== reference
        || prior.receiptMoney?.amountVnd !== intent.amountVnd || prior.receiptMoney?.currency !== 'VND')) return 'DEFERRED';
      if (await col('refunds').findOne({
        sourceType: 'PAYOS_LATE_PAYMENT',
        $or: [{ counterReceiptId: intent.counterReceiptId }, { providerTransactionReference: reference }]
      }, { session })) return 'DEFERRED';
      const staffId = intent.counterStaffId;
      const command = await Command.findById(intent.counterReceiptId).session(session).lean();
      if (!command || command.result.status !== 'PENDING' || command.result.totalVnd !== intent.amountVnd) return 'DEFERRED';
      const plannedBookings = [];
      for (const bookingId of savedBookingIds(intent)) {
        const planned = await col('bookings').findOne({
          _id: bookingId, counterCheckoutId: intent.counterReceiptId,
          state: 'AWAITING_PAYMENT', paymentState: 'UNPAID'
        }, { session });
        if (!planned || !Number.isSafeInteger(planned.paymentSnapshot?.amountVnd)) return 'DEFERRED';
        const visitIds = planned.visitIds ?? [];
        const scheduledVisits = visitIds.length
          ? await col('visits').countDocuments({ _id: { $in: visitIds }, bookingId: planned._id, state: 'SCHEDULED' }, { session })
          : 0;
        if (!visitIds.length || scheduledVisits !== visitIds.length) return 'DEFERRED';
        plannedBookings.push(planned);
      }
      const bookingAmountVnd = plannedBookings.reduce((sum, row) => sum + row.paymentSnapshot.amountVnd, 0);
      let plannedAppointment = null;
      let prepaidVnd = 0;
      if (intent.groomingAppointmentId) {
        prepaidVnd = intent.counterPreview.totals.totalVnd - bookingAmountVnd;
        if (!Number.isSafeInteger(prepaidVnd) || prepaidVnd < 0) return 'DEFERRED';
        plannedAppointment = await col('groomingappointments').findOne({
          _id: intent.groomingAppointmentId, counterCheckoutId: intent.counterReceiptId,
          status: 'BOOKED', counterPaymentState: 'AWAITING_PAYMENT'
        }, { session });
        if (!plannedAppointment || plannedAppointment.pricing?.totalVnd !== prepaidVnd) return 'DEFERRED';
      }
      if (!plannedBookings.length && !plannedAppointment) return 'DEFERRED';
      if (bookingAmountVnd + (plannedAppointment?.pricing?.totalVnd ?? 0) !== intent.amountVnd) return 'DEFERRED';

      // Phase 2: write with CAS guards; any mismatch throws to roll back the whole transaction.
      const bookings = [];
      for (const planned of plannedBookings) {
        const booking = await col('bookings').findOneAndUpdate({
          _id: planned._id, version: planned.version, counterCheckoutId: intent.counterReceiptId,
          state: 'AWAITING_PAYMENT', paymentState: 'UNPAID'
        }, { $set: { state: 'DISPATCH_PENDING', paymentState: 'PAID', paidAt },
          $inc: { version: 1, financeGuardVersion: 1 } }, { session, returnDocument: 'after' });
        if (!booking) throw new CounterSettlementAbortedError('Counter booking changed during settlement');
        bookings.push(booking);
      }
      const [booking] = bookings;
      let appointment = null;
      if (plannedAppointment) {
        appointment = await col('groomingappointments').findOneAndUpdate({
          _id: plannedAppointment._id, version: plannedAppointment.version, counterCheckoutId: intent.counterReceiptId,
          status: 'BOOKED', counterPaymentState: 'AWAITING_PAYMENT'
        }, { $set: { counterPaymentState: 'PAID',
          payment: { method: 'VIETQR', amountVnd: prepaidVnd, paidAt, receivedBy: oid(staffId),
            payosOrderCode: intent.providerReference },
          prepaid: { receiptId: intent.counterReceiptId, amountVnd: prepaidVnd, method: 'COUNTER_VIETQR',
            paidAt, receivedBy: oid(staffId) } }, $inc: { version: 1 } },
        { session, returnDocument: 'after' });
        if (!appointment || appointment.pricing?.totalVnd !== prepaidVnd)
          throw new CounterSettlementAbortedError('Counter grooming appointment changed during settlement');
      }
      const result = { status: 'PAID', paid: true, receiptId: intent.counterReceiptId, totalVnd: intent.amountVnd,
        ...bookingRefs(bookings.map(row => String(row._id))), appointmentId: appointment ? String(appointment._id) : null,
        receivedBy: staffId, paidAt, method: 'COUNTER_VIETQR',
        bookingAmountVnd,
        groomingAmountVnd: appointment?.pricing?.totalVnd ?? 0,
        bookingCodes: bookings.map(row => row.bookingCode ?? row.code ?? null).filter(Boolean),
        appointmentCode: appointment?.code ?? null,
        ...(intent.counterPreview?.totals ? {
          breakdown: { ...intent.counterPreview.totals, lineBreakdown: intent.counterPreview.lineBreakdown ?? [] }
        } : {}),
        allocations: [
          ...bookings.map(row => ({
            kind: 'BOOKING',
            id: String(row._id),
            code: row.bookingCode ?? row.code ?? null,
            amountVnd: row.paymentSnapshot.amountVnd
          })),
          ...(appointment ? [{
            kind: 'GROOMING',
            id: String(appointment._id),
            code: appointment.code ?? null,
            amountVnd: appointment.pricing?.totalVnd ?? 0
          }] : [])
        ] };
      const receiptFields = {
        bookingId: booking?._id ?? null,
        state: booking ? 'VERIFIED' : 'COUNTER_VERIFIED',
        receiptMoney: { amountVnd: booking?.paymentSnapshot?.amountVnd ?? intent.amountVnd, currency: 'VND' },
        counterReceiptId: intent.counterReceiptId,
        counterTotalVnd: intent.amountVnd,
        ...(bookings.length > 1 ? { bookingAllocations: bookings.map(row => ({
          bookingId: row._id, amountVnd: row.paymentSnapshot.amountVnd
        })) } : {}),
        ...(appointment ? { groomingAppointmentId: appointment._id } : {}),
        receivedBy: oid(staffId),
        verifiedAt: paidAt
      };
      if (prior) {
        const promoted = await col('payments').updateOne(
          { _id: prior._id, state: 'RECONCILIATION_REQUIRED', version: prior.version },
          { $set: receiptFields, $unset: { reconcileReason: '' }, $inc: { version: 1 } },
          { session }
        );
        if (!promoted.matchedCount) throw new CounterSettlementAbortedError('Counter reconciliation receipt changed during settlement');
      } else {
        await col('payments').insertOne({
          _id: new Types.ObjectId(), intentId: intent._id,
          provider: 'PAYOS', providerEventId: webhookEventId ?? eventId, providerTransactionReference: reference,
          ...receiptFields, receivedAt: paidAt, version: 0, storageContractVersion: 1
        }, { session });
      }
      const changed = await intents.updateOne({ _id: intent._id, version: intent.version, state: 'PENDING' },
        { $set: { state: 'PAID', paidAt, paymentLinkId: remote.paymentLinkId }, $inc: { version: 1 } }, { session });
      if (!changed.matchedCount) throw new CounterSettlementAbortedError('Counter payment intent transition lost its guard');
      await claimCreatedPets(intent.counterPreview.input, staffId, intent.counterReceiptId, session);
      const commandUpdated = await Command.updateOne({ _id: intent.counterReceiptId, 'result.status': 'PENDING' }, { $set: { result } }, { session });
      if (!commandUpdated.matchedCount) throw new CounterSettlementAbortedError('Counter payment command changed during settlement');
      for (const member of bookings) {
        const noteEventId = member === booking ? key : `${key}:${member._id}`;
        await notifications.payment({ eventId: noteEventId, booking: member, reconciliation: false }, session);
      }
      if (appointment) {
        await col('notifications').updateOne(
          { _id: digest(['COUNTER_GROOMING', String(appointment._id)]) },
          { $set: { message: 'Lịch hẹn spa đã được đặt tại quầy và thanh toán.' } },
          { session }
        );
      }
      await Event.create([{ _id: key, type: 'PaymentVerified', bookingId: result.bookingId, resourceId: String(intent._id), actorId: null, at: paidAt }], { session });
      const commandsToCreate = [{ _id: key, fingerprint: eventId, result: { status: 'APPLIED' }, createdAt: paidAt }];
      if (webhookKey && webhookKey !== key) {
        commandsToCreate.push({ _id: webhookKey, fingerprint: webhookFingerprint ?? webhookEventId, result: { status: 'APPLIED' }, createdAt: paidAt });
      }
      await Command.create(commandsToCreate, { session, ordered: true });
      return 'APPLIED';
    };
    for (let attempt = 0; ; attempt++) {
      try { return await uow.run(work); }
      catch (error) {
        if (error instanceof CounterSettlementAbortedError) return 'DEFERRED';
        if (error.code !== 11000 || attempt >= 3) throw error;
      }
    }
  }
  async function reconcileOverduePending(intent, at) {
    const hasSubmission = Boolean(intent.linkState || intent.linkRequestedAt || intent.checkoutUrl || intent.paymentLinkId);
    if (!hasSubmission || hasSimulatedPaymentData(intent) || await isFixtureAccount(connection, intent.customerId)) {
      return (await releasePending(intent, 'EXPIRED'))?.status === 'EXPIRED' ? 'EXPIRED' : 'DEFERRED';
    }
    if (!provider?.getPaymentLink) return 'DEFERRED';
    const effectiveState = intent.linkState ?? 'CREATING';
    if (effectiveState === 'CREATING' && !intent.checkoutUrl && !intent.paymentLinkId &&
      !canRecoverUnpublishedAttempt({ ...intent, linkState: effectiveState }, at)) return 'DEFERRED';
    let remote;
    try { remote = await provider.getPaymentLink(Number(intent.providerReference)); }
    catch (error) {
      const confirmedAbsent = error?.code === 'PAYOS_LINK_NOT_FOUND' && !intent.checkoutUrl && !intent.paymentLinkId && (
        ['FAILED', 'RECONCILIATION_REQUIRED'].includes(intent.linkState) ||
        canRecoverUnpublishedAttempt({ ...intent, linkState: effectiveState }, at)
      );
      return confirmedAbsent && (await releasePending(intent, 'EXPIRED'))?.status === 'EXPIRED' ? 'EXPIRED' : 'DEFERRED';
    }
    if (paidLookupMatches(intent, remote)) {
      const outcome = await settlePaidCounterBasket(intent, remote, at);
      if (outcome === 'APPLIED') return 'SETTLED';
      if (outcome === 'DUPLICATE') return 'ALREADY_SETTLED';
      return 'DEFERRED';
    }
    if (!matchesRemoteIntent(intent, remote) || remote.amountPaid !== 0) return 'DEFERRED';
    if (!TERMINAL_UNPAID.includes(remote.providerStatus)) {
      if (!provider.cancelPaymentLink || remote.providerStatus !== 'PENDING') return 'DEFERRED';
      try { remote = await provider.cancelPaymentLink(Number(intent.providerReference), 'Counter booking expired'); }
      catch { return 'DEFERRED'; }
      if (!matchesRemoteIntent(intent, remote) || remote.amountPaid !== 0 || remote.providerStatus !== 'CANCELLED') return 'DEFERRED';
    }
    return (await releasePending(intent, 'EXPIRED'))?.status === 'EXPIRED' ? 'EXPIRED' : 'DEFERRED';
  }
  async function qrView(result, checkRemote = false) {
    if (result.status !== 'PENDING') return result;
    const intents = col('paymentintents');
    const intent = await intents.findOne({ _id: oid(result.intentId), kind: 'COUNTER_BOOKING' });
    if (!intent) fail('PAYMENT_INTENT_MISSING', 'Counter payment unavailable', 409);
    const current = await Command.findById(result.receiptId).lean();
    if (current?.result.status !== 'PENDING') return current.result;
    const view = { ...result, expiresAt: intent.expiresAt };
    const paymentLink = intent.checkoutUrl ? { checkoutUrl: intent.checkoutUrl, ...(intent.qrCode ? { qrCode: intent.qrCode } : {}) } : {};
    if (intent.state !== 'PENDING') return current.result;
    if (+intent.expiresAt <= clock()) {
      const expired = await verifyUnpaidAndRelease(intent, 'EXPIRED');
      if (expired) return expired;
      return { ...view, checkoutUrl: null }; // paid or uncertain: await verified webhook, never issue another charge
    }
    if (hasSimulatedPaymentData(intent) || await hasAnyFixtureAccount(connection, [intent.customerId, result.receivedBy])) {
      if (intent.checkoutUrl) return { ...view, ...paymentLink };
      fail(FIXTURE_PAYMENT_SIMULATED_CODE, 'Giao dịch mô phỏng không tạo liên kết thanh toán PayOS thật.', 409);
    }
    if (checkRemote && intent.checkoutUrl && provider?.getPaymentLink) {
      let remote;
      try { remote = await provider.getPaymentLink(Number(intent.providerReference)); }
      catch { return { ...view, ...paymentLink }; }
      if (!matchesRemoteIntent(intent, remote)) return { ...view, ...paymentLink };
      const latest = await Command.findById(result.receiptId).lean();
      if (latest && latest.result.status !== 'PENDING') return latest.result;
      if (remote.amountPaid === 0 && TERMINAL_UNPAID.includes(remote.providerStatus))
        return (await releasePending(intent, remote.providerStatus)) ?? { ...view, ...paymentLink };
      if (remote.amountPaid > 0 || ['PAID', 'PROCESSING'].includes(remote.providerStatus))
        return { ...view, status: 'PROCESSING', checkoutUrl: null };
    }
    if (intent.checkoutUrl) return { ...view, ...paymentLink };
    if (!provider || !webOrigin) return view;

    const unpublished = { checkoutUrl: { $exists: false }, paymentLinkId: { $exists: false } };
    let claimed = null;
    if (intent.linkState === 'FAILED' && !intent.checkoutUrl && !intent.paymentLinkId) {
      claimed = await intents.findOneAndUpdate(
        { _id: intent._id, state: 'PENDING', linkState: 'FAILED', linkRequestedAt: intent.linkRequestedAt, expiresAt: { $gt: now() }, ...unpublished },
        { $set: { linkState: 'CREATING', linkRequestedAt: now() } },
        { returnDocument: 'after' }
      );
      if (!claimed) return view;
    } else if (intent.linkState || intent.linkRequestedAt) {
      // Check existing payOS order state before attempting another createPaymentLink call.
      const effectiveState = intent.linkState ?? 'CREATING';
      if (effectiveState === 'CREATING' && !canRecoverUnpublishedAttempt({ ...intent, linkState: effectiveState }, now()))
        return view;
      if (!provider.getPaymentLink) return view;
      let remote;
      try { remote = await provider.getPaymentLink(Number(intent.providerReference)); }
      catch (error) {
        const canRetry = error?.code === 'PAYOS_LINK_NOT_FOUND' && !intent.checkoutUrl && !intent.paymentLinkId &&
          (intent.linkState === 'RECONCILIATION_REQUIRED' || canRecoverUnpublishedAttempt({ ...intent, linkState: effectiveState }, now()));
        if (!canRetry) return view;
        claimed = await intents.findOneAndUpdate(
          claimFilterFor(intent, unpublished),
          { $set: { linkState: 'CREATING', linkRequestedAt: now() } },
          { returnDocument: 'after' }
        );
        if (!claimed) return view;
      }
      if (!claimed && remote) {
        if (!matchesRemoteIntent(intent, remote)) return view;
        if (remote.amountPaid === 0 && TERMINAL_UNPAID.includes(remote.providerStatus))
          return (await releasePending(intent, remote.providerStatus)) ?? view;
        if (['PAID', 'PROCESSING'].includes(remote.providerStatus) || remote.amountPaid > 0)
          return { ...view, status: 'PROCESSING', checkoutUrl: null };
        if (remote.providerStatus === 'PENDING') {
          const href = payosCheckoutUrl(remote.checkoutUrl ?? intent.checkoutUrl);
          if (!href) return view;
          const restored = await intents.updateOne(claimFilterFor(intent),
            { $set: { linkState: 'READY', checkoutUrl: href, ...(remote.paymentLinkId ? { paymentLinkId: remote.paymentLinkId } : {}) } });
          return restored.matchedCount ? { ...view, checkoutUrl: href } : view;
        }
        return view;
      }
    }

    if (!claimed) {
      claimed = await intents.findOneAndUpdate(
        { _id: intent._id, state: 'PENDING', linkState: { $exists: false }, linkRequestedAt: { $exists: false }, expiresAt: { $gt: now() } },
        { $set: { linkState: 'CREATING', linkRequestedAt: now() } },
        { returnDocument: 'after' }
      );
      if (!claimed) return view;
    }

    return runPaymentLinkAttempt(claimed, async () => {
      let providerResponded = false;
      try {
        const link = await provider.createPaymentLink({ orderCode: Number(claimed.providerReference), amount: claimed.amountVnd,
          description: 'PAWWORLD', returnUrl: new URL('/sale-staff/counter-booking', webOrigin).href,
          cancelUrl: new URL('/sale-staff/counter-booking', webOrigin).href, expiredAt: Math.floor(+claimed.expiresAt / 1000) });
        providerResponded = true;
        const href = payosCheckoutUrl(link.checkoutUrl);
        if (!href || link.amount !== claimed.amountVnd || link.orderCode !== Number(claimed.providerReference) ||
          (link.currency !== undefined && link.currency !== 'VND')) return view;
        const qr = typeof link.qrCode === 'string' && link.qrCode.trim() && Buffer.byteLength(link.qrCode) <= 1024
          ? { qrCode: link.qrCode } : {};
        const saved = await intents.updateOne(
          { _id: claimed._id, state: 'PENDING', linkState: 'CREATING', linkRequestedAt: claimed.linkRequestedAt, expiresAt: { $gt: now() } },
          { $set: { linkState: 'READY', checkoutUrl: href, paymentLinkId: link.paymentLinkId, ...qr } }
        );
        return saved.matchedCount ? { ...view, checkoutUrl: href, ...qr } : view;
      } catch (error) {
        // PAYOS_REQUEST_REJECTED means payOS responded but rejected the business request (HTTP 200 with
        // non-00 code). The POST reached payOS and may have created the link (e.g., duplicate orderCode
        // when the previous response was lost). It must go through lookup before retrying, so it belongs
        // in RECONCILIATION_REQUIRED, not FAILED.
        // Only PAYOS_INVALID_REQUEST (request never submitted — client-side validation) and
        // PAYOS_CONFIGURATION_INVALID (bad credentials, request never attempted) are truly deterministic
        // "link not created" failures that may skip the lookup.
        const deterministicRefusal = !providerResponded && (
          ['PAYOS_INVALID_REQUEST', 'PAYOS_CONFIGURATION_INVALID'].includes(error?.code)
        );
        await intents.updateOne(
          { _id: claimed._id, state: 'PENDING', linkState: 'CREATING', linkRequestedAt: claimed.linkRequestedAt },
          { $set: { linkState: deterministicRefusal ? 'FAILED' : 'RECONCILIATION_REQUIRED' } }
        );
        return view; // same intent is recoverable by signed provider lookup; no duplicate link creation
      }
    });
  }
  return {
    async cancel(actor, receiptId, body = {}) {
      const staffId = staffOnly(actor);
      exact(body, ['switchToCash']);
      if (body.switchToCash !== undefined && typeof body.switchToCash !== 'boolean')
        fail('VALIDATION_FAILED', 'Invalid cash switch choice');
      if (typeof receiptId !== 'string' || !/^[a-f0-9]{64}$/.test(receiptId))
        fail('VALIDATION_FAILED', 'Invalid receipt');
      const command = await Command.findById(receiptId).lean();
      if (!command || command.result.receivedBy !== staffId)
        fail('RESOURCE_NOT_FOUND', 'Counter receipt unavailable', 404);
      if (command.result.status !== 'PENDING') return command.result;
      const intent = await col('paymentintents').findOne({
        _id: oid(command.result.intentId), kind: 'COUNTER_BOOKING'
      });
      if (!intent) fail('PAYMENT_INTENT_MISSING', 'Counter payment unavailable', 409);
      const cancelled = await verifyUnpaidAndRelease(intent, 'CANCELLED', body.switchToCash === true);
      if (!cancelled) fail('PAYMENT_RECONCILIATION_REQUIRED',
        'Không thể huỷ khi payOS chưa xác nhận chưa thu tiền. Vui lòng kiểm tra thanh toán.', 409);
      return cancelled;
    },
    async expireBatch() {
      const at = now();
      const deadline = { kind: 'COUNTER_BOOKING', expiresAt: { $lte: at } };
      const eligible = { ...deadline, state: 'PENDING' };
      // These refunds can be recorded locally even when the payOS lookup queue is full.
      const cashOverdue = await col('paymentintents').find({ ...deadline, state: 'RECONCILIATION_REQUIRED',
        reconcileReason: COUNTER_PAYOS_CASH_SWITCH, cashReplacementReceiptId: { $exists: false }, cashFallbackExpiredAt: { $exists: false }
      }).sort({ expiresAt: 1, _id: 1 }).limit(50).toArray();
      const page = afterId => col('paymentintents').find(
        afterId ? { ...eligible, _id: { $gt: afterId } } : eligible
      ).sort({ _id: 1 }).limit(50).toArray();
      let overdue = await page(scanAfterId);
      // Wrap around to the beginning if we ran off the end of the cursor
      if (!overdue.length && scanAfterId) { scanAfterId = null; overdue = await page(null); }
      if (overdue.length) scanAfterId = overdue[overdue.length - 1]._id;
      let expired = 0, deferred = 0, settled = 0;
      for (const intent of [...cashOverdue, ...overdue]) {
        try {
          if (intent.state === 'PENDING') {
            const outcome = await reconcileOverduePending(intent, at);
            if (outcome === 'EXPIRED') expired++;
            else if (outcome === 'SETTLED') settled++;
            else if (outcome !== 'ALREADY_SETTLED') deferred++;
          } else {
            const closed = await cashReconciliation.expireFallback(intent._id, at);
            if (closed) expired++;
            else deferred++;
          }
        } catch { deferred++; }
      }
      return { expired, deferred, settled };
    },
    async status(actor, receiptId) {
      const staffId = staffOnly(actor);
      if (typeof receiptId !== 'string' || !/^[a-f0-9]{64}$/.test(receiptId)) fail('VALIDATION_FAILED', 'Invalid receipt');
      const record = await Command.findById(receiptId).lean();
      if (!record || record.result.receivedBy !== staffId) fail('RESOURCE_NOT_FOUND', 'Counter receipt unavailable', 404);
      if (record.result.reconciliationRequired) return cashReconciliation.status(record.result, now());
      return qrView(record.result, true);
    },
    async recordPayment({ eventId, receipt, decision }) {
      const key = 'payos:' + eventId, intentId = oid(decision.intentId), intents = col('paymentintents');
      const fingerprint = digest(receipt), paidAt = new Date(receipt.receivedAt);
      let failureReason = decision.type === 'RECONCILE' ? decision.reason : null;
      if (!failureReason) {
        try {
          return await uow.run(async session => {
            if (await Command.exists({ _id: key }).session(session)) return { status: 'DUPLICATE' };
            const intent = await intents.findOne({ _id: intentId, kind: 'COUNTER_BOOKING', state: 'PENDING',
              version: decision.expectedIntentVersion, providerReference: receipt.providerOrderCode,
              amountVnd: receipt.amountVnd, currency: 'VND', expiresAt: { $gt: paidAt } }, { session });
            if (!intent || receipt.providerCode !== '00' || receipt.currency !== 'VND' || !receipt.providerTransactionReference)
              fail('INTENT_CHANGED_DURING_WEBHOOK', 'Counter intent changed', 409);
            if (await col('payments').findOne({ provider: 'PAYOS', providerTransactionReference: receipt.providerTransactionReference }, { session }))
              fail('REFERENCE_ALREADY_RECORDED', 'Bank reference already recorded', 409);
            const staffId = intent.counterStaffId;
            const command = await Command.findById(intent.counterReceiptId).session(session).lean();
            if (!command || command.result.status !== 'PENDING' || command.result.totalVnd !== intent.amountVnd)
              fail('INTENT_CHANGED_DURING_WEBHOOK', 'Counter payment command changed', 409);
            const bookings = [];
            let appointment = null;
            for (const bookingId of savedBookingIds(intent)) {
              const booking = await col('bookings').findOneAndUpdate({
                _id: bookingId, counterCheckoutId: intent.counterReceiptId,
                state: 'AWAITING_PAYMENT', paymentState: 'UNPAID', paymentDeadlineAt: { $gt: paidAt }
              }, { $set: { state: 'DISPATCH_PENDING', paymentState: 'PAID', paidAt },
                $inc: { version: 1, financeGuardVersion: 1 } }, { session, returnDocument: 'after' });
              if (!booking) fail('COUNTER_PAIR_CHANGED', 'Booking payment state changed', 409);
              bookings.push(booking);
            }
            const [booking] = bookings;
            const bookingAmountVnd = bookings.reduce((sum, row) => sum + row.paymentSnapshot.amountVnd, 0);
            if (intent.groomingAppointmentId) {
              const prepaidVnd = intent.counterPreview.totals.totalVnd - bookingAmountVnd;
              if (!Number.isSafeInteger(prepaidVnd) || prepaidVnd < 0)
                fail('COUNTER_PAIR_CHANGED', 'Grooming payment amount mismatch', 409);
              appointment = await col('groomingappointments').findOneAndUpdate({
                _id: intent.groomingAppointmentId, counterCheckoutId: intent.counterReceiptId,
                status: 'BOOKED', counterPaymentState: 'AWAITING_PAYMENT'
              }, { $set: { counterPaymentState: 'PAID',
                payment: { method: 'VIETQR', amountVnd: prepaidVnd, paidAt, receivedBy: oid(staffId),
                  payosOrderCode: intent.providerReference },
                prepaid: { receiptId: intent.counterReceiptId, amountVnd: prepaidVnd, method: 'COUNTER_VIETQR',
                  paidAt, receivedBy: oid(staffId) } }, $inc: { version: 1 } },
              { session, returnDocument: 'after' });
              if (!appointment || appointment.pricing?.totalVnd !== prepaidVnd)
                fail('COUNTER_PAIR_CHANGED', 'Grooming payment state changed', 409);
            }
            if (!booking && !appointment) fail('COUNTER_PAIR_CHANGED', 'Counter order pair missing', 409);
            const result = { status: 'PAID', paid: true, receiptId: intent.counterReceiptId, totalVnd: intent.amountVnd,
              ...bookingRefs(bookings.map(row => String(row._id))), appointmentId: appointment ? String(appointment._id) : null,
              receivedBy: staffId, paidAt, method: 'COUNTER_VIETQR',
              bookingAmountVnd,
              groomingAmountVnd: appointment?.pricing?.totalVnd ?? 0,
              bookingCodes: bookings.map(row => row.bookingCode ?? row.code ?? null).filter(Boolean),
              appointmentCode: appointment?.code ?? null,
              ...(intent.counterPreview?.totals ? {
                breakdown: { ...intent.counterPreview.totals, lineBreakdown: intent.counterPreview.lineBreakdown ?? [] }
              } : {}),
              allocations: [
                ...bookings.map(row => ({
                  kind: 'BOOKING',
                  id: String(row._id),
                  code: row.bookingCode ?? row.code ?? `BK-${String(row._id).slice(-8).toUpperCase()}`,
                  amountVnd: row.paymentSnapshot.amountVnd
                })),
                ...(appointment ? [{
                  kind: 'GROOMING',
                  id: String(appointment._id),
                  code: appointment.code ?? null,
                  amountVnd: appointment.pricing?.totalVnd ?? 0
                }] : [])
              ] };
            await col('payments').insertOne({ _id: new Types.ObjectId(), bookingId: booking?._id ?? null, intentId,
              provider: 'PAYOS', providerEventId: eventId, providerTransactionReference: receipt.providerTransactionReference,
              state: booking ? 'VERIFIED' : 'COUNTER_VERIFIED',
              // This is the booking's allocation of the one payOS charge.
              // Dispatch, check-in and refunds require this receipt to equal booking.paymentSnapshot.
              receiptMoney: { amountVnd: booking?.paymentSnapshot?.amountVnd ?? intent.amountVnd, currency: 'VND' },
              counterReceiptId: intent.counterReceiptId, counterTotalVnd: intent.amountVnd,
              ...(bookings.length > 1 ? { bookingAllocations: bookings.map(row => ({
                bookingId: row._id, amountVnd: row.paymentSnapshot.amountVnd
              })) } : {}),
              ...(appointment ? { groomingAppointmentId: appointment._id } : {}),
              receivedBy: oid(staffId), receivedAt: paidAt, verifiedAt: paidAt, version: 0, storageContractVersion: 1 }, { session });
            const changed = await intents.updateOne({ _id: intentId, version: intent.version, state: 'PENDING' },
              { $set: { state: 'PAID', paidAt }, $inc: { version: 1 } }, { session });
            if (!changed.matchedCount) fail('INTENT_CHANGED_DURING_WEBHOOK', 'Counter intent changed', 409);
            await claimCreatedPets(intent.counterPreview.input, staffId, intent.counterReceiptId, session);
            await Command.updateOne({ _id: intent.counterReceiptId, 'result.status': 'PENDING' }, { $set: { result } }, { session });
            for (const member of bookings) {
              const eventId = member === booking ? key : `${key}:${member._id}`;
              await notifications.payment({ eventId, booking: member, reconciliation: false }, session);
            }
            if (appointment) {
              // Bug 3: now that payment is confirmed, upgrade the "awaiting payment" spa notification
              // to a "paid" one. Use the raw collection to bypass Mongoose strict mode.
              await col('notifications').updateOne(
                { _id: digest(['COUNTER_GROOMING', String(appointment._id)]) },
                { $set: { message: 'Lịch hẹn spa đã được đặt tại quầy và thanh toán.' } },
                { session }
              );
            }
            await Event.create([{ _id: key, type: 'PaymentVerified', bookingId: result.bookingId, resourceId: String(intentId), actorId: null, at: paidAt }], { session });
            await Command.create([{ _id: key, fingerprint, result: { status: 'APPLIED' }, createdAt: paidAt }], { session });
            return { status: 'APPLIED' };
          });
        } catch (error) {
          if (!error.code || ![400, 403, 404, 409, 422, 503].includes(error.status)) throw error;
          failureReason = error.code;
        }
      }
      const reconcile = async session => {
        const intent = await intents.findOne({ _id: intentId, kind: 'COUNTER_BOOKING' }, { session });
        // A signed IPN arriving after JOB-03 API-02 settled the exact transfer is a replay, not a second payment.
        if (intent?.state === 'PAID' && receipt.providerCode === '00' && receipt.providerTransactionReference
          && intent.providerReference === receipt.providerOrderCode && intent.amountVnd === receipt.amountVnd
          && receipt.currency === 'VND'
          && (!intent.paymentLinkId || intent.paymentLinkId === receipt.providerPaymentLinkId)
          && await Command.exists({ _id: 'payos:' + counterLookupEventId(intent.providerReference, receipt.providerTransactionReference) }).session(session)
          && await col('payments').findOne({
            provider: 'PAYOS', providerTransactionReference: receipt.providerTransactionReference,
            intentId: intent._id, state: { $in: ['VERIFIED', 'COUNTER_VERIFIED'] }
          }, { session, projection: { _id: 1 } })) {
          return { status: 'DUPLICATE' };
        }
        const cashOutcome = await cashReconciliation.recordTransfer(intent, eventId, receipt, paidAt, session);
        if (cashOutcome) return cashOutcome;
        if (await Command.exists({ _id: key }).session(session)) return { status: 'DUPLICATE' };
        if (intent && receipt.providerCode === '00') {
          await intents.updateOne({ _id: intentId, state: { $ne: 'PAID' } }, { $set: { state: 'RECONCILIATION_REQUIRED' }, $inc: { version: 1 } }, { session });
          await Command.updateOne({ _id: intent.counterReceiptId, 'result.status': { $in: ['PENDING', 'EXPIRED'] } },
            { $set: { 'result.status': 'RECONCILIATION_REQUIRED' } }, { session });
        }
        await col('payments').insertOne({ bookingId: null, intentId, provider: 'PAYOS', providerEventId: eventId,
          providerTransactionReference: receipt.providerTransactionReference, state: 'RECONCILIATION_REQUIRED',
          receiptMoney: { amountVnd: receipt.amountVnd, currency: receipt.currency }, reconcileReason: failureReason,
          receivedAt: paidAt, version: 0, storageContractVersion: 1 }, { session });
        await Event.create([{ _id: key, type: 'PaymentReconciliationRequired', bookingId: null, resourceId: String(intentId), actorId: null, at: paidAt }], { session });
        if (receipt.providerCode === '00') await notifications.payment({ eventId: key, booking: null, reconciliation: true }, session);
        const result = { status: 'RECONCILIATION_REQUIRED', reason: failureReason };
        await Command.create([{ _id: key, fingerprint, result, createdAt: paidAt }], { session });
        return result;
      };
      for (let attempt = 0; ; attempt++) {
        try { return await uow.run(reconcile); }
        catch (error) { if (error.code !== 11000 || attempt >= 3) throw error; }
      }
    },
    async settleLateWebhook({ eventId, receipt, decision }) {
      const intentId = oid(decision.intentId), paidAt = new Date(receipt.receivedAt);
      if (receipt.providerCode !== '00' || receipt.currency !== 'VND' || !receipt.providerTransactionReference
        || !Number.isSafeInteger(receipt.amountVnd) || receipt.amountVnd <= 0 || !Number.isFinite(+paidAt)) return null;
      const intent = await col('paymentintents').findOne({ _id: intentId, kind: 'COUNTER_BOOKING', provider: 'PAYOS' });
      if (!intent || intent.state !== 'PENDING' || !(intent.expiresAt instanceof Date) || intent.expiresAt > paidAt) return null;
      const remote = {
        orderCode: Number(receipt.providerOrderCode),
        amount: receipt.amountVnd,
        amountPaid: receipt.amountVnd,
        amountRemaining: 0,
        providerStatus: 'PAID',
        paymentLinkId: receipt.providerPaymentLinkId ?? '',
        paidTransaction: { reference: receipt.providerTransactionReference, amountVnd: receipt.amountVnd }
      };
      if (!paidLookupMatches(intent, remote)) return null;
      const outcome = await settlePaidCounterBasket(intent, remote, paidAt, {
        webhookEventId: eventId,
        webhookFingerprint: digest(receipt)
      });
      if (outcome === 'APPLIED') return { status: 'APPLIED' };
      if (outcome === 'DUPLICATE') return { status: 'DUPLICATE' };
      return null;
    },
    async settleVerified(actor, preview, receipt, session) {
      const created = await execute(actor, preview.input, receipt, session, preview.totals);
      return { ...paidResult({ ...created, receiptId: receipt.id }), receivedBy: actor.userId, paidAt: receipt.paidAt,
        method: preview.input.paymentMethod, bookingAmountVnd: bookingTotal(created.bookings),
        groomingAmountVnd: created.appointment?.pricing.totalVnd ?? 0 };
    },
    async slots(actor, body) {
      staffOnly(actor);
      exact(body, ['customerId', 'date', 'pets'], ['customerId', 'date', 'pets']);
      id(body.customerId);
      if (!isGroomingDate(body.date)) fail('VALIDATION_FAILED', 'Valid date required');
      if (!Array.isArray(body.pets)) fail('VALIDATION_FAILED', 'Select shop pets');
      if (!body.pets.length) return { slots: [] };
      return grooming.slots.list(body.customerId, groomingSlotsInput({ date: body.date, pets: body.pets }), { counter: true });
    },
    async preview(actor, body) {
      const staffId = staffOnly(actor), input = counterBookingInput(body);
      await assertFinanceSourceStorage(connection);
      const rollback = new Error('COUNTER_PREVIEW_ROLLBACK');
      let totals, lineBreakdown, lineTotalsDigest;
      try {
        await uow.run(async session => {
          const result = await execute(actor, input, { id: digest(['preview', String(new Types.ObjectId())]), paidAt: now() }, session);
          totals = {
            baseVnd: result.baseVnd,
            surchargeVnd: result.surchargeVnd,
            grossVnd: result.grossVnd,
            comboDiscountVnd: result.comboDiscountVnd,
            subtotalVnd: result.subtotalVnd,
            tierDiscountVnd: result.tierDiscountVnd,
            pickupFeeVnd: result.pickupFeeVnd,
            orderFeeVnd: result.orderFeeVnd,
            totalVnd: result.totalVnd
          };
          lineBreakdown = result.lineBreakdown;
          lineTotalsDigest = result.lineTotalsDigest;
          throw rollback; // validate capacity and both domains without retaining any bookings, receipts or codes
        });
      } catch (error) { if (error !== rollback) throw error; }
      const record = await DecisionSnapshot.create({ ownerId: input.customerId, kind: 'COUNTER_BOOKING', requestHash: digest(input),
        expiresAt: new Date(clock() + PREVIEW_MS), snapshot: { staffId, input, totals: { ...totals, lineTotalsDigest }, lineBreakdown } });
      const policy = await responsibility.current('booking', null, now());
      return {
        ...totals,
        lineBreakdown,
        previewId: String(record._id),
        expiresAt: record.expiresAt,
        responsibilityPolicy: policy
          ? { versionId: policy.versionId, contentHash: policy.contentHash, effectiveAt: policy.effectiveAt }
          : null
      };
    },
    async checkout(actor, body, key) {
      const staffId = staffOnly(actor);
      exact(body, ['previewId', 'acceptResponsibilityPolicy', 'responsibilityPolicyVersionId', 'responsibilityPolicyContentHash'],
        ['previewId', 'acceptResponsibilityPolicy']);
      const previewId = id(body.previewId);
      if (body.acceptResponsibilityPolicy !== true) fail('RESPONSIBILITY_POLICY_REQUIRED', 'Trường này là bắt buộc.', 422);
      const policyVersionId = body.responsibilityPolicyVersionId === undefined
        ? undefined : responsibilityPolicyVersionIdInput(body.responsibilityPolicyVersionId);
      const policyContentHash = body.responsibilityPolicyContentHash === undefined
        ? undefined : responsibilityPolicyContentHashInput(body.responsibilityPolicyContentHash);
      if (typeof key !== 'string' || !/^[A-Za-z0-9_:-]{8,128}$/.test(key)) fail('VALIDATION_FAILED', 'Idempotency key required');
      const receiptId = digest([staffId, 'COUNTER_BOOKING', key]), fingerprint = digest(body);
      await assertFinanceSourceStorage(connection);
      for (let attempt = 0; ; attempt++) {
        try {
          const result = await uow.run(async session => {
            await guardStaff(actor, session);
            const prior = await Command.findById(receiptId).session(session).lean();
            if (prior) {
              if (prior.fingerprint !== fingerprint) fail('IDEMPOTENCY_CONFLICT', 'Checkout key reused', 409);
              return prior.result;
            }
            const preview = await readPreview(actor, previewId, session);
            const claim = 'counter-preview:' + previewId;
            if (await Command.exists({ _id: claim }).session(session)) fail('QUOTE_ALREADY_USED', 'Counter preview already confirmed', 409);
            const paidAt = now();
            const responsibilityConsent = await responsibility.confirmBookingResponsibility(
              { versionId: policyVersionId, contentHash: policyContentHash, requireContentHash: true },
              session, paidAt
            );
            await cashReconciliation.claimCashFallbacks(preview.input, staffId, receiptId, paidAt, session);
            if (preview.input.paymentMethod === 'COUNTER_VIETQR') {
              if (!provider || !webOrigin) fail('PAYMENT_PROVIDER_UNAVAILABLE', 'Counter VietQR is unavailable', 503);
              const intentId = new Types.ObjectId(), expiresAt = new Date(clock() + 15 * 60000);
              const created = await execute(actor, preview.input,
                { id: receiptId, phase: 'PENDING', paidAt, expiresAt, responsibilityConsent }, session, preview.totals);
              const result = { status: 'PENDING', paid: false, receiptId, intentId: String(intentId), receivedBy: staffId,
                totalVnd: preview.totals.totalVnd, method: 'COUNTER_VIETQR', expiresAt,
                ...bookingRefs(created.bookings.map(booking => booking.id)), appointmentId: created.appointment?.id ?? null };
              await col('paymentintents').insertOne({ _id: intentId, kind: 'COUNTER_BOOKING', provider: 'PAYOS',
                providerReference: String(randomInt(1000000000, 9999999999)), state: 'PENDING', version: 0,
                amountVnd: result.totalVnd, currency: 'VND', expiresAt, customerId: oid(preview.input.customerId),
                counterReceiptId: receiptId, counterStaffId: staffId, counterPreview: preview,
                ...(result.bookingId ? { bookingId: oid(result.bookingId), bookingIds: result.bookingIds.map(oid) } : {}),
                ...(created.appointment ? { groomingAppointmentId: oid(created.appointment.id) } : {}),
                createdAt: paidAt }, { session });
              await Command.create([{ _id: receiptId, fingerprint, result, createdAt: paidAt },
                { _id: claim, fingerprint, result: { receiptId }, createdAt: paidAt }], { session, ordered: true });
              return result;
            }
            const created = await execute(actor, preview.input, { id: receiptId, paidAt, responsibilityConsent }, session, preview.totals);
            const bookingDocs = created.bookings.length
              ? await col('bookings').find({ _id: { $in: created.bookings.map(row => oid(row.id)) } },
                { session, projection: { bookingCode: 1, code: 1 } }).toArray()
              : [];
            const codeByBookingId = new Map(bookingDocs.map(doc => [
              String(doc._id),
              doc.bookingCode ?? doc.code ?? `BK-${String(doc._id).slice(-8).toUpperCase()}`
            ]));
            const result = {
              ...paidResult({ ...created, receiptId }),
              receivedBy: staffId,
              paidAt,
              method: preview.input.paymentMethod,
              bookingAmountVnd: bookingTotal(created.bookings),
              groomingAmountVnd: created.appointment?.pricing.totalVnd ?? 0,
              bookingCodes: created.bookings.map(row => codeByBookingId.get(row.id) ?? null).filter(Boolean),
              appointmentCode: created.appointment?.code ?? null,
              breakdown: { ...preview.totals, lineBreakdown: preview.lineBreakdown ?? [] },
              allocations: [
                ...created.bookings.map(row => ({
                  kind: 'BOOKING',
                  id: row.id,
                  code: codeByBookingId.get(row.id) ?? null,
                  amountVnd: row.totalVnd
                })),
                ...(created.appointment ? [{
                  kind: 'GROOMING',
                  id: created.appointment.id,
                  code: created.appointment.code,
                  amountVnd: created.appointment.pricing.totalVnd
                }] : [])
              ]
            };
            await Event.updateOne(
              { _id: `cash-pay:${receiptId}` },
              {
                $setOnInsert: {
                  _id: `cash-pay:${receiptId}`,
                  type: 'CASH_PAYMENT_RECORDED',
                  bookingId: created.bookings[0]?.id ?? created.appointment?.id ?? null,
                  actorId: staffId,
                  resourceId: receiptId,
                  at: paidAt
                }
              },
              { session, upsert: true }
            );
            await Command.create([{ _id: receiptId, fingerprint, result, createdAt: paidAt },
              { _id: claim, fingerprint, result: { receiptId }, createdAt: paidAt }], { session, ordered: true });
            return result;
          });
          return qrView(result);
        } catch (error) { if (error.code !== 11000 || attempt >= 3) throw error; }
      }
    }
  };
}
