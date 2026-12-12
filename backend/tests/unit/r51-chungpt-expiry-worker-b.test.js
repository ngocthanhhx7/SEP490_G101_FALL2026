import { expect, jest, it } from '@jest/globals';
jest.unstable_mockModule('../../src/services/settlements/source-provisioning.js', () => ({ assertFinanceSourceStorage: async () => undefined }));
const { createBookingPaymentExpiryService } = await import('../../src/services/booking-proposals/booking-payment-expiry.service.js');

const placed = Date.parse('2026-11-27T03:00:00Z');
const deadline = placed + 15 * 60000;
const bookingId = 'a'.repeat(24), visitId = 'b'.repeat(24), customerId = 'c'.repeat(24);
const intent = (ref = '101') => ({
  _id: ref, bookingId, provider: 'PAYOS', state: 'PENDING', version: 1, currency: 'VND',
  providerReference: ref, amountVnd: 100000, paymentLinkId: 'link-' + ref, expiresAt: new Date(deadline), linkState: 'READY'
});
const unpaid = ref => ({ orderCode: Number(ref), amount: 100000, amountPaid: 0, providerStatus: 'EXPIRED' });
const paid = ref => ({ orderCode: Number(ref), amount: 100000, amountPaid: 100000, amountRemaining: 0,
  providerStatus: 'PAID', paymentLinkId: 'link-' + ref, paidTransaction: { amountVnd: 100000, reference: 'mock-ref-' + ref } });

