import { test, expect, jest } from '@jest/globals';
jest.unstable_mockModule('../../../src/models/finance-source.model.js', () => ({ financeSourceModels: c => c.storage }));
jest.unstable_mockModule('../../../src/models/sitter-application.model.js', () => ({ sitterApplicationModels: c => ({ SitterStatus: c.sitterStatus }) }));
jest.unstable_mockModule('../../../src/services/settlements/source-provisioning.js', () => ({ assertFinanceSourceStorage: async () => undefined }));
jest.unstable_mockModule('../../../src/services/payroll/payroll-storage.service.js', () => ({ assertPayrollStorage: async () => undefined }));
jest.unstable_mockModule('../../../src/services/payroll/completion-payroll-source.service.js', () => ({ recordEmployeeServiceCompletion: async () => undefined }));
jest.unstable_mockModule('../../../src/services/notifications/domain-notifications.service.js', () => ({ createDomainNotifications: ({ connection }) => ({ visit: connection.notify }) }));
const { createBookingFinanceSourceService } = await import('../../../src/services/settlements/booking-finance-source.service.js');
const SITTER = { userId: '111111111111111111111111', state: 'ACTIVE', roles: ['PET_SITTER'] };
const VISIT = '222222222222222222222222', BOOKING = '333333333333333333333333';
const MEDIA = 'a'.repeat(64), CHECKLIST_PHOTO = 'b'.repeat(64);
const at = value => new Date('2026-11-18T' + value + ':00+07:00');

function copy(value) {
  if (value instanceof Date) return new Date(value);
  if (value?.toHexString) return value.toHexString();
  if (Array.isArray(value)) return value.map(copy);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, copy(v)]));
  return value;
}
function matches(row, filter) {
  return Object.entries(filter).every(([key, value]) => {
    if (key === '$or') return value.some(option => matches(row, option));
    const found = key.split('.').reduce((v, k) => v?.[k], row);
    if (value && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Date) && !value.toHexString) {
      return Object.entries(value).every(([op, arg]) => {
        if (op === '$in') return arg.some(x => String(found) === String(x));
        if (op === '$exists') return (found !== undefined) === arg;
        if (op === '$ne') return String(found) !== String(arg);
        throw new Error('Unsupported fixture operator: ' + op);
      });
    }
    return String(found) === String(value);
  });
}
function apply(row, update) {
  Object.assign(row, copy(update.$set ?? {}));
  for (const [key, amount] of Object.entries(update.$inc ?? {})) row[key] = (row[key] ?? 0) + amount;
  for (const [key, value] of Object.entries(update.$push ?? {})) (row[key] ??= []).push(copy(value));
  return row;
}
function database(seed) {
  let state = copy(seed);
  const writes = [];
  const collection = name => ({
    findOne: async (filter, options = {}) => copy((options.session?.data ?? state)[name]?.find(r => matches(r, filter)) ?? null),
    find: (filter, options = {}) => ({ limit() { return this; }, toArray: async () => copy((options.session?.data ?? state)[name]?.filter(r => matches(r, filter)) ?? []) }),
    updateOne: async (filter, update, options = {}) => {
      const row = (options.session?.data ?? state)[name]?.find(r => matches(r, filter));
      if (!row) return { matchedCount: 0 }; apply(row, update); writes.push(name); return { matchedCount: 1 };
    },
    updateMany: async (filter, update, options = {}) => {
      const rows = (options.session?.data ?? state)[name]?.filter(r => matches(r, filter)) ?? [];
      rows.forEach(row => apply(row, update)); writes.push(name); return { matchedCount: rows.length };
    },
    findOneAndUpdate: async (filter, update, options = {}) => {
      const row = (options.session?.data ?? state)[name]?.find(r => matches(r, filter));
      if (!row) return null; apply(row, update); writes.push(name); return copy(row);
    },
    deleteOne: async (filter, { session }) => {
      const rows = session.data[name] ?? [];
      const index = rows.findIndex(row => matches(row, filter));
      if (index === -1) return { deletedCount: 0 };
      rows.splice(index, 1);
      writes.push(name);
      return { deletedCount: 1 };
    },
    insertMany: async (rows, options = {}) => { ((options.session?.data ?? state)[name] ??= []).push(...copy(rows)); writes.push(name); }
  });
  const connection = { db: { collection }, transaction: async callback => {
    const session = { data: copy(state) }; const result = await callback(session); state = session.data; return result;
  } };
  function model(name) { return {
    findById: id => { let session; return { session(s) { session = s; return this; }, lean: async () => copy((session?.data ?? state)[name]?.find(r => String(r._id) === String(id)) ?? null) }; },
    create: async (rows, options = {}) => { ((options.session?.data ?? state)[name] ??= []).push(...copy(rows)); writes.push(name); },
    exists: filter => { let session; return { session(s) { session = s; return this; }, then(resolve, reject) { return Promise.resolve((session?.data ?? state)[name]?.some(r => matches(r, filter)) ?? false).then(resolve, reject); } }; }
  }; }
  return { connection, model, writes, state: () => state };
}

