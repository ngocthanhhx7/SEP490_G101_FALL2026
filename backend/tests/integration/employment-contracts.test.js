import { createHash, createHmac } from 'node:crypto';
import { beforeAll, afterAll, test, expect } from '@jest/globals';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import { createEmploymentDocumentService } from '../../src/services/payroll/employment-document.service.js';
import { employmentDocumentModels } from '../../src/models/employment-document.model.js';
import { createContactCrypto } from '../../src/services/contact-crypto.service.js';
import { createPayrollService } from '../../src/services/payroll/payroll.service.js';
import { employeePayrollPolicyResolver } from '../../src/constants/employee-payroll-policy.js';
import { employmentTerms } from '../fixtures/employment-terms.js';
import { employmentTermsInput } from '../../src/validators/employment-document.validator.js';
let replica, connection, service, appId, admin, crypto;
const oid = () => new mongoose.Types.ObjectId(), clock = () => Date.parse('2026-11-05T03:00:00Z');
beforeAll(async () => {
  replica=await MongoMemoryReplSet.create({binary:{version:'8.0.34'},replSet:{count:1}});
  connection=await mongoose.createConnection(replica.getUri(),{dbName:'synthetic_contract_lifecycle'}).asPromise();
  crypto=createContactCrypto({lookupSecret:'synthetic-contract-lookup-secret-32-chars',encryptionKey:'0123456789abcdef0123456789abcdef'});
  service=createEmploymentDocumentService({connection,crypto,lookupSecret:'synthetic-contract-lookup-secret-32-chars',clock}); appId=oid();admin={userId:String(oid()),roles:['ADMIN'],state:'ACTIVE',authEpoch:0};
  await connection.collection('users').insertOne({_id:new mongoose.Types.ObjectId(admin.userId),roles:['ADMIN'],state:'ACTIVE',synthetic:false,authEpoch:0});
  await connection.collection('sitterapplications').insertOne({_id:appId,state:'INTERVIEW',version:2,displayName:'Synthetic employee',identityLookupKey:createHmac('sha256','synthetic-contract-lookup-secret-32-chars').update('applicant-identity\0'+'012345678901').digest('hex')});
  for(const model of Object.values(connection.models)){await model.createCollection();await model.createIndexes();}
},180000);
afterAll(async()=>{await connection?.close();await replica?.stop();});

