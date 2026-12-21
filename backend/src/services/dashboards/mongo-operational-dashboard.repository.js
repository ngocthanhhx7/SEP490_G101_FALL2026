import { readDailyTravel } from '../employee-scheduling/daily-travel.service.js';
import { handoverPending } from '../care/visit-handover-policy.service.js';
import { isAssignedVisitLate } from '../care/visit-late-notice.service.js';
import { Types } from 'mongoose';
import { createScopedCursor } from '../../utils/scoped-cursor.js';
import { AppError } from '../../utils/app-error.js';
import { readAdminOverview, readStaffOverview } from './overview-dashboard-queries.js';

const dependencies = {
  'customer-dashboard': ['visits', 'bookings'],
  'sitter-dashboard': ['visits', 'employeevisitoffers'],
  'staff-dashboard': ['visits', 'cases'],
  'admin-dashboard': ['visits', 'sitterapplications']
};
const overviewSources = [
  'visits', 'bookings', 'groomingappointments', 'cases', 'users',
  'bookingchangerequests', 'payments', 'paymentintents', 'refunds', 'productorders'
];
const invalid = () => { throw new AppError(503, 'INVALID_PROJECTION', 'Invalid operational source'); };

// The home screen is independent of the filters and pagination of the visit history.
async function sitterSchedule(visits, sitterId, asOf, options) {
  const day = new Date(+asOf + 7 * 3600000).toISOString().slice(0, 10);
  const start = new Date(day + 'T00:00:00+07:00');
  const tomorrow = new Date(+start + 86400000);
  const fields = { _id: 1, sitterId: 1, startAt: 1, endAt: 1, state: 1, 'snapshots.serviceName': 1 };
  const active = { $in: ['$state', ['ASSIGNED', 'IN_PROGRESS']] };
  const [schedule] = await visits.aggregate([
    { $match: { sitterId, startAt: { $gte: start }, state: { $in: ['ASSIGNED', 'IN_PROGRESS', 'COMPLETED'] } } },
    { $sort: { startAt: 1, _id: 1 } },
    { $facet: {
      today: [
        { $match: { startAt: { $lt: tomorrow } } },
        { $project: { ...fields,
          customerId: { $cond: [active, '$customerId', '$$REMOVE'] },
          serviceAddress: { $cond: [active, '$snapshots.serviceAddress', '$$REMOVE'] }
        } },
        { $lookup: { from: 'users', localField: 'customerId', foreignField: '_id', as: 'customer',
          pipeline: [{ $project: { displayName: 1 } }] } }
      ],
      next: [{ $match: { startAt: { $gte: tomorrow }, state: 'ASSIGNED' } }, { $limit: 3 }, { $project: fields }],
      count: [{ $match: { startAt: { $gte: tomorrow }, state: 'ASSIGNED' } }, { $count: 'total' }]
    } }
  ], options).toArray();
  const visit = row => ({
    id: String(row._id), sitterId: String(row.sitterId), state: row.state, startsAt: row.startAt.toISOString(),
    endsAt: row.endAt?.toISOString(), serviceName: row.snapshots?.serviceName
  });
  return {
    today: schedule.today.map(row => ({
      ...visit(row),
      ...(row.state !== 'COMPLETED' && { customerName: row.customer[0]?.displayName, serviceAddress: row.serviceAddress })
    })),
    next: schedule.next.map(visit), nextCount: schedule.count[0]?.total ?? 0
  };
}

