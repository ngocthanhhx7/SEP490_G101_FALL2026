import { requestDailyTravel } from './daily-travel.service.js';
import { readVerifiedBookingReceipt } from '../settlements/verified-booking-receipts.js';
import { createDispatchWorkspaceService } from './dispatch-workspace.service.js';
import { displayBookingCode } from '../../utils/booking-code.js';
import { dispatchVisitPresentation } from './dispatch-visit-presentation.js';
import { createVisitWithdrawalService, hasPendingWithdrawal } from './visit-withdrawal.service.js';
import { handoverPending, urgentReplacement } from '../care/visit-handover-policy.service.js';
import { Types } from 'mongoose';
import { AppError } from '../../utils/app-error.js';
import { M2_FEATURE_VERSION, M2_KEYS } from '../sitter-matching/m2-policy.js';
import { roundBreakdownToTotal } from '../../utils/score-breakdown.js';
import { DEMO_WORK_AREAS } from '../../constants/demo-work-areas.js';
import { createSitterOfferService } from '../sitter-offer.service.js';
import { fail, id, digest, exact, instant } from '../../validators/pet-care.validator.js';
import { invitationInput, schedulingKey } from '../../validators/employee-scheduling.validator.js';
import { assertEmployeeSchedulingStorage } from './scheduling-storage.service.js';
import { createStaffReassignmentService } from './staff-reassignment.service.js';
import { createSchedulingNotifications } from '../notifications/scheduling-notifications.service.js';
import { fixtureOperatorFilter, isFixtureAccount, isFixtureKey, isFixtureUserDoc, loadFixtureUserIds } from '../fixture-isolation.service.js';

const MINUTE_MS = 60000;
const NEAR_VISIT_MS = 24 * 60 * MINUTE_MS;
const AUTOMATIC_BATCH_SIZE = 5;
const RANKING_FACTORS = ['fit', 'travel', 'quality', 'reliability', 'workload'];
const STAFF_REVIEW_CODES = ['NO_ELIGIBLE_SITTER', 'DIRECTED_SCHEDULE_REVIEW_REQUIRED', 'STAFF_REVIEW_REQUIRED', 'INSUFFICIENT_DISPATCH_CANDIDATES',
  'TRAVEL_REVIEW_REQUIRED', 'DAY_ORIGIN_MISSING', 'DISPATCH_SEARCH_LIMIT', 'SHIFT_START_REACHED'];
// Another writer changed the visit first; the next run reads it again.
const RETRY_ONLY_CODES = ['VERSION_CONFLICT', 'IDEMPOTENCY_CONFLICT'];
const DEMO_AREA_LABELS = new Map(DEMO_WORK_AREAS.map(({ code, label }) => [code, label]));
const resolveAreaLabel = (areaMap, code) => areaMap.get(code) ?? DEMO_AREA_LABELS.get(code) ?? code;
const oid = value => new Types.ObjectId(value);

function responseDeadline(offeredAt, startAt) {
  const remaining = startAt - offeredAt;
  if (remaining <= 0) fail('SHIFT_START_REACHED', 'Customer must confirm a future schedule before invitations', 409);
  return new Date(offeredAt.getTime() + Math.min(remaining, (remaining <= NEAR_VISIT_MS ? 30 : 120) * MINUTE_MS));
}

function invitationBatch(ids, scores) {
  const cutoff = scores?.[ids[AUTOMATIC_BATCH_SIZE - 1]];
  return ids.filter((id, index) => index < AUTOMATIC_BATCH_SIZE || (Number.isFinite(cutoff) && scores[id] === cutoff));
}
const offerView = row => row && ({ ...row, id: String(row._id), visitId: String(row.visitId), sitterId: row.sitterId });
// Accepting and returning a visit, or moving it to a new slot, starts a new dispatch cycle.
function roundKey(visit) {
  return [+visit.startAt, +visit.endAt, visit.assignmentVersion ?? 0,
    visit.bookingChangeRequestId ?? '', visit.handoverNote?.flaggedAt?.getTime() ?? ''].join(':');
}

function nextOfferVersionChain(visit) {
  const current = visit.version ?? 0;
  const chain = visit.offerVersionChain;
  const baseVersion = chain && chain.headVersion === current && Number.isSafeInteger(chain.baseVersion)
    ? chain.baseVersion
    : current;
  return { baseVersion, headVersion: current + 1 };
}

function matchesExpectedVisitVersion(visit, expectedVersion, allowOfferOnlyAdvance) {
  if (visit.version === expectedVersion) return true;
  if (!allowOfferOnlyAdvance) return false;
  const chain = visit.offerVersionChain;
  return Boolean(
    chain
    && chain.headVersion === visit.version
    && Number.isSafeInteger(chain.baseVersion)
    && expectedVersion >= chain.baseVersion
    && expectedVersion < visit.version
  );
}

const RANKER_KNOWN_ERRORS = ['RANKING_POLICY_UNAVAILABLE', 'ROUTING_UNAVAILABLE', 'ROUTING_LIMIT', 'STATISTICS_LIMIT', 'STATISTICS_INVALID'];

function emptyEvaluation({ status = 'UNAVAILABLE', unavailableReason = null, policyVersion = null, evaluatedAt }) {
  return {
    status,
    score: null,
    rawScore: null,
    rank: null,
    confidence: null,
    rating: null,
    publicRating: null,
    ratingCount: null,
    policyVersion: policyVersion ?? null,
    modelVersion: null,
    evaluatedAt,
    unavailableReason,
    breakdown: [],
    inputs: null
  };
}

function summarizeEvaluations(ids, evaluationsBySitterId, fallbackReason = null, globalUnavailableReason = null) {
  let scoredCount = 0;
  let unavailableCount = 0;
  let notEvaluatedCount = 0;
  for (const sitterId of ids) {
    const status = evaluationsBySitterId[sitterId]?.status;
    if (status === 'SCORED') scoredCount++;
    else if (status === 'UNAVAILABLE') unavailableCount++;
    else notEvaluatedCount++;
  }
  if (!ids.length) return { rankingStatus: 'NOT_EVALUATED', scoredCount: 0, unavailableCount: 0 };
  if (fallbackReason) return { rankingStatus: 'FALLBACK', scoredCount: 0, unavailableCount: ids.length };
  if (scoredCount === ids.length) return { rankingStatus: 'SCORED', scoredCount, unavailableCount };
  if (scoredCount > 0) return { rankingStatus: 'PARTIAL', scoredCount, unavailableCount };
  if (notEvaluatedCount === ids.length && !globalUnavailableReason) {
    return { rankingStatus: 'NOT_EVALUATED', scoredCount: 0, unavailableCount: 0 };
  }
  return { rankingStatus: 'UNAVAILABLE', scoredCount: 0, unavailableCount };
}

function buildRankedEvaluations({ ids, ranked, scoresBySitterId, snapshot, weights, validWeights, evaluatedAt }) {
  const policyVersion = ranked?.policyVersion ?? snapshot?.policyVersion ?? null;
  const evalAt = ranked?.evaluatedAt ?? snapshot?.decisionAt ?? evaluatedAt;
  if (ranked?.evaluationsBySitterId) {
    const map = Object.fromEntries(ids.map(sitterId => [
      sitterId,
      ranked.evaluationsBySitterId[sitterId]
        ?? emptyEvaluation({ status: 'UNAVAILABLE', unavailableReason: ranked.unavailableReason ?? 'MATCHING_PROFILE_MISSING', policyVersion, evaluatedAt: evalAt })
    ]));
    return { evaluationsBySitterId: map, policyVersion, evalAt };
  }
  const scoredEntries = ids
    .filter(sitterId => Number.isFinite(scoresBySitterId[sitterId]))
    .map(sitterId => ({ sitterId, rawScore: scoresBySitterId[sitterId] }));
  const ranks = new Map();
  let prevRaw = null;
  let prevRank = 1;
  scoredEntries.forEach((entry, index) => {
    const rank = prevRaw !== null && Math.abs(entry.rawScore - prevRaw) < 1e-9 ? prevRank : index + 1;
    prevRaw = entry.rawScore;
    prevRank = rank;
    ranks.set(entry.sitterId, rank);
  });
  const keys = snapshot?.version === M2_FEATURE_VERSION ? M2_KEYS : RANKING_FACTORS;
  const featureMap = new Map(snapshot?.candidates?.map(row => [row.sitterId, row.features]) ?? []);
  const map = Object.fromEntries(ids.map(sitterId => {
    const rawScore = scoresBySitterId[sitterId];
    if (!Number.isFinite(rawScore)) {
      return [sitterId, emptyEvaluation({
        status: ranked?.unavailableReason ? 'UNAVAILABLE' : 'NOT_EVALUATED',
        unavailableReason: ranked?.unavailableReason ?? 'RANKER_SCORES_UNAVAILABLE',
        policyVersion,
        evaluatedAt: evalAt
      })];
    }
    const features = featureMap.get(sitterId);
    const shownPoints = features && validWeights
      ? roundBreakdownToTotal(keys.map(key => features[key] * weights[key]), rawScore, keys.map(key => weights[key]))
      : [];
    const breakdown = features && validWeights
      ? keys.map((key, index) => ({
        key,
        normalized: features[key],
        weight: weights[key],
        maximum: weights[key],
        points: shownPoints[index],
        explanation: null
      }))
      : [];
    return [sitterId, {
      status: 'SCORED',
      score: Math.round(rawScore * 10) / 10,
      rawScore,
      rank: ranks.get(sitterId),
      confidence: null,
      rating: null,
      publicRating: null,
      ratingCount: null,
      policyVersion,
      modelVersion: null,
      evaluatedAt: evalAt,
      unavailableReason: null,
      breakdown,
      inputs: null
    }];
  }));
  return { evaluationsBySitterId: map, policyVersion, evalAt };
}

