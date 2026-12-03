import { afterAll, beforeAll, expect, test } from '@jest/globals';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import { createPayrollService } from '../../src/services/payroll/payroll.service.js';
import { employeePayrollPolicyResolver } from '../../src/constants/employee-payroll-policy.js';
import { employmentDocumentModels } from '../../src/models/employment-document.model.js';
import { payrollModels } from '../../src/models/payroll.model.js';
import { petCareModels } from '../../src/models/pet-care.model.js';
import {
  EMPLOYEE_CODE_COUNTER_ID,
  EMPLOYEE_CODE_PATTERN,
  nextEmploymentNumber
} from '../../src/services/payroll/employee-code.service.js';
import { backfillEmployeeCodes } from '../../src/services/payroll/employee-code-backfill.service.js';
import { provisionDemoCatalog } from '../../src/services/demo-catalog-provisioning.service.js';
import { provisionInitialCatalog } from '../../src/services/initial-catalog-provisioning.service.js';
import { provisionServiceDetails } from '../../src/services/service-details-provisioning.service.js';
import { provisionHanoiDemo } from '../../src/services/hanoi-demo-population.service.js';
import { provisionGroomingDemo } from '../../src/services/grooming/grooming-demo-seed.service.js';
import { provisionEmployeeScheduling } from '../../src/services/employee-scheduling/scheduling-storage.service.js';
import { createEmployeeOnboardingRepair, ONBOARDING_REPAIR } from '../../src/services/employee-onboarding-repair.service.js';

let replica;
const oid = () => new mongoose.Types.ObjectId();
const fixedClock = () => Date.parse('2026-12-03T04:00:00Z');

beforeAll(async () => {
  replica = await MongoMemoryReplSet.create({ binary: { version: '8.0.34' }, replSet: { count: 1 } });
}, 180000);

afterAll(async () => {
  await replica?.stop();
}, 30000);

async function openDb(name) {
  const connection = await mongoose.createConnection(replica.getUri(), { dbName: name }).asPromise();
  return connection;
}

function contractBody(employeeId, overrides = {}) {
  return {
    employeeId: String(employeeId),
    expectedVersion: 0,
    employmentType: 'PART_TIME',
    salaryBasis: 'GROSS',
    monthlyBaseVnd: 3000000,
    payCycle: 'MONTHLY',
    weeklyMinutes: 1200,
    signedAt: '2026-10-01T00:00:00Z',
    effectiveAt: '2026-10-01T00:00:00Z',
    contractReference: 'synthetic-contract-ref',
    workplaceRegion: 1,
    workplaceReference: 'Cầu Giấy, Hà Nội',
    ...overrides
  };
}

async function seedApprovedSitter(connection, displayName = 'Synthetic Sitter') {
  const userId = oid();
  const appId = oid();
  await connection.collection('users').insertOne({ _id: userId, displayName, state: 'ACTIVE', roles: ['PET_SITTER'] });
  await connection.collection('sitterapplications').insertOne({
    _id: appId,
    state: 'APPROVED',
    provisionedUserId: userId,
    submissionKeyDigest: 'synthetic:' + String(userId)
  });
  await connection.collection('sitterstatuses').insertOne({
    _id: oid(),
    userId,
    status: 'ACTIVE',
    version: 0,
    changedAt: new Date(fixedClock())
  });
  return { userId, appId };
}

test('UC-21 recordContract generates NV-YYYY-NNNNNN, reuses prior contract code on renewal, and reuses EmploymentDocument code', async () => {
  const connection = await openDb('emp_code_record_contract');
  try {
    const payroll = createPayrollService({
      connection,
      policy: employeePayrollPolicyResolver,
      clock: () => new Date(fixedClock()),
      cursorSecret: 'synthetic-emp-code-cursor-secret-0001'
    });
    for (const model of Object.values(connection.models)) {
      await model.createCollection();
      await model.createIndexes();
    }
    const admin = { userId: String(oid()), roles: ['ADMIN'], state: 'ACTIVE' };

    // 1. New sitter with no prior contract or document gets generated NV-2026-xxxxxx
    const sitterA = await seedApprovedSitter(connection, 'Sitter A');
    const v1 = await payroll.recordContract(admin, contractBody(sitterA.userId), 'code-gen-v1');
    const storedV1 = await payroll.models.EmploymentContract.findById(v1.id).lean();
    expect(storedV1.employeeCode).toMatch(EMPLOYEE_CODE_PATTERN);
    expect(storedV1.employeeCode).toBe('NV-2026-000001');

    // 2. Renewal preserves exact same employeeCode without advancing counter
    const v2 = await payroll.recordContract(admin, contractBody(sitterA.userId, {
      expectedVersion: 1,
      employmentType: 'FULL_TIME',
      monthlyBaseVnd: 10000000,
      weeklyMinutes: 2400,
      effectiveAt: '2026-11-01T00:00:00Z'
    }), 'code-gen-v2');
    const storedV2 = await payroll.models.EmploymentContract.findById(v2.id).lean();
    expect(storedV2.employeeCode).toBe(storedV1.employeeCode);

    // 3. Sitter with existing EmploymentDocument (linked via applicationId) inherits its employeeCode
    const sitterB = await seedApprovedSitter(connection, 'Sitter B');
    const { EmploymentDocument } = employmentDocumentModels(connection);
    await EmploymentDocument.create({
      applicationId: sitterB.appId,
      applicationVersion: 1,
      revision: 1,
      reference: 'HDLD-2026-000077',
      employeeCode: 'NV-2026-000077',
      state: 'SIGNED',
      encryptedTerms: 'synthetic-encrypted',
      termsHash: 'synthetic-hash',
      createdAt: new Date(fixedClock())
    });
    const docContract = await payroll.recordContract(admin, contractBody(sitterB.userId), 'code-from-doc');
    const storedDocContract = await payroll.models.EmploymentContract.findById(docContract.id).lean();
    expect(storedDocContract.employeeCode).toBe('NV-2026-000077');
  } finally {
    await connection.close();
  }
});

