import { Types } from 'mongoose';
import { AppError } from '../../utils/app-error.js';
import { digest } from '../../validators/pet-care.validator.js';
import { releaseAssignedVisitForHandover } from './visit-withdrawal.service.js';
import { createSchedulingNotifications } from '../notifications/scheduling-notifications.service.js';
import { payrollModels } from '../../models/payroll.model.js';
import { groomingCheckedIn, groomingPetForSitter } from './day-off-request.repository.js';
import { getDayOffServiceDate } from '../day-off-request.service.js';
import { fixtureOperatorFilter, isFixtureAccount, isFixtureKey } from '../fixture-isolation.service.js';

const STATES = ['PENDING', 'APPROVED', 'REJECTED', 'WITHDRAWN'];
const MAX_DAYS = 3660;
const objectId = id => new Types.ObjectId(String(id));
const isVersion = value => Number.isSafeInteger(value) && value >= 0;
const isKey = value => typeof value === 'string' && /^[A-Za-z0-9_:-]{8,128}$/.test(value);
const visitSnapshot = visit => ({ visitId: String(visit._id), startAt: visit.startAt,
  endAt: visit.endAt, serviceName: visit.snapshots?.serviceName ?? 'Chăm sóc', version: visit.version });
const nearTerm = ({ visits, grooming }, sitterId, at) => visits.some(visit => visit.checkInAt ||
  visit.state === 'IN_PROGRESS' || +visit.startAt - at < 12 * 3600000) ||
  grooming.some(row => groomingCheckedIn(row, sitterId) || +row.slot.startAt - at < 12 * 3600000);
const impactVersion = ({ visits, grooming }) => digest([
  visits.map(visit => [String(visit._id), visit.version, +visit.startAt, +visit.endAt, visit.state, Boolean(visit.checkInAt)]),
  grooming.map(row => [String(row._id), row.version ?? 0, +row.slot.startAt, +row.slot.endAt, row.status,
    row.pets.map(pet => [String(pet._id), pet.status, String(pet.assignedSitterId ?? ''), String(pet.reservedSitterId ?? '')])])
]);
const visitProjection = { _id: 1, startAt: 1, endAt: 1, state: 1, sitterId: 1, checkInAt: 1,
  'snapshots.serviceName': 1, handoverRequired: 1, handoverAccepted: 1, handoverAcceptedAt: 1, handoverAcceptedBy: 1 };

function handoverState(visit, originalSitterId) {
  if (!visit) return 'UNKNOWN';
  if (['CANCELLED', 'PAYMENT_EXPIRED'].includes(visit.state)) return 'CANCELLED';
  if (!visit.sitterId) return 'AWAITING_REPLACEMENT';
  if (String(visit.sitterId) === originalSitterId) return 'ORIGINAL_SITTER';
  if (visit.handoverAccepted === true && String(visit.handoverAcceptedBy) === String(visit.sitterId)) return 'CONFIRMED';
  return visit.handoverRequired === true ? 'AWAITING_HANDOVER' : 'UNKNOWN';
}

function daysBetween(first, last) {
  const result = [];
  let at = Date.parse(first + 'T00:00:00+07:00');
  const end = Date.parse(last + 'T00:00:00+07:00');
  for (; at <= end && result.length <= MAX_DAYS; at += 86400000)
    result.push(new Date(at + 7 * 3600000).toISOString().slice(0, 10));
  if (result.length > MAX_DAYS) throw new AppError(422, 'VALIDATION_FAILED', 'Date range too long');
  return result;
}

