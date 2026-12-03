import { Types } from 'mongoose';
import {
  GROOMING_NO_SHOW_LIMIT, GROOMING_NO_SHOW_WINDOW_MONTHS
} from '../../constants/grooming.js';
import { groomingNoShowWindowStart } from '../../utils/grooming-slot-time.js';
import { AppError } from '../../utils/app-error.js';

// MSG160 (R3 GBR-40): customers with more than 2 no-shows in the rolling 12-month window
// can only book grooming by calling the shop.
export function groomingNoShowBlockedMessage(hotline = null) {
  const contact = typeof hotline === 'string' && hotline.trim() ? hotline.trim() : null;
  return contact
    ? `Bạn đã vắng mặt nhiều lần. Vui lòng gọi cửa hàng theo số ${contact} để đặt lịch tắm và cắt tỉa.`
    : 'Bạn đã vắng mặt nhiều lần. Vui lòng gọi cửa hàng để đặt lịch tắm và cắt tỉa.';
}

// Counts recorded NO_SHOW appointments for one customer within the rolling 12-month window,
// based strictly on `noShow.at`. Shop cancellations and customer free cancellations never count.
export async function countCustomerGroomingNoShows(connection, customerId, { clock = Date.now, session = null } = {}) {
  const windowStart = groomingNoShowWindowStart(clock(), GROOMING_NO_SHOW_WINDOW_MONTHS);
  const col = connection.db.collection('groomingappointments');
  const filter = {
    customerId: new Types.ObjectId(String(customerId)),
    status: 'NO_SHOW',
    counterProfileHidden: { $ne: true },
    'noShow.at': { $gte: windowStart }
  };
  if (typeof col.countDocuments === 'function') {
    return col.countDocuments(filter, { session, maxTimeMS: 2000 });
  }
  const rows = await col.find(filter, { session, projection: { _id: 1 }, maxTimeMS: 2000 })
    .limit(GROOMING_NO_SHOW_LIMIT + 1).toArray();
  return rows.length;
}

export async function getCustomerGroomingNoShowStatus(connection, customerId, { clock = Date.now, session = null } = {}) {
  const count = await countCustomerGroomingNoShows(connection, customerId, { clock, session });
  return {
    count,
    limit: GROOMING_NO_SHOW_LIMIT,
    windowMonths: GROOMING_NO_SHOW_WINDOW_MONTHS,
    blocked: count > GROOMING_NO_SHOW_LIMIT
  };
}

export async function assertOnlineGroomingNoShowAllowed(connection, customerId, { clock = Date.now, hotline = null, session = null } = {}) {
  const status = await getCustomerGroomingNoShowStatus(connection, customerId, { clock, session });
  if (!status.blocked) return status;
  const contact = typeof hotline === 'string' && hotline.trim() ? hotline.trim() : null;
  throw new AppError(409, 'GROOMING_NO_SHOW_LIMIT_EXCEEDED', groomingNoShowBlockedMessage(contact), {
    messageCode: 'MSG160',
    noShowCount: status.count,
    noShowLimit: status.limit,
    windowMonths: status.windowMonths,
    hotline: contact
  });
}
