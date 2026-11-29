import { Types } from 'mongoose';
import { AppError } from '../../utils/app-error.js';
import { digest } from '../../validators/pet-care.validator.js';
import { releaseAssignedVisitForHandover } from './visit-withdrawal.service.js';
import { createSchedulingNotifications } from '../notifications/scheduling-notifications.service.js';
import { createShopShiftSource } from '../grooming/shop-shift-source.service.js';
import { payrollModels } from '../../models/payroll.model.js';

const STATES = ['PENDING', 'APPROVED', 'REJECTED'];
const MAX_DAYS = 3660;
const objectId = id => new Types.ObjectId(String(id));

function daysBetween(first, last) {
  const result = [];
  let at = Date.parse(first + 'T00:00:00+07:00');
  const end = Date.parse(last + 'T00:00:00+07:00');
  for (; at <= end && result.length <= MAX_DAYS; at += 86400000)
    result.push(new Date(at + 7 * 3600000).toISOString().slice(0, 10));
  if (result.length > MAX_DAYS) throw new AppError(422, 'VALIDATION_FAILED', 'Date range too long');
  return result;
}

export function createDayOffReviewService({ repository, connection, dispatch, clock = Date.now }) {
  const { requests, availability, models, col, uow, employeeGuard, impacted, requestView, now } = repository;
  const shop = createShopShiftSource({ connection, clock });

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
      : 'Một đơn nghỉ đã được duyệt. Hãy kiểm tra các visit và lịch grooming bị ảnh hưởng.';
    const recipients = type === 'DayOffRequested' || type === 'DayOffApproved'
      ? await col('users').find({ state: 'ACTIVE', roles: { $in: ['STAFF', 'ADMIN'] }, synthetic: { $ne: true } },
        { session, projection: { _id: 1, roles: 1 } }).limit(500).toArray() : [];
    const notices = recipients.map(user => ({ recipientId: String(user._id), role: user.roles.includes('ADMIN') ? 'ADMIN' : 'STAFF',
      title: type === 'DayOffRequested' ? 'Đơn xin nghỉ mới' : 'Lịch làm việc thay đổi',
      message: staffMessage, deepLink: '/staff/day-off-requests' }));
    if (type !== 'DayOffRequested') notices.push({ recipientId: request.sitterId, role: 'PET_SITTER',
      title: type === 'DayOffApproved' ? 'Đơn nghỉ đã được duyệt' : 'Đơn nghỉ bị từ chối',
      message: type === 'DayOffApproved' ? 'Đơn xin nghỉ của bạn đã được phê duyệt.'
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
    const { visits, grooming } = await impacted(row.sitterId, row.startDate, row.endDate, null);
    return { ...requestView(row), visits: visits.map(visit => ({ id: String(visit._id), startAt: visit.startAt,
      endAt: visit.endAt, serviceName: visit.snapshots?.serviceName ?? 'Chăm sóc' })),
    grooming: grooming.map(appointment => ({ id: String(appointment._id), code: appointment.code,
      startAt: appointment.slot.startAt, affectedPets: appointment.pets.filter(pet => String(pet.reservedSitterId) === row.sitterId)
        .map(pet => ({ name: pet.petSnapshot?.name ?? 'Thú cưng', status: pet.status })) })) };
  }

  async function groomReassign(request, grooming, session, staffId) {
    let reassigned = 0, cancelled = 0;
    for (const appointment of grooming) {
      if (appointment.status !== 'BOOKED')
        throw new AppError(409, 'GROOMING_REVIEW_REQUIRED', 'Shop appointment has already checked in');
      const replacements = {};
      const used = new Set(appointment.pets.filter(pet => String(pet.reservedSitterId) !== request.sitterId)
        .map(pet => String(pet.reservedSitterId)));
      let unableToCover = false;
      for (const [index, pet] of appointment.pets.entries()) {
        if (String(pet.reservedSitterId) !== request.sitterId || pet.status === 'CANCELLED_NO_CHARGE') continue;
        const start = appointment.slot.startAt, end = new Date(+start + pet.durationMinutes * 60000);
        const requirement = { serviceIds: pet.services.map(service => String(service.serviceId)), pet: pet.petSnapshot };
        const choose = async () => {
          const roster = await shop.openRoster({ serviceIds: requirement.serviceIds, from: start, to: end, session });
          return roster.sittersFor(start, end, requirement).find(id => id !== request.sitterId && !used.has(id));
        };
        const candidate = await choose();
        if (!candidate) { unableToCover = true; break; }
        await employeeGuard(candidate, session);
        if (await choose() !== candidate)
          throw new AppError(409, 'GROOMING_COVERAGE_REQUIRED', 'Grooming coverage changed; retry review');
        used.add(candidate);
        replacements['pets.' + index + '.reservedSitterId'] = objectId(candidate);
        reassigned++;
      }
      if (unableToCover) {
        // Cancel only demonstrably unpaid online bookings here. A prepaid/counter receipt
        // needs a reconciled refund or counter checkout reversal; never silently erase money.
        if (appointment.prepaid || appointment.payment || appointment.createdChannel === 'COUNTER' ||
          appointment.pricing?.totalVnd === undefined)
          throw new AppError(409, 'GROOMING_REFUND_REVIEW_REQUIRED',
            'Paid or counter grooming needs a verified no-charge refund before day-off approval');
        const cancelledAt = now();
        const updated = await col('groomingappointments').updateOne({ _id: appointment._id,
          status: 'BOOKED', version: appointment.version ?? 0 },
        { $set: { status: 'CANCELLED', closedAt: cancelledAt,
          cancellation: { at: cancelledAt, byRole: 'STAFF', byUserId: objectId(staffId),
            reason: 'Không có người grooming thay thế do duyệt nghỉ phép (UC-79). Khách không bị tính phí.' },
          'pets.$[].status': 'CANCELLED_NO_CHARGE' }, $inc: { version: 1 } }, { session });
        if (!updated.matchedCount) throw new AppError(409, 'VERSION_CONFLICT', 'Grooming appointment changed');
        if (appointment.customerId) {
          const eventId = digest(['DayOffGroomingCancelled', String(request._id), String(appointment._id)]);
          const recipientId = String(appointment.customerId), role = 'CUSTOMER';
          await col('notifications').updateOne({ _id: digest([eventId, recipientId, role]) },
            { $setOnInsert: { eventId, recipientId, role, eventType: 'DayOffGroomingCancelled',
              title: 'Lịch grooming đã hủy miễn phí',
              message: 'Lịch grooming không có người chăm sóc phù hợp thay thế nên đã được hủy, không thu phí.',
              channel: 'IN_APP', deepLink: '/account/bookings',
              metadata: { appointmentId: String(appointment._id) }, createdAt: cancelledAt, readAt: null } },
            { session, upsert: true });
        }
        cancelled++;
        continue;
      }
      if (!Object.keys(replacements).length) continue;
      const updated = await col('groomingappointments').updateOne({ _id: appointment._id, status: 'BOOKED',
        version: appointment.version ?? 0 }, { $set: replacements, $inc: { version: 1 } }, { session });
      if (updated.matchedCount !== 1) throw new AppError(409, 'VERSION_CONFLICT', 'Grooming appointment changed');
    }
    return { reassigned, cancelled };
  }

  async function decide(actor, requestId, action, staffNote = '') {
    if (!Types.ObjectId.isValid(requestId) || !['APPROVED', 'REJECTED'].includes(action))
      throw new AppError(422, 'VALIDATION_FAILED', 'Invalid decision');
    if (typeof staffNote !== 'string' || staffNote.trim().length > 1000 ||
      (action === 'REJECTED' && !staffNote.trim())) throw new AppError(422, 'VALIDATION_FAILED', 'Staff note is required for rejection');
    const result = await uow.run(async session => {
      await staffActor(actor, session);
      const request = await requests.findById(requestId).session(session).lean();
      if (!request) throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Day-off request not found');
      if (request.state !== 'PENDING') throw new AppError(409, 'INVALID_STATE', 'Request already decided');
      let targets = [], groomCount = 0, cancelledGroomingCount = 0;
      if (action === 'APPROVED') {
        await employeeGuard(request.sitterId, session);
        const { visits, grooming } = await impacted(request.sitterId, request.startDate, request.endDate, session);
        if (visits.some(visit => visit.checkInAt || visit.state === 'IN_PROGRESS'))
          throw new AppError(409, 'VISIT_IN_PROGRESS', 'Finish or review the ongoing visit before approval');
        const dates = daysBetween(request.startDate, request.endDate);
        const changed = await availability.updateOne({ _id: request.sitterId, state: 'ACTIVE' },
          { $addToSet: { dayOffDates: { $each: dates } }, $inc: { version: 1 } }, { session });
        if (!changed.matchedCount) throw new AppError(409, 'VERSION_CONFLICT', 'Availability changed');
        const groomResult = await groomReassign(request, grooming, session, actor.userId);
        groomCount = groomResult.reassigned;
        cancelledGroomingCount = groomResult.cancelled;
        const notifications = createSchedulingNotifications({ col, clock });
        for (const visit of visits) {
          const released = await releaseAssignedVisitForHandover({
            visits: col('visits'), bookings: col('bookings'), offers: models.EmployeeVisitOffer,
            events: models.EmployeeScheduleEvent, notifications, visit, actorId: actor.userId,
            at: now(), reasonCode: 'DAY_OFF_APPROVED',
            detail: { reasonCode: 'DAY_OFF_APPROVED', requestId: String(request._id) },
            // Needs action is decided by JOB-02 / GBR-14, not by the UC-79 approval itself.
            session, needsStaffReview: false
          });
          if (!released) throw new AppError(409, 'VERSION_CONFLICT', 'Visit changed during approval');
          targets.push(released);
        }
      }
      const decided = await requests.findOneAndUpdate({ _id: request._id, state: 'PENDING', version: request.version ?? 0 },
        { $set: { state: action, decidedBy: actor.userId, decidedAt: now(), staffNote: staffNote.trim() },
          $inc: { version: 1 } }, { session, returnDocument: 'after' }).lean();
      if (!decided) throw new AppError(409, 'VERSION_CONFLICT', 'Day-off decision raced');
      await notification(action === 'APPROVED' ? 'DayOffApproved' : 'DayOffRejected', decided, actor.userId, session,
        { affectedVisitCount: targets.length, affectedGroomingCount: groomCount, cancelledGroomingCount });
      return { request: requestView(decided), requeueTargets: targets };
    });
    if (action === 'APPROVED') for (const target of result.requeueTargets)
      await dispatch.requeueWithdrawal(target.visitId, target.version);
    return { ...result.request, requeuedVisitCount: result.requeueTargets.length };
  }
  return { list, detail, decide, notification };
}
