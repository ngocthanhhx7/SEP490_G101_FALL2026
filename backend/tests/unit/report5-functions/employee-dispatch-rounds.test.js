import { expect, jest, test } from '@jest/globals';
import { Types } from 'mongoose';

// Storage readiness is infrastructure. Run actual dispatch/invitation decisions.
jest.unstable_mockModule('../../../src/services/employee-scheduling/scheduling-storage.service.js',
  () => ({ assertEmployeeSchedulingStorage: jest.fn(async () => {}) }));
const { createEmployeeDispatchService } = await import('../../../src/services/employee-scheduling/employee-dispatch.service.js');

const NOW = Date.parse('2026-11-27T14:30:00Z');
const HOUR = 3600000;
const id = n => n.toString(16).padStart(24, '0');
const oid = n => new Types.ObjectId(id(n));

function query(rows) {
  const q = { session: () => q, sort: () => q, limit: () => q, lean: async () => rows, toArray: async () => rows };
  return q;
}

function makeDispatch({ scores = [], previous = [], requestedSitterId, review = false } = {}) {
  const people = scores.map((_, i) => id(30 + i));
  const visit = { _id: oid(1), bookingId: oid(2), areaCode: 'AREA_1', location: 'HOME',
    serviceId: oid(3), state: 'SCHEDULED', sitterId: null, version: 1,
    startAt: new Date(NOW + 36 * HOUR), endAt: new Date(NOW + 37 * HOUR),
    requestedSitterId, snapshots: { serviceName: 'TEST care', pets: [] },
    ...(review ? { dispatchReview: { code: 'STAFF_REVIEW_REQUIRED' } } : {}) };
  const booking = { _id: visit.bookingId, state: 'DISPATCH_PENDING', carePlanState: 'APPROVED',
    paymentMode: 'PREPAY', paymentState: 'PAID', paymentSnapshot: { amountVnd: 100000 } };
  const offers = {
    collection: { name: 'testoffers' }, db: { models: { PayrollMonthGuard: {} }, model: () => ({}) },
    find: filter => query(filter.$or ? previous.map(sitterId => ({ sitterId })) : []),
    exists: () => ({ session: async () => previous.length > 0 }), updateMany: jest.fn(async () => ({ modifiedCount: 0 })),
    create: jest.fn(async rows => rows.map((row, i) => ({ ...row, _id: oid(100 + i) })))
  };
  const visits = {
    aggregate: jest.fn().mockImplementationOnce(() => query([])).mockImplementationOnce(() => query([visit])),
    findOne: async () => visit,
    updateOne: jest.fn(async () => ({ matchedCount: 1 })),
    findOneAndUpdate: jest.fn(async () => visit)
  };
  const cols = {
    visits, bookings: { findOne: async () => booking },
    payments: { findOne: async () => ({ receiptMoney: { currency: 'VND', amountVnd: 100000 } }) },
    users: {
      findOneAndUpdate: async () => ({ _id: oid(10), roles: ['STAFF'] }),
      find: filter => query(filter._id?.$in?.map(_id => ({ _id, displayName: 'TEST sitter' })) ?? [])
    },
    sitterstatuses: { find: () => query(people.map(userId => ({ userId }))) },
    notifications: { updateOne: jest.fn(async () => ({ matchedCount: 1 })) }
  };
  const ranker = jest.fn(async ({ sitterIds }) => ({
    sitterIds: [...sitterIds].sort((a,b) => scores[people.indexOf(b)] - scores[people.indexOf(a)]),
    scoresBySitterId: Object.fromEntries(people.map((p,i) => [p,scores[i]]))
  }));
  const scheduler = createEmployeeDispatchService({ clock: () => NOW, ranker, repository: {
    models: { EmployeeVisitOffer: offers,
      EmployeeAvailability: { find: filter => query(people.filter(p => !filter._id || p === filter._id).map(_id => ({ _id }))) },
      EmployeeScheduleCommand: { findById: () => query(null), create: jest.fn() },
      EmployeeScheduleEvent: { distinct: async () => [], create: jest.fn() } },
    contractAt: async () => ({employmentType:'PART_TIME'}), col: name => cols[name],
    uow: { run: work => work({}) },
    employeeGuard: jest.fn(async () => {}),
    eligible: jest.fn(async () => ({ weeklyWorkMinutes: 60, arrivalTravelMinutes: 5, adjacentTravelMinutes: 5 })),
    areaKeys: async () => ['AREA_1'], coverageAreas: [{ code: 'AREA_1' }]
  }});
  return { scheduler, people, offers, visits };
}

test.each([1, 2, 3, 4])('EMP-DISPATCH-03-SRS2123-FIRST-%i offers every eligible sitter on first round', async count => {
  const { scheduler, people, offers } = makeDispatch({ scores: [90,80,70,60].slice(0,count) });
  await expect(scheduler.runBatch()).resolves.toEqual({ processed: 1, invited: 1, review: 0 });
  expect(offers.create).toHaveBeenCalledTimes(1);
  expect(offers.create.mock.calls[0][0].map(row => row.sitterId)).toEqual(people);
});

test('EMP-DISPATCH-03-SRS2123-NONE writes staff review when no sitter is eligible', async () => {
  const { scheduler, offers, visits } = makeDispatch();
  await expect(scheduler.runBatch()).resolves.toEqual({ processed: 1, invited: 0, review: 1 });
  expect(offers.create).not.toHaveBeenCalled();
  expect(visits.findOneAndUpdate).toHaveBeenCalledWith(expect.any(Object),
    expect.objectContaining({ $set: expect.objectContaining({ dispatchReview: expect.objectContaining({ code: 'NO_ELIGIBLE_SITTER' }) }) }),
    expect.any(Object));
});

test('EMP-DISPATCH-03-SRS2123-TIE invites all tied at raw fifth score and excludes someone with only the same displayed score', async () => {
  const { scheduler, people, offers } = makeDispatch({ scores: [95,91,89,80,77.01,77.01,77] });
  await expect(scheduler.runBatch()).resolves.toEqual({ processed: 1, invited: 1, review: 0 });
  expect(offers.create.mock.calls[0][0].map(row => row.sitterId)).toEqual(people.slice(0,6));
});

test('EMP-DISPATCH-03-SRS2123-LATER does not automatically offer if fewer than five remain after a round', async () => {
  const { scheduler, offers, visits } = makeDispatch({ scores: [90,80,70,60,50,40,30], previous: [30,31,32,33,34].map(id) });
  await expect(scheduler.runBatch()).resolves.toEqual({ processed: 1, invited: 0, review: 1 });
  expect(offers.create).not.toHaveBeenCalled();
  expect(visits.findOneAndUpdate).toHaveBeenCalledTimes(1);
});

test('EMP-DISPATCH-03-SRS2123-PREFERRED invites only the sitter named by the customer', async () => {
  const { scheduler, offers } = makeDispatch({ scores: [90, 60], requestedSitterId: oid(31) });
  await expect(scheduler.runBatch()).resolves.toEqual({ processed: 1, invited: 1, review: 0 });
  expect(offers.create.mock.calls[0][0].map(row => row.sitterId)).toEqual([id(31)]);
});
