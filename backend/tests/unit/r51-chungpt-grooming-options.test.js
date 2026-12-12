import { afterEach, beforeEach, describe, expect, jest, it } from '@jest/globals';
import { createGroomingBookingController } from '../../src/controllers/grooming-booking.controller.js';
import { AppError } from '../../src/utils/app-error.js';

const now = '2026-11-18T10:00:00.000Z';

describe('GRM-CTL-01 - options', () => {
  let consoleSpies;
  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date(now));
    consoleSpies = ['log', 'info', 'warn', 'error', 'debug'].map(level => jest.spyOn(console, level).mockImplementation(() => {}));
  });
  afterEach(() => {
    try {
      for (const spy of consoleSpies) expect(spy).not.toHaveBeenCalled();
    } finally {
      jest.restoreAllMocks();
      jest.useRealTimers();
    }
  });
  const cases = [
    ["GRM-CTL-01-UTCID01", "N", "maps request and preserves service DTO", {}],
    ["GRM-CTL-01-UTCID02", "B", "preserves empty services and questions unchanged", {"data": {"services": [], "questions": []}}],
    ["GRM-CTL-01-UTCID03", "A", "preserves null service result", {"data": null}],
    ["GRM-CTL-01-UTCID04", "A", "preserves undefined service result at json boundary", {"noData": true}],
    ["GRM-CTL-01-UTCID05", "A", "passes missing auth and propagates service forbidden error", {"noAuth": true, "error": [403, "FORBIDDEN", "Customer required"]}],
    ["GRM-CTL-01-UTCID06", "A", "passes null auth to service without defaulting", {"nullAuth": true, "error": [403, "FORBIDDEN", "Customer required"]}],
    ["GRM-CTL-01-UTCID07", "A", "propagates synchronous service Error unchanged", {"sync": true, "error": "offline"}],
    ["GRM-CTL-01-UTCID08", "A", "propagates rejected service Promise unchanged", {"error": "offline"}],
    ["GRM-CTL-01-UTCID09", "A", "maps duplicate key to 409 VERSION_CONFLICT", {"raw": {"code": 11000}, "mapped": [409, "VERSION_CONFLICT", "Record already exists"]}],
    ["GRM-CTL-01-UTCID10", "A", "maps ValidationError to 422 VALIDATION_FAILED", {"raw": {"name": "ValidationError"}, "mapped": [422, "VALIDATION_FAILED", "Data does not match the schema"]}],
    ["GRM-CTL-01-UTCID11", "A", "maps StrictModeError to 422 VALIDATION_FAILED", {"raw": {"name": "StrictModeError"}, "mapped": [422, "VALIDATION_FAILED", "Data does not match the schema"]}],
    ["GRM-CTL-01-UTCID12", "N", "waits for service before sending HTTP response", {"deferred": true}],
    ["GRM-CTL-01-UTCID13", "N", "does not fabricate missing correlation ID", {"noRequestId": true}],
    ["GRM-CTL-01-UTCID14", "N", "preserves synchronously returned service DTO", {"syncResult": true}],
    ["GRM-CTL-01-UTCID15", "A", "preserves domain error status code message and details", {"error": [404, "RESOURCE_NOT_FOUND", "Owned pet unavailable"]}]
  ];

  it.each(cases)('%s [%s] - %s', async (_utc, _type, _title, scenario) => {
    const auth = Object.freeze({ userId: 'customer-1', state: 'ACTIVE', roles: ['CUSTOMER'] });
    const req = { auth, requestId: 'controller-test' };
    if (scenario.noAuth) delete req.auth;
    if (scenario.nullAuth) req.auth = null;
    if (scenario.nullBody) req.body = null;
    if (scenario.noRequestId) delete req.requestId;

    // Unused request fields must never influence this service call.
    for (const field of ["params", "query", "headers", "body"]) {
      Object.defineProperty(req, field, { get() { throw new Error(`Unexpected ${field} access`); } });
    }
    const dto = {
      shop: { address: 'Test shop', hotline: null },
      window: { slotMinutes: 60, firstDate: '2026-11-18', lastDate: '2026-11-24', minLeadMinutes: 60 },
      services: [{ id: 'abcdef0123456789abcdef02', code: 'BATH', name: 'Bath', durationMinutes: 60, fromPriceVnd: 100000, species: ['DOG'], bookable: true }],
      pickupMapEnabled: false,
      groomingPaymentOutstanding: false,
      noShowLimitExceeded: false,
      noShowCount: 0,
      noShowLimit: 2,
      noShowWindowMonths: 12,
      questions: [{ code: 'biteOrScratch', text: 'Does the pet bite or scratch?', answers: [['NO', 'No'], ['YES', 'Yes']], blocking: ['YES'] }]
    };
    const data = scenario.noData ? undefined : Object.hasOwn(scenario, 'data') ? scenario.data : dto;
    const beforeData = globalThis.structuredClone(data);

    const error = scenario.raw ? Object.assign(new Error('private database detail'), scenario.raw)
      : Array.isArray(scenario.error) ? new AppError(...scenario.error, { reason: 'synthetic' }) : new Error(scenario.error ?? 'unused');
    const port = jest.fn().mockResolvedValue(data);
    if (scenario.syncResult) port.mockReturnValue(data);
    let resolve;
    if (scenario.deferred) port.mockReturnValue(new Promise(done => { resolve = done; }));
    if (scenario.error || scenario.raw) {
      if (scenario.sync) port.mockImplementation(() => { throw error; });
      else port.mockRejectedValue(error);
    }
    const controller = createGroomingBookingController({ options: port });
    const res = { status: jest.fn().mockReturnThis(), json: jest.fn().mockReturnThis() };

    const pending = controller.options(req, res);

    expect(port.mock.calls).toEqual([[req.auth]]);
    expect(port.mock.calls[0][0]).toBe(req.auth);


    if (scenario.error || scenario.raw) {
      if (scenario.mapped) {
        const [status, code, message] = scenario.mapped;
        await expect(pending).rejects.toMatchObject({ name: 'AppError', status, code, message, details: {} });
      } else await expect(pending).rejects.toBe(error);
      expect(res.status).not.toHaveBeenCalled();
      expect(res.json).not.toHaveBeenCalled();
      return;
    }
    if (scenario.deferred) {
      expect(res.status).not.toHaveBeenCalled();
      expect(res.json).not.toHaveBeenCalled();
      resolve(data);
    }
    await expect(pending).resolves.toBe(res);
    expect(res.status.mock.calls).toEqual([[200]]);
    expect(res.json.mock.calls).toEqual([[{ data, meta: { schemaVersion: 1, serverNow: now, correlationId: req.requestId } }]]);
    expect(res.json.mock.calls[0][0].data).toBe(data);
    expect(data).toEqual(beforeData);
    expect(res.status.mock.invocationCallOrder[0]).toBeLessThan(res.json.mock.invocationCallOrder[0]);
  });
});
