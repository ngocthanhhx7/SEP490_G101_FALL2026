import { visitReasonStages } from './visit-board-query.service.js';
import { dispatchVisitPresentation } from './dispatch-visit-presentation.js';

// Read-only operational projection. It never assigns visits or creates check-in evidence.
export function createDispatchWorkspaceService({ col, clock, noteAccess }) {
  const names = [
    { $lookup: { from: 'users', localField: 'customerId', foreignField: '_id', as: 'customer' } },
    { $lookup: { from: 'users', localField: 'sitterId', foreignField: '_id', as: 'sitter' } },
    { $lookup: { from: 'bookings', localField: 'bookingId', foreignField: '_id', pipeline: [{ $project: { bookingCode: 1, code: 1 } }], as: 'booking' } },
  ];
  return {
    async read(actor) {
      const now = new Date(clock()),
        local = new Date(now.getTime() + 7 * 3600000).toISOString().slice(0, 10),
        start = new Date(local + 'T00:00:00+07:00'),
        end = new Date(start.getTime() + 86400000);
      const [result] = await col('visits')
        .aggregate(
          [
            { $match: { startAt: { $gte: start, $lt: end }, state: { $ne: 'SUPERSEDED' } } },
            {
              $facet: {
                summary: [
                  {
                    $group: {
                      _id: null,
                      total: { $sum: 1 },
                      completed: { $sum: { $cond: [{ $eq: ['$state', 'COMPLETED'] }, 1, 0] } },
                      inProgress: { $sum: { $cond: [{ $eq: ['$state', 'IN_PROGRESS'] }, 1, 0] } },
                      late: {
                        $sum: {
                          $cond: [
                            {
                              $and: [
                                { $eq: ['$state', 'ASSIGNED'] },
                                { $lte: ['$startAt', new Date(now.getTime() - 15 * 60000)] },
                                { $not: [{ $ifNull: ['$checkInAt', false] }] },
                              ],
                            },
                            1,
                            0,
                          ],
                        },
                      },
                    },
                  },
                ],
                items: [
                  { $sort: { startAt: 1, _id: 1 } },
                  { $limit: 51 },
                  ...(noteAccess ? visitReasonStages(+now) : []),
                  ...names,
                  {
                    $project: {
                      _id: 1, version: 1, __codes: 1, handoverRequired: 1, handoverAccepted: 1,
                      bookingId: 1,
                      startAt: 1,
                      endAt: 1,
                      state: 1,
                      areaCode: 1,
                      location: 1,
                      sitterId: 1,
                      checkInAt: 1,
                      checkOutAt: 1,
                      'snapshots.serviceName': 1,
                      'snapshots.serviceScope': 1,
                      'snapshots.pets.name': 1,
                      'dispatchReview.code': 1,
                      customerName: { $arrayElemAt: ['$customer.displayName', 0] },
                      sitterName: { $arrayElemAt: ['$sitter.displayName', 0] },
                      bookingCode: { $ifNull: [{ $arrayElemAt: ['$booking.bookingCode', 0] }, { $arrayElemAt: ['$booking.code', 0] }] },
                    },
                  },
                ],
              },
            },
          ],
          { maxTimeMS: 5000 },
        )
        .toArray();
      const permissions = await noteAccess?.permissions(actor, result.items);
      return {
        date: local,
        asOf: now,
        summary: result.summary[0] ?? { total: 0, completed: 0, inProgress: 0, late: 0 },
        hasMore: result.items.length > 50,
        items: result.items
          .slice(0, 50)
          .map((r) => ({
            id: String(r._id),
            ...permissions?.get(String(r._id)),
            bookingId: String(r.bookingId),
            bookingCode: r.bookingCode ?? null,
            ...dispatchVisitPresentation(r),
            unassignedOverdue: r.state === 'SCHEDULED' && !r.sitterId && r.startAt <= now,
            reviewCode: r.dispatchReview?.code ?? null,
            startAt: r.startAt,
            endAt: r.endAt,
            state: r.state,
            areaCode: r.areaCode,
            customerName: r.customerName ?? null,
            sitterName: r.sitterName ?? null,
            late:
              r.state === 'ASSIGNED' &&
              !r.checkInAt &&
              new Date(r.startAt) <= new Date(now.getTime() - 15 * 60000),
          })),
      };
    },
  };
}
