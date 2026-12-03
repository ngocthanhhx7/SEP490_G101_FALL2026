import { createServiceAreaCatalog } from '../service-area-catalog.service.js';
import { Types } from 'mongoose';
import { GROOMING_CATEGORIES } from '../../constants/grooming.js';
import { AppError } from '../../utils/app-error.js';
import { employeeSchedulingModels } from '../../models/employee-scheduling.model.js';
import { payrollModels } from '../../models/payroll.model.js';
import { createUnitOfWork } from '../unit-of-work.service.js';
import { assertWorkingHourCaps, createSitterAvailabilityService } from '../sitter-availability.service.js';
import { createSitterWorkAreasService, normalizeSelection, MAX_SITTER_WORK_AREA_CODES } from '../sitter-work-areas.service.js';
import { fail, digest } from '../../validators/pet-care.validator.js';
import { assertEmployeeSchedulingStorage } from './scheduling-storage.service.js';
import { schedulingDate, windowsCover, schedulingWeekStart, occupiedMinutes, workAreaKeys } from './schedule-policy.service.js';
import { edgeKey, cachedMatrix } from '../sitter-matching/routing.service.js';
import { matchingModels } from '../../models/sitter-matching.model.js';
import { SCHEDULE_RULES } from '../sitter-matching/scheduling.service.js';
import { createCalendarReader } from './calendar-read.service.js';
import { groomingOccupancy } from './grooming-occupancy.service.js';

const oid = value => new Types.ObjectId(value), DAY = 86400000;
const ACTIVE_VISITS = ['ASSIGNED', 'IN_PROGRESS'];
const DEFAULT_WEEKLY_MINUTES = { FULL_TIME: 40 * 60, PART_TIME: 20 * 60 };
const weeklyMinutesOf = contract => Number.isSafeInteger(contract.weeklyMinutes) && contract.weeklyMinutes > 0
  ? contract.weeklyMinutes : DEFAULT_WEEKLY_MINUTES[contract.employmentType];
