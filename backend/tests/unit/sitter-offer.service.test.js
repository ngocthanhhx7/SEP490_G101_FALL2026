import { describe, expect, test } from '@jest/globals';
import { createSitterOfferService } from '../../src/services/sitter-offer.service.js';

const SITTER = 'sitter-1';
const OTHER = 'sitter-2';
const OFFER = 'offer-1';
const VISIT = 'visit-1';
const now = Date.parse('2026-10-15T00:00:00.000Z');
const actor = { userId: SITTER, roles: ['PET_SITTER'], state: 'ACTIVE' };

function offer(overrides = {}) {
  return { id: OFFER, visitId: VISIT, sitterId: SITTER, state: 'PENDING', version: 1,
    offeredAt: '2026-10-14T23:00:00.000Z', deadline: '2026-10-15T01:00:00.000Z',
    startAt: '2026-10-16T02:00:00.000Z', endAt: '2026-10-16T03:00:00.000Z',
    serviceName: 'Chăm sóc chó', areaCode: 'Q1', pets: [{ id: 'pet-1', name: 'Milo', species: 'DOG' }], ...overrides };
}

function visit(overrides = {}) {
  return { id: VISIT, visitId: VISIT, startAt: '2026-10-16T02:00:00.000Z', endAt: '2026-10-16T03:00:00.000Z', ...overrides };
}

function repository(seed = {}) {
  const state = { offer: offer(), visit: visit(), accepted: false, declined: false, calls: [], ...seed };
  const operations = new Map();
  let queue = Promise.resolve();
  return {
    state,
    async listOffers({ sitterId, limit }) {
      if (sitterId !== SITTER) return { items: [], nextCursor: null };
      return { items: state.offer ? [state.offer].slice(0, limit) : [], nextCursor: null };
    },
    async getOffer({ sitterId }) { return sitterId === SITTER ? globalThis.structuredClone(state.offer) : null; },
    async listAssignedVisits(query) {
      state.assignmentQuery = query;
      const { sitterId } = query;
      return { items: sitterId === SITTER ? (state.assignments ?? []) : [], nextCursor: null };
    },
    async runOfferCommand(command) {
      const prior = queue;
      let release;
      queue = new Promise(resolve => { release = resolve; });
      await prior;
      try {
        const fingerprint = JSON.stringify(command.payload);
        const existing = operations.get(command.idempotencyKey);
        if (existing) {
          if (existing.fingerprint !== fingerprint) throw Object.assign(new Error('reuse'), { status: 409, code: 'IDEMPOTENCY_KEY_REUSED' });
          return globalThis.structuredClone(existing.result);
        }
        const tx = {
          getOffer: async () => globalThis.structuredClone(state.offer),
          getVisit: async () => globalThis.structuredClone(state.visit),
          recheckEligibility: async ({ sitterId }) => ({ eligible: sitterId === SITTER && !state.suspended }),
          checkSlotAvailability: async () => state.slotAvailable !== false,
          acceptOffer: async ({ expectedVersion }) => {
            state.offer = { ...state.offer, state: 'ACCEPTED', version: expectedVersion + 1 };
            state.accepted = true; state.calls.push('accept');
            return { state: 'ACCEPTED', sitterId: SITTER, version: expectedVersion + 1, assignmentId: 'assignment-1' };
          },
          declineOffer: async ({ expectedVersion }) => {
            state.offer = { ...state.offer, state: 'DECLINED', version: expectedVersion + 1 };
            state.declined = true; state.calls.push('decline');
            return { state: 'DECLINED', version: expectedVersion + 1 };
          },
          appendAuditAndOutbox: async event => state.calls.push(event.type)
        };
        const result = await command.execute(tx);
        operations.set(command.idempotencyKey, { fingerprint, result: globalThis.structuredClone(result) });
        return result;
      } finally { release(); }
    }
  };
}

