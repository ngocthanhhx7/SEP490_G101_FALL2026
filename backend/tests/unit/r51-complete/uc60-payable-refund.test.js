import { describe, expect, it, jest } from '@jest/globals';
import { Types } from 'mongoose';
import { calculateGroomingPayable } from '../../../src/services/grooming/grooming-payable.service.js';
import { groomingPetRefundPrices, recordCounterGroomingRefunds } from '../../../src/services/grooming/grooming-refund.service.js';
import { maybeNotifyCustomerAllFinished } from '../../../src/services/grooming/grooming-ready-notification.service.js';
import { groomingCompleteHandBackInput, groomingHandBackUnpaidInput } from '../../../src/validators/grooming-staff.validator.js';

// R51 · UC-60. Expected results come from Report 3 (II.14.3, GBR-11/40/42/51/53).
const AT = new Date('2026-12-12T03:00:00Z');
const id = n => new Types.ObjectId(n.toString(16).padStart(24, '0'));
const pet = (over = {}) => ({ _id: id(1), status: 'READY', finalPriceVnd: 100000, ...over });

describe('GRM-PAY-01 calculateGroomingPayable', () => {
  const row = over => ({ status: 'CHECKED_IN', createdChannel: 'ONLINE', pets: [pet()], ...over });
  it('GRM-PAY-01-UTCID01 sums service prices, consented surcharge, pickup fee minus tier discount; tips excluded from debt', () => {
    expect(calculateGroomingPayable(row({ pets: [pet({ surchargeVnd: 30000, surchargeConsent: true }), pet({ _id: id(2), finalPriceVnd: 200000 })],
      tier: { discountBps: 500 }, pricing: { pickupFeeVnd: 40000 }, tips: [{ amountVnd: 50000 }] }))).toMatchObject({
      serviceSubtotalVnd: 300000, tierDiscountVnd: 15000, surchargeVnd: 30000, pickupFeeVnd: 40000,
      grossTotalVnd: 355000, tipVnd: 50000, remainingDueVnd: 355000 });
  });
  it('GRM-PAY-01-UTCID02 stopped or cancelled pets are not charged', () => {
    expect(calculateGroomingPayable(row({ pets: [pet(), pet({ status: 'STOPPED' }), pet({ status: 'CANCELLED_NO_CHARGE' })] })))
      .toMatchObject({ readyPetCount: 1, remainingDueVnd: 100000 });
  });
  it('GRM-PAY-01-UTCID03 zero due including pickup fee when no pet is ready', () => {
    expect(calculateGroomingPayable(row({ pets: [pet({ status: 'STOPPED' })], pricing: { pickupFeeVnd: 40000 } })))
      .toMatchObject({ valid: true, remainingDueVnd: 0 });
  });
  it('GRM-PAY-01-UTCID04 counter-prepaid appointment leaves only consented surcharge due', () => {
    expect(calculateGroomingPayable(row({ createdChannel: 'COUNTER', prepaid: { amountVnd: 140000 }, payment: { amountVnd: 140000 },
      pricing: { pickupFeeVnd: 40000 }, pets: [pet({ surchargeVnd: 30000, surchargeConsent: true })] })))
      .toMatchObject({ prepaidAppliedVnd: 140000, remainingDueVnd: 30000 });
  });
  it('GRM-PAY-01-UTCID05 unconsented surcharge is not charged', () => {
    expect(calculateGroomingPayable(row({ pets: [pet({ surchargeVnd: 30000, surchargeConsent: false })] })).remainingDueVnd).toBe(100000);
  });
  it('GRM-PAY-01-UTCID06 non-integer stored amount returns invalid instead of guessing', () => {
    expect(calculateGroomingPayable(row({ pets: [pet({ finalPriceVnd: 100000.5 })] }))).toMatchObject({ valid: false, remainingDueVnd: null });
  });
  it.each([[99999, 1], [100000, 0]])('GRM-PAY-01-UTCID07 after paying %d VND, remaining due is %d VND', (amountVnd, due) => {
    expect(calculateGroomingPayable(row({ shopPayments: [{ amountVnd }] })).remainingDueVnd).toBe(due);
  });
});

