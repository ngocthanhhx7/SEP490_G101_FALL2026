import { Types } from 'mongoose';
import { stripBookingCodePrefix } from '../utils/booking-code.js';
import { createScopedCursor } from '../utils/scoped-cursor.js';
import { hasRole } from '../utils/roles.js';
import { fail, id } from '../validators/pet-care.validator.js';
import { parseStaffBookingsQuery } from '../validators/staff-bookings.validator.js';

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
        ...(parsed.to ? { to: parsed.to } : {})
      };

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
