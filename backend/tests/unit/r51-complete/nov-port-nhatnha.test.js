import { describe, expect, it, jest } from '@jest/globals';
import { Types } from 'mongoose';
import { payrollAdjustmentDecisionInput } from '../../../src/validators/payroll.validator.js';
import { parseCreateProduct } from '../../../src/validators/product-management.validator.js';
import { createEmployeeSchedulingController } from '../../../src/controllers/employee-scheduling.controller.js';
import { createBookingChangeController } from '../../../src/controllers/booking-change.controller.js';
import { createVisitEvidenceAccess } from '../../../src/services/care/visit-evidence-access.service.js';
import { moveVisits } from '../../../src/services/booking-change/booking-change-assignments.js';
import { visitSlots } from '../../../src/services/booking-change/booking-change-policy.js';
import { createBookingChangeStore } from '../../../src/services/booking-change/booking-change-store.js';
import {
  captureServiceWorkflow,
  workflowHash,
  workflowTasks
} from '../../../src/services/care/workflow-snapshot.service.js';
import { createVisitHandoverService } from '../../../src/services/care/visit-handover.service.js';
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
      listIndexes: () => makeQuery([{ name: '_id_', key: { _id: 1 } }])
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
  const repository = {
    uow: { run: async (work) => work(db.session) },
    col: db.col,
    models: {
      EmployeeScheduleProposal: { findOne: db.col('employeescheduleproposals').findOne },
      EmployeeVisitOffer: { updateMany: jest.fn(async () => ({ modifiedCount: 1 })) },
      EmployeeVisitTravel: { deleteOne: jest.fn(async () => ({ deletedCount: 1 })) }
    },
    employeeGuard: jest.fn(async () => {}),
    eligible: jest.fn(async () => {})
  };
  return { ...db, visit, booking, item, change, repository };
}

function makeStep(overrides = {}) {
  return {
    stepId: 'food',
    title: 'Cho ăn',
    instructions: 'Theo hướng dẫn đã xác nhận',
    phase: 'EXECUTION',
    scope: 'PER_PET',
    inputType: 'CHECKLIST',
    required: true,
    canSkip: true,
    safetyCritical: false,
    customerVisible: true,
    photoSlots: [],
    species: [],
    locations: [],
    fields: [],
    ...overrides
  };
}

function makeSnapshot(steps = [makeStep()]) {
  const definition = { title: 'Checklist thử', steps };
  return { revision: 1, definition, hash: workflowHash(definition) };
}

function makeCareFixture() {
  const snapshot = makeSnapshot();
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
    users: [{ _id: oid('sitter'), state: 'ACTIVE', roles: ['PET_SITTER'] }],
    sitterstatuses: [{ userId: oid('sitter'), status: 'ACTIVE' }],
    cases: [],
    employeeschedulecommands: [],
    employeescheduleevents: [],
    services: [{ _id: oid('service'), workflowDraft: snapshot.definition, workflowRevision: 0 }],
    serviceworkflowversions: []
  });
  return { ...db, visit, booking, snapshot };
}