function fixture({ started = false, clock = '10:00', foreign = false, suspended = false } = {}) {
  const visit = { _id: VISIT, bookingId: BOOKING, sitterId: foreign ? '444444444444444444444444' : SITTER.userId,
    state: started ? 'IN_PROGRESS' : 'ASSIGNED', version: 0, startAt: at('10:00'), endAt: at('11:00'),
    ...(started ? { checkInAt: at('10:00') } : {}), evidenceRefs: [],
    snapshots: { checklistItemIds: ['feed', 'water'], privateAccessNotes: 'SYNTHETIC_PRIVATE', employeeServiceNetVnd: 100000 },
    checklist: [], checklistPhotoIds: [CHECKLIST_PHOTO] };
  const booking = { _id: BOOKING, customerId: '555555555555555555555555', visitIds: [VISIT], originalVisitCount: 1,
    paymentMode: 'POSTPAY', state: started ? 'IN_PROGRESS' : 'ASSIGNED', version: 0 };
  const db = database({ visits: [visit], bookings: [booking], privateimages: [{ _id: MEDIA, ownerId: SITTER.userId,
    state: 'READY', contentDigest: 'c'.repeat(64), byteLength: 1024 }], commands: [], events: [], bindings: [], employeevisittravels: [{ _id: `dog-walk:${VISIT}` }] });
  db.connection.storage = { FinanceSourceCommand: db.model('commands'), FinanceSourceEvent: db.model('events'), CareMediaBinding: db.model('bindings') };
  db.connection.sitterStatus = { findOne: filter => ({ session() { return this; }, lean: async () =>
    !suspended && String(filter.userId) === SITTER.userId && filter.status === 'ACTIVE' ? { status: 'ACTIVE' } : null }) };
  db.connection.notify = jest.fn(async () => undefined);
  return { ...db, notify: db.connection.notify, service: createBookingFinanceSourceService({ connection: db.connection, clock: () => at(clock) }),
    input: { actor: SITTER, visitId: VISIT, expectedVersion: 0, idempotencyKey: 'synthetic-execution', mediaId: MEDIA } };
}
function done() { return [{ itemId: 'feed', status: 'DONE' }, { itemId: 'water', status: 'DONE' }]; }

// SRS: UC-43 Normal Flow; GBR-16
test("EXEC-VISIT-04-UTCID01 [N] Checklist DONE và ảnh hợp lệ cho phép checkout", async () => {
  const f = fixture({ started: true, clock: '11:00' }); f.state().visits[0].checklist = done();
  f.state().visits[0].customerNote = 'Bé ăn uống bình thường.';
  expect(await f.service.checkOut(f.input)).toMatchObject({ visitId: VISIT, state: 'COMPLETED', version: 1 });
  expect(f.state().visits[0].checkOutAt).toEqual(at('11:00'));
  expect(f.state().visits[0].evidenceRefs).toContainEqual({ kind: 'CHECK_OUT', mediaId: MEDIA });
  expect(f.state().employeevisittravels).toEqual([]);
});

// SRS: UC-43 bước2; GBR-16
test("EXEC-VISIT-04-UTCID02 [N] Task skipped có lý do vẫn checkout được", async () => {
  const f = fixture({ started: true, clock: '11:00' });
  const checklist = [{ itemId: 'feed', status: 'SKIPPED', reason: 'Pet không ăn' }, { itemId: 'water', status: 'DONE' }];
  f.state().visits[0].checklist = copy(checklist);
  f.state().visits[0].customerNote = 'Bé đã uống nước đầy đủ.';
  expect(await f.service.checkOut(f.input)).toMatchObject({ state: 'COMPLETED' });
  expect(f.state().visits[0]).toMatchObject({ state: 'COMPLETED', checklist, checkOutAt: at('11:00') });
});

