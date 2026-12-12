import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import { Types } from 'mongoose';
import { startMemoryMongo } from './support/memory-mongo.js';
import { createEmployeeScheduleRepository } from '../../../src/services/employee-scheduling/employee-schedule.repository.js';
import { edgeKey } from '../../../src/services/sitter-matching/routing.service.js';

// R51 · UC-31 Dispatch Visits: the checks a pet sitter must pass before a visit is offered.
// Expected results come from Report 3 (GBR-10, GBR-12, GBR-28, GBR-45). Road times are synthetic rows; no map is called.
const NOW = Date.parse('2026-12-12T03:00:00Z');
const local = (time, day = '2026-12-14') => new Date(`${day}T${time}:00+07:00`);
const sitterId = new Types.ObjectId(), serviceId = new Types.ObjectId();
const HOME_A = [105.80, 21.02], HOME_B = [105.84, 21.03];
let db, repository;

beforeAll(async () => {
  db = await startMemoryMongo('synthetic_r51_eligibility');
  repository = createEmployeeScheduleRepository({ connection: db.connection, clock: () => NOW, coverageAreas: [{ code: 'CAU_GIAY', parentCode: 'HA_NOI' }, { code: 'QUAN_1', parentCode: 'HO_CHI_MINH' }] });
  await db.ready();
}, 600000);
afterAll(async () => { await db?.stop(); }, 30000);
beforeEach(async () => {
  await db.clear();
  await db.col(repository.payroll.EmploymentContract.collection.name).insertOne({ employeeId: sitterId, employmentType: 'FULL_TIME', weeklyMinutes: 2400, version: 1, supersededAt: null, signedAt: new Date(NOW - 86400000), effectiveAt: new Date(NOW - 86400000), endsAt: local('00:00', '2027-06-01') });
  await db.col('aisitterprofiles').insertOne({ userId: sitterId, active: true, serviceIds: [serviceId], species: ['DOG'], maxPets: 1, maxWeightKg: 20, allowedTraits: ['SHY'] });
  await repository.models.EmployeeAvailability.create({ _id: String(sitterId), zone: 'Asia/Ho_Chi_Minh', workingWindows: [], areas: ['CAU_GIAY'], dayOffDates: [], state: 'ACTIVE', version: 1 });
  await repository.models.EmployeeAvailabilityRevision.create({ sitterId: String(sitterId), effectiveFrom: '2026-12-01', version: 1, workingWindows: [{ weekday: 1, startLocalTime: '06:00', endLocalTime: '20:00', workLocation: 'HOME' }] });
});

// The visit to offer: Monday 14/12/2026 09:00–10:00, one dog of 10 kg, at address A.
const visit = (over = {}, pet = {}) => ({ startAt: local('09:00'), endAt: local('10:00'), serviceId, areaCode: 'CAU_GIAY', location: 'HOME', addressId: 'dia-chi-a',
  snapshots: { pets: [{ species: 'DOG', weightKg: 10, traits: ['SHY'], ...pet }], point: { coordinates: HOME_A } }, ...over });
const accepted = (startAt, endAt, over = {}) => db.col('visits').insertOne({ sitterId, state: 'ASSIGNED', startAt, endAt, location: 'HOME', addressId: 'dia-chi-b', snapshots: { point: { coordinates: HOME_B } }, ...over });
const road = minutes => db.col('airoutingmatrixes').insertOne({ key: edgeKey(HOME_B, HOME_A), source: 'OSRM_STATIC_ROAD_ETA', minutes, recordedAt: new Date(NOW - 1000), expiresAt: local('00:00', '2027-01-01') });
const check = (row = visit()) => repository.eligible(String(sitterId), row);

