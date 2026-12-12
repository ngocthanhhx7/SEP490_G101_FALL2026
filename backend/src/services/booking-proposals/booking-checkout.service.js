import { canRecoverUnpublishedAttempt, runPaymentLinkAttempt } from './booking-payment-attempt.js';
import { DEFAULT_BOOKING_LIMITS, PUBLISHED_VISIT_PRICING_SERVICE_CODES } from '../../constants/booking-policy.js';
import { createBookingPolicyService } from './booking-policy.service.js';
import { createServiceAreaCatalog } from '../service-area-catalog.service.js';
import { isAddressWithinOperationalCoverage } from '../../utils/service-area-bounds.js';
import { hasPreviousPetSitter, listPreviousPetSitters } from '../customer-care-history.service.js';
import { findOverlappingGroomingPet, findOverlappingPetVisit } from '../pet-schedule-occupancy.service.js';
import { createHash, randomInt } from 'node:crypto';
import { hasRole } from '../../utils/roles.js';
import { Types } from 'mongoose';
import { bookingCheckoutInput, bookingCheckoutBatchInput } from '../../validators/booking-checkout.validator.js';
import { validatePricingSelection, assertSingleBookingPet, assertSingleBookingService } from '../../validators/pricing-selection.validator.js';
import { fail, id, digest } from '../../validators/pet-care.validator.js';
import { AppError } from '../../utils/app-error.js';
import {
  FIXTURE_PAYMENT_SIMULATED_CODE,
  SIMULATED_PAYMENT_PREFIX,
  hasSimulatedPaymentData,
  isFixtureAccount,
  isFixtureKey
} from '../fixture-isolation.service.js';
import { createDomainNotifications } from '../notifications/domain-notifications.service.js';
import { decisionSnapshotModels } from '../../models/decision-snapshot.model.js';
import { financeSourceModels } from '../../models/finance-source.model.js';
import { petCareModels } from '../../models/pet-care.model.js';
import { notificationModels } from '../../models/notification.model.js';
import { serviceModel } from '../../models/service.model.js';
import { serviceVersionModel } from '../../models/service-version.model.js';
import { servicePolicyVersionModel } from '../../models/service-policy-version.model.js';
import { servicePriceVersionModel } from '../../models/service-price-version.model.js';
import { readServicePresentation, onlineVisitLocations } from '../service-presentation.service.js';
import { systemSettingVersionModel } from '../../models/system-setting-version.model.js';
import { pricingModels } from '../../models/pricing.model.js';
import { createUnitOfWork } from '../unit-of-work.service.js';
import { assertFinanceSourceStorage } from '../settlements/source-provisioning.js';
import { checkoutVisitMoney, CHECKOUT_POLICY_VERSION, PREPAY_WINDOW_MS } from './checkout-snapshot.service.js';
import { assertMatchSelection } from './match-selection.service.js';
import { CARE_INSTRUCTIONS_LIMITS } from '../../validators/visit-care-instructions.validator.js';
import { extractVisitCareInstructions } from '../care/visit-care-instructions.service.js';
import { captureServiceWorkflow } from '../care/workflow-snapshot.service.js';
import { boardingCarePlan } from './boarding-care-plan.service.js';
import { createBookingDetailsService } from './booking-details.service.js';
import { createProductPricingEligibility } from '../product-sales/product-pricing-eligibility.service.js';
import { assertNoUnpaidGrooming, hasUnpaidGrooming } from '../grooming/grooming-unpaid.service.js';
import { assertBookingSpan } from './booking-span-policy.js';
import { bookingEndedAt, isRatingTerminalVisit, ratingCompletionAt, RATING_WINDOW_MS } from '../reviews/booking-rating-window.js';
import { createMongoCustomerReviewRepository } from '../reviews/mongo-customer-review.repository.js';
import { publicPolicyVersionModel } from '../../models/public-policy-version.model.js';
import { createPublicPolicyCatalog } from '../public-policy-catalog.service.js';