// SRS: UC-43 Alternative Step2; GBR-16; MSG30
test("EXEC-VISIT-04-UTCID03 [A] Required task chưa làm thì không checkout", async () => {
  const f = fixture({ started: true }); f.state().visits[0].checklist = [{ itemId: "feed", status: "DONE" }];
  const before = copy(f.state());
  await expect(f.service.checkOut({ ...f.input, customerNote: 'Pet is well.' })).rejects.toMatchObject({
    name: 'AppError', code: 'CHECKLIST_REQUIRED', status: 409, message: 'CHECKLIST_REQUIRED'
  });
  expect(f.state()).toEqual(before);
  expect(f.writes).toEqual([]);
});

// SRS: UC-43 bước2; GBR-16
test("EXEC-VISIT-04-UTCID04 [A] Task skipped không có lý do thì không checkout", async () => {
  const f = fixture({ started: true }); f.state().visits[0].checklist = [{ itemId: "feed", status: "SKIPPED", reason: "" }, { itemId: "water", status: "DONE" }];
  const before = copy(f.state());
  await expect(f.service.checkOut({ ...f.input, customerNote: 'Pet is well.' })).rejects.toMatchObject({
    name: 'AppError', code: 'CHECKLIST_REQUIRED', status: 409, message: 'CHECKLIST_REQUIRED'
  });
  expect(f.state()).toEqual(before);
  expect(f.writes).toEqual([]);
});

// SRS: UC-43 bước3–5; GBR-16
test("EXEC-VISIT-04-UTCID05 [A] Thiếu ảnh checkout thì không hoàn thành", async () => {
  const f = fixture({ started: true }); f.state().visits[0].checklist = done(); delete f.input.mediaId;
  const before = copy(f.state());
  await expect(f.service.checkOut({ ...f.input, customerNote: 'Pet is well.' })).rejects.toMatchObject({
    name: 'AppError', code: 'VALIDATION_FAILED', status: 422, message: 'VALIDATION_FAILED'
  });
  expect(f.state()).toEqual(before);
  expect(f.writes).toEqual([]);
});

// SRS: UC-43 Preconditions
test("EXEC-VISIT-04-UTCID06 [A] Chưa check-in thì không checkout", async () => {
  const f = fixture();
  const before = copy(f.state());
  await expect(f.service.checkOut({ ...f.input, customerNote: 'Pet is well.' })).rejects.toMatchObject({
    name: 'AppError', code: 'INVALID_STATE', status: 409, message: 'INVALID_STATE'
  });
  expect(f.state()).toEqual(before);
  expect(f.writes).toEqual([]);
});

// R3 GBR-16: a complete saved checklist, checkout photo and note suffice.
test('EXEC-VISIT-04-UTCID07 completes a visit without separate task photos', async () => {
  const f = fixture({ started: true, clock: '11:00' });
  // Current booking checkout creates service-scope/pet-condition tasks and no
  // legacy checklistPhotoIds field. Do not seed an impossible legacy photo array.
  const visit = f.state().visits[0];
  const taskIds = ['service-scope', 'pet-condition'];
  Object.assign(visit.snapshots, { checklistItemIds: taskIds, checklistItems: taskIds.map(itemId => ({ itemId, label: itemId })) });
  delete visit.checklistPhotoIds;
  Object.assign(visit, { checklist: taskIds.map(itemId => ({ itemId, status: 'DONE' })),
    checklistFinalizedAt: at('10:45'), evidenceRefs: [{ kind: 'CHECK_IN', mediaId: 'd'.repeat(64) }] });
  expect(await f.service.checkOut({ ...f.input, customerNote: 'Pet is well.' }))
    .toMatchObject({ visitId: VISIT, state: 'COMPLETED', version: 1 });
  expect(f.state().visits[0]).toMatchObject({ checkOutAt: at('11:00'), customerNote: 'Pet is well.' });
  expect(f.state().visits[0].evidenceRefs).toEqual([{ kind: 'CHECK_IN', mediaId: 'd'.repeat(64) }, { kind: 'CHECK_OUT', mediaId: MEDIA }]);
});