describe('EMP-REPO-02 eligible', () => {
  it('EMP-REPO-02-UTCID01 eligible sitter meeting all criteria can receive offer', async () => {
    await expect(check()).resolves.toMatchObject({ eligible: true, workingHoursCovered: true });
  });
  it('EMP-REPO-02-UTCID02 rejects service, species, or pet trait not approved by Admin', async () => {
    await expect(check(visit({ serviceId: new Types.ObjectId() }))).rejects.toMatchObject({ code: 'SERVICE_CAPABILITY_REQUIRED' });
    for (const pet of [{ species: 'CAT' }, { traits: ['AGGRESSIVE'] }]) await expect(check(visit({}, pet))).rejects.toMatchObject({ code: 'PET_CAPABILITY_MISMATCH' });
  });
  it('EMP-REPO-02-UTCID03 accepts pet at exact 20 kg limit and rejects 20.1 kg', async () => {
    await expect(check(visit({}, { weightKg: 20 }))).resolves.toMatchObject({ eligible: true });
    await expect(check(visit({}, { weightKg: 20.1 }))).rejects.toMatchObject({ code: 'PET_CAPABILITY_MISMATCH' });
  });
  it('EMP-REPO-02-UTCID04 rejects visit outside working hours or outside selected work area', async () => {
    await expect(check(visit({ startAt: local('19:30'), endAt: local('20:30') }))).rejects.toMatchObject({ code: 'OUTSIDE_WORKING_HOURS' });
    await expect(check(visit({ areaCode: 'QUAN_1' }))).rejects.toMatchObject({ code: 'WORK_AREA_MISMATCH' });
  });
  it('EMP-REPO-02-UTCID05 selecting parent city covers visits in child districts', async () => {
    await repository.models.EmployeeAvailability.updateOne({ _id: String(sitterId) }, { $set: { areas: ['HA_NOI'] } });
    await expect(check()).resolves.toMatchObject({ eligible: true });
  });
  it('EMP-REPO-02-UTCID06 rejects on approved day off or when contract does not cover visit', async () => {
    await repository.models.EmployeeAvailability.updateOne({ _id: String(sitterId) }, { $set: { dayOffDates: ['2026-12-14'] } });
    await expect(check()).rejects.toMatchObject({ code: 'DAY_OFF' });
    await db.col(repository.payroll.EmploymentContract.collection.name).updateOne({}, { $set: { endsAt: local('09:30') } });
    await expect(check()).rejects.toMatchObject({ code: 'CONTRACT_REQUIRED' });
  });
  it('EMP-REPO-02-UTCID07 rejects visit overlapping an already assigned visit', async () => {
    await accepted(local('09:30'), local('10:30'));
    await expect(check()).rejects.toMatchObject({ code: 'SLOT_UNAVAILABLE' });
  });
  it('EMP-REPO-02-UTCID08 30-min road leg requires 55-min gap (30 + 10 + 15): 55 min passes, 54 min fails', async () => {
    await road(30); await accepted(local('07:00'), local('08:05'));
    await expect(check()).resolves.toMatchObject({ eligible: true });
    await db.col('visits').updateOne({}, { $set: { endAt: local('08:06') } });
    await expect(check()).rejects.toMatchObject({ code: 'TRAVEL_TIME_CONFLICT' });
  });
  it('EMP-REPO-02-UTCID09 accepts exact 45-min travel leg; rejects > 45 min or unavailable ETA', async () => {
    await accepted(local('06:00'), local('06:30'));
    await expect(check()).rejects.toMatchObject({ code: 'TRAVEL_REVIEW_REQUIRED' });
    await road(45);
    await expect(check()).resolves.toMatchObject({ eligible: true });
    await db.col('airoutingmatrixes').updateOne({}, { $set: { minutes: 45.1 } });
    await expect(check()).rejects.toMatchObject({ code: 'TRAVEL_REVIEW_REQUIRED' });
  });
  it('EMP-REPO-02-UTCID10 back-to-back visits at same address require no travel buffer', async () => {
    await accepted(local('08:00'), local('09:00'), { addressId: 'dia-chi-a' });
    await expect(check()).resolves.toMatchObject({ eligible: true });
  });
  it('EMP-REPO-02-UTCID11 accepts exact 8-hour daily total and rejects exceeding by 1 minute', async () => {
    await accepted(local('10:00'), local('17:00'), { addressId: 'dia-chi-a' });
    await expect(check()).resolves.toMatchObject({ eligible: true });
    await db.col('visits').updateOne({}, { $set: { endAt: local('17:01') } });
    await expect(check()).rejects.toMatchObject({ code: 'CONTRACT_HOURS_EXCEEDED' });
  });
});
