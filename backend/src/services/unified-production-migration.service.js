import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import mongoose, { Types } from 'mongoose';
import { isFixtureKey, isSimulatedReference } from './fixture-isolation.service.js';

const { EJSON } = mongoose.mongo.BSON;

export const UNIFIED_ALLOWED_BATCHES = Object.freeze([
  'batch-3', 'batch-4', 'batch-5', 'batch-6', 'batch-7', 'batch-8', 'batch-9'
]);

const ALLOWED_COLLECTIONS = new Set([
  'services',
  'serviceversions',
  'servicepriceversions',
  'reference_catalog',
  'serviceareas',
  'workflowtemplates',
  'customer_tier_policies',
  'users',
  'contacts',
  'customerprofiles',
  'customeraddresses',
  'pets',
  'sitterapplications',
  'sitterstatuses',
  'sitterpublicprofiles',
  'employmentcontracts',
  'employeeavailabilities',
  'employeeavailabilityrevisions',
  'sittermatchingprofiles',
  'aisitterprofiles',
  'employeecounters',
  'employmentdocumentcounters',
  'privateimages',
  'privateimagequotas',
  'caremediabindings',
  'profileavatars',
  'bookings',
  'visits',
  'groomingappointments',
  'employeevisitoffers',
  'bookingchangerequests',
  'paymentintents',
  'payments',
  'scheduleproposals',
  'dayoffrequests',
  'complaints',
  'incidents',
  'products',
  'suppliers',
  'goodsreceipts',
  'stockadjustments',
  'productcustomerrefusals',
  'stockcounters',
  'goodreceiptcounters',
  'productorders',
  'productordercounters',
  'productcounters',
  'groomingcounters',
  'reviews',
  'serviceevaluations',
  'productratings',
  'aivisitoutcomes',
  'aidecisions',
  'notifications',
  'payrollstatements',
  'payrollservicecredits',
  'payrollsourceclaims',
  'salaryadvances',
  'payrolladjustments',
  'salaryadjustments',
  'payrollmonthguards'
]);

const FORBIDDEN_COLLECTIONS = new Set([
  'authsessions',
  'otpchallenges',
  'contactdeliverylogs',
  'account_contact_audit_events',
  'refunds',
  'demopopulationruns'
]);

