import { describe, expect, it, jest } from '@jest/globals';
import { Types } from 'mongoose';
import { proposalConfirmationInput } from '../../../src/validators/employee-scheduling.validator.js';
import { parseConfirmReturned } from '../../../src/validators/product-order-management.validator.js';
import { createBookingChangeController } from '../../../src/controllers/booking-change.controller.js';
import { createServiceWorkflowController } from '../../../src/controllers/service-workflow.controller.js';
import { createBookingChangeStore } from '../../../src/services/booking-change/booking-change-store.js';
import { createServiceWorkflowService } from '../../../src/services/care/service-workflow.service.js';
import { workflowHash } from '../../../src/services/care/workflow-snapshot.service.js';
import { createVisitEvidenceQuota } from '../../../src/services/care/visit-evidence-quota.service.js';
import { validateWorkflowTask } from '../../../src/validators/service-workflow.validator.js';
import { digest } from '../../../src/validators/pet-care.validator.js';

const NOW = new Date('2027-01-10T02:00:00.000Z');
const HOUR = 3600000;
const IDS = {
  customer: '111111111111111111111111',
  sitter: '222222222222222222222222',
  staff: '333333333333333333333333',
  admin: '444444444444444444444444',
  booking: '555555555555555555555555',
  visit: '666666666666666666666666',
  service: '777777777777777777777777',
  change: '888888888888888888888888',
  pet: '999999999999999999999999'
};

const oid = (key) => new Types.ObjectId(IDS[key] ?? key);
const later = (hours) => new Date(+NOW + hours * HOUR);
const makeActor = (role = 'CUSTOMER') => ({
  userId: IDS[{ CUSTOMER: 'customer', PET_SITTER: 'sitter', STAFF: 'staff', ADMIN: 'admin' }[role]],
  state: 'ACTIVE',
  roles: [role]
});
const validationError = expect.objectContaining({ status: 422, code: 'VALIDATION_FAILED' });

function field(row, key) {
  return key.split('.').reduce((x, k) => x?.[k], row);
}

function equalVal(a, b) {
  return a instanceof Date || b instanceof Date ? +a === +b : String(a) === String(b);
}

function matches(row, filter = {}) {
  return Object.entries(filter).every(([key, wanted]) => {
    if (key === '$or') return wanted.some((x) => matches(row, x));
    if (key === '$and') return wanted.every((x) => matches(row, x));
    const value = field(row, key);
    const member = (x) => (
      Array.isArray(value)
        ? value.some((v) => equalVal(v, x))
        : x === null ? (value === null || value === undefined) : equalVal(value, x)
    );
    if (Array.isArray(wanted)) {
      return Array.isArray(value) && value.length === wanted.length && value.every((v, i) => equalVal(v, wanted[i]));
    }
    if (wanted && typeof wanted === 'object' && !(wanted instanceof Date) && !wanted.toHexString) {
      return Object.entries(wanted).every(([op, x]) => {
        if (op === '$elemMatch') return Array.isArray(value) && value.some((item) => matches(item, x));
        if (op === '$in') return x.some(member);
        if (op === '$nin') return !x.some(member);
        if (op === '$ne') return !member(x);
        if (op === '$exists') return (value !== undefined) === x;
        if (op === '$gt') return value > x;
        if (op === '$gte') return value >= x;
        if (op === '$lt') return value < x;
        if (op === '$lte') return value <= x;
        throw new Error(`Unsupported query operator: ${op}`);
      });
    }
    return member(wanted);
  });
}

function putField(row, key, value) {
  const keys = key.split('.');
  const end = keys.pop();
  let dest = row;
  for (const k of keys) dest = dest[k] ??= {};
  dest[end] = value;
}

function applyUpdate(row, update) {
  for (const [k, v] of Object.entries(update.$set ?? {})) putField(row, k, v);
  for (const [k, v] of Object.entries(update.$inc ?? {})) putField(row, k, (field(row, k) ?? 0) + v);
  for (const k of Object.keys(update.$unset ?? {})) {
    const keys = k.split('.');
    const last = keys.pop();
    let dest = row;
    for (const s of keys) dest = dest?.[s];
    if (dest) delete dest[last];
  }
}