test.each([['DRAFT','ISSUE'],['ISSUED','SIGN']])('legacy %s with invalid gender cannot transition and correction creates a new immutable revision',async(state,action)=>{
  const applicationId=oid();
  await connection.collection('sitterapplications').insertOne({_id:applicationId,submissionKeyDigest:'synthetic-gender-'+String(applicationId),state:'INTERVIEW',version:2,
    identityLookupKey:createHmac('sha256','synthetic-contract-lookup-secret-32-chars').update('applicant-identity\0'+'012345678901').digest('hex')});
  const terms=employmentTerms({gender:'Name',effectiveOn:'2026-11-06',plannedSigningOn:'2026-11-05'});
  const termsHash=createHash('sha256').update(JSON.stringify(terms)).digest('hex');
  const encryptedTerms=crypto.encrypt(JSON.stringify(terms));
  const {EmploymentDocument}=employmentDocumentModels(connection);
  const row=await EmploymentDocument.create({applicationId,applicationVersion:2,revision:1,reference:'SYNTHETIC-'+String(applicationId),employeeCode:'NV-SYNTHETIC',state,
    termsHash,encryptedTerms,issuedAt:new Date(clock()),createdAt:new Date(clock())});
  await expect(service.decide(admin,String(applicationId),String(row._id),{action,termsHash,...(action==='SIGN'?{signedOn:'2026-11-05',archiveReference:'Synthetic archive',bothPartiesSigned:true}:{})},'synthetic-gender-'+state))
    .rejects.toMatchObject({status:422,code:'VALIDATION_FAILED',details:{fields:{gender:'INVALID_GENDER'}}});
  expect(await EmploymentDocument.findById(row._id).select('+encryptedTerms').lean()).toMatchObject({state,termsHash,encryptedTerms});
  const corrected=await service.save(admin,String(applicationId),{applicationVersion:2,expectedRevision:1,terms:{...terms,gender:'Nữ'}},'synthetic-gender-correct-'+state);
  expect(corrected).toMatchObject({revision:2,state:'DRAFT',terms:{gender:'Nữ'}});
  expect(corrected.termsHash).not.toBe(termsHash);
  expect(await EmploymentDocument.findById(row._id).select('+encryptedTerms').lean()).toMatchObject({state,termsHash,encryptedTerms});
});
test('immutable encrypted document is issued, actually signed then activated atomically as payroll source',async()=>{
  const terms=employmentTerms({effectiveOn:'2026-11-06',plannedSigningOn:'2026-11-05'}),body={applicationVersion:2,expectedRevision:0,terms};
  const draft=await service.save(admin,String(appId),body,'synthetic-contract-save');
  expect(draft).toMatchObject({state:'DRAFT',revision:1});expect(draft.employeeCode).toMatch(/^NV-/);expect(draft.reference).toMatch(/^HDLD-/);
  const raw=await employmentDocumentModels(connection).EmploymentDocument.findById(draft.id).select('+encryptedTerms').lean();
  expect(JSON.stringify(raw)).not.toContain(terms.identityNumber);expect(JSON.stringify(raw)).not.toContain('Synthetic residence');
  expect((await service.save(admin,String(appId),body,'synthetic-contract-save')).id).toBe(draft.id);
  await expect(service.save(admin,String(appId),{...body,terms:{...terms,monthlyBaseVnd:11000000}},'synthetic-contract-save')).rejects.toMatchObject({code:'IDEMPOTENCY_CONFLICT'});
  await expect(service.decide(admin,String(appId),draft.id,{action:'SIGN',termsHash:draft.termsHash,signedOn:'2026-11-05',archiveReference:'Synthetic paper archive',bothPartiesSigned:true},'synthetic-early-sign')).rejects.toMatchObject({code:'VERSION_CONFLICT'});
  await service.decide(admin,String(appId),draft.id,{action:'ISSUE',termsHash:draft.termsHash},'synthetic-contract-issue');
  await expect(service.decide(admin,String(appId),draft.id,{action:'SIGN',termsHash:draft.termsHash,signedOn:'2026-11-07',archiveReference:'Synthetic archive',bothPartiesSigned:true},'synthetic-future-sign')).rejects.toMatchObject({code:'VALIDATION_FAILED',details:{fields:{signedOn:'SIGNING_DATE'}}});
  await service.decide(admin,String(appId),draft.id,{action:'SIGN',termsHash:draft.termsHash,signedOn:'2026-11-05',archiveReference:'Synthetic paper archive',bothPartiesSigned:true},'synthetic-contract-sign');
  const employeeId=oid();
  await connection.transaction(async session=>{const application=await connection.collection('sitterapplications').findOne({_id:appId},{session});await service.activate(application,employeeId,admin,session);});
  const contract=await connection.models.EmploymentContract.findOne({employeeId}).select('+contractReference').lean();
  expect(contract).toMatchObject({employeeCode:draft.employeeCode,monthlyBaseVnd:10000000,workScheduleMode:'SELF_REGISTERED',minimumWeeklyMinutes:2400,weeklyMinutes:2400,version:1});
  await connection.collection('sitterapplications').updateOne({_id:appId},{$set:{provisionedUserId:employeeId,state:'APPROVED'}});
  await connection.models.EmploymentContract.updateOne({_id:contract._id},{$set:{supersededAt:new Date(clock())}});
  const copy = {...contract}; delete copy._id; delete copy.__v;
  await connection.models.EmploymentContract.create({...copy,version:2,effectiveAt:new Date('2026-11-04T17:00:00Z')});
  const after = await service.get(admin,String(appId));
  expect(after.current).toMatchObject({state:'ACTIVATED',termsHash:draft.termsHash,terms:{effectiveOn:'2026-11-06'}});
  expect(after.recordedContract).toEqual({version:2,effectiveOn:'2026-11-05'});
  await expect(service.get({...admin,roles:['STAFF']},String(appId))).rejects.toMatchObject({code:'FORBIDDEN'});
});
test('contract legal bounds reject missing terms, below-floor pay, excess hours and overlong fixed term',()=>{
  for(const over of [{employerName:''},{monthlyBaseVnd:1000000},{weekdays:[1,2,3,4,5]},{termType:'FIXED',effectiveOn:'2026-11-06',endsOn:'2030-11-06'}])
    expect(()=>employmentTermsInput(employmentTerms(over),clock())).toThrow();
});
test('activating a legacy signed WEEKLY document keeps the signed snapshot and creates no contract', async () => {
  const applicationId = oid(), employeeId = oid();
  const terms = { ...employmentTermsInput(employmentTerms({ employmentType: 'PART_TIME', monthlyBaseVnd: 3000000 }), clock()), payCycle: 'WEEKLY' };
  const termsHash = createHash('sha256').update(JSON.stringify(terms)).digest('hex');
  const encryptedTerms = crypto.encrypt(JSON.stringify(terms));
  const { EmploymentDocument } = employmentDocumentModels(connection);
  const row = await EmploymentDocument.create({ applicationId, applicationVersion: 2, revision: 1,
    reference: 'SYNTHETIC-LEGACY-CONTRACT', employeeCode: 'NV-LEGACY', state: 'SIGNED',
    termsHash, encryptedTerms, signedAt: new Date(clock()), createdAt: new Date(clock()) });
  await expect(connection.transaction(session => service.activate({ _id: applicationId, version: 2 }, employeeId, admin, session)))
    .rejects.toMatchObject({ code: 'PAYROLL_CONTRACT_CYCLE_REVIEW_REQUIRED', status: 409 });
  expect(await connection.models.EmploymentContract.countDocuments({ employeeId })).toBe(0);
  expect(await EmploymentDocument.findById(row._id).select('+encryptedTerms').lean())
    .toMatchObject({ state: 'SIGNED', termsHash, encryptedTerms });
});
test('payroll derives calendar and allowances without treating absent service work as absent attendance; source changes conflict',async()=>{
  const payroll=createPayrollService({connection,clock:()=>new Date('2026-12-01T03:00:00Z'),policy:employeePayrollPolicyResolver});
  const employeeId=oid();await connection.collection('users').insertOne({_id:employeeId,roles:['PET_SITTER'],state:'ACTIVE',displayName:'Synthetic payroll employee'});
  await payroll.models.EmploymentContract.create({employeeId,version:1,employmentType:'FULL_TIME',salaryBasis:'GROSS',monthlyBaseVnd:10000000,monthlyAllowanceVnd:1000000,payCycle:'MONTHLY',weeklyMinutes:2400,
    effectiveAt:new Date('2026-10-01'),signedAt:new Date('2026-09-30'),contractReference:'SYNTHETIC-PAYROLL',workplaceRegion:1,workplaceReference:'Synthetic I',verifiedBy:admin.userId,recordedAt:new Date(),schedule:{weekdays:[1,2,3,4,5],dailyMinutes:480}});
  for(const model of Object.values(payroll.models)){await model.createCollection();await model.createIndexes();}
  const input={employeeId:String(employeeId),periodStart:'2026-11-01',periodEnd:'2026-12-01',dueAt:'2026-12-05',unpaidMinutes:0,attendanceReference:'synthetic-timecard',attendanceConfirmed:true,
    statutoryReference:'synthetic-statutes',statutoryConfirmed:true,overtimeVnd:0,employeeInsuranceVnd:1050000,incomeTaxVnd:0,otherLawfulDeductionsVnd:0,deductionConsentReference:'synthetic-none'};
  const preview=await payroll.previewStatement(admin,input);
  expect(preview.breakdown).toMatchObject({baseVnd:10000000,allowanceVnd:1000000,commissionVnd:0,payableVnd:9950000});
  expect(preview.serviceCredits).toBe(0);expect(preview.scheduledMonthMinutes).toBe(preview.paidPeriodMinutes);
  const saved=await payroll.prepareAutomaticStatement(admin,{input,sourceHash:preview.sourceHash},'synthetic-auto-payroll');
  expect(saved.status).toBe('PREPARED');expect(saved.reference).toMatch(/^PL-/);
  await payroll.models.PayrollServiceCredit.create({employeeId,visitId:oid(),bookingId:oid(),completedAt:new Date('2026-11-10'),serviceNetVnd:100000,careMinutes:60,onTime:true,reportsComplete:true,sourceVersion:1,policyVersion:'synthetic'});
  expect(await payroll.prepareAutomaticStatement(admin,{input,sourceHash:preview.sourceHash},'synthetic-auto-payroll')).toEqual(saved);
  await expect(payroll.prepareAutomaticStatement(admin,{input,sourceHash:preview.sourceHash},'synthetic-stale-payroll')).rejects.toMatchObject({code:'PAYROLL_SOURCE_CHANGED'});
  await expect(payroll.previewStatement(admin,{...input,statutoryConfirmed:false})).rejects.toMatchObject({code:'PAYROLL_EVIDENCE_REQUIRED'});
});

