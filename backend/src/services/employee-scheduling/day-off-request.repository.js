import { Types } from 'mongoose';
import { AppError } from '../../utils/app-error.js';
import { digest } from '../../validators/pet-care.validator.js';
import { getDayOffServiceDate } from '../day-off-request.service.js';
import { fixtureOperatorFilter, isFixtureAccount, isFixtureKey } from '../fixture-isolation.service.js';

const oid = value => new Types.ObjectId(String(value));
const datePattern = /^\d{4}-\d{2}-\d{2}$/;
const projection = { _id: 1, bookingId: 1, sitterId: 1, version: 1, state: 1, checkInAt: 1,
  startAt: 1, endAt: 1, 'snapshots.serviceName': 1 };
export const groomingPetForSitter = (pet, sitterId) => pet.status !== 'CANCELLED_NO_CHARGE'
  && String(pet.assignedSitterId ?? pet.reservedSitterId) === String(sitterId);
export const groomingCheckedIn = (appointment, sitterId) =>
  appointment.status === 'CHECKED_IN' || Boolean(appointment.checkIn?.at) ||
  appointment.pets.some(pet => groomingPetForSitter(pet, sitterId)
    && (['CHECKED_IN', 'IN_PROGRESS', 'READY', 'STOPPED'].includes(pet.status)
      || Boolean(pet.startedAt)));

export function dayOffBounds(startDate, endDate) {
  const validDate = value => {
    if (!datePattern.test(value ?? '')) return false;
    const [year, month, day] = value.split('-').map(Number);
    return new Date(Date.UTC(year, month - 1, day)).toISOString().slice(0, 10) === value;
  };
  if (!validDate(startDate) || !validDate(endDate) || startDate > endDate) {
    throw new AppError(422, 'VALIDATION_FAILED', 'Invalid Vietnam calendar date range');
  }
  const from = new Date(startDate + 'T00:00:00+07:00');
  const until = new Date(new Date(endDate + 'T00:00:00+07:00').getTime() + 86400000);
  if (until - from > 3660 * 86400000) throw new AppError(422, 'VALIDATION_FAILED', 'Date range is too long');
  return { from, until };
}