test('ST-BKG-43 lets a legacy checklist with missing evidence be corrected once and checked out', async () => {
  const f = fixture({ started: true, clock: '11:00' });
  Object.assign(f.state().visits[0], { checklist: done(), checklistPhotoIds: [], evidenceRefs: [] });
  const checkout = { ...f.input, customerNote: 'Bé đã uống đủ nước.' };
  const corrected = [{ itemId: 'feed', status: 'SKIPPED', reason: 'Khách đã cho bé ăn trước ca' }, done()[1]];
  const save = { actor: SITTER, visitId: VISIT, expectedVersion: 0, idempotencyKey: 'legacy-checklist-correction',
    items: [{ ...corrected[0], reason: ` ${corrected[0].reason} ` }, corrected[1]] };
  const initialState = copy(f.state());
  await expect(f.service.checkOut(checkout)).rejects.toMatchObject({ status: 409, code: 'CHECKLIST_PHOTO_REQUIRED' });
  expect(f.state()).toEqual(initialState);
  expect(f.writes).toEqual([]);

  const saved = await f.service.updateChecklist(save);
  expect(saved).toEqual({ visitId: VISIT, state: 'IN_PROGRESS', version: 1 });
  expect(f.state().visits[0]).toMatchObject({ checklist: corrected, checklistFinalizedAt: at('11:00'),
    evidenceRefs: [], checklistPhotoIds: [], version: 1 });
  expect(f.writes).toEqual(['visits', 'bookings', 'events', 'commands']);
  expect(await f.service.readVisit(SITTER, VISIT)).toMatchObject({ checklistSaved: true });
  const started = copy(f.state());
  const repeat = { ...save, expectedVersion: 1, idempotencyKey: 'legacy-checklist-second-save', items: done() };
  await expect(f.service.updateChecklist(repeat)).rejects.toMatchObject({ status: 409, code: 'CHECKLIST_ALREADY_SAVED' });
  expect(f.state()).toEqual(started);
  await expect(f.service.checkOut({ ...checkout, expectedVersion: 1, mediaId: undefined })).rejects.toMatchObject({
    status: 422, code: 'VALIDATION_FAILED'
  });
  expect(f.state()).toEqual(started);
  expect(f.writes).toEqual(['visits', 'bookings', 'events', 'commands']);

  await expect(f.service.checkOut({ ...checkout, expectedVersion: 1 })).resolves.toMatchObject({ state: 'COMPLETED', version: 2 });
  expect(f.state().visits[0]).toMatchObject({ checklist: corrected, checkOutAt: at('11:00'),
    evidenceRefs: [{ kind: 'CHECK_OUT', mediaId: MEDIA }], version: 2 });
  const finished = copy(f.state());
  const writesAfterCheckout = [...f.writes];
  await expect(f.service.updateChecklist({ ...repeat, expectedVersion: 2 })).rejects.toMatchObject({
    status: 409, code: 'CHECKLIST_ALREADY_SAVED'
  });
  expect(await f.service.updateChecklist(save)).toEqual(saved);
  expect(f.state()).toEqual(finished);
  expect(f.writes).toEqual(writesAfterCheckout);
});

test('ST-BKG-43 leaves an older checklist editable until it has valid photo evidence or a skip reason', async () => {
  const f = fixture({ started: true });
  Object.assign(f.state().visits[0], { checklist: done(), checklistPhotoIds: [], evidenceRefs: [] });
  const save = { actor: SITTER, visitId: VISIT, expectedVersion: 0, idempotencyKey: 'legacy-checklist-still-incomplete' };
  expect(await f.service.readVisit(SITTER, VISIT)).toMatchObject({ checklist: done(), checklistSaved: false });
  await expect(f.service.updateChecklist({ ...save, items: done() })).rejects.toMatchObject({
    status: 409, code: 'CHECKLIST_PHOTO_REQUIRED'
  });
  await expect(f.service.updateChecklist({ ...save, items: [{ ...done()[0], status: 'SKIPPED', reason: ' ' }, done()[1]] }))
    .rejects.toMatchObject({ status: 422, code: 'CHECKLIST_INVALID' });
  expect(f.state().visits[0]).toMatchObject({ checklist: done(), version: 0 });
  expect(f.writes).toEqual([]);
});

