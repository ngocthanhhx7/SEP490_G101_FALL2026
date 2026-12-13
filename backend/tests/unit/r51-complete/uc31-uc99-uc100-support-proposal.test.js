import { describe, expect, it, jest } from '@jest/globals';
import { validateChat, validateDirectory } from '../../../src/validators/storefront-support.validator.js';
import { validateContactInput } from '../../../src/validators/contact.validator.js';
import { createDirectedSitterProposalService } from '../../../src/services/directed-proposal.service.js';
import { startProductPickupExpiryWorker } from '../../../src/jobs/product-pickup-expiry.job.js';

// R51 · Report 5.1 · UC-99, UC-100, Contact (GBR-56), the customer's side of a pet sitter proposal (UC-31, GBR-32)
// and the schedule of JOB-04. Expected results: Report 3. All names, numbers and links are made up.
const errorOf = run => { try { run(); return null; } catch (error) { return error; } };
const fieldsOf = run => Object.keys(errorOf(run)?.details?.fieldErrors ?? errorOf(run)?.fieldErrors ?? {});

describe('SHOP-INFO-IN-01 validateDirectory', () => {
  const branch = (over = {}) => ({ name: 'Cửa hàng giả lập 1', address: 'Số 1 đường Giả Lập, Hà Nội', hours: '08:00 – 20:00', mapUrl: 'https://maps.app.goo.gl/gialap', ...over });
  const body = (over = {}) => ({ expectedVersion: 0, contacts: { phone: '024 0000 0000', email: 'hotro@example.test', zalo: 'https://zalo.me/gialap' }, branches: [branch()], ...over });
  it('SHOP-INFO-IN-01-UTCID01 accepts phone, email, link, and one branch while allowing blank optional fields', () => {
    expect(validateDirectory(body())).toMatchObject({ contacts: { phone: '024 0000 0000', email: 'hotro@example.test', facebook: '' }, branches: [{ name: 'Cửa hàng giả lập 1' }] });
  });
  it('SHOP-INFO-IN-01-UTCID02 7-digit phone and malformed email report errors on exact fields', () => {
    expect(fieldsOf(() => validateDirectory(body({ contacts: { phone: '0240000' } })))).toEqual(['contacts.phone']);
    expect(fieldsOf(() => validateDirectory(body({ contacts: { email: 'hotro@' } })))).toEqual(['contacts.email']);
  });
  it.each(['http://zalo.me/gialap', 'https://example.test/gialap', 'https://zalo.me/'])('SHOP-INFO-IN-01-UTCID03 insecure, wrong-host, or pathless Zalo link (%s) is rejected', zalo => {
    expect(fieldsOf(() => validateDirectory(body({ contacts: { zalo } })))).toEqual(['contacts.zalo']);
  });
  it('SHOP-INFO-IN-01-UTCID04 rejects blank branch name or duplicate branch names', () => {
    expect(fieldsOf(() => validateDirectory(body({ branches: [branch({ name: ' ' })] })))).toEqual(['branches.0.name']);
    expect(fieldsOf(() => validateDirectory(body({ branches: [branch(), branch({ name: 'CỬA HÀNG GIẢ LẬP 1' })] })))).toEqual(['branches']);
  });
  it('SHOP-INFO-IN-01-UTCID05 accepts up to 12 branches and 8-15 digit phone; rejects 13 branches or 16 digits', () => {
    const shops = count => Array.from({ length: count }, (_, index) => branch({ name: `Cửa hàng ${index + 1}` }));
    expect(validateDirectory(body({ branches: shops(12) })).branches).toHaveLength(12);
    expect(fieldsOf(() => validateDirectory(body({ branches: shops(13) })))).toEqual(['branches']);
    for (const digits of [8, 15]) expect(validateDirectory(body({ contacts: { phone: '0'.repeat(digits) } })).contacts.phone).toHaveLength(digits);
    expect(fieldsOf(() => validateDirectory(body({ contacts: { phone: '0'.repeat(16) } })))).toEqual(['contacts.phone']);
  });
});