// Native domain collections follow P01's _id/ObjectId and startAt mapping.
// Collection absence means integration pending; no synthetic model is created.
export function createMongoOperationalDashboardRepository({ connection, cursorSecret, clock = Date.now }) {
  const codec = createScopedCursor({ secret: cursorSecret, namespace: 'operational-dashboard-v1', clock });
  return Object.freeze({ async readSnapshot({ scope, query }) {
    const required = dependencies[scope?.kind];
    if (!required || !Types.ObjectId.isValid(scope.userId) || scope.targetId !== scope.userId) return { ready: false };
    if (query.search) throw new AppError(422, 'VALIDATION_FAILED', 'Operational search is not supported');
    const requestedCollections = ['staff-dashboard', 'admin-dashboard'].includes(scope.kind)
      ? [...new Set([...required, ...overviewSources])]
      : scope.kind === 'sitter-dashboard' ? [...required, 'sitterdayplans'] : required;
    const existing = await connection.db.listCollections({ name: { $in: requestedCollections } }, { nameOnly: true }).toArray();
    const existingNames = new Set(existing.map(row => row.name));
    if (required.some(name => !existingNames.has(name))) return { ready: false };
    const context = { scope, from: query.from ?? null, to: query.to ?? null, limit: query.limit, ...(query.group && { group: query.group }) };
    const timeRange = {};
    if (query.from) timeRange.$gte = new Date(`${query.from}T00:00:00+07:00`);
    if (query.to) timeRange.$lt = new Date(new Date(`${query.to}T00:00:00+07:00`).getTime() + 86400000);
    const period = query.group === 'agenda' && timeRange.$gte && timeRange.$lt ? {
      $or: [{ startAt: timeRange }, { startAt: { $lt: timeRange.$gte }, endAt: { $gt: timeRange.$gte } }]
    } : Object.keys(timeRange).length ? { startAt: timeRange } : {};
    const userId = new Types.ObjectId(scope.userId);
    let position;
    if (query.cursor) {
      position = codec.decode(query.cursor, context);
      if (!Types.ObjectId.isValid(position.id) || !Number.isFinite(Date.parse(position.startAt))
        || (query.group && !Number.isFinite(Date.parse(position.asOf)))) {
        throw new AppError(422, 'VALIDATION_FAILED', 'Invalid dashboard cursor');
      }
    }
    return connection.transaction(async session => {
      const now = new Date(clock());
      const asOf = position?.asOf ? new Date(position.asOf) : now;
      const visitFilter = { ...period, ...(scope.kind === 'sitter-dashboard' && { sitterId: userId }) };
      const ownerJoin = scope.kind === 'customer-dashboard' ? [
        { $lookup: { from: 'bookings', localField: 'bookingId', foreignField: '_id', as: 'ownerBooking',
          pipeline: [{ $match: { customerId: userId } }, { $project: { _id: 1 } }] } },
        { $match: { 'ownerBooking.0': { $exists: true } } }
      ] : [];
      const visits = connection.db.collection('visits');
      const options = { session, maxTimeMS: 5000, allowDiskUse: false };
      const countVisits = async filter => {
        const rows = await visits.aggregate([{ $match: visitFilter }, { $match: filter }, ...ownerJoin, { $count: 'count' }], options).toArray();
        return rows[0]?.count ?? 0;
      };
      const metrics = {};
      let overviewSection = null;
      if (scope.kind === 'customer-dashboard') {
        metrics.upcomingVisits = await countVisits({ state: { $in: ['SCHEDULED', 'ASSIGNED'] }, startAt: { $gte: asOf } });
        const bookingRange = Object.keys(timeRange).length ? { createdAt: timeRange } : {};
        metrics.awaitingPaymentBookings = await connection.db.collection('bookings').countDocuments({ customerId: userId,
          state: 'AWAITING_PAYMENT', paymentState: 'UNPAID', paymentDeadlineAt: { $gt: asOf }, ...bookingRange }, options);
      } else if (scope.kind === 'sitter-dashboard') {
        metrics.assignedVisits = await countVisits({ state: { $in: ['ASSIGNED', 'IN_PROGRESS'] } });
        const offers = await connection.db.collection('employeevisitoffers').aggregate([
          { $match: { sitterId: scope.userId, state: 'PENDING', deadline: { $gt: asOf } } },
          { $lookup: { from: 'visits', localField: 'visitId', foreignField: '_id', as: 'visit' } },
          { $unwind: '$visit' }, ...(Object.keys(timeRange).length ? [{ $match: { 'visit.startAt': timeRange } }] : []),
          { $count: 'count' }
        ], options).toArray();
        metrics.pendingOffers = offers[0]?.count ?? 0;
        if (!query.group || query.group === 'next') {
          overviewSection = { schedule: await sitterSchedule(visits, userId, asOf, options) };
        }
      } else if (scope.kind === 'staff-dashboard') {
        metrics.unassignedVisits = await countVisits({ state: 'SCHEDULED', sitterId: null });
        const cases = await connection.db.collection('cases').aggregate([
          { $match: { state: { $in: ['OPEN', 'UNDER_REVIEW'] } } },
          { $lookup: { from: 'visits', localField: 'visitId', foreignField: '_id', as: 'visit' } },
          { $unwind: '$visit' }, ...(Object.keys(timeRange).length ? [{ $match: { 'visit.startAt': timeRange } }] : []),
          { $count: 'count' }
        ], options).toArray();
        metrics.openCases = cases[0]?.count ?? 0;
        overviewSection = await readStaffOverview({ connection, asOf, session, existing: existingNames });
      } else {
        metrics.needsAction = await countVisits({ needsAction: true });
        const applicationRange = Object.keys(timeRange).length ? { createdAt: timeRange } : {};
        metrics.pendingApplications = await connection.db.collection('sitterapplications')
          .countDocuments({ state: { $in: ['PENDING', 'UNDER_REVIEW', 'INTERVIEW'] }, ...applicationRange }, options);
        overviewSection = await readAdminOverview({ connection, asOf, session, existing: existingNames });
      }
      const open = ['SCHEDULED', 'ASSIGNED'];
      const groups = {
        agenda: scope.kind === 'sitter-dashboard' ? { state: { $in: ['ASSIGNED', 'IN_PROGRESS', 'COMPLETED'] } } : {},
        upcoming: { state: { $in: open }, startAt: { $gte: asOf } },
        ongoing: { $or: [{ state: 'IN_PROGRESS' }, { state: { $in: open }, startAt: { $lt: asOf } }] },
        history: { state: { $in: ['COMPLETED', 'STAFF_CLOSED', 'CANCELLED', 'SUPERSEDED'] } },
        next: { state: { $in: [...open, 'IN_PROGRESS'] } }
      };
      const listFilter = query.group ? groups[query.group]
        : scope.kind === 'sitter-dashboard' && query.page !== undefined ? groups.agenda : null;
      const groupFilter = listFilter ? [{ $match: listFilter }] : [];
      const descending = query.group === 'history';
      const comparison = descending ? '$lt' : '$gt';
      const direction = descending ? -1 : 1;
      const paging = position ? [{ $match: { $or: [{ startAt: { [comparison]: new Date(position.startAt) } },
        { startAt: new Date(position.startAt), _id: { [comparison]: new Types.ObjectId(position.id) } }] } }] : [];
      const offset = query.page !== undefined ? [{ $skip: (query.page - 1) * query.limit }] : [];
      const priority = query.group === 'next' ? [{ $set: { _activePriority: { $cond: [{ $eq: ['$state', 'IN_PROGRESS'] }, 0, 1] } } }] : [];
      if (query.group === 'next' && position) throw new AppError(422, 'VALIDATION_FAILED', 'Next action is not pageable');
      const total = query.page !== undefined ? await countVisits(listFilter ?? {}) : undefined;
      const rows = await visits.aggregate([{ $match: visitFilter }, ...groupFilter, ...paging, ...ownerJoin, ...priority,
        { $sort: { ...(priority.length && { _activePriority: 1 }), startAt: direction, _id: direction } }, ...offset,
        { $limit: query.group === 'next' ? 1 : query.limit + 1 },
        { $project: { _id: 1, state: 1, startAt: 1, endAt: 1, bookingId: 1, sitterId: 1, 'snapshots.serviceName': 1, 'snapshots.pets.name': 1,
          ...(query.group && { location: 1, 'snapshots.serviceScope': 1 }),
          ...(scope.kind === 'customer-dashboard' && { checkInAt: 1 }),
          ...(scope.kind === 'sitter-dashboard' && query.group && { checkInAt: 1, handoverRequired: 1, handoverAccepted: 1 }) } }], options).toArray();
      const page = rows.slice(0, query.limit);
      if (page.some(row => !['SCHEDULED', 'ASSIGNED', 'IN_PROGRESS', 'COMPLETED', 'STAFF_CLOSED', 'CANCELLED', 'SUPERSEDED'].includes(row.state)
        || !(row.startAt instanceof Date) || !Number.isFinite(row.startAt.getTime()))) invalid();
      const sitterIds = query.group && scope.kind === 'customer-dashboard'
        ? [...new Set(page.map(row => String(row.sitterId)).filter(id => /^[a-f0-9]{24}$/.test(id)))] : [];
      const sitterNames = sitterIds.length ? new Map((await connection.db.collection('users').find(
        { _id: { $in: sitterIds.map(id => new Types.ObjectId(id)) } },
        { session, projection: { displayName: 1 }, maxTimeMS: 2000 }
      ).toArray()).map(row => [String(row._id), row.displayName])) : new Map();
      const last = page.at(-1);
      const schedule = overviewSection?.schedule;
      const summary = schedule ? [...schedule.today, ...schedule.next] : [];
      const agenda = listFilter === groups.agenda || query.group === 'next'
        ? page.map(row => ({ startsAt: row.startAt })) : [];
      const travel = scope.kind === 'sitter-dashboard' && existingNames.has('sitterdayplans')
        ? await readDailyTravel(connection.db, session, userId, [...summary, ...agenda], now) : new Map();
      for (const visit of summary) {
        if (travel.has(visit.id)) visit.travelMinutes = travel.get(visit.id);
      }
      return { ready: true, scope, metrics, asOf: asOf.toISOString(), sourceVersion: `p01-operational/v1/${asOf.toISOString()}`,
        ...(overviewSection ?? {}),
        ...(query.page !== undefined ? { total } : {}),
        items: page.map(row => ({ id: String(row._id), state: row.state, startsAt: row.startAt.toISOString(),
          ...(query.group ? {
            ...(row.bookingId && { bookingId: String(row.bookingId) }),
            ...(row.endAt instanceof Date && { endsAt: row.endAt.toISOString() }),
            serviceName: row.snapshots?.serviceName,
            serviceScope: row.snapshots?.serviceScope,
            location: row.location,
            sitterName: sitterNames.get(String(row.sitterId)),
            petNames: Array.isArray(row.snapshots?.pets) ? row.snapshots.pets.map(pet => pet?.name) : [],
            overdue: open.includes(row.state) && row.startAt < asOf
          } : {}),
          ...(scope.kind === 'customer-dashboard' ? { customerId: scope.userId, late: isAssignedVisitLate(row, now) } : {}),
          ...(scope.kind === 'sitter-dashboard' ? { sitterId: String(row.sitterId),
            ...(travel.has(String(row._id)) && { travelMinutes: travel.get(String(row._id)) }),
            ...(query.group && row.state === 'ASSIGNED' && !row.checkInAt && handoverPending(row) && { handoverPending: true }) } : {}) })),
        nextCursor: rows.length > query.limit ? codec.encode({ id: String(last._id), startAt: last.startAt.toISOString(),
          ...(query.group && { asOf: asOf.toISOString() }) }, context) : null };
    }, { readConcern: { level: 'snapshot' }, readPreference: 'primary' });
  } });
}