test('minimum-only contracts fix 40/20 hours without weekday requirements or caller overrides',()=>{
  for(const [employmentType,minutes] of [['FULL_TIME',2400],['PART_TIME',1200]]) {
    const terms=employmentTermsInput(employmentTerms({employmentType,monthlyBaseVnd:employmentType==='FULL_TIME'?10000000:3000000}),clock());
    expect(terms).toMatchObject({workScheduleMode:'SELF_REGISTERED',minimumWeeklyMinutes:minutes,weeklyMinutes:minutes});
    expect(terms.weekdays).toBeUndefined();expect(terms.dailyMinutes).toBeUndefined();
  }
  expect(()=>employmentTermsInput(employmentTerms({minimumWeeklyMinutes:1}),clock())).toThrow();
});
test('minimum-hours payroll pays whole month without registration; partial/unpaid time requires a verified assessment',async()=>{
  const payroll=createPayrollService({connection,clock:()=>new Date('2026-12-01T03:00:00Z'),policy:employeePayrollPolicyResolver});
  const employeeId=oid();await connection.collection('users').insertOne({_id:employeeId,roles:['PET_SITTER'],state:'ACTIVE',displayName:'Synthetic self registration'});
  await payroll.models.EmploymentContract.create({employeeId,version:1,employmentType:'PART_TIME',salaryBasis:'GROSS',monthlyBaseVnd:3000000,monthlyAllowanceVnd:100000,payCycle:'MONTHLY',weeklyMinutes:1200,
    minimumWeeklyMinutes:1200,workScheduleMode:'SELF_REGISTERED',effectiveAt:new Date('2026-10-01'),signedAt:new Date('2026-09-30'),contractReference:'SYNTHETIC-MINIMUM',workplaceRegion:1,workplaceReference:'Synthetic I',verifiedBy:admin.userId,recordedAt:new Date()});
  const input={employeeId:String(employeeId),periodStart:'2026-11-01',periodEnd:'2026-12-01',dueAt:'2026-12-05',unpaidMinutes:0,attendanceReference:'synthetic-timecard',attendanceConfirmed:true,
    statutoryReference:'synthetic-statutes',statutoryConfirmed:true,overtimeVnd:0,employeeInsuranceVnd:0,incomeTaxVnd:0,otherLawfulDeductionsVnd:0,deductionConsentReference:'synthetic-none'};
  const preview=await payroll.previewStatement(admin,input);
  expect(preview).toMatchObject({scheduleBasis:'MONTHLY_MINIMUM_COMMITMENT',minimumWeeklyMinutes:1200,calendar:[],breakdown:{baseVnd:3000000,allowanceVnd:100000,payableVnd:3100000}});
  expect((await payroll.payrollEmployees(admin)).items.find(row=>row.id===String(employeeId)).automaticReady).toBe(true);
  await connection.collection('employeeavailabilities').insertOne({_id:String(employeeId),workingWindows:[],version:0});
  expect((await payroll.previewStatement(admin,input)).sourceHash).toBe(preview.sourceHash);
  await expect(payroll.previewStatement(admin,{...input,unpaidMinutes:1})).rejects.toMatchObject({code:'PAYROLL_ATTENDANCE_REVIEW_REQUIRED'});
  await expect(payroll.previewStatement(admin,{...input,periodStart:'2026-11-02'})).rejects.toMatchObject({code:'PAYROLL_ATTENDANCE_REVIEW_REQUIRED'});
  expect((await payroll.prepareAutomaticStatement(admin,{input,sourceHash:preview.sourceHash},'synthetic-minimum-payroll')).status).toBe('PREPARED');
});