const counterDoc = (over = {}) => ({ _id: id(9), customerId: id(8), createdChannel: 'COUNTER', counterPaymentState: 'PAID',
  prepaid: { amountVnd: 140000 }, pricing: { tierDiscountVnd: 0, pickupFeeVnd: 40000, totalVnd: 140000 }, pets: [pet()], ...over });
function refundStore(prior = []) {
  const saved = [];
  return { saved, db: { collection: () => ({ find: () => ({ toArray: async () => prior }), insertOne: async row => { saved.push(row); } }) } };
}

describe('GRM-REF-01 groomingPetRefundPrices', () => {
  it('GRM-REF-01-UTCID01 allocates tier discount proportionally across pets matching total paid', () => {
    expect(groomingPetRefundPrices({ pets: [pet({ finalPriceVnd: 100000 }), pet({ finalPriceVnd: 200000 })],
      pricing: { tierDiscountVnd: 9000, pickupFeeVnd: 40000, totalVnd: 331000 } })).toEqual({ prices: [97000, 194000], pickupFee: 40000 });
  });
  it('GRM-REF-01-UTCID02 distributes indivisible 1 VND remainder evenly with exact sum', () => {
    const { prices } = groomingPetRefundPrices({ pets: [pet(), pet(), pet()], pricing: { tierDiscountVnd: 10000, totalVnd: 290000 } });
    expect(prices.reduce((sum, value) => sum + value, 0)).toBe(290000);
    expect(prices).toEqual([96666, 96667, 96667]);
  });
  it('GRM-REF-01-UTCID03 throws review error when stored total mismatches pet prices', () => {
    expect(() => groomingPetRefundPrices({ pets: [pet()], pricing: { tierDiscountVnd: 0, totalVnd: 99999 } }))
      .toThrow(expect.objectContaining({ status: 409, code: 'GROOMING_PRICE_REVIEW_REQUIRED' }));
  });
});

describe('GRM-REF-02 recordCounterGroomingRefunds', () => {
  const run = (doc, over = {}, prior) => {
    const store = refundStore(prior);
    return recordCounterGroomingRefunds({ db: store.db, doc, petIndices: [0], reason: 'Khách huỷ trước giờ hẹn', at: AT, ...over })
      .then(result => ({ result, saved: store.saved }));
  };
  it('GRM-REF-02-UTCID01 cancelling sole pet before pickup records full pet and pickup fee refund without approval', async () => {
    const { result, saved } = await run(counterDoc(), { refundPickupFee: true });
    expect(result.refundRecordedVnd).toBe(140000);
    expect(saved).toEqual([expect.objectContaining({ kind: 'PET', amountVnd: 100000, state: 'RECORDED' }),
      expect.objectContaining({ kind: 'PICKUP', amountVnd: 40000, state: 'RECORDED' })]);
  });
  it('GRM-REF-02-UTCID02 retains pickup fee when another pet remains active', async () => {
    const doc = counterDoc({ prepaid: { amountVnd: 240000 }, pricing: { pickupFeeVnd: 40000, totalVnd: 240000 }, pets: [pet(), pet({ _id: id(2) })] });
    expect((await run(doc)).result.refundRecordedVnd).toBe(100000);
  });
  it('GRM-REF-02-UTCID03 online unpaid appointment records no refund', async () => {
    const { result, saved } = await run(counterDoc({ createdChannel: 'ONLINE' }));
    expect(result).toEqual({ refundRecordedVnd: 0, refundIds: [] });
    expect(saved).toEqual([]);
  });
  it('GRM-REF-02-UTCID04 records refund when cumulative total equals prepaid amount', async () => {
    expect((await run(counterDoc(), {}, [{ amountVnd: 40000 }])).result.refundRecordedVnd).toBe(100000);
  });
  it('GRM-REF-02-UTCID05 rejects without saving when cumulative refund exceeds prepaid amount by 1 VND', async () => {
    const store = refundStore([{ amountVnd: 40001 }]);
    await expect(recordCounterGroomingRefunds({ db: store.db, doc: counterDoc(), petIndices: [0], at: AT }))
      .rejects.toMatchObject({ status: 409, code: 'REFUND_CAP_EXCEEDED' });
    expect(store.saved).toEqual([]);
  });
});