export function createDayOffReviewService({ repository, connection, requeue, clock = Date.now }) {
  const { requests, availability, models, col, uow, employeeGuard, registrationContract, impacted, requestView, now } = repository;
  const commands = models.EmployeeScheduleCommand;

  async function staffActor(actor, session) {
    if (!Types.ObjectId.isValid(actor?.userId) || !actor.roles?.some(role => ['STAFF', 'ADMIN'].includes(role)) ||
      actor.state !== 'ACTIVE') throw new AppError(403, 'FORBIDDEN', 'Staff or Admin required');
    const user = await col('users').findOneAndUpdate({ _id: objectId(actor.userId), state: 'ACTIVE',
      roles: { $in: ['STAFF', 'ADMIN'] }, synthetic: { $ne: true },
      ...(actor.authEpoch === undefined ? {} : { authEpoch: actor.authEpoch }) },
    { $inc: { schedulingGuardVersion: 1 } }, { session, returnDocument: 'after' });
    if (!user) throw new AppError(403, 'FORBIDDEN', 'Staff or Admin required');
  }

  async function notification(type, request, staffId, session, extra = {}) {
    const eventId = digest([type, String(request._id)]);
    const base = { eventId, eventType: type, channel: 'IN_APP', createdAt: now(), readAt: null };
    const staffMessage = type === 'DayOffRequested' ? 'Có đơn xin nghỉ mới cần xét duyệt.'
      : type === 'DayOffWithdrawn' ? 'Pet Sitter đã rút đơn nghỉ đang chờ duyệt.'
        : 'Một đơn nghỉ đã được duyệt. Hãy kiểm tra các visit và lịch grooming bị ảnh hưởng.';
    const isStaffEvent = ['DayOffRequested', 'DayOffApproved', 'DayOffWithdrawn'].includes(type);
    const fixtureOnly = isStaffEvent && (isFixtureKey(request.fixtureKey)
      || await isFixtureAccount({ db: { collection: col } }, request.sitterId, { session }));
    const recipients = isStaffEvent
      ? await col('users').find({ state: 'ACTIVE', roles: { $in: ['STAFF', 'ADMIN'] }, ...fixtureOperatorFilter({ fixtureOnly }) },
        { session, projection: { _id: 1, roles: 1 } }).limit(500).toArray() : [];
    const notices = recipients.map(user => ({ recipientId: String(user._id), role: user.roles.includes('ADMIN') ? 'ADMIN' : 'STAFF',
      title: type === 'DayOffRequested' ? 'Đơn xin nghỉ mới' : 'Lịch làm việc thay đổi',
      message: staffMessage, deepLink: '/staff/day-off-requests' }));
    if (type !== 'DayOffRequested') notices.push({ recipientId: request.sitterId, role: 'PET_SITTER',
      title: type === 'DayOffApproved' ? 'Đơn nghỉ đã được duyệt' : type === 'DayOffWithdrawn' ? 'Đã rút đơn nghỉ' : 'Đơn nghỉ bị từ chối',
      message: type === 'DayOffApproved' ? 'Đơn xin nghỉ của bạn đã được phê duyệt.'
        : type === 'DayOffWithdrawn' ? 'Đơn nghỉ đã được rút; lịch làm việc không thay đổi.'
          : 'Đơn nghỉ đã bị từ chối. Vui lòng xem ghi chú của Staff.',
      deepLink: '/sitter/day-off' });
    for (const recipient of notices) {
      await col('notifications').updateOne({ _id: digest([eventId, recipient.recipientId, recipient.role]) },
        { $setOnInsert: { ...base, ...recipient, metadata: { dayOffRequestId: String(request._id), ...extra } } },
        { session, upsert: true });
    }
    await models.EmployeeScheduleEvent.create([{ type, sitterId: request.sitterId,
      actorId: staffId ?? request.requestedBy, at: now(),
      detail: { requestId: String(request._id), ...extra } }], { session });
  }

  async function list(actor, state = 'PENDING') {
    if (!STATES.includes(state)) throw new AppError(422, 'VALIDATION_FAILED', 'Invalid day-off state');
    if (!actor?.roles?.some(role => ['STAFF', 'ADMIN'].includes(role)) || actor.state !== 'ACTIVE')
      throw new AppError(403, 'FORBIDDEN', 'Staff or Admin required');
    const [rows, counts] = await Promise.all([
      requests.find({ state }).sort({ startDate: 1, _id: 1 }).limit(100).lean(),
      requests.aggregate([{ $group: { _id: '$state', count: { $sum: 1 } } }])
    ]);
    const users = rows.length ? await col('users').find({ _id: { $in: rows.map(row => objectId(row.sitterId)) } },
      { projection: { displayName: 1 } }).toArray() : [];
    const names = new Map(users.map(user => [String(user._id), user.displayName ?? 'Pet Sitter']));
    const contracts = rows.length ? await payrollModels(connection).EmploymentContract.find({
      employeeId: { $in: rows.map(row => objectId(row.sitterId)) }, supersededAt: null
    }).sort({ effectiveAt: -1 }).limit(200).lean() : [];
    const types = new Map();
    for (const contract of contracts ?? []) {
      const key = String(contract.employeeId);
      if (!types.has(key)) types.set(key, contract.employmentType);
    }
    return { items: rows.map(row => ({ ...requestView(row), sitterName: names.get(row.sitterId) ?? 'Pet Sitter',
      contractType: types.get(row.sitterId) ?? null })),
    counts: Object.fromEntries(STATES.map(key => [key, counts.find(row => row._id === key)?.count ?? 0])),
    limited: rows.length === 100 };
  }

  async function detail(actor, requestId) {
    if (!Types.ObjectId.isValid(requestId)) throw new AppError(422, 'VALIDATION_FAILED', 'Invalid request ID');
    if (!actor?.roles?.some(role => ['STAFF', 'ADMIN'].includes(role)) || actor.state !== 'ACTIVE')
      throw new AppError(403, 'FORBIDDEN', 'Staff or Admin required');
    const row = await requests.findById(requestId).lean();
    if (!row) throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Day-off request not found');
    const [impact, sitter, schedule] = await Promise.all([
      row.state === 'APPROVED' ? Promise.resolve({ visits: [], grooming: [] }) : impacted(row.sitterId, row.startDate, row.endDate, null),
      col('users').findOne({ _id: objectId(row.sitterId) }, { projection: { displayName: 1 } }),
      availability.findById(row.sitterId).select('version').lean()
    ]);
    let visitHistory = row.state === 'APPROVED' ? row.visitImpact : impact.visits.map(visitSnapshot);
    let legacyVisitHistory = false;
    if (row.state === 'APPROVED' && !Array.isArray(visitHistory)) {
      // Old approvals already recorded the exact released visit IDs in the audit event.
      const events = await models.EmployeeScheduleEvent.find({ type: 'VisitWithdrawn', sitterId: row.sitterId,
        'detail.requestId': String(row._id), 'detail.reasonCode': 'DAY_OFF_APPROVED' })
        .select('visitId').sort({ at: 1, _id: 1 }).limit(101).maxTimeMS(5000).lean();
      visitHistory = [...new Set(events.map(event => event.visitId).filter(id => Types.ObjectId.isValid(id)))]
        .slice(0, 100).map(visitId => ({ visitId }));
      legacyVisitHistory = true;
    }
    const currentVisits = visitHistory.length ? await col('visits').find({
      _id: { $in: visitHistory.map(item => objectId(item.visitId)) }
    }, { projection: visitProjection, maxTimeMS: 5000 }).toArray() : [];
    const visitById = new Map(currentVisits.map(visit => [String(visit._id), visit]));
    const snapshots = row.state === 'APPROVED' ? row.groomingImpact ?? [] : [];
    const historical = snapshots.length ? await col('groomingappointments').find({
      _id: { $in: snapshots.map(item => objectId(item.appointmentId)) }
    }, { projection: { code: 1, slot: 1, status: 1, checkIn: 1, pets: 1, pickup: 1, version: 1 } }).toArray() : [];
    const recorded = new Map(snapshots.map(item => [item.appointmentId, new Set(item.petIds)]));
    const grooming = row.state === 'APPROVED' ? historical : impact.grooming;
    const replacementIds = [...new Set([...currentVisits.map(visit => visit.sitterId),
      ...grooming.flatMap(appointment => appointment.pets.map(pet => pet.assignedSitterId))]
      .filter(id => Types.ObjectId.isValid(id) && String(id) !== row.sitterId).map(String))];
    const replacementUsers = replacementIds.length ? await col('users').find({ _id: { $in: replacementIds.map(objectId) } },
      { projection: { displayName: 1 } }).toArray() : [];
    const names = new Map(replacementUsers.map(user => [String(user._id), user.displayName ?? 'Pet Sitter']));
    const replacementName = id => id && String(id) !== row.sitterId ? names.get(String(id)) ?? 'Pet Sitter (chưa có tên)' : null;
    return { ...requestView(row), sitterName: sitter?.displayName ?? 'Pet Sitter',
      availabilityVersion: schedule?.version ?? null, impactVersion: impactVersion(impact), legacyVisitHistory,
      visits: visitHistory.map(item => {
        const visit = visitById.get(item.visitId);
        return { id: item.visitId, startAt: item.startAt ?? visit?.startAt ?? null,
          endAt: item.endAt ?? visit?.endAt ?? null, serviceName: item.serviceName ?? visit?.snapshots?.serviceName ?? 'Chăm sóc',
          currentStartAt: visit?.startAt ?? null, currentEndAt: visit?.endAt ?? null, state: visit?.state ?? null,
          checkedIn: Boolean(visit?.checkInAt) || visit?.state === 'IN_PROGRESS',
          replacementSitterName: replacementName(visit?.sitterId),
          handoverStatus: row.state === 'APPROVED' ? handoverState(visit, row.sitterId) : null,
          handoverAcceptedAt: handoverState(visit, row.sitterId) === 'CONFIRMED' ? visit.handoverAcceptedAt : null };
      }),
    grooming: grooming.map(appointment => ({ id: String(appointment._id), code: appointment.code,
      startAt: appointment.slot.startAt, checkedIn: groomingCheckedIn(appointment, row.sitterId),
      version: appointment.version ?? 0, hasPickup: Boolean(appointment.pickup),
      affectedPets: appointment.pets.filter(pet =>
        recorded.has(String(appointment._id)) ? recorded.get(String(appointment._id)).has(String(pet._id))
          : groomingPetForSitter(pet, row.sitterId))
        .map(pet => ({ id: String(pet._id), name: pet.petSnapshot?.name ?? 'Thú cưng',
          status: pet.status, assignedSitterId: pet.assignedSitterId ? String(pet.assignedSitterId) : null,
          replacementSitterName: replacementName(pet.assignedSitterId) })) })),
    withdrawalRequired: row.state === 'PENDING' && nearTerm(impact, row.sitterId, +now()),
    serverNow: now() };
  }

  async function decide(actor, requestId, action, input = {}, key) {
    if (!input || typeof input !== 'object' || Array.isArray(input))
      throw new AppError(422, 'VALIDATION_FAILED', 'Invalid decision');
    const { staffNote = '', expectedVersion, expectedAvailabilityVersion, expectedImpactVersion } = input;
    const withdrawing = action === 'WITHDRAWN';
    const allowed = withdrawing ? ['expectedVersion'] : ['staffNote', 'expectedVersion', 'expectedAvailabilityVersion', 'expectedImpactVersion'];
    if (!Types.ObjectId.isValid(requestId) || !['APPROVED', 'REJECTED', 'WITHDRAWN'].includes(action) ||
      Object.keys(input).some(field => !allowed.includes(field)) ||
      !isVersion(expectedVersion) || !isKey(key) || (!withdrawing && !isVersion(expectedAvailabilityVersion)) ||
      (action === 'APPROVED' && (typeof expectedImpactVersion !== 'string' || !/^[a-f0-9]{64}$/.test(expectedImpactVersion))))
      throw new AppError(422, 'VALIDATION_FAILED', 'Invalid decision');
    if (typeof staffNote !== 'string' || staffNote.trim().length > 1000 ||
      (action === 'REJECTED' && !staffNote.trim())) throw new AppError(422, 'VALIDATION_FAILED', 'Staff note is required for rejection');
    if (withdrawing && (!actor?.roles?.includes('PET_SITTER') || actor.state !== 'ACTIVE'))
      throw new AppError(403, 'FORBIDDEN', 'Active Pet Sitter required');
    const commandId = digest([actor?.userId, 'DAY_OFF_DECISION', key]);
    const fingerprint = digest([requestId, action, staffNote.trim(), expectedVersion, expectedAvailabilityVersion ?? null, expectedImpactVersion ?? null]);
    const result = await uow.run(async session => {
      if (withdrawing) await employeeGuard(actor.userId, session, actor.authEpoch);
      else await staffActor(actor, session);
      const request = await requests.findById(requestId).session(session).lean();
      if (!request || (withdrawing && request.sitterId !== actor.userId))
        throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Day-off request not found');
      const previous = await commands.findById(commandId).session(session).lean();
      if (previous) {
        if (previous.fingerprint !== fingerprint) throw new AppError(409, 'IDEMPOTENCY_CONFLICT', 'Action key already used');
        return { response: previous.result, requeueTargets: [] };
      }
      if (request.state !== 'PENDING') throw new AppError(409, 'INVALID_STATE', 'Request already decided');
      if ((request.version ?? 0) !== expectedVersion) throw new AppError(409, 'VERSION_CONFLICT', 'Request changed');
      const targets = [];
      let groomCount = 0, groomingImpact = [], visitImpact = [];
      if (!withdrawing) {
        if (action === 'APPROVED') await employeeGuard(request.sitterId, session);
        else {
          // Serialize the version check with schedule writers without requiring an active contract to reject.
          await payrollModels(connection).PayrollMonthGuard.findOneAndUpdate(
            { _id: 'employee:' + request.sitterId }, { $inc: { version: 1 } }, { upsert: true, session });
          await col('users').updateOne({ _id: objectId(request.sitterId) }, { $inc: { schedulingGuardVersion: 1 } }, { session });
          await col('sitterstatuses').updateOne({ userId: objectId(request.sitterId) }, { $inc: { schedulingGuardVersion: 1 } }, { session });
        }
        const schedule = await availability.findById(request.sitterId).session(session).lean();
        if (!schedule || schedule.version !== expectedAvailabilityVersion)
          throw new AppError(409, 'VERSION_CONFLICT', 'Availability changed');
      }
      if (withdrawing) {
        const impact = await impacted(request.sitterId, request.startDate, request.endDate, session);
        if (nearTerm(impact, request.sitterId, +now()))
          throw new AppError(409, 'WITHDRAWAL_REQUIRED', 'Staff must resolve near-term work');
      }
      if (action === 'APPROVED') {
        const contract = await registrationContract(request.sitterId, session);
        if (contract.state !== 'ACTIVE') throw new AppError(409, 'CONTRACT_REQUIRED', 'Active verified contract required');
        if (request.startDate < getDayOffServiceDate(now())) throw new AppError(409, 'INVALID_STATE', 'The requested dates have passed');
        const impact = await impacted(request.sitterId, request.startDate, request.endDate, session);
        const { visits, grooming } = impact;
        if (nearTerm(impact, request.sitterId, +now()))
          throw new AppError(409, 'WITHDRAWAL_REQUIRED',
            'An affected visit or grooming appointment starts within 12 hours or is checked in; Staff must resolve it before approval');
        if (impactVersion(impact) !== expectedImpactVersion) throw new AppError(409, 'VERSION_CONFLICT', 'Affected work changed');
        visitImpact = visits.map(visitSnapshot);
        groomCount = grooming.reduce((count, appointment) => count +
          appointment.pets.filter(pet => groomingPetForSitter(pet, request.sitterId)).length, 0);
        groomingImpact = grooming.map(appointment => ({ appointmentId: String(appointment._id),
          petIds: appointment.pets.filter(pet => groomingPetForSitter(pet, request.sitterId))
            .map(pet => String(pet._id)) }));
        const dates = daysBetween(request.startDate, request.endDate);
        const changed = await availability.updateOne({ _id: request.sitterId, state: 'ACTIVE', version: expectedAvailabilityVersion,
          dayOffDates: { $nin: dates } },
          { $addToSet: { dayOffDates: { $each: dates } }, $inc: { version: 1 } }, { session });
        if (!changed.matchedCount) throw new AppError(409, 'VERSION_CONFLICT', 'Availability changed');
        // GBR-40/45: Leave all spa pets and payments untouched. Staff assigns a
        // qualified replacement at check-in or calls the customer and cancels
        // individual pets manually in the grooming workflow, never in UC-79 approval.
        const notifications = createSchedulingNotifications({ col, clock });
        for (const visit of visits) {
          const released = await releaseAssignedVisitForHandover({
            visits: col('visits'), bookings: col('bookings'), offers: models.EmployeeVisitOffer,
            events: models.EmployeeScheduleEvent, notifications, visit, actorId: actor.userId,
            at: now(), reasonCode: 'DAY_OFF_APPROVED',
            detail: { reasonCode: 'DAY_OFF_APPROVED', requestId: String(request._id) },
            // JOB-02 decides escalation when enabled. Otherwise Staff handles the released visit.
            session, needsStaffReview: !requeue
          });
          if (!released) throw new AppError(409, 'VERSION_CONFLICT', 'Visit changed during approval');
          targets.push(released);
        }
      }
      const decided = await requests.findOneAndUpdate({ _id: request._id, state: 'PENDING', version: request.version ?? 0 },
        { $set: { state: action, decidedBy: actor.userId, decidedAt: now(), staffNote: staffNote.trim(),
          ...(action === 'APPROVED' ? { groomingImpact, visitImpact, affectedVisitCount: visitImpact.length, affectedGroomingCount: groomCount } : {}) },
          $inc: { version: 1 } }, { session, returnDocument: 'after' }).lean();
      if (!decided) throw new AppError(409, 'VERSION_CONFLICT', 'Day-off decision raced');
      await notification(action === 'APPROVED' ? 'DayOffApproved' : withdrawing ? 'DayOffWithdrawn' : 'DayOffRejected', decided, actor.userId, session,
        { affectedVisitCount: targets.length, affectedGroomingCount: groomCount });
      const response = { ...requestView(decided), requeuedVisitCount: targets.length };
      await commands.create([{ _id: commandId, fingerprint, result: response, createdAt: now() }], { session });
      return { response, requeueTargets: targets };
    });
    if (requeue) for (const target of result.requeueTargets)
      await requeue(target.visitId, target.version);
    return result.response;
  }
  return { list, detail, decide, notification };
}