test('concurrent code generation across recordContract and nextEmploymentNumber produces zero duplicates', async () => {
  const connection = await openDb('emp_code_concurrency');
  try {
    const payroll = createPayrollService({
      connection,
      policy: employeePayrollPolicyResolver,
      clock: () => new Date(fixedClock()),
      cursorSecret: 'synthetic-emp-code-cursor-secret-0002'
    });
    for (const model of Object.values(connection.models)) {
      await model.createCollection();
      await model.createIndexes();
    }
    const admin = { userId: String(oid()), roles: ['ADMIN'], state: 'ACTIVE' };

    // Concurrent direct counter calls on a brand-new counter document
    const directResults = await Promise.all(
      Array.from({ length: 10 }, () => nextEmploymentNumber({ connection, clock: fixedClock }))
    );
    const directCodes = directResults.map(item => item.employeeCode);
    expect(new Set(directCodes).size).toBe(10);
    for (const code of directCodes) expect(code).toMatch(EMPLOYEE_CODE_PATTERN);

    // Concurrent transactional recordContract calls for 8 distinct sitters
    const sitters = await Promise.all(
      Array.from({ length: 8 }, (_, idx) => seedApprovedSitter(connection, `Concurrent Sitter ${idx}`))
    );
    const created = await Promise.all(
      sitters.map((sitter, idx) => payroll.recordContract(
        admin,
        contractBody(sitter.userId),
        `concurrent-contract-${idx}`
      ))
    );
    const contracts = await payroll.models.EmploymentContract.find({
      _id: { $in: created.map(item => item.id) }
    }).lean();
    const contractCodes = contracts.map(row => row.employeeCode);
    expect(contractCodes).toHaveLength(8);
    expect(new Set(contractCodes).size).toBe(8);
    for (const code of contractCodes) {
      expect(code).toMatch(EMPLOYEE_CODE_PATTERN);
      expect(directCodes).not.toContain(code);
    }
  } finally {
    await connection.close();
  }
});