function makeQuery(read) {
  let sortSpec = null;
  let limitVal = Infinity;
  const resolveValue = () => {
    let v = typeof read === 'function' ? read() : read;
    if (Array.isArray(v)) {
      v = [...v];
      if (sortSpec) {
        v.sort((a, b) => {
          for (const [k, d] of Object.entries(sortSpec)) {
            const x = field(a, k);
            const y = field(b, k);
            if (x < y) return -d;
            if (x > y) return d;
          }
          return 0;
        });
      }
      v = v.slice(0, limitVal);
    }
    return v;
  };
  const q = {
    select: () => q,
    session: () => q,
    sort: (s) => { sortSpec = s; return q; },
    limit: (n) => { limitVal = n; return q; },
    lean: async () => resolveValue(),
    toArray: async () => resolveValue(),
    next: async () => resolveValue()?.[0] ?? null,
    then: (ok, bad) => Promise.resolve(resolveValue()).then(ok, bad)
  };
  return q;
}

function makeMemoryDb(seed = {}) {
  const data = { ...seed };
  const collections = new Map();
  const models = {};
  const session = { synthetic: true };

  function col(name) {
    if (collections.has(name)) return collections.get(name);
    data[name] ??= [];
    const c = {
      name,
      collectionName: name,
      find: jest.fn((filter) => makeQuery(() => data[name].filter((row) => matches(row, filter)))),
      findOne: jest.fn((filter) => makeQuery(() => data[name].find((row) => matches(row, filter)) ?? null)),
      findById: jest.fn((id) => makeQuery(() => data[name].find((row) => equalVal(row._id, id)) ?? null)),
      exists: jest.fn((filter) => makeQuery(() => (data[name].find((row) => matches(row, filter)) ? { _id: 'present' } : null))),
      countDocuments: jest.fn((filter) => makeQuery(() => data[name].filter((row) => matches(row, filter)).length)),
      insertOne: jest.fn(async (row) => {
        row._id ??= new Types.ObjectId();
        data[name].push(row);
        return { insertedId: row._id };
      }),
      create: jest.fn(async (rows) => {
        const list = Array.isArray(rows) ? rows : [rows];
        for (const r of list) {
          r._id ??= new Types.ObjectId();
          data[name].push(r);
        }
        return Array.isArray(rows) ? list : list[0];
      }),
      updateOne: jest.fn(async (filter, update, options = {}) => {
        let row = data[name].find((r) => matches(r, filter));
        if (!row && options.upsert) {
          row = { ...filter, ...update.$setOnInsert };
          data[name].push(row);
        }
        if (!row) return { matchedCount: 0, modifiedCount: 0 };
        applyUpdate(row, update);
        return { matchedCount: 1, modifiedCount: 1 };
      }),
      updateMany: jest.fn(async (filter, update) => {
        const rows = data[name].filter((r) => matches(r, filter));
        rows.forEach((r) => applyUpdate(r, update));
        return { matchedCount: rows.length, modifiedCount: rows.length };
      }),
      findOneAndUpdate: jest.fn((filter, update) => makeQuery(() => {
        const row = data[name].find((r) => matches(r, filter));
        if (row) applyUpdate(row, update);
        return row ?? null;
      })),
      deleteOne: jest.fn(async (filter) => {
        const idx = data[name].findIndex((r) => matches(r, filter));
        if (idx >= 0) data[name].splice(idx, 1);
        return { deletedCount: idx >= 0 ? 1 : 0 };
      }),
      listIndexes: () => makeQuery([
        { name: '_id_', key: { _id: 1 } },
        { key: { serviceId: 1, revision: -1 }, unique: true }
      ])
    };
    collections.set(name, c);
    return c;
  }

  const connection = {
    models,
    transaction: jest.fn(async (work) => work(session)),
    db: {
      collection: col,
      listCollections: jest.fn((filter) => makeQuery(() => (
        Object.keys(data).filter((name) => matches({ name }, filter)).map((name) => ({ name }))
      )))
    },
    model: (name, schema, collection) => {
      const key = collection ?? (name === 'SitterStatus' ? 'sitterstatuses' : `${name.toLowerCase()}s`);
      const c = col(key);
      const model = { ...c, modelName: name, schema, collection: c };
      models[name] = model;
      return model;
    }
  };

  return { data, col, connection, session };
}

