import { describe, expect, jest, test } from '@jest/globals';
import express from 'express';
import request from 'supertest';
import {
  FREE_CANCELLATION_HOURS,
  LATE_CANCELLATION_FEE_PERCENT,
  MAX_BOOKING_VISITS,
  PAYMENT_WINDOW_MINUTES
} from '../../src/constants/booking-policy.js';
import {
  LATE_CANCEL_FEE_BPS,
  LATE_CANCEL_WINDOW_MS
} from '../../src/services/booking-proposals/booking-cancellation.service.js';
import { PREPAY_WINDOW_MS } from '../../src/services/booking-proposals/checkout-snapshot.service.js';
import { createPublicServiceAreas } from '../../src/services/public-service-areas.service.js';

function fakeBookingPolicyConnection(row = null) {
  const query = {
    sort() { return this; },
    session() { return this; },
    maxTimeMS() { return this; },
    async lean() { return row; }
  };
  const model = { findOne: () => query };
  return {
    db: {},
    models: { SystemSettingVersion: model },
    model: () => model
  };
}

describe('public booking policy and service areas API', () => {
  test('operational constants match cancellation and payment service constants and public API response', async () => {
    const { publicServiceAreasModule } = await import('../../src/routes/public-service-areas.routes.js');
    expect(LATE_CANCEL_WINDOW_MS).toBe(FREE_CANCELLATION_HOURS * 60 * 60 * 1000);
    expect(LATE_CANCEL_FEE_BPS).toBe(LATE_CANCELLATION_FEE_PERCENT * 100);
    expect(PREPAY_WINDOW_MS).toBe(PAYMENT_WINDOW_MINUTES * 60000);

    const mod = publicServiceAreasModule({
      config: { auth: { enabled: true } },
      connection: fakeBookingPolicyConnection(),
      env: {}
    });
    const app = express();
    app.use(mod.mount, mod.router);
    const res = await request(app).get('/api/v1/service-areas/booking-policy').expect(200);
    expect(res.body.data).toEqual({
      noticeHours: 2,
      maxSpanDays: 30,
      maxVisits: MAX_BOOKING_VISITS,
      freeCancellationHours: FREE_CANCELLATION_HOURS,
      cancellationFeePercent: LATE_CANCELLATION_FEE_PERCENT,
      paymentWindowMinutes: PAYMENT_WINDOW_MINUTES
    });
  });

  test('changing shared policy constants changes both operational services and public booking-policy API', async () => {
    jest.resetModules();
    const baseConstants = await import('../../src/constants/booking-policy.js');
    jest.unstable_mockModule('../../src/constants/booking-policy.js', () => ({
      ...baseConstants,
      MAX_BOOKING_VISITS: 45,
      FREE_CANCELLATION_HOURS: 18,
      LATE_CANCELLATION_FEE_PERCENT: 25,
      PAYMENT_WINDOW_MINUTES: 12
    }));
    try {
      const { createBookingPolicyService } = await import('../../src/services/booking-proposals/booking-policy.service.js');
      const {
        LATE_CANCEL_WINDOW_MS: cancelMs,
        LATE_CANCEL_FEE_BPS: cancelBps
      } = await import('../../src/services/booking-proposals/booking-cancellation.service.js');
      const { PREPAY_WINDOW_MS: prepayMs } = await import('../../src/services/booking-proposals/checkout-snapshot.service.js');
      const { scheduleViolation } = await import('../../src/services/booking-change/booking-change-policy.js');

      const service = createBookingPolicyService({ connection: fakeBookingPolicyConnection() });
      const limits = await service.publicLimits();
      expect(limits).toEqual({
        noticeHours: 2,
        maxSpanDays: 30,
        maxVisits: 45,
        freeCancellationHours: 18,
        cancellationFeePercent: 25,
        paymentWindowMinutes: 12
      });
      expect(cancelMs).toBe(18 * 60 * 60 * 1000);
      expect(cancelBps).toBe(2500);
      expect(prepayMs).toBe(12 * 60000);

      const start = new Date('2026-12-10T02:00:00.000Z');
      const visits = Array.from({ length: 46 }, (_, index) => ({
        startAt: new Date(start.getTime() + index * 3600000),
        endAt: new Date(start.getTime() + (index + 1) * 3600000)
      }));
      expect(scheduleViolation(visits)).toMatchObject({
        code: 'MSG150',
        reasonCode: 'TOO_MANY_VISITS',
        message: 'Một lịch đặt có tối đa 45 buổi.'
      });

      const demoService = createBookingPolicyService({
        connection: fakeBookingPolicyConnection(),
        demoWindow: { noticeMinutes: 1, paymentWindowMinutes: 1 }
      });
      expect(await demoService.publicLimits()).toEqual({
        noticeHours: 2,
        noticeMinutes: 1,
        maxSpanDays: 30,
        maxVisits: 45,
        freeCancellationHours: 18,
        cancellationFeePercent: 25,
        paymentWindowMinutes: 1
      });
    } finally {
      jest.unstable_mockModule('../../src/constants/booking-policy.js', () => baseConstants);
      jest.resetModules();
    }
  });

  test('public service areas omit repeated boilerplate descriptions', async () => {
    const service = createPublicServiceAreas({
      enabled: true,
      areas: [
        { code: 'CITY_HANOI', level: 'CITY', label: 'Hà Nội' },
        { code: 'DISTRICT_HOAN_KIEM', level: 'DISTRICT', label: 'Khu vực Hoàn Kiếm' }
      ]
    });
    expect(await service.list()).toEqual({
      available: true,
      areas: [{ id: 'DISTRICT_HOAN_KIEM', name: 'Khu vực Hoàn Kiếm' }]
    });
  });
});