export function createDayOffRequestRepository({ repository, clock = Date.now }) {
  const { models, col, uow, employeeGuard, runGuard, registrationContract } = repository;
  const { EmployeeDayOffRequest: requests, EmployeeScheduleCommand: commands,
    EmployeeScheduleEvent: events, EmployeeAvailability: availability } = models;
  const now = () => new Date(clock());
  const requestView = row => ({
    id: String(row._id), sitterId: row.sitterId, startDate: row.startDate, endDate: row.endDate,
    reason: row.reason, state: row.state, sentAt: row.sentAt, decidedBy: row.decidedBy ?? null,
    decidedAt: row.decidedAt ?? null, staffNote: row.staffNote ?? null, version: row.version ?? 0,
    affectedVisitCount: row.affectedVisitCount ?? 0, affectedGroomingCount: row.affectedGroomingCount ?? 0
  });
  async function sitterRead(actor) {
    if (!actor?.roles?.includes('PET_SITTER') || actor.state !== 'ACTIVE' || !Types.ObjectId.isValid(actor.userId))
      throw new AppError(403, 'FORBIDDEN', 'Active Pet Sitter required');
    const user = await col('users').findOne({ _id: oid(actor.userId), roles: 'PET_SITTER',
      state: 'ACTIVE', synthetic: { $ne: true }, ...(actor.authEpoch !== undefined ? { authEpoch: actor.authEpoch } : {}) },
    { projection: { _id: 1 } });
    if (!user) throw new AppError(403, 'FORBIDDEN', 'Active Pet Sitter required');
    return actor.userId;
  }
  async function confirmedVisits(sitterId, startDate, endDate, session, limit = 101) {
    const { from, until } = dayOffBounds(startDate, endDate);
    const rows = await col('visits').find({ sitterId: oid(sitterId), state: { $in: ['ASSIGNED', 'IN_PROGRESS'] },
      startAt: { $lt: until }, endAt: { $gt: from } }, { session, projection, maxTimeMS: 5000 })
      .sort({ startAt: 1, _id: 1 }).limit(limit + 1).toArray();
    if (rows.length > limit) throw new AppError(409, 'STAFF_REVIEW_REQUIRED', 'Too many affected visits');
    return rows;
  }
  async function groomingOnDates(sitterId, startDate, endDate, session, limit = 101) {
    const { from, until } = dayOffBounds(startDate, endDate);
    const rows = await col('groomingappointments').find({ status: { $in: ['BOOKED', 'CHECKED_IN'] },
      'slot.startAt': { $lt: until }, 'slot.endAt': { $gt: from },
      pets: { $elemMatch: { $or: [{ reservedSitterId: oid(sitterId) }, { assignedSitterId: oid(sitterId) }],
        status: { $ne: 'CANCELLED_NO_CHARGE' } } } },
    { session, projection: { customerId: 1, code: 1, slot: 1, status: 1, pets: 1, version: 1,
      checkIn: 1, pricing: 1, payment: 1, prepaid: 1, createdChannel: 1, counterPaymentState: 1,
      counterCheckoutId: 1 }, maxTimeMS: 5000 }).sort({ 'slot.startAt': 1, _id: 1 }).limit(limit + 1).toArray();
    if (rows.length > limit) throw new AppError(409, 'STAFF_REVIEW_REQUIRED', 'Too many shop appointments');
    return rows.filter(row => row.pets.some(pet => groomingPetForSitter(pet, sitterId)));
  }
  const commandId = identity => digest([identity.actorRef, identity.operation, identity.resourceRef, identity.key]);
  const servicePort = {
    async runForSitterActor(actor, callback) {
      if (!Types.ObjectId.isValid(actor.userId)) throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Pet Sitter not found');
      return runGuard({ sitterId: actor.userId, authEpoch: actor.authEpoch }, async session => {
        await availability.updateOne({ _id: actor.userId }, { $setOnInsert: { zone: 'Asia/Ho_Chi_Minh',
          workingWindows: [], areas: [], dayOffDates: [], state: 'ACTIVE', version: 0 } }, { upsert: true, session });
        return callback({
          async getIdempotencyResult(identity) {
            const row = await commands.findById(commandId(identity)).session(session).lean();
            return row ? { payloadHash: row.fingerprint, result: row.result } : null;
          },
          async getAvailabilityForSitter(sitterId) {
            const contract = await registrationContract(sitterId, session);
            if (contract.state !== 'ACTIVE') throw new AppError(409, 'CONTRACT_REQUIRED', 'Active verified contract required');
            const row = await availability.findById(sitterId).session(session).lean();
            return row && { sitterId: row._id, version: row.version, dayOffDates: row.dayOffDates ?? [] };
          },
          async findOverlappingDayOffRequests({ sitterId, startDate, endDate }) {
            return !!await requests.exists({ sitterId, state: { $in: ['PENDING', 'APPROVED'] },
              startDate: { $lte: endDate }, endDate: { $gte: startDate } }).session(session);
          },
          async findConfirmedVisitConflicts({ sitterId, startDate, endDate, limit }) {
            const rows = await confirmedVisits(sitterId, startDate, endDate, session, limit);
            return { items: rows.map(row => ({ startAt: row.startAt,
              checkedIn: Boolean(row.checkInAt), state: row.state })), hasMore: false };
          },
          async findGroomingConflicts({ sitterId, startDate, endDate, limit }) {
            const rows = await groomingOnDates(sitterId, startDate, endDate, session, limit);
            return { items: rows.map(row => ({ startAt: row.slot.startAt,
              checkedIn: groomingCheckedIn(row, sitterId) })), hasMore: false };
          },
          async createPendingDayOffRequest({ request, confirmedVisitConflictCount }) {
            const grooming = await groomingOnDates(request.sitterId, request.startDate, request.endDate, session, 100);
            const rows = await requests.create([{ ...request, sentAt: now(), version: 0,
              affectedVisitCount: confirmedVisitConflictCount,
              affectedGroomingCount: grooming.reduce((count, appointment) => count +
                appointment.pets.filter(pet => groomingPetForSitter(pet, request.sitterId)).length, 0) }], { session });
            const fixtureOnly = isFixtureKey(request.fixtureKey)
              || await isFixtureAccount({ db: { collection: col } }, request.sitterId, { session });
            const staff = await col('users').find({ state: 'ACTIVE', roles: { $in: ['STAFF', 'ADMIN'] },
              ...fixtureOperatorFilter({ fixtureOnly }) }, { session, projection: { _id: 1, roles: 1 } }).limit(500).toArray();
            const eventId = digest(['DayOffRequested', String(rows[0]._id)]);
            for (const user of staff) {
              const recipientId = String(user._id), role = user.roles.includes('ADMIN') ? 'ADMIN' : 'STAFF';
              await col('notifications').updateOne({ _id: digest([eventId, recipientId, role]) },
                { $setOnInsert: { eventId, recipientId, role, eventType: 'DayOffRequested',
                  title: 'Đơn xin nghỉ mới', message: 'Có đơn nghỉ của Pet Sitter đang chờ xét duyệt.',
                  channel: 'IN_APP', deepLink: '/staff/day-off-requests',
                  metadata: { dayOffRequestId: String(rows[0]._id) }, createdAt: now(), readAt: null } },
                { session, upsert: true });
            }
            await events.create([{ type: 'DayOffRequested', actorId: request.requestedBy, sitterId: request.sitterId,
              at: now(), detail: { requestId: String(rows[0]._id), startDate: request.startDate, endDate: request.endDate } }], { session });
            return { requestId: String(rows[0]._id) };
          },
          async saveIdempotencyResult({ identity, payloadHash, result }) {
            await commands.create([{ _id: commandId(identity), fingerprint: payloadHash, result, createdAt: now() }], { session });
          }
        }, { sitterId: actor.userId });
      });
    }
  };
  async function mine(actor) {
    const sitterId = await sitterRead(actor);
    const [schedule, rows] = await Promise.all([
      availability.findById(sitterId).select('version').lean(),
      requests.find({ sitterId }).sort({ sentAt: -1, _id: -1 }).limit(100).lean()
    ]);
    return { expectedVersion: schedule?.version ?? 0, requests: rows.map(requestView) };
  }
  async function preview(actor, startDate, endDate) {
    const sitterId = await sitterRead(actor);
    if (startDate < getDayOffServiceDate(now())) throw new AppError(422, 'VALIDATION_FAILED', 'Day off must start today or later');
    const [rows, grooming] = await Promise.all([
      confirmedVisits(sitterId, startDate, endDate, null, 100),
      groomingOnDates(sitterId, startDate, endDate, null, 100)
    ]);
    const current = now();
    return { visits: rows.map(row => ({ id: String(row._id), startAt: row.startAt,
      endAt: row.endAt, serviceName: row.snapshots?.serviceName ?? 'Chăm sóc' })),
    grooming: grooming.map(row => ({ id: String(row._id), code: row.code, startAt: row.slot.startAt,
      endAt: row.slot.endAt, checkedIn: groomingCheckedIn(row, sitterId),
      pets: row.pets.filter(pet => groomingPetForSitter(pet, sitterId)).map(pet => ({
        id: String(pet._id), name: pet.petSnapshot?.name ?? 'Thú cưng', status: pet.status
      })) })),
    withdrawalRequired: rows.some(row => row.checkInAt || row.state === 'IN_PROGRESS' ||
      row.startAt.getTime() - current.getTime() < 12 * 3600000) ||
      grooming.some(row => groomingCheckedIn(row, sitterId) ||
        row.slot.startAt.getTime() - current.getTime() < 12 * 3600000),
    serverNow: current };
  }
  async function impacted(sitterId, startDate, endDate, session) {
    const visits = await confirmedVisits(sitterId, startDate, endDate, session, 100);
    const grooming = await groomingOnDates(sitterId, startDate, endDate, session, 100);
    return { visits, grooming };
  }
  return { servicePort, mine, preview, impacted, requestView, requests, availability,
    models, col, uow, employeeGuard, registrationContract, now, oid };
}