const MUTABLE_USER_NAME_FIELDS = new Set([
  'displayName',
  'familyAndMiddleName',
  'givenName',
  'version',
  'updatedAt',
  'schedulingGuardVersion',
  'reviewGuardVersion'
]);
const MUTABLE_GUARD_FIELDS = new Set(['bookingGuard', 'version', 'updatedAt']);
const MUTABLE_PRODUCT_FIELDS = new Set(['stockOnHand', 'quantityHeld', 'updatedAt', 'photos']);
const TECHNICAL_NAME_RE = /\(Demo\)|Demo\s*\d+|Test\s*User|COURSEWORK|FIXTURE_|MOCK_/iu;
const NATURAL_NAME_RE = /^[\p{L}0-9]+(?:[ .'-][\p{L}0-9]+)*$/u;
const VALID_ROLES = new Set(['CUSTOMER', 'PET_SITTER', 'STAFF', 'SALE_STAFF', 'ADMIN']);
const FIXTURE_STORAGE_REF_RE = /^fixture-private-images\/[a-f0-9]{64}$/;
const JOURNAL_CHUNK_LIMIT = 400;
const MAX_FUTURE_CLOCK_SKEW_MS = 5 * 60 * 1000;

const DOWNSTREAM_REFERENCE_CHECKS = Object.freeze({
  users: [
    ['bookings', ['customerId', 'sitterId']],
    ['visits', ['customerId', 'sitterId']],
    ['groomingappointments', ['customerId', 'pets.assignedSitterId']],
    ['productorders', ['customerId']],
    ['pets', ['ownerId']],
    ['customeraddresses', ['ownerId']],
    ['paymentintents', ['customerId']],
    ['privateimages', ['ownerId']],
    ['employmentcontracts', ['employeeId', 'sitterId']],
    ['employeeavailabilities', ['sitterId']],
    ['employeevisitoffers', ['sitterId']],
    ['payrollstatements', ['employeeId']],
    ['payrollservicecredits', ['employeeId']],
    ['payrollsourceclaims', ['employeeId']],
    ['salaryadvances', ['employeeId']],
    ['payrolladjustments', ['employeeId']],
    ['reviews', ['customerId', 'sitterId']],
    ['productratings', ['customerId']],
    ['authsessions', ['userId']],
    ['notifications', ['recipientId']],
    ['employeedayoffrequests', ['sitterId']]
  ],
  bookings: [
    ['visits', ['bookingId']],
    ['paymentintents', ['bookingId']],
    ['payments', ['bookingId']],
    ['refunds', ['bookingId']],
    ['bookingchangerequests', ['bookingId']],
    ['reviews', ['bookingId']],
    ['complaints', ['bookingId']]
  ],
  visits: [
    ['employeevisitoffers', ['visitId']],
    ['bookingchangerequests', ['visitId']],
    ['caremediabindings', ['visitId']],
    ['payrollservicecredits', ['visitId']],
    ['reviews', ['visitId']],
    ['aivisitoutcomes', ['visitId']],
    ['aidecisions', ['visitId']]
  ],
  groomingappointments: [
    ['paymentintents', ['groomingAppointmentId']],
    ['payments', ['groomingAppointmentId']],
    ['refunds', ['groomingAppointmentId']],
    ['payrollservicecredits', ['groomingAppointmentId']]
  ],
  productorders: [
    ['productratings', ['orderId']],
    ['faultyproductclaims', ['orderId']],
    ['complaints', ['orderId']]
  ],
  suppliers: [['goodsreceipts', ['supplierId']]],
  privateimages: [['caremediabindings', ['mediaId']]],
  employmentcontracts: [
    ['payrollstatements', ['contractId']],
    ['employmentdocuments', ['contractId']]
  ],
  payrollstatements: [
    ['payrollsourceclaims', ['statementId']],
    ['payrolladjustments', ['statementId']]
  ],
  payrollservicecredits: [['payrollsourceclaims', ['creditId']]],
  salaryadvances: [
    ['payrollmonthguards', ['approvedId']],
    ['payrollstatements', ['advanceIds']]
  ]
});

function requireCondition(condition, code) {
  if (!condition) throw new Error(code);
}

function unboxInt(value) {
  const raw = value && typeof value === 'object' && typeof value.valueOf === 'function' ? value.valueOf() : value;
  return typeof raw === 'number' && Number.isSafeInteger(raw) ? raw : null;
}

export function computeManifestDigest(manifest) {
  return createHash('sha256').update(JSON.stringify(manifest)).digest('hex');
}

function sha256Buffer(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

function normalizeBson(value) {
  return EJSON.deserialize(value, { relaxed: false });
}

function checkNoLocalFilePaths(value) {
  if (typeof value === 'string') {
    requireCondition(!/^(?:[A-Za-z]:\\|file:\/\/|\/(?:home|Users|opt|var|tmp|mnt|srv)\/)/i.test(value), 'LOCAL_FILE_PATH_FORBIDDEN');
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) checkNoLocalFilePaths(item);
    return;
  }
  if (
    value
    && typeof value === 'object'
    && !(value instanceof Date)
    && !(value instanceof Types.ObjectId)
    && !Buffer.isBuffer(value)
    && value._bsontype !== 'Binary'
    && !ArrayBuffer.isView(value)
  ) {
    for (const entry of Object.values(value)) checkNoLocalFilePaths(entry);
  }
}

function normalizeProtectedSets(protectedSnapshot = {}) {
  const toSet = (list) => new Set(Array.isArray(list) ? list.map(String) : []);
  const realUsers = toSet(protectedSnapshot.realUserIds);
  const publicDemoSitters = toSet(protectedSnapshot.publicDemoSitterIds);
  const historicalProtectedUsers = toSet(protectedSnapshot.historicalProtectedUserIds);
  const historicalRefunds = toSet(protectedSnapshot.historicalRefundIds);
  const missingIdentityPets = toSet(protectedSnapshot.missingIdentityPetIds);
  const missingIdentityBookings = toSet(protectedSnapshot.missingIdentityBookingIds);
  const fixtureUsers = toSet(protectedSnapshot.fixtureUserIds);
  const allProtectedIds = new Set([
    ...realUsers,
    ...publicDemoSitters,
    ...historicalProtectedUsers,
    ...historicalRefunds,
    ...missingIdentityPets,
    ...missingIdentityBookings
  ]);
  for (const id of fixtureUsers) {
    requireCondition(!allProtectedIds.has(id), 'PROTECTED_ENTITY_CONFLICT');
  }
  return {
    realUsers,
    publicDemoSitters,
    historicalProtectedUsers,
    historicalRefunds,
    missingIdentityPets,
    missingIdentityBookings,
    fixtureUsers,
    allProtectedIds
  };
}

function forbidProtectedRefs(refs, forbiddenSets, errorCode) {
  for (const ref of refs) {
    if (ref === undefined || ref === null) continue;
    const key = String(ref);
    if (forbiddenSets.some((set) => set.has(key))) {
      throw new Error(errorCode);
    }
  }
}

function validateNaturalVietnameseName(name) {
  requireCondition(
    typeof name === 'string' && name.trim().length >= 2 && name.trim().length <= 80
      && !TECHNICAL_NAME_RE.test(name) && NATURAL_NAME_RE.test(name.trim()),
    'FIXTURE_NAME_INVALID'
  );
}

function validateFixtureDocument(collection, doc, { referenceNow, sp0058Verified = false, protectedSets }) {
  requireCondition(doc && typeof doc === 'object' && !Array.isArray(doc), 'INVALID_OPERATION_DOCUMENT');
  requireCondition(doc._id !== undefined && doc._id !== null, 'MISSING_DOCUMENT_ID');
  requireCondition(!protectedSets.allProtectedIds.has(String(doc._id)), 'PROTECTED_ENTITY_CONFLICT');
  checkNoLocalFilePaths(doc);

  if (collection === 'users') {
    requireCondition(isFixtureKey(doc.fixtureKey) && doc.synthetic === false, 'USER_FIXTURE_KEY_REQUIRED');
    requireCondition(Array.isArray(doc.roles) && doc.roles.length === 1 && VALID_ROLES.has(doc.roles[0]), 'USER_ROLE_INVALID');
    validateNaturalVietnameseName(doc.displayName);
  }
  if (collection === 'contacts') {
    forbidProtectedRefs([doc.userId], [protectedSets.realUsers, protectedSets.publicDemoSitters], 'PROTECTED_CONTACT_CONFLICT');
  }
  if (
    [
      'groomingappointments',
      'productorders',
      'serviceevaluations',
      'productratings',
      'pets',
      'customeraddresses',
      'customerprofiles',
      'bookingchangerequests',
      'aidecisions',
      'productcustomerrefusals'
    ].includes(collection)
  ) {
    forbidProtectedRefs(
      [doc.customerId, doc.ownerId, doc.userId],
      [protectedSets.realUsers, protectedSets.publicDemoSitters],
      'PROTECTED_CUSTOMER_CONFLICT'
    );
  }
  if (collection === 'reviews') {
    forbidProtectedRefs(
      [doc.customerId, doc.sitterId],
      [protectedSets.realUsers, protectedSets.publicDemoSitters],
      'PROTECTED_CUSTOMER_CONFLICT'
    );
    if (doc.verifiedSource !== undefined) {
      requireCondition(doc.verifiedSource?.trainingEligible === false, 'AI_TRAINING_ISOLATION_REQUIRED');
    }
  }
  if (
    [
      'employmentcontracts',
      'employeeavailabilities',
      'employeeavailabilityrevisions',
      'employeevisitoffers',
      'sittermatchingprofiles',
      'aisitterprofiles',
      'sitterstatuses',
      'sitterpublicprofiles',
      'sitterapplications',
      'payrollservicecredits',
      'payrollsourceclaims',
      'salaryadvances',
      'payrolladjustments',
      'salaryadjustments'
    ].includes(collection)
  ) {
    forbidProtectedRefs(
      [doc.employeeId, doc.sitterId, doc.userId, doc.ownerUserId, doc.provisionedUserId],
      [protectedSets.realUsers, protectedSets.publicDemoSitters],
      'PROTECTED_EMPLOYEE_CONFLICT'
    );
  }
  if (collection === 'privateimages') {
    requireCondition(FIXTURE_STORAGE_REF_RE.test(doc.storageRef ?? ''), 'INVALID_FIXTURE_STORAGE_REF');
    forbidProtectedRefs([doc.ownerId], [protectedSets.realUsers], 'PROTECTED_OWNER_CONFLICT');
  }
  if (collection === 'caremediabindings') {
    forbidProtectedRefs([doc.ownerId], [protectedSets.realUsers], 'PROTECTED_OWNER_CONFLICT');
    forbidProtectedRefs([doc.visitId], [protectedSets.missingIdentityBookings], 'PROTECTED_ENTITY_CONFLICT');
  }
  if (collection === 'profileavatars') {
    const rawAvatarTargetId = String(doc._id).replace(/^(?:user|pet):/, '');
    forbidProtectedRefs(
      [rawAvatarTargetId],
      [protectedSets.realUsers, protectedSets.publicDemoSitters, protectedSets.missingIdentityPets],
      'PROTECTED_OWNER_CONFLICT'
    );
  }
  if (collection === 'notifications') {
    forbidProtectedRefs(
      [doc.recipientId],
      [protectedSets.realUsers, protectedSets.publicDemoSitters],
      'PROTECTED_OWNER_CONFLICT'
    );
    requireCondition(doc.emailDelivery?.state !== 'PENDING', 'PENDING_EMAIL_NOTIFICATION_FORBIDDEN');
  }
  if (collection === 'visits') {
    forbidProtectedRefs([doc.customerId], [protectedSets.realUsers], 'PROTECTED_CUSTOMER_CONFLICT');
    if (doc.state === 'IN_PROGRESS') {
      requireCondition(doc.startAt instanceof Date && doc.startAt.getTime() <= referenceNow.getTime(), 'FUTURE_IN_PROGRESS_FORBIDDEN');
      if (doc.checkInAt instanceof Date) {
        requireCondition(doc.checkInAt.getTime() <= referenceNow.getTime(), 'FUTURE_IN_PROGRESS_FORBIDDEN');
      }
    }
    if (doc.state === 'COMPLETED') {
      if (doc.endAt instanceof Date) {
        requireCondition(doc.endAt.getTime() <= referenceNow.getTime(), 'FUTURE_RECORD_TIMESTAMP_FORBIDDEN');
      }
      if (doc.checkOutAt instanceof Date) {
        requireCondition(doc.checkOutAt.getTime() <= referenceNow.getTime(), 'FUTURE_RECORD_TIMESTAMP_FORBIDDEN');
      }
    }
  }
  if (collection === 'bookings') {
    forbidProtectedRefs([doc.customerId], [protectedSets.realUsers], 'PROTECTED_CUSTOMER_CONFLICT');
    if (doc.state === 'IN_PROGRESS') {
      requireCondition(doc.createdAt instanceof Date && doc.createdAt.getTime() <= referenceNow.getTime(), 'FUTURE_IN_PROGRESS_FORBIDDEN');
      if (doc.startAt instanceof Date) {
        requireCondition(doc.startAt.getTime() <= referenceNow.getTime(), 'FUTURE_IN_PROGRESS_FORBIDDEN');
      }
      if (doc.checkInAt instanceof Date) {
        requireCondition(doc.checkInAt.getTime() <= referenceNow.getTime(), 'FUTURE_IN_PROGRESS_FORBIDDEN');
      }
    }
    if (doc.state === 'COMPLETED' && doc.completedAt instanceof Date) {
      requireCondition(doc.completedAt.getTime() <= referenceNow.getTime(), 'FUTURE_RECORD_TIMESTAMP_FORBIDDEN');
    }
  }
  if (collection === 'groomingappointments') {
    if (doc.status === 'CHECKED_IN') {
      requireCondition(
        doc.slot?.startAt instanceof Date && doc.slot.startAt.getTime() <= referenceNow.getTime(),
        'FUTURE_IN_PROGRESS_FORBIDDEN'
      );
    }
    if (['HANDED_BACK_PAID', 'NOT_PAID'].includes(doc.status) && doc.handedBackAt instanceof Date) {
      requireCondition(doc.handedBackAt.getTime() <= referenceNow.getTime(), 'FUTURE_RECORD_TIMESTAMP_FORBIDDEN');
    }
  }
  if (collection === 'productorders' && doc.status === 'DELIVERED' && doc.deliveredAt instanceof Date) {
    requireCondition(doc.deliveredAt.getTime() <= referenceNow.getTime(), 'FUTURE_RECORD_TIMESTAMP_FORBIDDEN');
  }
  if (collection === 'reviews' && doc.createdAt instanceof Date) {
    requireCondition(doc.createdAt.getTime() <= referenceNow.getTime(), 'FUTURE_RECORD_TIMESTAMP_FORBIDDEN');
  }
  if (collection === 'productratings' && doc.submittedAt instanceof Date) {
    requireCondition(doc.submittedAt.getTime() <= referenceNow.getTime(), 'FUTURE_RECORD_TIMESTAMP_FORBIDDEN');
  }
  if (collection === 'products' && String(doc.code ?? '').toUpperCase() === 'SP-0058') {
    if (Array.isArray(doc.photos) && doc.photos.length > 0) {
      requireCondition(sp0058Verified === true, 'SP0058_UNVERIFIED_IMAGE');
    }
  }
  if (collection === 'aivisitoutcomes') {
    requireCondition(
      doc.trainingEligible === false || doc.provenance?.trainingEligible === false,
      'AI_TRAINING_ISOLATION_REQUIRED'
    );
  }
  if (collection === 'payments') {
    if (doc.paidAt instanceof Date) {
      requireCondition(doc.paidAt.getTime() <= referenceNow.getTime(), 'FUTURE_RECORD_TIMESTAMP_FORBIDDEN');
    }
    if (doc.provider === 'PAYOS') {
      requireCondition(
        isSimulatedReference(doc.providerTransactionReference)
          || isSimulatedReference(doc.providerEventId)
          || isFixtureKey(doc.fixtureKey),
        'SIMULATED_PAYMENT_MARKER_REQUIRED'
      );
    }
  }
  if (collection === 'paymentintents') {
    forbidProtectedRefs(
      [doc.customerId],
      [protectedSets.realUsers, protectedSets.publicDemoSitters],
      'PROTECTED_CUSTOMER_CONFLICT'
    );
    requireCondition(
      isFixtureKey(doc.fixtureKey)
        || isSimulatedReference(doc.providerReference)
        || isSimulatedReference(doc.providerTransactionReference)
        || protectedSets.fixtureUsers.has(String(doc.customerId ?? '')),
      'SIMULATED_INTENT_MARKER_REQUIRED'
    );
  }
  if (collection === 'payrollstatements') {
    requireCondition(!protectedSets.realUsers.has(String(doc.employeeId ?? '')), 'PROTECTED_EMPLOYEE_CONFLICT');
    requireCondition(!protectedSets.publicDemoSitters.has(String(doc.employeeId ?? '')), 'PROTECTED_DEMO_SITTER_CONFLICT');
    if (doc.transferReference) {
      requireCondition(isSimulatedReference(doc.transferReference), 'SIMULATED_PAYROLL_TRANSFER_REQUIRED');
    }
  }
}

export function verifyUnifiedManifest(manifest, expectedDigest = null) {
  requireCondition(
    manifest && typeof manifest === 'object' && manifest.schemaVersion === 1
      && typeof manifest.runId === 'string' && /^unified-prod-[a-z0-9-]{3,64}$/.test(manifest.runId)
      && UNIFIED_ALLOWED_BATCHES.includes(manifest.batchId)
      && manifest.targetDatabase === 'paw_world_care'
      && /^PWC-UNIFIED-BATCH-[3-9]$/.test(manifest.operationId ?? '')
      && typeof manifest.referenceTimeIso === 'string'
      && !Number.isNaN(Date.parse(manifest.referenceTimeIso))
      && Array.isArray(manifest.operations)
      && manifest.operations.length > 0 && manifest.operations.length <= 20000,
    'INVALID_MANIFEST'
  );
  const actualDigest = computeManifestDigest(manifest);
  if (expectedDigest !== null) {
    requireCondition(actualDigest === expectedDigest, 'MANIFEST_DIGEST_MISMATCH');
  }
  return actualDigest;
}

export function createUnifiedProductionMigration({ connection, clock = Date.now }) {
  const runs = connection.db.collection('demopopulationruns');

  async function verifyRuntimeProtectedRows(protectedSets, session) {
    const requiredUsers = new Set([
      ...protectedSets.realUsers,
      ...protectedSets.publicDemoSitters,
      ...protectedSets.historicalProtectedUsers
    ]);
    for (const idHex of requiredUsers) {
      if (!Types.ObjectId.isValid(idHex)) continue;
      const oid = new Types.ObjectId(idHex);
      const user = await connection.db.collection('users').findOne({ _id: oid }, { session, projection: { _id: 1 } });
      requireCondition(Boolean(user), 'PROTECTED_USER_MISSING');
    }
    for (const idHex of protectedSets.historicalRefunds) {
      const _id = Types.ObjectId.isValid(idHex) ? new Types.ObjectId(idHex) : idHex;
      const refund = await connection.db.collection('refunds').findOne({ _id }, { session, projection: { _id: 1 } });
      requireCondition(Boolean(refund), 'HISTORICAL_REFUND_MISSING');
    }
  }

  async function writeJournalChunks(runId, entries, session) {
    const chunkIds = [];
    for (let i = 0; i < entries.length; i += JOURNAL_CHUNK_LIMIT) {
      const chunkId = `${runId}:chunk:${Math.floor(i / JOURNAL_CHUNK_LIMIT)}`;
      await runs.insertOne(
        {
          _id: chunkId,
          operation: 'UNIFIED_PRODUCTION_MIGRATION_CHUNK',
          parentRunId: runId,
          chunkIndex: Math.floor(i / JOURNAL_CHUNK_LIMIT),
          entries: entries.slice(i, i + JOURNAL_CHUNK_LIMIT)
        },
        { session }
      );
      chunkIds.push(chunkId);
    }
    return chunkIds;
  }

  async function readJournalEntries(saved, session) {
    if (Array.isArray(saved.journalEntries)) return saved.journalEntries;
    const chunks = [];
    for (const chunkId of saved.chunkIds ?? []) {
      const chunk = await runs.findOne({ _id: chunkId, operation: 'UNIFIED_PRODUCTION_MIGRATION_CHUNK' }, { session });
      requireCondition(Array.isArray(chunk?.entries), 'JOURNAL_CHUNK_MISSING');
      chunks.push(...chunk.entries);
    }
    return chunks;
  }

  async function assertNoActiveDownstreamReferences(entry, session, lowerAppliedInsertedByCol = new Map()) {
    if (entry.collection === 'payrollservicecredits') {
      const claimRef = await connection.db.collection('payrollsourceclaims').findOne(
        { _id: `credit:${String(entry._id)}` },
        { session, projection: { _id: 1 } }
      );
      requireCondition(!claimRef, 'ROLLBACK_REFERENCE_CONFLICT');
    }
    const checks = DOWNSTREAM_REFERENCE_CHECKS[entry.collection] ?? [];
    if (!checks.length) return;
    const refValues = String(entry._id) === entry._id ? [entry._id] : [entry._id, String(entry._id)];
    for (const [targetCollection, fields] of checks) {
      const clauses = [];
      for (const field of fields) {
        for (const value of refValues) clauses.push({ [field]: value });
      }
      const lowerMap = lowerAppliedInsertedByCol.get(targetCollection);
      if (lowerMap && lowerMap.size > 0) {
        const existingRefs = await connection.db.collection(targetCollection).find(
          { $or: clauses },
          { session, projection: { _id: 1 } }
        ).toArray();
        for (const refDoc of existingRefs) {
          const expectedSha = lowerMap.get(String(refDoc._id));
          requireCondition(Boolean(expectedSha), 'ROLLBACK_REFERENCE_CONFLICT');
          const rawRefDoc = await connection.db.collection(targetCollection).findOne({ _id: refDoc._id }, { session, raw: true });
          requireCondition(Boolean(rawRefDoc) && sha256Buffer(rawRefDoc) === expectedSha, 'ROLLBACK_REFERENCE_CONFLICT');
        }
      } else {
        const existingRef = await connection.db.collection(targetCollection).findOne(
          { $or: clauses },
          { session, projection: { _id: 1 } }
        );
        requireCondition(!existingRef, 'ROLLBACK_REFERENCE_CONFLICT');
      }
    }
  }

  async function transact(mode, { manifest, expectedDigest = null, authorize }) {
    const manifestDigest = verifyUnifiedManifest(manifest, expectedDigest);
    const protectedSets = normalizeProtectedSets(manifest.protectedSnapshot);
    const realNowMs = clock();
    requireCondition(Number.isFinite(realNowMs), 'INVALID_SYSTEM_CLOCK');
    const manifestRefNow = new Date(manifest.referenceTimeIso);
    requireCondition(
      manifestRefNow.getTime() <= realNowMs + MAX_FUTURE_CLOCK_SKEW_MS,
      'FUTURE_REFERENCE_TIME_FORBIDDEN'
    );
    const referenceNow = new Date(Math.min(manifestRefNow.getTime(), realNowMs));
    const sp0058Verified = manifest.sp0058Verified === true;

    return connection.transaction(async session => {
      const { operatorRef, approvalDigest, approvalId } = await authorize(session);
      const saved = await runs.findOne({ _id: manifest.runId }, { session });
      if (saved) {
        requireCondition(
          saved.digest === manifestDigest && saved.operation === 'UNIFIED_PRODUCTION_MIGRATION' && saved.batchId === manifest.batchId,
          'MANIFEST_KEY_REUSED'
        );
      }

      if (mode === 'rollback') {
        requireCondition(saved, 'BATCH_NOT_APPLIED');
        if (saved.state === 'ROLLED_BACK') {
          requireCondition(saved.rollbackApprovalDigest === approvalDigest, 'APPROVAL_ALREADY_USED');
          return { state: saved.state, batchId: manifest.batchId, changed: 0, replayed: true, manifestDigest };
        }
        requireCondition(saved.state === 'APPLIED', 'BATCH_STATE_INVALID');
        requireCondition(saved.applyApprovalId !== approvalId, 'APPROVAL_ALREADY_USED');

        const batchIndex = UNIFIED_ALLOWED_BATCHES.indexOf(manifest.batchId);
        const higherBatches = batchIndex >= 0 ? UNIFIED_ALLOWED_BATCHES.slice(batchIndex + 1) : [];
        if (higherBatches.length > 0) {
          const activeDependent = await runs.findOne(
            { operation: 'UNIFIED_PRODUCTION_MIGRATION', state: 'APPLIED', batchId: { $in: higherBatches } },
            { session, projection: { _id: 1, batchId: 1 } }
          );
          requireCondition(!activeDependent, 'ROLLBACK_DEPENDENCY_ACTIVE');
        }

        const lowerBatches = batchIndex > 0 ? UNIFIED_ALLOWED_BATCHES.slice(0, batchIndex) : [];
        const lowerAppliedInsertedByCol = new Map();
        if (lowerBatches.length > 0) {
          const lowerRuns = await runs.find(
            { operation: 'UNIFIED_PRODUCTION_MIGRATION', state: 'APPLIED', batchId: { $in: lowerBatches } },
            { session }
          ).toArray();
          for (const lowerRun of lowerRuns) {
            const lowerEntries = await readJournalEntries(lowerRun, session);
            for (const lowerEntry of lowerEntries) {
              if (lowerEntry.op !== 'INSERT_IF_ABSENT' || !lowerEntry.postApplySha256) continue;
              let colMap = lowerAppliedInsertedByCol.get(lowerEntry.collection);
              if (!colMap) {
                colMap = new Map();
                lowerAppliedInsertedByCol.set(lowerEntry.collection, colMap);
              }
              colMap.set(String(lowerEntry._id), lowerEntry.postApplySha256);
            }
          }
        }

        const entries = await readJournalEntries(saved, session);
        let reverted = 0;
        for (const entry of [...entries].reverse()) {
          const col = connection.db.collection(entry.collection);
          if (entry.op === 'INSERT_IF_ABSENT') {
            const rawCurrent = await col.findOne({ _id: entry._id }, { session, raw: true });
            requireCondition(
              Boolean(rawCurrent) && Boolean(entry.postApplySha256) && sha256Buffer(rawCurrent) === entry.postApplySha256,
              'ROLLBACK_CONFLICT'
            );
            await assertNoActiveDownstreamReferences(entry, session, lowerAppliedInsertedByCol);
            const deleted = await col.deleteOne({ _id: entry._id }, { session });
            requireCondition(deleted.deletedCount === 1, 'ROLLBACK_CONFLICT');
            reverted += 1;
          } else if (entry.op === 'UPDATE_FIXTURE') {
            const rawCurrent = await col.findOne({ _id: entry._id }, { session, raw: true });
            requireCondition(
              Boolean(rawCurrent) && Boolean(entry.postApplySha256) && sha256Buffer(rawCurrent) === entry.postApplySha256,
              'ROLLBACK_CONFLICT'
            );
            const beforeDecoded = entry.collection === 'users'
              ? await col.findOne({ _id: entry._id }, { session, promoteValues: false })
              : null;
            const filter = { _id: entry._id, ...(entry.expectedPostVersion !== undefined ? { version: entry.expectedPostVersion } : {}) };
            const unsetFields = Object.fromEntries((entry.unsetOnRollback ?? []).map((key) => [key, 1]));
            const setFields = entry.beforeSet ?? {};
            const updated = await col.updateOne(
              filter,
              {
                ...(Object.keys(setFields).length ? { $set: setFields } : {}),
                ...(Object.keys(unsetFields).length ? { $unset: unsetFields } : {}),
                ...(entry.versionIncremented ? { $inc: { version: -1 } } : {})
              },
              { session }
            );
            requireCondition(updated.matchedCount === 1, 'ROLLBACK_CONFLICT');
            if (beforeDecoded) {
              const afterRollback = await col.findOne({ _id: entry._id }, { session, promoteValues: false });
              const stripMutable = (row) => Object.fromEntries(Object.entries(row).filter(([k]) => !MUTABLE_USER_NAME_FIELDS.has(k)));
              requireCondition(isDeepStrictEqual(stripMutable(afterRollback), stripMutable(beforeDecoded)), 'PROTECTED_FIELDS_CHANGED');
            }
            reverted += 1;
          } else if (entry.op === 'UPSERT_COUNTER_FLOOR') {
            const rawCurrent = await col.findOne({ _id: entry._id }, { session, raw: true });
            requireCondition(
              Boolean(rawCurrent) && Boolean(entry.postApplySha256) && sha256Buffer(rawCurrent) === entry.postApplySha256,
              'ROLLBACK_CONFLICT'
            );
            if (entry.inserted) {
              const deleted = await col.deleteOne({ _id: entry._id, [entry.field]: entry.appliedValue }, { session });
              requireCondition(deleted.deletedCount === 1, 'ROLLBACK_CONFLICT');
            } else {
              const updated = await col.updateOne(
                { _id: entry._id, [entry.field]: entry.appliedValue },
                { $set: { [entry.field]: entry.previousValue } },
                { session }
              );
              requireCondition(updated.matchedCount === 1, 'ROLLBACK_CONFLICT');
            }
            reverted += 1;
          }
        }

        const marked = await runs.updateOne(
          { _id: manifest.runId, state: 'APPLIED', digest: manifestDigest },
          {
            $set: {
              state: 'ROLLED_BACK',
              rolledBackAt: new Date(clock()),
              rolledBackBy: operatorRef,
              rollbackApprovalDigest: approvalDigest,
              rollbackApprovalId: approvalId
            }
          },
          { session }
        );
        requireCondition(marked.modifiedCount === 1, 'ROLLBACK_CONFLICT');
        return { state: 'ROLLED_BACK', batchId: manifest.batchId, changed: reverted, manifestDigest };
      }

      if (saved) {
        if (mode === 'apply') {
          requireCondition(saved.applyApprovalDigest === approvalDigest, 'APPROVAL_ALREADY_USED');
        }
        return {
          state: saved.state,
          batchId: manifest.batchId,
          changed: 0,
          replayed: true,
          manifestDigest
        };
      }

      await verifyRuntimeProtectedRows(protectedSets, session);

      let insertCount = 0;
      let updateCount = 0;
      let counterCount = 0;
      let skippedCount = 0;
      const journalEntries = [];

      for (const rawOp of manifest.operations) {
        const opType = rawOp?.op;
        const collectionName = rawOp?.collection;
        requireCondition(
          typeof collectionName === 'string' && ALLOWED_COLLECTIONS.has(collectionName) && !FORBIDDEN_COLLECTIONS.has(collectionName),
          'FORBIDDEN_COLLECTION'
        );
        const col = connection.db.collection(collectionName);

        if (opType === 'INSERT_IF_ABSENT') {
          const doc = normalizeBson(rawOp.document);
          validateFixtureDocument(collectionName, doc, { referenceNow, sp0058Verified, protectedSets });
          const existing = await col.findOne({ _id: doc._id }, { session });
          if (existing) {
            requireCondition(!protectedSets.allProtectedIds.has(String(doc._id)), 'PROTECTED_ENTITY_CONFLICT');
            const allowSkipExisting = rawOp.onExisting === 'SKIP_IF_FIXTURE'
              && (isFixtureKey(existing.fixtureKey) || collectionName === 'services' || collectionName === 'serviceversions'
                || collectionName === 'servicepriceversions' || collectionName === 'products' || collectionName === 'suppliers'
                || collectionName === 'serviceareas' || collectionName === 'workflowtemplates' || collectionName === 'reference_catalog'
                || collectionName === 'customer_tier_policies');
            requireCondition(allowSkipExisting, 'EXISTING_CONFLICT');
            skippedCount += 1;
            continue;
          }
          if (mode === 'apply') {
            await col.insertOne(doc, { session });
            const rawAfter = await col.findOne({ _id: doc._id }, { session, raw: true });
            requireCondition(Boolean(rawAfter), 'APPLY_VERIFICATION_FAILED');
            journalEntries.push({
              op: 'INSERT_IF_ABSENT',
              collection: collectionName,
              _id: doc._id,
              postApplySha256: sha256Buffer(rawAfter)
            });
          }
          insertCount += 1;
        } else if (opType === 'UPDATE_FIXTURE') {
          const targetId = normalizeBson(rawOp.id);
          requireCondition(!protectedSets.allProtectedIds.has(String(targetId)), 'PROTECTED_ENTITY_CONFLICT');
          requireCondition(
            Boolean(rawOp.expectedBeforeSha256) || rawOp.expectedVersion !== undefined,
            'CAS_GUARD_REQUIRED'
          );
          const rawExisting = await col.findOne({ _id: targetId }, { session, raw: true });
          requireCondition(Boolean(rawExisting), 'UPDATE_TARGET_MISSING');
          if (rawOp.expectedBeforeSha256) {
            requireCondition(sha256Buffer(rawExisting) === rawOp.expectedBeforeSha256, 'PRECONDITION_CHANGED');
          }
          const decoded = await col.findOne({ _id: targetId }, { session, promoteValues: false });
          if (collectionName === 'users') {
            requireCondition(isFixtureKey(decoded.fixtureKey) && decoded.synthetic === false, 'ACCOUNT_INELIGIBLE');
          }
          const setFields = normalizeBson(rawOp.set ?? {});
          checkNoLocalFilePaths(setFields);
          if (collectionName === 'users') {
            requireCondition(Object.keys(setFields).every((key) => MUTABLE_USER_NAME_FIELDS.has(key)), 'FORBIDDEN_USER_FIELD_UPDATE');
            if (setFields.displayName !== undefined) validateNaturalVietnameseName(setFields.displayName);
            for (const guardField of ['schedulingGuardVersion', 'reviewGuardVersion']) {
              if (setFields[guardField] !== undefined) {
                const unboxed = unboxInt(setFields[guardField]);
                requireCondition(unboxed !== null && unboxed >= 0, 'FORBIDDEN_USER_FIELD_UPDATE');
              }
            }
          }
          if (collectionName === 'customeraddresses' || collectionName === 'pets') {
            forbidProtectedRefs(
              [decoded.ownerId, decoded.customerId],
              [protectedSets.realUsers, protectedSets.publicDemoSitters],
              'PROTECTED_CUSTOMER_CONFLICT'
            );
            requireCondition(Object.keys(setFields).every((key) => MUTABLE_GUARD_FIELDS.has(key)), 'FORBIDDEN_GUARD_FIELD_UPDATE');
            for (const guardKey of ['bookingGuard', 'version']) {
              if (setFields[guardKey] !== undefined) {
                const unboxed = unboxInt(setFields[guardKey]);
                requireCondition(unboxed !== null && unboxed >= 0, 'FORBIDDEN_GUARD_FIELD_UPDATE');
              }
            }
          }
          if (collectionName === 'products') {
            if (String(decoded.code ?? '').toUpperCase() === 'SP-0058') {
              requireCondition(sp0058Verified === true, 'SP0058_UNVERIFIED_IMAGE');
            }
            requireCondition(Object.keys(setFields).every((key) => MUTABLE_PRODUCT_FIELDS.has(key)), 'FORBIDDEN_PRODUCT_FIELD_UPDATE');
            if (setFields.stockOnHand !== undefined || setFields.quantityHeld !== undefined) {
              const nextOnHand = unboxInt(setFields.stockOnHand !== undefined ? setFields.stockOnHand : decoded.stockOnHand);
              const nextHeld = unboxInt(setFields.quantityHeld !== undefined ? setFields.quantityHeld : decoded.quantityHeld);
              requireCondition(
                nextOnHand !== null && nextOnHand >= 0
                  && nextHeld !== null && nextHeld >= 0
                  && nextHeld <= nextOnHand,
                'INVALID_STOCK_BALANCE'
              );
            }
          }
          const casFilter = {
            _id: targetId,
            ...(rawOp.expectedVersion !== undefined ? { version: rawOp.expectedVersion } : {})
          };
          const bumpVersion = rawOp.bumpVersion !== false
            && !Object.hasOwn(setFields, 'version')
            && unboxInt(decoded.version) !== null;
          if (mode === 'apply') {
            const beforeDecoded = await col.findOne({ _id: targetId }, { session, promoteValues: false });
            const beforeSet = {};
            const unsetOnRollback = [];
            for (const key of Object.keys(setFields)) {
              if (Object.hasOwn(beforeDecoded, key)) beforeSet[key] = beforeDecoded[key];
              else unsetOnRollback.push(key);
            }
            const updateDoc = {
              $set: setFields,
              ...(bumpVersion ? { $inc: { version: 1 } } : {})
            };
            const updated = await col.updateOne(casFilter, updateDoc, { session });
            requireCondition(updated.matchedCount === 1, 'UPDATE_CONFLICT');
            const afterDecoded = await col.findOne({ _id: targetId }, { session, promoteValues: false });
            if (collectionName === 'users') {
              const stripMutable = (row) => Object.fromEntries(Object.entries(row).filter(([k]) => !MUTABLE_USER_NAME_FIELDS.has(k)));
              requireCondition(isDeepStrictEqual(stripMutable(afterDecoded), stripMutable(decoded)), 'PROTECTED_FIELDS_CHANGED');
            }
            const rawAfter = await col.findOne({ _id: targetId }, { session, raw: true });
            requireCondition(Boolean(rawAfter), 'APPLY_VERIFICATION_FAILED');
            journalEntries.push({
              op: 'UPDATE_FIXTURE',
              collection: collectionName,
              _id: targetId,
              beforeSet,
              unsetOnRollback,
              versionIncremented: bumpVersion,
              postApplySha256: sha256Buffer(rawAfter),
              ...(bumpVersion
                ? { expectedPostVersion: (unboxInt(rawOp.expectedVersion) ?? unboxInt(beforeDecoded.version) ?? 0) + 1 }
                : {})
            });
          }
          updateCount += 1;
        } else if (opType === 'UPSERT_COUNTER_FLOOR') {
          const counterId = normalizeBson(rawOp.id);
          const field = rawOp.field;
          const minValue = Number(rawOp.minValue);
          requireCondition(
            typeof field === 'string' && /^[a-zA-Z][a-zA-Z0-9]{0,30}$/.test(field) && Number.isSafeInteger(minValue) && minValue >= 0,
            'INVALID_COUNTER_OPERATION'
          );
          const existing = await col.findOne({ _id: counterId }, { session });
          const currentVal = Number(existing?.[field] ?? 0);
          if (!existing || currentVal < minValue) {
            if (mode === 'apply') {
              const baseDoc = rawOp.insertDefaults ? normalizeBson(rawOp.insertDefaults) : {};
              if (!existing) {
                await col.insertOne({ ...baseDoc, _id: counterId, [field]: minValue }, { session });
                const rawAfter = await col.findOne({ _id: counterId }, { session, raw: true });
                requireCondition(Boolean(rawAfter), 'APPLY_VERIFICATION_FAILED');
                journalEntries.push({
                  op: 'UPSERT_COUNTER_FLOOR',
                  collection: collectionName,
                  _id: counterId,
                  field,
                  inserted: true,
                  appliedValue: minValue,
                  postApplySha256: sha256Buffer(rawAfter)
                });
              } else {
                const updated = await col.updateOne({ _id: counterId, [field]: existing[field] }, { $set: { [field]: minValue } }, { session });
                requireCondition(updated.matchedCount === 1, 'UPDATE_CONFLICT');
                const rawAfter = await col.findOne({ _id: counterId }, { session, raw: true });
                requireCondition(Boolean(rawAfter), 'APPLY_VERIFICATION_FAILED');
                journalEntries.push({
                  op: 'UPSERT_COUNTER_FLOOR',
                  collection: collectionName,
                  _id: counterId,
                  field,
                  inserted: false,
                  previousValue: existing[field],
                  appliedValue: minValue,
                  postApplySha256: sha256Buffer(rawAfter)
                });
              }
            }
            counterCount += 1;
          } else {
            skippedCount += 1;
          }
        } else {
          throw new Error('UNSUPPORTED_MIGRATION_OP');
        }
      }

      if (mode === 'plan') {
        return {
          state: 'PLANNED',
          batchId: manifest.batchId,
          operationId: manifest.operationId,
          changed: 0,
          insertCount,
          updateCount,
          counterCount,
          skippedCount,
          manifestDigest
        };
      }

      const chunkIds = await writeJournalChunks(manifest.runId, journalEntries, session);
      await runs.insertOne(
        {
          _id: manifest.runId,
          operation: 'UNIFIED_PRODUCTION_MIGRATION',
          operationId: manifest.operationId,
          batchId: manifest.batchId,
          digest: manifestDigest,
          state: 'APPLIED',
          operatorRef,
          appliedAt: new Date(clock()),
          applyApprovalDigest: approvalDigest,
          applyApprovalId: approvalId,
          counts: { insertCount, updateCount, counterCount, skippedCount },
          chunkIds
        },
        { session }
      );

      return {
        state: 'APPLIED',
        batchId: manifest.batchId,
        operationId: manifest.operationId,
        changed: insertCount + updateCount + counterCount,
        insertCount,
        updateCount,
        counterCount,
        skippedCount,
        manifestDigest
      };
    }, { timeoutMS: 60000, readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } });
  }

  return Object.freeze({
    plan: (input) => transact('plan', input),
    apply: (input) => transact('apply', input),
    rollback: (input) => transact('rollback', input)
  });
}