test('Hanoi demo seed, grooming demo seed and onboarding repair assign unique NV-YYYY-NNNNNN employeeCodes', async () => {
  // 1. Hanoi demo + Grooming demo
  const seedConn = await openDb('emp_code_seeds');
  try {
    await provisionInitialCatalog({ connection: seedConn });
    await provisionServiceDetails(seedConn);
    await provisionDemoCatalog({ connection: seedConn, clock: fixedClock });
    const { PetBreed } = petCareModels(seedConn);
    await PetBreed.create([
      { code: 'demo-dog', species: 'DOG', name: 'Chó demo', source: 'Fixture' },
      { code: 'demo-cat', species: 'CAT', name: 'Mèo demo', source: 'Fixture' }
    ]);
    const auth = { contactLookupSecret: 'x'.repeat(32), contactEncryptionKey: 'y'.repeat(32) };
    await provisionHanoiDemo({ connection: seedConn, auth, clock: fixedClock });
    await provisionGroomingDemo({ connection: seedConn, clock: fixedClock });

    const allContracts = await seedConn.collection('employmentcontracts').find({}).toArray();
    expect(allContracts).toHaveLength(44); // 42 Hanoi demo + 2 grooming demo
    const codes = allContracts.map(row => row.employeeCode);
    expect(new Set(codes).size).toBe(44);
    for (const code of codes) expect(code).toMatch(/^NV-2026-\d{6}$/);
  } finally {
    await seedConn.close();
  }

  // 2. Onboarding repair preserves existing contract/document codes and generates missing ones
  const repairConn = await openDb('emp_code_onboarding_repair');
  try {
    await provisionEmployeeScheduling(repairConn);
    for (const model of Object.values(payrollModels(repairConn))) {
      await model.createCollection();
      await model.createIndexes();
    }
    const { EmploymentDocument } = employmentDocumentModels(repairConn);
    await EmploymentDocument.createCollection();
    const adminId = oid();
    const sitterIds = [oid(), oid(), oid(), oid()];
    const appIds = [oid(), oid(), oid(), oid()];
    await repairConn.collection('users').insertMany([
      { _id: adminId, state: 'ACTIVE', roles: ['ADMIN'], authEpoch: 0 },
      ...sitterIds.map(_id => ({ _id, state: 'ACTIVE', roles: ['PET_SITTER'], authEpoch: 0 }))
    ]);
    await repairConn.collection('sitterstatuses').insertMany(sitterIds.map(userId => ({ userId, status: 'ACTIVE' })));
    await repairConn.collection('sitterapplications').insertMany(
      sitterIds.map((provisionedUserId, idx) => ({ _id: appIds[idx], provisionedUserId, state: 'APPROVED' }))
    );
    await repairConn.collection('services').insertOne({ _id: oid(), code: 'synthetic-care' });
    // Sitter 0 already has contract with employeeCode; Sitter 1 has EmploymentDocument code; Sitter 2 & 3 have none
    await repairConn.collection('employmentcontracts').insertOne({
      employeeId: sitterIds[0],
      employeeCode: 'NV-2026-000050',
      version: 1,
      effectiveAt: new Date('2026-11-14T00:00:00Z'),
      signedAt: new Date('2026-11-05T00:00:00Z'),
      employmentType: 'PART_TIME',
      weeklyMinutes: 1200
    });
    await EmploymentDocument.create({
      applicationId: appIds[1],
      applicationVersion: 1,
      revision: 1,
      reference: 'HDLD-2026-000051',
      employeeCode: 'NV-2026-000051',
      state: 'SIGNED',
      encryptedTerms: 'synthetic-terms',
      termsHash: 'synthetic-hash',
      createdAt: new Date(fixedClock())
    });

    const repair = createEmployeeOnboardingRepair({ connection: repairConn, clock: () => Date.parse('2026-11-09T04:00:00Z') });
    const plan = await repair.inspect();
    await repair.apply({ actorId: String(adminId), expectedDigest: plan.digest, confirmation: ONBOARDING_REPAIR });

    const repaired = await repairConn.collection('employmentcontracts')
      .find({ supersededAt: null })
      .toArray();
    const bySitter = new Map(repaired.map(row => [String(row.employeeId), row.employeeCode]));
    expect(bySitter.get(String(sitterIds[0]))).toBe('NV-2026-000050');
    expect(bySitter.get(String(sitterIds[1]))).toBe('NV-2026-000051');
    expect(bySitter.get(String(sitterIds[2]))).toMatch(/^NV-2026-\d{6}$/);
    expect(bySitter.get(String(sitterIds[3]))).toMatch(/^NV-2026-\d{6}$/);
    expect(new Set([...bySitter.values()]).size).toBe(4);
  } finally {
    await repairConn.close();
  }
});

