import { createReferenceCatalogFacade } from './reference-catalog.service.js';
import { contractDisplayEndDate, readNextContractStarts } from './payroll/contract-display.service.js';
import { lateCheckInExemptExpression } from './care/visit-handover-policy.service.js';
import { Types } from 'mongoose';
import { AppError } from '../utils/app-error.js';
import { hasRole } from '../utils/roles.js';
import { createScopedCursor } from '../utils/scoped-cursor.js';
import { createServiceAreaCatalog } from './service-area-catalog.service.js';
import { normalizeVietnamPhone } from './sms-template.service.js';
import { normalizeWorkingWindows } from './sitter-availability.service.js';
import { sitterManagementQuery } from '../validators/sitter-management.validator.js';

const iso = value => value ? new Date(value).toISOString() : null;
const id = value => String(value);
const fields = list => Object.fromEntries(list.map(key => [key, 1]));
const oid = value => {
  if (typeof value !== 'string' || !/^[a-f0-9]{24}$/i.test(value)) throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Sitter not found');
  return new Types.ObjectId(value);
};
const dayKey = value => new Date(+new Date(value) + 7 * 3600000).toISOString().slice(0, 10);
const isDemo = user => Boolean(user.fixtureKey);

const STAFF_BATCH_SIZE = 100;
const METRIC_WINDOW_MS = 30 * 86400000;
const DAY_OFF_LOOKAHEAD_DAYS = 30;
const ISO_DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const LATE_THRESHOLD_MS = 5 * 60000;
const WITHDRAWAL_EVENTS_COLLECTION = 'employeescheduleevents';
const WITHDRAWAL_EVENT_TYPES = ['VisitWithdrawn', 'VisitWithdrawalRequested'];
const sitterNames = new Intl.Collator('vi', { sensitivity: 'base' });

function phoneSearch(term) {
  const compact = term.replace(/[\s().-]/g, '');
  return /^\+?\d+$/u.test(compact) ? normalizeVietnamPhone(term) ?? compact : null;
}

function codeFor(user) {
  const value = typeof user.contracts[0]?.employeeCode === 'string' ? user.contracts[0].employeeCode.trim() : '';
  return value || null;
}

function normalizedSearch(value) {
  return value.normalize('NFC').toLocaleLowerCase('vi');
}

function compareStaffPosition(left, right) {
  const leftValue = left.value ?? -Infinity;
  const rightValue = right.value ?? -Infinity;
  if (leftValue !== rightValue) return rightValue - leftValue;
  return sitterNames.compare(left.name, right.name) || left.id.localeCompare(right.id);
}