test.each(['stored checklist photo', 'valid skip reason'])('ST-BKG-43 locks a complete legacy checklist with a %s', async evidence => {
  const f = fixture({ started: true });
  const checklist = [{ itemId: 'feed', status: 'SKIPPED', reason: 'Khách đã cho bé ăn trước ca' }, done()[1]];
  const visit = f.state().visits[0];
  Object.assign(visit, { checklist: evidence === 'stored checklist photo' ? done() : checklist, checklistPhotoIds: [],
    evidenceRefs: evidence === 'stored checklist photo' ? [{ kind: 'CHECKLIST', mediaId: CHECKLIST_PHOTO }] : [] });
  expect(visit).not.toHaveProperty('checklistFinalizedAt');
  expect(await f.service.readVisit(SITTER, VISIT)).toMatchObject({ checklistSaved: true, version: 0 });
  const initialState = copy(f.state());
  await expect(f.service.updateChecklist({ actor: SITTER, visitId: VISIT, expectedVersion: 0,
    idempotencyKey: 'legacy-complete-checklist', items: checklist })).rejects.toMatchObject({
    status: 409, code: 'CHECKLIST_ALREADY_SAVED'
  });
  expect(f.state()).toEqual(initialState);
  expect(f.state().visits[0].version).toBe(0);
  expect(f.writes).toEqual([]);
});

test('ST3-31 blocks check-out when customerNote is empty or whitespace and keeps visit IN_PROGRESS', async () => {
  const f = fixture({ started: true, clock: '11:00' });
  f.state().visits[0].checklist = done();
  await expect(f.service.checkOut(f.input)).rejects.toMatchObject({
    status: 422,
    code: 'VALIDATION_FAILED',
    details: { fieldErrors: { customerNote: 'Trường này là bắt buộc.' } }
  });
  await expect(f.service.checkOut({ ...f.input, idempotencyKey: 'synthetic-execution-ws', customerNote: '   ' })).rejects.toMatchObject({
    status: 422,
    code: 'VALIDATION_FAILED',
    details: { fieldErrors: { customerNote: 'Trường này là bắt buộc.' } }
  });
  expect(f.writes).toEqual([]);
  expect(f.state().visits[0].state).toBe('IN_PROGRESS');
});

test('ST3-31 trims and persists customerNote atomically when provided on check-out', async () => {
  const f = fixture({ started: true, clock: '11:00' });
  f.state().visits[0].checklist = done();
  expect(await f.service.checkOut({ ...f.input, customerNote: '  Bé đã ăn hết khẩu phần.  ' })).toMatchObject({
    visitId: VISIT,
    state: 'COMPLETED',
    version: 1
  });
  expect(f.state().visits[0].customerNote).toBe('Bé đã ăn hết khẩu phần.');
});

// Original workbook rows M047:47-49; R3 UC-43 and GBR-16.
test.each([
  ['EXEC-VISIT-04-SRS2243-NOTE-0', undefined],
  ['EXEC-VISIT-04-SRS2243-NOTE-1', '   ']
])('%s rejects missing customer note without writing checkout', async (_, customerNote) => {
  const f = fixture({ started: true, clock: '11:00' });
  Object.assign(f.state().visits[0], { checklist: done(), checklistFinalizedAt: at('10:45') });
  const before = copy(f.state());
  await expect(f.service.checkOut({ ...f.input, customerNote })).rejects.toMatchObject({
    status: 422, code: 'VALIDATION_FAILED'
  });
  expect(f.state()).toEqual(before);
  expect(f.state().visits[0].state).toBe('IN_PROGRESS');
  expect(f.writes).toEqual([]);
});
test('EXEC-VISIT-04-SRS2243-DOUBLE records checkout once for the same command', async () => {
  const f = fixture({ started: true, clock: '11:00' });
  Object.assign(f.state().visits[0], { checklist: done(), checklistFinalizedAt: at('10:45') });
  const input = { ...f.input, customerNote: 'Pet is well.' };
  const first = await f.service.checkOut(input);
  expect(first).toMatchObject({ state: 'COMPLETED', version: 1 });
  const state = copy(f.state());
  const writes = [...f.writes];
  expect(await f.service.checkOut(input)).toEqual(first);
  expect(f.state()).toEqual(state);
  expect(f.writes).toEqual(writes);
  expect(f.state().commands).toHaveLength(1);
});
