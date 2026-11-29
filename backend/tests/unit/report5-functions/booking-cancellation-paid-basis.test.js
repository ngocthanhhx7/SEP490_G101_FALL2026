import { expect, jest, test } from '@jest/globals';
import { Types } from 'mongoose';

jest.unstable_mockModule('../../../src/models/finance-source.model.js', () => ({ financeSourceModels: () => ({}) }));
jest.unstable_mockModule('../../../src/models/pricing.model.js', () => ({ pricingModels: connection => ({ PricingPolicy: connection.pricingPolicy }) }));
jest.unstable_mockModule('../../../src/services/settlements/source-provisioning.js', () => ({ assertFinanceSourceStorage: async () => undefined }));
const { createBookingCancellationService } = await import('../../../src/services/booking-proposals/booking-cancellation.service.js');

const oid = n => new Types.ObjectId(n.toString(16).padStart(24, '0'));
const now = Date.parse('2026-11-27T12:00:00.000Z');
const hour = 3600000;

// GBR-17 example. Recreate the already-paid booking as a snapshot before each cancellation.
function cancellationFixture({ later }) {
  const bookingId = oid(100);
  const customerId = oid(101);
  const visits = [1,2,3,4,5].map(n => {
    const cancelled = n === 1 || (later && n === 3);
    const hoursUntil = n === 3 && !later ? 10 : 48 + n;
    return {
      _id: oid(n), bookingId, serviceId: oid(102), startAt: new Date(now+hoursUntil*hour),
      endAt: new Date(now+(hoursUntil+1)*hour), state: cancelled ? 'CANCELLED' : 'ASSIGNED',
      sitterId: oid(103),
      ...(cancelled ? { cancelledBy: n===1 ? oid(104) : customerId, cancellationReason: n===1 ? 'NO_ELIGIBLE_SITTER' : 'Customer cancelled' } : {}),
      snapshots: { baseVnd: 200000, employeeServiceNetVnd: 184300, discountVnd: 10000, pricingPolicyVersion: 1 }
    };
  });
  const booking = { _id: bookingId, customerId, paymentMode: 'PREPAY', paymentState: 'PAID',
    state: 'ASSIGNED', originalVisitCount: 5, visitIds: visits.map(v => v._id),
    checkoutSnapshot: { quote: { visitCount: 5, comboBps: 500, discountVnd: 50000 } } };
  const chain = rows => ({ sort: () => chain(rows), limit: () => chain(rows), toArray: async () => rows });
  const refunds = [{ amountVnd: 184300, state: 'RECORDED', visitId: oid(1) },
    ...(later ? [{ amountVnd: 118300, state: 'RECORDED', visitId: oid(3) }] : [])];
  const columns = {
    bookings: { findOne: async () => booking },
    visits: { find: () => chain(visits) },
    payments: { find: () => chain([{ state: 'VERIFIED', receiptMoney: { currency: 'VND', amountVnd: 921500 } }]) },
    refunds: { find: () => chain(refunds) }
  };
  const connection = { transaction: work => work({}), db: { collection: name => columns[name] },
    pricingPolicy: { findOne: () => ({ session: () => ({ lean: async () => ({ comboPerVisitBps: 100, comboMaxBps: 1000 }) }) }) } };
  const service = createBookingCancellationService({ connection, clock: () => now });
  const actor = { userId: String(customerId), roles: ['CUSTOMER'], state: 'ACTIVE' };
  return () => service.preview(actor, String(bookingId), { scope: 'VISIT', visitId: String(later ? oid(5) : oid(3)) });
}
test('BKG-CANCEL-01-SRS2243-THIRD applies the published refund after Staff cancelled a visit', async () => {
  const preview = await cancellationFixture({ later: false })();
  expect(preview).toMatchObject({ priorRefundedVnd: 184300, lateFeeTotalVnd: 60000,
    comboDiscountAdjustmentVnd: 6000, refundTotalVnd: 118300 });
});

test('BKG-CANCEL-01-SRS2243-FIFTH keeps the paid share fixed after two previous refunds', async () => {
  const preview = await cancellationFixture({ later: true })();
  expect(preview).toMatchObject({ priorRefundedVnd: 302600, lateFeeTotalVnd: 0,
    comboDiscountAdjustmentVnd: 4000, refundTotalVnd: 180300 });
});