export function createSitterManagementService({ connection, cursorSecret, contactCrypto, clock = Date.now }) {
  const cursors = createScopedCursor({ secret: cursorSecret, namespace: 'sitter-management-v1' });
  const staffCursors = createScopedCursor({ secret: cursorSecret, namespace: 'staff-sitter-list-v1',
    clock, maxTokenLength: 2048 });
  function authorize(actor) {
    if (!actor?.userId || actor.state !== 'ACTIVE' || !Number.isFinite(actor.expiresAt) || actor.expiresAt <= clock()) {
      throw new AppError(401, 'UNAUTHENTICATED', 'Session required');
    }
    if (!hasRole(actor.roles, 'STAFF')) throw new AppError(403, 'FORBIDDEN', 'Staff access required');
  }
  function joins(now) {
    const lookup = (from, local, foreign, as, select, extra = []) => ({ $lookup: {
      from, let: { target: local }, pipeline: [{ $match: { $expr: { $eq: ['$' + foreign, '$$target'] } } }, ...extra,
        { $project: fields(select) }], as
    } });
    return [
      lookup('sitterstatuses', '$_id', 'userId', 'statuses', ['status', 'version', 'changedAt']),
      lookup('sitterpublicprofiles', '$_id', 'userId', 'profiles', ['bio', 'areas', 'state', 'version', 'updatedAt']),
      lookup('aisitterprofiles', '$_id', 'userId', 'capabilities', ['active', 'serviceIds', 'species', 'areaCodes', 'maxPets', 'maxWeightKg', 'allowedTraits', 'version']),
      lookup('employeeavailabilities', { $toString: '$_id' }, '_id', 'schedules', ['areas']),
      lookup('employmentcontracts', '$_id', 'employeeId', 'contracts', ['employmentType', 'weeklyMinutes', 'effectiveAt', 'endsAt', 'endsOn', 'version', 'employeeCode'],
        [{ $match: { supersededAt: null, effectiveAt: { $lte: now } } }, { $sort: { effectiveAt: -1, version: -1 } }, { $limit: 1 },
          { $match: { signedAt: { $lte: now }, $or: [{ endsAt: { $exists: false } }, { endsAt: null }, { endsAt: { $gt: now } }] } }]),
      lookup('employmentcontracts', '$_id', 'employeeId', 'upcomingContracts', ['employmentType', 'weeklyMinutes', 'effectiveAt', 'endsAt', 'endsOn', 'version', 'employeeCode'],
        [{ $match: { supersededAt: null, effectiveAt: { $gt: now }, signedAt: { $lte: now }, verifiedBy: { $exists: true, $ne: null },
          $expr: { $or: [{ $eq: [{ $ifNull: ['$endsAt', null] }, null] }, { $gt: ['$endsAt', '$effectiveAt'] }] } } },
        { $sort: { effectiveAt: 1, version: -1 } }, { $limit: 1 }]),
      { $set: { status: { $ifNull: [{ $first: '$statuses.status' }, 'MISSING'] },
        profileState: { $ifNull: [{ $first: '$profiles.state' }, 'MISSING'] },
        areas: { $ifNull: [{ $first: '$schedules.areas' }, []] },
        employmentType: { $ifNull: [{ $first: '$contracts.employmentType' }, 'MISSING'] } } }
    ];
  }
  function pipeline(query, now, { activeOnly = false } = {}) {
    const match = { roles: 'PET_SITTER', synthetic: { $ne: true } };
    if (activeOnly || query.view === 'staffList') match.state = 'ACTIVE';
    if (query.source === 'DEMO') match.fixtureKey = { $type: 'string', $ne: '' };
    if (query.source === 'REAL') match.$or = [{ fixtureKey: { $exists: false } }, { fixtureKey: null }, { fixtureKey: '' }];
    const filter = {};
    for (const key of ['status', 'employmentType', 'profileState']) if (query[key]) filter[key] = query[key];
    if (activeOnly || query.view === 'staffList') filter.status = 'ACTIVE';
    if (query.area) filter.areas = query.area;
    if (query.search) {
      const pattern = { $regex: query.search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' };
      filter.$or = [{ displayName: pattern }, { 'contracts.employeeCode': pattern }];
    }
    return [{ $match: match }, { $project: fields(['displayName', 'state', 'fixtureKey', 'createdAt', 'updatedAt']) },
      ...joins(now), { $match: filter }];
  }
  // Archived areas still belong to historical records, never to the open work catalog.
  async function archivedAreas(codes, session) {
    const unique = [...new Set(codes.filter(code => typeof code === 'string'))];
    if (!unique.length) return [];
    const rows = await connection.db.collection('serviceareas').find(
      { _id: { $in: unique }, enabled: false, level: { $in: ['CITY', 'PROVINCE', 'DISTRICT', 'COMMUNE'] } },
      { session, projection: { label: 1 }, maxTimeMS: 5000 }
    ).toArray();
    return rows.map(row => ({ code: row._id, label: row.label }));
  }
  const aggregate = (name, stages, session) => connection.db.collection(name).aggregate(stages, { session, maxTimeMS: 5000 }).toArray();
  const snapshot = fn => connection.transaction(fn, { readConcern: { level: 'snapshot' }, readPreference: 'primary' });
  const period = (days, now) => {
    const today = dayKey(now), end = new Date(new Date(today + 'T00:00:00+07:00').getTime() + 86400000);
    return { start: new Date(end.getTime() - days * 86400000), end, from: dayKey(end.getTime() - days * 86400000), to: today };
  };
  function row(user) {
    return { id: id(user._id), code: codeFor(user), displayName: user.displayName, accountState: user.state, demo: isDemo(user),
      status: user.status, profileState: user.profileState, areas: user.areas, employmentType: user.employmentType,
      capabilityActive: user.capabilities[0]?.active === true, createdAt: iso(user.createdAt), updatedAt: iso(user.updatedAt),
      upcomingContract: !user.contracts.length && user.upcomingContracts[0] ? {
        employmentType: user.upcomingContracts[0].employmentType, effectiveAt: iso(user.upcomingContracts[0].effectiveAt),
        endsAt: iso(user.upcomingContracts[0].endsAt), endsOn: user.upcomingContracts[0].endsOn ?? null, weeklyMinutes: user.upcomingContracts[0].weeklyMinutes,
        version: user.upcomingContracts[0].version } : null };
  }
  function context(actor, query, kind, target = '') {
    const filters = { ...query }; delete filters.cursor;
    return { actor: actor.userId, kind, target, filters };
  }
  async function matchingStaff(rows, search, session) {
    if (!search) return rows;
    const term = normalizedSearch(search), phoneTerm = phoneSearch(term);
    const matching = [];
    for (let offset = 0; offset < rows.length; offset += STAFF_BATCH_SIZE) {
      const batch = rows.slice(offset, offset + STAFF_BATCH_SIZE);
      const phoneCandidates = new Map();
      for (const user of batch) {
        const code = codeFor(user);
        if (normalizedSearch(user.displayName).includes(term) || (code && normalizedSearch(code).includes(term))) matching.push(user);
        else if (phoneTerm) phoneCandidates.set(id(user._id), user);
      }
      if (!phoneCandidates.size) continue;
      const contacts = await aggregate('contacts', [{ $match: {
        userId: { $in: [...phoneCandidates.values()].map(user => user._id) }, channel: 'PHONE', state: 'VERIFIED'
      } }, { $project: fields(['userId', 'canonicalCiphertext']) }], session);
      for (const contact of contacts) {
        const user = phoneCandidates.get(id(contact.userId));
        if (!user) continue;
        let phone;
        try { phone = contactCrypto.decrypt(contact.canonicalCiphertext); } catch { continue; }
        const local = phone.replace(/^\+84(?=\d{9}$)/u, '0');
        if (phone.includes(phoneTerm) || local.includes(phoneTerm)) {
          matching.push(user);
          phoneCandidates.delete(id(user._id));
        }
      }
    }
    return matching;
  }

  async function staffMetrics(rows, sources, from, asOf, session) {
    const ratings = new Map(), late = new Map(), withdrawals = new Map();
    for (let offset = 0; offset < rows.length; offset += STAFF_BATCH_SIZE) {
      const batch = rows.slice(offset, offset + STAFF_BATCH_SIZE);
      const ids = batch.flatMap(user => [user._id, id(user._id)]);
      if (sources.has('reviews')) {
        const published = await aggregate('reviews', [{ $match: {
          sitterId: { $in: ids }, direction: 'CUSTOMER_TO_SITTER', state: 'PUBLISHED'
        } }, { $group: { _id: { $toString: '$sitterId' }, average: { $avg: '$rating' },
          invalid: { $sum: { $cond: [{ $in: ['$rating', [1, 2, 3, 4, 5]] }, 0, 1] } }
        } }], session);
        for (const record of published) {
          if (record.invalid) throw new AppError(503, 'INVALID_PROJECTION', 'Invalid published rating');
          ratings.set(record._id, record.average);
        }
      }
      if (sources.has('visits')) {
        const checkedIn = await aggregate('visits', [{ $match: {
          sitterId: { $in: ids }, state: { $ne: 'SUPERSEDED' }, startAt: { $type: 'date' },
          checkInAt: { $type: 'date', $gte: from, $lte: asOf }
        } }, { $group: { _id: { $toString: '$sitterId' }, count: { $sum: {
          $cond: [{ $and: [{ $gt: [{ $subtract: ['$checkInAt', '$startAt'] }, LATE_THRESHOLD_MS] },
            { $not: [lateCheckInExemptExpression()] }] }, 1, 0]
        } } } }], session);
        for (const record of checkedIn) late.set(record._id, record.count);
      }
      if (sources.has(WITHDRAWAL_EVENTS_COLLECTION)) {
        const withdrawn = await aggregate(WITHDRAWAL_EVENTS_COLLECTION, [
          { $match: {
            type: { $in: WITHDRAWAL_EVENT_TYPES },
            sitterId: { $in: batch.map(user => id(user._id)) },
            at: { $gte: from, $lte: asOf }
          } },
          { $group: { _id: { sitterId: '$sitterId', visitId: '$visitId' } } },
          { $group: { _id: '$_id.sitterId', count: { $sum: 1 } } }
        ], session);
        for (const record of withdrawn) withdrawals.set(record._id, record.count);
      }
    }
    return { ratings, late, withdrawals };
  }

  async function staffWorkingHours(page, asOf, session) {
    const sitterIds = page.map(item => item.id);
    if (!sitterIds.length) return new Map();
    const revisions = await aggregate('employeeavailabilityrevisions', [
      { $match: { sitterId: { $in: sitterIds }, effectiveFrom: { $lte: dayKey(asOf) } } },
      { $sort: { effectiveFrom: -1, version: -1 } },
      { $group: { _id: '$sitterId', windows: { $first: '$workingWindows' } } }
    ], session);
    return new Map(revisions.map(record => [record._id, normalizeWorkingWindows(record.windows ?? [])]));
  }

  async function staffUpcomingDaysOff(page, asOf, session) {
    const sitterIds = page.map(item => item.id);
    if (!sitterIds.length) return new Map();
    const today = dayKey(asOf);
    const limitDay = dayKey(new Date(new Date(today + 'T00:00:00+07:00').getTime() + DAY_OFF_LOOKAHEAD_DAYS * 86400000));
    const objectIds = sitterIds.filter(value => /^[a-f0-9]{24}$/i.test(value)).map(oid);
    const availabilities = await aggregate('employeeavailabilities', [
      { $match: { _id: { $in: sitterIds } } },
      { $project: fields(['dayOffDates']) }
    ], session);
    const capabilities = objectIds.length ? await aggregate('aisitterprofiles', [
      { $match: { userId: { $in: objectIds } } },
      { $project: fields(['userId', 'dayOffDates']) }
    ], session) : [];
    const collected = new Map(sitterIds.map(sitterId => [sitterId, new Set()]));
    const addDates = (sitterId, dates) => {
      const bucket = collected.get(sitterId);
      if (!bucket || !Array.isArray(dates)) return;
      for (const value of dates) {
        if (typeof value === 'string' && ISO_DATE_ONLY.test(value) && value >= today && value <= limitDay) {
          bucket.add(value);
        }
      }
    };
    for (const record of availabilities) addDates(String(record._id), record.dayOffDates);
    for (const record of capabilities) addDates(id(record.userId), record.dayOffDates);
    return new Map([...collected.entries()].map(([sitterId, set]) => [sitterId, [...set].sort()]));
  }

  async function staffList(actor, query, now) {
    const scope = context(actor, query, 'staff-list');
    const position = query.cursor ? staffCursors.decode(query.cursor, scope) : null;
    const asOf = position ? new Date(position.asOf) : now;
    const from = new Date(+asOf - METRIC_WINDOW_MS);
    const registered = await connection.db.listCollections(
      { name: { $in: ['reviews', 'visits', WITHDRAWAL_EVENTS_COLLECTION] } }, { nameOnly: true }
    ).toArray();
    const sources = new Set(registered.map(collection => collection.name));
    const withdrawalsAvailable = sources.has(WITHDRAWAL_EVENTS_COLLECTION);
    return snapshot(async session => {
      if (query.sort === 'withdrawals' && !withdrawalsAvailable)
        throw new AppError(422, 'VALIDATION_FAILED', 'Withdrawal sorting is unavailable');
      const tabCounts = { all: 0, partTime: 0, fullTime: 0 };
      const key = item => ({ value: item[query.sort], name: item.displayName, id: item.id });
      const best = [];
      let total = 0, batch = [];
      const started = Date.now();
      async function consume() {
        if (Date.now() - started > 8000)
          throw new AppError(503, 'SITTER_LIST_TIMEOUT', 'The complete directory ranking could not finish; retry later');
        const filtered = batch.filter(user => (!query.employmentType || user.employmentType === query.employmentType)
          && (!query.area || user.areas.includes(query.area))
          && (!query.profileState || user.profileState === query.profileState)
          && (query.source === 'ALL' || isDemo(user) === (query.source === 'DEMO')));
        const matching = await matchingStaff(filtered, query.search, session);
        const { ratings, late, withdrawals } = await staffMetrics(matching, sources, from, asOf, session);
        total += matching.length;
        for (const user of matching) {
          const item = { ...row(user), rating: ratings.get(id(user._id)) ?? null,
            lateCheckIns: sources.has('visits') ? late.get(id(user._id)) ?? 0 : null,
            withdrawals: withdrawalsAvailable ? withdrawals.get(id(user._id)) ?? 0 : null };
          if (!position || compareStaffPosition(key(item), position) > 0) best.push(item);
        }
        best.sort((a, b) => compareStaffPosition(key(a), key(b)));
        best.splice(query.limit + 1);
        batch = [];
      }
      const population = connection.db.collection('users').aggregate(pipeline({
        view: 'staffList', status: 'ACTIVE', source: 'ALL'
      }, asOf), { session, maxTimeMS: 5000, batchSize: STAFF_BATCH_SIZE });
      try {
        for await (const user of population) {
          tabCounts.all++;
          if (user.employmentType === 'PART_TIME') tabCounts.partTime++;
          if (user.employmentType === 'FULL_TIME') tabCounts.fullTime++;
          batch.push(user);
          if (batch.length === STAFF_BATCH_SIZE) await consume();
        }
        if (batch.length) await consume();
      } finally { await population.close(); }
      const page = best.slice(0, query.limit);
      const hours = await staffWorkingHours(page, asOf, session);
      const daysOff = await staffUpcomingDaysOff(page, asOf, session);
      return {
        items: page.map(item => ({
          ...item,
          workingWindows: hours.get(item.id) ?? [],
          upcomingDaysOff: daysOff.get(item.id) ?? [],
          shift: null,
          approvedLeave: null
        })),
        total, asOf: asOf.toISOString(), areas: await createServiceAreaCatalog(connection).list({ session }), withdrawalsAvailable,
        archivedAreas: await archivedAreas(page.flatMap(item => item.areas ?? []), session),
        tabCounts,
        nextCursor: best.length > page.length
          ? staffCursors.encode({ ...key(page.at(-1)), asOf: asOf.toISOString() }, scope) : null
      };
    });
  }

  async function list({ actor, query: input }) {
    authorize(actor);
    const query = sitterManagementQuery(input), now = new Date(clock());
    if (query.view === 'staffList') return staffList(actor, query, now);
    const scope = context(actor, query, 'list');
    return snapshot(async session => {
      const base = pipeline(query, now, { activeOnly: true }), pageMatch = [];
      if (query.cursor) pageMatch.push({ $match: { _id: { $gt: oid(cursors.decode(query.cursor, scope).id) } } });
      const [result] = await aggregate('users', [...base, { $facet: {
        count: [{ $count: 'value' }], page: [...pageMatch, { $sort: { _id: 1 } }, { $limit: query.limit + 1 }]
      } }], session);
      const page = result.page.slice(0, query.limit);
      return { items: page.map(row), total: result.count[0]?.value ?? 0, asOf: now.toISOString(),
        archivedAreas: await archivedAreas(page.flatMap(item => item.areas ?? []), session),
        areas: await createServiceAreaCatalog(connection).list({ session }), nextCursor: result.page.length > query.limit ? cursors.encode({ id: id(page.at(-1)._id) }, scope) : null };
    });
  }
  async function reports({ actor, query: input }) {
    authorize(actor);
    const query = sitterManagementQuery(input, 'reports'), now = new Date(clock()), range = period(query.days, now);
    const existing = await connection.db.listCollections({ name: 'visits' }, { nameOnly: true }).toArray();
    const visitsAvailable = existing.length > 0;
    return snapshot(async session => {
      const [result] = await aggregate('users', [...pipeline(query, now), { $facet: {
        counts: [{ $group: { _id: null, total: { $sum: 1 }, demo: { $sum: { $cond: [{ $and: [{ $ne: [{ $ifNull: ['$fixtureKey', ''] }, ''] }] }, 1, 0] } },
          active: { $sum: { $cond: [{ $and: [{ $eq: ['$state', 'ACTIVE'] }, { $eq: ['$status', 'ACTIVE'] }] }, 1, 0] } },
          suspended: { $sum: { $cond: [{ $eq: ['$status', 'SUSPENDED'] }, 1, 0] } },
          missingContract: { $sum: { $cond: [{ $eq: ['$employmentType', 'MISSING'] }, 1, 0] } } } }],
        coverage: [{ $unwind: '$areas' }, { $group: { _id: '$areas', count: { $sum: 1 } } }, { $sort: { count: -1, _id: 1 } }, { $limit: 30 }],
        work: visitsAvailable ? [{ $lookup: { from: 'visits', let: { employee: '$_id' }, pipeline: [
          { $match: { startAt: { $gte: range.start, $lt: range.end }, state: { $ne: 'SUPERSEDED' },
            $expr: { $in: ['$sitterId', ['$$employee', { $toString: '$$employee' }]] } } },
          { $group: { _id: '$state', count: { $sum: 1 } } }], as: 'work' } },
        { $unwind: '$work' }, { $group: { _id: '$work._id', count: { $sum: '$work.count' } } }] : [{ $match: { $expr: false } }]
      } }], session);
      const counts = result.counts[0] ?? { total: 0, demo: 0, active: 0, suspended: 0, missingContract: 0 };
      delete counts._id;
      return { asOf: now.toISOString(), days: query.days, from: range.from, to: range.to,
        counts: { ...counts, real: counts.total - counts.demo }, visitsAvailable,
        work: result.work.map(r => ({ state: r._id, count: r.count })),
        archivedAreas: await archivedAreas(result.coverage.map(r => r._id), session),
        coverage: result.coverage.map(r => ({ code: r._id, count: r.count })) };
    });
  }
  async function get({ actor, userId, query: input }) {
    authorize(actor);
    const target = oid(userId), now = new Date(clock()); sitterManagementQuery(input, 'detail');
    const ratingSource = (await connection.db.listCollections({ name: 'reviews' }, { nameOnly: true }).toArray()).length > 0;
    return snapshot(async session => {
      const [user] = await aggregate('users', [{ $match: { _id: target, roles: 'PET_SITTER', synthetic: { $ne: true } } }, ...joins(now)], session);
      if (!user) throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Sitter not found');
      const [application] = await aggregate('sitterapplications', [{ $match: { provisionedUserId: target, state: 'APPROVED' } },
        { $sort: { updatedAt: -1, _id: -1 } }, { $limit: 1 },
        { $project: fields(['experience', 'ageEligible', 'employmentType', 'requestedServices', 'workAreas', 'createdAt', 'updatedAt']) }], session);
      const [availability] = await aggregate('employeeavailabilities', [{ $match: { _id: userId } },
        { $project: fields(['state', 'version', 'effectiveFrom', 'zone', 'workingWindows', 'dayOffDates', 'areas']) }], session);
      const capability = user.capabilities[0];
      const serviceIds = capability?.serviceIds ?? [];
      const services = await aggregate('services', [{ $sort: { code: 1 } }, { $limit: 61 },
        { $lookup: { from: 'serviceversions', let: { target: '$_id' }, pipeline: [{ $match: { effectiveAt: { $lte: now }, $expr: { $eq: ['$serviceId', '$$target'] } } },
          { $sort: { effectiveAt: -1, version: -1 } }, { $limit: 1 }, { $project: { name: 1 } }], as: 'versions' } }, { $project: fields(['code', 'versions.name']) }], session);
      if (services.length > 60) throw new AppError(409, 'CATALOG_LIMIT', 'Service catalog requires review');
      const reference = createReferenceCatalogFacade({ connection });
      const traits = await reference.listTraits({ limit: 100 });
      const traitCodes = new Set(traits.map(trait => trait.code));
      const savedTraitCodes = (capability?.allowedTraits ?? []).filter(code => !traitCodes.has(code));
      const savedTraits = await reference.findTraitLabels({ codes: savedTraitCodes, session });
      const status = user.statuses[0];
      const ratings = ratingSource ? await aggregate('reviews', [{ $match: { sitterId: { $in: [target, userId] },
        direction: 'CUSTOMER_TO_SITTER', state: 'PUBLISHED' } }, { $group: { _id: null, count: { $sum: 1 }, average: { $avg: '$rating' },
        invalid: { $sum: { $cond: [{ $and: [{ $isNumber: '$rating' }, { $gte: ['$rating', 1] }, { $lte: ['$rating', 5] },
          { $eq: [{ $mod: [{ $convert: { input: '$rating', to: 'double', onError: null, onNull: null } }, 1] }, 0] }] }, 0, 1] } } } }], session) : [];
      if (ratings[0]?.invalid) throw new AppError(503, 'INVALID_PROJECTION', 'Invalid published rating');
      const admin = hasRole(actor.roles, 'ADMIN');
      const latestContract = admin ? await connection.db.collection('employmentcontracts').findOne({ employeeId: target },
        { session, projection: { version: 1 }, sort: { version: -1 } }) : null;
      const audit = admin && application ? await aggregate('sitterapplicationaudits', [{ $match: { resourceId: application._id,
        action: { $in: ['SITTER_SUSPENDED', 'SITTER_REINSTATED', 'APPLICATION_DECIDED'] } } },
      { $sort: { occurredAt: -1, _id: -1 } }, { $limit: 20 }, { $project: fields(['action', 'occurredAt', 'resultVersion']) }], session) : [];
      const nextStarts = await readNextContractStarts(connection, target, [...user.contracts, ...user.upcomingContracts], now, session);
      const endsOn = contract => contractDisplayEndDate(contract, nextStarts.get(String(contract._id)));
      const summary = row(user);
      const upcomingContract = summary.upcomingContract && { ...summary.upcomingContract, endsOn: endsOn(user.upcomingContracts[0]) };
      return { ...summary, upcomingContract, rating: { available: ratingSource, count: ratingSource ? ratings[0]?.count ?? 0 : null,
        average: ratings[0]?.average ?? null }, areaCatalog: await createServiceAreaCatalog(connection).list({ session }),
        archivedAreas: await archivedAreas([...(user.areas ?? []), ...(user.profiles[0]?.areas ?? []),
          ...(application?.workAreas ?? []), ...(availability?.areas ?? [])], session),
        asOf: now.toISOString(), profile: user.profiles[0] ? {
        bio: user.profiles[0].bio, areas: user.profiles[0].areas, state: user.profiles[0].state, updatedAt: iso(user.profiles[0].updatedAt)
      } : null, application: application ? { ...(admin ? { id: id(application._id) } : {}), experience: application.experience,
        ageEligible: application.ageEligible, employmentType: application.employmentType ?? null,
        requestedServices: application.requestedServices, workAreas: application.workAreas, submittedAt: iso(application.createdAt) } : null,
      statusVersion: status?.version ?? null, statusChangedAt: iso(status?.changedAt),
      traitCatalog: [
        ...traits.map(({ code, label }) => ({ code, label })),
        ...savedTraits.map(trait => ({ ...trait, selectable: false }))
      ],
      serviceCatalog: services.map(s => ({ id: id(s._id), code: s.code, name: s.versions?.[0]?.name ?? s.code })),
      capabilities: capability ? { version: capability.version ?? 0, active: capability.active, species: capability.species,
        areas: user.areas, maxPets: capability.maxPets, maxWeightKg: capability.maxWeightKg,
        allowedTraits: capability.allowedTraits ?? [], services: serviceIds.map(value => { const service = services.find(s => id(s._id) === id(value)); return { id: id(value), code: service?.code ?? null, name: service?.versions?.[0]?.name ?? service?.code ?? null }; }) } : null,
      contracts: user.contracts.map(c => ({ employmentType: c.employmentType, weeklyMinutes: c.weeklyMinutes,
        effectiveAt: iso(c.effectiveAt), endsAt: iso(c.endsAt), endsOn: endsOn(c), version: c.version })),
      availability: availability ? { state: availability.state, version: availability.version, zone: availability.zone,
        effectiveFrom: availability.effectiveFrom ?? null, areas: availability.areas ?? [],
        workingWindows: (availability.workingWindows ?? []).map(w => ({ weekday: w.weekday,
          startLocalTime: w.startLocalTime, endLocalTime: w.endLocalTime })),
        dayOffDates: availability.dayOffDates ?? [] } : null,
      audit: audit.map(a => ({ id: id(a._id), action: a.action, at: iso(a.occurredAt), version: a.resultVersion })),
      ...(admin ? { contractVersion: latestContract?.version ?? 0 } : {}),
      permissions: { manageCapability: admin && user.state === 'ACTIVE' && user.status === 'ACTIVE' && Boolean(user.contracts.length || user.upcomingContracts.length), manageContract: admin && user.state === 'ACTIVE' && Boolean(application),
        manageStatus: admin && Boolean(application && status), reviewApplication: admin && Boolean(application) } };
    });
  }
  async function activity({ actor, userId, query: input }) {
    authorize(actor);
    const target = oid(userId), query = sitterManagementQuery(input, 'activity'), now = new Date(clock()), range = period(query.days, now);
    const scope = context(actor, query, 'activity', userId);
    return snapshot(async session => {
      const users = await aggregate('users', [{ $match: { _id: target, roles: 'PET_SITTER', synthetic: { $ne: true } } }, { $limit: 1 }], session);
      if (!users.length) throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Sitter not found');
      const match = { sitterId: { $in: [target, userId] }, state: { $ne: 'SUPERSEDED' }, startAt: { $gte: range.start, $lt: range.end } };
      if (query.cursor) {
        const last = cursors.decode(query.cursor, scope);
        if (!Number.isFinite(Date.parse(last.startAt))) throw new AppError(422, 'VALIDATION_FAILED', 'Invalid activity cursor');
        match.$or = [{ startAt: { $lt: new Date(last.startAt) } }, { startAt: new Date(last.startAt), _id: { $lt: oid(last.id) } }];
      }
      const rows = await aggregate('visits', [{ $match: match }, { $sort: { startAt: -1, _id: -1 } }, { $limit: query.limit + 1 },
        { $project: fields(['startAt', 'endAt', 'state', 'snapshots.serviceName']) }], session);
      const page = rows.slice(0, query.limit);
      return { asOf: now.toISOString(), from: range.from, to: range.to, items: page.map(v => ({ id: id(v._id), startAt: iso(v.startAt),
        endAt: iso(v.endAt), state: v.state, serviceName: v.snapshots?.serviceName ?? null })),
      nextCursor: rows.length > query.limit ? cursors.encode({ id: id(page.at(-1)._id), startAt: iso(page.at(-1).startAt) }, scope) : null };
    });
  }
  return { list, reports, get, activity };
}
