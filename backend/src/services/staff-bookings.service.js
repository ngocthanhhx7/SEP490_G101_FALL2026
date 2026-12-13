import { Types } from 'mongoose';
import { stripBookingCodePrefix } from '../utils/booking-code.js';
import { createScopedCursor } from '../utils/scoped-cursor.js';
import { hasRole } from '../utils/roles.js';
import { fail, id } from '../validators/pet-care.validator.js';
import { parseStaffBookingsQuery, STAFF_BOOKING_STATES } from '../validators/staff-bookings.validator.js';
import { calculateGroomingPayable, isCounterPaidGroomingNoShow } from './grooming/grooming-payable.service.js';

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isoOrNull(value) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

function deriveCloseReason(booking, visits) {
  if (booking.state === 'PAYMENT_EXPIRED') return 'Quá hạn thanh toán';
  if (booking.state === 'CANCELLED') {
    const bookingReason = typeof booking.cancellationReason === 'string' && booking.cancellationReason.trim()
      ? booking.cancellationReason.trim()
      : null;
    if (bookingReason) return bookingReason;
    const visitReason = visits.map(v => typeof v.cancellationReason === 'string' ? v.cancellationReason.trim() : '')
      .find(Boolean);
    if (visitReason) return visitReason;
    const cancelledVisits = visits.filter(v => v.state === 'CANCELLED');
    if (cancelledVisits.length > 0) {
      const hasFee = cancelledVisits.some(v => Number.isSafeInteger(v.cancellationFeeVnd) && v.cancellationFeeVnd > 0);
      return hasFee ? 'Huỷ có phí huỷ muộn' : 'Huỷ không tính phí';
    }
    return 'Đã huỷ lịch đặt';
  }
  if (booking.state === 'CLOSED') {
    if (typeof booking.closeReason === 'string' && booking.closeReason.trim()) return booking.closeReason.trim();
    if (visits.length > 0 && visits.every(v => v.state === 'CANCELLED')) {
      const hasFee = visits.some(v => Number.isSafeInteger(v.cancellationFeeVnd) && v.cancellationFeeVnd > 0);
      return hasFee ? 'Đã huỷ toàn bộ buổi (có phí huỷ muộn)' : 'Huỷ không tính phí';
    }
    if (visits.some(v => v.state === 'STAFF_CLOSED')) return 'Đã đóng bởi nhân viên';
    return 'Lịch đặt đã đóng';
  }
  return null;
}

