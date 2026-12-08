import { describe, expect, jest, test } from '@jest/globals';
import { Types } from 'mongoose';
import { createEmployeeDispatchService } from '../../src/services/employee-scheduling/employee-dispatch.service.js';

const SITTER_ID = new Types.ObjectId().toString();
const VISIT_ID = new Types.ObjectId();
const OFFER_ID = new Types.ObjectId();
const NOW = Date.parse('2026-12-08T05:00:00.000Z');
const sitterActor = { userId: SITTER_ID, roles: ['PET_SITTER'], state: 'ACTIVE' };

function setup({ serviceAreas = [], offers = [], visits = [] } = {}) {
  const stubModel = name => ({ modelName: name, collection: { name: name.toLowerCase() + 's' } });
  const modelsMap = new Proxy({}, { get: (_t, prop) => stubModel(String(prop)) });
  const offerCursor = {
    sort: () => ({ limit: () => ({ lean: async () => offers }) })
  };
  const visitCursor = (rows) => ({
    sort: () => ({ limit: () => ({ toArray: async () => rows }) }),
    limit: () => ({ toArray: async () => rows })
  });
  const areaCursor = {
    limit: () => ({ toArray: async () => serviceAreas })
  };
  const service = createEmployeeDispatchService({
    repository: {
      models: {
        EmployeeVisitOffer: {
          db: { models: modelsMap, model: name => stubModel(name) },
          collection: { name: 'employee_visit_offers' },
          find: jest.fn(() => offerCursor),
          findOne: jest.fn(() => ({ lean: async () => offers[0] ?? null }))
        },
        EmployeeScheduleEvent: { distinct: async () => [] }
      },
      col: name => {
        if (name === 'serviceareas') return { find: jest.fn(() => areaCursor) };
        if (name === 'visits') return { find: jest.fn((filter) => visitCursor(filter.$and ? [] : visits)) };
        return {};
      },
      uow: {},
      employeeGuard: async () => {},
      eligible: async () => {},
      coverageAreas: [],
      areaKeys: () => []
    },
    clock: () => NOW
  });
  return service;
}

describe('employee-dispatch sitter area labels', () => {
  const sampleOffer = {
    _id: OFFER_ID,
    visitId: VISIT_ID,
    sitterId: SITTER_ID,
    state: 'PENDING',
    version: 0,
    offeredAt: new Date(NOW - 600000),
    deadline: new Date(NOW + 3600000),
    startAt: new Date(NOW + 7200000),
    endAt: new Date(NOW + 10800000),
    serviceName: 'Chăm sóc tại gia',
    areaCode: 'DISTRICT_HAI_BA_TRUNG',
    pets: [{ id: 'pet-1', name: 'Milo', species: 'DOG' }]
  };
  const sampleVisit = {
    _id: VISIT_ID,
    sitterId: new Types.ObjectId(SITTER_ID),
    state: 'ASSIGNED',
    version: 1,
    startAt: new Date(NOW + 7200000),
    endAt: new Date(NOW + 10800000),
    areaCode: 'DISTRICT_HAI_BA_TRUNG',
    handoverRequired: false,
    handoverAccepted: true,
    snapshots: {
      serviceName: 'Chăm sóc tại gia',
      serviceAddress: '25 Bà Triệu, Hai Bà Trưng, Hà Nội',
      pets: [{ id: 'pet-1', name: 'Milo', species: 'DOG' }]
    }
  };

  test('falls back to DEMO_WORK_AREAS for offers and assigned visits when serviceareas is empty', async () => {
    const service = setup({ serviceAreas: [], offers: [sampleOffer], visits: [sampleVisit] });
    const [offersResult, assignmentsResult] = await Promise.all([
      service.offers.list(sitterActor, {}),
      service.offers.assignments(sitterActor, {})
    ]);
    expect(offersResult.items[0]).toMatchObject({
      areaCode: 'DISTRICT_HAI_BA_TRUNG',
      areaLabel: 'Khu vực Hai Bà Trưng'
    });
    expect(assignmentsResult.items[0]).toMatchObject({
      areaCode: 'DISTRICT_HAI_BA_TRUNG',
      areaLabel: 'Khu vực Hai Bà Trưng'
    });
  });

  test('prefers the serviceareas label when present', async () => {
    const service = setup({
      serviceAreas: [{ _id: 'DISTRICT_HAI_BA_TRUNG', label: 'Hai Bà Trưng (Cập nhật)' }],
      offers: [sampleOffer],
      visits: [sampleVisit]
    });
    const [offersResult, assignmentsResult] = await Promise.all([
      service.offers.list(sitterActor, {}),
      service.offers.assignments(sitterActor, {})
    ]);
    expect(offersResult.items[0].areaLabel).toBe('Hai Bà Trưng (Cập nhật)');
    expect(assignmentsResult.items[0].areaLabel).toBe('Hai Bà Trưng (Cập nhật)');
  });
});