describe('GRM-READY-01 maybeNotifyCustomerAllFinished', () => {
  const run = async (doc, index = 0, upsertedCount = 1) => {
    const updateOne = jest.fn(async () => ({ upsertedCount }));
    const result = await maybeNotifyCustomerAllFinished({ db: { collection: () => ({ updateOne }) } }, { _id: id(9), customerId: id(8), code: 'GR-R51', ...doc }, index, AT);
    return { result, updateOne };
  };
  it('GRM-READY-01-UTCID01 notifies customer for shop pickup when last pet finishes', async () => {
    const { result, updateOne } = await run({ pets: [pet({ status: 'IN_PROGRESS' }), pet({ status: 'STOPPED' })] });
    expect(result).toEqual({ allFinished: true, customerNotified: true });
    expect(updateOne.mock.calls[0][1].$setOnInsert).toMatchObject({ recipientId: String(id(8)), message: expect.stringContaining('đến cửa hàng đón bé') });
  });
  it('GRM-READY-01-UTCID02 does not notify while another pet is still in progress', async () => {
    const { result, updateOne } = await run({ pets: [pet(), pet({ status: 'IN_PROGRESS' })] });
    expect(result).toEqual({ allFinished: false, customerNotified: false });
    expect(updateOne).not.toHaveBeenCalled();
  });
  it('GRM-READY-01-UTCID03 second invocation does not send duplicate notification', async () => {
    expect((await run({ pets: [pet()] }, 0, 0)).result).toEqual({ allFinished: true, customerNotified: false });
  });
  it('GRM-READY-01-UTCID04 pickup appointment notifies customer that shop will deliver pet home', async () => {
    const { updateOne } = await run({ pets: [pet()], pickup: { feeVnd: 40000 } });
    expect(updateOne.mock.calls[0][1].$setOnInsert.message).toContain('đưa bé về nhà');
  });
});

const invalid = field => expect.objectContaining({ status: 422, details: expect.objectContaining({ field }) });
const petIds = count => Array.from({ length: count }, (_, index) => String(id(index + 1)));
describe('GRM-IN-08 groomingCompleteHandBackInput', () => {
  it('GRM-IN-08-UTCID01 accepts expectedVersion and handedBackPetIds list', () => {
    expect(groomingCompleteHandBackInput({ expectedVersion: 3, handedBackPetIds: petIds(1) })).toEqual({ expectedVersion: 3, handedBackPetIds: petIds(1) });
  });
  it('GRM-IN-08-UTCID02 rejects malformed pet ID', () => {
    expect(() => groomingCompleteHandBackInput({ handedBackPetIds: ['sai-ma'] })).toThrow(invalid('handedBackPetIds'));
  });
  it('GRM-IN-08-UTCID03 rejects unexpected extra fields such as amountVnd', () => {
    expect(() => groomingCompleteHandBackInput({ expectedVersion: 0, amountVnd: 1 })).toThrow(expect.objectContaining({ status: 422 }));
  });
  it('GRM-IN-08-UTCID04 accepts 10 pet IDs and rejects 11 pet IDs', () => {
    expect(groomingCompleteHandBackInput({ handedBackPetIds: petIds(10) }).handedBackPetIds).toHaveLength(10);
    expect(() => groomingCompleteHandBackInput({ handedBackPetIds: petIds(11) })).toThrow(invalid('handedBackPetIds'));
  });
});
describe('GRM-IN-09 groomingHandBackUnpaidInput', () => {
  it('GRM-IN-09-UTCID01 trims whitespace from unpaid reason', () => {
    expect(groomingHandBackUnpaidInput({ reason: '  Khách quên ví  ', expectedVersion: 1 })).toEqual({ reason: 'Khách quên ví', expectedVersion: 1, handedBackPetIds: null });
  });
  it('GRM-IN-09-UTCID02 rejects missing reason', () => {
    expect(() => groomingHandBackUnpaidInput({ expectedVersion: 1 })).toThrow(invalid('reason'));
  });
  it('GRM-IN-09-UTCID03 accepts 1000-character reason and rejects 1001 characters', () => {
    expect(groomingHandBackUnpaidInput({ reason: 'a'.repeat(1000) }).reason).toHaveLength(1000);
    expect(() => groomingHandBackUnpaidInput({ reason: 'a'.repeat(1001) })).toThrow(invalid('reason'));
  });
});