function makeBookingFixture() {
  const visit = {
    _id: oid('visit'),
    bookingId: oid('booking'),
    sitterId: oid('sitter'),
    state: 'ASSIGNED',
    startAt: later(48),
    endAt: later(49),
    version: 0,
    checkInAt: null,
    petIds: [IDS.pet],
    snapshots: { baseVnd: 100000, surchargeVnd: 0 }
  };
  const booking = {
    _id: oid('booking'),
    customerId: oid('customer'),
    state: 'ASSIGNED',
    carePlanState: 'APPROVED',
    paymentMode: 'POSTPAY',
    version: 0,
    visitIds: [visit._id],
    bookingCode: 'SYNTHETIC-BOOKING'
  };
  const item = {
    visitId: IDS.visit,
    oldVersion: 0,
    oldStartAt: visit.startAt,
    oldEndAt: visit.endAt,
    newStartAt: later(72),
    newEndAt: later(73)
  };
  const change = {
    _id: oid('change'),
    bookingId: booking._id,
    customerId: booking.customerId,
    scope: 'VISIT',
    state: 'PENDING',
    version: 0,
    items: [item],
    pendingVisitIds: [IDS.visit],
    keptVisitIds: [],
    removedVisitIds: [],
    sentAt: NOW,
    expiresAt: later(42),
    recheckAt: NOW
  };
  const db = makeMemoryDb({
    users: [
      { _id: oid('customer'), state: 'ACTIVE', roles: ['CUSTOMER'], displayName: 'Khách thử' },
      { _id: oid('staff'), state: 'ACTIVE', roles: ['STAFF'], displayName: 'Nhân viên thử' },
      { _id: oid('admin'), state: 'ACTIVE', roles: ['ADMIN'], displayName: 'Quản trị thử' },
      { _id: oid('sitter'), state: 'ACTIVE', roles: ['PET_SITTER'], displayName: 'Người chăm sóc thử' }
    ],
    sitterstatuses: [{ userId: oid('sitter'), status: 'ACTIVE' }],
    pets: [{ _id: oid('pet'), ownerId: IDS.customer, state: 'ACTIVE' }],
    bookings: [booking],
    visits: [visit],
    bookingchangerequests: [],
    employeeschedulecommands: [],
    employeescheduleproposals: [],
    notifications: []
  });
  return { ...db, visit, booking, item, change };
}

function makeCareFixture() {
  const step = {
    stepId: 'food',
    title: 'Cho ăn',
    instructions: 'Theo hướng dẫn đã xác nhận',
    phase: 'EXECUTION',
    scope: 'PER_PET',
    inputType: 'CONFIRMATION',
    required: true,
    canSkip: true,
    safetyCritical: false,
    customerVisible: true,
    photoSlots: [],
    species: [],
    locations: [],
    fields: []
  };
  const definition = { title: 'Checklist thử', steps: [step] };
  const snapshot = { definition, hash: workflowHash(definition), revision: 1 };
  const visit = {
    _id: oid('visit'),
    bookingId: oid('booking'),
    sitterId: oid('sitter'),
    state: 'IN_PROGRESS',
    version: 0,
    startAt: later(-0.5),
    endAt: later(0.5),
    checkInAt: later(-0.25),
    location: 'HOME',
    snapshots: {
      workflow: snapshot,
      pets: [{ id: IDS.pet, name: 'Mèo thử', species: 'CAT' }],
      care: { tasks: ['Cho ăn'] }
    },
    workflowResults: []
  };
  visit.careAcknowledgement = { sitterId: IDS.sitter, version: digest(visit.snapshots.care) };
  const booking = {
    _id: oid('booking'),
    customerId: oid('customer'),
    state: 'IN_PROGRESS',
    visitIds: [visit._id]
  };
  const db = makeMemoryDb({
    visits: [visit],
    bookings: [booking],
    users: [
      { _id: oid('sitter'), state: 'ACTIVE', roles: ['PET_SITTER'] },
      { _id: oid('admin'), state: 'ACTIVE', roles: ['ADMIN'] }
    ],
    sitterstatuses: [{ userId: oid('sitter'), status: 'ACTIVE' }],
    cases: [],
    employeeschedulecommands: [],
    employeescheduleevents: [],
    services: [{ _id: oid('service'), workflowDraft: definition, workflowRevision: 0 }],
    serviceworkflowversions: []
  });
  return { ...db, visit, booking, definition, snapshot };
}

