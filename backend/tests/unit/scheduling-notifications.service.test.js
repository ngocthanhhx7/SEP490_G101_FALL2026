import { describe, expect, test } from '@jest/globals';
import { Types } from 'mongoose';
import { createSchedulingNotifications } from '../../src/services/notifications/scheduling-notifications.service.js';

function createMemoryStore({ visits = [], bookings = [], offers = [], serviceareas = [], users = [] } = {}) {
  const notifications = new Map();
  const byId = rows => new Map(rows.map(row => [String(row._id), row]));
  const visitMap = byId(visits);
  const bookingMap = byId(bookings);
  const offerMap = byId(offers);
  const areaMap = byId(serviceareas);
  const userList = users;

  const col = name => {
    if (name === 'visits') {
      return {
        findOne: async query => visitMap.get(String(query._id)) ?? null
      };
    }
    if (name === 'bookings') {
      return {
        findOne: async query => bookingMap.get(String(query._id)) ?? null
      };
    }
    if (name === 'employeevisitoffers') {
      return {
        findOne: async query => offerMap.get(String(query._id)) ?? null
      };
    }
    if (name === 'serviceareas') {
      return {
        findOne: async query => areaMap.get(String(query._id)) ?? null
      };
    }
    if (name === 'users') {
      return {
        findOne: async query => userList.find(user => String(user._id) === String(query._id)) ?? null,
        find: (query = {}) => ({
          toArray: async () => {
            if (query.synthetic === true) return userList.filter(user => user.synthetic === true);
            const roles = query.roles?.$in ?? null;
            return userList.filter(user => (!roles || user.roles?.some(role => roles.includes(role))));
          }
        })
      };
    }
    if (name === 'notifications') {
      return {
        updateOne: async (filter, update) => {
          if (!notifications.has(filter._id)) {
            notifications.set(filter._id, { _id: filter._id, ...update.$setOnInsert });
          }
        }
      };
    }
    throw new Error(`Unexpected collection: ${name}`);
  };

  return {
    col,
    allNotifications: () => [...notifications.values()]
  };
}

