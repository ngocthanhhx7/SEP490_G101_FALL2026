import { describe, expect, it, jest } from '@jest/globals';
import { Types } from 'mongoose';
import { createPayrollService } from '../../../src/services/payroll/payroll.service.js';
import { advanceInput } from '../../../src/validators/payroll.validator.js';
import { parseIdempotencyKey, parsePlaceOrder } from '../../../src/validators/product-order.validator.js';
import { createAuthController } from '../../../src/controllers/auth.controller.js';
import { createBookingChangeController } from '../../../src/controllers/booking-change.controller.js';
import { createServiceWorkflowController } from '../../../src/controllers/service-workflow.controller.js';
import { assessAssignments } from '../../../src/services/booking-change/booking-change-assignments.js';
import { changeDeadline, scheduleViolation } from '../../../src/services/booking-change/booking-change-policy.js';
import { activeItems } from '../../../src/services/booking-change/booking-change-store.js';
import { createBookingChangeService } from '../../../src/services/booking-change/booking-change.service.js';
import { assertWorkflowGate, workflowHash } from '../../../src/services/care/workflow-snapshot.service.js';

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

describe('November port - HaiDV backend cases', () => {
  describe('M022-BE-payroll (PAYROLL-05)', () => {
    function chainDoc(value) {
      const q = {
        sort: () => q,
        select: () => q,
        limit: () => q,
        maxTimeMS: () => q,
        session: () => q,
        lean: async () => value,
        then: (resolve, reject) => Promise.resolve(value).then(resolve, reject)
      };
      return q;
    }

    function buildPayrollHarness(overrides = {}) {
      const sitterId = '507f1f77bcf86cd799439011';
      const adminId = '507f1f77bcf86cd799439099';
      const contractId = '507f1f77bcf86cd799439021';
      const advanceId = '507f1f77bcf86cd799439031';
      const payrollNow = new Date('2026-11-15T03:00:00.000Z');
      const state = {
        priorCommand: null,
        contract: {
          _id: new Types.ObjectId(contractId),
          employeeId: new Types.ObjectId(sitterId),
          monthlyBaseVnd: 10_000_000,
          supersededAt: null,
          effectiveAt: new Date('2026-10-01T00:00:00.000Z'),
          endsAt: null
        },
        sitterActive: true,
        existingSubmitted: null,
        monthGuard: { _id: `${sitterId}:2026-11`, version: 2, pendingId: new Types.ObjectId(advanceId) },
        advanceRecord: {
          _id: new Types.ObjectId(advanceId),
          employeeId: new Types.ObjectId(sitterId),
          contractId: new Types.ObjectId(contractId),
          amountVnd: 3_000_000,
          monthKey: '2026-11',
          settlementPeriod: '2026-11',
          status: 'SUBMITTED',
          version: 0,
          reason: 'Chi phí khám sức khỏe định kỳ',
          requestedAt: payrollNow
        },
        transferClaimExists: false,
        updatedAdvance: null,
        createdEvents: [],
        ...overrides
      };

      const sessionObj = { inTransaction: () => true };
      const modelsObj = {};
      const makeModel = (name, impl) => {
        const full = {
          modelName: name,
          schema: { indexes: () => [] },
          ...impl,
          collection: {
            name: impl.collection?.name ?? `${name.toLowerCase()}s`,
            listIndexes: () => ({ toArray: async () => [{ name: '_id_', key: { _id: 1 } }] }),
            ...(impl.collection ?? {})
          }
        };
        modelsObj[name] = full;
        return full;
      };

      makeModel('PayrollCommand', {
        collection: { name: 'payrollcommands' },
        findById: jest.fn(() => chainDoc(state.priorCommand)),
        create: jest.fn(async (docs) => docs)
      });
      makeModel('EmploymentContract', {
        collection: { name: 'employmentcontracts' },
        findOne: jest.fn(() => chainDoc(state.contract))
      });
      makeModel('SalaryAdvance', {
        collection: { name: 'salaryadvances' },
        exists: jest.fn(() => chainDoc(state.existingSubmitted)),
        findOne: jest.fn((filter) => {
          if (filter.employeeId && String(filter.employeeId) !== String(state.advanceRecord?.employeeId)) {
            return chainDoc(null);
          }
          return chainDoc(state.advanceRecord);
        }),
        findOneAndUpdate: jest.fn((_filter, update) => {
          if (state.updatedAdvance === false) return chainDoc(null);
          const next = state.updatedAdvance ?? {
            ...state.advanceRecord,
            ...(update.$set ?? {}),
            version: (state.advanceRecord?.version ?? 0) + 1
          };
          return chainDoc(next);
        })
      });
      makeModel('PayrollMonthGuard', {
        collection: { name: 'payrollmonthguards' },
        findOneAndUpdate: jest.fn((filter) => {
          if (String(filter._id).startsWith('employee:')) return chainDoc({ _id: filter._id, version: 1 });
          return chainDoc(state.monthGuard);
        }),
        updateOne: jest.fn(async () => ({ acknowledged: true, matchedCount: 1 }))
      });
      makeModel('PayrollSourceClaim', {
        collection: { name: 'payrollsourceclaims' },
        exists: jest.fn(() => chainDoc(state.transferClaimExists ? { _id: 'transfer:1' } : null)),
        create: jest.fn(async (docs) => docs)
      });
      makeModel('PayrollEvent', {
        collection: { name: 'payrollevents' },
        create: jest.fn(async (docs) => {
          const saved = { _id: new Types.ObjectId(), ...docs[0] };
          state.createdEvents.push(saved);
          return [saved];
        })
      });
      for (const extra of ['PayrollStatement', 'PayrollServiceCredit', 'PayrollAdjustment']) {
        makeModel(extra, { collection: { name: `${extra.toLowerCase()}s` } });
      }
      makeModel('SitterStatus', {
        collection: { name: 'sitterstatuses' },
        exists: jest.fn(() => chainDoc(state.sitterActive ? { _id: 'st1' } : null))
      });
      makeModel('SitterApplication', { collection: { name: 'sitterapplications' } });
      makeModel('User', { collection: { name: 'users' } });

      const collections = [
        'employmentcontracts', 'salaryadvances', 'payrollstatements', 'payrollservicecredits',
        'payrolladjustments', 'payrollmonthguards', 'payrollsourceclaims', 'payrollcommands', 'payrollevents',
        'notificationoutboxes', 'notifications', 'users'
      ];
      const connection = {
        models: modelsObj,
        model: jest.fn((name) => modelsObj[name] ?? makeModel(name, {})),
        transaction: jest.fn(async (fn) => fn(sessionObj)),
        startSession: jest.fn(async () => ({
          withTransaction: async (fn) => fn(sessionObj),
          endSession: async () => {}
        })),
        db: {
          listCollections: () => ({
            toArray: async () => [...new Set([...collections, ...Object.values(modelsObj).map((m) => m.collection.name)])]
              .map((name) => ({ name }))
          }),
          collection: jest.fn(() => ({
            indexes: async () => [{ key: { _id: 1 } }],
            listIndexes: () => ({ toArray: async () => [{ name: '_id_', key: { _id: 1 } }] }),
            find: () => ({ toArray: async () => [] }),
            insertOne: async () => ({ insertedId: new Types.ObjectId() }),
            updateOne: async () => ({ matchedCount: 1 }),
            findOne: async () => null
          }))
        }
      };
      const policy = {
        resolve: jest.fn(async () => ({
          ready: true,
          version: 'PAYROLL_V1',
          salaryBasis: 'GROSS',
          advanceCapBps: 5000
        }))
      };
      const service = createPayrollService({
        connection,
        policy,
        clock: () => payrollNow,
        cursorSecret: 'a'.repeat(32)
      });
      return {
        service,
        advanceId,
        adminActor: { userId: adminId, state: 'ACTIVE', roles: ['ADMIN'] }
      };
    }

    it('PAYROLL-05-UTCID02 allows ADMIN to APPROVE submitted advance within active contract cap', async () => {
      const { service, advanceId, adminActor } = buildPayrollHarness();
      const res = await service.decideAdvance(
        adminActor,
        advanceId,
        { action: 'APPROVE', expectedVersion: 0, reason: 'Đủ điều kiện hợp đồng tháng 11' },
        'dec-key-0002'
      );
      expect(res).toMatchObject({ id: advanceId, status: 'APPROVED', version: 1 });
    });
  });

  describe('M075-BE-payroll (SAL-IN-02)', () => {
    const validAdvance = {
      amountVnd: 1,
      settlementPeriod: '2026-11',
      reason: 'QA',
      settlementConsentReference: 'AG-1'
    };

    it('SAL-IN-02-UTCID02 rejects amountVnd = 0', () => {
      expect(() => advanceInput({ ...validAdvance, amountVnd: 0 })).toThrow(validationError);
    });

    it('SAL-IN-02-UTCID03 rejects amountVnd = -1', () => {
      expect(() => advanceInput({ ...validAdvance, amountVnd: -1 })).toThrow(validationError);
    });

    it('SAL-IN-02-UTCID04 rejects fractional amountVnd = 1.5', () => {
      expect(() => advanceInput({ ...validAdvance, amountVnd: 1.5 })).toThrow(validationError);
    });

    it('SAL-IN-02-UTCID07 rejects settlementPeriod = "2026-00"', () => {
      expect(() => advanceInput({ ...validAdvance, settlementPeriod: '2026-00' })).toThrow(validationError);
    });

    it('SAL-IN-02-UTCID08 rejects settlementPeriod = "2026-13"', () => {
      expect(() => advanceInput({ ...validAdvance, settlementPeriod: '2026-13' })).toThrow(validationError);
    });

    it('SAL-IN-02-UTCID10 rejects empty settlementPeriod string', () => {
      expect(() => advanceInput({ ...validAdvance, settlementPeriod: '' })).toThrow(validationError);
    });

    it('SAL-IN-02-UTCID11 rejects null settlementPeriod', () => {
      expect(() => advanceInput({ ...validAdvance, settlementPeriod: null })).toThrow(validationError);
    });

    it('SAL-IN-02-UTCID12 rejects numeric settlementPeriod = 1', () => {
      expect(() => advanceInput({ ...validAdvance, settlementPeriod: 1 })).toThrow(validationError);
    });

    it('SAL-IN-02-UTCID13 rejects undefined reason', () => {
      expect(() => advanceInput({ ...validAdvance, reason: undefined })).toThrow(validationError);
    });

    it('SAL-IN-02-UTCID14 rejects null reason', () => {
      expect(() => advanceInput({ ...validAdvance, reason: null })).toThrow(validationError);
    });

    it('SAL-IN-02-UTCID15 rejects empty reason string', () => {
      expect(() => advanceInput({ ...validAdvance, reason: '' })).toThrow(validationError);
    });

    it('SAL-IN-02-UTCID16 rejects whitespace-only reason', () => {
      expect(() => advanceInput({ ...validAdvance, reason: ' ' })).toThrow(validationError);
    });

    it('SAL-IN-02-UTCID17 rejects numeric reason = 1', () => {
      expect(() => advanceInput({ ...validAdvance, reason: 1 })).toThrow(validationError);
    });

    it('SAL-IN-02-UTCID18 rejects reason exceeding 1000 characters (length 1001)', () => {
      expect(() => advanceInput({ ...validAdvance, reason: 'x'.repeat(1001) })).toThrow(validationError);
    });

    it('SAL-IN-02-UTCID19 rejects undefined settlementConsentReference', () => {
      expect(() => advanceInput({ ...validAdvance, settlementConsentReference: undefined })).toThrow(validationError);
    });

    it('SAL-IN-02-UTCID20 rejects null settlementConsentReference', () => {
      expect(() => advanceInput({ ...validAdvance, settlementConsentReference: null })).toThrow(validationError);
    });

    it('SAL-IN-02-UTCID21 rejects empty settlementConsentReference', () => {
      expect(() => advanceInput({ ...validAdvance, settlementConsentReference: '' })).toThrow(validationError);
    });

    it('SAL-IN-02-UTCID22 rejects whitespace-only settlementConsentReference', () => {
      expect(() => advanceInput({ ...validAdvance, settlementConsentReference: '  ' })).toThrow(validationError);
    });

    it('SAL-IN-02-UTCID23 rejects numeric settlementConsentReference = 1', () => {
      expect(() => advanceInput({ ...validAdvance, settlementConsentReference: 1 })).toThrow(validationError);
    });
  });

  describe('M078-BE-product-order (ORDER-IN-01 & ORDER-IN-02)', () => {
    const deliveryOrder = { receiveMethod: 'DELIVERY', paymentMethod: 'COD', addressId: IDS.booking };
    const pickupOrder = { receiveMethod: 'PICKUP', paymentMethod: 'PAY_AT_SHOP' };

    it('ORDER-IN-01-UTCID01 preserves valid idempotency keys including punctuation and 128-char boundary', () => {
      expect(parseIdempotencyKey('order-01')).toBe('order-01');
      expect(parseIdempotencyKey('ord.01_a:b-c')).toBe('ord.01_a:b-c');
      const maxKey = 'k'.repeat(128);
      expect(parseIdempotencyKey(maxKey)).toBe(maxKey);
    });

    it('ORDER-IN-01-UTCID02 rejects missing, null, or empty idempotency key', () => {
      for (const value of [undefined, null, '']) {
        expect(() => parseIdempotencyKey(value)).toThrow(validationError);
      }
    });

    it('ORDER-IN-01-UTCID03 rejects whitespace-only idempotency key', () => {
      expect(() => parseIdempotencyKey('  ')).toThrow(validationError);
    });

    it('ORDER-IN-01-UTCID04 rejects idempotency key shorter than 8 characters', () => {
      expect(() => parseIdempotencyKey('short')).toThrow(validationError);
    });

    it('ORDER-IN-01-UTCID05 rejects idempotency key of length 129 exceeding maximum 128', () => {
      expect(() => parseIdempotencyKey('k'.repeat(129))).toThrow(validationError);
    });

    it('ORDER-IN-01-UTCID06 rejects idempotency key containing space', () => {
      expect(() => parseIdempotencyKey('order key')).toThrow(validationError);
    });

    it('ORDER-IN-01-UTCID07 rejects idempotency key containing slash', () => {
      expect(() => parseIdempotencyKey('order/key')).toThrow(validationError);
    });

    it('ORDER-IN-01-UTCID08 rejects non-string numeric or object idempotency key', () => {
      for (const value of [1, {}]) {
        expect(() => parseIdempotencyKey(value)).toThrow(validationError);
      }
    });

    it('ORDER-IN-01-UTCID09 rejects idempotency key with disallowed symbols', () => {
      expect(() => parseIdempotencyKey('bad!key?')).toThrow(validationError);
    });

    it('ORDER-IN-02-UTCID01 accepts valid DELIVERY/COD order with valid ObjectId addressId', () => {
      expect(parsePlaceOrder(deliveryOrder)).toEqual(deliveryOrder);
    });

    it('ORDER-IN-02-UTCID02 accepts valid PICKUP/PAY_AT_SHOP order without addressId', () => {
      expect(parsePlaceOrder(pickupOrder)).toEqual(pickupOrder);
    });

    it('ORDER-IN-02-UTCID03 rejects DELIVERY order with undefined, null, or empty addressId with ADDRESS_REQUIRED', () => {
      for (const addressId of [undefined, null, '']) {
        expect(() => parsePlaceOrder({ ...deliveryOrder, addressId })).toThrow(
          expect.objectContaining({ status: 422, code: 'ADDRESS_REQUIRED' })
        );
      }
    });

    it('ORDER-IN-02-UTCID04 rejects unsupported receiveMethod enum value', () => {
      expect(() => parsePlaceOrder({ ...deliveryOrder, receiveMethod: 'SHIP' })).toThrow(validationError);
    });

    it('ORDER-IN-02-UTCID05 rejects incompatible PAY_AT_SHOP paymentMethod for DELIVERY', () => {
      expect(() => parsePlaceOrder({ ...deliveryOrder, paymentMethod: 'PAY_AT_SHOP' })).toThrow(validationError);
    });

    it('ORDER-IN-02-UTCID06 rejects incompatible COD paymentMethod for PICKUP', () => {
      expect(() => parsePlaceOrder({ ...pickupOrder, paymentMethod: 'COD' })).toThrow(validationError);
    });

    it('ORDER-IN-02-UTCID07 rejects PICKUP order that includes addressId', () => {
      expect(() => parsePlaceOrder({ ...pickupOrder, addressId: IDS.booking })).toThrow(validationError);
    });

    it('ORDER-IN-02-UTCID08 rejects DELIVERY order with malformed ObjectId addressId', () => {
      expect(() => parsePlaceOrder({ ...deliveryOrder, addressId: 'invalid' })).toThrow(validationError);
    });

    it('ORDER-IN-02-UTCID09 rejects client-supplied total field', () => {
      expect(() => parsePlaceOrder({ ...pickupOrder, total: 1 })).toThrow(validationError);
    });

    it('ORDER-IN-02-UTCID10 rejects client-supplied stockOnHand field', () => {
      expect(() => parsePlaceOrder({ ...deliveryOrder, stockOnHand: 1 })).toThrow(validationError);
    });

    it('ORDER-IN-02-UTCID11 rejects order payload missing receiveMethod', () => {
      expect(() => parsePlaceOrder({ paymentMethod: 'COD' })).toThrow(validationError);
    });

    it('ORDER-IN-02-UTCID12 rejects order payload missing paymentMethod', () => {
      expect(() => parsePlaceOrder({ receiveMethod: 'DELIVERY' })).toThrow(validationError);
    });
  });

  describe('M095-BE-auth (AUTH-CTL-04 createSessions)', () => {
    const loginVerification = {
      challengeId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      channel: 'EMAIL',
      contact: 'customer@example.test',
      purpose: 'LOGIN',
      code: '123456'
    };
    const sampleSession = {
      user: { id: 'customer-1', roles: ['CUSTOMER'] },
      csrfToken: 'csrf-token',
      expiresAt: '2026-11-10T12:00:00.000Z'
    };

    function setupAuth(body = loginVerification, { secureCookies = true } = {}) {
      const sessionService = { revoke: jest.fn(), clearCookie: jest.fn(), setCookie: jest.fn() };
      const accountSettingsService = { listVerifiedContacts: jest.fn() };
      const otpService = { begin: jest.fn(), verify: jest.fn() };
      const response = {
        clearCookie: jest.fn(),
        sendStatus: jest.fn(),
        status: jest.fn(),
        json: jest.fn()
      };
      response.status.mockReturnValue(response);
      const controller = createAuthController({
        sessionService,
        accountSettingsService,
        otpService,
        secureCookies
      });
      const req = { requestId: 'request-04', body };
      return { controller, sessionService, otpService, response, req };
    }

    async function expectAuthValidationError(body) {
      const { controller, otpService, response, req } = setupAuth(body);
      await expect(controller.createSessions(req, response)).rejects.toMatchObject({
        status: 422,
        code: 'VALIDATION_FAILED'
      });
      expect(otpService.verify).not.toHaveBeenCalled();
      expect(response.status).not.toHaveBeenCalled();
      expect(response.json).not.toHaveBeenCalled();
    }

    it('AUTH-CTL-04-UTCID01 creates non-persistent session for valid email OTP when rememberDevice is omitted', async () => {
      const { controller, otpService, sessionService, response, req } = setupAuth();
      otpService.verify.mockResolvedValue({ authenticated: true, session: sampleSession });
      await controller.createSessions(req, response);
      expect(otpService.verify).toHaveBeenCalledWith({ ...loginVerification, rememberDevice: false });
      expect(sessionService.setCookie).toHaveBeenCalledWith(response, sampleSession, {
        secure: true,
        persistent: false
      });
      expect(response.status).toHaveBeenCalledWith(200);
      expect(response.json).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({
          authenticated: true,
          user: sampleSession.user,
          csrfToken: sampleSession.csrfToken,
          expiresAt: sampleSession.expiresAt
        })
      }));
    });

    it('AUTH-CTL-04-UTCID02 passes rememberDevice=true and sets persistent cookie', async () => {
      const { controller, otpService, sessionService, response, req } = setupAuth({
        ...loginVerification,
        rememberDevice: true
      });
      otpService.verify.mockResolvedValue({ authenticated: true, session: sampleSession });
      await controller.createSessions(req, response);
      expect(otpService.verify).toHaveBeenCalledWith({ ...loginVerification, rememberDevice: true });
      expect(sessionService.setCookie).toHaveBeenCalledWith(response, sampleSession, {
        secure: true,
        persistent: true
      });
    });

    it('AUTH-CTL-04-UTCID03 respects configured secureCookies=false option when setting cookie', async () => {
      const { controller, otpService, sessionService, response, req } = setupAuth(loginVerification, {
        secureCookies: false
      });
      otpService.verify.mockResolvedValue({ authenticated: true, session: sampleSession });
      await controller.createSessions(req, response);
      expect(sessionService.setCookie).toHaveBeenCalledWith(response, sampleSession, {
        secure: false,
        persistent: false
      });
    });

    it('AUTH-CTL-04-UTCID04 returns unauthenticated with REGISTRATION_REQUIRED and no cookie when account is unregistered', async () => {
      const { controller, otpService, sessionService, response, req } = setupAuth();
      otpService.verify.mockResolvedValue({
        authenticated: false,
        reason: 'REGISTRATION_REQUIRED'
      });
      await controller.createSessions(req, response);
      expect(response.status).toHaveBeenCalledWith(200);
      expect(response.json).toHaveBeenCalledWith(expect.objectContaining({
        data: { authenticated: false, reason: 'REGISTRATION_REQUIRED' }
      }));
      expect(sessionService.setCookie).not.toHaveBeenCalled();
    });

    it('AUTH-CTL-04-UTCID05 omits non-contract reason for other unauthenticated results', async () => {
      const { controller, otpService, sessionService, response, req } = setupAuth();
      otpService.verify.mockResolvedValue({ authenticated: false, reason: 'OTP_INVALID' });
      await controller.createSessions(req, response);
      expect(response.status).toHaveBeenCalledWith(200);
      expect(sessionService.setCookie).not.toHaveBeenCalled();
      expect(response.json).toHaveBeenCalledWith(expect.objectContaining({
        data: { authenticated: false }
      }));
    });

    it('AUTH-CTL-04-UTCID06 rejects null request body with 422 VALIDATION_FAILED', async () => {
      await expectAuthValidationError(null);
    });

    it('AUTH-CTL-04-UTCID07 rejects array request body with 422 VALIDATION_FAILED', async () => {
      await expectAuthValidationError([]);
    });

    it('AUTH-CTL-04-UTCID08 rejects primitive string request body with 422 VALIDATION_FAILED', async () => {
      await expectAuthValidationError('invalid');
    });

    it('AUTH-CTL-04-UTCID09 rejects unknown extra actor field in request body', async () => {
      await expectAuthValidationError({
        ...loginVerification,
        actor: { userId: 'customer-1', roles: ['CUSTOMER'] }
      });
    });

    it('AUTH-CTL-04-UTCID10 rejects request body missing OTP code', async () => {
      const body = { ...loginVerification };
      delete body.code;
      await expectAuthValidationError(body);
    });

    it('AUTH-CTL-04-UTCID11 rejects non-LOGIN purpose REGISTER on createSessions', async () => {
      await expectAuthValidationError({ ...loginVerification, purpose: 'REGISTER' });
    });

    it('AUTH-CTL-04-UTCID12 rejects non-boolean null rememberDevice value', async () => {
      await expectAuthValidationError({ ...loginVerification, rememberDevice: null });
    });

    it('AUTH-CTL-04-UTCID13 forwards PHONE login to otpService.verify and propagates SMS_UNAVAILABLE unchanged', async () => {
      const phoneLogin = {
        ...loginVerification,
        channel: 'PHONE',
        contact: '+84912345678'
      };
      const { controller, otpService, response, req } = setupAuth(phoneLogin);
      const dependencyError = Object.assign(new Error('SMS delivery is unavailable'), {
        status: 503,
        code: 'SMS_UNAVAILABLE'
      });
      otpService.verify.mockRejectedValueOnce(dependencyError);
      await expect(controller.createSessions(req, response)).rejects.toBe(dependencyError);
      expect(otpService.verify).toHaveBeenCalledWith({ ...phoneLogin, rememberDevice: false });
      expect(response.status).not.toHaveBeenCalled();
      expect(response.json).not.toHaveBeenCalled();
    });

    it('AUTH-CTL-04-UTCID14 propagates PROVIDER_UNAVAILABLE OTP dependency error unchanged', async () => {
      const { controller, otpService, response, req } = setupAuth();
      const dependencyError = Object.assign(new Error('OTP unavailable'), {
        status: 503,
        code: 'PROVIDER_UNAVAILABLE'
      });
      otpService.verify.mockRejectedValueOnce(dependencyError);
      await expect(controller.createSessions(req, response)).rejects.toBe(dependencyError);
      expect(response.status).not.toHaveBeenCalled();
      expect(response.json).not.toHaveBeenCalled();
    });

    it('AUTH-CTL-04-UTCID15 returns session expiresAt as ISO UTC timestamp', async () => {
      const { controller, otpService, response, req } = setupAuth();
      otpService.verify.mockResolvedValue({ authenticated: true, session: sampleSession });
      await controller.createSessions(req, response);
      expect(response.json).toHaveBeenCalledWith(expect.objectContaining({
        data: expect.objectContaining({ expiresAt: sampleSession.expiresAt })
      }));
    });
  });

  describe('M146-BE-booking-change (BCH-CTL-01)', () => {
    const customerActor = { userId: 'qa-customer', roles: ['CUSTOMER'] };
    const optionsDto = { state: 'PENDING', messageCode: 'MSG53' };

    it('BCH-CTL-01-UTCID01 forwards customer actor and bookingId to service.options and returns HTTP 200', async () => {
      const options = jest.fn().mockResolvedValue(optionsDto);
      const controller = createBookingChangeController({ options });
      const res = { status: jest.fn().mockReturnThis(), json: jest.fn().mockReturnThis() };
      const req = { auth: customerActor, params: { bookingId: IDS.booking }, body: {}, query: {} };
      await controller.options(req, res);
      expect(options).toHaveBeenCalledTimes(1);
      expect(options).toHaveBeenCalledWith(customerActor, IDS.booking);
      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ data: optionsDto }));
    });

    it('BCH-CTL-01-UTCID02 propagates service.options error without calling res.json', async () => {
      const error = { status: 422, code: 'MSG54' };
      const options = jest.fn().mockRejectedValue(error);
      const controller = createBookingChangeController({ options });
      const res = { status: jest.fn().mockReturnThis(), json: jest.fn().mockReturnThis() };
      const req = { auth: customerActor, params: { bookingId: IDS.booking }, body: {}, query: {} };
      await expect(controller.options(req, res)).rejects.toBe(error);
      expect(options).toHaveBeenCalledTimes(1);
      expect(options).toHaveBeenCalledWith(customerActor, IDS.booking);
      expect(res.json).not.toHaveBeenCalled();
    });
  });

  describe('M149-BE-service-workflow (WF-CTL-01)', () => {
    const adminActor = { userId: 'qa-admin', roles: ['ADMIN'] };
    const visitDto = { visitId: IDS.visit, state: 'ASSIGNED' };

    it('WF-CTL-01-UTCID01 delegates templates.read for Admin and responds with HTTP 200', async () => {
      const read = jest.fn().mockResolvedValue(visitDto);
      const controller = createServiceWorkflowController({ templates: { read }, execution: {} });
      const res = { status: jest.fn().mockReturnThis(), json: jest.fn().mockReturnThis() };
      const req = { auth: adminActor, params: { id: IDS.visit }, body: {}, query: {} };
      await controller.read(req, res);
      expect(read).toHaveBeenCalledTimes(1);
      expect(read).toHaveBeenCalledWith(adminActor, IDS.visit, undefined);
      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ data: visitDto }));
    });

    it('WF-CTL-01-UTCID02 propagates 403 FORBIDDEN error from templates.read without calling res.json', async () => {
      const error = { status: 403, code: 'FORBIDDEN' };
      const read = jest.fn().mockRejectedValue(error);
      const controller = createServiceWorkflowController({ templates: { read }, execution: {} });
      const res = { status: jest.fn().mockReturnThis(), json: jest.fn().mockReturnThis() };
      const req = { auth: adminActor, params: { id: IDS.visit }, body: {}, query: {} };
      await expect(controller.read(req, res)).rejects.toBe(error);
      expect(read).toHaveBeenCalledTimes(1);
      expect(read).toHaveBeenCalledWith(adminActor, IDS.visit, undefined);
      expect(res.json).not.toHaveBeenCalled();
    });
  });

  describe('M150-BE-booking-change-assignments (BCH-ASG-03)', () => {
    const baseItem = {
      visitId: IDS.visit,
      oldVersion: 0,
      oldStartAt: later(48),
      oldEndAt: later(49),
      newStartAt: later(72),
      newEndAt: later(73)
    };
    const makeVisit = (patch = {}) => ({
      _id: IDS.visit,
      startAt: later(48),
      endAt: later(49),
      state: 'ASSIGNED',
      version: 0,
      sitterId: IDS.sitter,
      snapshots: { baseVnd: 100000 },
      ...patch
    });

    it('BCH-ASG-03-UTCID01 marks assigned sitter AVAILABLE when eligible at requested time', async () => {
      const session = { id: 'synthetic-session' };
      const eligible = jest.fn().mockResolvedValue({});
      const repository = { employeeGuard: jest.fn().mockResolvedValue(), eligible };
      const result = await assessAssignments(repository, [makeVisit()], [baseItem], { now: NOW, session });
      expect(result.get(IDS.visit)).toMatchObject({ availability: 'AVAILABLE' });
      expect(eligible).toHaveBeenCalledWith(
        IDS.sitter,
        expect.objectContaining({ startAt: later(72) }),
        session,
        expect.anything()
      );
    });

    it('BCH-ASG-03-UTCID02 marks assigned sitter BUSY when eligible throws 409 SITTER_BUSY', async () => {
      const session = { id: 'synthetic-session' };
      const eligible = jest.fn().mockRejectedValue({ status: 409, code: 'SITTER_BUSY' });
      const repository = { employeeGuard: jest.fn().mockResolvedValue(), eligible };
      const result = await assessAssignments(repository, [makeVisit()], [baseItem], { now: NOW, session });
      expect(result.get(IDS.visit)).toMatchObject({ availability: 'BUSY' });
      expect(eligible).toHaveBeenCalledWith(
        IDS.sitter,
        expect.objectContaining({ startAt: later(72) }),
        session,
        expect.anything()
      );
    });

    it('BCH-ASG-03-UTCID03 marks visit UNASSIGNED without calling eligible when sitterId is null', async () => {
      const session = { id: 'synthetic-session' };
      const eligible = jest.fn();
      const repository = { employeeGuard: jest.fn().mockResolvedValue(), eligible };
      const result = await assessAssignments(
        repository,
        [makeVisit({ sitterId: null })],
        [baseItem],
        { now: NOW, session }
      );
      expect(result.get(IDS.visit)).toMatchObject({ availability: 'UNASSIGNED' });
      expect(eligible).not.toHaveBeenCalled();
    });

    it('BCH-ASG-03-UTCID04 marks visit CHANGED without calling eligible when visit startAt changed', async () => {
      const session = { id: 'synthetic-session' };
      const eligible = jest.fn();
      const repository = { employeeGuard: jest.fn().mockResolvedValue(), eligible };
      const result = await assessAssignments(
        repository,
        [makeVisit({ startAt: later(50) })],
        [baseItem],
        { now: NOW, session }
      );
      expect(result.get(IDS.visit)).toMatchObject({ availability: 'CHANGED' });
      expect(eligible).not.toHaveBeenCalled();
    });
  });

  describe('M151-BE-booking-change-policy (BCH-POL-07 & BCH-POL-09)', () => {
    it('BCH-POL-07-UTCID01 computes change deadline as 6 hours before old start when old start is earlier', () => {
      const f = makeBookingFixture();
      expect(changeDeadline([f.item])).toEqual(later(42));
    });

    it('BCH-POL-07-UTCID02 computes change deadline as 6 hours before old start even when new start is earlier', () => {
      const f = makeBookingFixture();
      f.item.newStartAt = later(36);
      expect(changeDeadline([f.item])).toEqual(later(42));
    });

    it('BCH-POL-07-UTCID03 computes change deadline from earliest old start across multiple items', () => {
      const f = makeBookingFixture();
      expect(changeDeadline([f.item, { ...f.item, newStartAt: later(24) }])).toEqual(later(42));
    });

    it('BCH-POL-09-UTCID01 returns null for a valid single-visit schedule', () => {
      const f = makeBookingFixture();
      expect(scheduleViolation([f.visit])).toBeNull();
    });

    it('BCH-POL-09-UTCID02 returns null for three distinct non-overlapping visits on the same day', () => {
      const f = makeBookingFixture();
      expect(scheduleViolation([
        f.visit,
        { ...f.visit, _id: 'visit-two', startAt: later(50), endAt: later(51) },
        { ...f.visit, _id: 'visit-three', startAt: later(52), endAt: later(53) }
      ])).toBeNull();
    });

    it('BCH-POL-09-UTCID03 returns MSG148 violation for overlapping visits on the same day', () => {
      const f = makeBookingFixture();
      expect(scheduleViolation([
        f.visit,
        { ...f.visit, _id: oid('change'), startAt: later(48.5), endAt: later(49.5) }
      ])).toMatchObject({ code: 'MSG148' });
    });

    it('BCH-POL-09-UTCID04 returns null for adjacent visits where second starts at first end', () => {
      const f = makeBookingFixture();
      expect(scheduleViolation([
        f.visit,
        { ...f.visit, _id: oid('change'), startAt: later(49), endAt: later(50) }
      ])).toBeNull();
    });

    it('BCH-POL-09-UTCID06 returns null for schedule spanning within 30 days (day 1 to day 30)', () => {
      const f = makeBookingFixture();
      expect(scheduleViolation([
        f.visit,
        { ...f.visit, _id: oid('change'), startAt: later(48 + 29 * 24), endAt: later(49 + 29 * 24) }
      ])).toBeNull();
    });

    it('BCH-POL-09-AUDIT110-THREE allows three non-overlapping 1-hour visits on the same day', () => {
      const f = makeBookingFixture();
      expect(scheduleViolation([
        f.visit,
        { ...f.visit, _id: oid('change'), startAt: later(50), endAt: later(51) },
        { ...f.visit, _id: oid('service'), startAt: later(52), endAt: later(53) }
      ])).toBeNull();
    });
  });

  describe('M152-BE-booking-change-store (BCH-STORE-02)', () => {
    it('BCH-STORE-02-UTCID01 filters out cancelled visit from pending change request items', () => {
      const f = makeBookingFixture();
      const other = { ...f.item, visitId: IDS.pet };
      f.change.items.push(other);
      f.change.removedVisitIds = [IDS.visit];
      expect(activeItems(f.change)).toEqual([other]);
    });

    it('BCH-STORE-02-UTCID02 returns empty array when all visits in change request are removed', () => {
      const f = makeBookingFixture();
      f.change.removedVisitIds = [IDS.visit];
      expect(activeItems(f.change)).toEqual([]);
    });
  });

  describe('M153-BE-booking-change (BCH-05 & BCH-06)', () => {
    function makeBookingChangeServiceFixture() {
      const f = makeBookingFixture();
      const requeue = jest.fn();
      const service = createBookingChangeService({
        connection: f.connection,
        repository: f.repository,
        cursorSecret: 'synthetic-booking-change-cursor-secret',
        requeue,
        clock: () => +NOW
      });
      return { ...f, service, requeue };
    }

    it('BCH-05-UTCID01 allows Staff to REJECT pending request, keeping old visit time and notifying customer', async () => {
      const f = makeBookingChangeServiceFixture();
      f.data.bookingchangerequests.push(f.change);
      const result = await f.service.decide(
        makeActor('STAFF'),
        IDS.change,
        { action: 'REJECT', expectedVersion: 0 },
        'synthetic-decision-01'
      );
      expect(result).toMatchObject({ state: 'REJECTED', messageCode: 'MSG127' });
      expect(f.visit.startAt).toEqual(later(48));
      expect(f.data.notifications[0].recipientId).toBe(IDS.customer);
    });

    it('BCH-05-UTCID03 rejects Staff APPROVE on an expired change request with BOOKING_CHANGE_NOT_PENDING', async () => {
      const f = makeBookingChangeServiceFixture();
      f.change.expiresAt = NOW;
      f.data.bookingchangerequests.push(f.change);
      await expect(
        f.service.decide(
          makeActor('STAFF'),
          IDS.change,
          { action: 'APPROVE', expectedVersion: 0 },
          'synthetic-decision-03'
        )
      ).rejects.toMatchObject({ code: 'BOOKING_CHANGE_NOT_PENDING' });
      expect(f.visit.startAt).toEqual(later(48));
    });

    it('BCH-05-UTCID04 rejects Staff APPROVE with MSG151 when another booking of the same pet overlaps at new time', async () => {
      const f = makeBookingChangeServiceFixture();
      f.data.bookingchangerequests.push(f.change);
      f.data.visits.push({
        ...f.visit,
        _id: oid('service'),
        bookingId: oid('service'),
        startAt: later(72),
        endAt: later(73)
      });
      await expect(
        f.service.decide(
          makeActor('STAFF'),
          IDS.change,
          { action: 'APPROVE', expectedVersion: 0 },
          'synthetic-decision-overlap'
        )
      ).rejects.toMatchObject({ code: 'MSG151' });
      expect(f.visit.startAt).toEqual(later(48));
    });

    it('BCH-06-UTCID01 expires due pending request in runBatch while preserving original visit time', async () => {
      const f = makeBookingChangeServiceFixture();
      f.change.expiresAt = NOW;
      f.data.bookingchangerequests.push(f.change);
      await f.service.runBatch();
      expect(f.change.state).toBe('EXPIRED');
      expect(f.visit.startAt).toEqual(later(48));
    });

    it('BCH-06-UTCID02 keeps unexpired pending request in PENDING without auto-approving in runBatch', async () => {
      const f = makeBookingChangeServiceFixture();
      f.data.bookingchangerequests.push(f.change);
      await f.service.runBatch();
      expect(f.change.state).toBe('PENDING');
      expect(f.visit.startAt).toEqual(later(48));
    });
  });

  describe('M157-BE-workflow-snapshot (WF-SNAP-05)', () => {
    const pet = { id: IDS.pet, species: 'CAT', name: 'Mèo thử' };
    const foodStep = {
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
      fields: []
    };
    const definition = { title: 'Checklist thử', steps: [foodStep] };
    const snapshot = { revision: 1, definition, hash: workflowHash(definition) };
    const makePreparedVisit = (workflowResults) => ({
      location: 'HOME',
      snapshots: { workflow: snapshot, pets: [pet] },
      workflowResults
    });

    it('WF-SNAP-05-UTCID01 blocks checkout with WORKFLOW_INCOMPLETE when required execution task is unfinished', () => {
      expect(() => assertWorkflowGate(makePreparedVisit([]), ['EXECUTION'])).toThrow(
        expect.objectContaining({ code: 'WORKFLOW_INCOMPLETE' })
      );
    });

    it('WF-SNAP-05-UTCID02 allows gate to pass when required task is COMPLETED', () => {
      const completed = { taskKey: `food:${pet.id}`, status: 'COMPLETED', note: 'Đã cho ăn theo hướng dẫn' };
      expect(() => assertWorkflowGate(makePreparedVisit([completed]), ['EXECUTION'])).not.toThrow();
    });

    it('WF-SNAP-05-UTCID03 allows gate to pass when required skippable task is SKIPPED with skipReason', () => {
      const skipped = { taskKey: `food:${pet.id}`, status: 'SKIPPED', skipReason: 'Khách yêu cầu không cho ăn' };
      expect(() => assertWorkflowGate(makePreparedVisit([skipped]), ['EXECUTION'])).not.toThrow();
    });
  });
});