describe('November port - NhatNHA backend cases', () => {
  describe('M075-BE-payroll (SAL-IN-06)', () => {
    const baseDecision = { expectedVersion: 1, reason: 'QA' };

    it('SAL-IN-06-UTCID01 accepts APPROVE decision with valid reason', () => {
      const payload = { ...baseDecision, action: 'APPROVE' };
      expect(payrollAdjustmentDecisionInput(payload)).toEqual(payload);
    });

    it('SAL-IN-06-UTCID02 accepts REJECT decision and trims reason', () => {
      expect(
        payrollAdjustmentDecisionInput({ ...baseDecision, action: 'REJECT', reason: ' QA ' })
      ).toEqual({ expectedVersion: 1, action: 'REJECT', reason: 'QA' });
    });

    it('SAL-IN-06-UTCID03 accepts RECORD_PAYMENT decision with transferReference', () => {
      const payload = { expectedVersion: 1, action: 'RECORD_PAYMENT', transferReference: 'QA-1' };
      expect(payrollAdjustmentDecisionInput(payload)).toEqual(payload);
    });

    it('SAL-IN-06-UTCID05 rejects missing, null, or unsupported decision action', () => {
      for (const action of [undefined, null, 'OTHER']) {
        expect(() => payrollAdjustmentDecisionInput({ ...baseDecision, action })).toThrow(
          expect.objectContaining({ status: 422, code: 'VALIDATION_FAILED' })
        );
      }
    });

    it('SAL-IN-06-UTCID08 rejects RECORD_PAYMENT without a valid transferReference', () => {
      for (const transferReference of [undefined, null, '  ']) {
        expect(() => payrollAdjustmentDecisionInput({
          expectedVersion: 1,
          action: 'RECORD_PAYMENT',
          transferReference
        })).toThrow(expect.objectContaining({ status: 422, code: 'VALIDATION_FAILED' }));
      }
    });
  });

  describe('M076-BE-product-management (PRODUCT-IN-01)', () => {
    it('PRODUCT-IN-01-UTCID09 normalizes null description, accepts 4000 chars, and rejects invalid type or 4001 chars without logging', () => {
      const baseInput = { name: 'QA', category: 'FOOD', petType: 'DOG', sellingPrice: 1000 };
      const parse = (description) => parseCreateProduct({ ...baseInput, description });
      const spies = ['log', 'warn', 'info', 'debug', 'error'].map((k) => (
        jest.spyOn(console, k).mockImplementation(() => {})
      ));
      try {
        expect(parse(null)).toEqual({ ...baseInput, description: '' });
        const maxDesc = 'x'.repeat(4000);
        expect(parse(maxDesc).description).toBe(maxDesc);
        for (const [value, reason] of [[7, 'INVALID'], ['x'.repeat(4001), 'TOO_LONG']]) {
          let thrown;
          try {
            parse(value);
          } catch (err) {
            thrown = err;
          }
          expect(thrown).toMatchObject({
            name: 'AppError',
            status: 422,
            code: 'VALIDATION_FAILED',
            details: { fields: { description: reason } }
          });
        }
        spies.forEach((s) => expect(s).not.toHaveBeenCalled());
      } finally {
        spies.forEach((s) => s.mockRestore());
      }
    });
  });

  describe('M096-BE-employee-scheduling (EMP-CTL-02)', () => {
    const sitterActor = { userId: 'qa-sitter', roles: ['PET_SITTER'] };
    const visitDto = { visitId: IDS.visit, state: 'ASSIGNED' };

    it('EMP-CTL-02-UTCID01 delegates authorized offer read to offers.detail and returns data', async () => {
      const detail = jest.fn().mockResolvedValue(visitDto);
      const controller = createEmployeeSchedulingController({ dispatch: { offers: { detail } } });
      const res = { json: jest.fn() };
      await controller.offer({ auth: sitterActor, params: { id: IDS.visit } }, res);
      expect(detail).toHaveBeenCalledWith(sitterActor, IDS.visit);
      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ data: visitDto }));
    });

    it('EMP-CTL-02-UTCID02 propagates 403 FORBIDDEN error without calling res.json', async () => {
      const error = { status: 403, code: 'FORBIDDEN' };
      const detail = jest.fn().mockRejectedValue(error);
      const controller = createEmployeeSchedulingController({ dispatch: { offers: { detail } } });
      const res = { json: jest.fn() };
      await expect(
        controller.offer({ auth: sitterActor, params: { id: IDS.visit } }, res)
      ).rejects.toBe(error);
      expect(detail).toHaveBeenCalledWith(sitterActor, IDS.visit);
      expect(res.json).not.toHaveBeenCalled();
    });
  });

  describe('M104-BE-visit-evidence-access (EVID-ACCESS-01)', () => {
    it('EVID-ACCESS-01-UTCID01 allows owner to view bound check-in and check-out photos and denies foreign user or digest mismatch', async () => {
      const f = makeCareFixture();
      f.visit.state = 'COMPLETED';
      f.visit.evidenceRefs = [];
      f.data.caremediabindings = [];
      const access = createVisitEvidenceAccess({ connection: f.connection });
      for (const [kind, digit] of [['CHECK_IN', 'a'], ['CHECK_OUT', 'b']]) {
        const mediaId = digit.repeat(64);
        const hash = 'e'.repeat(64);
        const image = {
          _id: mediaId,
          ownerId: oid('sitter'),
          careVisitId: IDS.visit,
          careKind: kind,
          contentDigest: hash
        };
        f.visit.evidenceRefs.push({ mediaId, kind });
        f.data.caremediabindings.push({
          _id: mediaId,
          visitId: IDS.visit,
          ownerId: IDS.sitter,
          kind,
          contentDigest: hash
        });
        await expect(access({ actor: makeActor('CUSTOMER'), image })).resolves.toBe(true);
        await expect(access({ actor: { ...makeActor('CUSTOMER'), userId: IDS.staff }, image })).resolves.toBe(false);
        await expect(access({ actor: makeActor('CUSTOMER'), image: { ...image, contentDigest: 'f'.repeat(64) } })).resolves.toBe(false);
      }
    });

    it('EVID-ACCESS-01-UTCID02 denies bound care report photo for a different customer', async () => {
      const photo = {
        _id: 'a'.repeat(64),
        careVisitId: IDS.visit,
        careKind: 'CHECK_IN',
        ownerId: IDS.sitter,
        contentDigest: 'b'.repeat(64)
      };
      const binding = {
        _id: photo._id,
        visitId: IDS.visit,
        ownerId: photo.ownerId,
        kind: photo.careKind,
        contentDigest: photo.contentDigest
      };
      const findBooking = jest.fn(async () => ({ customerId: IDS.customer }));
      const cols = {
        caremediabindings: { findOne: async () => binding },
        visits: { findOne: async () => ({ _id: IDS.visit, bookingId: IDS.booking }) },
        bookings: { findOne: findBooking }
      };
      const authorize = createVisitEvidenceAccess({ connection: { db: { collection: (n) => cols[n] } } });
      await expect(
        authorize({ actor: { userId: IDS.change, roles: ['CUSTOMER'], state: 'ACTIVE' }, image: photo })
      ).resolves.toBe(false);
    });

    it('EVID-ACCESS-01-UTCID03 denies unbound care report photo without reading booking', async () => {
      const photo = {
        _id: 'a'.repeat(64),
        careVisitId: IDS.visit,
        careKind: 'CHECK_IN',
        ownerId: IDS.sitter,
        contentDigest: 'b'.repeat(64)
      };
      const findBooking = jest.fn(async () => ({ customerId: IDS.customer }));
      const cols = {
        caremediabindings: { findOne: async () => null },
        visits: { findOne: async () => ({ _id: IDS.visit, bookingId: IDS.booking }) },
        bookings: { findOne: findBooking }
      };
      const authorize = createVisitEvidenceAccess({ connection: { db: { collection: (n) => cols[n] } } });
      await expect(
        authorize({ actor: makeActor('CUSTOMER'), image: photo })
      ).resolves.toBe(false);
      expect(findBooking).not.toHaveBeenCalled();
    });
  });

  describe('M146-BE-booking-change (BCH-CTL-05)', () => {
    const staffActor = { userId: 'qa-staff', roles: ['STAFF'] };
    const decisionBody = { action: 'REJECT', expectedVersion: 0 };
    const decisionDto = { state: 'PENDING', messageCode: 'MSG53' };
    const idemKey = 'synthetic-controller-key';

    it('BCH-CTL-05-UTCID01 forwards staff decision to service.decide and responds with HTTP 200', async () => {
      const decide = jest.fn().mockResolvedValue(decisionDto);
      const controller = createBookingChangeController({ decide });
      const res = { status: jest.fn().mockReturnThis(), json: jest.fn().mockReturnThis() };
      const req = { auth: staffActor, params: { id: IDS.change }, body: decisionBody, get: () => idemKey };
      await controller.decide(req, res);
      expect(decide).toHaveBeenCalledTimes(1);
      expect(decide).toHaveBeenCalledWith(staffActor, IDS.change, decisionBody, idemKey);
      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ data: decisionDto }));
    });

    it('BCH-CTL-05-UTCID02 propagates service.decide error without calling res.json', async () => {
      const error = { status: 422, code: 'MSG54' };
      const decide = jest.fn().mockRejectedValue(error);
      const controller = createBookingChangeController({ decide });
      const res = { status: jest.fn().mockReturnThis(), json: jest.fn().mockReturnThis() };
      const req = { auth: staffActor, params: { id: IDS.change }, body: decisionBody, get: () => idemKey };
      await expect(controller.decide(req, res)).rejects.toBe(error);
      expect(decide).toHaveBeenCalledTimes(1);
      expect(decide).toHaveBeenCalledWith(staffActor, IDS.change, decisionBody, idemKey);
      expect(res.json).not.toHaveBeenCalled();
    });
  });

  describe('M150-BE-booking-change-assignments (BCH-ASG-04)', () => {
    it('BCH-ASG-04-UTCID01 keeps available sitter and preserves quoted price when moving visit', async () => {
      const f = makeBookingFixture();
      const result = await moveVisits({
        store: { visits: f.col('visits') },
        repository: f.repository,
        change: f.change,
        items: [f.item],
        visits: [f.visit],
        assessments: new Map([[IDS.visit, { availability: 'AVAILABLE' }]]),
        now: NOW,
        session: f.session
      });
      expect(result).toEqual([]);
      expect(f.visit.startAt).toEqual(later(72));
      expect(String(f.visit.sitterId)).toBe(IDS.sitter);
      expect(f.visit.snapshots.baseVnd).toBe(100000);
      expect(String(f.visit.bookingChangeRequestId)).toBe(IDS.change);
    });

    it('BCH-ASG-04-UTCID02 unassigns busy sitter, marks handover required, and returns visit to requeue', async () => {
      const f = makeBookingFixture();
      const result = await moveVisits({
        store: { visits: f.col('visits') },
        repository: f.repository,
        change: f.change,
        items: [f.item],
        visits: [f.visit],
        assessments: new Map([[IDS.visit, { availability: 'BUSY' }]]),
        now: NOW,
        session: f.session
      });
      expect(result).toEqual([{ visitId: IDS.visit, version: 1 }]);
      expect(f.visit.sitterId).toBeNull();
      expect(f.visit.handoverRequired).toBe(true);
      expect(f.visit.snapshots.baseVnd).toBe(100000);
    });

    it('BCH-ASG-04-UTCID03 rejects with 409 when visit version changed concurrently during move', async () => {
      const f = makeBookingFixture();
      f.col('visits').updateOne.mockResolvedValue({ matchedCount: 0 });
      await expect(moveVisits({
        store: { visits: f.col('visits') },
        repository: f.repository,
        change: f.change,
        items: [f.item],
        visits: [f.visit],
        assessments: new Map([[IDS.visit, { availability: 'AVAILABLE' }]]),
        now: NOW,
        session: f.session
      })).rejects.toMatchObject({ status: 409 });
      expect(f.visit.startAt).toEqual(later(48));
    });
  });

  describe('M151-BE-booking-change-policy (BCH-POL-03)', () => {
    const vnMorning = new Date('2027-01-11T01:00:00.000Z'); // 08:00 +07:00
    const atFromMorning = (hours) => new Date(+vnMorning + hours * HOUR);
    const makeVisit = (hours) => ({
      _id: IDS.visit,
      startAt: atFromMorning(hours),
      endAt: atFromMorning(hours + 1),
      state: 'ASSIGNED',
      version: 0
    });

    it('BCH-POL-03-UTCID01 assigns sequential slot indices [0, 1] for two visits on the same Vietnam day', () => {
      expect(visitSlots([makeVisit(0), makeVisit(6)]).map((row) => row.slot)).toEqual([0, 1]);
    });

    it('BCH-POL-03-UTCID02 resets slot index to [0, 0] on the next Vietnam calendar day', () => {
      expect(visitSlots([makeVisit(0), makeVisit(24)]).map((row) => row.slot)).toEqual([0, 0]);
    });
  });

  describe('M152-BE-booking-change-store (BCH-STORE-10)', () => {
    it('BCH-STORE-10-UTCID01 stores IN_APP notification for the customer with decision details', async () => {
      const f = makeBookingFixture();
      const store = createBookingChangeStore(f.connection);
      await store.queueNotice(
        f.change,
        'BookingChangeRejected',
        [{ recipientId: IDS.customer, role: 'CUSTOMER' }],
        'Từ chối đổi giờ',
        'Lịch giữ giờ cũ',
        NOW,
        f.session,
        `/account/bookings/${IDS.booking}`
      );
      expect(f.data.notifications).toHaveLength(1);
      expect(f.data.notifications[0]).toMatchObject({
        recipientId: IDS.customer,
        channel: 'IN_APP',
        eventType: 'BookingChangeRejected'
      });
    });

    it('BCH-STORE-10-UTCID02 deduplicates identical notification when queueNotice is called twice', async () => {
      const f = makeBookingFixture();
      const store = createBookingChangeStore(f.connection);
      const args = [
        f.change,
        'BookingChangeRejected',
        [{ recipientId: IDS.customer, role: 'CUSTOMER' }],
        'Từ chối',
        'Giữ giờ cũ',
        NOW,
        f.session,
        `/account/bookings/${IDS.booking}`
      ];
      await store.queueNotice(...args);
      await store.queueNotice(...args);
      expect(f.data.notifications).toHaveLength(1);
    });
  });

  describe('M157-BE-workflow-snapshot (WF-SNAP-02 & WF-SNAP-03)', () => {
    const pet = { id: IDS.pet, species: 'CAT', name: 'Mèo thử' };

    it('WF-SNAP-02-UTCID01 builds per-pet workflow task for applicable pet and location', () => {
      expect(workflowTasks(makeSnapshot(), [pet], 'HOME')).toMatchObject([
        { petId: pet.id, stepId: 'food' }
      ]);
    });

    it('WF-SNAP-02-UTCID02 excludes dog-only workflow step for a cat pet', () => {
      expect(workflowTasks(makeSnapshot([makeStep({ species: ['DOG'] })]), [pet], 'HOME')).toEqual([]);
    });

    it('WF-SNAP-02-UTCID03 excludes shop-only workflow step for a home visit', () => {
      expect(workflowTasks(makeSnapshot([makeStep({ locations: ['SHOP'] })]), [pet], 'HOME')).toEqual([]);
    });

    it('WF-SNAP-03-UTCID01 captures an immutable deep copy of published service workflow', async () => {
      const published = makeSnapshot([
        makeStep({ stepId: 'arrive', phase: 'CHECK_IN', canSkip: false }),
        makeStep(),
        makeStep({ stepId: 'leave', phase: 'CHECK_OUT', canSkip: false })
      ]);
      const connection = {
        db: { collection: () => ({ findOne: async () => ({ workflowPublished: published }) }) }
      };
      const captured = await captureServiceWorkflow(connection, IDS.service, [pet], 'HOME');
      expect(captured).toEqual(published);
      published.definition.title = 'Changed';
      expect(captured.definition.title).toBe('Checklist thử');
    });

    it('WF-SNAP-03-UTCID02 returns undefined to retain legacy mode when service has no published workflow', async () => {
      const connection = {
        db: { collection: () => ({ findOne: async () => ({}) }) }
      };
      await expect(captureServiceWorkflow(connection, IDS.service, [pet], 'HOME')).resolves.toBeUndefined();
    });
  });

  describe('M172-BE-visit-handover (HANDOVER-SVC-02)', () => {
    it('HANDOVER-SVC-02-SRS2123-LATEST blocks stale care instructions and confirms latest version for replacement sitter', async () => {
      const handoverNow = Date.parse('2026-11-27T14:30:00Z');
      const makeHexId = (n) => n.toString(16).padStart(24, '0');
      const makeOid = (n) => new Types.ObjectId(makeHexId(n));
      const oldCare = { schemaVersion: 1, capturedAt: new Date(handoverNow - 2 * HOUR), pets: [] };
      const newCare = { ...oldCare, capturedAt: new Date(handoverNow - HOUR) };
      const sitter = { userId: makeHexId(31), state: 'ACTIVE', roles: ['PET_SITTER'] };
      const visit = {
        _id: makeOid(50),
        bookingId: makeOid(2),
        sitterId: makeOid(31),
        state: 'ASSIGNED',
        version: 2,
        startAt: new Date(handoverNow + HOUR),
        endAt: new Date(handoverNow + 2 * HOUR),
        assignedAt: new Date(handoverNow - HOUR),
        handoverRequired: true,
        handoverAccepted: false,
        checkInAt: null,
        currentInstructionVersion: 2,
        acknowledgedInstructionVersion: 1,
        snapshots: { care: newCare }
      };
      const booking = { _id: makeOid(2), state: 'ASSIGNED', visitIds: [visit._id] };
      const updateOne = jest.fn(async () => ({ matchedCount: 1 }));
      const cols = {
        visits: { findOne: async () => visit, updateOne },
        bookings: { findOne: async () => booking },
        users: { find: () => makeQuery([]) }
      };
      const service = createVisitHandoverService({
        clock: () => handoverNow,
        repository: {
          col: (name) => cols[name],
          uow: { run: (work) => work({}) },
          employeeGuard: async () => {},
          models: {
            EmployeeVisitOffer: { db: { models: {}, model: () => ({}) } },
            EmployeeScheduleCommand: { findById: () => makeQuery(null), create: async () => {} },
            EmployeeScheduleEvent: { create: async () => {} }
          }
        }
      });

      await expect(
        service.confirm(
          sitter,
          makeHexId(50),
          { expectedVersion: 2, careVersion: digest(oldCare), acknowledged: true },
          'handover-old-0001'
        )
      ).rejects.toMatchObject({ code: 'VERSION_CONFLICT' });
      expect(updateOne).not.toHaveBeenCalled();

      await expect(
        service.confirm(
          sitter,
          makeHexId(50),
          { expectedVersion: 2, careVersion: digest(newCare), acknowledged: true },
          'handover-new-0001'
        )
      ).resolves.toMatchObject({ state: 'CONFIRMED' });
      expect(updateOne.mock.calls[0][1].$set).toMatchObject({
        handoverAccepted: true,
        acknowledgedInstructionVersion: 2,
        careAcknowledgement: { sitterId: sitter.userId }
      });
    });
  });
});