export function createBookingCheckoutService({ connection, clock = Date.now, provider, webOrigin, facilityAddress, facilityCoordinates, selectionGuard, pickup, onlineCheckout = false, demoWindow = null, reviewsEnabled = false }) {
  const { DecisionSnapshot } = decisionSnapshotModels(connection), { Pet, CustomerAddress } = petCareModels(connection);
  const { Notification } = notificationModels(connection);
  const { FinanceSourceCommand: commands, FinanceSourceEvent: events } = financeSourceModels(connection);
  const Version = serviceVersionModel(connection), Policy = servicePolicyVersionModel(connection), Price = servicePriceVersionModel(connection),
    Setting = systemSettingVersionModel(connection), { PricingPolicy } = pricingModels(connection);
  const col = name => connection.db.collection(name), oid = value => new Types.ObjectId(value), now = () => new Date(clock());
  const uow = createUnitOfWork(connection);
  const bookingPolicy = createBookingPolicyService({ connection, clock, demoWindow });
  const paymentWindowMs = (demoWindow?.paymentWindowMinutes ?? PREPAY_WINDOW_MS / 60000) * 60000;
  const responsibility = onlineCheckout ? createPublicPolicyCatalog({ PolicyVersion: publicPolicyVersionModel(connection), clock }) : null;
  const details = createBookingDetailsService({ connection, clock });
  let reviewRepository;
  const tierEligibility = createProductPricingEligibility({ connection });
  function customer(actor) {
    if (actor?.state !== 'ACTIVE' || actor.synthetic === true) fail('UNAUTHENTICATED', 'Authentication required', 401);
    id(actor.userId); if (!hasRole(actor.roles, 'CUSTOMER')) fail('FORBIDDEN', 'Customer required', 403);
  }
  async function transact(work) {
    await assertFinanceSourceStorage(connection);
    for (let attempt = 0; ; attempt++) {
      try { return await uow.run(work); } catch (error) { if (error.code !== 11000 || attempt >= 3) throw error; }
    }
  }
  async function owned(actor, bookingId, session) {
    const booking = await col('bookings').findOne({ _id: oid(bookingId), customerId: oid(actor.userId), counterProfileHidden: { $ne: true } }, { session });
    if (!booking) fail('RESOURCE_NOT_FOUND', 'Booking unavailable', 404); return booking;
  }
  async function view(booking, session) {
    const visits = booking.checkoutSnapshot?.customerVisits ?? await col('visits').find({ bookingId: booking._id }, { session }).sort({ sequence: 1 }).limit(60).toArray();
    const actual = await col('visits').find({ _id: { $in: booking.visitIds ?? [] }, customerScheduleConsent: { $exists: true } }, { session }).limit(60).toArray();
    const careShifts = await col('visits').find({ _id: { $in: booking.visitIds ?? [] }, state: { $in: ['ASSIGNED', 'IN_PROGRESS', 'COMPLETED'] } },
      { session, projection: { _id: 1, startAt: 1, endAt: 1, state: 1, version: 1, checkInAt: 1, checkOutAt: 1, sitterId: 1, 'snapshots.serviceName': 1 } }).sort({ startAt: 1 }).limit(200).toArray();
    const proposals = await col('employeescheduleproposals').find({ bookingId: String(booking._id), customerId: String(booking.customerId) }, { session,
      projection: { _id: 1, state: 1, expiresAt: 1 } }).sort({ _id: -1 }).limit(20).toArray();
    const endedAt = bookingEndedAt(booking);
    const ratingVisits = endedAt ? await col('visits').find({ bookingId: booking._id, _id: { $in: booking.visitIds ?? [] } },
      { session, projection: { _id: 1, sitterId: 1, state: 1, version: 1, completedAt: 1, closureVerification: 1,
        customerVisitId: 1, startAt: 1, endAt: 1, 'snapshots.serviceName': 1 } }).sort({ startAt: 1 }).limit(61).toArray() : [];
    const ratingReady = Boolean(endedAt && ratingVisits.length && ratingVisits.length <= 60 &&
      ratingVisits.length === booking.visitIds?.length && ratingVisits.every(isRatingTerminalVisit));
    const ratingHistory = ratingReady ? ratingVisits.filter(row => row.sitterId && ratingCompletionAt(row)) : [];
    if (ratingReady && reviewsEnabled) reviewRepository ??= createMongoCustomerReviewRepository({ connection, clock });
    const ratingCandidates = ratingReady && reviewRepository ? await reviewRepository.bookingRatingCandidates(booking, session) : [];
    const sitterIds = [...new Set([...careShifts, ...ratingHistory, ...ratingCandidates.map(row => row.visit)].filter(row => row.sitterId && Types.ObjectId.isValid(String(row.sitterId))).map(row => String(row.sitterId)))];
    const sitterUsers = sitterIds.length ? await col('users').find({ _id: { $in: sitterIds.map(oid) } }, { session, projection: { displayName: 1 } }).limit(200).toArray() : [];
    const existingRatings = sitterIds.length ? await col('reviews').find({ direction: 'CUSTOMER_TO_SITTER',
      customerId: String(booking.customerId), sitterId: { $in: sitterIds },
      $or: [{ bookingId: String(booking._id) }, { visitId: { $in: (booking.visitIds ?? []).map(String) } }] },
    { session, projection: { sitterId: 1 } }).limit(200).toArray() : [];
    const ratedSitterIds = [...new Set(existingRatings.map(row => row.sitterId))];
    const ratingEntries = [...ratingHistory.filter(row => ratedSitterIds.includes(String(row.sitterId))),
      ...ratingCandidates.map(({ visit, count }) => ({ ...visit, finishedCount: count }))];
    const attempt = booking.state === 'AWAITING_PAYMENT'
      ? await col('paymentintents').findOne({ bookingId: booking._id, provider: 'PAYOS' },
        { session, sort: { createdAt: -1, _id: -1 }, projection: { state: 1 } }) : null;
    return { id: String(booking._id), state: booking.state, version: booking.version,
      ratingDeadlineAt: ratingReady ? new Date(endedAt.getTime() + RATING_WINDOW_MS) : null,
      ratingSitterVisits: ratingEntries.map(row => ({ id: String(row._id), sitterId: String(row.sitterId),
        sitterName: sitterUsers.find(user => String(user._id) === String(row.sitterId))?.displayName ?? null,
        ...(row.finishedCount && { finishedCount: row.finishedCount }),
        version: row.version, customerVisitId: row.customerVisitId ? String(row.customerVisitId) : String(row._id),
        startAt: row.startAt, endAt: row.endAt, serviceName: row.snapshots?.serviceName })),
      paymentState: booking.paymentState, paymentMode: booking.paymentMode, totalVnd: booking.paymentSnapshot.amountVnd,
      currency: 'VND', createdAt: booking.createdAt ?? null, completedAt: booking.completedAt ?? null,
      ratedSitterIds,
      paymentDeadlineAt: booking.paymentDeadlineAt, quoteId: String(booking.quoteId),
      ...(['FAILED', 'CANCELLED'].includes(attempt?.state) ? { paymentAttemptState: attempt.state } : {}),
      scheduleProposals: proposals.map(row => ({ id: String(row._id), state: row.state, expiresAt: row.expiresAt })),
      careShifts: careShifts.map(row => ({ id: String(row._id), sitterId: row.sitterId ? String(row.sitterId) : null,
        state: row.state, version: row.version,
        startAt: row.startAt, endAt: row.endAt, checkInAt: row.checkInAt ?? null, checkOutAt: row.checkOutAt ?? null, serviceName: row.snapshots?.serviceName, sitterName: sitterUsers.find(user => String(user._id) === String(row.sitterId))?.displayName ?? null })),
      visits: visits.map(row => ({ id: String(row._id), state: row.state,
        startAt: actual.find(visit => visit.customerVisitId === String(row._id))?.startAt ?? row.startAt,
        endAt: actual.find(visit => visit.customerVisitId === String(row._id))?.endAt ?? row.endAt,
        serviceName: row.snapshots.serviceName, petNames: (row.snapshots.pets ?? []).map(pet => pet.name).filter(value => typeof value === 'string' && value), location: row.location, serviceAddress: row.snapshots.serviceAddress,
        requestedSitterId: row.requestedSitterId && String(row.requestedSitterId) }))
        .sort((a, b) => new Date(a.startAt) - new Date(b.startAt)) };
  }
  const service = {
    async pickupQuote(actor, body) {
      customer(actor);
      if (!pickup) fail('PICKUP_DISTANCE_UNAVAILABLE', 'Pickup distance unavailable', 503);
      if (!body || Object.keys(body).length !== 1) fail('VALIDATION_FAILED', 'Select a pickup address');
      return pickup.quoteForCustomer(actor.userId, id(body.addressId));
    },
    async options(actor) {
      customer(actor);
      const [sitters, limits, policy] = await Promise.all([
        listPreviousPetSitters(connection.db, actor.userId), bookingPolicy.current(), responsibility?.current('booking')
      ]);
      return { recommendationAllowed: false, facilityAddress: facilityAddress ?? null, sitters,
        groomingPaymentOutstanding: await hasUnpaidGrooming(connection, actor.userId),
        ...(responsibility && { responsibilityPolicyVersionId: policy?.versionId ?? null }),
        serverNow: now().toISOString(),
        paymentWindowMinutes: paymentWindowMs / 60000, policyVersion: CHECKOUT_POLICY_VERSION,
        bookingLimits: { noticeHours: limits.noticeHours, maxSpanDays: limits.maxSpanDays,
          ...(demoWindow ? { noticeMinutes: limits.noticeMinutes } : {}) } };
    },
    async confirmBatch(actor, body, key) {
      customer(actor);
      if (!onlineCheckout) fail('FORBIDDEN', 'Website checkout required', 403);
      const inputs = bookingCheckoutBatchInput(body);
      if (typeof key !== 'string' || !/^[A-Za-z0-9_:-]{8,128}$/.test(key)) fail('VALIDATION_FAILED', 'Idempotency key required');
      const commandId = digest([actor.userId, 'BOOKING_CHECKOUT_BATCH', key]);
      const fingerprint = digest(inputs);
      return transact(async session => {
        const previous = await commands.findById(commandId).session(session).lean();
        if (previous) {
          if (previous.fingerprint !== fingerprint) fail('IDEMPOTENCY_KEY_REUSED', 'Checkout key already used', 409);
          const bookings = [];
          for (const bookingId of previous.result.bookingIds) bookings.push(await view(await owned(actor, bookingId, session), session));
          return { bookings };
        }
        const bookings = [];
        for (const [index, input] of inputs.entries()) {
          const childKey = `batch:${digest([commandId, index])}`;
          if (await commands.exists({ _id: digest([actor.userId, 'BOOKING_CHECKOUT', childKey]) }).session(session))
            fail('IDEMPOTENCY_KEY_REUSED', 'Checkout key already used', 409);
          try {
            const quote = await DecisionSnapshot.findOne({ _id: input.quoteId, ownerId: actor.userId, kind: 'QUOTE', expiresAt: { $gt: now() } }).select('+snapshot').session(session).lean();
            if (!quote) fail('CHECKOUT_QUOTE_EXPIRED', 'Quote unavailable or expired', 404);
            const items = quote.snapshot.input?.items;
            if (!Array.isArray(items) || items.length !== 1 || items[0].petIds?.length !== 1 ||
              String(items[0].petIds[0]).toLowerCase() !== input.careInstructionsConsent.petId.toLowerCase())
              fail('VALIDATION_FAILED', 'Each quote must be for one service and one confirmed pet');
            bookings.push(await service.confirm(actor, body.bookings[index], childKey, { session }));
          } catch (error) {
            if (error instanceof AppError) throw new AppError(error.status, error.code, error.message, {
              ...error.details, fieldErrors: { ...error.details.fieldErrors, batchIndex: index }
            });
            throw error;
          }
        }
        await commands.create([{ _id: commandId, fingerprint, result: { bookingIds: bookings.map(row => row.id) }, createdAt: now() }], { session });
        return { bookings };
      });
    },
    async confirm(actor, body, key, { session: outerSession = null, counter = null } = {}) {
      customer(actor); const input = bookingCheckoutInput(body);
      if (typeof key !== 'string' || !/^[A-Za-z0-9_:-]{8,128}$/.test(key)) fail('VALIDATION_FAILED', 'Idempotency key required');
      const fingerprint = digest(input), commandId = digest([actor.userId, 'BOOKING_CHECKOUT', key]);
      const work = async session => {
        const previous = await commands.findById(commandId).session(session).lean();
        if (previous) {
          if (previous.fingerprint !== fingerprint) fail('IDEMPOTENCY_KEY_REUSED', 'Checkout key already used', 409);
          return view(await owned(actor, previous.result.bookingId, session), session);
        }
        const quoteClaim = `checkout-quote:${input.quoteId}`;
        if (await commands.exists({ _id: quoteClaim }).session(session)) fail('QUOTE_ALREADY_USED', 'Quote already confirmed', 409);
        const matchClaims = [...new Set(input.visits.filter(row => row.matchId).map(row => `checkout-match:${actor.userId}:${row.matchId}`))];
        if (matchClaims.length && await commands.exists({ _id: { $in: matchClaims } }).session(session))
          fail('MATCH_ALREADY_USED', 'Recommendation already used for a booking; search again', 409);
        const at = now();
        const ownerGuard = await col('users').findOneAndUpdate({ _id: oid(actor.userId), state: 'ACTIVE', roles: 'CUSTOMER', synthetic: { $ne: true } },
          { $inc: { schedulingGuardVersion: 1 } }, { session, returnDocument: 'after' });
        if (!ownerGuard) fail('FORBIDDEN', 'Current customer account required', 403);
        await assertNoUnpaidGrooming(connection, actor.userId, session);
        const quote = await DecisionSnapshot.findOne({ _id: input.quoteId, ownerId: actor.userId, kind: 'QUOTE', expiresAt: { $gt: at } }).select('+snapshot').session(session).lean();
        if (!quote) fail(onlineCheckout && !counter ? 'CHECKOUT_QUOTE_EXPIRED' : 'RESOURCE_NOT_FOUND', 'Quote unavailable or expired', 404);
        const maxPets = counter ? 10 : 1;
        const result = quote.snapshot.result, selections = quote.snapshot.input?.items?.map(item => validatePricingSelection(item, { maxPets }));
        if (!selections || !Array.isArray(result.items) || selections.length !== result.items.length || result.currency !== 'VND')
          fail('QUOTE_REVIEW_REQUIRED', 'Use a current basket quote', 409);
        if (!counter) assertSingleBookingPet(selections);
        if (onlineCheckout && !counter) assertSingleBookingService(selections);
        let responsibilityConsent = counter?.responsibilityConsent ?? undefined;
        if (responsibility && !counter) {
          responsibilityConsent = await responsibility.confirmBookingResponsibility(
            { versionId: input.responsibilityPolicyVersionId }, session, at
          );
        }
        if (result.tier) {
          const currentTier = await tierEligibility.read(actor.userId, { session, includeReason: true });
          if (currentTier.tierCode !== result.tier.code ||
            currentTier.discountBps !== result.tier.discountBps ||
            currentTier.tierPolicyVersion !== result.tier.policyVersion ||
            (currentTier.discountBlockedReason ?? null) !== (result.tier.blockedReason ?? null))
            fail('QUOTE_CHANGED', 'Customer tier discount changed; quote again', 409);
        }
        const money = checkoutVisitMoney(result);
        if (input.visits.length !== money.length) fail('VALIDATION_FAILED', 'Schedule every quoted visit');
        const limits = counter && !demoWindow ? { ...DEFAULT_BOOKING_LIMITS, noticeMinutes: DEFAULT_BOOKING_LIMITS.noticeHours * 60 }
          : await bookingPolicy.current(at, session);
        const noticeMs = limits.noticeMinutes * 60000;
        // Counter VietQR keeps its own expiry; a visit must start after that expiry too.
        const deadline = counter?.expiresAt ?? new Date(at.getTime() + paymentWindowMs);
        const visible = await Setting.findOne({ key: 'SERVICE_CATALOG_VISIBLE', effectiveAt: { $lte: at } }).sort({ effectiveAt: -1 }).session(session).lean();
        if (visible?.enabled !== true) fail('SERVICE_UNAVAILABLE', 'Catalogue unavailable', 409);
        const careConsent = onlineCheckout && !counter ? input.careInstructionsConsent : null;
        if (onlineCheckout && !counter && !careConsent)
          fail('CARE_INSTRUCTIONS_CONSENT_REQUIRED', 'Xác nhận hướng dẫn chăm sóc trước khi đặt lịch.', 422);
        const bookingId = new Types.ObjectId(), visits = [], seenPets = new Set(), seenAddresses = new Set();
        const inputIndex = new Map(input.visits.map((row, index) => [row, index])), visitInputs = [];
        const preCare = input.careInstructions ?? null;
        if (onlineCheckout && !counter && preCare?.confirmed === false && (preCare.pets.length || preCare.tasks.length || preCare.homeAccessNote)) {
          fail('CARE_INSTRUCTIONS_CONSENT_REQUIRED', 'Xác nhận hướng dẫn chăm sóc trước khi đặt lịch.', 422);
        }
        const preCarePetMap = new Map((preCare?.pets ?? []).map(entry => [entry.petId, entry]));
        const profileField = val => val ? { status: 'KNOWN', value: val } : { status: 'NOT_PROVIDED' };
        for (let itemIndex = 0; itemIndex < selections.length; itemIndex++) {
          const selection = selections[itemIndex], quoted = result.items[itemIndex];
          const filter = { serviceId: oid(selection.serviceId), effectiveAt: { $lte: at } };
          const version = await Version.findOne(filter).sort({ effectiveAt: -1 }).session(session).lean();
          const price = await Price.findOne(filter).sort({ effectiveAt: -1 }).session(session).lean();
          const policy = await Policy.findOne(filter).sort({ effectiveAt: -1 }).session(session).lean();
          const pricing = await PricingPolicy.findOne({ ...filter, status: 'APPROVED', approvedAt: { $lte: at, $ne: null } }).sort({ version: -1 }).session(session).lean();
          const presentation = await readServicePresentation(connection, selection.serviceId, session);
          if (version?.state !== 'ACTIVE' || version.version !== quoted.serviceVersion || price?.version !== quoted.priceVersion ||
            pricing?.version !== quoted.policyVersion || policy?.state !== 'PUBLISHED' || policy.version !== quoted.servicePolicyVersion)
            fail('QUOTE_CHANGED', 'Service, price or policy changed; quote again', 409);
          if (onlineCheckout && !counter && !onlineVisitLocations(presentation).length)
            fail('ONLINE_BOOKING_SERVICE_UNSUPPORTED', 'Dịch vụ này không hỗ trợ đặt lịch online.', 422);
          const durationMinutes = presentation?.durationMinutes ?? (pricing.billingMode === 'PER_KM' ? 60 : null);
          if (onlineCheckout && !counter && pricing.billingMode !== 'PER_DAY' && !Number.isSafeInteger(durationMinutes))
            fail('SERVICE_DURATION_REQUIRED', 'Dịch vụ chưa cấu hình thời lượng mỗi buổi nên chưa thể đặt lịch.', 409);
          if (onlineCheckout && !counter &&
            (pricing.billingMode !== 'PER_DAY' && selection.durationMinutes !== durationMinutes
              || PUBLISHED_VISIT_PRICING_SERVICE_CODES.includes((await serviceModel(connection).findById(selection.serviceId).select('code').session(session).lean())?.code) && pricing.billingMode === 'PER_UNIT' && quoted.lines?.[0]?.amountVnd !== price.amountVnd * quoted.visitCount))
            fail('BOOKING_DURATION_CHANGED', 'Thời lượng mỗi buổi đã thay đổi. Vui lòng lấy báo giá mới.', 409);
          if (pricing.billingMode === 'PER_VISIT' && selection.durationMinutes !== presentation?.durationMinutes)
            fail('QUOTE_CHANGED', 'Use the published service duration', 409);
          const pets = await Pet.find({ _id: { $in: selection.petIds }, ownerId: actor.userId, state: 'ACTIVE' }).session(session).lean();
          const selectedPetIdSet = new Set(selection.petIds.map(idValue => String(idValue).toLowerCase()));
          if (preCare && [...preCarePetMap.keys()].some(pid => !selectedPetIdSet.has(pid))) {
            fail('CARE_PET_MISMATCH', 'Pet does not belong to the selected visit', 422);
          }
          if (careConsent && pets.length === 1
            && (String(pets[0]._id) !== careConsent.petId || (pets[0].version ?? 0) !== careConsent.petVersion))
            fail('CARE_INSTRUCTIONS_PROFILE_CHANGED', 'Hồ sơ của bé đã thay đổi. Hãy kiểm tra và xác nhận lại hướng dẫn chăm sóc.', 409);
          if (pets.length !== selection.petIds.length || pets.some(pet => !quoted.petVersions.some(p => p.id === String(pet._id) && p.version === pet.version)))
            fail('QUOTE_CHANGED', 'Pet profile changed; quote again', 409);
          for (const pet of pets) if (!seenPets.has(String(pet._id))) {
            const changed = await Pet.collection.updateOne({ _id: pet._id, version: pet.version, ownerId: oid(actor.userId), state: 'ACTIVE' }, { $inc: { bookingGuard: 1 } }, { session });
            if (!changed.matchedCount) fail('QUOTE_CHANGED', 'Pet profile changed', 409); seenPets.add(String(pet._id));
          }
          const scheduled = input.visits.filter(row => row.itemIndex === itemIndex), amounts = money.filter(row => row.itemIndex === itemIndex);
          if (scheduled.length !== quoted.visitCount) fail('VALIDATION_FAILED', 'Visit count must match each service');
          for (const [index, row] of scheduled.entries()) {
            if (row.requestedSitterId) {
              const employee = await col('users').findOne({ _id: oid(row.requestedSitterId), state: 'ACTIVE', roles: 'PET_SITTER', synthetic: { $ne: true } }, { session });
              const status = await col('sitterstatuses').findOne({ userId: oid(row.requestedSitterId), status: 'ACTIVE' }, { session });
              if (!employee || !status) fail('RESOURCE_NOT_FOUND', 'Selected employee is not available', 404);
              const caredBefore = await hasPreviousPetSitter(connection.db, actor.userId, row.requestedSitterId, selection.petIds, session);
              if (!caredBefore) fail('PREFERRED_SITTER_HISTORY_REQUIRED', 'Preferred pet sitter must have previously cared for one of the chosen pets', 409);
            }
            if (onlineCheckout && !counter && !onlineVisitLocations(presentation).includes(row.location))
              fail('ONLINE_BOOKING_SERVICE_UNSUPPORTED', 'Chọn địa điểm đã được công bố cho dịch vụ đặt lịch online.', 422);
            if (!presentation?.locations?.includes(row.location)) fail('VALIDATION_FAILED', 'Service location unsupported');
            if (row.startAt <= deadline) fail('VALIDATION_FAILED', 'Visit must start after payment window');
            if (counter && (row.startAt.getTime() < at.getTime() + noticeMs ||
              row.startAt.getTime() > at.getTime() + 30 * 86400000))
              fail('VALIDATION_FAILED', 'Counter visits must meet the booking notice and thirty-day limits');
            if (row.startAt.getTime() < at.getTime() + noticeMs)
              throw new AppError(422, 'BOOKING_NOTICE_REQUIRED', `Vui lòng đặt lịch trước ít nhất ${limits.noticeMinutes} phút.`, {
                noticeHours: limits.noticeHours, noticeMinutes: limits.noticeMinutes,
                lineFields: { [input.visits.indexOf(row)]: { startAt: 'BOOKING_NOTICE_REQUIRED' } }
              });
            let privateAccessNotes = '', selectedAddress;
            let serviceAddress = facilityAddress, areaCode = 'DISTRICT_HAI_BA_TRUNG', point = facilityCoordinates ? { type: 'Point', coordinates: [...facilityCoordinates] } : undefined;
            if (row.location !== 'FACILITY') {
              const address = await CustomerAddress.findOne({ _id: row.addressId, ownerId: actor.userId, state: 'ACTIVE',
                ...(counter ? {} : { profileHidden: { $ne: true } }) }).select('+location +point +privateAccessNotes').session(session).lean();
              if (!address) fail(onlineCheckout && !counter ? 'CHECKOUT_ADDRESS_UNAVAILABLE' : 'RESOURCE_NOT_FOUND', 'Owned confirmed address unavailable', 404);
              serviceAddress = address.location;
              areaCode = address.areaCode;
              try { await createServiceAreaCatalog(connection).assertOpen(areaCode, session); }
              catch (error) {
                if (error.code === 'WORK_AREA_CLOSED') {
                  throw new AppError(422, 'ADDRESS_OUT_OF_SERVICE_AREA', 'Rất tiếc, chúng tôi chưa phục vụ địa chỉ này.', {
                    fields: { addressId: row.addressId }
                  });
                }
                throw error;
              }
              if (!address.pointConfirmedAt) fail(onlineCheckout && !counter ? 'CHECKOUT_ADDRESS_UNAVAILABLE' : 'RESOURCE_NOT_FOUND', 'Owned confirmed address unavailable', 404);
              if (!isAddressWithinOperationalCoverage({ point: address.point, areaCode: address.areaCode })) {
                throw new AppError(422, 'ADDRESS_OUT_OF_SERVICE_AREA', 'Rất tiếc, chúng tôi chưa phục vụ địa chỉ này.', {
                  fields: { addressId: row.addressId }
                });
              }
              point = address.point;
              privateAccessNotes = address.privateAccessNotes ?? '';
              selectedAddress = address;
              if (!seenAddresses.has(String(address._id))) {
                const changed = await CustomerAddress.collection.updateOne({ _id: address._id, version: address.version, state: 'ACTIVE' }, { $inc: { bookingGuard: 1 } }, { session });
                if (!changed.matchedCount) fail('QUOTE_CHANGED', 'Address changed', 409); seenAddresses.add(String(address._id));
              }
            }
            if (typeof serviceAddress !== 'string' || !serviceAddress.trim()) fail('FACILITY_ADDRESS_REQUIRED', 'Facility address must be configured', 409);
            const workflow = await captureServiceWorkflow(connection, oid(selection.serviceId), pets.map(p => ({ id: String(p._id), name: p.name, species: p.species })), row.location, session);
            const boarding = pricing.billingMode === 'PER_DAY';
            const endAt = new Date(row.startAt.getTime() + (boarding ? selection.dayCount * 1440 : selection.durationMinutes) * 60000);
            const matchReference = await assertMatchSelection({ DecisionSnapshot, actor, row, selection, pets, address: selectedAddress, endAt, at, session });
            let pickupSnapshot = null;
            if (row.pickup) {
              try {
                if (!pickup) fail('PICKUP_DISTANCE_UNAVAILABLE', 'Pickup distance unavailable', 503);
                pickupSnapshot = await pickup.confirm(actor.userId, row.pickup, session, { counter: Boolean(counter) });
              } catch (error) {
                if (onlineCheckout && !counter && ['PICKUP_QUOTE_CHANGED', 'PICKUP_DISTANCE_EXCEEDED',
                  'PICKUP_DISTANCE_UNAVAILABLE', 'ADDRESS_CONFIRMATION_REQUIRED'].includes(error.code))
                  throw new AppError(error.status, error.code, error.message, {
                    ...error.details, lineFields: { [input.visits.indexOf(row)]: { pickup: error.code } }
                  });
                throw error;
              }
            }
            const canAttachAccessNote = row.location !== 'FACILITY' || Boolean(pickupSnapshot);
            const effectivePrivateAccessNotes = canAttachAccessNote && preCare?.homeAccessNote !== undefined
              ? (preCare.homeAccessNote || privateAccessNotes)
              : (canAttachAccessNote ? privateAccessNotes : '');
            const versionedTasks = version.tasks?.length
              ? [...version.tasks.map(({ taskId, label, required }) => ({ itemId: taskId, label, required })),
                { itemId: 'pet-condition', label: 'Ghi nhận tình trạng thú cưng sau chăm sóc', required: true }]
              : null;
            const legacyChecklistItems = [
              { itemId: 'service-scope', label: version.scope },
              { itemId: 'pet-condition', label: 'Ghi nhận tình trạng thú cưng sau chăm sóc' }
            ];
            const customPreCareTasks = (preCare?.tasks ?? []).map((task, idx) => ({
              itemId: `custom-task-${idx + 1}`,
              label: task.label,
              required: false
            }));
            const checklistItems = [...(versionedTasks ?? legacyChecklistItems), ...customPreCareTasks];
            if (checklistItems.length > CARE_INSTRUCTIONS_LIMITS.maxTasks) {
              const available = CARE_INSTRUCTIONS_LIMITS.maxTasks - (versionedTasks ?? legacyChecklistItems).length;
              fail('VALIDATION_FAILED', `Dịch vụ này cho phép tối đa ${available} dặn dò bổ sung mỗi buổi.`, 422);
            }
            const checklistItemIds = versionedTasks
              ? versionedTasks.filter(task => task.required).map(task => task.itemId)
              : ['service-scope', 'pet-condition'];
            const customerNotesFallback = preCare?.pets?.map(p => p.careRequirements).filter(Boolean).join('\n')
              || row.careRequirements
              || counter?.careNote
              || '';
            visitInputs.push(row);
            visits.push({ _id: new Types.ObjectId(), bookingId, customerId: oid(actor.userId), serviceId: oid(selection.serviceId),
              petIds: pets.map(p => p._id), sitterId: null, state: 'SCHEDULED', version: 0, sequence: visits.length,
              areaCode, requestedSitterId: row.requestedSitterId ? oid(row.requestedSitterId) : null,
              bookingMode: row.bookingMode ?? (row.requestedSitterId ? 'DIRECT' : 'SYSTEM'),
              ...(row.matchId ? { recommendationRef: { matchId: row.matchId, selectedAt: at, advisory: true, ...matchReference } } : {}),
              location: row.location, ...(row.addressId ? { addressId: oid(row.addressId) } : {}), startAt: row.startAt, endAt,
              evidenceRefs: [], snapshots: { ...amounts[index], ...(pickupSnapshot ? { pickup: pickupSnapshot } : {}), ...(workflow ? { workflow } : {}), boarding, serviceName: version.name, serviceAddress, ...(point ? { point } : {}),
                serviceScope: version.scope,
                ...(version.tasks?.length ? {
                  serviceTasks: version.tasks.map(({ taskId, label, required }) => ({ itemId: taskId, label, required }))
                } : {}),
                checklistItemIds,
                checklistItems,
                serviceVersion: version.version, servicePolicyVersion: policy.version, priceVersion: price.version, pricingPolicyVersion: pricing.version,
                careMinutes: selection.durationMinutes, ...(selection.dayCount ? { dayCount: selection.dayCount } : {}),
                care: { schemaVersion: 1, capturedAt: at, privateAccessNotes: effectivePrivateAccessNotes,
                  ...(customerNotesFallback ? { customerInstructions: customerNotesFallback } : {}),
                  pets: pets.map(p => {
                    const supplied = preCarePetMap.get(String(p._id).toLowerCase());
                    const baseProfile = p.careProfile ?? {};
                    return {
                      id: String(p._id), name: p.name, species: p.species, weightKg: p.weightKg,
                      ageMonths: p.ageMonths ?? null, sex: p.sex ?? 'UNKNOWN', traits: p.traits, version: p.version,
                      careNeedsConfirmed: p.careNeedsConfirmed === true,
                      vaccinationStatus: p.vaccinationStatus ?? 'UNKNOWN',
                      lastVaccinationDate: p.lastVaccinationDate ?? null,
                      careProfile: supplied ? {
                        ...baseProfile,
                        feeding: profileField(supplied.feeding),
                        medication: profileField(supplied.medicine),
                        handling: profileField(supplied.behavior),
                        ...(supplied.careRequirements !== undefined
                          ? { careRequirements: profileField(supplied.careRequirements) }
                          : {})
                      } : baseProfile
                    };
                  }) },
                ...(selection.distanceMeters ? { distanceMeters: selection.distanceMeters } : {}),
                pets: pets.map(p => ({ id: String(p._id), name: p.name, species: p.species, weightKg: p.weightKg, traits: p.traits, version: p.version })) } });
          }
        }
        assertBookingSpan(visits, limits.maxSpanDays);
        for (let a = 0; a < visits.length; a++) for (let b = a + 1; b < visits.length; b++) {
          if (visits[a].startAt < visits[b].endAt && visits[b].startAt < visits[a].endAt && visits[a].petIds.some(p => visits[b].petIds.some(q => String(p) === String(q))))
            throw new AppError(409, 'VISIT_SCHEDULE_OVERLAP', 'A pet cannot attend overlapping visits', {
              lineFields: { [b]: { startAt: 'VISIT_SCHEDULE_OVERLAP' } }
            });
        }
        // Each selected Pet was written through bookingGuard above. Competing
        // checkouts for that pet retry their snapshot before checking persisted
        // visits and grooming appointments, so either booking channel can
        // retry against the other channel's committed reservation.
        for (const visit of visits) {
          const conflict = await findOverlappingPetVisit(col, { ...visit, session });
          if (conflict) throw new AppError(409, 'VISIT_SCHEDULE_OVERLAP', 'A pet already has an overlapping visit', {
            ...(counter ? {} : { fieldErrors: { petName: visit.snapshots.pets[0].name } })
          });
          const shop = await findOverlappingGroomingPet(col, { ...visit, session });
          if (shop) throw new AppError(409, 'VISIT_SCHEDULE_OVERLAP', 'A pet already has an overlapping grooming appointment', {
            ...(counter ? {} : { fieldErrors: { petName: visit.snapshots.pets.find(pet => pet.id === shop)?.name } })
          });
        }
        const unavailableVisits = {};
        for (const [index, visit] of visits.entries()) {
          if (!visit.requestedSitterId) continue;
          if (!selectionGuard) fail('SCHEDULING_UNAVAILABLE', 'Employee eligibility must be checked before directed checkout', 503);
          try { await selectionGuard(actor, visit, session); }
          catch (error) {
            const reviewable = ['DAY_OFF', 'OUTSIDE_WORKING_HOURS', 'SLOT_UNAVAILABLE', 'WORK_AREA_MISMATCH'];
            if (onlineCheckout && !counter) reviewable.push('TRAVEL_TIME_CONFLICT', 'TRAVEL_REVIEW_REQUIRED', 'CONTRACT_REQUIRED',
              'CONTRACT_HOURS_EXCEEDED', 'SERVICE_CAPABILITY_REQUIRED', 'PET_CAPABILITY_MISMATCH');
            if (error.status !== 409 || !reviewable.includes(error.code)) throw error;
            if (visitInputs[index].acceptUnavailableSitter === true) {
              visit.sitterAvailabilityConsentAt = at;
              if (error.code === 'WORK_AREA_MISMATCH' || (onlineCheckout && !counter)) visit.dispatchReview = {
                code: 'DIRECTED_SCHEDULE_REVIEW_REQUIRED', reason: error.code, at
              };
            } else unavailableVisits[inputIndex.get(visitInputs[index])] = { acceptUnavailableSitter: error.code };
          }
        }
        if (Object.keys(unavailableVisits).length) throw new AppError(409, 'SITTER_AVAILABILITY_CONSENT_REQUIRED',
          'Confirm each visit outside the selected employee availability', { lineFields: unavailableVisits });
        // Keep request indexes through eligibility/consent checks. Only then number
        // the complete visit records chronologically, retaining their own snapshots.
        visits.sort((a, b) => a.startAt - b.startAt || a.sequence - b.sequence);
        visits.forEach((visit, sequence) => {
          visit.sequence = sequence;
          if (careConsent || preCare || counter?.careNote) {
            const { version, pets, tasks, homeAccessNote } = extractVisitCareInstructions(visit, at);
            visit.careInstructions = {
              version,
              confirmedAt: at,
              confirmedBy: oid(counter?.staffId ?? actor.userId),
              source: counter ? 'COUNTER_STAFF_ASSISTED' : 'CUSTOMER_PRE_CHECKOUT',
              updatedAfterAssigned: false,
              pets,
              tasks,
              homeAccessNote
            };
          }
        });
        const pickupFeeVnd = visits.reduce((total, visit) => total + (visit.snapshots.pickup?.feeVnd ?? 0), 0);
        const payableVnd = result.totalVnd + pickupFeeVnd;
        if (!Number.isSafeInteger(payableVnd)) fail('PRICE_OVERFLOW', 'Price exceeds supported range');
        const counterPaid = counter?.phase !== 'PENDING';
        const booking = { _id: bookingId, customerId: oid(actor.userId), quoteId: quote._id, quoteVersion: 1,
          originalVisitCount: visits.length, visitIds: visits.map(row => row._id), state: counter && counterPaid ? 'DISPATCH_PENDING' : 'AWAITING_PAYMENT',
          paymentMode: 'PREPAY', paymentState: counter && counterPaid ? 'PAID' : 'UNPAID', paymentSnapshot: { amountVnd: payableVnd, currency: 'VND' },
          ...(counter ? { createdChannel: 'COUNTER', createdBy: oid(counter.staffId),
            counterCheckoutId: counter.receiptId, counterReceiptId: counter.receiptId,
            ...(counterPaid ? { paidAt: counter.paidAt } : {}) } : {}),
          paymentDeadlineAt: counter?.expiresAt ?? deadline, version: 0, financeGuardVersion: 0, createdAt: at,
          carePlanState: 'APPROVED', careVisitCount: visits.length,
          checkoutSnapshot: { quote: pickupFeeVnd ? { ...result, pickupFeeVnd, serviceTotalVnd: result.totalVnd, totalVnd: payableVnd } : result, selections, customerVisits: visits, consentAt: at, policyVersion: CHECKOUT_POLICY_VERSION,
            ...(responsibilityConsent && { responsibilityConsent }),
            ...(careConsent && { careInstructionsConsent: { ...careConsent, consentedAt: at } }),
            ...(demoWindow ? { paymentWindowMinutes: demoWindow.paymentWindowMinutes } : {}),
            bookingLimits: { noticeHours: limits.noticeHours, maxSpanDays: limits.maxSpanDays, version: limits.version ?? 0,
              ...(demoWindow ? { noticeMinutes: limits.noticeMinutes } : {}) } } };
        const shifts = boardingCarePlan(booking, 480).map(row => ({ ...row, _id: new Types.ObjectId(), bookingId,
          customerId: booking.customerId, sitterId: null, state: 'SCHEDULED', version: 0, evidenceRefs: [] }));
        booking.careVisitCount = shifts.length;
        booking.visitIds = shifts.map(row => row._id);
        booking.carePlanSnapshot = { shiftMinutes: 480, approvedBy: 'SYSTEM_DISPATCH', approvedAt: at,
          allocationVersion: 'PWC-BOARDING-SHIFT-2026-10-30-v1', source: 'SYSTEM_CHECKOUT' };
        await col('bookings').insertOne(booking, { session }); await col('visits').insertMany(shifts, { session });
        if (counter && counterPaid && counter.recordReceipt !== false) {
          await col('payments').insertOne({ _id: new Types.ObjectId(), bookingId, provider: counter.providerReceipt ? 'PAYOS' : counter.method,
            providerEventId: counter.providerReceipt?.eventId ?? counter.receiptId,
            ...(counter.providerReceipt ? { intentId: counter.providerReceipt.intentId,
              providerTransactionReference: counter.providerReceipt.reference } : {}),
            state: 'VERIFIED', receiptMoney: { amountVnd: payableVnd, currency: 'VND' },
            counterReceiptId: counter.receiptId, receivedBy: oid(counter.staffId), receivedAt: counter.paidAt,
            verifiedAt: counter.paidAt, version: 0, storageContractVersion: 1 }, { session });
        } else if (!counter) {
          await col('paymentintents').insertOne({ _id: new Types.ObjectId(), bookingId, customerId: oid(actor.userId), provider: 'PAYOS',
            providerReference: String(randomInt(1000000000000, 200000000000000)), amountVnd: payableVnd, currency: 'VND',
            state: 'PENDING', version: 0, expiresAt: deadline, createdAt: at }, { session });
        }
        await commands.create([{ _id: commandId, fingerprint, result: { bookingId: String(bookingId) }, createdAt: at },
          { _id: quoteClaim, fingerprint, result: { bookingId: String(bookingId) }, createdAt: at },
          ...matchClaims.map(_id => ({ _id, fingerprint, result: { bookingId: String(bookingId) }, createdAt: at }))], { session, ordered: true });
        await events.create([{ _id: `booking-created:${bookingId}`, type: 'BookingCreated', bookingId: String(bookingId),
          actorId: counter?.staffId ?? actor.userId, resourceId: String(bookingId), at }], { session });
        await Notification.create([{ _id: digest(['BOOKING_CREATED', String(bookingId)]), eventId: `booking:${bookingId}`,
          recipientId: actor.userId, role: 'CUSTOMER', eventType: 'BOOKING_CREATED', title: 'Đã tiếp nhận đơn chăm sóc',
          message: counter && counterPaid ? 'Đơn đã được đặt tại quầy và thanh toán.' : `Đơn đã được tạo. Vui lòng hoàn tất thanh toán trước trong ${paymentWindowMs / 60000} phút.`,
          deepLink: '/account/bookings', createdAt: at }], { session });
        return view(booking, session);
      };
      return outerSession ? work(outerSession) : transact(work);
    },
    async read(actor, bookingId) {
      customer(actor); id(bookingId); await assertFinanceSourceStorage(connection);
      const booking = await owned(actor, bookingId);
      const [checkout, projection] = await Promise.all([view(booking), details.project(booking)]);
      return { ...checkout, ...projection };
    },
    async paymentLink(actor, bookingId, key) {
      customer(actor); id(bookingId); await assertFinanceSourceStorage(connection);
      if (typeof key !== 'string' || !/^[A-Za-z0-9_:-]{8,128}$/.test(key)) fail('VALIDATION_FAILED', 'Idempotency key required');
      const booking = await owned(actor, bookingId);
      if (booking.state !== 'AWAITING_PAYMENT' || booking.paymentState !== 'UNPAID' || booking.paymentDeadlineAt <= now()) fail('INVALID_STATE', 'Booking is not payable', 409);
      if (booking.counterPaymentBookingId) fail('INVALID_STATE', 'Counter basket payment is managed at the counter', 409);
      let intent = await col('paymentintents').findOne({ bookingId: booking._id, provider: 'PAYOS', state: 'PENDING' });
      if (!intent) intent = await col('paymentintents').findOne(
        { bookingId: booking._id, provider: 'PAYOS', state: 'FAILED' }, { sort: { createdAt: -1 } }
      );
      if (!intent) fail('RESOURCE_NOT_FOUND', 'Payment intent unavailable', 404);
      if (!provider || !webOrigin) fail('PAYMENT_PROVIDER_UNAVAILABLE', 'Payment link provider is unavailable', 503);
      if (isFixtureKey(booking.fixtureKey) || hasSimulatedPaymentData(intent) || await isFixtureAccount(connection, actor.userId)) {
        fail(FIXTURE_PAYMENT_SIMULATED_CODE, 'Giao dịch mô phỏng không sử dụng cổng thanh toán PayOS thật.', 409);
      }
      let claimedRetry = false;
      if (intent.state !== 'FAILED' && intent.linkState === 'FAILED' && !intent.checkoutUrl && !intent.paymentLinkId) {
        // A deterministic rejection occurred before the provider accepted the
        // request. Unlike an uncertain result, retry may claim this attempt
        // without a payOS lookup, but must retain the original submission
        // marker and guard concurrent retries with an atomic state transition.
        const failed = intent;
        intent = await col('paymentintents').findOneAndUpdate({ _id: failed._id, state: 'PENDING',
          linkState: 'FAILED', linkRequestedAt: failed.linkRequestedAt },
        { $set: { linkState: 'CREATING', linkRequestedAt: now() } }, { returnDocument: 'after' });
        if (!intent) fail('COMMAND_PENDING', 'Payment link state changed while retrying', 409);
        claimedRetry = true;
      }
      if (!claimedRetry && (intent.state === 'FAILED' || intent.linkState || intent.checkoutUrl)) {
        // An in-flight create may not yet be visible to a payOS lookup.
        if (intent.linkState === 'CREATING' && !canRecoverUnpublishedAttempt(intent, now()))
          fail('COMMAND_PENDING', 'A link request is already running', 409);
        if (!provider.getPaymentLink) {
          if (intent.state !== 'FAILED' && intent.checkoutUrl) return { checkoutUrl: intent.checkoutUrl, expiresAt: intent.expiresAt };
          fail('PAYMENT_LINK_RECONCILIATION_REQUIRED', 'Provider status must be checked before retrying', 409);
        }
        let remote;
        try { remote = await provider.getPaymentLink(Number(intent.providerReference)); }
        catch (error) {
          // Reuse the same provider order code for an unpublished stale claim.
          // Preserve submission evidence and compare claim ownership on every write.
          if (intent.state !== 'FAILED' && error?.code === 'PAYOS_LINK_NOT_FOUND' && !intent.checkoutUrl && !intent.paymentLinkId &&
            (intent.linkState === 'RECONCILIATION_REQUIRED' || canRecoverUnpublishedAttempt(intent, now()))) {
            intent = await col('paymentintents').findOneAndUpdate({ _id: intent._id, state: 'PENDING',
              linkState: intent.linkState, linkRequestedAt: intent.linkRequestedAt, expiresAt: { $gt: now() },
              checkoutUrl: { $exists: false }, paymentLinkId: { $exists: false } },
            { $set: { linkState: 'CREATING', linkRequestedAt: now() } }, { returnDocument: 'after' });
            if (!intent) fail('COMMAND_PENDING', 'Payment link state changed while retrying', 409);
            claimedRetry = true;
          } else fail('PAYMENT_LINK_RECONCILIATION_REQUIRED', 'Provider state cannot be verified yet', 409);
        }
        if (!remote && !claimedRetry) fail('PAYMENT_LINK_RECONCILIATION_REQUIRED', 'Provider state cannot be verified yet', 409);
        if (remote) {
          if (remote.orderCode !== Number(intent.providerReference) || remote.amount !== intent.amountVnd ||
            remote.amountPaid > intent.amountVnd || !Number.isSafeInteger(remote.amountPaid))
            fail('PAYMENT_LINK_RECONCILIATION_REQUIRED', 'Provider amount differs from booking', 409);
          if (['PAID', 'PROCESSING'].includes(remote.providerStatus) || remote.amountPaid > 0)
            fail('COMMAND_PENDING', 'Provider payment is awaiting verified webhook', 409);
          if (remote.providerStatus === 'PENDING') {
            if (intent.state === 'FAILED') fail('COMMAND_PENDING', 'The prior payment link is awaiting terminal provider confirmation', 409);
            const restored = remote.checkoutUrl ?? intent.checkoutUrl;
            if (restored) {
              const url = new URL(restored);
              if (url.origin !== 'https://pay.payos.vn' || !url.pathname.startsWith('/web/'))
                fail('PAYMENT_LINK_RECONCILIATION_REQUIRED', 'Provider link URL is invalid', 409);
              const restoredLink = await col('paymentintents').updateOne({ _id: intent._id, state: 'PENDING',
                linkState: intent.linkState, linkRequestedAt: intent.linkRequestedAt, expiresAt: { $gt: now() } },
              { $set: { linkState: 'READY', checkoutUrl: url.href, ...(remote.paymentLinkId ? { paymentLinkId: remote.paymentLinkId } : {}) } });
              if (!restoredLink.matchedCount) fail('COMMAND_PENDING', 'Payment attempt changed before restoring the link', 409);
              return { checkoutUrl: url.href, expiresAt: intent.expiresAt };
            }
            fail('PAYMENT_LINK_RECONCILIATION_REQUIRED', 'Provider has a pending link without a verified URL', 409);
          }
          if (!['CANCELLED', 'EXPIRED', 'FAILED'].includes(remote.providerStatus) || remote.amountPaid !== 0)
            fail('PAYMENT_LINK_RECONCILIATION_REQUIRED', 'Provider payment status requires review', 409);
          // Only a verified terminal, unpaid provider link may be replaced.
          intent = await transact(async session => {
            const priorState = intent.state ?? 'PENDING';
            const current = await col('paymentintents').findOne({ _id: intent._id, state: priorState }, { session });
            const stillAwaiting = await col('bookings').findOne({ _id: booking._id, state: 'AWAITING_PAYMENT',
              paymentState: 'UNPAID', paymentDeadlineAt: { $gt: now() } }, { session });
            if (!current || !stillAwaiting) fail('COMMAND_PENDING', 'Payment state changed; reload booking', 409);
            const changed = await col('paymentintents').updateOne({ _id: current._id, state: priorState },
              { $set: { state: 'CANCELLED', providerTerminalStatus: remote.providerStatus } }, { session });
            if (!changed.matchedCount) fail('COMMAND_PENDING', 'Payment attempt changed', 409);
            const next = { _id: new Types.ObjectId(), bookingId: booking._id, customerId: oid(actor.userId),
              provider: 'PAYOS', providerReference: String(randomInt(1000000000000, 200000000000000)),
              amountVnd: intent.amountVnd, currency: 'VND', state: 'PENDING', version: 0,
              expiresAt: booking.paymentDeadlineAt, createdAt: now() };
            await col('paymentintents').insertOne(next, { session });
            return next;
          });
        }
      }
      if (!claimedRetry) intent = await col('paymentintents').findOneAndUpdate({ _id: intent._id,
        state: 'PENDING', linkState: { $exists: false }, linkRequestedAt: { $exists: false } },
      { $set: { linkState: 'CREATING', linkRequestedAt: now() } }, { returnDocument: 'after' });
      if (!intent) fail('COMMAND_PENDING', 'A link request is already running', 409);
      return runPaymentLinkAttempt(intent, async () => {
        let providerResponded = false;
        try {
          const link = await provider.createPaymentLink({ orderCode: Number(intent.providerReference), amount: intent.amountVnd,
            description: 'PAWWORLD', expiredAt: Math.floor(intent.expiresAt.getTime() / 1000),
            returnUrl: new URL(`/account/bookings/${bookingId}?view=payment&payment=returned`, webOrigin).href,
            cancelUrl: new URL(`/account/bookings/${bookingId}?view=payment&payment=cancelled`, webOrigin).href });
          providerResponded = true;
          const url = new URL(link.checkoutUrl);
          if (url.origin !== 'https://pay.payos.vn' || !url.pathname.startsWith('/web/') || link.orderCode !== Number(intent.providerReference) || link.amount !== intent.amountVnd || link.currency !== 'VND')
            fail('PAYMENT_LINK_RECONCILIATION_REQUIRED', 'Provider link does not match intent', 502);
          const saved = await col('paymentintents').updateOne({ _id: intent._id, state: 'PENDING',
            linkState: 'CREATING', linkRequestedAt: intent.linkRequestedAt, expiresAt: { $gt: now() } },
          { $set: { linkState: 'READY', checkoutUrl: url.href, paymentLinkId: link.paymentLinkId } });
          if (!saved.matchedCount) fail('COMMAND_PENDING', 'Payment attempt changed before publishing its link', 409);
          return { checkoutUrl: url.href, expiresAt: intent.expiresAt };
        } catch (error) {
          const deterministicRefusal = !providerResponded && (
            error?.details?.uncertain === false
            || ['PAYOS_INVALID_REQUEST', 'PAYOS_CONFIGURATION_INVALID', 'PAYOS_REQUEST_REJECTED'].includes(error?.code)
          );
          await col('paymentintents').updateOne({ _id: intent._id, state: 'PENDING',
            linkState: 'CREATING', linkRequestedAt: intent.linkRequestedAt },
            { $set: { linkState: deterministicRefusal ? 'FAILED' : 'RECONCILIATION_REQUIRED' } });
          throw error;
        }
      });
    },
    async simulatedPayment(actor, bookingId, key) {
      customer(actor); id(bookingId); await assertFinanceSourceStorage(connection);
      if (typeof key !== 'string' || !/^[A-Za-z0-9_:-]{8,128}$/.test(key)) fail('VALIDATION_FAILED', 'Idempotency key required');
      const notifications = createDomainNotifications({ connection, clock });
      return transact(async session => {
        const isFixtureUser = await isFixtureAccount(connection, actor.userId, { session });
        if (!isFixtureUser) {
          fail('SIMULATED_PAYMENT_FIXTURE_ONLY', 'Thanh toán mô phỏng chỉ áp dụng cho tài khoản mô phỏng đồ án.', 403);
        }
        const booking = await owned(actor, bookingId, session);
        if (booking.counterPaymentBookingId || booking.paymentMode !== 'PREPAY') {
          fail('INVALID_STATE', 'Booking is not payable', 409);
        }
        const commandKey = `sim-booking:${String(booking._id)}:${key}`;
        if (await commands.findById(commandKey).session(session).lean()) {
          return view(booking, session);
        }
        const simRef = `${SIMULATED_PAYMENT_PREFIX}booking:${String(booking._id)}`;
        if (booking.paymentState === 'PAID') {
          const existingSim = await col('payments').findOne(
            { bookingId: booking._id, providerTransactionReference: simRef, state: 'VERIFIED' },
            { session, projection: { _id: 1 } }
          );
          if (existingSim) return view(booking, session);
          fail('INVALID_STATE', 'Booking is already paid', 409);
        }
        const at = now();
        if (booking.state !== 'AWAITING_PAYMENT' || booking.paymentState !== 'UNPAID') {
          fail('INVALID_STATE', 'Booking is not payable', 409);
        }
        if (!(booking.paymentDeadlineAt instanceof Date) || booking.paymentDeadlineAt <= at) {
          fail('BOOKING_PAYMENT_EXPIRED', 'Đã quá hạn thanh toán đơn.', 409);
        }
        let intent = await col('paymentintents').findOne(
          { bookingId: booking._id, provider: 'PAYOS', state: { $in: ['PENDING', 'FAILED'] } },
          { session, sort: { createdAt: -1, _id: -1 } }
        );
        const amountVnd = booking.paymentSnapshot?.amountVnd ?? intent?.amountVnd;
        if (!Number.isSafeInteger(amountVnd) || amountVnd <= 0) {
          fail('INVALID_STATE', 'Booking payment amount is missing', 409);
        }
        if (intent && booking.paymentSnapshot?.amountVnd !== undefined && intent.amountVnd !== amountVnd) {
          fail('INVALID_STATE', 'Booking payment amount does not match payment intent', 409);
        }
        if (intent) {
          const changed = await col('paymentintents').updateOne(
            { _id: intent._id, version: intent.version },
            { $set: { state: 'PAID', paidAt: at, providerTransactionReference: simRef, simulated: true }, $inc: { version: 1 } },
            { session }
          );
          if (!changed.matchedCount) fail('COMMAND_PENDING', 'Payment intent changed concurrently', 409);
        } else {
          intent = { _id: new Types.ObjectId() };
          await col('paymentintents').insertOne({
            _id: intent._id,
            bookingId: booking._id,
            customerId: oid(actor.userId),
            provider: 'PAYOS',
            providerReference: String(randomInt(1000000000000, 200000000000000)),
            providerTransactionReference: simRef,
            simulated: true,
            amountVnd,
            currency: 'VND',
            state: 'PAID',
            paidAt: at,
            version: 0,
            expiresAt: booking.paymentDeadlineAt,
            createdAt: at
          }, { session });
        }
        const eventId = `sim-pay:${createHash('sha256').update(simRef).digest('hex')}`;
        const paymentId = new Types.ObjectId();
        await col('payments').insertOne({
          _id: paymentId,
          bookingId: booking._id,
          intentId: intent._id,
          provider: 'PAYOS',
          providerEventId: eventId,
          providerTransactionReference: simRef,
          state: 'VERIFIED',
          simulated: true,
          ...(isFixtureKey(booking.fixtureKey) ? { fixtureKey: booking.fixtureKey } : {}),
          receiptMoney: { amountVnd, currency: 'VND' },
          verifiedAt: at,
          receivedAt: at,
          version: 0,
          storageContractVersion: 1
        }, { session });
        const updated = await col('bookings').findOneAndUpdate(
          { _id: booking._id, version: booking.version, state: 'AWAITING_PAYMENT', paymentState: 'UNPAID' },
          { $set: { paymentState: 'PAID', state: 'DISPATCH_PENDING' }, $inc: { version: 1, financeGuardVersion: 1 } },
          { session, returnDocument: 'after' }
        );
        if (!updated) fail('COMMAND_PENDING', 'Booking state changed concurrently', 409);
        await events.create([{
          _id: eventId,
          type: 'PaymentVerified',
          bookingId: String(booking._id),
          resourceId: String(paymentId),
          actorId: actor.userId,
          at
        }], { session });
        await commands.create([{
          _id: commandKey,
          fingerprint: digest([booking._id, simRef]),
          result: { bookingId: String(booking._id), status: 'PAID' },
          createdAt: at
        }], { session });
        await notifications.payment({ eventId, booking: updated, reconciliation: false }, session);
        return view(updated, session);
      });
    }
  };
  return service;
}