describe('sitter offer projections and commands', () => {
  test('lists bounded offers without private address or access fields', async () => {
    const repo = repository({
      offer: offer({
        pets: [
          { id: 'pet-1', name: 'Milo', species: 'DOG', previouslyCared: true },
          { id: 'pet-2', name: 'Bơ', species: 'CAT' }
        ]
      })
    });
    const service = createSitterOfferService({ repository: repo, clock: () => now });
    const result = await service.list(actor, { limit: 20 });
    expect(result.serverNow).toBe(new Date(now).toISOString());
    expect(result.items[0]).toMatchObject({
      id: OFFER,
      visitId: VISIT,
      canRespond: true,
      pets: [
        { id: 'pet-1', name: 'Milo', species: 'DOG', previouslyCared: true },
        { id: 'pet-2', name: 'Bơ', species: 'CAT' }
      ]
    });
    expect(result.items[0].pets[1]).not.toHaveProperty('previouslyCared');
    expect(result.items[0]).not.toHaveProperty('privateAccessNotes');
    expect(result.items[0]).not.toHaveProperty('address');
    const detail = await service.detail(actor, OFFER);
    expect(detail.pets[0].previouslyCared).toBe(true);
    await expect(service.list({ ...actor, roles: ['CUSTOMER'] })).rejects.toMatchObject({ status: 403 });
  });

  test('accepts assignment-state filters for the assigned schedule and preserves areaLabel', async () => {
    const repo = repository({
      assignments: [
        {
          id: VISIT, visitId: VISIT, sitterId: SITTER, state: 'ASSIGNED', version: 1,
          startAt: '2026-10-16T02:00:00.000Z', endAt: '2026-10-16T03:00:00.000Z',
          serviceName: 'Chăm sóc chó', areaCode: 'DISTRICT_HAI_BA_TRUNG', areaLabel: 'Khu vực Hai Bà Trưng', pets: []
        },
        {
          id: 'visit-2', visitId: 'visit-2', sitterId: SITTER, state: 'ASSIGNED', version: 1,
          startAt: '2026-10-16T04:00:00.000Z', endAt: '2026-10-16T05:00:00.000Z',
          serviceName: 'Chăm sóc mèo', areaCode: 'Q1', pets: []
        }
      ]
    });
    const service = createSitterOfferService({ repository: repo, clock: () => now });
    await expect(service.assignments(actor, { state: 'ASSIGNED' })).resolves.toMatchObject({
      items: [
        { visitId: VISIT, areaCode: 'DISTRICT_HAI_BA_TRUNG', areaLabel: 'Khu vực Hai Bà Trưng' },
        { visitId: 'visit-2', areaCode: 'Q1', areaLabel: 'Q1' }
      ]
    });
  });

  test('passes bounded date, area and state filters to the assigned-visit repository', async () => {
    const repo = repository();
    const service = createSitterOfferService({ repository: repo, clock: () => now });
    await service.assignments(actor, {
      fromDate: '2026-10-16', toDate: '2026-10-20', areaCode: 'DISTRICT_DONG_DA', state: 'ASSIGNED'
    });
    expect(repo.state.assignmentQuery).toMatchObject({ sitterId: SITTER, limit: 20, cursor: null, state: 'ASSIGNED',
      fromDate: '2026-10-16', toDate: '2026-10-20', areaCode: 'DISTRICT_DONG_DA' });
  });

  test.each([
    [{ fromDate: '2026-02-30' }],
    [{ fromDate: '2026-10-20', toDate: '2026-10-16' }],
    [{ areaCode: 'Đống Đa' }],
    [{ state: 'PENDING' }],
    [{ unknown: 'ignored' }]
  ])('rejects invalid assignment filters: %j', async filters => {
    const service = createSitterOfferService({ repository: repository(), clock: () => now });
    await expect(service.assignments(actor, filters)).rejects.toMatchObject({ status: 422, code: 'VALIDATION_FAILED' });
  });

  test('accept rechecks eligibility and slot inside the repository command', async () => {
    const repo = repository();
    const service = createSitterOfferService({ repository: repo, clock: () => now });
    await expect(service.accept(actor, OFFER, 1, 'accept-offer-1')).resolves.toMatchObject({ state: 'ASSIGNED', sitterId: SITTER });
    expect(repo.state.calls).toEqual(['accept', 'OfferAccepted']);
    await expect(service.accept(actor, OFFER, 1, 'accept-offer-1')).resolves.toMatchObject({ state: 'ASSIGNED' });
    expect(repo.state.calls).toHaveLength(2);
  });

  test.each([
    ['expired', { deadline: '2026-10-14T23:59:59.000Z' }, 'OFFER_EXPIRED'],
    ['revoked', { revoked: true }, 'OFFER_REVOKED'],
    ['suspended', { suspended: true }, 'SITTER_NOT_ELIGIBLE'],
    ['slot conflict', {}, 'SLOT_UNAVAILABLE']
  ])('%s offer acceptance is rejected without assignment', async (_name, changes, code) => {
    const repo = _name === 'suspended' ? repository({ suspended: true }) : repository({ offer: offer(changes) });
    if (_name === 'slot conflict') repo.state.slotAvailable = false;
    const service = createSitterOfferService({ repository: repo, clock: () => now });
    await expect(service.accept(actor, OFFER, 1, `accept-${_name.replace(/ /g, '-')}`)).rejects.toMatchObject({ code });
    expect(repo.state.accepted).toBe(false);
  });

  test('deadline is exclusive and decline requires a valid reason code', async () => {
    const repo = repository();
    const service = createSitterOfferService({ repository: repo, clock: () => now });
    await expect(service.decline(actor, OFFER, 1, 'decline-missing-reason'))
      .rejects.toMatchObject({ status: 422, code: 'VALIDATION_FAILED', details: { messageCode: 'MSG01' } });
    await expect(service.decline(actor, OFFER, 1, 'decline-invalid-reason', { reasonCode: 'UNKNOWN_REASON' }))
      .rejects.toMatchObject({ status: 422, code: 'VALIDATION_FAILED' });
    await expect(service.decline(actor, OFFER, 1, 'decline-free-text', 'Free text reason'))
      .rejects.toMatchObject({ status: 422, code: 'VALIDATION_FAILED' });
    expect(repo.state.declined).toBe(false);
    await expect(service.decline(actor, OFFER, 1, 'decline-offer-1', { reasonCode: 'SCHEDULE_CONFLICT', note: 'Bận việc riêng' }))
      .resolves.toMatchObject({ state: 'DECLINED', reasonCode: 'SCHEDULE_CONFLICT', note: 'Bận việc riêng', messageCode: 'MSG79' });
    expect(repo.state.calls).toEqual(['decline', 'OfferDeclined']);
  });

  test.each([
    ['another assignment', { sitterId: OTHER }, 'VISIT_ALREADY_ASSIGNED'],
    ['unverified payment', { paymentRequired: true, paymentStatus: 'PENDING' }, 'PAYMENT_REQUIRED'],
    ['directed mismatch', { directed: true, requestedSitterId: OTHER }, 'DIRECTED_SITTER_MISMATCH']
  ])('rejects acceptance when the visit has a %s guard', async (_name, changes, code) => {
    const repo = repository({ visit: visit(changes) });
    const service = createSitterOfferService({ repository: repo, clock: () => now });
    await expect(service.accept(actor, OFFER, 1, `accept-guard-${_name.replace(/ /g, '-')}`)).rejects.toMatchObject({ code });
    expect(repo.state.accepted).toBe(false);
  });

  test('does not allow another sitter to read an offer', async () => {
    const repo = repository();
    const service = createSitterOfferService({ repository: repo, clock: () => now });
    await expect(service.detail({ ...actor, userId: OTHER }, OFFER)).rejects.toMatchObject({ status: 404 });
  });
});
