import { describe, expect, jest, test } from '@jest/globals';
import { Types } from 'mongoose';
import {
  GROOMING_NO_SHOW_GRACE_MINUTES, GROOMING_NO_SHOW_LIMIT, GROOMING_NO_SHOW_WINDOW_MONTHS
} from '../../src/constants/grooming.js';
import {
  assertOnlineGroomingNoShowAllowed, countCustomerGroomingNoShows,
  getCustomerGroomingNoShowStatus, groomingNoShowBlockedMessage
} from '../../src/services/grooming/grooming-no-show.service.js';

const CUSTOMER_ID = 'a'.repeat(24);
const NOW = Date.parse('2026-12-03T03:00:00.000Z');

describe('GBR-40 grooming no-show constants and counter', () => {
  test('uses fixed policy constants (30 min grace, limit 2, 12 months window)', () => {
    expect(GROOMING_NO_SHOW_GRACE_MINUTES).toBe(30);
    expect(GROOMING_NO_SHOW_LIMIT).toBe(2);
    expect(GROOMING_NO_SHOW_WINDOW_MONTHS).toBe(12);
  });

  test('formats MSG160 with hotline and cleanly without hotline', () => {
    expect(groomingNoShowBlockedMessage('1900 1234'))
      .toBe('Bạn đã vắng mặt nhiều lần. Vui lòng gọi cửa hàng theo số 1900 1234 để đặt lịch tắm và cắt tỉa.');
    expect(groomingNoShowBlockedMessage(null))
      .toBe('Bạn đã vắng mặt nhiều lần. Vui lòng gọi cửa hàng để đặt lịch tắm và cắt tỉa.');
    expect(groomingNoShowBlockedMessage('   '))
      .toBe('Bạn đã vắng mặt nhiều lần. Vui lòng gọi cửa hàng để đặt lịch tắm và cắt tỉa.');
  });

  test('queries groomingappointments by status NO_SHOW and rolling 12-month noShow.at cutoff', async () => {
    const countDocuments = jest.fn(async () => 2);
    const connection = { db: { collection: jest.fn(() => ({ countDocuments })) } };
    const count = await countCustomerGroomingNoShows(connection, CUSTOMER_ID, { clock: () => NOW });
    expect(count).toBe(2);
    expect(connection.db.collection).toHaveBeenCalledWith('groomingappointments');
    expect(countDocuments).toHaveBeenCalledWith(
      {
        customerId: new Types.ObjectId(CUSTOMER_ID),
        status: 'NO_SHOW',
        counterProfileHidden: { $ne: true },
        'noShow.at': { $gte: new Date('2025-12-03T03:00:00.000Z') }
      },
      { session: null, maxTimeMS: 2000 }
    );
  });

  test('allows 2 no-shows and blocks at 3 no-shows with MSG160 error details', async () => {
    const allowConn = { db: { collection: () => ({ countDocuments: async () => 2 }) } };
    await expect(getCustomerGroomingNoShowStatus(allowConn, CUSTOMER_ID, { clock: () => NOW }))
      .resolves.toEqual({ count: 2, limit: 2, windowMonths: 12, blocked: false });
    await expect(assertOnlineGroomingNoShowAllowed(allowConn, CUSTOMER_ID, { clock: () => NOW, hotline: '024-7300-8899' }))
      .resolves.toMatchObject({ count: 2, blocked: false });

    const blockConn = { db: { collection: () => ({ countDocuments: async () => 3 }) } };
    await expect(assertOnlineGroomingNoShowAllowed(blockConn, CUSTOMER_ID, { clock: () => NOW, hotline: '024-7300-8899' }))
      .rejects.toMatchObject({
        status: 409,
        code: 'GROOMING_NO_SHOW_LIMIT_EXCEEDED',
        message: 'Bạn đã vắng mặt nhiều lần. Vui lòng gọi cửa hàng theo số 024-7300-8899 để đặt lịch tắm và cắt tỉa.',
        details: {
          messageCode: 'MSG160',
          noShowCount: 3,
          noShowLimit: 2,
          windowMonths: 12,
          hotline: '024-7300-8899'
        }
      });
  });
});
