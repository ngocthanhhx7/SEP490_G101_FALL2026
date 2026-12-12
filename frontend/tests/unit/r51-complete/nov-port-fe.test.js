import { describe, expect, it, jest } from '@jest/globals';
import { createEmployeeSchedulingApi } from '../../../src/services/employee-scheduling-api.js';
import { createBookingChangeApi } from '../../../src/services/booking-change-api.js';
import { createStaffBookingChangeApi } from '../../../src/services/staff-booking-change-api.js';
import { createServiceWorkflowApi } from '../../../src/services/service-workflow-api.js';
import { createNotificationsApi } from '../../../src/services/notifications-api.js';
import { bookingChangeError } from '../../../src/utils/booking-change-format.js';

const BOOKING_ID = '555555555555555555555555';
const VISIT_ID = '666666666666666666666666';
const SERVICE_ID = '777777777777777777777777';
const CHANGE_ID = '888888888888888888888888';
const NOTIFICATION_ID = 'a'.repeat(64);
const STAMP = '2027-01-13T02:00:00.000Z';
const IDEMPOTENCY_KEY = 'synthetic-fe-key-0001';
const API_CONFIG = { getCsrfToken: () => 'synthetic-csrf' };

function mockJsonResponse(status, payload) {
  return {
    status,
    ok: status < 400,
    json: async () => ({ ...payload, meta: { schemaVersion: 1 } })
  };
}

async function withMockFetch(response, run) {
  const previous = globalThis.fetch;
  const mocked = jest.fn().mockResolvedValue(response);
  globalThis.fetch = mocked;
  try {
    await run(mocked);
  } finally {
    if (previous === undefined) delete globalThis.fetch;
    else globalThis.fetch = previous;
  }
}

const sampleChangeRequestDto = {
  id: CHANGE_ID,
  bookingId: BOOKING_ID,
  state: 'PENDING',
  scope: 'VISIT',
  version: 0,
  sentAt: STAMP,
  expiresAt: STAMP,
  serverNow: STAMP,
  items: [{
    visitId: VISIT_ID,
    oldStartAt: STAMP,
    oldEndAt: STAMP,
    newStartAt: STAMP,
    newEndAt: STAMP
  }]
};

const sampleOptionsDto = {
  bookingId: BOOKING_ID,
  serverNow: STAMP,
  canChangeBooking: true,
  slotNumbers: [1],
  visits: []
};