export function createEmployeeScheduleRepository({ connection, clock = Date.now, coverageAreas, routingProvider }) {
  const models = employeeSchedulingModels(connection), payroll = payrollModels(connection), uow = createUnitOfWork(connection);
  const catalog = coverageAreas === undefined ? createServiceAreaCatalog(connection) : null;
  const getCoverageAreas = (options = {}) => catalog ? catalog.list(options) : Promise.resolve(coverageAreas);
  const col = name => connection.db.collection(name);
  async function employeeGuard(sitterId, session, authEpoch) {
    if (!Types.ObjectId.isValid(sitterId)) fail('UNAUTHENTICATED', 'Invalid employee identity', 401);
    await payroll.PayrollMonthGuard.findOneAndUpdate({ _id: `employee:${sitterId}` }, { $inc: { version: 1 } }, { upsert: true, session });
    const user = await col('users').findOneAndUpdate({ _id: oid(sitterId), state: 'ACTIVE', roles: 'PET_SITTER', synthetic: { $ne: true },
      ...(authEpoch !== undefined ? { authEpoch } : {}) }, { $inc: { schedulingGuardVersion: 1 } }, { session, returnDocument: 'after' });
    const status = await col('sitterstatuses').findOneAndUpdate({ userId: oid(sitterId), status: 'ACTIVE' },
      { $inc: { schedulingGuardVersion: 1 } }, { session, returnDocument: 'after' });
    if (!user || !status) fail('SITTER_NOT_ELIGIBLE', 'Active approved employee required', 409);
    return user;
  }
  async function contractAt(sitterId, start, end, session) {
    const contract = await payroll.EmploymentContract.findOne({ employeeId: sitterId, supersededAt: null, effectiveAt: { $lte: start } })
      .sort({ effectiveAt: -1, version: -1 }).session(session ?? null).lean();
    if (!contract || contract.signedAt > new Date(clock()) || (contract.endsAt && (contract.endsAt <= start || contract.endsAt < end)))
      fail('CONTRACT_REQUIRED', 'Signed contract must cover the requested work', 409);
    if (await payroll.EmploymentContract.exists({ employeeId: sitterId, supersededAt: null, effectiveAt: { $gt: start, $lt: end } }).session(session ?? null))
      fail('CONTRACT_REQUIRED', 'Split work at a contract change', 409);
    return contract;
  }
  async function registrationContract(sitterId, session, required = true) {
    const now = new Date(clock());
    const signed = { employeeId: sitterId, supersededAt: null, signedAt: { $lte: now },
      verifiedBy: { $exists: true, $ne: null }, $or: [{ endsAt: null }, { endsAt: { $gt: now } }] };
    let contract = await payroll.EmploymentContract.findOne({ employeeId: sitterId, supersededAt: null, effectiveAt: { $lte: now } })
      .sort({ effectiveAt: -1, version: -1 }).maxTimeMS(5000).session(session ?? null).lean();
    if (contract && (!contract.verifiedBy || !contract.signedAt || contract.signedAt > now || contract.endsAt && contract.endsAt <= now)) contract = null;
    contract ??= await payroll.EmploymentContract.findOne({ ...signed, effectiveAt: { $gt: now },
      $expr: { $or: [{ $eq: [{ $ifNull: ['$endsAt', null] }, null] }, { $gt: ['$endsAt', '$effectiveAt'] }] } })
      .sort({ effectiveAt: 1, version: -1 }).maxTimeMS(5000).session(session ?? null).lean();
    if (!contract && required) fail('CONTRACT_REQUIRED', 'A verified signed current or upcoming contract is required', 409);
    return contract ? { employmentType: contract.employmentType, weeklyMinutes: weeklyMinutesOf(contract),
      shopHoursAllowed: contract.employmentType === 'FULL_TIME' && Boolean(await hasGroomingSkill(sitterId, session)),
      effectiveAt: contract.effectiveAt.toISOString(),
      endsAt: contract.endsAt?.toISOString() ?? null, state: contract.effectiveAt > now ? 'UPCOMING' : 'ACTIVE' } : null;
  }
  async function hasGroomingSkill(sitterId, session) {
    const capability = await col('aisitterprofiles').findOne({ userId: oid(sitterId), active: true },
      { session, projection: { serviceIds: 1 } });
    const serviceIds = (capability?.serviceIds ?? []).filter(value => Types.ObjectId.isValid(value)).map(value => oid(String(value)));
    return serviceIds.length && await col('services').findOne({
      _id: { $in: serviceIds }, 'presentation.locations': 'FACILITY', 'presentation.category': { $in: GROOMING_CATEGORIES }
    }, { session, projection: { _id: 1 } });
  }
  async function runGuard({ sitterId, authEpoch }, work) {
    await assertEmployeeSchedulingStorage(connection);
    for (let attempt = 0; ; attempt++) {
      try { return await uow.run(async session => { await employeeGuard(sitterId, session, authEpoch); return work(session); }); }
      catch (error) { if (error.code !== 11000 || attempt >= 3) throw error; }
    }
  }
  async function ensure(sitterId, session) {
    await models.EmployeeAvailability.updateOne({ _id: sitterId }, { $setOnInsert: { zone: 'Asia/Ho_Chi_Minh',
      workingWindows: [], areas: [], dayOffDates: [], state: 'ACTIVE', version: 0 } }, { upsert: true, session });
  }
  const find = (sitterId, session) => models.EmployeeAvailability.findById(sitterId).session(session ?? null).lean();
  async function revisionAt(sitterId, date, session) {
    return models.EmployeeAvailabilityRevision.findOne({ sitterId, effectiveFrom: { $lte: date } })
      .sort({ effectiveFrom: -1, version: -1 }).session(session ?? null).lean();
  }
  async function assignments(sitterId, from, session) {
    const rows = await col('visits').find({ sitterId: oid(sitterId), state: { $in: ACTIVE_VISITS }, endAt: { $gt: from } }, { session })
      .sort({ startAt: 1 }).limit(201).toArray();
    if (rows.length > 200) fail('CONFIRMED_VISIT_CONFLICT', 'Staff review required for a large schedule', 409);
    return rows.concat(await groomingOccupancy({ connection, sitterIds: [sitterId], from, session }));
  }
  const commandId = (sitterId, key, kind = 'availability') => digest([sitterId, kind, key]);
  const availabilityRepository = {
    findBySitterId: ({ sitterId, transaction }) => find(sitterId, transaction),
    listCalendar: createCalendarReader({ connection, Availability: models.EmployeeAvailability, Revision: models.EmployeeAvailabilityRevision }),
    findCommand: ({ sitterId, idempotencyKey, transaction }) => models.EmployeeScheduleCommand.findById(commandId(sitterId, idempotencyKey)).session(transaction).lean(),
    createIfAbsent: ({ sitterId, transaction }) => ensure(sitterId, transaction),
    async replaceIfVersion({ sitterId, expectedVersion, patch, transaction }) {
      const effective = new Date(Math.max(Date.parse(`${patch.effectiveFrom}T00:00:00+07:00`), clock()));
      const contract = await contractAt(sitterId, effective, effective, transaction);
      if (patch.workingWindows.some(window => window.workLocation === 'SHOP')) {
        if (contract.employmentType !== 'FULL_TIME' || !contract.verifiedBy) {
          throw new AppError(409, 'CONTRACT_REQUIRED', 'A verified full-time contract is required to register shop hours',
            { reasonCode: 'FULL_TIME_REQUIRED' });
        }
        const groomingSkill = await hasGroomingSkill(sitterId, transaction);
        if (!groomingSkill) fail('SERVICE_CAPABILITY_REQUIRED', 'Verified shop grooming capability is required', 409);
      }
      assertWorkingHourCaps(patch.workingWindows, weeklyMinutesOf(contract));
      const current = await find(sitterId, transaction);
      if (current.effectiveFrom && patch.effectiveFrom < current.effectiveFrom) fail('VERSION_CONFLICT', 'Reload and resolve the future schedule before editing an earlier date', 409);
      // Area changes apply immediately, even when the weekly revision starts later.
      // Validate both changes under the same employee guard and commit them together.
      if (patch.areas !== undefined) {
        const unchanged = JSON.stringify([...(current.areas ?? [])].sort()) === JSON.stringify(patch.areas);
        if (!unchanged) {
          if (catalog) await catalog.lock(transaction);
          const allAreas = await getCoverageAreas({ all: true, session: transaction });
          const selected = normalizeSelection(patch.areas, allAreas, MAX_SITTER_WORK_AREA_CODES);
          if (selected.some(code => !allAreas.some(row => row.code === code && (row.enabled !== false || current.areas.includes(code)))))
            fail('WORK_AREA_CLOSED', 'Area closed for registration', 409);
          const rows = await assignments(sitterId, new Date(clock()), transaction);
          if (rows.some(row => row.workLocation !== 'SHOP' && !workAreaKeys(row.areaCode, allAreas).some(code => selected.includes(code))))
            fail('CONFIRMED_VISIT_CONFLICT', 'Staff must review assigned work before removing its area', 409);
        }
      }
      const result = await models.EmployeeAvailability.findOneAndUpdate({ _id: sitterId, version: expectedVersion },
        { $set: patch, $inc: { version: 1 } }, { session: transaction, returnDocument: 'after' }).lean();
      if (result) await models.EmployeeAvailabilityRevision.create([{ sitterId, effectiveFrom: patch.effectiveFrom,
        workingWindows: patch.workingWindows, version: result.version }], { session: transaction });
      return result;
    },
    async saveCommand({ sitterId, idempotencyKey, fingerprint, result, transaction }) {
      await models.EmployeeScheduleCommand.create([{ _id: commandId(sitterId, idempotencyKey), fingerprint, result, createdAt: new Date(clock()) }], { session: transaction });
      await models.EmployeeScheduleEvent.create([{ type: 'AvailabilityChanged', sitterId, actorId: sitterId, at: new Date(clock()), detail: { version: result.expectedVersion } }], { session: transaction });
    }
  };
  const availability = createSitterAvailabilityService({ availabilityRepository, clock: () => new Date(clock()), withEligibilityGuard: runGuard,
    getRegistrationContract: sitterId => registrationContract(sitterId, null, false),
    assignmentRepository: { async findConflicts({ sitterId, workingWindows, effectiveFrom, transaction }) {
      const rows = await assignments(sitterId, new Date(`${effectiveFrom}T00:00:00+07:00`), transaction);
      const items = rows.filter(row => !windowsCover(workingWindows, row.startAt, row.endAt, row.workLocation ?? 'HOME'));
      return { items: items.slice(0, 50), hasMore: items.length > 50 };
    } } });
  const areas = createSitterWorkAreasService({ listCoverageAreas: () => getCoverageAreas({ all: true }), getSitterAvailability: find,
    getRegistrationContract: sitterId => registrationContract(sitterId, null, false),
    replaceSitterAreas: input => runGuard(input, async session => {
      const { sitterId, expectedVersion, idempotencyKey, areas } = input, key = commandId(sitterId, idempotencyKey, 'areas'), fingerprint = digest({ areas, expectedVersion });
      const previous = await models.EmployeeScheduleCommand.findById(key).session(session).lean();
      if (previous) { if (previous.fingerprint !== fingerprint) fail('IDEMPOTENCY_CONFLICT', 'Operation key already used', 409); return previous.result; }
      await registrationContract(sitterId, session); await ensure(sitterId, session);
      const current = await find(sitterId, session);
      if (current.version !== expectedVersion) fail('VERSION_CONFLICT', 'Schedule changed; reload', 409);
      const rows = await assignments(sitterId, new Date(clock()), session);
      if (catalog) await catalog.lock(session);
      const allAreas = await getCoverageAreas({ all: true, session });
      if (areas.some(code => !allAreas.some(row => row.code === code && (row.enabled !== false || current.areas.includes(code))))) fail('WORK_AREA_CLOSED', 'Area closed for registration', 409);
      if (rows.some(row => row.workLocation !== 'SHOP' && !workAreaKeys(row.areaCode, allAreas).some(code => areas.includes(code)))) fail('CONFIRMED_VISIT_CONFLICT', 'Staff must review assigned work before removing its area', 409);
      const result = await models.EmployeeAvailability.findOneAndUpdate({ _id: sitterId, version: expectedVersion },
        { $set: { areas }, $inc: { version: 1 } }, { session, returnDocument: 'after' }).lean();
      await models.EmployeeScheduleCommand.create([{ _id: key, fingerprint, result, createdAt: new Date(clock()) }], { session });
      await models.EmployeeScheduleEvent.create([{ type: 'WorkAreasChanged', sitterId, actorId: sitterId, at: new Date(clock()), detail: { areas } }], { session });
      return result;
    }) });
  // allowStarted is only for staff replacing the sitter of a visit that has not ended; invitations and automatic dispatch never set it.
  async function eligible(sitterId, visit, session, { requireOrigin = false, excludeVisitIds = [], proposedVisits = [], allowStarted = false, allowOutsideWorkingHours = false } = {}) {
    const start = new Date(visit.startAt), end = new Date(visit.endAt), date = schedulingDate(start);
    if ((allowStarted ? end <= new Date(clock()) : start <= new Date(clock())) || end <= start || end - start > 480 * 60000) fail('SHIFT_REVIEW_REQUIRED', 'Future care shifts must not exceed eight hours', 409);
    const contract = await contractAt(sitterId, start, end, session), record = await find(sitterId, session);
    const capabilityFilter = { userId: oid(sitterId), active: true };
    const capability = session
      ? await col('aisitterprofiles').findOneAndUpdate(capabilityFilter, { $inc: { schedulingGuardVersion: 1 } }, { session, returnDocument: 'after' })
      : await col('aisitterprofiles').findOne(capabilityFilter);
    if (!capability || !capability.serviceIds?.some(value => String(value) === String(visit.serviceId)))
      fail('SERVICE_CAPABILITY_REQUIRED', 'Staff verified service capability required', 409);
    const pets = visit.snapshots?.pets;
    if (!Array.isArray(pets) || !pets.length || pets.length > capability.maxPets || pets.some(pet =>
      !capability.species?.includes(pet.species) || !Number.isFinite(pet.weightKg) || pet.weightKg > capability.maxWeightKg ||
      !Array.isArray(pet.traits) || pet.traits.some(trait => !capability.allowedTraits?.includes(trait))))
      fail('PET_CAPABILITY_MISMATCH', 'Employee capability does not cover the pets on this visit', 409);
    if (catalog) await catalog.assertOpen(visit.areaCode, session);
    const currentAreas = await getCoverageAreas({ session });
    if (!workAreaKeys(visit.areaCode, currentAreas).some(code => record?.areas.includes(code))) fail('WORK_AREA_MISMATCH', 'Visit is outside registered work areas', 409);
    const offDates = [...(record?.dayOffDates ?? []), ...(capability.dayOffDates ?? [])];
    if (offDates.some(day => day >= date && day <= schedulingDate(new Date(end.getTime() - 1))))
      fail('DAY_OFF', 'Employee has approved time off', 409);
    if (await col('aischeduleblocks').findOne({ sitterId: oid(sitterId), startAt: { $lt: end }, endAt: { $gt: start },
      $or: [{ state: 'CONFIRMED' }, { state: 'HOLD', holdExpiresAt: { $gt: new Date(clock()) } }] }, { session }))
      fail('SLOT_UNAVAILABLE', 'Employee has another confirmed schedule block', 409);
    const revision = await revisionAt(sitterId, date, session);
    let workingHoursCovered = windowsCover(revision?.workingWindows, start, end);
    const mayInviteOutsideWorkingHours = allowOutsideWorkingHours && contract.employmentType === 'FULL_TIME';
    if (!workingHoursCovered && !mayInviteOutsideWorkingHours) fail('OUTSIDE_WORKING_HOURS', 'Visit is outside registered shifts', 409);
    const lastDate = schedulingDate(new Date(end.getTime() - 1));
    if (lastDate !== date) {
      const next = await revisionAt(sitterId, lastDate, session);
      if (next?.version !== revision?.version && !windowsCover(next?.workingWindows, new Date(`${lastDate}T00:00:00+07:00`), end)) {
        if (!mayInviteOutsideWorkingHours) fail('OUTSIDE_WORKING_HOURS', 'Shift crosses an availability change', 409);
        // A crossing availability revision never qualifies for direct assignment.
        workingHoursCovered = false;
      }
    }
    const week = schedulingWeekStart(start), until = new Date(schedulingWeekStart(new Date(end.getTime() - 1)).getTime() + 7 * DAY);
    const loadFrom = new Date(week.getTime() - DAY), loadUntil = new Date(until.getTime() + DAY);
    const rows = await col('visits').find({ sitterId: oid(sitterId), state: { $in: [...ACTIVE_VISITS, 'COMPLETED'] },
      ...(excludeVisitIds.length ? { _id: { $nin: excludeVisitIds.map(oid) } } : {}),
      startAt: { $lt: loadUntil }, endAt: { $gt: loadFrom } }, { session }).limit(201).toArray();
    for (const proposed of proposedVisits) {
      if (proposed.startAt < loadUntil && proposed.endAt > loadFrom) rows.push(proposed);
    }
    if (rows.length > 200) fail('SHIFT_REVIEW_REQUIRED', 'Staff schedule review required', 409);
    rows.push(...await groomingOccupancy({ connection, sitterIds: [sitterId], from: new Date(week.getTime() - DAY), to: new Date(until.getTime() + DAY), session }));
    if (rows.some(row => row.startAt < end && row.endAt > start)) fail('SLOT_UNAVAILABLE', 'Employee already has work in this slot', 409);
    const samePlace = (a, b) => a.location === 'FACILITY' && b.location === 'FACILITY'
      ? a.snapshots?.serviceAddress === b.snapshots?.serviceAddress
      : a.addressId && b.addressId && String(a.addressId) === String(b.addressId);
    const neighbours = rows.filter(row => schedulingDate(row.startAt) === date || schedulingDate(new Date(row.endAt.getTime() - 1)) === date);
    const before = neighbours.filter(row => row.endAt <= start).sort((a, b) => b.endAt - a.endAt)[0];
    const after = neighbours.filter(row => row.startAt >= end).sort((a, b) => a.startAt - b.startAt)[0];
    const origin = capability.starts?.find(row => row.localDate === date);
    if (requireOrigin && (!origin?.point?.coordinates || !Number.isFinite(new Date(origin.availableFrom).getTime()) ||
      !Number.isFinite(new Date(origin.availableUntil).getTime()))) fail('DAY_ORIGIN_MISSING', 'Declared daily work origin required for automatic dispatch', 409);
    const departure = before ?? (requireOrigin ? { endAt: new Date(Math.max(clock(), new Date(origin.availableFrom).getTime())), snapshots: { point: origin.point } } : null);
    const finish = after ?? (requireOrigin ? { startAt: new Date(origin.availableUntil), snapshots: { point: origin.point } } : null);
    let adjacentTravelMinutes = 0, verifiedLegs = 0, arrivalTravelMinutes = null, matrix;
    for (const [from, to] of [[departure, visit], [visit, finish]]) {
      if (!from || !to) continue;
      let travel = 0;
      const a = from.snapshots?.point?.coordinates, b = to.snapshots?.point?.coordinates;
      const identicalPoint = a?.length === 2 && b?.length === 2 && a.every((value, index) => value === b[index]);
      if (!samePlace(from, to) && !identicalPoint) {
        if (!a || !b) fail('TRAVEL_REVIEW_REQUIRED', 'Confirmed route evidence required between work locations', 409);
        let route;
        if (routingProvider) {
          try {
            matrix ??= await cachedMatrix({ points: [departure, visit, finish].flatMap(row => row?.snapshots?.point?.coordinates ? [row.snapshots.point.coordinates] : []),
              Routing: matchingModels(connection).RoutingMatrixCache, provider: routingProvider, clock });
            route = { minutes: matrix(a, b) };
          } catch (error) {
            if (!['ROUTING_UNAVAILABLE', 'ROUTING_LIMIT'].includes(error.code)) throw error;
            fail('TRAVEL_REVIEW_REQUIRED', 'Routing provider must verify travel before dispatch', 409);
          }
        } else route = await col('airoutingmatrixes').findOne({ key: edgeKey(a, b), source: 'OSRM_STATIC_ROAD_ETA',
          recordedAt: { $lte: new Date(clock()) }, expiresAt: { $gt: new Date(clock()) } }, { session });
        if (!route || !Number.isFinite(route.minutes) || route.minutes < 0 || route.minutes > SCHEDULE_RULES.maxLegMinutes)
          fail('TRAVEL_REVIEW_REQUIRED', 'Current route evidence required between work locations', 409);
        travel = Math.ceil(route.minutes) + Math.max(SCHEDULE_RULES.travelBufferMinutes, Math.ceil(route.minutes * SCHEDULE_RULES.travelBufferRatio));
      }
      const handover = samePlace(from, to) || identicalPoint || from === departure && !before ? 0 : SCHEDULE_RULES.handoverMinutes;
      if (new Date(from.endAt).getTime() + (travel + handover) * 60000 > new Date(to.startAt).getTime())
        fail('TRAVEL_TIME_CONFLICT', 'Not enough time to travel and hand over between visits', 409);
      adjacentTravelMinutes += travel; verifiedLegs++;
      if (to === visit) arrivalTravelMinutes = travel;
    }
    const all = [...rows, { startAt: start, endAt: end }];
    for (let at = week.getTime(); at < until.getTime(); at += 7 * DAY)
      if (occupiedMinutes(all, at, at + 7 * DAY) > contract.weeklyMinutes) fail('CONTRACT_HOURS_EXCEEDED', 'Contract weekly hours exceeded', 409);
    for (let at = Date.parse(`${date}T00:00:00+07:00`); at < end.getTime(); at += DAY)
      if (occupiedMinutes(all, at, at + DAY) > 480) fail('CONTRACT_HOURS_EXCEEDED', 'Eight ordinary work hours per day exceeded', 409);
    return { eligible: true, workingHoursCovered, arrivalTravelMinutes, adjacentTravelMinutes: verifiedLegs ? adjacentTravelMinutes : null,
      routingSource: routingProvider?.source ?? 'OSRM_STATIC_ROAD_ETA', weeklyWorkMinutes: occupiedMinutes(rows, week, until) };
  }
  return { models, payroll, uow, col, availability, areas, employeeGuard, eligible, runGuard, find, contractAt, registrationContract,
    coverageAreas, getCoverageAreas, areaKeys: async code => { if (catalog) await catalog.assertOpen(code); return workAreaKeys(code, await getCoverageAreas()); } };
}
