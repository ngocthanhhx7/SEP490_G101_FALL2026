import { Types } from 'mongoose';
import { visitEmailFields } from './visit-email.service.js';
import { digest } from '../../validators/pet-care.validator.js';
import { fixtureOperatorFilter, hasAnyFixtureAccount, isFixtureKey, loadFixtureUserIds } from '../fixture-isolation.service.js';

const pickupDeadlineFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Ho_Chi_Minh', hourCycle: 'h23', hour: '2-digit', minute: '2-digit',
  day: '2-digit', month: '2-digit', year: 'numeric'
});

// Call inside the domain command's transaction, after its guarded state change.
// Stable event/recipient ids make command retries safe without a second worker.
export function createDomainNotifications({ connection, clock = Date.now }) {
  const col = name => connection.db.collection(name);
  async function write(eventId, eventType, recipients, title, message, session, { email = false } = {}) {
    const createdAt = new Date(clock());
    const visibleRecipients = recipients.filter(row => row.id);
    const fixtureIds = email
      ? await loadFixtureUserIds(connection, visibleRecipients.map(row => row.id), { session })
      : new Set();
    for (const recipient of visibleRecipients) {
      const bookingRef = /^\/account\/bookings\/([a-f0-9]{24})(?:\/|[?#]|$)/u.exec(recipient.to ?? '')?.[1];
      if (recipient.role === 'CUSTOMER' && bookingRef && await col('bookings').findOne({
        _id: new Types.ObjectId(bookingRef), counterProfileHidden: true
      }, { session, projection: { _id: 1 } })) continue;
      const includeEmail = email && !fixtureIds.has(String(recipient.id));
      await col('notifications').updateOne({ _id: digest([eventId, String(recipient.id), recipient.role ?? null]) }, { $setOnInsert: {
        eventId, eventType, recipientId: String(recipient.id), role: recipient.role ?? null,
        title, message, channel: 'IN_APP', deepLink: recipient.to, createdAt, readAt: null, ...(includeEmail && visitEmailFields(createdAt))
      } }, { upsert: true, session });
    }
  }
  async function operators(roles, to, session, { fixtureOnly = false } = {}) {
    const rows = await col('users').find({ state: 'ACTIVE', roles: { $in: roles }, ...fixtureOperatorFilter({ fixtureOnly }) },
      { session, projection: { _id: 1, roles: 1 }, maxTimeMS: 5000 }).toArray();
    return rows.map(row => ({ id: row._id, to, roles: row.roles }));
  }
  return {
    async productOrder({ order, previous, placed = false, pickupExpired = false, paymentExpired = false }, session) {
      const id = String(order._id), eventId = `product-order:${id}:${order.version ?? 0}`;
      const states = { PLACED: 'đã được tiếp nhận', READY: 'đã sẵn sàng để nhận tại cửa hàng',
        PICKED_UP: 'đã giao cho bạn', HANDED_TO_CARRIER: 'đã bàn giao cho đơn vị vận chuyển',
        DELIVERED: 'đã giao thành công', BEING_RETURNED: 'đang được hoàn về cửa hàng',
        RETURNED: 'đã được xác nhận hoàn trả', CANCELLED: 'đã hủy' };
      let message = `Đơn ${order.code} ${states[order.status] ?? 'vừa được cập nhật'}.`;
      if (order.status === 'DELIVERED' && previous?.status !== 'DELIVERED') {
        if (order.deliveredBy === 'CUSTOMER') return;
        message = order.deliveredBy === 'SYSTEM'
          ? `Đơn ${order.code} đã được tự xác nhận là đã nhận hàng sau 7 ngày vận chuyển. Nếu bạn chưa nhận được hàng, hãy liên hệ cửa hàng.`
          : `Đơn ${order.code} đã giao thành công.`;
      } else if (pickupExpired && order.status === 'CANCELLED') {
        message = `Đơn ${order.code} đã huỷ vì quá hạn lấy hàng.`;
      } else if (paymentExpired && order.status === 'CANCELLED') {
        message = `Đơn ${order.code} đã huỷ vì quá hạn thanh toán.`;
      } else if (previous && !previous.paid && order.paid) {
        message = `Đơn ${order.code} đã được ghi nhận thanh toán.`;
      } else if (order.status === 'READY' && previous?.status !== 'READY' && order.pickupDeadlineAt) {
        const parts = pickupDeadlineFormat.formatToParts(order.pickupDeadlineAt);
        const { hour, minute, day, month, year } = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
        message += ` Vui lòng đến lấy trước ${hour}:${minute} ${day}/${month}/${year}.`;
      }
      if (placed && order.paymentMethod === 'PREPAID' && !order.paid && order.paymentDeadlineAt) {
        const { hour, minute, day, month, year } = Object.fromEntries(
          pickupDeadlineFormat.formatToParts(order.paymentDeadlineAt).map(({ type, value }) => [type, value]));
        message += ` Vui lòng thanh toán trước ${hour}:${minute} ${day}/${month}/${year}.`;
      }
      await write(eventId, placed ? 'ProductOrderPlaced' : 'ProductOrderUpdated',
        [{ id: order.customerId, role: 'CUSTOMER', to: `/customer/product-orders?order=${id}` }],
        placed ? 'Đặt hàng thành công' : 'Cập nhật đơn mua sản phẩm', message, session);
      if (placed) {
        const fixtureOnly = await hasAnyFixtureAccount(connection, [order.customerId], { session });
        await write(eventId, 'ProductOrderPlaced', await operators(['ADMIN'], '/admin/product-orders', session, { fixtureOnly }),
          'Có đơn mua sản phẩm mới', `Đơn ${order.code} đang chờ cửa hàng chuẩn bị.`, session);
      }
    },
    async payment({ eventId, booking, reconciliation }, session) {
      const type = reconciliation ? 'PaymentReconciliationRequired' : 'PaymentVerified';
      const fixtureOnly = reconciliation ? await hasAnyFixtureAccount(connection, [booking?.customerId], { session }) : false;
      const recipients = reconciliation ? await operators(['ADMIN', 'STAFF'], '/staff/dispatch', session, { fixtureOnly })
        : [{ id: booking?.customerId, to: booking?._id ? '/account/bookings/' + String(booking._id) : '/account/bookings' }];
      await write(eventId, type, recipients,
        reconciliation ? 'Thanh toán cần đối soát' : 'Đã xác nhận thanh toán',
        reconciliation ? 'Có giao dịch cần nhân viên kiểm tra và đối soát.' : 'Thanh toán cho đơn chăm sóc đã được xác thực. Bạn có thể theo dõi đơn trong tài khoản.', session);
    },
    async payroll({ eventId, employeeId, type }, session) {
      const submitted = type.endsWith('_SUBMITTED');
      const fixtureOnly = submitted ? await hasAnyFixtureAccount(connection, [employeeId], { session }) : false;
      const recipients = submitted ? await operators(['ADMIN'], '/admin/payroll', session, { fixtureOnly })
        : [{ id: employeeId, to: '/sitter/payroll' }];
      await write(eventId, type, recipients, submitted ? 'Yêu cầu nhân sự chờ xử lý' : 'Cập nhật lương và tạm ứng',
        submitted ? 'Có yêu cầu mới cần quản trị viên kiểm tra.' : 'Hồ sơ lương hoặc tạm ứng của bạn vừa được cập nhật. Mở chi tiết để xem trạng thái đã ghi nhận.', session);
    },
    async application({ applicationId, ownerId, approved }, session) {
      await write(`application-decision:${applicationId}`, 'ApplicationDecided', [{ id: ownerId, to: '/sitter/application-status' }],
        approved ? 'Hồ sơ ứng tuyển đã được duyệt' : 'Đã có kết quả hồ sơ ứng tuyển',
        approved ? 'Hồ sơ của bạn đã được duyệt. Đăng nhập lại để cập nhật quyền người chăm sóc.' : 'Hồ sơ của bạn đã có kết quả. Vui lòng xem trạng thái hồ sơ.', session);
    },
    async applicationSubmitted({ applicationId, applicationCode, adminIds }, session) {
      const to = `/admin/sitter-applications/${applicationId}`;
      let recipients;
      const app = applicationId
        ? await col('sitterapplications').findOne(
          { _id: Types.ObjectId.isValid(String(applicationId)) ? new Types.ObjectId(String(applicationId)) : applicationId },
          { session, projection: { fixtureKey: 1, ownerUserId: 1 } }
        )
        : null;
      const fixtureOnly = isFixtureKey(app?.fixtureKey) || await hasAnyFixtureAccount(connection, [app?.ownerUserId], { session });
      if (Array.isArray(adminIds)) {
        const fixtureAdminIds = await loadFixtureUserIds(connection, adminIds, { session });
        recipients = adminIds
          .filter(adminId => (fixtureOnly ? fixtureAdminIds.has(String(adminId)) : !fixtureAdminIds.has(String(adminId))))
          .map(id => ({ id, role: 'ADMIN', to }));
      } else {
        recipients = (await operators(['ADMIN'], to, session, { fixtureOnly })).map(row => ({ ...row, role: 'ADMIN' }));
      }
      await write(`application-submitted:${applicationId}`, 'ApplicationSubmitted', recipients,
        'Có hồ sơ ứng tuyển mới',
        `Hồ sơ ứng tuyển ${applicationCode} đang chờ xét duyệt.`, session);
    },
    async complaint({ eventId, event, record }, session) {
      const code = record.code ?? 'khiếu nại';
      const events = {
        ComplaintOpened: [['STAFF'], 'Có khiếu nại mới', code + ' đang chờ xử lý.'],
        ComplaintRefundProposed: [['ADMIN'], 'Có khoản đề xuất cần duyệt', code + ' đang chờ quyết định về khoản đề xuất.'],
        ComplaintObjected: [['ADMIN'], 'Khiếu nại chuyển quản trị', 'Khách đã gửi ý kiến về kết quả của ' + code + '.'],
        ComplaintRefundDecided: [['STAFF'], 'Đã có quyết định về khoản đề xuất', 'Quản trị viên đã quyết định khoản đề xuất của ' + code + '.']
      };
      const notification = events[event];
      if (notification) {
        const [roles, title, message] = notification;
        const area = roles.includes('ADMIN') ? 'admin' : 'staff';
        const to = event === 'ComplaintRefundProposed'
          ? '/admin/refunds?complaint=' + encodeURIComponent(record.id)
          : '/' + area + '/complaints?complaint=' + encodeURIComponent(record.id);
        const fixtureOnly = await hasAnyFixtureAccount(connection, [record?.customerId], { session });
        await write(eventId, event, await operators(roles, to, session, { fixtureOnly }), title, message, session);
      }
      if (['ComplaintResolved', 'ComplaintRefundDecided', 'ComplaintDecided'].includes(event)) {
        const final = event === 'ComplaintDecided';
        const to = record.orderId ? '/account/complaints/' + encodeURIComponent(record.id)
          : '/account/bookings/' + encodeURIComponent(String(record.bookingId)) + '/complaints/new?complaint=' + encodeURIComponent(record.id);
        await write(eventId, event, [{ id: record.customerId, role: 'CUSTOMER', to }],
          final ? 'Kết quả cuối của khiếu nại' : 'Khiếu nại đã có kết quả',
          code + (final ? ' đã có kết quả cuối.' : ' đã có kết quả xử lý.'), session);
      }
    },
    async incidentRefundDecided({ eventId, record, outcome }, session) {
      const cleanIncidentId = String(record.id ?? '').replaceAll('-', '').toUpperCase();
      const code = record.code ?? ('SC-' + (cleanIncidentId.length > 12 ? cleanIncidentId.slice(-12) : cleanIncidentId));
      const to = '/cases/' + encodeURIComponent(record.id);
      const amount = record.moneyDecision?.amountVnd;
      const fmt = value => `${new Intl.NumberFormat('vi-VN').format(value)} đ`;
      let staffMessage = `Quản trị viên đã duyệt đề xuất hoàn ${fmt(amount ?? 0)} cho sự cố ${code}.`;
      if (outcome === 'REDUCE') {
        staffMessage = `Quản trị viên đã hạ số tiền hoàn cho sự cố ${code} từ ${fmt(record.proposal?.amountVnd ?? 0)} xuống ${fmt(amount ?? 0)}.`;
      } else if (outcome === 'REJECT') {
        staffMessage = `Quản trị viên đã từ chối đề xuất hoàn tiền cho sự cố ${code}.${record.moneyDecision?.reason ? ' Lý do: ' + record.moneyDecision.reason : ''}`;
      }
      const incidentFixture = await hasAnyFixtureAccount(connection, [record?.customerId, record?.sitterId], { session });
      await write(eventId, 'IncidentRefundDecided', await operators(['STAFF'], to, session, { fixtureOnly: incidentFixture }),
        'Đã có quyết định về khoản hoàn sự cố', staffMessage, session);
      const customerMessage = outcome === 'REJECT'
        ? `Sự cố ${code} đã được giải quyết. Xem kết quả xử lý trong chi tiết sự cố.`
        : `Sự cố ${code} đã được giải quyết với khoản hoàn tiền ${fmt(amount ?? 0)}.`;
      if (record.customerId) {
        await write(eventId, 'IncidentResolved', [{ id: record.customerId, role: 'CUSTOMER', to }],
          'Sự cố đã được giải quyết', customerMessage, session);
      }
      if (record.sitterId) {
        await write(eventId, 'IncidentResolved', [{ id: record.sitterId, role: 'PET_SITTER', to }],
          'Sự cố đã được giải quyết', `Sự cố ${code} đã được giải quyết. Vui lòng xem kết quả xử lý.`, session);
      }
    },
    // R3 MSG122: one notice for the Admins for each receipt line that rejected goods. The event id is stable, so saving
    // the same receipt line again never writes a second notice. The link opens the receipt on the Goods Receipt page.
    async goodsReceiptRejected({ code, productId, productName, quantity, reason }, session) {
      await write(`goods-receipt:${code}:${productId}`, 'GoodsReceiptRejected',
        await operators(['ADMIN'], `/admin/goods-receipts?receipt=${code}`, session),
        'Hàng nhập bị từ chối',
        `Phiếu nhập ${code}: từ chối ${quantity} ${productName}. Lý do: ${reason}.`, session);
    },
    async visit({ visitId, version, customerId, bookingId, operation }, session) {
      const labels = { CHECK_IN: ['Đã bắt đầu chăm sóc', 'Người chăm sóc đã ghi nhận bắt đầu buổi chăm sóc.'],
        CHECK_OUT: ['Đã hoàn thành buổi chăm sóc', 'Người chăm sóc đã ghi nhận hoàn thành. Bạn có thể xem chi tiết trong đơn chăm sóc.'] };
      if (!labels[operation]) return;
      const to = /^[a-f0-9]{24}$/i.test(bookingId ?? '') && /^[a-f0-9]{24}$/i.test(visitId ?? '')
        ? '/account/bookings/' + bookingId + '/visits/' + visitId : '/account/bookings';
      await write(`visit:${visitId}:${version}`, `Visit${operation}`, [{ id: customerId, role: 'CUSTOMER', to }], ...labels[operation], session);
    },
    async faultyProductClaim({ event, claim }, session) {
      const claimId = String(claim._id);
      const orderId = String(claim.orderId);
      const eventId = `faulty-claim:${claimId}:${event}:${claim.version ?? 0}`;
      const adminLink = `/admin/faulty-product-claims?claim=${encodeURIComponent(claimId)}`;
      const customerLink = `/customer/product-orders?order=${encodeURIComponent(orderId)}`;
      const meta = { claimId, orderId, claimStatus: claim.status };
      const writeClaim = async (recipients, title, message) => {
        for (const recipient of recipients.filter(row => row.id)) {
      const bookingRef = /^\/account\/bookings\/([a-f0-9]{24})(?:\/|[?#]|$)/u.exec(recipient.to ?? '')?.[1];
      if (recipient.role === 'CUSTOMER' && bookingRef && await col('bookings').findOne({
        _id: new Types.ObjectId(bookingRef), counterProfileHidden: true
      }, { session, projection: { _id: 1 } })) continue;
          await col('notifications').updateOne(
            { _id: digest([eventId, String(recipient.id), recipient.role ?? null]) },
            {
              $setOnInsert: {
                eventId,
                eventType: event,
                recipientId: String(recipient.id),
                role: recipient.role ?? null,
                title,
                message,
                channel: 'IN_APP',
                deepLink: recipient.to,
                metadata: meta,
                createdAt: new Date(clock()),
                readAt: null
              }
            },
            { upsert: true, session }
          );
        }
      };

      const claimFixture = await hasAnyFixtureAccount(connection, [claim?.customerId], { session });
      if (event === 'FaultyProductClaimSubmitted') {
        const staff = await operators(['SALE_STAFF'], adminLink, session, { fixtureOnly: claimFixture });
        await writeClaim(
          staff.map(row => ({ ...row, role: 'SALE_STAFF' })),
          'Có báo sản phẩm lỗi mới',
          `Khách vừa gửi báo sản phẩm lỗi ${claim.code} cho đơn ${claim.orderCode}.`
        );
      } else if (event === 'FaultyProductClaimInspected') {
        const admins = await operators(['ADMIN'], adminLink, session, { fixtureOnly: claimFixture });
        await writeClaim(
          admins.map(row => ({ ...row, role: 'ADMIN' })),
          'Khiếu nại sản phẩm chờ duyệt',
          `Sale Staff đã kiểm tra khiếu nại ${claim.code} và chuyển Admin duyệt.`
        );
      } else if (event === 'FaultyProductClaimDecided') {
        let message = `Khiếu nại ${claim.code} cho đơn ${claim.orderCode} đã có kết quả xử lý.`;
        if (claim.decision === 'EXCHANGE') {
          message = `Khiếu nại ${claim.code} cho đơn ${claim.orderCode} đã được duyệt đổi hàng mới.`;
        } else if (claim.decision === 'REFUND') {
          const formatter = new Intl.NumberFormat('vi-VN');
          const refund = `${formatter.format(claim.refundAmountVnd ?? 0)} đ`;
          const compensation = claim.compensationAmountVnd > 0
            ? ` và bồi thường ${formatter.format(claim.compensationAmountVnd)} đ` : '';
          message = `Khiếu nại ${claim.code} cho đơn ${claim.orderCode} đã được duyệt hoàn tiền ${refund}${compensation}. Kế toán sẽ chi trả ngoài hệ thống.`;
        } else if (claim.decision === 'REJECT') {
          message = `Khiếu nại ${claim.code} cho đơn ${claim.orderCode} đã bị từ chối.`;
        }
        await writeClaim(
          [{ id: claim.customerId, role: 'CUSTOMER', to: customerLink }],
          'Kết quả báo sản phẩm lỗi',
          message
        );
      } else if (event === 'FaultyProductExchangeSent') {
        await writeClaim(
          [{ id: claim.customerId, role: 'CUSTOMER', to: customerLink }],
          'Đã gửi hàng đổi',
          `Cửa hàng đã gửi sản phẩm đổi mới cho khiếu nại ${claim.code} (đơn ${claim.orderCode}).`
        );
      }
    },
    async careInstructionsUpdated({ visitId, bookingId, sitterId, instructionVersion }, session) {
      await col('notifications').updateOne(
        { _id: digest([`care-instructions:${visitId}:v${instructionVersion}`, String(sitterId), 'PET_SITTER']) },
        {
          $setOnInsert: {
            eventId: `care-instructions:${visitId}:v${instructionVersion}`,
            eventType: 'CareInstructionsUpdated',
            recipientId: String(sitterId),
            role: 'PET_SITTER',
            title: 'Khách đã đổi hướng dẫn chăm sóc',
            message: `Khách hàng đã cập nhật hướng dẫn chăm sóc (phiên bản ${instructionVersion}). Vui lòng đọc và xác nhận trước khi check-in.`,
            channel: 'IN_APP',
            deepLink: `/sitter/visits/${visitId}`,
            metadata: {
              visitId: String(visitId),
              bookingId: String(bookingId),
              instructionVersion
            },
            createdAt: new Date(clock()),
            readAt: null
          }
        },
        { upsert: true, session }
      );
    },
    async bookingCancelled({ eventId, bookingId, customerId, scope, sitters }, session) {
      const title = scope === 'BOOKING' ? 'Đã hủy lịch chăm sóc' : 'Đã hủy buổi chăm sóc';
      const recipients = new Map();
      const add = (recipient, message) => {
        if (recipient.id && !recipients.has(String(recipient.id))) recipients.set(String(recipient.id), { recipient, message });
      };
      add({ id: customerId, role: 'CUSTOMER', to: '/account/bookings/' + bookingId },
        scope === 'BOOKING' ? 'Yêu cầu hủy lịch chăm sóc của bạn đã được ghi nhận.' : 'Yêu cầu hủy buổi chăm sóc của bạn đã được ghi nhận.');
      for (const row of sitters) {
        const count = row.visitIds.length;
        add({ id: row.sitterId, role: 'PET_SITTER', to: '/sitter/schedule' },
          count > 1 ? `Khách hàng đã hủy ${count} buổi chăm sóc liên quan đến bạn.` : 'Khách hàng đã hủy một buổi chăm sóc liên quan đến bạn.');
      }
      const fixtureOnly = await hasAnyFixtureAccount(connection, [customerId, ...(sitters ?? []).map(row => row.sitterId)], { session });
      const staff = await operators(['STAFF', 'ADMIN'], '/staff/bookings/' + bookingId, session, { fixtureOnly });
      for (const row of staff) add({ ...row, role: row.roles.includes('ADMIN') ? 'ADMIN' : 'STAFF' },
        scope === 'BOOKING' ? 'Khách hàng đã hủy lịch chăm sóc. Mở đơn để xem cập nhật.' : 'Khách hàng đã hủy một buổi chăm sóc. Mở đơn để xem cập nhật.');
      for (const { recipient, message } of recipients.values()) {
        await write(eventId, 'VisitCancelledByCustomer', [recipient], title, message, session, { email: true });
      }
    },
    async visitCancelledByStaff({ eventId, bookingId, visitId, customerId, customerMessage, sitters = [] }, session) {
      const createdAt = new Date(clock());
      const meta = { visitId: String(visitId), bookingId: String(bookingId) };
      const allRecipientIds = [customerId, ...(sitters ?? []).map(row => row?.sitterId)].filter(Boolean);
      const fixtureIds = await loadFixtureUserIds(connection, allRecipientIds, { session });
      const upsertNotice = async ({ id, role, to, title, message, email = false }) => {
        if (!id) return;
        const bookingRef = /^\/account\/bookings\/([a-f0-9]{24})(?:\/|[?#]|$)/u.exec(to ?? '')?.[1];
        if (role === 'CUSTOMER' && bookingRef && await col('bookings').findOne({
          _id: new Types.ObjectId(bookingRef), counterProfileHidden: true
        }, { session, projection: { _id: 1 } })) return;
        const includeEmail = email && !fixtureIds.has(String(id));
        await col('notifications').updateOne(
          { _id: digest([eventId, String(id), role ?? null]) },
          {
            $setOnInsert: {
              eventId,
              eventType: 'VisitCancelledByStaff',
              recipientId: String(id),
              role: role ?? null,
              title,
              message,
              channel: 'IN_APP',
              deepLink: to,
              metadata: meta,
              createdAt,
              readAt: null,
              ...(includeEmail && visitEmailFields(createdAt))
            }
          },
          { upsert: true, session }
        );
      };

      const customerTo = /^[a-f0-9]{24}$/i.test(String(bookingId)) && /^[a-f0-9]{24}$/i.test(String(visitId))
        ? `/account/bookings/${bookingId}/visits/${visitId}`
        : `/account/bookings/${bookingId}`;
      await upsertNotice({
        id: customerId,
        role: 'CUSTOMER',
        to: customerTo,
        title: 'Buổi chăm sóc đã bị huỷ',
        message: customerMessage,
        email: true
      });

      const seenSitters = new Set();
      for (const sitter of sitters) {
        const sid = sitter?.sitterId ? String(sitter.sitterId) : null;
        if (!sid || seenSitters.has(sid)) continue;
        seenSitters.add(sid);
        await upsertNotice({
          id: sid,
          role: 'PET_SITTER',
          to: sitter.assigned ? `/sitter/visits/${visitId}` : '/sitter/schedule',
          title: 'Buổi chăm sóc đã bị huỷ',
          message: sitter.assigned
            ? 'Nhân viên đã huỷ buổi chăm sóc được phân công cho bạn.'
            : 'Lời mời buổi chăm sóc đã được thu hồi vì buổi đã bị huỷ.',
          email: true
        });
      }
    }
  };
}
