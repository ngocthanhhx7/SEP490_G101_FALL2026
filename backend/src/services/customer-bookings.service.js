import { Types } from 'mongoose';
import { createScopedCursor } from '../utils/scoped-cursor.js';
import { exact, fail, id, number } from '../validators/pet-care.validator.js';

export function createCustomerBookingsService({ connection, cursorSecret, clock = Date.now, enabled }) {
  const cursor = createScopedCursor({ secret: cursorSecret, namespace: 'customer-bookings-v1', clock });
  return { async list(actor, query = {}) {
    if (actor?.state !== 'ACTIVE') fail('UNAUTHENTICATED', 'Session required', 401);
    id(actor.userId);
    if (!actor.roles?.includes('CUSTOMER')) fail('FORBIDDEN', 'Customer required', 403);
    exact(query, ['limit', 'cursor', 'state', 'group', 'from', 'to']);
    const limit = query.limit === undefined ? 20 : Number(query.limit);
    number(limit, 1, 50, true);
    if (query.state !== undefined && (typeof query.state !== 'string' || !query.state.trim() || query.state.length > 40)) {
      fail('VALIDATION_FAILED', 'Invalid booking state filter');
    }
    const stateFilter = query.state?.trim();
    const group = query.group ?? 'all';
    if (!['all', 'upcoming', 'payment', 'ongoing', 'history'].includes(group)) fail('VALIDATION_FAILED', 'Invalid booking group', 422);
    const datePattern = /^\d{4}-\d{2}-\d{2}$/;
    const validDay = value => {
      if (typeof value !== 'string' || !datePattern.test(value)) return false;
      const date = new Date(`${value}T00:00:00+07:00`);
      return Number.isFinite(date.getTime())
        && new Date(date.getTime() + 7 * 3600000).toISOString().slice(0, 10) === value;
    };
    if ((stateFilter && group !== 'all') || (query.from !== undefined && !validDay(query.from)) || (query.to !== undefined && !validDay(query.to))
      || (query.from && query.to && query.from > query.to)) fail('VALIDATION_FAILED', 'Invalid visit date range', 422);
    if (!enabled) fail('BOOKING_READ_UNAVAILABLE', 'Booking source is disabled', 503);
    const registered = await connection.db.listCollections({ name: 'bookings' }, { nameOnly: true }).toArray();
    if (!registered.length) fail('BOOKING_READ_UNAVAILABLE', 'Booking storage is not provisioned', 503);
    // Preserve the signed v1 context for already-issued default and state-only cursors.
    const context = { ownerId: actor.userId, limit, ...(stateFilter ? { state: stateFilter } : {}),
      ...(group !== 'all' ? { group } : {}),
      ...(query.from !== undefined ? { from: query.from } : {}),
      ...(query.to !== undefined ? { to: query.to } : {}) };
    const now = new Date(clock());
    const groupFilter = {
      all: {},
      upcoming: { state: { $nin: ['CANCELLED', 'CLOSED', 'COMPLETED', 'PAYMENT_EXPIRED'] } },
      payment: { state: 'AWAITING_PAYMENT', paymentMode: 'PREPAY', paymentState: 'UNPAID', paymentDeadlineAt: { $gt: now } },
      ongoing: { state: { $in: ['ASSIGNED', 'IN_PROGRESS'] } },
      history: { state: { $in: ['CANCELLED', 'CLOSED', 'COMPLETED', 'PAYMENT_EXPIRED'] } }
    }[group];
    const startAt = {};
    if (query.from) startAt.$gte = new Date(`${query.from}T00:00:00+07:00`);
    if (query.to) startAt.$lt = new Date(new Date(`${query.to}T00:00:00+07:00`).getTime() + 86400000);
    const filter = { customerId: new Types.ObjectId(actor.userId), counterProfileHidden: { $ne: true }, ...groupFilter,
      ...(stateFilter ? { state: stateFilter } : {}),
      ...(group !== 'upcoming' && Object.keys(startAt).length
        ? { 'checkoutSnapshot.customerVisits': { $elemMatch: { startAt } } } : {}) };
    if (query.cursor) {
      const last = cursor.decode(query.cursor, context); id(last.id);
      filter._id = { $lt: new Types.ObjectId(last.id) };
    }
    const projection = {
      _id: 1, visitIds: 1, state: 1, createdAt: 1, paymentState: 1, paymentMode: 1, paymentDeadlineAt: 1, 'paymentSnapshot.amountVnd': 1,
      'checkoutSnapshot.customerVisits.startAt': 1, 'checkoutSnapshot.customerVisits.location': 1,
      'checkoutSnapshot.customerVisits.snapshots.pets.name': 1, 'checkoutSnapshot.customerVisits.snapshots.care.pets.name': 1,
      'checkoutSnapshot.customerVisits.snapshots.serviceName': 1
    };
    // The upcoming predicate must run against mutable visits BEFORE limiting a page.
    // Booking ownership and _id cursor remain the outer query; one lookup result per
    // booking keeps pagination stable even when several visits are upcoming.
    const rows = group === 'upcoming'
      ? await connection.db.collection('bookings').aggregate([
        { $match: filter },
        { $sort: { _id: -1 } },
        { $lookup: {
          from: 'visits', let: { bookingId: '$_id' },
          pipeline: [
            { $match: {
              $expr: { $eq: ['$bookingId', '$$bookingId'] },
              state: { $in: ['SCHEDULED', 'ASSIGNED'] },
              startAt: {
                $gte: startAt.$gte && startAt.$gte > now ? startAt.$gte : now,
                ...(startAt.$lt ? { $lt: startAt.$lt } : {})
              }
            } },
            { $sort: { startAt: 1, _id: 1 } },
            { $limit: 1 },
            { $project: { startAt: 1 } }
          ],
          as: '_upcomingVisits'
        } },
        { $match: { '_upcomingVisits.0': { $exists: true } } },
        { $limit: limit + 1 },
        { $project: { ...projection, _upcomingVisits: 1 } }
      ], { maxTimeMS: 5000 }).toArray()
      : await connection.db.collection('bookings').find(filter, { projection })
        .sort({ _id: -1 }).limit(limit + 1).toArray();
    const page = rows.slice(0, limit);
    if (page.some(row => typeof row.state !== 'string' || !row.state)) fail('INVALID_PROJECTION', 'Invalid booking state', 503);
    const ids = [...new Set(page.flatMap(row => row.visitIds ?? []).map(String))].filter(Types.ObjectId.isValid);
    const active = group !== 'upcoming' && ids.length ? await connection.db.collection('visits').find({
      _id: { $in: ids.map(value => new Types.ObjectId(value)) },
      bookingId: { $in: page.map(row => row._id) }, state: { $ne: 'SUPERSEDED' }
    }, { projection: { bookingId: 1, startAt: 1 }, maxTimeMS: 2000 }).toArray() : [];
    const firstByBooking = new Map();
    for (const visit of active) {
      const key = String(visit.bookingId);
      if (visit.startAt instanceof Date && (!firstByBooking.has(key) || visit.startAt < firstByBooking.get(key))) {
        firstByBooking.set(key, visit.startAt);
      }
    }
    if (group === 'upcoming') {
      for (const row of page) firstByBooking.set(String(row._id), row._upcomingVisits[0].startAt);
    }
    return { items: page.map(row => ({ id: String(row._id), state: row.state,
      createdAt: row.createdAt ?? null, paymentState: row.paymentState ?? null,
      paymentMode: row.paymentMode ?? null, paymentDeadlineAt: row.paymentDeadlineAt ?? null,
      totalVnd: Number.isSafeInteger(row.paymentSnapshot?.amountVnd) && row.paymentSnapshot.amountVnd >= 0 ? row.paymentSnapshot.amountVnd : null,
      visitCount: row.checkoutSnapshot?.customerVisits?.length ?? null,
      firstVisitAt: firstByBooking.get(String(row._id)) ?? (row.checkoutSnapshot?.customerVisits ?? [])
        .map(visit => visit.startAt).filter(value => value && Number.isFinite(new Date(value).getTime()))
        .sort((a, b) => new Date(a) - new Date(b))[0] ?? null,
      firstVisitSource: firstByBooking.has(String(row._id)) ? 'CURRENT' : 'ORIGINAL',
      petNames: [...new Set((row.checkoutSnapshot?.customerVisits ?? []).flatMap(visit =>
        (visit.snapshots?.pets?.length ? visit.snapshots.pets : visit.snapshots?.care?.pets) ?? [])
        .map(pet => pet?.name?.trim()).filter(Boolean))],
      serviceName: [...new Set((row.checkoutSnapshot?.customerVisits ?? []).map(visit => visit.snapshots?.serviceName).filter(Boolean))].join(', ') })),
      nextCursor: rows.length > limit ? cursor.encode({ id: String(page.at(-1)._id) }, context) : null };
  } };
}