describe('November port - DatDT backend cases', () => {
  describe('M074-BE-employee-scheduling (SHIFT-IN-05)', () => {
    const validProposalBody = (overrides = {}) => ({
      expectedVersion: 0,
      selectedSlot: {
        startAt: '2026-11-18T08:00:00+07:00',
        endAt: '2026-11-18T09:00:00+07:00'
      },
      ...overrides
    });

    it('SHIFT-IN-05-UTCID01 preserves valid proposal confirmation with timezone offset', () => {
      const input = validProposalBody();
      expect(proposalConfirmationInput(input)).toEqual(input);
    });

    it('SHIFT-IN-05-UTCID08 rejects undefined selectedSlot with 422 VALIDATION_FAILED', () => {
      expect(() => proposalConfirmationInput(validProposalBody({ selectedSlot: undefined }))).toThrow(validationError);
    });

    it('SHIFT-IN-05-UTCID09 rejects null selectedSlot with 422 VALIDATION_FAILED', () => {
      expect(() => proposalConfirmationInput(validProposalBody({ selectedSlot: null }))).toThrow(validationError);
    });

    it('SHIFT-IN-05-UTCID10 rejects array selectedSlot with 422 VALIDATION_FAILED', () => {
      expect(() => proposalConfirmationInput(validProposalBody({ selectedSlot: [] }))).toThrow(validationError);
    });

    it('SHIFT-IN-05-UTCID11 rejects empty object selectedSlot with 422 VALIDATION_FAILED', () => {
      expect(() => proposalConfirmationInput(validProposalBody({ selectedSlot: {} }))).toThrow(validationError);
    });

    it('SHIFT-IN-05-UTCID12 rejects selectedSlot missing endAt with 422 VALIDATION_FAILED', () => {
      expect(() => proposalConfirmationInput(
        validProposalBody({ selectedSlot: { startAt: '2026-11-18T08:00:00+07:00' } })
      )).toThrow(validationError);
    });

    it('SHIFT-IN-05-UTCID13 rejects invalid timestamps in selectedSlot with 422 VALIDATION_FAILED', () => {
      expect(() => proposalConfirmationInput(
        validProposalBody({ selectedSlot: { startAt: 'x', endAt: 'x' } })
      )).toThrow(validationError);
    });
  });

  describe('M079-BE-product-order-management (ORDER-MGMT-IN-03)', () => {
    const productId = 'a'.repeat(24);
    const baseLine = { productId, resellableQuantity: 1 };
    const baseReturn = { reason: 'SHOP_FAULT', lines: [baseLine] };

    it('ORDER-MGMT-IN-03-UTCID01 accepts valid return reason and product line', () => {
      expect(parseConfirmReturned(baseReturn)).toEqual(baseReturn);
    });

    it('ORDER-MGMT-IN-03-UTCID02 normalizes CRLF note, drops blank note, and leaves negative quantity check to service', () => {
      expect(parseConfirmReturned({ ...baseReturn, note: ' First\r\nSecond ' }).note).toBe('First\nSecond');
      expect(parseConfirmReturned({ ...baseReturn, note: ' ' })).not.toHaveProperty('note');
      expect(
        parseConfirmReturned({ ...baseReturn, lines: [{ ...baseLine, resellableQuantity: -1 }] }).lines[0].resellableQuantity
      ).toBe(-1);
    });

    it('ORDER-MGMT-IN-03-UTCID03 rejects missing body, empty body, or unknown return reason', () => {
      for (const value of [undefined, {}, { ...baseReturn, reason: 'OTHER' }]) {
        expect(() => parseConfirmReturned(value)).toThrow(validationError);
      }
    });

    it('ORDER-MGMT-IN-03-UTCID04 rejects payload missing lines or missing reason', () => {
      for (const value of [{ reason: 'SHOP_FAULT' }, { lines: [baseLine] }]) {
        expect(() => parseConfirmReturned(value)).toThrow(validationError);
      }
    });

    it('ORDER-MGMT-IN-03-UTCID05 rejects unknown extra field on return confirmation body', () => {
      expect(() => parseConfirmReturned({ ...baseReturn, extra: true })).toThrow(validationError);
    });

    it('ORDER-MGMT-IN-03-UTCID06 rejects empty lines array or non-array lines', () => {
      for (const value of [{ ...baseReturn, lines: [] }, { ...baseReturn, lines: 'x' }]) {
        expect(() => parseConfirmReturned(value)).toThrow(validationError);
      }
    });

    it('ORDER-MGMT-IN-03-UTCID07 rejects return line missing productId or resellableQuantity', () => {
      const variants = [
        { ...baseReturn, lines: [{ productId }] },
        { ...baseReturn, lines: [{ resellableQuantity: 1 }] }
      ];
      for (const value of variants) {
        expect(() => parseConfirmReturned(value)).toThrow(validationError);
      }
    });

    it('ORDER-MGMT-IN-03-UTCID08 rejects invalid hex24 productId or extra field on return line', () => {
      const variants = [
        { ...baseReturn, lines: [{ ...baseLine, productId: 'bad' }] },
        { ...baseReturn, lines: [{ ...baseLine, extra: 1 }] }
      ];
      for (const value of variants) {
        expect(() => parseConfirmReturned(value)).toThrow(validationError);
      }
    });

    it('ORDER-MGMT-IN-03-UTCID09 rejects duplicate productId entries in return lines', () => {
      expect(() => parseConfirmReturned({ ...baseReturn, lines: [baseLine, baseLine] })).toThrow(validationError);
    });

    it('ORDER-MGMT-IN-03-UTCID10 rejects non-string numeric note value', () => {
      expect(() => parseConfirmReturned({ ...baseReturn, note: 5 })).toThrow(validationError);
    });

    it('ORDER-MGMT-IN-03-UTCID12 rejects return payload with 31 lines exceeding maximum of 30', () => {
      const thirtyOneLines = Array.from({ length: 31 }, (_, i) => ({
        ...baseLine,
        productId: i.toString(16).padStart(24, '0')
      }));
      expect(() => parseConfirmReturned({ ...baseReturn, lines: thirtyOneLines })).toThrow(validationError);
    });
  });

  describe('M146-BE-booking-change (BCH-CTL-03)', () => {
    const staffActor = { userId: 'qa-staff', roles: ['STAFF'] };
    const listQuery = { bookingId: IDS.booking };
    const listDto = { state: 'PENDING', messageCode: 'MSG53' };

    it('BCH-CTL-03-UTCID01 forwards staff actor and query to service.list and responds with HTTP 200', async () => {
      const list = jest.fn().mockResolvedValue(listDto);
      const controller = createBookingChangeController({ list });
      const res = { status: jest.fn().mockReturnThis(), json: jest.fn().mockReturnThis() };
      const req = { auth: staffActor, params: {}, body: {}, query: listQuery, get: () => '' };
      await controller.list(req, res);
      expect(list).toHaveBeenCalledTimes(1);
      expect(list).toHaveBeenCalledWith(staffActor, listQuery);
      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ data: listDto }));
    });

    it('BCH-CTL-03-UTCID02 propagates service.list error without calling res.json', async () => {
      const error = { status: 422, code: 'MSG54' };
      const list = jest.fn().mockRejectedValue(error);
      const controller = createBookingChangeController({ list });
      const res = { status: jest.fn().mockReturnThis(), json: jest.fn().mockReturnThis() };
      const req = { auth: staffActor, params: {}, body: {}, query: listQuery, get: () => '' };
      await expect(controller.list(req, res)).rejects.toBe(error);
      expect(list).toHaveBeenCalledTimes(1);
      expect(list).toHaveBeenCalledWith(staffActor, listQuery);
      expect(res.json).not.toHaveBeenCalled();
    });
  });

  describe('M149-BE-service-workflow (WF-CTL-03)', () => {
    const sitterActor = { userId: 'qa-sitter', roles: ['PET_SITTER'] };
    const visitDto = { visitId: IDS.visit, state: 'ASSIGNED' };

    it('WF-CTL-03-UTCID01 delegates visit workflow execution read and responds with HTTP 200', async () => {
      const read = jest.fn().mockResolvedValue(visitDto);
      const controller = createServiceWorkflowController({ templates: {}, execution: { read } });
      const res = { status: jest.fn().mockReturnThis(), json: jest.fn().mockReturnThis() };
      const req = { auth: sitterActor, params: { id: IDS.visit }, body: {}, query: {} };
      await controller.execution(req, res);
      expect(read).toHaveBeenCalledTimes(1);
      expect(read).toHaveBeenCalledWith(sitterActor, IDS.visit);
      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ data: visitDto }));
    });

    it('WF-CTL-03-UTCID02 propagates 403 FORBIDDEN error from execution.read without calling res.json', async () => {
      const error = { status: 403, code: 'FORBIDDEN' };
      const read = jest.fn().mockRejectedValue(error);
      const controller = createServiceWorkflowController({ templates: {}, execution: { read } });
      const res = { status: jest.fn().mockReturnThis(), json: jest.fn().mockReturnThis() };
      const req = { auth: sitterActor, params: { id: IDS.visit }, body: {}, query: {} };
      await expect(controller.execution(req, res)).rejects.toBe(error);
      expect(read).toHaveBeenCalledTimes(1);
      expect(read).toHaveBeenCalledWith(sitterActor, IDS.visit);
      expect(res.json).not.toHaveBeenCalled();
    });
  });

  describe('M152-BE-booking-change-store (BCH-STORE-06 & BCH-STORE-11)', () => {
    it('BCH-STORE-06-UTCID01 returns booking when requested by its owning customer', async () => {
      const f = makeBookingFixture();
      const store = createBookingChangeStore(f.connection);
      await expect(store.readBooking(IDS.booking, f.session, IDS.customer)).resolves.toBe(f.booking);
    });

    it('BCH-STORE-06-UTCID02 rejects reading a booking owned by another customer with 404', async () => {
      const f = makeBookingFixture();
      const store = createBookingChangeStore(f.connection);
      await expect(store.readBooking(IDS.booking, f.session, IDS.staff)).rejects.toMatchObject({ status: 404 });
    });

    it('BCH-STORE-11-UTCID01 keeps unexpired pending change request in PENDING and preserves old visit time', async () => {
      const f = makeBookingFixture();
      const store = createBookingChangeStore(f.connection);
      f.data.bookingchangerequests.push(f.change);
      await expect(store.reconcile(f.change, NOW, f.session)).resolves.toMatchObject({ state: 'PENDING' });
      expect(f.visit.startAt).toEqual(later(48));
    });

    it('BCH-STORE-11-UTCID02 expires pending request at exact expiresAt boundary and notifies customer', async () => {
      const f = makeBookingFixture();
      const store = createBookingChangeStore(f.connection);
      f.data.bookingchangerequests.push(f.change);
      const result = await store.reconcile(f.change, f.change.expiresAt, f.session);
      expect(result.state).toBe('EXPIRED');
      expect(f.data.notifications).toHaveLength(1);
      expect(f.visit.startAt).toEqual(later(48));
    });

    it('BCH-STORE-11-UTCID03 closes pending request when all visits in the request are cancelled', async () => {
      const f = makeBookingFixture();
      const store = createBookingChangeStore(f.connection);
      f.data.bookingchangerequests.push(f.change);
      f.visit.state = 'CANCELLED';
      f.visit.cancelledAt = NOW;
      const result = await store.reconcile(f.change, NOW, f.session);
      expect(result.state).toBe('CLOSED');
      expect(result.pendingVisitIds).toEqual([]);
    });

    it('BCH-STORE-11-UTCID04 leaves already-rejected request unchanged without updating storage', async () => {
      const f = makeBookingFixture();
      const store = createBookingChangeStore(f.connection);
      f.change.state = 'REJECTED';
      await expect(store.reconcile(f.change, later(100), f.session)).resolves.toMatchObject({ state: 'REJECTED' });
      expect(f.col('bookingchangerequests').findOneAndUpdate).not.toHaveBeenCalled();
    });
  });

  describe('M154-BE-service-workflow (WF-ADMIN-02)', () => {
    it('WF-ADMIN-02-UTCID01 allows Admin to save draft service workflow and increments workflowRevision', async () => {
      const f = makeCareFixture();
      const service = createServiceWorkflowService({ connection: f.connection, clock: () => +NOW });
      await service.mutate(
        makeActor('ADMIN'),
        IDS.service,
        'DRAFT',
        { expectedVersion: 0, definition: f.definition },
        'synthetic-workflow-key'
      );
      expect(f.data.services[0].workflowDraft.steps[0].title).toBe('Cho ăn');
      expect(f.data.services[0].workflowRevision).toBe(1);
    });

    it('WF-ADMIN-02-UTCID02 forbids Staff from mutating Admin workflow config and leaves revision unchanged', async () => {
      const f = makeCareFixture();
      const service = createServiceWorkflowService({ connection: f.connection, clock: () => +NOW });
      await expect(
        service.mutate(
          makeActor('STAFF'),
          IDS.service,
          'DRAFT',
          { expectedVersion: 0, definition: f.definition },
          'synthetic-workflow-key'
        )
      ).rejects.toMatchObject({ status: 403, code: 'FORBIDDEN' });
      expect(f.data.services[0].workflowRevision).toBe(0);
    });
  });

  describe('M155-BE-visit-evidence-quota (WF-MEDIA-01)', () => {
    function makeQuotaHarness() {
      const assignedSitterId = IDS.sitter;
      const visits = {
        findOne: async (filter) => (
          String(filter.sitterId) === assignedSitterId
            ? {
                _id: IDS.visit,
                bookingId: IDS.booking,
                state: 'IN_PROGRESS',
                startAt: later(-0.5),
                endAt: later(0.5),
                checkInAt: later(-0.5)
              }
            : null
        )
      };
      const cols = {
        visits,
        sitterstatuses: { findOne: async () => ({ status: 'ACTIVE' }) },
        bookings: { findOne: async () => ({ _id: IDS.booking }) }
      };
      return createVisitEvidenceQuota({
        connection: { db: { collection: (name) => cols[name] } },
        clock: () => +NOW
      });
    }

    it('WF-MEDIA-01-UTCID01 authorizes assigned sitter to upload evidence during in-progress visit', async () => {
      const authorize = makeQuotaHarness();
      await expect(
        authorize({ actor: makeActor('PET_SITTER'), visitId: IDS.visit, reserve: false })
      ).resolves.toBeUndefined();
    });

    it('WF-MEDIA-01-UTCID02 denies customer from uploading visit evidence as sitter', async () => {
      const authorize = makeQuotaHarness();
      await expect(
        authorize({ actor: makeActor('CUSTOMER'), visitId: IDS.visit, reserve: false })
      ).rejects.toMatchObject({ status: 404 });
    });

    it('WF-MEDIA-01-UTCID03 denies another pet sitter from uploading evidence for an unassigned visit', async () => {
      const authorize = makeQuotaHarness();
      await expect(
        authorize({
          actor: { userId: IDS.booking, roles: ['PET_SITTER'], state: 'ACTIVE' },
          visitId: IDS.visit,
          reserve: false
        })
      ).rejects.toMatchObject({ status: 404 });
    });
  });

  describe('M160-BE-service-workflow (WF-INPUT-08)', () => {
    const taskKey = `food:${IDS.pet}`;

    it('WF-INPUT-08-UTCID01 normalizes a COMPLETED workflow task payload with note', () => {
      const result = validateWorkflowTask({
        expectedVersion: 0,
        taskKey,
        status: 'COMPLETED',
        note: 'Đã cho ăn'
      });
      expect(result).toMatchObject({
        taskKey,
        status: 'COMPLETED',
        note: 'Đã cho ăn'
      });
    });

    it('WF-INPUT-08-UTCID02 normalizes a SKIPPED workflow task payload preserving skipReason', () => {
      const result = validateWorkflowTask({
        expectedVersion: 0,
        taskKey,
        status: 'SKIPPED',
        skipReason: 'Theo yêu cầu của khách'
      });
      expect(result).toMatchObject({
        taskKey,
        status: 'SKIPPED',
        skipReason: 'Theo yêu cầu của khách'
      });
    });

    it('WF-INPUT-08-UTCID03 rejects workflow task payload missing status', () => {
      expect(() => validateWorkflowTask({ expectedVersion: 0, taskKey })).toThrow(validationError);
    });
  });
});