describe('scheduling-notifications message details (MSG23, MSG56, MSG57)', () => {
  const visitId = new Types.ObjectId();
  const bookingId = new Types.ObjectId();
  const customerId = new Types.ObjectId();
  const sitterId = new Types.ObjectId();
  const staffId = new Types.ObjectId();
  const now = Date.parse('2026-12-13T11:30:00Z');

  test('OfferCreated (MSG23) formats same-day deadline in Asia/Ho_Chi_Minh with service area label', async () => {
    const offerId = new Types.ObjectId();
    const store = createMemoryStore({
      visits: [{
        _id: visitId,
        bookingId,
        customerId,
        areaCode: 'DISTRICT_CAU_GIAY',
        // 2026-12-18T18:00:00Z -> 01:00 19/12/2026 ICT
        startAt: new Date('2026-12-18T18:00:00Z'),
        endAt: new Date('2026-12-18T19:00:00Z')
      }],
      bookings: [{ _id: bookingId, customerId }],
      offers: [{
        _id: offerId,
        visitId,
        sitterId: String(sitterId),
        // 2026-12-18T17:30:00Z -> 00:30 19/12/2026 ICT (same Vietnam day as visit)
        deadline: new Date('2026-12-18T17:30:00Z')
      }],
      serviceareas: [{ _id: 'DISTRICT_CAU_GIAY', label: 'Khu vực Cầu Giấy' }]
    });

    const notifications = createSchedulingNotifications({ col: store.col, clock: () => now });
    await notifications.publish({
      type: 'OfferCreated',
      visitId: String(visitId),
      offerId: String(offerId),
      sitterId: String(sitterId)
    });

    const notice = store.allNotifications().find(row => row.role === 'PET_SITTER');
    expect(notice?.message).toBe(
      'Lời mời nhận buổi mới ngày 19/12/2026 tại Khu vực Cầu Giấy. Vui lòng trả lời trước 00:30.'
    );
  });

  test('OfferCreated (MSG23) includes deadline date when offer deadline is on a different Vietnam day', async () => {
    const offerId = new Types.ObjectId();
    const store = createMemoryStore({
      visits: [{
        _id: visitId,
        bookingId,
        customerId,
        areaCode: 'DISTRICT_HAI_BA_TRUNG',
        // 2026-12-19T02:00:00Z -> 09:00 19/12/2026 ICT
        startAt: new Date('2026-12-19T02:00:00Z'),
        endAt: new Date('2026-12-19T03:00:00Z')
      }],
      bookings: [{ _id: bookingId, customerId }],
      offers: [{
        _id: offerId,
        visitId,
        sitterId: String(sitterId),
        // 2026-12-13T13:30:00Z -> 20:30 13/12/2026 ICT
        deadline: new Date('2026-12-13T13:30:00Z')
      }]
    });

    const notifications = createSchedulingNotifications({ col: store.col, clock: () => now });
    await notifications.publish({
      type: 'OfferCreated',
      visitId: String(visitId),
      offerId: String(offerId),
      sitterId: String(sitterId)
    });

    const notice = store.allNotifications().find(row => row.role === 'PET_SITTER');
    expect(notice?.message).toBe(
      'Lời mời nhận buổi mới ngày 19/12/2026 tại Khu vực Hai Bà Trưng. Vui lòng trả lời trước 20:30 13/12/2026.'
    );
  });

  test('VisitWithdrawalRequested (MSG56) includes visit date and time for PET_SITTER and keeps customer text', async () => {
    const store = createMemoryStore({
      visits: [{
        _id: visitId,
        bookingId,
        customerId,
        // 2026-12-19T02:00:00Z -> 09:00 19/12/2026 ICT
        startAt: new Date('2026-12-19T02:00:00Z'),
        endAt: new Date('2026-12-19T03:00:00Z')
      }],
      bookings: [{ _id: bookingId, customerId }],
      users: [{ _id: staffId, roles: ['STAFF'], state: 'ACTIVE' }]
    });

    const notifications = createSchedulingNotifications({ col: store.col, clock: () => now });
    await notifications.publish({
      type: 'VisitWithdrawalRequested',
      visitId: String(visitId),
      sitterId: String(sitterId),
      detail: { version: 1 }
    });

    const rows = store.allNotifications();
    expect(rows.find(row => row.role === 'PET_SITTER')?.message).toBe(
      'Đã gửi yêu cầu rút khỏi buổi ngày 19/12/2026 lúc 09:00. Bạn vẫn phụ trách buổi cho đến khi nhân viên quyết định.'
    );
    expect(rows.find(row => row.role === 'CUSTOMER')?.message).toBe(
      'Đã có yêu cầu rút buổi chăm sóc. Người phụ trách hiện tại vẫn giữ buổi trong lúc chờ duyệt.'
    );
  });

  test('VisitWithdrawalApproved and VisitWithdrawalRejected (MSG57) include visit date/time for PET_SITTER and keep customer text', async () => {
    const store = createMemoryStore({
      visits: [{
        _id: visitId,
        bookingId,
        customerId,
        // 2026-12-11T23:30:00Z -> 06:30 12/12/2026 ICT (crosses midnight UTC -> ICT)
        startAt: new Date('2026-12-11T23:30:00Z'),
        endAt: new Date('2026-12-12T00:30:00Z')
      }],
      bookings: [{ _id: bookingId, customerId }],
      users: [{ _id: staffId, roles: ['STAFF'], state: 'ACTIVE' }]
    });

    const notifications = createSchedulingNotifications({ col: store.col, clock: () => now });
    await notifications.publish({
      type: 'VisitWithdrawalApproved',
      visitId: String(visitId),
      sitterId: String(sitterId),
      detail: { version: 2 }
    });
    await notifications.publish({
      type: 'VisitWithdrawalRejected',
      visitId: String(visitId),
      sitterId: String(sitterId),
      detail: { version: 3 }
    });
    await notifications.publish({
      type: 'VisitWithdrawalRejected',
      visitId: String(visitId),
      sitterId: String(sitterId),
      detail: { version: 4, automatic: true }
    });

    const rows = store.allNotifications();
    const approvedSitter = rows.find(row => row.eventType === 'VisitWithdrawalApproved' && row.role === 'PET_SITTER');
    const approvedCustomer = rows.find(row => row.eventType === 'VisitWithdrawalApproved' && row.role === 'CUSTOMER');
    const rejectedSitter = rows.filter(row => row.eventType === 'VisitWithdrawalRejected' && row.role === 'PET_SITTER');
    const rejectedCustomer = rows.find(row => row.eventType === 'VisitWithdrawalRejected' && row.role === 'CUSTOMER');

    expect(approvedSitter?.message).toBe(
      'Yêu cầu rút khỏi buổi ngày 12/12/2026 lúc 06:30 đã được duyệt.'
    );
    expect(approvedCustomer?.message).toBe(
      'Nhân viên đã chấp nhận yêu cầu rút. Ca được đưa về điều phối; người thay thế chưa được xác nhận.'
    );
    expect(rejectedSitter).toHaveLength(2);
    for (const notice of rejectedSitter) {
      expect(notice.message).toBe(
        'Yêu cầu rút khỏi buổi ngày 12/12/2026 lúc 06:30 đã bị từ chối.'
      );
    }
    expect(rejectedCustomer?.message).toBe(
      'Yêu cầu đổi người chăm sóc do người phụ trách gửi đã được xử lý. Người phụ trách buổi vẫn giữ nguyên.'
    );
  });
});
