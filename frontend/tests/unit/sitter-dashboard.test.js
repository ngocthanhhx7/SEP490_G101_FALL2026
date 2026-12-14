import { todaysVisits, waitingOffers } from '../../src/utils/sitter-dashboard.js';
import { createSitterDashboardApi } from '../../src/services/sitter-dashboard-api.js';

const asOf = '2026-12-14T02:00:00Z';
const now = Date.parse(asOf);
const offer = (id, seconds, changes) => ({ id, sitterId: 'me', state: 'PENDING', canRespond: true,
  deadline: new Date(now + seconds * 1000).toISOString(), ...changes });

test('only my open offers remain, nearest deadline first and never at the deadline', () => {
  const items = [offer('later', 61), offer('expired', -1), offer('now', 0), offer('accepted', 60, { state: 'ACCEPTED' }),
    offer('revoked', 60, { canRespond: false }), offer('other', 60, { sitterId: 'other' }), offer('first', 5)];
  expect(waitingOffers(items, 'me', now).map(row => row.id)).toEqual(['first', 'later']);
  expect(waitingOffers(items, 'me', now + 5000).map(row => row.id)).toEqual(['later']);
});

test('the dashboard consumes all pending offer pages', async () => {
  const request = jest.fn()
    .mockResolvedValueOnce({ data: { items: [offer('a', 45)], nextCursor: 'page2', serverNow: asOf } })
    .mockResolvedValueOnce({ data: { items: [offer('b', 60)], nextCursor: null, serverNow: asOf } });
  const { data } = await createSitterDashboardApi({ request }).waitingOffers({});
  expect(request.mock.calls[1][0]).toMatch(/cursor=page2.*state=PENDING/);
  expect(data.items.map(row => row.id)).toEqual(['a', 'b']);
});

test('accepted visits are sorted within the Vietnam calendar day without mutating the response', () => {
  const visit = (id, startsAt, state = 'ASSIGNED') => ({ id, startsAt, state });
  const items = [visit('late', '2026-12-14T16:59:59Z'), visit('past', '2026-12-13T16:59:59Z'),
    visit('first', '2026-12-13T17:00:00Z', 'COMPLETED'), visit('cancelled', asOf, 'CANCELLED'),
    visit('unassigned', asOf, 'SCHEDULED'), visit('now', asOf, 'IN_PROGRESS'), visit('next', '2026-12-14T17:00:00Z')];
  expect(todaysVisits(items, asOf).map(row => row.id)).toEqual(['first', 'now', 'late']);
  expect(items[0].id).toBe('late');
});