describe('CHAT-IN-01 validateChat', () => {
  it('CHAT-IN-01-UTCID01 accepts question and disables AI when consent is not opted in', () => {
    expect(validateChat({ message: ' Đặt lịch tắm thế nào? ' })).toEqual({ message: 'Đặt lịch tắm thế nào?', previousTopic: undefined, useAi: false });
    expect(validateChat({ message: 'Đặt lịch', useAi: true }).useAi).toBe(true);
  });
  it.each(['', '   ', undefined])('CHAT-IN-01-UTCID02 blank question (%s) is rejected', message => {
    expect(fieldsOf(() => validateChat({ message }))).toEqual(['message']);
  });
  it('CHAT-IN-01-UTCID03 accepts 500 characters and rejects 501 characters', () => {
    expect(validateChat({ message: 'a'.repeat(500) }).message).toHaveLength(500);
    expect(fieldsOf(() => validateChat({ message: 'a'.repeat(501) }))).toEqual(['message']);
  });
});

describe('DIR-PROP-01 previewProposal, DIR-PROP-02 getProposal', () => {
  const NOW = Date.parse('2026-12-14T03:00:00Z');
  const customer = { userId: 'khach-1', roles: ['CUSTOMER'], state: 'ACTIVE' };
  const slot = { startAt: '2026-12-16T02:00:00.000Z', endAt: '2026-12-16T03:00:00.000Z' }, other = { startAt: '2026-12-17T02:00:00.000Z', endAt: '2026-12-17T03:00:00.000Z' };
  const proposal = (over = {}) => ({ id: 'dx-1', bookingId: 'lich-1', visitId: 'buoi-1', sitterId: 'nguoi-2', customerId: 'khach-1', state: 'PENDING_CUSTOMER_CONFIRMATION', version: 0, slots: [slot], expiresAt: new Date(NOW + 60000).toISOString(), ...over });
  const subject = ({ stored = proposal(), slots = [slot], context = { paymentState: 'PAID', paymentRequired: true, priceSnapshot: { amountVnd: 200000, serviceName: 'Chăm sóc tại nhà' } } } = {}) => {
    const write = jest.fn();
    return { write, service: createDirectedSitterProposalService({ clock: () => NOW,
      availabilityRepository: { findAvailableSlots: async () => ({ slots, availabilityVersion: 4 }) },
      proposalRepository: { findByIdempotency: async () => null, createPending: write, confirmAndCreateOffer: write, findOwned: async ({ customerId }) => (customerId === 'khach-1' ? stored : null) },
      bookingRepository: { getDirectedContext: async ({ customerId }) => (customerId === 'khach-1' ? context : null) } }) };
  };
  const ask = (service, over = {}) => service.previewProposal({ actor: customer, bookingId: 'lich-1', visitId: 'buoi-1', sitterId: 'nguoi-2', ...over });

  it('DIR-PROP-01-UTCID01 previews available sitter slots and price without persisting anything', async () => {
    const { service, write } = subject({ slots: [slot, other] });
    await expect(ask(service, { slots: [slot] })).resolves.toMatchObject({ slots: [slot], priceSnapshot: { amountVnd: 200000 }, paymentState: 'PAID' });
    expect(write).not.toHaveBeenCalled();
  });
  it('DIR-PROP-01-UTCID02 rejects unauthenticated user, another customer, and non-customer role', async () => {
    const { service } = subject();
    await expect(ask(service, { actor: null })).rejects.toMatchObject({ status: 401 });
    await expect(ask(service, { actor: { ...customer, userId: 'khach-2' } })).rejects.toMatchObject({ status: 404 });
    await expect(ask(service, { actor: { ...customer, roles: ['STAFF'] } })).rejects.toMatchObject({ status: 403 });
  });
  it('DIR-PROP-01-UTCID03 returns empty slots when sitter is unavailable for requested slot', async () => {
    await expect(ask(subject({ slots: [other] }).service, { slots: [slot] })).resolves.toMatchObject({ slots: [] });
  });

  it('DIR-PROP-02-UTCID01 customer can view proposal awaiting their confirmation', async () => {
    await expect(subject().service.getProposal({ actor: customer, proposalId: 'dx-1' })).resolves.toMatchObject({ id: 'dx-1', state: 'PENDING_CUSTOMER_CONFIRMATION', slots: [slot] });
  });
  it('DIR-PROP-02-UTCID02 another customer cannot view the proposal', async () => {
    await expect(subject().service.getProposal({ actor: { ...customer, userId: 'khach-2' }, proposalId: 'dx-1' })).rejects.toMatchObject({ status: 404 });
  });
  it('DIR-PROP-02-UTCID03 stays pending 1 ms before expiry and shows EXPIRED at exact expiry', async () => {
    const at = ms => subject({ stored: proposal({ expiresAt: new Date(NOW + ms).toISOString() }) }).service.getProposal({ actor: customer, proposalId: 'dx-1' });
    expect([(await at(1)).state, (await at(0)).state]).toEqual(['PENDING_CUSTOMER_CONFIRMATION', 'EXPIRED']);
  });
});