export function createStaffBookingsService({ connection, cursorSecret, phones = null, clock = Date.now, enabled }) {
  const cursor = createScopedCursor({ secret: cursorSecret, namespace: 'staff-bookings-v1', clock });

  return {
    async list(actor, query = {}) {
      if (actor?.state !== 'ACTIVE' || actor.synthetic === true) fail('UNAUTHENTICATED', 'Session required', 401);
      id(actor.userId);
      if (!hasRole(actor.roles, 'STAFF')) fail('FORBIDDEN', 'Staff or Admin required', 403);

      const parsed = parseStaffBookingsQuery(query);
      if (!enabled) fail('BOOKING_READ_UNAVAILABLE', 'Booking source is disabled', 503);
      const registered = await connection.db.listCollections({ name: 'bookings' }, { nameOnly: true }).toArray();
      if (!registered.length) fail('BOOKING_READ_UNAVAILABLE', 'Booking storage is not provisioned', 503);

      const context = {
        actorId: actor.userId,
        limit: parsed.limit,
        ...(parsed.search ? { search: parsed.search } : {}),
        ...(parsed.state ? { state: parsed.state } : {}),
        ...(parsed.from ? { from: parsed.from } : {}),
        ...(parsed.to ? { to: parsed.to } : {}),
        ...(parsed.workflow !== 'ALL' ? { workflow: parsed.workflow } : {}),
        ...(parsed.location ? { location: parsed.location } : {}),
        ...(parsed.channel ? { channel: parsed.channel } : {}),
        ...(parsed.paymentState ? { paymentState: parsed.paymentState } : {}),
        ...(parsed.sortBy !== 'createdAt' ? { sortBy: parsed.sortBy } : {})
      };

      const groomingCols = parsed.workflow !== 'VISIT_BASED'
        ? await connection.db.listCollections({ name: 'groomingappointments' }, { nameOnly: true }).toArray()
        : [];
      const hasGroomingDocs = groomingCols.length > 0 && Boolean(
        await connection.db.collection('groomingappointments')
          .findOne({ counterProfileHidden: { $ne: true } }, { projection: { _id: 1 }, maxTimeMS: 1000 })
      );
      const useUnifiedMode = hasGroomingDocs || parsed.workflow !== 'ALL'
        || Boolean(parsed.location || parsed.channel || parsed.paymentState) || parsed.sortBy !== 'createdAt';

      if (useUnifiedMode) {
        return listUnifiedBookings({ connection, cursor, parsed, context, phones });
      }

      const andClauses = [{ counterProfileHidden: { $ne: true } }];
      if (parsed.state) andClauses.push({ state: parsed.state });

      let startAt = null;
      if (parsed.from || parsed.to) {
        startAt = {};
        if (parsed.from) startAt.$gte = new Date(`${parsed.from}T00:00:00+07:00`);
        if (parsed.to) startAt.$lt = new Date(new Date(`${parsed.to}T00:00:00+07:00`).getTime() + 86400000);
      }

      if (parsed.cursor) {
        const last = cursor.decode(parsed.cursor, context);
        id(last.id);
        andClauses.push({ _id: { $lt: new Types.ObjectId(last.id) } });
      }

      const filter = andClauses.length === 1 ? andClauses[0] : { $and: andClauses };
      const projection = {
        _id: 1,
        bookingCode: 1,
        code: 1,
        customerId: 1,
        visitIds: 1,
        state: 1,
        createdAt: 1,
        paymentState: 1,
        paymentMode: 1,
        paymentDeadlineAt: 1,
        cancellationReason: 1,
        closeReason: 1,
        'checkoutSnapshot.customerVisits.startAt': 1,
        'checkoutSnapshot.customerVisits.endAt': 1,
        'checkoutSnapshot.customerVisits.snapshots.serviceName': 1,
        'checkoutSnapshot.customerVisits.snapshots.careMinutes': 1,
        'checkoutSnapshot.customerVisits.snapshots.pets.name': 1,
        'checkoutSnapshot.customerVisits.snapshots.care.pets.name': 1
      };

      let rows;
      if (parsed.search || startAt) {
        const pipeline = [
          { $match: filter },
          { $sort: { _id: -1 } }
        ];

        if (parsed.search) {
          const pattern = escapeRegex(parsed.search);
          const strippedCode = stripBookingCodePrefix(parsed.search);
          const strippedPattern = strippedCode ? escapeRegex(strippedCode) : '';
          const phoneUsers = parsed.phone && typeof phones?.userIdsByPhone === 'function'
            ? await phones.userIdsByPhone(parsed.phone)
            : [];

          pipeline.push({
            $lookup: {
              from: 'users',
              let: { customerId: '$customerId' },
              pipeline: [
                {
                  $match: {
                    $expr: { $eq: ['$_id', '$$customerId'] },
                    displayName: { $regex: pattern, $options: 'i' }
                  }
                },
                { $limit: 1 },
                { $project: { _id: 1 } }
              ],
              as: '_searchUser'
            }
          });

          const searchOr = [
            { bookingCode: { $regex: pattern, $options: 'i' } },
            { code: { $regex: pattern, $options: 'i' } },
            { '_searchUser.0': { $exists: true } }
          ];
          if (strippedPattern && strippedPattern !== pattern) {
            searchOr.push(
              { bookingCode: { $regex: strippedPattern, $options: 'i' } },
              { code: { $regex: strippedPattern, $options: 'i' } }
            );
          }
          if (/^[a-f0-9]{24}$/i.test(strippedCode)) {
            searchOr.push({ _id: new Types.ObjectId(strippedCode) });
          } else if (/^[a-f0-9]{6,23}$/i.test(strippedCode)) {
            searchOr.push({
              $expr: {
                $regexMatch: {
                  input: { $toString: '$_id' },
                  regex: `${strippedCode}$`,
                  options: 'i'
                }
              }
            });
          }
          if (phoneUsers.length > 0) {
            searchOr.push({ customerId: { $in: phoneUsers } });
          }
          pipeline.push({ $match: { $or: searchOr } });
        }

        if (startAt) {
          pipeline.push(
            {
              $lookup: {
                from: 'visits',
                let: { bookingId: '$_id' },
                pipeline: [
                  {
                    $match: {
                      $expr: { $eq: ['$bookingId', '$$bookingId'] },
                      state: { $ne: 'SUPERSEDED' }
                    }
                  },
                  {
                    $group: {
                      _id: null,
                      matched: {
                        $sum: {
                          $cond: [
                            {
                              $and: [
                                { $ne: ['$startAt', null] },
                                ...(startAt.$gte ? [{ $gte: ['$startAt', startAt.$gte] }] : []),
                                ...(startAt.$lt ? [{ $lt: ['$startAt', startAt.$lt] }] : [])
                              ]
                            },
                            1,
                            0
                          ]
                        }
                      }
                    }
                  }
                ],
                as: '_visitDateCheck'
              }
            },
            {
              $match: {
                $or: [
                  { '_visitDateCheck.0.matched': { $gt: 0 } },
                  {
                    '_visitDateCheck.0': { $exists: false },
                    'checkoutSnapshot.customerVisits': { $elemMatch: { startAt } }
                  }
                ]
              }
            }
          );
        }

        pipeline.push(
          { $limit: parsed.limit + 1 },
          { $project: projection }
        );
        rows = await connection.db.collection('bookings').aggregate(pipeline, { maxTimeMS: 10000 }).toArray();
      } else {
        rows = await connection.db.collection('bookings')
          .find(filter, { projection, maxTimeMS: 5000 })
          .sort({ _id: -1 })
          .limit(parsed.limit + 1)
          .toArray();
      }

      const page = rows.slice(0, parsed.limit);
      if (page.some(row => typeof row.state !== 'string' || !row.state)) {
        fail('INVALID_PROJECTION', 'Invalid booking state', 503);
      }

      const pageIds = page.map(row => row._id);
      const customerIds = [...new Map(
        page.filter(row => row.customerId && Types.ObjectId.isValid(String(row.customerId)))
          .map(row => [String(row.customerId), new Types.ObjectId(String(row.customerId))])
      ).values()];

      const [visits, users] = await Promise.all([
        pageIds.length
          ? connection.db.collection('visits').find(
            { bookingId: { $in: pageIds }, state: { $ne: 'SUPERSEDED' } },
            {
              projection: {
                bookingId: 1,
                state: 1,
                startAt: 1,
                endAt: 1,
                cancellationReason: 1,
                cancellationFeeVnd: 1,
                'snapshots.serviceName': 1,
                'snapshots.careMinutes': 1,
                'snapshots.pets.name': 1,
                'snapshots.care.pets.name': 1
              },
              maxTimeMS: 2000
            }
          ).sort({ startAt: 1, _id: 1 }).toArray()
          : Promise.resolve([]),
        customerIds.length
          ? connection.db.collection('users').find(
            { _id: { $in: customerIds } },
            { projection: { displayName: 1 }, maxTimeMS: 2000 }
          ).toArray()
          : Promise.resolve([])
      ]);

      const visitsByBooking = new Map();
      for (const visit of visits) {
        const key = String(visit.bookingId);
        if (!visitsByBooking.has(key)) visitsByBooking.set(key, []);
        visitsByBooking.get(key).push(visit);
      }
      const customerNames = new Map(users.map(user => [String(user._id), user.displayName ?? null]));

      const items = page.map(row => {
        const key = String(row._id);
        const liveVisits = visitsByBooking.get(key) ?? [];
        const snapshotVisits = row.checkoutSnapshot?.customerVisits ?? [];
        const sourceVisits = liveVisits.length > 0 ? liveVisits : snapshotVisits;

        const sortedStarts = sourceVisits
          .map(v => isoOrNull(v.startAt))
          .filter(Boolean)
          .sort();

        const services = [...new Set(
          [...snapshotVisits, ...liveVisits]
            .map(v => v.snapshots?.serviceName)
            .filter(Boolean)
        )];
        const durations = [...new Set(
          [...snapshotVisits, ...liveVisits]
            .map(v => v.snapshots?.careMinutes)
            .filter(value => Number.isSafeInteger(value) && value > 0)
        )];
        const petNames = [...new Set(
          [...snapshotVisits, ...liveVisits]
            .flatMap(v => (v.snapshots?.pets?.length ? v.snapshots.pets : v.snapshots?.care?.pets) ?? [])
            .map(pet => pet?.name?.trim())
            .filter(Boolean)
        )];

        const locations = [...new Set(sourceVisits.map(v => v.location).filter(Boolean))];
        const serviceLocation = locations.length === 1 ? locations[0] : (locations.length > 1 ? 'MIXED' : 'HOME');
        const paymentStatus = row.paymentState === 'PAID'
          ? 'PAID'
          : row.state === 'AWAITING_PAYMENT'
            ? 'AWAITING_PAYMENT'
            : ['CANCELLED', 'PAYMENT_EXPIRED'].includes(row.state) ? 'NO_CHARGE' : 'UNPAID';
        const totalVnd = Number.isSafeInteger(row.paymentSnapshot?.amountVnd) ? row.paymentSnapshot.amountVnd : null;

        return {
          id: key,
          bookingCode: row.bookingCode ?? row.code ?? null,
          customerName: row.customerId ? (customerNames.get(String(row.customerId)) ?? null) : null,
          serviceName: services.join(', '),
          durationMinutes: durations.length === 1 ? durations[0] : (durations[0] ?? null),
          petNames,
          visitCount: liveVisits.length || snapshotVisits.length || row.visitIds?.length || 0,
          firstVisitAt: sortedStarts[0] ?? null,
          lastVisitAt: sortedStarts.at(-1) ?? null,
          visitTimes: sortedStarts.slice(0, 60),
          state: row.state,
          paymentMode: row.paymentMode ?? null,
          paymentState: row.paymentState ?? null,
          paymentStatus,
          invoiceStatus: row.paymentState === 'PAID' || row.state === 'COMPLETED' ? 'PENDING_PROVIDER_CONFIG' : 'NOT_DUE',
          totalVnd,
          remainingDueVnd: paymentStatus === 'PAID' || paymentStatus === 'NO_CHARGE' ? 0 : (totalVnd ?? 0),
          executionWorkflow: 'VISIT_BASED',
          serviceLocation,
          bookingChannel: row.createdChannel ?? 'ONLINE',
          detailUrl: `/staff/bookings/${encodeURIComponent(key)}`,
          paymentDeadlineAt: isoOrNull(row.paymentDeadlineAt),
          closeReason: deriveCloseReason(row, liveVisits),
          createdAt: isoOrNull(row.createdAt)
        };
      });

      return {
        items,
        nextCursor: rows.length > parsed.limit ? cursor.encode({ id: String(page.at(-1)._id) }, context) : null
      };
    }
  };
}