test('backfillEmployeeCodes dry-run writes nothing, --apply assigns consistent codes per sitter, and re-run is idempotent', async () => {
  const connection = await openDb('emp_code_backfill');
  try {
    for (const model of [...Object.values(payrollModels(connection)), ...Object.values(employmentDocumentModels(connection))]) {
      await model.createCollection();
      await model.createIndexes();
    }
    const sitterMulti = oid(); // 2 contracts missing code (absent + blank) -> must get SAME generated code
    const sitterReuseContract = oid(); // v1 has NV-2026-000015, v2 missing -> v2 gets NV-2026-000015
    const sitterReuseDoc = oid(); // v1 missing, EmploymentDocument has NV-2026-000020 -> v1 gets NV-2026-000020
    const sitterDone = oid(); // already has NV-2026-000005 -> untouched
    const docAppId = oid();
    const verifier = oid();
    const base = {
      employmentType: 'PART_TIME',
      salaryBasis: 'GROSS',
      monthlyBaseVnd: 3000000,
      payCycle: 'MONTHLY',
      weeklyMinutes: 1200,
      signedAt: new Date('2026-10-01T00:00:00Z'),
      effectiveAt: new Date('2026-10-01T00:00:00Z'),
      contractReference: 'synthetic-backfill',
      workplaceRegion: 1,
      workplaceReference: 'Hà Nội',
      verifiedBy: verifier,
      recordedAt: new Date(fixedClock())
    };
    await connection.collection('sitterapplications').insertOne({
      _id: docAppId,
      provisionedUserId: sitterReuseDoc,
      state: 'APPROVED'
    });
    await connection.collection('employmentdocuments').insertOne({
      applicationId: docAppId,
      applicationVersion: 1,
      revision: 1,
      reference: 'HDLD-2026-000020',
      employeeCode: 'NV-2026-000020',
      state: 'SIGNED',
      encryptedTerms: 'synthetic',
      termsHash: 'synthetic',
      createdAt: new Date(fixedClock())
    });
    await connection.collection('employmentcontracts').insertMany([
      { ...base, employeeId: sitterMulti, version: 1 },
      { ...base, employeeId: sitterMulti, version: 2, employeeCode: '   ' },
      { ...base, employeeId: sitterReuseContract, version: 1, employeeCode: 'NV-2026-000015' },
      { ...base, employeeId: sitterReuseContract, version: 2, employeeCode: null },
      { ...base, employeeId: sitterReuseDoc, version: 1 },
      { ...base, employeeId: sitterDone, version: 1, employeeCode: 'NV-2026-000005' }
    ]);

    // 1. Dry-run must NOT mutate contracts or counter
    const dryRun = await backfillEmployeeCodes({ connection, apply: false, clock: fixedClock });
    expect(dryRun).toMatchObject({
      state: 'DRY_RUN',
      apply: false,
      contractsMissing: 4,
      contractsUpdated: 0,
      sittersAffected: 3
    });
    const plannedMulti = dryRun.assignments.find(item => item.employeeId === String(sitterMulti));
    const plannedContract = dryRun.assignments.find(item => item.employeeId === String(sitterReuseContract));
    const plannedDoc = dryRun.assignments.find(item => item.employeeId === String(sitterReuseDoc));
    expect(plannedMulti).toMatchObject({ employeeCode: 'NV-2026-000021', source: 'GENERATED', contractCount: 2 });
    expect(plannedContract).toMatchObject({ employeeCode: 'NV-2026-000015', source: 'EXISTING_CONTRACT', contractCount: 1 });
    expect(plannedDoc).toMatchObject({ employeeCode: 'NV-2026-000020', source: 'EMPLOYMENT_DOCUMENT', contractCount: 1 });
    expect(await connection.collection('employmentdocumentcounters').findOne({ _id: EMPLOYEE_CODE_COUNTER_ID })).toBeNull();
    expect(await connection.collection('employmentcontracts').countDocuments({ employeeId: sitterMulti, employeeCode: /^NV-/ })).toBe(0);

    // 2. Apply assigns all missing codes matching dry-run plan and keeps same code across multiple contracts of same sitter
    const applied = await backfillEmployeeCodes({ connection, apply: true, clock: fixedClock });
    expect(applied).toMatchObject({
      state: 'APPLIED',
      apply: true,
      contractsMissing: 4,
      contractsUpdated: 4,
      sittersAffected: 3
    });
    const multiContracts = await connection.collection('employmentcontracts').find({ employeeId: sitterMulti }).toArray();
    expect(multiContracts.map(row => row.employeeCode)).toEqual(['NV-2026-000021', 'NV-2026-000021']);
    const reusedContracts = await connection.collection('employmentcontracts').find({ employeeId: sitterReuseContract }).toArray();
    expect(reusedContracts.map(row => row.employeeCode)).toEqual(['NV-2026-000015', 'NV-2026-000015']);
    const docContracts = await connection.collection('employmentcontracts').find({ employeeId: sitterReuseDoc }).toArray();
    expect(docContracts.map(row => row.employeeCode)).toEqual(['NV-2026-000020']);
    const untouched = await connection.collection('employmentcontracts').findOne({ employeeId: sitterDone });
    expect(untouched.employeeCode).toBe('NV-2026-000005');
    const counterAfterFirst = await connection.collection('employmentdocumentcounters').findOne({ _id: EMPLOYEE_CODE_COUNTER_ID });
    expect(counterAfterFirst.value).toBe(21);

    // 3. Re-running apply changes nothing
    const rerun = await backfillEmployeeCodes({ connection, apply: true, clock: fixedClock });
    expect(rerun).toMatchObject({
      state: 'APPLIED',
      apply: true,
      contractsMissing: 0,
      contractsUpdated: 0,
      sittersAffected: 0,
      assignments: []
    });
    const counterAfterSecond = await connection.collection('employmentdocumentcounters').findOne({ _id: EMPLOYEE_CODE_COUNTER_ID });
    expect(counterAfterSecond.value).toBe(21);
  } finally {
    await connection.close();
  }
});