describe('November port - Frontend APIs & Formatters (HaiDV, NhatNHA, DatDT)', () => {
  describe('M136-FE-employee-scheduling-api (HaiDV)', () => {
    function makeAssignedVisitFixture() {
      const response = {
        data: {
          visitId: VISIT_ID,
          state: 'ASSIGNED',
          startAt: '2027-01-11T01:00:00Z',
          endAt: '2027-01-11T02:00:00Z'
        },
        status: 200
      };
      const request = jest.fn(async () => response);
      return {
        request,
        response,
        target: createEmployeeSchedulingApi(request).assignedVisitSummary
      };
    }

    it('FE-EMP-01-UTCID01 sends GET assigned-summary request and returns transport response', async () => {
      const f = makeAssignedVisitFixture();
      const result = await f.target(VISIT_ID);
      expect(f.request).toHaveBeenCalledWith(`/visits/${VISIT_ID}/assigned-summary`, {
        signal: undefined
      });
      expect(result).toBe(f.response);
    });

    it('FE-EMP-01-UTCID02 propagates 403 FORBIDDEN transport error unchanged', async () => {
      const f = makeAssignedVisitFixture();
      const error = { status: 403, code: 'FORBIDDEN' };
      f.request.mockRejectedValue(error);
      await expect(f.target(VISIT_ID)).rejects.toBe(error);
    });
  });

  describe('M161-FE-booking-change-api (HaiDV)', () => {
    it('FE-BCH-01-UTCID01 fetches booking change options with GET and returns validated data', async () => {
      await withMockFetch(mockJsonResponse(200, { data: sampleOptionsDto }), async (mocked) => {
        const result = await createBookingChangeApi(API_CONFIG).options(BOOKING_ID);
        expect(result).toMatchObject({ status: 200, data: sampleOptionsDto });
        expect(mocked).toHaveBeenCalledTimes(1);
        expect(mocked).toHaveBeenCalledWith(
          `/api/v1/bookings/${BOOKING_ID}/change-options`,
          expect.objectContaining({ method: 'GET' })
        );
      });
    });

    it('FE-BCH-01-UTCID02 preserves 403 FORBIDDEN backend error on change options request', async () => {
      await withMockFetch(mockJsonResponse(403, { error: { code: 'FORBIDDEN' } }), async (mocked) => {
        await expect(createBookingChangeApi(API_CONFIG).options(BOOKING_ID)).rejects.toMatchObject({
          status: 403,
          code: 'FORBIDDEN'
        });
        expect(mocked).toHaveBeenCalledTimes(1);
        expect(mocked).toHaveBeenCalledWith(
          `/api/v1/bookings/${BOOKING_ID}/change-options`,
          expect.objectContaining({ method: 'GET' })
        );
      });
    });
  });

  describe('M164-FE-staff-booking-change-api (HaiDV & DatDT)', () => {
    const staffPath = '/api/v1/staff/booking-change-requests';

    it('FE-BCH-STAFF-01-UTCID01 lists staff booking change requests with default limit=20', async () => {
      const payload = { items: [sampleChangeRequestDto], nextCursor: null };
      await withMockFetch(mockJsonResponse(200, { data: payload }), async (mocked) => {
        const result = await createStaffBookingChangeApi(API_CONFIG).list();
        expect(result).toMatchObject({ status: 200, data: payload });
        expect(mocked).toHaveBeenCalledTimes(1);
        expect(mocked).toHaveBeenCalledWith(
          `${staffPath}?limit=20`,
          expect.objectContaining({ method: 'GET' })
        );
      });
    });

    it('FE-BCH-STAFF-01-UTCID02 preserves 403 FORBIDDEN error when listing change requests', async () => {
      await withMockFetch(mockJsonResponse(403, { error: { code: 'FORBIDDEN' } }), async (mocked) => {
        await expect(createStaffBookingChangeApi(API_CONFIG).list()).rejects.toMatchObject({
          status: 403,
          code: 'FORBIDDEN'
        });
        expect(mocked).toHaveBeenCalledTimes(1);
        expect(mocked).toHaveBeenCalledWith(
          `${staffPath}?limit=20`,
          expect.objectContaining({ method: 'GET' })
        );
      });
    });

    it('FE-BCH-STAFF-02-UTCID01 fetches booking change detail by id with GET', async () => {
      await withMockFetch(mockJsonResponse(200, { data: sampleChangeRequestDto }), async (mocked) => {
        const result = await createStaffBookingChangeApi(API_CONFIG).detail(CHANGE_ID);
        expect(result).toMatchObject({ status: 200, data: sampleChangeRequestDto });
        expect(mocked).toHaveBeenCalledTimes(1);
        expect(mocked).toHaveBeenCalledWith(
          `${staffPath}/${CHANGE_ID}`,
          expect.objectContaining({ method: 'GET' })
        );
      });
    });

    it('FE-BCH-STAFF-02-UTCID02 preserves 403 FORBIDDEN error when reading change request detail', async () => {
      await withMockFetch(mockJsonResponse(403, { error: { code: 'FORBIDDEN' } }), async (mocked) => {
        await expect(createStaffBookingChangeApi(API_CONFIG).detail(CHANGE_ID)).rejects.toMatchObject({
          status: 403,
          code: 'FORBIDDEN'
        });
        expect(mocked).toHaveBeenCalledTimes(1);
        expect(mocked).toHaveBeenCalledWith(
          `${staffPath}/${CHANGE_ID}`,
          expect.objectContaining({ method: 'GET' })
        );
      });
    });
  });

  describe('M163-FE-service-workflow-api (NhatNHA)', () => {
    const draftBody = {
      expectedVersion: 0,
      definition: { title: 'Checklist thử', steps: [] }
    };

    it('FE-WF-02-UTCID01 sends PUT draft workflow with body and idempotencyKey and returns response', async () => {
      const response = { data: { serviceId: SERVICE_ID, revision: 1 }, status: 200 };
      const request = jest.fn().mockResolvedValue(response);
      const result = await createServiceWorkflowApi(request).template(
        SERVICE_ID,
        'draft',
        draftBody,
        IDEMPOTENCY_KEY
      );
      expect(result).toBe(response);
      expect(request).toHaveBeenCalledTimes(1);
      expect(request).toHaveBeenCalledWith(`/services/admin/${SERVICE_ID}/workflow/draft`, {
        method: 'PUT',
        body: draftBody,
        idempotencyKey: IDEMPOTENCY_KEY
      });
    });

    it('FE-WF-02-UTCID02 propagates 403 FORBIDDEN error when saving draft workflow', async () => {
      const error = { status: 403, code: 'FORBIDDEN' };
      const request = jest.fn().mockRejectedValue(error);
      await expect(
        createServiceWorkflowApi(request).template(SERVICE_ID, 'draft', draftBody, IDEMPOTENCY_KEY)
      ).rejects.toBe(error);
      expect(request).toHaveBeenCalledTimes(1);
      expect(request).toHaveBeenCalledWith(`/services/admin/${SERVICE_ID}/workflow/draft`, {
        method: 'PUT',
        body: draftBody,
        idempotencyKey: IDEMPOTENCY_KEY
      });
    });
  });

  describe('M165-FE-booking-change-format (NhatNHA)', () => {
    it('FE-BCH-FMT-07-UTCID01 includes 24-hour old start and 2-hour new start lead times for MSG54', () => {
      const message = bookingChangeError({ code: 'MSG54' });
      expect(message).toContain('24 giờ');
      expect(message).toMatch(/(?:^|\D)2\s/);
    });

    it('FE-BCH-FMT-07-UTCID02 explains the single rescheduling limit for MSG55', () => {
      expect(bookingChangeError({ code: 'MSG55' })).toContain('một lần');
    });

    it('FE-BCH-FMT-07-UTCID03 includes the conflicting pet name for MSG68', () => {
      expect(bookingChangeError({ code: 'MSG68', pet: 'Mèo thử' })).toContain('Mèo thử');
    });

    it('FE-BCH-FMT-07-UTCID04 explains that a duplicate pending request exists for MSG149', () => {
      expect(bookingChangeError({ code: 'MSG149' })).toContain('đang chờ');
    });
  });

  describe('M162-FE-notifications-api (DatDT)', () => {
    it('FE-NOT-01-UTCID01 resolves notification intent via GET and returns transport response', async () => {
      const response = { data: { to: `/account/bookings/${BOOKING_ID}` }, status: 200 };
      const request = jest.fn().mockResolvedValue(response);
      const actual = await createNotificationsApi({ request }).resolveIntent(NOTIFICATION_ID);
      expect(actual).toBe(response);
      const [path, options] = request.mock.calls[0];
      expect(path).toBe(`/notifications/${NOTIFICATION_ID}/intent`);
      expect(options.method ?? 'GET').toBe('GET');
    });

    it('FE-NOT-01-UTCID02 propagates 403 FORBIDDEN error on notification intent resolution', async () => {
      const error = { code: 'FORBIDDEN', status: 403 };
      const request = jest.fn().mockRejectedValue(error);
      await expect(
        createNotificationsApi({ request }).resolveIntent(NOTIFICATION_ID)
      ).rejects.toBe(error);
    });
  });
});