test('UC76 monthly draft blocks incomplete KPI/advance review and preserves allocations, owner view and filters', async()=>{
  let at=new Date('2026-11-10T03:00:00Z');
  const payroll=createPayrollService({connection,clock:()=>at,policy:employeePayrollPolicyResolver,cursorSecret:'synthetic-uc76-cursor-secret-32-characters'});
  const employeeId=oid(), employee={userId:String(employeeId),state:'ACTIVE',roles:['PET_SITTER']};
  await connection.collection('users').insertOne({_id:employeeId,roles:['PET_SITTER'],state:'ACTIVE',displayName:'Synthetic UC76'});
  await connection.collection('sitterstatuses').insertOne({_id:oid(),userId:employeeId,status:'ACTIVE',version:0,changedAt:at});
  await payroll.models.EmploymentContract.create({employeeId,version:1,employmentType:'FULL_TIME',salaryBasis:'GROSS',monthlyBaseVnd:10000000,monthlyAllowanceVnd:500000,payCycle:'MONTHLY',weeklyMinutes:2400,
    minimumWeeklyMinutes:2400,workScheduleMode:'SELF_REGISTERED',effectiveAt:new Date('2026-09-30T17:00:00Z'),signedAt:new Date('2026-09-30'),contractReference:'SYNTHETIC-UC76',workplaceRegion:1,workplaceReference:'Synthetic I',verifiedBy:admin.userId,recordedAt:at});
  const advance=await payroll.submitAdvance(employee,{amountVnd:1000000,reason:'Synthetic advance',settlementPeriod:'2026-11',consentAccepted:true},'uc76-advance');
  await payroll.decideAdvance(admin,advance.id,{action:'APPROVE',expectedVersion:0,reason:'Synthetic approval'},'uc76-advance-approve');
  await payroll.decideAdvance(admin,advance.id,{action:'RECORD_PAYMENT',expectedVersion:1,transferReference:'SYNTHETIC-UC76-ADVANCE'},'uc76-advance-pay');
  await payroll.models.PayrollServiceCredit.create({employeeId,visitId:oid(),bookingId:oid(),completedAt:new Date('2026-11-12'),serviceNetVnd:2000000,careMinutes:60,onTime:true,reportsComplete:true,sourceVersion:1,policyVersion:'synthetic'});
  at=new Date('2026-12-01T03:00:00Z');
  const input={employeeId:String(employeeId),periodStart:'2026-11-01',periodEnd:'2026-12-01',dueAt:'2026-12-05',unpaidMinutes:0,attendanceReference:'synthetic-timecard',attendanceConfirmed:true,
    statutoryReference:'synthetic-statutes',statutoryConfirmed:true,overtimeVnd:100000,employeeInsuranceVnd:1050000,incomeTaxVnd:0,otherLawfulDeductionsVnd:0,deductionConsentReference:'synthetic-none'};
  const incomplete=await payroll.previewStatement(admin,input);
  expect(incomplete).toMatchObject({reviewRequired:true,kpiReview:{required:true,completedMinutes:60},advanceReview:{required:true,items:[{id:advance.id,remainingVnd:1000000,allocatedVnd:0}]}});
  await expect(payroll.prepareAutomaticStatement(admin,{input,sourceHash:incomplete.sourceHash},'uc76-incomplete')).rejects.toMatchObject({code:'PAYROLL_RECONCILIATION_REQUIRED'});
  expect(await payroll.models.PayrollStatement.countDocuments({employeeId})).toBe(0);
  const reviewed={...input,kpiTargetMinutes:60,kpiReviewed:true,seriousViolationConfirmed:false,advancesReviewed:true};
  const draft=await payroll.previewStatement(admin,reviewed);
  expect(draft).toMatchObject({reviewRequired:false,breakdown:{baseVnd:10000000,allowanceVnd:500000,commissionVnd:100000,bonusVnd:1000000,paidAdvanceVnd:1000000,payableVnd:9650000}});
  const saved=await payroll.prepareAutomaticStatement(admin,{input:reviewed,sourceHash:draft.sourceHash},'uc76-prepare');
  expect(saved.breakdown).toMatchObject(draft.breakdown);
  expect((await payroll.advanceBalances(admin,{employeeId:String(employeeId),month:'2026-11'})).items[0]).toMatchObject({allocatedVnd:1000000,remainingVnd:0});
  await expect(payroll.advanceBalances(employee,{employeeId:String(employeeId),month:'2026-11'})).rejects.toMatchObject({code:'FORBIDDEN'});
  expect((await payroll.listStatements(admin,{employeeId:String(employeeId),month:'2026-11',status:'PREPARED'})).items.map(row=>row.id)).toEqual([saved.id]);
  expect((await payroll.listStatements(admin,{employeeId:String(employeeId),month:'2026-10'})).items).toEqual([]);
  await payroll.decideStatement(admin,saved.id,{action:'REJECT',expectedVersion:0,reason:'Synthetic review'},'uc76-void');
  expect((await payroll.advanceBalances(admin,{employeeId:String(employeeId),month:'2026-11'})).items[0]).toMatchObject({allocatedVnd:0,remainingVnd:1000000});
  const nextDraft=await payroll.previewStatement(admin,reviewed);
  const replacement=await payroll.prepareAutomaticStatement(admin,{input:reviewed,sourceHash:nextDraft.sourceHash},'uc76-prepare-again');
  await payroll.decideStatement(admin,replacement.id,{action:'APPROVE',expectedVersion:0},'uc76-approve');
  await payroll.decideStatement(admin,replacement.id,{action:'RECORD_PAYMENT',expectedVersion:1,transferReference:'SYNTHETIC-UC76-SALARY'},'uc76-pay');
  const own=await payroll.own(employee);
  expect(own.statements).toEqual(expect.arrayContaining([expect.objectContaining({id:replacement.id,status:'PAID',breakdown:expect.objectContaining({payableVnd:9650000})})]));
  const first=await payroll.listStatements(admin,{employeeId:String(employeeId),limit:1});
  expect(first.nextCursor).toEqual(expect.any(String));
  await expect(payroll.listStatements(admin,{employeeId:String(employeeId),limit:1,month:'2026-11',cursor:first.nextCursor})).rejects.toMatchObject({code:'VALIDATION_FAILED'});
  expect(await connection.collection('payments').countDocuments({employeeId})).toBe(0);
});