describe('CONTACT-MSG-IN-01 validateContactInput (Contact, GBR-56)', () => {
  const form = (over = {}) => ({ name: 'Khách giả lập', phone: '', topic: 'BOOKING', email: 'khach@example.test', message: 'Tôi muốn hỏi giờ mở cửa.', consent: true, ...over });
  it('CONTACT-MSG-IN-01-UTCID01 accepts valid name, email, message, and consent', () => {
    expect(validateContactInput(form())).toMatchObject({ name: 'Khách giả lập', email: 'khach@example.test', message: 'Tôi muốn hỏi giờ mở cửa.' });
  });
  it.each([['missing name', { name: ' ' }], ['invalid email', { email: 'khach@' }], ['consent not given', { consent: false }]])('CONTACT-MSG-IN-01-UTCID02 rejects submission with %s', (_title, over) => {
    expect(errorOf(() => validateContactInput(form(over)))).toMatchObject({ status: 422 });
  });
  it('CONTACT-MSG-IN-01-UTCID03 accepts 10 and 3000 characters; rejects 9 and 3001 characters', () => {
    for (const length of [10, 3000]) expect(validateContactInput(form({ message: 'a'.repeat(length) })).message).toHaveLength(length);
    for (const length of [9, 3001]) expect(errorOf(() => validateContactInput(form({ message: 'a'.repeat(length) })))).toMatchObject({ status: 422 });
  });
});

describe('ORDER-EXP-JOB-01 startProductPickupExpiryWorker (JOB-04)', () => {
  const FIVE_MINUTES = 300000;
  const start = runBatch => { jest.useFakeTimers(); const logger = jest.fn(); return { logger, worker: startProductPickupExpiryWorker({ enabled: true, logger, createService: () => ({ runBatch }) }) }; };
  it('ORDER-EXP-JOB-01-UTCID01 runs batch every 5 minutes', async () => {
    const runBatch = jest.fn(async () => ({ cancelled: 1, delivered: 0, failed: 0 })), { worker } = start(runBatch);
    try { await jest.advanceTimersByTimeAsync(2 * FIVE_MINUTES); expect(runBatch).toHaveBeenCalledTimes(2); } finally { await worker.stop(); jest.useRealTimers(); }
  });
  it('ORDER-EXP-JOB-01-UTCID02 failed run logs error without stopping subsequent runs', async () => {
    const runBatch = jest.fn().mockRejectedValueOnce(new Error('synthetic')).mockResolvedValue({ cancelled: 0, delivered: 0, failed: 0 }), { worker, logger } = start(runBatch);
    try { await jest.advanceTimersByTimeAsync(2 * FIVE_MINUTES); expect(runBatch).toHaveBeenCalledTimes(2); expect(logger).toHaveBeenCalledWith({ event: 'product_pickup_expiry_failed' }); } finally { await worker.stop(); jest.useRealTimers(); }
  });
  it('ORDER-EXP-JOB-01-UTCID03 does not trigger before 5 minutes and triggers at exact 5 minutes', async () => {
    const runBatch = jest.fn(async () => ({ cancelled: 0, delivered: 0, failed: 0 })), { worker } = start(runBatch);
    try {
      await jest.advanceTimersByTimeAsync(FIVE_MINUTES - 1); expect(runBatch).not.toHaveBeenCalled();
      await jest.advanceTimersByTimeAsync(1); expect(runBatch).toHaveBeenCalledTimes(1);
    } finally { await worker.stop(); jest.useRealTimers(); }
  });
});