async function listUnifiedBookings({ connection, cursor, parsed, context, phones }) {
  const fetchCap = Math.min(150, parsed.limit * 3 + 20);
  const decodedCursor = parsed.cursor ? cursor.decode(parsed.cursor, context) : null;
  const phoneUsers = parsed.phone && typeof phones?.userIdsByPhone === 'function'
    ? await phones.userIdsByPhone(parsed.phone)
    : [];

  let matchedUserIds = [];
  if (parsed.search) {
    const pattern = escapeRegex(parsed.search);
    const matchingUsers = await connection.db.collection('users')
      .find({ displayName: { $regex: pattern, $options: 'i' } }, { projection: { _id: 1 }, maxTimeMS: 2000 })
      .limit(100)
      .toArray();
    matchedUserIds = [...new Set([...matchingUsers.map(u => String(u._id)), ...phoneUsers.map(String)])]
      .filter(Types.ObjectId.isValid)
      .map(v => new Types.ObjectId(v));
  }

  const bookingFilter = { counterProfileHidden: { $ne: true } };
  if (parsed.state) {
    if (!STAFF_BOOKING_STATES.includes(parsed.state)) bookingFilter._id = { $exists: false };
    else bookingFilter.state = parsed.state;
  }
  if (parsed.channel === 'COUNTER') bookingFilter.createdChannel = 'COUNTER';
  else if (parsed.channel === 'ONLINE') bookingFilter.createdChannel = { $ne: 'COUNTER' };
  if (parsed.search) {
    const pattern = escapeRegex(parsed.search);
    const strippedCode = stripBookingCodePrefix(parsed.search);
    const strippedPattern = strippedCode ? escapeRegex(strippedCode) : '';
    const or = [
      { bookingCode: { $regex: pattern, $options: 'i' } },
      { code: { $regex: pattern, $options: 'i' } }
    ];
    if (strippedPattern && strippedPattern !== pattern) {
      or.push({ bookingCode: { $regex: strippedPattern, $options: 'i' } }, { code: { $regex: strippedPattern, $options: 'i' } });
    }
    if (/^[a-f0-9]{24}$/i.test(strippedCode)) {
      or.push({ _id: new Types.ObjectId(strippedCode) });
    } else if (/^[a-f0-9]{6,23}$/i.test(strippedCode)) {
      or.push({
        $expr: {
          $regexMatch: {
            input: { $toString: '$_id' },
            regex: `${strippedCode}$`,
            options: 'i'
          }
        }
      });
    }
    if (matchedUserIds.length) or.push({ customerId: { $in: matchedUserIds } });
    bookingFilter.$or = or;
  }

  const groomingAllowed = parsed.workflow !== 'VISIT_BASED' && (!parsed.location || parsed.location === 'FACILITY');
  const groomingFilter = { counterProfileHidden: { $ne: true } };
  if (parsed.state) groomingFilter.status = parsed.state;
  if (parsed.channel === 'COUNTER') groomingFilter.createdChannel = 'COUNTER';
  else if (parsed.channel === 'ONLINE') groomingFilter.createdChannel = { $ne: 'COUNTER' };
  if (parsed.from || parsed.to) {
    groomingFilter['slot.localDate'] = {
      ...(parsed.from ? { $gte: parsed.from } : {}),
      ...(parsed.to ? { $lte: parsed.to } : {})
    };
  }
  if (parsed.search) {
    const pattern = escapeRegex(parsed.search);
    const strippedCode = stripBookingCodePrefix(parsed.search);
    const strippedPattern = strippedCode ? escapeRegex(strippedCode) : '';
    const or = [{ code: { $regex: pattern, $options: 'i' } }];
    if (strippedPattern && strippedPattern !== pattern) {
      or.push({ code: { $regex: strippedPattern, $options: 'i' } });
    }
    if (/^[a-f0-9]{24}$/i.test(strippedCode)) {
      or.push({ _id: new Types.ObjectId(strippedCode) });
    } else if (/^[a-f0-9]{6,23}$/i.test(strippedCode)) {
      or.push({
        $expr: {
          $regexMatch: {
            input: { $toString: '$_id' },
            regex: `${strippedCode}$`,
            options: 'i'
          }
        }
      });
    }
    if (matchedUserIds.length) or.push({ customerId: { $in: matchedUserIds } });
    groomingFilter.$or = or;
  }

  const [bookingRows, groomingRows] = await Promise.all([
    parsed.workflow === 'GROOMING'
      ? Promise.resolve([])
      : connection.db.collection('bookings').find(bookingFilter, {
        projection: {
          _id: 1, bookingCode: 1, code: 1, customerId: 1, visitIds: 1, state: 1, createdAt: 1,
          createdChannel: 1, paymentState: 1, paymentMode: 1, paymentDeadlineAt: 1,
          'paymentSnapshot.amountVnd': 1, cancellationReason: 1, closeReason: 1,
          'checkoutSnapshot.customerVisits.startAt': 1, 'checkoutSnapshot.customerVisits.endAt': 1,
          'checkoutSnapshot.customerVisits.location': 1,
          'checkoutSnapshot.customerVisits.snapshots.serviceName': 1,
          'checkoutSnapshot.customerVisits.snapshots.careMinutes': 1,
          'checkoutSnapshot.customerVisits.snapshots.pets.name': 1,
          'checkoutSnapshot.customerVisits.snapshots.care.pets.name': 1
        },
        maxTimeMS: 5000
      }).sort({ _id: -1 }).limit(fetchCap).toArray(),
    groomingAllowed
      ? connection.db.collection('groomingappointments').find(groomingFilter, { maxTimeMS: 5000 })
        .sort({ bookedAt: -1, _id: -1 }).limit(fetchCap).toArray()
      : Promise.resolve([])
  ]);

  const bookingIds = bookingRows.map(r => r._id);
  const customerIds = [...new Set([
    ...bookingRows.map(r => r.customerId),
    ...groomingRows.map(r => r.customerId)
  ].filter(Boolean).map(String))].filter(Types.ObjectId.isValid).map(v => new Types.ObjectId(v));

  const [visits, users] = await Promise.all([
    bookingIds.length
      ? connection.db.collection('visits').find(
        { bookingId: { $in: bookingIds }, state: { $ne: 'SUPERSEDED' } },
        {
          projection: {
            bookingId: 1, state: 1, location: 1, startAt: 1, endAt: 1, cancellationReason: 1, cancellationFeeVnd: 1,
            'snapshots.serviceName': 1, 'snapshots.careMinutes': 1, 'snapshots.pets.name': 1, 'snapshots.care.pets.name': 1
          },
          maxTimeMS: 3000
        }
      ).sort({ startAt: 1, _id: 1 }).toArray()
      : Promise.resolve([]),
    customerIds.length
      ? connection.db.collection('users').find({ _id: { $in: customerIds } }, { projection: { displayName: 1 }, maxTimeMS: 2000 }).toArray()
      : Promise.resolve([])
  ]);

  const visitsByBooking = new Map();
  for (const visit of visits) {
    const key = String(visit.bookingId);
    if (!visitsByBooking.has(key)) visitsByBooking.set(key, []);
    visitsByBooking.get(key).push(visit);
  }
  const customerNames = new Map(users.map(u => [String(u._id), u.displayName ?? null]));

  const fromMs = parsed.from ? Date.parse(`${parsed.from}T00:00:00+07:00`) : null;
  const toMs = parsed.to ? Date.parse(`${parsed.to}T00:00:00+07:00`) + 86400000 : null;

  const mappedBookings = bookingRows.map(row => {
    const key = String(row._id);
    const liveVisits = visitsByBooking.get(key) ?? [];
    const snapshotVisits = row.checkoutSnapshot?.customerVisits ?? [];
    const sourceVisits = liveVisits.length > 0 ? liveVisits : snapshotVisits;
    const sortedStarts = sourceVisits.map(v => isoOrNull(v.startAt)).filter(Boolean).sort();
    const locations = [...new Set(sourceVisits.map(v => v.location).filter(Boolean))];
    const serviceLocation = locations.length === 1 ? locations[0] : (locations.length > 1 ? 'MIXED' : 'HOME');
    const services = [...new Set([...snapshotVisits, ...liveVisits].map(v => v.snapshots?.serviceName).filter(Boolean))];
    const durations = [...new Set([...snapshotVisits, ...liveVisits].map(v => v.snapshots?.careMinutes).filter(v => Number.isSafeInteger(v) && v > 0))];
    const petNames = [...new Set([...snapshotVisits, ...liveVisits]
      .flatMap(v => (v.snapshots?.pets?.length ? v.snapshots.pets : v.snapshots?.care?.pets) ?? [])
      .map(p => p?.name?.trim()).filter(Boolean))];
    const paymentStatus = row.paymentState === 'PAID'
      ? 'PAID'
      : row.state === 'AWAITING_PAYMENT'
        ? 'AWAITING_PAYMENT'
        : ['CANCELLED', 'PAYMENT_EXPIRED'].includes(row.state) ? 'NO_CHARGE' : 'UNPAID';
    const totalVnd = Number.isSafeInteger(row.paymentSnapshot?.amountVnd) ? row.paymentSnapshot.amountVnd : null;
    const createdIso = isoOrNull(row.createdAt);
    return {
      id: key,
      _kind: 'VISIT_BASED',
      _locations: locations.length ? locations : ['HOME'],
      bookingCode: row.bookingCode ?? row.code ?? null,
      customerName: row.customerId ? (customerNames.get(String(row.customerId)) ?? null) : null,
      serviceName: services.join(', '),
      durationMinutes: durations[0] ?? null,
      petNames,
      visitCount: liveVisits.length || snapshotVisits.length || row.visitIds?.length || 0,
      firstVisitAt: sortedStarts[0] ?? null,
      lastVisitAt: sortedStarts.at(-1) ?? null,
      visitTimes: sortedStarts.slice(0, 60),
      state: row.state,
      paymentMode: row.paymentMode ?? null,
      paymentState: row.paymentState ?? null,
      paymentStatus,
      invoiceStatus: row.paymentState === 'PAID' || row.state === 'COMPLETED' ? 'PENDING_PROVIDER_CONFIG' : 'NOT_DUE',
      totalVnd,
      remainingDueVnd: paymentStatus === 'PAID' || paymentStatus === 'NO_CHARGE' ? 0 : (totalVnd ?? 0),
      executionWorkflow: 'VISIT_BASED',
      serviceLocation,
      bookingChannel: row.createdChannel ?? 'ONLINE',
      detailUrl: `/staff/bookings/${encodeURIComponent(key)}`,
      paymentDeadlineAt: isoOrNull(row.paymentDeadlineAt),
      closeReason: deriveCloseReason(row, liveVisits),
      createdAt: createdIso,
      _sortMs: parsed.sortBy === 'startAt'
        ? (sortedStarts[0] ? Date.parse(sortedStarts[0]) : 0)
        : (createdIso ? Date.parse(createdIso) : 0)
    };
  });

  const mappedGrooming = groomingRows.map(doc => {
    const key = String(doc._id);
    const payable = calculateGroomingPayable(doc);
    const services = [...new Set((doc.pets ?? []).flatMap(p => (p.services ?? []).map(s => s.name)).filter(Boolean))];
    const petNames = (doc.pets ?? []).map(p => p.petSnapshot?.name).filter(Boolean);
    const startIso = isoOrNull(doc.slot?.startAt);
    const endIso = isoOrNull(doc.slot?.endAt);
    const createdIso = isoOrNull(doc.bookedAt ?? doc.createdAt);
    const prepaidAmountVnd = Number.isSafeInteger(doc.prepaid?.amountVnd) ? doc.prepaid.amountVnd : 0;
    const isBookedOrActiveCounterPaid = ['BOOKED', 'CHECKED_IN'].includes(doc.status)
      && doc.createdChannel === 'COUNTER'
      && (doc.counterPaymentState === 'PAID' || prepaidAmountVnd > 0);
    const paymentStatus = isCounterPaidGroomingNoShow(doc) ? 'PAID'
      : doc.createdChannel === 'COUNTER' && doc.counterPaymentState === 'AWAITING_PAYMENT'
        ? 'AWAITING_PAYMENT'
        : ['CANCELLED', 'NO_SHOW', 'CLOSED_NO_CHARGE'].includes(doc.status) && (!payable.valid || (payable.prepaidAppliedVnd + payable.paidVnd) === 0)
          ? 'NO_CHARGE'
          : doc.status === 'NOT_PAID' || (payable.valid && payable.remainingDueVnd > 0)
            ? (payable.valid && (payable.prepaidAppliedVnd > 0 || payable.paidVnd > 0) ? 'PARTIAL' : 'UNPAID')
            : (isBookedOrActiveCounterPaid || (payable.valid && (payable.prepaidAppliedVnd + payable.paidVnd > 0)) ? 'PAID' : 'UNPAID');
    const totalVnd = payable.valid && payable.grossTotalVnd > 0 ? payable.grossTotalVnd : (doc.pricing?.totalVnd ?? null);
    const remainingDueVnd = payable.valid ? payable.remainingDueVnd : 0;
    return {
      id: key,
      _kind: 'GROOMING',
      _locations: ['FACILITY'],
      bookingCode: doc.code ?? null,
      customerName: doc.customerId ? (customerNames.get(String(doc.customerId)) ?? null) : null,
      serviceName: services.join(', ') || 'Spa / Grooming tại cửa hàng',
      durationMinutes: Math.max(60, ...(doc.pets ?? []).map(p => p.durationMinutes || 60)),
      petNames,
      visitCount: 1,
      firstVisitAt: startIso,
      lastVisitAt: endIso,
      visitTimes: startIso ? [startIso] : [],
      state: doc.status,
      paymentMode: doc.createdChannel === 'COUNTER' ? 'PREPAY' : 'POSTPAY',
      paymentState: paymentStatus === 'PAID' ? 'PAID' : 'UNPAID',
      paymentStatus,
      invoiceStatus: paymentStatus === 'PAID' || ['HANDED_BACK_PAID', 'NOT_PAID'].includes(doc.status) ? 'PENDING_PROVIDER_CONFIG' : 'NOT_DUE',
      totalVnd,
      remainingDueVnd,
      executionWorkflow: 'GROOMING',
      serviceLocation: 'FACILITY',
      bookingChannel: doc.createdChannel ?? 'ONLINE',
      detailUrl: `/staff/grooming?code=${encodeURIComponent(doc.code ?? '')}`,
      paymentDeadlineAt: isoOrNull(doc.counterPaymentDeadlineAt),
      closeReason: doc.cancellation?.reason ?? doc.unpaidReason ?? null,
      createdAt: createdIso,
      _sortMs: parsed.sortBy === 'startAt'
        ? (startIso ? Date.parse(startIso) : 0)
        : (createdIso ? Date.parse(createdIso) : 0)
    };
  });

  const combined = [...mappedBookings, ...mappedGrooming].filter(item => {
    if (parsed.location && !item._locations.includes(parsed.location)) return false;
    if (parsed.paymentState && item.paymentStatus !== parsed.paymentState) return false;
    if (fromMs !== null || toMs !== null) {
      const hasInRange = item.visitTimes.some(ts => {
        const ms = Date.parse(ts);
        return (fromMs === null || ms >= fromMs) && (toMs === null || ms < toMs);
      });
      if (!hasInRange) return false;
    }
    return true;
  });

  combined.sort((a, b) => (b._sortMs - a._sortMs) || b.id.localeCompare(a.id));

  const afterCursor = decodedCursor
    ? combined.filter(item => item._sortMs < decodedCursor.sortMs
      || (item._sortMs === decodedCursor.sortMs && item.id < decodedCursor.id))
    : combined;

  const page = afterCursor.slice(0, parsed.limit).map(item => {
    const clean = { ...item };
    delete clean._kind;
    delete clean._locations;
    delete clean._sortMs;
    return clean;
  });
  const hasMore = afterCursor.length > parsed.limit;
  const last = afterCursor[parsed.limit - 1];
  return {
    items: page,
    nextCursor: hasMore && last ? cursor.encode({ id: last.id, sortMs: last._sortMs }, context) : null
  };
}