test.each([['FULL_TIME', 10_000_000, 2400], ['PART_TIME', 3_000_000, 1200]])(
  '%s legacy WEEKLY contract stays readable but cannot create an automatic statement', async (employmentType, monthlyBaseVnd, weeklyMinutes) => {
    const payroll = createPayrollService({ connection, clock: () => new Date('2026-12-01T03:00:00Z'), policy: employeePayrollPolicyResolver });
    const employeeId = oid();
    await connection.collection('users').insertOne({ _id: employeeId, roles: ['PET_SITTER'], state: 'ACTIVE', displayName: 'Synthetic legacy employee' });
    const record = await payroll.models.EmploymentContract.create({ employeeId, version: 1, employmentType, salaryBasis: 'GROSS',
      monthlyBaseVnd, payCycle: 'WEEKLY', weeklyMinutes, effectiveAt: new Date('2026-10-01'), signedAt: new Date('2026-09-30'),
      contractReference: 'SYNTHETIC-WEEKLY', workplaceRegion: 1, workplaceReference: 'Synthetic I', verifiedBy: admin.userId,
      recordedAt: new Date(), schedule: { weekdays: [1, 2, 3, 4, 5], dailyMinutes: weeklyMinutes / 5 } });
    const input = { employeeId: String(employeeId), periodStart: '2026-11-02', periodEnd: '2026-11-09', dueAt: '2026-11-10',
      unpaidMinutes: 0, attendanceReference: 'synthetic-timecard', attendanceConfirmed: true, statutoryReference: 'synthetic-statutes',
      statutoryConfirmed: true, overtimeVnd: 0, employeeInsuranceVnd: 0, incomeTaxVnd: 0, otherLawfulDeductionsVnd: 0,
      deductionConsentReference: 'synthetic-none' };
    const rejected = { code: 'PAYROLL_CONTRACT_CYCLE_REVIEW_REQUIRED', status: 409 };
    await expect(payroll.previewStatement(admin, input)).rejects.toMatchObject(rejected);
    await expect(payroll.prepareAutomaticStatement(admin, { input, sourceHash: 'synthetic-stale-preview' }, 'synthetic-legacy-payroll'))
      .rejects.toMatchObject(rejected);
    expect((await payroll.payrollEmployees(admin)).items.find(row => row.id === String(employeeId)))
      .toMatchObject({ payCycle: 'WEEKLY', automaticReady: false });
    expect(await payroll.models.EmploymentContract.findById(record._id).lean()).toMatchObject({ payCycle: 'WEEKLY', version: 1 });
    expect(await payroll.models.PayrollStatement.countDocuments({ employeeId })).toBe(0);
  }
);