// The customer's nominee remains binding until a customer-confirmed proposal repins it.
const directedSitter = visit => visit.requestedSitterId ? String(visit.requestedSitterId) : null;

export function createEmployeeDispatchService({ repository, clock = Date.now, ranker, carePlans, noteAccess, autoDispatchWithdrawals = false }) {
  const { models, col, uow, employeeGuard, eligible } = repository;
  const workspace = createDispatchWorkspaceService({ col, clock, noteAccess });
  const notifications = createSchedulingNotifications({ col, clock });
  const visitIsFixture = async (visit, session) => isFixtureKey(visit?.fixtureKey)
    || (visit?.customerId ? await isFixtureAccount({ db: { collection: col } }, visit.customerId, { session }) : false);
  async function assertVisitSitterIsolation(visit, sitterId, session) {
    const visitFixture = await visitIsFixture(visit, session);
    const sitterFixture = await isFixtureAccount({ db: { collection: col } }, sitterId, { session });
    if (visitFixture !== sitterFixture) {
      fail('NO_ELIGIBLE_SITTER', 'Fixture visits and real employee schedules must remain isolated', 409);
    }
  }
  const agentActor = Object.freeze({ userId: 'SYSTEM_DISPATCH', roles: ['SYSTEM'], state: 'ACTIVE' });
  async function command(actor, operation, payload, key, execute) {
    schedulingKey(key); await assertEmployeeSchedulingStorage(models.EmployeeVisitOffer.db);
    const commandId = digest([actor.userId, operation, key]), fingerprint = digest(payload);
    for (let attempt = 0; ; attempt++) {
      try { return await uow.run(async session => {
        const user = actor === agentActor ? null : await col('users').findOneAndUpdate({ _id: oid(actor.userId), state: 'ACTIVE', synthetic: { $ne: true },
          ...(actor.authEpoch !== undefined ? { authEpoch: actor.authEpoch } : {}) }, { $inc: { schedulingGuardVersion: 1 } }, { session, returnDocument: 'after' });
        const needed = ['invite', 'visit-reassignment'].includes(operation) ? ['STAFF', 'ADMIN'] : ['PET_SITTER'];
        if (actor !== agentActor && (!user || !needed.some(role => user.roles.includes(role)))) fail('FORBIDDEN', 'Current account cannot perform this operation', 403);
        const previous = await models.EmployeeScheduleCommand.findById(commandId).session(session).lean();
        if (previous) { if (previous.fingerprint !== fingerprint) fail('IDEMPOTENCY_CONFLICT', 'Operation key reused', 409); return previous.result; }
        const result = await execute(session);
        await models.EmployeeScheduleCommand.create([{ _id: commandId, fingerprint, result, createdAt: new Date(clock()) }], { session });
        return result;
      }); } catch (error) { if (error.code !== 11000 || attempt >= 3) throw error; }
    }
  }
  async function readyVisit(visitId, session) {
    const visit = await col('visits').findOne({ _id: oid(visitId) }, { session });
    if (!visit) fail('RESOURCE_NOT_FOUND', 'Visit unavailable', 404);
    const booking = await col('bookings').findOne({ _id: visit.bookingId }, { session });
    if (!booking || booking.carePlanState !== 'APPROVED' || !['DISPATCH_PENDING', 'ASSIGNED', 'IN_PROGRESS'].includes(booking.state) || visit.state !== 'SCHEDULED' || visit.sitterId)
      fail('VISIT_UNAVAILABLE', 'Care plan must be finalized before sending invitations', 409);
    if (booking.paymentMode === 'PREPAY') {
      const receipt = await readVerifiedBookingReceipt(col('payments'), booking, { session });
      if (booking.paymentState !== 'PAID' || receipt?.receiptMoney?.currency !== 'VND' || receipt.receiptMoney.amountVnd !== booking.paymentSnapshot.amountVnd)
        fail('PAYMENT_REQUIRED', 'Full verified prepayment required before invitations', 409);
    }
    return visit;
  }
  async function event(value, session) {
    await models.EmployeeScheduleEvent.create([{ ...value, at: new Date(clock()) }], { session });
    await notifications.publish(value, session);
  }
  async function areaNames(rows) {
    const codes = [...new Set(rows.map(row => row.areaCode).filter(Boolean))];
    return col('serviceareas').find({ _id: { $in: codes } }, { projection: { label: 1 }, maxTimeMS: 2000 }).limit(50).toArray();
  }
  async function previouslyCaredPetIds(sitterId, rows) {
    if (!/^[a-f0-9]{24}$/i.test(String(sitterId ?? ''))) return new Set();
    const petIds = [...new Set(
      rows.flatMap(row => Array.isArray(row?.pets) ? row.pets : [])
        .map(pet => pet?.id)
        .filter(value => value !== undefined && value !== null && String(value).trim())
        .map(String)
    )];
    if (!petIds.length) return new Set();
    const petValues = [...petIds, ...petIds.filter(value => /^[a-f0-9]{24}$/i.test(value)).map(oid)];
    const completed = await col('visits').find({
      sitterId: oid(sitterId),
      $and: [
        { $or: [{ state: 'COMPLETED' }, { state: 'STAFF_CLOSED', 'closureVerification.outcome': 'SERVICE_PERFORMED' }] },
        { $or: [{ petIds: { $in: petValues } }, { 'snapshots.pets.id': { $in: petIds } }] }
      ]
    }, { projection: { petIds: 1, 'snapshots.pets.id': 1 }, maxTimeMS: 2000 }).limit(500).toArray();
    const cared = new Set();
    for (const visit of completed) {
      for (const value of visit.petIds ?? []) cared.add(String(value));
      for (const pet of visit.snapshots?.pets ?? []) if (pet?.id !== undefined && pet?.id !== null) cared.add(String(pet.id));
    }
    return cared;
  }
  async function decorateOffers(sitterId, rows) {
    if (!rows.length) return [];
    const [areas, caredPetIds] = await Promise.all([areaNames(rows), previouslyCaredPetIds(sitterId, rows)]);
    const areaMap = new Map(areas.map(area => [area._id, area.label]));
    return rows.map(row => ({
      ...offerView(row),
      areaLabel: resolveAreaLabel(areaMap, row.areaCode),
      pets: (row.pets ?? []).map(pet => ({
        ...pet,
        ...(pet?.id !== undefined && caredPetIds.has(String(pet.id)) ? { previouslyCared: true } : {})
      }))
    }));
  }
  const offers = createSitterOfferService({ clock, repository: {
    async listOffers({ sitterId, limit, cursor, state }) {
      if (cursor) id(cursor);
      const rows = await models.EmployeeVisitOffer.find({ sitterId, ...(cursor ? { _id: { $lt: cursor } } : {}), ...(state ? { state: state === 'HISTORY' ? { $ne: 'PENDING' } : state } : {}) })
        .sort({ _id: -1 }).limit(limit + 1).lean();
      return {
        items: await decorateOffers(sitterId, rows.slice(0, limit)),
        nextCursor: rows.length > limit ? String(rows[limit - 1]._id) : null
      };
    },
    async getOffer({ offerId, sitterId }) {
      id(offerId);
      const row = await models.EmployeeVisitOffer.findOne({ _id: offerId, sitterId }).lean();
      if (!row) return null;
      return (await decorateOffers(sitterId, [row]))[0];
    },
    async listAssignedVisits({ sitterId, limit, cursor, state, fromDate, toDate, areaCode }) {
      if (cursor) id(cursor);
      const startAt = {
        ...(fromDate ? { $gte: new Date(`${fromDate}T00:00:00+07:00`) } : {}),
        ...(toDate ? { $lte: new Date(`${toDate}T23:59:59.999+07:00`) } : {})
      };
      const rows = await col('visits').find({ sitterId: oid(sitterId), state: state ?? { $in: ['ASSIGNED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED'] },
        ...(Object.keys(startAt).length ? { startAt } : {}), ...(areaCode ? { areaCode } : {}),
        ...(cursor ? { _id: { $lt: oid(cursor) } } : {}) }).sort({ _id: -1 }).limit(limit + 1).toArray();
      const areas = await areaNames(rows);
      const areaMap = new Map(areas.map(area => [area._id, area.label]));
      return { items: rows.slice(0, limit).map(row => ({ areaLabel: resolveAreaLabel(areaMap, row.areaCode), id: String(row._id), sitterId, state: row.state, version: row.version,
        canWithdraw: row.state === 'ASSIGNED' && !row.checkInAt && !hasPendingWithdrawal(row),
        handoverRequired: row.handoverRequired, handoverAccepted: row.handoverAccepted,
        startAt: row.startAt, endAt: row.endAt, serviceName: row.snapshots.serviceName, serviceAddress: row.snapshots.serviceAddress, areaCode: row.areaCode, pets: row.snapshots.pets })),
      nextCursor: rows.length > limit ? String(rows[limit - 1]._id) : null };
    },
    runOfferCommand: ({ actor, sitterId, offerId, payload, idempotencyKey, execute }) => command(actor, 'offer-response', payload, idempotencyKey, async session => {
      await employeeGuard(sitterId, session, actor.authEpoch);
      const visitForOffer = async () => {
        const offer = await models.EmployeeVisitOffer.findOne({ _id: offerId, sitterId }).session(session).lean();
        if (!offer) fail('RESOURCE_NOT_FOUND', 'Offer unavailable', 404);
        return readyVisit(String(offer.visitId), session);
      };
      return execute({
        async getOffer() {
          const offer = await models.EmployeeVisitOffer.findOne({ _id: offerId, sitterId }).session(session).lean();
          if (payload.decision === 'ACCEPT' && offer?.state === 'REVOKED') {
            const taken = await col('visits').findOne({ _id: offer.visitId, startAt: offer.startAt,
              sitterId: { $type: 'objectId', $ne: oid(sitterId) }, state: { $in: ['ASSIGNED', 'IN_PROGRESS', 'COMPLETED'] } },
            { session, projection: { _id: 1 } });
            if (taken) fail('VISIT_ALREADY_ASSIGNED', 'Visit already has another sitter', 409);
          }
          return offerView(offer);
        },
        async getVisit() {
          const row = await visitForOffer();
          const preferred = directedSitter(row);
          return { ...row, id: String(row._id), sitterId: row.sitterId && String(row.sitterId), requestedSitterId: preferred, directed: !!preferred };
        },
        recheckEligibility: async ({ visit }) => {
          const saved = await models.EmployeeVisitOffer.findOne({ _id: offerId, sitterId }).session(session).lean();
          await eligible(sitterId, visit, session, { requireOrigin: saved?.originRouteRequired === true,
            allowOutsideWorkingHours: saved?.manualOutsideHoursAllowed === true }); return { eligible: true };
        },
        checkSlotAvailability: async () => true,
        acceptOffer: async ({ offer, expectedVersion }) => {
          const visit = await visitForOffer();
          const accepted = await models.EmployeeVisitOffer.findOneAndUpdate({ _id: offerId, sitterId, state: 'PENDING', version: expectedVersion, deadline: { $gt: new Date(clock()) } },
            { $set: { state: 'ACCEPTED', decidedAt: new Date(clock()) }, $inc: { version: 1 } }, { session, returnDocument: 'after' }).select('+featureSnapshot').lean();
          if (!accepted) fail('VERSION_CONFLICT', 'Offer changed', 409);
          const assignedAt = new Date(clock());
          const needsHandover = handoverPending(visit);
          const assigned = await col('visits').updateOne({ _id: visit._id, sitterId: null, state: 'SCHEDULED', version: visit.version },
            { $set: { sitterId: oid(sitterId), state: 'ASSIGNED', assignedAt,
              ...(Number.isInteger(visit.currentInstructionVersion) ? { acknowledgedInstructionVersion: visit.currentInstructionVersion } : {}),
              ...(needsHandover && { handoverLateCheckInExempt: urgentReplacement(visit, assignedAt) }),
              ...(accepted.featureSnapshot ? { assignedFeatureSnapshot: accepted.featureSnapshot } : {}) },
              $unset: { withdrawalDispatch: 1, withdrawalRequest: 1, dispatchPreferredFallback: 1, offerVersionChain: 1 }, $inc: { version: 1, assignmentVersion: 1 } }, { session });
          if (!assigned.matchedCount) fail('SLOT_UNAVAILABLE', 'Visit changed', 409);
          await requestDailyTravel(col, session, sitterId, visit.startAt, assignedAt);
          await col('bookings').updateOne({ _id: visit.bookingId }, { $inc: { version: 1, financeGuardVersion: 1 } }, { session });
          const pending = await col('visits').countDocuments({ bookingId: visit.bookingId, state: 'SCHEDULED' }, { session });
          if (!pending) await col('bookings').updateOne({ _id: visit.bookingId, state: 'DISPATCH_PENDING' }, { $set: { state: 'ASSIGNED' } }, { session });
          await expireOffers(visit._id, assignedAt, session);
          await models.EmployeeVisitOffer.updateMany({ visitId: visit._id, state: 'PENDING', _id: { $ne: offer._id } }, { $set: { state: 'REVOKED' }, $inc: { version: 1 } }, { session });
          if (needsHandover) await event({ type: 'VisitHandoverRequired', visitId: String(visit._id), sitterId,
            actorId: sitterId, offerId, detail: { version: visit.version + 1 } }, session);
          return { state: 'ACCEPTED', sitterId, version: accepted.version, assignmentId: String(visit._id) };
        },
        declineOffer: async ({ expectedVersion, reasonCode, note }) => {
          const saved = await models.EmployeeVisitOffer.findOneAndUpdate({ _id: offerId, sitterId, state: 'PENDING', version: expectedVersion, deadline: { $gt: new Date(clock()) } },
            { $set: { state: 'DECLINED', decidedAt: new Date(clock()), declineReasonCode: reasonCode, ...(note ? { declineNote: note } : {}) }, $inc: { version: 1 } }, { session, returnDocument: 'after' }).lean();
          if (!saved) fail('VERSION_CONFLICT', 'Offer changed', 409);
          const currentVisit = await col('visits').findOne(
            { _id: saved.visitId, state: 'SCHEDULED', sitterId: null },
            { session, projection: { version: 1, offerVersionChain: 1 } }
          );
          if (currentVisit) {
            await col('visits').updateOne(
              { _id: saved.visitId, state: 'SCHEDULED', sitterId: null, version: currentVisit.version },
              { $inc: { version: 1 }, $set: { offerVersionChain: nextOfferVersionChain(currentVisit) } },
              { session }
            );
          }
          return saved;
        },
        appendAuditAndOutbox: value => event({ ...value, sitterId }, session)
      });
    })
  } });
  async function candidates(visit, { manual = false, explain = false, alternatives = false, allowStarted = false, excludeDirected = false } = {}) {
    const directed = directedSitter(visit);
    const withdrawn = visit.withdrawalDispatch?.sitterId;
    const excluded = [...new Set([alternatives && excludeDirected ? directed : null, withdrawn ? String(withdrawn) : null].filter(Boolean))];
    const sitterFilter = directed && !alternatives ? { _id: directed }
      : excluded.length ? { _id: { $nin: excluded } } : {};
    const rows = await models.EmployeeAvailability.find({ areas: { $in: await repository.areaKeys(visit.areaCode) }, ...sitterFilter })
      .sort({ _id: 1 }).limit(101).lean();
    if (rows.length > 100) fail('DISPATCH_SEARCH_LIMIT', 'Employee population requires a wider reviewed dispatch search', 409);
    const allowed = [];
    const rejected = {};
    const blocked = [];
    const evidence = new Map();
    const ids = rows.map(row => oid(row._id));
    const isFixtureVisit = await visitIsFixture(visit);
    const [users, statuses] = ids.length ? await Promise.all([
      col('users').find({ _id: { $in: ids }, state: 'ACTIVE', roles: 'PET_SITTER', ...fixtureOperatorFilter({ fixtureOnly: isFixtureVisit }) }, { projection: { _id: 1 } }).limit(101).toArray(),
      col('sitterstatuses').find({ userId: { $in: ids }, status: 'ACTIVE' }, { projection: { userId: 1 } }).limit(101).toArray()
    ]) : [[], []];
    const activeUsers = new Set(users.map(user => String(user._id))), activeStatuses = new Set(statuses.map(status => String(status.userId)));
    let next = 0;
    async function scan() {
      while (next < rows.length) {
        const row = rows[next++];
        if (!activeUsers.has(row._id) || !activeStatuses.has(row._id)) { rejected.SITTER_NOT_ELIGIBLE = (rejected.SITTER_NOT_ELIGIBLE ?? 0) + 1; blocked.push({ sitterId: row._id, reason: 'SITTER_NOT_ELIGIBLE' }); continue; }
        try {
          const check = await eligible(row._id, visit, undefined, { requireOrigin: !manual, allowStarted,
            allowOutsideWorkingHours: manual && !alternatives });
          if (manual && !alternatives) {
            const contract = await repository.contractAt(row._id, visit.startAt, visit.endAt);
            evidence.set(row._id, { ...check, employmentType: contract.employmentType });
          } else evidence.set(row._id, check);
          allowed.push(row._id);
        }
        catch (error) { if (error.status !== 409) throw error; rejected[error.code] = (rejected[error.code] ?? 0) + 1; blocked.push({ sitterId: row._id, reason: error.code }); }
      }
    }
    await Promise.all(Array.from({ length: Math.min(4, rows.length) }, scan));
    const diagnostics = { registered: rows.length, eligible: allowed.length, rejected };
    const explainFields = explain ? {
      blocked,
      assignmentInfo: Object.fromEntries(allowed.map(sitterId => [sitterId, {
        employmentType: evidence.get(sitterId).employmentType,
        canAssignDirectly: evidence.get(sitterId).employmentType === 'FULL_TIME' && evidence.get(sitterId).workingHoursCovered === true
      }])),
      weeklyMinutes: Object.fromEntries(allowed.map(sitterId => [sitterId, evidence.get(sitterId).weeklyWorkMinutes])),
      workingHoursBySitterId: Object.fromEntries(allowed.map(sitterId => [sitterId, evidence.get(sitterId).workingHoursCovered === true]))
    } : {};
    const evaluatedAt = new Date(clock()).toISOString();
    if (!allowed.length) {
      if (explain) {
        return {
          sitterIds: [],
          ...explainFields,
          diagnostics,
          rankingMeta: {
            rankingStatus: 'NOT_EVALUATED',
            policyVersion: null,
            modelVersion: null,
            weights: null,
            evaluatedAt,
            fallbackReason: null,
            unavailableReason: null,
            evaluationsBySitterId: {}
          }
        };
      }
      if (blocked.length && rejected.SITTER_NOT_ELIGIBLE) {
        const fixSet = await loadFixtureUserIds({ db: { collection: col } }, blocked.filter(b => b.reason === 'SITTER_NOT_ELIGIBLE').map(b => b.sitterId));
        const crossCount = blocked.filter(b => b.reason === 'SITTER_NOT_ELIGIBLE' && (isFixtureVisit ? !fixSet.has(b.sitterId) : fixSet.has(b.sitterId))).length;
        if (crossCount) {
          diagnostics.registered = Math.max(0, diagnostics.registered - crossCount);
          const remainingRejected = (rejected.SITTER_NOT_ELIGIBLE ?? 0) - crossCount;
          if (remainingRejected > 0) diagnostics.rejected.SITTER_NOT_ELIGIBLE = remainingRejected;
          else delete diagnostics.rejected.SITTER_NOT_ELIGIBLE;
        }
      }
      throw new AppError(409, directed ? 'DIRECTED_SCHEDULE_REVIEW_REQUIRED' : 'NO_ELIGIBLE_SITTER', 'No eligible employee',
        { diagnostics });
    }
    if (explain) {
      allowed.sort((a, b) => evidence.get(a).weeklyWorkMinutes - evidence.get(b).weeklyWorkMinutes || a.localeCompare(b));
    } else {
      allowed.sort((a, b) => {
        const shortlist = visit.recommendationRef?.candidateIds ?? [];
        const order = value => shortlist.includes(value) ? shortlist.indexOf(value) : shortlist.length;
        if (order(a) !== order(b)) return order(a) - order(b);
        const x = evidence.get(a), y = evidence.get(b);
        if (x.arrivalTravelMinutes !== y.arrivalTravelMinutes) return x.arrivalTravelMinutes - y.arrivalTravelMinutes;
        const knownX = Number.isFinite(x.adjacentTravelMinutes), knownY = Number.isFinite(y.adjacentTravelMinutes);
        if (knownX !== knownY) return knownX ? -1 : 1;
        return (knownX ? x.adjacentTravelMinutes - y.adjacentTravelMinutes : 0) || x.weeklyWorkMinutes - y.weeklyWorkMinutes || a.localeCompare(b);
      });
    }
    if (!ranker) {
      return {
        sitterIds: allowed,
        diagnostics,
        ...explainFields,
        rankingMeta: {
          rankingStatus: 'NOT_EVALUATED',
          policyVersion: null,
          modelVersion: null,
          weights: null,
          evaluatedAt,
          fallbackReason: 'RANKER_NOT_CONFIGURED',
          unavailableReason: null,
          evaluationsBySitterId: Object.fromEntries(
            allowed.map(sitterId => [sitterId, emptyEvaluation({ status: 'NOT_EVALUATED', unavailableReason: 'RANKER_NOT_CONFIGURED', evaluatedAt })])
          )
        }
      };
    }
    let timer;
    let timedOut = false;
    let fallbackReason = 'RANKER_UNAVAILABLE';
    const controller = new globalThis.AbortController();
    try {
      const ranked = await Promise.race([
        Promise.resolve().then(() => ranker({
          visit: {
            id: String(visit._id),
            startAt: visit.startAt,
            endAt: visit.endAt,
            areaCode: visit.areaCode,
            serviceId: String(visit.serviceId),
            location: visit.location,
            point: visit.snapshots?.point,
            pets: visit.snapshots?.pets?.map(({ id, species, weightKg, traits }) => ({ id, species, weightKg, traits }))
          },
          sitterIds: [...allowed],
          signal: controller.signal
        })),
        new Promise((_, reject) => {
          timer = setTimeout(() => {
            timedOut = true;
            controller.abort();
            reject(new Error('Ranking timeout'));
          }, 3000);
        })
      ]);
      const ids = Array.isArray(ranked) ? ranked : ranked?.sitterIds;
      if (Array.isArray(ids) && ids.length === allowed.length && new Set(ids).size === allowed.length && ids.every(value => allowed.includes(value))) {
        const snapshot = ranked.featureSnapshot;
        const keys = snapshot?.version === M2_FEATURE_VERSION ? M2_KEYS : RANKING_FACTORS;
        const captured = [M2_FEATURE_VERSION, 'PWC_MATCH_FEATURES_V1'].includes(snapshot?.version) && Number.isFinite(Date.parse(snapshot.decisionAt)) && Date.parse(snapshot.decisionAt) <= clock() &&
          Date.parse(snapshot.slotStartAt) === visit.startAt.getTime() && Date.parse(snapshot.slotEndAt) === visit.endAt.getTime() &&
          Array.isArray(snapshot.candidates) && snapshot.candidates.length <= ids.length && new Set(snapshot.candidates.map(row => row.sitterId)).size === snapshot.candidates.length &&
          snapshot.candidates.every(row => ids.includes(row.sitterId) && Object.keys(row.features ?? {}).length === keys.length && keys.every(key =>
            Number.isFinite(row.features[key]) && row.features[key] >= 0 && row.features[key] <= 1 && Number.isFinite(Date.parse(snapshot.featuresAsOf?.[key])) && Date.parse(snapshot.featuresAsOf[key]) <= Date.parse(snapshot.decisionAt)));
        const scoresBySitterId = Object.fromEntries(ids.flatMap(sitterId => {
          const score = ranked?.scoresBySitterId?.[sitterId];
          return Number.isFinite(score) && score >= 0 && score <= 100 ? [[sitterId, score]] : [];
        }));
        const weights = ranked?.weights;
        const validWeights = Object.keys(weights ?? {}).length === keys.length && keys.every(key => Number.isFinite(weights?.[key]) && weights[key] >= 0)
          && Math.abs(keys.reduce((total, key) => total + weights[key], 0) - 100) < 1e-9;
        const { evaluationsBySitterId, policyVersion, evalAt } = buildRankedEvaluations({
          ids,
          ranked,
          scoresBySitterId,
          snapshot: captured ? snapshot : null,
          weights: validWeights ? weights : null,
          validWeights,
          evaluatedAt
        });
        const summary = summarizeEvaluations(ids, evaluationsBySitterId, null, ranked?.unavailableReason ?? null);
        return {
          sitterIds: explain ? allowed : ids,
          scoresBySitterId,
          diagnostics,
          ...explainFields,
          ...(captured ? { featureSnapshot: snapshot } : {}),
          ...(validWeights ? { weights } : {}),
          rankingMeta: {
            ...summary,
            policyVersion,
            modelVersion: ranked?.modelVersion ?? null,
            weights: validWeights ? weights : null,
            evaluatedAt: evalAt,
            fallbackReason: null,
            unavailableReason: ranked?.unavailableReason ?? null,
            evaluationsBySitterId
          }
        };
      }
      fallbackReason = 'RANKER_INVALID_OUTPUT';
    } catch (error) {
      fallbackReason = timedOut
        ? 'RANKER_TIMEOUT'
        : RANKER_KNOWN_ERRORS.includes(error?.code)
          ? error.code
          : 'RANKER_UNAVAILABLE';
    } finally {
      clearTimeout(timer);
    }
    return {
      sitterIds: allowed,
      diagnostics,
      ...explainFields,
      rankingMeta: {
        rankingStatus: 'FALLBACK',
        policyVersion: null,
        modelVersion: null,
        weights: null,
        evaluatedAt,
        fallbackReason,
        unavailableReason: null,
        evaluationsBySitterId: Object.fromEntries(
          allowed.map(sitterId => [sitterId, emptyEvaluation({ status: 'FALLBACK', unavailableReason: fallbackReason, evaluatedAt })])
        )
      }
    };
  }
  function breakdownForScore(factors, weights, score) {
    const keys = Object.hasOwn(weights, 'capacityRetention') ? M2_KEYS : RANKING_FACTORS;
    const shownPoints = roundBreakdownToTotal(keys.map(key => factors[key] * weights[key]), score,
      keys.map(key => weights[key]));
    return keys.map((key, index) => ({ key, points: shownPoints[index], maximum: weights[key] }));
  }
  function rankingForVisit(visit, ranking, available, selected, at, minimumRequested = AUTOMATIC_BATCH_SIZE) {
    const selectedIds = new Set(selected);
    const features = new Map(ranking.featureSnapshot?.candidates.map(row => [row.sitterId, row.features]));
    const evals = ranking.evaluationsBySitterId ?? ranking.rankingMeta?.evaluationsBySitterId;
    return { at, startAt: visit.startAt, endAt: visit.endAt, areaCode: visit.areaCode,
      minimumRequested, eligibleCount: available.length,
      ...(ranking.featureSnapshot?.version === M2_FEATURE_VERSION ? { featureVersion: M2_FEATURE_VERSION } : {}),
      invitedCount: selected.length,
      policyVersion: ranking.rankingMeta?.policyVersion ?? ranking.policyVersion ?? ranking.featureSnapshot?.policyVersion ?? null,
      candidates: available.map((sitterId, index) => {
        const evalEntry = evals?.[sitterId];
        const rawScore = ranking.scoresBySitterId?.[sitterId];
        const score = evalEntry
          ? (evalEntry.status === 'SCORED' ? evalEntry.score : null)
          : (Number.isFinite(rawScore) ? Math.round(rawScore * 10) / 10 : null);
        const rank = evalEntry ? evalEntry.rank : index + 1;
        const factors = features.get(sitterId);
        return { sitterId, rank, score,
          invited: selectedIds.has(sitterId),
          ...(Number.isFinite(score) && factors && ranking.weights ? { breakdown: breakdownForScore(factors, ranking.weights, score) } : {}) };
      }) };
  }
  async function chooseCandidates(visit, excluded, preferred) {
    if (preferred && excluded.has(preferred))
      fail('DIRECTED_SCHEDULE_REVIEW_REQUIRED', 'Customer must confirm any replacement employee', 409);
    return candidates(visit);
  }

  async function hasOfferInCurrentRound(visit, key, session) {
    // Offers stored before dispatchRoundKey was introduced can still establish an open or completed round.
    // A former slot or a timestamp before handover belongs to an earlier round.
    const legacy = { dispatchRoundKey: { $exists: false }, startAt: visit.startAt, endAt: visit.endAt,
      ...(visit.handoverNote?.flaggedAt ? { offeredAt: { $gte: visit.handoverNote.flaggedAt } } : {}) };
    return models.EmployeeVisitOffer.exists({ visitId: visit._id, $or: [{ dispatchRoundKey: key }, legacy] }).session(session);
  }

  function expireOffers(visitId, asOf, session) {
    return models.EmployeeVisitOffer.updateMany({ visitId, state: 'PENDING', deadline: { $lte: asOf } },
      { $set: { state: 'EXPIRED' }, $inc: { version: 1 } }, { session });
  }

  const withdrawals = createVisitWithdrawalService({ repository, clock,
    runCommand: (actor, payload, key, execute) => command(actor, 'visit-withdrawal', payload, key, execute) });
  const reassignments = createStaffReassignmentService({ repository, clock, candidates, event,
    runCommand: (actor, payload, key, execute) => command(actor, 'visit-reassignment', payload, key, execute) });
  const service = { offers, withdrawals, reassignments, readContext: readyVisit, requeueWithdrawal,
    requeueVisit: autoDispatchWithdrawals ? requeueWithdrawal : undefined,
    async previewCandidates(actor, visitId, input) {
      if (actor?.state !== 'ACTIVE' || !actor.roles?.some(role => ['STAFF', 'ADMIN'].includes(role))) fail('FORBIDDEN', 'Staff required', 403);
      id(visitId); exact(input, ['startAt', 'areaCode', 'mode'], ['startAt']);
      if (input.mode !== undefined && !['MANUAL', 'REPLACEMENT'].includes(input.mode)) fail('VALIDATION_FAILED', 'Invalid preview mode');
      const visit = await readyVisit(visitId), startAt = new Date(instant(input.startAt));
      const areaCode = input.areaCode ?? visit.areaCode;
      if (!(await (repository.getCoverageAreas?.() ?? Promise.resolve(repository.coverageAreas))).some(row => row.code === areaCode && (areaCode === visit.areaCode || visit.location === 'HOME' && row.parentCode === visit.areaCode)))
        fail('VALIDATION_FAILED', 'Choose the current area or a more precise home area');
      const replacement = input.mode === 'REPLACEMENT';
      if (replacement && !visit.dispatchReview) fail('SYSTEM_DISPATCH_IN_PROGRESS', 'Replacement previews require staff escalation', 409);
      const manual = input.mode === 'MANUAL' || replacement && startAt.getTime() === visit.startAt.getTime() && areaCode === visit.areaCode;
      if (manual && (startAt.getTime() !== visit.startAt.getTime() || areaCode !== visit.areaCode)) fail('VALIDATION_FAILED', 'Manual preview must retain booked time and area');
      const revised = { ...visit, startAt, endAt: new Date(startAt.getTime() + visit.endAt.getTime() - visit.startAt.getTime()), areaCode };
      const preferred = directedSitter(visit);
      const splitDesignated = replacement && manual && Boolean(preferred);
      const previewMode = replacement ? 'REPLACEMENT' : (manual ? 'MANUAL' : 'AUTOMATIC');
      const slotSummary = { startAt: startAt.toISOString(), endAt: revised.endAt.toISOString(), areaCode };
      try {
        const replacementResult = await candidates(revised, { manual, explain: manual, alternatives: replacement, excludeDirected: splitDesignated });
        let {
          sitterIds: ids,
          blocked = [],
          diagnostics,
          assignmentInfo = {},
          weeklyMinutes = {},
          workingHoursBySitterId = {},
          rankingMeta = {
            rankingStatus: 'NOT_EVALUATED',
            policyVersion: null,
            modelVersion: null,
            weights: null,
            evaluatedAt: new Date(clock()).toISOString(),
            fallbackReason: null,
            unavailableReason: null,
            evaluationsBySitterId: {}
          }
        } = replacementResult;
        let designatedSitter = null;
        let designatedMeta = null;
        if (splitDesignated && String(visit.withdrawalDispatch?.sitterId) !== preferred) {
          const designated = await candidates(revised, { manual: true, explain: true, alternatives: false });
          const info = designated.assignmentInfo?.[preferred];
          designatedMeta = designated.rankingMeta ?? null;
          if (info) {
            const designatedEval = designatedMeta?.evaluationsBySitterId?.[preferred] ?? emptyEvaluation({
              status: designatedMeta?.rankingStatus === 'FALLBACK' ? 'FALLBACK' : 'NOT_EVALUATED',
              unavailableReason: designatedMeta?.fallbackReason ?? designatedMeta?.unavailableReason ?? 'RANKER_NOT_CONFIGURED',
              policyVersion: designatedMeta?.policyVersion ?? null,
              evaluatedAt: designatedMeta?.evaluatedAt ?? rankingMeta.evaluatedAt
            });
            designatedSitter = {
              sitterId: preferred,
              ...info,
              eligibility: {
                mode: previewMode,
                eligible: true,
                reasons: [],
                action: info.canAssignDirectly ? 'DIRECT_ASSIGN' : 'INVITE',
                ...(preferred in (designated.workingHoursBySitterId ?? {}) ? { workingHoursCovered: designated.workingHoursBySitterId[preferred] } : {}),
                weeklyWorkMinutes: designated.weeklyMinutes?.[preferred] ?? null
              },
              ranking: designatedEval
            };
          }
          if (designated.blocked?.length) blocked = [...designated.blocked, ...blocked];
          const mergedRejected = { ...diagnostics?.rejected };
          for (const [code, count] of Object.entries(designated.diagnostics?.rejected ?? {})) {
            mergedRejected[code] = (mergedRejected[code] ?? 0) + count;
          }
          diagnostics = {
            registered: (diagnostics?.registered ?? 0) + (designated.diagnostics?.registered ?? 0),
            eligible: (diagnostics?.eligible ?? 0) + (designated.diagnostics?.eligible ?? 0),
            rejected: mergedRejected
          };
        }
        const invited = input.mode === 'MANUAL' && !preferred
          ? new Set(await models.EmployeeVisitOffer.distinct('sitterId', { visitId: visit._id, state: 'PENDING', deadline: { $gt: new Date(clock()) } }))
          : new Set();
        const allUserIds = [...new Set([...(designatedSitter ? [designatedSitter.sitterId] : []), ...ids, ...blocked.map(row => row.sitterId)])].map(oid);
        const users = allUserIds.length ? await col('users').find({ _id: { $in: allUserIds } }, { projection: { displayName: 1, synthetic: 1, fixtureKey: 1 } }).limit(101).toArray() : [];
        const previewFixtureVisit = await visitIsFixture(visit);
        const crossScopeIds = new Set(users.filter(row => row && ('fixtureKey' in row || 'synthetic' in row || previewFixtureVisit) && (previewFixtureVisit ? !isFixtureUserDoc(row) : isFixtureUserDoc(row))).map(row => String(row._id)));
        if (crossScopeIds.size) {
          const crossBlockedCount = blocked.filter(row => crossScopeIds.has(row.sitterId)).length;
          blocked = blocked.filter(row => !crossScopeIds.has(row.sitterId));
          if (crossBlockedCount && diagnostics) {
            const rejectedNext = { ...diagnostics.rejected };
            const nextNotEligible = (rejectedNext.SITTER_NOT_ELIGIBLE ?? 0) - crossBlockedCount;
            if (nextNotEligible > 0) rejectedNext.SITTER_NOT_ELIGIBLE = nextNotEligible;
            else delete rejectedNext.SITTER_NOT_ELIGIBLE;
            diagnostics = { ...diagnostics, registered: Math.max(0, (diagnostics.registered ?? 0) - crossBlockedCount), rejected: rejectedNext };
          }
        }
        const nameOf = sitterId => users.find(row => String(row._id) === sitterId)?.displayName;
        if (designatedSitter) designatedSitter = { ...designatedSitter, displayName: nameOf(designatedSitter.sitterId) };
        const selectableIds = ids.filter(sitterId => !invited.has(sitterId));
        const evalMap = rankingMeta.evaluationsBySitterId ?? {};
        const items = selectableIds.map(sitterId => {
          const info = assignmentInfo[sitterId] ?? {};
          const ranking = evalMap[sitterId] ?? emptyEvaluation({
            status: rankingMeta.rankingStatus === 'FALLBACK' ? 'FALLBACK' : 'NOT_EVALUATED',
            unavailableReason: rankingMeta.fallbackReason ?? rankingMeta.unavailableReason ?? 'RANKER_NOT_CONFIGURED',
            policyVersion: rankingMeta.policyVersion ?? null,
            evaluatedAt: rankingMeta.evaluatedAt
          });
          return {
            sitterId,
            displayName: nameOf(sitterId),
            ...info,
            eligibility: {
              mode: previewMode,
              eligible: true,
              reasons: [],
              action: replacement ? 'PROPOSE_REPLACEMENT' : (info.canAssignDirectly ? 'DIRECT_ASSIGN' : 'INVITE'),
              ...(sitterId in workingHoursBySitterId ? { workingHoursCovered: workingHoursBySitterId[sitterId] } : {}),
              weeklyWorkMinutes: weeklyMinutes[sitterId] ?? null
            },
            ranking
          };
        });
        const poolIds = [...(designatedSitter ? [designatedSitter.sitterId] : []), ...selectableIds];
        const poolEvals = { ...evalMap, ...(designatedSitter ? { [designatedSitter.sitterId]: designatedSitter.ranking } : {}) };
        const effectiveFallback = rankingMeta.fallbackReason ?? (selectableIds.length ? null : designatedMeta?.fallbackReason ?? null);
        const summary = summarizeEvaluations(poolIds, poolEvals, effectiveFallback, rankingMeta.unavailableReason ?? designatedMeta?.unavailableReason ?? null);
        return {
          items,
          ...(designatedSitter ? { designatedSitter } : {}),
          ...(invited.size ? { alreadyInvitedCount: ids.filter(sitterId => invited.has(sitterId)).length } : {}),
          ...(manual ? {
            diagnostics,
            blocked: blocked.map(row => ({
              ...row,
              displayName: nameOf(row.sitterId),
              eligibility: { mode: previewMode, eligible: false, reasons: [row.reason] },
              ranking: emptyEvaluation({
                status: 'NOT_EVALUATED',
                unavailableReason: row.reason,
                policyVersion: rankingMeta.policyVersion ?? designatedMeta?.policyVersion ?? null,
                evaluatedAt: rankingMeta.evaluatedAt
              })
            }))
          } : {}),
          evaluation: {
            mode: previewMode,
            visitId: String(visit._id),
            visitVersion: visit.version,
            slot: slotSummary,
            evaluatedAt: rankingMeta.evaluatedAt,
            rankingStatus: summary.rankingStatus,
            policyVersion: rankingMeta.policyVersion ?? designatedMeta?.policyVersion ?? null,
            modelVersion: null,
            weights: rankingMeta.weights ?? designatedMeta?.weights ?? null,
            scoredCount: summary.scoredCount,
            unavailableCount: summary.unavailableCount,
            fallbackReason: effectiveFallback,
            unavailableReason: rankingMeta.unavailableReason ?? designatedMeta?.unavailableReason ?? null
          },
          areaCode, startAt, endAt: revised.endAt
        };
      } catch (error) {
        if (!error.details?.diagnostics) throw error;
        return {
          items: [],
          diagnostics: error.details.diagnostics,
          evaluation: {
            mode: previewMode,
            visitId: String(visit._id),
            visitVersion: visit.version,
            slot: slotSummary,
            evaluatedAt: new Date(clock()).toISOString(),
            rankingStatus: 'NOT_EVALUATED',
            policyVersion: null,
            modelVersion: null,
            weights: null,
            scoredCount: 0,
            unavailableCount: 0,
            fallbackReason: null,
            unavailableReason: error.code ?? 'NO_ELIGIBLE_SITTER'
          },
          areaCode, startAt, endAt: revised.endAt
        };
      }
    },
    async details(actor, visitId) {
      id(visitId);
      const result = await service.queue(actor, { visitId });
      if (!result.items.length) fail('RESOURCE_NOT_FOUND', 'Dispatch visit unavailable', 404);
      const row = result.items[0];
      const offerScope = { visitId, startAt: row.startAt, endAt: row.endAt, areaCode: row.areaCode };
      const [visit, lastOffer] = await Promise.all([
        col('visits').findOne({ _id: oid(visitId), version: row.version }, { projection: { dispatchRanking: 1 } }),
        models.EmployeeVisitOffer.findOne(offerScope).sort({ _id: -1 }).select('offeredAt').lean()
      ]);
      const savedRanking = visit?.dispatchRanking;
      const ranking = savedRanking && !row.requestedSitterId && +savedRanking.startAt === +row.startAt
        && +savedRanking.endAt === +row.endAt && savedRanking.areaCode === row.areaCode ? savedRanking : null;
      const batch = lastOffer
        ? await models.EmployeeVisitOffer.find({ ...offerScope, $or: [
          { offeredAt: { $in: [lastOffer.offeredAt, ...(ranking?.invitedCount ? [ranking.at] : [])] } },
          { state: 'PENDING', deadline: { $gt: new Date(clock()) } }
        ] }).select('sitterId state deadline offeredAt').sort({ _id: -1 }).limit(201).lean()
        : [];
      const ids = [...new Set([...(ranking?.candidates ?? []), ...batch].map(item => item.sitterId))];
      const people = ids.length ? await col('users').find({ _id: { $in: ids.map(oid) } }, { projection: { displayName: 1 } }).toArray() : [];
      const names = new Map(people.map(person => [String(person._id), person.displayName]));
      return { ...row, ...await noteAccess?.dispatch(actor, visitId), latestOffers: batch.map(item => ({ sitterId: item.sitterId, displayName: names.get(item.sitterId) ?? null, offeredAt: item.offeredAt, deadline: item.deadline,
        state: item.state === 'PENDING' && item.deadline <= new Date(clock()) ? 'EXPIRED' : item.state })),
      ...(ranking ? { dispatchRanking: { ...ranking,
        candidates: ranking.candidates.map(candidate => ({ ...candidate, displayName: names.get(candidate.sitterId) ?? null })) } } : {}) };
    },
    async queue(actor, { visitId } = {}) {
      if (actor?.state !== 'ACTIVE' || !actor.roles?.some(role => ['STAFF', 'ADMIN'].includes(role))) fail('FORBIDDEN', 'Staff required', 403);
      const [rows, today, withdrawalQueue] = await Promise.all([
        queueRows(visitId ? 1 : 51, false, false, visitId), visitId ? null : workspace.read(actor), visitId ? {} : withdrawals.staffRequests()
      ]);
      const people=await col('users').find({_id:{$in:rows.flatMap(r=>[r.customerId,directedSitter(r)]).filter(Boolean).map(value=>oid(String(value)))}},{projection:{displayName:1}}).toArray();
      const name=id=>people.find(p=>String(p._id)===String(id))?.displayName??null;
      const now = clock();
      return { ...withdrawalQueue, today, queueHasMore: rows.length>50, workAreas: await (repository.getCoverageAreas?.() ?? Promise.resolve(repository.coverageAreas)), items: rows.slice(0,50).map(row => ({ id: String(row._id), bookingId: String(row.bookingId), customerName:name(row.customerId), requestedSitterName:name(directedSitter(row)), version: row.version, startAt: row.startAt,
        endAt: row.endAt, ...dispatchVisitPresentation(row), areaCode: row.areaCode,
        ...(visitId && {
          bookingCode: displayBookingCode(row.booking),
          handoverRequired: row.handoverRequired === true,
          serviceAddress: typeof row.snapshots.serviceAddress === 'string' ? row.snapshots.serviceAddress : null
        }),
        reviewCode: +row.startAt <= now ? 'SHIFT_START_REACHED' : row.pendingOffer ? undefined : row.dispatchReview?.code,
        dispatchState: row.pendingOffer ? 'AWAITING_RESPONSE'
          : row.dispatchReview || row.startAt - now <= NEAR_VISIT_MS ? 'NEEDS_STAFF' : 'SYSTEM_SEARCHING',
        pendingInvitation: row.pendingOffer ? { sitterId: row.pendingOffer.sitterId, deadline: row.pendingOffer.deadline,
          earliestDeadline: row.earliestOfferDeadline } : null,
        pendingInvitationCount: row.pendingInvitationCount,
        diagnostics: row.dispatchReview?.diagnostics,
        dispatchReviewAt: row.dispatchReview?.at ?? null,
        boarding: row.snapshots.boarding === true,
        requestedSitterId: directedSitter(row) })) };
    },
    async invite(actor, visitId, body, key) {
      id(visitId); const input = invitationInput(body);
      if (actor !== agentActor && (actor?.state !== 'ACTIVE' || !actor.roles?.some(role => ['STAFF', 'ADMIN'].includes(role)))) fail('FORBIDDEN', 'Staff required', 403);
      return command(actor, 'invite', { visitId, ...input }, key, async session => {
        const visit = await readyVisit(visitId, session);
        const staffInvitation = actor !== agentActor && Boolean(input.sitterId);
        if (!matchesExpectedVisitVersion(visit, input.expectedVersion, staffInvitation)) fail('VERSION_CONFLICT', 'Visit changed', 409);
        if (visit.startAt <= new Date(clock())) fail('SHIFT_START_REACHED', 'Customer must confirm a future schedule before invitations', 409);
        const asOf = new Date(clock());
        const pending = await models.EmployeeVisitOffer.find({ visitId: visit._id, state: 'PENDING', deadline: { $gt: asOf } }).session(session).lean();
        const preferred = directedSitter(visit);
        if (preferred && (String(visit.withdrawalDispatch?.sitterId) === preferred
          || visit.dispatchReview?.reason === 'WORK_AREA_MISMATCH'
          || (visit.sitterAvailabilityConsentAt && visit.dispatchReview?.code === 'DIRECTED_SCHEDULE_REVIEW_REQUIRED' && visit.dispatchReview?.reason)))
          fail('DIRECTED_SCHEDULE_REVIEW_REQUIRED', 'Customer must confirm a replacement employee', 409);
        if (input.sitterId && input.sitterId === String(visit.withdrawalDispatch?.sitterId))
          fail('SITTER_WITHDREW', 'Employee withdrew from this visit', 409);
        const resultView = (rows, minimumRequested = rows.length) => ({ offerId: String(rows[0]._id), state: 'PENDING', visitId, sitterId: rows[0].sitterId,
          invitationCount: rows.length, minimumRequested, shortfall: 0,
          invitations: rows.map(row => ({ offerId: String(row._id), sitterId: row.sitterId, deadline: row.deadline })) });
        const additional = pending.length > 0 && staffInvitation && !preferred;
        if (pending.length && !additional && !input.sitterId) return resultView(pending);
        if (staffInvitation && pending.some(offer => offer.sitterId === input.sitterId))
          fail('SITTER_ALREADY_INVITED', 'This employee still has an open offer for this visit', 409);
        if (actor !== agentActor && !visit.dispatchReview && !additional && (!staffInvitation || visit.startAt - asOf > NEAR_VISIT_MS))
          fail('SYSTEM_DISPATCH_IN_PROGRESS', 'System dispatch must exhaust automatic invitations before staff intervention', 409);
        // Only an explicit Staff selection can assign directly. Automatic dispatch still invites a batch.
        let manualOutsideHoursInvitation = false;
        let sitterName = null;
        if (staffInvitation) {
          if (preferred && preferred !== input.sitterId)
            fail('DIRECTED_SITTER_MISMATCH', 'Only the customer selected employee may be invited', 409);
          const sitter = await employeeGuard(input.sitterId, session);
          await assertVisitSitterIsolation(visit, input.sitterId, session);
          sitterName = sitter?.displayName ?? null;
          const eligibility = await eligible(input.sitterId, visit, session, { allowOutsideWorkingHours: true });
          const contract = await repository.contractAt(input.sitterId, visit.startAt, visit.endAt, session);
          const canDirectAssign = contract.employmentType === 'FULL_TIME' && eligibility.workingHoursCovered === true;
          if (input.expectedAction && input.expectedAction !== (canDirectAssign ? 'DIRECT_ASSIGN' : 'INVITE'))
            fail('ACTION_CHANGED', 'Assignment conditions changed; reload candidates before confirming', 409);
          // Only direct-assign when Staff explicitly confirms DIRECT_ASSIGN; legacy payloads without
          // expectedAction preserve invitation behavior instead of unexpectedly assigning directly.
          const directAssign = canDirectAssign && input.expectedAction === 'DIRECT_ASSIGN';
          manualOutsideHoursInvitation = contract.employmentType === 'FULL_TIME' && !eligibility.workingHoursCovered;
          if (directAssign) {
            const assignedAt = new Date(clock());
            const needsHandover = handoverPending(visit);
            const changed = await col('visits').updateOne({ _id: visit._id, state: 'SCHEDULED', sitterId: null, version: visit.version },
              { $set: { sitterId: oid(input.sitterId), state: 'ASSIGNED', assignedAt,
                ...(needsHandover && { handoverLateCheckInExempt: urgentReplacement(visit, assignedAt) }) },
                $unset: { withdrawalDispatch: 1, withdrawalRequest: 1, dispatchPreferredFallback: 1, dispatchReview: 1, offerVersionChain: 1 },
                $inc: { version: 1, assignmentVersion: 1 } }, { session });
            if (!changed.matchedCount) fail('VERSION_CONFLICT', 'Visit changed', 409);
            await col('bookings').updateOne({ _id: visit.bookingId }, { $inc: { version: 1, financeGuardVersion: 1 } }, { session });
            const remaining = await col('visits').countDocuments({ bookingId: visit.bookingId, state: 'SCHEDULED' }, { session });
            if (!remaining) await col('bookings').updateOne({ _id: visit.bookingId, state: 'DISPATCH_PENDING' }, { $set: { state: 'ASSIGNED' } }, { session });
            await expireOffers(visit._id, assignedAt, session);
            await models.EmployeeVisitOffer.updateMany({ visitId: visit._id, state: 'PENDING' },
              { $set: { state: 'REVOKED' }, $inc: { version: 1 } }, { session });
            await event({ type: 'VisitAssignedDirectly', visitId, sitterId: input.sitterId, actorId: actor.userId,
              detail: { version: visit.version + 1 } }, session);
            if (needsHandover) await event({ type: 'VisitHandoverRequired', visitId, sitterId: input.sitterId,
              actorId: actor.userId, detail: { version: visit.version + 1 } }, session);
            return { state: 'ASSIGNED', visitId, sitterId: input.sitterId, sitterName: sitterName ?? 'người chăm sóc', version: visit.version + 1 };
          }
        }
        const previous = await models.EmployeeVisitOffer.find({ visitId: visit._id, $or: [
          { state: { $in: ['DECLINED', 'EXPIRED'] } }, { state: 'PENDING', deadline: { $lte: asOf } },
          { state: 'REVOKED', decidedAt: { $type: 'date' }, deadline: { $type: 'date' },
            $expr: { $lte: ['$deadline', '$decidedAt'] } }
        ] }, { sitterId: 1 }).session(session).lean();
        const excluded = new Set(previous.map(row => row.sitterId));
        const ranking = input.sitterId ? { sitterIds: [input.sitterId] } : await chooseCandidates(visit, excluded, preferred);
        const automatic = !input.sitterId && !preferred;
        const available = input.sitterId ? ranking.sitterIds : ranking.sitterIds.filter(id => !excluded.has(id));
        const selected = automatic ? invitationBatch(available, ranking.scoresBySitterId) : available;
        const dispatchRoundKey = roundKey(visit);
        const subsequentRound = automatic && await hasOfferInCurrentRound(visit, dispatchRoundKey, session);
        if (subsequentRound && available.length > 0 && available.length < AUTOMATIC_BATCH_SIZE) {
          throw new AppError(409, 'INSUFFICIENT_DISPATCH_CANDIDATES', 'Not enough eligible employees for a simultaneous invitation batch',
            { diagnostics: { ...ranking.diagnostics, eligible: available.length },
              dispatchRanking: rankingForVisit(visit, ranking, available, [], asOf) });
        }
        if (!selected.length) fail('STAFF_REVIEW_REQUIRED', 'All available employees have already been invited', 409);
        const minimumRequested = automatic ? Math.min(AUTOMATIC_BATCH_SIZE, available.length) : 1;
        for (const sitterId of [...selected].sort()) {
          if (preferred && preferred !== sitterId)
            fail('DIRECTED_SITTER_MISMATCH', 'Only the customer selected employee may be invited', 409);
          await employeeGuard(sitterId, session); await assertVisitSitterIsolation(visit, sitterId, session); await eligible(sitterId, visit, session, { requireOrigin: !input.sitterId,
            allowOutsideWorkingHours: !!input.sitterId && actor !== agentActor });
        }
        const offeredAt = new Date(clock());
        const deadline = responseDeadline(offeredAt, visit.startAt);
        await expireOffers(visit._id, asOf, session);
        const changed = await col('visits').updateOne({ _id: visit._id, state: 'SCHEDULED', version: visit.version },
          { $inc: { version: 1 }, ...(!staffInvitation ? { $unset: { dispatchReview: 1 } } : {}),
            $set: {
              offerVersionChain: nextOfferVersionChain(visit),
              ...(automatic ? { dispatchRanking: rankingForVisit(visit, ranking, available, selected, offeredAt, minimumRequested) } : {})
            } },
          { session });
        if (!changed.matchedCount) fail('VERSION_CONFLICT', 'Visit changed', 409);
        const saved = await models.EmployeeVisitOffer.create(selected.map(sitterId => ({ visitId: visit._id, sitterId, state: 'PENDING', version: 0,
          offeredAt, deadline, dispatchRoundKey, staffInvitation,
          originRouteRequired: !input.sitterId,
          ...(manualOutsideHoursInvitation ? { manualOutsideHoursAllowed: true } : {}),
          ...(ranking.featureSnapshot?.candidates.some(row => row.sitterId === sitterId) ? { featureSnapshot: { ...ranking.featureSnapshot, candidates: undefined,
            sitterId, features: ranking.featureSnapshot.candidates.find(row => row.sitterId === sitterId).features } } : {}),
          startAt: visit.startAt, endAt: visit.endAt, serviceName: visit.snapshots.serviceName, areaCode: visit.areaCode, pets: visit.snapshots.pets ?? [] })), { session, ordered: true });
        for (const offer of saved) await event({ type: 'OfferCreated', actorId: actor.userId, sitterId: offer.sitterId, visitId, offerId: String(offer._id) }, session);
        const result = resultView(saved, minimumRequested);
        return staffInvitation ? { ...result, sitterName } : result;
      });
    },
    async runBatch({ limit = 10 } = {}) {
      if (!Number.isInteger(limit) || limit < 1 || limit > 20) fail('VALIDATION_FAILED', 'Dispatch batch limit must be between one and twenty');
      await assertEmployeeSchedulingStorage(models.EmployeeVisitOffer.db);
      await carePlans?.runBatch({ limit });
      const rows = [...await queueRows(limit, true, true), ...await queueRows(limit, true)], result = { processed: 0, invited: 0, review: 0 };
      for (const row of rows) {
        if (row.dispatchReview?.retryAt > new Date(clock())) continue;
        result.processed++;
        const outcome = await dispatchRow(row);
        result[outcome]++;
      }
      return result;
    }
  };
  async function dispatchRow(row, { afterOfferRevocation = false } = {}) {
    try {
      if (row.startAt <= new Date(clock())) fail('SHIFT_START_REACHED', 'No employee accepted before shift start', 409);
      await service.invite(agentActor, String(row._id), { expectedVersion: row.version }, `agent:${row._id}:${row.version}`);
      return 'invited';
    } catch (error) {
      // A visit taken from a pet sitter must end with an offer or a Needs action entry (GBR-21), whatever stopped the offer.
      const released = afterOfferRevocation || Boolean(row.withdrawalDispatch || row.bookingChangeRequestId);
      if (error.status !== 409 && !released) throw error;
      const nonConflictRelease = error.status !== 409;
      if (!nonConflictRelease && !STAFF_REVIEW_CODES.includes(error.code) && (!released || RETRY_ONLY_CODES.includes(error.code))) return 'review';
      const reviewCode = nonConflictRelease
        ? 'STAFF_REVIEW_REQUIRED'
        : afterOfferRevocation && error.code === 'NO_ELIGIBLE_SITTER'
          ? 'STAFF_REVIEW_REQUIRED'
          : error.code;
      await uow.run(async session => {
        const emptyRanking = !directedSitter(row) && ['NO_ELIGIBLE_SITTER', 'STAFF_REVIEW_REQUIRED'].includes(error.code)
          ? rankingForVisit(row, {}, [], [], new Date(clock())) : null;
        const lastRanking = error.details?.dispatchRanking ?? emptyRanking;
        const updated = await col('visits').findOneAndUpdate({ _id: row._id, version: row.version, state: 'SCHEDULED', sitterId: null },
          { $set: { dispatchReview: { code: reviewCode, at: new Date(clock()), retryAt: new Date(clock() + 60000),
            ...(error.details?.diagnostics || row.dispatchReview?.diagnostics ? { diagnostics: error.details?.diagnostics ?? row.dispatchReview.diagnostics } : {}) },
            ...(lastRanking ? { dispatchRanking: lastRanking } : {}) } },
          { session, returnDocument: 'before' });
        if (updated) await expireOffers(row._id, new Date(clock()), session);
        if (updated && !updated.dispatchReview) await event({ type: 'DispatchReviewRequired', actorId: agentActor.userId,
          visitId: String(row._id), detail: { code: reviewCode, version: row.version } }, session);
      });
      return 'review';
    }
  }

  async function requeueWithdrawal(visitId, version, options) {
    try {
      const row = await col('visits').findOne({ _id: oid(visitId), version, state: 'SCHEDULED', sitterId: null });
      if (row && !(row.dispatchReview?.retryAt > new Date(clock()))) await dispatchRow(row, options);
    } catch {
      // The visit is already requeued. The existing dispatch worker retries it.
    }
  }

  async function queueRows(limit, actionable = false, overdue = false, visitId) {
    return col('visits').aggregate([
      { $match: { state: 'SCHEDULED', ...(visitId ? { _id: oid(visitId) } : actionable ? { startAt: { [overdue ? '$lte' : '$gt']: new Date(clock()) },
        ...(overdue ? { 'dispatchReview.code': { $ne: 'SHIFT_START_REACHED' } }
          : { 'dispatchReview.reason': { $ne: 'WORK_AREA_MISMATCH' },
            $nor: [{ sitterAvailabilityConsentAt: { $exists: true }, 'dispatchReview.code': 'DIRECTED_SCHEDULE_REVIEW_REQUIRED',
              'dispatchReview.reason': { $exists: true } }] }) }
        : { $or: [{ startAt: { $gt: new Date(clock()) } }, { dispatchReview: { $exists: true } }] }) } },
      { $sort: { startAt: 1, _id: 1 } },
      { $lookup: { from: 'bookings', localField: 'bookingId', foreignField: '_id', as: 'booking' } }, { $unwind: '$booking' },
      { $match: { 'booking.carePlanState': 'APPROVED', 'booking.state': { $in: ['DISPATCH_PENDING', 'ASSIGNED', 'IN_PROGRESS'] },
        $or: [{ 'booking.paymentMode': 'POSTPAY' }, { 'booking.paymentMode': 'PREPAY', 'booking.paymentState': 'PAID' }] } },
      { $lookup: { from: models.EmployeeVisitOffer.collection.name, let: { visitId: '$_id' }, pipeline: [
        { $match: { state: 'PENDING', deadline: { $gt: new Date(clock()) }, $expr: { $eq: ['$visitId', '$$visitId'] } } },
        { $group: { _id: null, count: { $sum: 1 }, earliestDeadline: { $min: '$deadline' },
          first: { $first: { sitterId: '$sitterId', deadline: '$deadline' } } } }
      ], as: 'offerState' } },
      { $set: {
        pendingInvitationCount: { $ifNull: [{ $arrayElemAt: ['$offerState.count', 0] }, 0] },
        pendingOffer: { $arrayElemAt: ['$offerState.first', 0] },
        earliestOfferDeadline: { $arrayElemAt: ['$offerState.earliestDeadline', 0] }
      } },
      ...(actionable ? [{ $match: { pendingInvitationCount: 0, $or: [
        { 'dispatchReview.retryAt': { $exists: false } }, { 'dispatchReview.retryAt': { $lte: new Date(clock()) } }
      ] } }] : []),
      { $limit: limit },
      ...(visitId ? [{ $set: { booking: { _id: '$booking._id', bookingCode: '$booking.bookingCode', code: '$booking.code' } } }] : []),
      { $unset: visitId ? ['dispatchRanking'] : ['booking', 'dispatchRanking'] }
    ], { maxTimeMS: 5000 }).toArray();
  }
  return service;
}