const same = (a,b) => a instanceof Date && b instanceof Date ? +a===+b : String(a)===String(b);
function matches(row, filter) {
  return Object.entries(filter).every(([key,value]) => {
    if (key === '$or') return value.some(option => matches(row, option));
    const found = key.split('.').reduce((v,k) => v?.[k], row);
    if (value && typeof value === 'object' && !(value instanceof Date) && !Array.isArray(value)) {
      return Object.entries(value).every(([op,arg]) => {
        if (op === '$lte') return +found <= +arg;
        if (op === '$gt') return found > arg;
        if (op === '$ne') return !same(found,arg);
        if (op === '$in') return arg.some(v => same(found,v));
        if (op === '$nin') return !arg.some(v => same(found,v));
        if (op === '$exists') return (found !== undefined) === arg;
        if (op === '$type') return typeof found === arg;
        throw Error('Unsupported fixture operator: '+op);
      });
    }
    return same(found,value);
  });
}
function fixture({ asOf = deadline + 1000, intents = [intent()], providerLookup = async ref => unpaid(ref),
  onTransaction, failNotificationOnce = false } = {}) {
  let state = {
    bookings: [{ _id: bookingId, customerId, state: 'AWAITING_PAYMENT', paymentMode: 'PREPAY',
      paymentState: 'UNPAID', paymentDeadlineAt: new Date(deadline), version: 1, visitIds: [visitId] }],
    visits: [{ _id: visitId, bookingId, state: 'SCHEDULED', version: 1 }],
    paymentintents: globalThis.structuredClone(intents), payments: [], notifications: [], financesourceevents: [], users: []
  };
  const writes = [];
  let notifyError = failNotificationOnce;
  const copy = v => globalThis.structuredClone(v);
  const rows = (name,opts) => (opts?.session?.state ?? state)[name] ?? [];
  const mutation = (name,session) => {
    if (!session?.state) throw Error('Unexpected write outside a mock transaction');
    writes.push({ name,session });
  };
  function col(name) {
    return {
      find(filter,opts = {}) {
        const q = { sort: () => q, limit: () => q, toArray: async () => copy(rows(name,opts).filter(r => matches(r,filter))) };
        return q;
      },
      findOne: async (filter,opts = {}) => copy(rows(name,opts).find(r => matches(r,filter)) ?? null),
      updateOne: async (filter,update,opts = {}) => {
        mutation(name,opts.session);
        if (name==='notifications' && notifyError) { notifyError=false; throw Error('Mock notice write failed'); }
        const collection=rows(name,opts);
        let row=collection.find(r => matches(r,filter));
        if (!row && opts.upsert) { row={ _id: filter._id, ...copy(update.$setOnInsert) }; collection.push(row); return { matchedCount:0, upsertedCount:1 }; }
        if (!row) return { matchedCount:0 };
        Object.assign(row,copy(update.$set ?? {}));
        for (const [key,value] of Object.entries(update.$inc ?? {})) row[key]=(row[key] ?? 0)+value;
        return { matchedCount:1 };
      },
      updateMany: async (filter,update,opts = {}) => {
        mutation(name,opts.session);
        const found=rows(name,opts).filter(r=>matches(r,filter));
        for (const row of found) {
          Object.assign(row,copy(update.$set ?? {}));
          for (const [key,value] of Object.entries(update.$inc ?? {})) row[key]=(row[key] ?? 0)+value;
        }
        return { matchedCount:found.length };
      },
      insertOne: async (row,opts = {}) => { mutation(name,opts.session); rows(name,opts).push(copy(row)); return {}; }
    };
  }
  const connection = { db: { collection: col }, transaction: async work => {
    onTransaction?.(state);
    const session={ state:copy(state) };
    const result=await work(session);
    state=session.state;
    return result;
  }};
  const provider={ getPaymentLink:jest.fn(providerLookup) };
  const settlePaidBooking=jest.fn(async () => true);
  const service=createBookingPaymentExpiryService({ connection,provider,settlePaidBooking,clock:()=>asOf });
  return { service,provider,settlePaidBooking,writes,state:()=>state };
}
function retained(f) {
  expect(f.state().bookings[0].state).toBe('AWAITING_PAYMENT');
  expect(f.state().visits[0].state).toBe('SCHEDULED');
  expect(f.state().notifications).toEqual([]);
}
function expired(f) {
  expect(f.state().bookings[0]).toMatchObject({ state:'PAYMENT_EXPIRED',version:2 });
  expect(f.state().visits[0].state).toBe('CANCELLED');
  expect(f.state().notifications).toHaveLength(1);
  expect(f.state().notifications[0]).toMatchObject({ eventType:'BOOKING_PAYMENT_EXPIRED',role:'CUSTOMER',channel:'IN_APP' });
  expect(f.state().financesourceevents).toHaveLength(1);
}
it('JOB-03-JEST-0001 provider unavailable keeps reservation', async () => {
  const f=fixture({ providerLookup:async()=>{throw Error('Mock provider unavailable');} });
  expect(await f.service.runBatch()).toMatchObject({ checked:1,deferred:1,expired:0 });
  retained(f); expect(f.writes).toEqual([]);
});
it('JOB-03-JEST-0002 two attempts with one paid must not expire booking', async () => {
  const f=fixture({ intents:[intent('101'),intent('102')],providerLookup:async ref=>ref===101?unpaid(ref):paid(ref) });
  expect(await f.service.runBatch()).toMatchObject({ expired:0,settled:1 });
  retained(f); expect(f.provider.getPaymentLink).toHaveBeenCalledTimes(2); expect(f.settlePaidBooking).toHaveBeenCalledTimes(1);
});
it('JOB-03-JEST-0003 pending provider status is not proof of unpaid expiry', async () => {
  const f=fixture({ providerLookup:async ref=>({...unpaid(ref),providerStatus:'PENDING'}) });
  expect(await f.service.runBatch()).toMatchObject({ deferred:1,expired:0 });
  retained(f); expect(f.writes).toEqual([]);
});
it('JOB-03-JEST-0004 all attempts terminal unpaid expire and queue one customer notice', async () => {
  const f=fixture({ intents:[intent('101'),intent('102')] });
  expect(await f.service.runBatch()).toMatchObject({ expired:1,deferred:0 });
  expired(f); expect(f.state().paymentintents.map(r=>r.state)).toEqual(['EXPIRED','EXPIRED']);
  expect(new Set(f.writes.map(r=>r.session)).size).toBe(1);
  expect(await f.service.runBatch()).toMatchObject({ expired:0 }); expect(f.state().notifications).toHaveLength(1);
});
it('JOB-03-JEST-0005 verified payment appears before write so expiry is refused', async () => {
  const f=fixture({ onTransaction:s=>s.payments.push({ _id:'mock-receipt',bookingId,state:'VERIFIED' }) });
  expect(await f.service.runBatch()).toMatchObject({ deferred:1,expired:0 });
  retained(f); expect(f.writes).toEqual([]);
});
it('JOB-03-JEST-0006 changed booking version is not overwritten', async () => {
  const f=fixture({ onTransaction:s=>{s.bookings[0].version=2;} });
  expect(await f.service.runBatch()).toMatchObject({ deferred:1,expired:0 });
  retained(f); expect(f.state().bookings[0].version).toBe(2); expect(f.writes).toEqual([]);
});
it('JOB-03-SRS2243-RETRY retries after notification transaction fails', async () => {
  const f=fixture({ failNotificationOnce:true });
  expect(await f.service.runBatch()).toMatchObject({ deferred:1,expired:0 });
  retained(f); expect(f.state().financesourceevents).toEqual([]);
  const failedWrites=f.writes.length;
  expect(new Set(f.writes.map(r=>r.session)).size).toBe(1);
  expect(await f.service.runBatch()).toMatchObject({ expired:1,deferred:0 });
  expired(f);
  expect(new Set(f.writes.slice(failedWrites).map(r=>r.session)).size).toBe(1);
});
it('JOB03-PREDEADLINE keeps reservation at 14 minutes 59 seconds', async () => {
  const f=fixture({ asOf:deadline-1000 });
  expect(await f.service.runBatch()).toMatchObject({ checked:0,expired:0 });
  retained(f); expect(f.provider.getPaymentLink).not.toHaveBeenCalled(); expect(f.writes).toEqual([]);
});
it('JOB03-UNPAID expires and releases visit at 15 minutes 1 second', async () => {
  const f=fixture({ asOf:deadline+1000 });
  expect(await f.service.runBatch()).toMatchObject({ expired:1,deferred:0 });
  expired(f); expect(f.provider.getPaymentLink).toHaveBeenCalledWith(101);
});
it('JOB03-UNAVAILABLE defers and retains reservation after deadline on timeout', async () => {
  const f=fixture({ asOf:deadline+1000,providerLookup:async()=>{throw Object.assign(Error('Mock timeout'),{code:'ETIMEDOUT'});} });
  expect(await f.service.runBatch()).toMatchObject({ expired:0,deferred:1 });
  retained(f); expect(f.writes).toEqual([]);
});