test('contract prefill decrypts the applicant snapshot and only the current Admin and owned verified contacts',async()=>{
  const applicantId=oid(),owner=oid(),identity='123456789012';
  await connection.collection('users').updateOne({_id:new mongoose.Types.ObjectId(admin.userId)},{$set:{displayName:'Synthetic signing Admin'}});
  await connection.collection('sitterapplications').insertOne({_id:applicantId,submissionKeyDigest:'synthetic-prefill-'+String(applicantId),state:'INTERVIEW',version:2,displayName:'Synthetic applicant',ownerUserId:owner,
    contactChannel:'EMAIL',contactCiphertext:crypto.encrypt('application@example.test'),
    identityLookupKey:createHmac('sha256','synthetic-contract-lookup-secret-32-chars').update('applicant-identity\0'+identity).digest('hex'),
    applicantParticularsCiphertext:crypto.encrypt(JSON.stringify({dateOfBirth:'1994-03-02',gender:'Nữ',residence:'Cầu Giấy, Hà Nội',
      identityNumber:identity,identityIssuedOn:'2020-03-02',identityIssuedBy:'Cơ quan kiểm thử'}))});
  for(const [userId,channel,value] of [[admin.userId,'EMAIL','admin@example.test'],[admin.userId,'PHONE','0900000001'],[String(owner),'PHONE','0900000002'],[String(oid()),'PHONE','0900000099']])
    await connection.models.Contact.create({userId,channel,canonicalCiphertext:crypto.encrypt(value),lookupKey:'synthetic-'+String(oid()),state:'VERIFIED',verifiedAt:new Date(clock())});
  const result=await service.get(admin,String(applicantId));
  expect(result.prefill.terms).toEqual({employeeName:'Synthetic applicant',dateOfBirth:'1994-03-02',gender:'Nữ',residence:'Cầu Giấy, Hà Nội',
    identityNumber:identity,identityIssuedOn:'2020-03-02',identityIssuedBy:'Cơ quan kiểm thử',employeeEmail:'application@example.test',employeePhone:'0900000002',
    representativeName:'Synthetic signing Admin',employerEmail:'admin@example.test',employerPhone:'0900000001'});
  expect(result.prefill.terms.employerName).toBeUndefined();expect(result.prefill.terms.authorityBasis).toBeUndefined();
  expect(result.prefill.sources.identityNumber).toBe('APPLICATION_PRIVATE');expect(result.prefill.warnings).toEqual([]);
  await expect(service.get({...admin,roles:['STAFF']},String(applicantId))).rejects.toMatchObject({code:'FORBIDDEN'});
  await expect(service.get({...admin,userId:String(oid())},String(applicantId))).rejects.toMatchObject({code:'FORBIDDEN'});
  await connection.collection('sitterapplications').updateOne({_id:applicantId},{$set:{applicantParticularsCiphertext:crypto.encrypt(JSON.stringify({dateOfBirth:'1994-03-02',identityNumber:'999999999999'}))}});
  await expect(service.get(admin,String(applicantId))).rejects.toMatchObject({code:'CONTRACT_PREFILL_UNAVAILABLE'});
  await connection.collection('sitterapplications').updateOne({_id:applicantId},{$set:{applicantParticularsCiphertext:crypto.encrypt(JSON.stringify({dateOfBirth:'1994-03-02',identityNumber:identity}))}});
  const partial=await service.get(admin,String(applicantId));expect(partial.prefill.terms.gender).toBeUndefined();expect(partial.prefill.warnings).toHaveLength(1);
  await connection.collection('sitterapplications').updateOne({_id:applicantId},{$unset:{applicantParticularsCiphertext:''}});
  const legacy=await service.get(admin,String(applicantId));expect(legacy.prefill.terms.identityNumber).toBeUndefined();expect(legacy.prefill.terms.dateOfBirth).toBeUndefined();expect(legacy.prefill.warnings).toHaveLength(1);
});
